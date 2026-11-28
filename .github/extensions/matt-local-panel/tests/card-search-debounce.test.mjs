import assert from 'node:assert/strict';
import test from 'node:test';
import { BODY_SEARCH_DEBOUNCE_MS, createDebounce } from '../card-search-debounce.mjs';

function fakeClock() {
  const timers = new Map();
  let nextId = 1;
  let now = 0;
  const scheduled = [];
  return {
    setTimeout(fn, delay) {
      const id = nextId++;
      timers.set(id, { fn, at: now + delay });
      scheduled.push(delay);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.fn();
        }
      }
    },
    get pending() {
      return timers.size;
    },
    scheduled,
  };
}

function installClock(t) {
  const clock = fakeClock();
  const originals = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  globalThis.setTimeout = (fn, delay) => clock.setTimeout(fn, delay);
  globalThis.clearTimeout = (id) => clock.clearTimeout(id);
  t.after(() => {
    globalThis.setTimeout = originals.setTimeout;
    globalThis.clearTimeout = originals.clearTimeout;
  });
  return clock;
}

test('typing fast runs the search once, after the pause', (t) => {
  const clock = installClock(t);
  let runs = 0;
  const debounce = createDebounce(BODY_SEARCH_DEBOUNCE_MS, () => { runs += 1; });

  for (const delay of [40, 60, 90, 100]) {
    debounce.schedule();
    clock.advance(delay);
    assert.equal(runs, 0, 'a keystroke before the pause must not fire');
  }
  assert.deepEqual(clock.scheduled, [250, 250, 250, 250]);
  clock.advance(BODY_SEARCH_DEBOUNCE_MS);
  assert.equal(runs, 1);
  assert.equal(clock.pending, 0);
});

test('clearing or switching mode cancels an in-flight pause, and flush runs it at once', (t) => {
  const clock = installClock(t);
  let runs = 0;
  const debounce = createDebounce(BODY_SEARCH_DEBOUNCE_MS, () => { runs += 1; });

  debounce.schedule();
  assert.equal(debounce.isPending(), true);
  assert.equal(debounce.cancel(), true);
  assert.equal(debounce.cancel(), false, 'cancelling twice is harmless');
  clock.advance(BODY_SEARCH_DEBOUNCE_MS);
  assert.equal(runs, 0, 'a cancelled pause never fires');

  debounce.schedule();
  assert.equal(debounce.flush(), true);
  assert.equal(runs, 1, 'flush runs immediately');
  clock.advance(BODY_SEARCH_DEBOUNCE_MS);
  assert.equal(runs, 1, 'the cancelled timer does not fire a second time');
  assert.equal(debounce.flush(), false, 'nothing left to flush');
});
