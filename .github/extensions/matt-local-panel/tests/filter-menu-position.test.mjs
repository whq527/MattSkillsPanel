import assert from 'node:assert/strict';
import test from 'node:test';

import { placeCardFilterMenu } from '../filter-menu-position.mjs';

test('places the more menu below its toolbar inside the list panel width', () => {
  assert.deepEqual(
    placeCardFilterMenu({
      anchor: { left: 60, bottom: 150, width: 480 },
      viewport: { width: 1440, height: 900 },
    }),
    { left: 60, top: 154, width: 480, maxHeight: 738 },
  );
});

test('clamps the more menu to narrow viewports instead of letting it clip on the right', () => {
  assert.deepEqual(
    placeCardFilterMenu({
      anchor: { left: 300, bottom: 300, width: 480 },
      viewport: { width: 360, height: 640 },
    }),
    { left: 8, top: 304, width: 344, maxHeight: 328 },
  );
});

test('keeps a usable menu height when the toolbar sits near the bottom of a short viewport', () => {
  const placed = placeCardFilterMenu({
    anchor: { left: 20, bottom: 580, width: 300 },
    viewport: { width: 800, height: 600 },
  });
  assert.equal(placed.top, 472);
  assert.equal(placed.maxHeight, 120);
  assert.ok(placed.top + placed.maxHeight <= 600 - 8);
});
