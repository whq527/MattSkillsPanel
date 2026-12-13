import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BACK_TO_PARENT_BOTTOM_MARGIN,
  BACK_TO_PARENT_BUTTON_SIZE,
  BACK_TO_PARENT_GUTTER_GAP,
  BACK_TO_PARENT_STACK_GAP,
  computeBackToParentScrollTop,
  computeJumpToLastChildScrollTop,
  formatBackToParentLabel,
  formatJumpToLastChildLabel,
  resolveBackToParentTarget,
  resolveGroupParentTarget,
  resolveScrollBehavior,
} from '../back-to-parent.mjs';

const VIEWPORT = { top: 100, bottom: 700, left: 20, right: 420 };

test('hides both buttons when expanded parent and all children fit completely in viewport', () => {
  const target = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      parentId: 'spec-short',
      parentTitle: '短分组',
      expanded: true,
      childCount: 2,
      groupTop: 108,
      parentBottom: 240,
      childListTop: 248,
      childListBottom: 520,
      childContentLeft: 72,
    }],
  });
  assert.equal(target, null);
});

test('shows only jump-to-last-child button while parent is visible but child list extends below viewport', () => {
  const target = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      parentId: 'spec-a',
      parentTitle: '规格 A',
      expanded: true,
      childCount: 12,
      groupTop: 108,
      parentBottom: 240,
      childListTop: 248,
      childListBottom: 1400,
      childContentLeft: 72,
    }],
  });
  assert.ok(target);
  assert.equal(target.parentId, 'spec-a');
  assert.equal(target.showUp, false);
  assert.equal(target.showDown, true);
  assert.equal(target.bottomLabel, '跳到末尾子票：规格 A');
  assert.equal(target.top, VIEWPORT.bottom - BACK_TO_PARENT_BOTTOM_MARGIN - BACK_TO_PARENT_BUTTON_SIZE);
  assert.equal(target.left, 72 - BACK_TO_PARENT_BUTTON_SIZE - BACK_TO_PARENT_GUTTER_GAP);
});

test('hides buttons for collapsed or empty child lists even when parent scrolled past top', () => {
  const target = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [
      {
        parentId: 'spec-collapsed',
        parentTitle: '已收起',
        expanded: false,
        childCount: 8,
        groupTop: -200,
        parentBottom: -60,
        childListTop: -50,
        childListBottom: 900,
        childContentLeft: 72,
      },
      {
        parentId: 'spec-empty',
        parentTitle: '无子票',
        expanded: true,
        childCount: 0,
        groupTop: -120,
        parentBottom: -20,
        childListTop: -10,
        childListBottom: 500,
        childContentLeft: 72,
      },
    ],
  });
  assert.equal(target, null);
});

test('shows both stacked buttons in middle of expanded child list', () => {
  const target = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      parentId: 'spec-a',
      parentTitle: '本地面板规格',
      expanded: true,
      childCount: 20,
      groupTop: -320,
      parentBottom: -180,
      childListTop: -172,
      childListBottom: 1500,
      childContentLeft: 72,
    }],
  });

  const expectedStackHeight = BACK_TO_PARENT_BUTTON_SIZE * 2 + BACK_TO_PARENT_STACK_GAP;
  assert.ok(target);
  assert.equal(target.parentId, 'spec-a');
  assert.equal(target.showUp, true);
  assert.equal(target.showDown, true);
  assert.equal(target.label, '回到父票：本地面板规格');
  assert.equal(target.bottomLabel, '跳到末尾子票：本地面板规格');
  assert.equal(target.top, VIEWPORT.bottom - BACK_TO_PARENT_BOTTOM_MARGIN - expectedStackHeight);
  assert.equal(target.left, 72 - BACK_TO_PARENT_BUTTON_SIZE - BACK_TO_PARENT_GUTTER_GAP);
  assert.ok(target.left + BACK_TO_PARENT_BUTTON_SIZE <= 72 - BACK_TO_PARENT_GUTTER_GAP);
  assert.ok(target.left >= VIEWPORT.left);
});

test('shows only back-to-parent button at bottom of child list and clamps vertically as it exits', () => {
  const atBottom = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      parentId: 'spec-a',
      parentTitle: '规格 A',
      expanded: true,
      childCount: 6,
      groupTop: -900,
      parentBottom: -760,
      childListTop: -752,
      childListBottom: 688,
      childContentLeft: 72,
    }],
  });
  assert.ok(atBottom);
  assert.equal(atBottom.showUp, true);
  assert.equal(atBottom.showDown, false);
  assert.equal(atBottom.top, 688 - BACK_TO_PARENT_BUTTON_SIZE);

  const exiting = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      parentId: 'spec-a',
      parentTitle: '规格 A',
      expanded: true,
      childCount: 6,
      groupTop: -900,
      parentBottom: -760,
      childListTop: -752,
      childListBottom: 220,
      childContentLeft: 72,
    }],
  });
  assert.ok(exiting);
  assert.equal(exiting.showUp, true);
  assert.equal(exiting.showDown, false);
  assert.equal(exiting.top, 220 - BACK_TO_PARENT_BUTTON_SIZE);

  const exited = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      parentId: 'spec-a',
      parentTitle: '规格 A',
      expanded: true,
      childCount: 6,
      groupTop: -1000,
      parentBottom: -860,
      childListTop: -852,
      childListBottom: VIEWPORT.top + BACK_TO_PARENT_BUTTON_SIZE - 1,
      childContentLeft: 72,
    }],
  });
  assert.equal(exited, null);
});

test('switches target cleanly across multiple expanded groups by largest visible child-list slice', () => {
  // 分组 A 已离开可视区，分组 B 的子票列表延伸到可视区底部之外 -> 切换到分组 B（仅 ↓）。
  const enteringSecond = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [
      {
        parentId: 'spec-a',
        parentTitle: '规格 A',
        expanded: true,
        childCount: 10,
        groupTop: -800,
        parentBottom: -680,
        childListTop: -670,
        childListBottom: 90,
        childContentLeft: 72,
      },
      {
        parentId: 'spec-b',
        parentTitle: '规格 B',
        expanded: true,
        childCount: 10,
        groupTop: 110,
        parentBottom: 240,
        childListTop: 248,
        childListBottom: 1200,
        childContentLeft: 72,
      },
    ],
  });
  assert.ok(enteringSecond);
  assert.equal(enteringSecond.parentId, 'spec-b');
  assert.equal(enteringSecond.showUp, false);
  assert.equal(enteringSecond.showDown, true);

  // 分组 A 尾巴占 350px，分组 B 头部仅露出 52px -> 归属可见区域更大的分组 A（仅 ↑）。
  const mostlyFirst = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [
      {
        parentId: 'spec-a',
        parentTitle: '规格 A',
        expanded: true,
        childCount: 10,
        groupTop: -600,
        parentBottom: -480,
        childListTop: -472,
        childListBottom: 450,
        childContentLeft: 72,
      },
      {
        parentId: 'spec-b',
        parentTitle: '规格 B',
        expanded: true,
        childCount: 10,
        groupTop: 510,
        parentBottom: 640,
        childListTop: 648,
        childListBottom: 1600,
        childContentLeft: 72,
      },
    ],
  });
  assert.ok(mostlyFirst);
  assert.equal(mostlyFirst.parentId, 'spec-a');
  assert.equal(mostlyFirst.showUp, true);
  assert.equal(mostlyFirst.showDown, false);

  // 继续向下滚：分组 B 的父票也滚出顶部 -> 分组 B 同时显示 ↑ 与 ↓。
  const secondGroup = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [
      {
        parentId: 'spec-a',
        parentTitle: '规格 A',
        expanded: true,
        childCount: 10,
        groupTop: -1200,
        parentBottom: -1080,
        childListTop: -1070,
        childListBottom: -310,
        childContentLeft: 72,
      },
      {
        parentId: 'spec-b',
        parentTitle: '规格 B',
        expanded: true,
        childCount: 10,
        groupTop: -290,
        parentBottom: -150,
        childListTop: -142,
        childListBottom: 820,
        childContentLeft: 72,
      },
    ],
  });
  assert.ok(secondGroup);
  assert.equal(secondGroup.parentId, 'spec-b');
  assert.equal(secondGroup.showUp, true);
  assert.equal(secondGroup.showDown, true);
  assert.equal(secondGroup.label, '回到父票：规格 B');
  assert.equal(secondGroup.bottomLabel, '跳到末尾子票：规格 B');
});

test('handles filtered hidden parent card where heading bottom acts as parent anchor', () => {
  const target = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      parentId: 'spec-filtered',
      parentTitle: '仅子票命中筛选',
      expanded: true,
      childCount: 5,
      groupTop: -40,
      parentBottom: 100, // 标题底边刚好滚出可视区顶部
      childListTop: 108,
      childListBottom: 760,
      childContentLeft: 64,
    }],
  });
  assert.ok(target);
  assert.equal(target.parentId, 'spec-filtered');
  assert.equal(target.showUp, true);
  assert.equal(target.showDown, true);
  assert.equal(target.label, '回到父票：仅子票命中筛选');
});

test('clamps horizontal left inset on very narrow viewports and formats empty titles safely', () => {
  assert.equal(formatBackToParentLabel(''), '回到父票');
  assert.equal(formatBackToParentLabel('   '), '回到父票');
  assert.equal(formatBackToParentLabel('  标题  '), '回到父票：标题');
  assert.equal(formatJumpToLastChildLabel(''), '跳到末尾子票');
  assert.equal(formatJumpToLastChildLabel('   '), '跳到末尾子票');
  assert.equal(formatJumpToLastChildLabel('  标题  '), '跳到末尾子票：标题');

  const narrowViewport = { top: 0, bottom: 600, left: 10, right: 310 };
  const target = resolveBackToParentTarget({
    viewport: narrowViewport,
    groups: [{
      parentId: 'spec-narrow',
      parentTitle: '',
      expanded: true,
      childCount: 4,
      groupTop: -200,
      parentBottom: -80,
      childListTop: -72,
      childListBottom: 500,
      childContentLeft: 24,
    }],
  });
  assert.ok(target);
  assert.equal(target.label, '回到父票');
  assert.equal(target.bottomLabel, '跳到末尾子票');
  assert.equal(target.left, narrowViewport.left + 4);
});

test('computes target scrollTop for back-to-parent and jump-to-last-child across wide and narrow layouts', () => {
  // 宽版面 .list-scroll 回到父票
  assert.equal(
    computeBackToParentScrollTop({ currentScrollTop: 1200, viewportTop: 120, groupTop: -180 }),
    892,
  );
  // 窄版面 window 回到父票
  assert.equal(
    computeBackToParentScrollTop({ currentScrollTop: 900, viewportTop: 0, groupTop: -250 }),
    642,
  );
  // 不小于 0
  assert.equal(
    computeBackToParentScrollTop({ currentScrollTop: 100, viewportTop: 120, groupTop: -100 }),
    0,
  );

  // 宽版面 .list-scroll 跳到末尾子票（卡片低于视口高度：底边对齐视口底边留白 12px）
  assert.equal(
    computeJumpToLastChildScrollTop({
      currentScrollTop: 0,
      viewportTop: 100,
      viewportBottom: 700,
      targetTop: 1800,
      targetBottom: 1900,
    }),
    1212,
  );
  // 窄版面 window 跳到末尾子票
  assert.equal(
    computeJumpToLastChildScrollTop({
      currentScrollTop: 100,
      viewportTop: 0,
      viewportBottom: 700,
      targetTop: 1800,
      targetBottom: 1900,
    }),
    1312,
  );
  // 末尾子票卡片本身高于视口：对齐卡片顶部，避免标题被截断
  assert.equal(
    computeJumpToLastChildScrollTop({
      currentScrollTop: 200,
      viewportTop: 100,
      viewportBottom: 400,
      targetTop: 900,
      targetBottom: 1400,
    }),
    992,
  );

  assert.equal(resolveScrollBehavior(false), 'smooth');
  assert.equal(resolveScrollBehavior(true), 'auto');
});

test('resolves actual parentId in dual-parent folder groups when a child ticket is selected', () => {
  const parents = [
    { id: 'parent:.scratch/deploy/spec.md', title: '部署规格' },
    { id: 'parent:.scratch/deploy/map.md', title: '部署探索地图' },
  ];

  // 选中归属 map 的子票时，目标应精确指向 map 父卡并标记选中。
  assert.deepEqual(
    resolveGroupParentTarget({
      groupKey: 'feature:deploy',
      parents,
      selectedChild: { id: 'ticket:r1', parentId: 'parent:.scratch/deploy/map.md' },
      fallbackTitle: 'deploy',
    }),
    {
      groupKey: 'feature:deploy',
      parentId: 'parent:.scratch/deploy/map.md',
      parentTitle: '部署探索地图',
      shouldSelect: true,
    },
  );

  // 未选中该大框子票时，回落到大框首张可见父卡（spec），不强行选中。
  assert.deepEqual(
    resolveGroupParentTarget({
      groupKey: 'feature:deploy',
      parents,
      selectedChild: null,
      fallbackTitle: 'deploy',
    }),
    {
      groupKey: 'feature:deploy',
      parentId: 'parent:.scratch/deploy/spec.md',
      parentTitle: '部署规格',
      shouldSelect: false,
    },
  );

  const navTarget = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      groupKey: 'feature:deploy',
      parentId: 'parent:.scratch/deploy/map.md',
      parentTitle: '部署探索地图',
      groupTitle: 'deploy',
      shouldSelect: true,
      expanded: true,
      childCount: 8,
      groupTop: -400,
      parentBottom: -120,
      childListTop: -112,
      childListBottom: 950,
      childContentLeft: 72,
    }],
  });
  assert.ok(navTarget);
  assert.equal(navTarget.groupKey, 'feature:deploy');
  assert.equal(navTarget.parentId, 'parent:.scratch/deploy/map.md');
  assert.equal(navTarget.shouldSelect, true);
  assert.equal(navTarget.label, '回到父票：部署探索地图');
  assert.equal(navTarget.bottomLabel, '跳到末尾子票：deploy');
});

test('carries the parent type visual through the nav target without changing labels', () => {
  const target = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      groupKey: 'feature:deploy',
      parentId: 'parent:.scratch/deploy/map.md',
      parentTitle: '部署探索地图',
      parentKind: 'map',
      shouldSelect: true,
      expanded: true,
      childCount: 8,
      groupTop: -400,
      parentBottom: -120,
      childListTop: -112,
      childListBottom: 950,
      childContentLeft: 72,
    }],
  });
  // 图标只加视觉层：label 仍是纯文本，供 aria-label 原样使用。
  assert.equal(target.label, '回到父票：部署探索地图');
  assert.equal(target.type.key, 'map');
  assert.equal(target.type.label, '探索地图');
  assert.equal(target.type.tone, 'accent');
  assert.equal(typeof target.type.icon, 'string');
});

test('falls back to unclassified for a virtual parent without a ticket type', () => {
  const target = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      groupKey: 'feature:deploy',
      parentId: 'virtual:deploy',
      parentTitle: '归属未确定',
      parentKind: 'virtual-parent',
      shouldSelect: false,
      expanded: true,
      childCount: 4,
      groupTop: -400,
      parentBottom: -120,
      childListTop: -112,
      childListBottom: 950,
      childContentLeft: 72,
    }],
  });
  assert.ok(target);
  assert.equal(target.type.key, 'unclassified');
  assert.equal(target.type.label, '未分类票据');
});

test('falls back to the first visible parent kind when the parent card is filtered away', () => {
  const target = resolveBackToParentTarget({
    viewport: VIEWPORT,
    groups: [{
      groupKey: 'feature:deploy',
      parentId: 'feature:deploy',
      parentTitle: 'deploy',
      parentKind: 'map',
      shouldSelect: false,
      expanded: true,
      childCount: 4,
      groupTop: -400,
      parentBottom: -120,
      childListTop: -112,
      childListBottom: 950,
      childContentLeft: 72,
    }],
  });
  assert.ok(target);
  assert.equal(target.type.key, 'map');
});

test('the wide layout shows the parent short name while the narrow one keeps a 28px icon button', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const rule = (selector, from = 0) => {
    const start = css.indexOf(`${selector} {`, from);
    assert.ok(start >= 0, `styles.css 缺少 ${selector}`);
    return css.slice(start, css.indexOf('}', start));
  };

  // 宽版面：按钮仍是 28×28 的定位锚点（左空隙只有 6px，放宽会压住子卡），
  // 父票短名靠按钮外侧的绝对定位胶囊显示，因此 width 必须恒为 28px。
  const wide = rule('.back-to-parent-button');
  assert.match(wide, /width: 28px;/);
  assert.match(wide, /min-width: 28px;/);
  assert.match(wide, /height: 28px;/);
  assert.match(wide, /position: relative;/);
  // 只匹配行首的宽版面规则，跳过 .child-nav-controls--fixed 前缀的那条窄屏覆盖。
  const wideLabel = css.match(/\n\.back-to-parent-button \.nav-label \{([^}]*)\}/)?.[1];
  assert.ok(wideLabel, 'styles.css 缺少宽版面的 .nav-label 规则');
  assert.match(wideLabel, /position: absolute;/);
  assert.match(wideLabel, /left: calc\(100% \+ 4px\);/);
  assert.doesNotMatch(wideLabel, /clip: rect/, '宽版面的短名不能视觉隐藏');
  assert.match(wideLabel, /pointer-events: none;/);

  // 窄版面：.child-nav-controls--fixed（client.js 在 max-width: 800px 时加上）把短名退回视觉隐藏。
  const narrowLabel = rule('.child-nav-controls--fixed .back-to-parent-button .nav-label');
  assert.match(narrowLabel, /clip: rect\(0, 0, 0, 0\)/);
  // CSS 兜底同样在 800px 媒体查询里覆盖，不依赖 JS 加类。
  const media = css.slice(css.indexOf('@media (max-width: 800px) {'));
  assert.match(media, /\.child-nav-controls \.back-to-parent-button \.nav-label \{[^}]*clip: rect/);
  assert.equal(BACK_TO_PARENT_BUTTON_SIZE, 28);
});
