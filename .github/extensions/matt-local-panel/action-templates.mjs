// Stable template keys for card actions; default bodies live in prompt-templates.defaults.json.

export const TICKET_TEMPLATES = Object.freeze({
  triage: Object.freeze({ template: 'tpl.triage' }),
  diagnose: Object.freeze({ template: 'tpl.diagnose' }),
  takeover: Object.freeze({ template: 'tpl.takeover' }),
  supplement: Object.freeze({ template: 'tpl.supplement' }),
  fix: Object.freeze({ template: 'tpl.fix' }),
  discuss: Object.freeze({ template: 'tpl.discuss' }),
  research: Object.freeze({ template: 'tpl.research' }),
  prototype: Object.freeze({ template: 'tpl.prototype' }),
  execute: Object.freeze({ template: 'tpl.execute' }),
  implement: Object.freeze({ template: 'tpl.implement' }),
});

export const SHORTCUT_TEMPLATES = Object.freeze({
  handoff1: Object.freeze({ template: 'tpl.handoff1' }),
  handoff2: Object.freeze({ template: 'tpl.handoff2' }),
});

export const CONTAINER_TEMPLATES = Object.freeze({
  specSplit: Object.freeze({ template: 'specSplit' }),
  specExecute: Object.freeze({ template: 'specExecute' }),
  specComplete: Object.freeze({ template: 'specComplete' }),
  mapInspect: Object.freeze({ template: 'mapInspect' }),
  mapExecute: Object.freeze({ template: 'mapExecute' }),
  complete: Object.freeze({ template: 'complete' }),
});

export const OTHER_TEMPLATES = Object.freeze({
  fixate: Object.freeze({ template: 'fixate' }),
  checkup: Object.freeze({ template: 'checkup' }),
});
