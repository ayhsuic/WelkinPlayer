<!--
 Copyright 2026 Atemukesu
 SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Component } from "vue";
import { Check, ChevronLeft, ChevronRight, Gauge, HardDrive, HardDriveDownload, Home, ImagePlus, Languages, LoaderCircle, Plus, RefreshCw, Search, Server, SlidersHorizontal, Trash2, User, X } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { invoke } from "../core/api";
import { formatBytes } from "../core/format";
import { pushToast } from "../core/toast";
import { accents } from "../core/app";
import type { Accent, MainTab, Theme } from "../core/app";
import { localeOptions } from "../core/i18n";
import { GROUP_OPTIONS, SETTINGS_GROUPS, SETTINGS_INDEX, SUBSET_OPTIONS, THEME_FACES, findGroup, findSubset, subsetsOf } from "./settingsSchema";
import { fileToAvatar } from "../core/avatar";
import type { SourceKind } from "../sources/sources";
import type { GroupId, SettingEntry, SettingGroup, SettingSubset, SubsetId } from "./settingsSchema";
import { useProfileStore } from "../core/profileStore";
import { useSourcesStore } from "../sources/sourcesStore";
import { useCacheStore } from "../download/cacheStore";
import { registerBackHandler } from "../core/backStack";
import { useRailBudget, useRecRail } from "../core/railBudget";
import SettingsRow from "./SettingsRow.vue";
import SourcesSettings from "../sources/SourcesSettings.vue";
import pkg from "../../package.json";

/**
 * Settings shell: three stacked levels, each the same shape as a home band —
 * text title on top, a rail of covers underneath, and each band titled with
 * whatever is actually open at that level.
 *
 *   1. `设置`   the categories (常规 / 来源 / 存储) as large covers
 *   2. `常规`   that category's subsets as small covers (个人资料 / 主题 / …)
 *   3. `主题`   the subset's own options as small covers (浅色 / 暗色 / …)
 *
 * A cover that needs text input (nickname, cache directory, pre-buffer seconds)
 * or a deep editor (avatar history, sources) opens one more band below its
 * rail, titled with that option's own name; everything else is settled by the
 * tap itself.
 */
const theme = defineModel<Theme>("theme", { required: true });
const accent = defineModel<Accent>("accent", { required: true });
const emit = defineEmits<{ downloading: []; downloaded: []; friendlyError: [error: unknown]; selectTab: [tab: MainTab] }>();
const { t, locale } = useI18n();
const profile = useProfileStore();
const sources = useSourcesStore();
const cache = useCacheStore();

/** Public release codename (e.g. Lyra); shown on the root cover and in About. */
const appCodename = pkg.codename ?? pkg.version;
const rootEl = ref<HTMLElement | null>(null);
const groupRail = ref<HTMLElement | null>(null);
const subsetRail = ref<HTMLElement | null>(null);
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

/* ------------------------------ trail state ------------------------------ */

const activeGroup = ref<GroupId | null>(null);
const activeSubset = ref<SubsetId | null>(null);
const draft = ref("");
const needle = computed(() => draft.value.trim().toLowerCase());
const searching = computed(() => needle.value.length > 0);
const activeGroupMeta = computed(() => (activeGroup.value ? findGroup(activeGroup.value) ?? null : null));
const activeSubsetMeta = computed(() => (activeSubset.value ? findSubset(activeSubset.value) ?? null : null));
const CRUMB_SEP = " > ";
/** Empty band placeholder: a band stays on screen with a kaomoji, never blank. */
const EMPTY_FACE = "(・ω・)";
/** Root crumb stays in the tree but is hidden, as on the library page. */
const SHOW_ROOT_CRUMB = false;

/* Band headings name whatever is actually open at that level; the generic word
   only stands in while a level still has nothing behind it. */
const groupHeading = computed(() => (activeGroupMeta.value ? t(activeGroupMeta.value.titleKey) : t("settings.subsets")));
const subsetHeading = computed(() => (activeSubsetMeta.value ? t(activeSubsetMeta.value.titleKey) : groupHeading.value));
const trailLabels = computed<string[]>(() => {
  const labels: string[] = [];
  if (activeGroupMeta.value) labels.push(t(activeGroupMeta.value.titleKey));
  if (activeSubsetMeta.value) labels.push(t(activeSubsetMeta.value.titleKey));
  return labels;
});

/** Subsets of the open category, in that category's own order. */
const groupSubsets = computed(() => (activeGroup.value ? subsetsOf(activeGroup.value) : []));

/** Deep editors that need more than a tap; one open at a time. */
type Expanded = "nickname" | "avatar" | "sync" | "cacheDir" | "prefetch" | "concurrent" | null;
const expanded = ref<Expanded>(null);

/** The editor band is titled after the option it belongs to. */
const EXPANDED_TITLES: Record<Exclude<Expanded, null>, string> = {
  nickname: "settings.profile.nickname",
  avatar: "settings.profile.avatar",
  sync: "settings.profile.sync",
  cacheDir: "settings.cache.dir",
  prefetch: "settings.cache.prefetch",
  concurrent: "settings.cache.concurrent",
};
const editorHeading = computed(() => (expanded.value ? t(EXPANDED_TITLES[expanded.value]) : subsetHeading.value));

/** Open a category: its first subset comes with it so no band sits empty. */
function openGroup(id: GroupId) {
  activeGroup.value = id;
  openSubset(subsetsOf(id)[0]?.id ?? null);
  scrollPageToTop();
}

function openSubset(id: SubsetId | null) {
  activeSubset.value = id;
  expanded.value = null;
  if (optionRail.value) optionRail.value.scrollLeft = 0;
}

function closeGroup() {
  activeGroup.value = null;
  activeSubset.value = null;
  expanded.value = null;
}

/** Back: clear the keyword, close the editor, drop the subset, drop the category,
    then leave for home. */
function backDetail() {
  if (searching.value) draft.value = "";
  else if (expanded.value) expanded.value = null;
  else if (activeSubset.value) openSubset(null);
  else if (activeGroup.value) closeGroup();
  else emit("selectTab", "home");
}

/** Android back: same order as the chevron; `false` lets the shell leave. */
function handleBack(): boolean {
  // Hidden copies (the other layout branch) never consume the press.
  if (!rootEl.value || rootEl.value.offsetParent === null) return false;
  if (searching.value) { draft.value = ""; return true; }
  if (expanded.value) { expanded.value = null; return true; }
  if (activeSubset.value) { openSubset(null); return true; }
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

/** Jump to an option: land its category and subset, then scroll the tile in. */
async function revealSetting(entry: SettingEntry) {
  draft.value = "";
  activeGroup.value = entry.group;
  activeSubset.value = entry.subset;
  expanded.value = null;
  await nextTick();
  ensureInRail(groupRail.value, `[data-group="${entry.group}"]`);
  ensureInRail(subsetRail.value, `[data-subset="${entry.subset}"]`);
  const target = rootEl.value?.querySelector<HTMLElement>(`[data-setting="${entry.id}"]`);
  target?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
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

/* --------------------------------- tiles ---------------------------------- */

/** One square option cover: label under it, value as its caption. */
interface Tile {
  key: string;
  /** Search index id hung on the cover, so a hit can scroll to it. */
  searchId?: string;
  label: string;
  value?: string;
  icon?: Component;
  /** Fill the cover with this colour (theme / accent previews). */
  swatch?: string;
  /** Ink on a filled cover. */
  ink?: string;
  /** Paint this image over the cover (the avatar tile). */
  image?: string;
  selected?: boolean;
  run: () => void;
}

const yesNo = (on: boolean) => t(on ? "settings.options.on" : "settings.options.off");

/** 来源 splits into WebDAV and local folders: one list is on screen at a time. */
const sourceKind = computed<SourceKind>(() => (activeSubset.value === "local" ? "local" : "webdav"));
const sourcesOfKind = computed(() => sources.sources.filter((item) => item.kind === sourceKind.value));
/** Source currently open in the editor under the rail. */
const selectedSourceId = ref<string | null>(null);

/** Covers under a level-one card: sources count what the user configured. */
const groupCaption = (group: SettingGroup) => {
  if (group.id === "sources") return t("settings.options.sources", { count: sources.sources.length });
  return t("settings.rows.settings", { count: GROUP_OPTIONS[group.id] });
};

/** Covers under a level-two card, same rule for the two source subsets. */
const subsetCaption = (subset: SettingSubset) => {
  if (subset.id === "webdav" || subset.id === "local") {
    return t("settings.options.sources", { count: sources.sources.filter((item) => item.kind === subset.id).length });
  }
  return t("settings.rows.settings", { count: SUBSET_OPTIONS[subset.id] });
};

const options = computed<Tile[]>(() => {
  switch (activeSubset.value) {
    case "profile":
      return [
        {
          key: "profile.nickname",
          searchId: "profile.nickname",
          label: profile.nickname || t("settings.profile.nickname"),
          value: "",
          icon: User,
          selected: expanded.value === "nickname",
          run: () => { expanded.value = expanded.value === "nickname" ? null : "nickname"; },
        },
        {
          key: "profile.avatar",
          searchId: "profile.avatar",
          label: t("settings.profile.avatar"),
          value: profile.avatars.length ? t("settings.options.count", { count: profile.avatars.length }) : t("settings.profile.avatarEmpty"),
          icon: ImagePlus,
          image: profile.avatar || undefined,
          selected: expanded.value === "avatar",
          run: () => {
            expanded.value = expanded.value === "avatar" ? null : "avatar";
            avatarDeleteMode.value = false;
          },
        },
        {
          key: "profile.sync",
          searchId: "profile.sync",
          label: t("settings.profile.sync"),
          value: sources.syncSource?.name ?? t("settings.profile.syncLocal"),
          icon: RefreshCw,
          selected: expanded.value === "sync",
          run: () => { expanded.value = expanded.value === "sync" ? null : "sync"; },
        },
      ];
    case "theme":
      return (["light", "dark"] as const).map((id, index) => ({
        key: `theme.${id}`,
        searchId: index === 0 ? "appearance.theme" : undefined,
        label: t(id === "light" ? "theme.light" : "theme.dark"),
        icon: THEME_FACES[id],
        swatch: id === "light" ? "#f3f1ec" : "#17191d",
        ink: id === "light" ? "#3a3a3a" : "#f2f2f2",
        selected: theme.value === id,
        run: () => { theme.value = id; },
      }));
    case "color":
      return accents.map((item, index) => ({
        key: `color.${item.id}`,
        searchId: index === 0 ? "appearance.accent" : undefined,
        label: t(item.key),
        swatch: item.swatch,
        ink: "#ffffff",
        selected: accent.value === item.id,
        run: () => { accent.value = item.id; },
      }));
    case "language":
      return localeOptions.map((item, index) => ({
        key: `language.${item.id}`,
        searchId: index === 0 ? "appearance.language" : undefined,
        label: t(item.labelKey),
        icon: Languages,
        selected: locale.value === item.id,
        run: () => { locale.value = item.id; },
      }));
    case "about":
      return [
        { key: "about.version", searchId: "about.version", label: t("settings.about.version"), value: appCodename, icon: SlidersHorizontal, run: () => {} },
        { key: "about.author", searchId: "about.author", label: t("settings.about.author"), value: t("settings.about.authorName"), icon: User, run: () => {} },
      ];
    case "webdav":
    case "local": {
      const kind = sourceKind.value;
      return [
        {
          key: `sources.${kind}.add`,
          searchId: `sources.${kind}`,
          label: t(kind === "webdav" ? "settings.sources.addWebdav" : "settings.sources.addLocal"),
          icon: Plus,
          run: () => void addSource(),
        },
        ...sourcesOfKind.value.map((source) => ({
          key: `source.${source.id}`,
          label: source.name,
          value: t(source.kind === "webdav" ? "settings.sources.webdav" : "settings.sources.local"),
          icon: source.kind === "webdav" ? Server : HardDrive,
          selected: selectedSourceId.value === source.id,
          run: () => { selectedSourceId.value = selectedSourceId.value === source.id ? null : source.id; },
        })),
      ];
    }
    case "downloads":
      return [
        {
          key: "downloads.downloading",
          searchId: "downloads.downloading",
          label: t("settings.downloads.downloading"),
          value: t("settings.downloads.desc"),
          icon: HardDriveDownload,
          run: () => emit("downloading"),
        },
        {
          key: "downloads.downloaded",
          searchId: "downloads.downloaded",
          label: t("settings.downloads.downloaded"),
          icon: HardDrive,
          run: () => emit("downloaded"),
        },
      ];
    case "cache":
      return [
        {
          key: "cache.concurrent",
          searchId: "cache.concurrent",
          label: t("settings.cache.concurrent"),
          value: t("settings.options.count", { count: maxConcurrentDownloads.value }),
          icon: SlidersHorizontal,
          selected: expanded.value === "concurrent",
          run: () => { expanded.value = expanded.value === "concurrent" ? null : "concurrent"; },
        },
        {
          key: "cache.dir",
          searchId: "cache.dir",
          label: t("settings.cache.dir"),
          value: cacheDir.value || "—",
          icon: HardDrive,
          selected: expanded.value === "cacheDir",
          run: () => { expanded.value = expanded.value === "cacheDir" ? null : "cacheDir"; },
        },
        {
          key: "cache.pinned",
          searchId: "cache.pinned",
          label: t("settings.cache.pinned"),
          value: formatBytes(cachePinned.value),
          icon: HardDrive,
          run: () => {},
        },
        {
          key: "cache.clear",
          searchId: "cache.clear",
          label: t(clearingCache.value ? "settings.cache.clearing" : "settings.cache.clear"),
          value: t("settings.cache.clearHint"),
          icon: Trash2,
          run: () => void clearCache(),
        },
      ];
    case "buffer":
      return [
        {
          key: "cache.stream",
          searchId: "cache.stream",
          label: t("settings.cache.streamEnabled"),
          value: yesNo(streamEnabled.value),
          icon: Gauge,
          selected: streamEnabled.value,
          run: () => void toggleStreamEnabled(),
        },
        {
          key: "cache.prefetch",
          searchId: "cache.prefetch",
          label: t("settings.cache.prefetch"),
          value: t("settings.options.seconds", { count: prefetchSeconds.value }),
          icon: SlidersHorizontal,
          selected: expanded.value === "prefetch",
          run: () => { expanded.value = expanded.value === "prefetch" ? null : "prefetch"; },
        },
        {
          key: "cache.usage",
          searchId: "cache.usage",
          label: t("settings.cache.usage"),
          value: `${formatBytes(streamBytes.value)} / ${formatBytes(streamLimitBytes.value)}`,
          icon: HardDrive,
          run: () => {},
        },
      ];
    default:
      return [];
  }
});


/* ------------------------------ avatar editor ------------------------------ */

/** Long-press on the add tile flips the avatar rail into delete mode. */
const AVATAR_HOLD_MS = 550;
const avatarDeleteMode = ref(false);
const avatarInput = ref<HTMLInputElement | null>(null);
let avatarHoldTimer = 0;
let avatarHoldFired = false;

function onAvatarAddDown() {
  avatarHoldFired = false;
  window.clearTimeout(avatarHoldTimer);
  avatarHoldTimer = window.setTimeout(() => {
    avatarHoldFired = true;
    avatarDeleteMode.value = !avatarDeleteMode.value;
  }, AVATAR_HOLD_MS);
}

function onAvatarAddUp() {
  window.clearTimeout(avatarHoldTimer);
}

/** Short tap opens the picker; in delete mode it closes the mode instead. */
function onAvatarAddClick() {
  if (avatarHoldFired) {
    avatarHoldFired = false;
    return;
  }
  if (avatarDeleteMode.value) {
    avatarDeleteMode.value = false;
    return;
  }
  avatarInput.value?.click();
}

async function onAvatarPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    profile.setAvatar(await fileToAvatar(file));
  } catch (error) {
    emit("friendlyError", error);
  }
}

/** Picking a past avatar makes it current again (and moves it to the front). */
function selectAvatar(url: string) {
  if (avatarDeleteMode.value || profile.avatar === url) return;
  profile.setAvatar(url);
}

/* ------------------------------- sync editor ------------------------------- */

const syncBusy = ref(false);
const syncNote = ref("");
const syncTargetLabel = computed(() => sources.syncSource?.name ?? t("settings.profile.syncLocal"));

/** Push the profile out now, then pull whatever the target holds. */
async function syncNow() {
  if (syncBusy.value) return;
  syncBusy.value = true;
  try {
    await profile.flush();
    await profile.syncRemote();
    syncNote.value = t("settings.profile.syncDone", { time: new Date().toLocaleTimeString(locale.value, { hour: "2-digit", minute: "2-digit" }) });
  } catch (error) {
    syncNote.value = error instanceof Error ? error.message : String(error);
  } finally {
    syncBusy.value = false;
  }
}

/** Flip between the local mirror and the first WebDAV source. */
async function toggleSyncTarget() {
  const cloud = sources.cloudSources[0];
  const next = cloud && sources.syncId !== cloud.id ? cloud.id : null;
  await sources.setSyncId(next);
  await profile.flush();
  syncNote.value = "";
}

/** Create an empty source of the active kind and open it for editing. */
async function addSource() {
  const created = sources.draft(sourceKind.value);
  await sources.addSource(created);
  selectedSourceId.value = created.id;
}

/* --------------------------------- derived -------------------------------- */

/** Bring a card into view only when it is really cut off: a card the user can
    already see must not make the rail slide under their finger. */
function ensureInRail(rail: HTMLElement | null, selector: string) {
  if (!rail) return;
  const item = rail.querySelector<HTMLElement>(selector);
  if (!item) return;
  const railBox = rail.getBoundingClientRect();
  const box = item.getBoundingClientRect();
  // 1px of slack: a card flush with either edge still counts as visible.
  if (box.left >= railBox.left - 1 && box.right <= railBox.right + 1) return;
  // Move by the missing amount only: the card lands flush with the edge it ran
  // past, and everything already on screen stays where the user left it.
  const delta = box.right > railBox.right ? box.right - railBox.right : box.left - railBox.left;
  const max = Math.max(0, rail.scrollWidth - rail.clientWidth);
  rail.scrollTo({ left: Math.min(max, Math.max(0, rail.scrollLeft + delta)), behavior: "smooth" });
}

watch(activeGroup, async () => {
  await nextTick();
  if (activeGroup.value) ensureInRail(groupRail.value, `[data-group="${activeGroup.value}"]`);
});

watch(activeSubset, async () => {
  await nextTick();
  if (activeSubset.value) ensureInRail(subsetRail.value, `[data-subset="${activeSubset.value}"]`);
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

.settings-rec-scrim {
  position: absolute;
  inset: auto 0 0 0;
  height: 46%;
  background: linear-gradient(to top, color-mix(in srgb, var(--bg) 88%, transparent), transparent);
  pointer-events: none;
}

.settings-cover-icon {
  left: 8%;
  top: 9%;
  color: var(--dim);
}

.settings-card--current .settings-rec-scrim {
  position: absolute;
  inset: auto 0 0 0;
  height: 46%;
  background: linear-gradient(to top, color-mix(in srgb, var(--bg) 88%, transparent), transparent);
  pointer-events: none;
}

.settings-cover-icon {
  color: var(--accent);
}

/* A single editing block below the option rail: label, control, note. */
/* ---- open editor: a third band of covers, no shared card behind it -------- */

.settings-row {
  display: grid;
  gap: calc(var(--ch, 100vh) * 0.009);
}

/* Delete badge and check on an avatar cover. */
.settings-avatar-check {
  position: absolute;
  right: 4px;
  bottom: 4px;
  color: var(--accent);
  filter: drop-shadow(0 0 3px rgba(0, 0, 0, 0.55));
}

.settings-avatar-del {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  background: color-mix(in srgb, var(--bg) 82%, transparent);
  color: var(--fg);
  border-left: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.settings-block {
  display: grid;
  gap: calc(var(--ch, 100vh) * 0.009);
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
  height: calc(var(--ch, 100vh) * 0.055);
  clip-path: polygon(0 0, calc(100% - var(--cut-sm, 8px)) 0, 100% var(--cut-sm, 8px), 100% 100%, 0 100%);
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
  height: calc(var(--ch, 100vh) * 0.055);
  clip-path: polygon(0 0, calc(100% - var(--cut-sm, 8px)) 0, 100% var(--cut-sm, 8px), 100% 100%, 0 100%);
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
  width: calc(var(--ch, 100vh) * 0.055);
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
      <!-- Band 1: the categories as large covers, the same card the home page's
           first band uses. Tapping the open one again folds it back. -->
      <section>
        <div class="home-mb-title home-mt-card flex items-center justify-between">
          <p class="home-section-title truncate font-bold tracking-tight">{{ t("settings.title") }}</p>
        </div>
        <div
          ref="groupRail"
          class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto rail-host--inline"
          :style="{ height: `${heroEdge}px` }"
        >
          <button
            v-for="group in SETTINGS_GROUPS"
            :key="group.id"
            :data-group="group.id"
            type="button"
            class="home-rec-card ak-clip-tr relative shrink-0 overflow-hidden border text-left"
            :class="activeGroup === group.id ? 'border-accent settings-card--current' : 'border-line'"
            :style="{ width: `${heroEdge}px`, height: `${heroEdge}px`, background: 'var(--surface)' }"
            @click="activeGroup === group.id ? closeGroup() : openGroup(group.id)"
          >
            <img
              v-if="group.id === 'general' && profile.avatar"
              :src="profile.avatar"
              alt=""
              class="absolute inset-0 h-full w-full object-cover"
            />
            <template v-else>
              <span class="settings-wash"></span>
              <component :is="group.icon" class="settings-cover-icon absolute" :size="26" :stroke-width="2" :class="activeGroup === group.id ? 'text-accent' : 'text-dim'" />
            </template>
            <span v-if="group.id === 'general' && profile.avatar" class="settings-rec-scrim"></span>
            <div class="absolute inset-x-0 bottom-0 px-[7%] pb-[6%]">
              <p class="home-rec-title truncate font-semibold text-fg">{{ t(group.titleKey) }}</p>
              <p class="home-rec-artist home-mt-caption truncate text-muted">{{ groupCaption(group) }}</p>
            </div>
          </button>
        </div>
      </section>

      <!-- Band 2: the open category's subsets, titled with the category's own
           name. Empty until a category is picked, and then shaped exactly like a
           home band's empty rail. -->
      <section>
        <div class="home-mb-title home-mt-section flex items-center justify-between">
          <p class="home-section-title truncate font-bold tracking-tight">{{ groupHeading }}</p>
          <span v-if="groupSubsets.length" class="home-rail-pages font-medium text-muted">{{ groupSubsets.length }}</span>
        </div>

        <div
          v-if="groupSubsets.length"
          ref="subsetRail"
          class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto rail-host--inline"
          :style="{ height: `${railBandH}px` }"
        >
          <button
            v-for="subset in groupSubsets"
            :key="subset.id"
            :data-subset="subset.id"
            type="button"
            class="home-rail-card flex shrink-0 flex-col text-left"
            :style="{ width: `${railCover}px` }"
            @click="openSubset(subset.id)"
          >
            <div
              class="home-card-cover ak-clip-tr relative aspect-square shrink-0 overflow-hidden border"
              :class="activeSubset === subset.id ? 'border-accent settings-card--current' : 'border-line'"
              :style="{ height: `${railCover}px`, backgroundColor: 'var(--surface)' }"
            >
              <span class="settings-wash"></span>
              <component :is="subset.icon" class="absolute inset-0 m-auto" :size="20" :stroke-width="2" :class="activeSubset === subset.id ? 'text-accent' : 'text-dim'" />
              <Check
                v-if="activeSubset === subset.id"
                class="absolute right-[8%] top-[8%] text-accent"
                :size="14"
                :stroke-width="2.5"
              />
            </div>
            <div class="home-mt-card w-full min-w-0">
              <p class="home-card-title truncate font-medium">{{ t(subset.titleKey) }}</p>
              <p class="home-card-artist truncate text-muted">{{ subsetCaption(subset) }}</p>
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
      </section>

      <!-- Band 3: the open subset's options, titled with the subset's own name.
           Only drawn once a category is open, so the page never carries two
           placeholder bands under the same generic heading. -->
      <section v-if="activeGroup">
        <div class="home-mb-title home-mt-section flex items-center justify-between">
          <p class="home-section-title truncate font-bold tracking-tight">{{ subsetHeading }}</p>
        </div>

        <div
          v-if="options.length"
          ref="optionRail"
          class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto rail-host--inline"
          :style="{ height: `${railBandH}px` }"
        >
          <button
            v-for="tile in options"
            :key="tile.key"
            :data-setting="tile.searchId"
            type="button"
            class="home-rail-card flex shrink-0 flex-col text-left"
            :class="{ 'is-flash': flashId === tile.searchId }"
            :style="{ width: `${railCover}px` }"
            @click="tile.run()"
          >
            <div
              class="home-card-cover ak-clip-tr relative aspect-square shrink-0 overflow-hidden border"
              :class="tile.selected ? 'border-accent settings-card--current' : 'border-line'"
              :style="{ height: `${railCover}px`, backgroundColor: tile.swatch ?? 'var(--surface)' }"
            >
              <img v-if="tile.image" :src="tile.image" alt="" class="absolute inset-0 h-full w-full object-cover" />
              <span v-else-if="!tile.swatch" class="settings-wash"></span>
              <component
                v-if="tile.icon && !tile.image"
                :is="tile.icon"
                class="absolute inset-0 m-auto"
                :size="20"
                :stroke-width="2"
                :style="tile.ink ? { color: tile.ink } : undefined"
                :class="tile.ink ? '' : tile.selected ? 'text-accent' : 'text-dim'"
              />
              <Check
                v-if="tile.selected && !tile.image"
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

        <!-- About: a single line under the rail, no card of its own. -->
        <div v-if="activeSubset === 'about'" class="home-mt-section">
          <p class="settings-note">{{ t("settings.about.tagline") }}</p>
        </div>

        <!-- Sources: the picked source is edited in place under the rail. -->
        <SourcesSettings
          v-else-if="activeSubset === 'webdav' || activeSubset === 'local'"
          class="home-mt-section"
          bare
          :only-kind="sourceKind"
          :only-id="selectedSourceId"
        />
      </section>

      <!-- Band 4: the open option's editor, titled with that option's name. Its
           actions are cover buttons on the same rail budget as the home page,
           with no shared background card behind them. -->
      <section v-if="expanded">
        <div class="home-mb-title home-mt-section flex items-center justify-between">
          <p class="home-section-title truncate font-bold tracking-tight">{{ editorHeading }}</p>
        </div>

        <div v-if="expanded === 'nickname'" class="settings-row">
          <div class="flex items-center gap-2">
            <input
              id="settings-nickname"
              :aria-label="t('settings.profile.nickname')"
              v-model="profile.profile.nickname"
              maxlength="32"
              class="settings-field flex-1"
              :placeholder="t('settings.profile.nicknamePlaceholder')"
              @change="profile.setNickname(profile.profile.nickname)"
            />
            <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.save')" :title="t('settings.cache.save')" @click="profile.setNickname(profile.profile.nickname)"><Check :size="16" /></button>
          </div>
        </div>

        <div v-else-if="expanded === 'cacheDir'" class="settings-row">
          <div class="flex items-center gap-2">
            <input id="settings-cache-dir"
              :aria-label="t('settings.cache.dir')" v-model="cacheDir" class="settings-field flex-1" />
            <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.save')" :title="t('settings.cache.save')" @click="saveCacheDir"><Check :size="16" /></button>
          </div>
        </div>

        <div v-else-if="expanded === 'prefetch'" class="settings-row">
          <div class="flex items-center gap-2">
            <input id="settings-prefetch"
              :aria-label="t('settings.cache.prefetch')" v-model.number="prefetchSeconds" type="number" min="30" max="200" step="10" class="settings-field w-24" />
            <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.prefetchSave')" :title="t('settings.cache.prefetchSave')" @click="savePrefetchSeconds"><Check :size="16" /></button>
          </div>
        </div>

        <div v-else-if="expanded === 'concurrent'" class="settings-row">
          <div class="flex items-center gap-2">
            <input id="settings-concurrent"
              :aria-label="t('settings.cache.concurrent')" v-model.number="maxConcurrentDownloads" type="number" min="1" max="8" step="1" class="settings-field w-24" />
            <button type="button" class="settings-save settings-save--icon" :aria-label="t('settings.cache.concurrentSave')" :title="t('settings.cache.concurrentSave')" @click="saveMaxConcurrentDownloads"><Check :size="16" /></button>
          </div>
        </div>

        <!-- Avatar: one cover per avatar; the first cover adds, and a long
             press on it turns the band into delete mode. -->
        <div v-else-if="expanded === 'avatar'">
          <input ref="avatarInput" type="file" accept="image/*" class="hidden" @change="onAvatarPicked" />
          <div class="home-scroll-pad home-gap-x no-scrollbar flex overflow-x-auto rail-host--inline" :style="{ height: `${railBandH}px` }">
            <button
              type="button"
              class="home-rail-card flex shrink-0 flex-col text-left"
              :style="{ width: `${railCover}px` }"
              :class="{ 'is-flash': avatarDeleteMode }"
              :aria-label="avatarDeleteMode ? t('settings.profile.avatarExit') : t('settings.profile.avatarAdd')"
              @pointerdown="onAvatarAddDown"
              @pointerup="onAvatarAddUp"
              @pointerleave="onAvatarAddUp"
              @pointercancel="onAvatarAddUp"
              @click="onAvatarAddClick"
            >
              <div
                class="home-card-cover ak-clip-tr relative aspect-square shrink-0 overflow-hidden border bg-surface"
                :class="avatarDeleteMode ? 'border-accent' : 'border-line'"
                :style="{ height: `${railCover}px` }"
              >
                <component :is="avatarDeleteMode ? X : Plus" class="absolute inset-0 m-auto" :size="20" :stroke-width="2" :class="avatarDeleteMode ? 'text-accent' : 'text-dim'" />
              </div>
              <div class="home-mt-card w-full min-w-0">
                <p class="home-card-title truncate font-medium">{{ avatarDeleteMode ? t("settings.profile.avatarExit") : t("settings.profile.avatarAdd") }}</p>
                <p class="home-card-artist truncate text-muted">{{ t("settings.options.count", { count: profile.avatars.length }) }}</p>
              </div>
            </button>

            <button
              v-for="(url, index) in profile.avatars"
              :key="index"
              type="button"
              class="home-rail-card flex shrink-0 flex-col text-left"
              :style="{ width: `${railCover}px` }"
              :aria-label="t('settings.profile.avatarUse')"
              @click="selectAvatar(url)"
            >
              <div
                class="home-card-cover ak-clip-tr relative aspect-square shrink-0 overflow-hidden border"
                :class="profile.avatar === url ? 'border-accent' : 'border-line'"
                :style="{ height: `${railCover}px` }"
              >
                <img :src="url" alt="" class="h-full w-full object-cover" />
                <button v-if="avatarDeleteMode" type="button" class="settings-avatar-del" :aria-label="t('settings.profile.avatarRemove')" @click.stop="profile.removeAvatar(url)">
                  <Trash2 :size="13" />
                </button>
                <Check v-if="profile.avatar === url" class="settings-avatar-check" :size="14" :stroke-width="2.5" />
              </div>
              <div class="home-mt-card w-full min-w-0">
                <p class="home-card-title truncate font-medium">{{ profile.avatar === url ? t("settings.profile.avatarCurrent") : t("settings.profile.avatarHistory") }}</p>
              </div>
            </button>
          </div>
        </div>

        <!-- Sync: two covers — sync now, and where it syncs to. -->
        <div v-else-if="expanded === 'sync'" class="home-scroll-pad home-gap-x no-scrollbar flex overflow-x-auto rail-host--inline" :style="{ height: `${railBandH}px` }">
          <button type="button" class="home-rail-card flex shrink-0 flex-col text-left" :style="{ width: `${railCover}px` }" :disabled="syncBusy" @click="syncNow">
            <div class="home-card-cover ak-clip-tr relative aspect-square shrink-0 overflow-hidden border border-line bg-surface" :style="{ height: `${railCover}px` }">
              <LoaderCircle v-if="syncBusy" class="absolute inset-0 m-auto animate-spin text-accent" :size="20" :stroke-width="2" />
              <RefreshCw v-else class="absolute inset-0 m-auto text-dim" :size="20" :stroke-width="2" />
            </div>
            <div class="home-mt-card w-full min-w-0">
              <p class="home-card-title truncate font-medium">{{ t("settings.profile.syncNow") }}</p>
              <p class="home-card-artist truncate text-muted">{{ syncNote }}</p>
            </div>
          </button>
          <button type="button" class="home-rail-card flex shrink-0 flex-col text-left" :style="{ width: `${railCover}px` }" @click="toggleSyncTarget">
            <div class="home-card-cover ak-clip-tr relative aspect-square shrink-0 overflow-hidden border border-line bg-surface" :style="{ height: `${railCover}px` }">
              <Server class="absolute inset-0 m-auto text-dim" :size="20" :stroke-width="2" />
            </div>
            <div class="home-mt-card w-full min-w-0">
              <p class="home-card-title truncate font-medium">{{ t("settings.profile.syncTo") }}</p>
              <p class="home-card-artist truncate text-muted">{{ syncTargetLabel }}</p>
            </div>
          </button>
        </div>
      </section>
    </template>
  </div>
</template>
