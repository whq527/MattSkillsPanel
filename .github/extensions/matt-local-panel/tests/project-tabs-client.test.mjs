import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = (name) => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const indexHtml = await source('index.html');
const clientSource = await source('client.js');
const stylesSource = await source('styles.css');

function functionBody(text, name) {
  const start = text.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  // 测试里的函数都写在模块顶层：下一个顶层 `function`/`async function` 或 `let` 声明之前就是它的函数体。
  const rest = text.slice(start + 1);
  const next = rest.search(/\n(?:async )?function [A-Za-z_$][\w$]*\(|\nlet [A-Za-z_$][\w$]* =/);
  return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next);
}

test('client keeps projectOrder in its own state, imports the shared tab model, and does not keep the old dropdown state', () => {
  assert.match(clientSource, /\nlet projectOrder = \[\];/);
  assert.match(clientSource, /import \{ moveProjectTabStep, NO_PROJECT_LABEL, projectRootKey, sanitizeProjectOrder, shouldShowResetProjectOrder, visibleProjectTabs \} from '\.\/project-tabs\.mjs';/);
  assert.match(clientSource, /import \{ directoryControlState, workspaceLabel \} from '\.\/directory-control\.mjs';/);
  assert.doesNotMatch(clientSource, /recentWorkspacesMenuOpen|recentWorkspacesMenu\b|directorySwitchButton|directoryOpenButton|directoryName\b/);
  assert.doesNotMatch(clientSource, /renderRecentWorkspacesMenu|toggleRecentWorkspacesMenu|closeRecentWorkspacesMenu/);
  for (const oldId of ['directory-switch', 'directory-name', 'directory-open', 'recent-workspaces-menu']) {
    assert.equal(indexHtml.includes(`id="${oldId}"`), false, `index.html must not keep a hidden/secondary ${oldId}`);
  }
});

test('renderProjectTabs trusts projectOrder/candidates only, labels the current tab with aria-current, and emits no later-ticket controls', () => {
  const body = functionBody(clientSource, 'renderProjectTabs');
  assert.match(body, /visibleProjectTabs\(tabOrderContext\(\)\)/);
  assert.match(body, /tab\.current \? 'project-tab is-current' : 'project-tab'/);
  assert.match(body, /nameButton\.title = tab\.root;/);
  assert.match(body, /if \(tab\.current\) nameButton\.setAttribute\('aria-current', 'true'\);/);
  assert.match(body, /nameButton\.setAttribute\('aria-keyshortcuts', 'Shift\+ArrowLeft Shift\+ArrowRight'\);/);
  assert.match(body, /nameButton\.type = 'button';/);
  assert.match(body, /project-strip-empty/);
  assert.match(body, /NO_PROJECT_LABEL/);
  // 06 补上父目录短名提示与溢出联动；拖拽起手/滚动转换仍在独立函数或后续票中，不塞进渲染函数。
  for (const forbidden of ['strip-arrow', 'draggable', 'pointerdown', 'wheel', 'scrollIntoView']) {
    assert.equal(body.includes(forbidden), false, `renderProjectTabs must not grow ${forbidden} in ticket 04`);
  }
  // 任何重绘都只从已确认的 projectOrder 读取顺序，绝不按最近历史重排后写回。
  assert.doesNotMatch(body, /recentWorkspaces\.map|sort\(|reverse\(/);
});

test('clicking the current tab is an early no-op; another tab reuses switchWorkspaceRoot with the tab source', () => {
  const body = functionBody(clientSource, 'selectProjectTab');
  const equality = body.indexOf('if (projectRootKey(root) === projectRootKey(snapshot?.root)) return;');
  const switching = body.indexOf("switchWorkspaceRoot(root, { source: 'tab' });");
  assert.ok(equality > 0 && switching > equality, 'current-root equality check runs before any switch call');
  assert.match(body, /^\s*function selectProjectTab\(root\) \{\s*if \(busy\) return;/);
  const beforeSwitch = body.slice(0, switching);
  assert.doesNotMatch(beforeSwitch, /host\.transport|selectRoot\(|fetch\(|setNotice\(/, 'same-tab click must not request, scan, or write notice/state');
});

test('successful select-root, URL/external root, restore-session and remove histories all adopt projectOrder or a non-blocking projectOrderError', () => {
  const switchBody = functionBody(clientSource, 'switchWorkspaceRoot');
  assert.match(switchBody, /adoptProjectOrderFields\(result\);/);
  assert.ok(switchBody.indexOf('adoptProjectOrderFields(result)') < switchBody.indexOf('renderSnapshot(result)'), 'order and recent membership are adopted before tabs render the new snapshot');
  assert.match(switchBody, /appendProjectOrderError\(result\);/, 'select-root success path surfaces write failures after the notice');

  const externalBody = functionBody(clientSource, 'applyExternalRoot');
  assert.match(externalBody, /adoptProjectOrderFields\(result\);/);
  assert.match(externalBody, /appendProjectOrderError\(result\);/);

  const restoreBody = functionBody(clientSource, 'restoreSessionState');
  assert.equal((restoreBody.match(/adoptProjectOrderFields\(restored\);/g) || []).length, 2, 'URL path + getSession path both adopt order and recent membership');
  assert.equal((restoreBody.match(/appendProjectOrderError\(restored\);/g) || []).length, 2);

  const removeBody = functionBody(clientSource, 'removeRecentRoot');
  assert.match(removeBody, /adoptProjectOrderFields\(\{ recentWorkspaces: result\.workspaces, projectOrder: result\.projectOrder \}\);/);
  assert.match(removeBody, /if \(result\.projectOrderError\) \{[\s\S]*?appendProjectOrderError\(result\);/);

  const helper = functionBody(clientSource, 'appendProjectOrderError');
  assert.match(helper, /result\?\.projectOrderError/);
  assert.match(helper, /setNotice\(previous \? `\$\{previous\} \$\{message\}` : message, true\);/);
});

test('first-menu open item is the only folder-open entry, stays disabled-aware, and dialog 最近： pills remain on the shared recent state', () => {
  const menu = /<div id="directory-menu"[\s\S]*?<\/div>/.exec(indexHtml)?.[0] ?? '';
  const openItems = [...indexHtml.matchAll(/id="open-project-directory"/g)];
  assert.equal(openItems.length, 1, 'exactly one open-project-directory in the document');
  assert.ok(menu.includes('id="open-project-directory"'));
  assert.match(menu, /id="open-project-directory"[^>]*role="menuitem"/);
  assert.match(menu, /id="open-project-directory"[^>]*aria-disabled="true"/);
  assert.match(indexHtml, /class="browser-recent"/);
  assert.match(clientSource, /function renderRecentRoots\(\)/);
  assert.match(clientSource, /function refreshRecentWorkspaces\(\)/);
  assert.match(clientSource, /browseRootButton\?\.addEventListener\('click',[\s\S]{0,400}renderRecentRoots\(\);\s*void refreshRecentWorkspaces\(\);/);
  assert.match(clientSource, /makeElement\('span', 'browser-recent-label', '最近：'\)/);

  const updateBody = functionBody(clientSource, 'updateDirectoryButton');
  assert.match(updateBody, /openProjectDirectoryButton\?\.toggleAttribute\('aria-disabled', !state\.openAvailable\);/);
  assert.match(updateBody, /openProjectDirectoryButton\.title = state\.openTitle;/);
  assert.match(updateBody, /openProjectDirectoryButton\.setAttribute\('aria-label', state\.openAriaLabel\);/);
  assert.match(updateBody, /renderProjectTabs\(\);/);
  assert.doesNotMatch(updateBody, /aria-expanded|renderRecent/);

  assert.match(clientSource, /openProjectDirectoryButton\?\.addEventListener\('click', \(\) => void openSelectedDirectory\(\)\);/);
  const openBody = functionBody(clientSource, 'openSelectedDirectory');
  assert.match(openBody, /closeDirectoryMenu\(false\);\s*setNotice\('尚未选择项目目录；请先从首个菜单选择项目目录，再打开当前项目目录。', true\);/);
});

test('B stamp CSS: hard-edged tabs, current solid accent, hover lift, focus ring, forced colors outline and reduced motion are present', () => {
  assert.match(stylesSource, /--tab-max-wide: 164px;/);
  assert.match(stylesSource, /--tab-max-narrow: 124px;/);
  assert.match(stylesSource, /--tab-height: 32px;/);
  assert.match(stylesSource, /\.project-tab \{[^}]*border: 2px solid var\(--frame\);[^}]*background: var\(--surface\);/s);
  assert.match(stylesSource, /\.project-tab\.is-current \{[^}]*color: var\(--on-accent\);[^}]*background: var\(--accent\);[^}]*transform: translateY\(1px\);/s);
  assert.match(stylesSource, /\.project-tab:not\(\.is-current\):has\(\.project-tab-name:hover\) \{[^}]*color: var\(--hover-ink\);[^}]*background: var\(--hover-bg\);[^}]*box-shadow: 3px 3px 0 var\(--shadow\);[^}]*transform: translate\(-1px, -1px\);/s);
  assert.match(stylesSource, /\.project-tab-name:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: -3px; \}/);
  assert.match(stylesSource, /\.project-tab\.is-current \.project-tab-name:focus-visible \{ outline-color: var\(--on-accent\); \}/);
  const forced = stylesSource.slice(stylesSource.indexOf('@media (forced-colors: active)'));
  assert.match(forced, /\.project-tab\.is-current \{ outline: 1px solid Highlight; outline-offset: -3px; \}/);
  const motion = stylesSource.slice(stylesSource.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(motion, /\.project-tab, \.project-tab-name, \.project-tab-remove \{ transition: none; \}/);
  assert.match(motion, /\.project-tabs-viewport \{ scroll-behavior: auto; \}/);
  // 06 只为占位预留窄栏上限；08 补上拖动占位、浮起克隆与源位隐藏。
  assert.match(stylesSource, /\.project-tab\.is-drag-source \{ display: none !important; \}/);
  assert.match(stylesSource, /\.drag-ghost \{/);
});

test('ticket 05: renderProjectTabs emits a sibling native × only for history tabs, in name → × → next name Tab order, disabled only while pending', () => {
  const body = functionBody(clientSource, 'renderProjectTabs');
  assert.match(body, /if \(tab\.inHistory\) \{/);
  assert.match(body, /const removeButton = makeElement\('button', 'project-tab-remove', '×'\);/);
  assert.match(body, /removeButton\.type = 'button';/);
  assert.match(body, /removeButton\.title = tab\.root;/);
  assert.match(body, /removeButton\.dataset\.projectRoot = tab\.root;/);
  assert.match(body, /removeButton\.setAttribute\('aria-label', `从最近工作区移除「\$\{tab\.display\}」`\);/);
  assert.match(body, /removeButton\.disabled = removingRecentKeys\.has\(projectRootKey\(tab\.root\)\);/);
  assert.match(body, /event\.preventDefault\(\);\s*event\.stopPropagation\(\);\s*void removeRecentRoot\(tab\.root, removeButton\);/);
  const appendName = body.indexOf('item.append(nameButton);');
  const appendRemove = body.indexOf('item.append(removeButton);');
  assert.ok(appendName >= 0 && appendRemove > appendName, '× is appended to the listitem after the name button');
  assert.ok(!body.slice(0, appendName).includes('item.append(removeButton)'), '× is never appended inside the name button');
  assert.match(body, /nameButton\.append\(label\);/);
});

test('ticket 05: removeRecentRoot applies server results only after success, shares exact notices, and reports in the open dialog', () => {
  const body = functionBody(clientSource, 'removeRecentRoot');
  const awaitCall = body.indexOf('const result = await host.transport.removeRecentWorkspace(root);');
  const applyResponse = body.indexOf('adoptProjectOrderFields({ recentWorkspaces: result.workspaces, projectOrder: result.projectOrder });');
  assert.ok(awaitCall >= 0 && applyResponse > awaitCall, 'no optimistic removal: recent history and order change only after the response');
  assert.equal((body.match(/setRecentWorkspaces\(/g) || []).length, 0, 'response adoption goes through the single atomic helper');
  assert.match(body, /adoptProjectOrderFields\(\{ recentWorkspaces: result\.workspaces, projectOrder: result\.projectOrder \}\);/);
  assert.match(body, /const removedLabel = projectTabLabelText\(root\);/);
  assert.match(body, /已从最近工作区移除「\$\{removedLabel\}」/);
  assert.match(body, /当前项目仍保留到切换后/);
  assert.match(body, /const wasCurrent = projectRootKey\(root\) === projectRootKey\(snapshot\?\.root\);/);
  assert.match(body, /if \(pathDialog\.open\) setBrowserStatus\(message\);/);
  assert.match(body, /const message = `移除最近目录失败：\$\{error\.message\}`;/);
  assert.match(body, /setBrowserStatus\(message, true\);/);
  assert.match(body, /setNotice\(message, true\);/);
  assert.match(body, /if \(removeButton && removeButton\.isConnected\) \{\s*removeButton\.disabled = false;\s*\}/);
  assert.match(body, /if \(result\.projectOrderError\)/);
  for (const forbidden of ['switchWorkspaceRoot', 'selectRoot', 'syncUrlRoot', 'pathDialog.close', 'resetWorkspaceSelectionState', 'host.transport.refresh']) {
    assert.equal(body.includes(forbidden), false, `removeRecentRoot must not ${forbidden}`);
  }
});

test('ticket 05: dialog 最近： pills keep the shared remove operation, surface success/failure inside the dialog, and hide the row when empty', () => {
  const renderBody = functionBody(clientSource, 'renderRecentRoots');
  assert.match(renderBody, /if \(!recent\.length\) \{\s*browserRecent\.hidden = true;\s*browserRecent\.replaceChildren\(\);\s*return;\s*\}/);
  assert.match(renderBody, /removeButton\.addEventListener\('click', \(\) => void removeRecentRoot\(item, removeButton\)\);/);
  const removeBody = functionBody(clientSource, 'removeRecentRoot');
  assert.match(removeBody, /if \(pathDialog\.open\) setBrowserStatus\(notice\.textContent, true\);/);
  assert.match(removeBody, /setBrowserStatus\(message, true\);/);
});

test('ticket 05: B × CSS: always-visible 28px native button, low emphasis → danger, current on-accent, disabled, focus ring, reduced motion and forced colors', () => {
  assert.match(stylesSource, /button:where\(:not\(\.project-tab-name\):not\(\.project-tab-remove\):not\(\.strip-arrow\)\) \{/);
  assert.match(
    stylesSource,
    /\.project-tab-remove \{[^}]*width: 28px;[^}]*min-width: 28px;[^}]*height: 100%;[^}]*padding: 0;[^}]*border: 0;[^}]*color: var\(--muted\);[^}]*background: transparent;[^}]*font-size: 15px;/s,
  );
  assert.match(stylesSource, /\.project-tab-remove:hover:not\(:disabled\) \{[^}]*color: var\(--danger\);[^}]*background: var\(--danger-bg\);/s);
  assert.match(stylesSource, /\.project-tab-remove:disabled \{[^}]*opacity: \.5;/s);
  assert.match(stylesSource, /\.project-tab-remove:focus-visible \{[^}]*outline: 2px solid var\(--focus-ring\);[^}]*outline-offset: -3px;/s);
  assert.match(stylesSource, /\.project-tab\.is-current \.project-tab-remove \{[^}]*color: var\(--on-accent\);[^}]*opacity: \.78;/s);
  assert.match(stylesSource, /\.project-tab\.is-current \.project-tab-remove:hover:not\(:disabled\) \{[^}]*color: var\(--danger\);[^}]*opacity: 1;[^}]*background: var\(--danger-bg\);/s);
  const motion = stylesSource.slice(stylesSource.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(motion, /\.project-tab-remove \{ transition: none; \}/);
  const forced = stylesSource.slice(stylesSource.indexOf('@media (forced-colors: active)'));
  assert.match(forced, /\.project-tab-remove/);
});

test('ticket 07: keyboard reorder listener fires only for Shift+ArrowLeft/Right on a focused project name button and never for Space/other modifiers/IME', () => {
  assert.match(clientSource, /import \{ moveProjectTabStep, NO_PROJECT_LABEL, projectRootKey, sanitizeProjectOrder, shouldShowResetProjectOrder, visibleProjectTabs \} from '\.\/project-tabs\.mjs';/);
  assert.match(clientSource, /const reorderAnnouncer = document\.getElementById\('reorder-announcer'\);/);
  assert.match(clientSource, /projectTabsTrack\?\.addEventListener\('keydown', handleProjectTabKeyDown\);/);

  const body = functionBody(clientSource, 'handleProjectTabKeyDown');
  assert.match(body, /if \(event\.key !== 'ArrowLeft' && event\.key !== 'ArrowRight'\) return;/);
  assert.match(body, /if \(!event\.shiftKey \|\| event\.altKey \|\| event\.ctrlKey \|\| event\.metaKey \|\| event\.isComposing\) return;/);
  assert.match(body, /const target = event\.target instanceof Element \? event\.target\.closest\('\.project-tab-name'\) : null;/);
  assert.match(body, /if \(!target \|\| !projectTabsTrack\?\.contains\(target\) \|\| target\.disabled\) return;/);
  assert.match(body, /event\.preventDefault\(\);/);
  assert.match(body, /void moveProjectTabWithKeyboard\(target\.dataset\.projectRoot, event\.key === 'ArrowLeft' \? -1 : 1\);/);
  assert.doesNotMatch(body, /Space|' '|keydown.*Space|drag|pointer|click\(/);
});

test('ticket 07: keyboard move is save-first, boundary no-op without request, never switches/rescans/rewrites history/URL, and updates confirmed order only from the response', () => {
  const body = functionBody(clientSource, 'moveProjectTabWithKeyboard');
  assert.match(body, /if \(projectDrag \|\| projectDragCandidate\) return;/);
  assert.match(body, /const tabs = visibleProjectTabs\(tabOrderContext\(\)\);/);
  assert.match(body, /const step = moveProjectTabStep\(tabs\.map\(\(tab\) => tab\.root\), root, delta\);/);
  assert.ok(
    body.indexOf('if (!step) return;') > body.indexOf('moveProjectTabStep('),
    'boundary/unknown tabs return before any pending flag or save request',
  );
  const boundaryReturn = body.indexOf('if (!step) return;');
  const saveCall = body.indexOf('await commitProjectOrder(() => host.transport.saveProjectOrder(step.order), {');
  assert.ok(saveCall > boundaryReturn, 'only non-boundary moves send the complete next order');
  const beforeSave = body.slice(0, saveCall);
  assert.doesNotMatch(beforeSave, /setProjectOrder\(|adoptProjectOrderFields\(|renderProjectTabs\(|setRecentWorkspaces\(|syncUrlRoot\(|switchWorkspaceRoot\(|selectRoot\(|refresh\(/, 'no optimistic reorder or unrelated state mutation before confirmation');
  for (const forbidden of ['switchWorkspaceRoot', 'selectRoot', 'transport.refresh', 'setRecentWorkspaces', 'syncUrlRoot', 'resetWorkspaceSelectionState', 'renderSnapshot', 'openWorkspace']) {
    assert.equal(body.includes(forbidden), false, `keyboard reorder must not call ${forbidden}`);
  }
  assert.equal((body.match(/await commitProjectOrder\(/g) || []).length, 1, 'the shared helper owns pending lock, validation, adoption and cleanup');
});

test('ticket 07: success and failure restore focus and visibility on the moved tab and announce the exact polite/repeatable copy', () => {
  const moveBody = functionBody(clientSource, 'moveProjectTabWithKeyboard');
  assert.match(moveBody, /const movedRoot = step\.order\[step\.index\];/);
  assert.match(moveBody, /const label = projectTabLabelText\(movedRoot\);/);
  assert.match(moveBody, /const message = `已将「\$\{label\}」向\$\{direction\}移动一位，现在第 \$\{position \+ 1\} 位，共 \$\{confirmedTabs\.length\} 个项目`;/);
  assert.match(moveBody, /setNotice\(`已将「\$\{label\}」向\$\{direction\}移动一位`\);/);
  assert.match(moveBody, /announceProjectOrder\(message\);/);
  assert.match(moveBody, /onFailure: \(_error, detail\) => \{/);
  assert.match(moveBody, /const confirmedTabs = visibleProjectTabs\(tabOrderContext\(\)\);/);
  assert.match(moveBody, /renderProjectTabs\(\);\s*focusProjectTabName\(movedRoot\);\s*ensureProjectTabVisible\(movedRoot\);/);
  assert.match(moveBody, /setNotice\(detail \? `保存顺序失败，已恢复原顺序：\$\{detail\}` : '保存顺序失败，已恢复原顺序', true\);/);
  assert.match(moveBody, /announceProjectOrder\('保存顺序失败，已恢复原顺序'\);/);
  const successPart = moveBody.slice(moveBody.indexOf('onSuccess:'), moveBody.indexOf('onFailure:'));
  assert.match(successPart, /focusProjectTabName\(movedRoot\);\s*ensureProjectTabVisible\(movedRoot\);/);
  const failurePart = moveBody.slice(moveBody.indexOf('onFailure:'));
  assert.doesNotMatch(failurePart, /setProjectOrder\(|setRecentWorkspaces\(/, 'failure keeps confirmed order and candidate membership');

  const announceBody = functionBody(clientSource, 'announceProjectOrder');
  assert.match(announceBody, /if \(announcerFrame\) cancelAnimationFrame\(announcerFrame\);/);
  assert.match(announceBody, /reorderAnnouncer\.textContent = '';/);
  assert.match(announceBody, /announcerFrame = requestAnimationFrame\(\(\) => \{\s*announcerFrame = 0;\s*reorderAnnouncer\.textContent = message;\s*\}\);/);

  const html = indexHtml;
  assert.match(html, /<p id="reorder-announcer" class="sr-only" aria-live="polite" aria-atomic="true"><\/p>/);
  const srOnly = stylesSource.slice(stylesSource.indexOf('.sr-only {'), stylesSource.indexOf('}', stylesSource.indexOf('.sr-only {')) + 1);
  assert.match(srOnly, /position: absolute;/);
  assert.match(srOnly, /width: 1px;/);
  assert.match(srOnly, /height: 1px;/);
  assert.match(srOnly, /overflow: hidden;/);

  const labelBody = functionBody(clientSource, 'projectTabLabelText');
  assert.match(labelBody, /button\.querySelector\('\.project-tab-name-text'\)/);
  assert.match(labelBody, /button\.querySelector\('\.project-tab-parent'\)/);
  assert.match(labelBody, /return nameText \? `\$\{nameText\} · \$\{suffix\}` : suffix;/);
  assert.match(labelBody, /return nameText \|\| workspaceLabel\(root\);/);

  const focusBody = functionBody(clientSource, 'focusProjectTabName');
  assert.match(focusBody, /findProjectTabName\(root\)\?\.focus\(\{ preventScroll: true \}\);/);
  const visibleBody = functionBody(clientSource, 'ensureProjectTabVisible');
  assert.match(visibleBody, /viewport\.getBoundingClientRect\(\)/);
  assert.match(visibleBody, /tab\.getBoundingClientRect\(\)/);
  assert.match(visibleBody, /viewport\.scrollBy\(\{ left: delta, behavior: projectReorderScrollBehavior\(\) \}\);/);
  assert.doesNotMatch(visibleBody, /scrollIntoView|window\.scroll|scrollTo\(/);
  const behaviorBody = functionBody(clientSource, 'projectReorderScrollBehavior');
  assert.match(behaviorBody, /prefers-reduced-motion: reduce/);
  assert.match(behaviorBody, /\? 'auto' : 'smooth'/);
});

test('ticket 07: keyboard focus rings stay explicit for current and normal tabs, including forced colors', () => {
  const forced = stylesSource.slice(stylesSource.indexOf('@media (forced-colors: active)'));
  assert.match(forced, /\.project-tab\.is-current \{ outline: 1px solid Highlight; outline-offset: -3px; \}/);
  assert.match(forced, /\.project-tab-name:focus-visible \{ outline: 2px solid Highlight; \}/);
  assert.match(forced, /\.project-tab\.is-current \.project-tab-name:focus-visible \{ outline: 2px solid Highlight; outline-offset: -3px; \}/);
  assert.match(stylesSource, /\.project-tab-name:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: -3px; \}/);
  assert.match(stylesSource, /\.project-tab\.is-current \.project-tab-name:focus-visible \{ outline-color: var\(--on-accent\); \}/);
  assert.match(stylesSource, /\.project-strip:not\(\.is-dragging\) \.project-tab:has\(\.project-tab-name:focus-visible\) \{ outline: 1px solid var\(--focus-ring\); outline-offset: -1px; \}/);
});

test('ticket 06: two native 28×28 arrows flank the strip inside #project-strip and start hidden/disabled until real overflow appears', () => {
  const strip = /<div id="project-strip"[\s\S]*?<div class="toolbar-end">/.exec(indexHtml)?.[0] ?? '';
  assert.ok(strip, 'project strip markup exists in the primary row');
  assert.match(strip, /id="project-strip" class="project-strip" data-overflow="false" data-can-left="false" data-can-right="false"/);
  const leftAt = strip.indexOf('id="strip-left"');
  const viewportAt = strip.indexOf('id="project-tabs-viewport"');
  const rightAt = strip.indexOf('id="strip-right"');
  assert.ok(leftAt >= 0 && leftAt < viewportAt && viewportAt < rightAt, '左箭头在视口之前，右箭头在视口之后');
  assert.match(strip, /<button type="button" id="strip-left" class="strip-arrow strip-arrow-left" aria-label="向左滚动项目标签" title="向左滚动一个项目标签" disabled>/);
  assert.match(strip, /<button type="button" id="strip-right" class="strip-arrow strip-arrow-right" aria-label="向右滚动项目标签" title="向右滚动一个项目标签" disabled>/);
  assert.equal((strip.match(/class="strip-arrow /g) || []).length, 2, '只有两枚溢出箭头');
  const arrows = strip.match(/<button type="button" id="strip-(?:left|right)"[\s\S]*?<\/button>/g) || [];
  assert.equal(arrows.length, 2);
  for (const arrow of arrows) {
    assert.match(arrow, /<svg aria-hidden="true" viewBox="0 0 16 16" focusable="false"><path d="M[^"]+" fill="none" stroke="currentColor"/);
    assert.doesNotMatch(arrow, /role="menuitem"|aria-haspopup|menu/i, '箭头是原生普通按钮，不弹下拉或菜单');
  }
});

test('ticket 06: renderProjectTabs draws the parent hint only from the model, keeps the full root title, and reuses the visible-current path after every draw', () => {
  const body = functionBody(clientSource, 'renderProjectTabs');
  assert.match(body, /const tabs = visibleProjectTabs\(tabOrderContext\(\)\);/);
  assert.match(body, /label\.append\(nameText\);/);
  assert.match(body, /if \(tab\.parent\) label\.append\(makeElement\('span', 'project-tab-parent', `· \$\{tab\.parent\}`\)\);/);
  assert.match(body, /nameButton\.title = tab\.root;/);
  assert.match(body, /removeButton\.title = tab\.root;/);
  assert.match(body, /removeButton\.setAttribute\('aria-label', `从最近工作区移除「\$\{tab\.display\}」`\);/);
  assert.match(body, /updateProjectStripOverflow\(\);/);
  assert.match(body, /ensureCurrentProjectTabVisible\(\);/);
  assert.ok(body.indexOf('updateProjectStripOverflow();') < body.indexOf('ensureCurrentProjectTabVisible();'), '先按真实布局确认箭头占位，再把当前标签滚入可见');
  // 空态仍不保留任何标签、不生成 ×、不弹箭头。
  assert.match(body, /if \(!tabs\.length\) \{[\s\S]*?projectTabsTrack\.replaceChildren\(empty\);/);
  assert.doesNotMatch(body, /recentWorkspaces\.map|sort\(|reverse\(/);
});

test('ticket 06: overflow is detected from real layout and can hide arrows, disable the reached endpoint, and re-measure after the narrow cap/arrow coupling', () => {
  const body = functionBody(clientSource, 'updateProjectStripOverflow');
  assert.match(body, /viewport\.scrollWidth - viewport\.clientWidth/);
  assert.match(body, /const next = max > 1;/);
  assert.match(body, /strip\.dataset\.overflow = overflow \? 'true' : 'false'/);
  assert.match(body, /stripLeftArrow\.disabled = !canLeft;/);
  assert.match(body, /stripRightArrow\.disabled = !canRight;/);
  assert.match(body, /strip\.dataset\.canLeft = String\(canLeft\);/);
  assert.match(body, /strip\.dataset\.canRight = String\(canRight\);/);
  assert.match(body, /stripLeftArrow\.disabled = true;/);
  assert.match(body, /stripRightArrow\.disabled = true;/);
  assert.match(body, /querySelector\('\.project-tab'\)/);
  assert.match(body, /for \(let pass = 0; pass < 4; pass \+= 1\)/, '箭头占位与窄栏单签上限改变宽度后再量，直到稳定');
  assert.doesNotMatch(body, /scrollIntoView|window\.scroll/);
});

test('ticket 06: arrow step uses the first fully visible tab width + actual gap, falls back to the first tab, is at least 24px and clamps to the scroll range', () => {
  const body = functionBody(clientSource, 'scrollProjectTabsByOneTab');
  assert.match(body, /viewport\.scrollWidth - viewport\.clientWidth/);
  assert.match(body, /projectTabsTrack\.querySelectorAll\('\.project-tab'\)/);
  assert.match(body, /viewport\.getBoundingClientRect\(\)/);
  assert.match(body, /rect\.width > 0 && rect\.left >= viewRect\.left - 1 && rect\.right <= viewRect\.right \+ 1/);
  assert.match(body, /Number\.parseFloat\(window\.getComputedStyle\(projectTabsTrack\)\.columnGap \|\| '0'\)/);
  assert.match(body, /const reference = fullyVisible\[0\] \|\| tabs\[0\];/);
  assert.match(body, /Math\.max\(24, reference\.getBoundingClientRect\(\)\.width \+ gap\)/);
  assert.match(body, /Math\.max\(0, Math\.min\(max, current \+ direction \* step\)\)/);
  assert.match(body, /viewport\.scrollBy\(\{ left: delta, behavior: projectReorderScrollBehavior\(\) \}\);/);
  assert.doesNotMatch(body, /selectRoot|saveProjectOrder|setProjectOrder|renderProjectTabs/);
});

test('ticket 06: wheel converts vertical deltas to horizontal scroll only while overflowing; horizontal/native and non-overflow stay untouched', () => {
  const body = functionBody(clientSource, 'handleProjectTabsViewportWheel');
  assert.match(body, /if \(!projectTabsViewport \|\| event\.ctrlKey\) return;/);
  assert.match(body, /const max = projectTabsViewport\.scrollWidth - projectTabsViewport\.clientWidth;\s*if \(max <= 1\) return;/);
  assert.match(body, /if \(Math\.abs\(event\.deltaY\) <= Math\.abs\(event\.deltaX\)\) return;/);
  assert.match(body, /event\.preventDefault\(\);/);
  assert.match(body, /projectTabsViewport\.scrollLeft = Math\.max\(0, Math\.min\(max, projectTabsViewport\.scrollLeft \+ event\.deltaY \* scale\)\);/);
  assert.match(body, /updateProjectStripOverflow\(\);/);
  assert.doesNotMatch(body, /selectRoot|saveProjectOrder|setProjectOrder|renderProjectTabs/);
});

test('ticket 06: current tab is ensured visible only inside the strip viewport (never window scroll), and scroll/resize/ResizeObserver/arrow events refresh real layout state', () => {
  const ensureBody = functionBody(clientSource, 'ensureProjectTabVisible');
  assert.match(ensureBody, /viewport\.getBoundingClientRect\(\)/);
  assert.match(ensureBody, /tab\.getBoundingClientRect\(\)/);
  assert.match(ensureBody, /viewport\.scrollBy\(\{ left: delta, behavior: projectReorderScrollBehavior\(\) \}\);/);
  assert.doesNotMatch(ensureBody, /scrollIntoView|window\.scroll|scrollTo\(/);
  const currentBody = functionBody(clientSource, 'ensureCurrentProjectTabVisible');
  assert.match(currentBody, /projectTabsTrack\?\.querySelector\('\.project-tab\.is-current'\)/);
  assert.match(currentBody, /ensureProjectTabVisible\(current\.dataset\.projectRoot\)/);
  const scheduleBody = functionBody(clientSource, 'scheduleProjectStripLayoutRefresh');
  assert.match(scheduleBody, /requestAnimationFrame\(/);
  assert.match(scheduleBody, /updateProjectStripOverflow\(\);/);
  assert.match(scheduleBody, /ensureCurrentProjectTabVisible\(\);/);

  assert.match(clientSource, /stripLeftArrow\?\.addEventListener\('click', \(\) => scrollProjectTabsByOneTab\(-1\)\);/);
  assert.match(clientSource, /stripRightArrow\?\.addEventListener\('click', \(\) => scrollProjectTabsByOneTab\(1\)\);/);
  assert.match(clientSource, /projectTabsViewport\?\.addEventListener\('scroll', updateProjectStripOverflow, \{ passive: true \}\);/);
  assert.match(clientSource, /projectTabsViewport\?\.addEventListener\('wheel', handleProjectTabsViewportWheel, \{ passive: false \}\);/);
  assert.match(clientSource, /window\.addEventListener\('resize', scheduleProjectStripLayoutRefresh, \{ passive: true \}\);/);
  assert.match(clientSource, /new window\.ResizeObserver\(scheduleProjectStripLayoutRefresh\)/);
  assert.match(clientSource, /observer\.observe\(projectTabsViewport\);/);
  assert.match(clientSource, /observer\.observe\(projectTabsTrack\);/);
  assert.match(clientSource, /const projectStrip = document\.getElementById\('project-strip'\);/);
  assert.match(clientSource, /const stripLeftArrow = document\.getElementById\('strip-left'\);/);
  assert.match(clientSource, /const stripRightArrow = document\.getElementById\('strip-right'\);/);
  assert.match(clientSource, /const prefersReducedMotion = Boolean\(window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)\?\.matches\);/);
});

test('ticket 06: B CSS covers low-emphasis parent hint, 28×28 hard-edge arrows, endpoint disabled, narrow overflow cap with container units, reduced motion and forced colors', () => {
  assert.match(stylesSource, /\.project-tab-parent \{[^}]*flex: 0 1 auto;[^}]*min-width: 0;[^}]*max-width: 55%;[^}]*overflow: hidden;[^}]*color: inherit;[^}]*font-size: \.72em;[^}]*font-weight: 600;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;[^}]*opacity: \.68;[^}]*\}/s);
  assert.match(stylesSource, /\.project-tab\.is-current \.project-tab-parent \{ opacity: \.78; \}/);
  assert.match(stylesSource, /\.project-strip\[data-overflow="false"\] \.strip-arrow \{ display: none; \}/);
  assert.match(stylesSource, /\.strip-arrow \{[^}]*display: inline-grid;[^}]*flex: none;[^}]*width: 28px;[^}]*height: 28px;[^}]*border: 2px solid var\(--frame\);[^}]*color: var\(--ink\);[^}]*background: var\(--surface\);[^}]*box-shadow: var\(--hard-shadow-sm\);/s);
  assert.match(stylesSource, /\.strip-arrow svg \{ display: block; width: 14px; height: 14px; \}/);
  assert.match(stylesSource, /\.strip-arrow:hover:not\(:disabled\) \{[^}]*color: var\(--on-accent\);[^}]*background: var\(--accent\);[^}]*box-shadow: 3px 3px 0 var\(--shadow\);[^}]*transform: translate\(-1px, -1px\);/s);
  assert.match(stylesSource, /\.strip-arrow:active:not\(:disabled\) \{ transform: none; \}/);
  assert.match(stylesSource, /\.strip-arrow:disabled \{[^}]*cursor: default;[^}]*color: var\(--ink\);[^}]*background: var\(--surface\);[^}]*box-shadow: none;[^}]*opacity: \.38;/s);
  assert.match(stylesSource, /\.strip-arrow:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: 1px; \}/);
  assert.match(stylesSource, /\.toolbar-primary-row \{ container-type: inline-size; \}/);
  const narrow = stylesSource.slice(stylesSource.indexOf('@media (max-width: 800px)'), stylesSource.indexOf('@media (max-width: 520px)'));
  assert.match(narrow, /\.project-tab \{ max-width: var\(--tab-max-narrow\); \}/);
  assert.match(narrow, /\.project-strip\[data-overflow="true"\] \.project-tab,\s*\.project-strip\[data-overflow="true"\] \.project-tab-placeholder \{\s*max-width: min\(var\(--tab-max-narrow\), calc\(100cqw - 232px\)\);\s*\}/);
  const compact = stylesSource.slice(stylesSource.indexOf('@media (max-width: 520px)'), stylesSource.indexOf('@media (max-width: 440px)'));
  assert.match(compact, /\.project-strip\[data-overflow="true"\] \.project-tab,\s*\.project-strip\[data-overflow="true"\] \.project-tab-placeholder \{\s*max-width: min\(var\(--tab-max-narrow\), calc\(100cqw - 236px\)\);\s*\}/);
  const motion = stylesSource.slice(stylesSource.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(motion, /\.strip-arrow, \.project-tab-parent \{ transition: none; \}/);
  assert.match(motion, /\.project-tabs-viewport \{ scroll-behavior: auto; \}/);
  const forced = stylesSource.slice(stylesSource.indexOf('@media (forced-colors: active)'));
  assert.match(forced, /\.strip-arrow \{[^}]*color: CanvasText;[^}]*background: Canvas;[^}]*border-color: CanvasText;[^}]*box-shadow: none;[^}]*\}/s);
  assert.match(forced, /\.strip-arrow:hover:not\(:disabled\) \{[^}]*color: HighlightText;[^}]*background: Highlight;[^}]*border-color: Highlight;[^}]*\}/s);
  assert.match(forced, /\.strip-arrow:disabled \{[^}]*color: CanvasText;[^}]*background: Canvas;[^}]*opacity: \.55;[^}]*\}/s);
  assert.match(forced, /\.strip-arrow:focus-visible \{ outline: 2px solid Highlight; \}/);
  assert.match(forced, /\.project-tab-parent \{ color: inherit; opacity: 1; \}/);
  assert.match(stylesSource, /button:where\(:not\(\.project-tab-name\):not\(\.project-tab-remove\):not\(\.strip-arrow\)\) \{/);
});

test('first menu ends with a hidden 恢复默认顺序 menuitem whose visibility derives from the shared model and is recomputed on state changes', () => {
  const menu = /<div id="directory-menu"[\s\S]*?<\/div>/.exec(indexHtml)?.[0] ?? '';
  const manual = menu.indexOf('id="manual-root"');
  const initialize = menu.indexOf('id="initialize-project"');
  const open = menu.indexOf('id="open-project-directory"');
  const reset = menu.indexOf('id="reset-project-order"');
  assert.ok(manual >= 0 && manual < initialize && initialize < open && open < reset, '恢复默认顺序固定在菜单最后');
  assert.match(menu, /id="reset-project-order"[^>]*role="menuitem"[^>]*hidden[^>]*>恢复默认顺序<\/button>/);
  assert.equal((menu.match(/role="menuitem"/g) || []).length, 4, '首菜单恰好四项，不新增顶栏按钮');

  assert.match(clientSource, /const resetProjectOrderButton = document\.getElementById\('reset-project-order'\);/);
  assert.match(
    clientSource,
    /import \{ moveProjectTabStep, NO_PROJECT_LABEL, projectRootKey, sanitizeProjectOrder, shouldShowResetProjectOrder, visibleProjectTabs \} from '\.\/project-tabs\.mjs';/,
  );

  const updateBody = functionBody(clientSource, 'updateResetProjectOrderMenuItem');
  assert.match(updateBody, /shouldShowResetProjectOrder\(tabOrderContext\(\)\)/);
  assert.match(updateBody, /resetProjectOrderButton\.hidden = !shouldShowResetProjectOrder\(tabOrderContext\(\)\);/);
  assert.match(updateBody, /resetProjectOrderButton\.hidden = !shouldShowResetProjectOrder\(/);
  assert.match(updateBody, /resetProjectOrderButton\.disabled = projectOrderSavePending;/);

  const renderBody = functionBody(clientSource, 'renderProjectTabs');
  assert.match(renderBody, /updateResetProjectOrderMenuItem\(\);/, 'every tab render recomputes reset visibility');
  const toggleBody = functionBody(clientSource, 'toggleDirectoryMenu');
  assert.match(toggleBody, /updateDirectoryButton\(\);/);
  assert.match(toggleBody, /updateResetProjectOrderMenuItem\(\);/, 'opening the menu recomputes reset visibility from current state');
  const setRecentBody = functionBody(clientSource, 'setRecentWorkspaces');
  assert.match(setRecentBody, /renderProjectTabs\(\);/);
});

test('resetProjectOrderToDefault shares commitProjectOrder with reorders, adopts only the server response, announces success, keeps the current tab visible and reports failures', () => {
  const body = functionBody(clientSource, 'resetProjectOrderToDefault');
  assert.match(body, /await commitProjectOrder\(\(\) => host\.transport\.resetProjectOrder\(\), \{/);
  assert.equal((body.match(/host\.transport\.resetProjectOrder\(/g) || []).length, 1);
  assert.doesNotMatch(body, /\bsetProjectOrder\(|setRecentWorkspaces\(|projectOrderSavePending = (?:true|false)|updateResetProjectOrderMenuItem\(/, 'the helper owns the pending flag, menu refresh, validation and adoption');

  const successPart = body.slice(body.indexOf('onSuccess:'), body.indexOf('onFailure:'));
  assert.match(successPart, /ensureCurrentProjectTabVisible\(\);/);
  assert.match(successPart, /setNotice\('已恢复默认顺序'\);/);
  const failurePart = body.slice(body.indexOf('onFailure:'), body.lastIndexOf('});'));
  assert.match(failurePart, /setNotice\(detail \? `恢复默认顺序失败：\$\{detail\}` : '恢复默认顺序失败', true\);/);
  assert.doesNotMatch(failurePart, /setProjectOrder\(|setRecentWorkspaces\(|已恢复默认顺序/, 'failures neither adopt a new order/history nor show the success text');

  const helper = functionBody(clientSource, 'commitProjectOrder');
  assert.match(helper, /if \(busy \|\| projectOrderSavePending\) return false;/);
  assert.match(helper, /projectOrderSavePending = true;/);
  assert.match(helper, /updateResetProjectOrderMenuItem\(\);/);
  assert.match(helper, /const result = await request\(\);/);
  assert.match(helper, /if \(!Array\.isArray\(result\?\.projectOrder\)\) \{\s*throw new Error\('服务端未返回有效的项目标签顺序。'\);\s*\}/);
  assert.ok(helper.indexOf('updateResetProjectOrderMenuItem();') < helper.indexOf('const result = await request();'), 'pending state disables reset before the request resolves');
  assert.ok(helper.indexOf('await request()') < helper.indexOf('adoptProjectOrderFields(result)'), 'no optimistic order or membership update before the response');
  assert.match(helper, /adoptProjectOrderFields\(result\);\s*onSuccess\?\.\(result\);/);
  assert.match(helper, /onFailure\?\.\(error, detail\);/);
  assert.match(helper, /finally \{\s*projectOrderSavePending = false;\s*updateResetProjectOrderMenuItem\(\);\s*\}/);
  const catchPart = helper.slice(helper.indexOf('} catch'), helper.indexOf('} finally'));
  assert.doesNotMatch(catchPart, /adoptProjectOrderFields\(|setProjectOrder\(|setRecentWorkspaces\(/, 'failure keeps previous state');

  for (const name of ['resetProjectOrderToDefault', 'moveProjectTabWithKeyboard', 'saveProjectDragOrder']) {
    assert.match(functionBody(clientSource, name), /commitProjectOrder\(/, `${name} shares the save/reset commit discipline`);
  }
  assert.match(functionBody(clientSource, 'resetProjectOrderToDefault'), /host\.transport\.resetProjectOrder\(/);
  assert.match(functionBody(clientSource, 'moveProjectTabWithKeyboard'), /host\.transport\.saveProjectOrder\(step\.order\)/);
  assert.match(functionBody(clientSource, 'saveProjectDragOrder'), /host\.transport\.saveProjectOrder\(nextOrder\)/);
  assert.match(clientSource, /resetProjectOrderButton\?\.addEventListener\('click', \(\) => \{[\s\S]{0,160}closeActionDirectoryMenu\(true\);[\s\S]{0,120}void resetProjectOrderToDefault\(\);[\s\S]{0,40}\}\);/);
  const closeBody = functionBody(clientSource, 'closeActionDirectoryMenu');
  assert.match(closeBody, /if \(restoreFocus\) \(directoryMenuTrigger \|\| directoryActionsToggle\)\.focus\(\);/);
  assert.match(clientSource, /else if \(!directoryMenu\.hidden\) \{\s*event\.preventDefault\(\);\s*closeActionDirectoryMenu\(true\);/);
  assert.match(clientSource, /!directoryMenu\.hidden\s*&& !directoryMenu\.contains\(target\)\s*&& !directoryActionsToggle\?\.contains\(target\)/);
});

test('ticket 08: pointer drag constants, model helpers and event wiring cover mouse/pen threshold and touch long press', () => {
  assert.match(clientSource, /import \{ moveProjectTabToIndex, projectDragInsertionIndex \} from '\.\/project-tabs\.mjs';/);
  assert.match(clientSource, /const PROJECT_DRAG_THRESHOLD_PX = 6;/);
  assert.match(clientSource, /const PROJECT_TOUCH_LONG_PRESS_MS = 450;/);
  assert.match(clientSource, /const PROJECT_CLICK_SUPPRESS_MS = 350;/);
  assert.match(clientSource, /const PROJECT_TOUCH_SWIPE_SUPPRESS_MS = 500;/);
  assert.match(clientSource, /const PROJECT_DRAG_VIEWPORT_SLOP_X = 2;/);
  assert.match(clientSource, /const PROJECT_DRAG_VIEWPORT_SLOP_Y = 8;/);
  assert.match(clientSource, /let projectDragCandidate = null;/);
  assert.match(clientSource, /let projectDrag = null;/);
  assert.match(clientSource, /projectTabsTrack\?\.addEventListener\('pointerdown', handleProjectTabPointerDown\);/);
  assert.match(clientSource, /projectTabsTrack\?\.addEventListener\('dragstart', handleProjectTabDragStart\);/);
  assert.match(clientSource, /projectTabsTrack\?\.addEventListener\('contextmenu', handleProjectTabContextMenu\);/);
  assert.match(clientSource, /projectTabsTrack\?\.addEventListener\('click', handleProjectTabClickCapture, \{ capture: true \}\);/);
  assert.match(clientSource, /window\.addEventListener\('pointermove', handleProjectTabPointerMove, \{ passive: false \}\);/);
  assert.match(clientSource, /window\.addEventListener\('pointerup', handleProjectTabPointerUp\);/);
  assert.match(clientSource, /window\.addEventListener\('pointercancel', handleProjectTabPointerCancel\);/);
  assert.match(clientSource, /window\.addEventListener\('lostpointercapture', handleProjectTabLostPointerCapture, true\);/);
  assert.match(clientSource, /window\.addEventListener\('touchmove', handleProjectTouchMove, \{ passive: false \}\);/);
  assert.match(clientSource, /projectTabsViewport\?\.addEventListener\('scroll', refreshProjectDragPosition, \{ passive: true \}\);/);

  const downBody = functionBody(clientSource, 'handleProjectTabPointerDown');
  assert.match(downBody, /if \(event\.isPrimary === false\) return;/);
  assert.match(downBody, /if \(event\.button !== 0\) return;/);
  assert.match(downBody, /if \(projectDrag \|\| projectDragCandidate\) return;/);
  assert.match(downBody, /if \(busy \|\| projectOrderSavePending\) return;/);
  assert.match(downBody, /const nameButton = event\.target instanceof Element \? event\.target\.closest\('\.project-tab-name'\) : null;/);
  assert.match(downBody, /if \(!nameButton \|\| !projectTabsTrack\?\.contains\(nameButton\)\) return;/);
  assert.match(downBody, /sourceButton\.setPointerCapture\(event\.pointerId\)/);
  assert.match(downBody, /projectDragCandidate = candidate;/);
  assert.match(downBody, /if \(pointerType === 'touch'\) \{[\s\S]*?window\.setTimeout\([\s\S]*?activateProjectDrag\(candidate, candidate\.lastX, candidate\.lastY\);[\s\S]*?\}, PROJECT_TOUCH_LONG_PRESS_MS\);/);
  assert.doesNotMatch(downBody, /preventDefault|vibrate|navigator\./);

  const moveBody = functionBody(clientSource, 'handleProjectTabPointerMove');
  assert.match(moveBody, /Math\.hypot\(dx, dy\) > PROJECT_DRAG_THRESHOLD_PX/);
  assert.match(moveBody, /Math\.abs\(dx\) >= Math\.abs\(dy\) \? 'swipe' : 'abort'/);
  assert.match(moveBody, /if \((?:candidate|c)\.mode === 'pending'/);
  assert.doesNotMatch(moveBody, /vibrate|scrollLeft\s*=|autoScroll|setInterval/);
  const touchMoveBody = functionBody(clientSource, 'handleProjectTouchMove');
  assert.match(touchMoveBody, /if \(projectDrag && projectDrag\.pointerType === 'touch'\) event\.preventDefault\(\);/);
  assert.doesNotMatch(touchMoveBody, /projectDragCandidate.*preventDefault/, 'touch movement before long-press activation stays native so horizontal swipe scrolls');
});

test('ticket 08: drag activation lifts a hidden source into a same-width placeholder and an aria-hidden floating clone', () => {
  const body = functionBody(clientSource, 'activateProjectDrag');
  assert.match(body, /if \(projectDrag\) return;/);
  assert.match(body, /const originalTabs = projectDragRemainingTabs\(\);\s*const originalOrder = originalTabs\.map\(\(el\) => el\.dataset\.projectRoot\)\.filter\(Boolean\);/);
  assert.match(body, /const placeholder = makeElement\('div', 'project-tab-placeholder'\);/);
  assert.match(body, /placeholder\.style\.width = `\$\{Math\.max\(1, rect\.width\)\}px`;/);
  assert.match(body, /tab\.parentNode\.insertBefore\(placeholder, tab\);/);
  assert.match(body, /const ghost = tab\.cloneNode\(true\);/);
  assert.match(body, /ghost\.classList\.add\('drag-ghost'\);/);
  assert.match(body, /ghost\.setAttribute\('aria-hidden', 'true'\);/);
  assert.match(body, /ghost\.removeAttribute\('role'\);/);
  assert.match(body, /ghost\.style\.width = `\$\{rect\.width\}px`;/);
  assert.match(body, /ghost\.style\.height = `\$\{rect\.height\}px`;/);
  assert.match(body, /ghost\.style\.left = `\$\{rect\.left - stripRect\.left\}px`;/);
  assert.match(body, /ghost\.style\.top = `\$\{rect\.top - stripRect\.top\}px`;/);
  assert.match(body, /tab\.classList\.add\('is-drag-source'\);/);
  assert.match(body, /projectStrip\.appendChild\(ghost\);/);
  assert.match(body, /projectStrip\.classList\.add\('is-dragging'\);/);
  assert.match(body, /document\.documentElement\.classList\.add\('is-project-dragging'\);/);
  assert.match(body, /observeProjectDragDom\(drag\);/);
  assert.doesNotMatch(body, /setInterval|autoScroll|scrollBy|scrollLeft\s*=|vibrate/);

  const updateBody = functionBody(clientSource, 'updateProjectDragPosition');
  assert.match(updateBody, /drag\.ghost\.style\.setProperty\('--dx', `\$\{dx\}px`\);/);
  assert.match(updateBody, /drag\.ghost\.style\.setProperty\('--dy', `\$\{dy\}px`\);/);
  assert.match(updateBody, /const inside = isPointerInsideProjectViewport\(x, y\);/);
  assert.match(updateBody, /projectStrip\.classList\.toggle\('is-drag-invalid', drag\.invalid\);/);
  assert.match(updateBody, /if \(!inside\) return;\s*placeProjectPlaceholderAt\(x\);/);

  const insideBody = functionBody(clientSource, 'isPointerInsideProjectViewport');
  assert.match(insideBody, /projectTabsViewport\.getBoundingClientRect\(\)/);
  assert.match(insideBody, /x >= r\.left - PROJECT_DRAG_VIEWPORT_SLOP_X && x <= r\.right \+ PROJECT_DRAG_VIEWPORT_SLOP_X/);
  assert.match(insideBody, /y >= r\.top - PROJECT_DRAG_VIEWPORT_SLOP_Y && y <= r\.bottom \+ PROJECT_DRAG_VIEWPORT_SLOP_Y/);

  const placeBody = functionBody(clientSource, 'placeProjectPlaceholderAt');
  assert.match(placeBody, /const remaining = projectDragRemainingTabs\(\);/);
  assert.match(placeBody, /projectDragInsertionIndex\(rects, x\)/);
  assert.match(placeBody, /projectTabsTrack\.insertBefore\(placeholder, remaining\[index\]\)/);
  assert.match(placeBody, /projectTabsTrack\.appendChild\(placeholder\)/);
});

test('ticket 08: drag keeps live geometry, wheel scrolling and external DOM safety without auto-scroll', () => {
  const wheelBody = functionBody(clientSource, 'handleProjectTabsViewportWheel');
  assert.match(wheelBody, /refreshProjectDragPosition\(\);/);
  const refreshBody = functionBody(clientSource, 'refreshProjectDragPosition');
  assert.match(refreshBody, /if \(!projectDrag\) return;/);
  assert.match(refreshBody, /if \(!projectDragDomIsConsistent\(projectDrag\)\) \{\s*cancelProjectDrag\(true, \{ pointerStillDown: true \}\);\s*return;\s*\}/);
  assert.match(refreshBody, /updateProjectDragPosition\(projectDrag\.lastX, projectDrag\.lastY\);/);
  const scheduleBody = functionBody(clientSource, 'scheduleProjectStripLayoutRefresh');
  assert.match(scheduleBody, /if \(projectDrag\) refreshProjectDragPosition\(\);\s*else ensureCurrentProjectTabVisible\(\);/);
  const consistentBody = functionBody(clientSource, 'projectDragDomIsConsistent');
  assert.match(consistentBody, /!drag\.placeholder\.isConnected \|\| !drag\.sourceEl\.isConnected/);
  assert.match(consistentBody, /for \(const tab of drag\.originalTabs\)/);
  assert.match(consistentBody, /currentTabs\.length !== drag\.originalTabs\.length/);
  const observerBody = functionBody(clientSource, 'observeProjectDragDom');
  assert.match(observerBody, /new window\.MutationObserver\(/);
  assert.match(observerBody, /if \(projectDrag !== drag\) return;/);
  assert.match(observerBody, /if \(!projectDragDomIsConsistent\(drag\)\) cancelProjectDrag\(true, \{ pointerStillDown: true \}\);/);
  assert.match(observerBody, /observe\(projectTabsTrack, \{ childList: true \}\)/);
  assert.doesNotMatch(observerBody, /saveProjectOrder|scrollLeft|scrollBy/);
});

test('ticket 08: finish/cancel paths restore DOM, suppress the trailing click, and only valid changed drops save', () => {
  const finishBody = functionBody(clientSource, 'finishProjectDragAt');
  assert.match(finishBody, /if \(!projectDragDomIsConsistent\(drag\)\) \{\s*cancelProjectDrag\(true, \{ pointerStillDown: true \}\);\s*return;\s*\}/);
  assert.match(finishBody, /updateProjectDragPosition\(x, y\);/);
  assert.match(finishBody, /const commit = !drag\.invalid && isPointerInsideProjectViewport\(x, y\);/);
  assert.match(finishBody, /const step = commit \? moveProjectTabToIndex\(drag\.originalOrder, drag\.root, projectPlaceholderIndex\(drag\.placeholder\)\) : null;/);
  assert.match(finishBody, /cleanupProjectDragDom\(drag\);/);
  assert.match(finishBody, /markProjectClickSuppressed\(PROJECT_CLICK_SUPPRESS_MS\);/);
  assert.match(finishBody, /if \(!commit\) \{[\s\S]*?setNotice\('已取消顺序调整，顺序未变'\);\s*announceProjectOrder\('已取消顺序调整，顺序未变'\);\s*return;\s*\}/);
  assert.match(finishBody, /if \(!step \|\| !step\.changed\) return;/);
  assert.match(finishBody, /void saveProjectDragOrder\(drag\.root, step\.order\);/);
  assert.match(finishBody, /projectDrag = null;/);
  assert.ok(finishBody.indexOf('cleanupProjectDragDom(drag);') < finishBody.indexOf('void saveProjectDragOrder'), 'DOM cleanup precedes the save request');
  assert.doesNotMatch(finishBody, /selectRoot|switchWorkspaceRoot|syncUrlRoot|setRecentWorkspaces|renderSnapshot|refresh\(/);

  const indexBody = functionBody(clientSource, 'projectPlaceholderIndex');
  assert.match(indexBody, /\[\.\.\.projectTabsTrack\.children\]/);
  assert.match(indexBody, /children\.indexOf\(placeholder\)/);
  assert.match(indexBody, /el\.classList\.contains\('project-tab'\) && !el\.classList\.contains\('is-drag-source'\)/);

  const cancelBody = functionBody(clientSource, 'cancelProjectDrag');
  assert.match(cancelBody, /const drag = projectDrag;\s*projectDrag = null;\s*cleanupProjectDragDom\(drag\);/);
  assert.match(cancelBody, /markProjectClickSuppressedUntilPointerUp/);
  assert.match(cancelBody, /if \(announce\) \{[\s\S]*?setNotice\('已取消顺序调整，顺序未变'\);\s*announceProjectOrder\('已取消顺序调整，顺序未变'\);/);
  assert.doesNotMatch(cancelBody, /saveProjectOrder|setProjectOrder|renderProjectTabs/);

  const cleanupBody = functionBody(clientSource, 'cleanupProjectDragDom');
  assert.match(cleanupBody, /drag\.ghost\?\.remove\(\);/);
  assert.match(cleanupBody, /drag\.placeholder\?\.remove\(\);/);
  assert.match(cleanupBody, /drag\.sourceEl\?\.classList\.remove\('is-drag-source'\);/);
  assert.match(cleanupBody, /projectStrip\?\.classList\.remove\('is-dragging', 'is-drag-invalid'\);/);
  assert.match(cleanupBody, /document\.documentElement\.classList\.remove\('is-project-dragging'\);/);
  assert.match(cleanupBody, /drag\.observer\?\.disconnect\(\);/);
  assert.match(cleanupBody, /releaseProjectPointerCapture\(drag\.pointerId, drag\.sourceButton\);/);

  const pointerCancelBody = functionBody(clientSource, 'handleProjectTabPointerCancel');
  assert.match(pointerCancelBody, /cancelProjectDrag\(true, \{ pointerStillDown: false \}\);/);
  const lostBody = functionBody(clientSource, 'handleProjectTabLostPointerCapture');
  assert.match(lostBody, /cancelProjectDrag\(true, \{ pointerStillDown: false \}\);/);
  const dropBody = functionBody(clientSource, 'dropProjectDragCandidate');
  assert.match(dropBody, /window\.clearTimeout\(candidate\.longPressTimer\);/);
  assert.match(dropBody, /releaseProjectPointerCapture\(candidate\.pointerId, candidate\.sourceButton\);/);
  assert.match(dropBody, /projectDragCandidate = null;/);
  const upBody = functionBody(clientSource, 'handleProjectTabPointerUp');
  assert.match(upBody, /finishProjectDragAt\(event\.clientX, event\.clientY\);/);
  assert.match(upBody, /if \(c\.pointerType === 'touch' && \(c\.mode === 'swipe' \|\| c\.mode === 'abort'\)\) \{\s*markProjectClickSuppressed\(PROJECT_TOUCH_SWIPE_SUPPRESS_MS\);\s*\}/);

  const clickBody = functionBody(clientSource, 'handleProjectTabClickCapture');
  assert.match(clickBody, /if \(performance\.now\(\) < projectClickSuppressUntil \|\| projectDrag\) \{/);
  assert.match(clickBody, /event\.preventDefault\(\);\s*event\.stopPropagation\(\);\s*event\.stopImmediatePropagation\(\);\s*return;/);

  const renderBody = functionBody(clientSource, 'renderProjectTabs');
  assert.match(renderBody, /if \(projectDrag\) cancelProjectDrag\(true, \{ pointerStillDown: true \}\);\s*if \(projectDragCandidate\) dropProjectDragCandidate\(\);/);
});

test('ticket 08: drag save uses only the existing complete save contract, is save-first, rolls back failures, and announces results', () => {
  const body = functionBody(clientSource, 'saveProjectDragOrder');
  assert.match(body, /await commitProjectOrder\(\(\) => host\.transport\.saveProjectOrder\(nextOrder\), \{/);
  assert.equal((body.match(/host\.transport\.saveProjectOrder/g) || []).length, 1);
  assert.doesNotMatch(body, /projectOrderSavePending|setProjectOrder\(|setRecentWorkspaces\(/, 'shared helper owns pending lock, validation and adoption');
  const successPart = body.slice(body.indexOf('onSuccess:'), body.indexOf('onFailure:'));
  assert.match(successPart, /ensureCurrentProjectTabVisible\(\);/);
  assert.match(successPart, /const confirmedTabs = visibleProjectTabs\(tabOrderContext\(\)\);/);
  assert.match(successPart, /const message = `已将「\$\{label\}」移到第 \$\{position \+ 1\} 位，共 \$\{confirmedTabs\.length\} 个项目`;/);
  assert.match(successPart, /setNotice\(`已将「\$\{label\}」移到第 \$\{position \+ 1\} 位`\);/);
  assert.match(successPart, /announceProjectOrder\(message\);/);
  const failurePart = body.slice(body.indexOf('onFailure:'));
  assert.match(failurePart, /renderProjectTabs\(\);\s*ensureCurrentProjectTabVisible\(\);/);
  assert.match(failurePart, /setNotice\(detail \? `保存顺序失败，已恢复原顺序：\$\{detail\}` : '保存顺序失败，已恢复原顺序', true\);/);
  assert.match(failurePart, /announceProjectOrder\('保存顺序失败，已恢复原顺序'\);/);
  assert.doesNotMatch(failurePart, /setProjectOrder\(|setRecentWorkspaces\(/);
  for (const forbidden of ['selectRoot', 'switchWorkspaceRoot', 'syncUrlRoot', 'setRecentWorkspaces', 'renderSnapshot', 'transport.refresh', 'removeRecentWorkspace']) {
    assert.equal(body.includes(forbidden), false, `drag save must not call ${forbidden}`);
  }
  assert.match(clientSource, /if \(projectDrag \|\| projectDragCandidate\) return;\s*const tabs = visibleProjectTabs/);
  assert.match(clientSource, /if \(projectOrderSavePending \|\| busy \|\| projectDrag \|\| projectDragCandidate\) return;/);
});

test('ticket 08: Escape cancels an active drag/candidate before other overlays; drag blocks keyboard reorder; CSS covers B visuals, themes, forced colors and reduced motion', () => {
  const esc = clientSource.slice(clientSource.indexOf("document.addEventListener('keydown'"), clientSource.indexOf("document.addEventListener('keydown'") + 900);
  assert.match(esc, /if \(event\.key === 'Escape'\) \{[\s\S]*?if \(projectDrag\) \{[\s\S]*?cancelProjectDrag\(true, \{ pointerStillDown: true \}\);[\s\S]*?return;[\s\S]*?\} else if \(projectDragCandidate\) \{[\s\S]*?dropProjectDragCandidate\(\);[\s\S]*?return;[\s\S]*?\}/);
  assert.ok(esc.indexOf('projectDrag') < esc.indexOf('!skillDetail.hidden'), 'Escape cancels a drag before closing overlays');

  assert.match(stylesSource, /\.project-tab-name \{[\s\S]*?touch-action: pan-x;[\s\S]*?\}/);
  assert.match(stylesSource, /\.project-tab\.is-drag-source \{ display: none !important; \}/);
  assert.match(stylesSource, /\.project-tab-placeholder \{[^}]*flex: 0 0 auto;[^}]*max-width: var\(--tab-max-wide\);[^}]*height: var\(--tab-height\);[^}]*border: 2px dashed var\(--accent-line\);[^}]*border-radius: var\(--radius-sm\);[^}]*background: transparent;[^}]*\}/s);
  assert.match(stylesSource, /\.drag-ghost \{[^}]*position: absolute;[^}]*z-index: 60;[^}]*pointer-events: none;[^}]*will-change: transform;[^}]*\}/s);
  assert.match(stylesSource, /\.project-strip \.drag-ghost\.project-tab \{[^}]*transform: translate\(var\(--dx, 0px\), var\(--dy, 0px\)\) translate\(-3px, -5px\) !important;[^}]*box-shadow: 6px 7px 0 var\(--shadow\) !important;[^}]*\}/s);
  assert.match(stylesSource, /\.drag-ghost \.project-tab-remove \{ pointer-events: none; \}/);
  assert.match(stylesSource, /\.project-strip\.is-dragging,[\s\S]{0,120}?cursor: grabbing !important;/);
  assert.match(stylesSource, /\.project-strip\.is-drag-invalid \.drag-ghost \{ opacity: \.55; \}/);
  assert.match(stylesSource, /\.project-strip\.is-drag-invalid \.project-tab-placeholder \{[^}]*border-color: var\(--danger\);[^}]*background: var\(--danger-bg\);[^}]*\}/s);
  const motion = stylesSource.slice(stylesSource.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(motion, /\.drag-ghost \{ transition: none; \}/);
  const forced = stylesSource.slice(stylesSource.indexOf('@media (forced-colors: active)'));
  assert.match(forced, /\.project-tab-placeholder \{[^}]*border-color: Highlight;[^}]*background: transparent;[^}]*\}/s);
  assert.match(forced, /\.drag-ghost \{ box-shadow: none !important; \}/);
  assert.match(forced, /\.project-strip\.is-drag-invalid \.drag-ghost \{ opacity: \.55; \}/);
  assert.match(forced, /\.project-strip\.is-drag-invalid \.project-tab-placeholder \{[^}]*border-color: GrayText;[^}]*\}/s);
  assert.match(forced, /\.project-strip \.drag-ghost\.project-tab \{[^}]*outline: 2px solid Highlight;[^}]*\}/s);
});

test('save/reset responses adopt fresh recent membership before rendering the server order, so projects created in another tab appear immediately', () => {
  const adopt = functionBody(clientSource, 'adoptProjectOrderFields');
  assert.match(adopt, /const hasRecent = Array\.isArray\(payload\?\.recentWorkspaces\);/);
  assert.match(adopt, /const hasOrder = Array\.isArray\(payload\?\.projectOrder\);/);
  assert.match(adopt, /if \(hasRecent\) applyRecentWorkspaces\(payload\.recentWorkspaces\);/);
  assert.match(adopt, /if \(hasOrder\) projectOrder = sanitizeProjectOrder\(payload\.projectOrder\);/);
  assert.match(adopt, /if \(hasRecent\) renderRecentRoots\(\);\s*renderProjectTabs\(\);/);
  assert.ok(
    adopt.indexOf('applyRecentWorkspaces(payload.recentWorkspaces)')
      < adopt.indexOf('projectOrder = sanitizeProjectOrder(payload.projectOrder)')
      && adopt.indexOf('projectOrder = sanitizeProjectOrder(payload.projectOrder)')
      < adopt.indexOf('renderRecentRoots();'),
    'both state fields are updated before the single render of the complete list',
  );
  assert.equal((adopt.match(/renderProjectTabs\(\);/g) || []).length, 1, 'no intermediate render under the old order can start a reverse scroll animation');
  assert.doesNotMatch(adopt, /setRecentWorkspaces\(|setProjectOrder\(/, 'setters would render an intermediate stale-order view');
  const setRecent = functionBody(clientSource, 'setRecentWorkspaces');
  assert.match(setRecent, /applyRecentWorkspaces\(list\);\s*renderRecentRoots\(\);\s*renderProjectTabs\(\);/);
  const applyRecent = functionBody(clientSource, 'applyRecentWorkspaces');
  assert.match(applyRecent, /recentWorkspacesRequestId \+= 1;/);
  assert.match(applyRecent, /recentWorkspaces = Array\.isArray\(list\)/);

  const helper = functionBody(clientSource, 'commitProjectOrder');
  assert.ok(helper.indexOf('adoptProjectOrderFields(result);') < helper.indexOf('onSuccess?.(result);'), 'adoption happens only after the success response is accepted and before callers announce success');
  const beforeResponse = helper.slice(0, helper.indexOf('const result = await request();'));
  assert.doesNotMatch(beforeResponse, /adoptProjectOrderFields\(|applyRecentWorkspaces\(|setRecentWorkspaces\(|setProjectOrder\(/, 'no optimistic membership or order update');

  for (const name of ['resetProjectOrderToDefault', 'moveProjectTabWithKeyboard', 'saveProjectDragOrder']) {
    assert.match(functionBody(clientSource, name), /commitProjectOrder\(/, `${name} adopts membership through the shared helper`);
  }
  assert.equal((functionBody(clientSource, 'restoreSessionState').match(/adoptProjectOrderFields\(restored\);/g) || []).length, 2, 'both session restore paths adopt both fields');
  for (const name of ['switchWorkspaceRoot', 'applyExternalRoot']) {
    assert.match(functionBody(clientSource, name), /adoptProjectOrderFields\(result\);/, `${name} adopts both fields from the response`);
  }
  assert.match(functionBody(clientSource, 'removeRecentRoot'), /adoptProjectOrderFields\(\{ recentWorkspaces: result\.workspaces, projectOrder: result\.projectOrder \}\);/);
  assert.doesNotMatch(clientSource, /setProjectOrder\(result\.projectOrder\)|setProjectOrder\(restored\.projectOrder\)/, 'no response handler bypasses the shared adoption helper');
});

test('tab order consumers share tabOrderContext and setProjectOrder uses the shared sanitizeProjectOrder contract', () => {
  const context = functionBody(clientSource, 'tabOrderContext');
  assert.match(context, /return \{\s*order: projectOrder,\s*recentWorkspaces,\s*currentRoot: snapshot\?\.root,\s*\};/);
  for (const name of ['renderProjectTabs', 'updateResetProjectOrderMenuItem', 'moveProjectTabWithKeyboard', 'saveProjectDragOrder']) {
    const body = functionBody(clientSource, name);
    assert.doesNotMatch(body, /currentRoot: snapshot\?\.root/, `${name} does not rebuild the order context fields inline`);
  }
  assert.equal((functionBody(clientSource, 'renderProjectTabs').match(/tabOrderContext\(\)/g) || []).length, 1);
  assert.equal((functionBody(clientSource, 'updateResetProjectOrderMenuItem').match(/shouldShowResetProjectOrder\(tabOrderContext\(\)\)/g) || []).length, 1);
  assert.equal((functionBody(clientSource, 'moveProjectTabWithKeyboard').match(/tabOrderContext\(\)/g) || []).length, 2, 'move and confirmed-result reads share the same bundle');
  assert.equal((functionBody(clientSource, 'saveProjectDragOrder').match(/tabOrderContext\(\)/g) || []).length, 1);

  const setOrder = functionBody(clientSource, 'setProjectOrder');
  assert.match(setOrder, /projectOrder = sanitizeProjectOrder\(list\);/);
  assert.match(setOrder, /renderProjectTabs\(\);/);
  assert.doesNotMatch(setOrder, /\.trim\(|\.filter\(|\.toLowerCase\(|\.toLocaleLowerCase\(|new Set\(/, 'sanitization stays in the shared browser-safe model');
});

test('removal pending state uses the shared case-sensitive project identity on POSIX and keeps Windows/drive-letter behavior', () => {
  assert.doesNotMatch(clientSource, /recentWorkspaceKey/, 'the lowercasing removal key is removed');
  const render = functionBody(clientSource, 'renderProjectTabs');
  assert.match(render, /removeButton\.disabled = removingRecentKeys\.has\(projectRootKey\(tab\.root\)\);/);
  const pills = functionBody(clientSource, 'renderRecentRoots');
  assert.match(pills, /removeButton\.disabled = removingRecentKeys\.has\(projectRootKey\(item\)\);/);
  const remove = functionBody(clientSource, 'removeRecentRoot');
  assert.match(remove, /const key = projectRootKey\(root\);/);
  assert.match(remove, /removingRecentKeys\.add\(key\);/);
  assert.match(remove, /removingRecentKeys\.delete\(key\);/);
  for (const body of [render, pills, remove]) {
    assert.doesNotMatch(body, /toLowerCase\(|toLocaleLowerCase\(/, 'pending keys must not lowercase POSIX paths');
  }
});
