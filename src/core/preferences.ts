/**
 * Copyright 2026 Atemukesu
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * Client-local preferences.
 *
 * These settings are deliberately kept *out* of the synced profile: theme,
 * accent, locale and lyric typography can differ from device to device, so
 * syncing them would let one client overwrite another's choice. They are
 * persisted per client instead (managed by the individual stores and
 * `localStorage`). See `lib/profile.ts` for the cross-device document.
 */

/** Typography for the standard lyrics renderer. */
export interface LyricDisplaySettings {
  lineSize: number;
  translationSize: number;
  lineSpacing: number;
  translate: boolean;
  /** Render the per-character readings (注音 / ruby) that some lyrics carry. */
  ruby: boolean;
  /** CSS font weight (100–900). */
  fontWeight: number;
  /** Ordered `font-family` fallback list; empty falls back to the app font. */
  fontFamilies: string[];
}

/** Origin tag a lyric file may carry (legacy online-sourced lyrics keep theirs). */
export type LyricProvider = "qq" | "local" | "netease" | "amll";

export const DEFAULT_CLASSIC_DISPLAY: LyricDisplaySettings = {
  lineSize: 38,
  translationSize: 26,
  lineSpacing: 24,
  translate: true,
  ruby: true,
  fontWeight: 600,
  fontFamilies: [],
};

