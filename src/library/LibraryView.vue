<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Virtualizer } from "virtua/vue";
import { ChevronLeft, Home, Library, LoaderCircle, Search, User } from "@lucide/vue";
import { registerBackHandler } from "../core/backStack";
import { useI18n } from "vue-i18n";
import { usePlayerStore } from "../playback/playerStore";
import type { Track } from "../playback/playerStore";
import { tracksForPaths, useProfileStore } from "../core/profileStore";
import type { Playlist } from "../core/profile";
import { groupTracks, groupKeys, isUnknownGroup, type GroupKind } from "./grouping";
import { coverPending, initial } from "../core/format";
import { trackKey } from "../sources/sources";
import type { View, MainTab } from "../core/app";
import { useCollapsibleHeader } from "../core/useCollapsibleHeader";
import TrackContextMenu from "./TrackContextMenu.vue";
import PlaylistCover from "./PlaylistCover.vue";

withDefaults(defineProps<{ downloadingTrackId?: number | null }>(), { downloadingTrackId: null });
const emit = defineEmits<{ settings: []; downloadMetadata: [track: Track]; editLyrics: [track: Track]; editInfo: [track: Track]; showInfo: [track: Track]; navigate: [view: View]; openPlaylist: [id: string]; selectTab: [tab: MainTab] }>();
const { t } = useI18n();
const player = usePlayerStore();
const profile = useProfileStore();
const contextTrack = ref<Track | null>(null);
const contextPosition = ref({ x: 0, y: 0 });

/** Tracks most recently added to the library, newest source modification first;
   the whole library participates, no count cap. */
const recentlyAdded = computed(() => {
  const indexed = player.tracks
    .map((track, index) => ({ track, index, time: Date.parse(track.modified ?? "") || 0 }))
    .filter((item) => item.track.path);
  indexed.sort((a, b) => (b.time - a.time) || (a.index - b.index));
  return indexed.map((item) => item.track);
});

/** Daily recommendation: a shuffled queue drawn from the recently added list.
   The queue is reseeded on demand (refresh button) or when the added set truly
   changes; a re-list that reapplies the same set keeps the current order. */
const recommended = ref<Track[]>([]);
function shuffleQueue(list: Track[]): Track[] {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function refreshRecommended() {
  recommended.value = shuffleQueue(recentlyAdded.value);
}
// Reseed only when the added track set truly changes; a re-list with the same
// set keeps the current queue. The refresh button reshuffles on demand.
const addedSignature = computed(() => recentlyAdded.value.map((track) => trackKey(track)).join("\n"));
watch(addedSignature, refreshRecommended, { immediate: true });
/** Play history resolved against the loaded library; also backs the built-in
 *  "recent" collection in the index-state playlist wall. */
const recentTracks = computed(() => tracksForPaths(profile.recent, player.tracks));

/** Home queue rail: the live play queue, in playback order. */
const homeQueue = computed(() => player.queue);
const queueRailIndexes = computed(() => homeQueue.value.map((_, i) => i));

/** Empty-state names: a section that stays on screen with nothing to list shows
 *  one placeholder card whose name is a kaomoji, not a sentence. */
const EMPTY_REC_NAME = "( ˘ω˘ )";
const EMPTY_QUEUE_NAME = "( ´ω` )";
/** Empty index slot: the band stays on screen with one kaomoji placeholder. */
const EMPTY_SLOT_NAME = "(・ω・)";

/** Home section toggles: the daily recommendation keeps its bleed/inset choice;
 *  the playlist and queue sections switch between rail and folded list from
 *  their titles, exactly like the two home sections did before. */
const REC_BLEED_KEY = "welkin.home.recBleedMode";
const QUEUE_LIST_KEY = "welkin.home.queueListMode";
const PLAYLIST_FOLD_KEY = "welkin.home.playlistFoldMode";
function readStoredFlag(key: string, fallback: boolean): boolean {
  const raw = localStorage.getItem(key);
  if (raw === null) return fallback;
  return raw === "1";
}
// Daily recommendation rail: true = bleed off the right edge (negative margin,
// cards run to the screen edge); false = clipped inside the content width, the
// last card aligns to the content right edge. Toggled from the section title.
const recBleedMode = ref(readStoredFlag(REC_BLEED_KEY, true));
watch(recBleedMode, (value) => localStorage.setItem(REC_BLEED_KEY, value ? "1" : "0"));
// Section-title style toggles (the home page is the reference for every page):
// 1st rail -> bleed margin on/off, 2nd rail -> folded 3-row columns, 3rd rail ->
// endless vertical list. Each choice survives a restart.
const queueListMode = ref(readStoredFlag(QUEUE_LIST_KEY, false));
watch(queueListMode, (value) => localStorage.setItem(QUEUE_LIST_KEY, value ? "1" : "0"));
// Home playlists: default rail (same small card as the queue rail), title tap
// folds it into three-row columns with the cover on the left.
const playlistFoldMode = ref(readStoredFlag(PLAYLIST_FOLD_KEY, false));
watch(playlistFoldMode, (value) => localStorage.setItem(PLAYLIST_FOLD_KEY, value ? "1" : "0"));

/** First nickname glyph for the home avatar; falls back to the person icon when unnamed. */
const avatarInitial = computed(() => {
  const name = profile.nickname.trim();
  return name ? Array.from(name)[0]?.toUpperCase() ?? "" : "";
});

/** Time-of-day greeting shown beside the avatar, beside the optional nickname. */
const greeting = computed(() => {
  const h = new Date().getHours();
  if (h < 5) return t("home.greetingNight");
  if (h < 11) return t("home.greetingMorning");
  if (h < 13) return t("home.greetingNoon");
  if (h < 18) return t("home.greetingAfternoon");
  if (h < 23) return t("home.greetingEvening");
  return t("home.greetingNight");
});

/* ------------------------- shell state machine ------------------------- */

type EntityKind = "artist" | "album" | "genre" | "year" | "playlist";
type EntityFrame = { kind: "entity"; entityKind: EntityKind; key: string };
type TextFrame = { kind: "text"; text: string };
type Frame = EntityFrame | TextFrame;

/**
 * Mixed drill-down trail: entity frames come from tapping a card; text frames
 * are search keywords committed after tapping a match. Either may appear at any
 * level, so a path can read 资源库 > 2010 > <歌手词> > 某歌手 > <流派词>.
 */
const frames = ref<Frame[]>([]);
/** Whether the collapsed search box has been tapped open into the index shell. */
const searchOpen = ref(false);
/** Active, not-yet-committed keyword typed into the box; filters the pool live. */
const draft = ref("");
const searching = computed(() => draft.value.trim().length > 0);
const mode = computed<"overview" | "index">(() =>
  frames.value.length > 0 || searchOpen.value || searching.value ? "index" : "overview",
);

/** Three index slots, each with its own in-place segment toggle. */
type SegA = "playlists" | "albums";
type SegB = "artists" | "years";
type SegC = "genres" | "tracks";
const segA = ref<SegA>("albums");
const segB = ref<SegB>("artists");
const segC = ref<SegC>("tracks");

/** Standalone track detail (long-press), separate from the index trail. */
const trackDetail = ref<Track | null>(null);

const needle = computed(() => draft.value.trim().toLowerCase());
/** Match a record's own text fields against a keyword; empty keyword matches all. */
function matchFields(fields: (string | undefined)[], n: string) {
  if (!n) return true;
  return fields.some((f) => (f ?? "").toLowerCase().includes(n));
}
/** A track matches a keyword across its own text fields. */
function trackMatches(t: Track, n: string) {
  return matchFields([t.title, t.artist, t.album, t.genre, String(t.year ?? "")], n);
}

const unknownKey: Record<GroupKind, string> = {
  artists: "library.collections.unknownArtist",
  albums: "library.collections.unknownAlbum",
  years: "library.collections.unknownYear",
  genres: "library.collections.unknownGenre",
};

/** Map an entity frame back to its grouping kind. */
function frameGroupKind(entityKind: EntityKind): GroupKind {
  switch (entityKind) {
    case "album": return "albums";
    case "genre": return "genres";
    case "year": return "years";
    default: return "artists";
  }
}

/** Localized label for an entity frame; playlist frames resolved by name. */
function entityLabel(f: EntityFrame): string {
  if (f.entityKind === "playlist") {
    if (f.key === "favorites") return t("nav.favorites");
    if (f.key === "recent") return t("home.recent");
    if (f.key === "added") return t("home.recentlyAdded");
    return profile.playlists.find((p) => p.id === f.key)?.name ?? f.key;
  }
  return isUnknownGroup(f.key) ? t(unknownKey[frameGroupKind(f.entityKind)]) : f.key;
}

/** Breadcrumb segments for committed frames; the active draft appends one more. */
const trailLabels = computed<string[]>(() =>
  frames.value.map((f) => (f.kind === "text" ? f.text : entityLabel(f))),
);

/** The "资源库 >" prefix is kept in the markup but hidden: the search box starts
 *  straight at the keyword, and breadcrumb levels only appear once drilled in. */
const SHOW_ROOT_CRUMB = false;
/** Root label prefixed to every drill-down breadcrumb in the open search box. */
const rootLabel = computed(() => t("home.libraryRoot"));

/** Separator between index levels shown inside the search box text. */
const CRUMB_SEP = " > ";

function onSearchInput(event: Event) {
  draft.value = (event.target as HTMLInputElement).value;
}

/** Tap the collapsed square search icon: open the index shell over the home page. */
function openSearch() { searchOpen.value = true; }
/** Fold the search box back to the square icon and return to the overview. */
function closeSearch() { searchOpen.value = false; frames.value = []; draft.value = ""; }

/** Tap a matched card: feed the active keyword in as a text layer, then push the
 *  entity. The stack is a path, never a loop and never a reshuffle:
 *  - the target is already in the stack  -> truncate back to that layer;
 *  - the stack holds another item of the same kind -> drop that layer and
 *    everything derived from it, then push the new item;
 *  - otherwise append.
 *  So 歌单1 > 歌单2 never stacks, and 歌手A > 专辑X > 歌手B becomes 歌手B instead
 *  of 专辑X > 歌手B. */
function openDetail(entityKind: EntityKind, key: string) {
  const layers = frames.value.slice();
  const at = layers.findIndex(
    (frame) => frame.kind === "entity" && frame.entityKind === entityKind,
  );
  let next: Frame[];
  if (at >= 0) {
    const same = layers[at].kind === "entity" && layers[at].key === key;
    next = layers.slice(0, same ? at + 1 : at);
    if (same) {
      frames.value = next;
      draft.value = "";
      return;
    }
  } else {
    next = layers;
    const pending = draft.value.trim();
    const tail = next[next.length - 1];
    const repeated = tail && tail.kind === "text" && tail.text.trim().toLowerCase() === pending.toLowerCase();
    if (pending && !repeated) next = [...next, { kind: "text", text: pending }];
  }
  next = [...next, { kind: "entity", entityKind, key }];
  frames.value = next;
  draft.value = "";
  // Slot A narrows to the tapped item (see slotACards): it becomes the only
  // entry, i.e. a filtered result rather than the whole wall at a new offset.
  if (entityKind === "playlist" || entityKind === "album") revealSlotA(entityKind, key);
}

/** Point slot A at the tapped playlist/album; slotACards keeps only that item. */
function revealSlotA(entityKind: "playlist" | "album", _key: string) {
  segA.value = entityKind === "album" ? "albums" : "playlists";
  void nextTick(() => {
    if (slotAHost.value) slotAHost.value.scrollLeft = 0;
  });
}
function popFrame() {
  frames.value = frames.value.slice(0, -1);
}
function backDetail() {
  if (searching.value) draft.value = "";
  else if (frames.value.length > 0) popFrame();
  else closeSearch();
}

/* --- Overview <-> index horizontal swipe: a left swipe on the home overview
   opens the search shell; a right swipe on the index returns home. The gesture
   only swaps the two shells — horizontal rails keep their native X scroll and
   vertical lists keep their own Y scroll, so this handler never preventDefaults. --- */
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
  let n = target as HTMLElement | null;
  while (n) {
    if (n.classList && (n.classList.contains("overflow-x-auto") || n.classList.contains("home-recent-columns"))) return n;
    n = n.parentElement;
  }
  return null;
}

/** A rail owns the sideways gesture until its own travel runs out, then the page. */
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
  // The three pages sit side by side as 设置 | 首页 | 资源库 with home in the
  // middle: dragging the content left reveals the page on the right (library),
  // dragging it right reveals the page on the left (settings).
  if (mode.value === "overview" && dx < 0) openSearch();
  else if (mode.value === "overview" && dx > 0) emit("settings");
  else if (mode.value === "index" && dx > 0) backDetail();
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

/** Android back: close the transient detail, clear the keyword, pop one frame,
 *  then fold the index back home. `false` lets the shell leave the page. */
function handleBack(): boolean {
  // Only the page actually on screen owns the press: the landscape aside and the
  // portrait drawer both keep a mounted copy, and the hidden one must stay inert.
  if (!rootEl.value || rootEl.value.offsetParent === null) return false;
  if (trackDetail.value) { closeTrackDetail(); return true; }
  if (searching.value) { draft.value = ""; return true; }
  if (frames.value.length > 0) { popFrame(); return true; }
  if (searchOpen.value) { closeSearch(); return true; }
  return false;
}

let unregisterBack = () => {};
onMounted(() => {
  bindShellGesture();
  unregisterBack = registerBackHandler(handleBack);
});
onBeforeUnmount(() => {
  unbindShellGesture();
  unregisterBack();
});

/* ------------------------- grouped / playlist cards ------------------------- */

interface ShellCard {
  key: string;
  title: string;
  subtitle?: string;
  cover?: string | null;
  color?: string;
  initial?: string;
  playlist?: Playlist;
}

function cardsFrom(tracks: Track[], kind: GroupKind): ShellCard[] {
  // Groups are derived from the already-narrowed pool; a group shows whenever
  // it still owns a matching track, no second name-level filter on the group key.
  return groupTracks(tracks, kind)
    .map((g) => {
      const coverTrack = g.tracks.find((x) => x.cover) ?? g.tracks[0];
      const name = isUnknownGroup(g.key) ? t(unknownKey[kind]) : g.key;
      return {
        key: g.key,
        title: name,
        subtitle: t("library.collections.trackCount", { count: g.tracks.length }),
        cover: coverTrack?.cover,
        color: coverTrack?.color,
        initial: name.charAt(0),
      };
    });
}

const favoritesTracks = computed(() => tracksForPaths(profile.favorites, player.tracks));

/** The three fixed collections: always present, never user-deletable. */
const fixedPlaylistCards = computed<ShellCard[]>(() => [
  { key: "favorites", title: t("nav.favorites"), subtitle: t("library.collections.trackCount", { count: favoritesTracks.value.length }), initial: "♥", color: "#e63946" },
  { key: "recent", title: t("home.recent"), subtitle: t("library.collections.trackCount", { count: recentTracks.value.length }), initial: "⏱", color: "#ff6a00" },
  { key: "added", title: t("home.recentlyAdded"), subtitle: t("library.collections.trackCount", { count: recentlyAdded.value.length }), initial: "+", color: "#16c79a" },
]);

/** Playlist wall: the three built-in collections, then user playlists, then a
 *  create-new card. */
const playlistCards = computed<ShellCard[]>(() => {
  const fixed = fixedPlaylistCards.value;
  const custom: ShellCard[] = profile.playlists.map((playlist) => ({
    key: playlist.id,
    title: playlist.name,
    subtitle: t("library.collections.trackCount", { count: playlist.tracks.length }),
    playlist,
  }));
  const create: ShellCard = { key: "__new__", title: t("home.newPlaylist"), initial: "+", color: "var(--accent)" };
  const listed = [...fixed, ...custom].filter((c) => matchFields([c.title], needle.value));
  return needle.value ? listed : [...listed, create];
});

/** Home playlist rail: the fixed collections lead, then every user playlist in
 *  profile order. The fixed three are what the rail is expected to always show,
 *  so the section never disappears on an empty library. */
const homePlaylistCards = computed<ShellCard[]>(() => [
  ...fixedPlaylistCards.value,
  ...profile.playlists.map((playlist) => ({
    key: playlist.id,
    title: playlist.name,
    subtitle: t("library.collections.trackCount", { count: playlist.tracks.length }),
    playlist,
  })),
]);

/** Resolve a built-in or user playlist to its tracks. */
function playlistTracksByKey(key: string): Track[] {
  if (key === "favorites") return favoritesTracks.value;
  if (key === "recent") return recentTracks.value;
  if (key === "added") return recentlyAdded.value;
  const pl = profile.playlists.find((p) => p.id === key);
  return pl ? tracksForPaths(pl.tracks, player.tracks) : [];
}

/**
 * Tracks under the mixed trail: each committed frame narrows the pool in turn,
 * so parent and child frames are AND-combined (e.g. an artist then an album keeps
 * only tracks under that artist in that album). Text frames filter by keyword,
 * a playlist frame resets the pool to its own tracks; the active draft filters
 * live on top. An empty trail is the whole library.
 */
const contextTracks = computed<Track[]>(() => {
  let pool = player.tracks;
  for (const fr of frames.value) {
    if (fr.kind === "text") {
      const n = fr.text.trim().toLowerCase();
      pool = pool.filter((t) => trackMatches(t, n));
    } else if (fr.entityKind === "playlist") {
      pool = playlistTracksByKey(fr.key);
    } else {
      const kind = frameGroupKind(fr.entityKind);
      pool = pool.filter((x) => groupKeys(x, kind).includes(fr.key));
    }
  }
  if (needle.value) pool = pool.filter((t) => trackMatches(t, needle.value));
  return pool;
});
/** Folded playlist rail: the same cards chunked three per column. */
const playlistColumns = computed<ShellCard[][]>(() => {
  const out: ShellCard[][] = [];
  for (let i = 0; i < homePlaylistCards.value.length; i += 3) {
    out.push(homePlaylistCards.value.slice(i, i + 3));
  }
  return out;
});

/** Slot A: the top-level chooser (playlist/album wall) stays live for every
 *  framed condition. A pushed frame only narrows the shared pool; it never
 *  replaces this wall with a read-only hero card. */
const slotACards = computed<ShellCard[]>(() => {
  const base = segA.value === "playlists" ? playlistCards.value : cardsFrom(contextTracks.value, "albums");
  // Under a playlist/album detail page slot A is a filtered result: only the
  // opened item survives, so the tapped card is the first and only entry.
  const top = frames.value[frames.value.length - 1];
  const wanted = segA.value === "playlists" ? "playlist" : "album";
  if (top && top.kind === "entity" && top.entityKind === wanted) {
    const hit = base.filter((card) => card.key === top.key);
    if (hit.length) return hit;
  }
  return base;
});
/** Slot B: artists ↔ years, filtered by the current matched pool. */
const slotBCards = computed<ShellCard[]>(() =>
  segB.value === "artists" ? cardsFrom(contextTracks.value, "artists") : cardsFrom(contextTracks.value, "years"),
);
/** Slot C: genres ↔ tracks, filtered by the current matched pool. */
const slotCCards = computed<ShellCard[]>(() => cardsFrom(contextTracks.value, "genres"));
const slotCTracks = computed<Track[]>(() => contextTracks.value);

/* --- Index shell slots: reuse the home rail/grid budgets below; only the data
       source and hosts differ. Index arrays back the same virtualizers. --- */
const slotAIndexes = computed(() => slotACards.value.map((_, i) => i));
const slotBIndexes = computed(() => slotBCards.value.map((_, i) => i));
const slotCGenreIndexes = computed(() => slotCCards.value.map((_, i) => i));
const slotCTrackRows = computed(() =>
  Array.from({ length: Math.ceil(slotCTracks.value.length / addCols.value) }, (_, i) => i),
);
function slotCTrackAt(row: number, col: number): Track | undefined {
  return slotCTracks.value[row * addCols.value + col - 1];
}

/** Collapsing sticky header: once the list scrolls past a short peek, the large title
 *  and avatar tuck into a pinned top bar (mirrors Mornye's pinned SliverAppBar). */
const rootEl = ref<HTMLElement | null>(null);
const { scroller } = useCollapsibleHeader(rootEl);

/* --- Daily recommendation: horizontal virtualized open rail. --- */
const recOpenHost = ref<HTMLElement | null>(null);
const slotAHost = ref<HTMLElement | null>(null);
const recCh = ref(0);
const recCw = ref(0);
let recResizeObs: ResizeObserver | undefined;
const recIndexes = computed(() => recommended.value.map((_, i) => i));
// Big card edge follows the recommend-card height cap (ch×0.25); the slot
// reserves the rail gap inside the item so the virtualizer measures it correctly.
const recCardW = computed(() => Math.round((recCh.value || window.innerHeight) * 0.25));
const recGap = computed(() => Math.min(Math.round((recCw.value || 312) * 0.044), Math.round((recCh.value || 840) * 0.02)));
const recSlotW = computed(() => recCardW.value + recGap.value);
function recTrackAt(index: number): Track | undefined {
  return recommended.value[index];
}
function measureRecRail(host: HTMLElement | null = recOpenHost.value) {
  if (!host) return;
  const ch = parseFloat(getComputedStyle(host).getPropertyValue("--ch"));
  const cw = parseFloat(getComputedStyle(host).getPropertyValue("--cw"));
  if (!Number.isNaN(ch)) recCh.value = ch;
  if (!Number.isNaN(cw)) recCw.value = cw;
}

/* --- Rail small cards (home playlists / play queue): horizontal virtualized. --- */
const queueRailHost = ref<HTMLElement | null>(null);
const slotBHost = ref<HTMLElement | null>(null);
const slotCGenreHost = ref<HTMLElement | null>(null);
const railCh = ref(0);
const railCw = ref(0);
let railResizeObs: ResizeObserver | undefined;
const railGap = computed(() => Math.min(Math.round((railCw.value || 312) * 0.044), Math.round((railCh.value || 840) * 0.02)));
// Vertical card: square cover on top (edge matches the folded-list row cover,
// one third of the recommend-card height), caption slot full-width below.
const railCover = computed(() => Math.round(Math.min((railCh.value || window.innerHeight) * 0.25 / 3, (railCw.value || 312) * 0.3)));
const railCardW = computed(() => railCover.value);
const railTextSlot = computed(() => {
  const ch = railCh.value || window.innerHeight;
  const cw = railCw.value || window.innerWidth;
  const titleFs = Math.min(cw * 0.036, ch * 0.026);
  const artistFs = Math.min(cw * 0.03, ch * 0.022);
  return Math.round(titleFs * 1.5 + ch * 0.01 + artistFs * 1.5);
});
const railSlotW = computed(() => railCardW.value + railGap.value);
// Fixed host height so the horizontal virtualizer's 100%-height root does not
// collapse the cross-axis; card height = square cover + caption slot.
const railCardH = computed(() => railCardW.value + railTextSlot.value);
function measureRailBudget(host: HTMLElement | null) {
  if (!host) return;
  const ch = parseFloat(getComputedStyle(host).getPropertyValue("--ch"));
  const cw = parseFloat(getComputedStyle(host).getPropertyValue("--cw"));
  if (!Number.isNaN(ch)) railCh.value = ch;
  if (!Number.isNaN(cw)) railCw.value = cw;
}

/* --- Shared cover grid (index slot C): row-based vertical virtualization over
   the shared scroller. --- */
const slotGridHost = ref<HTMLElement | null>(null);
const addWallWidth = ref(0);
const addCh = ref(0);
const addCw = ref(0);
const addStartMargin = ref(0);
let addResizeObs: ResizeObserver | undefined;

const addColGap = computed(() =>
  Math.min(Math.round((addCw.value || 312) * 0.033), Math.round((addCh.value || window.innerHeight) * 0.015)),
);
const addCols = computed(() => {
  const ch = addCh.value || window.innerHeight;
  const cap = ch * 0.25;
  // The minimum column edge must not exceed the cover cap; otherwise the slot
  // stays wider than the capped cover and leaves dead space on its right.
  const minCol = Math.min(Math.max(110, ch * 0.16), cap);
  const w = addWallWidth.value || 312;
  return Math.max(1, Math.floor((w + addColGap.value) / (minCol + addColGap.value)));
});
const addRowGap = computed(() => Math.round((addCh.value || window.innerHeight) * 0.022));
// Text slot under the cover: title line + top margin + artist line, derived from
// the same font-size budget as the CSS instead of a fixed px.
const addTextSlot = computed(() => {
  const ch = addCh.value || window.innerHeight;
  const cw = addCw.value || window.innerWidth;
  const titleFs = Math.min(cw * 0.036, ch * 0.026);
  const artistFs = Math.min(cw * 0.03, ch * 0.022);
  return Math.round(titleFs * 1.5 + ch * 0.01 + artistFs * 1.5);
});
const addRowHeight = computed(() => {
  const slot = (addWallWidth.value - addColGap.value * (addCols.value - 1)) / addCols.value;
  // Cover edge capped at the recommend-card edge (ch×0.25); the caption
  // column shares the same cap so it cannot run past the cover's right edge.
  const cover = Math.min(slot, (addCh.value || window.innerHeight) * 0.25);
  return Math.round(cover + addTextSlot.value + addRowGap.value);
});
function measureAddWall(host: HTMLElement | null = slotGridHost.value) {
  if (!host) return;
  const rect = host.getBoundingClientRect();
  addWallWidth.value = host.clientWidth || Math.round(rect.width);
  const ch = parseFloat(getComputedStyle(host).getPropertyValue("--ch"));
  const cw = parseFloat(getComputedStyle(host).getPropertyValue("--cw"));
  if (!Number.isNaN(ch)) addCh.value = ch;
  if (!Number.isNaN(cw)) addCw.value = cw;
  if (scroller.value) {
    const top = host.getBoundingClientRect().top - scroller.value.getBoundingClientRect().top + scroller.value.scrollTop;
    addStartMargin.value = Math.max(0, top);
  }
}

// Re-measure each host (and its parent, whose box can change without the host
// resizing) whenever it mounts or its box changes.

watch([recOpenHost, slotAHost], ([h1, h2]) => {
  const target = h1 ?? h2 ?? null;
  measureRecRail(target);
  if (typeof ResizeObserver === "undefined") return;
  recResizeObs?.disconnect();
  recResizeObs = new ResizeObserver(() => measureRecRail(recOpenHost.value ?? slotAHost.value));
  if (target) {
    recResizeObs.observe(target);
    if (target.parentElement) recResizeObs.observe(target.parentElement);
  }
}, { immediate: true });
watch([queueRailHost, slotBHost, slotCGenreHost], (hosts) => {
  const target = hosts.find((h) => h) ?? null;
  measureRailBudget(target);
  if (typeof ResizeObserver === "undefined") return;
  railResizeObs?.disconnect();
  railResizeObs = new ResizeObserver(() => measureRailBudget(queueRailHost.value ?? slotBHost.value ?? slotCGenreHost.value));
  if (target) {
    railResizeObs.observe(target);
    if (target.parentElement) railResizeObs.observe(target.parentElement);
  }
}, { immediate: true });
watch(slotGridHost, (target) => {
  measureAddWall(target);
  if (typeof ResizeObserver === "undefined") return;
  if (target) {
    if (!addResizeObs) addResizeObs = new ResizeObserver(() => measureAddWall(slotGridHost.value));
    addResizeObs.observe(target);
    if (target.parentElement) addResizeObs.observe(target.parentElement);
  }
}, { immediate: true });

onBeforeUnmount(() => {
  recResizeObs?.disconnect();
  railResizeObs?.disconnect();
  addResizeObs?.disconnect();
});

/* --- Rail page counter -------------------------------------------------------
 * A rail spans more than one viewport width, so its header carries a plain
 * `current/total` readout: a "page" is one viewport width of the scroller, the
 * current page is whichever one owns the centre of the visible box. No chip,
 * no border, no background — the number sits where the old buttons used to. */
function useRailPages() {
  const page = ref(1);
  const pages = ref(1);
  let host: HTMLElement | null = null;
  let resize: ResizeObserver | undefined;
  let mutation: MutationObserver | undefined;
  let frame = 0;

  function measure() {
    frame = 0;
    if (!host) return;
    const span = host.clientWidth;
    if (span <= 1) {
      page.value = 1;
      pages.value = 1;
      return;
    }
    // `scrollWidth` carries the scroller's inline padding, so drop a couple of
    // pixels before dividing or a rail that fits exactly would read 2 pages.
    const total = Math.max(1, Math.ceil((host.scrollWidth - 2) / span));
    pages.value = total;
    // Map the scroll offset onto 1..total instead of stepping by viewport
    // width: a rail that only overflows by a little still reaches its last page
    // at the end of the travel instead of stalling on page 1.
    const maxScroll = Math.max(0, host.scrollWidth - span);
    if (maxScroll <= 1) {
      page.value = 1;
      return;
    }
    const current = Math.round((host.scrollLeft / maxScroll) * (total - 1)) + 1;
    page.value = Math.min(total, Math.max(1, current));
  }
  function schedule() {
    if (frame) return;
    frame = window.requestAnimationFrame(measure);
  }
  function detach() {
    host?.removeEventListener("scroll", schedule);
    resize?.disconnect();
    mutation?.disconnect();
    resize = undefined;
    mutation = undefined;
    if (frame) {
      window.cancelAnimationFrame(frame);
      frame = 0;
    }
    host = null;
  }
  function attach(next: HTMLElement | null) {
    if (host === next) {
      schedule();
      return;
    }
    detach();
    if (!next) {
      page.value = 1;
      pages.value = 1;
      return;
    }
    host = next;
    host.addEventListener("scroll", schedule, { passive: true });
    resize = new ResizeObserver(schedule);
    resize.observe(host);
    // Virtualized rails grow their spacer as data arrives: recount on that too.
    mutation = new MutationObserver(schedule);
    mutation.observe(host, { childList: true, subtree: true });
    measure();
  }

  onBeforeUnmount(detach);
  return { page, pages, attach };
}

const recRail = useRailPages();
const queueRail = useRailPages();
const slotARail = useRailPages();
const slotBRail = useRailPages();
const slotCRail = useRailPages();

watch(
  [recOpenHost, queueRailHost, slotAHost, slotBHost, slotCGenreHost],
  ([rec, queue, slotA, slotB, slotC]) => {
    recRail.attach(rec);
    queueRail.attach(queue);
    slotARail.attach(slotA);
    slotBRail.attach(slotB);
    slotCRail.attach(slotC);
  },
  { flush: "post", immediate: true },
);

/** Hi-Res: above the 48 kHz ceiling, or 24-bit and up. */
function isHiRes(track: Track): boolean {
  return (track.sampleRate ?? 0) > 48000 || (track.bitDepth ?? 0) >= 24;
}

function play(track: Track) {
  if (isActive(track)) { void player.togglePlayback(); return; }
  void player.playInQueue(player.tracks, track);
}
/** Home queue card tap: jump to that item inside the live queue; tapping the
 *  current item toggles playback instead of restarting it. */
function playQueueAt(index: number) {
  const track = homeQueue.value[index];
  if (!track) return;
  if (isActive(track)) { void player.togglePlayback(); return; }
  void player.selectTrack(track);
}
function openContextMenu(event: MouseEvent, track: Track) { contextTrack.value = track; contextPosition.value = { x: event.clientX, y: event.clientY }; }

/** Long-press opens the standalone track detail; a plain tap plays. The fired
 *  flag suppresses the synthetic click that follows a committed long-press. */
const LONG_PRESS_MS = 500;
let pressTimer: ReturnType<typeof setTimeout> | undefined;
let pressFired = false;
function clearPress() {
  if (pressTimer) { clearTimeout(pressTimer); pressTimer = undefined; }
}
function openTrackDetail(track: Track) { trackDetail.value = track; }
function closeTrackDetail() { trackDetail.value = null; }
function onPressDown(track: Track) {
  pressFired = false;
  clearPress();
  pressTimer = setTimeout(() => {
    pressFired = true;
    openTrackDetail(track);
  }, LONG_PRESS_MS);
}
function onPressEnd() { clearPress(); }
function onTrackTap(track: Track) {
  if (pressFired) { pressFired = false; return; }
  play(track);
}
function downloadMetadata(track: Track) { emit("downloadMetadata", track); }

function isActive(track: Track) { return track.id === player.currentTrack?.id; }

/* ------------------------- card tap handlers ------------------------- */

function onPlaylistCard(card: ShellCard) {
  if (card.key === "__new__") { emit("navigate", "playlist-new"); return; }
  openDetail("playlist", card.key);
}
function onArtistCard(card: ShellCard) { openDetail("artist", card.key); }
function onAlbumCard(card: ShellCard) { openDetail("album", card.key); }
function onGenreCard(card: ShellCard) { openDetail("genre", card.key); }
function onYearCard(card: ShellCard) { openDetail("year", card.key); }

/** Slot A tap: route by the active segment; the chooser stays live under any
 *  framed condition. */
function onSlotACard(card: ShellCard) {
  if (segA.value === "albums") onAlbumCard(card);
  else onPlaylistCard(card);
}
/** Slot B tap routes to the active segment's kind. */
function onSlotBCard(card: ShellCard) {
  if (segB.value === "artists") onArtistCard(card);
  else onYearCard(card);
}
</script>

<template>
  <div ref="rootEl" class="home-root-pad home-page-min mx-auto w-full">
    <!-- Home content header: avatar/settings entry lives in the content page,
         not the shared top bar. -->
    <div class="home-mt-card flex items-center gap-3">
      <button
        v-if="mode === 'overview'"
        type="button"
        class="home-header__avatar ak-clip-tr grid shrink-0 place-items-center border border-line bg-surface text-accent transition-[width,height,font-size] duration-200 active:scale-95"
        :aria-label="t('nav.settings')"
        :title="t('nav.settings')"
        @click="emit('settings')"
      >
        <span v-if="avatarInitial" class="home-header__initial font-bold leading-none">{{ avatarInitial }}</span>
        <User v-else class="home-header__icon" :size="20" />
      </button>
      <div v-if="mode === 'overview'" class="min-w-0 flex-1">
        <p class="home-section-title truncate font-bold tracking-tight">
          {{ greeting }}<span v-if="profile.nickname" class="home-card-artist home-mt-caption"> · {{ profile.nickname }}</span>
        </p>
      </div>
      <!-- Overview: square that opens the library index (its icon is the library
           glyph, matching the page it leads to). -->
      <button
        v-if="mode === 'overview'"
        type="button"
        class="home-header__avatar home-search-toggle ak-clip-tr ml-auto grid shrink-0 place-items-center border border-line bg-surface text-accent active:scale-95"
        :aria-label="t('nav.media')"
        :title="t('nav.media')"
        @click="openSearch"
      >
        <Library :size="17" :stroke-width="2" class="text-dim" />
      </button>
      <!-- Index: square back to the home page, on the leading edge of the page
           (settings keeps its own square on the trailing edge). -->
      <button
        v-if="mode === 'index'"
        type="button"
        class="home-header__avatar ak-clip-tr grid shrink-0 place-items-center border border-line bg-surface active:scale-95"
        :aria-label="t('nav.home')"
        :title="t('nav.home')"
        @click="closeSearch"
      >
        <Home :size="17" :stroke-width="2" class="text-dim" />
      </button>
      <!-- Index: expanded search bar carrying the breadcrumb path and back action. -->
      <label v-if="mode === 'index'" class="lib-search flex min-w-0 flex-1 items-center gap-3 border border-line bg-surface px-3 ak-clip-tr">
        <button
          type="button"
          class="grid shrink-0 place-items-center text-dim hover:text-fg"
          :aria-label="t('controls.collapse')"
          @click="backDetail"
        >
          <ChevronLeft :size="18" :stroke-width="2" />
        </button>
        <Search :size="17" :stroke-width="2" class="shrink-0 text-dim" />
        <span v-if="SHOW_ROOT_CRUMB" class="shrink-0 select-none text-sm text-dim">{{ rootLabel }}{{ CRUMB_SEP }}</span>
        <span v-if="trailLabels.length" class="shrink-0 truncate text-sm text-dim">{{ trailLabels.join(CRUMB_SEP) }}{{ CRUMB_SEP }}</span>
        <input
          :value="draft"
          type="search"
          class="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-dim"
          :placeholder="t('nav.searchPlaceholder')"
          :aria-label="t('nav.searchPlaceholder')"
          @input="onSearchInput"
        />
      </label>
    </div>

      <!-- Standalone track detail (long-press): a secondary page over the shell. -->
      <template v-if="trackDetail">
        <div class="home-mb-title home-mt-card flex items-center gap-3">
          <button type="button" class="grid h-9 w-9 shrink-0 place-items-center text-dim hover:text-fg" :aria-label="t('controls.collapse')" @click="closeTrackDetail">
            <ChevronLeft :size="20" :stroke-width="2" />
          </button>
          <div class="min-w-0 flex-1">
            <p class="home-section-title truncate font-bold tracking-tight">{{ trackDetail.title }}</p>
            <p class="home-card-artist home-mt-caption truncate text-muted">{{ trackDetail.artist }}</p>
          </div>
        </div>

        <div class="home-mt-card">
          <div class="home-rec-card ak-clip-tr relative aspect-square w-full overflow-hidden" :style="{ backgroundColor: trackDetail.color }">
            <img v-if="trackDetail.cover" :src="trackDetail.cover" alt="" loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover" />
            <span v-else class="home-rec-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ initial(trackDetail) }}</span>
          </div>
        </div>

        <section class="home-mt-section">
          <div class="home-pb-rail">
            <article
              class="lib-list-item flex min-w-0 cursor-pointer items-center"
              @click="play(trackDetail)"
              @contextmenu.prevent="openContextMenu($event, trackDetail)"
            >
              <div class="min-w-0 flex-1">
                <p class="home-card-title truncate font-semibold" :class="isActive(trackDetail) ? 'text-accent' : ''">{{ trackDetail.title }}</p>
                <p class="home-card-artist home-mt-caption min-w-0 truncate text-muted">{{ trackDetail.artist }}<span v-if="trackDetail.album"> · {{ trackDetail.album }}</span></p>
              </div>
              <div class="lib-list-cover ak-clip-tr relative shrink-0 overflow-hidden" :style="{ backgroundColor: trackDetail.color }">
                <img v-if="trackDetail.cover" :src="trackDetail.cover" alt="" loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover" />
                <LoaderCircle v-else-if="coverPending(trackDetail)" :size="18" :stroke-width="2" class="home-list-spinner absolute inset-0 m-auto animate-spin text-white/90" />
                <span v-else class="home-list-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ initial(trackDetail) }}</span>
              </div>
            </article>
          </div>
        </section>
      </template>

      <template v-else-if="mode === 'overview'">
      <!-- Daily recommendation: square cover cards on a horizontal rail; the
           section stays on screen even with an empty library and then shows a
           single placeholder card named with a kaomoji. -->
      <section>
        <div class="home-mb-title home-mt-card flex items-center justify-between">
          <button
            type="button"
            class="home-section-title font-bold tracking-tight transition-colors hover:text-fg"
            :title="recBleedMode ? t('home.recNoBleed') : t('home.recBleed')"
            @click="recBleedMode = !recBleedMode"
          >{{ t("home.dailyRecommend") }}</button>
          <span v-if="recommended.length" class="home-rail-pages font-medium text-muted">{{ recommended.length }}</span>
        </div>

        <!-- Open rail: natural horizontal row on a baseline scroll host; virtualized horizontally. -->
        <div
          v-if="recommended.length"
          ref="recOpenHost"
          class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto"
          :class="recBleedMode ? 'rec-host--bleed' : 'rec-host--inline'"
          :style="{ height: `${recCardW}px` }"
        >
          <Virtualizer horizontal :data="recIndexes" :item-size="recSlotW">
            <template #default="{ item: i }">
              <div v-if="recTrackAt(i)" :style="{ width: `${recSlotW}px` }">
                <article
                  :key="`rec-open-${recTrackAt(i)!.id}`"
                  class="home-rec-card ak-clip-tr group relative aspect-square shrink-0 cursor-pointer overflow-hidden"
                  :style="{ width: `${recCardW}px`, backgroundColor: recTrackAt(i)!.color }"
                  @click="onTrackTap(recTrackAt(i)!)"
                  @pointerdown="onPressDown(recTrackAt(i)!)"
                  @pointerup="onPressEnd"
                  @pointercancel="onPressEnd"
                  @pointerleave="onPressEnd"
                  @contextmenu.prevent="openContextMenu($event, recTrackAt(i)!)"
                >
                  <img v-if="recTrackAt(i)!.cover" :src="recTrackAt(i)!.cover" alt="" loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover" />
                  <LoaderCircle v-else-if="coverPending(recTrackAt(i)!)" :size="26" :stroke-width="2" class="home-rec-spinner absolute inset-0 m-auto animate-spin text-white/90" />
                  <span v-else class="home-rec-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ initial(recTrackAt(i)!) }}</span>
                  <div class="home-pad-cover absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent">
                    <p class="home-rec-title truncate font-semibold text-white">{{ recTrackAt(i)!.title }}</p>
                    <p class="home-rec-artist home-mt-caption truncate text-white/75">{{ recTrackAt(i)!.artist }}</p>
                  </div>
                </article>
              </div>
            </template>
          </Virtualizer>
        </div>

        <!-- Empty library: one placeholder cover, the name is a kaomoji. -->
        <div v-else class="home-pb-rail flex" :style="{ height: `${recCardW}px` }">
          <div
            class="home-rec-card ak-clip-tr relative aspect-square shrink-0 overflow-hidden border border-line bg-surface"
            :style="{ width: `${recCardW}px` }"
          >
            <span class="home-rec-initial absolute inset-0 grid place-items-center font-black text-dim">♪</span>
            <div class="home-pad-cover absolute inset-x-0 bottom-0">
              <p class="home-rec-title truncate font-semibold text-muted">{{ EMPTY_REC_NAME }}</p>
            </div>
          </div>
        </div>
      </section>

      <!-- Home playlists (reference behaviour): a rail of small cards by
           default; tapping the title folds it into three-row columns with the
           cover on the left. Empty always keeps a kaomoji placeholder. -->
      <section>
        <div class="home-mb-title home-mt-section flex items-center justify-between">
          <button
            type="button"
            class="home-section-title font-bold tracking-tight text-fg transition-colors hover:text-accent"
            :title="t('home.styleToggle')"
            @click="playlistFoldMode = !playlistFoldMode"
          >{{ t("home.playlists") }}</button>
          <span v-if="homePlaylistCards.length" class="home-rail-pages font-medium text-muted">{{ homePlaylistCards.length }}</span>
        </div>

        <!-- Folded: three rows per column, cover left / caption right. -->
        <div v-if="playlistFoldMode && homePlaylistCards.length" class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar home-recent-columns flex overflow-x-auto">
          <div
            v-for="(column, ci) in playlistColumns"
            :key="`home-pl-col-${ci}`"
            class="home-recent-col"
            :style="{ width: 'min(calc(var(--cw) * 0.78), calc(var(--ch, 100vh) * 0.25 / 3 * 4.7))' }"
          >
            <button
              v-for="card in column"
              :key="`home-pl-fold-${card.key}`"
              type="button"
              class="home-list-item flex w-full min-w-0 cursor-pointer items-center text-left"
              @click="onPlaylistCard(card)"
            >
              <div class="home-list-cover ak-clip-tr relative shrink-0 overflow-hidden" :style="{ backgroundColor: card.color ?? 'var(--accent)' }">
                <PlaylistCover v-if="card.playlist" :playlist="card.playlist" :icon-size="18" class="h-full w-full" />
                <span v-else class="home-list-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ card.initial ?? card.title.charAt(0) }}</span>
              </div>
              <div class="home-list-caption min-w-0 flex-1">
                <p class="home-card-title truncate font-medium">{{ card.title }}</p>
                <p class="home-card-artist home-mt-caption truncate text-muted">{{ card.subtitle }}</p>
              </div>
            </button>
          </div>
        </div>

        <!-- Rail (default): the same small card as the queue rail. -->
        <div v-else-if="homePlaylistCards.length" class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto rail-host--inline" :style="{ height: `${railCardH}px` }">
          <button
            v-for="card in homePlaylistCards"
            :key="`home-pl-${card.key}`"
            type="button"
            class="home-rail-card flex shrink-0 cursor-pointer flex-col"
            :style="{ width: `${railCardW}px` }"
            @click="onPlaylistCard(card)"
          >
            <div class="flex justify-start">
              <div class="home-card-cover ak-clip-tr relative aspect-square overflow-hidden" :style="{ height: `${railCover}px`, backgroundColor: card.color ?? 'var(--accent)' }">
                <PlaylistCover v-if="card.playlist" :playlist="card.playlist" :icon-size="22" class="h-full w-full" />
                <span v-else class="home-card-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ card.initial ?? card.title.charAt(0) }}</span>
              </div>
            </div>
            <div class="home-mt-card w-full min-w-0">
              <p class="home-card-title truncate font-medium">{{ card.title }}</p>
              <p class="home-card-artist truncate text-muted">{{ card.subtitle }}</p>
            </div>
          </button>
        </div>

        <!-- Empty band: one placeholder cover, the name is a kaomoji. -->
        <div v-else class="home-pb-rail flex" :style="{ height: `${railCardH}px` }">
          <div class="home-rail-card flex shrink-0 flex-col" :style="{ width: `${railCardW}px` }">
            <div class="home-card-cover ak-clip-tr relative aspect-square overflow-hidden border border-line bg-surface" :style="{ height: `${railCover}px` }">
              <span class="home-card-initial absolute inset-0 grid place-items-center font-black text-dim">♪</span>
            </div>
            <div class="home-mt-card w-full min-w-0">
              <p class="home-card-title truncate font-medium text-muted">{{ EMPTY_SLOT_NAME }}</p>
            </div>
          </div>
        </div>
      </section>

      <!-- Play queue: the live queue in playback order; tapping the title flips
           rail <-> folded list, an empty queue keeps a kaomoji placeholder. -->
      <section>
        <div class="home-mb-title home-mt-section flex items-center justify-between">
          <button
            type="button"
            class="home-section-title font-bold tracking-tight text-fg transition-colors hover:text-accent"
            :title="t('home.styleToggle')"
            @click="queueListMode = !queueListMode"
          >{{ t("home.queue") }}</button>
          <span v-if="!queueListMode && homeQueue.length" class="home-rail-pages font-medium text-muted">{{ homeQueue.length }}</span>
        </div>
        <div v-if="queueListMode" class="home-list-stack home-pb-rail">
          <article
            v-for="(track, i) in homeQueue"
            :key="`home-q-row-${track.id}`"
            class="home-list-item flex w-full cursor-pointer items-center"
            @click="playQueueAt(i)"
            @pointerdown="onPressDown(track)"
            @pointerup="onPressEnd"
            @pointercancel="onPressEnd"
            @pointerleave="onPressEnd"
            @contextmenu.prevent="openContextMenu($event, track)"
          >
            <div class="home-list-cover ak-clip-tr relative shrink-0 overflow-hidden" :style="{ backgroundColor: track.color }">
              <img v-if="track.cover" :src="track.cover" alt="" loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover" />
              <LoaderCircle v-else-if="coverPending(track)" :size="18" :stroke-width="2" class="home-list-spinner absolute inset-0 m-auto animate-spin text-white/90" />
              <span v-else class="home-list-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ initial(track) }}</span>
              <span v-if="isActive(track) && player.isPlaying" class="absolute home-eq-badge text-white"><span class="ak-eq"><i></i><i></i><i></i></span></span>
              <span v-if="isHiRes(track)" class="home-list-hr absolute bg-amber-400/95 font-bold leading-none tracking-wide text-black">HR</span>
            </div>
            <div class="home-list-caption min-w-0 flex-1">
              <p class="home-card-title truncate font-medium" :class="isActive(track) ? 'text-accent' : ''">{{ track.title }}</p>
              <p class="home-card-artist home-mt-caption truncate text-muted">{{ track.artist }}</p>
            </div>
          </article>
        </div>
        <div v-else-if="homeQueue.length" ref="queueRailHost" class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto rail-host--inline" :style="{ height: `${railCardH}px` }">
          <Virtualizer horizontal :data="queueRailIndexes" :item-size="railSlotW">
            <template #default="{ item: i }">
              <div v-if="homeQueue[i]" :style="{ width: `${railSlotW}px` }">
                <article
                  :key="`home-q-${homeQueue[i]!.id}`"
                  class="home-rail-card flex shrink-0 cursor-pointer flex-col"
                  :style="{ width: `${railCardW}px` }"
                  @click="playQueueAt(i)"
                  @pointerdown="onPressDown(homeQueue[i]!)"
                  @pointerup="onPressEnd"
                  @pointercancel="onPressEnd"
                  @pointerleave="onPressEnd"
                  @contextmenu.prevent="openContextMenu($event, homeQueue[i]!)"
                >
                  <div class="flex justify-start">
                    <div class="home-card-cover ak-clip-tr relative aspect-square overflow-hidden" :style="{ height: `${railCover}px`, backgroundColor: homeQueue[i]!.color }">
                      <img v-if="homeQueue[i]!.cover" :src="homeQueue[i]!.cover" alt="" loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover" />
                      <LoaderCircle v-else-if="coverPending(homeQueue[i]!)" :size="22" :stroke-width="2" class="home-card-spinner absolute inset-0 m-auto animate-spin text-white/90" />
                      <span v-else class="home-card-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ initial(homeQueue[i]!) }}</span>
                      <span v-if="isActive(homeQueue[i]!) && player.isPlaying" class="absolute home-eq-badge text-white"><span class="ak-eq"><i></i><i></i><i></i></span></span>
                      <span v-if="isHiRes(homeQueue[i]!)" class="home-card-hr absolute bg-amber-400/95 font-bold leading-none tracking-wide text-black">HR</span>
                    </div>
                  </div>
                  <div class="home-mt-card w-full min-w-0">
                    <p class="home-card-title truncate font-medium" :class="isActive(homeQueue[i]!) ? 'text-accent' : ''">{{ homeQueue[i]!.title }}</p>
                    <p class="home-card-artist truncate text-muted">{{ homeQueue[i]!.artist }}</p>
                  </div>
                </article>
              </div>
            </template>
          </Virtualizer>
        </div>

        <!-- Empty queue: one placeholder cover, the name is a kaomoji. -->
        <div v-else class="home-pb-rail flex" :style="{ height: `${railCardH}px` }">
          <div class="home-rail-card flex shrink-0 flex-col" :style="{ width: `${railCardW}px` }">
            <div class="flex justify-start">
              <div class="home-card-cover ak-clip-tr relative aspect-square overflow-hidden border border-line bg-surface" :style="{ height: `${railCover}px` }">
                <span class="home-card-initial absolute inset-0 grid place-items-center font-black text-dim">♪</span>
              </div>
            </div>
            <div class="home-mt-card w-full min-w-0">
              <p class="home-card-title truncate font-medium text-muted">{{ EMPTY_QUEUE_NAME }}</p>
            </div>
          </div>
        </div>
      </section>
      </template>

      <!-- Index mode: three in-place slots (A wall / B artists-years / C genres-tracks). -->
      <template v-else>
        <!-- Slot A: playlist/album chooser wall; stays live under any condition. -->
        <section class="home-mt-section">
          <div class="home-mb-title home-mt-card flex items-center justify-between">
            <div class="flex gap-3">
              <button
                type="button"
                class="home-section-title tracking-tight font-bold text-fg transition-colors hover:text-accent"
                :title="segA === 'playlists' ? t('nav.albums') : t('nav.playlists')"
                @click="segA = segA === 'playlists' ? 'albums' : 'playlists'"
              >{{ segA === 'playlists' ? t("nav.playlists") : t("nav.albums") }}</button>
            </div>
            <span class="home-rail-pages font-medium text-muted">{{ slotACards.length }}</span>
          </div>
          <div v-if="slotACards.length" ref="slotAHost" class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto rec-host--inline" :style="{ height: `${recCardW}px` }">
            <Virtualizer horizontal :data="slotAIndexes" :item-size="recSlotW">
              <template #default="{ item: i }">
                <div v-if="slotACards[i]" :style="{ width: `${recSlotW}px` }">
                  <button
                    :key="slotACards[i]!.key"
                    type="button"
                    class="home-rec-card ak-clip-tr group relative aspect-square shrink-0 overflow-hidden text-left"
                    :style="{ width: `${recCardW}px`, backgroundColor: slotACards[i]!.color ?? 'var(--accent)' }"
                    @click="onSlotACard(slotACards[i]!)"
                  >
                    <img v-if="slotACards[i]!.cover" :src="slotACards[i]!.cover" alt="" loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover" />
                    <span v-else class="home-rec-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ slotACards[i]!.initial ?? slotACards[i]!.title.charAt(0) }}</span>
                    <div class="home-pad-cover absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent">
                      <p class="home-rec-title truncate font-semibold text-white">{{ slotACards[i]!.title }}</p>
                      <p v-if="slotACards[i]!.subtitle" class="home-rec-artist home-mt-caption truncate text-white/75">{{ slotACards[i]!.subtitle }}</p>
                    </div>
                  </button>
                </div>
              </template>
            </Virtualizer>
          </div>
          <div v-else class="home-pb-rail flex" :style="{ height: `${recCardW}px` }">
            <div class="home-rec-card ak-clip-tr relative aspect-square shrink-0 overflow-hidden border border-line bg-surface" :style="{ width: `${recCardW}px` }">
              <span class="home-rec-initial absolute inset-0 grid place-items-center font-black text-dim">♪</span>
              <div class="home-pad-cover absolute inset-x-0 bottom-0">
                <p class="home-rec-title truncate font-semibold text-muted">{{ EMPTY_SLOT_NAME }}</p>
              </div>
            </div>
          </div>
        </section>

        <!-- Slot B: artists ↔ years, filtered by context. -->
        <section class="home-mt-section">
          <div class="home-mb-title home-mt-card flex items-center justify-between">
            <div class="flex gap-3">
              <button
                type="button"
                class="home-section-title tracking-tight font-bold text-fg transition-colors hover:text-accent"
                :title="segB === 'artists' ? t('nav.years') : t('nav.artists')"
                @click="segB = segB === 'artists' ? 'years' : 'artists'"
              >{{ segB === 'artists' ? t("nav.artists") : t("nav.years") }}</button>
            </div>
            <span class="home-rail-pages font-medium text-muted">{{ slotBCards.length }}</span>
          </div>
          <div v-if="slotBCards.length" ref="slotBHost" class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto rail-host--inline" :style="{ height: `${railCardH}px` }">
            <Virtualizer horizontal :data="slotBIndexes" :item-size="railSlotW">
              <template #default="{ item: i }">
                <div v-if="slotBCards[i]" :style="{ width: `${railSlotW}px` }">
                  <button :key="slotBCards[i]!.key" type="button" class="home-rail-card flex shrink-0 cursor-pointer flex-col text-left" :style="{ width: `${railCardW}px` }" @click="onSlotBCard(slotBCards[i]!)">
                    <div class="flex justify-start">
                      <div class="home-card-cover ak-clip-tr relative aspect-square overflow-hidden" :style="{ height: `${railCover}px`, backgroundColor: slotBCards[i]!.color ?? 'var(--accent)' }">
                        <img v-if="slotBCards[i]!.cover" :src="slotBCards[i]!.cover" alt="" loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover" />
                        <span v-else class="home-card-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ slotBCards[i]!.initial ?? slotBCards[i]!.title.charAt(0) }}</span>
                      </div>
                    </div>
                    <div class="home-mt-card w-full min-w-0">
                      <p class="home-card-title truncate font-medium">{{ slotBCards[i]!.title }}</p>
                      <p class="home-card-artist truncate text-muted">{{ slotBCards[i]!.subtitle }}</p>
                    </div>
                  </button>
                </div>
              </template>
            </Virtualizer>
          </div>
          <div v-else class="home-pb-rail flex" :style="{ height: `${railCardH}px` }">
            <div class="home-rail-card flex shrink-0 flex-col" :style="{ width: `${railCardW}px` }">
              <div class="home-card-cover ak-clip-tr relative aspect-square overflow-hidden border border-line bg-surface" :style="{ height: `${railCover}px` }">
                <span class="home-card-initial absolute inset-0 grid place-items-center font-black text-dim">♪</span>
              </div>
              <div class="home-mt-card w-full min-w-0">
                <p class="home-card-title truncate font-medium text-muted">{{ EMPTY_SLOT_NAME }}</p>
              </div>
            </div>
          </div>
        </section>

        <!-- Slot C: genres ↔ tracks, filtered by context. -->
        <section class="home-mt-section">
          <div class="home-mb-title home-mt-card flex items-center justify-between">
            <div class="flex gap-3">
              <button
                type="button"
                class="home-section-title tracking-tight font-bold text-fg transition-colors hover:text-accent"
                :title="segC === 'genres' ? t('nav.tracks') : t('nav.genres')"
                @click="segC = segC === 'genres' ? 'tracks' : 'genres'"
              >{{ segC === 'genres' ? t("nav.genres") : t("nav.tracks") }}</button>
            </div>
            <span v-if="segC === 'genres'" class="home-rail-pages font-medium text-muted">{{ slotCCards.length }}</span>
          </div>
          <div v-if="segC === 'genres' && slotCCards.length" ref="slotCGenreHost" class="home-scroll-pad home-gap-x home-pb-rail no-scrollbar flex overflow-x-auto rail-host--inline" :style="{ height: `${railCardH}px` }">
            <Virtualizer horizontal :data="slotCGenreIndexes" :item-size="railSlotW">
              <template #default="{ item: i }">
                <div v-if="slotCCards[i]" :style="{ width: `${railSlotW}px` }">
                  <button :key="slotCCards[i]!.key" type="button" class="home-rail-card flex shrink-0 cursor-pointer flex-col text-left" :style="{ width: `${railCardW}px` }" @click="onGenreCard(slotCCards[i]!)">
                    <div class="flex justify-start">
                      <div class="home-card-cover ak-clip-tr relative aspect-square overflow-hidden" :style="{ height: `${railCover}px`, backgroundColor: slotCCards[i]!.color ?? 'var(--accent)' }">
                        <img v-if="slotCCards[i]!.cover" :src="slotCCards[i]!.cover" alt="" loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover" />
                        <span v-else class="home-card-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ slotCCards[i]!.initial ?? slotCCards[i]!.title.charAt(0) }}</span>
                      </div>
                    </div>
                    <div class="home-mt-card w-full min-w-0">
                      <p class="home-card-title truncate font-medium">{{ slotCCards[i]!.title }}</p>
                      <p class="home-card-artist truncate text-muted">{{ slotCCards[i]!.subtitle }}</p>
                    </div>
                  </button>
                </div>
              </template>
            </Virtualizer>
          </div>
          <div v-else-if="segC === 'genres'" class="home-pb-rail flex" :style="{ height: `${railCardH}px` }">
            <div class="home-rail-card flex shrink-0 flex-col" :style="{ width: `${railCardW}px` }">
              <div class="home-card-cover ak-clip-tr relative aspect-square overflow-hidden border border-line bg-surface" :style="{ height: `${railCover}px` }">
                <span class="home-card-initial absolute inset-0 grid place-items-center font-black text-dim">♪</span>
              </div>
              <div class="home-mt-card w-full min-w-0">
                <p class="home-card-title truncate font-medium text-muted">{{ EMPTY_SLOT_NAME }}</p>
              </div>
            </div>
          </div>
          <div v-else-if="slotCTrackRows.length" ref="slotGridHost" class="home-added-wall home-gap-y-grid">
            <Virtualizer
              :data="slotCTrackRows"
              :item-size="addRowHeight"
              :scroll-ref="scroller ?? undefined"
              :start-margin="addStartMargin"
            >
              <template #default="{ item: row }">
                <div class="grid" :style="{ gridTemplateColumns: `repeat(${addCols}, minmax(0, 1fr))`, columnGap: `${addColGap}px`, paddingBottom: `${addRowGap}px` }">
                  <template v-for="col in addCols" :key="col">
                    <article
                      v-if="slotCTrackAt(row, col)"
                      :key="`slot-grid-${slotCTrackAt(row, col)!.id}`"
                      class="album-grid-card flex flex-col cursor-pointer"
                      @click="onTrackTap(slotCTrackAt(row, col)!)"
                      @pointerdown="onPressDown(slotCTrackAt(row, col)!)"
                      @pointerup="onPressEnd"
                      @pointercancel="onPressEnd"
                      @pointerleave="onPressEnd"
                      @contextmenu.prevent="openContextMenu($event, slotCTrackAt(row, col)!)"
                    >
                      <div class="flex w-full justify-start">
                        <div class="home-card-cover ak-clip-tr relative aspect-square w-full overflow-hidden" :style="{ backgroundColor: slotCTrackAt(row, col)!.color }">
                          <img v-if="slotCTrackAt(row, col)!.cover" :src="slotCTrackAt(row, col)!.cover" alt="" loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover" />
                          <LoaderCircle v-else-if="coverPending(slotCTrackAt(row, col)!)" :size="22" :stroke-width="2" class="home-card-spinner absolute inset-0 m-auto animate-spin text-white/90" />
                          <span v-else class="home-card-initial absolute inset-0 grid place-items-center font-black text-white/90">{{ initial(slotCTrackAt(row, col)!) }}</span>
                          <span v-if="isActive(slotCTrackAt(row, col)!) && player.isPlaying" class="absolute home-eq-badge text-white"><span class="ak-eq"><i></i><i></i><i></i></span></span>
                          <span v-if="isHiRes(slotCTrackAt(row, col)!)" class="home-card-hr absolute bg-amber-400/95 font-bold leading-none tracking-wide text-black">HR</span>
                        </div>
                      </div>
                      <div class="home-mt-card w-full min-w-0">
                        <p class="album-grid-card__title truncate font-medium">{{ slotCTrackAt(row, col)!.title }}</p>
                        <p class="album-grid-card__artist truncate text-muted">{{ slotCTrackAt(row, col)!.artist }}</p>
                      </div>
                    </article>
                  </template>
                </div>
              </template>
            </Virtualizer>
          </div>
          <div v-else class="home-pb-rail flex">
            <div class="home-rail-card flex shrink-0 flex-col" :style="{ width: `${railCardW}px` }">
              <div class="home-card-cover ak-clip-tr relative aspect-square overflow-hidden border border-line bg-surface" :style="{ height: `${railCover}px` }">
                <span class="home-card-initial absolute inset-0 grid place-items-center font-black text-dim">♪</span>
              </div>
              <div class="home-mt-card w-full min-w-0">
                <p class="home-card-title truncate font-medium text-muted">{{ EMPTY_SLOT_NAME }}</p>
              </div>
            </div>
          </div>
        </section>
      </template>

    <TrackContextMenu v-if="contextTrack" :track="contextTrack" :x="contextPosition.x" :y="contextPosition.y" :downloading="downloadingTrackId === contextTrack.id" @close="contextTrack = null" @download-metadata="downloadMetadata" @edit-lyrics="emit('editLyrics', $event)" @edit-info="emit('editInfo', $event)" @show-info="emit('showInfo', $event)" />
  </div>
</template>
