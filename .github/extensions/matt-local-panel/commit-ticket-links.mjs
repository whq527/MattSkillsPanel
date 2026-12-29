// 提交与票据的双向只读关联查询。
// 组合面板实例当前已加载的票据快照/正文缓存与既有 Git 只读执行器；不建立索引、缓存或写权限。
import {
  COMMIT_HASH_PATTERN,
  GIT_DIFF_COMMAND_ARGS,
  GIT_DIFF_CONFIG_ARGS,
  GIT_HISTORY_SEARCH_TIMEOUT_MS,
  GIT_LIST_MAX_BYTES,
  normalizeLineEndings,
  resolveGitTarget,
  runGit,
  streamGitOutput,
  validateCommitHash,
} from './git-readonly.mjs';
import { splitHeaderAndBody } from './document.mjs';
import { withoutFencedCode } from './markdown.mjs';
import { RequestError } from './workspace.mjs';

export const GIT_LINK_HISTORY_MAX_SCAN = 5000;
export const GIT_LINK_HISTORY_TIMEOUT_MS = GIT_HISTORY_SEARCH_TIMEOUT_MS;
export const GIT_LINK_HISTORY_MAX_BYTES = GIT_LIST_MAX_BYTES;
export const GIT_LINK_STATUSES = Object.freeze(['found', 'none', 'partial', 'failed']);

const COMMIT_METADATA_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%at%x00%aI%x00%ct%x00%s%x00%B';
const CONTEXT_MAX_LENGTH = 400;
const TICKET_PREFIX_CHAR = /[A-Za-z0-9_./-]/;
const SHA_PATTERN = /(?<![0-9A-Za-z_])[0-9a-fA-F]{7,40}(?![0-9A-Za-z_])/g;
const REFERENCE_DISAMBIGUATE_BATCH_SIZE = 64;
// 文本内直接引用的来源排在前，反查所得来源按扫描顺序排在其后。
const SOURCE_ORDER_AFTER_TEXT = 1_000_000_000;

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
      [
        ...GIT_DIFF_CONFIG_ARGS,
        'show',
        ...GIT_DIFF_COMMAND_ARGS,
        '-s',
        `--format=tformat:${COMMIT_METADATA_FORMAT}`,
        fullHash,
      ],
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

function isCrossRepoSha(line, index, length) {
  let start = index;
  let end = index + length;
  const boundary = /[\s()[\]{}<>"'`]/;
  while (start > 0 && !boundary.test(line[start - 1])) start -= 1;
  while (end < line.length && !boundary.test(line[end])) end += 1;
  const token = line.slice(start, end);
  if (token.includes('://')) return true;
  if (/\/(?:commit|commits|blob|tree)\//i.test(token)) return true;
  const at = token.indexOf('@');
  return at > 0 && token.slice(0, at).includes('/');
}

function collectShaReferences(lines, { field, startLine, commentMeta = null }) {
  const occurrences = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    for (const match of line.matchAll(SHA_PATTERN)) {
      occurrences.push({
        raw: match[0],
        index: match.index,
        length: match[0].length,
        crossRepo: isCrossRepoSha(line, match.index, match[0].length),
        location: {
          field,
          line: startLine + index,
          ...(commentMeta
            ? {
              commentIndex: commentMeta.commentIndex,
              author: commentMeta.author,
              timestamp: commentMeta.timestamp,
            }
            : {}),
        },
        context: contextWindow(line, match.index, match[0].length),
      });
    }
  }
  return occurrences;
}

function splitTicketSections(markdown) {
  const text = normalizeText(markdown);
  const lines = text.split('\n');
  const { headerText } = splitHeaderAndBody(text);
  const headerLineCount = headerText ? headerText.split('\n').length - 1 : 0;
  const bodyLines = lines.slice(headerLineCount);
  const visible = withoutFencedCode(bodyLines.join('\n'));
  let commentsIndex = -1;
  for (let index = 0; index < visible.length; index += 1) {
    if (/^[ \t]*##[ \t]+Comments[ \t]*$/i.test(visible[index])) commentsIndex = index;
  }
  return {
    bodyLines: commentsIndex >= 0 ? bodyLines.slice(0, commentsIndex) : bodyLines,
    bodyStartLine: headerLineCount + 1,
    commentLines: commentsIndex >= 0 ? bodyLines.slice(commentsIndex + 1) : [],
    commentStartLine: commentsIndex >= 0 ? headerLineCount + commentsIndex + 2 : null,
  };
}

function scanTicketShaReferences(markdown) {
  const { bodyLines, bodyStartLine, commentLines, commentStartLine } = splitTicketSections(markdown);
  const occurrences = collectShaReferences(bodyLines, { field: 'ticket-body', startLine: bodyStartLine });
  const blocks = [];
  let current = null;
  for (let index = 0; index < commentLines.length; index += 1) {
    const line = commentLines[index];
    const heading = /^###[ \t]+(.+?)[ \t]*$/.exec(line);
    if (heading) {
      if (current) blocks.push(current);
      let title = heading[1];
      let author = title.trim();
      let timestamp = null;
      const separator = title.lastIndexOf(' — ');
      if (separator >= 0) {
        author = title.slice(0, separator).trim();
        timestamp = title.slice(separator + 3).trim() || null;
      }
      current = { author, timestamp, lines: [], startLine: commentStartLine + index + 1 };
      continue;
    }
    if (!current) {
      if (line.trim() === '') continue;
      current = { author: null, timestamp: null, lines: [], startLine: commentStartLine + index };
    }
    current.lines.push(line);
  }
  if (current) blocks.push(current);
  blocks.forEach((block, index) => {
    occurrences.push(...collectShaReferences(block.lines, {
      field: 'ticket-comment',
      startLine: block.startLine,
      commentMeta: {
        commentIndex: index + 1,
        author: block.author,
        timestamp: block.timestamp,
      },
    }));
  });
  return occurrences;
}

function createCommitReferenceResolver(target, gitOptions) {
  const cwd = target.targetWorktree.realPath;
  const scopePrefix = target.scopePrefix;
  const referenceCache = new Map();
  const typeCache = new Map();
  const scopeCache = new Map();
  const metadataCache = new Map();

  const catFileType = async (oid) => {
    if (typeCache.has(oid)) return typeCache.get(oid);
    let result;
    try {
      result = await runGit(['cat-file', '-t', oid], { cwd, ...gitOptions });
    } catch (error) {
      throw new RequestError(500, error instanceof Error ? error.message : String(error));
    }
    const type = result.exitCode === 0 ? result.stdout.trim() : null;
    typeCache.set(oid, type);
    return type;
  };

  const touchesScope = async (hash) => {
    if (!scopePrefix) return true;
    if (scopeCache.has(hash)) return scopeCache.get(hash);
    let result;
    try {
      result = await runGit(
        [
          ...GIT_DIFF_CONFIG_ARGS,
          'show',
          ...GIT_DIFF_COMMAND_ARGS,
          '--first-parent',
          '-m',
          '--raw',
          '--format=',
          '-z',
          hash,
          '--',
          scopePrefix,
        ],
        { cwd, maxBytes: 4 * 1024 * 1024, allowTruncate: true, ...gitOptions },
      );
    } catch (error) {
      throw new RequestError(500, error instanceof Error ? error.message : String(error));
    }
    const inScope = result.exitCode === 0 && result.stdoutBuffer.length > 0;
    scopeCache.set(hash, inScope);
    return inScope;
  };

  const parseDisambiguatedObjectIds = (stdout) => [...new Set(
    stdout
      .split('\n')
      .map((line) => line.trim().toLowerCase())
      .filter((line) => /^[0-9a-f]{40}$/.test(line)),
  )];

  const resolveMatchedCommits = async (commitIds) => {
    if (commitIds.length === 0) return { kind: 'unresolved', reason: 'commit-not-found' };
    const scoped = [];
    for (const oid of commitIds) {
      if (await touchesScope(oid)) scoped.push(oid);
    }
    if (scoped.length === 0) return { kind: 'unresolved', reason: 'outside-project-directory' };
    if (scoped.length === 1) return { kind: 'commit', hash: scoped[0] };
    return { kind: 'ambiguous', hashes: scoped.sort() };
  };

  const resolve = (rawReference) => {
    const reference = String(rawReference).toLowerCase();
    if (referenceCache.has(reference)) return referenceCache.get(reference);
    const promise = (async () => {
      if (reference.length === 40) {
        const type = await catFileType(reference);
        if (type !== 'commit') return { kind: 'unresolved', reason: 'commit-not-found' };
        if (!(await touchesScope(reference))) return { kind: 'unresolved', reason: 'outside-project-directory' };
        return { kind: 'commit', hash: reference };
      }
      let disambiguated;
      try {
        disambiguated = await runGit(['rev-parse', `--disambiguate=${reference}`], { cwd, ...gitOptions });
      } catch (error) {
        throw new RequestError(500, error instanceof Error ? error.message : String(error));
      }
      if (disambiguated.exitCode !== 0) return { kind: 'unresolved', reason: 'commit-not-found' };
      const objectIds = parseDisambiguatedObjectIds(disambiguated.stdout);
      const commitIds = [];
      for (const oid of objectIds) {
        if (await catFileType(oid) === 'commit') commitIds.push(oid);
      }
      return resolveMatchedCommits(commitIds);
    })();
    referenceCache.set(reference, promise);
    return promise;
  };

  // 批量消歧消息中互不重复的短 SHA：一条 git rev-parse 可携带多个 --disambiguate，避免每个十六进制串各拉起一次进程。
  const resolveMany = async (rawReferences) => {
    const references = [...new Set(
      (Array.isArray(rawReferences) ? rawReferences : [])
        .map((reference) => String(reference).toLowerCase())
        .filter((reference) => /^[0-9a-f]{7,39}$/.test(reference) && !referenceCache.has(reference)),
    )];
    for (let start = 0; start < references.length; start += REFERENCE_DISAMBIGUATE_BATCH_SIZE) {
      const batch = references.slice(start, start + REFERENCE_DISAMBIGUATE_BATCH_SIZE);
      let disambiguated;
      try {
        disambiguated = await runGit(
          ['rev-parse', ...batch.map((reference) => `--disambiguate=${reference}`)],
          { cwd, ...gitOptions },
        );
      } catch (error) {
        throw new RequestError(500, error instanceof Error ? error.message : String(error));
      }
      if (disambiguated.exitCode !== 0) {
        for (const reference of batch) {
          if (!referenceCache.has(reference)) {
            referenceCache.set(reference, Promise.resolve({ kind: 'unresolved', reason: 'commit-not-found' }));
          }
        }
        continue;
      }
      const objectIds = parseDisambiguatedObjectIds(disambiguated.stdout);
      for (const reference of batch) {
        const commitIds = [];
        for (const oid of objectIds) {
          if (oid.startsWith(reference) && await catFileType(oid) === 'commit') commitIds.push(oid);
        }
        const resolution = await resolveMatchedCommits(commitIds);
        referenceCache.set(reference, Promise.resolve(resolution));
      }
    }
  };

  const readMetadata = (hash) => readCommitMetadata(target, hash, gitOptions, metadataCache);

  return { resolve, resolveMany, readMetadata, cwd };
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

function pushTicketSource(entry, source, sourceOrder) {
  entry.sources.push(source);
  entry.sourceOrders.push(sourceOrder);
}

function addTicketSource(map, ticket, source, order, sourceOrder = order) {
  let entry = map.get(ticket.id);
  if (!entry) {
    entry = { ticket, sources: [], sourceOrders: [], firstOrder: order, ambiguity: null };
    map.set(ticket.id, entry);
  }
  if (order < entry.firstOrder) entry.firstOrder = order;
  pushTicketSource(entry, source, sourceOrder);
  return entry;
}

function mergeTicketSourceEntries(target, incoming) {
  const pairs = [
    ...target.sources.map((source, index) => [target.sourceOrders[index] ?? SOURCE_ORDER_AFTER_TEXT, source]),
    ...incoming.sources.map((source, index) => [incoming.sourceOrders[index] ?? SOURCE_ORDER_AFTER_TEXT, source]),
  ];
  pairs.sort((left, right) => left[0] - right[0]);
  target.sources = pairs.map(([, source]) => source);
  target.sourceOrders = pairs.map(([order]) => order);
  if (incoming.firstOrder < target.firstOrder) target.firstOrder = incoming.firstOrder;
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
  const resolver = createCommitReferenceResolver(target, gitOptions);
  const scopedCommit = await resolver.resolve(commit.hash);
  if (scopedCommit.kind !== 'commit' || scopedCommit.hash !== commit.hash) {
    const error = new RequestError(404, '未找到指定的提交记录。');
    error.code = 'COMMIT_NOT_FOUND';
    throw error;
  }
  const reasons = ticketSnapshotReasons(snapshot, bodies);
  const occurrences = scanCommitTicketReferences(commit.fullMessage);

  const forwardDefinite = new Map();
  const reverseDefinite = new Map();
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
      addTicketSource(forwardDefinite, matches[0], source, occurrence.order);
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

  // 反查当前项目快照中全部票据的缓存正文与评论：找出指向本次提交的 SHA 引用。
  const targetHash = commit.hash.toLowerCase();
  let reverseSourceOrder = 0;
  for (const ticket of Array.isArray(snapshot.tickets) ? snapshot.tickets : []) {
    const cached = bodies && typeof bodies.get === 'function' ? bodies.get(ticket.id) : null;
    if (!cached || typeof cached.markdown !== 'string') continue;
    for (const occurrence of scanTicketShaReferences(cached.markdown)) {
      if (occurrence.crossRepo) continue;
      if (!targetHash.startsWith(occurrence.raw.toLowerCase())) continue;
      const resolution = await resolver.resolve(occurrence.raw);
      const source = {
        sourceSide: 'ticket',
        origin: 'reverse',
        referenceType: 'commit-sha',
        reference: occurrence.raw,
        location: occurrence.location,
        context: occurrence.context,
      };
      if (resolution.kind === 'commit' && resolution.hash === commit.hash) {
        const forwardEntry = forwardDefinite.get(ticket.id);
        if (forwardEntry) {
          pushTicketSource(forwardEntry, source, SOURCE_ORDER_AFTER_TEXT + reverseSourceOrder);
        } else {
          addTicketSource(reverseDefinite, ticket, source, 0, SOURCE_ORDER_AFTER_TEXT + reverseSourceOrder);
        }
        reverseSourceOrder += 1;
      } else if (resolution.kind === 'ambiguous' && resolution.hashes.includes(commit.hash)) {
        let entry = candidates.get(ticket.id);
        if (!entry) {
          entry = {
            ticket,
            sources: [],
            sourceOrders: [],
            firstOrder: Number.MAX_SAFE_INTEGER,
            reverseOnly: true,
            ambiguity: {
              code: 'ambiguous-short-sha',
              message: `短 SHA ${occurrence.raw} 同时指向多个提交，其中包含当前提交。`,
            },
          };
          candidates.set(ticket.id, entry);
        }
        pushTicketSource(entry, source, SOURCE_ORDER_AFTER_TEXT + reverseSourceOrder);
        reverseSourceOrder += 1;
      }
    }
  }

  // 同一票据既被明确命中又出现在歧义引用中时，保留歧义引用的来源并合并到确定目标。
  for (const [ticketId, candidateEntry] of candidates) {
    const definiteEntry = forwardDefinite.get(ticketId) || reverseDefinite.get(ticketId);
    if (definiteEntry) mergeTicketSourceEntries(definiteEntry, candidateEntry);
  }

  const isDefinite = (ticketId) => forwardDefinite.has(ticketId) || reverseDefinite.has(ticketId);
  const forwardTargets = [...forwardDefinite.values()]
    .map((entry) => ticketTarget(entry, { ambiguous: false, sortKey: [0, 0, entry.firstOrder, entry.ticket.relativePath] }));
  const reverseTargets = [...reverseDefinite.values()]
    .map((entry) => ticketTarget(entry, {
      ambiguous: false,
      sortKey: [0, 1, entry.ticket.featureName, ticketNumberValue(entry.ticket) ?? Number.MAX_SAFE_INTEGER, entry.ticket.relativePath],
    }));
  const targets = [...forwardTargets, ...reverseTargets]
    .sort((left, right) => compareSortKeys(left.sortKey, right.sortKey));
  const candidateTargets = [...candidates.values()]
    .filter((entry) => !isDefinite(entry.ticket.id))
    .map((entry) => ticketTarget(entry, {
      ambiguous: true,
      sortKey: entry.reverseOnly
        ? [1, 1, entry.ticket.featureName, ticketNumberValue(entry.ticket) ?? Number.MAX_SAFE_INTEGER, entry.ticket.relativePath]
        : [1, 0, entry.firstOrder, entry.ticket.relativePath],
    }))
    .sort((left, right) => compareSortKeys(left.sortKey, right.sortKey));

  let status;
  if (reasons.length > 0) status = 'partial';
  else if (targets.length > 0 || candidateTargets.length > 0) status = 'found';
  else if (unresolved.length > 0) status = 'failed';
  else status = 'none';

  return {
    direction: 'commit-to-tickets',
    status,
    complete: reasons.length === 0,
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

const HISTORY_FIELD_COUNT = 9;

function isUnbornHistoryStderr(stderr) {
  return /does not have any commits yet|bad default revision|your current branch .* does not have any commits/i.test(stderr || '');
}

function evaluateCommitForTicket(metadata, ticket, snapshot) {
  const occurrences = scanCommitTicketReferences(metadata.fullMessage);
  const definiteSources = [];
  const ambiguousSources = [];
  for (const occurrence of occurrences) {
    if (occurrence.kind !== 'feature' && occurrence.kind !== 'bare') continue;
    const matches = ticketsForReference(occurrence, snapshot);
    if (!matches.some((item) => item.id === ticket.id)) continue;
    const source = {
      sourceSide: 'commit',
      origin: 'reverse',
      referenceType: occurrence.kind === 'feature' ? 'feature-ticket' : 'bare-ticket',
      reference: occurrence.raw,
      location: occurrence.location,
      context: occurrence.context,
    };
    if (matches.length === 1) definiteSources.push(source);
    else ambiguousSources.push(source);
  }
  if (definiteSources.length > 0) {
    return { definite: true, sources: definiteSources };
  }
  if (ambiguousSources.length > 0) {
    return {
      definite: false,
      sources: ambiguousSources,
      ambiguity: {
        code: 'ambiguous-ticket-reference',
        message: `提交信息中的票号引用 ${ambiguousSources[0].reference} 同时指向多张票据，无法唯一确定当前票据。`,
      },
    };
  }
  return null;
}

async function scanHistoryForTicket(target, { ticket, snapshot, gitOptions }) {
  const timeoutMs = gitOptions.historyTimeoutMs ?? GIT_LINK_HISTORY_TIMEOUT_MS;
  const maxBytes = gitOptions.historyMaxBytes ?? GIT_LINK_HISTORY_MAX_BYTES;
  const maxScan = gitOptions.historyMaxScan ?? GIT_LINK_HISTORY_MAX_SCAN;
  const limits = { timeoutMs, maxBytes, maxScan };
  if (target.targetWorktree.unborn === true) {
    return { hits: [], scannedCount: 0, bytesRead: 0, ...limits, timeout: false, byteLimit: false, commitLimit: false, error: null };
  }
  const scopeArgs = target.scopePrefix ? ['--', target.scopePrefix] : [];
  const args = ['log', '-z', `--format=tformat:${COMMIT_METADATA_FORMAT}`, ...scopeArgs];
  const cwd = target.targetWorktree.realPath;
  const hits = [];
  let scannedCount = 0;
  let hitCommitLimit = false;
  let pending = Buffer.alloc(0);
  let fields = [];

  const consume = (chunk) => {
    pending = pending.length > 0 ? Buffer.concat([pending, chunk]) : chunk;
    let offset = 0;
    while (offset < pending.length) {
      const nulIndex = pending.indexOf(0, offset);
      if (nulIndex < 0) break;
      fields.push(pending.subarray(offset, nulIndex).toString('utf8'));
      offset = nulIndex + 1;
      if (fields.length === HISTORY_FIELD_COUNT) {
        if (scannedCount >= maxScan) {
          hitCommitLimit = true;
          pending = Buffer.alloc(0);
          return 'stop';
        }
        const metadata = buildCommitMetadata(fields);
        fields = [];
        scannedCount += 1;
        if (metadata) {
          const hit = evaluateCommitForTicket(metadata, ticket, snapshot);
          if (hit) hits.push({ historyIndex: scannedCount - 1, metadata, ...hit });
        }
      }
    }
    pending = offset > 0 ? pending.subarray(offset) : pending;
    return undefined;
  };

  let outcome;
  try {
    outcome = await streamGitOutput(args, {
      cwd,
      timeoutMs,
      maxBytes,
      env: gitOptions.env,
      gitRunner: gitOptions.gitRunner,
      onStdout: consume,
    });
  } catch (error) {
    outcome = {
      stdoutBytes: 0,
      truncated: false,
      stopped: false,
      timedOut: false,
      exitCode: null,
      stderr: '',
      error: { gitCode: 'EXEC_ERROR', message: error instanceof Error ? error.message : String(error) },
    };
  }

  const base = { hits, scannedCount, bytesRead: outcome.stdoutBytes, ...limits };
  if (outcome.timedOut) {
    return { ...base, timeout: true, byteLimit: false, commitLimit: false, error: null };
  }
  if (outcome.truncated) {
    return { ...base, timeout: false, byteLimit: true, commitLimit: false, error: null };
  }
  if (outcome.error) {
    return {
      ...base,
      timeout: false,
      byteLimit: false,
      commitLimit: false,
      error: {
        code: outcome.error.gitCode === 'GIT_UNAVAILABLE' ? 'GIT_UNAVAILABLE' : 'HISTORY_READ_FAILED',
        message: outcome.error.message || 'Git 历史读取失败。',
      },
    };
  }
  if (outcome.exitCode !== 0 && !hitCommitLimit && !outcome.stopped) {
    if (isUnbornHistoryStderr(outcome.stderr)) {
      return {
        ...base, timeout: false, byteLimit: false, commitLimit: false, error: null,
      };
    }
    return {
      ...base,
      timeout: false,
      byteLimit: false,
      commitLimit: false,
      error: { code: 'HISTORY_READ_FAILED', message: outcome.stderr || `Git 历史读取失败（退出码 ${outcome.exitCode}）。` },
    };
  }
  return { ...base, timeout: false, byteLimit: false, commitLimit: hitCommitLimit, error: null };
}

function pushCommitSource(entry, source, sourceOrder) {
  entry.sources.push(source);
  entry.sourceOrders.push(sourceOrder);
}

function addCommitSource(map, hash, metadata, source, sourceOrder = 0) {
  let entry = map.get(hash);
  if (!entry) {
    entry = { hash, metadata: metadata || null, sources: [], sourceOrders: [], historyIndex: null, ambiguity: null };
    map.set(hash, entry);
  }
  if (metadata && !entry.metadata) entry.metadata = metadata;
  pushCommitSource(entry, source, sourceOrder);
  return entry;
}

function mergeCommitSourceEntries(target, incoming) {
  const pairs = [
    ...target.sources.map((source, index) => [target.sourceOrders[index] ?? SOURCE_ORDER_AFTER_TEXT, source]),
    ...incoming.sources.map((source, index) => [incoming.sourceOrders[index] ?? SOURCE_ORDER_AFTER_TEXT, source]),
  ];
  pairs.sort((left, right) => left[0] - right[0]);
  target.sources = pairs.map(([, source]) => source);
  target.sourceOrders = pairs.map(([order]) => order);
}

function compareCommitEntries(left, right) {
  const committedAtLeft = left.metadata?.committedAt ?? 0;
  const committedAtRight = right.metadata?.committedAt ?? 0;
  if (committedAtLeft !== committedAtRight) return committedAtRight - committedAtLeft;
  const orderLeft = left.historyIndex ?? Number.MAX_SAFE_INTEGER;
  const orderRight = right.historyIndex ?? Number.MAX_SAFE_INTEGER;
  if (orderLeft !== orderRight) return orderLeft - orderRight;
  return left.hash < right.hash ? -1 : left.hash > right.hash ? 1 : 0;
}

function commitTarget(entry, { ambiguous }) {
  const metadata = entry.metadata;
  return {
    kind: 'commit',
    hash: entry.hash,
    shortHash: metadata.shortHash,
    subject: metadata.subject,
    authorName: metadata.authorName,
    authorEmail: metadata.authorEmail,
    authoredAt: metadata.authoredAt,
    authoredIso: metadata.authoredIso,
    committedAt: metadata.committedAt,
    parents: metadata.parents,
    isMerge: metadata.parents.length > 1,
    ambiguous,
    ...(ambiguous && entry.ambiguity ? { ambiguity: entry.ambiguity } : {}),
    sortKey: [
      ambiguous ? 1 : 0,
      -(metadata.committedAt ?? 0),
      entry.historyIndex ?? Number.MAX_SAFE_INTEGER,
      entry.hash,
    ],
    sources: entry.sources,
  };
}

function commitUnresolvedReason(reason, reference) {
  if (reason === 'outside-project-directory') {
    return {
      code: 'outside-project-directory',
      message: `提交 ${reference} 不在当前项目目录范围内，未建立关联。`,
    };
  }
  return {
    code: 'commit-not-found',
    message: `本地 Git 无法解析提交引用 ${reference}。`,
  };
}

export async function getTicketLinks(confirmedRoot, {
  snapshot,
  bodies,
  worktreeId,
  id,
} = {}, gitOptions = {}) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new RequestError(400, '票据标识（id）无效。');
  }
  const target = await resolveGitTarget(confirmedRoot, { worktreeId, allowFallback: false }, gitOptions);
  assertReadyLinkTarget(target);
  if (!snapshot || typeof snapshot !== 'object') {
    throw new RequestError(409, '当前票据快照不可用；请先加载工作区。');
  }
  const ticket = (Array.isArray(snapshot.tickets) ? snapshot.tickets : []).find((item) => item.id === id);
  if (!ticket) {
    const error = new RequestError(404, '票据不在当前工作区快照中；可能已移动或缺失。');
    error.code = 'TICKET_NOT_FOUND';
    throw error;
  }

  const reasons = ticketSnapshotReasons(snapshot, bodies);
  const resolver = createCommitReferenceResolver(target, gitOptions);
  const definite = new Map();
  const candidates = new Map();
  const unresolved = [];
  let ticketShaReferences = 0;

  const cached = bodies && typeof bodies.get === 'function' ? bodies.get(ticket.id) : null;
  if (cached && typeof cached.markdown === 'string') {
    const occurrences = scanTicketShaReferences(cached.markdown);
    await resolver.resolveMany(occurrences.filter((occurrence) => !occurrence.crossRepo).map((occurrence) => occurrence.raw));
    let sourceOrder = 0;
    for (const occurrence of occurrences) {
      const directSourceOrder = sourceOrder;
      sourceOrder += 1;
      ticketShaReferences += 1;
      const source = {
        sourceSide: 'ticket',
        origin: 'direct',
        referenceType: occurrence.crossRepo ? 'cross-repo-commit-sha' : 'commit-sha',
        reference: occurrence.raw,
        location: occurrence.location,
        context: occurrence.context,
      };
      if (occurrence.crossRepo) {
        unresolved.push({
          ...source,
          reason: {
            code: 'out-of-local-scope',
            message: '该提交引用带其他仓库限定（或位于其他仓库链接中），超出当前项目范围，未匹配本地提交。',
          },
        });
        continue;
      }
      const resolution = await resolver.resolve(occurrence.raw);
      if (resolution.kind === 'commit') {
        addCommitSource(definite, resolution.hash, null, source, directSourceOrder);
      } else if (resolution.kind === 'ambiguous') {
        for (const hash of resolution.hashes) {
          const entry = addCommitSource(candidates, hash, null, source, directSourceOrder);
          if (!entry.ambiguity) {
            entry.ambiguity = {
              code: 'ambiguous-short-sha',
              message: `短 SHA ${occurrence.raw} 对应多个提交，无法唯一确定。`,
            };
          }
        }
      } else {
        unresolved.push({ ...source, reason: commitUnresolvedReason(resolution.reason, occurrence.raw) });
      }
    }
  }

  const history = await scanHistoryForTicket(target, {
    ticket,
    snapshot: { tickets: Array.isArray(snapshot.tickets) ? snapshot.tickets : [] },
    gitOptions,
  });
  if (history.timeout) {
    reasons.push({
      code: 'history-timeout',
      message: `历史反查超过 ${history.timeoutMs} 毫秒，已停止；结果可能不完整。`,
    });
  }
  if (history.byteLimit) {
    reasons.push({
      code: 'history-byte-limit',
      message: `历史反查原始读取量达到 ${history.maxBytes} 字节上限，已停止；结果可能不完整。`,
    });
  }
  if (history.commitLimit) {
    reasons.push({
      code: 'history-commit-limit',
      message: `历史反查已扫描最近 ${history.maxScan} 条提交，达到上限；结果可能不完整。`,
    });
  }
  if (history.error) {
    reasons.push({
      code: history.error.code === 'GIT_UNAVAILABLE' ? 'git-unavailable' : 'history-read-failed',
      message: `历史反查读取失败：${history.error.message}`,
    });
  }
  let historySourceOrder = 0;
  for (const hit of history.hits) {
    const hash = hit.metadata.hash;
    if (hit.definite) {
      const entry = addCommitSource(
        definite,
        hash,
        hit.metadata,
        hit.sources[0],
        SOURCE_ORDER_AFTER_TEXT + historySourceOrder,
      );
      if (entry.historyIndex === null) entry.historyIndex = hit.historyIndex;
      historySourceOrder += 1;
      for (const source of hit.sources.slice(1)) {
        pushCommitSource(entry, source, SOURCE_ORDER_AFTER_TEXT + historySourceOrder);
        historySourceOrder += 1;
      }
    } else {
      const entry = addCommitSource(
        candidates,
        hash,
        hit.metadata,
        hit.sources[0],
        SOURCE_ORDER_AFTER_TEXT + historySourceOrder,
      );
      if (entry.historyIndex === null) entry.historyIndex = hit.historyIndex;
      historySourceOrder += 1;
      for (const source of hit.sources.slice(1)) {
        pushCommitSource(entry, source, SOURCE_ORDER_AFTER_TEXT + historySourceOrder);
        historySourceOrder += 1;
      }
      if (!entry.ambiguity) entry.ambiguity = hit.ambiguity;
    }
  }

  // 同一提交既被直接 SHA 确定又被歧义短 SHA 命中时，保留歧义来源并合并到确定目标。
  for (const [hash, candidateEntry] of candidates) {
    const definiteEntry = definite.get(hash);
    if (definiteEntry) mergeCommitSourceEntries(definiteEntry, candidateEntry);
  }

  const definiteEntries = [...definite.values()];
  for (const entry of definiteEntries) {
    if (!entry.metadata) entry.metadata = await resolver.readMetadata(entry.hash);
  }
  const candidateEntries = [...candidates.values()].filter((entry) => !definite.has(entry.hash));
  for (const entry of candidateEntries) {
    if (!entry.metadata) entry.metadata = await resolver.readMetadata(entry.hash);
  }
  definiteEntries.sort(compareCommitEntries);
  candidateEntries.sort(compareCommitEntries);

  const targets = definiteEntries.map((entry) => commitTarget(entry, { ambiguous: false }));
  const candidateTargets = candidateEntries.map((entry) => commitTarget(entry, { ambiguous: true }));

  let status;
  if (reasons.length > 0) status = 'partial';
  else if (targets.length > 0 || candidateTargets.length > 0) status = 'found';
  else if (unresolved.length > 0) status = 'failed';
  else status = 'none';

  return {
    direction: 'ticket-to-commits',
    status,
    complete: reasons.length === 0,
    reasons,
    worktreeId: target.targetWorktree.id,
    scopePrefix: target.scopePrefix,
    source: {
      kind: 'ticket',
      id: ticket.id,
      relativePath: ticket.relativePath,
      featureName: ticket.featureName,
      ticketNumber: ticket.ticketNumber,
      title: ticket.title,
      ...(ticket.ticketType ? { ticketType: ticket.ticketType } : {}),
      ...(ticket.status ? { status: ticket.status } : {}),
    },
    targets,
    candidates: candidateTargets,
    unresolved,
    scanned: {
      historyCommits: history.scannedCount,
      historyScanLimit: history.maxScan,
      historyBytesRead: history.bytesRead,
      historyByteLimit: history.maxBytes,
      historyTimeoutMs: history.timeoutMs,
      ticketShaReferences,
    },
  };
}
