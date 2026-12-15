<!--
 Copyright 2026 Atemukesu
 SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Component } from "vue";
import { Check, ChevronLeft, ChevronRight, HardDrive, Home, Languages, Palette, Search, SlidersHorizontal, Trash2, User } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { invoke } from "../core/api";
import { formatBytes } from "../core/format";
import { pushToast } from "../core/toast";
import { accents } from "../core/app";
import type { Accent, MainTab, Theme } from "../core/app";
import { localeOptions } from "../core/i18n";
import { GROUP_OPTIONS, SETTINGS_GROUPS, SETTINGS_INDEX, THEME_FACES, findGroup } from "./settingsSchema";
import type { GroupId, SettingEntry } from "./settingsSchema";
import { useProfileStore } from "../core/profileStore";
import { useSourcesStore } from "../sources/sourcesStore";
import { useCacheStore } from "../download/cacheStore";
import { useLyricsStore } from "../lyrics/lyricsStore";
import { useSystemFonts } from "../core/fonts";
import type { LyricProvider } from "../core/preferences";
import { registerBackHandler } from "../core/backStack";
import { useRailBudget, useRecRail } from "../core/railBudget";
import SettingsRow from "./SettingsRow.vue";
import SourcesSettings from "../sources/SourcesSettings.vue";
import LyricProviderOrder from "../lyrics/LyricProviderOrder.vue";
import LyricDisplayControls from "../lyrics/LyricDisplayControls.vue";
import pkg from "../../package.json";

/**
 * Settings shell: three stacked levels, each the same shape as a home band —
 * text title on top, a rail of covers underneath.
 *
 *   1. `设置`   one large cover (the page itself)
 *   2. `子集`   one small square cover per group
 *   3. `子集`   the open group's options, one square cover each
 *
 * A cover that needs text input (nickname, cache directory, pre-buffer seconds)
 * or a deep editor (sources, lyric providers, lyric display) opens a single
 * block below its rail; everything else is settled by the tap itself.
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

/** Public release codename (e.g. Lyra); shown on the root cover and in About. */
const appCodename = pkg.codename ?? pkg.version;
const rootEl = ref<HTMLElement | null>(null);
const groupRail = ref<HTMLElement | null>(null);
const optionRail = ref<HTMLElement | null>(null);

/* --------------------------- band geometry -------------------------------- */
/* Sizes come from `core/railBudget`, the very module the home page measures
   with, so each band here matches its home counterpart to the pixel: the root
   is the big card (ch × 0.25) and levels two and three are rail cards (cover +
   the same caption slot). A band therefore never changes height when its
   contents change — an empty rail keeps exactly the strip a full one has. */
const { cardW: heroEdge, measure: measureHero } = useRecRail();
const { cover: railCover, cardH: railBandH, measure: measureRail } = useRailBudget();
function measureBands() {
  measureHero(rootEl.value);
  measureRail(rootEl.value);
}

/** Levels two and three both carry this fixed heading. */
const SUBSET_LABEL = computed(() => t("settings.subsets"));

/* ------------------------------ trail state ------------------------------ */

const activeGroup = ref<GroupId | null>(null);
const draft = ref("");
const needle = computed(() => draft.value.trim().toLowerCase());
const searching = computed(() => needle.value.length > 0);
const activeGroupMeta = computed(() => (activeGroup.value ? findGroup(activeGroup.value) ?? null : null));
const CRUMB_SEP = " > ";
/** Empty band placeholder: a band stays on screen with a kaomoji, never blank. */
const EMPTY_FACE = "(・ω・)";
/** Root crumb stays in the tree but is hidden, as on the library page. */
const SHOW_ROOT_CRUMB = false;
const trailLabels = computed<string[]>(() => (activeGroupMeta.value ? [t(activeGroupMeta.value.titleKey)] : []));

/** Deep editors that need more than a tap; one open at a time. */
type Expanded = "nickname" | "cacheDir" | "prefetch" | "concurrent" | "sources" | "providers" | "display" | null;
const expanded = ref<Expanded>(null);

function openGroup(id: GroupId) {
  activeGroup.value = id;
  expanded.value = null;
  if (groupRail.value) groupRail.value.scrollLeft = 0;
  if (optionRail.value) optionRail.value.scrollLeft = 0;
  scrollPageToTop();
}

function closeGroup() {
  activeGroup.value = null;
  expanded.value = null;
}

/** Back: clear the keyword first, then drop the group, then leave for home. */
function backDetail() {
  if (searching.value) draft.value = "";
  else if (activeGroup.value) closeGroup();
  else emit("selectTab", "home");
}

/** Android back: same order as the chevron; `false` lets the shell leave. */
function handleBack(): boolean {
  // Hidden copies (the other layout branch) never consume the press.
  if (!rootEl.value || rootEl.value.offsetParent === null) return false;
  if (searching.value) { draft.value = ""; return true; }
  if (expanded.value) { expanded.value = null; return true; }
  if (activeGroup.value) { closeGroup(); return true; }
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

const groupTitleOf = (id: GroupId) => t(findGroup(id)?.titleKey ?? "");

/** A keyword matches the option's label, its aliases, or the group it sits under. */
const hits = computed<SettingEntry[]>(() => {
  const n = needle.value;
  if (!n) return [];
  return SETTINGS_INDEX.filter((entry) => {
    const haystack = [t(entry.labelKey), groupTitleOf(entry.group), ...entry.keywords].join(" ").toLowerCase();
    return haystack.includes(n);
  });
});

const flashId = ref<string | null>(null);
let flashTimer = 0;

/** Jump to an option: land its group, then scroll the tile into view and flash it. */
async function revealSetting(entry: SettingEntry) {
  activeGroup.value = entry.group;
  expanded.value = null;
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

/* --------------------------------- tiles ---------------------------------- */

/** One square option cover: label under it, value as its caption. */
interface Tile {
  key: string;
  label: string;
  value?: string;
  icon?: Component;
  /** Fill the cover with this colour (theme / accent previews). */
  swatch?: string;
  /** Ink on a filled cover. */
  ink?: string;
  selected?: boolean;
  run: () => void;
}

const yesNo = (on: boolean) => t(on ? "settings.options.on" : "settings.options.off");

const options = computed<Tile[]>(() => {
  const group = activeGroup.value;
  if (!group) return [];
  switch (group) {
    case "profile":
      return [
        {
          key: "profile.nickname",
          label: profile.profile.nickname.trim() || t("settings.profile.nicknamePlaceholder"),
          value: t("settings.profile.nickname"),
          icon: User,
          selected: expanded.value === "nickname",
          run: () => { expanded.value = expanded.value === "nickname" ? null : "nickname"; },
        },
      ];
    case "theme":
      return (["light", "dark"] as const).map((id) => ({
        key: `theme.${id}`,
        label: t(id === "light" ? "theme.light" : "theme.dark"),
        icon: THEME_FACES[id],
        swatch: id === "light" ? "#f3f1ec" : "#17191d",
        ink: id === "light" ? "#3a3a3a" : "#f2f2f2",
        selected: theme.value === id,
        run: () => { theme.value = id; },
      }));
    case "color":
      return accents.map((item) => ({
        key: `color.${item.id}`,
        label: t(item.key),
        swatch: item.swatch,
        ink: "#ffffff",
        selected: accent.value === item.id,
        run: () => { accent.value = item.id; },
      }));
    case "language":
      return localeOptions.map((item) => ({
        key: `language.${item.id}`,
        label: t(item.labelKey),
        icon: Languages,
        selected: locale.value === item.id,
        run: () => { locale.value = item.id; },
      }));
    case "downloads":
      return [
        {
          key: "downloads.downloading",
          label: t("settings.downloads.downloading"),
          value: t("settings.downloads.desc"),
          icon: SlidersHorizontal,
          run: () => emit("downloading"),
        },
        {
          key: "downloads.downloaded",
          label: t("settings.downloads.downloaded"),
          icon: HardDrive,
          run: () => emit("downloaded"),
        },
        {
          key: "cache.concurrent",
          label: t("settings.cache.concurrent"),
          value: t("settings.options.count", { count: maxConcurrentDownloads.value }),
          icon: SlidersHorizontal,
          selected: expanded.value === "concurrent",
          run: () => { expanded.value = expanded.value === "concurrent" ? null : "concurrent"; },
        },
      ];
    case "about":
      return [
        { key: "about.version", label: t("settings.about.version"), value: appCodename, icon: SlidersHorizontal, run: () => {} },
        { key: "about.author", label: t("settings.about.author"), value: t("settings.about.authorName"), icon: User, run: () => {} },
      ];
    case "cacheDir":
      return [
        {
          key: "cache.dir",
          label: t("settings.cache.dir"),
          value: cacheDir.value || "—",
          icon: HardDrive,
          selected: expanded.value === "cacheDir",
          run: () => { expanded.value = expanded.value === "cacheDir" ? null : "cacheDir"; },
        },
        {
          key: "cache.pinned",
          label: t("settings.cache.pinned"),
          value: formatBytes(cachePinned.value),
          icon: HardDrive,
          run: () => {},
        },
        {
          key: "cache.clear",
          label: t(clearingCache.value ? "settings.cache.clearing" : "settings.cache.clear"),
          value: t("settings.cache.clearHint"),
          icon: Trash2,
          run: () => void clearCache(),
        },
      ];
    case "stream":
      return [
        {
          key: "cache.stream",
          label: t("settings.cache.streamEnabled"),
          value: yesNo(streamEnabled.value),
          icon: SlidersHorizontal,
          selected: streamEnabled.value,
          run: () => void toggleStreamEnabled(),
        },
        {
          key: "cache.usage",
          label: t("settings.cache.usage"),
          value: `${formatBytes(streamBytes.value)} / ${formatBytes(streamLimitBytes.value)}`,
          icon: HardDrive,
          run: () => {},
        },
        {
          key: "cache.prefetch",
          label: t("settings.cache.prefetch"),
          value: t("settings.options.seconds", { count: prefetchSeconds.value }),
          icon: SlidersHorizontal,
          selected: expanded.value === "prefetch",
          run: () => { expanded.value = expanded.value === "prefetch" ? null : "prefetch"; },
        },
      ];
    case "sources":
      return [
        {
          key: "sources.list",
          label: t("settings.sources.title"),
          value: t("settings.options.sources", { count: sources.sources.length }),
          icon: HardDrive,
          selected: expanded.value === "sources",
          run: () => { expanded.value = expanded.value === "sources" ? null : "sources"; },
        },
      ];
    case "sync":
      return [
        {
          key: "sources.syncTarget",
          label: t("settings.rows.syncTarget"),
          value: sources.sources.find((source) => source.id === sources.syncId)?.name ?? t("settings.rows.syncNone"),
          icon: Palette,
          run: () => {},
        },
        {
          key: "sources.cloud",
          label: t("settings.rows.cloudStatus"),
          value: sources.hasCloudSync ? t("settings.rows.linked") : t("settings.rows.unlinked"),
          icon: Palette,
          run: () => {},
        },
      ];
    case "lyricFetch":
      return [
        {
          key: "lyrics.enabled",
          label: t("settings.lyrics.enable"),
          value: yesNo(lyrics.enabled),
          icon: Search,
          selected: lyrics.enabled,
          run: () => { lyrics.enabled = !lyrics.enabled; },
        },
        {
          key: "lyrics.providers",
          label: t("settings.lyrics.providers"),
          value: t("settings.options.providers", { count: onlineProviders.value.length }),
          icon: Search,
          selected: expanded.value === "providers",
          run: () => { expanded.value = expanded.value === "providers" ? null : "providers"; },
        },
      ];
    case "lyricDisplay":
      return [
        {
          key: "lyrics.blur",
          label: t("settings.lyrics.blur"),
          value: yesNo(lyrics.backgroundBlur),
          icon: Search,
          selected: lyrics.backgroundBlur,
          run: () => { lyrics.backgroundBlur = !lyrics.backgroundBlur; },
        },
        {
          key: "lyrics.classic",
          label: t("settings.lyrics.classicTitle"),
          value: t("settings.options.presets"),
          icon: Search,
          selected: expanded.value === "display",
          run: () => { expanded.value = expanded.value === "display" ? null : "display"; },
        },
      ];
    default:
      return [];
  }
});

/* --------------------------------- derived -------------------------------- */

/** Keep the selected group in view when the trail is restored from search. */
function centerInRail(rail: HTMLElement | null, selector: string) {
  if (!rail) return;
  const item = rail.querySelector<HTMLElement>(selector);
  if (!item) return;
  const offset = item.getBoundingClientRect().left - rail.getBoundingClientRect().left + rail.scrollLeft;
  rail.scrollTo({ left: Math.max(0, offset - (rail.clientWidth - item.clientWidth) / 2), behavior: "smooth" });
}

watch(activeGroup, async () => {
  await nextTick();
  if (activeGroup.value) centerInRail(groupRail.value, `[data-group="${activeGroup.value}"]`);
});

let unregisterBack = () => {};

onMounted(() => {
  measureBands();
  window.addEventListener("resize", measureBands);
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
  window.removeEventListener("resize", measureBands);
  unbindShellGesture();
  unregisterBack();
  window.clearInterval(usageTimer);
  window.clearTimeout(flashTimer);
});
</script>

<style scoped>
/* Level covers and search hits flash the accent when reached from search. */
.is-flash {
  animation: settings-flash 1.4s ease-out;
}

@keyframes settings-flash {
  0% { background-color: color-mix(in srgb, var(--accent) 34%, transparent); }
  100% { background-color: transparent; }
}

/* Cover glyph sits top-left on the wash; turns accent while its group is open. */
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

.settings-card--current .settings-cover-icon {
  color: var(--accent);
}

/* A single editing block below the option rail: label, control, note. */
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

/* Icon-only commit button, same square as the field height. */
.settings-save--icon {
  display: grid;
  width: calc(var(--ch, 100vh) * 0.062);
  padding: 0;
  place-items: center;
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
</style>

<template>
  <div ref="rootEl" class="home-root-pad home-page-min mx-auto w-full">
    <!-- Header: search box open by default (same shape as the library), with the
         home square on the right. -->
    <div class="home-mt-card flex items-center gap-3">
      <label class="lib-search flex min-w-0 flex-1 items-center gap-3 border border-line bg-surface px-3 ak-clip-tr">
        <button type="button" class="grid shrink-0 place-items-center text-dim hover:text-fg" :aria-label="t('controls.collapse')" @click="backDetail">
          <ChevronLeft :size="18" :stroke-width="2" />
        </button>
        <Search :size="17" :stroke-width="2" class="shrink-0 text-dim" />
        <span v-if="SHOW_ROOT_CRUMB" class="shrink-0 truncate text-sm text-dim">{{ t("settings.search.root") }}{{ CRUMB_SEP }}</span>
        <span v-if="trailLabels.length" class="shrink-0 truncate text-sm text-dim">{{ trailLabels.join(CRUMB_SEP) }}{{ CRUMB_SEP }}</span>
        <input
          :value="draft"
          type="search"
          class="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-dim"
          :placeholder="t('settings.search.placeholder')"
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

    <!-- Search results: every matching option, with the group it lives in underneath. -->
    <section v-if="searching">
      <div v-if="!hits.length" class="home-pb-rail flex" :style="{ height: `${railBandH}px` }">
        <div class="home-rail-card flex shrink-0 flex-col" :style="{ width: `${railCover}px` }">
          <div class="home-card-cover ak-clip-tr relative aspect-square shrink-0 overflow-hidden border border-line bg-surface" :style="{ height: `${railCover}px` }">
            <span class="home-card-initial absolute inset-0 grid place-items-center font-black text-dim">♪</span>
          </div>
          <div class="home-mt-card w-full min-w-0">
            <p class="home-card-title truncate font-medium text-muted">{{ EMPTY_FACE }}</p>
          </div>
        </div>
      </div>
      <div v-else class="settings-list">
        <SettingsRow
          v-for="hit in hits"
          :key="hit.id"
          :class="{ 'is-flash': flashId === hit.id }"
          :title="t(hit.labelKey)"
          :hint="groupTitleOf(hit.group)"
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
      <!-- Level 1: one large cover for the page itself. Tapping it drops the
           open group and returns to the group rail. -->
      <section>
        <div class="home-mb-title home-mt-section flex items-center justify-between">
          <p class="home-section-title truncate font-bold tracking-tight">{{ t("settings.title") }}</p>
        </div>
        <div class="home-pb-rail flex" :style="{ height: `${heroEdge}px` }">
          <button
            type="button"
            class="home-rec-card ak-clip-tr relative shrink-0 overflow-hidden border text-left"
            :class="activeGroup ? 'border-line' : 'border-accent settings-card--current'"
            :style="{ width: `${heroEdge}px`, height: `${heroEdge}px` }"
            @click="closeGroup"
          >
            <span class="settings-wash"></span>
            <SlidersHorizontal class="settings-cover-icon absolute" :size="26" :stroke-width="2" />
            <div class="absolute inset-x-0 bottom-0 px-[7%] pb-[6%]">
              <p class="home-rec-title truncate font-semibold text-fg">{{ t("settings.title") }}</p>
              <p class="home-rec-artist home-mt-caption truncate text-muted">{{ appCodename }}</p>
            </div>
          </button>
        </div>
      </section>

      <!-- Level 2: every group on one rail of small square covers. -->
      <section>
        <div class="home-mb-title home-mt-section flex items-center justify-between">
          <p class="home-section-title truncate font-bold tracking-tight">{{ SUBSET_LABEL }}</p>
        </div>
        <div
          ref="groupRail"
          class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto"
          :style="{ height: `${railBandH}px` }"
        >
          <button
            v-for="group in SETTINGS_GROUPS"
            :key="group.id"
            :data-group="group.id"
            type="button"
            class="home-rail-card flex shrink-0 flex-col overflow-hidden text-left"
            :style="{ width: `${railCover}px` }"
            @click="openGroup(group.id)"
          >
            <div
              class="home-card-cover ak-clip-tr relative aspect-square shrink-0 overflow-hidden border"
              :class="activeGroup === group.id ? 'border-accent settings-card--current' : 'border-line'"
              :style="{ height: `${railCover}px`, background: 'var(--surface)' }"
            >
              <span class="settings-wash"></span>
              <component :is="group.icon" class="absolute inset-0 m-auto" :size="20" :stroke-width="2" :class="activeGroup === group.id ? 'text-accent' : 'text-dim'" />
            </div>
            <div class="home-mt-card w-full min-w-0">
              <p class="home-card-title truncate font-medium">{{ t(group.titleKey) }}</p>
              <p class="home-card-artist truncate text-muted">{{ t("settings.rows.settings", { count: GROUP_OPTIONS[group.id] }) }}</p>
            </div>
          </button>
        </div>
      </section>

      <!-- Level 3: the group's options as square covers. Empty until a group is
           picked, and then shaped exactly like a home band's empty rail. -->
      <section>
        <div class="home-mb-title home-mt-section flex items-center justify-between">
          <p class="home-section-title truncate font-bold tracking-tight">{{ SUBSET_LABEL }}</p>
        </div>

        <div
          v-if="options.length"
          ref="optionRail"
          class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto"
          :style="{ height: `${railBandH}px` }"
        >
          <button
            v-for="tile in options"
            :key="tile.key"
            :data-setting="tile.key"
            type="button"
            class="home-rail-card flex shrink-0 flex-col overflow-hidden text-left"
            :class="{ 'is-flash': flashId === tile.key }"
            :style="{ width: `${railCover}px` }"
            @click="tile.run()"
          >
            <div
              class="home-card-cover ak-clip-tr relative aspect-square shrink-0 overflow-hidden border"
              :class="tile.selected ? 'border-accent settings-card--current' : 'border-line'"
              :style="{ height: `${railCover}px`, backgroundColor: tile.swatch ?? 'var(--surface)' }"
            >
              <span v-if="!tile.swatch" class="settings-wash"></span>
              <component
                v-if="tile.icon"
                :is="tile.icon"
                class="absolute inset-0 m-auto"
                :size="20"
                :stroke-width="2"
                :style="tile.ink ? { color: tile.ink } : undefined"
                :class="tile.ink ? '' : tile.selected ? 'text-accent' : 'text-dim'"
              />
              <Check
                v-if="tile.selected"
                class="absolute right-[8%] top-[8%]"
                :size="14"
                :stroke-width="2.5"
                :style="tile.ink ? { color: tile.ink } : undefined"
                :class="tile.ink ? '' : 'text-accent'"
              />
            </div>
            <div class="home-mt-card w-full min-w-0">
              <p class="home-card-title truncate font-medium">{{ tile.label }}</p>
              <p class="home-card-artist truncate text-muted">{{ tile.value ?? "" }}</p>
            </div>
          </button>
        </div>

        <div v-else class="home-pb-rail flex" :style="{ height: `${railBandH}px` }">
          <div class="home-rail-card flex shrink-0 flex-col" :style="{ width: `${railCover}px` }">
            <div class="home-card-cover ak-clip-tr relative aspect-square shrink-0 overflow-hidden border border-line bg-surface" :style="{ height: `${railCover}px` }">
              <span class="home-card-initial absolute inset-0 grid place-items-center font-black text-dim">♪</span>
            </div>
            <div class="home-mt-card w-full min-w-0">
              <p class="home-card-title truncate font-medium text-muted">{{ EMPTY_FACE }}</p>
            </div>
          </div>
        </div>

        <!-- One editor at a time, under the rail it belongs to. -->
        <div v-if="activeGroup === 'about'" class="home-mt-card">
          <p class="settings-note">{{ t("settings.about.tagline") }}</p>
        </div>

        <div v-else-if="expanded" class="settings-list home-mt-card">
          <!-- Nickname: tap the name on its cover to come back here and edit it. -->
          <div v-if="expanded === 'nickname'" class="settings-block">
            <label class="settings-block__label" for="settings-nickname">{{ t("settings.profile.nickname") }}</label>
            <div class="flex items-center gap-2">
              <input
                id="settings-nickname"
                v-model="profile.profile.nickname"
                maxlength="32"
                class="settings-field flex-1"
                :placeholder="t('settings.profile.nicknamePlaceholder')"
                @change="profile.setNickname(profile.profile.nickname)"
              />
              <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.save')" :title="t('settings.cache.save')" @click="profile.setNickname(profile.profile.nickname)"><Check :size="16" /></button>
            </div>
            <p class="settings-note">{{ t("settings.profile.desc") }}</p>
          </div>

          <div v-else-if="expanded === 'cacheDir'" class="settings-block">
            <label class="settings-block__label" for="settings-cache-dir">{{ t("settings.cache.dir") }}</label>
            <div class="flex items-center gap-2">
              <input id="settings-cache-dir" v-model="cacheDir" class="settings-field flex-1" />
              <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.save')" :title="t('settings.cache.save')" @click="saveCacheDir"><Check :size="16" /></button>
            </div>
            <p class="settings-note">{{ t("settings.cache.desc") }}</p>
          </div>

          <div v-else-if="expanded === 'prefetch'" class="settings-block">
            <label class="settings-block__label" for="settings-prefetch">{{ t("settings.cache.prefetch") }}</label>
            <div class="flex items-center gap-2">
              <input id="settings-prefetch" v-model.number="prefetchSeconds" type="number" min="30" max="200" step="10" class="settings-field w-24" />
              <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.prefetchSave')" :title="t('settings.cache.prefetchSave')" @click="savePrefetchSeconds"><Check :size="16" /></button>
            </div>
            <p class="settings-note">{{ t("settings.cache.prefetchDesc") }}</p>
          </div>

          <div v-else-if="expanded === 'concurrent'" class="settings-block">
            <label class="settings-block__label" for="settings-concurrent">{{ t("settings.cache.concurrent") }}</label>
            <div class="flex items-center gap-2">
              <input id="settings-concurrent" v-model.number="maxConcurrentDownloads" type="number" min="1" max="8" step="1" class="settings-field w-24" />
              <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.concurrentSave')" :title="t('settings.cache.concurrentSave')" @click="saveMaxConcurrentDownloads"><Check :size="16" /></button>
            </div>
            <p class="settings-note">{{ t("settings.cache.concurrentDesc") }}</p>
          </div>

          <!-- Sources keeps its editor card: one cover cannot carry a URL, a user
               and a password field per source. -->
          <SourcesSettings v-else-if="expanded === 'sources'" />

          <div v-else-if="expanded === 'providers'" class="settings-block">
            <span class="settings-block__label">{{ t("settings.lyrics.providers") }}</span>
            <p class="settings-note">{{ t("settings.lyrics.providersHint") }}</p>
            <LyricProviderOrder :model-value="onlineProviders" :disabled="!lyrics.enabled" @update:model-value="setOnlineProviders" />
          </div>

          <div v-else-if="expanded === 'display'" class="settings-block">
            <span class="settings-block__label">{{ t("settings.lyrics.classicTitle") }}</span>
            <LyricDisplayControls v-model="lyrics.classic" :available-fonts="allFonts" show-spacing show-ruby />
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
