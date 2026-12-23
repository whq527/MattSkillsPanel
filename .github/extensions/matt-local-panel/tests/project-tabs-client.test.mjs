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
  assert.match(clientSource, /import \{ moveProjectTabStep, NO_PROJECT_LABEL, projectRootKey, visibleProjectTabs \} from '\.\/project-tabs\.mjs';/);
  assert.match(clientSource, /import \{ directoryControlState, workspaceLabel \} from '\.\/directory-control\.mjs';/);
  assert.doesNotMatch(clientSource, /recentWorkspacesMenuOpen|recentWorkspacesMenu\b|directorySwitchButton|directoryOpenButton|directoryName\b/);
  assert.doesNotMatch(clientSource, /renderRecentWorkspacesMenu|toggleRecentWorkspacesMenu|closeRecentWorkspacesMenu/);
  for (const oldId of ['directory-switch', 'directory-name', 'directory-open', 'recent-workspaces-menu']) {
    assert.equal(indexHtml.includes(`id="${oldId}"`), false, `index.html must not keep a hidden/secondary ${oldId}`);
  }
});

test('renderProjectTabs trusts projectOrder/candidates only, labels the current tab with aria-current, and emits no later-ticket controls', () => {
  const body = functionBody(clientSource, 'renderProjectTabs');
  assert.match(body, /visibleProjectTabs\(\{\s*order: projectOrder,\s*recentWorkspaces,\s*currentRoot: snapshot\?\.root,\s*\}\)/);
  assert.match(body, /tab\.current \? 'project-tab is-current' : 'project-tab'/);
  assert.match(body, /nameButton\.title = tab\.root;/);
  assert.match(body, /if \(tab\.current\) nameButton\.setAttribute\('aria-current', 'true'\);/);
  assert.match(body, /nameButton\.setAttribute\('aria-keyshortcuts', 'Shift\+ArrowLeft Shift\+ArrowRight'\);/);
  assert.match(body, /nameButton\.type = 'button';/);
  assert.match(body, /project-strip-empty/);
  assert.match(body, /NO_PROJECT_LABEL/);
  // 04 的标签条刻意不带溢出箭头、滚动转换、拖拽/键盘重排或父目录短名提示（后续票各自补齐）；
  // 05 只补上常显移除按钮。
  for (const forbidden of ['strip-arrow', 'project-tab-parent', 'draggable', 'pointerdown', 'wheel', 'scrollIntoView']) {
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
  assert.match(switchBody, /if \(Array\.isArray\(result\.recentWorkspaces\)\) setRecentWorkspaces\(result\.recentWorkspaces\);/);
  assert.match(switchBody, /if \(Array\.isArray\(result\.projectOrder\)\) setProjectOrder\(result\.projectOrder\);/);
  assert.ok(switchBody.indexOf('setProjectOrder(result.projectOrder)') < switchBody.indexOf('renderSnapshot(result)'), 'order is adopted before tabs render the new snapshot');
  assert.match(switchBody, /appendProjectOrderError\(result\);/, 'select-root success path surfaces write failures after the notice');

  const externalBody = functionBody(clientSource, 'applyExternalRoot');
  assert.match(externalBody, /if \(Array\.isArray\(result\.projectOrder\)\) setProjectOrder\(result\.projectOrder\);/);
  assert.match(externalBody, /appendProjectOrderError\(result\);/);

  const restoreBody = functionBody(clientSource, 'restoreSessionState');
  assert.equal((restoreBody.match(/if \(Array\.isArray\(restored\.projectOrder\)\) setProjectOrder\(restored\.projectOrder\);/g) || []).length, 2, 'URL path + getSession path both adopt projectOrder');
  assert.equal((restoreBody.match(/appendProjectOrderError\(restored\);/g) || []).length, 2);

  const removeBody = functionBody(clientSource, 'removeRecentRoot');
  assert.match(removeBody, /if \(Array\.isArray\(result\.projectOrder\)\) setProjectOrder\(result\.projectOrder\);/);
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
  // 没有 04 之外的交互样式：拖拽浮层、占位回滚（06/08 再补）。
  assert.doesNotMatch(stylesSource, /drag-ghost|project-tab-placeholder|is-drag-source/);
});

test('ticket 05: renderProjectTabs emits a sibling native × only for history tabs, in name → × → next name Tab order, disabled only while pending', () => {
  const body = functionBody(clientSource, 'renderProjectTabs');
  assert.match(body, /if \(tab\.inHistory\) \{/);
  assert.match(body, /const removeButton = makeElement\('button', 'project-tab-remove', '×'\);/);
  assert.match(body, /removeButton\.type = 'button';/);
  assert.match(body, /removeButton\.title = tab\.root;/);
  assert.match(body, /removeButton\.dataset\.projectRoot = tab\.root;/);
  assert.match(body, /removeButton\.setAttribute\('aria-label', `从最近工作区移除「\$\{tab\.label\}」`\);/);
  assert.match(body, /removeButton\.disabled = removingRecentKeys\.has\(recentWorkspaceKey\(tab\.root\)\);/);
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
  const applyRecent = body.indexOf('setRecentWorkspaces(result.workspaces);');
  assert.ok(awaitCall >= 0 && applyRecent > awaitCall, 'no optimistic removal: recent history changes only after the response');
  assert.equal((body.match(/setRecentWorkspaces\(/g) || []).length, 1);
  assert.match(body, /if \(Array\.isArray\(result\.projectOrder\)\) setProjectOrder\(result\.projectOrder\);/);
  assert.match(body, /已从最近工作区移除「\$\{workspaceLabel\(root\)\}」/);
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
  assert.match(stylesSource, /button:where\(:not\(\.project-tab-name\):not\(\.project-tab-remove\)\) \{/);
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
  assert.match(clientSource, /import \{ moveProjectTabStep, NO_PROJECT_LABEL, projectRootKey, visibleProjectTabs \} from '\.\/project-tabs\.mjs';/);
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
  assert.match(body, /if \(busy \|\| projectOrderSavePending\) return;/);
  assert.match(
    body,
    /const tabs = visibleProjectTabs\(\{\s*order: projectOrder,\s*recentWorkspaces,\s*currentRoot: snapshot\?\.root,\s*\}\);/,
  );
  assert.match(body, /const step = moveProjectTabStep\(tabs\.map\(\(tab\) => tab\.root\), root, delta\);/);
  assert.ok(
    body.indexOf('if (!step) return;') > body.indexOf('moveProjectTabStep('),
    'boundary/unknown tabs return before any pending flag or save request',
  );
  const boundaryReturn = body.indexOf('if (!step) return;');
  const saveCall = body.indexOf('await host.transport.saveProjectOrder(step.order)');
  const confirmedApply = body.indexOf('setProjectOrder(result.projectOrder)');
  assert.ok(saveCall > boundaryReturn, 'only non-boundary moves send the complete next order');
  assert.ok(confirmedApply > saveCall, 'confirmed order is replaced only after save resolves');
  assert.match(body, /if \(!Array\.isArray\(result\?\.projectOrder\)\) \{/);
  const beforeSave = body.slice(0, saveCall);
  assert.doesNotMatch(beforeSave, /setProjectOrder\(|renderProjectTabs\(|setRecentWorkspaces\(|syncUrlRoot\(|switchWorkspaceRoot\(|selectRoot\(|refresh\(/, 'no optimistic reorder or unrelated state mutation before confirmation');
  const afterSave = body.slice(saveCall);
  for (const forbidden of ['switchWorkspaceRoot', 'selectRoot', 'transport.refresh', 'setRecentWorkspaces', 'syncUrlRoot', 'resetWorkspaceSelectionState', 'renderSnapshot', 'openWorkspace']) {
    assert.equal(body.includes(forbidden), false, `keyboard reorder must not call ${forbidden}`);
  }
  assert.match(body.slice(boundaryReturn, saveCall), /projectOrderSavePending = true;/);
  assert.match(afterSave, /finally \{\s*projectOrderSavePending = false;\s*\}/);
});

test('ticket 07: success and failure restore focus and visibility on the moved tab and announce the exact polite/repeatable copy', () => {
  const moveBody = functionBody(clientSource, 'moveProjectTabWithKeyboard');
  assert.match(moveBody, /const movedRoot = step\.order\[step\.index\];/);
  assert.match(moveBody, /const label = projectTabLabelText\(movedRoot\);/);
  assert.match(moveBody, /const message = `已将「\$\{label\}」向\$\{direction\}移动一位，现在第 \$\{position \+ 1\} 位，共 \$\{confirmedTabs\.length\} 个项目`;/);
  assert.match(moveBody, /announceProjectOrder\(message\);/);
  assert.match(moveBody, /catch \(error\) \{/);
  assert.match(moveBody, /renderProjectTabs\(\);\s*focusProjectTabName\(movedRoot\);\s*ensureProjectTabVisible\(movedRoot\);/);
  assert.match(moveBody, /setNotice\(detail \? `保存顺序失败，已恢复原顺序：\$\{detail\}` : '保存顺序失败，已恢复原顺序', true\);/);
  assert.match(moveBody, /announceProjectOrder\('保存顺序失败，已恢复原顺序'\);/);
  const successPart = moveBody.slice(moveBody.indexOf('setProjectOrder(result.projectOrder)'), moveBody.indexOf('} catch (error) {'));
  assert.match(successPart, /focusProjectTabName\(movedRoot\);\s*ensureProjectTabVisible\(movedRoot\);/);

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
