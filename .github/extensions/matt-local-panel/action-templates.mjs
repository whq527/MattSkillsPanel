// Stable template keys for card actions; default bodies live in prompt-templates.defaults.json.

export const TICKET_TEMPLATES = Object.freeze({
  triage: Object.freeze({ template: 'tpl.triage' }),
  diagnose: Object.freeze({ template: 'tpl.diagnose' }),
  takeover: Object.freeze({ template: 'tpl.takeover' }),
  supplement: Object.freeze({ template: 'tpl.supplement' }),
  fix: Object.freeze({ template: 'tpl.fix' }),
  grill: Object.freeze({ template: 'tpl.grill' }),
  research: Object.freeze({ template: 'tpl.research' }),
  prototype: Object.freeze({ template: 'tpl.prototype' }),
  implement: Object.freeze({ template: 'tpl.implement' }),
  review: Object.freeze({ template: 'tpl.review' }),
  route: Object.freeze({ template: 'tpl.route' }),
});

export const SHORTCUT_TEMPLATES = Object.freeze({
  handoff1: Object.freeze({ template: 'tpl.handoff1' }),
  handoff2: Object.freeze({ template: 'tpl.handoff2' }),
});

// specSupplement 是规格卡片上的常驻第二动作：不随子票进度替换 specSplit / specExecute / complete。
// complete 统一用于规格与探索地图收口：不要求首行以斜杠命令开头，也不卡 100% 进度。
export const CONTAINER_TEMPLATES = Object.freeze({
  specSupplement: Object.freeze({ template: 'specSupplement' }),
  specSplit: Object.freeze({ template: 'specSplit' }),
  specExecute: Object.freeze({ template: 'specExecute' }),
  mapInspect: Object.freeze({ template: 'mapInspect' }),
  mapExecute: Object.freeze({ template: 'mapExecute' }),
  complete: Object.freeze({ template: 'complete', requireCommand: false }),
  // mapToSpec 是探索地图的转规格父级模板：只消费 {url}，默认正文首行为 /to-spec。
  mapToSpec: Object.freeze({ template: 'mapToSpec' }),
});

export const OTHER_TEMPLATES = Object.freeze({
  fixate: Object.freeze({ template: 'fixate' }),
  suggestionReview: Object.freeze({ template: 'suggestionReview' }),
  plainReply: Object.freeze({ template: 'plainReply', requireCommand: false }),
  explainAndRecord: Object.freeze({ template: 'explainAndRecord', requireCommand: false }),
  recordReplies: Object.freeze({ template: 'recordReplies', requireCommand: false }),
  checkup: Object.freeze({ template: 'checkup' }),
});

// Git 提示词模板：审查与总结各自被全局与文件级动作共用，提交与提交已暂存共用「提交」正文。
export const GIT_TEMPLATES = Object.freeze({
  review: Object.freeze({ template: 'git.review' }),
  summary: Object.freeze({ template: 'git.summary' }),
  commit: Object.freeze({ template: 'git.commit' }),
  reviewCommit: Object.freeze({ template: 'git.reviewCommit' }),
});
