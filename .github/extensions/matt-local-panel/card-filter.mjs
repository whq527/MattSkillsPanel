import { isCompletedStatus, normalized } from './markdown.mjs';

const FILTER_STATUSES = new Set(['unfinished', 'ended', 'all', 'blocked']);

function isEndedCard(item) {
  const status = normalized(item.status);
  return status === 'wontfix'
    || ((item.kind === 'spec' || item.kind === 'map') && ['closed', 'done'].includes(status))
    || isCompletedStatus(item.ticketType, status);
}

function typeValue(item) {
  if (item.kind === 'spec' || item.kind === 'map') return item.kind;
  if (item.kind === 'ticket') return `ticket:${normalized(item.ticketType) || 'unknown'}`;
  return `kind:${normalized(item.kind) || 'unknown'}`;
}

function typeLabel(item) {
  if (item.kind === 'spec') return item.typeLabel || '规格';
  if (item.kind === 'map') return item.typeLabel || '探索地图';
  if (item.ticketType) return `Type: ${item.ticketType}`;
  return item.typeLabel || 'Type: 未记录';
}

function typeLabelForValue(value) {
  if (value === 'spec') return '规格';
  if (value === 'map') return '探索地图';
  if (value.startsWith('ticket:')) {
    const ticketType = value.slice('ticket:'.length);
    return ticketType === 'unknown' ? 'Type: 未记录' : `Type: ${ticketType}`;
  }
  return value.slice('kind:'.length) || '未知类型';
}

function ticketKey(featureName, ticketNumber) {
  if (!featureName || ticketNumber === null || ticketNumber === undefined) return null;
  const canonicalNumber = String(ticketNumber).replace(/^0+(?=\d)/, '');
  return `${featureName}\u0000${canonicalNumber}`;
}

export function deriveCardFilterView(snapshot, filters = {}) {
  const parents = snapshot.parents || [];
  const tickets = snapshot.tickets || [];
  const unowned = snapshot.unowned || [];
  const status = filters.status || 'unfinished';
  if (!FILTER_STATUSES.has(status)) throw new TypeError(`Unknown card filter status: ${status}`);

  const selectedTypes = new Set(Array.isArray(filters.types) ? filters.types : []);
  const selectedLabels = new Set(Array.isArray(filters.labels) ? filters.labels : []);
  const cards = [...parents, ...tickets];
  const matchesFacets = (item) => {
    if (selectedTypes.size && !selectedTypes.has(typeValue(item))) return false;
    if (selectedLabels.size && !(item.labels || []).some((label) => selectedLabels.has(label))) return false;
    return true;
  };
  const matchesStatus = (item) => {
    const ended = isEndedCard(item);
    if (status === 'all') return true;
    if (status === 'ended') return ended;
    if (status === 'blocked') return !ended && item.blocked === true;
    return !ended;
  };

  const targets = cards.filter((item) => matchesStatus(item) && matchesFacets(item));
  const visibleIds = new Set(targets.map((item) => item.id));

  if (status === 'blocked') {
    const blockersByKey = new Map();
    for (const ticket of tickets) {
      const key = ticketKey(ticket.featureName, ticket.ticketNumber);
      if (key === null) continue;
      if (blockersByKey.has(key)) blockersByKey.set(key, null);
      else blockersByKey.set(key, ticket);
    }

    for (const target of targets) {
      for (const number of target.blockedBy || []) {
        const blocker = blockersByKey.get(ticketKey(target.featureName, number));
        if (blocker && !isEndedCard(blocker)) visibleIds.add(blocker.id);
      }
    }
  }

  const ticketsById = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const groups = [];
  for (const parent of parents) {
    const children = (parent.childIds || [])
      .map((id) => ticketsById.get(id))
      .filter((ticket) => ticket && visibleIds.has(ticket.id));
    const showParent = visibleIds.has(parent.id);
    if (!showParent && !children.length) continue;
    groups.push({ parent, showParent, children });
  }

  const visibleUnowned = unowned.filter((ticket) => visibleIds.has(ticket.id));
  const typeOptions = new Map();
  for (const item of cards) {
    const value = typeValue(item);
    if (!typeOptions.has(value)) typeOptions.set(value, typeLabel(item));
  }
  for (const value of selectedTypes) {
    if (!typeOptions.has(value)) typeOptions.set(value, typeLabelForValue(value));
  }
  const labelOptions = new Set();
  for (const item of cards) {
    for (const label of item.labels || []) {
      if (typeof label === 'string' && label.trim()) labelOptions.add(label);
    }
  }
  for (const label of selectedLabels) labelOptions.add(label);

  return {
    groups,
    unowned: visibleUnowned,
    typeOptions: [...typeOptions].map(([value, label]) => ({ value, label })),
    labelOptions: [...labelOptions].sort((a, b) => a.localeCompare(b)),
    visibleCount: parents.filter((parent) => visibleIds.has(parent.id)).length
      + tickets.filter((ticket) => visibleIds.has(ticket.id)).length,
    totalCount: parents.length + tickets.length,
  };
}
