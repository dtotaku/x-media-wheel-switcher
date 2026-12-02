import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PREV_LABEL_RE,
  NEXT_LABEL_RE,
  normalizeDelta,
  buildCarouselStops,
  findNearestStopIndex,
  createFeedLatch,
  createGestureTracker,
  createEdgeGate,
} from '../src/core.js';

test('normalizeDelta converts line and page modes to pixel approximations', () => {
  assert.equal(normalizeDelta(100, 0), 100);
  assert.equal(normalizeDelta(3, 1), 99);
  assert.equal(normalizeDelta(-1, 2), -300);
});

test('nav button regex matches localized X labels and ignores unrelated tweet buttons', () => {
  for (const label of [
    'Previous slide',
    'Prev',
    'Slide left',
    '上一个媒体',
    '上一张幻灯片',
    '前のスライド',
  ]) {
    assert.equal(PREV_LABEL_RE.test(label), true, `Expected PREV match for: ${label}`);
    assert.equal(NEXT_LABEL_RE.test(label), false, `Unexpected NEXT match for: ${label}`);
  }
  for (const label of [
    'Next slide',
    'Next',
    'Slide right',
    '下一个媒体',
    '下一张幻灯片',
    '次のスライド',
  ]) {
    assert.equal(NEXT_LABEL_RE.test(label), true, `Expected NEXT match for: ${label}`);
    assert.equal(PREV_LABEL_RE.test(label), false, `Unexpected PREV match for: ${label}`);
  }
  for (const label of ['3 条回复。回复', '116 次点赞。点赞', '分享', 'Bookmark', 'More']) {
    assert.equal(PREV_LABEL_RE.test(label), false);
    assert.equal(NEXT_LABEL_RE.test(label), false);
  }
});

test('gesture tracker: discrete notched mouse single notch always steps 1 and resists 80px outlier latch', () => {
  const tracker = createGestureTracker({
    getFirstDelta: () => 85,
    getExtraDelta: () => 240,
  });

  // Establish 100px baseline
  assert.equal(tracker.computeSteps(100, 1, 1000), 1);
  assert.equal(tracker.computeSteps(100, 1, 1500), 1);
  assert.equal(tracker.computeSteps(100, 1, 2000), 1);

  // Single freak 80px event must NOT permanently lock baseline to 80
  assert.equal(tracker.computeSteps(80, 1, 2500), 1);

  // A 200px accelerated flick should divide by rolling median (~100), not 80
  assert.equal(tracker.computeSteps(200, 1, 2580), 2);
  assert.equal(tracker.computeSteps(300, 1, 2650), 3);

  // Switching to a 200px/notch mouse after prolonged idle (>30s) adapts baseline upward cleanly
  assert.equal(tracker.computeSteps(200, 1, 35000), 1);
  assert.equal(tracker.computeSteps(200, 1, 35300), 1);
});

test('gesture tracker: high-scroll-lines mouse (>260px/notch) and post-reset gentle roll strictly step 1', () => {
  const tracker = createGestureTracker({
    getFirstDelta: () => 85,
    getExtraDelta: () => 240,
  });

  // High Windows "lines per notch" mouse sending 480px per single gentle notch
  assert.equal(tracker.computeSteps(480, 1, 1000), 1);
  assert.equal(tracker.computeSteps(480, 1, 1600), 1);
  assert.equal(tracker.computeSteps(480, 1, 2200), 1);

  // Feed scroll calls reset() — learned baseline must survive, and next gentle notch still steps 1
  tracker.reset();
  assert.equal(tracker.computeSteps(480, 1, 4000), 1);
  assert.equal(tracker.state.discreteSamples.length, 4);
});

test('gesture tracker: smooth wheel / trackpad uses asymmetric curve (1st fast, extra +240px)', () => {
  const tracker = createGestureTracker({
    getFirstDelta: () => 85,
    getExtraDelta: () => 240,
  });

  // Gentle 210px smooth nudge (7 frames of 30px) -> strictly 1 image
  let totalSteps = 0;
  for (let i = 0; i < 7; i++) {
    totalSteps += tracker.computeSteps(30, 1, 1000 + i * 16);
  }
  assert.equal(totalSteps, 1);

  // Larger 600px swipe after pause -> 1 + floor((600 - 85) / 240) = 3 images
  let swipeSteps = 0;
  for (let i = 0; i < 12; i++) {
    swipeSteps += tracker.computeSteps(50, 1, 2000 + i * 16);
  }
  assert.equal(swipeSteps, 3);
});

test('feedLatch: holds through scrollend and slow decaying inertia tails, then releases on deliberate scroll', () => {
  const latch = createFeedLatch({
    supportsScrollEnd: true,
    getCooldownMs: () => 380,
  });

  // User starts flicking feed at t=1000
  latch.markFeedWheel(60, 1, 1000);
  latch.markPageScroll(1010);

  // Still scrolling before scrollend -> hard locked
  assert.equal(latch.isWheelLatched(10, 1, 1500), true);

  // Compositor finishes scrolling at t=1600
  latch.markScrollEnd();
  latch.markFeedWheel(6, 1, 1580);

  // Slow decaying inertia tail arrives 420ms after last page scroll (> 380ms old heuristic!) -> STILL latched
  assert.equal(latch.isWheelLatched(3, 1, 1900), true);
  latch.markFeedWheel(3, 1, 1900);
  assert.equal(latch.isWheelLatched(1.5, 1, 2200), true);

  // User pauses and performs a deliberate new notch (100px) -> cleanly released to carousel
  assert.equal(latch.isWheelLatched(100, 1, 2600), false);
});

test('edgeGate: requires 2 distinct rolls for notched and smooth wheels, absorbs post-switch tail', () => {
  const gate = createEdgeGate({
    getRequiredRolls: () => 2,
    getTimeoutMs: () => 2000,
  });
  const tweetA = { id: 'tweet-a' };

  // Post-switch smooth trailing frame (<180ms after switch) is absorbed without counting
  assert.equal(
    gate.evaluate({ root: tweetA, dir: 1, absDelta: 25, now: 1100, lastSwitchAt: 1000 }),
    'absorb'
  );
  assert.equal(gate.state.hits, 0);

  // Smooth swipe #1 (4 frames, 16ms apart) -> counts as 1 roll only ('cushion')
  assert.equal(
    gate.evaluate({ root: tweetA, dir: 1, absDelta: 30, now: 1300, lastSwitchAt: 1000 }),
    'cushion'
  );
  for (let i = 1; i <= 3; i++) {
    assert.equal(
      gate.evaluate({ root: tweetA, dir: 1, absDelta: 25, now: 1300 + i * 16, lastSwitchAt: 1000 }),
      'cushion'
    );
  }
  assert.equal(gate.state.hits, 1);

  // Smooth swipe #2 after 160ms gap -> releases immediately and stays unlocked for 500ms
  assert.equal(
    gate.evaluate({ root: tweetA, dir: 1, absDelta: 30, now: 1520, lastSwitchAt: 1000 }),
    'release'
  );
  assert.equal(
    gate.evaluate({ root: tweetA, dir: 1, absDelta: 20, now: 1540, lastSwitchAt: 1000 }),
    'release'
  );

  // Discrete notched mouse: 2 rolls >= 45ms apart release
  gate.reset();
  assert.equal(
    gate.evaluate({ root: tweetA, dir: -1, absDelta: 100, now: 3000, lastSwitchAt: 1000 }),
    'cushion'
  );
  assert.equal(
    gate.evaluate({ root: tweetA, dir: -1, absDelta: 100, now: 3100, lastSwitchAt: 1000 }),
    'release'
  );
});

test('edgeGate: resets hit counter across timeout, direction change, or different tweet root', () => {
  const gate = createEdgeGate({
    getRequiredRolls: () => 2,
    getTimeoutMs: () => 2000,
  });
  const tweetA = { id: 'tweet-a' };
  const tweetB = { id: 'tweet-b' };

  assert.equal(
    gate.evaluate({ root: tweetA, dir: 1, absDelta: 100, now: 1000, lastSwitchAt: 0 }),
    'cushion'
  );
  // Timeout exceeded (>2000ms) starts fresh at hit 1
  assert.equal(
    gate.evaluate({ root: tweetA, dir: 1, absDelta: 100, now: 3500, lastSwitchAt: 0 }),
    'cushion'
  );
  // Switching direction resets to hit 1
  assert.equal(
    gate.evaluate({ root: tweetA, dir: -1, absDelta: 100, now: 3700, lastSwitchAt: 0 }),
    'cushion'
  );
  // Switching tweet root resets to hit 1
  assert.equal(
    gate.evaluate({ root: tweetB, dir: -1, absDelta: 100, now: 3900, lastSwitchAt: 0 }),
    'cushion'
  );
  assert.equal(gate.state.hits, 1);
});

test('feedLatch fallback & gesture reversal: respects cooldown without scrollend and caps burst at 4', () => {
  const latch = createFeedLatch({
    supportsScrollEnd: false,
    getCooldownMs: () => 380,
  });
  latch.markPageScroll(1000);
  assert.equal(latch.isScrollBusy(1200), true);
  assert.equal(latch.isWheelLatched(100, 1, 1379), true);
  assert.equal(latch.isWheelLatched(100, 1, 1380), false);

  const tracker = createGestureTracker({
    getFirstDelta: () => 85,
    getExtraDelta: () => 240,
  });
  assert.equal(tracker.computeSteps(100, 1, 1000), 1);
  // Huge burst capped at 4 steps
  assert.equal(tracker.computeSteps(900, 1, 1050), 4);
  // Immediate direction reversal resets accumulation cleanly
  assert.equal(tracker.computeSteps(-40, -1, 1080), 0);
  assert.equal(tracker.computeSteps(-50, -1, 1100), 1);
});

test('carousel stops: steps 1 photo at a time on narrow/portrait carousels and deduplicates maxScroll & siblings', () => {
  // 4-photo Legacy X carousel (W=339, cw=598, maxScroll=878) including duplicate sibling offsets
  const stops4 = buildCarouselStops({
    cardOffsets: [0, 0, 346, 346, 693, 693, 1039, 1039],
    maxScroll: 878,
  });
  assert.deepEqual(
    stops4.map((s) => s.left),
    [0, 346, 693, 878]
  );
  assert.equal(findNearestStopIndex(stops4, 0), 0);
  assert.equal(findNearestStopIndex(stops4, 346), 1);
  assert.equal(findNearestStopIndex(stops4, 693), 2);
  assert.equal(findNearestStopIndex(stops4, 878), 3);

  // 4-photo narrow portrait carousel (W=280, 2 cards fit inside cw=598, maxScroll=543)
  // Previously pickActiveCard picked index 1 at scrollLeft=0 and jumped straight to 543 in 1 roll!
  const portrait4 = buildCarouselStops({
    cardOffsets: [0, 287, 574, 861],
    maxScroll: 543,
  });
  assert.deepEqual(
    portrait4.map((s) => s.left),
    [0, 287, 543]
  );
  assert.equal(findNearestStopIndex(portrait4, 0), 0);
  assert.equal(findNearestStopIndex(portrait4, 287), 1);
  assert.equal(findNearestStopIndex(portrait4, 543), 2);

  // 6-photo narrow portrait carousel (W=220, cw=598, maxScroll=757)
  const portrait6 = buildCarouselStops({
    cardOffsets: [0, 227, 454, 681, 908, 1135],
    maxScroll: 757,
  });
  assert.deepEqual(
    portrait6.map((s) => s.left),
    [0, 227, 454, 681, 757]
  );
});
