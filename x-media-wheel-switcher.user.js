// ==UserScript==
// @name         X Media Wheel Switcher
// @namespace    https://github.com/dtotaku/x-media-wheel-switcher
// @version      1.0.3
// @description  Switch multi-image posts and photo lightboxes on X (Twitter) with the mouse wheel — featuring feed momentum lock, amplitude-based stepping, double-scroll edge release, and zero-obstruction border feedback.
// @author       dtotaku
// @homepageURL  https://github.com/dtotaku/x-media-wheel-switcher
// @supportURL   https://github.com/dtotaku/x-media-wheel-switcher/issues
// @updateURL    https://raw.githubusercontent.com/dtotaku/x-media-wheel-switcher/main/x-media-wheel-switcher.user.js
// @downloadURL  https://raw.githubusercontent.com/dtotaku/x-media-wheel-switcher/main/x-media-wheel-switcher.user.js
// @license      MIT
// @match        https://x.com/*
// @match        https://*.x.com/*
// @match        https://twitter.com/*
// @match        https://*.twitter.com/*
// @grant        none
// ==/UserScript==

// Generated from src/core.js + src/switcher.js via `npm run build` — do not edit directly.
(() => {
  'use strict';

  // ==================== Core Algorithms (src/core.js) ====================
  const PREV_LABEL_RE = /previous|prev\b|slide\s*left|上一|向左|前の/i;
  const NEXT_LABEL_RE = /next\b|slide\s*right|下一|向右|次の/i;

  function normalizeDelta(raw, deltaMode) {
    if (deltaMode === 1) return raw * 33;
    if (deltaMode === 2) return raw * 300;
    return raw;
  }

  function buildCarouselStops({ cardOffsets, maxScroll, minGap = 12 }) {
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

  function findNearestStopIndex(stops, scrollLeft) {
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

  function createFeedLatch({ supportsScrollEnd, getCooldownMs }) {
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

  function createGestureTracker({ getFirstDelta, getExtraDelta }) {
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

  function createEdgeGate({ getRequiredRolls, getTimeoutMs }) {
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

  // Cross-world singleton guard: prevents double-firing if both Userscript and Extension
  // are enabled simultaneously, or if an unpacked Extension is reloaded on an open tab.
  const INSTANCE_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (document.documentElement) {
    document.documentElement.dataset.xWheelSwitcherInstance = INSTANCE_ID;
  }

  function isActiveInstance() {
    if (
      document.documentElement &&
      document.documentElement.dataset.xWheelSwitcherInstance !== INSTANCE_ID
    ) {
      hideHint();
      return false;
    }
    return true;
  }

  // ==================== Configuration ====================
  const CONFIG = {
    enabled: true,
    enableLightboxDirectWheel: true, // Direct wheel switching inside photo lightbox modals
    enablePureWheelInline: true, // Pure mouse wheel switching on inline timeline carousels
    enableShiftWheel: true, // Shift + wheel override (ignores feed momentum lock)
    enableHorizontalWheel: true, // Trackpad horizontal swipe / tilt-wheel support

    // Zero-obstruction visual indicator style: 'rim' | 'arrows' | 'none'
    hintStyle: 'rim',

    edgeZoneOnly: false, // false = full card; true = only left/right edge zones
    edgeZoneRatio: 0.25,

    // Edge release behavior at the first/last photo of an inline carousel
    edgeReleaseRolls: 2, // Boundary scrolls required to release back to the feed
    edgeGateTimeoutMs: 2000, // Max window (ms) between consecutive boundary scrolls

    // Smooth-wheel / trackpad sensitivity curve
    smoothFirstDelta: 85, // Delta required for the 1st image in a smooth gesture
    smoothExtraDelta: 240, // Additional delta per extra image in the same gesture

    scrollCooldownMs: 380, // Feed scroll cooldown (momentum lock)
    invertDirection: false, // Set true to invert scroll direction (default: down = next)
  };

  const SYNC_KEYS = [
    'enabled',
    'hintStyle',
    'edgeReleaseRolls',
    'edgeZoneOnly',
    'invertDirection',
    'smoothExtraDelta',
  ];

  function applyStorageValues(items) {
    if (!items) return;
    for (const key of SYNC_KEYS) {
      if (items[key] !== undefined) {
        CONFIG[key] = items[key];
      }
    }
    if (!CONFIG.enabled || CONFIG.hintStyle === 'none') {
      hideHint();
    }
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.storage?.sync) {
    chrome.storage.sync.get(SYNC_KEYS, (items) => {
      if (!chrome.runtime?.lastError) {
        applyStorageValues(items);
      }
    });
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'sync') return;
      const patch = {};
      for (const key of SYNC_KEYS) {
        if (changes[key]) patch[key] = changes[key].newValue;
      }
      applyStorageValues(patch);
    });
  }

  const MEDIA_ITEM_SELECTOR =
    '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], a[data-engagement-action="media"], a[href*="/photo/"], a[href*="/video/"], video';
  const NAV_BTN_SELECTOR = 'button[aria-label], [role="button"][aria-label]';
  const SUPPORTS_SCROLLEND = 'onscrollend' in window;

  // ==================== State ====================
  let lastScrollY = window.scrollY;
  let lastSwitchAt = 0;
  let pulseTimer = null;
  let trackRafId = 0;
  let pointerRafId = 0;
  let scrollSyncRafId = 0;
  let pendingPointer = null;
  let lastPointerTarget = null;
  let lastPointerMissTarget = null;
  let lastPointerMissAt = 0;
  let activeRimCtx = null;
  let activeHintCtx = null;

  const feedLatch = createFeedLatch({
    supportsScrollEnd: SUPPORTS_SCROLLEND,
    getCooldownMs: () => CONFIG.scrollCooldownMs,
  });

  const gesture = createGestureTracker({
    getFirstDelta: () => CONFIG.smoothFirstDelta,
    getExtraDelta: () => CONFIG.smoothExtraDelta,
  });

  const edgeGate = createEdgeGate({
    getRequiredRolls: () => CONFIG.edgeReleaseRolls,
    getTimeoutMs: () => CONFIG.edgeGateTimeoutMs,
  });

  const activeCarousel = {
    scroller: null,
    targetStopIndex: 0,
    totalStops: 0,
    targetCard: null,
    expiresAt: 0,
  };

  const clickQueue = {
    ctx: null,
    root: null,
    dir: 0,
    remaining: 0,
    busy: false,
    rafId: 0,
  };

  function clearClickQueue() {
    if (clickQueue.rafId) cancelAnimationFrame(clickQueue.rafId);
    clickQueue.ctx = null;
    clickQueue.root = null;
    clickQueue.dir = 0;
    clickQueue.remaining = 0;
    clickQueue.busy = false;
    clickQueue.rafId = 0;
  }

  function resetCarouselState() {
    activeCarousel.scroller = null;
    activeCarousel.targetStopIndex = 0;
    activeCarousel.totalStops = 0;
    activeCarousel.targetCard = null;
    activeCarousel.expiresAt = 0;
  }

  // ==================== Zero-Obstruction Visual Indicators ====================
  const clipBox = document.createElement('div');
  Object.assign(clipBox.style, {
    position: 'fixed',
    zIndex: '9999',
    pointerEvents: 'none',
    overflow: 'hidden',
    opacity: '0',
    transition: 'opacity 0.14s ease',
  });

  const rimEl = document.createElement('div');
  Object.assign(rimEl.style, {
    position: 'absolute',
    boxSizing: 'border-box',
    borderRadius: '12px',
    border: '2px solid rgba(29, 155, 240, 0.78)',
    boxShadow: 'inset 0 0 0 1px rgba(29, 155, 240, 0.25)',
    transition: 'border-color 0.16s ease, box-shadow 0.16s ease',
  });
  clipBox.appendChild(rimEl);

  function createArrowRing() {
    const el = document.createElement('div');
    Object.assign(el.style, {
      position: 'fixed',
      zIndex: '9999',
      pointerEvents: 'none',
      boxSizing: 'border-box',
      borderRadius: '999px',
      border: '2px solid rgba(29, 155, 240, 0.75)',
      boxShadow: '0 0 10px rgba(29, 155, 240, 0.35)',
      opacity: '0',
      transform: 'scale(1)',
      transition: 'opacity 0.15s ease, transform 0.15s ease',
    });
    return el;
  }

  const prevRing = createArrowRing();
  const nextRing = createArrowRing();

  const lightboxEdgeEl = document.createElement('div');
  Object.assign(lightboxEdgeEl.style, {
    position: 'fixed',
    zIndex: '10000',
    pointerEvents: 'none',
    opacity: '0',
    transition: 'opacity 0.18s ease',
  });
  let lightboxEdgeTimer = null;

  function mountIfNeeded(el) {
    if (!el.isConnected && document.body) {
      document.body.appendChild(el);
    }
  }

  function stopTracking() {
    if (trackRafId) {
      cancelAnimationFrame(trackRafId);
      trackRafId = 0;
    }
  }

  // ==================== Visibility & Button Usability Checks ====================
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isButtonUsable(btn, boundary) {
    if (!btn || !btn.isConnected) return false;
    if (btn.disabled) return false;
    if (btn.getAttribute('aria-disabled') === 'true') return false;
    if (btn.getAttribute('aria-hidden') === 'true') return false;

    const rect = btn.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 12) return false;

    const btnStyle = window.getComputedStyle(btn);
    if (btnStyle.display === 'none') return false;
    if (btnStyle.visibility === 'hidden' || btnStyle.visibility === 'collapse') return false;
    if (btnStyle.pointerEvents === 'none') return false;

    const btnOpacity = parseFloat(btnStyle.opacity);
    const btnFading = /opacity|all/.test(btnStyle.transitionProperty || '');
    if (btnOpacity <= 0.05 && !btnFading) return false;

    let cur = btn.parentElement;
    while (cur && cur !== document.body) {
      if (cur.getAttribute?.('aria-hidden') === 'true') return false;
      const style = window.getComputedStyle(cur);
      if (style.display === 'none') return false;

      const curOpacity = parseFloat(style.opacity);
      const curFading = /opacity|all/.test(style.transitionProperty || '');
      if (curOpacity <= 0.05 && !curFading) return false;

      if (/hidden|clip/.test(`${style.overflowX} ${style.overflowY}`)) {
        const pr = cur.getBoundingClientRect();
        if (pr.width <= 1 || pr.height <= 1) return false;
        const interW = Math.min(rect.right, pr.right) - Math.max(rect.left, pr.left);
        const interH = Math.min(rect.bottom, pr.bottom) - Math.max(rect.top, pr.top);
        if (interW < 8 || interH < 8) return false;
      }

      if (cur === boundary) break;
      cur = cur.parentElement;
    }

    return true;
  }

  // ==================== Card & Carousel Scroller Discovery ====================
  function resolveCardBox(el, stopEl) {
    const baseRect = el.getBoundingClientRect();
    let bestEl = el;
    let bestRadius = parseFloat(window.getComputedStyle(el).borderRadius) || 0;

    let cur = el.parentElement;
    for (let i = 0; i < 5 && cur && cur !== stopEl; i++) {
      const r = cur.getBoundingClientRect();
      if (Math.abs(r.width - baseRect.width) <= 6 && Math.abs(r.height - baseRect.height) <= 6) {
        const style = window.getComputedStyle(cur);
        const radius = parseFloat(style.borderRadius) || 0;
        const hasSnap = Boolean(style.scrollSnapAlign && style.scrollSnapAlign !== 'none');
        if (radius > bestRadius || hasSnap) {
          bestEl = cur;
          if (radius > bestRadius) bestRadius = radius;
        }
      } else {
        break;
      }
      cur = cur.parentElement;
    }

    const finalRadius = parseFloat(window.getComputedStyle(bestEl).borderRadius) || bestRadius || 12;
    return { el: bestEl, radius: finalRadius };
  }

  function getPhotoCards(ctx) {
    const scope = ctx.mediaBox || ctx.root;
    let raw = Array.from(scope.querySelectorAll(MEDIA_ITEM_SELECTOR));
    if (raw.length === 0 && ctx.root) {
      raw = Array.from(ctx.root.querySelectorAll(MEDIA_ITEM_SELECTOR));
    }

    const uniqueRaw = [];
    for (const el of raw) {
      if (!isVisible(el)) continue;
      if (uniqueRaw.some((other) => other.contains(el) || el.contains(other))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 60 || r.height < 60) continue;
      uniqueRaw.push(el);
    }

    const resolved = [];
    for (const el of uniqueRaw) {
      const card = resolveCardBox(el, ctx.root);
      if (
        resolved.some(
          (other) => other.el === card.el || other.el.contains(card.el) || card.el.contains(other.el)
        )
      ) {
        continue;
      }
      resolved.push(card);
    }

    return resolved.sort(
      (a, b) => a.el.getBoundingClientRect().left - b.el.getBoundingClientRect().left
    );
  }

  function getScrollCandidates(ctx, cards) {
    const list = [];
    if (!cards || cards.length === 0) return list;
    let cur = cards[0].el.parentElement;
    while (cur && cur !== ctx.root && cur !== document.body) {
      if (cur.scrollWidth > cur.clientWidth + 10 && cur.dataset.xWheelScroller !== '0') {
        const ox = window.getComputedStyle(cur).overflowX;
        if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') {
          list.push({ el: cur, ox });
        }
      }
      cur = cur.parentElement;
    }
    return list;
  }

  function findVerifiedScroller(ctx, cards) {
    const cands = getScrollCandidates(ctx, cards);
    for (const c of cands) {
      if (
        c.el.dataset.xWheelScroller === '1' ||
        c.el.scrollLeft > 0 ||
        c.ox === 'auto' ||
        c.ox === 'scroll'
      ) {
        return c.el;
      }
    }
    return null;
  }

  function getVisibleClipRect(cardEl, article) {
    const clip = {
      left: 0,
      top: 0,
      right: window.innerWidth,
      bottom: window.innerHeight,
    };

    let foundHorizontalClip = false;
    let cur = cardEl.parentElement;
    while (cur && cur !== document.body) {
      const style = window.getComputedStyle(cur);
      const r = cur.getBoundingClientRect();
      if (/hidden|clip|auto|scroll/.test(style.overflowX)) {
        clip.left = Math.max(clip.left, r.left);
        clip.right = Math.min(clip.right, r.right);
        foundHorizontalClip = true;
      }
      if (/hidden|clip|auto|scroll/.test(style.overflowY)) {
        clip.top = Math.max(clip.top, r.top);
        clip.bottom = Math.min(clip.bottom, r.bottom);
      }
      if (cur === article) {
        if (!foundHorizontalClip) {
          clip.left = Math.max(clip.left, r.left);
          clip.right = Math.min(clip.right, r.right);
        }
        break;
      }
      cur = cur.parentElement;
    }

    return clip;
  }

  function getVisibleRatio(cardEl, clip) {
    const r = cardEl.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return 0;
    const visW = Math.max(0, Math.min(r.right, clip.right) - Math.max(r.left, clip.left));
    const visH = Math.max(0, Math.min(r.bottom, clip.bottom) - Math.max(r.top, clip.top));
    return (visW * visH) / (r.width * r.height);
  }

  function computeCarouselStops(scroller, cards) {
    if (!scroller || !cards || cards.length === 0) return [];
    const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const scrollerRect = scroller.getBoundingClientRect();
    const scrollerCenterX = scrollerRect.left + scrollerRect.width / 2;
    const card0Left = cards[0].el.getBoundingClientRect().left;

    const cardOffsets = cards.map((card) => {
      const snapAlign = window.getComputedStyle(card.el).scrollSnapAlign || '';
      const r = card.el.getBoundingClientRect();
      if (snapAlign.includes('center')) {
        const cardCenterX = r.left + r.width / 2;
        return scroller.scrollLeft + (cardCenterX - scrollerCenterX);
      }
      return r.left - card0Left;
    });

    return buildCarouselStops({ cardOffsets, maxScroll });
  }

  function pickActiveCard(ctx, target, cardsOverride = null) {
    const cards = cardsOverride || getPhotoCards(ctx);
    if (cards.length === 0) return null;

    const anchorRect = (ctx.mediaBox || ctx.root).getBoundingClientRect();
    const anchorCenterX = (anchorRect.left + anchorRect.right) / 2;

    const scored = cards.map((card, index) => {
      const clip = getVisibleClipRect(card.el, ctx.root);
      const r = card.el.getBoundingClientRect();
      const ratio = getVisibleRatio(card.el, clip);
      const cardCenterX = (r.left + r.right) / 2;
      return { card, index, ratio, distToCenter: Math.abs(cardCenterX - anchorCenterX) };
    });

    if (target instanceof Element) {
      const hovered = scored.find((s) => s.card.el.contains(target));
      if (hovered && hovered.ratio >= 0.85) {
        return hovered;
      }
    }

    if (
      !target &&
      activeCarousel.targetCard?.el?.isConnected &&
      Date.now() < activeCarousel.expiresAt &&
      ctx.root?.contains(activeCarousel.targetCard.el)
    ) {
      const match = scored.find((s) => s.card.el === activeCarousel.targetCard.el);
      if (match) return match;
    }

    const scroller = findVerifiedScroller(ctx, cards);
    if (!target && scroller) {
      const stops = computeCarouselStops(scroller, cards);
      if (stops.length > 0) {
        const stopIdx = findNearestStopIndex(stops, scroller.scrollLeft);
        const cardIdx = stops[stopIdx].cardIndex;
        if (scored[cardIdx]) return scored[cardIdx];
      }
    }

    scored.sort((a, b) => {
      if (Math.abs(b.ratio - a.ratio) > 0.05) return b.ratio - a.ratio;
      return a.distToCenter - b.distToCenter;
    });

    return scored[0];
  }

  function renderRimOnCard(card, article, pulseDir = 0) {
    if (!card || !card.el.isConnected) {
      hideHint();
      return;
    }
    const r = card.el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      hideHint();
      return;
    }

    const clip = getVisibleClipRect(card.el, article);
    const boxLeft = Math.max(0, clip.left);
    const boxTop = Math.max(0, clip.top);
    const boxRight = Math.min(window.innerWidth, clip.right);
    const boxBottom = Math.min(window.innerHeight, clip.bottom);
    const boxW = boxRight - boxLeft;
    const boxH = boxBottom - boxTop;

    if (boxW <= 0 || boxH <= 0) {
      hideHint();
      return;
    }

    mountIfNeeded(clipBox);
    clipBox.style.left = `${boxLeft}px`;
    clipBox.style.top = `${boxTop}px`;
    clipBox.style.width = `${boxW}px`;
    clipBox.style.height = `${boxH}px`;

    rimEl.style.left = `${r.left - boxLeft}px`;
    rimEl.style.top = `${r.top - boxTop}px`;
    rimEl.style.width = `${r.width}px`;
    rimEl.style.height = `${r.height}px`;
    rimEl.style.borderRadius = `${card.radius}px`;

    if (pulseDir !== 0) {
      clearTimeout(pulseTimer);
      rimEl.style.borderColor = 'rgba(29, 155, 240, 0.72)';
      if (pulseDir > 0) rimEl.style.borderRightColor = 'rgba(29, 155, 240, 1)';
      if (pulseDir < 0) rimEl.style.borderLeftColor = 'rgba(29, 155, 240, 1)';
      rimEl.style.boxShadow = 'inset 0 0 0 1px rgba(29, 155, 240, 0.5)';
      pulseTimer = setTimeout(() => {
        rimEl.style.borderColor = 'rgba(29, 155, 240, 0.78)';
        rimEl.style.boxShadow = 'inset 0 0 0 1px rgba(29, 155, 240, 0.25)';
      }, 180);
    }

    clipBox.style.opacity = '1';
  }

  function flashEdgeRim(ctx, target, dir) {
    if (CONFIG.hintStyle === 'none') return;
    if (CONFIG.hintStyle === 'rim') {
      if (activeRimCtx !== ctx) {
        showHint(ctx, target, 0);
      }
      clearTimeout(pulseTimer);
      rimEl.style.borderColor = 'rgba(29, 155, 240, 0.35)';
      if (dir > 0) rimEl.style.borderRightColor = 'rgba(255, 255, 255, 0.92)';
      if (dir < 0) rimEl.style.borderLeftColor = 'rgba(255, 255, 255, 0.92)';
      pulseTimer = setTimeout(() => {
        rimEl.style.borderColor = 'rgba(29, 155, 240, 0.78)';
      }, 260);
      return;
    }
    if (CONFIG.hintStyle === 'arrows') {
      flashBoundaryGlow(ctx.mediaBox.getBoundingClientRect(), dir);
    }
  }

  function getLightboxViewerRect(dialog) {
    const dRect = dialog.getBoundingClientRect();
    const sidebar = dialog.querySelector('section, [data-testid="primaryColumn"]');
    if (sidebar && isVisible(sidebar)) {
      const sRect = sidebar.getBoundingClientRect();
      if (sRect.left > dRect.left + 160) {
        return {
          left: dRect.left,
          top: dRect.top,
          right: sRect.left,
          bottom: dRect.bottom,
          width: sRect.left - dRect.left,
          height: dRect.height,
        };
      }
    }
    return dRect;
  }

  function flashBoundaryGlow(rect, dir) {
    if (CONFIG.hintStyle === 'none' || !rect || rect.width <= 0 || rect.height <= 0) return;
    mountIfNeeded(lightboxEdgeEl);
    const glowW = Math.min(36, Math.max(18, Math.round(rect.width * 0.04)));
    const top = Math.max(0, rect.top);
    const bottom = Math.min(window.innerHeight, rect.bottom);
    const height = Math.max(0, bottom - top);
    if (height <= 0) return;

    lightboxEdgeEl.style.top = `${top}px`;
    lightboxEdgeEl.style.height = `${height}px`;
    lightboxEdgeEl.style.width = `${glowW}px`;
    if (dir > 0) {
      lightboxEdgeEl.style.left = `${Math.max(0, rect.right - glowW)}px`;
      lightboxEdgeEl.style.background =
        'linear-gradient(270deg, rgba(255, 255, 255, 0.34), rgba(29, 155, 240, 0.14) 45%, transparent)';
      lightboxEdgeEl.style.borderRight = '3px solid rgba(255, 255, 255, 0.85)';
      lightboxEdgeEl.style.borderLeft = 'none';
    } else {
      lightboxEdgeEl.style.left = `${Math.max(0, rect.left)}px`;
      lightboxEdgeEl.style.background =
        'linear-gradient(90deg, rgba(255, 255, 255, 0.34), rgba(29, 155, 240, 0.14) 45%, transparent)';
      lightboxEdgeEl.style.borderLeft = '3px solid rgba(255, 255, 255, 0.85)';
      lightboxEdgeEl.style.borderRight = 'none';
    }

    clearTimeout(lightboxEdgeTimer);
    lightboxEdgeEl.style.opacity = '1';
    lightboxEdgeTimer = setTimeout(() => {
      lightboxEdgeEl.style.opacity = '0';
    }, 240);
  }

  function flashLightboxEdge(ctx, dir) {
    if (CONFIG.hintStyle === 'none' || !ctx || ctx.type !== 'lightbox') return;
    flashBoundaryGlow(getLightboxViewerRect(ctx.root), dir);
  }

  function trackSlideSmoothly(ctx, pulseDir, durationMs = 700) {
    stopTracking();
    activeRimCtx = ctx;
    const start = performance.now();

    const first = pickActiveCard(ctx, null);
    if (first) renderRimOnCard(first.card, ctx.root, pulseDir);

    function step(now) {
      if (!ctx.root || !ctx.root.isConnected || activeRimCtx !== ctx) {
        stopTracking();
        return;
      }
      const active = pickActiveCard(ctx, null);
      if (active) renderRimOnCard(active.card, ctx.root, 0);

      if (now - start < durationMs) {
        trackRafId = requestAnimationFrame(step);
      } else {
        trackRafId = 0;
      }
    }

    trackRafId = requestAnimationFrame(step);
  }

  function placeRing(ring, btn, boundary, activePulse) {
    if (!btn || !isButtonUsable(btn, boundary)) {
      ring.style.opacity = '0';
      return;
    }
    mountIfNeeded(ring);
    const r = btn.getBoundingClientRect();
    ring.style.left = `${r.left - 2}px`;
    ring.style.top = `${r.top - 2}px`;
    ring.style.width = `${r.width + 4}px`;
    ring.style.height = `${r.height + 4}px`;
    ring.style.opacity = '1';
    ring.style.transform = activePulse ? 'scale(1.14)' : 'scale(1)';
  }

  function showHint(ctx, target, pulseDir = 0) {
    if (!CONFIG.enabled || CONFIG.hintStyle === 'none' || !ctx) return;

    if (CONFIG.hintStyle === 'rim') {
      if (ctx.type !== 'inline') return;
      activeHintCtx = ctx;
      activeRimCtx = ctx;
      if (pulseDir !== 0) {
        trackSlideSmoothly(ctx, pulseDir);
      } else {
        stopTracking();
        const picked = pickActiveCard(ctx, target);
        if (picked) renderRimOnCard(picked.card, ctx.root, 0);
        else hideHint();
      }
      return;
    }

    if (CONFIG.hintStyle === 'arrows') {
      activeHintCtx = ctx;
      activeRimCtx = null;
      clearTimeout(pulseTimer);
      const { prevBtn, nextBtn } = findNavButtons(ctx.root, ctx.type === 'lightbox');
      placeRing(prevRing, prevBtn, ctx.root, pulseDir < 0);
      placeRing(nextRing, nextBtn, ctx.root, pulseDir > 0);
      if (!prevBtn && !nextBtn) {
        activeHintCtx = null;
        return;
      }
      if (pulseDir !== 0) {
        pulseTimer = setTimeout(() => {
          prevRing.style.transform = 'scale(1)';
          nextRing.style.transform = 'scale(1)';
        }, 160);
      }
    }
  }

  function syncActiveHintPosition() {
    if (!CONFIG.enabled || CONFIG.hintStyle === 'none' || !activeHintCtx) return;
    if (!activeHintCtx.root || !activeHintCtx.root.isConnected) {
      hideHint();
      return;
    }
    if (CONFIG.hintStyle === 'rim' && activeRimCtx === activeHintCtx) {
      const active = pickActiveCard(activeRimCtx, null);
      if (active) renderRimOnCard(active.card, activeRimCtx.root, 0);
      return;
    }
    if (CONFIG.hintStyle === 'arrows') {
      const { prevBtn, nextBtn } = findNavButtons(
        activeHintCtx.root,
        activeHintCtx.type === 'lightbox'
      );
      placeRing(prevRing, prevBtn, activeHintCtx.root, false);
      placeRing(nextRing, nextBtn, activeHintCtx.root, false);
    }
  }

  function scheduleHintSync() {
    if (scrollSyncRafId || !activeHintCtx) return;
    scrollSyncRafId = requestAnimationFrame(() => {
      scrollSyncRafId = 0;
      syncActiveHintPosition();
    });
  }

  function hideHint() {
    activeRimCtx = null;
    activeHintCtx = null;
    lastPointerTarget = null;
    stopTracking();
    if (pointerRafId) {
      cancelAnimationFrame(pointerRafId);
      pointerRafId = 0;
      pendingPointer = null;
    }
    if (scrollSyncRafId) {
      cancelAnimationFrame(scrollSyncRafId);
      scrollSyncRafId = 0;
    }
    clearTimeout(pulseTimer);
    clearTimeout(lightboxEdgeTimer);
    clipBox.style.opacity = '0';
    prevRing.style.opacity = '0';
    nextRing.style.opacity = '0';
    lightboxEdgeEl.style.opacity = '0';
  }

  // ==================== DOM Helpers ====================
  function isPotentialMediaTarget(target) {
    if (!(target instanceof Element)) return false;
    if (CONFIG.hintStyle === 'arrows' && /\/(photo|video)\/\d+/.test(location.pathname)) {
      if (target.closest('[role="dialog"]')) return true;
    }
    if (target.closest(MEDIA_ITEM_SELECTOR)) return true;
    const btn = target.closest(NAV_BTN_SELECTOR);
    if (btn) {
      const label = btn.getAttribute('aria-label') || '';
      if (PREV_LABEL_RE.test(label) || NEXT_LABEL_RE.test(label)) return true;
    }
    return Boolean(activeHintCtx?.mediaBox?.contains(target));
  }

  function isInsideScrollablePane(target, boundary) {
    let cur = target;
    while (cur && cur !== boundary && cur !== document.body) {
      const style = window.getComputedStyle(cur);
      const oy = style.overflowY;
      if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight + 4) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function findNavButtons(root, excludeReplies = false) {
    const candidates = root.querySelectorAll(NAV_BTN_SELECTOR);
    let prevBtn = null;
    let nextBtn = null;

    for (const btn of candidates) {
      const label = btn.getAttribute('aria-label') || '';
      const wantPrev = !prevBtn && PREV_LABEL_RE.test(label);
      const wantNext = !nextBtn && NEXT_LABEL_RE.test(label);
      if (!wantPrev && !wantNext) continue;
      if (excludeReplies && btn.closest('section, [data-testid="primaryColumn"]')) continue;
      if (!isButtonUsable(btn, root)) continue;
      if (wantPrev) prevBtn = btn;
      if (wantNext) nextBtn = btn;
      if (prevBtn && nextBtn) break;
    }
    return { prevBtn, nextBtn };
  }

  function findCarouselWrapper(btn, article) {
    let cur = btn.parentElement;
    while (cur && cur !== article) {
      if (cur.querySelector(MEDIA_ITEM_SELECTOR)) {
        const rect = cur.getBoundingClientRect();
        if (rect.width > 180 && rect.height > 120) {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function resolveMediaContext(target) {
    if (!(target instanceof Element)) return null;

    const dialog = target.closest('[role="dialog"]');
    if (dialog && /\/(photo|video)\/\d+/.test(location.pathname)) {
      if (isInsideScrollablePane(target, dialog)) return null;
      const { prevBtn, nextBtn } = findNavButtons(dialog, true);
      if (!prevBtn && !nextBtn) return null;
      return { type: 'lightbox', root: dialog, mediaBox: dialog, prevBtn, nextBtn };
    }

    const article = target.closest('article');
    if (article) {
      const { prevBtn, nextBtn } = findNavButtons(article, false);
      const anyBtn = prevBtn || nextBtn;
      if (!anyBtn) return null;
      const wrapper = findCarouselWrapper(anyBtn, article);
      if (wrapper && wrapper.contains(target)) {
        return { type: 'inline', root: article, mediaBox: wrapper, prevBtn, nextBtn };
      }
    }

    return null;
  }

  function isInEdgeZone(clientX, el) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return false;
    const relX = (clientX - rect.left) / rect.width;
    return relX <= CONFIG.edgeZoneRatio || relX >= 1 - CONFIG.edgeZoneRatio;
  }

  // ==================== Double-Scroll Edge Release ====================
  function shouldReleaseAtEdge(ctx, target, dir, absDelta, now) {
    const action = edgeGate.evaluate({
      root: ctx.root,
      dir,
      absDelta,
      now,
      lastSwitchAt,
    });

    if (action === 'release') {
      gesture.reset();
      resetCarouselState();
      clearClickQueue();
      hideHint();
      return true;
    }

    if (action === 'cushion') {
      flashEdgeRim(ctx, target, dir);
    }
    return false;
  }

  // ==================== Multi-Step Carousel & Lightbox Engine ====================
  function scrollInlineToStop(ctx, scroller, cards, stops, dir, nextStopIndex, target) {
    const now = Date.now();
    const targetStop = stops[nextStopIndex];
    const targetLeft = targetStop.left;
    const beforeLeft = scroller.scrollLeft;

    activeCarousel.scroller = scroller;
    activeCarousel.targetStopIndex = nextStopIndex;
    activeCarousel.totalStops = stops.length;
    activeCarousel.targetCard = cards[targetStop.cardIndex] || null;
    activeCarousel.expiresAt = now + 600;

    scroller.scrollTo({ left: targetLeft, behavior: 'smooth' });
    lastSwitchAt = now;
    edgeGate.reset();

    showHint(ctx, target, dir);
    if (CONFIG.hintStyle === 'arrows') {
      setTimeout(() => showHint(ctx, target, 0), 180);
    }

    if (Math.abs(targetLeft - beforeLeft) > 12 && scroller.dataset.xWheelScroller !== '1') {
      setTimeout(() => {
        if (scroller.isConnected && Math.abs(scroller.scrollLeft - beforeLeft) < 2) {
          scroller.dataset.xWheelScroller = '0';
          resetCarouselState();
          enqueueInlineButtonSteps(ctx, dir, 1, target);
        }
      }, 70);
    }
  }

  function enqueueInlineButtonSteps(ctx, dir, steps, target) {
    if (clickQueue.root !== ctx.root || clickQueue.dir !== dir) {
      clearClickQueue();
      clickQueue.ctx = ctx;
      clickQueue.root = ctx.root;
      clickQueue.dir = dir;
    }
    clickQueue.remaining += steps;

    if (clickQueue.busy) return;

    function runStep() {
      if (clickQueue.remaining <= 0 || !ctx.root.isConnected) {
        clearClickQueue();
        return;
      }

      const { prevBtn, nextBtn } = findNavButtons(ctx.root, false);
      const targetBtn = dir > 0 ? nextBtn : prevBtn;
      if (!targetBtn) {
        clearClickQueue();
        return;
      }

      const cards = getPhotoCards(ctx);
      const trackEl = cards[0]?.el || null;
      const startLeft = trackEl ? trackEl.getBoundingClientRect().left : 0;

      const candSnapshots = getScrollCandidates(ctx, cards).map((c) => ({
        el: c.el,
        before: c.el.scrollLeft,
      }));

      clickQueue.busy = true;
      clickQueue.remaining -= 1;
      targetBtn.click();
      lastSwitchAt = Date.now();
      edgeGate.reset();
      showHint(ctx, target, dir);

      const stepStartTime = performance.now();
      let prevLeft = startLeft;
      let moved = false;
      let stableFrames = 0;

      function watchSlide(now) {
        if (!clickQueue.busy || clickQueue.root !== ctx.root || !ctx.root.isConnected) {
          return;
        }

        const elapsed = now - stepStartTime;

        if (elapsed >= 70 && clickQueue.remaining > 0) {
          for (const snap of candSnapshots) {
            if (snap.el.isConnected && Math.abs(snap.el.scrollLeft - snap.before) > 5) {
              snap.el.dataset.xWheelScroller = '1';
              const rem = clickQueue.remaining;
              clearClickQueue();
              const freshCards = getPhotoCards(ctx);
              const stops = computeCarouselStops(snap.el, freshCards);
              if (stops.length >= 2) {
                const startStopIdx = findNearestStopIndex(stops, snap.before);
                const nextStopIdx = Math.max(
                  0,
                  Math.min(stops.length - 1, startStopIdx + dir * (1 + rem))
                );
                scrollInlineToStop(ctx, snap.el, freshCards, stops, dir, nextStopIdx, target);
              }
              return;
            }
          }
        }

        if (trackEl && trackEl.isConnected) {
          const curLeft = trackEl.getBoundingClientRect().left;
          if (Math.abs(curLeft - startLeft) > 15) moved = true;
          if (moved && Math.abs(curLeft - prevLeft) < 0.6) {
            stableFrames += 1;
          } else {
            stableFrames = 0;
          }
          prevLeft = curLeft;
        }

        const settled = (moved && stableFrames >= 2 && elapsed >= 120) || elapsed >= 380;
        if (settled) {
          clickQueue.busy = false;
          clickQueue.rafId = 0;
          if (CONFIG.hintStyle === 'arrows') showHint(ctx, target, 0);
          if (clickQueue.remaining > 0) {
            runStep();
          } else {
            clearClickQueue();
          }
          return;
        }

        clickQueue.rafId = requestAnimationFrame(watchSlide);
      }

      clickQueue.rafId = requestAnimationFrame(watchSlide);
    }

    runStep();
  }

  function getLightboxMainMedia(dialog) {
    const els = dialog.querySelectorAll('img, video, [style*="background-image"]');
    let best = null;
    let bestArea = 0;
    for (const el of els) {
      if (el.closest('section, [data-testid="primaryColumn"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 100 || r.height < 100) continue;
      if (el.tagName !== 'IMG' && el.tagName !== 'VIDEO') {
        const bg = el.style?.backgroundImage || '';
        if (!bg || bg === 'none') continue;
      }
      const visW = Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0));
      const visH = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
      const area = visW * visH;
      if (area > bestArea) {
        bestArea = area;
        best = el;
      }
    }
    return best;
  }

  function getLightboxActiveSlide(dialog) {
    const items = dialog.querySelectorAll('[role="listitem"]');
    let best = null;
    let bestArea = 0;
    for (const item of items) {
      if (item.closest('section, [data-testid="primaryColumn"]')) continue;
      const r = item.getBoundingClientRect();
      if (r.width < 150 || r.height < 150) continue;
      const visW = Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0));
      const visH = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
      const area = visW * visH;
      if (area > bestArea) {
        bestArea = area;
        best = item;
      }
    }
    return best;
  }

  function snapshotLightboxState(dialog) {
    const media = getLightboxMainMedia(dialog);
    const slide = getLightboxActiveSlide(dialog);
    const src = media ? media.currentSrc || media.src || media.style?.backgroundImage || '' : '';
    const trackEl = slide || media;
    const left = trackEl ? trackEl.getBoundingClientRect().left : 0;
    return { path: location.pathname, media, slide, src, left };
  }

  function enqueueLightboxSteps(ctx, dir, steps) {
    if (clickQueue.root !== ctx.root || clickQueue.dir !== dir) {
      clearClickQueue();
      clickQueue.ctx = ctx;
      clickQueue.root = ctx.root;
      clickQueue.dir = dir;
    }
    clickQueue.remaining += steps;

    if (clickQueue.busy) return;

    const RETRY_INTERVAL_MS = 220;
    const MIN_SETTLE_MS = 50;
    const MAX_SETTLE_MS = 280;
    let completedSteps = 0;

    function runStep() {
      if (clickQueue.remaining <= 0 || !ctx.root.isConnected) {
        clearClickQueue();
        return;
      }

      const { prevBtn, nextBtn } = findNavButtons(ctx.root, true);
      const targetBtn = dir > 0 ? nextBtn : prevBtn;
      if (!targetBtn) {
        clearClickQueue();
        return;
      }

      const before = snapshotLightboxState(ctx.root);
      const allowRetry = completedSteps > 0;
      clickQueue.busy = true;
      clickQueue.remaining -= 1;
      targetBtn.click();
      lastSwitchAt = Date.now();
      if (CONFIG.hintStyle === 'arrows') showHint(ctx, null, dir);

      let attemptStart = performance.now();
      let advancedAt = 0;
      let retries = 0;
      let prevLeft = before.left;
      let stableFrames = 0;

      function watchLightbox(now) {
        if (!clickQueue.busy || clickQueue.root !== ctx.root || !ctx.root.isConnected) {
          return;
        }

        const cur = snapshotLightboxState(ctx.root);
        const pathChanged = cur.path !== before.path;
        const slideChanged = Boolean(cur.slide && before.slide && cur.slide !== before.slide);
        const mediaChanged =
          (cur.src && cur.src !== before.src) ||
          (cur.media && before.media && cur.media !== before.media) ||
          Math.abs(cur.left - before.left) > 15;
        const advanced = pathChanged || slideChanged || mediaChanged;

        if (advanced) {
          if (!advancedAt) {
            advancedAt = now;
            prevLeft = cur.left;
            stableFrames = 0;
          } else {
            if (Math.abs(cur.left - prevLeft) < 0.6) {
              stableFrames += 1;
            } else {
              stableFrames = 0;
            }
            prevLeft = cur.left;
          }

          const sinceAdvance = now - advancedAt;
          const settled =
            (stableFrames >= 2 && sinceAdvance >= MIN_SETTLE_MS) || sinceAdvance >= MAX_SETTLE_MS;

          if (settled) {
            completedSteps += 1;
            clickQueue.busy = false;
            clickQueue.rafId = 0;
            lastSwitchAt = Date.now();
            if (CONFIG.hintStyle === 'arrows') showHint(ctx, null, 0);
            if (clickQueue.remaining > 0) {
              runStep();
            } else {
              clearClickQueue();
            }
            return;
          }
        } else if (now - attemptStart >= RETRY_INTERVAL_MS) {
          // Never auto-retry the first click of a gesture (prevents false double-jumps on slow
          // transitions); only retry a rapid follow-up step that was dropped mid-burst.
          if (allowRetry && retries < 1) {
            const freshBtns = findNavButtons(ctx.root, true);
            const retryBtn = dir > 0 ? freshBtns.nextBtn : freshBtns.prevBtn;
            if (!retryBtn) {
              clearClickQueue();
              flashLightboxEdge(ctx, dir);
              if (CONFIG.hintStyle === 'arrows') showHint(ctx, null, 0);
              return;
            }
            retries += 1;
            attemptStart = now;
            retryBtn.click();
            lastSwitchAt = Date.now();
          } else {
            completedSteps += 1;
            clickQueue.busy = false;
            clickQueue.rafId = 0;
            if (CONFIG.hintStyle === 'arrows') showHint(ctx, null, 0);
            if (clickQueue.remaining > 0) {
              runStep();
            } else {
              clearClickQueue();
            }
            return;
          }
        }

        clickQueue.rafId = requestAnimationFrame(watchLightbox);
      }

      clickQueue.rafId = requestAnimationFrame(watchLightbox);
    }

    runStep();
  }

  function executeSteps(ctx, dir, steps, target) {
    const now = Date.now();

    if (ctx.type === 'lightbox') {
      const { prevBtn, nextBtn } = findNavButtons(ctx.root, true);
      if (!(dir > 0 ? nextBtn : prevBtn)) {
        flashLightboxEdge(ctx, dir);
        if (CONFIG.hintStyle === 'arrows') showHint(ctx, null, 0);
        return 'edge';
      }
      enqueueLightboxSteps(ctx, dir, steps);
      return 'switched';
    }

    const cards = getPhotoCards(ctx);
    const scroller = findVerifiedScroller(ctx, cards);

    if (scroller && cards.length >= 2) {
      const stops = computeCarouselStops(scroller, cards);
      if (stops.length >= 2) {
        const isContinuing =
          activeCarousel.scroller === scroller &&
          now < activeCarousel.expiresAt &&
          activeCarousel.totalStops === stops.length;
        const currentStopIndex = isContinuing
          ? activeCarousel.targetStopIndex
          : findNearestStopIndex(stops, scroller.scrollLeft);

        const nextStopIndex = Math.max(0, Math.min(stops.length - 1, currentStopIndex + dir * steps));
        const targetStop = stops[nextStopIndex];

        if (
          nextStopIndex === currentStopIndex &&
          Math.abs(targetStop.left - scroller.scrollLeft) <= 10
        ) {
          return 'edge';
        }

        scrollInlineToStop(ctx, scroller, cards, stops, dir, nextStopIndex, target);
        return 'switched';
      }
    }

    const { prevBtn, nextBtn } = findNavButtons(ctx.root, false);
    if (!(dir > 0 ? nextBtn : prevBtn)) return 'edge';
    enqueueInlineButtonSteps(ctx, dir, steps, target);
    return 'switched';
  }

  // ==================== Event Listeners ====================
  window.addEventListener(
    'scroll',
    () => {
      if (!isActiveInstance()) return;
      if (window.scrollY !== lastScrollY) {
        lastScrollY = window.scrollY;
        feedLatch.markPageScroll(Date.now());
        if (pointerRafId) {
          cancelAnimationFrame(pointerRafId);
          pointerRafId = 0;
          pendingPointer = null;
        }
        lastPointerMissTarget = null;
        gesture.reset();
        resetCarouselState();
        edgeGate.reset();
        clearClickQueue();
        hideHint();
      }
    },
    { passive: true }
  );

  if (SUPPORTS_SCROLLEND) {
    window.addEventListener(
      'scrollend',
      () => {
        if (!isActiveInstance()) return;
        feedLatch.markScrollEnd();
      },
      { passive: true }
    );
  }

  document.addEventListener(
    'scroll',
    (e) => {
      if (!isActiveInstance()) return;
      if (
        !CONFIG.enabled ||
        CONFIG.hintStyle === 'none' ||
        !activeHintCtx ||
        !activeHintCtx.root ||
        !activeHintCtx.root.isConnected ||
        e.target === document ||
        e.target === document.documentElement ||
        e.target === document.body
      ) {
        return;
      }
      if (
        activeHintCtx.root.contains(e.target) ||
        (e.target instanceof Element && e.target.contains(activeHintCtx.root))
      ) {
        scheduleHintSync();
      }
    },
    { passive: true, capture: true }
  );

  window.addEventListener(
    'resize',
    () => {
      if (!isActiveInstance()) return;
      scheduleHintSync();
    },
    { passive: true }
  );
  window.addEventListener(
    'blur',
    () => {
      if (!isActiveInstance()) return;
      hideHint();
    },
    { passive: true }
  );
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!isActiveInstance()) return;
      if (document.hidden) hideHint();
    },
    { passive: true }
  );

  window.addEventListener(
    'pointermove',
    (e) => {
      if (!isActiveInstance()) return;
      if (!CONFIG.enabled || CONFIG.hintStyle === 'none') return;
      if (
        !CONFIG.enablePureWheelInline &&
        !(CONFIG.enableLightboxDirectWheel && CONFIG.hintStyle === 'arrows')
      ) {
        return;
      }
      if (trackRafId || clickQueue.busy) return;

      const now = Date.now();
      const target = e.target;
      const inLightboxDialog =
        CONFIG.hintStyle === 'arrows' &&
        target instanceof Element &&
        /\/(photo|video)\/\d+/.test(location.pathname) &&
        Boolean(target.closest('[role="dialog"]'));

      if (!inLightboxDialog && feedLatch.isScrollBusy(now)) return;

      if (!CONFIG.edgeZoneOnly) {
        if (target === lastPointerTarget && activeHintCtx && activeHintCtx.root?.isConnected) {
          return;
        }
        if (target === lastPointerMissTarget && now - lastPointerMissAt < 150) {
          return;
        }
      }

      if (!isPotentialMediaTarget(target)) {
        lastPointerTarget = null;
        if (pointerRafId) {
          cancelAnimationFrame(pointerRafId);
          pointerRafId = 0;
          pendingPointer = null;
        }
        if (activeHintCtx) {
          hideHint();
        }
        return;
      }

      pendingPointer = { target, clientX: e.clientX };
      if (!pointerRafId) {
        pointerRafId = requestAnimationFrame(() => {
          pointerRafId = 0;
          const snap = pendingPointer;
          pendingPointer = null;
          if (!CONFIG.enabled || !snap || trackRafId || clickQueue.busy) return;
          if (!(snap.target instanceof Element) || !snap.target.isConnected) {
            hideHint();
            return;
          }

          const ctx = resolveMediaContext(snap.target);
          if (
            ctx &&
            ctx.type === 'inline' &&
            CONFIG.enablePureWheelInline &&
            !feedLatch.isScrollBusy(Date.now()) &&
            (!CONFIG.edgeZoneOnly || isInEdgeZone(snap.clientX, ctx.mediaBox))
          ) {
            lastPointerTarget = snap.target;
            lastPointerMissTarget = null;
            showHint(ctx, snap.target, 0);
          } else if (
            ctx &&
            ctx.type === 'lightbox' &&
            CONFIG.enableLightboxDirectWheel &&
            CONFIG.hintStyle === 'arrows'
          ) {
            lastPointerTarget = snap.target;
            lastPointerMissTarget = null;
            showHint(ctx, snap.target, 0);
          } else {
            lastPointerTarget = null;
            lastPointerMissTarget = snap.target;
            lastPointerMissAt = Date.now();
            hideHint();
          }
        });
      }
    },
    { passive: true }
  );

  window.addEventListener(
    'wheel',
    (e) => {
      if (!isActiveInstance()) return;
      if (!CONFIG.enabled) return;

      const now = Date.now();
      const isHorizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 0;
      const raw = isHorizontal ? e.deltaX : e.deltaY;
      if (raw === 0) return;

      const normDelta = normalizeDelta(raw, e.deltaMode);
      const absDelta = Math.abs(normDelta);
      const dir = (normDelta > 0 ? 1 : -1) * (CONFIG.invertDirection ? -1 : 1);

      const ctx = resolveMediaContext(e.target);
      if (!ctx) {
        if (!isHorizontal) feedLatch.markFeedWheel(normDelta, dir, now);
        return;
      }

      let mode = null;

      if (ctx.type === 'lightbox' && CONFIG.enableLightboxDirectWheel) {
        mode = 'lightbox';
      } else if (ctx.type === 'inline') {
        if (CONFIG.enableShiftWheel && e.shiftKey) {
          mode = 'shift_wheel';
        } else if (CONFIG.enableHorizontalWheel && isHorizontal) {
          mode = 'horizontal_wheel';
        } else if (CONFIG.enablePureWheelInline) {
          const feedLatched = feedLatch.isWheelLatched(normDelta, dir, now);
          const zoneOk = !CONFIG.edgeZoneOnly || isInEdgeZone(e.clientX, ctx.mediaBox);
          if (!feedLatched && zoneOk) {
            mode = 'pure_wheel';
          } else if (!isHorizontal) {
            // Stay latched to the feed for the full lifetime of this scroll/inertia gesture
            feedLatch.markFeedWheel(normDelta, dir, now);
          }
        }
      }

      if (!mode) return;

      if (mode === 'pure_wheel') {
        const hasQueueInSameDir =
          clickQueue.root === ctx.root && clickQueue.dir === dir && clickQueue.remaining > 0;
        const hasTarget = dir > 0 ? Boolean(ctx.nextBtn) : Boolean(ctx.prevBtn);
        const atCarouselBoundary =
          activeCarousel.scroller &&
          activeCarousel.scroller.isConnected &&
          ctx.root.contains(activeCarousel.scroller) &&
          now < activeCarousel.expiresAt &&
          activeCarousel.totalStops > 0 &&
          ((dir > 0 && activeCarousel.targetStopIndex >= activeCarousel.totalStops - 1) ||
            (dir < 0 && activeCarousel.targetStopIndex <= 0));

        if ((!hasTarget || atCarouselBoundary) && !hasQueueInSameDir) {
          if (shouldReleaseAtEdge(ctx, e.target, dir, absDelta, now)) {
            feedLatch.markFeedWheel(normDelta, dir, now);
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          return;
        }
      }

      feedLatch.release();
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      if (clickQueue.root === ctx.root && clickQueue.dir !== 0 && clickQueue.dir !== dir) {
        clearClickQueue();
      }

      const steps = gesture.computeSteps(normDelta, dir, now);
      if (steps <= 0) return;

      const result = executeSteps(ctx, dir, steps, e.target);
      if (result === 'edge') {
        gesture.reset();
      }
    },
    { passive: false, capture: true }
  );
})();
