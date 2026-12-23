<!--
 Copyright 2026 Atemukesu
 SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { ListMusic, Repeat1, Shuffle } from "@lucide/vue";
import { usePlayerStore, type PlayMode } from "./playerStore";
import { seekPercent } from "./audio";
import { percent } from "../core/format";
import { i18n } from "../core/i18n";
import { useI18n } from "vue-i18n";
import { pushToast } from "../core/toast";
import { useLyricsStore } from "../lyrics/lyricsStore";
import { cssFontFamily, useSystemFonts } from "../core/fonts";

/**
 * Mobile transport strip, modelled on the lmusic seekbar:
 *
 *   - one rounded progress bar carrying the elapsed / total time;
 *   - drag horizontally to seek;
 *   - tap the left third for previous, the middle for play/pause, the right
 *     third for next;
 *   - long-press turns the bar into an in-bar three-way mode switcher: the
 *     order / repeat-one / shuffle icons appear in a row, slide to a third and
 *     release to pick that mode (no separate popup sheet);
 *   - an upward swipe opens the navigation drawer.
 *
 * Desktop keeps the full `PlayerBar`; this strip is mobile-only.
 */
const emit = defineEmits<{ sheet: [] }>();
const props = defineProps<{ lyric?: boolean }>();
const { t } = useI18n();
const player = usePlayerStore();

/* ------------------------------------------------------- lyric controls */

/**
 * Three lyric switches ride directly under the bar, on the lyric page only:
 * translation layer, blurred cover background, and the lyric typeface. They
 * used to live in Settings; the player owns them now because they only ever
 * change what this page looks like.
 */
const lyrics = useLyricsStore();
const { allFonts } = useSystemFonts();
/** Font list popup, opened from the third chip. */
const fontOpen = ref(false);
/** First family of the current stack, i.e. what the lyrics actually use. */
const currentFont = computed(() => lyrics.classic.fontFamilies[0] ?? "");

/** Short chip caption: the chosen family, or a generic label when unset. */
const fontLabel = computed(() => {
  const family = currentFont.value.replace(/\s*Variable$/i, "").trim();
  return family || i18n.global.t("controls.fontDefault");
});

function pickFont(family: string) {
  // One family is enough: it replaces the whole stack instead of stacking up,
  // so tapping around the list always lands on exactly what the chip shows.
  lyrics.classic.fontFamilies = family ? [family] : [];
  fontOpen.value = false;
}

/* ------------------------------------------------------------- seek bar */

const bar = ref<HTMLElement | null>(null);
/** While dragging, the bar shows `seekValue` so engine ticks cannot yank it. */
const seekValue = ref<number | null>(null);
/**
 * While the long-press mode switcher is open the gesture only picks a mode, so
 * the bar keeps following the real playhead instead of a frozen seek preview;
 * releasing then cannot snap back to a stale position.
 */
const sliderValue = () => (switching.value ? player.progress : seekValue.value ?? player.progress);

let pointerSeeking = false;
let dragMoved = false;
let downX = 0;
let downY = 0;
let barRect: DOMRect | null = null;
let pressTimer = 0;

/* ------------------------------------------------------- mode switcher */

/**
 * The three play modes laid out left to right inside the long-press
 * switcher, matching lmusic: list recycle, repeat-one, shuffle.
 */
const MODES: { id: PlayMode; icon: typeof Shuffle }[] = [
  { id: "order", icon: ListMusic },
  { id: "one", icon: Repeat1 },
  { id: "shuffle", icon: Shuffle },
];

/** True while the bar is in the long-press mode-switching state. */
const switching = ref(false);
/** Finger position inside the switcher, 0..1; drives the sliding highlight thumb. */
const switchRatio = ref(0.5);

/** Buffered range never falls behind the playhead; mirrors the other three bars. */
const bufferPercent = () => percent(Math.max(player.bufferedProgress, sliderValue()));

/** Playhead ratio as a 0..100 number, used to park the elapsed label beside the thumb. */
const fillRatio = () => Math.min(100, Math.max(0, sliderValue()));

/**
 * Elapsed label placement, matching lmusic's SeekbarDuration: the text sits
 * on the layer above the fill track, its right edge just left of the thumb.
 * When the playhead is near the start it parks at the left inset instead of
 * sliding off the bar.
 */
const elapsedStyle = () => {
  const ratio = fillRatio();
  if (ratio < 14) return { left: "14px", transform: "translateY(-50%)" };
  return { left: `${ratio}%`, transform: "translateY(-50%) translateX(calc(-100% - 8px))" };
};

/** Centre ratio of each mode's third, so the thumb starts over the active mode. */
const MODE_CENTER: Record<PlayMode, number> = { order: 1 / 6, one: 3 / 6, shuffle: 5 / 6 };

/** Which mode third the current finger position lands on. */
function activeModeIndex(): number {
  const ratio = Math.min(1, Math.max(0, switchRatio.value));
  if (ratio < 1 / 3) return 0;
  if (ratio < 2 / 3) return 1;
  return 2;
}

/** Localized label for the three play modes. */
function playModeLabel(mode: PlayMode): string {
  const key =
    mode === "shuffle"
      ? "controls.shuffle"
      : mode === "one"
        ? "controls.repeatOne"
        : "controls.repeatOrder";
  return i18n.global.t(key);
}

function selectMode(mode: PlayMode) {
  if (player.playMode() !== mode) void player.applyPlayMode(mode);
  pushToast("info", playModeLabel(mode));
  switching.value = false;
}

function modeAtRatio(ratio: number): PlayMode {
  if (ratio < 1 / 3) return MODES[0].id;
  if (ratio < 2 / 3) return MODES[1].id;
  return MODES[2].id;
}

function ratioFromEvent(clientX: number): number {
  if (!barRect) return 0;
  return Math.min(1, Math.max(0, (clientX - barRect.left) / barRect.width));
}

function onBarDown(event: PointerEvent) {
  const el = bar.value;
  if (!el) return;
  barRect = el.getBoundingClientRect();
  pointerSeeking = true;
  dragMoved = false;
  switching.value = false;
  // Any touch on the bar dismisses the font list, so a stray seek never fights
  // with an open popup.
  fontOpen.value = false;
  // Reset the swipe-up tracker so a stale axis from a previous gesture cannot
  // open the drawer mid-tap or seek.
  tracking = false;
  axis = "none";
  switchRatio.value = MODE_CENTER[player.playMode()];
  downX = event.clientX;
  downY = event.clientY;
  seekValue.value = player.progress;
  el.setPointerCapture?.(event.pointerId);
  // Long press opens the in-bar mode switcher; a plain tap toggles play/pause
  // or seeks.
  pressTimer = window.setTimeout(() => {
    switching.value = true;
  }, 500);
}

function onBarMove(event: PointerEvent) {
  if (!pointerSeeking) return;
  const dx = event.clientX - downX;
  const dy = event.clientY - downY;

  // Inside the switcher the gesture only aims at a mode: the highlight thumb
  // follows the finger, it never seeks.
  if (switching.value) {
    switchRatio.value = ratioFromEvent(event.clientX);
    return;
  }

  if (!dragMoved && Math.hypot(dx, dy) > 8) {
    // A vertical gesture belongs to the drawer swipe, not the seek drag.
    if (Math.abs(dx) < Math.abs(dy)) {
      pointerSeeking = false;
      return;
    }
    dragMoved = true;
    window.clearTimeout(pressTimer);
  }
  if (!dragMoved) return;
  const value = ratioFromEvent(event.clientX) * 100;
  seekValue.value = value;
  seekPercent(value, false);
}

function onBarUp(event: PointerEvent) {
  window.clearTimeout(pressTimer);
  if (!pointerSeeking) return;
  pointerSeeking = false;

  // Releasing from the long-press switcher picks the mode under the finger.
  if (switching.value) {
    selectMode(modeAtRatio(switchRatio.value));
    seekValue.value = null;
    return;
  }

  if (dragMoved) {
    const value = seekValue.value ?? player.progress;
    seekValue.value = null;
    seekPercent(value, true);
    return;
  }
  // Tap: left third previous, middle play/pause, right third next.
  const ratio = ratioFromEvent(event.clientX);
  if (ratio < 1 / 3) void player.previous();
  else if (ratio > 2 / 3) void player.next();
  else void player.togglePlayback();
}

function onBarCancel() {
  window.clearTimeout(pressTimer);
  pointerSeeking = false;
  dragMoved = false;
  switching.value = false;
  seekValue.value = null;
  tracking = false;
  axis = "none";
}

/* --------------------------------------------- swipe up opens the drawer */

const AXIS_LOCK_PX = 8;
const SHEET_STEP_PX = 32;
const EDGE_PX = 24;
/** A gesture only counts as vertical when the vertical component clearly dominates. */
const VERTICAL_RATIO = 1.2;

const root = ref<HTMLElement | null>(null);
let tracking = false;
let axis: "none" | "x" | "y" = "none";
let startX = 0;
let startY = 0;
let lastY = 0;

function onTouchStart(event: TouchEvent) {
  if (event.touches.length !== 1) return;
  const touch = event.touches[0];
  tracking = true;
  axis = "none";
  startX = touch.clientX;
  startY = touch.clientY;
  lastY = touch.clientY;
}

function onTouchMove(event: TouchEvent) {
  if (!tracking || event.touches.length !== 1) return;
  const touch = event.touches[0];
  const dx = touch.clientX - startX;
  const dy = touch.clientY - startY;
  lastY = touch.clientY;

  if (axis === "none") {
    if (Math.hypot(dx, dy) < AXIS_LOCK_PX) return;
    // The long-press mode switcher and an already-committed horizontal seek are
    // horizontal gestures: never let them open the drawer.
    const horizontal = switching.value || dragMoved || Math.abs(dx) * VERTICAL_RATIO >= Math.abs(dy);
    if (horizontal) {
      axis = "x";
      return;
    }
    // The bottom strip belongs to the system home gesture: exclude it.
    const inBottomStrip = startY > window.innerHeight - EDGE_PX;
    if (inBottomStrip) {
      tracking = false;
      return;
    }
    axis = "y";
  }

  if (axis === "y" && dy < 0 && event.cancelable) event.preventDefault();
}

function onTouchEnd() {
  if (!tracking) return;
  tracking = false;
  if (axis === "y" && startY - lastY >= SHEET_STEP_PX) emit("sheet");
}

function onTouchCancel() {
  tracking = false;
}

onMounted(() => {
  const el = root.value;
  if (!el) return;
  el.addEventListener("touchstart", onTouchStart, { passive: true });
  el.addEventListener("touchmove", onTouchMove, { passive: false });
  el.addEventListener("touchend", onTouchEnd, { passive: true });
  el.addEventListener("touchcancel", onTouchCancel, { passive: true });
});

onBeforeUnmount(() => {
  window.clearTimeout(pressTimer);
  const el = root.value;
  if (!el) return;
  el.removeEventListener("touchstart", onTouchStart);
  el.removeEventListener("touchmove", onTouchMove);
  el.removeEventListener("touchend", onTouchEnd);
  el.removeEventListener("touchcancel", onTouchCancel);
});
</script>

<template>
  <footer ref="root" class="transport no-scrollbar" :class="{ 'is-font-open': fontOpen }" role="group" aria-label="Playback controls">
    <div
      ref="bar"
      class="seekbar"
      :class="{ 'is-switching': switching }"
      :style="{ '--fill': percent(sliderValue()) }"
      role="slider"
      :aria-valuenow="Math.round(sliderValue())"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-label="Playback position"
      @pointerdown="onBarDown"
      @pointermove="onBarMove"
      @pointerup="onBarUp"
      @pointercancel="onBarCancel"
    >
      <div class="seekbar-track">
        <div class="seekbar-buffer" :style="{ width: bufferPercent() }" />
        <div class="seekbar-fill" :style="{ width: percent(sliderValue()) }" />
      </div>
      <template v-if="!switching">
        <span class="seekbar-time seekbar-time--elapsed" :style="elapsedStyle()">{{ player.elapsedTime }}</span>
        <span class="seekbar-time seekbar-time--end">{{ player.totalTime }}</span>
      </template>
      <div v-if="switching" class="seekbar-switcher" :style="{ '--ratio': `${switchRatio * 100}%` }">
        <div class="switcher-thumb" aria-hidden="true" />
        <button
          v-for="(mode, i) in MODES"
          :key="mode.id"
          type="button"
          class="switcher-option"
          :class="{ 'is-active': activeModeIndex() === i }"
          :aria-label="playModeLabel(mode.id)"
          @click.stop="selectMode(mode.id)"
        >
          <component :is="mode.icon" :size="20" />
        </button>
      </div>
    </div>
    <div v-if="props.lyric" class="lyric-tools">
      <div v-if="fontOpen" class="font-pop">
        <button type="button" class="font-item" :class="{ 'is-on': !currentFont }" @click="pickFont('')">
          {{ t("controls.fontDefault") }}
        </button>
        <button v-for="family in allFonts" :key="family" type="button" class="font-item" :class="{ 'is-on': family === currentFont }" :style="{ fontFamily: cssFontFamily([family]) }" @click="pickFont(family)">
          {{ family }}
        </button>
      </div>
      <div class="lyric-tool-row">
        <button type="button" class="lyric-tool" :class="{ 'is-on': lyrics.classic.translate }" :aria-pressed="lyrics.classic.translate" @click="lyrics.classic.translate = !lyrics.classic.translate">
          {{ t("controls.translate") }}
        </button>
        <button type="button" class="lyric-tool" :class="{ 'is-on': lyrics.backgroundBlur }" :aria-pressed="lyrics.backgroundBlur" @click="lyrics.backgroundBlur = !lyrics.backgroundBlur">
          {{ t("controls.blur") }}
        </button>
        <button type="button" class="lyric-tool lyric-tool--font" :class="{ 'is-on': fontOpen || !!currentFont }" :aria-expanded="fontOpen" :aria-label="t('controls.font')" @click="fontOpen = !fontOpen">
          <span class="lyric-tool__text">{{ fontLabel }}</span>
        </button>
      </div>
    </div>
  </footer>
</template>

<style scoped>
/* ---- lyric switches under the bar (lyric page only) --------------------- */

.lyric-tools {
  position: relative;
  margin-top: 6px;
}

.lyric-tool-row {
  display: flex;
  gap: 6px;
}

.lyric-tool {
  flex: 1 1 0;
  min-width: 0;
  height: 30px;
  display: grid;
  place-items: center;
  padding: 0 8px;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--muted);
  background: color-mix(in srgb, var(--line) 35%, transparent);
  clip-path: polygon(0 0, calc(100% - var(--cut-sm)) 0, 100% var(--cut-sm), 100% 100%, var(--cut-sm) 100%, 0 calc(100% - var(--cut-sm)));
  transition: color 160ms ease, background-color 160ms ease;
}

.lyric-tool.is-on {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.lyric-tool__text {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Named families are wider than the chip: shrink them one notch. */
.lyric-tool--font .lyric-tool__text {
  font-size: 10px;
}

.font-pop {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 6px);
  max-height: 38vh;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-y;
  padding: 4px;
  background: color-mix(in srgb, var(--bg) 94%, transparent);
  border: 1px solid var(--line);
  backdrop-filter: blur(8px);
  z-index: 2;
}

.font-item {
  display: block;
  width: 100%;
  padding: 8px 10px;
  text-align: left;
  font-size: 13px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.font-item.is-on {
  color: var(--accent);
}

.transport {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  width: min(340px, calc(100vw - 80px));
  bottom: calc(env(safe-area-inset-bottom) + 76px);
  z-index: 60;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

/* The strip blocks panning for its own gestures; while the font list is open it
   has to hand vertical scrolling back to the list. */
.transport.is-font-open {
  touch-action: pan-y;
}

.seekbar {
  position: relative;
  height: 44px;
  /* Transparent track: only the top-right and bottom-left corners are clipped.
     The container itself clips, so inner highlight layers cannot spill out. */
  clip-path: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, var(--cut) 100%, 0 calc(100% - var(--cut)));
  background: color-mix(in srgb, var(--line) 35%, transparent);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.26);
  cursor: pointer;
  touch-action: none;
}

/* Outer track fills the whole bar; the inner progress block is a second
   clipped-corner rectangle stacked on it, mirroring lmusic's two-layer seekbar. */
.seekbar-track {
  position: absolute;
  inset: 0;
}

.seekbar-buffer {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  clip-path: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, var(--cut) 100%, 0 calc(100% - var(--cut)));
  background: color-mix(in srgb, var(--fg) 16%, transparent);
  pointer-events: none;
}

.seekbar-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 1;
  pointer-events: none;
}

/* Solid block with an inner light L (top + left edge) painted on top. The L is
   clipped by the same diagonal polygon, so it never spills into the cut corners. */
.seekbar-fill::before {
  content: "";
  position: absolute;
  inset: 0;
  background: var(--accent);
  clip-path: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, var(--cut) 100%, 0 calc(100% - var(--cut)));
}

.seekbar-fill::after {
  content: "";
  position: absolute;
  inset: 0;
  background:
    linear-gradient(color-mix(in srgb, var(--accent) 50%, #fff), color-mix(in srgb, var(--accent) 50%, #fff)) top left / 100% 6px no-repeat,
    linear-gradient(color-mix(in srgb, var(--accent) 50%, #fff), color-mix(in srgb, var(--accent) 50%, #fff)) top left / 6px 100% no-repeat;
  clip-path: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, var(--cut) 100%, 0 calc(100% - var(--cut)));
  pointer-events: none;
}

.seekbar-time {
  position: absolute;
  top: 50%;
  z-index: 2;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
  color: #fff;
  pointer-events: none;
}

.seekbar-time--elapsed {
  white-space: nowrap;
}

.seekbar-time--end {
  right: 14px;
  z-index: 0;
  transform: translateY(-50%);
}

.seekbar-switcher {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: row;
  align-items: stretch;
  padding: 6px;
  clip-path: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, var(--cut) 100%, 0 calc(100% - var(--cut)));
  background: color-mix(in srgb, var(--surface) 82%, transparent);
}

/* Sliding highlight: one third of the bar wide, centred under the finger. */
.switcher-thumb {
  position: absolute;
  top: 0;
  bottom: 0;
  left: clamp(0%, calc(var(--ratio, 50%) - 16.666%), 66.666%);
  width: 33.333%;
  pointer-events: none;
}

.switcher-thumb::before {
  content: "";
  position: absolute;
  inset: 0;
  background: var(--accent);
  clip-path: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, var(--cut) 100%, 0 calc(100% - var(--cut)));
}

.switcher-thumb::after {
  content: "";
  position: absolute;
  inset: 0;
  background:
    linear-gradient(color-mix(in srgb, var(--accent) 50%, #fff), color-mix(in srgb, var(--accent) 50%, #fff)) top left / 100% 6px no-repeat,
    linear-gradient(color-mix(in srgb, var(--accent) 50%, #fff), color-mix(in srgb, var(--accent) 50%, #fff)) top left / 6px 100% no-repeat;
  clip-path: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, var(--cut) 100%, 0 calc(100% - var(--cut)));
  pointer-events: none;
}

.switcher-option {
  position: relative;
  z-index: 1;
  flex: 1 1 0;
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.6);
  cursor: pointer;
}

.switcher-option.is-active {
  color: #fff;
}

/* Desktop keeps the full player bar, so this strip is mobile-only. */
@media (min-width: 768px) {
  .transport {
    display: none;
  }
}
</style>
