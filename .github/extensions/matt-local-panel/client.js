import { buildActionPrompt, buildMapAdvancePrompt, buildMapToSpecPrompt, buildParentClosePrompt, buildSpecImplementPrompt, buildSpecSplitPrompt, buildSpecSupplementPrompt, buildShortcutPrompt, handoffTimestamp } from './actions.mjs';
import {
  buildCopyPrompt, buildForClipboard, buildTemplateDiscussionPrompt, buildTodoDiscussionPrompt, ENTRY_CARD_COPY,
} from './prompts.mjs';
import { classifyRefreshChange } from './refresh-change.mjs';
import {
  anyParentExpanded, deriveCardFilterView, extraCompletedCardIds, filterCandidateIds, renderedCardIds, viewVisibleIds,
} from './card-filter.mjs';
import {
  applyBodySearchResult, applySnapshotStale, beginBodySearch, beginBodySearchAfterRead, bodyHitHits, bodySearchBusy,
  bodySearchSummary, createBodySearchState, searchControlsUsable, switchToAllResults,
} from './card-search-state.mjs';
import { BODY_SEARCH_DEBOUNCE_MS, createDebounce } from './card-search-debounce.mjs';
import { splitSearchTerms } from './card-search.mjs';
import {
  CARD_SORT_BY_OPTIONS, CARD_SORT_DIRECTION_OPTIONS, CARD_SORT_GROUP_KEYS, cardSortOf, sortNote, updateCardSort,
} from './group-order.mjs';
import { previewRetained, primarySearchHitId } from './card-search-keyboard.mjs';
import { splitTextByTerms } from './markdown-highlight.mjs';
import {
  TICK_ANCHOR_RATIO, resolveScrollbarRail, scrollExtent, tickPlacement, tickRatioForOffset, tickSamples,
} from './scrollbar-metrics.mjs';
import { tickRailWidth } from './tick-rail-state.mjs';
import {
  PRIMARY_VIEWS, buildDocReferencePrompt, createDocsViewState, docDirectory, docPreviewMarkdown,
  docsFilteredSummaryText, docsSummaryText, filterDocGroups, filterDocsByFeature, findDocByPath,
  formatDocMtime, formatDocSize, planFeatureDocsJump, resetDocsViewState,
} from './docs-view-state.mjs';
import {
  TODO_FILTERS, TODO_FILTER_LABELS, applyTodoConflictLatest, applyTodoList, applyTodoRoot, beginTodoConflict,
  beginTodoEdit, cancelTodoDelete, cancelTodoEdit, clearTodoSelection, createTodoViewState, dismissTodoConflict,
  failTodoConflict, firstTodoErrorLine, groupTodoItems, isTodoConflict, prepareTodoCreate, prepareTodoDelete,
  prepareTodoPatch, requestTodoDelete, resetTodoViewState, selectAllTodoVisible, setTodoDiscussion, setTodoFilter,
  todoCanDiscuss, todoCanWrite, todoCardView, todoConflictRetry, todoConflictView, todoCounts,
  todoDiagnosticSummary, todoEmptyMessage, todoPromptItems, todoRepairPrompt, todoSelectedItems,
  todoSelectionSummary, todoSourceCopyText, todoSourceLines, todoWriteFailed,
  todoWriteSucceeded, toggleTodoSelection, updateTodoEdit,
} from './todo-view-state.mjs';
import {
  DEFAULT_WORKTREE_FALLBACK_MESSAGE, GIT_DIFF_SCOPE_LABELS, GIT_NARROW_HINT_TEXT, GIT_STATUS_CODE_LABELS,
  GIT_TARGET_WORKTREE_CHANGED_MESSAGE,
  applyGitSnapshot, applyGitWorktreeFallback, applyGitWorktreeSwitch,
  applySharedGitWorktreeChange, beginGitRequest, beginGitSnapshotRequest,
  buildCommitSummaryCopyText, canOpenUncommittedEntry, clampGitSplit,
  createGitTargetContext, createGitViewState, fallbackSharedGitWorktree, filterUncommittedGroups,
  getSharedGitTargetQuery, isSharedGitTargetRequestCurrent,
  findObservedWorktree, formatGitBranchLabel, formatGitFullTime, formatGitRelativeTime,
  formatGitScopeBadge, formatWorktreeLabel, getDefaultGitSplit, getEffectiveGitSubtab,
  getGitBranchCopyText, getOppositeUncommittedScope, getWorktreeBadges,
  getWorktreePopoverItemOptions, invalidateGitCaches, isGitRequestCurrent, isObservingOtherWorktree, isWorktreeUnavailableError,
  markGitPromptResultCopied, markGitViewStale, parseConflictTextLines, parsePlainTextLines, parseUnifiedDiff,
  reconcileSelectedCommit, reconcileSelectedCommitFile, reconcileSelectedEntry,
  resetGitViewState, shouldLoadGitHistory, shouldLoadGitOnEnter, shouldShowWorktreeSwitcher, sliceCommitRefs,
  selectGitCommit as selectGitCommitTarget, selectGitFile, splitGitPath, stageGitPromptResult,
  setSharedGitViewportWide, summarizeGitStatus, switchSharedGitProject, switchSharedGitWorktree,
} from './git-view-state.mjs';
import {
  buildGitPromptFeedback, getGitPromptAction, getGitPromptModel, isGitPromptResultInvalidated,
} from './git-prompt-model.mjs';
import { directoryControlState, workspaceLabel } from './directory-control.mjs';
import {
  applyGitTicketLinkCommitDetail,
  applyGitTicketLinkFileDiff,
  applyGitTicketLinkLookup,
  beginGitTicketLinkLookup,
  createGitTicketLinkViewState,
  dropGitTicketLinkSource,
  failGitTicketLinkCommitDetail,
  failGitTicketLinkFileDiff,
  failGitTicketLinkLookup,
  getGitTicketLinkLauncher,
  getGitTicketLinkView,
  leaveGitTicketLinkView,
  openGitTicketLinkBrowse,
  openGitTicketLinkTarget,
  prepareGitTicketLinkSource,
  resetGitTicketLinkSplit,
  selectGitTicketLinkCommit,
  selectGitTicketLinkFile,
  setGitTicketLinkSplit,
  syncGitTicketLinkTarget,
  toggleGitTicketLinkMeta,
  toggleGitTicketLinkWrap,
} from './git-link-view-state.mjs';
import {
  applyGitCommitLinkLookup,
  applyGitLinkTicketPreview,
  beginGitCommitLinkLookup,
  createGitLinkViewState,
  dropGitLinkSource,
  failGitCommitLinkLookup,
  failGitLinkTicketPreview,
  getGitLinkLauncher,
  getGitLinkView,
  leaveGitLinkView,
  openGitLinkBrowse,
  openGitLinkTarget,
  prepareGitCommitLinkSource,
  resetGitLinkSplit,
  selectGitLinkTicket,
  setGitLinkSplit,
  syncGitCommitLinkTarget,
} from './git-link-view-state.mjs';
import { moveProjectTabStep, NO_PROJECT_LABEL, projectRootKey, sanitizeProjectOrder, shouldShowResetProjectOrder, visibleProjectTabs } from './project-tabs.mjs';
import { createProjectBadgeQueue } from './project-tabs.mjs';
import { moveProjectTabToIndex, projectDragInsertionIndex } from './project-tabs.mjs';
import { formatDocumentTitle } from './tab-instance.mjs';
import { noticeDismissPolicy, noticeKindFor } from './notice-state.mjs';
import { placeCardFilterMenu } from './filter-menu-position.mjs';
import {
  captureListAnchor, resolveListScrollAnchor,
} from './list-scroll-anchor.mjs';
import {
  FONT_SIZE_SPECS,
  MANUAL_CLIPBOARD_COPY_REQUIRED,
  createHostSession,
  createPreferenceCoordinator,
} from './panel-host.mjs';
import { typeVisualForValue, typeVisualOf } from './type-visual.mjs';
import {
  BACK_TO_PARENT_BUTTON_SIZE,
  BACK_TO_PARENT_STACK_GAP,
  computeBackToParentScrollTop,
  computeJumpToLastChildScrollTop,
  resolveBackToParentTarget,
  resolveGroupParentTarget,
  resolveScrollBehavior,
} from './back-to-parent.mjs';

let host = null;
let preferenceCoordinator = null;
let hostDisposers = [];
let workspaceLoadSeq = 0;
// 字号滑块每次 input 都发请求意味着每次拖动都在做 POST + 原子写盘；这里按字段攒约 200ms。
const FONT_SIZE_SAVE_DEBOUNCE_MS = 200;
const fontSizeSaveDebounces = [];
// 项目标签拖动：鼠标/触控笔超过 6px 才拿起；触屏按住约 450ms 才拿起，之前横滑交给原生滚动。
const PROJECT_DRAG_THRESHOLD_PX = 6;
const PROJECT_TOUCH_LONG_PRESS_MS = 450;
const PROJECT_CLICK_SUPPRESS_MS = 350;
const PROJECT_TOUCH_SWIPE_SUPPRESS_MS = 500;
const PROJECT_DRAG_VIEWPORT_SLOP_X = 2;
const PROJECT_DRAG_VIEWPORT_SLOP_Y = 8;

const directoryActionsToggle = document.getElementById('directory-actions-toggle');
const openProjectDirectoryButton = document.getElementById('open-project-directory');
const resetProjectOrderButton = document.getElementById('reset-project-order');
const directoryMenu = document.getElementById('directory-menu');
const projectStrip = document.getElementById('project-strip');
const stripLeftArrow = document.getElementById('strip-left');
const stripRightArrow = document.getElementById('strip-right');
const projectTabsTrack = document.getElementById('project-tabs-track');
const projectTabsViewport = document.getElementById('project-tabs-viewport');
const manualRootButton = document.getElementById('manual-root');
const initializeButton = document.getElementById('initialize-project');
const refreshButton = document.getElementById('refresh-workspace');
const promptTemplatesButton = document.getElementById('prompt-templates');
const skillsButton = document.getElementById('skills');
const skillView = document.getElementById('skill-view');
const skillList = document.getElementById('skill-list');
const skillError = document.getElementById('skill-error');
const closeSkillViewButton = document.getElementById('close-skill-view');
const skillDetail = document.getElementById('skill-detail');
const skillDetailHeading = document.getElementById('skill-detail-heading');
const skillDetailCommand = document.getElementById('skill-detail-command');
const skillDetailError = document.getElementById('skill-detail-error');
const skillDetailToc = document.getElementById('skill-detail-toc');
const skillDetailBody = document.getElementById('skill-detail-body');
const skillDetailLang = document.getElementById('skill-detail-lang');
const closeSkillDetailButton = document.getElementById('close-skill-detail');
const panelSettingsButton = document.getElementById('panel-settings');
const panelSettingsDialog = document.getElementById('panel-settings-dialog');
const closePanelSettingsButton = document.getElementById('close-panel-settings');
const closePanelSettingsBottomButton = document.getElementById('close-panel-settings-bottom');
const resetPanelFontSizeButton = document.getElementById('reset-panel-font-size');
const panelFontSizeInput = document.getElementById('panel-font-size');
const panelFontSizeValue = document.getElementById('panel-font-size-value');
const panelFontSizeError = document.getElementById('panel-font-size-error');
const panelThemeOptions = document.getElementById('panel-theme-options');
const requirementButton = document.getElementById('new-requirement');
const bugButton = document.getElementById('new-bug');
const handoffButton = document.getElementById('handoff');
const fixateButton = document.getElementById('fixate');
const suggestionReviewButton = document.getElementById('suggestionReview');
const checkupButton = document.getElementById('checkup');
const entryChooser = document.getElementById('entry-chooser');
const closeEntryChooserButton = document.getElementById('close-entry-chooser');
const pathDialog = document.getElementById('path-dialog');
const rootForm = document.getElementById('root-form');
const rootInput = document.getElementById('root-path');
const browseRootButton = document.getElementById('browse-root');
const directoryBrowser = document.getElementById('directory-browser');
const browserRecent = document.getElementById('browser-recent');
const browserRoots = document.getElementById('browser-roots');
const browserUpButton = document.getElementById('browser-up');
const browserBreadcrumbs = document.getElementById('browser-breadcrumbs');
const browserStatus = document.getElementById('browser-status');
const browserList = document.getElementById('browser-list');
const confirmButton = document.getElementById('confirm-root');
const closePathDialogButton = document.getElementById('close-path-dialog');
const cancelRootButton = document.getElementById('cancel-root');
const notice = document.getElementById('notice');
const noticeRegion = document.getElementById('notice-region');
const noticeDismiss = document.getElementById('notice-dismiss');
const noticeAnnouncer = document.getElementById('notice-announcer');
const reorderAnnouncer = document.getElementById('reorder-announcer');
const replyToggle = document.getElementById('reply-toggle');
const explainAndRecord = document.getElementById('explainAndRecord');
const toolbarMore = document.getElementById('toolbar-more');
const toolbarMoreToggle = document.getElementById('toolbar-more-toggle');
const toolbarMoreMenu = document.getElementById('toolbar-more-menu');
const workspaceView = document.getElementById('workspace-view');
const sessionBoundary = document.getElementById('session-boundary');
const snapshotStale = document.getElementById('snapshot-stale');
const objectList = document.getElementById('object-list');
// 宽版面只有票据列表在 .list-scroll 内滚动；窄版面它不滚动，整页滚动照旧。
const listScroll = document.querySelector('#workspace-view .list-scroll');
// 刻度浮层挂在这两层上（滚动容器的上级），因此不会被滚走。
const listPanel = listScroll?.closest('.list-panel') ?? listScroll;
const childNavControls = document.getElementById('child-nav-controls');
const backToParentButton = document.getElementById('back-to-parent');
const jumpToLastChildButton = document.getElementById('jump-to-last-child');
const listScrollTop = () => (listScroll ? listScroll.scrollTop : objectList.scrollTop);
const setListScrollTop = (value) => {
  if (listScroll) listScroll.scrollTop = value;
  objectList.scrollTop = value;
};
const readErrors = document.getElementById('read-errors');
const listSummary = document.getElementById('list-summary');
const childrenMasterToggle = document.getElementById('toggle-all-children');
const cardFilterControls = document.getElementById('card-filter-controls');
const cardSearchInput = document.getElementById('card-search-input');
const cardSearchModes = document.getElementById('card-search-modes');
const cardSearchClear = document.getElementById('card-search-clear');
const bodySearchStatusLine = document.getElementById('body-search-status');
const bodySearchResult = document.getElementById('body-search-result');
const bodySearchCounts = document.getElementById('body-search-counts');
const bodySearchSwitchAll = document.getElementById('body-search-switch-all');
const preview = document.getElementById('preview');
const previewPanel = preview.closest('.preview-panel');
const previewActions = document.getElementById('preview-actions');
const columns = document.querySelector('#workspace-view .columns');
const previewHeading = document.getElementById('preview-heading');
const returnToListButton = document.getElementById('return-to-list');
const promptTemplateView = document.getElementById('prompt-template-view');
const promptTemplateList = document.getElementById('prompt-template-list');
const promptTemplateName = document.getElementById('prompt-template-name');
const promptTemplateImpact = document.getElementById('prompt-template-impact');
const promptTemplateFilePath = document.getElementById('prompt-template-file-path');
const promptTemplateEditor = document.getElementById('prompt-template-editor');
const promptTemplatePreview = document.getElementById('prompt-template-preview');
const promptTemplatePreviewError = document.getElementById('prompt-template-preview-error');
const promptTemplatePreviewButton = document.getElementById('prompt-template-preview-button');
const promptTemplateDiscussButton = document.getElementById('prompt-template-discuss');
const promptTemplateSaveButton = document.getElementById('prompt-template-save');
const promptTemplateCancelButton = document.getElementById('prompt-template-cancel');

const primaryTabs = document.getElementById('primary-tabs');
const primaryTabButtons = [...primaryTabs.querySelectorAll('[data-primary-view]')];
const docsView = document.getElementById('docs-view');
const docsError = document.getElementById('docs-error');
const docsColumns = document.getElementById('docs-columns');
const docsSummary = document.getElementById('docs-summary');
const docsFilterForm = document.getElementById('docs-filter');
const docsFilterInput = document.getElementById('docs-filter-input');
const docsFilterClear = document.getElementById('docs-filter-clear');
const docsListScroll = document.getElementById('docs-list-scroll');
const docsTree = document.getElementById('docs-tree');
const docsPreview = document.getElementById('docs-preview');
const docsPreviewHeading = document.getElementById('docs-preview-heading');
const docsReturnButton = document.getElementById('docs-return-to-list');
const gitView = document.getElementById('git-view');
const gitLinkView = document.getElementById('link-view');
const ticketLinkView = document.getElementById('ticket-link-view');
const todosView = document.getElementById('todos-view');
const todosFilters = document.getElementById('todos-filters');
const todosSummary = document.getElementById('todos-summary');
const todosDiscussionToggle = document.getElementById('todos-discussion-toggle');
const todosError = document.getElementById('todos-error');
const todosList = document.getElementById('todos-list');
const todosQuickForm = document.getElementById('todos-quick-add');
const todosQuickInput = document.getElementById('todos-quick-title');
const todosQuickSubmit = document.getElementById('todos-quick-submit');
const todosQuickError = document.getElementById('todos-quick-error');
const todosDiscussionBar = document.getElementById('todos-discussion-bar');
const todosSelectedCount = document.getElementById('todos-selected-count');
const todosHiddenCount = document.getElementById('todos-hidden-count');
const todosSelectAll = document.getElementById('todos-select-all');
const todosClearSelection = document.getElementById('todos-clear-selection');
const todosCopyDiscussion = document.getElementById('todos-copy-discussion');
const todoDeleteDialog = document.getElementById('todo-delete-dialog');
const todoDeleteTitle = document.getElementById('todo-delete-title');
const todoDeleteCancel = document.getElementById('todo-delete-cancel');
const todoDeleteConfirm = document.getElementById('todo-delete-confirm');
const todoConflictDialog = document.getElementById('todo-conflict-dialog');
const todoConflictHeading = document.getElementById('todo-conflict-heading');
const todoConflictMessage = document.getElementById('todo-conflict-message');
const todoConflictColumns = document.getElementById('todo-conflict-columns');
const todoConflictError = document.getElementById('todo-conflict-error');
const todoConflictDismissButton = document.getElementById('todo-conflict-dismiss');
const todoConflictRetryButton = document.getElementById('todo-conflict-retry');

const FONT_SIZE_ELEMENTS = {
  baseFontSize: { input: panelFontSizeInput, output: panelFontSizeValue },
  cardTitleFontSize: {
    input: document.getElementById('card-title-font-size'),
    output: document.getElementById('card-title-font-size-value'),
  },
  cardLabelFontSize: {
    input: document.getElementById('card-label-font-size'),
    output: document.getElementById('card-label-font-size-value'),
  },
};
const FONT_SIZE_PREFERENCES = FONT_SIZE_SPECS.map((spec) => ({
  ...spec,
  input: FONT_SIZE_ELEMENTS[spec.id].input,
  output: FONT_SIZE_ELEMENTS[spec.id].output,
}));
let snapshot = null;
let cardFilters = { status: 'unfinished', types: [], labels: [] };
// 排序选择随刷新保留；重新打开面板、手动确认目录、切换工作区时回到默认（父票按更新倒序、子票按编号正序）。
const DEFAULT_CARD_SORT = cardSortOf();
let cardSort = cardSortOf();
// 状态胶囊常驻；其余筛选（Type / Label）与排序默认折叠，排序在展开区中再独立折叠一层。
let cardFilterSections = { extra: false, sort: false };
let cardFilterExtraMenu = null;
// 检索词与模式随刷新保留，寿命与折叠状态一致；重新打开面板、手动确认目录、切换工作区时清空回到筛选。
let cardSearch = { text: '', mode: 'filter' };
// 正文检索的命中与在途请求序号；命中标记由 bodyHitHits 决定是否展示。
let bodySearch = createBodySearchState();
let promptConfiguration = null;
let promptCatalog = [];
let selectedPromptTemplate = null;
let promptDraft = '';
let promptBaseline = '';
let previewedDraft = null;
let promptPreviewRequest = 0;
let promptEditorBusy = false;
const collapsedParents = new Set();
// 未完成模式下每个目录的「已完成 N」展开状态；折叠分组不丢，切全局状态或换工作区才清。
const expandedCompletedGroups = new Set();
function resetListExpansion() {
  collapsedParents.clear();
  expandedCompletedGroups.clear();
}
// 全局状态切换时由 renderListAtAnchor 临时带入的阅读锚点；undefined 表示普通重画仍按 scrollTop 原样保留。
let pendingListScrollAnchor;
let selectedId = null;
let selectedContentHash = null;
let narrowPreviewOpen = false;
let savedListScrollTop = 0;
let savedWindowScrollY = 0;
let previewRequest = 0;
// 预览重画要拿上次读到的正文：高亮是「同一份正文的另一种呈现」，不重新读盘。
let selectedPreviewMarkdown = null;
let busy = false;
let directoryMenuTrigger = null;
let entryChooserOpen = false;
const SKILL_DEFAULT_LANGUAGE = 'zh';
let activeSkillDetail = null;
let skillDetailTrigger = null;
let skillListScrollTop = 0;
let detailRequest = 0;
// 一级视图：「任务」「文档」「Git」「待办」各自的状态互不影响；切换只改可见性，不重置任何一侧。
let primaryView = 'tasks';
const docsState = createDocsViewState();
const gitState = createGitViewState();
const todoState = createTodoViewState();
// Git 提示词与共享目标日志上下文：镜像已加载快照、当前选择与待用复制结果；不轮询、不复制前复核。
const gitTargetContext = createGitTargetContext({ projectRoot: null });
let gitPromptBusyId = null;
let gitPromptSeq = 0;
const gitLinkState = createGitLinkViewState({ projectRoot: null, isWide: !isNarrowCanvas() });
let gitLinkAbortController = null;
let linkActiveSplitterDrag = null;
const gitTicketLinkState = createGitTicketLinkViewState({ projectRoot: null, isWide: !isNarrowCanvas() });
// 提示词与双向关联共用同一个目标上下文实例；项目、工作树、刷新与宽窄栏生命周期都经它驱动。
const gitSharedContext = { targetContext: gitTargetContext, gitLinkState, ticketLinkState: gitTicketLinkState };
let ticketLinkAbortController = null;
let ticketLinkDetailAbortController = null;
let ticketLinkDiffAbortController = null;
let ticketLinkActiveSplitterDrag = null;
const GIT_HISTORY_SEARCH_DEBOUNCE_MS = 300;
const GIT_HISTORY_PAGE_SIZE = 50;
let gitStatusAbortController = null;
let gitDiffAbortController = null;
let gitCommitsAbortController = null;
let gitCommitDetailAbortController = null;
let gitCommitDiffAbortController = null;
let gitActiveSplitterDrag = null;
let gitRenderedNarrow = null;
const gitHistorySearchDebounce = createDebounce(GIT_HISTORY_SEARCH_DEBOUNCE_MS, () => {
  void loadGitCommits({ reset: true });
});
let tasksViewScroll = { list: 0, preview: 0, window: 0 };
let docsViewScroll = { preview: 0 };
let todosViewScroll = { window: 0 };
let todoRecoveryScrollKey = null;

function isNarrowCanvas() {
  return window.matchMedia('(max-width: 800px)').matches;
}

function updateResponsiveView() {
  const showPreviewOnly = isNarrowCanvas() && narrowPreviewOpen;
  columns.classList.toggle('preview-view', showPreviewOnly);
  returnToListButton.hidden = !showPreviewOnly;
  scheduleBackToParent();
}

function returnToList() {
  narrowPreviewOpen = false;
  updateResponsiveView();
  const selectedButton = [...objectList.querySelectorAll('[data-object-id]')]
    .find((button) => button.dataset.objectId === selectedId);
  if (selectedButton && !selectedButton.closest('[hidden]')) selectedButton.focus({ preventScroll: true });
  else objectList.focus({ preventScroll: true });
  setListScrollTop(savedListScrollTop);
  if (isNarrowCanvas()) window.scrollTo(0, savedWindowScrollY);
}

// #09：轨道宽度取一次系统滚动条宽度。自定义滚动条常驻，所以「滚动条出现/消失」
// 不再改变内容区宽度；换缩放或系统设置时重新量一次，保证与同屏其它原生滚动条同粗细。
// #10 的刻度浮层要量位置：缺 ResizeObserver 的环境直接不画，正文与卡片照常可用。
const canPaintTicks = typeof window.ResizeObserver === 'function';

function systemScrollbarWidth() {
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:absolute;top:-100px;left:-100px;width:100px;height:100px;'
    + 'overflow:scroll;visibility:hidden;pointer-events:none;';
  document.body.appendChild(probe);
  const width = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return width > 0 ? width : null;
}

function applyScrollbarRailWidth() {
  const { width } = resolveScrollbarRail({ systemWidth: systemScrollbarWidth() });
  tickRailWidth.px = width;
  document.documentElement.style.setProperty('--scrollbar-rail-size', `${width}px`);
}

// #10 命中刻度：#09 的轨道是原生滚动条，画不进 DOM，所以在轨道左边叠一条只画刻度的浮层。
// 浮层挂在滚动容器外面那一层（面板 / 页面根），所以不会被内容滚走；它用 absolute 定位到轨道位置，
// 浮层本身 pointer-events: none，只有刻度自己接点击，正文与卡片的点击区域一点没变。
// 刻度是纯指示层：aria-hidden、无 tabindex、无 role，读屏仍只读到正文命中与卡片命中标记。
const TICK_RAIL_CLASS = 'tick-rail';
// 预览与列表面板各挂一块浮层，按各自的滚动容器登记：互不覆盖，点击也各走各的。
const tickRails = new Map();
// 一帧只重算一次：滚动、改尺寸、重画都走同一个排队口。
let tickFrame = 0;

function makeTickLayer(className = TICK_RAIL_CLASS) {
  const layer = makeElement('div', className);
  layer.setAttribute('aria-hidden', 'true');
  layer.hidden = true;
  return layer;
}

// 一块浮层记住自己的滚动容器与点击换算：位置、刻度、点击都只认这两个值，不再按名字分支。
function tickRail(host, scroller, { fixed = false } = {}) {
  if (!canPaintTicks || !host || !scroller) return null;
  let rail = tickRails.get(scroller);
  if (rail) return rail;
  const layer = makeTickLayer(fixed ? `${TICK_RAIL_CLASS} ${TICK_RAIL_CLASS}--window` : TICK_RAIL_CLASS);
  rail = { host, scroller, layer, marks: [], context: null };
  layer.addEventListener('click', (event) => {
    const mark = event.target.closest('[data-tick-ratio]');
    if (!mark || !layer.contains(mark)) return;
    pickTick(mark, rail);
  });
  host.appendChild(layer);
  tickRails.set(scroller, rail);
  return rail;
}

// 浮层位置 = 滚动容器在 host 里的位置：宽度取 #09 量到的轨道宽度，正好盖住滚动条，
// 纵向与滚动容器的可视区对齐；滚动只移动内容，浮层不动。
function placeTickLayer(rail) {
  const { layer, scroller } = rail;
  layer.style.top = `${scroller.offsetTop}px`;
  layer.style.left = `${scroller.offsetLeft + scroller.clientLeft + scroller.clientWidth}px`;
  layer.style.width = `${tickRailWidth.px}px`;
  layer.style.height = `${scroller.clientHeight}px`;
}

// 刻度浮层只有在「有容器、有 scroller、有可写 layer」时才可用。
// tickRail 在 canPaintTicks 为假或 host/scroller 缺失时返回 null，但缓存里也可能留下不完整的记录。
function usableRail(rail) {
  return rail && rail.layer && typeof rail.layer.replaceChildren === 'function' ? rail : null;
}

// 刻度只描述位置：每块是一个带 data-tick-ratio 的 span，点击后由 pickTick 换算回滚动位置。
function paintTicks(rail, samples, railHeight) {
  if (!usableRail(rail)) return;
  const marks = samples.map((sample) => {
    const { top, size } = tickPlacement({ ratio: sample.ratio, railHeight, more: sample.more });
    const mark = makeElement('span', 'tick-mark');
    mark.dataset.tickRatio = String(sample.ratio);
    if (sample.more) mark.classList.add('tick-mark--more');
    mark.style.top = `${top}px`;
    mark.style.height = `${size}px`;
    return mark;
  });
  rail.marks = marks;
  rail.layer.replaceChildren(...marks);
  rail.layer.hidden = marks.length === 0;
}

function clearTicks(rail) {
  if (!rail) return;
  rail.marks = [];
  rail.context = null;
  rail.layer.replaceChildren();
  rail.layer.hidden = true;
}

function clearAllTickRails() {
  for (const rail of tickRails.values()) clearTicks(rail);
}

// 一处内容位置 → 轨道比例。内容总高为 0 的容器没有可画的刻度，返回 null 由调用方丢掉。
function tickRatios(offsets, contentHeight) {
  if (!(contentHeight > 0)) return [];
  return offsets.map((offset) => tickRatioForOffset({ offset, contentHeight }));
}

// 宽版面：预览刻度贴在预览内部滚动条的左侧，纵向覆盖可视区。
function paintPreviewRail(scroller) {
  const rail = usableRail(tickRail(previewPanel, scroller));
  const marks = activeHitMarks();
  if (!rail || !marks.length) {
    clearTicks(rail);
    return;
  }
  const contentTop = scroller.getBoundingClientRect().top - scroller.scrollTop;
  const ratios = tickRatios(
    marks.map((mark) => mark.getBoundingClientRect().top - contentTop),
    scroller.scrollHeight,
  );
  if (!ratios.length) {
    clearTicks(rail);
    return;
  }
  placeTickLayer(rail);
  rail.context = { scroller, extent: scrollExtent(scroller) };
  paintTicks(rail, toSamples(ratios), scroller.clientHeight);
}

// 窄版面：预览随整页滚动，沿窗口右侧给出同一组刻度，位置按整页文档比例换算。
// 只有窄版面的预览视图才显示：列表视图里预览已不可见，刻度跟着收起。
function paintWindowRail() {
  const rail = usableRail(tickRail(document.body, window, { fixed: true }));
  const marks = narrowPreviewOpen && rail ? activeHitMarks() : [];
  if (!rail || !marks.length) {
    clearTicks(rail);
    return;
  }
  const viewport = { scrollHeight: document.documentElement.scrollHeight, clientHeight: window.innerHeight };
  const ratios = tickRatios(marks.map((mark) => mark.getBoundingClientRect().top + window.scrollY), viewport.scrollHeight);
  if (!ratios.length) {
    clearTicks(rail);
    return;
  }
  const { layer } = rail;
  layer.style.top = `${window.scrollY}px`;
  layer.style.left = `${Math.max(0, document.documentElement.clientWidth)}px`;
  layer.style.width = `${tickRailWidth.px}px`;
  layer.style.height = `${viewport.clientHeight}px`;
  rail.context = { scroller: window, extent: scrollExtent(viewport) };
  paintTicks(rail, toSamples(ratios), viewport.clientHeight);
}

// tickSamples 只做抽样，比例本来就跟着样本走：这里把样本的位置还原成比例。
function toSamples(ratios) {
  return tickSamples(ratios).map((sample) => ({ ratio: sample.offset, more: sample.more }));
}

// 列表面板刻度：只给带命中标记的卡片画，位置取卡片相对滚动内容的偏移，列表重排后重算。
function paintListRail() {
  const rail = usableRail(listScroll ? tickRail(listPanel, listScroll) : null);
  const cards = [...objectList.querySelectorAll('.object-card--hit[data-object-id]')];
  if (!rail || !cards.length) {
    clearTicks(rail);
    return;
  }
  const contentTop = listScroll.getBoundingClientRect().top - listScroll.scrollTop;
  const ratios = tickRatios(
    cards.map((card) => card.getBoundingClientRect().top - contentTop),
    listScroll.scrollHeight,
  );
  if (!ratios.length) {
    clearTicks(rail);
    return;
  }
  placeTickLayer(rail);
  rail.context = { scroller: listScroll, extent: scrollExtent(listScroll) };
  paintTicks(rail, toSamples(ratios), listScroll.clientHeight);
}

function refreshTickRails() {
  try {
    paintListRail();
    const scroller = previewTarget();
    if (scroller === window) {
      clearTicks(tickRails.get(preview));
      paintWindowRail();
    } else {
      clearTicks(tickRails.get(window));
      paintPreviewRail(scroller);
    }
  } catch (error) {
    // 刻度只是指示层：量位置失败就当作没有刻度，正文与卡片照常可用。
    if (window.__mlpDiag) console.debug('[mlp-diag] tick rails failed', error);
    clearAllTickRails();
  }
}

// 滚动与改尺寸都只排队一帧：刻度跟着位置重算，但不进键盘路径。
function scheduleTickRails() {
  if (tickFrame) return;
  tickFrame = requestAnimationFrame(() => {
    tickFrame = 0;
    refreshTickRails();
  });
}

// 点击刻度：按比例滚到对应位置。预览、列表、整页共用同一条换算，
// 于是「点完」的那一刻刻度正落在指针下方，选中卡片与预览内容都不变。
function pickTick(mark, rail) {
  const ratio = Number(mark.dataset.tickRatio);
  if (!Number.isFinite(ratio) || !rail.context) return;
  rail.context.scroller.scrollTo({ top: ratio * rail.context.extent, left: 0 });
}

// 展开子票左侧「回到父票」浮动按钮：单按钮按当前可视区所处的展开子票范围动态定位与切换目标。
let activeBackToParentTarget = null;
let backToParentFrame = 0;

function hideBackToParent() {
  activeBackToParentTarget = null;
  if (childNavControls) {
    childNavControls.hidden = true;
    childNavControls.classList.remove('child-nav-controls--fixed');
    delete childNavControls.dataset.parentId;
    delete childNavControls.dataset.groupKey;
  }
  if (backToParentButton) {
    backToParentButton.hidden = true;
    delete backToParentButton.dataset.parentId;
    delete backToParentButton.dataset.typeVisual;
  }
  if (jumpToLastChildButton) {
    jumpToLastChildButton.hidden = true;
    delete jumpToLastChildButton.dataset.parentId;
  }
}

function collectExpandedGroupMetrics() {
  const metrics = [];
  for (const group of objectList.querySelectorAll('section.object-group[data-group-key]')) {
    const childList = group.querySelector(':scope > .child-list');
    if (!childList || childList.hidden) continue;
    const childEntries = childList.querySelectorAll('.child-entry');
    if (!childEntries.length) continue;
    const groupKey = group.dataset.groupKey;
    const groupTitle = group.dataset.groupTitle || '';
    const parentStack = group.querySelector(':scope > .object-group-parents');
    const heading = group.querySelector(':scope > .object-group-heading');
    const anchor = (parentStack && parentStack.children.length ? parentStack : null) || heading || group;
    const groupRect = group.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    const childListRect = childList.getBoundingClientRect();
    const firstChild = childEntries[0];
    const childContentLeft = firstChild
      ? firstChild.getBoundingClientRect().left
      : childListRect.left + 11;

    // 父卡的 kind / ticketType 一并带上：退到分组标题时（父卡被筛选隐藏）仍能按 kind 判定类型。
    const visibleParents = [...group.querySelectorAll(':scope > .object-group-parents > .object-entry > [data-object-id]')]
      .map((button) => {
        const parent = findObject(button.dataset.objectId);
        return {
          id: button.dataset.objectId,
          title: button.querySelector('.card-title')?.textContent?.trim() || '',
          ...(parent?.kind ? { kind: parent.kind } : {}),
          ...(parent?.ticketType ? { ticketType: parent.ticketType } : {}),
        };
      });
    const selectedInGroup = selectedId
      && [...childList.querySelectorAll('.child-entry > [data-object-id]')].some((button) => button.dataset.objectId === selectedId);
    const selectedChild = selectedInGroup ? findObject(selectedId) : null;
    const resolved = resolveGroupParentTarget({
      groupKey,
      parents: visibleParents,
      selectedChild,
      fallbackTitle: groupTitle,
    });
    // 父票类型优先取父卡自身的数据；父卡被筛选隐藏、目标退到分组标题时，
    // 退回所选父级或首个可见父级的 kind/ticketType，完全没有可见父级才落到空串（unclassified）。
    const owner = visibleParents.find((parent) => parent.id === resolved.parentId) || visibleParents[0] || null;
    const resolvedParent = owner ? findObject(owner.id) : null;
    const resolvedKind = resolvedParent?.kind || owner?.kind || '';
    const resolvedTicketType = resolvedParent?.ticketType || owner?.ticketType || '';

    metrics.push({
      groupKey,
      parentId: resolved.parentId,
      parentTitle: resolved.parentTitle,
      parentKind: resolvedKind,
      parentTicketType: resolvedTicketType,
      groupTitle: groupTitle || resolved.parentTitle,
      shouldSelect: resolved.shouldSelect,
      expanded: true,
      childCount: childEntries.length,
      groupTop: groupRect.top,
      parentBottom: anchorRect.bottom,
      childListTop: childListRect.top,
      childListBottom: childListRect.bottom,
      childContentLeft,
    });
  }
  return metrics;
}

function refreshBackToParent() {
  if (!childNavControls || !snapshot?.root || workspaceView.hidden) {
    hideBackToParent();
    return;
  }
  const narrow = isNarrowCanvas();
  if (narrow && columns.classList.contains('preview-view')) {
    hideBackToParent();
    return;
  }
  const container = listScroll;
  const listRect = container?.getBoundingClientRect();
  if (!listRect || listRect.width <= 0 || listRect.height <= 0) {
    hideBackToParent();
    return;
  }
  const viewport = {
    top: listRect.top,
    bottom: listRect.bottom,
    left: listRect.left,
    right: listRect.right,
  };
  const target = resolveBackToParentTarget({
    viewport,
    groups: collectExpandedGroupMetrics(),
    buttonSize: BACK_TO_PARENT_BUTTON_SIZE,
    buttonGap: BACK_TO_PARENT_STACK_GAP,
  });
  if (!target) {
    hideBackToParent();
    return;
  }
  activeBackToParentTarget = {
    groupKey: target.groupKey,
    parentId: target.parentId,
    shouldSelect: target.shouldSelect,
  };
  childNavControls.dataset.groupKey = target.groupKey;
  childNavControls.dataset.parentId = target.parentId;
  childNavControls.classList.toggle('child-nav-controls--fixed', narrow);
  if (narrow) {
    childNavControls.style.top = `${Math.round(target.top)}px`;
    childNavControls.style.left = `${Math.round(target.left)}px`;
  } else if (listPanel) {
    const panelRect = listPanel.getBoundingClientRect();
    childNavControls.style.top = `${Math.round(target.top - panelRect.top - listPanel.clientTop)}px`;
    childNavControls.style.left = `${Math.round(target.left - panelRect.left - listPanel.clientLeft)}px`;
  }
  if (backToParentButton) {
    backToParentButton.hidden = !target.showUp;
    backToParentButton.dataset.parentId = target.parentId;
    backToParentButton.setAttribute('aria-label', target.label);
    backToParentButton.title = target.label;
    // 箭头表示「回到父票」，随后是父票类型图标与短名；窄屏只留图标，完整文案仍由 aria-label 提供。
    const rendered = `${target.type.key}|${target.type.label}`;
    if (backToParentButton.dataset.typeVisual !== rendered) {
      backToParentButton.dataset.typeVisual = rendered;
      backToParentButton.replaceChildren(
        makeIcon('arrowUp'),
        makeTypeIcon(target.type),
        makeElement('span', 'nav-label', target.type.label),
      );
    }
  }
  if (jumpToLastChildButton) {
    jumpToLastChildButton.hidden = !target.showDown;
    jumpToLastChildButton.dataset.parentId = target.parentId;
    jumpToLastChildButton.setAttribute('aria-label', target.bottomLabel);
    jumpToLastChildButton.title = target.bottomLabel;
  }
  childNavControls.hidden = false;
}

function scheduleBackToParent() {
  if (backToParentFrame) return;
  backToParentFrame = requestAnimationFrame(() => {
    backToParentFrame = 0;
    refreshBackToParent();
  });
}

async function scrollBackToParent(event) {
  if (!activeBackToParentTarget) return;
  const { groupKey, parentId, shouldSelect } = activeBackToParentTarget;
  const keyboardTriggered = event?.detail === 0;
  let needsRender = false;
  if (collapsedParents.has(groupKey)) {
    collapsedParents.delete(groupKey);
    needsRender = true;
  }
  if (shouldSelect && parentId && findObject(parentId)) {
    // 先完成选中与异步读盘重绘，再执行平滑滚动与键盘聚焦，避免 loadPreview 内的 renderList() 中断滚动或卸载焦点节点。
    await loadPreview(parentId, { enterPreview: false });
  } else if (needsRender) {
    renderList();
  }
  const group = [...objectList.querySelectorAll('section.object-group[data-group-key]')]
    .find((node) => node.dataset.groupKey === groupKey);
  if (!group) {
    hideBackToParent();
    return;
  }
  const parentEntries = [...group.querySelectorAll(':scope > .object-group-parents > .object-entry')];
  const targetButton = [...group.querySelectorAll(':scope > .object-group-parents > .object-entry > [data-object-id]')]
    .find((button) => button.dataset.objectId === parentId);
  const targetEntry = targetButton?.closest('.object-entry') || null;
  const scrollTargetNode = targetEntry && targetEntry !== parentEntries[0] ? targetEntry : group;
  const prefersReducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  const behavior = resolveScrollBehavior(prefersReducedMotion);
  const groupTop = scrollTargetNode.getBoundingClientRect().top;
  if (listScroll) {
    const top = computeBackToParentScrollTop({
      currentScrollTop: listScroll.scrollTop,
      viewportTop: listScroll.getBoundingClientRect().top,
      groupTop,
    });
    listScroll.scrollTo({ top, left: 0, behavior });
  }
  if (keyboardTriggered) {
    const focusTarget = targetButton
      || group.querySelector(':scope > .object-group-heading [data-collapse-parent]')
      || group.querySelector(':scope > .object-group-parents [data-object-id]');
    focusTarget?.focus({ preventScroll: true });
  }
  scheduleBackToParent();
}

function scrollToLastChild(event) {
  if (!activeBackToParentTarget) return;
  const { groupKey } = activeBackToParentTarget;
  const group = [...objectList.querySelectorAll('section.object-group[data-group-key]')]
    .find((node) => node.dataset.groupKey === groupKey);
  const childList = group?.querySelector(':scope > .child-list');
  const lastChild = childList && !childList.hidden
    ? [...childList.querySelectorAll('.child-entry')].at(-1) || null
    : null;
  if (!lastChild) {
    hideBackToParent();
    return;
  }
  const prefersReducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  const behavior = resolveScrollBehavior(prefersReducedMotion);
  const lastRect = lastChild.getBoundingClientRect();
  if (listScroll) {
    const scrollRect = listScroll.getBoundingClientRect();
    const top = computeJumpToLastChildScrollTop({
      currentScrollTop: listScroll.scrollTop,
      viewportTop: scrollRect.top,
      viewportBottom: scrollRect.bottom,
      targetTop: lastRect.top,
      targetBottom: lastRect.bottom,
    });
    listScroll.scrollTo({ top, left: 0, behavior });
  }
  if (event?.detail === 0) {
    lastChild.querySelector('[data-object-id]')?.focus({ preventScroll: true });
  }
  scheduleBackToParent();
}

let noticeTimer = 0;
let toolbarMoreOpen = false;

function clearNotice() {
  if (noticeTimer) {
    window.clearTimeout(noticeTimer);
    noticeTimer = 0;
  }
  notice.textContent = '';
  noticeAnnouncer.textContent = '';
  notice.className = 'notice';
  noticeRegion.classList.remove('is-visible');
  delete noticeRegion.dataset.kind;
  noticeDismiss.hidden = true;
}

function setNotice(message, isError = false, explicitKind = '') {
  const text = String(message ?? '');
  if (!text.trim()) {
    clearNotice();
    return;
  }
  if (noticeTimer) {
    window.clearTimeout(noticeTimer);
    noticeTimer = 0;
  }
  const kind = noticeKindFor(text, isError, explicitKind);
  notice.textContent = text;
  noticeAnnouncer.textContent = text;
  notice.className = `notice ${kind}`;
  noticeRegion.dataset.kind = kind;
  noticeRegion.classList.add('is-visible');
  const policy = noticeDismissPolicy(kind);
  noticeDismiss.hidden = !policy.dismissible;
  if (policy.durationMs !== null) noticeTimer = window.setTimeout(clearNotice, policy.durationMs);
}

function setReplyExpanded(open) {
  explainAndRecord.hidden = !open;
  replyToggle.setAttribute('aria-expanded', String(open));
}

function closeToolbarMoreMenu(restoreFocus = false) {
  setReplyExpanded(false);
  if (!toolbarMoreOpen) return;
  toolbarMoreOpen = false;
  toolbarMore.classList.remove('is-open');
  toolbarMoreToggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus) toolbarMoreToggle.focus();
}

function toggleToolbarMoreMenu() {
  if (toolbarMoreOpen) {
    closeToolbarMoreMenu(true);
    return;
  }
  toolbarMoreOpen = true;
  toolbarMore.classList.add('is-open');
  toolbarMoreToggle.setAttribute('aria-expanded', 'true');
  closeCardFilterMoreMenu(false);
  closeDirectoryMenu(false);
  closeEntryChooser(false);
}

// 顺序写盘失败是非阻塞错误：主操作（选择/恢复）已经成功，把它附在既有提示之后，不撤销已渲染的快照。
function appendProjectOrderError(result) {
  const message = typeof result?.projectOrderError === 'string' ? result.projectOrderError.trim() : '';
  if (!message) return;
  const previous = notice.textContent.trim();
  setNotice(previous ? `${previous} ${message}` : message, true);
}

function applyFontSizeDom(spec, fontSize) {
  const preference = FONT_SIZE_PREFERENCES.find((item) => item.id === spec.id);
  if (!preference) return;
  document.documentElement.style.setProperty(preference.property, `${fontSize}px`);
  preference.input.value = String(fontSize);
  preference.output.textContent = `${fontSize} px`;
  scheduleBackToParent();
}

function applyThemeDom(selectedTheme, effectiveTheme) {
  if (!effectiveTheme) delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = effectiveTheme;
  if (panelThemeOptions) {
    for (const button of panelThemeOptions.querySelectorAll('button[data-theme-option]')) {
      button.setAttribute('aria-pressed', String(button.dataset.themeOption === selectedTheme));
    }
  }
}

function createPanelPreferenceCoordinator() {
  const systemTheme = window.matchMedia?.('(prefers-color-scheme: dark)');
  return createPreferenceCoordinator(host, {
    applyFontSizeValue: applyFontSizeDom,
    applyThemeSelection: applyThemeDom,
    getSystemTheme: () => systemTheme ? (systemTheme.matches ? 'dark' : 'light') : null,
    subscribeSystemTheme: (listener) => {
      systemTheme?.addEventListener?.('change', listener);
      return () => systemTheme?.removeEventListener?.('change', listener);
    },
    setHostCssVariable: (name, value) => document.documentElement.style.setProperty(name, value),
    removeHostCssVariable: (name) => document.documentElement.style.removeProperty(name),
    setError: (message) => {
      panelFontSizeError.textContent = message;
    },
    getError: () => panelFontSizeError.textContent,
  });
}

function restoreFontSizePreference() {
  if (!preferenceCoordinator) return;
  void preferenceCoordinator.restore();
}

function saveFontSizePreference(preference, value) {
  if (!preferenceCoordinator) return;
  void preferenceCoordinator.saveFontSize(preference, value);
}

function restoreThemePreference() {
  if (!preferenceCoordinator) return () => {};
  return preferenceCoordinator.bindHostTheme();
}

function saveThemePreference(theme) {
  if (!preferenceCoordinator) return;
  void preferenceCoordinator.saveTheme(theme);
}

function resetFontSizePreferences() {
  if (!preferenceCoordinator) return;
  // 丢弃拖动途中尚未落盘的旧值，否则它会在重置之后把默认值覆盖回去。
  for (const debounce of fontSizeSaveDebounces) debounce.cancel();
  void preferenceCoordinator.reset();
}

function updateDirectoryButton(nextSnapshot = snapshot) {
  const root = nextSnapshot?.root;
  const state = directoryControlState(root);
  document.title = formatDocumentTitle(root);
  refreshButton.disabled = false;
  // 用 aria-disabled 而不是 disabled：按钮仍可聚焦，点击时能提示该怎么先选目录。
  openProjectDirectoryButton?.toggleAttribute('aria-disabled', !state.openAvailable);
  if (openProjectDirectoryButton) {
    openProjectDirectoryButton.title = state.openTitle;
    openProjectDirectoryButton.setAttribute('aria-label', state.openAriaLabel);
  }
  refreshButton.title = state.openAvailable
    ? `重新扫描当前选中目录：${root}`
    : (nextSnapshot?.refreshAvailable
      ? '重新检查当前会话项目是否已初始化'
      : '重新检查；未识别目录时请先手动选择项目目录');
  renderProjectTabs();
}

function closeActionDirectoryMenu(restoreFocus = false) {
  if (directoryMenu.hidden) return;
  directoryMenu.hidden = true;
  directoryActionsToggle?.setAttribute('aria-expanded', 'false');
  if (restoreFocus) (directoryMenuTrigger || directoryActionsToggle).focus();
  directoryMenuTrigger = null;
}

function closeDirectoryMenu(restoreFocus = false) {
  if (!directoryMenu.hidden) closeActionDirectoryMenu(restoreFocus);
}

function toggleDirectoryMenu(trigger) {
  if (!directoryMenu.hidden && directoryMenuTrigger === trigger) {
    closeActionDirectoryMenu(true);
    return;
  }
  closeActionDirectoryMenu(false);
  closeEntryChooser(false);
  closeToolbarMoreMenu(false);
  // 打开菜单前按当前目录刷新「打开当前项目目录」的可用性与说明。
  updateDirectoryButton();
  directoryMenuTrigger = trigger;
  directoryMenu.hidden = false;
  directoryActionsToggle?.setAttribute('aria-expanded', String(trigger === directoryActionsToggle));
  updateResetProjectOrderMenuItem();
  manualRootButton.focus();
}

function setProjectOrder(list) {
  projectOrder = sanitizeProjectOrder(list);
  renderProjectTabs();
}

// 顺序相关响应共同使用的已确认状态视图：当前顺序、最近历史与当前项目决定可见标签与「恢复默认顺序」。
function tabOrderContext() {
  return {
    order: projectOrder,
    recentWorkspaces,
    currentRoot: snapshot?.root,
  };
}

// 服务端响应里的磁盘真源字段：接受最新最近历史与项目顺序（二者都只在成功响应中采用）。
function adoptProjectOrderFields(payload) {
  const hasRecent = Array.isArray(payload?.recentWorkspaces);
  const hasOrder = Array.isArray(payload?.projectOrder);
  if (hasRecent) applyRecentWorkspaces(payload.recentWorkspaces);
  if (hasOrder) projectOrder = sanitizeProjectOrder(payload.projectOrder);
  if (!hasRecent && !hasOrder) return;
  // 两个字段先进状态再一次性渲染：避免先按旧顺序渲染触发反向滚动动画，再按新顺序重排。
  if (hasRecent) renderRecentRoots();
  renderProjectTabs();
}

// 溢出只看真实布局：视口内容比可视宽多出 1px 以上才算溢出。
// data-overflow 同时决定箭头是否占位与窄栏单签上限；这些会反过来改变宽度，所以量到稳定为止，
// 空态（没有任何标签）一律不显示箭头。
function updateProjectStripOverflow() {
  const viewport = projectTabsViewport;
  const strip = projectStrip;
  if (!viewport || !strip) return { overflow: false, max: 0 };
  const hasTabs = Boolean(projectTabsTrack?.querySelector('.project-tab'));
  let overflow = hasTabs && strip.dataset.overflow === 'true';
  let max = 0;
  if (hasTabs) {
    for (let pass = 0; pass < 4; pass += 1) {
      max = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      const next = max > 1;
      if (next === overflow) break;
      overflow = next;
      strip.dataset.overflow = overflow ? 'true' : 'false';
    }
  } else if (strip.dataset.overflow !== 'false') {
    strip.dataset.overflow = 'false';
  }
  if (!hasTabs || !overflow) {
    if (stripLeftArrow) stripLeftArrow.disabled = true;
    if (stripRightArrow) stripRightArrow.disabled = true;
    strip.dataset.overflow = 'false';
    strip.dataset.canLeft = 'false';
    strip.dataset.canRight = 'false';
    return { overflow: false, max: 0 };
  }
  const scrollLeft = viewport.scrollLeft;
  const canLeft = scrollLeft > 0.5;
  const canRight = scrollLeft < max - 0.5;
  if (stripLeftArrow) stripLeftArrow.disabled = !canLeft;
  if (stripRightArrow) stripRightArrow.disabled = !canRight;
  strip.dataset.canLeft = String(canLeft);
  strip.dataset.canRight = String(canRight);
  return { overflow: true, max };
}

// 箭头一步 = 第一个完整可见标签的宽 + 轨道实际列间距；没有完整标签时用首个标签宽。
// 步长至少 24px，落点夹在可滚动范围内；只滚标签视口，不改当前项目或顺序。
function scrollProjectTabsByOneTab(direction) {
  const viewport = projectTabsViewport;
  if (!viewport || !projectTabsTrack) return;
  const max = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
  if (max <= 1) return;
  const tabs = [...projectTabsTrack.querySelectorAll('.project-tab')];
  if (!tabs.length) return;
  const viewRect = viewport.getBoundingClientRect();
  const fullyVisible = tabs.filter((tab) => {
    const rect = tab.getBoundingClientRect();
    return rect.width > 0 && rect.left >= viewRect.left - 1 && rect.right <= viewRect.right + 1;
  });
  const rawGap = Number.parseFloat(window.getComputedStyle(projectTabsTrack).columnGap || '0');
  const gap = Number.isFinite(rawGap) ? rawGap : 0;
  const reference = fullyVisible[0] || tabs[0];
  const step = Math.max(24, reference.getBoundingClientRect().width + gap);
  const current = viewport.scrollLeft;
  const target = Math.max(0, Math.min(max, current + direction * step));
  const delta = target - current;
  if (Math.abs(delta) < 0.5) return;
  viewport.scrollBy({ left: delta, behavior: projectReorderScrollBehavior() });
  updateProjectStripOverflow();
}

// 只有确实溢出时才把纵向滚轮增量转换为标签条的横向滚动；横向触控板与未溢出时的页面纵滚保持原生。
function handleProjectTabsViewportWheel(event) {
  if (!projectTabsViewport || event.ctrlKey) return;
  const max = projectTabsViewport.scrollWidth - projectTabsViewport.clientWidth;
  if (max <= 1) return;
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  event.preventDefault();
  const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? projectTabsViewport.clientWidth : 1;
  projectTabsViewport.scrollLeft = Math.max(0, Math.min(max, projectTabsViewport.scrollLeft + event.deltaY * scale));
  updateProjectStripOverflow();
  refreshProjectDragPosition();
}

let projectStripLayoutFrame = 0;
// 尺寸、字体或箭头占位改变后按真实布局重算箭头，并让当前标签保持可见（只滚标签视口）。
function scheduleProjectStripLayoutRefresh() {
  if (projectStripLayoutFrame) return;
  projectStripLayoutFrame = requestAnimationFrame(() => {
    projectStripLayoutFrame = 0;
    updateProjectStripOverflow();
    if (projectDrag) refreshProjectDragPosition();
    else ensureCurrentProjectTabVisible();
  });
}

function ensureCurrentProjectTabVisible() {
  const current = projectTabsTrack?.querySelector('.project-tab.is-current');
  if (!current?.dataset.projectRoot) return;
  ensureProjectTabVisible(current.dataset.projectRoot);
}

// 「恢复默认顺序」只在整个首菜单最后一项按条件出现：至少有一个候选标签，且按已确认顺序显示的
// 标签顺序与按当前最近历史/当前项目派生的默认列表（同一路径身份口径）不同。空态或相等时隐藏。
function updateResetProjectOrderMenuItem() {
  if (!resetProjectOrderButton) return;
  resetProjectOrderButton.hidden = !shouldShowResetProjectOrder(tabOrderContext());
  resetProjectOrderButton.disabled = projectOrderSavePending;
}

// 显式保存/恢复共用的提交纪律：挂起期互斥、只接受服务端返回的完整 projectOrder（并同步最新最近历史），
// 成功/失败分别交给调用方做各自的提示、播报、焦点与可见性恢复；finally 统一解除挂起并刷新菜单。
async function commitProjectOrder(request, { onSuccess, onFailure } = {}) {
  if (busy || projectOrderSavePending) return false;
  projectOrderSavePending = true;
  updateResetProjectOrderMenuItem();
  try {
    const result = await request();
    if (!Array.isArray(result?.projectOrder)) {
      throw new Error('服务端未返回有效的项目标签顺序。');
    }
    adoptProjectOrderFields(result);
    onSuccess?.(result);
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    onFailure?.(error, detail);
    return false;
  } finally {
    projectOrderSavePending = false;
    updateResetProjectOrderMenuItem();
  }
}

// 显式恢复默认顺序：与重排保存共用挂起纪律——只以服务端成功响应的 projectOrder 替换已确认顺序，
// 成功后提示并保持当前标签可见（只滚标签视口）；失败保持原顺序/当前项目并明确报错。
async function resetProjectOrderToDefault() {
  await commitProjectOrder(() => host.transport.resetProjectOrder(), {
    onSuccess: () => {
      ensureCurrentProjectTabVisible();
      setNotice('已恢复默认顺序');
    },
    onFailure: (_error, detail) => {
      setNotice(detail ? `恢复默认顺序失败：${detail}` : '恢复默认顺序失败', true);
    },
  });
}

let projectBadges;

function paintProjectBadges(button, labels) {
  button.querySelector('.project-badges')?.remove();
  if (!labels.length) return;
  const badges = makeElement('span', 'project-badges');
  for (const { kind, text, title } of labels) {
    const badge = makeElement('span', `project-badge project-badge-${kind}`, text);
    badge.title = title;
    badge.setAttribute('aria-label', title);
    badges.append(badge);
  }
  button.append(badges);
}

function startProjectBadges() {
  const queue = createProjectBadgeQueue(root => host.transport.getProjectBadges(root), (root, labels) => {
    const button = findProjectTabName(root);
    if (!button || projectDrag) return;
    paintProjectBadges(button, labels);
    scheduleProjectStripLayoutRefresh();
  });
  projectBadges = queue;
  const refresh = () => queue.sync(visibleProjectTabs(tabOrderContext()), 'all');
  let timer;
  function visibilityChanged() {
    window.clearInterval(timer);
    queue.pause(document.hidden);
    if (document.hidden) return;
    refresh();
    timer = window.setInterval(refresh, 60_000);
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  visibilityChanged();
  return () => {
    document.removeEventListener('visibilitychange', visibilityChanged);
    window.clearInterval(timer);
    queue.dispose();
    projectBadges = null;
  };
}

// 项目标签条只读 projectOrder（服务端规范化后的顺序）来排；最近历史与当前项目只决定谁有资格显示。
// 顺序本身不在这里改：点击已有标签、切换回旧项目都不重排，新项目由服务端排第一。
function renderProjectTabs() {
  if (!projectTabsTrack) return;
  if (projectDrag) cancelProjectDrag(true, { pointerStillDown: true });
  if (projectDragCandidate) dropProjectDragCandidate();
  const activeElement = projectTabsTrack.contains(document.activeElement) ? document.activeElement : null;
  const focusedTab = activeElement?.closest('.project-tab-name')?.dataset.projectRoot ?? null;
  const focusedRemove = activeElement?.closest('.project-tab-remove')?.dataset.projectRoot ?? null;
  const tabs = visibleProjectTabs(tabOrderContext());
  projectBadges?.sync(tabs);
  if (!tabs.length) {
    const empty = makeElement('span', 'project-strip-empty', NO_PROJECT_LABEL);
    empty.title = '尚未选择项目；请从首个菜单选择项目目录';
    projectTabsTrack.replaceChildren(empty);
  } else {
    projectTabsTrack.replaceChildren(...tabs.map((tab) => {
      const item = makeElement('div', tab.current ? 'project-tab is-current' : 'project-tab');
      item.setAttribute('role', 'listitem');
      item.dataset.projectRoot = tab.root;
      const nameButton = makeElement('button', 'project-tab-name');
      nameButton.type = 'button';
      nameButton.title = tab.root;
      nameButton.dataset.projectRoot = tab.root;
      nameButton.setAttribute('aria-keyshortcuts', 'Shift+ArrowLeft Shift+ArrowRight');
      if (tab.current) nameButton.setAttribute('aria-current', 'true');
      const label = makeElement('span', 'project-tab-label');
      const nameText = makeElement('span', 'project-tab-name-text', tab.label);
      label.append(nameText);
      // 只有模型判定重名时才追加低强调的最短父目录链；完整路径始终留在 title 上。
      if (tab.parent) label.append(makeElement('span', 'project-tab-parent', `· ${tab.parent}`));
      nameButton.append(label);
      paintProjectBadges(nameButton, projectBadges?.labels(tab.key) ?? []);
      nameButton.addEventListener('click', () => selectProjectTab(tab.root));
      item.append(nameButton);
      // 只有确实还在最近历史里的标签才带原生 ×；它是名称按钮的兄弟，不嵌套、不触发切换或拖动。
      if (tab.inHistory) {
        const removeButton = makeElement('button', 'project-tab-remove', '×');
        removeButton.type = 'button';
        removeButton.title = tab.root;
        removeButton.dataset.projectRoot = tab.root;
        removeButton.setAttribute('aria-label', `从最近工作区移除「${tab.display}」`);
        removeButton.disabled = removingRecentKeys.has(projectRootKey(tab.root));
        removeButton.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          void removeRecentRoot(tab.root, removeButton);
        });
        item.append(removeButton);
      }
      return item;
    }));
    if (focusedTab) {
      [...projectTabsTrack.querySelectorAll('.project-tab-name')]
        .find((button) => button.dataset.projectRoot === focusedTab)
        ?.focus({ preventScroll: true });
    } else if (focusedRemove) {
      [...projectTabsTrack.querySelectorAll('.project-tab-remove')]
        .find((button) => button.dataset.projectRoot === focusedRemove)
        ?.focus({ preventScroll: true });
    }
  }
  updateProjectStripOverflow();
  updateResetProjectOrderMenuItem();
  ensureCurrentProjectTabVisible();
}

function selectProjectTab(root) {
  if (busy) return;
  // 当前项目标签直接点击：无操作，不发选择请求、不重扫、不写历史或顺序。
  if (projectRootKey(root) === projectRootKey(snapshot?.root)) return;
  switchWorkspaceRoot(root, { source: 'tab' });
}

function findProjectTabName(root) {
  const key = projectRootKey(root);
  if (!key || !projectTabsTrack) return null;
  return [...projectTabsTrack.querySelectorAll('.project-tab-name')]
    .find((button) => projectRootKey(button.dataset.projectRoot) === key) ?? null;
}

function focusProjectTabName(root) {
  findProjectTabName(root)?.focus({ preventScroll: true });
}

// 读屏播报使用标签上可见的名称；票 06 的重名父提示会渲染在 .project-tab-parent 中，
// 这里拼成与视觉一致的「文件夹名 · 父提示」。
function projectTabLabelText(root) {
  const button = findProjectTabName(root);
  if (!button) return workspaceLabel(root);
  const nameText = button.querySelector('.project-tab-name-text')?.textContent?.trim() ?? '';
  const parentText = button.querySelector('.project-tab-parent')?.textContent?.trim() ?? '';
  if (!parentText) return nameText || workspaceLabel(root);
  const suffix = parentText.replace(/^·\s*/, '');
  if (!suffix) return nameText || workspaceLabel(root);
  return nameText ? `${nameText} · ${suffix}` : suffix;
}

function projectReorderScrollBehavior() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

// 只滚动标签条视口，绝不滚动整个窗口；保留 2px 安全边距。
function ensureProjectTabVisible(root) {
  const viewport = projectTabsViewport;
  const button = findProjectTabName(root);
  if (!viewport || !button) return;
  const tab = button.closest('.project-tab') ?? button;
  const viewRect = viewport.getBoundingClientRect();
  const tabRect = tab.getBoundingClientRect();
  const margin = 2;
  let delta = 0;
  if (tabRect.left < viewRect.left + margin) delta = tabRect.left - viewRect.left - margin;
  else if (tabRect.right > viewRect.right - margin) delta = tabRect.right - viewRect.right + margin;
  if (Math.abs(delta) < 0.5) return;
  if (typeof viewport.scrollBy === 'function') {
    viewport.scrollBy({ left: delta, behavior: projectReorderScrollBehavior() });
  } else {
    viewport.scrollLeft += delta;
  }
}

// 先清空再在下一帧写入：连续两次相同的文案也会触发读屏重新播报。
function announceProjectOrder(message) {
  if (!reorderAnnouncer) return;
  if (announcerFrame) cancelAnimationFrame(announcerFrame);
  reorderAnnouncer.textContent = '';
  announcerFrame = requestAnimationFrame(() => {
    announcerFrame = 0;
    reorderAnnouncer.textContent = message;
  });
}

// 键盘逐位重排：与拖动共用保存优先语义——只有服务端成功响应才替换已确认顺序；
// 边界/未知标签无操作；失败保持原顺序并恢复焦点与可见性。
async function moveProjectTabWithKeyboard(root, delta) {
  if (projectDrag || projectDragCandidate) return;
  const tabs = visibleProjectTabs(tabOrderContext());
  const step = moveProjectTabStep(tabs.map((tab) => tab.root), root, delta);
  if (!step) return;
  const movedRoot = step.order[step.index];
  await commitProjectOrder(() => host.transport.saveProjectOrder(step.order), {
    onSuccess: () => {
      focusProjectTabName(movedRoot);
      ensureProjectTabVisible(movedRoot);
      const confirmedTabs = visibleProjectTabs(tabOrderContext());
      const position = confirmedTabs.findIndex((tab) => projectRootKey(tab.root) === projectRootKey(movedRoot));
      if (position >= 0) {
        const direction = delta < 0 ? '左' : '右';
        const label = projectTabLabelText(movedRoot);
        const message = `已将「${label}」向${direction}移动一位，现在第 ${position + 1} 位，共 ${confirmedTabs.length} 个项目`;
        setNotice(`已将「${label}」向${direction}移动一位`);
        announceProjectOrder(message);
      }
    },
    onFailure: (_error, detail) => {
      renderProjectTabs();
      focusProjectTabName(movedRoot);
      ensureProjectTabVisible(movedRoot);
      setNotice(detail ? `保存顺序失败，已恢复原顺序：${detail}` : '保存顺序失败，已恢复原顺序', true);
      announceProjectOrder('保存顺序失败，已恢复原顺序');
    },
  });
}

// 仅当焦点在项目名称按钮上且按下未带 Alt/Ctrl/Meta 的 Shift+←/→ 时重排；
// 焦点在 ×、输入法、无 Shift 方向键、空格或其他按键一律不拦截。
function handleProjectTabKeyDown(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  const target = event.target instanceof Element ? event.target.closest('.project-tab-name') : null;
  if (!target || !projectTabsTrack?.contains(target) || target.disabled) return;
  event.preventDefault();
  if (!target.dataset.projectRoot) return;
  void moveProjectTabWithKeyboard(target.dataset.projectRoot, event.key === 'ArrowLeft' ? -1 : 1);
}

// ── 指针/触屏拖动重排项目标签（票 08）──
// 拖动只是视觉预览：不切当前项目、不扫描、不写历史；只有有效松手且顺序变化才走既有完整保存契约。
function releaseProjectPointerCapture(pointerId, element) {
  if (!element || typeof element.releasePointerCapture !== 'function') return;
  try {
    if (typeof element.hasPointerCapture !== 'function' || element.hasPointerCapture(pointerId)) {
      element.releasePointerCapture(pointerId);
    }
  } catch {}
}

function markProjectClickSuppressed(duration = PROJECT_CLICK_SUPPRESS_MS) {
  projectClickSuppressUntil = Math.max(projectClickSuppressUntil, performance.now() + duration);
}

function markProjectClickSuppressedUntilPointerUp(pointerId, duration = PROJECT_CLICK_SUPPRESS_MS) {
  markProjectClickSuppressed(duration);
  if (Number.isFinite(pointerId)) projectSuppressedClickPointerId = pointerId;
}

function dropProjectDragCandidate() {
  const candidate = projectDragCandidate;
  if (!candidate) return null;
  projectDragCandidate = null;
  if (candidate.longPressTimer) {
    window.clearTimeout(candidate.longPressTimer);
    candidate.longPressTimer = null;
  }
  releaseProjectPointerCapture(candidate.pointerId, candidate.sourceButton);
  return candidate;
}

function isPointerInsideProjectViewport(x, y) {
  if (!projectTabsViewport) return false;
  const r = projectTabsViewport.getBoundingClientRect();
  return x >= r.left - PROJECT_DRAG_VIEWPORT_SLOP_X && x <= r.right + PROJECT_DRAG_VIEWPORT_SLOP_X
    && y >= r.top - PROJECT_DRAG_VIEWPORT_SLOP_Y && y <= r.bottom + PROJECT_DRAG_VIEWPORT_SLOP_Y;
}

function projectDragDomIsConsistent(drag) {
  if (!drag || !projectTabsTrack) return false;
  if (!drag.placeholder.isConnected || !drag.sourceEl.isConnected) return false;
  if (!projectTabsTrack.contains(drag.placeholder) || !projectTabsTrack.contains(drag.sourceEl)) return false;
  for (const tab of drag.originalTabs) {
    if (!tab.isConnected || tab.parentNode !== projectTabsTrack) return false;
  }
  const currentTabs = [...projectTabsTrack.querySelectorAll('.project-tab')];
  if (currentTabs.length !== drag.originalTabs.length) return false;
  return currentTabs.every((tab) => drag.originalTabs.includes(tab));
}

function observeProjectDragDom(drag) {
  if (typeof window.MutationObserver !== 'function' || !projectTabsTrack) return;
  drag.observer = new window.MutationObserver(() => {
    if (projectDrag !== drag) return;
    if (!projectDragDomIsConsistent(drag)) cancelProjectDrag(true, { pointerStillDown: true });
  });
  drag.observer.observe(projectTabsTrack, { childList: true });
}

function cleanupProjectDragDom(drag) {
  if (!drag) return;
  try { drag.observer?.disconnect(); } catch {}
  drag.ghost?.remove();
  drag.placeholder?.remove();
  drag.sourceEl?.classList.remove('is-drag-source');
  projectStrip?.classList.remove('is-dragging', 'is-drag-invalid');
  document.documentElement.classList.remove('is-project-dragging');
  releaseProjectPointerCapture(drag.pointerId, drag.sourceButton);
  for (const button of projectTabsTrack.querySelectorAll('.project-tab-name')) {
    paintProjectBadges(button, projectBadges?.labels(projectRootKey(button.dataset.projectRoot)) ?? []);
  }
}

function cancelProjectDrag(announce = true, { pointerStillDown = false } = {}) {
  if (!projectDrag) return;
  const drag = projectDrag;
  projectDrag = null;
  cleanupProjectDragDom(drag);
  if (pointerStillDown) markProjectClickSuppressedUntilPointerUp(drag.pointerId, PROJECT_CLICK_SUPPRESS_MS);
  else {
    markProjectClickSuppressed(PROJECT_CLICK_SUPPRESS_MS);
    if (projectSuppressedClickPointerId === drag.pointerId) projectSuppressedClickPointerId = null;
  }
  updateProjectStripOverflow();
  if (announce) {
    setNotice('已取消顺序调整，顺序未变');
    announceProjectOrder('已取消顺序调整，顺序未变');
  }
}

function placeProjectPlaceholderAt(x) {
  if (!projectDrag || !projectTabsTrack) return;
  const { placeholder } = projectDrag;
  const remaining = projectDragRemainingTabs();
  const rects = remaining.map((el) => el.getBoundingClientRect());
  const index = projectDragInsertionIndex(rects, x);
  if (index >= remaining.length) {
    if (placeholder.nextElementSibling !== null) projectTabsTrack.appendChild(placeholder);
  } else if (placeholder.nextElementSibling !== remaining[index]) {
    projectTabsTrack.insertBefore(placeholder, remaining[index]);
  }
}

function projectDragRemainingTabs() {
  if (!projectTabsTrack) return [];
  return [...projectTabsTrack.querySelectorAll('.project-tab')]
    .filter((el) => !el.classList.contains('is-drag-source'));
}

function updateProjectDragPosition(x, y) {
  if (!projectDrag) return;
  const drag = projectDrag;
  drag.lastX = x;
  drag.lastY = y;
  const dx = x - drag.startX;
  const dy = y - drag.startY;
  drag.ghost.style.setProperty('--dx', `${dx}px`);
  drag.ghost.style.setProperty('--dy', `${dy}px`);
  const inside = isPointerInsideProjectViewport(x, y);
  if (drag.invalid !== !inside) {
    drag.invalid = !inside;
    projectStrip.classList.toggle('is-drag-invalid', drag.invalid);
  }
  if (!inside) return;
  placeProjectPlaceholderAt(x);
}

function refreshProjectDragPosition() {
  if (!projectDrag) return;
  if (!projectDragDomIsConsistent(projectDrag)) {
    cancelProjectDrag(true, { pointerStillDown: true });
    return;
  }
  updateProjectDragPosition(projectDrag.lastX, projectDrag.lastY);
}

function projectPlaceholderIndex(placeholder) {
  if (!projectTabsTrack || !placeholder) return 0;
  const children = [...projectTabsTrack.children];
  const placeholderIndex = children.indexOf(placeholder);
  if (placeholderIndex < 0) return 0;
  return children.slice(0, placeholderIndex).filter(
    (el) => el.classList.contains('project-tab') && !el.classList.contains('is-drag-source'),
  ).length;
}

function activateProjectDrag(start, x, y) {
  if (projectDrag) return;
  if (busy || projectOrderSavePending || !start?.sourceEl?.isConnected || !projectTabsTrack?.contains(start.sourceEl) || !projectStrip) return;
  const tab = start.sourceEl;
  const rect = tab.getBoundingClientRect();
  if (!rect.width) return;
  const originalTabs = projectDragRemainingTabs();
  const originalOrder = originalTabs.map((el) => el.dataset.projectRoot).filter(Boolean);
  const placeholder = makeElement('div', 'project-tab-placeholder');
  placeholder.setAttribute('aria-hidden', 'true');
  placeholder.style.width = `${Math.max(1, rect.width)}px`;
  tab.parentNode.insertBefore(placeholder, tab);
  const ghost = tab.cloneNode(true);
  ghost.classList.remove('is-drag-source');
  ghost.classList.add('drag-ghost');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.removeAttribute('role');
  for (const button of ghost.querySelectorAll('button')) {
    button.tabIndex = -1;
    button.setAttribute('aria-hidden', 'true');
  }
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  const stripRect = projectStrip.getBoundingClientRect();
  ghost.style.left = `${rect.left - stripRect.left}px`;
  ghost.style.top = `${rect.top - stripRect.top}px`;
  tab.classList.add('is-drag-source');
  projectStrip.appendChild(ghost);
  projectStrip.classList.add('is-dragging');
  projectStrip.classList.remove('is-drag-invalid');
  document.documentElement.classList.add('is-project-dragging');
  const drag = {
    root: start.root || tab.dataset.projectRoot,
    pointerId: start.pointerId,
    pointerType: start.pointerType,
    sourceEl: tab,
    sourceButton: start.sourceButton,
    placeholder,
    ghost,
    startX: start.startX,
    startY: start.startY,
    lastX: x,
    lastY: y,
    originalOrder,
    originalTabs,
    originalScroll: start.startScroll,
    invalid: false,
    observer: null,
  };
  projectDrag = drag;
  observeProjectDragDom(drag);
  updateProjectDragPosition(x, y);
  updateProjectStripOverflow();
}

async function saveProjectDragOrder(root, nextOrder) {
  await commitProjectOrder(() => host.transport.saveProjectOrder(nextOrder), {
    onSuccess: () => {
      ensureCurrentProjectTabVisible();
      const confirmedTabs = visibleProjectTabs(tabOrderContext());
      const movedKey = projectRootKey(root);
      const position = confirmedTabs.findIndex((tab) => projectRootKey(tab.root) === movedKey);
      if (position >= 0) {
        const label = projectTabLabelText(confirmedTabs[position].root);
        const message = `已将「${label}」移到第 ${position + 1} 位，共 ${confirmedTabs.length} 个项目`;
        setNotice(`已将「${label}」移到第 ${position + 1} 位`);
        announceProjectOrder(message);
      }
    },
    onFailure: (_error, detail) => {
      renderProjectTabs();
      ensureCurrentProjectTabVisible();
      setNotice(detail ? `保存顺序失败，已恢复原顺序：${detail}` : '保存顺序失败，已恢复原顺序', true);
      announceProjectOrder('保存顺序失败，已恢复原顺序');
    },
  });
}

function finishProjectDragAt(x, y) {
  if (!projectDrag) return;
  const drag = projectDrag;
  if (!projectDragDomIsConsistent(drag)) {
    cancelProjectDrag(true, { pointerStillDown: true });
    return;
  }
  updateProjectDragPosition(x, y);
  const commit = !drag.invalid && isPointerInsideProjectViewport(x, y);
  const step = commit ? moveProjectTabToIndex(drag.originalOrder, drag.root, projectPlaceholderIndex(drag.placeholder)) : null;
  projectDrag = null;
  cleanupProjectDragDom(drag);
  markProjectClickSuppressed(PROJECT_CLICK_SUPPRESS_MS);
  updateProjectStripOverflow();
  if (!commit) {
    setNotice('已取消顺序调整，顺序未变');
    announceProjectOrder('已取消顺序调整，顺序未变');
    return;
  }
  if (!step || !step.changed) return;
  void saveProjectDragOrder(drag.root, step.order);
}

function handleProjectTabDragStart(event) {
  if (event.target instanceof Element && projectTabsTrack?.contains(event.target)) event.preventDefault();
}

function handleProjectTabContextMenu(event) {
  if (projectDrag || (projectDragCandidate && projectDragCandidate.pointerType === 'touch')) event.preventDefault();
}

function handleProjectTabPointerDown(event) {
  if (event.isPrimary === false) return;
  if (event.button !== 0) return;
  if (projectDrag || projectDragCandidate) return;
  if (busy || projectOrderSavePending) return;
  const nameButton = event.target instanceof Element ? event.target.closest('.project-tab-name') : null;
  if (!nameButton || !projectTabsTrack?.contains(nameButton)) return;
  const tab = nameButton.closest('.project-tab');
  if (!tab || tab.classList.contains('is-drag-source')) return;
  const root = nameButton.dataset.projectRoot || tab.dataset.projectRoot;
  if (!root) return;
  const pointerType = event.pointerType || 'mouse';
  if (pointerType !== 'mouse' && pointerType !== 'pen' && pointerType !== 'touch') return;
  if (projectSuppressedClickPointerId !== null && projectSuppressedClickPointerId !== event.pointerId) {
    projectSuppressedClickPointerId = null;
  }
  const sourceButton = nameButton;
  const candidate = {
    pointerId: event.pointerId,
    pointerType,
    sourceEl: tab,
    sourceButton,
    root,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    startScroll: projectTabsViewport?.scrollLeft ?? 0,
    mode: 'pending',
    longPressTimer: null,
  };
  projectDragCandidate = candidate;
  try { sourceButton.setPointerCapture(event.pointerId); } catch {}
  if (pointerType === 'touch') {
    candidate.longPressTimer = window.setTimeout(() => {
      if (projectDragCandidate !== candidate || projectDrag) return;
      candidate.longPressTimer = null;
      projectDragCandidate = null;
      activateProjectDrag(candidate, candidate.lastX, candidate.lastY);
    }, PROJECT_TOUCH_LONG_PRESS_MS);
  }
}

function handleProjectTabPointerMove(event) {
  if (projectDrag) {
    if (event.pointerId !== projectDrag.pointerId) return;
    if (event.cancelable) event.preventDefault();
    if (!projectDragDomIsConsistent(projectDrag)) {
      cancelProjectDrag(true, { pointerStillDown: true });
      return;
    }
    updateProjectDragPosition(event.clientX, event.clientY);
    return;
  }
  if (!projectDragCandidate || event.pointerId !== projectDragCandidate.pointerId) return;
  const candidate = projectDragCandidate;
  candidate.lastX = event.clientX;
  candidate.lastY = event.clientY;
  const dx = event.clientX - candidate.startX;
  const dy = event.clientY - candidate.startY;
  if (candidate.pointerType === 'touch') {
    if (candidate.mode === 'pending' && Math.hypot(dx, dy) > PROJECT_DRAG_THRESHOLD_PX) {
      if (candidate.longPressTimer) {
        window.clearTimeout(candidate.longPressTimer);
        candidate.longPressTimer = null;
      }
      candidate.mode = Math.abs(dx) >= Math.abs(dy) ? 'swipe' : 'abort';
    }
    return;
  }
  if (candidate.mode === 'pending' && Math.hypot(dx, dy) > PROJECT_DRAG_THRESHOLD_PX) {
    projectDragCandidate = null;
    if (event.cancelable) event.preventDefault();
    activateProjectDrag(candidate, event.clientX, event.clientY);
  }
}

function handleProjectTabPointerUp(event) {
  if (Number.isFinite(event.pointerId) && projectSuppressedClickPointerId === event.pointerId) {
    markProjectClickSuppressed(PROJECT_CLICK_SUPPRESS_MS);
    projectSuppressedClickPointerId = null;
  }
  if (projectDrag) {
    if (event.pointerId !== projectDrag.pointerId) return;
    finishProjectDragAt(event.clientX, event.clientY);
    return;
  }
  if (!projectDragCandidate || event.pointerId !== projectDragCandidate.pointerId) return;
  const c = dropProjectDragCandidate();
  if (c) {
    if (c.pointerType === 'touch' && (c.mode === 'swipe' || c.mode === 'abort')) {
      markProjectClickSuppressed(PROJECT_TOUCH_SWIPE_SUPPRESS_MS);
    }
  }
}

function handleProjectTabPointerCancel(event) {
  if (projectDrag && event.pointerId === projectDrag.pointerId) {
    cancelProjectDrag(true, { pointerStillDown: false });
    return;
  }
  if (!projectDragCandidate || event.pointerId !== projectDragCandidate.pointerId) return;
  const c = dropProjectDragCandidate();
  if (c && c.pointerType === 'touch') markProjectClickSuppressed(PROJECT_TOUCH_SWIPE_SUPPRESS_MS);
}

function handleProjectTabLostPointerCapture(event) {
  if (projectDrag && event.pointerId === projectDrag.pointerId) {
    cancelProjectDrag(true, { pointerStillDown: false });
    return;
  }
  if (!projectDragCandidate || event.pointerId !== projectDragCandidate.pointerId) return;
  const c = dropProjectDragCandidate();
  if (c && c.pointerType === 'touch') markProjectClickSuppressed(PROJECT_TOUCH_SWIPE_SUPPRESS_MS);
}

function handleProjectTouchMove(event) {
  if (projectDrag && projectDrag.pointerType === 'touch') event.preventDefault();
}

function handleProjectTabClickCapture(event) {
  if (performance.now() < projectClickSuppressUntil || projectDrag) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    return;
  }
}

function closeEntryChooser(restoreFocus = false) {
  if (!entryChooserOpen) return;
  entryChooser.hidden = true;
  entryChooserOpen = false;
  requirementButton.setAttribute('aria-expanded', 'false');
  if (restoreFocus) requirementButton.focus();
}

// 「新增需求」在工具栏第二行：弹层左边缘对齐按钮左侧，顶边落在按钮下方，
// 并夹在视口内，免得窄窗口时右侧被裁掉。
function positionEntryChooser() {
  if (entryChooser.hidden) return;
  const anchor = requirementButton.getBoundingClientRect();
  const gap = 6;
  const margin = 12;
  const width = entryChooser.offsetWidth || 0;
  const maxLeft = Math.max(margin, window.innerWidth - width - margin);
  const left = Math.min(Math.max(anchor.left, margin), maxLeft);
  const top = anchor.bottom + gap;
  entryChooser.style.left = `${Math.round(left)}px`;
  entryChooser.style.top = `${Math.round(top)}px`;
  entryChooser.style.maxHeight = `${Math.max(160, window.innerHeight - top - margin)}px`;
}

function syncUrlRoot(root) {
  host?.syncUrlRoot(root);
}

function knownWorkspaceRoot() {
  if (snapshot?.root) return snapshot.root;
  const urlRoot = host ? host.readInitialRoot() : { present: false, value: '' };
  return urlRoot.present && urlRoot.value.trim() ? urlRoot.value.trim() : '';
}

async function refreshPromptConfiguration() {
  const result = await host.transport.getPromptTemplateConfig();
  promptConfiguration = result.config;
  return result.notice;
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = String(text);
  return element;
}

function promptTemplateIsDirty() {
  return selectedPromptTemplate !== null && promptDraft !== promptBaseline;
}

function updatePromptEditorButtons() {
  promptTemplatePreviewButton.disabled = promptEditorBusy;
  promptTemplateDiscussButton.disabled = promptEditorBusy || previewedDraft !== promptDraft;
  promptTemplateCancelButton.disabled = promptEditorBusy;
  promptTemplateSaveButton.disabled = promptEditorBusy
    || !promptTemplateIsDirty()
    || previewedDraft !== promptDraft;
  promptTemplateEditor.disabled = promptEditorBusy;
  promptTemplateList.setAttribute('aria-busy', String(promptEditorBusy));
  for (const button of promptTemplateList.querySelectorAll('button')) {
    button.disabled = promptEditorBusy;
  }
}

function skillInvocationBadge(invocation) {
  const display = {
    manual: { text: '主动', tone: 'tone-active' },
    auto: { text: '被动', tone: 'tone-neutral' },
  }[invocation];
  return makeElement('span', `status-chip ${display.tone}`, display.text);
}

function skillInstalledBadge(installed) {
  return makeElement(
    'span',
    `status-chip ${installed ? 'tone-complete' : 'tone-neutral'}`,
    installed ? '已装' : '未装',
  );
}

function renderSkillList(skills, environment) {
  skillList.replaceChildren();
  const installed = environment && environment.installed !== null && environment.installed !== undefined
    ? environment.installed
    : null;
  for (const skill of skills) {
    const item = makeElement('li', 'skill-row');
    const commandGroup = makeElement('span', 'skill-command-group');
    commandGroup.append(
      makeElement('span', 'skill-command', skill.command),
      skillInvocationBadge(skill.invocation),
    );
    if (installed) commandGroup.append(skillInstalledBadge(Boolean(installed[skill.name])));
    item.append(
      commandGroup,
      makeElement('span', 'skill-summary', skill.summary),
    );
    const actions = makeElement('span', 'skill-actions');
    const detail = makeElement('button', 'skill-detail-open', '详情');
    detail.type = 'button';
    detail.setAttribute('aria-label', `查看 ${skill.command} 的完整说明（默认中文，可切换英文原文）`);
    detail.addEventListener('click', () => void openSkillDetail(skill, detail));
    const load = makeElement('button', 'skill-load', '加载');
    load.type = 'button';
    load.setAttribute('aria-label', `复制 ${skill.command} 引用到剪贴板；面板不会执行、预填或发送`);
    load.addEventListener('click', () => void copySkillCommand(skill));
    actions.append(detail, load);
    item.appendChild(actions);
    skillList.appendChild(item);
  }
}

function renderPromptTemplateList() {
  promptTemplateList.replaceChildren();
  const groups = new Map();
  for (const item of promptCatalog) {
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group).push(item);
  }
  for (const [group, items] of groups) {
    const section = makeElement('section', 'prompt-template-group');
    section.appendChild(makeElement('h3', '', group));
    for (const item of items) {
      const button = makeElement('button', 'prompt-template-choice', item.label);
      button.type = 'button';
      button.dataset.templateId = item.id;
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(item.id === selectedPromptTemplate));
      button.addEventListener('click', () => selectPromptTemplate(item.id));
      section.appendChild(button);
    }
    promptTemplateList.appendChild(section);
  }
}

function selectPromptTemplate(id) {
  if (id === selectedPromptTemplate) return;
  if (promptTemplateIsDirty()
    && !window.confirm('当前模板有未保存草稿；放弃草稿并切换条目吗？')) return;
  const item = promptCatalog.find((entry) => entry.id === id);
  if (!item) return;

  selectedPromptTemplate = id;
  promptTemplateDiscussButton.hidden = id.startsWith('shared.');
  promptDraft = item.text;
  promptBaseline = item.text;
  previewedDraft = null;
  promptPreviewRequest += 1;
  promptTemplateEditor.value = promptDraft;
  promptTemplateName.textContent = `${item.group} · ${item.label}`;
  promptTemplateImpact.hidden = !item.usedBy;
  promptTemplateImpact.textContent = item.usedBy
    ? (item.usedBy.length
      ? `修改后会影响：${item.usedBy.join('、')}`
      : '目前没有提示词入口引用此片段。')
    : '';
  promptTemplatePreview.replaceChildren(makeElement('p', 'empty-note', '编辑正文后点击“预览”，用示例值检查展开结果。'));
  promptTemplatePreviewError.textContent = '';
  for (const button of promptTemplateList.querySelectorAll('[data-template-id]')) {
    button.setAttribute('aria-selected', String(button.dataset.templateId === id));
  }
  updatePromptEditorButtons();
}

function closePromptTemplateEditor() {
  if (promptEditorBusy) return;
  if (promptTemplateIsDirty()
    && !window.confirm('当前模板有未保存草稿；放弃草稿并关闭编辑器吗？')) return;
  promptTemplateView.hidden = true;
  syncViewVisibility();
  promptPreviewRequest += 1;
  selectedPromptTemplate = null;
  promptDraft = '';
  promptBaseline = '';
  previewedDraft = null;
  setNotice('提示词模板编辑已取消；未保存内容未生效。');
  promptTemplatesButton.focus();
}

async function openPromptTemplateEditor() {
  if (!promptTemplateView.hidden) {
    promptTemplateEditor.focus();
    return;
  }
  closeDirectoryMenu(false);
  closeEntryChooser(false);
  closeSkillView(false);
  promptTemplatesButton.disabled = true;
  setNotice('正在读取已保存的提示词模板…');
  try {
    const result = await host.transport.getPromptTemplates();
    if (typeof result.filePath !== 'string' || !result.filePath) {
      throw new Error('无法获取提示词模板配置文件路径。');
    }
    promptConfiguration = result.config;
    promptCatalog = result.items;
    promptTemplateFilePath.textContent = result.filePath;
    promptTemplateView.hidden = false;
    syncViewVisibility();
    renderPromptTemplateList();
    selectPromptTemplate(promptCatalog[0]?.id);
    promptTemplateEditor.focus();
    setNotice(result.notice || `模板保存在扩展目录的 ${result.fileName} 中；任务工作区不会写入配置。`);
  } catch (error) {
    setNotice(`无法打开提示词模板：${error.message}`, true);
  } finally {
    promptTemplatesButton.disabled = false;
  }
}

async function previewPromptDraft() {
  if (!selectedPromptTemplate || promptEditorBusy) return;
  const request = ++promptPreviewRequest;
  promptEditorBusy = true;
  promptTemplatePreviewError.textContent = '';
  updatePromptEditorButtons();
  try {
    const result = await host.transport.previewPromptTemplate(selectedPromptTemplate, promptDraft);
    if (request !== promptPreviewRequest) return;
    previewedDraft = promptDraft;
    promptTemplatePreview.replaceChildren(makeElement('pre', 'prompt-template-preview-text', result.text));
    setNotice('预览已更新；仅显示文本，未复制或操作会话。');
  } catch (error) {
    if (request !== promptPreviewRequest) return;
    previewedDraft = null;
    promptTemplatePreviewError.textContent = error.message;
    promptTemplatePreview.replaceChildren(makeElement('p', 'empty-note', '模板校验失败，无法生成预览。'));
    setNotice(`无法预览提示词模板：${error.message}`, true);
  } finally {
    if (request === promptPreviewRequest) {
      promptEditorBusy = false;
      updatePromptEditorButtons();
    }
  }
}

async function discussPromptTemplate() {
  if (promptTemplateDiscussButton.hidden || promptTemplateDiscussButton.disabled) return;
  const id = selectedPromptTemplate;
  const request = promptPreviewRequest;
  const preview = promptTemplatePreview.textContent;
  try {
    const text = await prepareCopy(config => buildTemplateDiscussionPrompt(config, id, preview));
    if (request !== promptPreviewRequest) return;
    await copyPreparedPrompt({ text }, '讨论此模板');
  } catch (error) {
    setNotice(`无法生成模板讨论提示词：${error.message}`, true);
  }
}

async function savePromptDraft() {
  if (!selectedPromptTemplate || !promptTemplateIsDirty() || previewedDraft !== promptDraft || promptEditorBusy) return;
  promptEditorBusy = true;
  updatePromptEditorButtons();
  try {
    const result = await host.transport.savePromptTemplate(selectedPromptTemplate, promptDraft);
    promptConfiguration = result.config;
    promptCatalog = result.items;
    promptBaseline = promptDraft;
    renderPromptTemplateList();
    if (snapshot?.root) renderList();
    setNotice('提示词模板已保存；后续生成将使用新正文。');
  } catch (error) {
    setNotice(`保存提示词模板失败：${error.message}`, true);
  } finally {
    promptEditorBusy = false;
    updatePromptEditorButtons();
  }
}

function currentObjects() {
  if (!snapshot) return [];
  return [...snapshot.parents, ...snapshot.tickets];
}

function findObject(id) {
  return currentObjects().find((item) => item.id === id) || null;
}

const ICON_PATHS = {
  play: 'M5 3.5v9l7.5-4.5z',
  copy: 'M5.5 5.5h6v7h-6zM3.5 10.5v-7h7',
  openFile: 'M9 2.5h4.5V8M13.5 2.5 7.5 8.5M11 8v4.5a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1H8',
  chevronRight: 'M6 3.5l4.5 4.5-4.5 4.5',
  chevronDown: 'M3.5 6 8 10.5 12.5 6',
  arrowUp: 'M8 12.5v-9M4.2 7.2 8 3.5l3.8 3.7',
  arrowDown: 'M8 3.5v9M4.2 8.8 8 12.5l3.8-3.7',
  collapseAll: 'M3.5 7.5 8 3l4.5 4.5M3.5 12.5 8 8l4.5 4.5',
  expandAll: 'M3.5 3.5 8 8l4.5-4.5M3.5 8.5 8 13l4.5-4.5',
};

// 描边图标工厂：路径数据与是否填充由调用方显式给出，不再靠哨兵名（如 'type'）猜。
function createSvgIcon(pathData, className = 'btn-icon', { filled = false } = {}) {
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add(className);
  const path = document.createElementNS(svgNs, 'path');
  path.setAttribute('d', pathData);
  path.setAttribute('fill', filled ? 'currentColor' : 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.6');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('stroke-linecap', 'round');
  svg.appendChild(path);
  return svg;
}

function makeIcon(name, pathData = ICON_PATHS[name], className = 'btn-icon', options = {}) {
  return createSvgIcon(pathData, className, { filled: name === 'play', ...options });
}

// 类型图标与按钮图标同款描边，只是路径来自 type-visual.mjs，且不带按钮尺寸。
function makeTypeIcon(visual) {
  return createSvgIcon(visual.icon, 'type-icon');
}

// 原始 Type 只在它是文件里写明的事实时才出现在 title 里；推断值不算。
function writtenTicketType(item) {
  return item?.ticketType && item.ticketTypeSource !== 'inferred' ? item.ticketType : '';
}

function typeChipText(item) {
  const visual = typeVisualOf(item);
  const raw = writtenTicketType(item);
  return raw ? `${visual.label}（Type: ${raw}）` : visual.label;
}

// 面板上所有「图标 + 短名」都从这里生成，卡片与预览共用同一套 tone/short name。
// role="img" 让 aria-label 真正生效：span/generic 角色按 ARIA 规范禁止命名，否则读屏只念得到零碎文本。
function makeTypeChip(item) {
  const visual = typeVisualOf(item);
  const text = typeChipText(item);
  const chip = makeElement('span', `type-chip type-tone-${visual.tone}`);
  chip.setAttribute('role', 'img');
  chip.title = text;
  chip.setAttribute('aria-label', text);
  chip.appendChild(makeTypeIcon(visual));
  chip.appendChild(makeElement('span', '', visual.label));
  return chip;
}

// 预览的「类型」行：短名之外再补文件里写明的原始 Type，缺失时只留短名。
function makeTypeValue(item) {
  const visual = typeVisualOf(item);
  const row = makeElement('span', `preview-type type-tone-${visual.tone}`);
  row.appendChild(makeTypeIcon(visual));
  row.appendChild(makeElement('span', 'preview-type-name', visual.label));
  const raw = writtenTicketType(item);
  if (raw) row.appendChild(makeElement('span', 'preview-type-raw', `Type: ${raw}`));
  return row;
}

function addChip(container, className, text) {
  container.appendChild(makeElement('span', className, text));
}

function statusTone(status) {
  const value = String(status ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-');
  if (['done', 'resolved', 'closed'].includes(value)) return 'tone-complete';
  if (['in-progress', 'claimed'].includes(value)) return 'tone-active';
  if (['ready-for-agent', 'ready-for-human'].includes(value)) return 'tone-ready';
  if (value === 'open') return 'tone-open';
  if (['needs-triage', 'needs-info'].includes(value)) return 'tone-attention';
  return 'tone-neutral';
}

function progressLabel(progress) {
  return progress ? `进度 ${progress.percent}%（${progress.done}/${progress.total}）` : '进度未记录';
}

function progressRing(progress) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'progress-ring');
  const track = document.createElementNS(namespace, 'circle');
  track.setAttribute('class', 'progress-ring-track');
  const value = document.createElementNS(namespace, 'circle');
  value.setAttribute('class', 'progress-ring-value');
  for (const circle of [track, value]) {
    circle.setAttribute('cx', '10');
    circle.setAttribute('cy', '10');
    circle.setAttribute('r', '8');
    svg.appendChild(circle);
  }
  value.setAttribute('pathLength', '100');
  value.setAttribute('stroke-dasharray', `${progress.percent} ${100 - progress.percent}`);
  if (progress.percent <= 0) value.classList.add('is-empty');
  return svg;
}

function progressMeter(progress) {
  const meter = makeElement('span', 'progress-meter');
  if (!progress) {
    meter.classList.add('pending');
    meter.textContent = '未记录';
    return meter;
  }
  meter.setAttribute('role', 'img');
  meter.setAttribute('aria-label', progressLabel(progress));
  meter.title = progressLabel(progress);
  meter.appendChild(progressRing(progress));
  meter.appendChild(makeElement('span', 'progress-fraction', `${progress.done}/${progress.total}`));
  return meter;
}

const showsProgress = (item) => item.kind !== 'ticket';
const hasRecordedValue = (value) => !!value && !['未记录', '未读取'].includes(value);

function createCard(item, child = false, hitCount = 0) {
  const entry = makeElement('article', `object-entry${child ? ' child-entry' : ''}`);
  const hasFileActions = !item.virtual && /\.md$/i.test(item.relativePath || '');
  const topClasses = ['card-top-row'];
  if (showsProgress(item)) topClasses.push('card-top-row--progress');
  if (hasFileActions) topClasses.push('card-top-row--file-actions');
  const button = makeElement('button', `object-card${child ? ' child-card' : ''}`);
  button.type = 'button';
  button.dataset.objectId = item.id;
  button.setAttribute('aria-pressed', String(item.id === selectedId));
  // 命中标记只是一个视觉层：色条靠内边距避让，徽标是可读文本，卡片其余呈现一律不变。
  if (hitCount > 0) {
    entry.classList.add('object-entry--hit');
    button.classList.add('object-card--hit');
  }

  const top = makeElement('span', topClasses.join(' '));
  const badges = makeElement('span', 'card-badges');
  if (item.ticketNumber) addChip(badges, 'number-chip', `#${item.ticketNumber}`);
  // 合成父级（virtual-parent）不对应任何票据，正文读取失败的对象类型本来不可知：
  // 两者都不渲染类型胶囊，免得把「未分类票据」当事实写在一张不存在的卡上。识别胶囊照常给出。
  if (item.kind !== 'virtual-parent' && !item.readError) badges.appendChild(makeTypeChip(item));
  const recognitionClass = item.recognition === '格式冲突'
    ? 'recognition-chip conflict'
    : item.recognition === '已识别' ? 'recognition-chip' : 'recognition-chip partial';
  addChip(badges, recognitionClass, item.recognition || '部分识别');
  addChip(badges, `status-chip ${statusTone(item.status)}`, `Status：${item.status || '未记录'}`);
  if (item.blocked) addChip(badges, 'blocked-chip', '被阻塞');
  top.appendChild(badges);
  button.appendChild(top);

  const main = makeElement('span', 'card-main');
  main.appendChild(makeElement('span', 'card-title', item.title || '未命名对象'));
  main.appendChild(makeElement('code', 'card-path', item.relativePath || '路径未知'));
  button.appendChild(main);

  const facts = makeElement('span', 'card-facts');
  if (hitCount > 0) addChip(facts, 'hit-chip', `${hitCount} 处命中`);
  const category = item.category?.trim().toLowerCase();
  const knownCategory = category === 'bug' || category === 'enhancement';
  if (item.category) {
    addChip(facts, knownCategory ? `label-chip category-${category}` : 'label-chip', `Category: ${item.category}`);
  }
  if (hasRecordedValue(item.assignee)) {
    addChip(facts, 'label-chip', `Assignee: ${item.assignee}`);
  }
  const labels = item.labels || [];
  const otherLabels = knownCategory ? labels.filter((label) => label.trim().toLowerCase() !== category) : labels;
  for (const label of otherLabels.slice(0, 6)) addChip(facts, 'label-chip', `Label: ${label}`);
  if (item.blockedBy?.length) addChip(facts, 'label-chip', `Blocked by: ${item.blockedBy.join(', ')}`);
  if (facts.childNodes.length) button.appendChild(facts);
  if (hitCount > 0) {
    const hitBar = makeElement('span', 'entry-hit-bar');
    hitBar.setAttribute('aria-hidden', 'true');
    entry.appendChild(hitBar);
  }
  entry.appendChild(button);
  entry.appendChild(createCardTools(item));

  entry.appendChild(createCardAction(item));

  if (item.researchDocCount > 0 && !item.virtual) {
    const link = makeElement('button', 'secondary-button card-research-link', `调研 ${item.researchDocCount}`);
    link.type = 'button';
    link.dataset.researchFeature = item.featureName;
    link.title = `在「文档」视图查看特性「${item.featureName}」的 ${item.researchDocCount} 份调研文档`;
    link.setAttribute('aria-label', `查看特性「${item.featureName}」的 ${item.researchDocCount} 份调研文档`);
    link.addEventListener('click', () => void jumpToFeatureDocs(item.featureName));
    entry.appendChild(link);
  }

  if (item.findings?.length) {
    const list = makeElement('ul', 'findings');
    for (const finding of item.findings) list.appendChild(makeElement('li', '', finding));
    entry.appendChild(list);
  }
  return entry;
}

function createCardTools(item) {
  const tools = makeElement('div', 'card-tools');
  const hasProgress = showsProgress(item);
  if (hasProgress) tools.appendChild(progressMeter(item.progress));
  if (item.virtual || !/\.md$/i.test(item.relativePath || '')) {
    tools.classList.add('card-tools--no-file');
    return tools;
  }
  if (!hasProgress) tools.classList.add('card-tools--no-progress');

  const copyButton = makeElement('button', 'card-tool-button');
  copyButton.type = 'button';
  copyButton.appendChild(makeIcon('copy'));
  copyButton.setAttribute('aria-label', `复制「${item.title || '当前对象'}」Markdown 文件的绝对路径`);
  copyButton.title = '复制 Markdown 文件绝对路径';
  copyButton.addEventListener('click', () => void copyObjectPath(item, copyButton));
  tools.appendChild(copyButton);

  const openButton = makeElement('button', 'card-tool-button');
  openButton.type = 'button';
  openButton.appendChild(makeIcon('openFile'));
  openButton.setAttribute('aria-label', host?.openFileActionLabel?.(item)
    || `在 VS Code 中打开「${item.title || '当前对象'}」Markdown 文件`);
  openButton.title = host?.openFileActionTitle?.(item) || '在 VS Code 中打开 Markdown 文件';
  openButton.addEventListener('click', () => void openObjectMarkdown(item, openButton));
  tools.appendChild(openButton);
  return tools;
}

// 卡片动作只有「复制提示词」一件事：按钮文字取派生出的命令或动作名，条件不足时给出原因。
// 探索地图列首常驻「转规格」，随后并列「推进/补充」与「收口」；
// 规格卡片并列常驻「补充规格并建票」与不卡 100% 进度的「收口」。
function actionBuildersFor(item) {
  if (item.kind === 'spec') return [buildActionPrompt, buildSpecSplitPrompt, buildSpecImplementPrompt, buildSpecSupplementPrompt, buildParentClosePrompt];
  if (item.kind === 'map') return [buildMapToSpecPrompt, buildActionPrompt, buildMapAdvancePrompt, buildParentClosePrompt];
  return [buildActionPrompt];
}

function createCardAction(item) {
  const row = makeElement('div', 'card-actions');
  const entries = actionBuildersFor(item).map((build, index) => {
    try {
      return { build, isPrimary: index === 0, prepared: build(item, promptConfiguration, snapshot?.root) };
    } catch (error) {
      return {
        build,
        isPrimary: index === 0,
        prepared: { actionKind: null, label: null, text: undefined, unavailableReason: error.message },
      };
    }
  });

  // 同一动作种类只渲染一次；可用动作中已有「检查 /wayfinder」（mapInspect）时跳过重复的
  // 「推进/补充 /wayfinder」（mapExecute），不再假设检查一定是原来的主按钮。
  const availableKinds = new Set(entries.map(({ prepared }) => prepared.actionKind).filter(Boolean));
  const seenKinds = new Set();
  const usable = entries.filter(({ prepared }) => {
    if (!prepared.actionKind || seenKinds.has(prepared.actionKind)) return false;
    if (prepared.actionKind === 'mapExecute' && availableKinds.has('mapInspect')) return false;
    seenKinds.add(prepared.actionKind);
    return true;
  });
  if (!usable.length) {
    const reason = makeElement('span', 'action-unavailable', entries[0]?.prepared?.unavailableReason || '条件不足，未生成提示词。');
    reason.setAttribute('role', 'note');
    row.appendChild(reason);
    return row;
  }

  for (const { build, isPrimary, prepared } of usable) {
    const isSecondary = !isPrimary;
    const actionButton = makeElement('button', isSecondary ? 'card-action-button card-action-button--secondary' : 'card-action-button');
    actionButton.type = 'button';
    actionButton.appendChild(makeIcon('play'));
    if (prepared.command) {
      actionButton.appendChild(makeElement('span', 'card-action-caption', prepared.label));
      actionButton.appendChild(makeElement('span', 'card-action-label', prepared.command));
    } else {
      actionButton.appendChild(makeElement('span', 'card-action-label', prepared.label));
    }
    actionButton.setAttribute('aria-label', `执行「${prepared.label}」：复制提示词`);
    actionButton.title = `复制${prepared.label}动作的固定提示词；只写入剪贴板，不会创建、切换、预填或发送会话。`;
    actionButton.addEventListener('click', () => void copyObjectAction(item, build));
    row.appendChild(actionButton);
  }
  return row;
}

function renderErrors() {
  readErrors.replaceChildren();
  const errors = snapshot?.errors || [];
  for (const item of errors) {
    const row = makeElement('div', 'read-error');
    row.setAttribute('role', 'alert');
    row.appendChild(makeElement('code', 'path', item.relativePath || '.scratch'));
    row.appendChild(makeElement('span', '', item.reason || '读取失败。'));
    readErrors.appendChild(row);
  }
}

// 筛选与排序胶囊只差 dataset 前缀：一处生成，两处共用外观、aria-pressed 与键盘可达性。
// label 可以是纯文本，也可以是「图标 + 短名」节点；title 用来保留原始筛选键值。
const cardChip = (keyPrefix, key, value, label, selected, { title = '', ariaLabel = '' } = {}) => {
  const button = makeElement('button', `filter-chip${keyPrefix === 'sort' ? ' sort-chip' : ''}`);
  button.type = 'button';
  if (typeof label === 'string') button.textContent = label;
  else button.appendChild(label);
  button.dataset[`${keyPrefix}Group`] = key;
  button.dataset[`${keyPrefix}Value`] = value;
  button.setAttribute('aria-pressed', String(selected));
  if (title) button.title = title;
  const accessibleName = ariaLabel || title;
  if (accessibleName) button.setAttribute('aria-label', accessibleName);
  return button;
};

// Type 筛选胶囊的视觉：图标 + 短名；筛选键原样写进 title，值与 dataset 一字不动。
// 返回的 content 才是胶囊内容节点，title/ariaLabel 是附带属性，避免和 option.label 语义重叠。
function typeChipOption(option) {
  const visual = typeVisualForValue(option.value);
  const content = makeElement('span', 'filter-chip-type');
  content.appendChild(makeTypeIcon(visual));
  content.appendChild(makeElement('span', '', option.label));
  return { content, title: option.value, ariaLabel: `${option.label}（${option.value}）` };
}

// 在容器里追加一组胶囊，并把焦点还给用户原来停在的那颗（面板会重建节点）。
// label 只给视觉标签，roleLabel 才是读屏念出的组名；两者分开避免「排序筛选」这种混搭命名。
function appendChipGroup(container, { keyPrefix, key, label, roleLabel, rowClass = '' }, options, isSelected, focus) {
  const group = makeElement('div', rowClass ? `card-filter-group ${rowClass}` : 'card-filter-group');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', roleLabel || `${label}筛选`);
  group.appendChild(makeElement('span', 'filter-group-label', label));
  for (const option of options) {
    group.appendChild(cardChip(keyPrefix, key, option.value, option.label, isSelected(option.value)));
  }
  container.appendChild(group);
  if (focus.key === key) {
    const nextFocus = [...group.querySelectorAll('button')]
      .find((button) => button.dataset[`${keyPrefix}Value`] === focus.value);
    nextFocus?.focus({ preventScroll: true });
  }
  return group;
}

function isNonDefaultCardSort(sort) {
  return sort.parent.direction !== DEFAULT_CARD_SORT.parent.direction
    || sort.child.by !== DEFAULT_CARD_SORT.child.by
    || sort.child.direction !== DEFAULT_CARD_SORT.child.direction;
}

function activeCardFilterExtraCount() {
  return cardFilters.types.length + cardFilters.labels.length + (isNonDefaultCardSort(cardSort) ? 1 : 0);
}

// 关闭「更多」浮层只更新工具栏本身：外部 pointerdown 时若整表重画，被点的卡片会在 click 前丢失。
function closeCardFilterMoreMenu(restoreFocus = false) {
  if (!cardFilterSections.extra) return;
  cardFilterSections.extra = false;
  if (cardFilterExtraMenu) cardFilterExtraMenu.hidden = true;
  const toggle = cardFilterControls.querySelector('button[data-filter-section-toggle="extra"]');
  if (!toggle) return;
  const activeExtraCount = activeCardFilterExtraCount();
  toggle.textContent = `${activeExtraCount > 0 ? `更多 (${activeExtraCount})` : '更多'} ▾`;
  toggle.setAttribute('aria-expanded', 'false');
  toggle.classList.toggle('is-active', activeExtraCount > 0);
  if (restoreFocus) toggle.focus({ preventScroll: true });
}

function positionCardFilterMoreMenu() {
  const menu = cardFilterExtraMenu;
  if (!menu || menu.hidden || !cardFilterControls.getClientRects().length) return;
  const rect = cardFilterControls.getBoundingClientRect();
  const placed = placeCardFilterMenu({
    anchor: { left: rect.left + 10, bottom: rect.bottom, width: rect.width - 20 },
    viewport: { width: window.innerWidth, height: window.innerHeight },
  });
  menu.style.left = `${placed.left}px`;
  menu.style.top = `${placed.top}px`;
  menu.style.width = `${placed.width}px`;
  menu.style.maxHeight = `${placed.maxHeight}px`;
}

function makeFilterSectionToggle(section, controlsId, label, expanded, active = false) {
  const button = makeElement(
    'button',
    `filter-chip filter-collapse-toggle${active ? ' is-active' : ''}`,
    `${label} ${expanded ? '▴' : '▾'}`,
  );
  button.type = 'button';
  button.dataset.filterSectionToggle = section;
  button.setAttribute('aria-expanded', String(expanded));
  button.setAttribute('aria-controls', controlsId);
  return button;
}

// 排序胶囊复用筛选胶囊的外观与 aria-pressed 语义，单独占行；渲染顺序固定为 Label → 父票排序 → 子票排序 → 子票方向。
function renderCardSortControls(container = cardFilterControls, focus = {}) {
  appendChipGroup(container, {
    keyPrefix: 'sort', key: CARD_SORT_GROUP_KEYS.parentDirection, label: '父票排序', roleLabel: '父票排序（按更新）', rowClass: 'card-sort-group',
  }, CARD_SORT_DIRECTION_OPTIONS, (value) => value === cardSort.parent.direction, focus);
  appendChipGroup(container, {
    keyPrefix: 'sort', key: CARD_SORT_GROUP_KEYS.childBy, label: '子票排序', roleLabel: '子票排序依据', rowClass: 'card-sort-group',
  }, CARD_SORT_BY_OPTIONS, (value) => value === cardSort.child.by, focus);
  appendChipGroup(container, {
    keyPrefix: 'sort', key: CARD_SORT_GROUP_KEYS.childDirection, label: '子票方向', roleLabel: '子票排序方向', rowClass: 'card-sort-group',
  }, CARD_SORT_DIRECTION_OPTIONS, (value) => value === cardSort.child.direction, focus);
  cardFilterControls.setAttribute('data-sort-note', sortNote(cardSort));
}
// 多选胶囊组的「全部」是清空项：值留空、带 filterClear，选中态看的是「一项都没选」。
function appendMultiChipGroup(container, key, label, options, selectedValues, focus, decorate = null) {
  const group = makeElement('div', 'card-filter-group');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', `${label}筛选`);
  group.appendChild(makeElement('span', 'filter-group-label', label));
  const clearChip = cardChip('filter', key, '', '全部', selectedValues.length === 0);
  clearChip.dataset.filterClear = 'true';
  group.appendChild(clearChip);
  for (const option of options) {
    const extra = decorate ? decorate(option) : null;
    group.appendChild(cardChip(
      'filter', key, option.value, extra?.content ?? option.label, selectedValues.includes(option.value),
      extra ? { title: extra.title, ariaLabel: extra.ariaLabel } : {},
    ));
  }
  container.appendChild(group);
  if (focus.key !== key) return;
  const nextFocus = [...group.querySelectorAll('button')]
    .find((button) => (focus.clear ? button.dataset.filterClear === 'true' : button.dataset.filterValue === focus.value));
  nextFocus?.focus({ preventScroll: true });
}

function renderCardFilterControls(view) {
  const focused = document.activeElement?.closest?.('button[data-filter-group]');
  const focus = {
    key: focused?.dataset.filterGroup,
    value: focused?.dataset.filterValue,
    clear: focused?.dataset.filterClear === 'true',
  };
  const focusedSort = document.activeElement?.closest?.('button[data-sort-group]');
  const sortFocus = {
    key: focusedSort?.dataset.sortGroup,
    value: focusedSort?.dataset.sortValue,
  };
  const focusedToggle = document.activeElement?.closest?.('button[data-filter-section-toggle]')?.dataset.filterSectionToggle;
  cardFilterControls.replaceChildren();

  const statusGroup = appendChipGroup(cardFilterControls, { keyPrefix: 'filter', key: 'status', label: '状态' },
    [
      { value: 'unfinished', label: '未完成' },
      { value: 'ended', label: '已结束' },
      { value: 'all', label: '全部' },
      { value: 'blocked', label: '被阻塞' },
    ], (value) => value === cardFilters.status, focus);

  const sortCustomized = isNonDefaultCardSort(cardSort);
  const activeExtraCount = activeCardFilterExtraCount();
  const extraLabel = cardFilterSections.extra
    ? '收起'
    : (activeExtraCount > 0 ? `更多 (${activeExtraCount})` : '更多');
  statusGroup.appendChild(makeFilterSectionToggle(
    'extra', 'card-filter-extra', extraLabel, cardFilterSections.extra, !cardFilterSections.extra && activeExtraCount > 0,
  ));

  const extraSection = makeElement('div', 'card-filter-extra');
  extraSection.id = 'card-filter-extra';
  extraSection.setAttribute('role', 'group');
  extraSection.setAttribute('aria-label', '更多筛选');
  extraSection.hidden = !cardFilterSections.extra;
  cardFilterExtraMenu = extraSection;
  appendMultiChipGroup(extraSection, 'types', 'Type', view.typeOptions, cardFilters.types, focus, typeChipOption);
  appendMultiChipGroup(extraSection, 'labels', 'Label',
    view.labelOptions.map((label) => ({ value: label, label })), cardFilters.labels, focus);

  const sortToggleRow = makeElement('div', 'card-filter-group card-sort-toggle-row');
  sortToggleRow.appendChild(makeFilterSectionToggle(
    'sort', 'card-sort-controls', cardFilterSections.sort ? '收起排序' : '排序',
    cardFilterSections.sort, !cardFilterSections.sort && sortCustomized,
  ));
  sortToggleRow.appendChild(makeElement('span', 'card-sort-summary', sortNote(cardSort)));
  extraSection.appendChild(sortToggleRow);

  const sortSection = makeElement('div', 'card-sort-controls');
  sortSection.id = 'card-sort-controls';
  sortSection.hidden = !cardFilterSections.sort;
  renderCardSortControls(sortSection, sortFocus);
  extraSection.appendChild(sortSection);
  cardFilterControls.appendChild(extraSection);

  if (focusedToggle) {
    cardFilterControls.querySelector(`button[data-filter-section-toggle="${focusedToggle}"]`)?.focus({ preventScroll: true });
  }
}
function syncSearchResetButton() {
  cardSearchClear.hidden = cardSearch.text === '';
}

function getCardSearchForm() {
  return document.getElementById('card-search');
}

// 输入框与「切到搜索模式补一次请求」共用同一入口：一处决定何时发请求、何时丢弃旧结果。
function startBodySearch() {
  dispatchBodySearch(beginBodySearch(bodySearch, cardSearch.text));
}

function dispatchBodySearch(started) {
  bodySearchDebounce.cancel();
  bodySearch = started.state;
  if (started.requestId) {
    void fetchBodySearch(started.requestId, started.state.text);
  } else {
    // 清空输入等价于没有检索：错误与「正在搜索」随旧词一起消失。
    setBodySearchStatus('');
    renderList();
    renderPreviewSearchHighlight();
  }
}

// 防抖只作用于输入：模式切换、清空与刷新走立即路径（见各自处理函数）。
const bodySearchDebounce = createDebounce(BODY_SEARCH_DEBOUNCE_MS, () => startBodySearch());

function setBodySearchStatus(message, isError = false) {
  bodySearchStatusLine.textContent = message;
  bodySearchStatusLine.classList.toggle('is-error', isError && message !== '');
  bodySearchStatusLine.hidden = message === '';
  // 结果行与状态行互斥：同一处只留一句话，不叠两行小字。
  if (message !== '') {
    bodySearchResult.hidden = true;
    bodySearchSwitchAll.hidden = true;
  }
}

// 结果行：本视图与全库两个命中数、不可读卡片数，以及「切换到全部」这一个显式入口。
// 两者都为 0 时不显示数字，只说「无命中」；不可读提示照常跟在后面。
// 在途检索期间收起结果行：那一行的数字属于上一个检索词，不能让用户拿它做判断。
function renderBodySearchResult(view) {
  const busy = bodySearchBusy(bodySearch, { mode: cardSearch.mode });
  const summary = view && !busy
    ? bodySearchSummary(bodySearch, {
      mode: cardSearch.mode,
      stale: snapshotStale.hidden === false,
      // 目录开关决定已完成子票是否计入，分组折叠只隐藏卡片。
      visibleIds: viewVisibleIds(view).concat(extraCompletedCardIds(view, {
        expandedCompleted: expandedCompletedGroups,
      })),
      status: cardFilters.status,
    })
    : null;
  bodySearchResult.hidden = !summary;
  bodySearchSwitchAll.hidden = !summary?.canSwitchToAll;
  if (!summary) {
    bodySearchCounts.textContent = '';
    return;
  }
  const shown = [];
  if (!summary.none) {
    shown.push(`本视图命中 ${summary.viewHits}`);
    shown.push(`全库命中 ${summary.libraryHits}`);
  }
  if (summary.unreadable > 0) shown.push(`${summary.unreadable} 张正文不可读，未计入搜索`);
  bodySearchCounts.textContent = shown.length ? shown.join(' · ') : '无命中';
}

function updateBodySearchStatus() {
  if (!snapshot?.root || snapshotStale.hidden === false) {
    setBodySearchStatus('');
    return;
  }
  if (cardSearch.mode !== 'search' || cardSearch.text === '') {
    setBodySearchStatus('');
    return;
  }
  if (bodySearchBusy(bodySearch, { mode: cardSearch.mode })) {
    setBodySearchStatus('正在搜索…');
    return;
  }
  if (bodySearch.error) {
    setBodySearchStatus(`正文检索失败：${bodySearch.error}`, true);
    return;
  }
  setBodySearchStatus('');
}

// 快照过期（刷新失败）或没有工作区时，检索输入框与模式切换一律停手。
function syncSearchControls() {
  const usable = searchControlsUsable({
    root: snapshot?.root,
    stale: snapshotStale.hidden === false,
  });
  cardSearchInput.disabled = !usable;
  for (const button of cardSearchModes.querySelectorAll('[data-search-mode]')) button.disabled = !usable;
  getCardSearchForm()?.setAttribute('aria-disabled', String(!usable));
}

// 清空结果时保留请求序号，避免换工作区或切回搜索后复用旧请求的编号。
function clearBodySearch() {
  bodySearchDebounce.cancel();
  bodySearch = applySnapshotStale(bodySearch);
  setBodySearchStatus('');
}

function updateSearchModeButtons() {
  for (const button of cardSearchModes.querySelectorAll('[data-search-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.searchMode === cardSearch.mode));
  }
}

function resetCardSearch() {
  const changed = cardSearch.text !== '' || cardSearch.mode !== 'filter';
  // 正文检索与检索框同寿命：清空检索词也清掉命中、在途请求与待发的防抖计时。
  clearBodySearch();
  if (!changed) return false;
  cardSearch = { text: '', mode: 'filter' };
  cardSearchInput.value = '';
  updateSearchModeButtons();
  syncSearchResetButton();
  return true;
}

function listView() {
  return deriveCardFilterView(snapshot, {
    ...cardFilters,
    text: cardSearch.mode === 'filter' ? cardSearch.text : undefined,
    sort: cardSort,
  });
}

// 预览里的卡片一旦被筛掉就整段退出：预览、选中与在途读取一起作废，不留缓存正文冒充可见对象。
function dropExcludedPreview() {
  previewRequest += 1;
  dropGitTicketLinkSourceForPreview();
  selectedId = null;
  selectedContentHash = null;
  selectedPreviewRecord = null;
  selectedPreviewMarkdown = null;
  narrowPreviewOpen = false;
  updateResponsiveView();
  preview.replaceChildren(makeElement('p', 'empty-note', '选择一张卡片以只读读取并预览对应文件。'));
  // 预览退出时预览刻度一起消失，列表面板刻度仍按命中卡片保留。
  clearTicks(tickRails.get(preview));
  refreshTickRails();
}

// 渲染前核对：折叠只隐藏行，不算把卡片筛掉。候选集合包含可点开的已完成子票，
// 只有筛选真正排除它时才退出预览；核对本身不碰 DOM，卡片照常在随后的渲染里画完。
function syncPreviewVisibility(view) {
  if (!snapshot || selectedId === null) return;
  const visibleIds = filterCandidateIds(view);
  const retained = previewRetained({ selectedId, visibleIds, exists: (id) => !!findObject(id) });
  if (window.__mlpDiag) console.debug('[mlp-diag] preview check', { selectedId, retained, visibleCount: visibleIds.length });
  if (retained) return;
  dropExcludedPreview();
}

// 诊断开关：控制台执行 window.__mlpDiag = true 后重载面板，可见渲染与刻度链路的逐轮日志。
// 定位完成后与 module-preflight.mjs 一起删除。
window.__mlpDiag = false;

function appendObjectGroups(container, groups, createMarkedCard, isCollapsed, isCompletedExpanded = () => false, hitCounts) {
  for (const [groupIndex, folderGroup] of groups.entries()) {
    const {
      key, featureName, virtual, parents: groupParents, children, childTiers,
      completedChildren = [], completedChildTiers = [], totalChildCount,
    } = folderGroup;
    const collapsed = isCollapsed(key);
    const showCompleted = completedChildren.length > 0 && isCompletedExpanded(key);
    const hasChildRows = children.length > 0 || showCompleted;
    const completedListId = `completed-${encodeURIComponent(key)}`;
    const groupLabel = virtual
      ? (featureName ? `${featureName} · 未知父级` : '未知父级')
      : (featureName || groupParents[0]?.parent?.title || '未命名目录');
    const group = makeElement('section', `object-group${groupIndex % 2 ? ' object-group--alternate' : ''}`);
    group.dataset.groupKey = key;
    group.dataset.groupTitle = groupLabel;

    const heading = makeElement('div', 'object-group-heading');
    heading.appendChild(makeElement('h3', '', groupLabel));
    const countLabel = virtual
      ? `${totalChildCount} 张归属未确定票据`
      : `${totalChildCount} 张目录内票据`;
    heading.appendChild(makeElement('p', '', countLabel));
    if (collapsed && hitCounts) {
      const childIds = new Set(children.map((child) => child.id));
      if (showCompleted) {
        for (const child of completedChildren) childIds.add(child.id);
      }
      let hiddenHits = 0;
      for (const id of childIds) {
        if (Number.isFinite(hitCounts[id])) hiddenHits += hitCounts[id];
      }
      if (hiddenHits > 0) heading.appendChild(makeElement('span', 'group-hit-count', `${hiddenHits} 处命中`));
    }
    const headingActions = makeElement('div', 'object-group-heading-actions');
    const count = completedChildren.length;
    const collapseLabel = `收起「${groupLabel}」的 ${count} 张已完成子票`;
    if (count) {
      const expanded = showCompleted && !collapsed;
      const actionLabel = expanded ? collapseLabel : `展开「${groupLabel}」的 ${count} 张已完成子票`;
      const toggle = makeElement('button', 'completed-children-toggle');
      toggle.type = 'button';
      toggle.dataset.completedGroup = key;
      toggle.setAttribute('aria-expanded', String(expanded));
      // 收起时子票区不在 DOM 里，不留下指向不存在 id 的 aria-controls。
      if (expanded) toggle.setAttribute('aria-controls', completedListId);
      toggle.title = actionLabel;
      toggle.setAttribute('aria-label', actionLabel);
      toggle.appendChild(makeIcon(expanded ? 'chevronDown' : 'chevronRight'));
      toggle.appendChild(makeElement('span', 'completed-children-toggle-label', `已完成 ${count}`));
      headingActions.appendChild(toggle);
    }
    if (hasChildRows) {
      const collapseButton = makeElement('button', 'collapse-button', collapsed ? '展开子票' : '收起子票');
      collapseButton.type = 'button';
      collapseButton.appendChild(makeIcon(collapsed ? 'chevronRight' : 'chevronDown'));
      collapseButton.setAttribute('aria-expanded', String(!collapsed));
      collapseButton.setAttribute('aria-controls', `children-${key}`);
      collapseButton.dataset.collapseParent = key;
      headingActions.appendChild(collapseButton);
    }
    if (headingActions.children.length) heading.appendChild(headingActions);
    group.appendChild(heading);

    if (groupParents.length) {
      const parentStack = makeElement('div', 'object-group-parents');
      for (const { parent, matched } of groupParents) {
        const parentCard = createMarkedCard(parent);
        if (!matched) parentCard.classList.add('object-entry--context');
        parentStack.appendChild(parentCard);
      }
      group.appendChild(parentStack);
    }

    if (hasChildRows) {
      const childList = makeElement('div', 'child-list');
      childList.id = `children-${key}`;
      childList.hidden = collapsed;
      childList.setAttribute('aria-label', `${groupLabel} 的目录内票据`);
      const showTierHeadings = childTiers.length > 1;
      for (const tier of childTiers) {
        if (showTierHeadings) {
          const tierHeading = makeElement('div', 'child-tier-heading');
          tierHeading.dataset.childTier = tier.key;
          tierHeading.appendChild(makeElement('span', '', tier.label));
          tierHeading.appendChild(makeElement('span', 'child-tier-count', String(tier.children.length)));
          childList.appendChild(tierHeading);
        }
        for (const child of tier.children) childList.appendChild(createMarkedCard(child, true));
      }
      if (showCompleted) {
        const divider = makeElement('button', 'completed-section-toggle');
        divider.type = 'button';
        divider.dataset.completedGroup = key;
        divider.setAttribute('aria-expanded', 'true');
        divider.setAttribute('aria-controls', completedListId);
        divider.title = collapseLabel;
        divider.setAttribute('aria-label', collapseLabel);
        divider.appendChild(makeElement('span', 'completed-section-label', `已完成 (${count})`));
        divider.appendChild(makeIcon('chevronDown'));
        childList.appendChild(divider);

        const completedList = makeElement('div', 'completed-child-list');
        completedList.id = completedListId;
        completedList.setAttribute('aria-label', `已完成 (${count}) 子票`);
        const showCompletedTierHeadings = completedChildTiers.length > 1;
        for (const tier of completedChildTiers) {
          if (showCompletedTierHeadings) {
            const tierHeading = makeElement('div', 'child-tier-heading');
            tierHeading.dataset.childTier = tier.key;
            tierHeading.appendChild(makeElement('span', '', tier.label));
            tierHeading.appendChild(makeElement('span', 'child-tier-count', String(tier.children.length)));
            completedList.appendChild(tierHeading);
          }
          for (const child of tier.children) completedList.appendChild(createMarkedCard(child, true));
        }
        childList.appendChild(completedList);
      }
      group.appendChild(childList);
    }
    container.appendChild(group);
  }
}

function syncChildrenMasterToggle(view) {
  if (!childrenMasterToggle) return;
  const active = Boolean(snapshot);
  childrenMasterToggle.hidden = !active;
  if (!active) {
    childrenMasterToggle.disabled = true;
    childrenMasterToggle.replaceChildren();
    return;
  }
  const expanded = anyParentExpanded(view, {
    isCollapsed: (key) => collapsedParents.has(key),
    expandedCompleted: expandedCompletedGroups,
  });
  const expandable = anyParentExpanded(view, { expandedCompleted: expandedCompletedGroups });
  childrenMasterToggle.disabled = !expandable;
  childrenMasterToggle.dataset.childrenToggle = expanded ? 'collapse' : 'expand';
  const label = expanded ? '折叠所有子票' : '展开所有子票';
  childrenMasterToggle.title = label;
  childrenMasterToggle.setAttribute('aria-label', label);
  childrenMasterToggle.replaceChildren(makeIcon(expanded ? 'collapseAll' : 'expandAll'));
}

// 列表视口里的票据盒：只算实际显示出来的 .object-entry，折叠区里的隐藏卡片不参与锚点。
function collectListAnchorCards() {
  const cards = [];
  for (const entry of objectList.querySelectorAll('.object-entry')) {
    const button = entry.querySelector('[data-object-id]');
    if (!button) continue;
    const rect = entry.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const id = button.dataset.objectId;
    cards.push({
      id,
      parentId: findObject(id)?.parentId || null,
      top: rect.top,
      bottom: rect.bottom,
    });
  }
  return cards;
}

function captureListScrollAnchor(toStatus) {
  if (!listScroll) return null;
  return captureListAnchor({
    cards: collectListAnchorCards(),
    viewportTop: listScroll.getBoundingClientRect().top,
    viewportHeight: listScroll.clientHeight,
    fromStatus: cardFilters.status,
    toStatus,
    selectedId,
  });
}

function restoreListScrollAnchor(anchor) {
  if (!listScroll) return;
  const resolved = resolveListScrollAnchor({
    anchor,
    cards: collectListAnchorCards(),
    viewportTop: listScroll.getBoundingClientRect().top,
    currentScrollTop: listScroll.scrollTop,
    scrollHeight: listScroll.scrollHeight,
    clientHeight: listScroll.clientHeight,
  });
  setListScrollTop(resolved.scrollTop);
}

function renderListAtAnchor(scrollAnchor) {
  pendingListScrollAnchor = scrollAnchor;
  try {
    renderList();
  } finally {
    pendingListScrollAnchor = undefined;
  }
}

function renderList() {
  if (window.__mlpDiag) console.debug('[mlp-diag] renderList', { selectedId, status: cardFilters.status, parents: snapshot?.parents?.length, tickets: snapshot?.tickets?.length });
  const scrollTop = listScrollTop();
  const pageScrollTop = window.scrollY;
  objectList.replaceChildren();
  if (!snapshot) {
    cardFilterExtraMenu = null;
    cardFilterControls.replaceChildren();
    syncSearchResetButton();
    updateBodySearchStatus();
    renderBodySearchResult(null);
    setListScrollTop(scrollTop);
    window.scrollTo(0, pageScrollTop);
    hideBackToParent();
    syncChildrenMasterToggle(null);
    return;
  }

  const view = listView();
  if (window.__mlpDiag) console.debug('[mlp-diag] renderList view', { status: cardFilters.status, groups: view.groups.map((g) => `${g.key}:(${g.parents.map(({ parent }) => parent.kind).join('+')})[${g.children.length}]`), unowned: view.unowned.length, visibleCount: view.visibleCount });
  // 预览核对必须在同一轮渲染内、且先于画卡片：清掉选中后画的卡片才不带旧高亮。
  syncPreviewVisibility(view);
  // 搜索模式只在命中的卡片上做标记，不改变可见集合：未命中的卡片与改动前逐像素一致。
  const hitCounts = bodyHitHits(bodySearch, { mode: cardSearch.mode, stale: snapshotStale.hidden === false });
  const createMarkedCard = (item, child = false) => createCard(item, child, hitCounts[item.id] || 0);
  // 在途或失败时逐卡徽标可保留上次结果，分组不把旧次数当作当前查询的汇总。
  const settledHits = bodySearch.viewText && !bodySearch.searching && !bodySearch.error ? hitCounts : null;
  renderCardFilterControls(view);
  appendObjectGroups(
    objectList,
    view.groups,
    createMarkedCard,
    (key) => collapsedParents.has(key),
    (key) => expandedCompletedGroups.has(key),
    settledHits,
  );

  if (view.unowned.length) {
    const section = makeElement('section', 'unowned-section');
    section.appendChild(makeElement('h3', '', '归属不明确的票据候选'));
    section.appendChild(makeElement('p', '', '保留路径、原因和可读预览；不猜测父级。'));
    for (const item of view.unowned) section.appendChild(createMarkedCard(item, true));
    objectList.appendChild(section);
  }

  if (view.visibleCount === 0 && view.totalCount > 0) {
    const emptyNote = makeElement('p', 'empty-note', '当前筛选没有匹配的卡片。');
    const clearButton = makeElement('button', 'secondary-button', '清除筛选');
    clearButton.type = 'button';
    clearButton.dataset.cardFilterReset = 'true';
    emptyNote.appendChild(clearButton);
    objectList.appendChild(emptyNote);
  } else if (view.totalCount === 0 && snapshot.errors.length) {
    objectList.appendChild(makeElement('p', 'empty-note', '无法完整读取约定目录；上方错误不是空项目状态。'));
  } else if (view.totalCount === 0) {
    const message = snapshot.scratchPresent
      ? '约定目录中没有可识别的规格、探索地图或票据。可识别文件位置：.scratch/<feature>/spec.md、map.md 与 issues/*.md。'
      : '你已手动选择的目录没有 .scratch 约定目录；当前没有可识别的本地对象。面板不会创建目录或文件。';
    objectList.appendChild(makeElement('p', 'empty-note', message));
  }

  const extraCompletedCount = extraCompletedCardIds(view, {
    expandedCompleted: expandedCompletedGroups,
    isCollapsed: (key) => collapsedParents.has(key),
  }).length;
  listSummary.textContent = `显示 ${view.visibleCount} / 共 ${view.totalCount} 张卡片`
    + (extraCompletedCount > 0 ? ` · 额外展开 ${extraCompletedCount} 张已完成` : '')
    + (snapshot.errors.length ? ` · ${snapshot.errors.length} 项读取错误` : '');
  syncChildrenMasterToggle(view);
  syncSearchResetButton();
  updateBodySearchStatus();
  renderBodySearchResult(view);
  setListScrollTop(scrollTop);
  window.scrollTo(0, pageScrollTop);
  if (pendingListScrollAnchor !== undefined) restoreListScrollAnchor(pendingListScrollAnchor);
  // 等票据重新占满列表后再量工具栏：窄版面滚动条出现会改变换行与工具栏底边。
  if (cardFilterSections.extra) positionCardFilterMoreMenu();
  // 列表重排、筛选或药丸变化后，刻度按新的卡片位置重算。
  refreshTickRails();
  refreshBackToParent();
}

function applySharedGitProjectSnapshot(nextRoot) {
  const change = switchSharedGitProject(gitSharedContext, nextRoot);
  if (!change.changed) return change;
  clearGitPromptDisplay();
  if (change.linkInvalidated) abortGitLinkRequests();
  if (change.ticketLinkInvalidated) abortGitTicketLinkRequests();
  if (change.linkClosedBrowse) hideGitLinkViewDom();
  if (change.ticketLinkClosedBrowse) hideGitTicketLinkViewDom();
  return change;
}

function renderSnapshot(nextSnapshot) {
  snapshot = nextSnapshot;
  promptConfiguration = nextSnapshot?.promptTemplates || promptConfiguration;
  applySharedGitProjectSnapshot(snapshot?.root ?? null);
  syncViewVisibility();
  updateDirectoryButton(snapshot);
  projectBadges?.sync(visibleProjectTabs(tabOrderContext()), 'current');
  syncDocsWithSnapshot();
  syncTodosWithSnapshot();
  syncGitWithSnapshot();
  if (!snapshot?.root) {
    resetListExpansion();
    narrowPreviewOpen = false;
    updateResponsiveView();
    snapshotStale.hidden = true;
    snapshotStale.textContent = '';
    syncSearchControls();
    hideBackToParent();
    return;
  }

  snapshotStale.hidden = true;
  snapshotStale.textContent = '';
  updateResponsiveView();
  rootInput.value = snapshot.root;
  renderErrors();
  renderList();
  syncSearchControls();

  if (selectedId && !findObject(selectedId)) {
    dropGitTicketLinkSourceForPreview();
    showUnavailable(selectedPreviewRecord, '所选对象已不在最新扫描结果中；没有显示缓存正文。可再次刷新检查它是否已移回。');
  } else if (selectedId && !filterCandidateIds(listView()).includes(selectedId)) {
    // 刷新后卡片还在、只是被当前筛选排除：同样退出预览，不留一块指向不可见对象的正文。
    // renderList() 已完整画完新视图，这里清选中不会留下空白列表。
    dropExcludedPreview();
  } else if (selectedId) {
    const buttons = objectList.querySelectorAll('[data-object-id]');
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.objectId === selectedId));
    }
  } else {
    preview.replaceChildren(makeElement('p', 'empty-note', '选择一张卡片以只读读取并预览对应文件。'));
  }
}

let selectedPreviewRecord = null;

// 行内文本按命中切开后逐段写入文本节点：命中段用 <mark>，其余原样。
// 只处理 `[可见文字](目标)` 这层结构：方括号与目标原样留下，链接目标不参与标记。
function appendTokenText(parent, value, searchTerms) {
  const text = String(value);
  const segments = searchTerms?.length ? linkStructureSegments(text, searchTerms) : [{ text, hit: false }];
  for (const segment of segments) {
    if (!segment.hit) {
      parent.appendChild(document.createTextNode(segment.text));
      continue;
    }
    const mark = document.createElement('mark');
    mark.className = 'search-hit';
    mark.textContent = segment.text;
    parent.appendChild(mark);
  }
}

function linkStructureSegments(text, searchTerms) {
  const out = [];
  let lastIndex = 0;
  for (const match of text.matchAll(/\[([^\]]*)\]\(([^)]*)\)/g)) {
    const index = match.index ?? 0;
    if (index > lastIndex) out.push(...splitTextByTerms(text.slice(lastIndex, index), searchTerms));
    out.push({ text: '[' }, ...splitTextByTerms(match[1], searchTerms), { text: `](${match[2]})` });
    lastIndex = index + match[0].length;
  }
  if (lastIndex < text.length) out.push(...splitTextByTerms(text.slice(lastIndex), searchTerms));
  return out;
}

function renderInline(parent, source, searchTerms = null) {
  const text = String(source);
  const token = /(`[^`]*`|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\))/g;
  let lastIndex = 0;
  for (const match of text.matchAll(token)) {
    const index = match.index ?? 0;
    if (index > lastIndex) appendTokenText(parent, text.slice(lastIndex, index), searchTerms);
    const raw = match[0];
    if (raw.startsWith('`')) {
      const code = makeElement('code', '');
      code.textContent = raw.slice(1, -1);
      parent.appendChild(code);
    } else if (raw.startsWith('**') || raw.startsWith('__')) {
      const strong = makeElement('strong', '');
      appendTokenText(strong, raw.slice(2, -2), searchTerms);
      parent.appendChild(strong);
    } else if (raw.startsWith('*') || raw.startsWith('_')) {
      const em = makeElement('em', '');
      appendTokenText(em, raw.slice(1, -1), searchTerms);
      parent.appendChild(em);
    } else {
      const linkText = match[2];
      const destination = match[3];
      let safeUrl = null;
      try {
        const parsed = new URL(destination);
        if (['http:', 'https:', 'mailto:'].includes(parsed.protocol)) safeUrl = parsed.href;
      } catch {
        safeUrl = null;
      }
      if (safeUrl) {
        const link = makeElement('a', '');
        // 只有链接可见文字参与高亮；href 原样保留，不参与匹配。
        appendTokenText(link, linkText, searchTerms);
        link.href = safeUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        parent.appendChild(link);
      } else {
        appendTokenText(parent, raw, searchTerms);
      }
    }
    lastIndex = index + raw.length;
  }
  if (lastIndex < text.length) appendTokenText(parent, text.slice(lastIndex), searchTerms);
}

function renderMarkdown(host, markdown, headings = null, searchTerms = null) {
  host.replaceChildren();
  const lines = String(markdown).split(/\r?\n/);
  // 章节 id 由服务端从同一份正文派生；渲染时按出现顺序对齐，重复标题也能各得唯一锚点。
  const anchors = (headings ?? []).map((heading) => ({
    id: heading.id,
    level: heading.level,
    text: heading.text,
  }));
  let anchorCursor = 0;
  let index = 0;
  let paragraph = [];
  const flushParagraph = () => {
    if (!paragraph.length) return;
    const block = document.createElement('p');
    renderInline(block, paragraph.join(' '), searchTerms);
    host.appendChild(block);
    paragraph = [];
  };
  const isBlockStart = (line) => /^(?:#{1,6}[ \t]+|```|~~~|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+|\|.*\|[ \t]*$|(?:[-*_][ \t]*){3,}$)/.test(line.trim());
  const tableCells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      index += 1;
      continue;
    }

    const fence = /^(```|~~~)(.*)$/.exec(trimmed);
    if (fence) {
      flushParagraph();
      const marker = fence[1];
      const codeLines = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith(marker)) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      appendTokenText(code, codeLines.join('\n'), searchTerms);
      pre.appendChild(code);
      host.appendChild(pre);
      continue;
    }

    const heading = /^(#{1,6})[ \t]+(.+)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      const level = heading[1].length;
      const text = heading[2].trim().replace(/[ \t]*#*[ \t]*$/, '');
      const element = document.createElement(`h${level}`);
      renderInline(element, text, searchTerms);
      const anchor = anchors[anchorCursor];
      if (anchor && anchor.level === level && anchor.text === text) {
        anchorCursor += 1;
        element.id = anchor.id;
        element.dataset.skillHeading = anchor.id;
        element.tabIndex = -1;
      }
      host.appendChild(element);
      index += 1;
      continue;
    }

    if (/^(?:[-*_][ \t]*){3,}$/.test(trimmed)) {
      flushParagraph();
      host.appendChild(document.createElement('hr'));
      index += 1;
      continue;
    }

    if (/^\|.*\|[ \t]*$/.test(trimmed) && index + 1 < lines.length
      && /^\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?$/.test(lines[index + 1].trim())) {
      flushParagraph();
      const headers = tableCells(trimmed);
      const table = document.createElement('table');
      const head = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const value of headers) {
        const cell = document.createElement('th');
        renderInline(cell, value, searchTerms);
        headRow.appendChild(cell);
      }
      head.appendChild(headRow);
      table.appendChild(head);
      index += 2;
      const body = document.createElement('tbody');
      while (index < lines.length && /^\|.*\|[ \t]*$/.test(lines[index].trim())) {
        const row = document.createElement('tr');
        for (const value of tableCells(lines[index])) {
          const cell = document.createElement('td');
          renderInline(cell, value, searchTerms);
          row.appendChild(cell);
        }
        body.appendChild(row);
        index += 1;
      }
      table.appendChild(body);
      host.appendChild(table);
      continue;
    }

    if (/^>[ \t]?/.test(trimmed)) {
      flushParagraph();
      const quote = document.createElement('blockquote');
      const content = [];
      while (index < lines.length && /^>[ \t]?/.test(lines[index].trim())) {
        content.push(lines[index].trim().replace(/^>[ \t]?/, ''));
        index += 1;
      }
      const block = document.createElement('p');
      renderInline(block, content.join(' '), searchTerms);
      quote.appendChild(block);
      host.appendChild(quote);
      continue;
    }

    const unordered = /^([-*+])[ \t]+(.+)$/.exec(trimmed);
    const ordered = /^\d+[.)][ \t]+(.+)$/.exec(trimmed);
    if (unordered || ordered) {
      flushParagraph();
      const rootList = document.createElement(ordered ? 'ol' : 'ul');
      // 缩进更深的一层挂到上一项里，保留原文的层级关系，而不是压平成同级项。
      const stack = [{ indent: line.length - line.trimStart().length, list: rootList }];
      while (index < lines.length) {
        const current = lines[index];
        const currentTrimmed = current.trim();
        const indent = current.length - current.trimStart().length;
        const isOrdered = /^\d+[.)][ \t]+/.test(currentTrimmed);
        const match = isOrdered
          ? /^\d+[.)][ \t]+(.+)$/.exec(currentTrimmed)
          : /^[-*+][ \t]+(.+)$/.exec(currentTrimmed);
        if (!match) break;
        while (stack.length > 1 && indent < stack.at(-1).indent) stack.pop();
        if (indent > stack.at(-1).indent) {
          const parentItem = stack.at(-1).list.lastElementChild;
          if (parentItem) {
            const nested = document.createElement(isOrdered ? 'ol' : 'ul');
            parentItem.appendChild(nested);
            stack.push({ indent, list: nested });
          }
        }
        const item = document.createElement('li');
        renderInline(item, match[1], searchTerms);
        stack.at(-1).list.appendChild(item);
        index += 1;
      }
      host.appendChild(rootList);
      continue;
    }

    if (paragraph.length && isBlockStart(trimmed)) flushParagraph();
    paragraph.push(trimmed);
    index += 1;
  }
  flushParagraph();
}

function showUnavailable(item, message) {
  dropGitTicketLinkSourceForPreview();
  preview.replaceChildren();
  if (item) {
    preview.appendChild(makeElement('h3', 'preview-title', item.title || '对象不可用'));
    preview.appendChild(makeElement('code', 'card-path', item.relativePath || '路径未知'));
  }
  const warning = makeElement('p', 'preview-unavailable', message);
  warning.setAttribute('role', 'alert');
  preview.appendChild(warning);
  // 预览不可用时正文里没有命中：刻度不能留在旧位置上冒充结果。
  refreshTickRails();
}

function markSnapshotStale(message) {
  snapshotStale.hidden = false;
  snapshotStale.textContent = message;
  // 快照不可信就不再假装检索有效：停用控件、清掉已显示的命中，并作废在途请求。
  clearBodySearch();
  selectedPreviewMarkdown = null;
  syncSearchControls();
  for (const button of objectList.querySelectorAll('[data-object-id]')) button.disabled = true;
  showUnavailable(selectedPreviewRecord, '刷新失败；当前文件内容不可确认，已隐藏旧预览。请修复原因后再次刷新。');
}

function renderPreview(item, markdown, { highlight = false } = {}) {
  preview.replaceChildren();
  previewActions.replaceChildren();
  previewActions.hidden = item.kind !== 'ticket';
  if (item.kind === 'ticket') previewActions.appendChild(createCardAction(item));
  const heading = makeElement('h3', 'preview-title', item.title || '未命名对象');
  preview.appendChild(heading);
  preview.appendChild(makeElement('code', 'card-path', item.relativePath || '路径未知'));

  const fields = document.createElement('dl');
  fields.className = 'preview-meta';
  const values = [
    // 与卡片同一口径：合成父级不是票据、正文没读到的对象类型不可知，都不写「未分类票据」。
    ...(item.kind === 'virtual-parent' || item.readError ? [] : [['类型', makeTypeValue(item)]]),
    ['识别状态', item.recognition || '部分识别'],
    ['Status', item.status || '未记录'],
    ['Status 来源', item.statusSource || '未记录'],
  ];
  if (item.category) values.push(['Category', item.category]);
  if (hasRecordedValue(item.assignee)) values.push(['Assignee', item.assignee]);
  if (item.blockedBy?.length) values.push(['Blocked by', item.blockedBy.join(', ')]);
  if (item.blocked) values.push(['阻塞', '被阻塞：存在未完成的依赖票']);
  if (showsProgress(item)) values.push(['进度', progressMeter(item.progress)]);
  values.push(['Label', item.labels?.length ? item.labels.join(', ') : '未记录']);
  for (const [label, value] of values) {
    fields.appendChild(makeElement('dt', '', label));
    const cell = makeElement('dd', '');
    if (typeof value === 'string') cell.textContent = value;
    else cell.appendChild(value);
    fields.appendChild(cell);
  }
  preview.appendChild(fields);

  if (item.kind === 'ticket' && !isNarrowCanvas()) {
    const linkSlot = makeElement('div', 'gx-link-slot ticket-link-slot');
    linkSlot.tabIndex = -1;
    linkSlot.dataset.gitTicketLinkSlot = 'true';
    fillGitTicketLinkLauncherSlot(linkSlot);
    preview.appendChild(linkSlot);
  }

  if (item.findings?.length) {
    const headingFindings = makeElement('h4', '', '识别说明');
    preview.appendChild(headingFindings);
    const list = document.createElement('ul');
    list.className = 'findings';
    for (const finding of item.findings) list.appendChild(makeElement('li', '', finding));
    preview.appendChild(list);
  }

  const body = makeElement('div', 'markdown-body');
  // 高亮只取「当前搜索结果 + 搜索模式 + 可信快照」；缺一条就退回普通渲染。
  const terms = highlight && hasSearchHit(item.id) ? splitSearchTerms(bodySearch.text) : [];
  renderMarkdown(body, markdown, null, terms.length ? terms : null);
  preview.appendChild(body);
  if (terms.length) bringFirstHitIntoView(body);
  // 刻度与正文高亮同源：同一份命中、同一时刻出现或消失。
  refreshTickRails();
}

function hasSearchHit(id) {
  // 与卡片命中标记同源：同一组条件决定「这张卡现在算不算命中」。
  const hits = bodyHitHits(bodySearch, { mode: cardSearch.mode, stale: snapshotStale.hidden === false });
  return (hits[id] || 0) > 0;
}

function previewTarget() {
  return isNarrowCanvas() ? window : preview;
}

// 正文里的命中标记：只读当前预览里真正画出来的那些，与高亮同一来源。
function activeHitMarks() {
  return [...preview.querySelectorAll('.markdown-body mark.search-hit')];
}

// 首个命中停在预览区垂直中线略上方：读起来像「这一句在这里」，而不是被顶到最上面。
function bringFirstHitIntoView(host) {
  const first = host.querySelector('mark.search-hit');
  if (!first) return;
  // 先定位、再起脉冲：滚动本身就是一次动画，不叠加。
  const scroller = previewTarget();
  const hitRect = first.getBoundingClientRect();
  const previewRect = preview.getBoundingClientRect();
  const visibleHeight = scroller === window ? Math.min(window.innerHeight, previewRect.bottom) : previewRect.height;
  const targetTop = (scroller === window ? 0 : previewRect.top) + visibleHeight * 0.4;
  const nextTop = (scroller === window ? window.scrollY : preview.scrollTop) + hitRect.top - targetTop;
  scroller.scrollTo({ top: Math.max(0, nextTop), left: 0 });
  // 类只加在首个命中上：其余命中保持静态，本就由 renderMarkdown 保证。
  first.classList.add('search-hit--first');
}

async function loadPreview(id, { preserveBaseline = false, enterPreview = true } = {}) {
  const nextRecord = findObject(id);
  if (!preserveBaseline) selectedContentHash = nextRecord?.contentHash ?? null;
  selectedId = id;
  selectedPreviewRecord = nextRecord;
  renderList();
  if (nextRecord?.kind !== 'ticket' || isNarrowCanvas()) {
    dropGitTicketLinkSourceForPreview();
  } else {
    prepareGitTicketLinkSourceForRecord(nextRecord);
  }
  if (enterPreview) {
    savedListScrollTop = listScrollTop();
    savedWindowScrollY = window.scrollY;
    narrowPreviewOpen = true;
    updateResponsiveView();
    if (isNarrowCanvas()) previewHeading.focus();
  }
  const requestId = ++previewRequest;
  selectedPreviewMarkdown = null;
  if (selectedPreviewRecord?.virtual) {
    const progressRow = makeElement('div', 'preview-progress-row');
    progressRow.appendChild(progressMeter(selectedPreviewRecord.progress));
    preview.replaceChildren(
      makeElement('h3', 'preview-title', selectedPreviewRecord.title || '未知父级'),
      makeElement('code', 'card-path', selectedPreviewRecord.relativePath || '路径未知'),
      makeElement('p', 'preview-unavailable', '该父级由面板合成，无对应文件。'),
      progressRow,
      makeElement('p', 'empty-note', selectedPreviewRecord.virtualReason || '票据无法对应到可读取的父文件。'),
    );
    setNotice('所选父级由面板合成，无对应文件。');
    return true;
  }
  preview.replaceChildren(makeElement('p', 'empty-note', '正在只读读取文件…'));
  try {
    const sourceSnapshot = snapshot;
    const result = await host.transport.readObject(id);
    // 同一快照内，即使预览已切到另一张卡，读盘仍可能改变共享的搜索缓存。
    const retry = snapshot === sourceSnapshot && snapshotStale.hidden && cardSearch.mode === 'search'
      ? beginBodySearchAfterRead(bodySearch, result)
      : null;
    if (retry) dispatchBodySearch(retry);
    if (requestId !== previewRequest || selectedId !== id) {
      if (retry) renderList();
      return false;
    }
    if (result.object) {
      selectedPreviewRecord = result.object;
      const applyUpdate = (targetId, patch) => {
        const index = snapshot.parents.findIndex((item) => item.id === targetId);
        if (index >= 0) snapshot.parents[index] = { ...snapshot.parents[index], ...patch };
        const ticketIndex = snapshot.tickets.findIndex((item) => item.id === targetId);
        if (ticketIndex >= 0) snapshot.tickets[ticketIndex] = { ...snapshot.tickets[ticketIndex], ...patch };
        const unownedIndex = snapshot.unowned.findIndex((item) => item.id === targetId);
        if (unownedIndex >= 0) snapshot.unowned[unownedIndex] = { ...snapshot.unowned[unownedIndex], ...patch };
      };
      applyUpdate(id, result.object);
      for (const update of result.updates || []) {
        if (update?.id) applyUpdate(update.id, update);
      }
      renderList();
    }
    if (result.unavailable) {
      const message = result.message || '当前文件不可读取。';
      showUnavailable(result.object || selectedPreviewRecord, message);
      setNotice(message, true);
      return false;
    }
    selectedContentHash = result.contentHash ?? result.object?.contentHash ?? null;
    selectedPreviewMarkdown = result.markdown;
    renderPreview(result.object, result.markdown, { highlight: true });
    setNotice(`已只读预览：${result.object.relativePath}`);
    return true;
  } catch (error) {
    if (requestId !== previewRequest) return false;
    showUnavailable(selectedPreviewRecord, error.message);
    setNotice(error.message, true);
    return false;
  }
}

// 检索结算后按「同一份正文」重画预览：命中是渲染层的事，不重新读盘、也不改文件。
// 是否高亮仍由 hasSearchHit 把关，因此清空、切回筛选、快照过期都会自然退回普通渲染。
function renderPreviewSearchHighlight() {
  if (selectedId === null || selectedPreviewMarkdown === null) return;
  if (!selectedPreviewRecord || !findObject(selectedId)) return;
  renderPreview(selectedPreviewRecord, selectedPreviewMarkdown, { highlight: true });
}

async function withBusy(buttons, operation) {
  if (busy) return;
  busy = true;
  const controls = [...new Set(buttons.filter(Boolean))];
  const previousDisabled = controls.map((button) => button.disabled);
  for (const button of controls) button.disabled = true;
  try {
    await operation();
  } finally {
    busy = false;
    controls.forEach((button, index) => {
      button.disabled = previousDisabled[index];
    });
    updateDirectoryButton();
  }
}

function showPathDialog() {
  closeDirectoryMenu(false);
  closeEntryChooser(false);
  if (!pathDialog.open) pathDialog.showModal();
  rootInput.focus();
}

// ---- 一级「文档」视图：约定位置项目文档的只读发现与预览 ----
// 文档只经 listDocs / readDoc 两条只读通道取得，不进入票据快照、卡片列表与正文搜索缓存。

function syncPrimaryTabs() {
  const associationOpen = gitLinkState.page === 'browse' && gitLinkState.isWide;
  const ticketAssociationOpen = gitTicketLinkState.page === 'browse' && gitTicketLinkState.isWide;
  const showTabs = !!snapshot?.root && promptTemplateView.hidden && skillView.hidden && skillDetail.hidden && !associationOpen && !ticketAssociationOpen;
  primaryTabs.hidden = !showTabs;
  for (const button of primaryTabButtons) {
    const active = button.dataset.primaryView === primaryView;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  }
  docsView.hidden = !showTabs || primaryView !== 'docs';
  gitView.hidden = !showTabs || primaryView !== 'git';
  todosView.hidden = !showTabs || primaryView !== 'todos';
}

function updateDocsResponsive() {
  const previewOnly = isNarrowCanvas() && docsState.narrowPreviewOpen;
  docsColumns.classList.toggle('preview-view', previewOnly);
  docsReturnButton.hidden = !previewOnly;
}

function setDocsError(message) {
  docsError.hidden = !message;
  docsError.textContent = message || '';
}

function renderDocsTree() {
  docsTree.replaceChildren();
  // 过滤只缩小「显示集合」：选中项与预览不因过滤被清掉，过滤状态随一级标签切换保留。
  const shownGroups = filterDocGroups(filterDocsByFeature(docsState.groups, docsState.featureFilter), docsState.filter);
  if (docsState.status === 'loading' && !docsState.groups.length) {
    docsSummary.textContent = '正在只读发现项目文档…';
  } else if (docsState.status === 'error') {
    docsSummary.textContent = '项目文档发现失败。';
  } else if (docsState.featureFilter) {
    docsSummary.textContent = docsState.filter.trim()
      ? docsFilteredSummaryText(filterDocsByFeature(docsState.groups, docsState.featureFilter), shownGroups)
      : `特性「${docsState.featureFilter}」的调研文档，共 ${shownGroups.reduce((total, group) => total + group.docs.length, 0)} 份`;
  } else {
    docsSummary.textContent = docsState.filter.trim()
      ? docsFilteredSummaryText(docsState.groups, shownGroups)
      : docsSummaryText(docsState.groups, docsState.truncated);
  }
  docsFilterClear.hidden = docsFilterInput.value === '';
  setDocsError(docsState.status === 'error' ? docsState.error : '');
  if (docsState.featureFilter) {
    const bar = makeElement('div', 'docs-feature-filter');
    bar.appendChild(makeElement('span', 'label-chip', `特性：${docsState.featureFilter}`));
    const clear = makeElement('button', 'secondary-button docs-action', '清除特性过滤');
    clear.type = 'button';
    clear.dataset.docsFeatureClear = '1';
    clear.title = '只清除特性过滤，文件名过滤保持不变';
    bar.appendChild(clear);
    docsTree.appendChild(bar);
  }
  for (const group of shownGroups) {
    const collapsed = docsState.collapsed.has(group.id);
    const section = makeElement('section', 'docs-group');
    const toggle = makeElement('button', 'docs-group-toggle');
    toggle.type = 'button';
    toggle.dataset.docsGroup = group.id;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.appendChild(makeElement('span', 'docs-group-caret', collapsed ? '▸' : '▾'));
    toggle.appendChild(makeElement('span', 'docs-group-label', group.label));
    toggle.appendChild(makeElement('span', 'docs-group-count', String(group.docs.length)));
    section.appendChild(toggle);
    if (!collapsed) {
      const list = makeElement('div', 'docs-group-list');
      for (const doc of group.docs) {
        const button = makeElement('button', 'object-card docs-item');
        button.type = 'button';
        button.dataset.docPath = doc.path;
        button.setAttribute('aria-pressed', String(doc.path === docsState.selectedPath));
        const main = makeElement('span', 'card-main');
        main.appendChild(makeElement('span', 'card-title', doc.name));
        const directory = docDirectory(doc.path);
        main.appendChild(makeElement('code', 'card-path', directory ? `${directory}/` : '工作区根'));
        button.appendChild(main);
        const facts = makeElement('span', 'card-facts');
        if (doc.kind === 'yaml') addChip(facts, 'type-chip', 'YAML');
        if (doc.kind === 'html') addChip(facts, 'type-chip', 'HTML');
        if (doc.feature) addChip(facts, 'label-chip', `特性：${doc.feature}`);
        if (doc.oversize) addChip(facts, 'label-chip', '超过 1 MiB');
        if (facts.childNodes.length) button.appendChild(facts);
        list.appendChild(button);
      }
      section.appendChild(list);
    }
    docsTree.appendChild(section);
  }
  if (docsState.status === 'ready' && !docsState.groups.length) {
    docsTree.appendChild(makeElement('p', 'empty-note', '当前工作区没有约定位置的 .md / .yaml / .html 项目文档。'));
  }
}

async function copyDocPath(doc) {
  try {
    const absolutePath = absoluteMarkdownPath({ relativePath: doc.path });
    await writeClipboard(absolutePath);
    setNotice(`已复制文档绝对路径：${absolutePath}`);
  } catch (error) {
    setNotice(`复制文档路径失败：${error instanceof Error ? error.message : String(error)}`, true);
  }
}

async function copyDocReference(doc) {
  try {
    let absolutePath = '';
    try {
      absolutePath = absoluteMarkdownPath({ relativePath: doc.path });
    } catch {
      absolutePath = '';
    }
    await writeClipboard(buildDocReferencePrompt(doc, absolutePath));
    setNotice(`已复制「${doc.name}」引用提示词。仅复制，不会创建、切换、预填或发送会话。`);
  } catch (error) {
    setNotice(`复制引用提示词失败：${error instanceof Error ? error.message : String(error)}`, true);
  }
}

// 宿主不支持或打开失败都只给提示，面板内只读预览保持不动。
async function openDocOriginal(doc) {
  try {
    const result = await host.openDocFile(doc);
    setNotice(result?.message || '已请求打开原文件。', result?.requested === false && result?.fallback !== 'preview');
  } catch (error) {
    setNotice(error instanceof Error ? error.message : String(error), true);
  }
}

// 独立浏览器「在新标签页打开」：失败只提示，面板内元信息预览保持不动。
async function openDocInBrowser(doc) {
  try {
    const result = await host.openDocInBrowser(doc);
    setNotice(result?.message || '已在新标签页打开。');
  } catch (error) {
    setNotice(error instanceof Error ? error.message : String(error), true);
  }
}

function createDocActions(doc, { canOpen = true } = {}) {
  const bar = makeElement('div', 'docs-actions');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', `「${doc.name}」快捷动作`);
  const actions = [
    ['复制路径', '复制文档的绝对路径', () => copyDocPath(doc)],
    ['复制引用提示词', '复制引导 Agent 阅读该文档的提示词', () => copyDocReference(doc)],
  ];
  if (canOpen) actions.push(['打开原文件', host?.openFileActionTitle?.(doc) || '打开原文件', () => openDocOriginal(doc)]);
  if (canOpen && doc.kind === 'html' && host?.canOpenDocInBrowser) {
    actions.push(['在新标签页打开', '在独立浏览器新标签页中打开（独立源沙箱，不在面板内渲染）', () => openDocInBrowser(doc)]);
  }
  if (doc.feature) {
    actions.push([
      '跳转到规格/探索地图',
      `在「任务」视图中定位特性「${doc.feature}」的规格或探索地图`,
      () => jumpToFeatureSpec(doc.feature),
    ]);
  }
  for (const [label, title, run] of actions) {
    const button = makeElement('button', 'secondary-button docs-action', label);
    button.type = 'button';
    button.title = title;
    button.addEventListener('click', () => void withBusy([button], run));
    bar.appendChild(button);
  }
  return bar;
}

function showDocsPlaceholder(message) {
  docsPreview.replaceChildren(makeElement('p', 'empty-note', message));
}

function showDocUnavailable(doc, docPath, message) {
  docsPreview.replaceChildren();
  docsPreview.appendChild(makeElement('h3', 'preview-title', doc?.name || docPath || '文档不可用'));
  docsPreview.appendChild(makeElement('code', 'card-path', doc?.path || docPath || '路径未知'));
  if (doc) docsPreview.appendChild(createDocActions(doc, { canOpen: false }));
  const warning = makeElement('p', 'preview-unavailable', message);
  warning.setAttribute('role', 'alert');
  docsPreview.appendChild(warning);
}

function renderDocPreview(doc, content, { title = '' } = {}) {
  docsPreview.replaceChildren();
  docsPreview.appendChild(makeElement('h3', 'preview-title', doc.kind === 'html' && title ? title : doc.name));
  docsPreview.appendChild(makeElement('code', 'card-path', doc.path));
  docsPreview.appendChild(createDocActions(doc));
  const fields = document.createElement('dl');
  fields.className = 'preview-meta';
  const group = docsState.groups.find((item) => item.docs.some((entry) => entry.path === doc.path));
  const values = [
    ['分组', group?.label || '未知'],
    ['类型', doc.kind === 'yaml' ? 'YAML（以代码块呈现）' : doc.kind === 'html' ? 'HTML（仅元信息，不在面板内渲染）' : 'Markdown'],
    ['相对路径', doc.path],
    ['修改时间', formatDocMtime(doc.mtimeMs)],
    ['大小', formatDocSize(doc.size)],
  ];
  if (doc.feature) values.push(['所属特性', doc.feature]);
  for (const [label, value] of values) {
    fields.appendChild(makeElement('dt', '', label));
    fields.appendChild(makeElement('dd', '', value));
  }
  docsPreview.appendChild(fields);
  if (doc.kind === 'html') {
    // HTML 文档绝不在面板主 DOM 内联渲染或执行脚本：预览区只给元信息与快捷动作。
    docsPreview.appendChild(makeElement(
      'p',
      'empty-note',
      '出于安全，HTML 文档不在面板内渲染。可用上方快捷动作在独立浏览器新标签页或编辑器中打开。',
    ));
    return;
  }
  const body = makeElement('div', 'markdown-body');
  renderMarkdown(body, docPreviewMarkdown(doc, content));
  docsPreview.appendChild(body);
}

async function loadDocPreview(docPath, { enterPreview = true } = {}) {
  docsState.selectedPath = docPath;
  renderDocsTree();
  if (enterPreview) {
    docsState.listScrollTop = docsListScroll.scrollTop;
    docsState.windowScrollY = window.scrollY;
    docsState.narrowPreviewOpen = true;
    updateDocsResponsive();
    if (isNarrowCanvas()) docsPreviewHeading.focus();
  }
  const requestId = ++docsState.readRequest;
  showDocsPlaceholder('正在只读读取文件…');
  try {
    const result = await host.transport.readDoc(docPath);
    if (requestId !== docsState.readRequest || docsState.selectedPath !== docPath) return false;
    if (result.unavailable) {
      showDocUnavailable(result.doc, docPath, result.message || '当前文件不可读取。');
      setNotice(result.message || '当前文件不可读取。', true);
      return false;
    }
    renderDocPreview(result.doc, result.content, { title: result.title });
    setNotice(`已只读预览：${result.doc.path}`);
    return true;
  } catch (error) {
    if (requestId !== docsState.readRequest) return false;
    showDocUnavailable(findDocByPath(docsState.groups, docPath), docPath, error.message);
    setNotice(error.message, true);
    return false;
  }
}

// 在途加载的 Promise 供跨视图跳转等待：状态为 loading 时复用，不重复请求。
let docsLoadPromise = Promise.resolve();
function loadDocs({ force = false } = {}) {
  const root = snapshot?.root;
  if (!root) return Promise.resolve();
  if (!force && docsState.root === root) {
    if (docsState.status === 'loading') return docsLoadPromise;
    if (docsState.status === 'ready') return Promise.resolve();
  }
  docsLoadPromise = loadDocsNow();
  return docsLoadPromise;
}

async function loadDocsNow() {
  const root = snapshot?.root;
  const keepSelection = docsState.root === root;
  const requestId = ++docsState.listRequest;
  docsState.root = root;
  docsState.status = 'loading';
  docsState.error = null;
  renderDocsTree();
  try {
    const result = await host.transport.listDocs();
    if (requestId !== docsState.listRequest) return;
    docsState.groups = Array.isArray(result.groups) ? result.groups : [];
    docsState.truncated = !!result.truncated;
    docsState.status = 'ready';
    const selected = keepSelection ? findDocByPath(docsState.groups, docsState.selectedPath) : null;
    if (!selected) {
      docsState.selectedPath = null;
      docsState.narrowPreviewOpen = false;
      updateDocsResponsive();
      showDocsPlaceholder('选择一份文档以只读预览。');
    }
    renderDocsTree();
    // 刷新后选中文档仍在：重新读取，预览不拿旧正文冒充当前文件。
    if (selected) void loadDocPreview(selected.path, { enterPreview: false });
  } catch (error) {
    if (requestId !== docsState.listRequest) return;
    docsState.groups = [];
    docsState.status = 'error';
    docsState.error = error instanceof Error ? error.message : String(error);
    renderDocsTree();
  }
}

function resetDocsView() {
  resetDocsViewState(docsState);
  docsFilterInput.value = '';
  docsViewScroll = { preview: 0 };
  renderDocsTree();
  showDocsPlaceholder('选择一份文档以只读预览。');
  updateDocsResponsive();
}

// 每次快照落地都对一次账：换工作区就整体复位，同工作区（刷新）只标记过期，下次进入或当场重载。
function syncDocsWithSnapshot() {
  const root = snapshot?.root ?? null;
  if (!root) {
    if (docsState.root !== null) resetDocsView();
    return;
  }
  if (docsState.root !== null && docsState.root !== root) resetDocsView();
  if (docsState.root === root && docsState.status === 'ready') docsState.status = 'stale';
  if (primaryView === 'docs') void loadDocs({ force: docsState.status === 'stale' });
}

// ---- 一级「待办」视图：随手记 C v2（共享 .scratch/todos.md；异常修复见 #10、讨论选择见 #11） ----
let todosLoadPromise = Promise.resolve();
let todosCopyBusy = false;

function loadTodos({ force = false } = {}) {
  const root = snapshot?.root;
  if (!root || todoState.root !== root) return Promise.resolve();
  if (!force && (todoState.status === 'loading' || todoState.status === 'ready')) return todosLoadPromise;
  todosLoadPromise = loadTodosNow();
  return todosLoadPromise;
}

async function loadTodosNow() {
  const root = snapshot?.root;
  if (!root || todoState.root !== root) return;
  const requestId = ++todoState.request;
  todoState.status = 'loading';
  todoState.error = null;
  renderTodos();
  try {
    const result = await host.transport.listTodos();
    if (requestId !== todoState.request || todoState.root !== root || snapshot?.root !== root) return;
    applyTodoList(todoState, result);
    renderTodos();
  } catch (error) {
    if (requestId !== todoState.request || todoState.root !== root || snapshot?.root !== root) return;
    todoState.status = 'error';
    todoState.error = error instanceof Error ? error.message : String(error);
    renderTodos();
  }
}

function resetTodosView() {
  resetTodoViewState(todoState);
  todosViewScroll = { window: 0 };
  todoRecoveryScrollKey = null;
  renderTodos();
}

// 每次快照落地都对一次账：换工作区整体复位；同工作区当场重载，不拿旧指纹继续写。
function syncTodosWithSnapshot() {
  const root = snapshot?.root ?? null;
  const reset = applyTodoRoot(todoState, root);
  if (!root) {
    if (reset) renderTodos();
    return;
  }
  if (reset) renderTodos();
  if (primaryView === 'todos') {
    void loadTodos({ force: true });
  } else if (todoState.status === 'ready') {
    todoState.status = 'stale';
  }
}

function renderTodoRefs(container, view, { hint = false } = {}) {
  if (!view.refs.length) return;
  if (hint) {
    container.appendChild(makeElement('span', 'todo-refs-hint', '关联票据只读 · 如需调整，请在会话中重新分析'));
  }
  for (const ref of view.refs) {
    const label = ref.available ? ref.path : `${ref.path} · 引用失效`;
    const button = makeElement('button', `todo-ref${ref.available ? '' : ' is-unavailable'}`, label);
    button.type = 'button';
    button.dataset.todoRef = ref.path;
    button.title = ref.hint;
    button.setAttribute('aria-label', ref.available ? `打开引用：${ref.path}` : `引用失效：${ref.path}`);
    container.appendChild(button);
  }
}

function todoSelectionCheckbox(view, selected, className = '') {
  const checkbox = makeElement('input', className);
  checkbox.type = 'checkbox';
  checkbox.checked = selected;
  checkbox.disabled = !todoCanDiscuss(todoState)
    || !todoState.items.some((item) => item.id === view.id);
  checkbox.dataset.todoSelect = view.id;
  checkbox.setAttribute('aria-label', `选择待办：${view.title}`);
  return checkbox;
}

function renderTodoEditor(view) {
  const selected = todoState.discussion && todoState.selected.has(view.id);
  const card = makeElement('article',
    `todo-card${view.status === 'linked' ? ' is-linked' : ''}${selected ? ' is-selected' : ''} is-editing`);
  card.dataset.todoId = view.id;
  card.dataset.todoEditing = 'true';
  const form = makeElement('form', 'todo-editor');
  form.dataset.todoForm = 'edit';
  form.noValidate = true;
  if (todoState.discussion && todoState.items.some((item) => item.id === view.id)) {
    const selectLabel = makeElement('label', 'todo-editor-select');
    const checkbox = todoSelectionCheckbox(view, selected);
    selectLabel.append(checkbox, makeElement('span', '', selected ? '已选入讨论' : '选入讨论'));
    form.appendChild(selectLabel);
  }
  const meta = makeElement('div', 'todo-card-meta');
  meta.appendChild(makeElement('span', 'todo-chip is-linked', '编辑中'));
  meta.appendChild(makeElement('span', '', `${view.sourceLabel} · 创建 ${view.createdText} · 更新 ${view.updatedText}`));
  form.appendChild(meta);

  const titleLabel = makeElement('label', '', '标题');
  const titleInput = makeElement('input');
  titleInput.type = 'text';
  titleInput.name = 'title';
  titleInput.autocomplete = 'off';
  titleInput.value = todoState.editing.title;
  titleInput.dataset.todoEditField = 'title';
  titleLabel.appendChild(titleInput);
  form.appendChild(titleLabel);

  const notesLabel = makeElement('label', '', '备注 · Markdown');
  const notesInput = makeElement('textarea');
  notesInput.name = 'notes';
  notesInput.rows = 5;
  notesInput.spellcheck = false;
  notesInput.value = todoState.editing.notes;
  notesInput.dataset.todoEditField = 'notes';
  notesLabel.appendChild(notesInput);
  form.appendChild(notesLabel);

  if (view.refs.length) {
    const refs = makeElement('div', 'todo-card-refs');
    renderTodoRefs(refs, view, { hint: true });
    form.appendChild(refs);
  }
  if (todoState.editingError) {
    const error = makeElement('p', 'todos-field-error', todoState.editingError);
    error.setAttribute('role', 'alert');
    form.appendChild(error);
  }

  const actions = makeElement('div', 'todo-card-actions');
  const save = makeElement('button', 'todo-button todo-primary-button', '保存');
  save.type = 'submit';
  const cancel = makeElement('button', 'todo-button', '取消');
  cancel.type = 'button';
  cancel.dataset.todoAction = 'cancel-edit';
  const remove = makeElement('button', 'todo-button todo-danger-button', '删除');
  remove.type = 'button';
  remove.dataset.todoAction = 'delete';
  remove.dataset.todoId = view.id;
  actions.append(save, cancel, remove);
  form.appendChild(actions);
  card.appendChild(form);
  return card;
}

function renderTodoCard(item) {
  const view = todoCardView(item);
  if (todoState.editing?.id === view.id) return renderTodoEditor(view);
  const selected = todoState.discussion && todoState.selected.has(view.id);
  const pickable = todoState.discussion;
  const card = makeElement('article',
    `todo-card${view.status === 'linked' ? ' is-linked' : ''}${selected ? ' is-selected' : ''}${pickable ? ' is-pickable' : ''}`);
  card.dataset.todoId = view.id;
  if (pickable) {
    card.tabIndex = 0;
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', `待办：${view.title}；按空格切换讨论选择`);
  }

  const head = makeElement('div', 'todo-card-head');
  if (pickable) {
    const checkbox = todoSelectionCheckbox(view, selected, 'todo-select-checkbox');
    head.appendChild(checkbox);
  }
  head.appendChild(makeElement('div', 'todo-card-title', view.title));
  const edit = makeElement('button', 'todo-button', '编辑');
  edit.type = 'button';
  edit.dataset.todoAction = 'edit';
  edit.dataset.todoId = view.id;
  edit.setAttribute('aria-label', `编辑待办：${view.title}`);
  head.appendChild(edit);
  card.appendChild(head);

  const meta = makeElement('div', 'todo-card-meta');
  meta.appendChild(makeElement('span', `todo-chip ${view.status === 'linked' ? 'is-linked' : 'is-pending'}`, view.statusLabel));
  if (view.hasUnavailableRefs) meta.appendChild(makeElement('span', 'todo-chip is-broken', '引用失效'));
  meta.appendChild(makeElement('span', '', `${view.sourceLabel} · ${view.updatedText}`));
  card.appendChild(meta);

  card.appendChild(makeElement('div', `todo-card-notes${view.notes ? '' : ' is-empty'}`, view.notes || '暂无备注'));
  if (view.refs.length) {
    const refs = makeElement('div', 'todo-card-refs');
    renderTodoRefs(refs, view);
    card.appendChild(refs);
  }
  return card;
}

function appendTodoSourceRows(container, lines) {
  for (const line of lines) {
    const row = makeElement('span', `todos-raw-line${line.error ? ' is-error' : ''}`, line.text);
    row.dataset.todoLine = String(line.number);
    container.appendChild(row);
  }
}

function renderTodoRecovery({ withSource = true } = {}) {
  const wrap = makeElement('div', 'todos-recovery');
  const tools = makeElement('div', 'todos-recovery-tools');
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', '清单异常修复操作');
  const entries = [
    ['open', '打开文件修复', '在编辑器中打开 .scratch/todos.md 手动修复'],
    ['copy-prompt', '复制修复提示词', '复制用于会话的修复提示词；仅复制，不会自动修复或写入'],
  ];
  if (withSource) entries.push(['copy-source', '复制原文', '复制不含行号的 Markdown 原文']);
  entries.push(['refresh', '刷新', '重新读取 .scratch/todos.md；修复后恢复卡片']);
  for (const [action, label, title] of entries) {
    const button = makeElement('button', 'todo-button', label);
    button.type = 'button';
    button.dataset.todoRecovery = action;
    button.title = title;
    if (action === 'refresh' && todoState.status === 'loading') button.disabled = true;
    tools.appendChild(button);
  }
  wrap.appendChild(tools);
  if (!withSource) return { wrap, pre: null };
  const raw = makeElement('div', 'todos-raw');
  raw.appendChild(makeElement('div', 'todos-raw-title', '.scratch/todos.md · Markdown 原文'));
  const pre = makeElement('pre', 'todos-raw-pre');
  pre.tabIndex = 0;
  pre.setAttribute('aria-label', '.scratch/todos.md Markdown 原文（只读，行号不属于原文）');
  appendTodoSourceRows(pre, todoSourceLines(todoState));
  raw.appendChild(pre);
  wrap.appendChild(raw);
  return { wrap, pre };
}

function scrollTodoRecoveryErrorIntoView() {
  if (!todoState.diagnostics.length) return;
  const first = firstTodoErrorLine(todoState);
  if (first === null) return;
  const row = todosList.querySelector(`[data-todo-line="${first}"]`);
  if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' });
}

function renderTodos() {
  const scrollTop = todosList.scrollTop;
  const counts = todoCounts(todoState.items);
  todosFilters.replaceChildren();
  for (const filter of TODO_FILTERS) {
    const button = makeElement('button', 'todo-filter', `${TODO_FILTER_LABELS[filter]} ${counts[filter]}`);
    button.type = 'button';
    button.dataset.todoFilter = filter;
    button.setAttribute('aria-pressed', String(todoState.filter === filter));
    todosFilters.appendChild(button);
  }
  todosSummary.textContent = `待办清单 · 本地时间${todoState.saving ? ' · 正在保存…' : ''}`;
  const selection = todoSelectionSummary(todoState);
  todosDiscussionToggle.disabled = !selection.canDiscuss && !todoState.discussion;
  todosDiscussionToggle.textContent = todoState.discussion ? '取消讨论' : '讨论';
  todosDiscussionToggle.setAttribute('aria-pressed', String(todoState.discussion));
  todosDiscussionToggle.title = '选择待办，准备 grill-with-docs 讨论提示词';

  let errorMessage = '';
  if (todoState.status === 'error') {
    errorMessage = todoState.error || '待办清单读取失败。';
  } else if (todoState.diagnostics.length) {
    errorMessage = todoDiagnosticSummary(todoState);
  }
  todosError.hidden = !errorMessage;
  todosError.textContent = errorMessage;

  const writable = todoCanWrite(todoState);
  todosQuickInput.disabled = !writable || todoState.saving;
  todosQuickSubmit.disabled = !writable || todoState.saving;
  if (todosQuickInput.value !== todoState.quickTitle) todosQuickInput.value = todoState.quickTitle;
  todosQuickInput.placeholder = todoState.diagnostics.length
    ? '清单结构异常，已暂停写入'
    : (writable ? '记下一件事，回车添加' : '正在读取待办…');
  todosQuickError.textContent = todoState.quickError || '';
  todosQuickForm.hidden = todoState.discussion;
  todosQuickError.hidden = todoState.discussion || !todoState.quickError;
  todosDiscussionBar.hidden = !todoState.discussion;
  todosSelectedCount.textContent = `已选 ${selection.count} 条`;
  todosHiddenCount.hidden = selection.hiddenCount === 0;
  todosHiddenCount.textContent = selection.hiddenCount ? `含筛选外 ${selection.hiddenCount} 条` : '';
  todosSelectAll.disabled = !selection.canDiscuss || selection.visibleCount === 0;
  todosClearSelection.disabled = !selection.canDiscuss || selection.count === 0;
  todosCopyDiscussion.disabled = !selection.canDiscuss || selection.count === 0;

  todosList.replaceChildren();
  let recoveryPre = null;
  if (todoState.status === 'error') {
    // 读取失败时没有可信原文可展示，但仍提供打开文件、修复提示词和刷新，便于恢复。
    todosList.appendChild(renderTodoRecovery({ withSource: false }).wrap);
  } else if (todoState.diagnostics.length) {
    const recovery = renderTodoRecovery();
    todosList.appendChild(recovery.wrap);
    recoveryPre = recovery.pre;
  } else {
    todoRecoveryScrollKey = null;
    const groups = groupTodoItems(todoState.items, todoState.filter);
    const orphanEditing = todoState.editing && !todoState.items.some((item) => item.id === todoState.editing.id)
      ? todoState.editing
      : null;
    if (!groups.length && !orphanEditing) {
      const message = todoEmptyMessage(todoState);
      if (message) todosList.appendChild(makeElement('p', 'todos-empty', message));
    } else {
      for (const group of groups) {
        const section = makeElement('section', 'todos-group');
        section.dataset.todoGroup = group.status;
        section.appendChild(makeElement('h2', 'todos-group-title', `${group.label} · ${group.items.length}`));
        const grid = makeElement('div', 'todos-grid');
        for (const item of group.items) grid.appendChild(renderTodoCard(item));
        section.appendChild(grid);
        todosList.appendChild(section);
      }
    }
    if (orphanEditing) {
      // 最新清单已删除这条待办时，返回编辑仍保留草稿，可复制内容或等待后续处理，不静默丢弃。
      const section = makeElement('section', 'todos-group');
      section.dataset.todoGroup = 'draft';
      section.appendChild(makeElement('h2', 'todos-group-title', '未保存的草稿'));
      section.appendChild(makeElement('p', 'todos-draft-note',
        '最新清单中已没有这条待办，无法保存修改；草稿仍保留在此，可复制内容后另行处理。'));
      const grid = makeElement('div', 'todos-grid');
      grid.appendChild(renderTodoEditor({
        id: orphanEditing.id,
        title: orphanEditing.title,
        notes: orphanEditing.notes,
        status: 'pending',
        sourceLabel: '已不在最新清单',
        createdText: '—',
        updatedText: '—',
        refs: [],
      }));
      section.appendChild(grid);
      todosList.appendChild(section);
    }
  }
  todosList.scrollTop = scrollTop;
  const firstError = firstTodoErrorLine(todoState);
  if (recoveryPre && firstError !== null) {
    const key = `${todoState.root ?? ''}\u0000${todoState.digest ?? ''}\u0000${firstError}`;
    if (todoRecoveryScrollKey !== key) {
      todoRecoveryScrollKey = key;
      scrollTodoRecoveryErrorIntoView();
    }
  }
  renderTodoConflictDialog();
}

function renderTodosWithTodoFocus(id, { checkbox = false } = {}) {
  renderTodos();
  const target = checkbox
    ? todosList.querySelector(`[data-todo-select="${id}"]`)
    : todosList.querySelector(`.todo-card[data-todo-id="${id}"]`);
  target?.focus({ preventScroll: true });
}

function renderTodoConflictPane(container, view) {
  container.replaceChildren();
  const latestPane = makeElement('section', 'todo-conflict-pane todo-conflict-latest');
  latestPane.appendChild(makeElement('h3', 'todo-conflict-pane-title', '最新内容'));
  if (!view.latest) {
    latestPane.appendChild(makeElement('p', 'todo-conflict-note', view.loading ? '正在重新读取最新清单…' : '尚未读取到最新内容。'));
  } else if (view.latest.diagnostics.length) {
    latestPane.appendChild(makeElement('p', 'todo-conflict-note', '最新清单结构异常，以下为 Markdown 原文：'));
    const pre = makeElement('pre', 'todo-conflict-raw');
    pre.tabIndex = 0;
    appendTodoSourceRows(pre, todoSourceLines(view.latest));
    latestPane.appendChild(pre);
  } else if (!view.latest.items.length) {
    latestPane.appendChild(makeElement('p', 'todo-conflict-note', view.latest.exists ? '最新清单还没有待办。' : '项目目前没有待办清单文件。'));
  } else {
    for (const item of view.latest.items) {
      const entry = makeElement('article', 'todo-conflict-item');
      entry.appendChild(makeElement('div', 'todo-conflict-item-title', item.title));
      entry.appendChild(makeElement('div', 'todo-conflict-item-meta', `${item.statusLabel} · ${item.sourceLabel} · 更新 ${item.updatedText}`));
      if (item.notes) entry.appendChild(makeElement('div', 'todo-conflict-item-notes', item.notes));
      else entry.appendChild(makeElement('div', 'todo-conflict-item-notes is-empty', '暂无备注'));
      latestPane.appendChild(entry);
    }
  }
  const draftPane = makeElement('section', 'todo-conflict-pane todo-conflict-draft');
  draftPane.appendChild(makeElement('h3', 'todo-conflict-pane-title', '你的草稿'));
  draftPane.appendChild(makeElement('div', 'todo-conflict-draft-kind', view.draft.kindLabel));
  draftPane.appendChild(makeElement('div', 'todo-conflict-item-title', view.draft.title || '（空）'));
  if (view.draft.kind === 'delete') {
    draftPane.appendChild(makeElement('p', 'todo-conflict-note', '核对后将移除整条记录；关联的票据和其他条目保持不变。'));
  } else if (view.draft.notes) {
    draftPane.appendChild(makeElement('div', 'todo-conflict-item-notes', view.draft.notes));
  } else {
    draftPane.appendChild(makeElement('div', 'todo-conflict-item-notes is-empty', '暂无备注'));
  }
  container.append(latestPane, draftPane);
}

function renderTodoConflictDialog() {
  const view = todoConflictView(todoState);
  if (!view) {
    if (todoConflictDialog.open && typeof todoConflictDialog.close === 'function') todoConflictDialog.close();
    return;
  }
  todoConflictHeading.textContent = view.heading;
  todoConflictMessage.textContent = view.message;
  todoConflictError.hidden = !view.error;
  todoConflictError.textContent = view.error || '';
  renderTodoConflictPane(todoConflictColumns, view);
  todoConflictDismissButton.textContent = view.dismissLabel;
  todoConflictRetryButton.textContent = view.retryLabel;
  todoConflictRetryButton.disabled = !view.canRetry || todoState.saving;
  if (!todoConflictDialog.open && typeof todoConflictDialog.showModal === 'function') {
    todoConflictDialog.showModal();
    (view.canRetry ? todoConflictRetryButton : todoConflictDismissButton).focus();
  }
}

function openTodoConflict(kind, args) {
  const conflict = beginTodoConflict(todoState, kind, args);
  if (!conflict) return;
  renderTodos();
  void (async () => {
    let latest;
    try {
      latest = await host.transport.listTodos();
    } catch (error) {
      if (todoState.conflict !== conflict) return;
      failTodoConflict(todoState, error instanceof Error ? error.message : String(error));
      if (primaryView === 'todos') renderTodos();
      return;
    }
    if (todoState.conflict !== conflict) return;
    applyTodoConflictLatest(todoState, latest);
    if (primaryView === 'todos') renderTodos();
  })();
}

async function runTodoWrite(kind, args) {
  if (todoState.saving) return;
  todoState.saving = true;
  renderTodos();
  try {
    const result = kind === 'create'
      ? await host.transport.createTodo(args)
      : kind === 'patch'
        ? await host.transport.patchTodo(args)
        : await host.transport.deleteTodo(args);
    if (todoWriteSucceeded(todoState, kind, result)) {
      setNotice(kind === 'create' ? '已添加待办。' : kind === 'patch' ? '已保存待办。' : '已删除待办。');
      todoState.saving = false;
      await loadTodos({ force: true });
      return;
    }
    if (isTodoConflict(result)) {
      setNotice('清单已被其他会话修改，本次未保存；请核对最新内容与草稿。', true);
      openTodoConflict(kind, args);
      return;
    }
    const message = typeof result?.message === 'string' && result.message.trim() ? result.message : '保存失败，请重试。';
    todoWriteFailed(todoState, kind, message);
    if (todoState.conflict) failTodoConflict(todoState, message);
    else setNotice(message, true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    todoWriteFailed(todoState, kind, message);
    if (todoState.conflict) failTodoConflict(todoState, message);
    else setNotice(message, true);
  } finally {
    todoState.saving = false;
    if (primaryView === 'todos') {
      renderTodos();
      if (todoState.editing && !todoState.conflict) {
        todosList.querySelector('[data-todo-edit-field="title"]')?.focus();
      }
    }
  }
}

async function openTodoFileForRepair() {
  try {
    const result = await host.openDocFile({ path: '.scratch/todos.md', name: 'todos.md' });
    setNotice(result?.message || '已请求打开 .scratch/todos.md 进行修复。', result?.requested === false);
  } catch (error) {
    setNotice(error instanceof Error ? error.message : String(error), true);
  }
}

async function copyTodoSource() {
  try {
    await writeClipboard(todoSourceCopyText(todoState));
    setNotice('已复制 .scratch/todos.md 原文（不含行号）。仅复制，未修改文件。');
  } catch (error) {
    setNotice(`复制原文失败：${error instanceof Error ? error.message : String(error)}`, true);
  }
}

async function copyTodoRepairPrompt() {
  try {
    await writeClipboard(todoRepairPrompt(todoState));
    setNotice('已复制修复提示词。仅复制，不会自动修复或写入清单。');
  } catch (error) {
    setNotice(`复制修复提示词失败：${error instanceof Error ? error.message : String(error)}`, true);
  }
}

async function copyTodoDiscussionPrompt() {
  if (!todoState.discussion || todosCopyBusy) return;
  if (!snapshotStale.hidden) {
    setNotice('当前目录刷新失败，无法确认工作区状态；请修复原因后刷新再复制讨论提示词。', true);
    return;
  }
  const root = todoState.root ?? snapshot?.root;
  if (!root) {
    setNotice('尚无可用于提示词的项目目录。', true);
    return;
  }
  const items = todoPromptItems(todoState);
  const selectedIds = new Set(todoState.selected);
  const count = todoSelectedItems(todoState).length;
  if (!count) {
    setNotice('请先选择要讨论的待办。', true);
    return;
  }
  todosCopyBusy = true;
  let configNotice = '';
  let text = '';
  try {
    configNotice = await refreshPromptConfiguration();
    if (todoState.root !== root || !todoState.discussion) return;
    text = await prepareCopy((config) =>
      buildTodoDiscussionPrompt(root, config, items, selectedIds));
    if (!text) throw new Error('未能生成待办讨论提示词。');
    if (todoState.root !== root || !todoState.discussion) return;
    await writeClipboard(text);
    setNotice([configNotice,
      `已复制待办讨论提示词（${count} 条，保留选择）。仅复制，不会自动启动、预填或发送会话，也未写入待办。`,
    ].filter(Boolean).join(' '));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (text) {
      openManualCopyDialog(text);
      setNotice([configNotice, `复制待办讨论提示词失败：${message}。已打开手动复制，选择仍保留。`]
        .filter(Boolean).join(' '), true);
    } else {
      setNotice([configNotice, `无法生成待办讨论提示词：${message}`].filter(Boolean).join(' '), true);
    }
  } finally {
    todosCopyBusy = false;
  }
}

async function handleTodoRecoveryAction(action) {
  if (action === 'open') return openTodoFileForRepair();
  if (action === 'copy-prompt') return copyTodoRepairPrompt();
  if (action === 'copy-source') return copyTodoSource();
  if (action === 'refresh') {
    todoRecoveryScrollKey = null;
    await loadTodos({ force: true });
  }
  return undefined;
}

function openTodoDeleteDialog() {
  if (!todoState.pendingDelete) return;
  todoDeleteTitle.textContent = `「${todoState.pendingDelete.title}」`;
  if (typeof todoDeleteDialog.showModal === 'function' && !todoDeleteDialog.open) {
    todoDeleteDialog.showModal();
  }
  todoDeleteCancel.focus();
}

async function jumpToTodoRef(refPath) {
  const ref = todoState.items.flatMap((item) => item.refs).find((entry) => entry.path === refPath);
  if (ref && !ref.available) {
    setNotice(`引用失效：${refPath}。引用已保留，可在会话中重新分析关联。`, true);
    return;
  }
  const target = [...(snapshot?.parents ?? []), ...(snapshot?.tickets ?? [])]
    .find((item) => item.relativePath === refPath);
  if (!target) {
    setNotice(`引用目标不在当前任务视图中：${refPath}（可能已失效或尚未刷新）。`, true);
    return;
  }
  setPrimaryView('tasks');
  await loadPreview(target.id);
}

todosFilters.addEventListener('click', (event) => {
  const button = event.target.closest?.('[data-todo-filter]');
  if (!button || !todosFilters.contains(button)) return;
  setTodoFilter(todoState, button.dataset.todoFilter);
  renderTodos();
});

todosDiscussionToggle.addEventListener('click', () => {
  const active = setTodoDiscussion(todoState, !todoState.discussion);
  renderTodos();
  if (!active && todoCanDiscuss(todoState)) todosQuickInput.focus();
});

todosSelectAll.addEventListener('click', () => {
  selectAllTodoVisible(todoState);
  renderTodos();
});

todosClearSelection.addEventListener('click', () => {
  clearTodoSelection(todoState);
  renderTodos();
  todosSelectAll.focus();
});

todosCopyDiscussion.addEventListener('click', () => {
  void copyTodoDiscussionPrompt();
});

todosList.addEventListener('click', (event) => {
  const recoveryAction = event.target.closest?.('[data-todo-recovery]');
  if (recoveryAction && todosList.contains(recoveryAction)) {
    void handleTodoRecoveryAction(recoveryAction.dataset.todoRecovery);
    return;
  }
  const action = event.target.closest?.('[data-todo-action]');
  if (action && todosList.contains(action)) {
    const id = action.dataset.todoId || todoState.editing?.id;
    if (action.dataset.todoAction === 'edit') {
      if (beginTodoEdit(todoState, id)) {
        renderTodos();
        todosList.querySelector('[data-todo-edit-field="title"]')?.focus();
      }
    } else if (action.dataset.todoAction === 'cancel-edit') {
      cancelTodoEdit(todoState);
      renderTodos();
      todosList.querySelector(`[data-todo-action="edit"][data-todo-id="${id}"]`)?.focus();
    } else if (action.dataset.todoAction === 'delete') {
      if (requestTodoDelete(todoState, id)) openTodoDeleteDialog();
    }
    return;
  }
  const ref = event.target.closest?.('[data-todo-ref]');
  if (ref && todosList.contains(ref)) {
    void jumpToTodoRef(ref.dataset.todoRef);
    return;
  }
  const card = event.target.closest?.('.todo-card[data-todo-id]');
  if (!card || !todosList.contains(card)) return;
  if (!todoState.discussion || card.dataset.todoEditing === 'true') return;
  const interactive = event.target.closest?.('button, a, input, textarea, select, label, [data-todo-action], [data-todo-ref], [data-todo-select]');
  if (interactive) return;
  toggleTodoSelection(todoState, card.dataset.todoId);
  renderTodosWithTodoFocus(card.dataset.todoId);
});

todosList.addEventListener('change', (event) => {
  const checkbox = event.target.closest?.('[data-todo-select]');
  if (!checkbox || !todosList.contains(checkbox) || !todoState.discussion) return;
  toggleTodoSelection(todoState, checkbox.dataset.todoSelect);
  renderTodosWithTodoFocus(checkbox.dataset.todoSelect, { checkbox: true });
});

todosList.addEventListener('keydown', (event) => {
  if (event.key !== ' ' && event.key !== 'Spacebar') return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const card = event.target.closest?.('.todo-card[data-todo-id]');
  if (!card || event.target !== card || !todosList.contains(card)) return;
  if (!todoState.discussion || card.dataset.todoEditing === 'true') return;
  event.preventDefault();
  toggleTodoSelection(todoState, card.dataset.todoId);
  renderTodosWithTodoFocus(card.dataset.todoId);
});

todosList.addEventListener('input', (event) => {
  const field = event.target?.dataset?.todoEditField;
  if (!field || !todoState.editing) return;
  updateTodoEdit(todoState, field === 'title' ? { title: event.target.value } : { notes: event.target.value });
});

todosList.addEventListener('submit', (event) => {
  const form = event.target.closest?.('[data-todo-form="edit"]');
  if (!form || !todosList.contains(form)) return;
  event.preventDefault();
  const prepared = prepareTodoPatch(todoState);
  if (!prepared.ok) {
    todoWriteFailed(todoState, 'patch', prepared.error);
    renderTodos();
    if (prepared.field === 'title') todosList.querySelector('[data-todo-edit-field="title"]')?.focus();
    return;
  }
  void runTodoWrite('patch', prepared.args);
});

todosQuickInput.addEventListener('input', () => {
  todoState.quickTitle = todosQuickInput.value;
  if (todoState.quickError) {
    todoState.quickError = null;
    todosQuickError.hidden = true;
    todosQuickError.textContent = '';
  }
});

todosQuickForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (todoState.saving) return;
  const prepared = prepareTodoCreate(todoState);
  if (!prepared.ok) {
    todoWriteFailed(todoState, 'create', prepared.error);
    renderTodos();
    todosQuickInput.focus();
    return;
  }
  void runTodoWrite('create', prepared.args).finally(() => {
    if (primaryView === 'todos' && !todoState.editing) todosQuickInput.focus();
  });
});

todoDeleteCancel.addEventListener('click', () => {
  todoDeleteDialog.close();
  cancelTodoDelete(todoState);
  renderTodos();
});

todoDeleteConfirm.addEventListener('click', () => {
  const prepared = prepareTodoDelete(todoState);
  todoDeleteDialog.close();
  if (!prepared.ok) {
    cancelTodoDelete(todoState);
    setNotice(prepared.error, true);
    renderTodos();
    return;
  }
  void runTodoWrite('delete', prepared.args);
});

todoDeleteDialog.addEventListener('cancel', () => {
  cancelTodoDelete(todoState);
  renderTodos();
});

function dismissTodoConflictForEdit() {
  dismissTodoConflict(todoState);
  if (primaryView !== 'todos') return;
  renderTodos();
  if (todoState.editing) {
    todosList.querySelector('[data-todo-edit-field="title"]')?.focus();
  } else if (todoCanWrite(todoState) && !todoState.pendingDelete) {
    todosQuickInput.focus();
  } else {
    todosList.focus();
  }
}

todoConflictRetryButton.addEventListener('click', () => {
  if (todoState.saving) return;
  const retry = todoConflictRetry(todoState);
  if (!retry) return;
  void runTodoWrite(retry.kind, retry.args);
});

todoConflictDismissButton.addEventListener('click', dismissTodoConflictForEdit);

todoConflictDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  dismissTodoConflictForEdit();
});

// ---- 一级「Git」视图：按需只读状态条、未提交变更与宽屏提交历史（原型 D · 混搭 A+B） ----
function abortInFlightGitRequests() {
  gitHistorySearchDebounce.cancel();
  if (gitStatusAbortController) {
    gitStatusAbortController.abort();
    gitStatusAbortController = null;
  }
  if (gitDiffAbortController) {
    gitDiffAbortController.abort();
    gitDiffAbortController = null;
  }
  if (gitCommitsAbortController) {
    gitCommitsAbortController.abort();
    gitCommitsAbortController = null;
  }
  if (gitCommitDetailAbortController) {
    gitCommitDetailAbortController.abort();
    gitCommitDetailAbortController = null;
  }
  if (gitCommitDiffAbortController) {
    gitCommitDiffAbortController.abort();
    gitCommitDiffAbortController = null;
  }
}

function clearGitHistoryDiffState() {
  if (gitCommitDiffAbortController) {
    gitCommitDiffAbortController.abort();
    gitCommitDiffAbortController = null;
  }
  beginGitRequest(gitState, 'commitDiff');
  gitState.historyDiffStatus = 'idle';
  gitState.historyDiffData = null;
  gitState.historyDiffError = null;
  gitState.historyDiffTargetKey = null;
}

function clearGitHistoryDetailState() {
  if (gitCommitDetailAbortController) {
    gitCommitDetailAbortController.abort();
    gitCommitDetailAbortController = null;
  }
  beginGitRequest(gitState, 'commitDetail');
  gitState.historyDetailStatus = 'idle';
  gitState.historyDetail = null;
  gitState.historyDetailError = null;
  gitState.historySelectedFile = null;
  clearGitHistoryDiffState();
}

function gitCommitDiffTargetKey(worktreeId, hash, file) {
  if (!hash || !file) return null;
  return `${worktreeId || ''}\0${hash}\0${file.path}\0${file.oldPath || ''}`;
}

function clearGitDiffState() {
  if (gitDiffAbortController) {
    gitDiffAbortController.abort();
    gitDiffAbortController = null;
  }
  beginGitRequest(gitState, 'diff');
  gitState.diffStatus = 'idle';
  gitState.diffData = null;
  gitState.diffError = null;
  gitState.diffTargetKey = null;
}

function gitDiffTargetKey(worktreeId, entry) {
  if (!entry) return null;
  return `${worktreeId || ''}\0${entry.group}\0${entry.path}\0${entry.oldPath || ''}`;
}

function applyGitSplits(container = gitView.querySelector('.gx')) {
  if (!container) return;
  if (gitState.splits.u != null) container.style.setProperty('--gx-du', `${gitState.splits.u}px`);
  else container.style.removeProperty('--gx-du');
  if (gitState.splits.h != null) container.style.setProperty('--gx-dh', `${gitState.splits.h}%`);
  else container.style.removeProperty('--gx-dh');
  if (gitState.splits.hf != null) container.style.setProperty('--gx-dhf', `${gitState.splits.hf}px`);
  else container.style.removeProperty('--gx-dhf');
}

function createGitSplitter(id, orientation, label) {
  const splitter = makeElement('div', `gx-split gx-split-${orientation}`);
  splitter.dataset.gitSplit = id;
  splitter.setAttribute('role', 'separator');
  splitter.tabIndex = 0;
  splitter.setAttribute('aria-orientation', orientation === 'v' ? 'vertical' : 'horizontal');
  splitter.setAttribute('aria-label', label);
  splitter.title = '拖拽调整分栏大小；双击复位；支持方向键微调';
  return splitter;
}

function captureGitScroll() {
  const listScroller = gitView.querySelector('[data-git-scroll="list"]');
  if (listScroller) gitState.scroll.listTop = listScroller.scrollTop;
  const diffScroller = gitView.querySelector('[data-git-scroll="diff"]');
  if (diffScroller) gitState.scroll.diffTop = diffScroller.scrollTop;
  const histListScroller = gitView.querySelector('[data-git-scroll="history-list"]');
  if (histListScroller) gitState.scroll.historyListTop = histListScroller.scrollTop;
  const histFilesScroller = gitView.querySelector('[data-git-scroll="history-files"]');
  if (histFilesScroller) gitState.scroll.historyFilesTop = histFilesScroller.scrollTop;
  gitState.scroll.windowY = window.scrollY;
}

function restoreGitScroll() {
  const listScroller = gitView.querySelector('[data-git-scroll="list"]');
  if (listScroller) listScroller.scrollTop = gitState.scroll.listTop;
  const diffScroller = gitView.querySelector('[data-git-scroll="diff"]');
  if (diffScroller) diffScroller.scrollTop = gitState.scroll.diffTop;
  const histListScroller = gitView.querySelector('[data-git-scroll="history-list"]');
  if (histListScroller) histListScroller.scrollTop = gitState.scroll.historyListTop;
  const histFilesScroller = gitView.querySelector('[data-git-scroll="history-files"]');
  if (histFilesScroller) histFilesScroller.scrollTop = gitState.scroll.historyFilesTop;
  if (isNarrowCanvas()) window.scrollTo(0, gitState.scroll.windowY);
}

function resetGitView() {
  abortInFlightGitRequests();
  abortGitLinkRequests();
  abortGitTicketLinkRequests();
  dropGitLinkSource(gitLinkState, { reason: 'git-reset' });
  dropGitTicketLinkSource(gitTicketLinkState, { reason: 'git-reset' });
  hideGitLinkViewDom();
  hideGitTicketLinkViewDom();
  resetGitViewState(gitState);
  gitRenderedNarrow = null;
  clearGitPromptDisplay();
  gitView.replaceChildren();
}

function syncGitWithSnapshot() {
  const root = snapshot?.root ?? null;
  if (!root) {
    if (gitState.root !== null || gitState.data !== null) resetGitView();
    return;
  }
  if (gitState.root !== null && gitState.root !== root) {
    resetGitView();
  }
  if (gitState.root === root) {
    markGitViewStale(gitState);
  }
  if (primaryView === 'git' && shouldLoadGitOnEnter(gitState)) {
    void loadGitStatus({ force: true });
  }
}

const GIT_PROMPT_ICON_NS = 'http://www.w3.org/2000/svg';

function gitPromptModelInput(overrides = {}) {
  const narrow = isNarrowCanvas();
  return {
    context: gitTargetContext,
    configuration: promptConfiguration,
    isNarrow: narrow,
    subtab: narrow || gitState.subtab !== 'history' ? 'uncommitted' : 'history',
    commitDetail: gitState.historyDetailStatus === 'ready' ? gitState.historyDetail : null,
    commitDetailError: gitState.historyDetailStatus === 'error' ? gitState.historyDetailError : null,
    ...overrides,
  };
}

function currentGitPromptModel(overrides = {}) {
  return getGitPromptModel(gitPromptModelInput(overrides));
}

function currentGitHistoryPromptAction() {
  return currentGitPromptModel({ subtab: 'history' }).historyCommit[0] || null;
}

function isGitPromptPending(id) {
  return Boolean(id) && gitTargetContext.pendingPrompts.some((item) => item.id === id);
}

function syncGitPromptBusyDom() {
  const bar = gitView.querySelector('[data-git-prompt-bar]');
  if (!bar) return;
  if (gitPromptBusyId) bar.setAttribute('aria-busy', 'true');
  else bar.removeAttribute('aria-busy');
}

function clearGitPromptDisplay() {
  gitPromptBusyId = null;
  syncGitPromptBusyDom();
}

function handleGitPromptCleared(clearedPromptIds = [], { forceClear = false } = {}) {
  if (forceClear || (gitPromptBusyId && isGitPromptResultInvalidated({ pendingId: gitPromptBusyId }, clearedPromptIds))) {
    gitPromptBusyId = null;
    syncGitPromptBusyDom();
  }
}

function appendGitPromptIcon(button, actionId) {
  const svg = document.createElementNS(GIT_PROMPT_ICON_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const add = (tag, attrs) => {
    const shape = document.createElementNS(GIT_PROMPT_ICON_NS, tag);
    for (const [name, value] of Object.entries(attrs)) shape.setAttribute(name, value);
    svg.appendChild(shape);
  };
  if (actionId === 'reviewFile') {
    add('circle', { cx: '7', cy: '7', r: '4.2' });
    add('path', { d: 'm10.2 10.2 3 3' });
    add('path', { d: 'm5.2 7.2 1.2 1.2 2.2-2.5' });
  } else {
    add('path', { d: 'M3 4h10M3 8h10M3 12h7' });
    add('circle', { cx: '12.2', cy: '12', r: '.7' });
  }
  button.appendChild(svg);
}

function buildGitPromptRowActions(model) {
  const wrap = makeElement('span', 'gx-rowacts gx-promptacts');
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', '当前文件的提示词');
  for (const action of model.fileRow) {
    const btn = makeElement('button', 'gx-b gx-act gx-prompt-icon-btn');
    btn.type = 'button';
    btn.dataset.gitAction = 'copy-git-prompt';
    btn.dataset.gitPromptAction = action.id;
    btn.setAttribute('aria-label', action.label);
    btn.title = action.available
      ? `${action.label} · ${action.scopeText}`
      : `${action.label} · ${action.disabledReason}`;
    appendGitPromptIcon(btn, action.id);
    if (!action.available) {
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
    }
    wrap.appendChild(btn);
  }
  return wrap;
}

function buildGitPromptToolbar(model) {
  const wrap = makeElement('div', 'gx-prompt-actions');
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', '未提交提示词动作');
  wrap.dataset.gitPromptBar = 'true';
  if (gitPromptBusyId) wrap.setAttribute('aria-busy', 'true');
  for (const action of model.toolbar) {
    const btn = makeElement('button', 'gx-b gx-act gx-prompt-btn', action.label);
    btn.type = 'button';
    btn.dataset.gitAction = 'copy-git-prompt';
    btn.dataset.gitPromptAction = action.id;
    const description = action.available
      ? action.scopeText
      : [action.scopeText, `不可用：${action.disabledReason}`].filter(Boolean).join(' · ');
    btn.title = `${action.label} · ${description}`;
    btn.setAttribute('aria-description', description);
    if (!action.available) {
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
    }
    wrap.appendChild(btn);
  }
  return wrap;
}

function buildGitHistoryPromptControl(action) {
  if (isNarrowCanvas() || !action) return null;
  const wrap = makeElement('span', 'gx-history-prompt');
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', '指定提交审查提示词');

  const btn = makeElement('button', 'gx-b gx-act gx-sm gx-history-prompt-btn', action.label);
  btn.type = 'button';
  btn.dataset.gitAction = 'copy-git-prompt';
  btn.dataset.gitPromptAction = action.id;
  btn.title = action.available
    ? `${action.label} · ${action.scopeText}`
    : `${action.label} · ${action.disabledReason}`;
  if (action.available) {
    btn.setAttribute('aria-description', action.scopeText);
  } else {
    btn.disabled = true;
    btn.setAttribute('aria-disabled', 'true');
    btn.setAttribute('aria-description', action.disabledReason);
    wrap.appendChild(btn);
    wrap.appendChild(makeElement(
      'span',
      'gx-prompt-range gx-history-prompt-reason',
      `不可用：${action.disabledReason}`,
    ));
    return wrap;
  }
  wrap.appendChild(btn);
  return wrap;
}

function buildGitPromptMeta(model) {
  const display = model.target?.display;
  const targetLines = model.target?.sameTarget === false && Array.isArray(display?.lines)
    ? display.lines : [];
  const notices = Array.isArray(model.notices) ? model.notices : [];
  if (!targetLines.length && !notices.length) return null;

  const meta = makeElement('div', 'gx-prompt-meta');
  for (const line of targetLines) {
    const lineEl = makeElement('span', 'gx-prompt-targetline');
    const bdi = makeElement('bdi', '', line);
    bdi.setAttribute('dir', 'ltr');
    lineEl.appendChild(bdi);
    meta.appendChild(lineEl);
  }
  if (notices.length) {
    const noticeEl = makeElement('p', 'gx-prompt-notice', notices.join(' '));
    noticeEl.setAttribute('role', 'note');
    meta.appendChild(noticeEl);
  }
  return meta;
}

function buildGitUncommittedPromptModel() {
  const model = getGitPromptModel(gitPromptModelInput({
    subtab: 'uncommitted',
    commitDetail: null,
    commitDetailError: null,
  }));
  return model;
}

function presentGitPromptFeedback(feedback, configNotice = '') {
  if (!feedback) return;
  const message = [configNotice, feedback.note].filter(Boolean).join(' ');
  if (message) setNotice(message, !feedback.ok);
}

function stageGitPromptMetadata(id, action, fallbackAction = null) {
  stageGitPromptResult(gitTargetContext, {
    id,
    kind: action?.kind || fallbackAction?.kind || 'global',
    group: action?.group ?? fallbackAction?.group ?? null,
    path: action?.path ?? fallbackAction?.path ?? null,
    hash: action?.hash ?? fallbackAction?.hash ?? null,
    label: action?.label || fallbackAction?.label || null,
    scopeText: action?.scopeText || fallbackAction?.scopeText || '',
  });
}

function gitPromptCopyInput(actionId, configuration = promptConfiguration) {
  return gitPromptModelInput({
    configuration,
    subtab: actionId === 'reviewCommit' ? 'history' : 'uncommitted',
  });
}

async function copyGitPromptAction(actionId) {
  if (gitPromptBusyId) return;
  const initialModel = getGitPromptModel(gitPromptCopyInput(actionId));
  const initial = initialModel.byId[actionId];
  if (!initial || !initial.available) return;
  const id = `git-prompt-${++gitPromptSeq}`;
  stageGitPromptMetadata(id, initial);
  gitPromptBusyId = id;
  syncGitPromptBusyDom();
  try {
    const configNotice = await refreshPromptConfiguration();
    if (!isGitPromptPending(id)) return;
    const action = getGitPromptAction(gitPromptCopyInput(actionId), actionId);
    if (!action.available || !action.text) {
      markGitPromptResultCopied(gitTargetContext, id);
      presentGitPromptFeedback(buildGitPromptFeedback({
        action,
        status: 'failed',
        error: new Error(action.disabledReason || '条件不足，未生成提示词。'),
        pendingId: id,
      }), configNotice);
      return;
    }
    stageGitPromptMetadata(id, action);
    const prepared = await prepareCopy((config) => getGitPromptAction(
      gitPromptCopyInput(actionId, config),
      actionId,
    ));
    if (!isGitPromptPending(id)) return;
    if (!prepared.available || !prepared.text) {
      markGitPromptResultCopied(gitTargetContext, id);
      presentGitPromptFeedback(buildGitPromptFeedback({
        action: prepared,
        status: 'failed',
        error: new Error(prepared.disabledReason || '条件不足，未生成提示词。'),
        pendingId: id,
      }), configNotice);
      return;
    }
    try {
      const channel = await writeClipboard(prepared.text);
      const copied = markGitPromptResultCopied(gitTargetContext, id);
      if (!copied.found) return;
      presentGitPromptFeedback(buildGitPromptFeedback({
        action: prepared,
        status: 'success',
        channel,
      }), configNotice);
    } catch (error) {
      if (!isGitPromptPending(id)) return;
      markGitPromptResultCopied(gitTargetContext, id);
      presentGitPromptFeedback(buildGitPromptFeedback({
        action: prepared,
        status: 'failed',
        error,
        pendingId: id,
      }), configNotice);
    }
  } catch (error) {
    if (!isGitPromptPending(id)) return;
    markGitPromptResultCopied(gitTargetContext, id);
    presentGitPromptFeedback(buildGitPromptFeedback({
      action: initial,
      status: 'failed',
      error,
      pendingId: id,
    }));
  } finally {
    if (gitPromptBusyId === id) gitPromptBusyId = null;
    syncGitPromptBusyDom();
  }
}

function syncGitPromptSelection(entry = gitState.selectedEntry) {
  const next = entry && entry.group && entry.path ? { group: entry.group, path: entry.path } : null;
  const current = gitTargetContext.selection.file;
  if ((!next && !current)
    || (next && current && current.group === next.group && current.path === next.path)) {
    return;
  }
  const change = selectGitFile(gitTargetContext, next);
  if (change.clearedPromptIds.length) handleGitPromptCleared(change.clearedPromptIds);
}

function syncGitPromptCommitSelection(hash = gitState.historySelectedHash) {
  const next = typeof hash === 'string' && hash.trim() ? hash.trim().toLowerCase() : null;
  const current = gitTargetContext.selection.commit;
  if ((!next && !current) || (next && current && current === next)) return true;
  const change = selectGitCommitTarget(gitTargetContext, next);
  if (change.clearedPromptIds.length) handleGitPromptCleared(change.clearedPromptIds);
  return !next || change.accepted;
}

function syncGitPromptHistorySnapshot(commits = gitState.historyCommits) {
  if (!gitState.data) return null;
  const generation = beginGitSnapshotRequest(gitTargetContext);
  const applied = applyGitSnapshot(gitTargetContext, generation, {
    status: gitState.data,
    commits: Array.isArray(commits) ? commits : [],
  });
  if (applied.applied && applied.clearedPromptIds.length) {
    handleGitPromptCleared(applied.clearedPromptIds);
  }
  return applied;
}

// 目录前缀用外层 direction: rtl 实现左截断；路径文本本身必须放进独立的 LTR isolate，
// 否则 ".scratch/.../issues/" 这样的前缀会被双向算法把开头的 "." 和末尾的 "/" 换到另一端。
function makeGitDirLabel(dir) {
  const host = makeElement('bdi', 'gx-dir');
  const label = makeElement('bdi', '', dir);
  label.setAttribute('dir', 'ltr');
  host.appendChild(label);
  return host;
}

function makeGitOldPathLabel(oldPath) {
  const host = makeElement('span', 'gx-orig');
  const label = makeElement('bdi', '', `← ${oldPath}`);
  label.setAttribute('dir', 'ltr');
  host.appendChild(label);
  return host;
}

function renderGitUncommittedListBody(listContainer, data) {
  listContainer.replaceChildren();
  const visibleGroups = filterUncommittedGroups(data.groups, gitState.filter);
  if (visibleGroups.length === 0) {
    const empty = makeElement('div', 'gx-empty');
    empty.append(
      makeElement('b', '', '没有匹配的文件'),
      makeElement('span', '', `当前过滤词「${gitState.filter.trim()}」未命中任何未提交变更。`),
    );
    listContainer.appendChild(empty);
    return;
  }

  const promptModel = currentGitPromptModel();
  for (const group of visibleGroups) {
    const section = makeElement('div', 'gx-group');
    const header = makeElement('div', `gx-gh-B${group.id === 'conflict' ? ' gx-gh-conflict' : ''}`);
    header.append(
      makeElement('span', 'gx-ghl', group.label),
      makeElement('span', 'gx-ghc', String(group.entries.length)),
    );
    section.appendChild(header);

    for (const entry of group.entries) {
      const isSelected = Boolean(
        gitState.selectedEntry
        && gitState.selectedEntry.group === entry.group
        && gitState.selectedEntry.path === entry.path,
      );
      const row = makeElement('div', `gx-row gx-row-B${isSelected ? ' is-sel' : ''}`);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(isSelected));
      row.tabIndex = 0;
      row.dataset.gitGroup = entry.group;
      row.dataset.gitPath = entry.path;

      const codeKey = entry.code === '?' ? 'q' : entry.code;
      const codeLabel = GIT_STATUS_CODE_LABELS[entry.code] || entry.code;
      const badge = makeElement('span', `gx-st gx-st-${codeKey}`, entry.code);
      badge.title = codeLabel;
      badge.setAttribute('aria-label', codeLabel);
      row.appendChild(badge);

      const textWrap = makeElement('span', 'gx-rowtxt');
      const { dir, name } = splitGitPath(entry.path);
      const line1 = makeElement('span', 'gx-l1');
      const nameEl = makeElement('span', 'gx-nm', name);
      nameEl.title = entry.path;
      line1.appendChild(nameEl);
      if (dir) {
        const dirEl = makeGitDirLabel(dir);
        dirEl.title = entry.path;
        line1.appendChild(dirEl);
      }
      textWrap.appendChild(line1);

      if (entry.oldPath) {
        const orig = makeGitOldPathLabel(entry.oldPath);
        orig.title = `${entry.oldPath} → ${entry.path}`;
        textWrap.appendChild(orig);
      }
      row.appendChild(textWrap);

      if (entry.hasBothSides) {
        const mm = makeElement('span', 'gx-mm', 'MM');
        mm.title = '同时存在已暂存与未暂存改动';
        row.appendChild(mm);
      }

      if (isSelected) {
        const rowActs = buildGitPromptRowActions(promptModel);
        if (rowActs) row.appendChild(rowActs);
      }

      section.appendChild(row);
    }
    listContainer.appendChild(section);
  }
}

function formatGitByteSize(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function buildGitTruncationBanner(diffData) {
  const reasonLabel = diffData.truncatedReason === 'lines'
    ? '已达 2000 行上限'
    : diffData.truncatedReason === 'bytes'
      ? '已达 256 KiB 体积上限'
      : '已达安全上限';
  const banner = makeElement('div', 'gx-trunc');
  banner.setAttribute('role', 'note');
  banner.append(
    makeElement('b', '', '已截断'),
    document.createTextNode(`（${reasonLabel}）：仅显示前 ${diffData.shownLines || 0} 行完整内容。为保护面板性能，不提供绕过上限按钮；请在编辑器或终端查看完整内容。`),
  );
  return banner;
}

function appendGitDiffRows(container, rows) {
  const rowsWrap = makeElement('div', 'gx-rows');
  const fragment = document.createDocumentFragment();

  for (const row of rows) {
    let rowClass = 'gx-dl';
    let markerLabel = '';
    if (row.type === 'hunk') {
      rowClass += ' gx-hunk';
    } else if (row.type === 'meta') {
      rowClass += ' gx-meta';
    } else if (row.type === 'add') {
      rowClass += ' gx-add';
      markerLabel = '新增';
    } else if (row.type === 'del') {
      rowClass += ' gx-del';
      markerLabel = '删除';
    } else if (row.type === 'ctx') {
      rowClass += ' gx-ctx';
      markerLabel = '上下文';
    } else if (row.type === 'conflict-marker') {
      rowClass += ' gx-cf-m';
      markerLabel = '冲突标记';
    } else if (row.type === 'conflict-ours') {
      rowClass += ' gx-cf-o';
      markerLabel = '当前分支变更';
    } else if (row.type === 'conflict-theirs') {
      rowClass += ' gx-cf-t';
      markerLabel = '传入分支变更';
    } else {
      rowClass += ' gx-plain';
    }

    const lineEl = makeElement('div', rowClass);
    const oldLn = makeElement('span', 'gx-ln', row.oldLine == null ? '' : String(row.oldLine));
    const newLn = makeElement('span', 'gx-ln', row.newLine == null ? '' : String(row.newLine));
    const markerEl = makeElement('span', 'gx-mk', row.prefix || '');
    if (markerLabel) markerEl.setAttribute('aria-label', markerLabel);
    const codeEl = makeElement('code', 'gx-code', row.text || '\u200b');
    lineEl.append(oldLn, newLn, markerEl, codeEl);
    fragment.appendChild(lineEl);
  }

  rowsWrap.appendChild(fragment);
  container.appendChild(rowsWrap);
}

// 可供 #08 历史提交文件 Diff 直接复用的单文件预览正文渲染器。
function renderGitDiffBodyContent(scrollContainer, diffData) {
  scrollContainer.replaceChildren();
  if (!diffData) {
    const empty = makeElement('div', 'gx-ph');
    empty.append(makeElement('b', '', '无可显示内容'));
    scrollContainer.appendChild(empty);
    return;
  }

  if (diffData.kind === 'diff') {
    const parsed = parseUnifiedDiff(diffData.content);
    if (diffData.truncated) scrollContainer.appendChild(buildGitTruncationBanner(diffData));
    appendGitDiffRows(scrollContainer, parsed.rows);
    if (diffData.truncated) scrollContainer.appendChild(buildGitTruncationBanner(diffData));
    return;
  }

  if (diffData.kind === 'text') {
    const rows = parsePlainTextLines(diffData.content);
    if (diffData.truncated) scrollContainer.appendChild(buildGitTruncationBanner(diffData));
    appendGitDiffRows(scrollContainer, rows);
    if (diffData.truncated) scrollContainer.appendChild(buildGitTruncationBanner(diffData));
    return;
  }

  if (diffData.kind === 'conflict-text') {
    const rows = parseConflictTextLines(diffData.content);
    if (diffData.truncated) scrollContainer.appendChild(buildGitTruncationBanner(diffData));
    appendGitDiffRows(scrollContainer, rows);
    if (diffData.truncated) scrollContainer.appendChild(buildGitTruncationBanner(diffData));
    return;
  }

  const box = makeElement('div', 'gx-ph');
  if (diffData.kind === 'binary') {
    const sizeText = formatGitByteSize(diffData.byteSize);
    const detailParts = [];
    if (sizeText) detailParts.push(`文件大小 ${sizeText}`);
    if (diffData.conflictType) detailParts.push(`合并冲突状态 ${diffData.conflictType}`);
    const detail = detailParts.length > 0 ? `（${detailParts.join(' · ')}）` : '';
    box.append(
      makeElement('b', '', '二进制文件'),
      makeElement('span', '', `不显示二进制正文${detail}；请使用外部工具查看或复制路径。`),
    );
  } else if (diffData.kind === 'rename-only') {
    box.append(
      makeElement('b', '', '仅重命名'),
      makeElement('span', '', `${diffData.oldPath || ''} → ${diffData.path || ''}，无内容差异。`),
    );
  } else if (diffData.kind === 'mode-only') {
    const line = makeElement('span', '');
    line.append(
      makeElement('code', '', diffData.oldMode || ''),
      document.createTextNode(' → '),
      makeElement('code', '', diffData.newMode || ''),
      document.createTextNode('，无内容差异。'),
    );
    box.append(makeElement('b', '', '仅权限变更'), line);
  } else if (diffData.kind === 'submodule') {
    const summaryText = diffData.submoduleSummary?.summaryText || '子模块指针或工作区状态已变更';
    box.append(
      makeElement('b', '', '子模块变更'),
      makeElement('span', '', `${summaryText}（为保证性能与安全，不递归展开子模块内部文件）。`),
    );
  } else if (diffData.workingTreeDeleted) {
    const conflictSuffix = diffData.conflictType ? `（冲突类型 ${diffData.conflictType}）` : '';
    box.append(
      makeElement('b', '', '工作区文件已删除'),
      makeElement('span', '', `${diffData.message || '该文件在工作区中已不存在，无可预览正文。'}${conflictSuffix}`),
    );
  } else {
    box.append(
      makeElement('b', '', '空文件或无内容差异'),
      makeElement('span', '', diffData.message || '当前没有可显示的行级变更内容。'),
    );
  }
  scrollContainer.appendChild(box);
}

function renderGitDiffPane(pane, data) {
  pane.replaceChildren();
  const matched = reconcileSelectedEntry(data?.groups, gitState.selectedEntry);
  const entry = matched.found ? matched.entry : null;

  if (!entry) {
    const box = makeElement('div', 'gx-ph gx-ph-main');
    if (data?.isClean) {
      box.append(
        makeElement('b', '', data.repoState === 'unborn' ? '尚无提交' : '工作区干净'),
        makeElement('span', '', '当前没有未提交变更。'),
      );
      if (data.repoState !== 'unborn' && !isNarrowCanvas()) {
        const goHist = makeElement('button', 'gx-b gx-act', '查看历史 →');
        goHist.type = 'button';
        goHist.dataset.gitSubtab = 'history';
        box.appendChild(goHist);
      }
    } else {
      box.append(
        makeElement('b', '', '选择文件查看变更'),
        makeElement('span', '', '在左侧未提交变更清单中选择一个文件。'),
      );
    }
    pane.appendChild(box);
    return;
  }

  const diffData = gitState.diffStatus === 'ready' ? gitState.diffData : null;
  const head = makeElement('div', 'gx-dhead gx-dhead-B');

  const titleWrap = makeElement('div', 'gx-dtitle');
  const scopeClass = entry.group === 'conflict' ? 'gx-scope-unmerged' : `gx-scope-${entry.group}`;
  const scopeBadge = makeElement(
    'span',
    `gx-scopebadge ${scopeClass}`,
    GIT_DIFF_SCOPE_LABELS[entry.group] || entry.group,
  );
  const codeKey = entry.code === '?' ? 'q' : entry.code;
  const codeLabel = GIT_STATUS_CODE_LABELS[entry.code] || entry.code;
  const statusEl = makeElement('span', `gx-st gx-st-${codeKey}`, entry.code);
  statusEl.title = codeLabel;
  statusEl.setAttribute('aria-label', codeLabel);

  const { dir, name } = splitGitPath(entry.path);
  const pathEl = makeElement('span', 'gx-dpath');
  pathEl.title = entry.path;
  if (dir) {
    const dirEl = makeGitDirLabel(dir);
    pathEl.appendChild(dirEl);
  }
  pathEl.appendChild(makeElement('b', 'gx-dname', name));
  titleWrap.append(scopeBadge, statusEl, pathEl);

  if (diffData?.kind === 'diff') {
    const stat = makeElement('span', 'gx-stat');
    stat.append(
      makeElement('b', 'gx-sa', `+${diffData.additions || 0}`),
      document.createTextNode(' / '),
      makeElement('b', 'gx-sd', `-${diffData.deletions || 0}`),
    );
    titleWrap.appendChild(stat);
  }

  const acts = makeElement('div', 'gx-dacts');
  const oppositeScope = getOppositeUncommittedScope(entry);
  if (oppositeScope) {
    const toggleSideBtn = makeElement(
      'button',
      'gx-b gx-act gx-sm',
      `切到${oppositeScope === 'staged' ? '已暂存' : '未暂存'}变更 ⇄`,
    );
    toggleSideBtn.type = 'button';
    toggleSideBtn.dataset.gitAction = 'toggle-mm-side';
    toggleSideBtn.dataset.gitTargetGroup = oppositeScope;
    toggleSideBtn.dataset.gitTargetPath = entry.path;
    toggleSideBtn.title = `当前文件同时存在已暂存与未暂存改动，点击切到${oppositeScope === 'staged' ? '已暂存' : '未暂存'}侧`;
    acts.appendChild(toggleSideBtn);
  }

  const copyPathBtn = makeElement('button', 'gx-b gx-act gx-sm', '复制路径');
  copyPathBtn.type = 'button';
  copyPathBtn.dataset.gitAction = 'copy-path';
  copyPathBtn.dataset.gitTargetPath = entry.path;
  copyPathBtn.title = `复制相对路径：${entry.path}`;
  acts.appendChild(copyPathBtn);

  const openCheck = canOpenUncommittedEntry(entry, host.canOpenGitFile, {
    workingTreeDeleted: Boolean(diffData?.workingTreeDeleted),
  });
  const openBtn = makeElement('button', 'gx-b gx-act gx-sm', '打开原文件');
  openBtn.type = 'button';
  openBtn.dataset.gitAction = 'open-git-file';
  openBtn.dataset.gitTargetPath = entry.path;
  if (!openCheck.enabled) {
    openBtn.disabled = true;
    openBtn.setAttribute('aria-disabled', 'true');
    openBtn.title = openCheck.reason;
  } else {
    openBtn.title = '用默认编辑器打开原文件';
  }
  acts.appendChild(openBtn);

  const wrapBtn = makeElement('button', 'gx-b gx-act gx-sm gx-toggle', `${gitState.wrap ? '✓ ' : ''}自动折行`);
  wrapBtn.type = 'button';
  wrapBtn.dataset.gitAction = 'toggle-wrap';
  wrapBtn.setAttribute('aria-pressed', String(gitState.wrap));
  wrapBtn.title = '自动折行（仅当前会话有效，不落盘）';
  acts.appendChild(wrapBtn);

  head.append(titleWrap, acts);
  pane.appendChild(head);

  const displayOldPath = entry.oldPath || diffData?.oldPath || null;
  if (displayOldPath) {
    const renameBar = makeElement('div', 'gx-renamebar');
    renameBar.append(
      document.createTextNode('重命名：'),
      makeElement('code', '', displayOldPath),
      document.createTextNode(' → '),
      makeElement('code', '', entry.path),
    );
    pane.appendChild(renameBar);
  }

  const scroller = makeElement('div', `gx-diffscroll${gitState.wrap ? ' is-wrap' : ''}`);
  scroller.tabIndex = 0;
  scroller.dataset.gitScroll = 'diff';
  scroller.setAttribute('aria-label', `${entry.path} 变更预览内容`);

  if (gitState.diffStatus === 'loading') {
    const loading = makeElement('div', 'gx-ph gx-ph-main');
    loading.append(
      makeElement('b', '', '正在加载 Diff 预览…'),
      makeElement('span', '', entry.path),
    );
    scroller.appendChild(loading);
  } else if (gitState.diffStatus === 'error') {
    const err = makeElement('div', 'gx-empty gx-empty-bad');
    err.setAttribute('role', 'alert');
    err.append(
      makeElement('b', '', '无法加载 Diff 预览'),
      makeElement('span', '', gitState.diffError || '请稍后重试或点击顶栏「刷新」。'),
    );
    scroller.appendChild(err);
  } else if (diffData) {
    renderGitDiffBodyContent(scroller, diffData);
  } else {
    const idle = makeElement('div', 'gx-ph gx-ph-main');
    idle.append(makeElement('b', '', '正在准备预览…'));
    scroller.appendChild(idle);
  }

  pane.appendChild(scroller);
}

async function loadGitDiff(entry, { force = false } = {}) {
  if (!entry || isNarrowCanvas()) return;
  const expectedRoot = snapshot?.root;
  if (!expectedRoot) return;

  const targetKey = gitDiffTargetKey(gitState.worktreeId, entry);
  if (!force && gitState.diffTargetKey === targetKey && gitState.diffStatus === 'ready') {
    const rightPane = gitView.querySelector('[data-git-slot="diff-pane"]');
    if (rightPane && gitState.data) renderGitDiffPane(rightPane, gitState.data);
    return;
  }

  if (gitDiffAbortController) {
    gitDiffAbortController.abort();
    gitDiffAbortController = null;
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  gitDiffAbortController = controller;
  const generation = beginGitRequest(gitState, 'diff');

  gitState.diffStatus = 'loading';
  gitState.diffData = null;
  gitState.diffError = null;
  gitState.diffTargetKey = targetKey;
  gitState.scroll.diffTop = 0;
  const loadingPane = gitView.querySelector('[data-git-slot="diff-pane"]');
  if (loadingPane && gitState.data) renderGitDiffPane(loadingPane, gitState.data);

  try {
    const result = await host.transport.getGitDiff(
      {
        ...(gitState.worktreeId ? { worktreeId: gitState.worktreeId } : {}),
        scope: entry.group,
        path: entry.path,
        ...(entry.oldPath ? { oldPath: entry.oldPath } : {}),
      },
      controller ? { signal: controller.signal } : {},
    );
    if (!isGitRequestCurrent(gitState, 'diff', generation) || snapshot?.root !== expectedRoot) return;

    gitState.diffStatus = 'ready';
    gitState.diffData = result;
    gitState.diffError = null;
    const readyPane = gitView.querySelector('[data-git-slot="diff-pane"]');
    if (readyPane && gitState.data) renderGitDiffPane(readyPane, gitState.data);
  } catch (error) {
    if (error?.name === 'AbortError' || controller?.signal?.aborted) return;
    if (!isGitRequestCurrent(gitState, 'diff', generation) || snapshot?.root !== expectedRoot) return;
    if (error?.status === 409 && error?.code === 'ROOT_CHANGED') return;
    if (handleGitWorktreeUnavailable(error)) return;

    gitState.diffStatus = 'error';
    gitState.diffData = null;
    gitState.diffError = error instanceof Error ? error.message : String(error);
    const errPane = gitView.querySelector('[data-git-slot="diff-pane"]');
    if (errPane && gitState.data) renderGitDiffPane(errPane, gitState.data);
  } finally {
    if (gitDiffAbortController === controller) {
      gitDiffAbortController = null;
    }
  }
}

async function openSelectedGitFile(relPath) {
  if (!relPath) return;
  try {
    const result = await host.openGitFile({
      ...(gitState.worktreeId ? { worktreeId: gitState.worktreeId } : {}),
      path: relPath,
    });
    setNotice(result?.message || `已请求打开：${relPath}`);
  } catch (error) {
    if (handleGitWorktreeUnavailable(error)) return;
    setNotice(error instanceof Error ? error.message : String(error), true);
  }
}

function selectGitUncommittedEntry(group, relPath) {
  if (!gitState.data) return;
  const matched = reconcileSelectedEntry(gitState.data.groups, { group, path: relPath });
  if (!matched.found) return;

  gitState.selectedEntry = { group: matched.entry.group, path: matched.entry.path };
  syncGitPromptSelection(gitState.selectedEntry);
  const promptModel = currentGitPromptModel();
  for (const item of gitView.querySelectorAll('[data-git-group][data-git-path]')) {
    const active = item.dataset.gitGroup === matched.entry.group && item.dataset.gitPath === matched.entry.path;
    item.classList.toggle('is-sel', active);
    item.setAttribute('aria-selected', String(active));
    const existingActs = item.querySelector('.gx-rowacts');
    if (existingActs) existingActs.remove();
    if (active) {
      const rowActs = buildGitPromptRowActions(promptModel);
      if (rowActs) item.appendChild(rowActs);
    }
  }
  const rightPane = gitView.querySelector('[data-git-slot="diff-pane"]');
  if (rightPane) renderGitDiffPane(rightPane, gitState.data);
  void loadGitDiff(matched.entry);
}

function buildGitWorktreeOrBranchControl(data) {
  const leftSlot = makeElement('div', 'gx-slot-left');
  leftSlot.dataset.gitSlot = 'worktree-or-branch';

  const activeWt = findObservedWorktree(data, gitState.worktreeId);
  const branchText = (data.branch || data.detached)
    ? formatGitBranchLabel(data)
    : (activeWt ? formatWorktreeLabel(activeWt) : formatGitBranchLabel(data));
  const copyTarget = getGitBranchCopyText(data);

  if (!shouldShowWorktreeSwitcher(data)) {
    const branchButton = makeElement('button', 'gx-b gx-a-branch');
    branchButton.type = 'button';
    branchButton.dataset.gitAction = 'copy-branch';
    branchButton.title = copyTarget ? `点击复制：${copyTarget}` : branchText;
    branchButton.setAttribute('aria-label', copyTarget ? `复制当前分支 ${copyTarget}` : branchText);
    branchButton.append(
      makeElement('span', 'gx-brglyph', '⎇'),
      makeElement('span', 'gx-brname', branchText),
    );
    leftSlot.appendChild(branchButton);
    return leftSlot;
  }

  const observedId = data.observedWorktreeId || gitState.worktreeId || activeWt?.id || null;
  const isOther = isObservingOtherWorktree(data, observedId);
  const wrapper = makeElement('div', `gx-a-wt gx-d-wt${isOther ? ' is-other' : ''}`);

  const trigger = makeElement('button', 'gx-b gx-a-wtbtn gx-d-wtbtn');
  trigger.type = 'button';
  trigger.dataset.gitAction = 'wt-toggle';
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', String(gitState.worktreeMenuOpen));
  trigger.title = activeWt?.path
    ? `点击切换观测工作树（当前：${activeWt.path}）`
    : '点击切换观测工作树';

  const icon = makeElement('span', '', '◫');
  icon.setAttribute('aria-hidden', 'true');
  const caret = makeElement('span', '', '▾');
  caret.setAttribute('aria-hidden', 'true');

  trigger.append(icon, makeElement('span', 'gx-wtname', branchText));
  if (isOther) {
    trigger.appendChild(makeElement('span', 'gx-tag gx-tag-obs', '观测中'));
  }
  trigger.append(makeElement('span', 'gx-wtcnt', String(data.worktrees.length)), caret);
  wrapper.appendChild(trigger);

  if (gitState.worktreeMenuOpen) {
    const { showShortPath, showCopyPath } = getWorktreePopoverItemOptions(isNarrowCanvas());
    const pop = makeElement('div', 'gx-pop gx-pop-left');
    pop.setAttribute('role', 'menu');
    pop.setAttribute('aria-label', '选择观测工作树');

    const head = makeElement('div', 'gx-pop-head');
    head.appendChild(makeElement('span', 'gx-pop-title', `观测工作树（${data.worktrees.length}）`));
    const copyBranchBtn = makeElement('button', 'gx-b gx-wtcopy gx-pop-copybr', '复制分支');
    copyBranchBtn.type = 'button';
    copyBranchBtn.dataset.gitAction = 'copy-branch';
    copyBranchBtn.title = copyTarget ? `复制当前分支名或短 hash：${copyTarget}` : branchText;
    head.appendChild(copyBranchBtn);
    pop.appendChild(head);

    for (const wt of data.worktrees) {
      const isObserved = wt.id === observedId;
      const isDisabled = Boolean(wt.prunable || wt.available === false);
      const item = makeElement('div', `gx-wtitem${isObserved ? ' is-obs' : ''}${isDisabled ? ' is-dis' : ''}`);

      const mainBtn = makeElement('button', 'gx-b gx-wtmain');
      mainBtn.type = 'button';
      mainBtn.setAttribute('role', 'menuitem');
      mainBtn.dataset.gitAction = 'select-worktree';
      mainBtn.dataset.worktreeId = wt.id;
      if (isDisabled) {
        mainBtn.disabled = true;
        mainBtn.setAttribute('aria-disabled', 'true');
        mainBtn.title = wt.prunableReason
          ? `工作树已失效（${wt.prunableReason}），不可切入`
          : '工作树已失效（prunable），不可切入';
      } else {
        mainBtn.title = wt.locked && wt.lockedReason
          ? `${wt.path}（已锁定：${wt.lockedReason}）`
          : wt.path;
      }

      const line1 = makeElement('span', 'gx-wtl1');
      line1.appendChild(makeElement('span', 'gx-wtbr', formatWorktreeLabel(wt)));
      for (const badge of getWorktreeBadges(wt, observedId)) {
        const tag = makeElement('span', `gx-tag gx-tag-${badge.kind}`, badge.label);
        if (badge.kind === 'lock' && wt.lockedReason) tag.title = wt.lockedReason;
        if (badge.kind === 'bad' && wt.prunableReason) tag.title = wt.prunableReason;
        line1.appendChild(tag);
      }
      mainBtn.appendChild(line1);

      if (showShortPath && wt.shortPath) {
        const line2 = makeElement('span', 'gx-wtl2');
        line2.title = wt.path;
        const shortPathEl = makeElement('bdi', '', wt.shortPath);
        shortPathEl.setAttribute('dir', 'ltr');
        line2.appendChild(shortPathEl);
        mainBtn.appendChild(line2);
      }

      item.appendChild(mainBtn);

      if (showCopyPath) {
        const copyPathBtn = makeElement('button', 'gx-b gx-wtcopy', '复制路径');
        copyPathBtn.type = 'button';
        copyPathBtn.dataset.gitAction = 'copy-worktree-path';
        copyPathBtn.dataset.worktreeId = wt.id;
        copyPathBtn.title = `复制路径：${wt.path}`;
        copyPathBtn.setAttribute('aria-label', '复制路径');
        item.appendChild(copyPathBtn);
      }

      pop.appendChild(item);
    }

    wrapper.appendChild(pop);
  }

  leftSlot.appendChild(wrapper);
  return leftSlot;
}

function buildGitStatusBar(data, effectiveSubtab = 'uncommitted') {
  const bar = makeElement('header', 'gx-a-bar gx-d-bar');
  bar.setAttribute('aria-label', 'Git 仓库状态栏');

  bar.appendChild(buildGitWorktreeOrBranchControl(data));

  if (data.inProgressOp) {
    const op = makeElement('span', 'gx-op', data.inProgressOp);
    op.title = `当前仓库处于 ${data.inProgressOp} 进行中状态`;
    bar.appendChild(op);
  }

  if (data.ahead > 0 || data.behind > 0) {
    const parts = [];
    if (data.ahead > 0) parts.push(`↑${data.ahead}`);
    if (data.behind > 0) parts.push(`↓${data.behind}`);
    const sync = makeElement('span', 'gx-sync', parts.join(' '));
    sync.title = data.upstream ? `上游分支：${data.upstream}` : '上游同步偏差';
    bar.appendChild(sync);
  }

  const summary = summarizeGitStatus(data);
  const sumEl = makeElement('span', `gx-sum${summary.kind === 'clean' ? ' gx-sum-clean' : ''}`);
  if (data.repoState === 'subdir-missing') {
    sumEl.textContent = '子目录缺失';
  } else if (summary.kind === 'unborn') {
    sumEl.textContent = '尚无提交';
  } else if (summary.kind === 'clean') {
    sumEl.textContent = '工作区干净';
  } else {
    if (data.repoState === 'unborn') {
      sumEl.append(makeElement('span', '', '尚无提交 · '));
    }
    if (summary.conflictCount > 0) {
      sumEl.append(
        makeElement('strong', 'gx-sum-bad', `冲突 ${summary.conflictCount}`),
        makeElement('span', '', ' · '),
      );
    }
    sumEl.append(makeElement(
      'span',
      '',
      summary.entriesTruncated ? `变更 ${summary.shownCount} / ${summary.totalCount}` : `变更 ${summary.totalCount}`,
    ));
  }
  bar.appendChild(sumEl);

  const narrow = isNarrowCanvas();
  const scopeBadge = formatGitScopeBadge(data.scopePrefix, narrow);
  if (scopeBadge) {
    const scopeEl = makeElement('span', 'gx-scope', scopeBadge.label);
    scopeEl.title = scopeBadge.tooltip;
    bar.appendChild(scopeEl);
  }

  let promptModel = null;
  if (data.repoState === 'subdir-missing' || effectiveSubtab === 'uncommitted') {
    promptModel = buildGitUncommittedPromptModel();
    bar.appendChild(buildGitPromptToolbar(promptModel));
  }

  // 右端硬边印章二级页签（仅宽屏 >800px 渲染与显示，窄栏隐藏「历史」）
  if (!narrow && (data.repoState === 'ready' || data.repoState === 'unborn')) {
    const nav = makeElement('nav', 'gx-b-tabs gx-d-tabs');
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', 'Git 二级视图');

    const uncommittedTab = makeElement('button', 'gx-b gx-subtab');
    uncommittedTab.type = 'button';
    uncommittedTab.setAttribute('role', 'tab');
    uncommittedTab.dataset.gitSubtab = 'uncommitted';
    uncommittedTab.setAttribute('aria-selected', String(gitState.subtab === 'uncommitted'));
    uncommittedTab.append(
      document.createTextNode('未提交'),
      makeElement('span', 'gx-subcnt', String(data.counts?.total || 0)),
    );

    const historyTab = makeElement('button', 'gx-b gx-subtab');
    historyTab.type = 'button';
    historyTab.setAttribute('role', 'tab');
    historyTab.dataset.gitSubtab = 'history';
    historyTab.setAttribute('aria-selected', String(gitState.subtab === 'history'));
    historyTab.textContent = '历史';

    nav.append(uncommittedTab, historyTab);
    bar.appendChild(nav);
  }

  if (promptModel) {
    const promptMeta = buildGitPromptMeta(promptModel);
    if (promptMeta) bar.appendChild(promptMeta);
  }

  return bar;
}

function renderGitHistorySearchStatus() {
  const busyEl = gitView.querySelector('[data-git-history-busy]');
  if (busyEl) busyEl.hidden = gitState.historyStatus !== 'loading';
  const clearBtn = gitView.querySelector('[data-git-action="clear-history-query"]');
  if (clearBtn) clearBtn.hidden = !gitState.historyQuery;
  const truncSlot = gitView.querySelector('[data-git-history-trunc]');
  if (!truncSlot) return;
  truncSlot.replaceChildren();
  if (gitState.historySearchTruncated) {
    const trunc = makeElement('p', 'gx-trunc');
    trunc.setAttribute('role', 'note');
    trunc.append(
      makeElement('b', '', '搜索结果已截断'),
      document.createTextNode(`：已扫描最近 ${gitState.historyScannedCount} 条提交达安全上限，更早历史未参与匹配。请尝试更精确关键词或在终端使用 git log。`),
    );
    truncSlot.appendChild(trunc);
  }
}

function renderGitHistoryListBody(container) {
  container.replaceChildren();

  if (gitState.historyStatus === 'loading' && gitState.historyCommits.length === 0) {
    const loading = makeElement('div', 'gx-empty');
    loading.append(
      makeElement('b', '', gitState.historyAppliedQuery ? '正在服务端搜索提交历史…' : '正在加载提交历史…'),
      makeElement('span', '', '仅读取当前 HEAD 提交记录，不执行写操作。'),
    );
    container.appendChild(loading);
    return;
  }

  if (gitState.historyStatus === 'error' && gitState.historyCommits.length === 0) {
    const err = makeElement('div', 'gx-empty gx-empty-bad');
    err.setAttribute('role', 'alert');
    err.append(
      makeElement('b', '', '无法加载提交历史'),
      makeElement('span', '', gitState.historyError || '请点击顶栏「刷新」重试。'),
    );
    container.appendChild(err);
    return;
  }

  if (gitState.historyCommits.length === 0) {
    const empty = makeElement('div', 'gx-empty');
    if (gitState.historyAppliedQuery) {
      empty.append(
        makeElement('b', '', '没有匹配的提交'),
        makeElement('span', '', `关键词「${gitState.historyAppliedQuery}」未命中任何提交说明、作者或 hash 前缀。`),
      );
    } else {
      empty.append(
        makeElement('b', '', '尚无提交记录'),
        makeElement('span', '', '当前工作区范围内没有可显示的提交历史。'),
      );
    }
    container.appendChild(empty);
    return;
  }

  const listbox = makeElement('div', 'gx-clist');
  listbox.setAttribute('role', 'listbox');
  listbox.setAttribute('aria-label', '历史提交');

  for (const commit of gitState.historyCommits) {
    const isSelected = commit.hash === gitState.historySelectedHash;
    const row = makeElement('div', `gx-crow gx-crow-B${isSelected ? ' is-sel' : ''}`);
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(isSelected));
    row.tabIndex = 0;
    row.dataset.gitCommitHash = commit.hash;

    row.appendChild(makeElement('code', 'gx-hash', commit.shortHash || commit.hash.slice(0, 7)));

    const subjEl = makeElement('span', 'gx-subj', commit.subject || '（无提交说明）');
    subjEl.title = commit.subject || '';
    row.appendChild(subjEl);

    const refsWrap = makeElement('span', 'gx-refs');
    if (commit.isMerge) {
      const mergeTag = makeElement('span', 'gx-tag gx-tag-merge', 'Merge');
      mergeTag.title = '合并提交（详情变更相对第一父提交）';
      refsWrap.appendChild(mergeTag);
    }
    const { visible, overflowCount, overflowTooltip } = sliceCommitRefs(commit.refs, 2);
    for (const ref of visible) {
      const kind = ref.kind || 'branch';
      const label = kind === 'tag' ? `🏷 ${ref.name}` : ref.name;
      const badge = makeElement('span', `gx-ref gx-ref-${kind}`, label);
      badge.title = ref.name;
      refsWrap.appendChild(badge);
    }
    if (overflowCount > 0) {
      const moreRef = makeElement('span', 'gx-ref gx-ref-more', `+${overflowCount}`);
      moreRef.title = overflowTooltip;
      refsWrap.appendChild(moreRef);
    }
    row.appendChild(refsWrap);

    const authEl = makeElement('span', 'gx-auth', commit.authorName || '');
    authEl.title = commit.authorEmail ? `${commit.authorName} <${commit.authorEmail}>` : (commit.authorName || '');
    row.appendChild(authEl);

    const timeEl = makeElement('time', 'gx-time', formatGitRelativeTime(commit.authoredAt));
    if (commit.authoredIso) timeEl.dateTime = commit.authoredIso;
    timeEl.title = formatGitFullTime(commit.authoredAt);
    row.appendChild(timeEl);

    listbox.appendChild(row);
  }

  const footer = makeElement('div', 'gx-more');
  if (gitState.historyHasMore) {
    const moreBtn = makeElement(
      'button',
      'gx-b gx-act',
      gitState.historyStatus === 'loading-more' ? '正在加载更多…' : `加载更多（再 ${GIT_HISTORY_PAGE_SIZE} 条）`,
    );
    moreBtn.type = 'button';
    moreBtn.dataset.gitAction = 'load-more-commits';
    moreBtn.disabled = gitState.historyStatus === 'loading-more';
    footer.append(
      moreBtn,
      makeElement('span', 'gx-morenote', `已显示 ${gitState.historyCommits.length} 条`),
    );
  } else {
    const suffix = gitState.historyAppliedQuery
      ? (gitState.historySearchTruncated ? `已显示当前扫描范围内全部匹配（共 ${gitState.historyCommits.length} 条）` : `已显示全部匹配提交（共 ${gitState.historyCommits.length} 条）`)
      : `已显示全部提交（共 ${gitState.historyCommits.length} 条）`;
    footer.appendChild(makeElement('span', 'gx-morenote', suffix));
  }

  container.append(listbox, footer);
}

function renderGitHistoryDiffPane(pane) {
  pane.replaceChildren();
  const detail = gitState.historyDetail;
  if (!detail) return;
  const file = detail.files.find((item) => item.path === gitState.historySelectedFile) || null;

  if (!file) {
    const box = makeElement('div', 'gx-ph gx-ph-main');
    box.append(
      makeElement('b', '', '无文件变更'),
      makeElement('span', '', detail.files.length === 0 ? '该提交在当前范围内没有可显示的文件变更。' : '在左侧变更文件清单中选择一个文件查看 Diff。'),
    );
    pane.appendChild(box);
    return;
  }

  const diffData = gitState.historyDiffStatus === 'ready' ? gitState.historyDiffData : null;
  const head = makeElement('div', 'gx-dhead gx-dhead-B');

  const titleWrap = makeElement('div', 'gx-dtitle');
  const scopeBadge = makeElement(
    'span',
    'gx-scopebadge gx-scope-commit',
    detail.isMerge ? '提交变更（相对第一父提交）' : '提交变更',
  );
  const codeKey = file.status === '?' ? 'q' : file.status;
  const codeLabel = GIT_STATUS_CODE_LABELS[file.status] || file.status;
  const statusEl = makeElement('span', `gx-st gx-st-${codeKey}`, file.status);
  statusEl.title = codeLabel;
  statusEl.setAttribute('aria-label', codeLabel);

  const { dir, name } = splitGitPath(file.path);
  const pathEl = makeElement('span', 'gx-dpath');
  pathEl.title = file.path;
  if (dir) {
    pathEl.appendChild(makeGitDirLabel(dir));
  }
  pathEl.appendChild(makeElement('b', 'gx-dname', name));
  titleWrap.append(scopeBadge, statusEl, pathEl);

  const additions = diffData?.kind === 'diff' ? diffData.additions : file.additions;
  const deletions = diffData?.kind === 'diff' ? diffData.deletions : file.deletions;
  if (!file.isBinary && typeof additions === 'number' && typeof deletions === 'number') {
    const stat = makeElement('span', 'gx-stat');
    stat.append(
      makeElement('b', 'gx-sa', `+${additions}`),
      document.createTextNode(' / '),
      makeElement('b', 'gx-sd', `-${deletions}`),
    );
    titleWrap.appendChild(stat);
  }

  // 历史变更文件严格不提供「打开原文件」动作，仅提供复制相对路径与自动折行。
  const acts = makeElement('div', 'gx-dacts');
  const copyPathBtn = makeElement('button', 'gx-b gx-act gx-sm', '复制路径');
  copyPathBtn.type = 'button';
  copyPathBtn.dataset.gitAction = 'copy-path';
  copyPathBtn.dataset.gitTargetPath = file.path;
  copyPathBtn.title = `复制相对路径：${file.path}`;
  acts.appendChild(copyPathBtn);

  const wrapBtn = makeElement('button', 'gx-b gx-act gx-sm gx-toggle', `${gitState.wrap ? '✓ ' : ''}自动折行`);
  wrapBtn.type = 'button';
  wrapBtn.dataset.gitAction = 'toggle-wrap';
  wrapBtn.setAttribute('aria-pressed', String(gitState.wrap));
  wrapBtn.title = '自动折行（仅当前会话有效，不落盘）';
  acts.appendChild(wrapBtn);

  head.append(titleWrap, acts);
  pane.appendChild(head);

  const displayOldPath = file.oldPath || diffData?.oldPath || null;
  if (displayOldPath) {
    const renameBar = makeElement('div', 'gx-renamebar');
    renameBar.append(
      document.createTextNode('重命名：'),
      makeElement('code', '', displayOldPath),
      document.createTextNode(' → '),
      makeElement('code', '', file.path),
    );
    pane.appendChild(renameBar);
  }

  const scroller = makeElement('div', `gx-diffscroll${gitState.wrap ? ' is-wrap' : ''}`);
  scroller.tabIndex = 0;
  scroller.dataset.gitScroll = 'diff';
  scroller.setAttribute('aria-label', `${file.path} 提交变更 Diff 预览`);

  if (gitState.historyDiffStatus === 'loading') {
    const loading = makeElement('div', 'gx-ph gx-ph-main');
    loading.append(
      makeElement('b', '', '正在加载提交文件 Diff…'),
      makeElement('span', '', file.path),
    );
    scroller.appendChild(loading);
  } else if (gitState.historyDiffStatus === 'error') {
    const err = makeElement('div', 'gx-empty gx-empty-bad');
    err.setAttribute('role', 'alert');
    err.append(
      makeElement('b', '', '无法加载提交文件 Diff'),
      makeElement('span', '', gitState.historyDiffError || '请稍后重试或点击顶栏「刷新」。'),
    );
    scroller.appendChild(err);
  } else if (diffData) {
    renderGitDiffBodyContent(scroller, diffData);
  } else {
    const idle = makeElement('div', 'gx-ph gx-ph-main');
    idle.append(makeElement('b', '', '正在准备预览…'));
    scroller.appendChild(idle);
  }

  pane.appendChild(scroller);
}

function renderGitHistoryDetailPane(pane) {
  pane.replaceChildren();
  if (!gitState.historySelectedHash) {
    const promptAction = currentGitHistoryPromptAction();
    const empty = makeElement('div', 'gx-ph gx-ph-main');
    empty.append(
      makeElement('b', '', '选择一条提交查看详情'),
      makeElement('span', '', promptAction?.disabledReason || '在上方提交列表中点选任意提交，自动展开变更文件与 Diff 预览。'),
    );
    pane.appendChild(empty);
    return;
  }

  if (gitState.historyDetailStatus === 'loading' && !gitState.historyDetail) {
    const loading = makeElement('div', 'gx-ph gx-ph-main');
    loading.append(
      makeElement('b', '', '正在加载提交详情…'),
      makeElement('span', '', gitState.historySelectedHash.slice(0, 7)),
    );
    pane.appendChild(loading);
    const promptControl = buildGitHistoryPromptControl(currentGitHistoryPromptAction());
    if (promptControl) pane.appendChild(promptControl);
    return;
  }

  if (gitState.historyDetailStatus === 'error' && !gitState.historyDetail) {
    const err = makeElement('div', 'gx-empty gx-empty-bad');
    err.setAttribute('role', 'alert');
    err.append(
      makeElement('b', '', '无法加载提交详情'),
      makeElement('span', '', gitState.historyDetailError || '请重新选择提交或点击顶栏「刷新」。'),
    );
    pane.appendChild(err);
    const promptControl = buildGitHistoryPromptControl(currentGitHistoryPromptAction());
    if (promptControl) pane.appendChild(promptControl);
    return;
  }

  const detail = gitState.historyDetail;
  if (!detail) return;

  const fullTime = formatGitFullTime(detail.authoredAt);
  const relTime = formatGitRelativeTime(detail.authoredAt);

  // 紧凑单行摘要条
  const strip = makeElement('div', 'gx-csum gx-csum-B');
  const hashBtn = makeElement('button', 'gx-b gx-chash', detail.shortHash || detail.hash.slice(0, 7));
  hashBtn.type = 'button';
  hashBtn.dataset.gitAction = 'copy-commit-short-hash';
  hashBtn.dataset.gitCommitHash = detail.hash;
  hashBtn.title = '复制 7 位短 hash';

  const subjEl = makeElement('span', 'gx-csubj', detail.subject || '（无提交说明）');
  subjEl.title = detail.subject || '';

  const metaEl = makeElement('span', 'gx-cmeta', `${detail.authorName || ''} · ${relTime}`);
  metaEl.title = fullTime;

  strip.append(hashBtn, subjEl, metaEl);
  if (detail.isMerge) {
    strip.appendChild(makeElement('span', 'gx-tag gx-tag-merge', 'Merge'));
  }

  const copySummaryBtn = makeElement('button', 'gx-b gx-act gx-sm', '复制摘要');
  copySummaryBtn.type = 'button';
  copySummaryBtn.dataset.gitAction = 'copy-commit-summary';
  copySummaryBtn.title = '复制提交摘要（短 hash + 标题 + 作者与时间）';

  const toggleMetaBtn = makeElement('button', 'gx-b gx-act gx-sm', gitState.metaOpen ? '收起详情 ▴' : '展开详情 ▾');
  toggleMetaBtn.type = 'button';
  toggleMetaBtn.dataset.gitAction = 'toggle-commit-meta';
  toggleMetaBtn.setAttribute('aria-expanded', String(gitState.metaOpen));

  strip.append(copySummaryBtn, toggleMetaBtn);
  const promptControl = buildGitHistoryPromptControl(currentGitHistoryPromptAction());
  if (promptControl) strip.appendChild(promptControl);
  pane.appendChild(strip);

  // 可展开限高 34% 内滚元信息小面板
  if (gitState.metaOpen) {
    const metaPanel = makeElement('div', 'gx-cmetapanel');
    const dl = makeElement('dl', '');

    const ddHash = makeElement('dd', '');
    const copyFullBtn = makeElement('button', 'gx-b gx-act gx-sm', '复制完整 hash');
    copyFullBtn.type = 'button';
    copyFullBtn.dataset.gitAction = 'copy-commit-full-hash';
    copyFullBtn.dataset.gitCommitHash = detail.hash;
    ddHash.append(makeElement('code', '', detail.hash), document.createTextNode(' '), copyFullBtn);

    const ddAuthor = makeElement(
      'dd',
      '',
      detail.authorEmail ? `${detail.authorName} <${detail.authorEmail}>` : (detail.authorName || ''),
    );
    const ddTime = makeElement('dd', '', fullTime);

    const ddParents = makeElement('dd', '');
    if (Array.isArray(detail.parents) && detail.parents.length > 0) {
      detail.parents.forEach((parentHash, idx) => {
        if (idx > 0) ddParents.appendChild(document.createTextNode(' '));
        const code = makeElement('code', '', parentHash.slice(0, 7));
        code.title = parentHash;
        ddParents.appendChild(code);
      });
      if (detail.isMerge) {
        ddParents.appendChild(document.createTextNode('（下方变更相对第一父提交）'));
      }
    } else {
      ddParents.textContent = '（初始提交，无父提交）';
    }

    const ddBody = makeElement('dd', '');
    ddBody.appendChild(makeElement('pre', '', detail.body || detail.subject || ''));

    dl.append(
      makeElement('dt', '', '完整 hash'), ddHash,
      makeElement('dt', '', '作者'), ddAuthor,
      makeElement('dt', '', '提交时间'), ddTime,
      makeElement('dt', '', '父提交'), ddParents,
      makeElement('dt', '', '说明'), ddBody,
    );
    metaPanel.appendChild(dl);
    pane.appendChild(metaPanel);
  }

  if (!isNarrowCanvas()) {
    const linkSlot = makeElement('div', 'gx-link-slot');
    linkSlot.dataset.gitLinkSlot = 'true';
    fillGitLinkLauncherSlot(linkSlot);
    pane.appendChild(linkSlot);
  }

  // 底部左右分栏：变更文件清单 ↔ 单栏 Unified Diff
  const splitWrap = makeElement('div', 'gx-csplit gx-d-csplit');
  const filesCol = makeElement('div', 'gx-cfiles');
  filesCol.dataset.gitScroll = 'history-files';

  if (detail.filesTruncated) {
    const trunc = makeElement(
      'p',
      'gx-trunc',
      `该提交共变更 ${detail.totalFileCount} 个文件，已按上限显示前 ${detail.files.length} 个。`,
    );
    trunc.setAttribute('role', 'note');
    filesCol.appendChild(trunc);
  }

  if (detail.files.length === 0) {
    const noFiles = makeElement('div', 'gx-empty');
    noFiles.append(
      makeElement('b', '', '该提交没有文件变更'),
      makeElement('span', '', '空提交或当前子目录范围内无文件改动。'),
    );
    filesCol.appendChild(noFiles);
  } else {
    const filesList = makeElement('div', 'gx-cfiles-list');
    filesList.setAttribute('role', 'listbox');
    filesList.setAttribute('aria-label', '提交变更文件');

    for (const file of detail.files) {
      const isSelected = file.path === gitState.historySelectedFile;
      const row = makeElement('div', `gx-row gx-row-B${isSelected ? ' is-sel' : ''}`);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(isSelected));
      row.tabIndex = 0;
      row.dataset.gitCommitFile = file.path;

      const codeKey = file.status === '?' ? 'q' : file.status;
      const codeLabel = GIT_STATUS_CODE_LABELS[file.status] || file.status;
      const badge = makeElement('span', `gx-st gx-st-${codeKey}`, file.status);
      badge.title = codeLabel;
      badge.setAttribute('aria-label', codeLabel);
      row.appendChild(badge);

      const textWrap = makeElement('span', 'gx-rowtxt');
      const { dir, name } = splitGitPath(file.path);
      const line1 = makeElement('span', 'gx-l1');
      const nameEl = makeElement('span', 'gx-nm', name);
      nameEl.title = file.path;
      line1.appendChild(nameEl);
      if (dir) {
        const dirEl = makeGitDirLabel(dir);
        dirEl.title = file.path;
        line1.appendChild(dirEl);
      }
      textWrap.appendChild(line1);
      if (file.oldPath) {
        const orig = makeGitOldPathLabel(file.oldPath);
        orig.title = `${file.oldPath} → ${file.path}`;
        textWrap.appendChild(orig);
      }
      row.appendChild(textWrap);

      const fstat = makeElement('span', 'gx-fstat');
      if (file.isBinary) {
        fstat.appendChild(makeElement('span', 'gx-fstat-bin', '二进制'));
      } else {
        fstat.append(
          makeElement('b', 'gx-sa', `+${file.additions ?? 0}`),
          makeElement('b', 'gx-sd', `-${file.deletions ?? 0}`),
        );
      }
      row.appendChild(fstat);
      filesList.appendChild(row);
    }
    filesCol.appendChild(filesList);
  }

  const splitter = createGitSplitter('hf', 'v', '调整变更文件与 Diff 预览宽度');
  const diffCol = makeElement('div', 'gx-cdiff');
  diffCol.dataset.gitSlot = 'history-diff-pane';
  renderGitHistoryDiffPane(diffCol);

  splitWrap.append(filesCol, splitter, diffCol);
  pane.appendChild(splitWrap);
}

function buildGitHistoryPane(data) {
  if (data.repoState === 'unborn') {
    const empty = makeElement('div', 'gx-ph gx-ph-main');
    empty.dataset.gitSlot = 'history-pane';
    empty.append(
      makeElement('b', '', '尚无提交历史'),
      makeElement('span', '', '当前仓库尚未创建首次提交。'),
    );
    return empty;
  }

  const hist = makeElement('div', 'gx-hist gx-b-hist gx-d-hist');
  hist.dataset.gitSlot = 'history-pane';

  const top = makeElement('div', 'gx-htop gx-b-htop gx-d-htop');
  const filterWrap = makeElement('div', 'gx-filter');
  const searchInput = makeElement('input', '');
  searchInput.type = 'search';
  searchInput.value = gitState.historyQuery;
  searchInput.autocomplete = 'off';
  searchInput.spellcheck = false;
  searchInput.placeholder = '过滤提交：说明 / 作者 / hash 前缀（服务端，约 300ms 防抖）';
  searchInput.setAttribute('aria-label', '过滤历史提交');
  searchInput.dataset.gitHistorySearch = 'true';

  const clearBtn = makeElement('button', 'gx-b gx-clear', '清空');
  clearBtn.type = 'button';
  clearBtn.dataset.gitAction = 'clear-history-query';
  clearBtn.hidden = !gitState.historyQuery;

  const busyEl = makeElement('span', 'gx-busy', '查询中…');
  busyEl.dataset.gitHistoryBusy = 'true';
  busyEl.hidden = gitState.historyStatus !== 'loading';

  filterWrap.append(searchInput, clearBtn, busyEl);
  top.appendChild(filterWrap);

  const truncSlot = makeElement('div', '');
  truncSlot.dataset.gitHistoryTrunc = 'true';
  top.appendChild(truncSlot);
  if (gitState.historySearchTruncated) {
    const trunc = makeElement('p', 'gx-trunc');
    trunc.setAttribute('role', 'note');
    trunc.append(
      makeElement('b', '', '搜索结果已截断'),
      document.createTextNode(`：已扫描最近 ${gitState.historyScannedCount} 条提交达安全上限，更早历史未参与匹配。请尝试更精确关键词或在终端使用 git log。`),
    );
    truncSlot.appendChild(trunc);
  }

  const listScroller = makeElement('div', 'gx-pscroll');
  listScroller.dataset.gitScroll = 'history-list';
  const listSlot = makeElement('div', '');
  listSlot.dataset.gitHistoryList = 'true';
  renderGitHistoryListBody(listSlot);
  listScroller.appendChild(listSlot);
  top.appendChild(listScroller);

  const hSplitter = createGitSplitter('h', 'h', '调整提交列表与提交详情高度');
  const bottom = makeElement('div', 'gx-hbot');
  bottom.dataset.gitSlot = 'history-detail';
  bottom.tabIndex = -1;
  renderGitHistoryDetailPane(bottom);

  hist.append(top, hSplitter, bottom);
  return hist;
}

async function loadGitCommitFileDiff(hash, file, { force = false } = {}) {
  if (!hash || !file || isNarrowCanvas()) return;
  const expectedRoot = snapshot?.root;
  if (!expectedRoot) return;

  const targetKey = gitCommitDiffTargetKey(gitState.worktreeId, hash, file);
  if (!force && gitState.historyDiffTargetKey === targetKey && gitState.historyDiffStatus === 'ready') {
    const diffPane = gitView.querySelector('[data-git-slot="history-diff-pane"]');
    if (diffPane) renderGitHistoryDiffPane(diffPane);
    return;
  }

  if (gitCommitDiffAbortController) {
    gitCommitDiffAbortController.abort();
    gitCommitDiffAbortController = null;
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  gitCommitDiffAbortController = controller;
  const generation = beginGitRequest(gitState, 'commitDiff');

  gitState.historyDiffStatus = 'loading';
  gitState.historyDiffData = null;
  gitState.historyDiffError = null;
  gitState.historyDiffTargetKey = targetKey;
  gitState.scroll.diffTop = 0;
  const loadingPane = gitView.querySelector('[data-git-slot="history-diff-pane"]');
  if (loadingPane) renderGitHistoryDiffPane(loadingPane);

  try {
    const result = await host.transport.getGitCommitFileDiff(
      {
        ...(gitState.worktreeId ? { worktreeId: gitState.worktreeId } : {}),
        hash,
        path: file.path,
        ...(file.oldPath ? { oldPath: file.oldPath } : {}),
      },
      controller ? { signal: controller.signal } : {},
    );
    if (!isGitRequestCurrent(gitState, 'commitDiff', generation) || snapshot?.root !== expectedRoot) return;

    gitState.historyDiffStatus = 'ready';
    gitState.historyDiffData = result;
    gitState.historyDiffError = null;
    const readyPane = gitView.querySelector('[data-git-slot="history-diff-pane"]');
    if (readyPane) renderGitHistoryDiffPane(readyPane);
  } catch (error) {
    if (error?.name === 'AbortError' || controller?.signal?.aborted) return;
    if (!isGitRequestCurrent(gitState, 'commitDiff', generation) || snapshot?.root !== expectedRoot) return;
    if (error?.status === 409 && error?.code === 'ROOT_CHANGED') return;
    if (handleGitWorktreeUnavailable(error)) return;

    gitState.historyDiffStatus = 'error';
    gitState.historyDiffData = null;
    gitState.historyDiffError = error instanceof Error ? error.message : String(error);
    const errPane = gitView.querySelector('[data-git-slot="history-diff-pane"]');
    if (errPane) renderGitHistoryDiffPane(errPane);
  } finally {
    if (gitCommitDiffAbortController === controller) {
      gitCommitDiffAbortController = null;
    }
  }
}

async function loadGitCommitDetail(hash, { force = false, preserveFilePath = null } = {}) {
  if (!hash || isNarrowCanvas()) return;
  const expectedRoot = snapshot?.root;
  if (!expectedRoot) return;
  const normalizedHash = String(hash).toLowerCase();
  syncGitPromptCommitSelection(normalizedHash);
  if (gitLinkState.source && gitLinkState.source.hash !== normalizedHash) {
    dropGitLinkSourceAndClose('commit-changed', '');
  }

  if (!force && gitState.historyDetailStatus === 'ready' && gitState.historyDetail?.hash === hash) {
    prepareGitCommitLinkSourceForDetail(gitState.historyDetail);
    const detailPane = gitView.querySelector('[data-git-slot="history-detail"]');
    if (detailPane) renderGitHistoryDetailPane(detailPane);
    return;
  }

  if (gitCommitDetailAbortController) {
    gitCommitDetailAbortController.abort();
    gitCommitDetailAbortController = null;
  }
  clearGitHistoryDiffState();

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  gitCommitDetailAbortController = controller;
  const generation = beginGitRequest(gitState, 'commitDetail');

  gitState.historySelectedHash = hash;
  gitState.historyDetailStatus = 'loading';
  gitState.historyDetail = null;
  gitState.historyDetailError = null;
  gitState.historySelectedFile = null;
  gitState.scroll.historyFilesTop = 0;

  const loadingPane = gitView.querySelector('[data-git-slot="history-detail"]');
  if (loadingPane) renderGitHistoryDetailPane(loadingPane);

  try {
    const result = await host.transport.getGitCommitDetail(
      {
        ...(gitState.worktreeId ? { worktreeId: gitState.worktreeId } : {}),
        hash,
      },
      controller ? { signal: controller.signal } : {},
    );
    if (!isGitRequestCurrent(gitState, 'commitDetail', generation) || snapshot?.root !== expectedRoot) return;

    gitState.historyDetailStatus = 'ready';
    gitState.historyDetail = result;
    gitState.historyDetailError = null;

    // 点选提交后默认自动选中并加载首个变更文件的 Diff（刷新时优先保留仍存在的原选中文件）。
    const nextFile = reconcileSelectedCommitFile(result.files, preserveFilePath);
    gitState.historySelectedFile = nextFile ? nextFile.path : null;
    prepareGitCommitLinkSourceForDetail(result);

    const readyPane = gitView.querySelector('[data-git-slot="history-detail"]');
    if (readyPane) renderGitHistoryDetailPane(readyPane);
    if (nextFile) {
      void loadGitCommitFileDiff(result.hash, nextFile, { force: true });
    }
  } catch (error) {
    if (error?.name === 'AbortError' || controller?.signal?.aborted) return;
    if (!isGitRequestCurrent(gitState, 'commitDetail', generation) || snapshot?.root !== expectedRoot) return;
    if (error?.status === 409 && error?.code === 'ROOT_CHANGED') return;
    if (handleGitWorktreeUnavailable(error)) return;

    gitState.historyDetailStatus = 'error';
    gitState.historyDetail = null;
    gitState.historyDetailError = error instanceof Error ? error.message : String(error);
    dropGitLinkSourceAndClose('commit-detail-failed', gitState.historyDetailError);
    const errPane = gitView.querySelector('[data-git-slot="history-detail"]');
    if (errPane) renderGitHistoryDetailPane(errPane);
  } finally {
    if (gitCommitDetailAbortController === controller) {
      gitCommitDetailAbortController = null;
    }
  }
}

async function loadGitCommits({ reset = true, isRefresh = false } = {}) {
  const expectedRoot = snapshot?.root;
  if (!expectedRoot || isNarrowCanvas()) return;
  if (gitState.data?.repoState === 'unborn') {
    gitState.historyStatus = 'ready';
    gitState.historyError = null;
    gitState.historyCommits = [];
    gitState.historyHasMore = false;
    gitState.historySearchTruncated = false;
    gitState.historyScannedCount = 0;
    gitState.historySelectedHash = null;
    clearGitHistoryDetailState();
    dropGitLinkSourceAndClose('history-empty', '');
    return;
  }

  if (gitCommitsAbortController) {
    gitCommitsAbortController.abort();
    gitCommitsAbortController = null;
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  gitCommitsAbortController = controller;
  const generation = beginGitRequest(gitState, 'commits');

  const query = gitState.historyQuery.trim();
  const skip = reset ? 0 : gitState.historyCommits.length;
  const previousHash = reset ? gitState.historySelectedHash : null;
  const previousFile = reset ? gitState.historySelectedFile : null;

  gitState.historyStatus = reset ? 'loading' : 'loading-more';
  gitState.historyError = null;
  gitState.historyAppliedQuery = query;
  if (reset) {
    gitState.historySearchTruncated = false;
    gitState.historyScannedCount = 0;
  }

  renderGitHistorySearchStatus();
  const listSlot = gitView.querySelector('[data-git-history-list]');
  if (listSlot) renderGitHistoryListBody(listSlot);

  try {
    const result = await host.transport.listGitCommits(
      {
        ...(gitState.worktreeId ? { worktreeId: gitState.worktreeId } : {}),
        limit: GIT_HISTORY_PAGE_SIZE,
        skip,
        ...(query ? { query } : {}),
      },
      controller ? { signal: controller.signal } : {},
    );
    if (!isGitRequestCurrent(gitState, 'commits', generation) || snapshot?.root !== expectedRoot) return;

    const incoming = Array.isArray(result.commits) ? result.commits : [];
    if (reset) {
      gitState.historyCommits = incoming;
    } else {
      const seen = new Set(gitState.historyCommits.map((item) => item.hash));
      for (const item of incoming) {
        if (!seen.has(item.hash)) {
          gitState.historyCommits.push(item);
          seen.add(item.hash);
        }
      }
    }
    gitState.historyHasMore = Boolean(result.hasMore);
    gitState.historySearchTruncated = Boolean(result.searchTruncated);
    gitState.historyScannedCount = Number(result.scannedCount) || 0;
    gitState.historyStatus = 'ready';
    gitState.historyError = null;

    syncGitPromptHistorySnapshot(gitState.historyCommits);
    let retainedCommit = null;
    if (reset) {
      if (previousHash) {
        const reconciled = reconcileSelectedCommit(gitState.historyCommits, previousHash);
        if (reconciled.found) {
          gitState.historySelectedHash = reconciled.commit.hash;
          retainedCommit = reconciled.commit;
        } else {
          gitState.historySelectedHash = null;
          syncGitPromptCommitSelection(null);
          clearGitHistoryDetailState();
          dropGitLinkSourceAndClose('commit-missing', isRefresh ? `原选中提交「${previousHash.slice(0, 7)}」已不在最新提交列表中。` : '');
          if (isRefresh) {
            setNotice(`原选中提交「${previousHash.slice(0, 7)}」已不在最新提交列表中。`);
          }
        }
      } else if (gitState.historyCommits.length === 0) {
        syncGitPromptCommitSelection(null);
        clearGitHistoryDetailState();
        dropGitLinkSourceAndClose('history-empty', '');
      }
    }
    if (gitState.historySelectedHash) {
      syncGitPromptCommitSelection(gitState.historySelectedHash);
    }

    renderGitHistorySearchStatus();
    const readyList = gitView.querySelector('[data-git-history-list]');
    if (readyList) renderGitHistoryListBody(readyList);
    const detailPane = gitView.querySelector('[data-git-slot="history-detail"]');
    if (detailPane && reset && !retainedCommit) {
      renderGitHistoryDetailPane(detailPane);
    }
    if (retainedCommit) {
      void loadGitCommitDetail(retainedCommit.hash, { force: true, preserveFilePath: previousFile });
    }
  } catch (error) {
    if (error?.name === 'AbortError' || controller?.signal?.aborted) return;
    if (!isGitRequestCurrent(gitState, 'commits', generation) || snapshot?.root !== expectedRoot) return;
    if (error?.status === 409 && error?.code === 'ROOT_CHANGED') return;
    if (handleGitWorktreeUnavailable(error)) return;

    gitState.historyStatus = 'error';
    gitState.historyError = error instanceof Error ? error.message : String(error);
    renderGitHistorySearchStatus();
    const errList = gitView.querySelector('[data-git-history-list]');
    if (errList) renderGitHistoryListBody(errList);
    if (isRefresh) setNotice(gitState.historyError, true);
  } finally {
    if (gitCommitsAbortController === controller) {
      gitCommitsAbortController = null;
    }
  }
}

function selectGitCommit(hash) {
  if (!hash) return;
  if (!syncGitPromptCommitSelection(hash)) return;
  gitState.historySelectedHash = hash;
  for (const row of gitView.querySelectorAll('[data-git-commit-hash]')) {
    if (row.tagName === 'BUTTON') continue;
    const active = row.dataset.gitCommitHash === hash;
    row.classList.toggle('is-sel', active);
    row.setAttribute('aria-selected', String(active));
  }
  void loadGitCommitDetail(hash);
}

function selectGitCommitFile(relPath) {
  const detail = gitState.historyDetail;
  if (!detail || !relPath) return;
  const file = detail.files.find((item) => item.path === relPath);
  if (!file) return;
  gitState.historySelectedFile = file.path;
  for (const row of gitView.querySelectorAll('[data-git-commit-file]')) {
    const active = row.dataset.gitCommitFile === file.path;
    row.classList.toggle('is-sel', active);
    row.setAttribute('aria-selected', String(active));
  }
  const diffPane = gitView.querySelector('[data-git-slot="history-diff-pane"]');
  if (diffPane) renderGitHistoryDiffPane(diffPane);
  void loadGitCommitFileDiff(detail.hash, file);
}

// ---- 票据预览 → 关联提交（仅宽栏）：入口状态、独立关联页、提交详情/Diff 与具名返回 ----

function gitLinkTargetOptions(targetQuery) {
  return {
    target: targetQuery.target,
    associationsAvailable: targetQuery.associationsAvailable,
    associationsReason: targetQuery.associationsReason,
  };
}

function ticketLinkSourceFromRecord(record) {
  const source = {
    kind: 'ticket',
    id: record.id,
    relativePath: record.relativePath || '',
    featureName: record.featureName || '',
    ticketNumber: record.ticketNumber ?? null,
    title: record.title || '',
  };
  if (record.ticketType) source.ticketType = record.ticketType;
  if (record.status) source.status = record.status;
  return source;
}

function commitLinkSourceFromDetail(detail) {
  return {
    hash: detail.hash,
    shortHash: detail.shortHash || detail.hash.slice(0, 7),
    subject: detail.subject || '',
    authorName: detail.authorName || '',
    authorEmail: detail.authorEmail || '',
    authoredAt: detail.authoredAt ?? null,
  };
}

function prepareGitTicketLinkSourceForRecord(record) {
  if (!record || record.kind !== 'ticket' || isNarrowCanvas()) return null;
  const targetQuery = getSharedGitTargetQuery(gitSharedContext);
  if (!targetQuery.projectRoot) return null;
  abortGitTicketLinkRequests();
  return prepareGitTicketLinkSource(gitTicketLinkState, {
    source: ticketLinkSourceFromRecord(record),
    ...gitLinkTargetOptions(targetQuery),
    sourceList: buildGitTicketLinkSourceListSnapshot(),
  });
}

function prepareGitCommitLinkSourceForDetail(detail) {
  if (!detail?.hash || isNarrowCanvas()) return null;
  const targetQuery = getSharedGitTargetQuery(gitSharedContext);
  if (!targetQuery.projectRoot) return null;
  abortGitLinkRequests();
  return prepareGitCommitLinkSource(gitLinkState, {
    source: commitLinkSourceFromDetail(detail),
    ...gitLinkTargetOptions(targetQuery),
    sourceList: buildGitLinkSourceListSnapshot(),
  });
}

function syncGitTargetLinkViews() {
  const targetQuery = getSharedGitTargetQuery(gitSharedContext);
  if (!targetQuery.projectRoot) return;
  const options = gitLinkTargetOptions(targetQuery);
  const linkChange = syncGitCommitLinkTarget(gitLinkState, options);
  const ticketChange = syncGitTicketLinkTarget(gitTicketLinkState, options);
  if (linkChange.reset) abortGitLinkRequests();
  if (ticketChange.reset) abortGitTicketLinkRequests();
  if (linkChange.changed) {
    if (linkChange.closedBrowse) {
      hideGitLinkViewDom();
      syncViewVisibility();
      if (primaryView === 'git' && gitState.data) renderGitView();
    } else if (gitLinkState.page === 'browse') {
      renderGitLinkPage();
    } else {
      fillGitLinkLauncherSlot(gitView.querySelector('[data-git-link-slot]'));
    }
  }
  if (ticketChange.changed) {
    if (gitTicketLinkState.page === 'browse') {
      renderGitTicketLinkPage();
      syncViewVisibility();
    } else {
      const slot = preview.querySelector('[data-git-ticket-link-slot]');
      if (slot) fillGitTicketLinkLauncherSlot(slot);
    }
  }
}

function triggerGitTicketLinkLookup() {
  if (isNarrowCanvas()) return;
  const source = gitTicketLinkState.source
    || (selectedPreviewRecord?.kind === 'ticket' ? ticketLinkSourceFromRecord(selectedPreviewRecord) : null);
  if (!source) return;
  void loadGitTicketLinks(source);
}

function triggerGitCommitLinkLookup() {
  if (isNarrowCanvas() || gitState.historyDetailStatus !== 'ready') return;
  const detail = gitState.historyDetail;
  if (!detail?.hash) return;
  void loadGitCommitLinks(detail);
}

function invalidateGitTicketLinkForRefresh() {
  const hadBrowse = gitTicketLinkState.page === 'browse';
  abortGitTicketLinkRequests();
  if (!gitTicketLinkState.source) {
    if (hadBrowse || gitTicketLinkState.detached) dropGitTicketLinkSourceForPreview();
    return;
  }
  if (isNarrowCanvas()) {
    dropGitTicketLinkSourceForPreview();
    return;
  }
  prepareGitTicketLinkSourceForRecord(gitTicketLinkState.source);
  if (hadBrowse) {
    hideGitTicketLinkViewDom();
    syncViewVisibility();
  }
  const slot = preview.querySelector('[data-git-ticket-link-slot]');
  if (slot) fillGitTicketLinkLauncherSlot(slot);
}

function invalidateGitLinkForRefresh() {
  const hadBrowse = gitLinkState.page === 'browse';
  abortGitLinkRequests();
  if (!gitLinkState.source) {
    if (hadBrowse || gitLinkState.detached) dropGitLinkSourceAndClose('refresh', '');
    return;
  }
  if (isNarrowCanvas()) {
    dropGitLinkSourceAndClose('refresh', '');
    return;
  }
  prepareGitCommitLinkSourceForDetail(gitLinkState.source);
  if (hadBrowse) {
    hideGitLinkViewDom();
    syncViewVisibility();
    if (primaryView === 'git' && gitState.data) renderGitView();
  } else {
    fillGitLinkLauncherSlot(gitView.querySelector('[data-git-link-slot]'));
  }
}

function abortGitTicketLinkLookup() {
  if (ticketLinkAbortController) {
    ticketLinkAbortController.abort();
    ticketLinkAbortController = null;
  }
}

function abortGitTicketLinkDetail() {
  if (ticketLinkDetailAbortController) {
    ticketLinkDetailAbortController.abort();
    ticketLinkDetailAbortController = null;
  }
}

function abortGitTicketLinkDiff() {
  if (ticketLinkDiffAbortController) {
    ticketLinkDiffAbortController.abort();
    ticketLinkDiffAbortController = null;
  }
}

function abortGitTicketLinkRequests() {
  abortGitTicketLinkLookup();
  abortGitTicketLinkDetail();
  abortGitTicketLinkDiff();
}

function buildGitTicketLinkTriggerFocus(action, targetHash) {
  return {
    kind: 'ticket-link-trigger',
    ticketId: selectedId,
    action: action || 'browse',
    targetHash: targetHash || null,
  };
}

function restoreGitTicketLinkTriggerFocus(focus) {
  if (focus?.kind && focus.kind !== 'ticket-link-trigger') return false;
  const triggers = [...preview.querySelectorAll('[data-git-ticket-link-trigger]')];
  const wantedHash = focus?.targetHash || null;
  const wantedAction = focus?.action || null;
  const trigger = triggers.find((element) => (
    (!wantedHash || element.dataset.gitTicketLinkTargetHash === wantedHash)
    && (!wantedAction || element.dataset.gitTicketLinkLaunchAction === wantedAction)
  )) || triggers[0] || null;
  if (trigger && !trigger.closest('[hidden]')) {
    trigger.focus({ preventScroll: true });
    return true;
  }
  const slot = preview.querySelector('[data-git-ticket-link-slot]');
  if (slot) {
    slot.focus({ preventScroll: true });
    return true;
  }
  if (previewHeading) {
    previewHeading.focus({ preventScroll: true });
    return true;
  }
  return false;
}

function captureGitTicketLinkScroll() {
  const saved = {};
  if (!ticketLinkView) return saved;
  for (const scroller of ticketLinkView.querySelectorAll('[data-ticket-link-scroll]')) {
    const key = scroller.getAttribute('data-ticket-link-scroll');
    if (key) saved[key] = scroller.scrollTop;
  }
  return saved;
}

function restoreGitTicketLinkScroll(saved) {
  if (!saved || !ticketLinkView) return;
  for (const scroller of ticketLinkView.querySelectorAll('[data-ticket-link-scroll]')) {
    const key = scroller.getAttribute('data-ticket-link-scroll');
    if (key && typeof saved[key] === 'number') scroller.scrollTop = saved[key];
  }
}

function createTicketLinkSplitter(id, orientation, label) {
  const splitter = makeElement('div', `gx-split gx-split-${orientation} ticket-link-splitter`);
  splitter.dataset.gitTicketLinkSplit = id;
  splitter.setAttribute('role', 'separator');
  splitter.tabIndex = 0;
  splitter.setAttribute('aria-orientation', orientation === 'v' ? 'vertical' : 'horizontal');
  splitter.setAttribute('aria-label', label);
  splitter.title = '拖拽调整分栏大小；双击复位；支持方向键微调';
  return splitter;
}

function applyGitTicketLinkSplits(container = ticketLinkView?.querySelector('.ticket-link-gx')) {
  if (!container) return;
  const view = getGitTicketLinkView(gitTicketLinkState);
  if (view.splits.h != null) container.style.setProperty('--gx-dh', `${view.splits.h}%`);
  else container.style.removeProperty('--gx-dh');
  if (view.splits.hf != null) container.style.setProperty('--gx-dhf', `${view.splits.hf}px`);
  else container.style.removeProperty('--gx-dhf');
}

function endTicketLinkSplitterDrag() {
  if (!ticketLinkActiveSplitterDrag) return;
  ticketLinkActiveSplitterDrag.splitter.classList.remove('is-drag');
  document.body.style.userSelect = '';
  document.body.style.cursor = '';
  ticketLinkActiveSplitterDrag = null;
}

function buildGitTicketLinkLauncherElement() {
  const launcher = getGitTicketLinkLauncher(gitTicketLinkState);
  if (!launcher.visible) return null;
  const bar = makeElement('div', 'link-launch gx-linkbar ticket-link-launch');
  bar.dataset.gitTicketLinkLauncher = 'true';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '票据关联提交');
  const status = makeElement('span', 'link-launch-status', launcher.statusText);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  if (launcher.reasons.length) status.title = launcher.reasons.join('；');
  bar.appendChild(status);
  const actions = makeElement('div', 'link-launch-actions');
  if (launcher.canAct) {
    const button = makeElement('button', 'secondary-button link-launch-button', launcher.buttonLabel);
    button.type = 'button';
    button.setAttribute('data-git-ticket-link-trigger', 'true');
    button.dataset.gitTicketLinkLaunchAction = launcher.action;
    if (launcher.targetHash) button.dataset.gitTicketLinkTargetHash = launcher.targetHash;
    button.setAttribute('aria-label', launcher.buttonLabel);
    if (launcher.reasons.length) button.title = launcher.reasons.join('；');
    actions.appendChild(button);
  }
  if (launcher.canLookup) {
    const button = makeElement('button', 'secondary-button link-launch-button', launcher.lookupLabel);
    button.type = 'button';
    button.dataset.gitTicketLinkLookup = 'true';
    button.setAttribute('aria-label', launcher.lookupLabel);
    if (launcher.reasons.length) button.title = launcher.reasons.join('；');
    actions.appendChild(button);
  }
  if (actions.childElementCount > 0) bar.appendChild(actions);
  return bar;
}

function fillGitTicketLinkLauncherSlot(slot) {
  if (!slot) return;
  slot.replaceChildren();
  const element = buildGitTicketLinkLauncherElement();
  if (element) slot.appendChild(element);
  slot.hidden = !element;
}

function refreshGitTicketLinkAfterLookupChange() {
  if (gitTicketLinkState.page === 'browse') {
    renderGitTicketLinkPage();
    syncViewVisibility();
    return;
  }
  const slot = preview.querySelector('[data-git-ticket-link-slot]');
  if (slot) fillGitTicketLinkLauncherSlot(slot);
}

function renderGitTicketLinkDetailPane(pane) {
  pane.replaceChildren();
  const view = getGitTicketLinkView(gitTicketLinkState);
  if (!view.activeCommitHash) {
    const empty = makeElement('div', 'gx-ph gx-ph-main');
    const hasAmbiguous = view.entries.some((entry) => entry.ambiguous);
    if (view.lookup.status === 'loading') {
      empty.append(
        makeElement('b', '', '正在查找关联提交…'),
        makeElement('span', '', '范围覆盖当前项目全部票据与观测工作树 HEAD 可达的项目目录历史。'),
      );
    } else if (view.lookup.status === 'idle') {
      empty.append(
        makeElement('b', '', view.available ? '尚未查找关联提交' : '无法查找关联提交'),
        makeElement('span', '', view.available
          ? '点击上方「重新查找」按当前观测工作树查询，不会自动发起。'
          : (view.unavailableReason || '观测目标不可用，无法查找关联提交。')),
      );
    } else if (hasAmbiguous) {
      empty.append(
        makeElement('b', '', '需手动核对选择提交'),
        makeElement('span', '', '关联结果只有歧义候选或需核对的提交；请在左侧列表点选，系统不会自动替用户选择。'),
      );
    } else {
      empty.append(
        makeElement('b', '', '选择一条关联提交查看详情'),
        makeElement('span', '', '在左侧关联提交列表中点选一条提交，查看提交摘要、项目范围内变更文件与 Diff。'),
      );
    }
    pane.appendChild(empty);
    return;
  }

  const hash = view.activeCommitHash;
  const shortHash = hash.slice(0, 7);
  const detail = view.detail;
  if (detail.status === 'loading' || detail.status === 'idle') {
    const loading = makeElement('div', 'gx-ph gx-ph-main');
    loading.append(
      makeElement('b', '', '正在加载提交详情…'),
      makeElement('span', '', shortHash),
    );
    pane.appendChild(loading);
    return;
  }
  if (detail.status === 'error' || !detail.data) {
    const err = makeElement('div', 'gx-empty gx-empty-bad');
    err.setAttribute('role', 'alert');
    err.append(
      makeElement('b', '', '无法加载该提交'),
      makeElement('span', '', detail.error || '该提交在当前工作树或项目范围内不可解析；不会自动跳转到相近提交。'),
      makeElement('span', '', '可重新点选该提交重试，或使用顶部返回条回到来源票据。'),
    );
    pane.appendChild(err);
    return;
  }

  const data = detail.data;
  const fullTime = formatGitFullTime(data.authoredAt);
  const relTime = formatGitRelativeTime(data.authoredAt);
  const strip = makeElement('div', 'gx-csum gx-csum-B');
  const hashBtn = makeElement('button', 'gx-b gx-chash', shortHash);
  hashBtn.type = 'button';
  hashBtn.dataset.gitTicketLinkAction = 'copy-commit-short-hash';
  hashBtn.dataset.gitTicketCommitHash = data.hash || hash;
  hashBtn.title = '复制 7 位短 hash';
  const subjEl = makeElement('span', 'gx-csubj', data.subject || '（无提交说明）');
  subjEl.title = data.subject || '';
  const metaEl = makeElement('span', 'gx-cmeta', `${data.authorName || ''} · ${relTime}`);
  metaEl.title = fullTime;
  strip.append(hashBtn, subjEl, metaEl);
  if (data.isMerge) strip.appendChild(makeElement('span', 'gx-tag gx-tag-merge', 'Merge'));
  const copySummaryBtn = makeElement('button', 'gx-b gx-act gx-sm', '复制摘要');
  copySummaryBtn.type = 'button';
  copySummaryBtn.dataset.gitTicketLinkAction = 'copy-commit-summary';
  copySummaryBtn.title = '复制提交摘要（短 hash + 标题 + 作者与时间）';
  const toggleMetaBtn = makeElement('button', 'gx-b gx-act gx-sm', view.metaOpen ? '收起详情 ▴' : '展开详情 ▾');
  toggleMetaBtn.type = 'button';
  toggleMetaBtn.dataset.gitTicketLinkAction = 'toggle-commit-meta';
  toggleMetaBtn.setAttribute('aria-expanded', String(view.metaOpen));
  strip.append(copySummaryBtn, toggleMetaBtn);
  pane.appendChild(strip);

  if (view.metaOpen) {
    const metaPanel = makeElement('div', 'gx-cmetapanel');
    const dl = makeElement('dl', '');
    const ddHash = makeElement('dd', '');
    const copyFullBtn = makeElement('button', 'gx-b gx-act gx-sm', '复制完整 hash');
    copyFullBtn.type = 'button';
    copyFullBtn.dataset.gitTicketLinkAction = 'copy-commit-full-hash';
    copyFullBtn.dataset.gitTicketCommitHash = data.hash || hash;
    ddHash.append(makeElement('code', '', data.hash || hash), document.createTextNode(' '), copyFullBtn);
    const ddAuthor = makeElement('dd', '', data.authorEmail ? `${data.authorName} <${data.authorEmail}>` : (data.authorName || ''));
    const ddTime = makeElement('dd', '', fullTime);
    const ddParents = makeElement('dd', '');
    if (Array.isArray(data.parents) && data.parents.length > 0) {
      data.parents.forEach((parentHash, index) => {
        if (index > 0) ddParents.appendChild(document.createTextNode(' '));
        const code = makeElement('code', '', String(parentHash).slice(0, 7));
        code.title = parentHash;
        ddParents.appendChild(code);
      });
      if (data.isMerge) ddParents.appendChild(document.createTextNode('（下方变更相对第一父提交）'));
    } else {
      ddParents.textContent = '（初始提交，无父提交）';
    }
    const ddBody = makeElement('dd', '');
    ddBody.appendChild(makeElement('pre', '', data.body || data.subject || ''));
    dl.append(
      makeElement('dt', '', '完整 hash'), ddHash,
      makeElement('dt', '', '作者'), ddAuthor,
      makeElement('dt', '', '提交时间'), ddTime,
      makeElement('dt', '', '父提交'), ddParents,
      makeElement('dt', '', '说明'), ddBody,
    );
    metaPanel.appendChild(dl);
    pane.appendChild(metaPanel);
  }

  const activeTarget = view.activeTarget;
  if (activeTarget?.ambiguous) {
    const note = makeElement(
      'p',
      'link-badge link-badge-ambig',
      `${activeTarget.ambiguityBadge || '歧义候选'}：${activeTarget.ambiguityNote || '该引用对应多个可能提交，需手动核对选择。'}`,
    );
    pane.appendChild(note);
  }
  if (activeTarget?.hiddenFromSource) {
    const note = makeElement('p', 'link-hidden-note', activeTarget.hiddenNote || '原 Git 历史列表当前设置未包含该提交。');
    note.setAttribute('role', 'note');
    pane.appendChild(note);
  }

  const splitWrap = makeElement('div', 'gx-csplit gx-d-csplit');
  const filesCol = makeElement('div', 'gx-cfiles');
  filesCol.setAttribute('data-ticket-link-scroll', 'files');
  filesCol.tabIndex = 0;
  filesCol.setAttribute('aria-label', '提交变更文件');
  if (data.filesTruncated) {
    const trunc = makeElement(
      'p',
      'gx-trunc',
      `该提交共变更 ${data.totalFileCount} 个文件，已按上限显示前 ${data.files.length} 个。`,
    );
    trunc.setAttribute('role', 'note');
    filesCol.appendChild(trunc);
  }
  if (data.files.length === 0) {
    const noFiles = makeElement('div', 'gx-empty');
    noFiles.append(
      makeElement('b', '', '该提交没有文件变更'),
      makeElement('span', '', '空提交或当前子目录范围内无文件改动。'),
    );
    filesCol.appendChild(noFiles);
  } else {
    const filesList = makeElement('div', 'gx-cfiles-list');
    filesList.setAttribute('role', 'listbox');
    filesList.setAttribute('aria-label', '提交变更文件');
    for (const file of data.files) {
      const isSelected = file.path === view.selectedFile;
      const row = makeElement('div', `gx-row gx-row-B${isSelected ? ' is-sel' : ''}`);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(isSelected));
      row.tabIndex = 0;
      row.dataset.gitTicketFile = file.path;
      row.dataset.gitTicketLinkFile = file.path;
      const codeKey = file.status === '?' ? 'q' : file.status;
      const codeLabel = GIT_STATUS_CODE_LABELS[file.status] || file.status;
      const badge = makeElement('span', `gx-st gx-st-${codeKey}`, file.status);
      badge.title = codeLabel;
      badge.setAttribute('aria-label', codeLabel);
      row.appendChild(badge);
      const textWrap = makeElement('span', 'gx-rowtxt');
      const { dir, name } = splitGitPath(file.path);
      const line1 = makeElement('span', 'gx-l1');
      const nameEl = makeElement('span', 'gx-nm', name);
      nameEl.title = file.path;
      line1.appendChild(nameEl);
      if (dir) {
        const dirEl = makeGitDirLabel(dir);
        dirEl.title = file.path;
        line1.appendChild(dirEl);
      }
      textWrap.appendChild(line1);
      if (file.oldPath) {
        const orig = makeGitOldPathLabel(file.oldPath);
        orig.title = `${file.oldPath} → ${file.path}`;
        textWrap.appendChild(orig);
      }
      row.appendChild(textWrap);
      const fstat = makeElement('span', 'gx-fstat');
      if (file.isBinary) {
        fstat.appendChild(makeElement('span', 'gx-fstat-bin', '二进制'));
      } else {
        fstat.append(
          makeElement('b', 'gx-sa', `+${file.additions ?? 0}`),
          makeElement('b', 'gx-sd', `-${file.deletions ?? 0}`),
        );
      }
      row.appendChild(fstat);
      filesList.appendChild(row);
    }
    filesCol.appendChild(filesList);
  }
  const splitter = createTicketLinkSplitter('hf', 'v', '调整变更文件与 Diff 预览宽度');
  const diffCol = makeElement('div', 'gx-cdiff');
  diffCol.setAttribute('data-git-ticket-link-slot', 'diff');
  renderGitTicketLinkDiffPane(diffCol);
  splitWrap.append(filesCol, splitter, diffCol);
  pane.appendChild(splitWrap);
}

function renderGitTicketLinkDiffPane(pane) {
  pane.replaceChildren();
  const view = getGitTicketLinkView(gitTicketLinkState);
  const detail = view.detail.data;
  if (!detail) return;
  const file = detail.files.find((item) => item.path === view.selectedFile) || null;
  if (!file) {
    const box = makeElement('div', 'gx-ph gx-ph-main');
    box.append(
      makeElement('b', '', '无文件变更'),
      makeElement('span', '', detail.files.length === 0 ? '该提交在当前范围内没有可显示的文件变更。' : '在左侧变更文件清单中选择一个文件查看 Diff。'),
    );
    pane.appendChild(box);
    return;
  }
  const diffData = view.diff.status === 'ready' ? view.diff.data : null;
  const head = makeElement('div', 'gx-dhead gx-dhead-B');
  const titleWrap = makeElement('div', 'gx-dtitle');
  const scopeBadge = makeElement(
    'span',
    'gx-scopebadge gx-scope-commit',
    detail.isMerge ? '提交变更（相对第一父提交）' : '提交变更',
  );
  const codeKey = file.status === '?' ? 'q' : file.status;
  const codeLabel = GIT_STATUS_CODE_LABELS[file.status] || file.status;
  const statusEl = makeElement('span', `gx-st gx-st-${codeKey}`, file.status);
  statusEl.title = codeLabel;
  statusEl.setAttribute('aria-label', codeLabel);
  const { dir, name } = splitGitPath(file.path);
  const pathEl = makeElement('span', 'gx-dpath');
  pathEl.title = file.path;
  if (dir) pathEl.appendChild(makeGitDirLabel(dir));
  pathEl.appendChild(makeElement('b', 'gx-dname', name));
  titleWrap.append(scopeBadge, statusEl, pathEl);
  const additions = diffData?.kind === 'diff' ? diffData.additions : file.additions;
  const deletions = diffData?.kind === 'diff' ? diffData.deletions : file.deletions;
  if (!file.isBinary && typeof additions === 'number' && typeof deletions === 'number') {
    const stat = makeElement('span', 'gx-stat');
    stat.append(
      makeElement('b', 'gx-sa', `+${additions}`),
      document.createTextNode(' / '),
      makeElement('b', 'gx-sd', `-${deletions}`),
    );
    titleWrap.appendChild(stat);
  }
  const acts = makeElement('div', 'gx-dacts');
  const copyPathBtn = makeElement('button', 'gx-b gx-act gx-sm', '复制路径');
  copyPathBtn.type = 'button';
  copyPathBtn.dataset.gitTicketLinkAction = 'copy-path';
  copyPathBtn.dataset.gitTicketTargetPath = file.path;
  copyPathBtn.title = `复制相对路径：${file.path}`;
  acts.appendChild(copyPathBtn);
  const wrapBtn = makeElement('button', 'gx-b gx-act gx-sm gx-toggle', `${view.wrap ? '✓ ' : ''}自动折行`);
  wrapBtn.type = 'button';
  wrapBtn.dataset.gitTicketLinkAction = 'toggle-wrap';
  wrapBtn.setAttribute('aria-pressed', String(view.wrap));
  wrapBtn.title = '自动折行（仅当前会话有效，不落盘）';
  acts.appendChild(wrapBtn);
  head.append(titleWrap, acts);
  pane.appendChild(head);
  const displayOldPath = file.oldPath || diffData?.oldPath || null;
  if (displayOldPath) {
    const renameBar = makeElement('div', 'gx-renamebar');
    renameBar.append(
      document.createTextNode('重命名：'),
      makeElement('code', '', displayOldPath),
      document.createTextNode(' → '),
      makeElement('code', '', file.path),
    );
    pane.appendChild(renameBar);
  }
  const scroller = makeElement('div', `gx-diffscroll${view.wrap ? ' is-wrap' : ''}`);
  scroller.tabIndex = 0;
  scroller.setAttribute('data-ticket-link-scroll', 'diff');
  scroller.setAttribute('aria-label', `${file.path} 提交变更 Diff 预览`);
  if (view.diff.status === 'loading' || view.diff.status === 'idle') {
    const loading = makeElement('div', 'gx-ph gx-ph-main');
    loading.append(
      makeElement('b', '', '正在加载提交文件 Diff…'),
      makeElement('span', '', file.path),
    );
    scroller.appendChild(loading);
  } else if (view.diff.status === 'error') {
    const err = makeElement('div', 'gx-empty gx-empty-bad');
    err.setAttribute('role', 'alert');
    err.append(
      makeElement('b', '', '无法加载提交文件 Diff'),
      makeElement('span', '', view.diff.error || '请重新点选该文件重试，或点击顶部返回条回到来源票据。'),
    );
    scroller.appendChild(err);
  } else if (diffData) {
    renderGitDiffBodyContent(scroller, diffData);
  } else {
    const idle = makeElement('div', 'gx-ph gx-ph-main');
    idle.append(makeElement('b', '', '正在准备预览…'));
    scroller.appendChild(idle);
  }
  pane.appendChild(scroller);
}

function renderGitTicketLinkPage() {
  if (!ticketLinkView) return;
  const view = getGitTicketLinkView(gitTicketLinkState);
  if (!view.visible) {
    hideGitTicketLinkViewDom();
    return;
  }
  ticketLinkView.replaceChildren();
  const page = makeElement('section', 'link-page ticket-link-page');
  page.setAttribute('aria-label', '关联提交浏览');
  const lookupButton = view.canLookup
    ? makeElement('button', 'secondary-button link-launch-button ticket-link-retry', view.lookupLabel)
    : null;
  if (lookupButton) {
    lookupButton.type = 'button';
    lookupButton.dataset.gitTicketLinkLookup = 'true';
    lookupButton.setAttribute('aria-label', view.lookupLabel);
  }
  if (view.returnBar) {
    const bar = makeElement('div', 'link-back');
    const back = makeElement('button', 'secondary-button link-back-button', view.returnBar.label);
    back.type = 'button';
    back.dataset.gitTicketLinkAction = 'leave';
    bar.appendChild(back);
    if (lookupButton) bar.appendChild(lookupButton);
    page.appendChild(bar);
    const sourceMeta = makeElement('div', 'link-source-meta ticket-link-source-meta');
    const sourceText = view.sourcePath ? `${view.sourceLabel} · ${view.sourcePath}` : view.sourceLabel;
    sourceMeta.appendChild(makeElement('span', 'link-source-ticket', `来源票据：${sourceText}`));
    sourceMeta.appendChild(makeElement('span', 'link-source-worktree', `观测工作树：${view.observedWorktreeLabel}`));
    if (!view.sameTarget && view.projectRoot) {
      sourceMeta.appendChild(makeElement('span', 'link-source-project', `当前项目：${view.projectRoot}`));
    }
    page.appendChild(sourceMeta);
  } else if (lookupButton) {
    const bar = makeElement('div', 'link-back');
    bar.appendChild(lookupButton);
    page.appendChild(bar);
  }

  if (view.lookup.status === 'partial' || view.lookup.status === 'failed') {
    const status = makeElement('p', `link-status link-status-${view.lookup.status}`, view.lookup.statusText);
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    page.appendChild(status);
  } else {
    const status = makeElement('span', 'sr-only', view.lookup.statusText);
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    page.appendChild(status);
  }
  if (Array.isArray(view.lookup.reasonDetails) && view.lookup.reasonDetails.length > 0) {
    const reasonList = makeElement('ul', 'link-reason-list ticket-link-reason-list');
    for (const reason of view.lookup.reasonDetails) {
      const text = reason?.message || '查询受限或失败。';
      reasonList.appendChild(makeElement('li', 'link-warn', text));
    }
    page.appendChild(reasonList);
  }

  const unresolvedPanel = buildGitLinkUnresolvedPanel(view.lookup);
  if (unresolvedPanel) page.appendChild(unresolvedPanel);

  const gx = makeElement('div', 'gx gx-v-D ticket-link-gx');
  const main = makeElement('div', 'gx-main');
  const hist = makeElement('div', 'gx-hist gx-b-hist gx-d-hist');
  const top = makeElement('div', 'gx-htop gx-b-htop gx-d-htop');
  const headRow = makeElement('div', 'gx-filter ticket-link-list-head');
  headRow.appendChild(makeElement('strong', '', `关联提交（${view.entries.length}）`));
  headRow.appendChild(makeElement('span', 'link-scope', '确定目标在前（Git 历史从新到旧），歧义候选置后；独立于 Git 历史搜索与筛选'));
  top.appendChild(headRow);
  const listScroller = makeElement('div', 'gx-pscroll ticket-link-list-scroll');
  listScroller.setAttribute('data-ticket-link-scroll', 'list');
  listScroller.tabIndex = 0;
  listScroller.setAttribute('aria-label', '关联提交列表（不受 Git 历史搜索词限制）');
  if (view.entries.length === 0) {
    const empty = makeElement('div', 'gx-empty');
    if (view.lookup.status === 'loading') {
      empty.append(
        makeElement('b', '', '正在查找关联提交…'),
        makeElement('span', '', '范围覆盖当前项目全部票据与观测工作树 HEAD 可达的项目目录历史。'),
      );
    } else if (view.lookup.status === 'idle') {
      empty.append(
        makeElement('b', '', view.available ? '尚未查找关联提交' : '无法查找关联提交'),
        makeElement('span', '', view.available
          ? '点击上方「重新查找」按当前观测工作树查询，不会自动发起。'
          : (view.unavailableReason || '观测目标不可用，无法查找关联提交。')),
      );
    } else if (view.lookup.status === 'failed' || view.lookup.status === 'partial') {
      empty.append(
        makeElement('b', '', '没有可直接展示的关联提交'),
        makeElement('span', '', '请查看上方查找状态与原因；可返回来源票据，不会自动跳转到相近对象。'),
      );
    } else {
      empty.append(
        makeElement('b', '', '未发现关联提交'),
        makeElement('span', '', '已查完当前项目票据与观测工作树 HEAD 可达的项目目录历史。'),
      );
    }
    listScroller.appendChild(empty);
  } else {
    const list = makeElement('div', 'gx-clist');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', '关联提交');
    for (const entry of view.entries) {
      const isSelected = entry.hash === view.activeCommitHash;
      const row = makeElement('div', `gx-crow gx-crow-B ticket-link-row${isSelected ? ' is-sel' : ''}${entry.ambiguous ? ' is-ambiguous' : ''}`);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(isSelected));
      row.tabIndex = 0;
      row.dataset.gitTicketCommit = entry.hash;
      row.dataset.gitTicketLinkCommit = entry.hash;
      row.appendChild(makeElement('code', 'gx-hash', entry.shortHash || entry.hash.slice(0, 7)));
      const subjEl = makeElement('span', 'gx-subj', entry.subject || '（无提交说明）');
      subjEl.title = entry.subject || '';
      row.appendChild(subjEl);
      const refsWrap = makeElement('span', 'gx-refs');
      if (entry.isMerge) {
        const mergeTag = makeElement('span', 'gx-tag gx-tag-merge', 'Merge');
        mergeTag.title = '合并提交（详情变更相对第一父提交）';
        refsWrap.appendChild(mergeTag);
      }
      if (entry.ambiguous) {
        const ambigTag = makeElement('span', 'gx-tag gx-tag-lock', entry.ambiguityBadge || '歧义候选');
        ambigTag.title = entry.ambiguityNote || '该引用对应多个可能提交，需手动核对选择。';
        refsWrap.appendChild(ambigTag);
      }
      if (entry.hiddenFromSource) {
        const hiddenTag = makeElement('span', 'gx-tag gx-tag-plain', '原列表未包含');
        hiddenTag.title = entry.hiddenNote || '原 Git 历史列表当前设置未包含该提交。';
        refsWrap.appendChild(hiddenTag);
      }
      row.appendChild(refsWrap);
      const authEl = makeElement('span', 'gx-auth', entry.authorName || '');
      authEl.title = entry.authorEmail ? `${entry.authorName} <${entry.authorEmail}>` : (entry.authorName || '');
      row.appendChild(authEl);
      const timestamp = Number(entry.committedAt ?? entry.authoredAt ?? 0);
      const timeEl = makeElement('time', 'gx-time', formatGitRelativeTime(timestamp));
      if (entry.authoredIso) timeEl.dateTime = entry.authoredIso;
      timeEl.title = formatGitFullTime(timestamp);
      row.appendChild(timeEl);
      const noteParts = [];
      if (entry.ambiguous) noteParts.push(entry.ambiguityNote || '该引用对应多个可能提交，需手动核对选择。');
      if (entry.hiddenFromSource) noteParts.push(entry.hiddenNote || '原 Git 历史列表当前设置未包含该提交。');
      if (Array.isArray(entry.sources)) {
        const refs = [...new Set(entry.sources.map((source) => source?.reference).filter(Boolean))];
        if (refs.length) noteParts.push(`引用：${refs.join('、')}`);
      }
      if (noteParts.length) {
        const note = makeElement('small', `ticket-link-row-note${entry.hiddenFromSource ? ' is-hidden-note' : ''}`, noteParts.join(' · '));
        if (entry.hiddenFromSource) note.setAttribute('role', 'note');
        row.appendChild(note);
      }
      list.appendChild(row);
    }
    listScroller.appendChild(list);
  }
  top.appendChild(listScroller);
  const hSplitter = createTicketLinkSplitter('h', 'h', '调整关联提交列表与提交详情高度');
  const bottom = makeElement('div', 'gx-hbot ticket-link-detail-slot');
  bottom.setAttribute('data-git-ticket-link-slot', 'detail');
  bottom.tabIndex = -1;
  renderGitTicketLinkDetailPane(bottom);
  hist.append(top, hSplitter, bottom);
  main.appendChild(hist);
  gx.appendChild(main);
  applyGitTicketLinkSplits(gx);
  page.appendChild(gx);
  ticketLinkView.appendChild(page);
}

function refreshGitTicketLinkDetailDom() {
  const detailPane = ticketLinkView?.querySelector('[data-git-ticket-link-slot="detail"]');
  if (detailPane) renderGitTicketLinkDetailPane(detailPane);
}

function refreshGitTicketLinkDiffDom() {
  const diffPane = ticketLinkView?.querySelector('[data-git-ticket-link-slot="diff"]');
  if (diffPane) renderGitTicketLinkDiffPane(diffPane);
}

function updateGitTicketLinkSelectionDom() {
  if (!ticketLinkView) return;
  const view = getGitTicketLinkView(gitTicketLinkState);
  for (const row of ticketLinkView.querySelectorAll('[data-git-ticket-link-commit]')) {
    const active = row.dataset.gitTicketLinkCommit === view.activeCommitHash;
    row.classList.toggle('is-sel', active);
    row.setAttribute('aria-selected', String(active));
  }
  for (const row of ticketLinkView.querySelectorAll('[data-git-ticket-link-file]')) {
    const active = row.dataset.gitTicketLinkFile === view.selectedFile;
    row.classList.toggle('is-sel', active);
    row.setAttribute('aria-selected', String(active));
  }
}

function buildGitTicketLinkSourceListSnapshot() {
  if (!gitState.data) return null;
  const commits = Array.isArray(gitState.historyCommits) ? gitState.historyCommits : [];
  const historyLoaded = gitState.historyStatus === 'ready'
    || gitState.historyStatus === 'loading-more'
    || (gitState.historyStatus === 'loading' && commits.length > 0);
  if (!historyLoaded) return null;
  const visibleHashes = commits
    .map((commit) => (typeof commit?.hash === 'string' ? commit.hash.toLowerCase() : ''))
    .filter(Boolean);
  const settings = [];
  const query = String(gitState.historyAppliedQuery || '').trim();
  if (query) settings.push(`Git 历史搜索「${query}」`);
  if (gitState.historyHasMore) settings.push(`当前仅加载最近 ${commits.length} 条提交`);
  if (!settings.length) settings.push(`Git 历史列表当前已加载的 ${commits.length} 条提交`);
  return { visibleHashes, settingsText: settings.join('；') };
}

async function loadGitTicketLinks(sourceRecord) {
  if (!sourceRecord || sourceRecord.kind !== 'ticket' || isNarrowCanvas()) return;
  const targetQuery = getSharedGitTargetQuery(gitSharedContext);
  if (!targetQuery.projectRoot) return;
  const source = ticketLinkSourceFromRecord(sourceRecord);
  if (!targetQuery.associationsAvailable) {
    if (!gitTicketLinkState.source || gitTicketLinkState.source.id !== source.id) {
      prepareGitTicketLinkSource(gitTicketLinkState, {
        source,
        ...gitLinkTargetOptions(targetQuery),
        sourceList: buildGitTicketLinkSourceListSnapshot(),
      });
    } else {
      syncGitTicketLinkTarget(gitTicketLinkState, gitLinkTargetOptions(targetQuery));
    }
    refreshGitTicketLinkAfterLookupChange();
    return;
  }
  const expectedRoot = targetQuery.projectRoot;
  const expectedTargetGeneration = targetQuery.targetGeneration;
  const worktreeId = targetQuery.worktreeId;
  const started = beginGitTicketLinkLookup(gitTicketLinkState, {
    source,
    ...gitLinkTargetOptions(targetQuery),
    // 查询范围覆盖当前项目全部票据缓存与观测工作树 HEAD 可达历史，不沿用列表筛选/预览范围。
    sourceList: buildGitTicketLinkSourceListSnapshot(),
  });
  if (!started.started) return;
  refreshGitTicketLinkAfterLookupChange();
  abortGitTicketLinkLookup();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  ticketLinkAbortController = controller;
  try {
    const result = await host.transport.getGitTicketLinks(
      {
        id: source.id,
        ...(worktreeId ? { worktreeId } : {}),
      },
      controller ? { signal: controller.signal } : {},
    );
    if (!isSharedGitTargetRequestCurrent(gitSharedContext, { targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot })) return;
    if (controller?.signal?.aborted) return;
    const applied = applyGitTicketLinkLookup(gitTicketLinkState, started.generation, result);
    if (!applied.applied) return;
    refreshGitTicketLinkAfterLookupChange();
    if (applied.detailGeneration) void runGitTicketLinkCommitDetail(applied.activeCommitHash, applied.detailGeneration);
  } catch (error) {
    if (error?.name === 'AbortError' || controller?.signal?.aborted) return;
    if (!isSharedGitTargetRequestCurrent(gitSharedContext, { targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot })) return;
    if (error?.status === 409 && error?.code === 'ROOT_CHANGED') return;
    if (isWorktreeUnavailableError(error)) {
      handleGitWorktreeUnavailable(error);
      return;
    }
    const failure = {
      code: error?.code || 'TICKET_LINK_LOOKUP_FAILED',
      message: error instanceof Error ? error.message : String(error),
    };
    const applied = failGitTicketLinkLookup(gitTicketLinkState, started.generation, failure);
    if (!applied.applied) return;
    refreshGitTicketLinkAfterLookupChange();
  } finally {
    if (ticketLinkAbortController === controller) ticketLinkAbortController = null;
  }
}

function openGitTicketLinkFromLauncher(action, targetHash) {
  if (isNarrowCanvas() || !ticketLinkView) return;
  const focus = buildGitTicketLinkTriggerFocus(action, targetHash);
  const saved = captureGitLinkReturnSnapshot(focus);
  const result = action === 'open'
    ? openGitTicketLinkTarget(gitTicketLinkState, { targetHash, snapshot: saved, focus })
    : openGitTicketLinkBrowse(gitTicketLinkState, { snapshot: saved, focus });
  if (!result.opened) return;
  renderGitTicketLinkPage();
  syncViewVisibility();
  ticketLinkView.querySelector('[data-git-ticket-link-action="leave"]')?.focus({ preventScroll: true });
  if (result.activeCommitHash && result.detailGeneration) void runGitTicketLinkCommitDetail(result.activeCommitHash, result.detailGeneration);
}

function dropGitTicketLinkSourceForPreview() {
  const atRest = gitTicketLinkState.page === 'source' && !gitTicketLinkState.source && gitTicketLinkState.lookup.status === 'idle';
  if (atRest) return;
  abortGitTicketLinkRequests();
  const dropped = dropGitTicketLinkSource(gitTicketLinkState, { reason: 'preview-changed' });
  if (dropped.closedBrowse) {
    hideGitTicketLinkViewDom();
    syncViewVisibility();
  }
  const slot = preview.querySelector('[data-git-ticket-link-slot]');
  if (slot) fillGitTicketLinkLauncherSlot(slot);
}

async function runGitTicketLinkCommitDetail(hash, generation) {
  if (!hash || isNarrowCanvas()) return;
  const targetQuery = getSharedGitTargetQuery(gitSharedContext);
  if (!targetQuery.projectRoot || !targetQuery.associationsAvailable) return;
  const expectedRoot = targetQuery.projectRoot;
  const expectedTargetGeneration = targetQuery.targetGeneration;
  const worktreeId = gitTicketLinkState.worktreeId || targetQuery.worktreeId;
  abortGitTicketLinkDetail();
  abortGitTicketLinkDiff();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  ticketLinkDetailAbortController = controller;
  const savedScroll = captureGitTicketLinkScroll();
  savedScroll.files = 0;
  savedScroll.diff = 0;
  try {
    const result = await host.transport.getGitCommitDetail(
      {
        ...(worktreeId ? { worktreeId } : {}),
        hash,
      },
      controller ? { signal: controller.signal } : {},
    );
    if (!isSharedGitTargetRequestCurrent(gitSharedContext, { targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot })) return;
    if (controller?.signal?.aborted) return;
    const applied = applyGitTicketLinkCommitDetail(gitTicketLinkState, generation, hash, result);
    if (!applied.applied) return;
    refreshGitTicketLinkDetailDom();
    restoreGitTicketLinkScroll(savedScroll);
    if (applied.selectedFile && applied.diffGeneration) void runGitTicketLinkFileDiff(hash, applied.selectedFile, applied.diffGeneration);
  } catch (error) {
    if (error?.name === 'AbortError' || controller?.signal?.aborted) return;
    if (!isSharedGitTargetRequestCurrent(gitSharedContext, { targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot })) return;
    if (error?.status === 409 && error?.code === 'ROOT_CHANGED') return;
    if (isWorktreeUnavailableError(error)) {
      handleGitWorktreeUnavailable(error);
      return;
    }
    const applied = failGitTicketLinkCommitDetail(gitTicketLinkState, generation, hash, error);
    if (!applied.applied) return;
    refreshGitTicketLinkDetailDom();
  } finally {
    if (ticketLinkDetailAbortController === controller) ticketLinkDetailAbortController = null;
  }
}

async function runGitTicketLinkFileDiff(hash, path, generation) {
  if (!hash || !path || isNarrowCanvas()) return;
  const targetQuery = getSharedGitTargetQuery(gitSharedContext);
  if (!targetQuery.projectRoot || !targetQuery.associationsAvailable) return;
  const expectedRoot = targetQuery.projectRoot;
  const expectedTargetGeneration = targetQuery.targetGeneration;
  const worktreeId = gitTicketLinkState.worktreeId || targetQuery.worktreeId;
  const file = getGitTicketLinkView(gitTicketLinkState).detail.data?.files.find((item) => item.path === path) || null;
  abortGitTicketLinkDiff();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  ticketLinkDiffAbortController = controller;
  const savedScroll = captureGitTicketLinkScroll();
  savedScroll.diff = 0;
  try {
    const result = await host.transport.getGitCommitFileDiff(
      {
        ...(worktreeId ? { worktreeId } : {}),
        hash,
        path,
        ...(file && file.oldPath ? { oldPath: file.oldPath } : {}),
      },
      controller ? { signal: controller.signal } : {},
    );
    if (!isSharedGitTargetRequestCurrent(gitSharedContext, { targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot })) return;
    if (controller?.signal?.aborted) return;
    const applied = applyGitTicketLinkFileDiff(gitTicketLinkState, generation, hash, path, result);
    if (!applied.applied) return;
    refreshGitTicketLinkDiffDom();
    restoreGitTicketLinkScroll(savedScroll);
  } catch (error) {
    if (error?.name === 'AbortError' || controller?.signal?.aborted) return;
    if (!isSharedGitTargetRequestCurrent(gitSharedContext, { targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot })) return;
    if (error?.status === 409 && error?.code === 'ROOT_CHANGED') return;
    if (isWorktreeUnavailableError(error)) {
      handleGitWorktreeUnavailable(error);
      return;
    }
    const applied = failGitTicketLinkFileDiff(gitTicketLinkState, generation, hash, path, error);
    if (!applied.applied) return;
    refreshGitTicketLinkDiffDom();
  } finally {
    if (ticketLinkDiffAbortController === controller) ticketLinkDiffAbortController = null;
  }
}

function leaveGitTicketLinkPage() {
  // 只中止关联页内的详情/Diff；若手动刷新触发的同来源查找仍在途，返回后仍可落到来源启动条，避免停在 loading。
  abortGitTicketLinkDetail();
  abortGitTicketLinkDiff();
  const left = leaveGitTicketLinkView(gitTicketLinkState);
  if (!left.left) return;
  hideGitTicketLinkViewDom();
  const restoreNamed = Boolean(left.named && left.restored && left.snapshot);
  syncViewVisibility();
  if (restoreNamed) restoreGitLinkReturnSnapshot(left.snapshot);
  const slot = preview.querySelector('[data-git-ticket-link-slot]');
  if (slot) fillGitTicketLinkLauncherSlot(slot);
  if (restoreNamed) {
    restoreGitTicketLinkTriggerFocus(left.focus);
  } else if (previewHeading) {
    previewHeading.focus({ preventScroll: true });
  }
}

function syncGitSharedViewport() {
  const result = setSharedGitViewportWide(gitSharedContext, !isNarrowCanvas());
  if (result.linkInvalidated) {
    abortGitLinkRequests();
    hideGitLinkViewDom();
  }
  if (result.ticketLinkInvalidated) {
    abortGitTicketLinkRequests();
    hideGitTicketLinkViewDom();
    const slot = preview.querySelector('[data-git-ticket-link-slot]');
    if (slot) slot.remove();
  }
  return result;
}

function hideGitTicketLinkViewDom() {
  if (!ticketLinkView) return;
  ticketLinkView.hidden = true;
  ticketLinkView.replaceChildren();
}

if (ticketLinkView) {
  ticketLinkView.addEventListener('click', (event) => {
    const lookupBtn = event.target.closest('[data-git-ticket-link-lookup]');
    if (lookupBtn && ticketLinkView.contains(lookupBtn)) {
      event.preventDefault();
      if (!lookupBtn.disabled) triggerGitTicketLinkLookup();
      return;
    }
    const actionBtn = event.target.closest('[data-git-ticket-link-action]');
    if (actionBtn && ticketLinkView.contains(actionBtn)) {
      const action = actionBtn.dataset.gitTicketLinkAction;
      if (action === 'leave') {
        event.preventDefault();
        leaveGitTicketLinkPage();
        return;
      }
      if (action === 'copy-path') {
        const targetPath = actionBtn.dataset.gitTicketTargetPath;
        if (targetPath) {
          void writeClipboard(targetPath).then(
            () => setNotice(`已复制路径：${targetPath}`),
            (error) => setNotice(error instanceof Error ? error.message : String(error), true),
          );
        }
        return;
      }
      if (action === 'copy-commit-short-hash') {
        const fullHash = actionBtn.dataset.gitTicketCommitHash || '';
        const shortHash = fullHash.slice(0, 7);
        if (shortHash) {
          void writeClipboard(shortHash).then(
            () => setNotice(`已复制短 hash：${shortHash}`),
            (error) => setNotice(error instanceof Error ? error.message : String(error), true),
          );
        }
        return;
      }
      if (action === 'copy-commit-full-hash') {
        const fullHash = actionBtn.dataset.gitTicketCommitHash || '';
        if (fullHash) {
          void writeClipboard(fullHash).then(
            () => setNotice(`已复制完整 hash：${fullHash}`),
            (error) => setNotice(error instanceof Error ? error.message : String(error), true),
          );
        }
        return;
      }
      if (action === 'copy-commit-summary') {
        const text = buildCommitSummaryCopyText(getGitTicketLinkView(gitTicketLinkState).detail.data);
        if (text) {
          void writeClipboard(text).then(
            () => setNotice('已复制提交摘要。'),
            (error) => setNotice(error instanceof Error ? error.message : String(error), true),
          );
        }
        return;
      }
      if (action === 'toggle-wrap') {
        const changed = toggleGitTicketLinkWrap(gitTicketLinkState).changed;
        if (!changed) return;
        const savedScroll = captureGitTicketLinkScroll();
        const diffPane = ticketLinkView.querySelector('[data-git-ticket-link-slot="diff"]');
        if (diffPane) renderGitTicketLinkDiffPane(diffPane);
        restoreGitTicketLinkScroll(savedScroll);
        ticketLinkView.querySelector('[data-git-ticket-link-action="toggle-wrap"]')?.focus({ preventScroll: true });
        return;
      }
      if (action === 'toggle-commit-meta') {
        const savedScroll = captureGitTicketLinkScroll();
        const changed = toggleGitTicketLinkMeta(gitTicketLinkState).changed;
        if (!changed) return;
        const detailPane = ticketLinkView.querySelector('[data-git-ticket-link-slot="detail"]');
        if (detailPane) renderGitTicketLinkDetailPane(detailPane);
        restoreGitTicketLinkScroll(savedScroll);
        ticketLinkView.querySelector('[data-git-ticket-link-action="toggle-commit-meta"]')?.focus({ preventScroll: true });
        return;
      }
      return;
    }
    const commitRow = event.target.closest('[data-git-ticket-link-commit]');
    if (commitRow && ticketLinkView.contains(commitRow)) {
      const hash = commitRow.dataset.gitTicketLinkCommit;
      if (!hash) return;
      const current = getGitTicketLinkView(gitTicketLinkState);
      const selected = selectGitTicketLinkCommit(gitTicketLinkState, hash, { force: Boolean(current.activeCommitHash === hash && (current.detail.status === 'error' || current.detail.status === 'idle')) });
      if (!selected.accepted) return;
      if (selected.changed) {
        abortGitTicketLinkDetail();
        abortGitTicketLinkDiff();
        updateGitTicketLinkSelectionDom();
        const detailPane = ticketLinkView.querySelector('[data-git-ticket-link-slot="detail"]');
        if (detailPane) renderGitTicketLinkDetailPane(detailPane);
        void runGitTicketLinkCommitDetail(hash, selected.detailGeneration);
      }
      commitRow.focus({ preventScroll: true });
      return;
    }
    const fileRow = event.target.closest('[data-git-ticket-link-file]');
    if (fileRow && ticketLinkView.contains(fileRow)) {
      const path = fileRow.dataset.gitTicketLinkFile;
      const current = getGitTicketLinkView(gitTicketLinkState);
      const hash = current.activeCommitHash;
      if (!path || !hash) return;
      const selectedFile = selectGitTicketLinkFile(gitTicketLinkState, path, { force: Boolean(current.selectedFile === path && (current.diff.status === 'error' || current.diff.status === 'idle')) });
      if (!selectedFile.accepted) return;
      if (selectedFile.changed) {
        abortGitTicketLinkDiff();
        updateGitTicketLinkSelectionDom();
        const diffPane = ticketLinkView.querySelector('[data-git-ticket-link-slot="diff"]');
        if (diffPane) renderGitTicketLinkDiffPane(diffPane);
        void runGitTicketLinkFileDiff(hash, path, selectedFile.diffGeneration);
      }
      fileRow.focus({ preventScroll: true });
    }
  });

  preview.addEventListener('click', (event) => {
    const lookupBtn = event.target.closest('[data-git-ticket-link-lookup]');
    if (lookupBtn && preview.contains(lookupBtn)) {
      event.preventDefault();
      if (!lookupBtn.disabled) triggerGitTicketLinkLookup();
      return;
    }
    const actionBtn = event.target.closest('[data-git-ticket-link-trigger]');
    if (!actionBtn || !preview.contains(actionBtn)) return;
    if (actionBtn.disabled) return;
    event.preventDefault();
    const launchAction = actionBtn.dataset.gitTicketLinkLaunchAction === 'open' ? 'open' : 'browse';
    openGitTicketLinkFromLauncher(launchAction, actionBtn.dataset.gitTicketLinkTargetHash || null);
  });

  ticketLinkView.addEventListener('keydown', (event) => {
    const commitRow = event.target.closest('[data-git-ticket-link-commit]');
    if (commitRow && ticketLinkView.contains(commitRow)) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        commitRow.click();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const rows = [...ticketLinkView.querySelectorAll('[data-git-ticket-link-commit]')];
        const next = rows[rows.indexOf(commitRow) + (event.key === 'ArrowDown' ? 1 : -1)];
        if (next) {
          next.click();
          next.focus();
        }
      }
      return;
    }
    const fileRow = event.target.closest('[data-git-ticket-link-file]');
    if (fileRow && ticketLinkView.contains(fileRow)) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        fileRow.click();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const rows = [...ticketLinkView.querySelectorAll('[data-git-ticket-link-file]')];
        const next = rows[rows.indexOf(fileRow) + (event.key === 'ArrowDown' ? 1 : -1)];
        if (next) {
          next.click();
          next.focus();
        }
      }
      return;
    }
    const splitter = event.target.closest('[data-git-ticket-link-split]');
    if (splitter && ticketLinkView.contains(splitter)) {
      const id = splitter.dataset.gitTicketLinkSplit;
      if (id !== 'h' && id !== 'hf') return;
      const rect = splitter.parentElement?.getBoundingClientRect();
      if (!rect) return;
      if (id === 'hf' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault();
        const current = getGitTicketLinkView(gitTicketLinkState).splits.hf ?? getDefaultGitSplit('hf', rect.width);
        const delta = event.key === 'ArrowRight' ? 24 : -24;
        setGitTicketLinkSplit(gitTicketLinkState, id, clampGitSplit(id, current + delta, rect));
        applyGitTicketLinkSplits(ticketLinkView.querySelector('.ticket-link-gx'));
      } else if (id === 'h' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        const current = getGitTicketLinkView(gitTicketLinkState).splits.h ?? getDefaultGitSplit('h', rect.width);
        const delta = event.key === 'ArrowDown' ? 3 : -3;
        setGitTicketLinkSplit(gitTicketLinkState, id, clampGitSplit(id, current + delta, rect));
        applyGitTicketLinkSplits(ticketLinkView.querySelector('.ticket-link-gx'));
      }
    }
  });

  ticketLinkView.addEventListener('pointerdown', (event) => {
    const splitter = event.target.closest('[data-git-ticket-link-split]');
    if (!splitter || !ticketLinkView.contains(splitter) || event.button !== 0) return;
    const id = splitter.dataset.gitTicketLinkSplit;
    const container = splitter.parentElement;
    if (!container || (id !== 'h' && id !== 'hf')) return;
    ticketLinkActiveSplitterDrag = {
      id,
      splitter,
      rect: container.getBoundingClientRect(),
    };
    splitter.classList.add('is-drag');
    document.body.style.userSelect = 'none';
    document.body.style.cursor = id === 'h' ? 'row-resize' : 'col-resize';
    try {
      splitter.setPointerCapture(event.pointerId);
    } catch {
      // 忽略不支持 pointer capture 的环境。
    }
    event.preventDefault();
  });

  document.addEventListener('pointerup', endTicketLinkSplitterDrag);
  document.addEventListener('pointercancel', endTicketLinkSplitterDrag);

  ticketLinkView.addEventListener('dblclick', (event) => {
    const splitter = event.target.closest('[data-git-ticket-link-split]');
    if (!splitter || !ticketLinkView.contains(splitter)) return;
    const id = splitter.dataset.gitTicketLinkSplit;
    if (id !== 'h' && id !== 'hf') return;
    resetGitTicketLinkSplit(gitTicketLinkState, id);
    applyGitTicketLinkSplits(ticketLinkView.querySelector('.ticket-link-gx'));
    setNotice('已复位分栏比例。');
  });
}

// ---- 提交详情 → 关联票据（仅宽栏）：入口状态、独立关联页、具名返回与作废 ----

function abortGitLinkRequests() {
  if (gitLinkAbortController) {
    gitLinkAbortController.abort();
    gitLinkAbortController = null;
  }
}

function hideGitLinkViewDom() {
  endLinkSplitterDrag();
  if (!gitLinkView) return;
  gitLinkView.hidden = true;
  gitLinkView.replaceChildren();
}

function createGitLinkSplitter(id, orientation, label) {
  const splitter = makeElement('div', `gx-split gx-split-${orientation} link-splitter`);
  splitter.dataset.gitLinkSplit = id;
  splitter.setAttribute('role', 'separator');
  splitter.tabIndex = 0;
  splitter.setAttribute('aria-orientation', orientation === 'v' ? 'vertical' : 'horizontal');
  splitter.setAttribute('aria-label', label);
  splitter.title = '拖拽调整分栏大小；双击复位；支持方向键微调';
  return splitter;
}

function applyGitLinkSplits(container = gitLinkView?.querySelector('.link-browse')) {
  if (!container) return;
  const view = getGitLinkView(gitLinkState);
  if (view.splits?.rail != null) container.style.setProperty('--link-rail-w', `${view.splits.rail}px`);
  else container.style.removeProperty('--link-rail-w');
}

function endLinkSplitterDrag() {
  if (!linkActiveSplitterDrag) return;
  linkActiveSplitterDrag.splitter.classList.remove('is-drag');
  document.body.style.userSelect = '';
  document.body.style.cursor = '';
  linkActiveSplitterDrag = null;
}

function describeTaskListSettingsForLink() {
  const statusLabels = { unfinished: '未完成', finished: '已结束', all: '全部' };
  const parts = [`状态筛选「${statusLabels[cardFilters.status] || cardFilters.status || '全部'}」`];
  if (cardFilters.types?.length) parts.push(`类型筛选 ${cardFilters.types.length} 项`);
  if (cardFilters.labels?.length) parts.push(`标签筛选 ${cardFilters.labels.length} 项`);
  if (cardSearch.text.trim()) parts.push(`检索词「${cardSearch.text.trim()}」`);
  if (collapsedParents.size) parts.push(`折叠分组 ${collapsedParents.size} 个`);
  if (expandedCompletedGroups.size) parts.push(`展开已完成分组 ${expandedCompletedGroups.size} 个`);
  return parts.join('；');
}

function buildGitLinkSourceListSnapshot() {
  let visibleIds = [];
  if (snapshot) {
    const view = listView();
    const isCollapsed = (id) => collapsedParents.has(id);
    visibleIds = [...new Set([
      ...renderedCardIds(view, { isCollapsed }),
      // 「未完成」视图里展开的已完成子票同样是列表当前可见对象，不能误报为被隐藏。
      ...extraCompletedCardIds(view, { expandedCompleted: expandedCompletedGroups, isCollapsed }),
    ])];
  }
  return { visibleIds: [...visibleIds], settingsText: describeTaskListSettingsForLink() };
}

function buildGitLinkTriggerFocus(action, targetId) {
  return {
    kind: 'git-link-trigger',
    commitHash: gitState.historySelectedHash || null,
    action: action || 'browse',
    targetId: targetId || null,
  };
}

function captureGitLinkReturnSnapshot(focus) {
  captureGitScroll();
  return {
    view: primaryView,
    git: {
      worktreeId: gitState.worktreeId,
      worktreeMenuOpen: gitState.worktreeMenuOpen,
      subtab: gitState.subtab,
      filter: gitState.filter,
      wrap: gitState.wrap,
      selectedEntry: gitState.selectedEntry ? { ...gitState.selectedEntry } : null,
      historyStatus: gitState.historyStatus,
      historyError: gitState.historyError,
      historyCommits: gitState.historyCommits,
      historyHasMore: gitState.historyHasMore,
      historySearchTruncated: gitState.historySearchTruncated,
      historyScannedCount: gitState.historyScannedCount,
      historyQuery: gitState.historyQuery,
      historyAppliedQuery: gitState.historyAppliedQuery,
      historySelectedHash: gitState.historySelectedHash,
      historyDetailStatus: gitState.historyDetailStatus,
      historyDetail: gitState.historyDetail,
      historyDetailError: gitState.historyDetailError,
      historySelectedFile: gitState.historySelectedFile,
      historyDiffStatus: gitState.historyDiffStatus,
      historyDiffData: gitState.historyDiffData,
      historyDiffError: gitState.historyDiffError,
      historyDiffTargetKey: gitState.historyDiffTargetKey,
      metaOpen: gitState.metaOpen,
      splits: { ...gitState.splits },
      scroll: { ...gitState.scroll },
      fallbackNotice: gitState.fallbackNotice,
    },
    tasks: {
      selectedId,
      selectedContentHash,
      narrowPreviewOpen,
      cardFilters: {
        status: cardFilters.status,
        types: [...cardFilters.types],
        labels: [...cardFilters.labels],
      },
      cardSort: { ...cardSort },
      cardFilterSections: { ...cardFilterSections },
      cardSearch: { ...cardSearch },
      collapsedParents: [...collapsedParents],
      expandedCompletedGroups: [...expandedCompletedGroups],
      scroll: { list: listScrollTop(), preview: preview.scrollTop, window: window.scrollY },
    },
    windowScrollY: window.scrollY,
    focus: focus || null,
  };
}

function restoreGitLinkReturnSnapshot(saved) {
  const git = saved?.git && typeof saved.git === 'object' ? saved.git : null;
  if (git) {
    if (git.worktreeId !== undefined) gitState.worktreeId = git.worktreeId;
    if (typeof git.subtab === 'string') gitState.subtab = git.subtab;
    if (typeof git.filter === 'string') gitState.filter = git.filter;
    gitState.wrap = Boolean(git.wrap);
    if ('selectedEntry' in git) gitState.selectedEntry = git.selectedEntry ? { ...git.selectedEntry } : null;
    if (typeof git.historyStatus === 'string') gitState.historyStatus = git.historyStatus;
    if ('historyError' in git) gitState.historyError = git.historyError ?? null;
    if (Array.isArray(git.historyCommits)) {
      gitState.historyCommits = git.historyCommits.map((item) => (item && typeof item === 'object' ? { ...item } : item));
    }
    gitState.historyHasMore = Boolean(git.historyHasMore);
    gitState.historySearchTruncated = Boolean(git.historySearchTruncated);
    gitState.historyScannedCount = Number.isFinite(Number(git.historyScannedCount)) ? Number(git.historyScannedCount) : 0;
    if (typeof git.historyQuery === 'string') gitState.historyQuery = git.historyQuery;
    if (typeof git.historyAppliedQuery === 'string') gitState.historyAppliedQuery = git.historyAppliedQuery;
    if ('historySelectedHash' in git) gitState.historySelectedHash = git.historySelectedHash ?? null;
    if (typeof git.historyDetailStatus === 'string') gitState.historyDetailStatus = git.historyDetailStatus;
    if ('historyDetail' in git) gitState.historyDetail = git.historyDetail ?? null;
    if ('historyDetailError' in git) gitState.historyDetailError = git.historyDetailError ?? null;
    if ('historySelectedFile' in git) gitState.historySelectedFile = git.historySelectedFile ?? null;
    if (typeof git.historyDiffStatus === 'string') gitState.historyDiffStatus = git.historyDiffStatus;
    if ('historyDiffData' in git) gitState.historyDiffData = git.historyDiffData ?? null;
    if ('historyDiffError' in git) gitState.historyDiffError = git.historyDiffError ?? null;
    if ('historyDiffTargetKey' in git) gitState.historyDiffTargetKey = git.historyDiffTargetKey ?? null;
    gitState.metaOpen = Boolean(git.metaOpen);
    if (git.splits && typeof git.splits === 'object') gitState.splits = { ...git.splits };
    if (git.scroll && typeof git.scroll === 'object') gitState.scroll = { ...git.scroll };
    if ('fallbackNotice' in git) gitState.fallbackNotice = git.fallbackNotice ?? null;
    if (git.worktreeMenuOpen !== undefined) gitState.worktreeMenuOpen = Boolean(git.worktreeMenuOpen);
  }
  const tasks = saved?.tasks && typeof saved.tasks === 'object' ? saved.tasks : null;
  if (tasks) {
    if ('selectedId' in tasks) selectedId = tasks.selectedId ?? null;
    if ('selectedContentHash' in tasks) selectedContentHash = tasks.selectedContentHash ?? null;
    narrowPreviewOpen = Boolean(tasks.narrowPreviewOpen);
    if (tasks.cardFilters && typeof tasks.cardFilters === 'object') {
      cardFilters = {
        status: tasks.cardFilters.status || 'unfinished',
        types: [...(tasks.cardFilters.types || [])],
        labels: [...(tasks.cardFilters.labels || [])],
      };
    }
    if (tasks.cardSort && typeof tasks.cardSort === 'object') cardSort = { ...tasks.cardSort };
    if (tasks.cardFilterSections && typeof tasks.cardFilterSections === 'object') cardFilterSections = { ...tasks.cardFilterSections };
    if (tasks.cardSearch && typeof tasks.cardSearch === 'object') {
      cardSearch = { text: tasks.cardSearch.text || '', mode: tasks.cardSearch.mode || 'filter' };
    }
    if (Array.isArray(tasks.collapsedParents)) {
      collapsedParents.clear();
      for (const id of tasks.collapsedParents) collapsedParents.add(id);
    }
    if (Array.isArray(tasks.expandedCompletedGroups)) {
      expandedCompletedGroups.clear();
      for (const id of tasks.expandedCompletedGroups) expandedCompletedGroups.add(id);
    }
    if (tasks.scroll && typeof tasks.scroll === 'object') {
      if (typeof tasks.scroll.list === 'number') savedListScrollTop = tasks.scroll.list;
      if (typeof tasks.scroll.window === 'number') savedWindowScrollY = tasks.scroll.window;
      if (typeof tasks.scroll.preview === 'number') preview.scrollTop = tasks.scroll.preview;
    }
  }
  if (primaryView === 'git' && snapshot?.root) {
    renderGitView();
    restoreGitScroll();
    const windowY = typeof saved?.windowScrollY === 'number' ? saved.windowScrollY : (gitState.scroll.windowY || 0);
    window.scrollTo(0, Math.max(0, Number(windowY) || 0));
  } else if (primaryView === 'tasks') {
    updateResponsiveView();
    renderList();
    setListScrollTop(savedListScrollTop);
    if (isNarrowCanvas()) window.scrollTo(0, savedWindowScrollY);
  }
}

function restoreGitLinkTriggerFocus(focus) {
  if (focus?.kind && focus.kind !== 'git-link-trigger') return false;
  const trigger = gitView.querySelector('[data-git-link-trigger]');
  if (trigger && !trigger.closest('[hidden]')) {
    trigger.focus({ preventScroll: true });
    return true;
  }
  const hash = focus?.commitHash || gitState.historySelectedHash;
  const row = hash ? gitView.querySelector(`.gx-crow[data-git-commit-hash="${hash}"]`) : null;
  if (row) {
    row.focus({ preventScroll: true });
    return true;
  }
  const detailSlot = gitView.querySelector('[data-git-slot="history-detail"]');
  if (detailSlot) {
    detailSlot.focus({ preventScroll: true });
    return true;
  }
  return false;
}

function buildGitLinkLauncherElement() {
  const launcher = getGitLinkLauncher(gitLinkState);
  if (!launcher.visible) return null;
  const bar = makeElement('div', 'link-launch gx-linkbar');
  bar.dataset.gitLinkLauncher = 'true';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '提交关联票据');
  const status = makeElement('span', 'link-launch-status', launcher.statusText);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  if (launcher.reasons.length) status.title = launcher.reasons.join('；');
  bar.appendChild(status);
  const actions = makeElement('div', 'link-launch-actions');
  if (launcher.canAct) {
    const button = makeElement('button', 'secondary-button link-launch-button', launcher.buttonLabel);
    button.type = 'button';
    button.dataset.gitAction = launcher.action === 'open' ? 'open-link-target' : 'browse-links';
    button.dataset.gitLinkTrigger = 'true';
    if (launcher.targetId) button.dataset.gitLinkTargetId = launcher.targetId;
    button.setAttribute('aria-label', launcher.buttonLabel);
    if (launcher.reasons.length) button.title = launcher.reasons.join('；');
    actions.appendChild(button);
  }
  if (launcher.canLookup) {
    const button = makeElement('button', 'secondary-button link-launch-button', launcher.lookupLabel);
    button.type = 'button';
    button.dataset.gitAction = 'lookup-commit-links';
    button.dataset.gitLinkTrigger = 'true';
    button.setAttribute('aria-label', launcher.lookupLabel);
    if (launcher.reasons.length) button.title = launcher.reasons.join('；');
    actions.appendChild(button);
  }
  if (actions.childElementCount > 0) bar.appendChild(actions);
  return bar;
}

function fillGitLinkLauncherSlot(slot) {
  if (!slot) return;
  slot.replaceChildren();
  const element = buildGitLinkLauncherElement();
  if (element) slot.appendChild(element);
  slot.hidden = !element;
}

function refreshGitLinkAfterLookupChange() {
  if (gitLinkState.page === 'browse') {
    renderGitLinkPage();
    syncViewVisibility();
    return;
  }
  fillGitLinkLauncherSlot(gitView.querySelector('[data-git-link-slot]'));
}

function buildGitLinkUnresolvedPanel(lookup) {
  if (!Array.isArray(lookup.unresolved) || lookup.unresolved.length === 0) return null;
  const panel = makeElement('details', 'link-panel link-unresolved');
  const head = makeElement('summary', 'link-unresolved-summary');
  head.appendChild(makeElement('b', '', `未解析引用（${lookup.unresolved.length}）`));
  panel.appendChild(head);
  const body = makeElement('div', 'link-unresolved-body');
  for (const item of lookup.unresolved) {
    const row = makeElement('div', 'link-unresolved-item');
    const reference = typeof item?.reference === 'string' && item.reference ? item.reference : '（无引用文本）';
    row.appendChild(makeElement('code', 'link-ref-code', reference));
    const message = item?.reason?.message || '该引用无法解析。';
    const note = makeElement('p', 'link-warn', message);
    note.setAttribute('role', 'note');
    row.appendChild(note);
    if (typeof item?.context === 'string' && item.context.trim()) {
      row.appendChild(makeElement('small', 'link-context', item.context.trim()));
    }
    body.appendChild(row);
  }
  panel.appendChild(body);
  return panel;
}

function renderGitLinkPreviewPane() {
  if (!gitLinkView) return;
  const slot = gitLinkView.querySelector('[data-git-link-slot="preview"]');
  if (!slot) return;
  const view = getGitLinkView(gitLinkState);
  slot.replaceChildren();
  const target = view.activeTarget;
  if (!target) {
    const hint = view.entries.length > 0
      ? '在左侧选择一张关联票据查看只读 Markdown 预览。'
      : '没有可预览的关联票据。';
    slot.appendChild(makeElement('p', 'link-empty', hint));
    return;
  }
  const head = makeElement('div', 'link-preview-head');
  const titleLine = makeElement('div', 'link-preview-title-line');
  titleLine.appendChild(makeElement('h2', 'link-preview-title', target.label || target.title || '票据'));
  if (target.title && target.title !== target.label) {
    titleLine.appendChild(makeElement('span', 'link-preview-subject', target.title));
  }
  head.appendChild(titleLine);
  head.appendChild(makeElement('code', 'link-preview-path', target.relativePath || ''));
  if (target.ambiguous) {
    const badge = makeElement('p', 'link-badge link-badge-ambig', target.ambiguityNote || '歧义候选：该引用对应多个可能票据，需手动核对选择。');
    head.appendChild(badge);
  }
  if (target.hiddenFromSource) {
    const note = makeElement('p', 'link-hidden-note', target.hiddenNote || '原任务列表当前设置未包含该票据。');
    note.setAttribute('role', 'note');
    head.appendChild(note);
  }
  slot.appendChild(head);
  const body = makeElement('div', 'link-preview-body');
  body.tabIndex = 0;
  const preview = view.preview;
  if (preview.status === 'loading' || preview.status === 'idle'
    || preview.ticketId !== view.activeTicketId) {
    body.appendChild(makeElement('p', 'link-empty', '正在只读读取票据…'));
  } else if (preview.status === 'unavailable' || preview.status === 'error') {
    const alert = makeElement('p', 'link-warn', preview.error || '当前票据内容不可读取。');
    alert.setAttribute('role', 'alert');
    body.appendChild(alert);
  } else if (preview.status === 'ready') {
    // 复用任务预览的纯 DOM 安全渲染：正文只写入文本节点，HTML 与脚本不会执行。
    const markdown = makeElement('div', 'markdown-body');
    renderMarkdown(markdown, typeof preview.markdown === 'string' ? preview.markdown : '', null, null);
    body.appendChild(markdown);
  }
  slot.appendChild(body);
}

function renderGitLinkPage() {
  if (!gitLinkView) return;
  const view = getGitLinkView(gitLinkState);
  if (!view.visible) {
    hideGitLinkViewDom();
    return;
  }
  gitLinkView.replaceChildren();
  const page = makeElement('section', 'link-page');
  page.setAttribute('aria-label', '关联票据浏览');
  if (view.returnBar) {
    const bar = makeElement('div', 'link-back');
    const back = makeElement('button', 'secondary-button link-back-button', view.returnBar.label);
    back.type = 'button';
    back.dataset.gitLinkAction = 'leave';
    bar.appendChild(back);
    bar.appendChild(makeElement('span', 'link-back-context', '关联票据 · 来源提交保留在原处'));
    page.appendChild(bar);
  } else if (view.detached) {
    const detachedBar = makeElement('div', 'link-detached');
    detachedBar.setAttribute('role', 'status');
    detachedBar.appendChild(makeElement('p', 'link-warn', view.detached.message));
    const close = makeElement('button', 'secondary-button link-back-button', view.closeLabel || '关闭关联视图');
    close.type = 'button';
    close.dataset.gitLinkAction = 'leave';
    detachedBar.appendChild(close);
    page.appendChild(detachedBar);
  }

  const browse = makeElement('div', 'link-browse');
  const rail = makeElement('aside', 'link-rail');
  rail.setAttribute('aria-label', '来源提交与关联票据');

  const summary = makeElement('section', 'link-panel link-source');
  const head = makeElement('div', 'link-head');
  head.appendChild(makeElement('b', '', '来源提交'));
  if (view.source) {
    const hashEl = makeElement('code', 'link-hash', view.source.shortHash || view.source.hash.slice(0, 7));
    hashEl.title = view.source.hash;
    head.appendChild(hashEl);
  }
  summary.appendChild(head);
  if (view.source) {
    summary.appendChild(makeElement('p', 'link-subject', view.source.subject || '（无提交说明）'));
    const metaParts = [];
    if (view.source.authorName) metaParts.push(view.source.authorName);
    if (Number.isFinite(Number(view.source.authoredAt)) && Number(view.source.authoredAt) > 0) {
      const relative = formatGitRelativeTime(Number(view.source.authoredAt));
      if (relative) metaParts.push(relative);
    }
    if (metaParts.length) summary.appendChild(makeElement('p', 'link-meta', metaParts.join(' · ')));
  }
  const status = makeElement('p', `link-status link-status-${view.lookup.status}`, view.lookup.statusText);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  summary.appendChild(status);
  if (Array.isArray(view.lookup.reasonDetails) && view.lookup.reasonDetails.length > 0) {
    const reasonList = makeElement('ul', 'link-reason-list');
    for (const reason of view.lookup.reasonDetails) {
      const text = reason?.message || '查询受限或失败。';
      reasonList.appendChild(makeElement('li', 'link-warn', text));
    }
    summary.appendChild(reasonList);
  }
  rail.appendChild(summary);

  if (view.entries.length > 0) {
    const listPanel = makeElement('section', 'link-panel link-targets');
    const listHead = makeElement('div', 'link-head');
    listHead.appendChild(makeElement('b', '', `关联票据（${view.entries.length}）`));
    listHead.appendChild(makeElement('span', 'link-scope', '确定目标在前，歧义候选在后'));
    listPanel.appendChild(listHead);
    const list = makeElement('div', 'link-list');
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', '关联票据列表');
    for (const entry of view.entries) {
      const active = entry.id === view.activeTicketId;
      const item = makeElement('button', `link-item${active ? ' is-active' : ''}${entry.ambiguous ? ' is-candidate' : ''}`);
      item.type = 'button';
      item.dataset.gitLinkTicket = entry.id;
      item.setAttribute('role', 'listitem');
      item.setAttribute('aria-pressed', String(active));
      const topLine = makeElement('span', 'link-item-top');
      topLine.appendChild(makeElement('strong', 'link-item-label', entry.label));
      topLine.appendChild(makeElement('span', 'link-item-title', entry.title || '（无标题）'));
      item.appendChild(topLine);
      const badges = makeElement('span', 'link-badges');
      badges.appendChild(makeElement(
        'span',
        `link-badge ${entry.ambiguous ? 'link-badge-ambig' : 'link-badge-definite'}`,
        entry.ambiguous ? '歧义候选' : '确定关联',
      ));
      if (entry.ambiguous) {
        badges.appendChild(makeElement(
          'span',
          'link-badge link-badge-note',
          '需手动核对选择',
        ));
      }
      item.appendChild(badges);
      if (entry.ambiguous) {
        item.appendChild(makeElement('small', 'link-item-note', entry.ambiguityNote || '该引用对应多个可能票据，需手动核对选择。'));
      }
      if (entry.hiddenFromSource) {
        item.appendChild(makeElement('small', 'link-hidden-note', entry.hiddenNote || '原任务列表当前设置未包含该票据。'));
      }
      if (Array.isArray(entry.sources) && entry.sources.length > 0) {
        const refs = [...new Set(entry.sources.map((source) => source?.reference).filter(Boolean))];
        if (refs.length) item.appendChild(makeElement('small', 'link-item-ref', `引用：${refs.join('、')}`));
      }
      list.appendChild(item);
    }
    listPanel.appendChild(list);
    rail.appendChild(listPanel);
  } else if (view.lookup.status === 'loading') {
    const loadingPanel = makeElement('section', 'link-panel');
    loadingPanel.appendChild(makeElement('p', 'link-empty', '正在查找关联票据…'));
    rail.appendChild(loadingPanel);
  } else if (view.detached) {
    if (view.activeTarget) {
      const detachedPanel = makeElement('section', 'link-panel');
      detachedPanel.appendChild(makeElement('p', 'link-scope', `当前票据：${view.activeTarget.label || view.activeTarget.title || ''}`));
      detachedPanel.appendChild(makeElement('p', 'link-empty', '原提交的关联列表已随观测工作树切换作废。'));
      rail.appendChild(detachedPanel);
    }
  }
  const unresolvedPanel = buildGitLinkUnresolvedPanel(view.lookup);
  if (unresolvedPanel) rail.appendChild(unresolvedPanel);

  const previewCol = makeElement('section', 'link-preview');
  previewCol.dataset.gitLinkSlot = 'preview';
  previewCol.setAttribute('aria-label', '票据预览');
  const railSplitter = createGitLinkSplitter('rail', 'v', '调整来源摘要与票据预览宽度');
  browse.append(rail, railSplitter, previewCol);
  applyGitLinkSplits(browse);
  page.appendChild(browse);
  gitLinkView.appendChild(page);
  renderGitLinkPreviewPane();
}

function updateGitLinkSelectionDom() {
  if (!gitLinkView) return;
  const view = getGitLinkView(gitLinkState);
  for (const item of gitLinkView.querySelectorAll('[data-git-link-ticket]')) {
    const active = item.dataset.gitLinkTicket === view.activeTicketId;
    item.classList.toggle('is-active', active);
    item.setAttribute('aria-pressed', String(active));
  }
  renderGitLinkPreviewPane();
}

async function runGitLinkTicketPreview(ticketId, generation) {
  const expectedRoot = snapshot?.root;
  if (!expectedRoot) return;
  try {
    const result = await host.transport.readObject(ticketId);
    if (snapshot?.root !== expectedRoot) return;
    const applied = applyGitLinkTicketPreview(gitLinkState, generation, ticketId, result);
    if (!applied.applied) return;
    if (gitLinkState.page === 'browse') renderGitLinkPreviewPane();
  } catch (error) {
    if (snapshot?.root !== expectedRoot) return;
    const applied = failGitLinkTicketPreview(gitLinkState, generation, ticketId, error);
    if (!applied.applied) return;
    if (gitLinkState.page === 'browse') renderGitLinkPreviewPane();
  }
}

async function loadGitCommitLinks(detail) {
  if (!detail?.hash || isNarrowCanvas()) return;
  const targetQuery = getSharedGitTargetQuery(gitSharedContext);
  if (!targetQuery.projectRoot) return;
  if (!targetQuery.associationsAvailable) {
    if (!gitLinkState.source || gitLinkState.source.hash !== detail.hash.toLowerCase()) {
      prepareGitCommitLinkSourceForDetail(detail);
    } else {
      syncGitCommitLinkTarget(gitLinkState, gitLinkTargetOptions(targetQuery));
    }
    refreshGitLinkAfterLookupChange();
    return;
  }
  const expectedRoot = targetQuery.projectRoot;
  const expectedTargetGeneration = targetQuery.targetGeneration;
  const worktreeId = targetQuery.worktreeId;
  const started = beginGitCommitLinkLookup(gitLinkState, {
    source: commitLinkSourceFromDetail(detail),
    ...gitLinkTargetOptions(targetQuery),
    sourceList: buildGitLinkSourceListSnapshot(),
  });
  if (!started.started) return;
  refreshGitLinkAfterLookupChange();
  abortGitLinkRequests();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  gitLinkAbortController = controller;
  try {
    const result = await host.transport.getGitCommitLinks(
      {
        hash: detail.hash,
        ...(worktreeId ? { worktreeId } : {}),
      },
      controller ? { signal: controller.signal } : {},
    );
    if (!isSharedGitTargetRequestCurrent(gitSharedContext, { targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot })) return;
    if (controller?.signal?.aborted) return;
    const applied = applyGitCommitLinkLookup(gitLinkState, started.generation, result);
    if (!applied.applied) return;
    refreshGitLinkAfterLookupChange();
  } catch (error) {
    if (error?.name === 'AbortError' || controller?.signal?.aborted) return;
    if (!isSharedGitTargetRequestCurrent(gitSharedContext, { targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot })) return;
    if (error?.status === 409 && error?.code === 'ROOT_CHANGED') return;
    if (isWorktreeUnavailableError(error)) {
      handleGitWorktreeUnavailable(error);
      return;
    }
    const failure = {
      code: error?.code || 'LINK_LOOKUP_FAILED',
      message: error instanceof Error ? error.message : String(error),
    };
    const applied = failGitCommitLinkLookup(gitLinkState, started.generation, failure);
    if (!applied.applied) return;
    refreshGitLinkAfterLookupChange();
  } finally {
    if (gitLinkAbortController === controller) gitLinkAbortController = null;
  }
}

function openGitLinkFromLauncher(action, targetId) {
  if (isNarrowCanvas() || !gitLinkView) return;
  const focus = buildGitLinkTriggerFocus(action, targetId);
  const saved = captureGitLinkReturnSnapshot(focus);
  const result = action === 'open'
    ? openGitLinkTarget(gitLinkState, { targetId, snapshot: saved, focus })
    : openGitLinkBrowse(gitLinkState, { snapshot: saved, focus });
  if (!result.opened) return;
  renderGitLinkPage();
  syncViewVisibility();
  gitLinkView.querySelector('[data-git-link-action="leave"]')?.focus({ preventScroll: true });
  if (result.activeTicketId && result.previewGeneration) {
    void runGitLinkTicketPreview(result.activeTicketId, result.previewGeneration);
  }
}

function dropGitLinkSourceAndClose(reason, message) {
  abortGitLinkRequests();
  const dropped = dropGitLinkSource(gitLinkState, { reason, message });
  if (dropped.dropped) {
    if (dropped.closedBrowse) {
      hideGitLinkViewDom();
      syncViewVisibility();
    }
    fillGitLinkLauncherSlot(gitView.querySelector('[data-git-link-slot]'));
  }
  return dropped;
}

// 共享目标生命周期 worker 切到新观测工作树后的统一呈现：提示词按 targetApplied 清理，
// 关联浏览只作废旧目标结果并保留当前来源，不再自动重查，等待用户手动触发。
function presentSharedGitWorktreeChange(sharedChange) {
  abortGitLinkRequests();
  abortGitTicketLinkRequests();
  const change = sharedChange?.linkChange || {};
  const ticketChange = sharedChange?.ticketChange || {};
  // 票据 → 关联提交：浏览页保留当前票据与具名返回，只清空旧提交/列表并等待页内手动重查；
  // 来源态保留票据预览中的待触发入口。
  if (gitTicketLinkState.page === 'browse') {
    renderGitTicketLinkPage();
    syncViewVisibility();
  } else if (ticketChange.invalidated || sharedChange?.hadTicketSource) {
    const ticketSlot = preview.querySelector('[data-git-ticket-link-slot]');
    if (ticketSlot) fillGitTicketLinkLauncherSlot(ticketSlot);
    syncViewVisibility();
  }
  if (change.closedBrowse) {
    hideGitLinkViewDom();
    syncViewVisibility();
  } else if (gitLinkState.page === 'browse') {
    renderGitLinkPage();
    syncViewVisibility();
  } else {
    fillGitLinkLauncherSlot(gitView.querySelector('[data-git-link-slot]'));
  }
  return change;
}

function leaveGitLinkPage() {
  const left = leaveGitLinkView(gitLinkState);
  if (!left.left) return;
  hideGitLinkViewDom();
  const restoreNamed = Boolean(left.named && left.restored && left.snapshot);
  if (restoreNamed) restoreGitLinkReturnSnapshot(left.snapshot);
  syncViewVisibility();
  if (!restoreNamed && primaryView === 'git' && gitState.data) renderGitView();
  if (restoreNamed) {
    restoreGitLinkTriggerFocus(left.focus);
  } else {
    const gitTab = primaryTabButtons.find((button) => button.dataset.primaryView === 'git');
    (gitTab || gitView).focus?.({ preventScroll: true });
  }
}

function renderGitView() {
  syncGitSharedViewport();
  gitView.replaceChildren();
  const narrow = isNarrowCanvas();
  gitRenderedNarrow = narrow;
  const rootWrap = makeElement('div', `gx gx-v-D ${narrow ? 'is-narrow' : 'is-wide'}`);
  rootWrap.setAttribute('aria-label', 'Git 视图');

  if (gitState.fallbackNotice) {
    const noticeBar = makeElement('div', 'gx-notice');
    noticeBar.setAttribute('role', 'status');
    noticeBar.appendChild(makeElement('span', '', gitState.fallbackNotice));
    const dismiss = makeElement('button', 'gx-b gx-x', '×');
    dismiss.type = 'button';
    dismiss.dataset.gitAction = 'dismiss-fallback';
    dismiss.setAttribute('aria-label', '关闭提示');
    noticeBar.appendChild(dismiss);
    rootWrap.appendChild(noticeBar);
  }

  if (gitState.status === 'loading' && !gitState.data) {
    const loading = makeElement('div', 'gx-empty');
    loading.append(
      makeElement('b', '', '正在只读采集 Git 状态…'),
      makeElement('span', '', '不会执行写操作或后台轮询。'),
    );
    rootWrap.appendChild(loading);
    gitView.appendChild(rootWrap);
    return;
  }

  if (gitState.status === 'error' && !gitState.data) {
    const errBox = makeElement('div', 'gx-empty gx-empty-bad');
    errBox.setAttribute('role', 'alert');
    errBox.append(
      makeElement('b', '', '无法读取 Git 状态'),
      makeElement('span', '', gitState.error || '请点击顶栏「刷新」重试。'),
    );
    rootWrap.appendChild(errBox);
    gitView.appendChild(rootWrap);
    return;
  }

  const data = gitState.data;
  if (!data) {
    gitView.appendChild(rootWrap);
    return;
  }

  if (data.repoState === 'not-a-repo') {
    const card = makeElement('div', 'gx-empty');
    card.append(
      makeElement('b', '', '当前目录不是 Git 仓库'),
      makeElement('span', '', data.message || '未检测到 .git 目录；切换到 Git 仓库后即可只读查看状态与变更。'),
    );
    rootWrap.appendChild(card);
    gitView.appendChild(rootWrap);
    return;
  }

  if (data.repoState === 'git-unavailable') {
    const card = makeElement('div', 'gx-empty gx-empty-bad');
    card.setAttribute('role', 'alert');
    card.append(
      makeElement('b', '', '未检测到可用的 Git'),
      makeElement('span', '', data.message || '请确认本机已安装 git 并已加入 PATH 环境变量。'),
    );
    rootWrap.appendChild(card);
    gitView.appendChild(rootWrap);
    return;
  }

  if (data.repoState === 'git-error') {
    const card = makeElement('div', 'gx-empty gx-empty-bad');
    card.setAttribute('role', 'alert');
    card.append(
      makeElement('b', '', data.errorCode === 'DUBIOUS_OWNERSHIP' ? 'Git 仓库安全校验拦截（dubious ownership）' : 'Git 状态采集失败'),
      makeElement('span', '', data.message || '请检查仓库权限或配置；面板不会自动修改 gitconfig。'),
    );
    rootWrap.appendChild(card);
    gitView.appendChild(rootWrap);
    return;
  }

  // ready | unborn | subdir-missing 均显示顶部状态条
  const effectiveSubtab = getEffectiveGitSubtab(gitState.subtab, narrow);
  rootWrap.appendChild(buildGitStatusBar(data, effectiveSubtab));
  if (data.repoState === 'subdir-missing') {
    // 顶部状态栏已承载禁用动作与全局阻断提示，不再追加重复错误块。
    gitView.appendChild(rootWrap);
    return;
  }

  const main = makeElement('div', 'gx-main');
  if (effectiveSubtab === 'history') {
    main.appendChild(buildGitHistoryPane(data));
  } else {
    const listWrap = makeElement('div', narrow ? 'gx-b-pbody' : 'gx-pcol gx-b-left');

    if (!data.isClean) {
      const filterWrap = makeElement('div', 'gx-filter');
      const input = makeElement('input', '');
      input.type = 'search';
      input.value = gitState.filter;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = '过滤未提交文件路径（空格分隔多词）';
      input.setAttribute('aria-label', '过滤未提交文件路径，空格分隔多个词');
      input.dataset.gitFilterInput = 'true';
      const clearBtn = makeElement('button', 'gx-b gx-clear', '清空');
      clearBtn.type = 'button';
      clearBtn.dataset.gitAction = 'clear-filter';
      clearBtn.hidden = !gitState.filter;
      filterWrap.append(input, clearBtn);
      listWrap.appendChild(filterWrap);

      if (data.entriesTruncated) {
        const trunc = makeElement(
          'p',
          'gx-trunc',
          `未提交变更共 ${data.counts.total} 项，已按「合并冲突 → 已暂存 → 未暂存 → 未跟踪」优先级显示前 ${data.counts.shown} 项。`,
        );
        trunc.setAttribute('role', 'note');
        listWrap.appendChild(trunc);
      }

      const scroller = makeElement('div', 'gx-pscroll');
      scroller.dataset.gitScroll = 'list';
      const listbox = makeElement('div', 'gx-listbox');
      listbox.setAttribute('role', 'listbox');
      listbox.setAttribute('aria-label', '未提交变更清单');
      listbox.dataset.gitList = 'true';
      renderGitUncommittedListBody(listbox, data);
      scroller.appendChild(listbox);
      listWrap.appendChild(scroller);
    } else {
      const cleanBox = makeElement('div', 'gx-empty gx-empty-ok');
      cleanBox.append(
        makeElement('b', '', data.repoState === 'unborn' ? '尚无提交，工作区干净' : '工作区干净'),
        makeElement('span', '', data.repoState === 'unborn'
          ? '当前空仓库暂无已暂存或未跟踪改动。'
          : '当前没有未提交的文件变更。'),
      );
      if (data.repoState !== 'unborn' && !narrow) {
        const goHist = makeElement('button', 'gx-b gx-act', '查看历史 →');
        goHist.type = 'button';
        goHist.dataset.gitSubtab = 'history';
        cleanBox.appendChild(goHist);
      }
      listWrap.appendChild(cleanBox);
    }

    if (narrow) {
      const panel = makeElement('section', 'gx-b-panel');
      listWrap.appendChild(makeElement('p', 'gx-hint', GIT_NARROW_HINT_TEXT));
      panel.appendChild(listWrap);
      main.appendChild(panel);
    } else {
      const cols = makeElement('div', 'gx-cols gx-b-cols gx-d-cols');
      const splitter = createGitSplitter('u', 'v', '调整未提交文件清单与 Diff 预览宽度');
      const right = makeElement('div', 'gx-pcol gx-b-right');
      right.dataset.gitSlot = 'diff-pane';
      renderGitDiffPane(right, data);
      cols.append(listWrap, splitter, right);
      main.appendChild(cols);
    }
  }

  applyGitSplits(rootWrap);
  rootWrap.appendChild(main);
  gitView.appendChild(rootWrap);
  restoreGitScroll();
}

// 供 #06 / #08 明细接口与状态查询共用：命中 409 WORKTREE_UNAVAILABLE 时自动回退到当前项目工作树并刷新。
function handleGitWorktreeUnavailable(error) {
  if (!isWorktreeUnavailableError(error)) return false;
  const shouldReload = Boolean(
    gitState.worktreeId
    || (gitState.data?.observedWorktreeId && gitState.data.observedWorktreeId !== gitState.data.currentWorktreeId),
  );
  const fallbackMessage = error instanceof Error && error.message ? error.message : DEFAULT_WORKTREE_FALLBACK_MESSAGE;
  abortInFlightGitRequests();
  applyGitWorktreeFallback(
    gitState,
    fallbackMessage,
  );
  const targetFallback = fallbackSharedGitWorktree(gitSharedContext, fallbackMessage);
  if (targetFallback.changed) {
    clearGitPromptDisplay();
    setNotice(targetFallback.notice?.message || fallbackMessage, false, 'warning');
  }
  if (!shouldReload && gitState.data) {
    const generation = beginGitSnapshotRequest(gitTargetContext);
    applyGitSnapshot(gitTargetContext, generation, {
      status: gitState.data,
      commits: gitState.historyCommits || [],
    });
    syncGitTargetLinkViews();
  }
  presentSharedGitWorktreeChange(targetFallback);
  renderGitView();
  if (shouldReload) {
    void loadGitStatus({ force: true });
  }
  return true;
}

function selectGitWorktree(nextWorktreeId) {
  const target = gitState.data?.worktrees?.find((item) => item.id === nextWorktreeId);
  if (!target || target.prunable || target.available === false) return;
  const activeId = gitState.worktreeId || gitState.data?.observedWorktreeId || null;
  if (target.id === activeId) {
    if (gitState.worktreeMenuOpen) {
      gitState.worktreeMenuOpen = false;
      renderGitView();
    }
    return;
  }
  abortInFlightGitRequests();
  applyGitWorktreeSwitch(gitState, target.id);
  const targetChange = switchSharedGitWorktree(gitSharedContext, target.id);
  if (targetChange.changed) {
    clearGitPromptDisplay();
    setNotice(GIT_TARGET_WORKTREE_CHANGED_MESSAGE, false, 'warning');
  }
  presentSharedGitWorktreeChange(targetChange);
  renderGitView();
  void loadGitStatus({ force: true });
}

async function loadGitStatus({ force = false, isRefresh = false } = {}) {
  const expectedRoot = snapshot?.root;
  if (!expectedRoot) return;
  if (!force && !shouldLoadGitOnEnter(gitState) && gitState.root === expectedRoot) return;

  applySharedGitProjectSnapshot(expectedRoot);
  abortInFlightGitRequests();
  const targetSnapshotGeneration = beginGitSnapshotRequest(gitTargetContext);
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  gitStatusAbortController = controller;
  const generation = beginGitRequest(gitState, 'status');
  const previousSelection = gitState.selectedEntry ? { ...gitState.selectedEntry } : null;
  const previousWorktreeId = gitState.data?.observedWorktreeId ?? null;
  const previousWorktreeRoot = gitState.data?.toplevel ?? null;
  const previousRepoState = gitState.data?.repoState ?? null;

  gitState.root = expectedRoot;
  gitState.status = 'loading';
  gitState.error = null;
  if (!gitState.data) renderGitView();

  try {
    const params = gitState.worktreeId ? { worktreeId: gitState.worktreeId } : {};
    const result = await host.transport.getGitStatus(
      params,
      controller ? { signal: controller.signal } : {},
    );
    if (!isGitRequestCurrent(gitState, 'status', generation) || snapshot?.root !== expectedRoot) return;

    gitState.data = result;
    gitState.status = 'ready';
    gitState.error = null;
    gitState.worktreeId = result.observedWorktreeId || null;
    const observedWorktreeChanged = Boolean(
      result.worktreeFallback
      || (previousWorktreeId && result.observedWorktreeId && previousWorktreeId !== result.observedWorktreeId)
      || (previousWorktreeRoot && result.toplevel && previousWorktreeRoot !== result.toplevel)
      || ((previousRepoState === 'ready' || previousRepoState === 'unborn')
        && result.repoState !== 'ready' && result.repoState !== 'unborn'),
    );
    const targetApplied = applyGitSnapshot(gitTargetContext, targetSnapshotGeneration, {
      status: result,
      commits: gitState.historyCommits || [],
    });
    const fallbackReason = Boolean(result.worktreeFallback || gitState.fallbackNotice);
    let sharedWorktreeChange = null;
    if (targetApplied.applied && observedWorktreeChanged) {
      sharedWorktreeChange = applySharedGitWorktreeChange(gitSharedContext, {
        reason: fallbackReason ? 'worktree-fallback' : 'worktree-changed',
        message: result.worktreeFallback?.message || gitState.fallbackNotice || result.message || '',
      });
    }
    let targetResetSelection = false;
    let gitPromptInvalidationNotice = null;
    if (targetApplied.applied) {
      targetResetSelection = ['worktree-fallback', 'worktree-changed', 'target-unavailable']
        .includes(targetApplied.mode);
      if (targetResetSelection) {
        clearGitPromptDisplay();
      } else if (targetApplied.clearedPromptIds.length) {
        handleGitPromptCleared(targetApplied.clearedPromptIds);
      }
      if (targetApplied.notice?.message
        && (targetResetSelection || targetApplied.clearedPromptIds.length > 0)) {
        gitPromptInvalidationNotice = targetApplied.notice.message;
      }
    }

    if (!result.worktreeFallback && (isRefresh || force)) {
      invalidateGitCaches(gitState);
    }

    let retainedEntry = null;
    if (result.worktreeFallback || targetResetSelection) {
      gitState.worktreeMenuOpen = false;
      gitState.selectedEntry = null;
      gitState.historyStatus = 'idle';
      gitState.historyError = null;
      gitState.historyCommits = [];
      gitState.historyHasMore = false;
      gitState.historySearchTruncated = false;
      gitState.historyScannedCount = 0;
      gitState.historySelectedHash = null;
      gitState.metaOpen = false;
      if (result.worktreeFallback) {
        gitState.fallbackNotice = result.worktreeFallback.message || DEFAULT_WORKTREE_FALLBACK_MESSAGE;
      }
      clearGitDiffState();
      clearGitHistoryDetailState();
    } else if (previousSelection) {
      const reconciled = reconcileSelectedEntry(result.groups, previousSelection);
      if (reconciled.found) {
        gitState.selectedEntry = { group: reconciled.entry.group, path: reconciled.entry.path };
        retainedEntry = reconciled.entry;
      } else {
        gitState.selectedEntry = null;
        clearGitDiffState();
        if (isRefresh && getEffectiveGitSubtab(gitState.subtab, isNarrowCanvas()) === 'uncommitted') {
          setNotice(gitPromptInvalidationNotice
            || `原选中文件「${previousSelection.path}」已不在最新变更列表中。`);
        }
      }
    } else {
      clearGitDiffState();
    }

    syncGitPromptSelection(gitState.selectedEntry);
    syncGitTargetLinkViews();
    if (sharedWorktreeChange) presentSharedGitWorktreeChange(sharedWorktreeChange);
    renderGitView();
    if (gitPromptInvalidationNotice) {
      setNotice(gitPromptInvalidationNotice, false, 'warning');
    }
    if (gitState.subtab === 'history' && !isNarrowCanvas() && (result.repoState === 'ready' || result.repoState === 'unborn')) {
      const hadSelectedCommit = Boolean(gitState.historySelectedHash);
      if (result.worktreeFallback || isRefresh || shouldLoadGitHistory(gitState)) {
        await loadGitCommits({ reset: true, isRefresh });
      }
      if (isRefresh && !hadSelectedCommit && !result.worktreeFallback
        && gitState.historyStatus !== 'error' && !gitPromptInvalidationNotice) {
        setNotice('Git 状态与提交历史已刷新。');
      }
    } else {
      if (retainedEntry && gitState.subtab === 'uncommitted' && !isNarrowCanvas()) {
        void loadGitDiff(retainedEntry, { force: true });
      }
      if (isRefresh && !previousSelection && !result.worktreeFallback && !gitPromptInvalidationNotice) {
        setNotice('Git 状态已刷新。');
      }
    }
  } catch (error) {
    if (error?.name === 'AbortError' || controller?.signal?.aborted) return;
    if (!isGitRequestCurrent(gitState, 'status', generation) || snapshot?.root !== expectedRoot) return;
    if (error?.status === 409 && error?.code === 'ROOT_CHANGED') return;
    if (handleGitWorktreeUnavailable(error)) return;

    gitState.status = 'error';
    gitState.error = error instanceof Error ? error.message : String(error);
    renderGitView();
    if (isRefresh) setNotice(gitState.error, true);
  } finally {
    if (gitStatusAbortController === controller) {
      gitStatusAbortController = null;
    }
  }
}

async function refreshGitView() {
  if (busy) return;
  if (!snapshot?.root) {
    setNotice('请先选择或自动识别当前工作区目录。', true);
    return;
  }
  closeDirectoryMenu(false);
  invalidateGitLinkForRefresh();
  invalidateGitTicketLinkForRefresh();
  refreshButton.classList.add('is-refreshing');
  try {
    await withBusy([refreshButton], async () => {
      await loadGitStatus({ force: true, isRefresh: true });
    });
  } finally {
    refreshButton.classList.remove('is-refreshing');
  }
}

function setPrimaryView(view) {
  if (!PRIMARY_VIEWS.includes(view) || view === primaryView) return;
  if (primaryView === 'tasks') {
    tasksViewScroll = { list: listScrollTop(), preview: preview.scrollTop, window: window.scrollY };
  } else if (primaryView === 'docs') {
    docsState.listScrollTop = docsListScroll.scrollTop;
    docsViewScroll = { preview: docsPreview.scrollTop };
    docsState.windowScrollY = window.scrollY;
  } else if (primaryView === 'git') {
    if (gitState.worktreeMenuOpen) gitState.worktreeMenuOpen = false;
    captureGitScroll();
  } else if (primaryView === 'todos') {
    todosViewScroll = { window: window.scrollY };
  }
  primaryView = view;
  syncViewVisibility();
  if (view === 'tasks') {
    setListScrollTop(tasksViewScroll.list);
    preview.scrollTop = tasksViewScroll.preview;
    if (isNarrowCanvas()) window.scrollTo(0, tasksViewScroll.window);
    syncGitTargetLinkViews();
    if (!isNarrowCanvas() && selectedPreviewRecord?.kind === 'ticket' && selectedPreviewMarkdown !== null
      && !preview.querySelector('[data-git-ticket-link-slot]')) {
      // 窄栏下渲染的票据预览不带入口槽位；回到宽栏并在任务视图重新显示时补齐待触发入口。
      prepareGitTicketLinkSourceForRecord(selectedPreviewRecord);
      renderPreview(selectedPreviewRecord, selectedPreviewMarkdown, { highlight: true });
    }
  } else if (view === 'docs') {
    updateDocsResponsive();
    void loadDocs();
    docsListScroll.scrollTop = docsState.listScrollTop;
    docsPreview.scrollTop = docsViewScroll.preview;
    if (isNarrowCanvas()) window.scrollTo(0, docsState.windowScrollY);
  } else if (view === 'git') {
    if (shouldLoadGitOnEnter(gitState)) {
      void loadGitStatus({ force: gitState.status === 'stale' });
    } else {
      if (gitState.data && gitRenderedNarrow !== isNarrowCanvas()) {
        renderGitView();
        if (!isNarrowCanvas()) {
          if (gitState.subtab === 'uncommitted' && gitState.selectedEntry) {
            const matched = reconcileSelectedEntry(gitState.data.groups, gitState.selectedEntry);
            if (matched.found) void loadGitDiff(matched.entry);
          } else if (gitState.subtab === 'history') {
            if (shouldLoadGitHistory(gitState)) void loadGitCommits({ reset: true });
            else if (gitState.historySelectedHash && gitState.historyDetailStatus === 'idle') {
              void loadGitCommitDetail(gitState.historySelectedHash);
            }
          }
        }
      }
      restoreGitScroll();
    }
  } else if (view === 'todos') {
    renderTodos();
    if (isNarrowCanvas()) window.scrollTo(0, todosViewScroll.window);
    scrollTodoRecoveryErrorIntoView();
    void loadTodos().then(() => {
      if (primaryView === 'todos' && isNarrowCanvas()) window.scrollTo(0, todosViewScroll.window);
      if (primaryView === 'todos') scrollTodoRecoveryErrorIntoView();
    });
  }
}

function returnToDocsList() {
  docsState.narrowPreviewOpen = false;
  updateDocsResponsive();
  const selectedButton = [...docsTree.querySelectorAll('[data-doc-path]')]
    .find((button) => button.dataset.docPath === docsState.selectedPath);
  if (selectedButton) selectedButton.focus({ preventScroll: true });
  else docsTree.focus({ preventScroll: true });
  docsListScroll.scrollTop = docsState.listScrollTop;
  if (isNarrowCanvas()) window.scrollTo(0, docsState.windowScrollY);
}

for (const button of primaryTabButtons) {
  button.addEventListener('click', () => setPrimaryView(button.dataset.primaryView));
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const len = primaryTabButtons.length;
    const next = primaryTabButtons[(primaryTabButtons.indexOf(button) + delta + len) % len];
    setPrimaryView(next.dataset.primaryView);
    next.focus();
  });
}

gitView.addEventListener('click', (event) => {
  const actionBtn = event.target.closest('[data-git-action]');
  if (actionBtn && gitView.contains(actionBtn)) {
    const action = actionBtn.dataset.gitAction;
    if (action === 'copy-git-prompt') {
      event.stopPropagation();
      if (!actionBtn.disabled) {
        void copyGitPromptAction(actionBtn.dataset.gitPromptAction);
      }
      return;
    }
    if (action === 'wt-toggle') {
      event.stopPropagation();
      gitState.worktreeMenuOpen = !gitState.worktreeMenuOpen;
      renderGitView();
      return;
    }
    if (action === 'select-worktree') {
      event.stopPropagation();
      selectGitWorktree(actionBtn.dataset.worktreeId);
      return;
    }
    if (action === 'copy-worktree-path') {
      event.stopPropagation();
      const wt = gitState.data?.worktrees?.find((item) => item.id === actionBtn.dataset.worktreeId);
      if (wt?.path) {
        void writeClipboard(wt.path).then(
          () => setNotice(`已复制路径：${wt.path}`),
          (error) => setNotice(error instanceof Error ? error.message : String(error), true),
        );
      }
      return;
    }
    if (action === 'copy-branch') {
      event.stopPropagation();
      const text = getGitBranchCopyText(gitState.data);
      if (gitState.worktreeMenuOpen) {
        gitState.worktreeMenuOpen = false;
        renderGitView();
      }
      if (text) {
        void writeClipboard(text).then(
          () => setNotice(`已复制：${text}`),
          (error) => setNotice(error instanceof Error ? error.message : String(error), true),
        );
      }
      return;
    }
    if (action === 'dismiss-fallback') {
      gitState.fallbackNotice = null;
      renderGitView();
      return;
    }
    if (action === 'clear-filter') {
      gitState.filter = '';
      const input = gitView.querySelector('[data-git-filter-input]');
      const listbox = gitView.querySelector('[data-git-list]');
      if (input) {
        input.value = '';
        input.focus();
      }
      actionBtn.hidden = true;
      if (listbox && gitState.data) renderGitUncommittedListBody(listbox, gitState.data);
      return;
    }
    if (action === 'copy-path') {
      const targetPath = actionBtn.dataset.gitTargetPath;
      if (targetPath) {
        void writeClipboard(targetPath).then(
          () => setNotice(`已复制路径：${targetPath}`),
          (error) => setNotice(error instanceof Error ? error.message : String(error), true),
        );
      }
      return;
    }
    if (action === 'open-git-file') {
      const targetPath = actionBtn.dataset.gitTargetPath;
      if (targetPath && !actionBtn.disabled) {
        void openSelectedGitFile(targetPath);
      }
      return;
    }
    if (action === 'toggle-wrap') {
      gitState.wrap = !gitState.wrap;
      const scroller = gitView.querySelector('[data-git-scroll="diff"]');
      if (scroller) scroller.classList.toggle('is-wrap', gitState.wrap);
      actionBtn.setAttribute('aria-pressed', String(gitState.wrap));
      actionBtn.textContent = `${gitState.wrap ? '✓ ' : ''}自动折行`;
      return;
    }
    if (action === 'toggle-mm-side') {
      const targetGroup = actionBtn.dataset.gitTargetGroup;
      const targetPath = actionBtn.dataset.gitTargetPath;
      if (targetGroup && targetPath) {
        selectGitUncommittedEntry(targetGroup, targetPath);
        const matchingRow = [...gitView.querySelectorAll('[data-git-group][data-git-path]')]
          .find((el) => el.dataset.gitGroup === targetGroup && el.dataset.gitPath === targetPath);
        matchingRow?.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    if (action === 'clear-history-query') {
      gitHistorySearchDebounce.cancel();
      gitState.historyQuery = '';
      const input = gitView.querySelector('[data-git-history-search]');
      if (input) {
        input.value = '';
        input.focus();
      }
      actionBtn.hidden = true;
      void loadGitCommits({ reset: true });
      return;
    }
    if (action === 'load-more-commits') {
      if (gitState.historyHasMore && gitState.historyStatus !== 'loading-more') {
        void loadGitCommits({ reset: false });
      }
      return;
    }
    if (action === 'copy-commit-short-hash') {
      const fullHash = actionBtn.dataset.gitCommitHash || gitState.historyDetail?.hash || '';
      const shortHash = fullHash.slice(0, 7);
      if (shortHash) {
        void writeClipboard(shortHash).then(
          () => setNotice(`已复制短 hash：${shortHash}`),
          (error) => setNotice(error instanceof Error ? error.message : String(error), true),
        );
      }
      return;
    }
    if (action === 'copy-commit-full-hash') {
      const fullHash = actionBtn.dataset.gitCommitHash || gitState.historyDetail?.hash || '';
      if (fullHash) {
        void writeClipboard(fullHash).then(
          () => setNotice(`已复制完整 hash：${fullHash}`),
          (error) => setNotice(error instanceof Error ? error.message : String(error), true),
        );
      }
      return;
    }
    if (action === 'copy-commit-summary') {
      const text = buildCommitSummaryCopyText(gitState.historyDetail);
      if (text) {
        void writeClipboard(text).then(
          () => setNotice('已复制提交摘要。'),
          (error) => setNotice(error instanceof Error ? error.message : String(error), true),
        );
      }
      return;
    }
    if (action === 'toggle-commit-meta') {
      captureGitScroll();
      gitState.metaOpen = !gitState.metaOpen;
      const detailPane = gitView.querySelector('[data-git-slot="history-detail"]');
      if (detailPane) renderGitHistoryDetailPane(detailPane);
      restoreGitScroll();
      const toggleBtn = gitView.querySelector('[data-git-action="toggle-commit-meta"]');
      toggleBtn?.focus({ preventScroll: true });
      return;
    }
    if (action === 'lookup-commit-links') {
      event.stopPropagation();
      if (!actionBtn.disabled) triggerGitCommitLinkLookup();
      return;
    }
    if (action === 'open-link-target' || action === 'browse-links') {
      event.stopPropagation();
      if (actionBtn.disabled) return;
      openGitLinkFromLauncher(
        action === 'open-link-target' ? 'open' : 'browse',
        actionBtn.dataset.gitLinkTargetId || null,
      );
      return;
    }
  }

  const subtabBtn = event.target.closest('[data-git-subtab]');
  if (subtabBtn && gitView.contains(subtabBtn)) {
    const nextTab = subtabBtn.dataset.gitSubtab;
    if ((nextTab === 'uncommitted' || nextTab === 'history') && nextTab !== gitState.subtab) {
      captureGitScroll();
      gitState.subtab = nextTab;
      gitState.worktreeMenuOpen = false;
      renderGitView();
      if (nextTab === 'uncommitted' && gitState.selectedEntry && gitState.data && !isNarrowCanvas()) {
        const matched = reconcileSelectedEntry(gitState.data.groups, gitState.selectedEntry);
        if (matched.found) void loadGitDiff(matched.entry);
      } else if (nextTab === 'history' && gitState.data && !isNarrowCanvas()) {
        if (shouldLoadGitHistory(gitState)) {
          void loadGitCommits({ reset: true });
        } else if (gitState.historySelectedHash && gitState.historyDetailStatus === 'idle') {
          void loadGitCommitDetail(gitState.historySelectedHash);
        }
      }
    }
    return;
  }

  const commitRow = event.target.closest('[data-git-commit-hash]');
  if (commitRow && commitRow.tagName !== 'BUTTON' && gitView.contains(commitRow)) {
    selectGitCommit(commitRow.dataset.gitCommitHash);
    return;
  }

  const commitFileRow = event.target.closest('[data-git-commit-file]');
  if (commitFileRow && gitView.contains(commitFileRow)) {
    selectGitCommitFile(commitFileRow.dataset.gitCommitFile);
    return;
  }

  const row = event.target.closest('[data-git-group][data-git-path]');
  if (row && gitView.contains(row)) {
    selectGitUncommittedEntry(row.dataset.gitGroup, row.dataset.gitPath);
  }
});

gitView.addEventListener('pointerdown', (event) => {
  const splitter = event.target.closest('[data-git-split]');
  if (!splitter || !gitView.contains(splitter) || event.button !== 0) return;
  const id = splitter.dataset.gitSplit;
  const container = splitter.parentElement;
  if (!container) return;
  gitActiveSplitterDrag = {
    id,
    splitter,
    rect: container.getBoundingClientRect(),
  };
  splitter.classList.add('is-drag');
  document.body.style.userSelect = 'none';
  document.body.style.cursor = id === 'h' ? 'row-resize' : 'col-resize';
  try {
    splitter.setPointerCapture(event.pointerId);
  } catch {
    // 忽略不支持 pointer capture 的环境。
  }
  event.preventDefault();
});

document.addEventListener('pointermove', (event) => {
  if (gitActiveSplitterDrag) {
    const { id, rect } = gitActiveSplitterDrag;
    if (id === 'u' || id === 'hf') {
      gitState.splits[id] = clampGitSplit(id, event.clientX - rect.left, rect);
    } else if (id === 'h') {
      const pct = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * 100;
      gitState.splits.h = clampGitSplit('h', pct, rect);
    }
    applyGitSplits();
  }
  if (ticketLinkActiveSplitterDrag) {
    const { id, rect } = ticketLinkActiveSplitterDrag;
    const value = id === 'h'
      ? ((event.clientY - rect.top) / Math.max(rect.height, 1)) * 100
      : event.clientX - rect.left;
    if (ticketLinkView) {
      setGitTicketLinkSplit(gitTicketLinkState, id, clampGitSplit(id, value, rect));
      applyGitTicketLinkSplits(ticketLinkView.querySelector('.ticket-link-gx'));
    }
  }
  if (linkActiveSplitterDrag) {
    const { id, rect } = linkActiveSplitterDrag;
    if (gitLinkView && id === 'rail') {
      setGitLinkSplit(gitLinkState, id, clampGitSplit(id, event.clientX - rect.left, rect));
      applyGitLinkSplits(gitLinkView.querySelector('.link-browse'));
    }
  }
});

function endGitSplitterDrag() {
  if (!gitActiveSplitterDrag) return;
  gitActiveSplitterDrag.splitter.classList.remove('is-drag');
  document.body.style.userSelect = '';
  document.body.style.cursor = '';
  gitActiveSplitterDrag = null;
}

document.addEventListener('pointerup', endGitSplitterDrag);
document.addEventListener('pointercancel', endGitSplitterDrag);

gitView.addEventListener('dblclick', (event) => {
  const splitter = event.target.closest('[data-git-split]');
  if (!splitter || !gitView.contains(splitter)) return;
  const id = splitter.dataset.gitSplit;
  if (id === 'u' || id === 'h' || id === 'hf') {
    gitState.splits[id] = null;
    applyGitSplits();
    setNotice('已复位分栏比例。');
  }
});

gitView.addEventListener('input', (event) => {
  const histInput = event.target.closest('[data-git-history-search]');
  if (histInput && gitView.contains(histInput)) {
    gitState.historyQuery = histInput.value;
    const clearBtn = gitView.querySelector('[data-git-action="clear-history-query"]');
    if (clearBtn) clearBtn.hidden = !gitState.historyQuery;
    gitHistorySearchDebounce.schedule();
    return;
  }

  const input = event.target.closest('[data-git-filter-input]');
  if (!input || !gitView.contains(input)) return;
  gitState.filter = input.value;
  const clearBtn = gitView.querySelector('[data-git-action="clear-filter"]');
  if (clearBtn) clearBtn.hidden = !gitState.filter;
  const listbox = gitView.querySelector('[data-git-list]');
  if (listbox && gitState.data) renderGitUncommittedListBody(listbox, gitState.data);
});

gitView.addEventListener('keydown', (event) => {
  const histInput = event.target.closest('[data-git-history-search]');
  if (histInput && gitView.contains(histInput)) {
    if (event.key === 'Escape' && histInput.value) {
      event.preventDefault();
      gitHistorySearchDebounce.cancel();
      histInput.value = '';
      gitState.historyQuery = '';
      const clearBtn = gitView.querySelector('[data-git-action="clear-history-query"]');
      if (clearBtn) clearBtn.hidden = true;
      void loadGitCommits({ reset: true });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      gitHistorySearchDebounce.flush();
    }
    return;
  }

  const splitter = event.target.closest('[data-git-split]');
  if (splitter && gitView.contains(splitter)) {
    const id = splitter.dataset.gitSplit;
    const rect = splitter.parentElement?.getBoundingClientRect();
    if (!rect) return;
    if ((id === 'u' || id === 'hf') && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      const current = gitState.splits[id] ?? getDefaultGitSplit(id, rect.width);
      const delta = event.key === 'ArrowRight' ? 24 : -24;
      gitState.splits[id] = clampGitSplit(id, current + delta, rect);
      applyGitSplits();
      return;
    }
    if (id === 'h' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const current = gitState.splits.h ?? getDefaultGitSplit('h', rect.width);
      const delta = event.key === 'ArrowDown' ? 3 : -3;
      gitState.splits.h = clampGitSplit('h', current + delta, rect);
      applyGitSplits();
      return;
    }
    return;
  }

  const commitRow = event.target.closest('.gx-crow[data-git-commit-hash]');
  if (commitRow && gitView.contains(commitRow)) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      commitRow.click();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const rows = [...gitView.querySelectorAll('.gx-crow[data-git-commit-hash]')];
      const next = rows[rows.indexOf(commitRow) + (event.key === 'ArrowDown' ? 1 : -1)];
      if (next) {
        next.click();
        next.focus();
      }
    }
    return;
  }

  const commitFileRow = event.target.closest('[data-git-commit-file]');
  if (commitFileRow && gitView.contains(commitFileRow)) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      commitFileRow.click();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const rows = [...gitView.querySelectorAll('[data-git-commit-file]')];
      const next = rows[rows.indexOf(commitFileRow) + (event.key === 'ArrowDown' ? 1 : -1)];
      if (next) {
        next.click();
        next.focus();
      }
    }
    return;
  }

  const row = event.target.closest('[data-git-group][data-git-path]');
  if (!row || !gitView.contains(row)) return;
  if (event.target !== row && event.target.closest('button')) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    row.click();
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const rows = [...gitView.querySelectorAll('[data-git-group][data-git-path]')];
    const next = rows[rows.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) {
      next.click();
      next.focus();
    }
  }
});

if (gitLinkView) {
  gitLinkView.addEventListener('click', (event) => {
    const actionBtn = event.target.closest('[data-git-link-action]');
    if (actionBtn && gitLinkView.contains(actionBtn)) {
      if (actionBtn.dataset.gitLinkAction === 'leave') {
        event.preventDefault();
        leaveGitLinkPage();
      }
      return;
    }
    const ticketBtn = event.target.closest('[data-git-link-ticket]');
    if (!ticketBtn || !gitLinkView.contains(ticketBtn)) return;
    const ticketId = ticketBtn.dataset.gitLinkTicket;
    if (!ticketId) return;
    const selected = selectGitLinkTicket(gitLinkState, ticketId);
    if (!selected.accepted) return;
    if (selected.changed) {
      updateGitLinkSelectionDom();
      void runGitLinkTicketPreview(ticketId, selected.previewGeneration);
    }
    ticketBtn.focus({ preventScroll: true });
  });

  gitLinkView.addEventListener('keydown', (event) => {
    const splitter = event.target.closest('[data-git-link-split]');
    if (!splitter || !gitLinkView.contains(splitter)) return;
    const id = splitter.dataset.gitLinkSplit;
    if (id !== 'rail' || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    const rect = splitter.parentElement?.getBoundingClientRect();
    if (!rect) return;
    event.preventDefault();
    const current = getGitLinkView(gitLinkState).splits?.rail ?? getDefaultGitSplit('rail', rect.width);
    const delta = event.key === 'ArrowRight' ? 24 : -24;
    setGitLinkSplit(gitLinkState, id, clampGitSplit(id, current + delta, rect));
    applyGitLinkSplits(gitLinkView.querySelector('.link-browse'));
  });

  gitLinkView.addEventListener('pointerdown', (event) => {
    const splitter = event.target.closest('[data-git-link-split]');
    if (!splitter || !gitLinkView.contains(splitter) || event.button !== 0) return;
    const id = splitter.dataset.gitLinkSplit;
    const container = splitter.parentElement;
    if (!container || id !== 'rail') return;
    linkActiveSplitterDrag = {
      id,
      splitter,
      rect: container.getBoundingClientRect(),
    };
    splitter.classList.add('is-drag');
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    try {
      splitter.setPointerCapture(event.pointerId);
    } catch {
      // 忽略不支持 pointer capture 的环境。
    }
    event.preventDefault();
  });

  document.addEventListener('pointerup', endLinkSplitterDrag);
  document.addEventListener('pointercancel', endLinkSplitterDrag);

  gitLinkView.addEventListener('dblclick', (event) => {
    const splitter = event.target.closest('[data-git-link-split]');
    if (!splitter || !gitLinkView.contains(splitter)) return;
    const id = splitter.dataset.gitLinkSplit;
    if (id !== 'rail') return;
    resetGitLinkSplit(gitLinkState, id);
    applyGitLinkSplits(gitLinkView.querySelector('.link-browse'));
    setNotice('已复位分栏比例。');
  });
}

window.matchMedia?.('(max-width: 800px)').addEventListener?.('change', () => {
  const viewportChange = syncGitSharedViewport();
  if (viewportChange.linkClosedBrowse || viewportChange.linkInvalidated
    || viewportChange.ticketLinkClosedBrowse || viewportChange.ticketLinkInvalidated) {
    syncViewVisibility();
  }
  if (gitTicketLinkState.page !== 'browse') {
    // 窄栏切换后旧来源/结果已作废；宽栏恢复时重新填充当前待触发状态，不自动查询。
    if (isNarrowCanvas()) {
      const ticketSlot = preview.querySelector('[data-git-ticket-link-slot]');
      if (ticketSlot) ticketSlot.remove();
    } else if (primaryView === 'tasks' && selectedPreviewRecord?.kind === 'ticket' && selectedPreviewMarkdown !== null) {
      prepareGitTicketLinkSourceForRecord(selectedPreviewRecord);
      renderPreview(selectedPreviewRecord, selectedPreviewMarkdown, { highlight: true });
    } else {
      const ticketSlot = preview.querySelector('[data-git-ticket-link-slot]');
      if (ticketSlot) fillGitTicketLinkLauncherSlot(ticketSlot);
    }
    if (isNarrowCanvas() && preview.querySelector('[data-git-ticket-link-slot]')) {
      preview.querySelector('[data-git-ticket-link-slot]').remove();
    }
  }
  if (primaryView !== 'git' || !gitState.data) return;
  gitState.worktreeMenuOpen = false;
  renderGitView();
  if (!isNarrowCanvas()) {
    if (gitState.subtab === 'uncommitted' && gitState.selectedEntry) {
      const matched = reconcileSelectedEntry(gitState.data.groups, gitState.selectedEntry);
      if (matched.found) void loadGitDiff(matched.entry);
    } else if (gitState.subtab === 'history') {
      if (shouldLoadGitHistory(gitState)) {
        void loadGitCommits({ reset: true });
      } else if (gitState.historySelectedHash && gitState.historyDetailStatus === 'idle') {
        void loadGitCommitDetail(gitState.historySelectedHash);
      }
    }
    if (gitState.subtab === 'history' && gitState.historyDetailStatus === 'ready' && gitState.historyDetail
      && gitState.historyStatus !== 'loading' && gitState.historyStatus !== 'loading-more') {
      prepareGitCommitLinkSourceForDetail(gitState.historyDetail);
      const slot = gitView.querySelector('[data-git-link-slot]');
      if (slot) fillGitLinkLauncherSlot(slot);
    }
  }
});
docsTree.addEventListener('click', (event) => {
  const toggle = event.target.closest('[data-docs-group]');
  if (toggle) {
    const id = toggle.dataset.docsGroup;
    if (docsState.collapsed.has(id)) docsState.collapsed.delete(id);
    else docsState.collapsed.add(id);
    renderDocsTree();
    docsTree.querySelector(`[data-docs-group="${id}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (event.target.closest('[data-docs-feature-clear]')) {
    docsState.featureFilter = null;
    renderDocsTree();
    return;
  }
  const item = event.target.closest('[data-doc-path]');
  if (item) void loadDocPreview(item.dataset.docPath);
});

// 「文档」→「任务」：定位该特性的规格（优先）或探索地图。两个视图各自的筛选一律不改；
// 目标卡片被当前筛选隐藏时只提示，不替用户清筛选。
async function jumpToFeatureSpec(feature) {
  const target = ['spec', 'map']
    .map((kind) => (snapshot?.parents || []).find((item) => item.featureName === feature && item.kind === kind && !item.virtual))
    .find(Boolean);
  if (!target) {
    setNotice(`特性「${feature}」没有可跳转的规格或探索地图。`, true);
    return;
  }
  setPrimaryView('tasks');
  const visibleIds = renderedCardIds(listView(), { isCollapsed: (id) => collapsedParents.has(id) });
  if (!visibleIds.includes(target.id)) {
    setNotice(`「${target.title || feature}」已被「任务」视图当前的筛选或搜索隐藏；清除筛选后即可查看（筛选状态已保留）。`, true);
    return;
  }
  await loadPreview(target.id);
  const card = [...objectList.querySelectorAll('[data-object-id]')].find((button) => button.dataset.objectId === target.id);
  card?.scrollIntoView({ block: 'center' });
}

// 「任务」→「文档」：单份直接打开；多份按特性过滤并打开首份。文件名过滤保持不变。
async function jumpToFeatureDocs(feature) {
  setPrimaryView('docs');
  await loadDocs();
  const plan = planFeatureDocsJump(docsState.groups, feature);
  if (!plan) {
    setNotice(`特性「${feature}」当前没有可发现的调研文档；请刷新后重试。`, true);
    return;
  }
  if (plan.applyFeatureFilter) docsState.featureFilter = feature;
  else if (docsState.featureFilter && docsState.featureFilter !== feature) docsState.featureFilter = null;
  const doc = findDocByPath(docsState.groups, plan.openPath);
  if (doc) docsState.collapsed.delete(doc.group);
  await loadDocPreview(plan.openPath);
  const item = [...docsTree.querySelectorAll('[data-doc-path]')].find((button) => button.dataset.docPath === plan.openPath);
  item?.scrollIntoView({ block: 'nearest' });
}
docsReturnButton.addEventListener('click', returnToDocsList);
docsFilterForm.addEventListener('submit', (event) => event.preventDefault());
docsFilterInput.addEventListener('input', () => {
  docsState.filter = docsFilterInput.value;
  renderDocsTree();
});
docsFilterInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || docsFilterInput.value === '') return;
  event.preventDefault();
  docsFilterInput.value = '';
  docsState.filter = '';
  renderDocsTree();
});
docsFilterClear.addEventListener('click', () => {
  docsFilterInput.value = '';
  docsState.filter = '';
  renderDocsTree();
  docsFilterInput.focus();
});
window.addEventListener('resize', updateDocsResponsive);

function syncViewVisibility() {
  syncPrimaryTabs();
  const associationOpen = gitLinkState.page === 'browse' && gitLinkState.isWide;
  const ticketAssociationOpen = gitTicketLinkState.page === 'browse' && gitTicketLinkState.isWide;
  const overlayOpen = !promptTemplateView.hidden || !skillView.hidden || !skillDetail.hidden;
  workspaceView.hidden = primaryView !== 'tasks' || !snapshot?.root
    || overlayOpen
    || associationOpen
    || ticketAssociationOpen;
  if (gitLinkView) gitLinkView.hidden = !associationOpen || !snapshot?.root || overlayOpen;
  if (ticketLinkView) ticketLinkView.hidden = !ticketAssociationOpen || !snapshot?.root || overlayOpen;
  // 面板整块换视图后布局重排：刻度按新的可见区域重算，隐藏时一并收起。
  scheduleTickRails();
  scheduleBackToParent();
}

function closeSkillView(restoreFocus = true) {
  if (skillView.hidden && skillDetail.hidden) return;
  skillDetail.hidden = true;
  skillView.hidden = true;
  activeSkillDetail = null;
  skillDetailBody.replaceChildren();
  skillDetailToc.replaceChildren();
  syncViewVisibility();
  if (restoreFocus) skillsButton.focus({ preventScroll: true });
}

async function openSkillView() {
  // 详情里再点工具栏“技能”：回到目录列表，而不是两个视图叠着或整块关掉。
  if (!skillDetail.hidden) {
    closeSkillDetail();
    return;
  }
  if (!skillView.hidden) {
    closeSkillView();
    return;
  }
  if (!promptTemplateView.hidden) {
    closePromptTemplateEditor();
    if (!promptTemplateView.hidden) return;
  }
  closeDirectoryMenu(false);
  closeEntryChooser(false);
  skillsButton.disabled = true;
  skillList.replaceChildren();
  skillError.textContent = '';
  // 先显示视图再加载，读取失败时错误区才可见。
  skillView.hidden = false;
  syncViewVisibility();
  document.getElementById('skill-heading').focus();
  try {
    setNotice('正在读取随扩展提供的 Matt 技能目录…');
    const result = await host.transport.listSkills();
    renderSkillList(result.skills, result.environment);
    document.getElementById('skill-intro').textContent =
      `随扩展提供的 ${result.skills.length} 个 Matt Pocock 技能。点“详情”看完整说明（默认中文，可切英文原文），`
      + '点“加载”只复制技能引用，不会执行技能、预填或发送会话。';
    setNotice(`技能目录共 ${result.skills.length} 项；点“详情”看完整说明，点“加载”只复制技能引用。`);
  } catch (error) {
    skillError.textContent = `无法读取技能目录：${error.message}`;
    setNotice(`无法读取技能目录：${error.message}`, true);
  } finally {
    skillsButton.disabled = false;
  }
}

let skillHeadingElements = new Map();

function renderSkillDetailToc(headings) {
  skillDetailToc.replaceChildren();
  skillDetailToc.setAttribute('aria-label', '技能正文章节');
  if (!headings.length) {
    skillDetailToc.appendChild(makeElement('p', 'empty-note', '本篇没有分节标题。'));
    return;
  }
  const list = document.createElement('ul');
  for (const heading of headings) {
    const item = document.createElement('li');
    item.className = `skill-toc-level-${heading.level}`;
    const button = makeElement('button', '', heading.text);
    button.type = 'button';
    button.setAttribute('aria-label', `跳转到章节：${heading.text}`);
    button.addEventListener('click', () => {
      const target = skillHeadingElements.get(heading.id);
      if (!target) return;
      // 用矩形差换算滚动量：不依赖 offsetParent，也不会连带滚动整页。
      const bodyRect = skillDetailBody.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      skillDetailBody.scrollTop += targetRect.top - bodyRect.top - 4;
      target.focus({ preventScroll: true });
    });
    item.appendChild(button);
    list.appendChild(item);
  }
  skillDetailToc.appendChild(list);
}

// 标题节点带锚点 id，章节导航与正文共用同一个 id 来源（服务端从同一份正文派生）。
function renderSkillDetailBody(detail) {
  renderMarkdown(skillDetailBody, detail.body, detail.headings);
  skillHeadingElements = new Map(
    [...skillDetailBody.querySelectorAll('[data-skill-heading]')]
      .map((element) => [element.dataset.skillHeading, element]),
  );
  skillDetailBody.scrollTop = 0;
}

function syncSkillLanguageButtons(lang) {
  for (const button of skillDetailLang.querySelectorAll('[data-skill-lang]')) {
    button.setAttribute('aria-pressed', String(button.dataset.skillLang === lang));
  }
}

async function loadSkillDetailLanguage(lang) {
  const detail = activeSkillDetail;
  if (!detail) return;
  syncSkillLanguageButtons(lang);
  skillDetailError.textContent = '';
  skillDetailBody.replaceChildren(makeElement('p', 'empty-note', '正在读取…'));
  skillDetailToc.replaceChildren();
  const requested = detailRequest + 1;
  detailRequest = requested;
  try {
    const result = await host.transport.getSkillDetail(detail.name, lang);
    if (requested !== detailRequest) return;
    activeSkillDetail = { ...activeSkillDetail, lang, command: result.command };
    renderSkillDetailBody(result);
    renderSkillDetailToc(result.headings);
    setNotice(`已显示 ${result.command} 的${result.lang === 'zh' ? '中文译文' : '英文原文'}，可继续切换语言或返回目录。`);
  } catch (error) {
    if (requested !== detailRequest) return;
    // 没取到正文就不声称已经切换：按钮回到真正显示着的语言。
    syncSkillLanguageButtons(activeSkillDetail?.lang ?? null);
    skillDetailBody.replaceChildren();
    skillDetailToc.replaceChildren();
    const label = lang === 'zh' ? '中文' : '英文原文';
    skillDetailError.textContent =
      `无法读取 ${detail.command} 的${label}正文：${error.message} 不会以另一种语言代替，可切换语言或返回目录。`;
    setNotice(`无法读取 ${detail.command} 的${label}正文：${error.message}`, true);
  }
}

function setSkillDetailLanguage(lang) {
  if (!activeSkillDetail || activeSkillDetail.lang === lang) return;
  void loadSkillDetailLanguage(lang);
}

async function openSkillDetail(skill, trigger) {
  skillListScrollTop = skillList.scrollTop;
  skillDetailTrigger = trigger || null;
  activeSkillDetail = { name: skill.name, command: skill.command, lang: null };
  detailRequest += 1;
  syncSkillLanguageButtons(SKILL_DEFAULT_LANGUAGE);
  skillDetailCommand.textContent = skill.command;
  skillDetailError.textContent = '';
  skillDetailBody.replaceChildren();
  skillDetailToc.replaceChildren();
  // 先显示详情再取正文，读取失败时错误区才可见。
  skillDetail.hidden = false;
  skillView.hidden = true;
  syncViewVisibility();
  skillDetailHeading.focus();
  await loadSkillDetailLanguage(SKILL_DEFAULT_LANGUAGE);
}

function closeSkillDetail(restoreFocus = true) {
  if (skillDetail.hidden) return;
  skillDetail.hidden = true;
  skillView.hidden = false;
  activeSkillDetail = null;
  detailRequest += 1;
  skillDetailBody.replaceChildren();
  skillDetailToc.replaceChildren();
  skillDetailError.textContent = '';
  syncViewVisibility();
  skillList.scrollTop = skillListScrollTop;
  if (restoreFocus) {
    if (skillDetailTrigger?.isConnected) skillDetailTrigger.focus({ preventScroll: true });
    else document.getElementById('skill-heading').focus({ preventScroll: true });
    skillDetailTrigger = null;
  }
}

// 所有复制路径共用一处剪贴板能力检查；失败原因由调用方决定如何报告。
function openManualCopyDialog(text) {
  const dialog = document.getElementById('manual-copy-dialog');
  const field = document.getElementById('manual-copy-text');
  field.value = text;
  if (!dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
  field.focus();
  field.select();
}

async function writeClipboard(text) {
  try {
    return await host.writeClipboard(text);
  } catch (error) {
    if (error?.code === MANUAL_CLIPBOARD_COPY_REQUIRED) openManualCopyDialog(text);
    throw error;
  }
}

async function copySkillCommand(skill) {
  try {
    const reference = host.transport.getSkillReference;
    const text = typeof reference === 'function'
      ? (await reference(skill.name)).reference
      : skill.command;
    await writeClipboard(text);
    setNotice(`已复制 ${text}。仅复制，不会执行技能、预填或发送。`);
  } catch (error) {
    setNotice(`复制 ${skill.command} 失败：${error instanceof Error ? error.message : String(error)}。`, true);
  }
}

async function copyPrompt(kind, label) {
  let configNotice;
  try {
    if (!snapshotStale.hidden) {
      throw new Error('当前目录刷新失败，无法确认工作区状态；请修复原因后刷新或重新选择目录，再复制提示词。');
    }
    configNotice = await refreshPromptConfiguration();
    const root = snapshot?.root;
    const text = await prepareCopy((config) => buildCopyPrompt(kind, root, config));
    await writeClipboard(text);
    setNotice([configNotice, `已复制「${label}」提示词。仅复制，不会创建、切换、预填或发送会话。`]
      .filter(Boolean).join(' '));
  } catch (error) {
    setNotice([configNotice, error instanceof Error ? error.message : String(error)].filter(Boolean).join(' '), true);
  }
}

// 卡片与独立动作共用一条复制路径：结果只有「已复制」或「不可用/失败」，绝不声称会话操作成功。
async function copyPreparedPrompt(prepared, label, prefix = '') {
  if (!prepared.text) {
    setNotice(`${prefix ? `${prefix} ` : ''}「${label}」不可用：${prepared.unavailableReason || '条件不足，未生成提示词。'}`, true);
    return;
  }
  try {
    await writeClipboard(prepared.text);
    setNotice(`${prefix ? `${prefix} ` : ''}已复制「${label}」提示词。仅复制，不会创建、切换、预填或发送会话。`);
  } catch (error) {
    setNotice(`${prefix ? `${prefix} ` : ''}复制「${label}」提示词失败：${error instanceof Error ? error.message : String(error)}。`, true);
  }
}

function prepareCopy(build) {
  return buildForClipboard(promptConfiguration, host.transport.getSkillReference, build);
}

async function copyObjectAction(item, build = buildActionPrompt) {
  if (!item) return;
  if (!snapshotStale.hidden) {
    setNotice('当前目录刷新失败，无法确认对象状态；请修复原因后刷新再复制提示词。', true);
    return;
  }
  let configNotice;
  try {
    configNotice = await refreshPromptConfiguration();
    const root = snapshot?.root;
    const prepared = await prepareCopy((config) => build(item, config, root));
    await copyPreparedPrompt(prepared, item.title || '该对象', configNotice || '');
  } catch (error) {
    setNotice([configNotice, error instanceof Error ? error.message : String(error)].filter(Boolean).join(' '), true);
  }
}

function absoluteMarkdownPath(item) {
  const root = typeof snapshot?.root === 'string' ? snapshot.root : '';
  const relativePath = typeof item.relativePath === 'string' ? item.relativePath.replaceAll('\\', '/') : '';
  const parts = relativePath.split('/');
  if (!root || !relativePath || relativePath.startsWith('/')
    || parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('当前对象没有可安全复制的工作区相对路径。');
  }
  const separator = root.includes('\\') ? '\\' : '/';
  const base = root.replace(/[\\/]+$/, '');
  const prefix = `${base}${separator}`;
  return `${prefix}${parts.join(separator)}`;
}

async function copyObjectPath(item, button) {
  await withBusy([button], async () => {
    if (!snapshotStale.hidden) {
      setNotice('当前目录刷新失败，无法确认文件路径；请修复原因后刷新再复制。', true);
      return;
    }
    let absolutePath;
    try {
      absolutePath = absoluteMarkdownPath(item);
      await writeClipboard(absolutePath);
      setNotice(`已复制 Markdown 文件绝对路径：${absolutePath}`);
    } catch (error) {
      setNotice(`复制 Markdown 文件绝对路径失败：${error instanceof Error ? error.message : String(error)}`, true);
    }
  });
}

async function openObjectMarkdown(item, button) {
  await withBusy([button], async () => {
    if (!snapshotStale.hidden) {
      setNotice('当前目录刷新失败，无法确认文件状态；请修复原因后刷新再打开。', true);
      return;
    }
    try {
      const result = await host.openMarkdownFile(item);
      if (result?.fallback === 'preview' && item?.id) {
        const loaded = await loadPreview(item.id, { enterPreview: true });
        if (loaded !== false && result.message) setNotice(result.message);
        return;
      }
      setNotice(result.message);
    } catch (error) {
      setNotice(error.message, true);
    }
  });
}

async function copyShortcut(kind, extra = {}) {
  if (!snapshotStale.hidden) {
    setNotice('当前目录刷新失败，无法确认工作区状态；请修复原因后刷新再复制提示词。', true);
    return;
  }
  let configNotice;
  try {
    configNotice = await refreshPromptConfiguration();
  } catch (error) {
    setNotice(`读取提示词模板配置失败：${error instanceof Error ? error.message : String(error)}`, true);
    return;
  }
  // 「交接」两步走：已有交接文档就读它，没有就生成写入第一击的时间戳；不猜路径。
  if (kind === 'handoff') {
    let found;
    try {
      found = await host.transport.getHandoff();
    } catch (error) {
      setNotice([
        configNotice,
        `无法确认交接文档：${error instanceof Error ? error.message : String(error)}`,
      ].filter(Boolean).join(' '), true);
      return;
    }
    try {
      const options = found.path ? { path: found.path } : { timestamp: handoffTimestamp() };
      const prepared = await prepareCopy((config) =>
        buildShortcutPrompt(found.path ? 'handoff2' : 'handoff1', options, config));
      await copyPreparedPrompt(prepared, prepared.label || '交接', configNotice || '');
    } catch (error) {
      setNotice([configNotice, error instanceof Error ? error.message : String(error)].filter(Boolean).join(' '), true);
    }
    return;
  }
  try {
    const prepared = await prepareCopy((config) => buildShortcutPrompt(kind, extra, config));
    await copyPreparedPrompt(prepared, prepared.label || kind, configNotice || '');
  } catch (error) {
    setNotice([configNotice, error instanceof Error ? error.message : String(error)].filter(Boolean).join(' '), true);
  }
}

async function openSelectedDirectory() {
  if (busy) return;
  if (!snapshot?.root) {
    closeDirectoryMenu(false);
    setNotice('尚未选择项目目录；请先从首个菜单选择项目目录，再打开当前项目目录。', true);
    return;
  }
  closeDirectoryMenu(false);
  await withBusy([
    directoryActionsToggle,
    refreshButton,
    manualRootButton,
    initializeButton,
    requirementButton,
    bugButton,
  ], async () => {
    setNotice('正在请求 Windows 文件资源管理器打开当前已选目录。');
    try {
      const result = await host.transport.openWorkspace();
      setNotice(`${result.message} ${result.root}`);
    } catch (error) {
      setNotice(error.message, true);
    }
  });
}

async function refreshWorkspace() {
  if (busy) return;
  const previousContentHash = selectedContentHash;
  if (!snapshot?.root && !snapshot?.refreshAvailable) {
    setNotice('无法确认当前项目目录；请先手动选择并确认目录，再使用刷新检查初始化状态。', true);
    return;
  }
  invalidateGitTicketLinkForRefresh();
  invalidateGitLinkForRefresh();
  previewRequest += 1;
  for (const button of objectList.querySelectorAll('[data-object-id]')) button.disabled = true;
  preview.replaceChildren(makeElement('p', 'empty-note', '正在重新扫描目录…'));
  setNotice('正在重新扫描当前选中目录；这不是后台实时监控。');

  // 刷新期间快照不可信：检索控件先停手，命中标记先清掉；失败时由 markSnapshotStale 再次兜底。
  clearBodySearch();
  selectedPreviewMarkdown = null;
  syncSearchControls();

  closeDirectoryMenu(false);
  refreshButton.classList.add('is-refreshing');
  try {
    await withBusy([
      refreshButton,
      directoryActionsToggle,
      manualRootButton,
      initializeButton,
      requirementButton,
      bugButton,
    ], async () => {
      try {
        const result = await host.transport.refresh();
        const refreshedObject = selectedId
          ? [...result.parents, ...result.tickets].find((item) => item.id === selectedId)
          : null;
        const change = selectedId
          ? classifyRefreshChange(previousContentHash, refreshedObject?.contentHash, !!refreshedObject)
          : null;
        if (result.root && cardSearch.mode === 'search' && cardSearch.text.trim()) startBodySearch();
        renderSnapshot(result);
        if (!result.root) {
          setNotice(result.workspaceMessage || '当前会话项目尚未初始化 .scratch；可初始化后再次刷新。', false, 'warning');
          return;
        }
        if (selectedId && refreshedObject) {
          const previewCurrent = await loadPreview(selectedId, { preserveBaseline: true, enterPreview: false });
          if (!previewCurrent) {
            setNotice(change.message + ' ' + notice.textContent, true);
            return;
          }
          setNotice(change.message + (result.errors.length
            ? ' 另有扫描读取错误，请查看错误列表。'
            : ''), false, result.errors.length ? 'warning' : 'success');
        } else if (selectedId) {
          setNotice(change.message + ' 没有显示缓存正文。' + (result.errors.length
            ? ' 另有扫描读取错误，请查看错误列表。'
            : ''), true);
        } else {
          setNotice(result.errors.length
            ? '目录已刷新，但扫描存在读取错误；请查看错误列表。'
            : '目录已重新扫描。', false, result.errors.length ? 'warning' : 'success');
        }
      } catch (error) {
        markSnapshotStale(error.message);
        setNotice(error.message, true);
      }
    });
  } finally {
    refreshButton.classList.remove('is-refreshing');
  }
}

function switchWorkspaceRoot(enteredRoot, { source = 'manual' } = {}) {
  if (busy) return;
  const trimmed = String(enteredRoot ?? '').trim();
  if (!trimmed) {
    setNotice('请先输入项目目录的本地绝对路径。', true);
    return;
  }
  if (pathDialog.open) pathDialog.close();
  closeDirectoryMenu(false);
  resetWorkspaceSelectionState();
  updateResponsiveView();
  snapshot = null;
  workspaceView.hidden = true;
  docsView.hidden = true;
  gitView.hidden = true;
  primaryTabs.hidden = true;
  updateDirectoryButton(null);
  preview.replaceChildren(makeElement('p', 'empty-note', source === 'recent' ? '正在切换历史项目目录…' : '等待手动确认的目录…'));
  setNotice(source === 'recent'
    ? `正在切换到历史项目：${trimmed}`
    : source === 'tab'
      ? `正在切换到项目标签：${trimmed}`
    : '正在检查你手动输入的目录；不会推测工作区路径。');
  void withBusy([
    browseRootButton,
    confirmButton,
    cancelRootButton,
    closePathDialogButton,
    directoryActionsToggle,
    refreshButton,
    manualRootButton,
    initializeButton,
    requirementButton,
    bugButton,
  ], async () => {
    const loadSeq = ++workspaceLoadSeq;
    try {
      const result = await host.transport.selectRoot(trimmed);
      if (loadSeq !== workspaceLoadSeq) return;
      adoptProjectOrderFields(result);
      syncUrlRoot(result.root);
      renderSnapshot(result);
      if (source === 'recent') {
        setNotice(result.errors.length
          ? '已切换历史项目；扫描存在读取错误，请查看错误列表。'
          : '已切换到历史项目并只读扫描。', false, result.errors.length ? 'warning' : 'success');
      } else if (source === 'tab') {
        setNotice(result.errors.length
          ? '已切换项目标签；扫描存在读取错误，请查看错误列表。'
          : '已切换到所选项目标签并只读扫描。', false, result.errors.length ? 'warning' : 'success');
      } else {
        setNotice(result.errors.length
          ? '目录已确认；扫描存在读取错误，请查看错误列表。'
          : '目录已由你手动确认并只读扫描。', false, result.errors.length ? 'warning' : 'success');
      }
      appendProjectOrderError(result);
    } catch (error) {
      if (loadSeq !== workspaceLoadSeq) return;
      syncUrlRoot(null);
      renderSnapshot(null);
      setNotice(error.message, true);
    }
  });
}

rootForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const enteredRoot = rootInput.value;
  if (!enteredRoot.trim()) {
    setNotice('请先输入项目目录的本地绝对路径。', true);
    rootInput.focus();
    return;
  }
  switchWorkspaceRoot(enteredRoot, { source: 'manual' });
});

let recentWorkspaces = [];
let projectOrder = [];
let projectOrderSavePending = false;
let announcerFrame = 0;
let projectDragCandidate = null;
let projectDrag = null;
let projectClickSuppressUntil = 0;
let projectSuppressedClickPointerId = null;
let recentWorkspacesRequestId = 0;
const removingRecentKeys = new Set();
let browserParentPath = null;
let browserRequestId = 0;

function setRecentWorkspaces(list) {
  applyRecentWorkspaces(list);
  renderRecentRoots();
  renderProjectTabs();
}

function applyRecentWorkspaces(list) {
  recentWorkspacesRequestId += 1;
  recentWorkspaces = Array.isArray(list)
    ? list.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim())
    : [];
}

async function refreshRecentWorkspaces() {
  const requestId = ++recentWorkspacesRequestId;
  try {
    const result = await host.transport.listRecentWorkspaces();
    if (requestId !== recentWorkspacesRequestId) return;
    setRecentWorkspaces(result.workspaces);
  } catch (error) {
    if (requestId !== recentWorkspacesRequestId) return;
    setBrowserStatus(`读取最近目录失败：${error.message}`, true);
  }
}

async function removeRecentRoot(root, removeButton) {
  const key = projectRootKey(root);
  if (!key || removingRecentKeys.has(key)) return;
  // 提示用标签上实际可见的名称（重名时含父目录短链），对话框胶囊与标签条共享同一文案。
  const removedLabel = projectTabLabelText(root);
  // 是否当前项目在发起时确定：当前项被移除后仍保持当前，只从最近历史消失。
  const wasCurrent = projectRootKey(root) === projectRootKey(snapshot?.root);
  removingRecentKeys.add(key);
  if (removeButton) removeButton.disabled = true;
  try {
    const result = await host.transport.removeRecentWorkspace(root);
    adoptProjectOrderFields({ recentWorkspaces: result.workspaces, projectOrder: result.projectOrder });
    const message = wasCurrent
      ? `已从最近工作区移除「${removedLabel}」，当前项目仍保留到切换后`
      : `已从最近工作区移除「${removedLabel}」`;
    setNotice(message);
    if (pathDialog.open) setBrowserStatus(message);
    if (result.projectOrderError) {
      appendProjectOrderError(result);
      if (pathDialog.open) setBrowserStatus(notice.textContent, true);
    }
  } catch (error) {
    removingRecentKeys.delete(key);
    if (removeButton && removeButton.isConnected) {
      removeButton.disabled = false;
    } else {
      // 请求期间发生过重绘（切换/其他移除成功）：按当前状态把仍存在的对应按钮恢复可用。
      renderProjectTabs();
      renderRecentRoots();
    }
    const message = `移除最近目录失败：${error.message}`;
    setBrowserStatus(message, true);
    setNotice(message, true);
  } finally {
    removingRecentKeys.delete(key);
  }
}

function splitPathBreadcrumbs(fullPath) {
  const driveMatch = /^([a-zA-Z]:)\\?(.*)$/.exec(fullPath);
  if (driveMatch) {
    const driveRoot = `${driveMatch[1]}\\`;
    const parts = driveMatch[2].split(/[\\/]+/).filter(Boolean);
    const crumbs = [{ label: driveRoot, path: driveRoot }];
    let current = driveRoot;
    for (const part of parts) {
      current = current.endsWith('\\') ? `${current}${part}` : `${current}\\${part}`;
      crumbs.push({ label: part, path: current });
    }
    return crumbs;
  }
  const parts = String(fullPath || '').split('/').filter(Boolean);
  const crumbs = [{ label: '/', path: '/' }];
  let current = '';
  for (const part of parts) {
    current = `${current}/${part}`;
    crumbs.push({ label: part, path: current });
  }
  return crumbs;
}

function setBrowserStatus(text, isError = false) {
  if (!browserStatus) return;
  browserStatus.textContent = text;
  browserStatus.hidden = !text;
  browserStatus.classList.toggle('is-error', Boolean(text && isError));
}

function renderRecentRoots() {
  if (!browserRecent) return;
  const recent = recentWorkspaces;
  if (!recent.length) {
    browserRecent.hidden = true;
    browserRecent.replaceChildren();
    return;
  }
  browserRecent.hidden = false;
  const nodes = [makeElement('span', 'browser-recent-label', '最近：')];
  for (const item of recent) {
    const pill = makeElement('span', 'browser-recent-pill');
    const selectButton = makeElement('button', 'browser-recent-select', workspaceLabel(item));
    selectButton.type = 'button';
    selectButton.title = item;
    selectButton.addEventListener('click', () => {
      rootInput.value = item;
      void loadDirectoryBrowser(item, false);
    });
    const removeButton = makeElement('button', 'browser-recent-remove', '×');
    removeButton.type = 'button';
    removeButton.title = `移除 ${item}`;
    removeButton.setAttribute('aria-label', `移除最近目录：${workspaceLabel(item)}`);
    removeButton.disabled = removingRecentKeys.has(projectRootKey(item));
    removeButton.addEventListener('click', () => void removeRecentRoot(item, removeButton));
    pill.append(selectButton, removeButton);
    nodes.push(pill);
  }
  browserRecent.replaceChildren(...nodes);
}

async function loadDirectoryBrowser(targetPath, fallbackOnError = false) {
  if (!directoryBrowser || !browserList || !browserRoots || !browserBreadcrumbs || !browserUpButton) return;
  const requestId = ++browserRequestId;
  browserUpButton.disabled = true;
  setBrowserStatus('正在读取本地目录…');
  try {
    const listing = await host.transport.listDirectories(targetPath || '');
    if (requestId !== browserRequestId) return;
    rootInput.value = listing.path;
    browserParentPath = listing.parent || null;
    browserUpButton.disabled = !browserParentPath;

    const currentLower = listing.path.toLowerCase();
    const rootButtons = (listing.roots || []).map((drive) => {
      const button = makeElement('button', 'browser-root-btn', drive);
      button.type = 'button';
      if (currentLower.startsWith(drive.toLowerCase())) button.classList.add('is-active');
      button.addEventListener('click', () => void loadDirectoryBrowser(drive, false));
      return button;
    });
    browserRoots.replaceChildren(...rootButtons);

    const crumbs = splitPathBreadcrumbs(listing.path);
    const crumbNodes = [];
    crumbs.forEach((crumb, index) => {
      if (index > 0) crumbNodes.push(makeElement('span', 'browser-crumb-sep', '›'));
      const isLast = index === crumbs.length - 1;
      const button = makeElement('button', isLast ? 'browser-crumb is-current' : 'browser-crumb', crumb.label);
      button.type = 'button';
      button.disabled = isLast;
      if (!isLast) button.addEventListener('click', () => void loadDirectoryBrowser(crumb.path, false));
      crumbNodes.push(button);
    });
    browserBreadcrumbs.replaceChildren(...crumbNodes);

    if (!listing.entries.length) {
      browserList.replaceChildren(makeElement('p', 'browser-empty', '当前目录下没有子文件夹；可直接点击下方按钮加载此目录。'));
    } else {
      const items = listing.entries.map((entry) => {
        const button = makeElement('button', 'browser-item');
        button.type = 'button';
        button.setAttribute('role', 'listitem');
        button.title = entry.path;
        const nameWrap = makeElement('span', 'browser-item-name');
        nameWrap.append(makeElement('span', '', '▸'), document.createTextNode(entry.name));
        button.append(nameWrap);
        if (entry.hasScratch) button.append(makeElement('span', 'browser-item-badge', '.scratch'));
        button.addEventListener('click', () => void loadDirectoryBrowser(entry.path, false));
        return button;
      });
      browserList.replaceChildren(...items);
    }

    if (listing.truncated) {
      setBrowserStatus('子目录超过 500 个，仅展示前 500 项；也可在上方输入框直接输入路径。');
    } else if (listing.hasScratch) {
      setBrowserStatus('当前目录已包含 .scratch，可直接点击「验证并只读加载」。');
    } else {
      setBrowserStatus('');
    }
  } catch (error) {
    if (requestId !== browserRequestId) return;
    if (fallbackOnError && targetPath) {
      void loadDirectoryBrowser('', false);
      return;
    }
    setBrowserStatus(error.message, true);
  }
}

browseRootButton?.addEventListener('click', () => {
  if (!directoryBrowser) return;
  const opening = directoryBrowser.hidden;
  directoryBrowser.hidden = !opening;
  browseRootButton.setAttribute('aria-expanded', String(opening));
  if (opening) {
    renderRecentRoots();
    void refreshRecentWorkspaces();
    void loadDirectoryBrowser(rootInput.value.trim(), true);
  }
});

browserUpButton?.addEventListener('click', () => {
  if (browserParentPath) void loadDirectoryBrowser(browserParentPath, false);
});

pathDialog?.addEventListener('close', () => {
  browserRequestId += 1;
  if (directoryBrowser) directoryBrowser.hidden = true;
  browseRootButton?.setAttribute('aria-expanded', 'false');
});

returnToListButton.addEventListener('click', returnToList);
window.addEventListener('resize', positionEntryChooser, { passive: true });
window.addEventListener('scroll', positionEntryChooser, { passive: true });
window.addEventListener('resize', updateResponsiveView);
// 窗口尺寸变化后正文与卡片的纵向位置全变：刻度按新布局重算。
window.addEventListener('resize', scheduleTickRails, { passive: true });
// 刻度跟着滚动走：两个滚动容器与整页滚动都只排队一帧重画。
preview.addEventListener('scroll', scheduleTickRails, { passive: true });
window.addEventListener('scroll', scheduleTickRails, { passive: true });
listScroll?.addEventListener('scroll', scheduleTickRails, { passive: true });
window.addEventListener('resize', scheduleBackToParent, { passive: true });
window.addEventListener('scroll', scheduleBackToParent, { passive: true });
listScroll?.addEventListener('scroll', scheduleBackToParent, { passive: true });
if (backToParentButton) {
  backToParentButton.addEventListener('click', scrollBackToParent);
}
if (jumpToLastChildButton) {
  jumpToLastChildButton.replaceChildren(makeIcon('arrowDown'));
  jumpToLastChildButton.addEventListener('click', scrollToLastChild);
}
updateSearchModeButtons();
syncSearchResetButton();
syncSearchControls();
updateResponsiveView();

directoryActionsToggle?.addEventListener('click', () => toggleDirectoryMenu(directoryActionsToggle));
openProjectDirectoryButton?.addEventListener('click', () => void openSelectedDirectory());
resetProjectOrderButton?.addEventListener('click', () => {
  if (projectOrderSavePending || busy || projectDrag || projectDragCandidate) return;
  closeActionDirectoryMenu(true);
  void resetProjectOrderToDefault();
});
projectTabsTrack?.addEventListener('keydown', handleProjectTabKeyDown);
projectTabsTrack?.addEventListener('pointerdown', handleProjectTabPointerDown);
projectTabsTrack?.addEventListener('dragstart', handleProjectTabDragStart);
projectTabsTrack?.addEventListener('contextmenu', handleProjectTabContextMenu);
projectTabsTrack?.addEventListener('click', handleProjectTabClickCapture, { capture: true });
window.addEventListener('pointermove', handleProjectTabPointerMove, { passive: false });
window.addEventListener('pointerup', handleProjectTabPointerUp);
window.addEventListener('pointercancel', handleProjectTabPointerCancel);
window.addEventListener('lostpointercapture', handleProjectTabLostPointerCapture, true);
window.addEventListener('touchmove', handleProjectTouchMove, { passive: false });
stripLeftArrow?.addEventListener('click', () => scrollProjectTabsByOneTab(-1));
stripRightArrow?.addEventListener('click', () => scrollProjectTabsByOneTab(1));
projectTabsViewport?.addEventListener('scroll', updateProjectStripOverflow, { passive: true });
projectTabsViewport?.addEventListener('scroll', refreshProjectDragPosition, { passive: true });
projectTabsViewport?.addEventListener('wheel', handleProjectTabsViewportWheel, { passive: false });
window.addEventListener('resize', scheduleProjectStripLayoutRefresh, { passive: true });
if (typeof window.ResizeObserver === 'function' && projectTabsViewport) {
  const observer = new window.ResizeObserver(scheduleProjectStripLayoutRefresh);
  observer.observe(projectTabsViewport);
  if (projectTabsTrack) observer.observe(projectTabsTrack);
}
manualRootButton.addEventListener('click', () => showPathDialog());
initializeButton.addEventListener('click', () => {
  closeDirectoryMenu(true);
  void copyPrompt('setupRun', '初始化');
});
refreshButton.addEventListener('click', () => {
  if (primaryView === 'git') void refreshGitView();
  else void refreshWorkspace();
});
promptTemplatesButton.addEventListener('click', () => void openPromptTemplateEditor());
skillsButton.addEventListener('click', () => void openSkillView());
closeSkillViewButton.addEventListener('click', () => closeSkillView());
closeSkillDetailButton.addEventListener('click', () => closeSkillDetail());
skillDetailLang.addEventListener('click', (event) => {
  const button = event.target.closest('[data-skill-lang]');
  if (!button || !skillDetailLang.contains(button)) return;
  setSkillDetailLanguage(button.dataset.skillLang);
});
panelSettingsButton.addEventListener('click', () => {
  closeDirectoryMenu(false);
  closeEntryChooser(false);
  if (!panelSettingsDialog.open) panelSettingsDialog.showModal();
  panelSettingsButton.setAttribute('aria-expanded', 'true');
  panelFontSizeInput.focus();
});
panelSettingsDialog.addEventListener('close', () => panelSettingsButton.setAttribute('aria-expanded', 'false'));
closePanelSettingsButton.addEventListener('click', () => panelSettingsDialog.close());
closePanelSettingsBottomButton.addEventListener('click', () => panelSettingsDialog.close());
panelSettingsDialog.addEventListener('click', (event) => {
  if (event.target === panelSettingsDialog) panelSettingsDialog.close();
});
for (const preference of FONT_SIZE_PREFERENCES) {
  // 拖动滑块时即时更新界面，落盘按字段防抖：每次 input 都发请求会把磁盘写放大成流。
  const debounce = createDebounce(FONT_SIZE_SAVE_DEBOUNCE_MS, () => saveFontSizePreference(preference, preference.input.value));
  preference.input.addEventListener('input', () => {
    if (!preferenceCoordinator) return;
    if (preferenceCoordinator.previewFontSize(preference, preference.input.value) === null) return;
    debounce.schedule();
  });
  // 松手、失焦或键盘确认时立即落盘，最后一次取值不会停在防抖计时器里。
  for (const eventName of ['change', 'pointerup', 'blur']) {
    preference.input.addEventListener(eventName, () => debounce.flush());
  }
  fontSizeSaveDebounces.push(debounce);
}
panelThemeOptions?.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-theme-option]');
  if (!button || !panelThemeOptions.contains(button)) return;
  saveThemePreference(button.dataset.themeOption);
});
resetPanelFontSizeButton.addEventListener('click', resetFontSizePreferences);
promptTemplateEditor.addEventListener('input', () => {
  promptDraft = promptTemplateEditor.value;
  previewedDraft = null;
  promptPreviewRequest += 1;
  promptTemplatePreviewError.textContent = '';
  promptTemplatePreview.replaceChildren(makeElement('p', 'empty-note', '草稿已更改；点击“预览”检查展开结果后再保存。'));
  updatePromptEditorButtons();
});
promptTemplatePreviewButton.addEventListener('click', () => void previewPromptDraft());
promptTemplateDiscussButton.addEventListener('click', discussPromptTemplate);
promptTemplateSaveButton.addEventListener('click', () => void savePromptDraft());
promptTemplateCancelButton.addEventListener('click', closePromptTemplateEditor);
bugButton.addEventListener('click', () => void copyPrompt('newBugWayfinder', '新增 Bug'));
handoffButton.addEventListener('click', () => void copyShortcut('handoff'));
fixateButton.addEventListener('click', () => void copyShortcut('fixate'));
suggestionReviewButton.addEventListener('click', () => void copyShortcut('suggestionReview'));
checkupButton.addEventListener('click', () => void copyShortcut('checkup'));
noticeDismiss.addEventListener('click', clearNotice);
replyToggle.addEventListener('click', () => setReplyExpanded(explainAndRecord.hidden));
for (const kind of ['plainReply', 'explainAndRecord', 'recordReplies']) {
  document.getElementById(kind).addEventListener('click', () => {
    if (toolbarMoreOpen) toolbarMoreToggle.focus();
    else if (kind === 'explainAndRecord') replyToggle.focus();
    void copyShortcut(kind);
  });
}
toolbarMoreToggle.addEventListener('click', toggleToolbarMoreMenu);
toolbarMoreMenu.addEventListener('click', (event) => {
  if (event.target !== replyToggle && event.target.closest?.('.toolbar-button')) closeToolbarMoreMenu(false);
});
window.addEventListener('resize', () => {
  closeToolbarMoreMenu(false);
  positionCardFilterMoreMenu();
});
window.addEventListener('scroll', positionCardFilterMoreMenu, { passive: true });
if (typeof window.ResizeObserver === 'function') {
  const toolbarResizeObserver = new window.ResizeObserver(() => {
    if (toolbarMoreOpen && toolbarMoreToggle.getClientRects().length === 0) closeToolbarMoreMenu(false);
  });
  toolbarResizeObserver.observe(toolbarMore.closest('.toolbar'));
}

requirementButton.addEventListener('click', () => {
  if (entryChooserOpen) {
    closeEntryChooser(true);
    return;
  }
  closeCardFilterMoreMenu(false);
  closeToolbarMoreMenu(false);
  closeDirectoryMenu(false);
  entryChooser.hidden = false;
  entryChooserOpen = true;
  requirementButton.setAttribute('aria-expanded', 'true');
  positionEntryChooser();
  entryChooser.querySelector('[data-copy-prompt]').focus();
});

closeEntryChooserButton.addEventListener('click', () => closeEntryChooser(true));
entryChooser.addEventListener('click', (event) => {
  const button = event.target.closest('[data-copy-prompt]');
  if (!button || !entryChooser.contains(button)) return;
  const kind = button.dataset.copyPrompt;
  const label = kind === 'newWayfinder' ? '探索地图' : '实施地图';
  closeEntryChooser(true);
  void copyPrompt(kind, label);
});

for (const [kind, copy] of Object.entries({
  newWayfinder: ENTRY_CARD_COPY.explore,
  newSpec: ENTRY_CARD_COPY.implementation,
})) {
  const card = entryChooser.querySelector(`[data-copy-prompt="${kind}"]`);
  if (!card) continue;
  card.querySelector('.entry-card-kicker').textContent = copy.title;
  card.querySelector('.entry-card-headline').textContent = copy.state;
  card.querySelector('[data-entry-description]').textContent = copy.body;
}

closePathDialogButton.addEventListener('click', () => pathDialog.close());
cancelRootButton.addEventListener('click', () => pathDialog.close());
pathDialog.addEventListener('click', (event) => {
  if (event.target === pathDialog) pathDialog.close();
});

document.addEventListener('pointerdown', (event) => {
  const target = event.target;
  if (!directoryMenu.hidden
    && !directoryMenu.contains(target)
    && !directoryActionsToggle?.contains(target)) {
    closeActionDirectoryMenu(false);
  }
  if (entryChooserOpen
    && !entryChooser.contains(target)
    && !requirementButton.contains(target)) {
    closeEntryChooser(false);
  }
  if (gitState.worktreeMenuOpen && !target?.closest?.('.gx-a-wt')) {
    gitState.worktreeMenuOpen = false;
    renderGitView();
  }
  // 窄屏子菜单占一行，按下其他菜单项时等 click 后再收起，避免按钮移位。
  if ((toolbarMoreOpen || !explainAndRecord.hidden) && !toolbarMore.contains(target)) closeToolbarMoreMenu(false);
  if (cardFilterSections.extra && !cardFilterControls.contains(target)) closeCardFilterMoreMenu(false);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (projectDrag) {
      event.preventDefault();
      cancelProjectDrag(true, { pointerStillDown: true });
      return;
    } else if (projectDragCandidate) {
      event.preventDefault();
      dropProjectDragCandidate();
      return;
    }
    if (!skillDetail.hidden) {
      event.preventDefault();
      closeSkillDetail();
    } else if (!skillView.hidden) {
      event.preventDefault();
      closeSkillView();
    } else if (!promptTemplateView.hidden) {
      event.preventDefault();
      closePromptTemplateEditor();
    } else if (entryChooserOpen) {
      event.preventDefault();
      closeEntryChooser(true);
    } else if (!directoryMenu.hidden) {
      event.preventDefault();
      closeActionDirectoryMenu(true);
    } else if (gitState.worktreeMenuOpen) {
      event.preventDefault();
      gitState.worktreeMenuOpen = false;
      renderGitView();
      gitView.querySelector('[data-git-action="wt-toggle"]')?.focus();
    } else if (cardFilterSections.extra) {
      event.preventDefault();
      closeCardFilterMoreMenu(true);
    } else if (!explainAndRecord.hidden) {
      event.preventDefault();
      setReplyExpanded(false);
      replyToggle.focus();
    } else if (toolbarMoreOpen) {
      event.preventDefault();
      closeToolbarMoreMenu(true);
    } else if (gitLinkState.page === 'browse' && gitLinkState.isWide
      && !document.querySelector('dialog[open]')
      && !event.target.closest?.('input, textarea, select, [contenteditable="true"]')) {
      event.preventDefault();
      leaveGitLinkPage();
    } else if (gitTicketLinkState.page === 'browse' && gitTicketLinkState.isWide
      && !document.querySelector('dialog[open]')
      && !event.target.closest?.('input, textarea, select, [contenteditable="true"]')) {
      event.preventDefault();
      leaveGitTicketLinkPage();
    }
    return;
  }
  if (!entryChooserOpen || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
  const cards = [...entryChooser.querySelectorAll('[data-copy-prompt]')];
  if (!cards.length) return;
  const current = cards.indexOf(document.activeElement);
  const step = event.key === 'ArrowDown' ? 1 : -1;
  const next = (current + step + cards.length) % cards.length;
  event.preventDefault();
  cards[next].focus();
});

objectList.addEventListener('click', (event) => {
  if (busy) return;
  const resetFilterButton = event.target.closest('[data-card-filter-reset]');
  if (resetFilterButton && objectList.contains(resetFilterButton)) {
    const previousStatus = cardFilters.status;
    const scrollAnchor = previousStatus !== 'all' ? captureListScrollAnchor('all') : undefined;
    cardFilters = { status: 'all', types: [], labels: [] };
    if (previousStatus !== 'all') resetListExpansion();
    renderListAtAnchor(scrollAnchor);
    [...cardFilterControls.querySelectorAll('button[data-filter-group]')]
      .find((button) => button.dataset.filterGroup === 'status' && button.dataset.filterValue === 'all')
      ?.focus({ preventScroll: true });
    return;
  }

  const completedButton = event.target.closest('[data-completed-group]');
  if (completedButton && objectList.contains(completedButton)) {
    const groupKey = completedButton.dataset.completedGroup;
    if (collapsedParents.delete(groupKey) || !expandedCompletedGroups.has(groupKey)) {
      expandedCompletedGroups.add(groupKey);
    } else {
      expandedCompletedGroups.delete(groupKey);
    }
    const scrollTop = listScrollTop();
    renderList();
    const focusedButton = [...objectList.querySelectorAll('[data-completed-group]')]
      .find((button) => button.dataset.completedGroup === groupKey);
    focusedButton?.focus({ preventScroll: true });
    setListScrollTop(scrollTop);
    return;
  }

  const collapseButton = event.target.closest('[data-collapse-parent]');
  if (collapseButton && objectList.contains(collapseButton)) {
    const groupKey = collapseButton.dataset.collapseParent;
    if (collapsedParents.has(groupKey)) collapsedParents.delete(groupKey);
    else collapsedParents.add(groupKey);
    const scrollTop = listScrollTop();
    renderList();
    const focusedButton = [...objectList.querySelectorAll('[data-collapse-parent]')]
      .find((button) => button.dataset.collapseParent === groupKey);
    focusedButton?.focus({ preventScroll: true });
    setListScrollTop(scrollTop);
    return;
  }

  const button = event.target.closest('[data-object-id]');
  if (!button || !objectList.contains(button) || button.disabled) return;
  void loadPreview(button.dataset.objectId);
});

childrenMasterToggle.addEventListener('click', () => {
  if (!snapshot || childrenMasterToggle.disabled) return;
  const view = listView();
  if (anyParentExpanded(view, {
    isCollapsed: (key) => collapsedParents.has(key),
    expandedCompleted: expandedCompletedGroups,
  })) {
    for (const group of view.groups) {
      const hasCompletedShown = expandedCompletedGroups.has(group.key) && group.completedChildren.length > 0;
      if (group.children.length > 0 || hasCompletedShown) collapsedParents.add(group.key);
    }
  } else {
    for (const group of view.groups) collapsedParents.delete(group.key);
  }
  renderList();
});

// 输入变化立即生效：筛选只看本地快照，同步重渲染；正文检索防抖 250ms，停顿后才发一次请求。
cardSearchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    const targetId = primarySearchHitId({
      mode: cardSearch.mode,
      terms: splitSearchTerms(cardSearch.text),
      visibleIds: snapshot ? viewVisibleIds(listView()) : [],
      hits: bodyHitHits(bodySearch, { mode: cardSearch.mode, stale: snapshotStale.hidden === false }),
    });
    // 搜索模式下这次按 Enter 只用来打开首个命中：之后的回车不该再提交或重新开始检索。
    if (!targetId || busy) return;
    void loadPreview(targetId);
    return;
  }
  if (event.key === 'Escape' && cardSearch.text !== '') {
    event.preventDefault();
    event.stopPropagation();
    resetCardSearch();
    renderList();
  }
});

cardSearchInput.addEventListener('input', () => {
  cardSearch.text = cardSearchInput.value;
  syncSearchResetButton();
  if (cardSearch.mode === 'search') {
    if (cardSearch.text.trim() === '') {
      startBodySearch();
    } else {
      // 保留已结算的标记，但旧响应不能在防抖期间覆盖详情重查要用的新词。
      bodySearch = { ...bodySearch, requestId: 0, viewText: cardSearch.text, searching: true, error: '' };
      bodySearchDebounce.schedule();
    }
  }
  renderList();
});

async function fetchBodySearch(requestId, text) {
  let result;
  try {
    result = await host.transport.search(text);
  } catch (error) {
    result = { error: error instanceof Error ? error.message : String(error) };
  }
  const next = applyBodySearchResult(bodySearch, requestId, { ...result, text });
  if (next === bodySearch) return;
  bodySearch = next;
  renderList();
  renderPreviewSearchHighlight();
}

cardSearchClear.addEventListener('click', () => {
  resetCardSearch();
  cardSearchInput.focus({ preventScroll: true });
  renderList();
  // 清空检索后正文高亮与命中刻度必须一起收回，否则预览还留着上一轮命中。
  renderPreviewSearchHighlight();
});

// 「切换到全部」是一次显式的用户动作：改状态药丸、清 Type/Label 与文本筛选，检索词与模式原样保留。
// 检索词没动，因此不重发请求：命中数与全库数照旧，只是本视图此刻把它们全算进来了。
bodySearchSwitchAll.addEventListener('click', () => {
  bodySearchDebounce.cancel();
  const previousStatus = cardFilters.status;
  const scrollAnchor = previousStatus !== 'all' ? captureListScrollAnchor('all') : undefined;
  cardFilters = switchToAllResults(cardFilters);
  if (cardFilters.status !== previousStatus) resetListExpansion();
  cardSearch = { ...cardSearch, text: '' };
  cardSearchInput.value = '';
  syncSearchResetButton();
  renderListAtAnchor(scrollAnchor);
  renderPreviewSearchHighlight();
});

cardSearchModes.addEventListener('click', (event) => {
  const button = event.target.closest('[data-search-mode]');
  if (!button || !cardSearchModes.contains(button) || button.disabled) return;
  const nextMode = button.dataset.searchMode === 'search' ? 'search' : 'filter';
  if (nextMode === cardSearch.mode) return;
  cardSearch.mode = nextMode;
  updateSearchModeButtons();
  // 模式切换立即生效：取消待发的防抖计时，按当前文本立刻补一次请求或清掉旧命中。
  if (nextMode === 'search') startBodySearch();
  else clearBodySearch();
  renderList();
});

cardFilterControls.addEventListener('click', (event) => {
  const toggleButton = event.target.closest('button[data-filter-section-toggle]');
  if (toggleButton && cardFilterControls.contains(toggleButton)) {
    const section = toggleButton.dataset.filterSectionToggle;
    if (section === 'extra' || section === 'sort') {
      cardFilterSections[section] = !cardFilterSections[section];
      renderList();
    }
    return;
  }

  const sortButton = event.target.closest('button[data-sort-group]');
  if (sortButton && cardFilterControls.contains(sortButton)) {
    const { sortGroup, sortValue } = sortButton.dataset;
    cardSort = updateCardSort(cardSort, sortGroup, sortValue);
    renderList();
    return;
  }

  const button = event.target.closest('button[data-filter-group]');
  if (!button || !cardFilterControls.contains(button)) return;

  const { filterGroup, filterValue, filterClear } = button.dataset;
  if (filterGroup === 'status') {
    if (filterValue === cardFilters.status) {
      renderList();
      return;
    }
    const scrollAnchor = captureListScrollAnchor(filterValue);
    resetListExpansion();
    cardFilters.status = filterValue;
    renderListAtAnchor(scrollAnchor);
    return;
  }
  if (filterGroup === 'types' || filterGroup === 'labels') {
    const current = cardFilters[filterGroup];
    if (filterClear === 'true') cardFilters[filterGroup] = [];
    else cardFilters[filterGroup] = current.includes(filterValue)
      ? current.filter((value) => value !== filterValue)
      : [...current, filterValue];
  }
  renderList();
});

function updateCopyCardHeading() {
  const heading = document.getElementById('entry-chooser-title');
  if (heading) heading.textContent = ENTRY_CARD_COPY.title;
}
updateCopyCardHeading();

function resetWorkspaceSelectionState() {
  selectedId = null;
  selectedContentHash = null;
  selectedPreviewRecord = null;
  selectedPreviewMarkdown = null;
  narrowPreviewOpen = false;
  cardFilters = { status: 'unfinished', types: [], labels: [] };
  cardSort = cardSortOf();
  cardFilterSections = { extra: false, sort: false };
  cardFilterExtraMenu = null;
  cardSearch = { text: '', mode: 'filter' };
  clearBodySearch();
  cardSearchInput.value = '';
  updateSearchModeButtons();
  savedListScrollTop = 0;
  savedWindowScrollY = 0;
  resetListExpansion();
  previewRequest += 1;
  resetDocsView();
  resetTodosView();
  resetGitView();
}

async function applyExternalRoot(nextRoot) {
  if (typeof nextRoot !== 'string' || !nextRoot.trim()) return;
  const loadSeq = ++workspaceLoadSeq;
  try {
    const result = await host.transport.selectRoot(nextRoot.trim(), { allowRecovery: false });
    if (loadSeq !== workspaceLoadSeq) return;
    if (snapshot?.root && result.root && snapshot.root.toLowerCase() !== result.root.toLowerCase()) {
      resetWorkspaceSelectionState();
    }
    adoptProjectOrderFields(result);
    syncUrlRoot(result.root);
    renderSnapshot(result);
    setNotice(result.errors.length
      ? '已切换到指定目录；扫描存在读取错误，请查看错误列表。'
      : '已切换到指定目录并只读扫描。', false, result.errors.length ? 'warning' : 'success');
    appendProjectOrderError(result);
  } catch (error) {
    if (loadSeq !== workspaceLoadSeq) return;
    setNotice(error instanceof Error ? error.message : String(error), true);
  }
}

async function restoreSessionState() {
  const loadSeq = ++workspaceLoadSeq;
  const urlRoot = host.readInitialRoot();
  if (urlRoot.present) {
    if (!urlRoot.value.trim()) {
      updateDirectoryButton(null);
      setNotice('URL 中的 root 参数为空，请手动选择项目目录。', true);
      void refreshPromptConfiguration().catch(() => {});
      return;
    }
    try {
      const restored = await host.transport.selectRoot(urlRoot.value, { allowRecovery: false });
      if (loadSeq !== workspaceLoadSeq) return;
      promptConfiguration = restored.promptTemplates || null;
      adoptProjectOrderFields(restored);
      syncUrlRoot(restored.root);
      renderSnapshot(restored);
      setNotice(restored.errors.length
        ? '已按 URL 指定的目录只读加载；扫描存在读取错误，请查看错误列表。'
        : '已按 URL 指定的目录只读加载。', false, restored.errors.length ? 'warning' : 'success');
      if (restored.promptTemplateNotice) setNotice(restored.promptTemplateNotice);
      appendProjectOrderError(restored);
    } catch (error) {
      if (loadSeq !== workspaceLoadSeq) return;
      renderSnapshot(null);
      const detail = error instanceof Error ? error.message : String(error);
      setNotice(`URL 指定的目录不可用：${detail} 请手动选择项目目录。`, true);
      void refreshPromptConfiguration().catch(() => {});
    }
    return;
  }

  try {
    const restored = await host.transport.getSession();
    if (loadSeq !== workspaceLoadSeq) return;
    if (restored.hostMode === 'codex-plugin' && sessionBoundary) {
      sessionBoundary.textContent = '只读扫描当前项目的任务和文档。';
    }
    promptConfiguration = restored.promptTemplates || null;
    adoptProjectOrderFields(restored);
    if (restored.root) {
      renderSnapshot(restored);
      if (restored.workspaceSource === 'automatic' || restored.workspaceSource === 'cwd') {
        setNotice(restored.errors.length
          ? '已按当前会话工作目录下的 .scratch 规则自动只读加载；扫描存在读取错误，请查看错误列表。'
          : '已按当前会话工作目录下的 .scratch 规则自动只读加载。', false, restored.errors.length ? 'warning' : 'success');
      } else if (restored.workspaceSource === 'recent') {
        setNotice(restored.errors.length
          ? '已自动加载最近使用的工作区；扫描存在读取错误，请查看错误列表。'
          : '已自动加载最近使用的工作区；可从顶栏随时切换目录。', false, restored.errors.length ? 'warning' : 'success');
      } else if (restored.workspaceSource === 'explicit') {
        setNotice(restored.errors.length
          ? '已加载指定工作区目录；扫描存在读取错误，请查看错误列表。'
          : '已加载指定工作区目录并只读扫描。', false, restored.errors.length ? 'warning' : 'success');
      } else {
        setNotice(restored.errors.length
          ? '显示此 Canvas 实例中人工选择的只读扫描；扫描存在读取错误，请查看错误列表。'
          : '显示此 Canvas 实例中人工选择的只读扫描；如需更换目录，请手动重新确认。', false, restored.errors.length ? 'warning' : 'success');
      }
    } else {
      updateDirectoryButton(null);
      setNotice(restored.workspaceMessage || '请手动选择并确认目录，包括空项目。', false, 'warning');
    }
    if (restored.promptTemplateNotice) setNotice(restored.promptTemplateNotice);
    appendProjectOrderError(restored);
  } catch (error) {
    if (loadSeq !== workspaceLoadSeq) return;
    setNotice(error.message, true);
  }
}

export function startPanel(adapter) {
  for (const dispose of hostDisposers) dispose();
  hostDisposers = [];

  host = createHostSession(adapter);
  host.setRecoveryRootProvider(knownWorkspaceRoot);
  preferenceCoordinator = createPanelPreferenceCoordinator();

  restoreFontSizePreference();
  const unbindHostTheme = restoreThemePreference();
  const unbindUnload = host.subscribeUnload(() => host.releaseInstance());
  const unbindExternalRoot = host.subscribeExternalRootChange((nextRoot) => {
    void applyExternalRoot(nextRoot);
  });
  hostDisposers = [unbindHostTheme, unbindUnload, unbindExternalRoot];
  hostDisposers.push(startProjectBadges());

  void restoreSessionState();
  applyScrollbarRailWidth();

  return {
    host,
    dispose() {
      for (const dispose of hostDisposers) dispose();
      hostDisposers = [];
    },
  };
}
window.matchMedia('(resolution: 1dppx)').addEventListener?.('change', applyScrollbarRailWidth);
window.addEventListener('resize', applyScrollbarRailWidth, { passive: true });
