// 提交与票据的双向只读关联查询。
// 组合面板实例当前已加载的票据快照/正文缓存与既有 Git 只读执行器；不建立索引、缓存或写权限。
import {
  COMMIT_HASH_PATTERN,
  GIT_HISTORY_SEARCH_TIMEOUT_MS,
  GIT_LIST_MAX_BYTES,
  normalizeLineEndings,
  resolveGitTarget,
  runGit,
  validateCommitHash,
} from './git-readonly.mjs';
import { RequestError } from './workspace.mjs';

export const GIT_LINK_HISTORY_MAX_SCAN = 5000;
export const GIT_LINK_HISTORY_TIMEOUT_MS = GIT_HISTORY_SEARCH_TIMEOUT_MS;
export const GIT_LINK_HISTORY_MAX_BYTES = GIT_LIST_MAX_BYTES;
export const GIT_LINK_STATUSES = Object.freeze(['found', 'none', 'partial', 'failed']);

const COMMIT_METADATA_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%at%x00%aI%x00%ct%x00%s%x00%B';
const CONTEXT_MAX_LENGTH = 400;
const TICKET_PREFIX_CHAR = /[A-Za-z0-9_./-]/;
const SHA_PATTERN = /(?<![0-9A-Za-z_])[0-9a-fA-F]{7,40}(?![0-9A-Za-z_])/g;

function assertReadyLinkTarget(target) {
  if (!target.ok) {
    const status = target.repoState === 'not-a-repo' ? 409 : 500;
    const error = new RequestError(status, target.message || '当前目录无法执行 Git 只读查询。');
    if (target.errorCode) error.code = target.errorCode;
    throw error;
  }
  if (target.subdirMissing) {
    const error = new RequestError(409, `该工作树中不存在子目录 \`${target.scopePrefix}\`，未放宽至全仓查看。`);
    error.code = 'SUBDIR_MISSING';
    throw error;
  }
}

function normalizeText(text) {
  return normalizeLineEndings(String(text ?? ''));
}

function contextWindow(line, index, length) {
  const trimmed = line.trim();
  if (trimmed.length <= CONTEXT_MAX_LENGTH) return trimmed;
  const leading = line.length - line.trimStart().length;
  const indexInTrimmed = Math.max(0, index - leading);
  const half = Math.floor((CONTEXT_MAX_LENGTH - length) / 2);
  let start = Math.max(0, indexInTrimmed - Math.max(0, half));
  start = Math.min(start, Math.max(0, trimmed.length - CONTEXT_MAX_LENGTH));
  const end = Math.min(trimmed.length, start + CONTEXT_MAX_LENGTH);
  return `${start > 0 ? '…' : ''}${trimmed.slice(start, end)}${end < trimmed.length ? '…' : ''}`;
}

// 识别 feature#NN、独立 #NN 与带仓库限定的 #NN。带 `/` 的前缀视为跨仓限定，不截取尾部。
export function parseTicketReferences(text) {
  const source = normalizeText(text);
  const references = [];
  const pattern = /#(\d+)/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const hashIndex = match.index;
    const after = hashIndex + match[0].length;
    if (after < source.length && /[0-9A-Za-z_]/.test(source[after])) continue;
    const prevChar = hashIndex > 0 ? source[hashIndex - 1] : '';
    if (prevChar === '#' || prevChar === '&') continue;
    let start = hashIndex;
    while (start > 0 && TICKET_PREFIX_CHAR.test(source[start - 1])) start -= 1;
    let prefix = source.slice(start, hashIndex);
    if (prefix.startsWith('//')) {
      start += 2;
      prefix = prefix.slice(2);
    }
    const raw = source.slice(start, after);
    const digits = match[1].replace(/^0+/, '') || '0';
    const number = digits.length > 12 ? null : Number(digits);
    let kind;
    if (prefix.includes('/')) kind = 'cross-repo';
    else if (number === null || !Number.isSafeInteger(number) || number < 1) kind = 'invalid';
    else if (prefix) kind = 'feature';
    else kind = 'bare';
    references.push({
      kind,
      raw,
      index: start,
      length: after - start,
      ...(kind === 'feature' ? { featureName: prefix } : {}),
      ...(kind === 'feature' || kind === 'bare' ? { number } : {}),
    });
  }
  return references;
}

function findTrailerStart(lines) {
  let end = lines.length;
  while (end > 0 && lines[end - 1].trim() === '') end -= 1;
  if (end === 0) return null;
  let start = end - 1;
  while (start > 0 && lines[start - 1].trim() !== '') start -= 1;
  if (start === 0) return null;
  const trailerLine = /^[A-Za-z][A-Za-z0-9-]*:[ \t]*\S/;
  const continuation = /^[ \t]+\S/;
  let hasKey = false;
  for (let index = start; index < end; index += 1) {
    const line = lines[index];
    if (trailerLine.test(line)) {
      hasKey = true;
      continue;
    }
    if (continuation.test(line) && hasKey) continue;
    return null;
  }
  return hasKey ? start : null;
}

function scanCommitTicketReferences(fullMessage) {
  const text = normalizeText(fullMessage);
  const lines = text.split('\n');
  const trailerStart = findTrailerStart(lines);
  const occurrences = [];
  let order = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const field = index === 0 ? 'subject' : (trailerStart !== null && index >= trailerStart ? 'trailer' : 'body');
    for (const reference of parseTicketReferences(line)) {
      occurrences.push({
        ...reference,
        order: order++,
        location: { field, line: index + 1 },
        context: contextWindow(line, reference.index, reference.length),
      });
    }
  }
  return occurrences;
}

function ticketNumberValue(ticket) {
  if (ticket?.ticketNumber === null || ticket?.ticketNumber === undefined) return null;
  const value = Number(ticket.ticketNumber);
  return Number.isSafeInteger(value) ? value : null;
}

function ticketsForReference(reference, snapshot) {
  const tickets = Array.isArray(snapshot?.tickets) ? snapshot.tickets : [];
  if (reference.kind === 'feature') {
    return tickets.filter((ticket) => ticket.featureName === reference.featureName
      && ticketNumberValue(ticket) === reference.number);
  }
  if (reference.kind === 'bare') {
    return tickets.filter((ticket) => ticketNumberValue(ticket) === reference.number);
  }
  return [];
}

function featureExists(snapshot, featureName) {
  const parents = Array.isArray(snapshot?.parents) ? snapshot.parents : [];
  const tickets = Array.isArray(snapshot?.tickets) ? snapshot.tickets : [];
  return parents.some((parent) => parent.featureName === featureName)
    || tickets.some((ticket) => ticket.featureName === featureName);
}

function isTicketScopeError(error) {
  const relativePath = String(error?.relativePath ?? '').replace(/\\/g, '/');
  if (relativePath === '.scratch') return true;
  if (/\/issues(?:\/|$)/.test(relativePath)) return true;
  const segments = relativePath.split('/').filter(Boolean);
  return segments.length === 2 && segments[0] === '.scratch';
}

function ticketSnapshotReasons(snapshot, bodies) {
  const reasons = [];
  const tickets = Array.isArray(snapshot?.tickets) ? snapshot.tickets : [];
  const unreadablePaths = new Set();
  for (const ticket of tickets) {
    const cached = bodies && typeof bodies.get === 'function' ? bodies.get(ticket.id) : null;
    if (cached && typeof cached.markdown === 'string') continue;
    unreadablePaths.add(ticket.relativePath);
    reasons.push({
      code: 'ticket-unreadable',
      message: `票据 ${ticket.relativePath} 正文不可读${ticket.readError ? `：${ticket.readError}` : '。'}`,
      ticketId: ticket.id,
      relativePath: ticket.relativePath,
    });
  }
  for (const error of Array.isArray(snapshot?.errors) ? snapshot.errors : []) {
    if (!isTicketScopeError(error)) continue;
    if (unreadablePaths.has(error.relativePath)) continue;
    reasons.push({
      code: 'ticket-snapshot-incomplete',
      message: `票据快照不完整：${error.reason}`,
      relativePath: error.relativePath,
    });
  }
  return reasons;
}

function buildCommitMetadata(fields) {
  const hash = (fields[0] || '').trim().toLowerCase();
  if (!hash) return null;
  const parentsRaw = (fields[1] || '').trim();
  const authoredSec = Number(fields[4]);
  const committedSec = Number(fields[6]);
  return {
    hash,
    shortHash: hash.slice(0, 7),
    parents: parentsRaw ? parentsRaw.split(/\s+/).filter(Boolean).map((parent) => parent.toLowerCase()) : [],
    authorName: fields[2] || '',
    authorEmail: fields[3] || '',
    authoredAt: Number.isFinite(authoredSec) ? authoredSec * 1000 : null,
    authoredIso: (fields[5] || '').trim() || null,
    committedAt: Number.isFinite(committedSec) ? committedSec * 1000 : null,
    subject: normalizeText(fields[7] || '').trimEnd(),
    fullMessage: normalizeText(fields[8] || '').replace(/\n+$/, ''),
  };
}

async function readCommitMetadata(target, fullHash, gitOptions, cache) {
  if (cache && cache.has(fullHash)) return cache.get(fullHash);
  let result;
  try {
    result = await runGit(
      ['show', '-s', `--format=tformat:${COMMIT_METADATA_FORMAT}`, fullHash],
      { cwd: target.targetWorktree.realPath, maxBytes: gitOptions.linkMetadataMaxBytes ?? 1024 * 1024, ...gitOptions },
    );
  } catch (error) {
    throw new RequestError(500, error instanceof Error ? error.message : String(error));
  }
  if (result.exitCode !== 0) {
    throw new RequestError(404, '未找到指定的提交记录。');
  }
  const fields = result.stdoutBuffer.toString('utf8').split('\0');
  const metadata = buildCommitMetadata(fields);
  if (!metadata) throw new RequestError(404, '未找到指定的提交记录。');
  if (cache) cache.set(fullHash, metadata);
  return metadata;
}

async function resolveCommitForSource(target, hashInput, gitOptions) {
  let result;
  try {
    result = await runGit(
      ['rev-parse', '--verify', '--quiet', `${hashInput}^{commit}`],
      { cwd: target.targetWorktree.realPath, ...gitOptions },
    );
  } catch (error) {
    throw new RequestError(500, error instanceof Error ? error.message : String(error));
  }
  const resolved = result.exitCode === 0 ? result.stdout.trim().toLowerCase() : '';
  if (!COMMIT_HASH_PATTERN.test(resolved) || resolved.length !== 40) {
    const error = new RequestError(404, '未找到指定的提交记录。');
    error.code = 'COMMIT_NOT_FOUND';
    throw error;
  }
  return readCommitMetadata(target, resolved, gitOptions, null);
}

function commitSourceEntry(reference, sourceSide, origin, referenceType) {
  return {
    sourceSide,
    origin,
    referenceType,
    reference: reference.raw,
    location: reference.location,
    context: reference.context,
  };
}

function addTicketSource(map, ticket, source, order) {
  let entry = map.get(ticket.id);
  if (!entry) {
    entry = { ticket, sources: [], firstOrder: order, ambiguity: null };
    map.set(ticket.id, entry);
  }
  if (order < entry.firstOrder) entry.firstOrder = order;
  entry.sources.push(source);
  return entry;
}

function ticketTarget(entry, { ambiguous, sortKey }) {
  const ticket = entry.ticket;
  return {
    kind: 'ticket',
    id: ticket.id,
    relativePath: ticket.relativePath,
    featureName: ticket.featureName,
    ticketNumber: ticket.ticketNumber,
    title: ticket.title,
    ...(ticket.ticketType ? { ticketType: ticket.ticketType } : {}),
    ...(ticket.status ? { status: ticket.status } : {}),
    ambiguous,
    ...(ambiguous && entry.ambiguity ? { ambiguity: entry.ambiguity } : {}),
    sortKey,
    sources: entry.sources,
  };
}

function compareSortKeys(left, right) {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === b) continue;
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a) < String(b) ? -1 : 1;
  }
  return 0;
}

export async function getCommitLinks(confirmedRoot, {
  snapshot,
  bodies,
  worktreeId,
  hash: rawHash,
} = {}, gitOptions = {}) {
  const hashInput = validateCommitHash(rawHash);
  const target = await resolveGitTarget(confirmedRoot, { worktreeId, allowFallback: false }, gitOptions);
  assertReadyLinkTarget(target);
  if (!snapshot || typeof snapshot !== 'object') {
    throw new RequestError(409, '当前票据快照不可用；请先加载工作区。');
  }

  const commit = await resolveCommitForSource(target, hashInput, gitOptions);
  const reasons = ticketSnapshotReasons(snapshot, bodies);
  const occurrences = scanCommitTicketReferences(commit.fullMessage);

  const definite = new Map();
  const candidates = new Map();
  const unresolved = [];

  for (const occurrence of occurrences) {
    const baseType = occurrence.kind === 'feature'
      ? 'feature-ticket'
      : occurrence.kind === 'bare'
        ? 'bare-ticket'
        : occurrence.kind === 'cross-repo'
          ? 'cross-repo-ticket'
          : 'invalid-ticket-reference';
    const source = commitSourceEntry(occurrence, 'commit', 'direct', baseType);
    if (occurrence.kind === 'cross-repo') {
      unresolved.push({
        ...source,
        reason: { code: 'out-of-local-scope', message: '该引用带其他仓库限定，超出当前项目范围，未匹配本地票据。' },
      });
      continue;
    }
    if (occurrence.kind === 'invalid') {
      unresolved.push({
        ...source,
        reason: { code: 'invalid-ticket-reference', message: '票号无效，无法解析为当前项目的票据。' },
      });
      continue;
    }
    const matches = ticketsForReference(occurrence, snapshot);
    if (matches.length === 0) {
      unresolved.push({
        ...source,
        reason: occurrence.kind === 'feature'
          ? {
            code: featureExists(snapshot, occurrence.featureName) ? 'ticket-not-found' : 'feature-not-found',
            message: featureExists(snapshot, occurrence.featureName)
              ? `特性目录「${occurrence.featureName}」中不存在票号为 #${occurrence.number} 的票据。`
              : `当前项目没有特性目录「${occurrence.featureName}」，原引用失效。`,
          }
          : {
            code: 'ticket-not-found',
            message: `当前项目中没有票号为 #${occurrence.number} 的票据，原引用失效。`,
          },
      });
      continue;
    }
    if (matches.length === 1) {
      addTicketSource(definite, matches[0], source, occurrence.order);
      continue;
    }
    const ambiguity = {
      code: occurrence.kind === 'feature' ? 'multiple-feature-tickets-same-number' : 'multiple-tickets-same-number',
      message: occurrence.kind === 'feature'
        ? `特性目录「${occurrence.featureName}」中有 ${matches.length} 张票号为 #${occurrence.number} 的票据。`
        : `当前项目中有 ${matches.length} 张票号为 #${occurrence.number} 的票据。`,
    };
    for (const ticket of matches) {
      const entry = addTicketSource(candidates, ticket, source, occurrence.order);
      if (!entry.ambiguity) entry.ambiguity = ambiguity;
    }
  }

  const targets = [...definite.values()]
    .map((entry) => ticketTarget(entry, { ambiguous: false, sortKey: [0, 0, entry.firstOrder, entry.ticket.relativePath] }))
    .sort((left, right) => compareSortKeys(left.sortKey, right.sortKey));
  const candidateTargets = [...candidates.values()]
    .filter((entry) => !definite.has(entry.ticket.id))
    .map((entry) => ticketTarget(entry, { ambiguous: true, sortKey: [1, 0, entry.firstOrder, entry.ticket.relativePath] }))
    .sort((left, right) => compareSortKeys(left.sortKey, right.sortKey));

  const hasFindings = targets.length > 0 || candidateTargets.length > 0 || unresolved.length > 0;
  let status;
  if (reasons.length > 0) status = 'partial';
  else status = hasFindings ? 'found' : 'none';

  return {
    direction: 'commit-to-tickets',
    status,
    complete: status === 'found' || status === 'none',
    reasons,
    worktreeId: target.targetWorktree.id,
    scopePrefix: target.scopePrefix,
    source: {
      kind: 'commit',
      hash: commit.hash,
      shortHash: commit.shortHash,
      subject: commit.subject,
      authorName: commit.authorName,
      authorEmail: commit.authorEmail,
      authoredAt: commit.authoredAt,
      authoredIso: commit.authoredIso,
      committedAt: commit.committedAt,
      parents: commit.parents,
      isMerge: commit.parents.length > 1,
    },
    targets,
    candidates: candidateTargets,
    unresolved,
  };
}

export async function getTicketLinks() {
  throw new RequestError(501, '尚未实现。');
}
