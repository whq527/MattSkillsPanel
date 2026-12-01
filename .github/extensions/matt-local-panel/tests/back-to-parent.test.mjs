import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BACK_TO_PARENT_BOTTOM_MARGIN,
  BACK_TO_PARENT_BUTTON_SIZE,
  BACK_TO_PARENT_GUTTER_GAP,
  computeBackToParentScrollTop,
  formatBackToParentLabel,
  resolveBackToParentTarget,
  resolveScrollBehavior,
} from '../back-to-parent.mjs';

const VIEWPORT = { top: 100, bottom: 700, left: 20, right: 420 };

test('hides button while expanded parent is still visible in viewport', () => {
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
  assert.equal(target, null);
});

test('hides button for collapsed or empty child lists even when parent scrolled past top', () => {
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

test('shows button in left gutter near bottom-left when parent scrolled out and children are in view', () => {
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

  assert.ok(target);
  assert.equal(target.parentId, 'spec-a');
  assert.equal(target.label, '回到父票：本地面板规格');
  assert.equal(target.top, VIEWPORT.bottom - BACK_TO_PARENT_BOTTOM_MARGIN - BACK_TO_PARENT_BUTTON_SIZE);
  assert.equal(target.left, 72 - BACK_TO_PARENT_BUTTON_SIZE - BACK_TO_PARENT_GUTTER_GAP);
  assert.ok(target.left + BACK_TO_PARENT_BUTTON_SIZE <= 72 - BACK_TO_PARENT_GUTTER_GAP);
  assert.ok(target.left >= VIEWPORT.left);
});

test('clamps button vertically to child-list bottom and hides when remaining child slice is too small', () => {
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

test('switches target cleanly across multiple expanded groups without overlap', () => {
  // 过渡态：分组 A 的子票已离开可视区，分组 B 的父票仍在可视区内 -> 隐藏。
  const transition = resolveBackToParentTarget({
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
  assert.equal(transition, null);

  // 继续向下滚：分组 B 的父票也滚出顶部 -> 按钮切换到分组 B。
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
  assert.equal(secondGroup.label, '回到父票：规格 B');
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
  assert.equal(target.label, '回到父票：仅子票命中筛选');
});

test('clamps horizontal left inset on very narrow viewports and formats empty titles safely', () => {
  assert.equal(formatBackToParentLabel(''), '回到父票');
  assert.equal(formatBackToParentLabel('   '), '回到父票');
  assert.equal(formatBackToParentLabel('  标题  '), '回到父票：标题');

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
  assert.equal(target.left, narrowViewport.left + 4);
});

test('computes target scrollTop for wide container and narrow window and respects reduced motion', () => {
  // 宽版面 .list-scroll
  assert.equal(
    computeBackToParentScrollTop({ currentScrollTop: 1200, viewportTop: 120, groupTop: -180 }),
    892,
  );
  // 窄版面 window
  assert.equal(
    computeBackToParentScrollTop({ currentScrollTop: 900, viewportTop: 0, groupTop: -250 }),
    642,
  );
  // 不小于 0
  assert.equal(
    computeBackToParentScrollTop({ currentScrollTop: 100, viewportTop: 120, groupTop: -100 }),
    0,
  );
  assert.equal(resolveScrollBehavior(false), 'smooth');
  assert.equal(resolveScrollBehavior(true), 'auto');
});
