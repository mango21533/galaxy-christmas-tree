import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import {
  NewYearCountdown,
  formatCountdown,
  getCountdownState,
  parseCountdownOption,
  splitDuration,
} from '../src/ui/NewYearCountdown.js';

const local = (y, m, d, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s, 0);

function mockElement() {
  const set = new Set(['hidden']);
  return {
    textContent: '',
    classList: {
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
      contains: (c) => set.has(c),
      toggle: (c, on) => {
        if (on) set.add(c);
        else set.delete(c);
      },
    },
    set: () => set,
  };
}

test('countdown appears only on New Year Eve evening through midnight celebration', () => {
  assert.equal(getCountdownState(local(2026, 12, 30, 23, 0)).visible, false);
  assert.equal(getCountdownState(local(2026, 12, 31, 17, 59, 59)).visible, false);

  const start = getCountdownState(local(2026, 12, 31, 18, 0, 0));
  assert.equal(start.visible, true);
  assert.equal(start.phase, 'countdown');
  assert.equal(formatCountdown(start.parts), '06:00:00');
  assert.equal(start.urgent, false);

  const urgent = getCountdownState(local(2026, 12, 31, 23, 59, 51));
  assert.equal(urgent.phase, 'countdown');
  assert.equal(formatCountdown(urgent.parts), '00:00:09');
  assert.equal(urgent.urgent, true);

  const midnight = getCountdownState(local(2027, 1, 1, 0, 0, 0));
  assert.equal(midnight.visible, true);
  assert.equal(midnight.phase, 'celebrate');
  assert.equal(midnight.remainingMs, 0);

  assert.equal(getCountdownState(local(2027, 1, 1, 0, 0, 12)).visible, true);
  assert.equal(getCountdownState(local(2027, 1, 1, 0, 0, 13)).visible, false);
  assert.equal(getCountdownState(local(2027, 1, 2, 12, 0)).visible, false);
});

test('force option shows real countdown outside the window', () => {
  const state = getCountdownState(local(2026, 12, 29, 23, 0), { force: true });
  assert.equal(state.visible, true);
  assert.equal(state.force, true);
  assert.equal(state.phase, 'countdown');
  assert.ok(state.parts.hours > 24);
});

test('duration formatting pads every segment', () => {
  assert.deepEqual(splitDuration(0), { hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(splitDuration(1000), { hours: 0, minutes: 0, seconds: 1 });
  assert.equal(formatCountdown({ hours: 1, minutes: 2, seconds: 3 }), '01:02:03');
  assert.equal(formatCountdown(splitDuration(3661_000)), '01:01:01');
});

test('URL option parsing supports force and demo', () => {
  assert.deepEqual(parseCountdownOption(''), { demo: false, force: false });
  assert.deepEqual(parseCountdownOption('?countdown=1'), { demo: false, force: true });
  assert.deepEqual(parseCountdownOption('?s=abc&countdown=show'), { demo: false, force: true });
  assert.deepEqual(parseCountdownOption('?countdown=demo'), { demo: true, force: false });
});

test('demo hides after midnight celebration just like the real show', () => {
  const start = Date.now();
  const mid = getCountdownState(new Date(), { demo: true, demoStartMs: start - 6_000 });
  assert.equal(mid.phase, 'countdown');
  assert.equal(mid.urgent, true);

  const afterMidnight = getCountdownState(new Date(), {
    demo: true, demoStartMs: start - 16_000,
  });
  assert.equal(afterMidnight.phase, 'celebrate');
  assert.equal(afterMidnight.visible, true);

  const afterCelebrate = getCountdownState(new Date(), {
    demo: true, demoStartMs: start - 28_000,
  });
  assert.equal(afterCelebrate.phase, 'hidden');
  assert.equal(afterCelebrate.visible, false);
});

test('controller renders digits, celebrates once at midnight, and can be dismissed', () => {
  const prevRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => cb();
  try {
    const element = mockElement();
    const digits = mockElement();
    const label = mockElement();
    const sub = mockElement();
    let now = local(2026, 12, 31, 23, 59, 58);
    const onMidnight = mock.fn();
    const countdown = new NewYearCountdown({
      element,
      digitsElement: digits,
      labelElement: label,
      subElement: sub,
      now: () => now,
      onMidnight,
    });

    countdown.tick();
    assert.equal(element.classList.contains('hidden'), false);
    assert.equal(element.classList.contains('is-visible'), true);
    assert.equal(digits.textContent, '00:00:02');
    assert.equal(label.textContent, '距离 2027 还有');
    assert.equal(element.classList.contains('is-urgent'), true);
    assert.equal(element.classList.contains('is-fullscreen'), true);
    assert.match(sub.textContent, /最后 10 秒/);

    now = local(2027, 1, 1, 0, 0, 0);
    countdown.tick();
    countdown.tick();
    assert.equal(digits.textContent, '2027');
    assert.equal(label.textContent, '跨入 2027');
    assert.equal(element.classList.contains('is-celebrate'), true);
    assert.equal(element.classList.contains('is-fullscreen'), true);
    assert.equal(element.classList.contains('is-urgent'), false);
    assert.equal(onMidnight.mock.callCount(), 1);

    now = local(2027, 1, 1, 0, 0, 13);
    countdown.tick();
    assert.equal(element.classList.contains('hidden'), true);
    assert.equal(element.classList.contains('is-visible'), false);

    countdown.dismiss();
    assert.equal(element.classList.contains('hidden'), true);
  } finally {
    globalThis.requestAnimationFrame = prevRaf;
  }
});

test('fullscreen only engages in the final ten seconds and stays transparent at midnight', () => {
  const prevRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => cb();
  try {
    const element = mockElement();
    const digits = mockElement();
    const label = mockElement();
    const sub = mockElement();
    let now = local(2026, 12, 31, 23, 59, 45);
    const onMidnight = mock.fn();
    const countdown = new NewYearCountdown({
      element,
      digitsElement: digits,
      labelElement: label,
      subElement: sub,
      now: () => now,
      onMidnight,
    });

    countdown.tick();
    assert.equal(element.classList.contains('is-fullscreen'), false);
    assert.equal(element.classList.contains('is-urgent'), false);
    assert.equal(digits.textContent, '00:00:15');

    now = local(2026, 12, 31, 23, 59, 50);
    countdown.tick();
    assert.equal(digits.textContent, '00:00:10');
    assert.equal(element.classList.contains('is-fullscreen'), true);
    assert.equal(element.classList.contains('is-urgent'), true);
    assert.equal(onMidnight.mock.callCount(), 0);

    now = local(2026, 12, 31, 23, 59, 59);
    countdown.tick();
    assert.equal(digits.textContent, '00:00:01');

    now = local(2027, 1, 1, 0, 0, 0);
    countdown.tick();
    assert.equal(element.classList.contains('is-celebrate'), true);
    assert.equal(element.classList.contains('is-fullscreen'), true);
    assert.equal(element.classList.contains('is-urgent'), false);
    assert.equal(onMidnight.mock.callCount(), 1);
  } finally {
    globalThis.requestAnimationFrame = prevRaf;
  }
});

test('onTick fires once per displayed second and marks the final ten seconds', () => {
  const prevRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => cb();
  try {
    const element = mockElement();
    const digits = mockElement();
    const label = mockElement();
    const sub = mockElement();
    let now = local(2026, 12, 31, 23, 59, 12);
    const ticks = [];
    const countdown = new NewYearCountdown({
      element,
      digitsElement: digits,
      labelElement: label,
      subElement: sub,
      now: () => now,
      onTick: (info) => ticks.push(info),
    });

    countdown.tick();
    countdown.tick(); // 同一秒不重复触发
    assert.equal(ticks.length, 1);
    assert.equal(ticks[0].parts.seconds, 48);
    assert.equal(ticks[0].urgent, false);

    now = local(2026, 12, 31, 23, 59, 50);
    countdown.tick();
    assert.equal(ticks.length, 2);
    assert.equal(ticks[1].parts.seconds, 10);
    assert.equal(ticks[1].urgent, true);

    now = local(2027, 1, 1, 0, 0, 0);
    countdown.tick();
    assert.equal(ticks.length, 2); // 零点由 onMidnight 单独处理
  } finally {
    globalThis.requestAnimationFrame = prevRaf;
  }
});
