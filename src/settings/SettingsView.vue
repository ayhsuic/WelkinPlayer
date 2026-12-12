<!--
 Copyright 2026 Atemukesu
 SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Check, ChevronLeft, ChevronRight, Home, Moon, Search, Sun, Trash2, User } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { invoke } from "../core/api";
import { formatBytes } from "../core/format";
import { pushToast } from "../core/toast";
import { accents } from "../core/app";
import type { Accent, MainTab, Theme } from "../core/app";
import { localeOptions } from "../core/i18n";
import { SETTINGS_CATEGORIES, SETTINGS_INDEX, findGroup } from "./settingsSchema";
import type { CategoryId, SettingEntry } from "./settingsSchema";
import { useProfileStore } from "../core/profileStore";
import { useSourcesStore } from "../sources/sourcesStore";
import { useCacheStore } from "../download/cacheStore";
import { useLyricsStore } from "../lyrics/lyricsStore";
import { useSystemFonts } from "../core/fonts";
import type { LyricProvider } from "../core/preferences";
import { registerBackHandler } from "../core/backStack";
import SettingsRow from "./SettingsRow.vue";
import SourcesSettings from "../sources/SourcesSettings.vue";
import LyricProviderOrder from "../lyrics/LyricProviderOrder.vue";
import LyricDisplayControls from "../lyrics/LyricDisplayControls.vue";
import pkg from "../../package.json";

/**
 * Settings shell: three stacked levels driven by `settingsSchema` — categories
 * (the four former tabs) on the big cover rail, their groups on the small card
 * rail below, and the group's rows last. Tapping a level pushes a frame, the
 * breadcrumb inside the search bar grows with it, and a back chevron / right
 * swipe pops one frame: the same trail the library index uses.
 */
const theme = defineModel<Theme>("theme", { required: true });
const accent = defineModel<Accent>("accent", { required: true });
const emit = defineEmits<{ downloading: []; downloaded: []; friendlyError: [error: unknown]; selectTab: [tab: MainTab] }>();
const { t, locale } = useI18n();
const profile = useProfileStore();
const sources = useSourcesStore();
const cache = useCacheStore();
const lyrics = useLyricsStore();
const { allFonts } = useSystemFonts();

/** Public release codename (e.g. Lyra); shown in the About row instead of the numeric version. */
const appCodename = pkg.codename ?? pkg.version;
const rootEl = ref<HTMLElement | null>(null);
const catRail = ref<HTMLElement | null>(null);
const groupRail = ref<HTMLElement | null>(null);

/* ------------------------------ trail state ------------------------------ */

type Frame = { kind: "category"; id: CategoryId } | { kind: "group"; category: CategoryId; id: string };
const frames = ref<Frame[]>([]);
const searchOpen = ref(true);
const draft = ref("");
const needle = computed(() => draft.value.trim().toLowerCase());
const searching = computed(() => needle.value.length > 0);
const indexMode = computed(() => frames.value.length > 0 || searchOpen.value || searching.value);
const level = computed(() => frames.value.length);
const activeCategory = computed<CategoryId | null>(() => (frames.value[0]?.kind === "category" ? frames.value[0].id : null));
const activeGroup = computed<string | null>(() => {
  const second = frames.value[1];
  return second && second.kind === "group" ? second.id : null;
});
const activeCategoryMeta = computed(() => SETTINGS_CATEGORIES.find((item) => item.id === activeCategory.value) ?? null);
const activeGroupMeta = computed(() => {
  const category = activeCategory.value;
  const group = activeGroup.value;
  if (!category || !group) return null;
  return findGroup(category, group) ?? null;
});
const CRUMB_SEP = " > ";
/** Empty band placeholder: a band stays on screen with a kaomoji, never blank. */
const EMPTY_FACE = "(・ω・)";
const trailLabels = computed<string[]>(() =>
  frames.value.map((frame) =>
    frame.kind === "category"
      ? t(SETTINGS_CATEGORIES.find((item) => item.id === frame.id)?.titleKey ?? "")
      : t(findGroup(frame.category, frame.id)?.titleKey ?? ""),
  ),
);

/** `设置 > 常规 > 外观`: the root crumb, then one step per pushed frame. */

/** Rows each group owns; also the count printed under a group card. */
const GROUP_ROWS: Record<string, string[]> = {
  profile: ["profile.nickname", "profile.cloud"],
  appearance: ["appearance.theme", "appearance.accent", "appearance.language"],
  downloads: ["downloads.downloading", "downloads.downloaded"],
  about: ["about.version", "about.author"],
  cacheDir: ["cache.dir"],
  stream: ["cache.stream", "cache.usage", "cache.prefetch"],
  download: ["cache.concurrent"],
  storage: ["cache.pinned", "cache.clear"],
  sources: ["sources.list"],
  sync: ["sources.syncTarget", "sources.cloud"],
  lyricFetch: ["lyrics.enabled", "lyrics.providers"],
  lyricDisplay: ["lyrics.blur", "lyrics.classic"],
};

const rowsOf = (groupId: string) => GROUP_ROWS[groupId] ?? [];

function openCategory(id: CategoryId) {
  frames.value = [{ kind: "category", id }];
  if (groupRail.value) groupRail.value.scrollLeft = 0;
  scrollPageToTop();
}

function openGroup(id: string) {
  const category = activeCategory.value;
  if (!category) return;
  frames.value = [{ kind: "category", id: category }, { kind: "group", category, id }];
  scrollPageToTop();
}

function openSearch() {
  searchOpen.value = true;
}

/** Back: clear the keyword first, then pop one frame, then leave for home. */
function backDetail() {
  if (searching.value) draft.value = "";
  else if (frames.value.length > 0) frames.value = frames.value.slice(0, -1);
  else emit("selectTab", "home");
}

/** Android back: same order as the chevron; `false` lets the shell leave. */
function handleBack(): boolean {
  // Hidden copies (the other layout branch) never consume the press.
  if (!rootEl.value || rootEl.value.offsetParent === null) return false;
  if (searching.value) { draft.value = ""; return true; }
  if (frames.value.length > 0) { frames.value = frames.value.slice(0, -1); return true; }
  return false;
}

function onSearchInput(event: Event) {
  draft.value = (event.target as HTMLInputElement).value;
}

/** Walk up to the page's scroll container so a level change starts at the top. */
function scrollPageToTop() {
  let el: HTMLElement | null = rootEl.value;
  while (el) {
    const style = getComputedStyle(el);
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) {
      el.scrollTop = 0;
      return;
    }
    el = el.parentElement;
  }
}

/* --------------------------------- search -------------------------------- */

const categoryTitle = (id: CategoryId) => t(SETTINGS_CATEGORIES.find((item) => item.id === id)?.titleKey ?? "");
const groupTitle = (entry: SettingEntry) => t(findGroup(entry.category, entry.group)?.titleKey ?? "");

/** A keyword matches the row's own label, its aliases, or the category/group it sits under. */
const hits = computed<SettingEntry[]>(() => {
  const n = needle.value;
  if (!n) return [];
  return SETTINGS_INDEX.filter((entry) => {
    const haystack = [t(entry.labelKey), categoryTitle(entry.category), groupTitle(entry), ...entry.keywords].join(" ").toLowerCase();
    return haystack.includes(n);
  });
});

const flashId = ref<string | null>(null);
let flashTimer = 0;

/** Jump to a row: land its frames, then scroll it into view and highlight it briefly. */
async function revealSetting(entry: SettingEntry) {
  frames.value = [{ kind: "category", id: entry.category }, { kind: "group", category: entry.category, id: entry.group }];
  searchOpen.value = true;
  draft.value = "";
  await nextTick();
  const target = rootEl.value?.querySelector<HTMLElement>(`[data-setting="${entry.id}"]`);
  target?.scrollIntoView({ block: "center", behavior: "smooth" });
  flashId.value = entry.id;
  window.clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => (flashId.value = null), 1400);
}

/* --------------------------- overview ↔ search ---------------------------- */

const SWIPE_PX = 60;
const FLING_PX_PER_MS = 0.35;
let swipeStartX = 0;
let swipeStartY = 0;
let swipeAxis: "x" | "y" | null = null;
let swipeRailEl: HTMLElement | null = null;
let swipeLastX = 0;
let swipeLastT = 0;
let swipeVelocity = 0;

/** Nearest sideways scroller above the touch target, if the gesture started on one. */
function swipeRailOf(target: EventTarget | null): HTMLElement | null {
  let node = target as HTMLElement | null;
  while (node) {
    if (node.classList && node.classList.contains("overflow-x-auto")) return node;
    node = node.parentElement;
  }
  return null;
}

/** A rail owns the sideways gesture until its travel runs out, then the page. */
function railAtEdge(rail: HTMLElement | null, dx: number): boolean {
  if (!rail) return true;
  const max = Math.max(0, rail.scrollWidth - rail.clientWidth);
  return dx < 0 ? rail.scrollLeft >= max - 2 : rail.scrollLeft <= 2;
}

function onSwipeStart(event: TouchEvent) {
  const touch = event.touches[0];
  if (!touch) return;
  swipeRailEl = swipeRailOf(event.target);
  swipeAxis = null;
  swipeStartX = touch.clientX;
  swipeStartY = touch.clientY;
  swipeLastX = touch.clientX;
  swipeLastT = performance.now();
  swipeVelocity = 0;
}

function onSwipeMove(event: TouchEvent) {
  const touch = event.touches[0];
  if (!touch) return;
  if (swipeAxis === null) {
    const dx = touch.clientX - swipeStartX;
    const dy = touch.clientY - swipeStartY;
    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) swipeAxis = "x";
    else if (Math.abs(dy) > 8) swipeAxis = "y";
  }
  if (swipeAxis === "x") {
    const now = performance.now();
    const dt = now - swipeLastT;
    if (dt > 0 && dt < 120) swipeVelocity = (touch.clientX - swipeLastX) / dt;
    swipeLastX = touch.clientX;
    swipeLastT = now;
  }
}

function onSwipeEnd() {
  if (swipeAxis !== "x") { swipeAxis = null; swipeRailEl = null; return; }
  const dx = swipeLastX - swipeStartX;
  const swiped = Math.abs(dx) > SWIPE_PX || Math.abs(swipeVelocity) > FLING_PX_PER_MS;
  const rail = swipeRailEl;
  swipeAxis = null;
  swipeRailEl = null;
  if (!swiped) return;
  if (!railAtEdge(rail, dx)) return;
  // Page strip is 设置 | 首页 | 资源库, home in the middle: inside a drill-down a
  // left drag pops one level; at the root it returns to the home page on the right.
  if (dx < 0) backDetail();
}

function bindShellGesture() {
  const el = rootEl.value;
  if (!el) return;
  el.addEventListener("touchstart", onSwipeStart, { passive: true });
  el.addEventListener("touchmove", onSwipeMove, { passive: true });
  el.addEventListener("touchend", onSwipeEnd);
  el.addEventListener("touchcancel", onSwipeEnd);
}

function unbindShellGesture() {
  const el = rootEl.value;
  if (!el) return;
  el.removeEventListener("touchstart", onSwipeStart);
  el.removeEventListener("touchmove", onSwipeMove);
  el.removeEventListener("touchend", onSwipeEnd);
  el.removeEventListener("touchcancel", onSwipeEnd);
}

/* ------------------------------- cache state ------------------------------ */

const cacheDir = ref("");
const streamEnabled = ref(true);
const prefetchSeconds = ref(120);
const maxConcurrentDownloads = ref(3);
const streamBytes = ref(0);
const streamLimitBytes = ref(256 * 1024 * 1024);
const cachePinned = ref(0);
const clearingCache = ref(false);
const streamPercent = computed(() => (streamLimitBytes.value > 0 ? Math.min(100, (streamBytes.value / streamLimitBytes.value) * 100) : 0));
let usageTimer = 0;

async function refreshUsage() {
  try {
    const usage = await invoke<{ streamBytes: number; streamLimitBytes: number; pinnedBytes: number }>("cache_usage");
    streamBytes.value = usage.streamBytes;
    streamLimitBytes.value = usage.streamLimitBytes;
    cachePinned.value = usage.pinnedBytes;
  } catch { /* ignore */ }
}

async function saveCacheDir() {
  try {
    cacheDir.value = await invoke<string>("set_cache_dir", { dir: cacheDir.value });
    pushToast("success", t("settings.cache.saved"));
  } catch (error) { emit("friendlyError", error); }
}

async function savePrefetchSeconds() {
  try {
    prefetchSeconds.value = await invoke<number>("set_prefetch_seconds", { seconds: prefetchSeconds.value });
    pushToast("success", t("settings.cache.prefetchSaved"));
  } catch (error) { emit("friendlyError", error); }
}

async function saveMaxConcurrentDownloads() {
  try {
    maxConcurrentDownloads.value = await invoke<number>("set_max_concurrent_downloads", { maxConcurrentDownloads: maxConcurrentDownloads.value });
    pushToast("success", t("settings.cache.concurrentSaved"));
  } catch (error) { emit("friendlyError", error); }
}

async function toggleStreamEnabled() {
  const next = !streamEnabled.value;
  streamEnabled.value = next;
  try {
    streamEnabled.value = await invoke<boolean>("set_stream_cache_enabled", { enabled: next });
  } catch (error) {
    streamEnabled.value = !next;
    emit("friendlyError", error);
  }
}

async function clearCache() {
  if (clearingCache.value) return;
  clearingCache.value = true;
  try {
    await invoke("clear_cache");
    pushToast("success", t("settings.cache.cleared"));
    void cache.refresh();
    void refreshUsage();
  } catch (error) {
    emit("friendlyError", error);
  } finally {
    clearingCache.value = false;
  }
}

/* ------------------------------ lyrics state ------------------------------ */

const onlineProviders = computed(() => lyrics.providers.filter((provider) => provider !== "local"));

function setOnlineProviders(next: LyricProvider[]) {
  lyrics.setProviders(["local", ...next.filter((provider) => provider !== "local")]);
}

/* --------------------------------- derived -------------------------------- */

/** Keep the selected card in view when the trail is restored from search. */
function centerInRail(rail: HTMLElement | null, selector: string) {
  if (!rail) return;
  const item = rail.querySelector<HTMLElement>(selector);
  if (!item) return;
  const offset = item.getBoundingClientRect().left - rail.getBoundingClientRect().left + rail.scrollLeft;
  rail.scrollTo({ left: Math.max(0, offset - (rail.clientWidth - item.clientWidth) / 2), behavior: "smooth" });
}

watch([activeCategory, activeGroup], async () => {
  await nextTick();
  if (activeCategory.value) centerInRail(catRail.value, `[data-cat="${activeCategory.value}"]`);
  if (activeGroup.value) centerInRail(groupRail.value, `[data-group="${activeGroup.value}"]`);
});

const avatarInitial = computed(() => {
  const name = profile.nickname.trim();
  return name ? Array.from(name)[0]?.toUpperCase() ?? "" : "";
});

const syncTargetName = computed(() => sources.sources.find((source) => source.id === sources.syncId)?.name ?? null);
const categoryGroups = computed(() => activeCategoryMeta.value?.groups ?? []);

let unregisterBack = () => {};

onMounted(() => {
  bindShellGesture();
  unregisterBack = registerBackHandler(handleBack);
  void invoke<string>("get_cache_dir").then((dir) => (cacheDir.value = dir)).catch(() => {});
  void invoke<{ streamEnabled: boolean; prefetchSeconds: number; maxConcurrentDownloads: number }>("get_cache_config")
    .then((config) => {
      streamEnabled.value = config.streamEnabled;
      prefetchSeconds.value = config.prefetchSeconds;
      maxConcurrentDownloads.value = config.maxConcurrentDownloads;
    })
    .catch(() => {});
  void refreshUsage();
  usageTimer = window.setInterval(() => void refreshUsage(), 3000);
});

onBeforeUnmount(() => {
  unbindShellGesture();
  unregisterBack();
  window.clearInterval(usageTimer);
  window.clearTimeout(flashTimer);
});
</script>

<style scoped>
.settings-card {
  overflow: hidden;
}

/* Level-three rows and search hits flash the accent when reached from search. */
.settings-card :deep(.is-flash) {
  animation: settings-flash 1.4s ease-out;
}

@keyframes settings-flash {
  0% { background-color: color-mix(in srgb, var(--accent) 34%, transparent); }
  100% { background-color: transparent; }
}

/* Cover glyph sits top-left on the wash; turns accent while its category is open. */
.settings-wash {
  position: absolute;
  inset: 0;
  background: linear-gradient(155deg, color-mix(in srgb, var(--accent) 15%, transparent), transparent 62%);
  pointer-events: none;
}

.settings-card--current .settings-wash {
  background: linear-gradient(155deg, color-mix(in srgb, var(--accent) 26%, transparent), transparent 64%);
}

.settings-cover-icon {
  left: 8%;
  top: 9%;
  color: var(--dim);
}

.settings-card--current .settings-cover-icon,
.border-accent .settings-category-icon {
  color: var(--accent);
}

/* A stacked block inside a level-three card: label, control, note. */
.settings-block {
  display: grid;
  gap: calc(var(--ch, 100vh) * 0.009);
  padding: calc(var(--ch, 100vh) * 0.014) calc(var(--cw, 100vw) * 0.038);
}

.settings-block__label {
  font-size: min(calc(var(--cw) * 0.033 * var(--rail-scale, 1)), calc(var(--ch, 100vh) * 0.024 * var(--rail-scale, 1)));
  font-weight: 600;
  color: var(--fg);
}

.settings-value {
  font-size: min(calc(var(--cw) * 0.03 * var(--rail-scale, 1)), calc(var(--ch, 100vh) * 0.022 * var(--rail-scale, 1)));
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.settings-note {
  font-size: min(calc(var(--cw) * 0.028 * var(--rail-scale, 1)), calc(var(--ch, 100vh) * 0.02 * var(--rail-scale, 1)));
  line-height: 1.5;
  color: var(--dim);
}

.settings-field {
  height: calc(var(--ch, 100vh) * 0.062);
  min-width: 0;
  border: 1px solid var(--line);
  background: var(--bg);
  padding: 0 calc(var(--cw, 100vw) * 0.025);
  font-size: min(calc(var(--cw) * 0.033 * var(--rail-scale, 1)), calc(var(--ch, 100vh) * 0.024 * var(--rail-scale, 1)));
  color: var(--fg);
  outline: none;
}

.settings-field:focus {
  border-color: var(--accent);
}

.settings-save {
  height: calc(var(--ch, 100vh) * 0.062);
  padding: 0 calc(var(--cw, 100vw) * 0.035);
  border: 1px solid var(--line);
  font-size: min(calc(var(--cw) * 0.031 * var(--rail-scale, 1)), calc(var(--ch, 100vh) * 0.023 * var(--rail-scale, 1)));
  font-weight: 600;
  color: var(--fg);
  white-space: nowrap;
  transition: background-color 240ms cubic-bezier(0.2, 0.8, 0.2, 1), color 240ms cubic-bezier(0.2, 0.8, 0.2, 1),
    border-color 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.settings-save:hover {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-fg);
}

/* Icon-only commit button, same square as the numeric field's height. */
.settings-save--icon {
  display: grid;
  width: calc(var(--ch, 100vh) * 0.062);
  padding: 0;
  place-items: center;
}

.settings-choice {
  display: inline-flex;
  border: 1px solid var(--line);
}

.settings-choice > button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: calc(var(--ch, 100vh) * 0.052);
  padding: 0 calc(var(--cw, 100vw) * 0.028);
  font-size: min(calc(var(--cw) * 0.03 * var(--rail-scale, 1)), calc(var(--ch, 100vh) * 0.022 * var(--rail-scale, 1)));
  font-weight: 600;
  color: var(--muted);
}

.settings-choice > button + button {
  border-left: 1px solid var(--line);
}

.settings-choice > button.is-on {
  background: var(--accent);
  color: var(--accent-fg);
}

.settings-swatch {
  width: calc(min(var(--ch, 100vh) * 0.033, var(--cw, 100vw) * 0.045));
  height: calc(min(var(--ch, 100vh) * 0.033, var(--cw, 100vw) * 0.045));
  outline: 1px solid transparent;
  outline-offset: 2px;
  transition: transform 200ms ease-out;
}

.settings-swatch:active {
  transform: scale(0.9);
}

.settings-chip {
  padding: calc(var(--ch, 100vh) * 0.006) calc(var(--cw, 100vw) * 0.022);
  border: 1px solid var(--line);
  font-size: min(calc(var(--cw) * 0.028 * var(--rail-scale, 1)), calc(var(--ch, 100vh) * 0.02 * var(--rail-scale, 1)));
  font-weight: 600;
  color: var(--dim);
  white-space: nowrap;
}

.settings-chip.is-on {
  border-color: color-mix(in srgb, var(--accent) 60%, transparent);
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--accent);
}

.settings-progress {
  display: block;
  width: 100%;
  height: 6px;
  overflow: hidden;
  background: color-mix(in srgb, var(--fg) 12%, transparent);
}

.settings-progress > span {
  display: block;
  height: 100%;
  background: var(--accent);
  transition: width 320ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
</style>

<template>
  <div ref="rootEl" class="home-root-pad home-page-min mx-auto w-full">
    <!-- Header: the avatar folds into the search box; the right square keeps the
         library destination at every level. -->
    <div class="home-mt-card flex items-center gap-3">
      <button
        v-if="!indexMode"
        type="button"
        class="home-header__avatar ak-clip-tr grid shrink-0 place-items-center border border-line bg-surface text-accent active:scale-95"
        :aria-label="t('settings.search.placeholder')"
        :title="t('settings.search.placeholder')"
        @click="openSearch"
      >
        <span v-if="avatarInitial" class="home-header__initial font-bold leading-none">{{ avatarInitial }}</span>
        <User v-else class="home-header__icon" :size="20" />
      </button>
      <div v-if="!indexMode" class="min-w-0 flex-1">
        <p class="home-section-title truncate font-bold tracking-tight">{{ t("settings.title") }}</p>
      </div>
      <label v-else class="lib-search flex min-w-0 flex-1 items-center gap-3 border border-line bg-surface px-3 ak-clip-tr">
        <button type="button" class="grid shrink-0 place-items-center text-dim hover:text-fg" :aria-label="t('controls.collapse')" @click="backDetail">
          <ChevronLeft :size="18" :stroke-width="2" />
        </button>
        <Search :size="17" :stroke-width="2" class="shrink-0 text-dim" />
        <span v-if="trailLabels.length" class="shrink-0 truncate text-sm text-dim">{{ trailLabels.join(CRUMB_SEP) }}{{ CRUMB_SEP }}</span>
        <input
          :value="draft"
          type="search"
          class="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-dim"
          :placeholder="trailLabels.length ? t('library.search') : t('settings.search.placeholder')"
          :aria-label="t('settings.search.placeholder')"
          @input="onSearchInput"
        />
      </label>
      <button
        type="button"
        class="home-header__avatar ak-clip-tr grid shrink-0 place-items-center border border-line bg-surface active:scale-95"
        :aria-label="t('nav.home')"
        :title="t('nav.home')"
        @click="emit('selectTab', 'home')"
      >
        <Home :size="17" :stroke-width="2" class="text-dim" />
      </button>
    </div>

    <!-- Search results: every matching setting row, with where it lives underneath. -->
    <section v-if="searching" class="home-mt-section">
      <!-- No hit: keep the same kaomoji block as the other empty bands. -->
      <div v-if="!hits.length" class="settings-list">
        <div class="settings-row flex items-center">
          <p class="home-card-title truncate font-medium text-muted">{{ EMPTY_FACE }}</p>
        </div>
      </div>
      <div v-else class="ak-clip-tr border border-line bg-surface settings-card">
        <SettingsRow
          v-for="hit in hits"
          :key="hit.id"
          :data-setting="hit.id"
          :class="{ 'is-flash': flashId === hit.id }"
          :title="t(hit.labelKey)"
          :hint="`${categoryTitle(hit.category)}${CRUMB_SEP}${groupTitle(hit)}`"
          clickable
          @click="revealSetting(hit)"
        >
          <template #control>
            <ChevronRight :size="16" class="text-dim" />
          </template>
        </SettingsRow>
      </div>
    </section>

    <template v-else>
      <!-- Level 1: categories as big covers — the same card the home rail uses. -->
      <section class="home-mt-section">
        <div ref="catRail" class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto">
          <button
            v-for="(category, index) in SETTINGS_CATEGORIES"
            :key="category.id"
            :data-cat="category.id"
            type="button"
            class="home-rec-card ak-clip-tr relative aspect-square shrink-0 overflow-hidden border text-left"
            :class="activeCategory === category.id ? 'border-accent settings-card--current' : 'border-line'"
            :style="{ width: 'calc(var(--ch, 100vh) * 0.25)', backgroundColor: 'var(--surface)' }"
            @click="openCategory(category.id)"
          >
            <span class="settings-wash"></span>
            <component :is="category.icon" class="settings-cover-icon absolute" :size="26" :stroke-width="2" />
            <span class="absolute right-[6%] top-[4%] text-[10px] tabular-nums text-dim">{{ String(index).padStart(2, "0") }}</span>
            <div class="absolute inset-x-0 bottom-0 px-[7%] pb-[6%]">
              <p class="home-rec-title truncate font-semibold text-fg">{{ t(category.titleKey) }}</p>
              <p class="home-rec-artist home-mt-caption truncate text-muted">{{ t("settings.rows.groups", { count: category.groups.length }) }}</p>
            </div>
          </button>
        </div>
      </section>

      <!-- Level 2: the opened category's groups on the small card rail. The band
           stays on screen with a kaomoji before a category is opened. -->
      <section class="home-mt-section">
        <div class="home-mb-title home-mt-card flex items-center justify-between">
          <p class="home-section-title truncate font-bold tracking-tight">{{ activeCategoryMeta ? t(activeCategoryMeta.titleKey) : "" }}</p>
        </div>
        <div v-if="categoryGroups.length" ref="groupRail" class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto">
          <button
            v-for="group in categoryGroups"
            :key="group.id"
            :data-group="group.id"
            type="button"
            class="flex shrink-0 flex-col text-left"
            :style="{ width: 'calc(var(--ch, 100vh) * 0.25 / 3)' }"
            @click="openGroup(group.id)"
          >
            <div
              class="ak-clip-tr relative aspect-square w-full overflow-hidden border"
              :class="activeGroup === group.id ? 'border-accent settings-card--current' : 'border-line'"
              style="background: var(--surface)"
            >
              <span class="settings-wash"></span>
              <component :is="group.icon" class="absolute inset-0 m-auto text-dim" :size="20" :stroke-width="2" />
            </div>
            <div class="home-mt-card min-w-0">
              <p class="home-card-title truncate font-medium">{{ t(group.titleKey) }}</p>
              <p class="home-card-artist truncate text-muted">{{ t("settings.rows.settings", { count: rowsOf(group.id).length }) }}</p>
            </div>
          </button>
        </div>
        <div v-else class="home-pb-rail flex" :style="{ height: 'calc(var(--ch, 100vh) * 0.25 / 3)' }">
          <div class="flex shrink-0 flex-col" :style="{ width: 'calc(var(--ch, 100vh) * 0.25 / 3)' }">
            <div class="ak-clip-tr relative aspect-square w-full overflow-hidden border border-line" style="background: var(--surface)">
              <span class="absolute inset-0 grid place-items-center font-black text-dim">♪</span>
            </div>
            <div class="home-mt-card min-w-0">
              <p class="home-card-title truncate font-medium text-muted">{{ EMPTY_FACE }}</p>
            </div>
          </div>
        </div>
        <p v-if="level === 1" class="settings-note home-mt-card">{{ t("settings.rows.pickGroup") }}</p>
      </section>

      <!-- Level 3: the concrete settings of the opened group. Also always on
           screen: an unopened group leaves one kaomoji block. -->
      <section class="home-mt-section">
        <div class="home-mb-title home-mt-card flex items-center justify-between">
          <p class="home-section-title truncate font-bold tracking-tight">{{ activeGroupMeta ? t(activeGroupMeta.titleKey) : "" }}</p>
        </div>

        <!-- Sources keeps its editor card: one row cannot carry a URL, a user and a
             password field per source. -->
        <SourcesSettings v-if="activeGroup === 'sources'" />

        <div v-else-if="!activeGroup" class="settings-list">
          <div class="settings-row flex items-center">
            <p class="home-card-title truncate font-medium text-muted">{{ EMPTY_FACE }}</p>
          </div>
        </div>

        <div v-else class="settings-list">
          <template v-if="activeGroup === 'profile'">
            <SettingsRow :data-setting="'profile.nickname'" :class="{ 'is-flash': flashId === 'profile.nickname' }" :title="t('settings.profile.nickname')" :hint="t('settings.profile.desc')">
              <template #control>
                <input
                  v-model="profile.profile.nickname"
                  maxlength="32"
                  class="settings-field w-full"
                  :placeholder="t('settings.profile.nicknamePlaceholder')"
                  @change="profile.setNickname(profile.profile.nickname)"
                />
              </template>
            </SettingsRow>
            <SettingsRow :data-setting="'profile.cloud'" :class="{ 'is-flash': flashId === 'profile.cloud' }" :title="t('settings.rows.cloudSync')" :hint="sources.hasCloudSync ? t('settings.profile.synced') : t('settings.profile.localOnly')">
              <template #control>
                <span class="settings-chip" :class="sources.hasCloudSync ? 'is-on' : ''">{{ sources.hasCloudSync ? t("settings.rows.linked") : t("settings.rows.unlinked") }}</span>
              </template>
            </SettingsRow>
          </template>

          <template v-else-if="activeGroup === 'appearance'">
            <SettingsRow :data-setting="'appearance.theme'" :class="{ 'is-flash': flashId === 'appearance.theme' }" :title="t('theme.label')">
              <template #control>
                <div class="settings-choice">
                  <button type="button" :class="theme === 'light' ? 'is-on' : ''" @click="theme = 'light'"><Sun :size="13" />{{ t("theme.light") }}</button>
                  <button type="button" :class="theme === 'dark' ? 'is-on' : ''" @click="theme = 'dark'"><Moon :size="13" />{{ t("theme.dark") }}</button>
                </div>
              </template>
            </SettingsRow>
            <SettingsRow :data-setting="'appearance.accent'" :class="{ 'is-flash': flashId === 'appearance.accent' }" :title="t('accent.label')">
              <template #control>
                <div class="flex flex-wrap items-center justify-end gap-1.5">
                  <button
                    v-for="item in accents"
                    :key="item.id"
                    type="button"
                    class="settings-swatch"
                    :style="{ backgroundColor: item.swatch, outlineColor: accent === item.id ? 'var(--fg)' : 'transparent' }"
                    :title="t(item.key)"
                    @click="accent = item.id"
                  ></button>
                </div>
              </template>
            </SettingsRow>
            <SettingsRow :data-setting="'appearance.language'" :class="{ 'is-flash': flashId === 'appearance.language' }" :title="t('language.label')">
              <template #control>
                <div class="settings-choice">
                  <button
                    v-for="item in localeOptions"
                    :key="item.id"
                    type="button"
                    :class="locale === item.id ? 'is-on' : ''"
                    @click="locale = item.id"
                  >{{ t(item.labelKey) }}</button>
                </div>
              </template>
            </SettingsRow>
          </template>

          <template v-else-if="activeGroup === 'downloads'">
            <SettingsRow :data-setting="'downloads.downloading'" :class="{ 'is-flash': flashId === 'downloads.downloading' }" :title="t('settings.downloads.downloading')" :hint="t('settings.downloads.desc')" clickable @click="emit('downloading')">
              <template #control><ChevronRight :size="16" class="text-dim" /></template>
            </SettingsRow>
            <SettingsRow :data-setting="'downloads.downloaded'" :class="{ 'is-flash': flashId === 'downloads.downloaded' }" :title="t('settings.downloads.downloaded')" clickable @click="emit('downloaded')">
              <template #control><ChevronRight :size="16" class="text-dim" /></template>
            </SettingsRow>
          </template>

          <template v-else-if="activeGroup === 'about'">
            <SettingsRow :data-setting="'about.version'" :class="{ 'is-flash': flashId === 'about.version' }" :title="t('settings.about.version')">
              <template #control><span class="settings-value">{{ appCodename }}</span></template>
            </SettingsRow>
            <SettingsRow :data-setting="'about.author'" :class="{ 'is-flash': flashId === 'about.author' }" :title="t('settings.about.author')">
              <template #control><span class="settings-value">{{ t("settings.about.authorName") }}</span></template>
            </SettingsRow>
            <div class="settings-block">
              <p class="settings-note">{{ t("settings.about.tagline") }}</p>
            </div>
          </template>

          <template v-else-if="activeGroup === 'cacheDir'">
            <div :data-setting="'cache.dir'" class="settings-block" :class="{ 'is-flash': flashId === 'cache.dir' }">
              <div class="flex items-center gap-2">
                <input v-model="cacheDir" class="settings-field flex-1" />
                <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.save')" :title="t('settings.cache.save')" @click="saveCacheDir"><Check :size="16" /></button>
              </div>
              <p class="settings-note">{{ t("settings.cache.desc") }}</p>
            </div>
          </template>

          <template v-else-if="activeGroup === 'stream'">
            <SettingsRow :data-setting="'cache.stream'" :class="{ 'is-flash': flashId === 'cache.stream' }" :title="t('settings.cache.streamEnabled')" :hint="t('settings.cache.streamDesc')">
              <template #control>
                <input :checked="streamEnabled" class="ak-switch" type="checkbox" :aria-label="t('settings.cache.streamEnabled')" @change="toggleStreamEnabled" />
              </template>
            </SettingsRow>
            <div :data-setting="'cache.usage'" class="settings-block" :class="{ 'is-flash': flashId === 'cache.usage' }">
              <div class="flex items-baseline justify-between">
                <span class="settings-block__label">{{ t("settings.cache.usage") }}</span>
                <span class="settings-value">{{ formatBytes(streamBytes) }} / {{ formatBytes(streamLimitBytes) }}</span>
              </div>
              <span class="settings-progress"><span :style="{ width: `${streamPercent}%` }"></span></span>
            </div>
            <div :data-setting="'cache.prefetch'" class="settings-block" :class="{ 'is-flash': flashId === 'cache.prefetch' }">
              <label class="settings-block__label">{{ t("settings.cache.prefetch") }}</label>
              <div class="flex items-center gap-2">
                <input v-model.number="prefetchSeconds" type="number" min="30" max="200" step="10" class="settings-field w-24" />
                <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.prefetchSave')" :title="t('settings.cache.prefetchSave')" @click="savePrefetchSeconds"><Check :size="16" /></button>
              </div>
              <p class="settings-note">{{ t("settings.cache.prefetchDesc") }}</p>
            </div>
          </template>

          <template v-else-if="activeGroup === 'download'">
            <div :data-setting="'cache.concurrent'" class="settings-block" :class="{ 'is-flash': flashId === 'cache.concurrent' }">
              <label class="settings-block__label">{{ t("settings.cache.concurrent") }}</label>
              <div class="flex items-center gap-2">
                <input v-model.number="maxConcurrentDownloads" type="number" min="1" max="8" step="1" class="settings-field w-24" />
                <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.concurrentSave')" :title="t('settings.cache.concurrentSave')" @click="saveMaxConcurrentDownloads"><Check :size="16" /></button>
              </div>
              <p class="settings-note">{{ t("settings.cache.concurrentDesc") }}</p>
            </div>
          </template>

          <template v-else-if="activeGroup === 'storage'">
            <SettingsRow :data-setting="'cache.pinned'" :class="{ 'is-flash': flashId === 'cache.pinned' }" :title="t('settings.cache.pinned')">
              <template #control><span class="settings-value">{{ formatBytes(cachePinned) }}</span></template>
            </SettingsRow>
            <SettingsRow
              :data-setting="'cache.clear'"
              :class="{ 'is-flash': flashId === 'cache.clear', 'opacity-60': clearingCache }"
              :title="t(clearingCache ? 'settings.cache.clearing' : 'settings.cache.clear')"
              :hint="t('settings.cache.clearHint')"
              tone="danger"
              clickable
              @click="clearCache"
            >
              <template #control><Trash2 :size="16" class="text-rose-500" /></template>
            </SettingsRow>
          </template>

          <template v-else-if="activeGroup === 'sync'">
            <SettingsRow :data-setting="'sources.syncTarget'" :class="{ 'is-flash': flashId === 'sources.syncTarget' }" :title="t('settings.rows.syncTarget')">
              <template #control><span class="settings-value truncate">{{ syncTargetName ?? t("settings.rows.syncNone") }}</span></template>
            </SettingsRow>
            <SettingsRow
              :data-setting="'sources.cloud'"
              :class="{ 'is-flash': flashId === 'sources.cloud' }"
              :title="t('settings.rows.cloudStatus')"
              :hint="sources.hasCloudSync ? t('settings.sources.cloudAvailable') : t('settings.sources.cloudUnavailable')"
            >
              <template #control><span class="settings-chip" :class="sources.hasCloudSync ? 'is-on' : ''">{{ sources.hasCloudSync ? t("settings.rows.linked") : t("settings.rows.unlinked") }}</span></template>
            </SettingsRow>
          </template>

          <template v-else-if="activeGroup === 'lyricFetch'">
            <SettingsRow :data-setting="'lyrics.enabled'" :class="{ 'is-flash': flashId === 'lyrics.enabled' }" :title="t('settings.lyrics.enable')" :hint="t('settings.lyrics.enableHint')">
              <template #control><input v-model="lyrics.enabled" class="ak-switch" type="checkbox" /></template>
            </SettingsRow>
            <div :data-setting="'lyrics.providers'" class="settings-block" :class="{ 'is-flash': flashId === 'lyrics.providers' }">
              <span class="settings-block__label">{{ t("settings.lyrics.providers") }}</span>
              <p class="settings-note">{{ t("settings.lyrics.providersHint") }}</p>
              <LyricProviderOrder :model-value="onlineProviders" :disabled="!lyrics.enabled" @update:model-value="setOnlineProviders" />
            </div>
          </template>

          <template v-else-if="activeGroup === 'lyricDisplay'">
            <SettingsRow :data-setting="'lyrics.blur'" :class="{ 'is-flash': flashId === 'lyrics.blur' }" :title="t('settings.lyrics.blur')" :hint="t('settings.lyrics.blurHint')">
              <template #control><input v-model="lyrics.backgroundBlur" class="ak-switch" type="checkbox" /></template>
            </SettingsRow>
            <div :data-setting="'lyrics.classic'" class="settings-block" :class="{ 'is-flash': flashId === 'lyrics.classic' }">
              <span class="settings-block__label">{{ t("settings.lyrics.classicTitle") }}</span>
              <LyricDisplayControls v-model="lyrics.classic" :available-fonts="allFonts" show-spacing show-ruby />
            </div>
          </template>
        </div>
      </section>
    </template>
  </div>
</template>
