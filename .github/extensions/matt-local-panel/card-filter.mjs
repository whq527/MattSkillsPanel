import { isCompletedStatus, normalized } from './markdown.mjs';

function isEndedCard(item) {
  const status = normalized(item.status);
  return status === 'wontfix'
    || ((item.kind === 'spec' || item.kind === 'map') && status === 'closed')
    || isCompletedStatus(item.ticketType, status);
}

function matchesFilter(item, mode) {
  if (mode === 'all') return true;
  const ended = isEndedCard(item);
  return mode === 'ended' ? ended : !ended;
}

export function deriveCardFilterView(snapshot, mode = 'unfinished') {
  const parents = snapshot.parents || [];
  const tickets = snapshot.tickets || [];
  const ticketsById = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const groups = [];
  let visibleParents = 0;
  let visibleTickets = 0;

  for (const parent of parents) {
    const children = (parent.childIds || [])
      .map((id) => ticketsById.get(id))
      .filter(Boolean)
      .filter((ticket) => matchesFilter(ticket, mode));
    const showParent = matchesFilter(parent, mode);
    if (!showParent && !children.length) continue;

    if (showParent) visibleParents += 1;
    visibleTickets += children.length;
    groups.push({ parent, showParent, children });
  }

  const unowned = (snapshot.unowned || []).filter((ticket) => matchesFilter(ticket, mode));
  visibleTickets += unowned.length;

  return {
    groups,
    unowned,
    visibleCount: visibleParents + visibleTickets,
    totalCount: parents.length + tickets.length,
  };
}
