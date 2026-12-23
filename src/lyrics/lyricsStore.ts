/**
 * Copyright 2026 Atemukesu
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { computed, ref, watch } from "vue";
import { defineStore } from "pinia";
import { detectFormat, findActiveLyricIndices, parseLyric, pickPrimaryIndex } from "lyric-kit";
import { invoke } from "../core/api";
import { DEFAULT_CLASSIC_DISPLAY } from "../core/preferences";
import type { LyricDisplaySettings, LyricProvider } from "../core/preferences";
import { readLyricSource } from "./lyricTag";
import { applyLyricOffset, readLyricOffset } from "./lyricOffset";
import { narrowFullWidthDigits } from "./lyricWidth";
import { lyricLog, since } from "./lyricLog";
import { trackKey } from "../sources/sources";
import { useProfileStore } from "../core/profileStore";

export type LyricsStatus = "idle" | "loading" | "ready" | "error";

export type LyricLine = ReturnType<typeof parseLyric>["lines"][number];

export type { LyricDisplaySettings, LyricProvider };

/** Minimal track descriptor passed to the loader. */
export interface LyricTrackInfo {
  path?: string;
  sourceId?: string;
  title?: string;
  artist?: string;
  album?: string;
}

const CLASSIC_KEY = "welkin-lyrics-classic";
const BLUR_KEY = "welkin-lyrics-blur";
/** Whether the cover wall shows the playing song's lyrics over the card. */
const WALL_KEY = "welkin-lyrics-wall";

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
}

/** Snap a weight to the nearest 100 between 100 and 900. */
function clampWeight(value: unknown, fallback: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(900, Math.max(100, Math.round(numeric / 100) * 100));
}

function normalizeSettings(raw: unknown, fallback: LyricDisplaySettings): LyricDisplaySettings {
  const data = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    lineSize: clampNumber(data.lineSize, 16, 48, fallback.lineSize),
    translationSize: clampNumber(data.translationSize, 12, 32, fallback.translationSize),
    lineSpacing: clampNumber(data.lineSpacing, 8, 36, fallback.lineSpacing),
    translate: typeof data.translate === "boolean" ? data.translate : fallback.translate,
    ruby: typeof data.ruby === "boolean" ? data.ruby : fallback.ruby,
    fontWeight: clampWeight(data.fontWeight, fallback.fontWeight),
    fontFamilies: Array.isArray(data.fontFamilies)
      ? data.fontFamilies.filter((item): item is string => typeof item === "string")
      : [...fallback.fontFamilies],
  };
}

function readLegacySetting(key: string, min: number, max: number): number | undefined {
  const value = Number(localStorage.getItem(key));
  if (!Number.isFinite(value) || value < min || value > max) return undefined;
  return value;
}

/** Load one renderer's settings from localStorage, tolerating bad JSON. */
function loadSettings(key: string, fallback: LyricDisplaySettings): LyricDisplaySettings {
  const stored = localStorage.getItem(key);
  if (!stored) return { ...fallback };
  try {
    return normalizeSettings(JSON.parse(stored), fallback);
  } catch {
    return { ...fallback };
  }
}

export const useLyricsStore = defineStore("lyrics", () => {
  /** Blur the enlarged cover behind the full-screen player. */
  const backgroundBlur = ref(localStorage.getItem(BLUR_KEY) !== "0");
  /** Wall lyrics layer; long-pressing the card's note button flips this. */
  const wallLyrics = ref(localStorage.getItem(WALL_KEY) !== "0");

  // Migrate the pre-split keys into the new per-mode defaults on first load.
  const legacySize = readLegacySetting("welkin-lyrics-size", 16, 48);
  const legacyTranslationSize = readLegacySetting("welkin-lyrics-translation-size", 12, 32);
  const legacyLineSpacing = readLegacySetting("welkin-lyrics-spacing", 8, 36);

  const classic = ref<LyricDisplaySettings>(
    loadSettings(CLASSIC_KEY, {
      ...DEFAULT_CLASSIC_DISPLAY,
      ...(legacySize !== undefined ? { lineSize: legacySize } : {}),
      ...(legacyTranslationSize !== undefined ? { translationSize: legacyTranslationSize } : {}),
      ...(legacyLineSpacing !== undefined ? { lineSpacing: legacyLineSpacing } : {}),
    }),
  );

  const status = ref<LyricsStatus>("idle");
  const error = ref("");
  const lines = ref<LyricLine[]>([]);
  const activeIndex = ref(-1);
  /** Every line whose time window contains the current position (BG + overlaps). */
  const activeIndices = ref<number[]>([]);
  /** Whether the track currently loaded has its lyrics disabled per-track. */
  const disabled = ref(false);
  /** Origin tag of the loaded lyrics (null when unknown). */
  const source = ref<string | null>(null);
  /** Detected format of the loaded lyrics (`ttml` / `qrc` / `lrc` / …). */
  const sourceFormat = ref("");
  /** Guards against out-of-order lyric loads when switching tracks quickly. */
  let loadToken = 0;
  /** Track key the current lines belong to, so duplicate triggers are no-ops. */
  const activeKey = ref("");

  const hasLyrics = computed(() => lines.value.length > 0);
  /** True when the track opts out of lyrics, so renderers should show nothing
   * rather than a "no lyrics" message. */
  const suppressed = computed(() => disabled.value);
  /** Typography for the standard lyrics renderer. */
  const display = computed(() => classic.value);

  watch(classic, (value) => localStorage.setItem(CLASSIC_KEY, JSON.stringify(value)), { deep: true });
  watch(backgroundBlur, (value) => localStorage.setItem(BLUR_KEY, value ? "1" : "0"));
  watch(wallLyrics, (value) => localStorage.setItem(WALL_KEY, value ? "1" : "0"));

  function setTranslate(next: boolean) {
    display.value.translate = next;
  }

  function load(next: LyricLine[]) {
    lines.value = next;
    status.value = "ready";
    error.value = "";
    activeIndex.value = -1;
    activeIndices.value = [];
  }

  /**
   * Load lyrics for a track from local material only: the WebDAV `.lrc` sidecar
   * of the same name first, then the copy cached on the device. There is no
   * online lookup — lyrics are whatever the user already has.
   */
  async function loadForTrack(track: LyricTrackInfo | undefined, force = false) {
    const key = trackKey(track ?? undefined);
    // Several views can ask for the same track (player, lyrics editor, track
    // info); once it is loaded or in flight, skip. Explicit refreshes pass
    // `force` to bypass this.
    if (
      !force &&
      key &&
      key === activeKey.value &&
      (status.value === "loading" || status.value === "ready")
    ) {
      return;
    }
    reset();
    activeKey.value = key ?? "";
    const path = track?.path;
    const trackSourceId = track?.sourceId;
    const isDisabled = key ? useProfileStore().isLyricsDisabled(key) : false;
    disabled.value = isDisabled;
    if (!path || isDisabled) {
      lyricLog("info", "skip load", { path, disabled: isDisabled });
      return;
    }

    const token = ++loadToken;
    const started = performance.now();
    status.value = "loading";
    lyricLog("info", "load start", { path, title: track?.title, artist: track?.artist });

    // 1. The same-named sidecar is what the user curated, so it wins.
    try {
      const sidecar = await readLocalLyrics(path, trackSourceId);
      if (token !== loadToken) return;
      if (sidecar && applyContent(sidecar)) {
        rememberSource(sidecar);
        lyricLog("info", "sidecar hit", `${sidecar.length} chars, ${since(started)}`);
        return;
      }
    } catch (error) {
      if (token !== loadToken) return;
      lyricLog("warn", "sidecar read failed", error);
    }

    // 2. Fall back to the copy already cached on this device.
    try {
      const cached = await invoke<string | null>("get_cached_lyrics", { sourceId: trackSourceId, path });
      if (token !== loadToken) return;
      if (cached && applyContent(cached)) {
        rememberSource(cached);
        lyricLog("info", "cache hit", `${cached.length} chars, ${since(started)}`);
        return;
      }
    } catch (error) {
      if (token !== loadToken) return;
      lyricLog("warn", "cache read failed", error);
    }

    if (token !== loadToken) return;
    lyricLog("info", "no lyrics found", since(started));
    fail("empty");
  }

  /** Read the same-named `.lrc` sidecar from the track's source. */
  async function readLocalLyrics(path: string, trackSourceId?: string): Promise<string | null> {
    try {
      const content = await invoke<string>("read_track_lyrics", { sourceId: trackSourceId, path });
      const ok = Boolean(content && content.trim());
      lyricLog(
        ok ? "info" : "warn",
        "local sidecar",
        ok ? `${content.length} chars` : "found but blank",
      );
      return ok ? content : null;
    } catch (error) {
      lyricLog("warn", "local sidecar unavailable", error);
      return null;
    }
  }

  /** Remember where the loaded lyrics came from (whatever origin tag the file carries). */
  function rememberSource(content: string) {
    sourceFormat.value = detectFormat(content);
    source.value = readLyricSource(content)?.source?.trim().toLowerCase() || "local";
  }

  /** Parse lyric text and load it; returns false when there are no lines. */
  function applyContent(content: string): boolean {
    // Normalise width once, so display, offset and format detection all see
    // the same half-width digits the renderer will draw.
    const normalized = narrowFullWidthDigits(content);
    const parsed = parseLyric(normalized, { applyOffset: true, extractMetadata: true });
    // `lyric-kit` applies `[offset]` for LRC-family payloads, but keeps the TTML
    // offset tag as inert metadata — shift it here so both formats behave alike.
    if (detectFormat(normalized) === "ttml") {
      applyLyricOffset(parsed.lines, readLyricOffset(normalized));
    }
    if (parsed.lines.length === 0) return false;
    load(parsed.lines);
    return true;
  }

  function wordProgress(line: LyricLine, wordIndex: number, positionMs: number) {
    const word = line.words[wordIndex];
    if (!word) return 0;
    const next = line.words[wordIndex + 1];
    let end = word.endTime;
    if (next && end > next.startTime) end = next.startTime;
    if (end <= word.startTime) {
      end = next ? next.startTime : Math.max(line.endTime, word.startTime + 1);
    }
    const duration = Math.max(1, end - word.startTime);
    return Math.min(1, Math.max(0, (positionMs - word.startTime) / duration));
  }

  /**
   * Progress of a line that carries only a line-level timestamp (no per-word
   * timing). Every word in the line shares this value, so the whole line lights
   * up at once when the line's window is reached — instead of sitting flat at
   * the base color the entire time it is active.
   */
  function lineProgress(line: LyricLine, positionMs: number) {
    const start = Number(line.startTime);
    if (!Number.isFinite(start)) return 0;
    const end = Number(line.endTime);
    if (!Number.isFinite(end) || end <= start) return positionMs >= start ? 1 : 0;
    return Math.min(1, Math.max(0, (positionMs - start) / (end - start)));
  }

  /** Replace the active set only when it really changed (avoids a re-render every tick). */
  function setActiveIndices(next: number[]) {
    const current = activeIndices.value;
    if (current.length === next.length && current.every((value, index) => value === next[index])) return;
    activeIndices.value = next;
  }

  function sync(positionSeconds: number) {
    const positionMs = positionSeconds * 1000;
    activeIndex.value = pickPrimaryIndex(lines.value, positionMs);
    setActiveIndices(findActiveLyricIndices(lines.value, positionMs));
  }

  function fail(message: string) {
    status.value = "error";
    error.value = message;
  }

  function reset() {
    status.value = "idle";
    error.value = "";
    lines.value = [];
    activeIndex.value = -1;
    activeIndices.value = [];
    source.value = null;
    sourceFormat.value = "";
    disabled.value = false;
  }

  return {
    translate: computed(() => display.value.translate),
    backgroundBlur,
    wallLyrics,
    classic,
    display,
    status,
    error,
    lines,
    activeIndex,
    activeIndices,
    source,
    sourceFormat,
    hasLyrics,
    suppressed,
    disabled,
    setTranslate,
    load,
    loadForTrack,
    fail,
    reset,
    sync,
    wordProgress,
    lineProgress,
  };
});
