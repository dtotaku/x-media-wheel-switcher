export const PREV_LABEL_RE = /previous|prev\b|slide\s*left|上一|向左|前の/i;
export const NEXT_LABEL_RE = /next\b|slide\s*right|下一|向右|次の/i;

export function normalizeDelta(raw, deltaMode) {
  if (deltaMode === 1) return raw * 33;
  if (deltaMode === 2) return raw * 300;
  return raw;
}

export function buildCarouselStops({ cardOffsets, maxScroll, minGap = 12 }) {
  if (!Array.isArray(cardOffsets) || cardOffsets.length === 0) return [];
  const safeMax = Math.max(0, maxScroll);
  const stops = [];

  for (let i = 0; i < cardOffsets.length; i++) {
    const raw = i === 0 ? 0 : i === cardOffsets.length - 1 ? safeMax : cardOffsets[i];
    const left = Math.max(0, Math.min(safeMax, Math.round(raw)));
    if (stops.length === 0 || left - stops[stops.length - 1].left > minGap) {
      stops.push({ left, cardIndex: i });
    }
  }

  if (stops.length > 0 && safeMax - stops[stops.length - 1].left > minGap) {
    stops.push({ left: Math.round(safeMax), cardIndex: cardOffsets.length - 1 });
  }

  return stops;
}

export function findNearestStopIndex(stops, scrollLeft) {
  if (!stops || stops.length === 0) return 0;
  let bestIdx = 0;
  let bestDist = Math.abs(stops[0].left - scrollLeft);
  for (let i = 1; i < stops.length; i++) {
    const dist = Math.abs(stops[i].left - scrollLeft);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function createFeedLatch({ supportsScrollEnd, getCooldownMs }) {
  const state = {
    active: false,
    browserScrolling: false,
    lastWheelAt: 0,
    lastDelta: 0,
    lastPageScrollAt: 0,
    dir: 0,
  };

  function markPageScroll(now) {
    state.lastPageScrollAt = now;
    if (supportsScrollEnd) {
      state.browserScrolling = true;
    }
  }

  function markScrollEnd() {
    state.browserScrolling = false;
  }

  function markFeedWheel(normDelta, dir, now) {
    state.active = true;
    state.lastWheelAt = now;
    state.lastDelta = Math.abs(normDelta);
    state.dir = dir;
  }

  function release() {
    state.active = false;
  }

  function isScrollBusy(now) {
    if (state.browserScrolling && now - state.lastPageScrollAt < 1200) {
      return true;
    }
    if (state.active && now - state.lastWheelAt < 260) {
      return true;
    }
    return now - state.lastPageScrollAt < getCooldownMs();
  }

  function isWheelLatched(normDelta, dir, now) {
    const absDelta = Math.abs(normDelta);

    // 1. Compositor-confirmed active scroll/inertia animation (scroll -> scrollend)
    if (state.browserScrolling && now - state.lastPageScrollAt < 1200) {
      return true;
    }

    // 2. Continuous feed wheel stream or decaying slow-inertia tail
    if (state.active) {
      const wheelGap = now - state.lastWheelAt;

      if (wheelGap < 260 && (absDelta < 75 || state.dir === dir)) {
        return true;
      }

      const isDecayingTail =
        state.dir === dir &&
        wheelGap < 750 &&
        absDelta < 18 &&
        absDelta <= Math.max(12, state.lastDelta * 1.15);
      if (isDecayingTail) {
        return true;
      }

      state.active = false;
    }

    // 3. Cooldown guard for discrete notched-mouse scrolling / browsers without scrollend
    return now - state.lastPageScrollAt < getCooldownMs();
  }

  return {
    state,
    markPageScroll,
    markScrollEnd,
    markFeedWheel,
    release,
    isScrollBusy,
    isWheelLatched,
  };
}

export function createGestureTracker({ getFirstDelta, getExtraDelta }) {
  const state = {
    dir: 0,
    lastAt: 0,
    lastSampleAt: 0,
    accum: 0,
    emittedSteps: 0,
    isSmooth: false,
    discreteSamples: [],
  };

  function reset() {
    state.dir = 0;
    state.lastAt = 0;
    state.accum = 0;
    state.emittedSteps = 0;
    state.isSmooth = false;
  }

  function medianOf(arr) {
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function resolveDiscreteUnit(absDelta, now, isNewGesture) {
    const clamped = Math.max(80, Math.min(600, absDelta));
    const sampleGap = now - state.lastSampleAt;

    // Re-seed rolling baseline only after prolonged idle (e.g., switching mouse or OS settings),
    // NOT after every feed scroll reset().
    if (state.discreteSamples.length === 0 || (state.lastSampleAt > 0 && sampleGap > 30000)) {
      state.discreteSamples = [clamped];
      state.lastSampleAt = now;
      return clamped;
    }

    const samples = state.discreteSamples;
    const currentMedian = medianOf(samples);
    const isPlausibleSingleNotch =
      absDelta <= currentMedian * 1.65 || (isNewGesture && absDelta <= 600 && samples.length < 3);

    if (isPlausibleSingleNotch) {
      samples.push(clamped);
      if (samples.length > 5) samples.shift();
      state.lastSampleAt = now;
    }

    return medianOf(samples);
  }

  function computeSteps(normDelta, dir, now) {
    const absDelta = Math.abs(normDelta);
    const dt = now - state.lastAt;
    const isNewGesture = dt > 220 || state.dir !== dir;

    if (isNewGesture) {
      state.dir = dir;
      state.accum = 0;
      state.emittedSteps = 0;
      state.isSmooth = absDelta < 75;
    } else if (absDelta < 75) {
      state.isSmooth = true;
    }
    state.lastAt = now;

    if (!state.isSmooth) {
      const unit = resolveDiscreteUnit(absDelta, now, isNewGesture);
      // The first discrete tick of a fresh gesture is a single notch unless clearly an extreme
      // multi-notch flick against an established 3+ sample baseline.
      let steps;
      if (isNewGesture) {
        steps =
          state.discreteSamples.length >= 3 && absDelta > unit * 2.4
            ? Math.min(4, Math.round(absDelta / unit))
            : 1;
      } else {
        steps = absDelta <= unit * 1.65 ? 1 : Math.min(4, Math.round(absDelta / unit));
      }
      state.emittedSteps += steps;
      return steps;
    }

    state.accum += absDelta;
    const firstDelta = getFirstDelta();
    const extraDelta = getExtraDelta();
    let targetTotal = 0;
    if (state.accum >= firstDelta) {
      targetTotal = 1 + Math.floor((state.accum - firstDelta) / extraDelta);
    }

    const deltaSteps = targetTotal - state.emittedSteps;
    if (deltaSteps > 0) {
      state.emittedSteps = targetTotal;
      return deltaSteps;
    }
    return 0;
  }

  return {
    state,
    reset,
    computeSteps,
  };
}

export function createEdgeGate({ getRequiredRolls, getTimeoutMs }) {
  const state = {
    root: null,
    dir: 0,
    hits: 0,
    lastEventAt: 0,
    lastHitAt: 0,
    unlockedUntil: 0,
  };

  function reset() {
    state.root = null;
    state.dir = 0;
    state.hits = 0;
    state.lastEventAt = 0;
    state.lastHitAt = 0;
    state.unlockedUntil = 0;
  }

  function evaluate({ root, dir, absDelta, now, lastSwitchAt }) {
    if (state.root === root && state.dir === dir && now < state.unlockedUntil) {
      return 'release';
    }

    if (absDelta < 75 && now - lastSwitchAt < 180) {
      return 'absorb';
    }

    const isSameEdge =
      state.root === root && state.dir === dir && now - state.lastHitAt <= getTimeoutMs();

    if (!isSameEdge) {
      state.root = root;
      state.dir = dir;
      state.hits = 1;
      state.lastEventAt = now;
      state.lastHitAt = now;
    } else {
      const gapSinceLastEvent = now - state.lastEventAt;
      const gapSinceLastHit = now - state.lastHitAt;
      state.lastEventAt = now;

      const isNewRoll = absDelta >= 75 ? gapSinceLastHit >= 45 : gapSinceLastEvent >= 120;
      if (isNewRoll) {
        state.hits += 1;
        state.lastHitAt = now;
      }
    }

    if (state.hits >= Math.max(1, getRequiredRolls())) {
      state.unlockedUntil = now + 500;
      return 'release';
    }

    return 'cushion';
  }

  return {
    state,
    reset,
    evaluate,
  };
}
