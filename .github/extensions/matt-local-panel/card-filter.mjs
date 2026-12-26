import { countHeaderHits, hasSearchTerms, splitSearchTerms } from './card-search.mjs';
import { isCompletedStatus, normalized } from './markdown.mjs';
import { typeVisualForValue, typeVisualOf } from './type-visual.mjs';
import {
  cardSortOf,
  latestUpdatedAt,
  orderChildren,
  orderFolderParents,
  orderGroups,
  partitionChildrenByTier,
} from './group-order.mjs';

const FILTER_STATUSES = new Set(['unfinished', 'ended', 'all', 'blocked']);

function isEndedCard(item) {
  return isCompletedStatus(item.status);
}

function typeValue(item) {
  if (item.kind === 'spec' || item.kind === 'map') return item.kind;
  if (item.kind === 'ticket') return `ticket:${normalized(item.ticketType) || 'unknown'}`;
  return `kind:${normalized(item.kind) || 'unknown'}`;
}

function typeLabel(item) {
  return typeVisualOf(item).label;
}

function typeLabelForValue(value) {
  return typeVisualForValue(value).label;
}

function ticketKey(featureName, ticketNumber) {
  if (!featureName || ticketNumber === null || ticketNumber === undefined) return null;
  const canonicalNumber = String(ticketNumber).replace(/^0+(?=\d)/, '');
  return `${featureName}\u0000${canonicalNumber}`;
}

function featureNameOf(item) {
  if (typeof item?.featureName === 'string' && item.featureName.trim()) return item.featureName.trim();
  const segments = String(item?.relativePath || '').split('/').filter(Boolean);
  if (segments[0] === '.scratch' && segments[1]) return segments[1];
  return '';
}

export function folderGroupKey(parent) {
  if (!parent) return '';
  if (parent.virtual || parent.kind === 'virtual-parent') return parent.id;
  const feature = featureNameOf(parent);
  return feature ? `feature:${feature}` : parent.id;
}

/**
 * 列表此刻能看到的卡片 id，按渲染顺序：分组内的父级与其子票，再接归属不明确区。
 * 结果行只该统计这些卡片上的命中，与卡片徽标同源。
 */
export function viewVisibleIds(view) {
  const ids = [];
  for (const group of view?.groups || []) {
    if (Array.isArray(group.parents)) {
      for (const entry of group.parents) {
        const parent = entry?.parent ?? entry;
        if (parent?.id) ids.push(parent.id);
      }
    } else if (group.showParent && group.parent?.id) {
      ids.push(group.parent.id);
    }
    for (const child of group.children || []) ids.push(child.id);
  }
  for (const item of view?.unowned || []) ids.push(item.id);
  return ids;
}

/**
 * 本次渲染真正画出来的卡片 id：在 viewVisibleIds 的基础上再去掉被折叠分组里的子票。
 * 只服务「预览是否还该留着」的判定，不参与结果行统计与首个命中。
 */
export function renderedCardIds(view, { isCollapsed = () => false } = {}) {
  const ids = [];
  for (const group of view?.groups || []) {
    const collapseKey = group.key ?? group.id ?? group.parent?.id;
    if (Array.isArray(group.parents)) {
      for (const entry of group.parents) {
        const parent = entry?.parent ?? entry;
        if (parent?.id) ids.push(parent.id);
      }
    } else if (group.showParent && group.parent?.id) {
      ids.push(group.parent.id);
    }
    if (collapseKey && isCollapsed(collapseKey)) continue;
    for (const child of group.children || []) ids.push(child.id);
  }
  for (const item of view?.unowned || []) ids.push(item.id);
  return ids;
}

/**
 * 未完成视图里，当前实际展开显示出来的已完成子票 id，按渲染顺序。
 * 分组折叠时整块子票都不显示，所以这些额外子票也不算「实际显示」。
 */
export function extraCompletedCardIds(view, { expandedCompleted = new Set(), isCollapsed = () => false } = {}) {
  const ids = [];
  for (const group of view?.groups || []) {
    const key = group.key ?? group.id ?? group.parent?.id;
    if (key && isCollapsed(key)) continue;
    for (const section of group.completedSections || []) {
      if (!expandedCompleted.has(section.parentId)) continue;
      for (const child of section.children) ids.push(child.id);
    }
  }
  return ids;
}

/**
 * 筛选后仍有资格出现在列表里的卡片 id（不受折叠或已完成区展开状态影响）。
 * 预览是否保留用它判定：折叠只隐藏卡片，不算把卡片筛掉。
 */
export function filterCandidateIds(view) {
  const ids = viewVisibleIds(view);
  const seen = new Set(ids);
  for (const group of view?.groups || []) {
    for (const section of group.completedSections || []) {
      for (const child of section.children) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        ids.push(child.id);
      }
    }
  }
  return ids;
}

/**
 * 当前列表中是否还有父票在展示子票：
 * 未折叠分组里的未完成子票，或未折叠分组里已展开的已完成子票。
 */
export function anyParentExpanded(view, { isCollapsed = () => false, expandedCompleted = new Set() } = {}) {
  for (const group of view?.groups || []) {
    const key = group.key ?? group.id ?? group.parent?.id;
    if (key && isCollapsed(key)) continue;
    if ((group.children || []).length > 0) return true;
    for (const section of group.completedSections || []) {
      if (expandedCompleted.has(section.parentId) && section.children.length > 0) return true;
    }
  }
  return false;
}

/**
 * 文本筛选：给定快照、筛选状态与工具栏里的检索文本，返回可见集合与文本筛选相关计数。
 * 只看票号与标题；命中数与 mode 无关（模式只决定输入框此刻用在筛选还是正文搜索）。
 */
export function deriveCardSearchView(snapshot, search = {}) {
  const mode = search.mode === 'search' ? 'search' : 'filter';
  // 搜索模式的词条不参与收窄可见集合：它只用来标注命中，正文命中由检索端点补上。
  const view = deriveCardFilterView(snapshot, {
    ...search,
    mode: undefined,
    text: mode === 'filter' ? search.text : undefined,
  });
  return {
    view,
    text: typeof search.text === 'string' ? search.text : '',
    mode,
    headerHits: headerHitCounts(snapshot, splitSearchTerms(search.text)),
  };
}

function headerHitCounts(snapshot, terms) {
  const hits = new Map();
  if (!hasSearchTerms(terms)) return hits;
  for (const item of [...(snapshot.parents || []), ...(snapshot.tickets || [])]) {
    const count = countHeaderHits(item, terms);
    if (count > 0) hits.set(item.id, count);
  }
  return hits;
}

export function deriveCardFilterView(snapshot, filters = {}) {
  const parents = snapshot.parents || [];
  const tickets = snapshot.tickets || [];
  const unowned = snapshot.unowned || [];
  const status = filters.status || 'unfinished';
  if (!FILTER_STATUSES.has(status)) throw new TypeError(`Unknown card filter status: ${status}`);

  const selectedTypes = new Set(Array.isArray(filters.types) ? filters.types : []);
  const selectedLabels = new Set(Array.isArray(filters.labels) ? filters.labels : []);
  // 文本筛选只匹配票号与标题，与状态、Type、Label 之间是 AND；空词条等价于没有文本筛选。
  const terms = splitSearchTerms(filters.text);
  const cards = [...parents, ...tickets];
  const matchesFacets = (item) => {
    if (selectedTypes.size && !selectedTypes.has(typeValue(item))) return false;
    if (selectedLabels.size && !(item.labels || []).some((label) => selectedLabels.has(label))) return false;
    if (hasSearchTerms(terms) && countHeaderHits(item, terms) === 0) return false;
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
  const blockers = [];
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
        if (blocker && !isEndedCard(blocker)) {
          blockers.push(blocker);
          visibleIds.add(blocker.id);
        }
      }
    }
  }

  // 纯数字词条从不命中规格与探索地图，也不作用于「被阻塞」自动带出的前置票：
  // 它们只是被带出来凑上下文的，不能反过来让一张票号不符的卡片出现在结果里。
  if (terms.length && terms.every((term) => /^\d+$/.test(term))) {
    for (const parent of parents) visibleIds.delete(parent.id);
    for (const blocker of blockers) visibleIds.delete(blocker.id);
  }

  const ticketsById = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const sort = cardSortOf(filters.sort);

  // 同目录实存父对象（spec.md / map.md）聚合到同一个文件夹大框；合成「未知父级」保持独立分组。
  const buckets = new Map();
  for (const parent of parents) {
    const virtual = Boolean(parent.virtual || parent.kind === 'virtual-parent');
    const featureName = featureNameOf(parent);
    const key = folderGroupKey(parent);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        featureName,
        virtual,
        parents: [],
      };
      buckets.set(key, bucket);
    }
    bucket.parents.push(parent);
  }

  const rawGroups = [];
  for (const bucket of buckets.values()) {
    const orderedParents = orderFolderParents(bucket.parents);
    const allChildren = [];
    const seenChildIds = new Set();
    for (const parent of orderedParents) {
      for (const childId of parent.childIds || []) {
        if (seenChildIds.has(childId)) continue;
        const ticket = ticketsById.get(childId);
        if (!ticket) continue;
        seenChildIds.add(childId);
        allChildren.push(ticket);
      }
    }

    const visibleChildren = allChildren.filter((ticket) => visibleIds.has(ticket.id));
    const { tiers: childTiers, children } = partitionChildrenByTier(visibleChildren, sort.child);

    // 仅子票命中时，只保留该命中子票实际所属的父卡（parentId）作为上下文，不强制带出同目录未命中的另一张父卡。
    const contextParentIds = new Set();
    for (const child of children) {
      if (child.parentId) {
        contextParentIds.add(child.parentId);
      } else {
        for (const parent of orderedParents) {
          if ((parent.childIds || []).includes(child.id)) contextParentIds.add(parent.id);
        }
      }
    }
    // 先把未完成状态自身会展示的父票范围定下来（不看 Type、Label、检索词）：
    // 未结束父票，以及命中未完成子票的上下文父票。只有这些父票的已完成子票
    // 才先并入候选，之后再和普通卡片一起接受 Type、Label、文本筛选。
    const statusScopeParentIds = new Set();
    if (status === 'unfinished') {
      for (const parent of orderedParents) {
        if (!isEndedCard(parent)) statusScopeParentIds.add(parent.id);
      }
      for (const child of allChildren) {
        if (isEndedCard(child)) continue;
        if (child.parentId) {
          statusScopeParentIds.add(child.parentId);
        } else {
          for (const parent of orderedParents) {
            if ((parent.childIds || []).includes(child.id)) statusScopeParentIds.add(parent.id);
          }
        }
      }
    }

    const completedSections = [];
    if (status === 'unfinished') {
      const claimedCompletedIds = new Set();
      for (const parent of orderedParents) {
        if (!statusScopeParentIds.has(parent.id)) continue;
        const completed = [];
        for (const childId of parent.childIds || []) {
          if (claimedCompletedIds.has(childId)) continue;
          const ticket = ticketsById.get(childId);
          if (!ticket || !isEndedCard(ticket)) continue;
          if (ticket.parentId && ticket.parentId !== parent.id) continue;
          if (!matchesFacets(ticket)) continue;
          claimedCompletedIds.add(childId);
          completed.push(ticket);
        }
        if (!completed.length) continue;
        const { tiers: completedTiers, children: completedChildren } = partitionChildrenByTier(completed, sort.child);
        completedSections.push({
          parentId: parent.id,
          count: completedChildren.length,
          children: completedChildren,
          childTiers: completedTiers,
        });
      }
    }

    for (const section of completedSections) contextParentIds.add(section.parentId);

    const shownParents = orderedParents
      .filter((parent) => visibleIds.has(parent.id) || contextParentIds.has(parent.id))
      .map((parent) => ({ parent, matched: visibleIds.has(parent.id) }));

    if (!shownParents.length && !children.length) continue;

    const primaryParent = orderedParents[0];
    rawGroups.push({
      id: bucket.key,
      key: bucket.key,
      featureName: bucket.featureName,
      virtual: bucket.virtual,
      relativePath: bucket.virtual
        ? (primaryParent?.relativePath || '')
        : (bucket.featureName ? `.scratch/${bucket.featureName}` : (primaryParent?.relativePath || '')),
      updatedAt: latestUpdatedAt([...orderedParents, ...allChildren]),
      parents: shownParents,
      children,
      childTiers,
      completedSections,
      totalChildCount: allChildren.length,
    });
  }

  const groups = orderGroups(rawGroups, sort.parent);

  const visibleUnowned = orderChildren(unowned.filter((ticket) => visibleIds.has(ticket.id)), sort.child);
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

  const visibleCount = groups.reduce((sum, group) => sum + group.parents.length, 0)
    + tickets.filter((ticket) => visibleIds.has(ticket.id)).length;

  return {
    groups,
    unowned: visibleUnowned,
    typeOptions: [...typeOptions].map(([value, label]) => ({ value, label })),
    labelOptions: [...labelOptions].sort((a, b) => a.localeCompare(b)),
    visibleCount,
    totalCount: parents.length + tickets.length,
  };
}
