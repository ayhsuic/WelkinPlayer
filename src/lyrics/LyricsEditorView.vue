<!--
 Copyright 2026 Atemukesu
 SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ArrowLeft, ExternalLink, Eye, EyeOff, FileText, PenLine, RotateCcw, Save, Timer, X } from "@lucide/vue";
import { openUrl } from "@tauri-apps/plugin-opener";
import { describeError, invoke } from "../core/api";
import { detectFormat } from "lyric-kit";
import { readLyricSource } from "./lyricTag";
import { narrowFullWidthDigits } from "./lyricWidth";
import { readLyricOffset, supportsLyricOffset, writeLyricOffset } from "./lyricOffset";
import { lyricPlatformLink, lyricSidecarPath } from "./lyricLink";
import { pushToast } from "../core/toast";
import { usePlayerStore } from "../playback/playerStore";
import { useSourcesStore } from "../sources/sourcesStore";
import { useProfileStore } from "../core/profileStore";
import { useLyricsStore } from "./lyricsStore";
import { trackKey } from "../sources/sources";

/** Mirrors the Rust `LyricSaveResult` returned by `save_track_lyrics`. */
type LyricSaveResult = { uploaded: boolean; uploadError: string | null };

const props = defineProps<{ path: string | null; sourceId?: string | null }>();
const emit = defineEmits<{ back: []; friendlyError: [error: unknown] }>();
const { t } = useI18n();
const player = usePlayerStore();
const sources = useSourcesStore();
const profile = useProfileStore();
const lyrics = useLyricsStore();
const key = computed(() => trackKey({ sourceId: props.sourceId ?? undefined, path: props.path ?? undefined }));

const content = ref("");
const savedSnapshot = ref("");
const loading = ref(false);
const saving = ref(false);
const loadError = ref("");
const editorOpen = ref(false);
const track = computed(() => player.tracks.find((item) => trackKey(item) === key.value) ?? null);
const tag = computed(() => readLyricSource(content.value));
const source = computed(() => tag.value?.source?.trim().toLowerCase() || "local");
/** Local lyrics are never tagged, so an absent tag means the sidecar is local. */
const isLocal = computed(() => !tag.value || source.value === "local");
/** Whether any lyric text is present at all. */
const hasLyrics = computed(() => content.value.trim().length > 0);
const format = computed(() => {
  try {
    return detectFormat(content.value);
  } catch {
    return "";
  }
});

const sidecarPath = computed(() => lyricSidecarPath(props.path));
const platformLink = computed(() => lyricPlatformLink(source.value, tag.value?.sourceId));
const dirty = computed(() => content.value !== savedSnapshot.value);
const disabled = computed(() => !!key.value && profile.isLyricsDisabled(key.value));
const offset = computed(() => readLyricOffset(content.value));
const offsetSupported = computed(() => supportsLyricOffset(format.value));
const negativeOffsetSteps = [-1000, -100, -10];
const positiveOffsetSteps = [10, 100, 1000];

/** Suppress or restore lyrics for this track, reflecting playback immediately. */
function toggleDisabled() {
  const currentKey = key.value;
  if (!currentKey) return;
  profile.toggleLyricsDisabled(currentKey);
  const current = player.currentTrack;
  if (current && trackKey(current) === currentKey) void lyrics.loadForTrack(current, true);
}

const providerKey = computed(() =>
  ["qq", "netease", "amll", "local"].includes(source.value)
    ? `settings.lyrics.provider.${source.value}.short`
    : null,
);
const providerLabel = computed(() => (providerKey.value ? t(providerKey.value) : source.value));
async function loadLyrics() {
  content.value = "";
  savedSnapshot.value = "";
  loadError.value = "";
  if (!props.path) return;
  loading.value = true;
  let text: string | null = null;
  try {
    text = await invoke<string>("read_track_lyrics", { sourceId: props.sourceId, path: props.path });
  } catch (error) {
    // WebDAV may be unconfigured or the sidecar missing; the cache is the fallback.
    loadError.value = describeError(error);
  }
  if (!text) {
    try {
      const cached = await invoke<string | null>("get_cached_lyrics", { sourceId: props.sourceId, path: props.path });
      if (cached) {
        text = cached;
        loadError.value = "";
      }
    } catch (error) {
      if (!loadError.value) loadError.value = describeError(error);
    }
  }
  // Open with half-width digits so the editor, the saved copy and the dirty
  // check all agree on the same text.
  content.value = narrowFullWidthDigits(text ?? "");
  savedSnapshot.value = content.value;
  loading.value = false;
}

async function save() {
  if (!props.path || saving.value) return;
  saving.value = true;
  try {
    // Full-width digits a user typed by hand are narrowed on the way out too.
    content.value = narrowFullWidthDigits(content.value);
    const result = await invoke<LyricSaveResult>("save_track_lyrics", {
      sourceId: props.sourceId,
      path: props.path,
      content: content.value,
    });
    savedSnapshot.value = content.value;
    loadError.value = "";
    if (result.uploadError) {
      pushToast("warning", t("lyricsEditor.uploadFailed", { value: result.uploadError }));
    } else {
      pushToast("success", t("lyricsEditor.saved"));
    }
  } catch (error) {
    emit("friendlyError", error);
  } finally {
    saving.value = false;
  }
}

function reset() {
  content.value = savedSnapshot.value;
}

/** Write the offset into the lyrics; saving happens via the section's button. */
function setOffset(value: number) {
  if (!offsetSupported.value) return;
  const ms = Number.isFinite(value) ? Math.trunc(value) : 0;
  const next = writeLyricOffset(content.value, ms);
  if (next === content.value) return;
  content.value = next;
}

function nudgeOffset(delta: number) {
  setOffset(offset.value + delta);
}

function onOffsetInput(event: Event) {
  setOffset(Number((event.target as HTMLInputElement).value));
}

/** Save the current lyrics and refresh playback when this track is playing. */
async function saveOffset() {
  await save();
  const current = player.currentTrack;
  if (current && current.path === props.path) void lyrics.loadForTrack(current, true);
}

function openSource() {
  if (platformLink.value) void openUrl(platformLink.value).catch((error) => emit("friendlyError", error));
}

watch(() => props.path, loadLyrics, { immediate: true });
</script>

<template>
  <div class="fixed inset-0 z-[80] flex flex-col overflow-hidden bg-bg text-fg">
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg">
      <header class="flex h-16 shrink-0 items-center gap-4 border-b border-line px-5">
        <button type="button" class="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.2em] text-dim transition-colors hover:text-fg" @click="emit('back')">
          <ArrowLeft :size="15" />{{ t("lyricsEditor.back") }}
        </button>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <div class="mx-auto w-full max-w-4xl px-6 py-6 lg:px-8 lg:py-8">

    <header class="mt-6 flex items-start gap-5 border-b border-line pb-6">
      <span class="ak-frame grid h-20 w-20 shrink-0 place-items-center overflow-hidden border border-line text-2xl font-black text-white/90" :style="{ backgroundColor: track?.color ?? 'var(--color-accent)' }">
        <img v-if="track?.cover" :src="track.cover" alt="" decoding="async" class="h-full w-full object-cover" />
        <FileText v-else :size="30" />
      </span>
      <div class="min-w-0">
        <p class="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.35em] text-accent"><span class="h-2 w-2 bg-accent"></span>{{ t("lyricsEditor.eyebrow") }}</p>
        <h1 class="mt-3 truncate text-3xl font-black leading-tight tracking-tight sm:text-4xl">{{ track?.title ?? t("lyricsEditor.title") }}</h1>
        <p class="mt-2 truncate text-sm text-muted">{{ track?.artist }}<span v-if="track?.album"> · {{ track.album }}</span></p>
      </div>
    </header>

    <div v-if="loading" class="mt-8 flex items-center gap-2 font-mono text-[12px] uppercase tracking-[0.2em] text-accent"><span class="ak-pulse" style="width: 12px; height: 12px"></span>{{ t("lyricsEditor.loading") }}</div>

    <template v-else>
      <div class="mt-6 grid gap-4 lg:grid-cols-2">
        <section class="ak-frame border border-line bg-surface p-6">
          <h2 class="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.2em] text-dim">{{ t("lyricsEditor.location") }}</h2>
          <p class="mt-3 text-xs text-muted">{{ t("lyricsEditor.locationHint") }}</p>
          <dl class="mt-4 grid gap-3">
            <div>
              <dt class="text-[11px] font-semibold uppercase tracking-[0.2em] text-dim">{{ t("lyricsEditor.remotePath") }}</dt>
              <dd class="mt-1 break-all font-mono text-xs">{{ sidecarPath ?? "—" }}</dd>
            </div>
          </dl>
          <p v-if="!sources.hasSources" class="mt-4 border-l-2 border-accent/60 pl-3 text-xs text-muted">{{ t("lyricsEditor.notConfigured") }}</p>
        </section>

        <section class="ak-frame border border-line bg-surface p-6">
          <h2 class="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.2em] text-dim">{{ t("lyricsEditor.source") }}</h2>
          <p class="mt-3 text-xs text-muted">{{ t("lyricsEditor.sourceHint") }}</p>
          <template v-if="hasLyrics">
            <p class="mt-4 text-2xl font-black tracking-tight">{{ providerLabel }}</p>
            <dl class="mt-4 grid gap-3">
              <div v-if="tag?.sourceId">
                <dt class="text-[11px] font-semibold uppercase tracking-[0.2em] text-dim">{{ t("lyricsEditor.sourceId") }}</dt>
                <dd class="mt-1 break-all font-mono text-xs">{{ tag.sourceId }}</dd>
              </div>
              <div v-if="tag?.fetched">
                <dt class="text-[11px] font-semibold uppercase tracking-[0.2em] text-dim">{{ t("lyricsEditor.fetched") }}</dt>
                <dd class="mt-1 font-mono text-xs">{{ tag.fetched }}</dd>
              </div>
              <div v-if="format">
                <dt class="text-[11px] font-semibold uppercase tracking-[0.2em] text-dim">{{ t("lyricsEditor.format") }}</dt>
                <dd class="mt-1 font-mono text-xs uppercase">{{ format }}</dd>
              </div>
            </dl>
            <div v-if="platformLink" class="mt-4">
              <p class="text-[11px] font-semibold uppercase tracking-[0.2em] text-dim">{{ t("lyricsEditor.linkUrl") }}</p>
              <p class="mt-1 break-all font-mono text-xs">{{ platformLink }}</p>
              <button type="button" class="ak-clip-tr mt-3 flex h-10 items-center gap-2 bg-accent px-4 text-[13px] font-bold text-accent-fg transition-transform hover:scale-[1.02] active:scale-95" @click="openSource"><ExternalLink :size="15" />{{ t("lyricsEditor.openSource") }}</button>
            </div>
            <p v-else-if="isLocal" class="mt-4 border-l-2 border-line-strong pl-3 text-xs text-muted">{{ t("lyricsEditor.localNote") }}</p>
            <p v-else class="mt-4 border-l-2 border-line-strong pl-3 text-xs text-muted">{{ t("lyricsEditor.noLink") }}</p>
          </template>
          <p v-else class="mt-4 border-l-2 border-line-strong pl-3 text-xs text-muted">{{ t("lyricsEditor.noLyrics") }}</p>
        </section>
      </div>

      <section class="ak-frame mt-4 border border-line bg-surface p-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.2em] text-dim">{{ t("lyricsEditor.content") }}</h2>
            <p class="mt-2 text-xs text-muted">{{ t("lyricsEditor.contentHint") }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <button type="button" class="ak-clip-tr flex h-10 items-center gap-2 border border-line px-4 text-[13px] font-semibold transition-colors hover:border-accent hover:text-accent" @click="toggleDisabled"><EyeOff v-if="!disabled" :size="15" /><Eye v-else :size="15" />{{ disabled ? t("lyricsEditor.enableLyrics") : t("lyricsEditor.disableLyrics") }}</button>
            <button type="button" class="ak-clip-tr flex h-10 items-center gap-2 bg-accent px-4 text-[13px] font-bold text-accent-fg transition-transform hover:scale-[1.02] active:scale-95" @click="editorOpen = true"><PenLine :size="15" />{{ t("lyricsEditor.edit") }}</button>
          </div>
        </div>
        <p v-if="disabled" class="mt-4 border-l-2 border-accent/60 pl-3 text-xs text-muted">{{ t("lyricsEditor.disabledNote") }}</p>
      </section>

      <section v-if="hasLyrics" class="ak-frame mt-4 border border-line bg-surface p-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.2em] text-dim"><Timer :size="15" />{{ t("lyricsEditor.offset") }}</h2>
            <p class="mt-2 text-xs text-muted">{{ t("lyricsEditor.offsetHint") }}</p>
          </div>
          <span class="font-mono text-2xl font-black tracking-tight" :class="offset ? 'text-accent' : 'text-dim'">{{ offset > 0 ? `+${offset}` : offset }}<span class="ml-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-dim">ms</span></span>
        </div>
        <div class="mt-4 flex flex-wrap items-center gap-2">
          <button v-for="step in negativeOffsetSteps" :key="step" type="button" class="ak-clip-tr h-9 min-w-[3.5rem] border border-line px-2 font-mono text-xs font-semibold transition-colors hover:border-accent hover:text-accent disabled:opacity-40" :disabled="!offsetSupported || !props.path" @click="nudgeOffset(step)">{{ step }}</button>
          <input :value="offset" type="number" step="10" :disabled="!offsetSupported || !props.path" class="h-9 w-24 border border-line bg-bg px-2 text-center font-mono text-xs outline-none focus:border-accent disabled:opacity-40" @change="onOffsetInput" />
          <button v-for="step in positiveOffsetSteps" :key="step" type="button" class="ak-clip-tr h-9 min-w-[3.5rem] border border-line px-2 font-mono text-xs font-semibold transition-colors hover:border-accent hover:text-accent disabled:opacity-40" :disabled="!offsetSupported || !props.path" @click="nudgeOffset(step)">+{{ step }}</button>
          <button type="button" class="ak-clip-tr h-9 border border-line px-3 text-[13px] font-semibold transition-colors hover:border-accent hover:text-accent disabled:opacity-40" :disabled="!offsetSupported || !props.path || !offset" @click="setOffset(0)">{{ t("lyricsEditor.offsetClear") }}</button>
        </div>
        <p v-if="!offsetSupported" class="mt-3 border-l-2 border-accent/60 pl-3 text-xs text-muted">{{ t("lyricsEditor.offsetUnsupported") }}</p>
        <p v-else class="mt-3 border-l-2 border-line-strong pl-3 text-xs text-muted">{{ t("lyricsEditor.offsetNote") }}</p>
        <div class="mt-4 flex flex-wrap items-center gap-3">
          <span v-if="dirty" class="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-accent"><span class="h-1.5 w-1.5 bg-accent"></span>{{ t("lyricsEditor.dirty") }}</span>
          <button type="button" class="ak-clip-tr ml-auto flex h-10 items-center gap-2 bg-accent px-5 text-[13px] font-bold text-accent-fg transition-transform hover:scale-[1.02] active:scale-95 disabled:opacity-50" :disabled="saving || !props.path || !dirty" @click="saveOffset"><Save :size="15" />{{ saving ? t("lyricsEditor.saving") : t("lyricsEditor.save") }}</button>
        </div>
      </section>

    </template>

    <Teleport to="body">
      <div v-if="editorOpen" class="fixed inset-0 z-[80] grid place-items-center bg-black/70 p-4">
        <div class="ak-frame flex max-h-[90vh] w-full max-w-3xl flex-col border border-line bg-surface p-6">
          <div class="flex items-start justify-between gap-3">
            <div>
              <h3 class="text-sm font-bold uppercase tracking-[0.2em]">{{ t("lyricsEditor.content") }}</h3>
              <p class="mt-2 text-xs text-muted">{{ t("lyricsEditor.contentHint") }}</p>
            </div>
            <button type="button" class="grid h-8 w-8 shrink-0 place-items-center text-dim hover:text-fg" :title="t('lyricsEditor.close')" @click="editorOpen = false"><X :size="16" /></button>
          </div>
          <textarea v-model="content" spellcheck="false" class="mt-4 min-h-[45vh] flex-1 resize-none border border-line bg-bg p-4 font-mono text-xs leading-relaxed outline-none focus:border-accent" :placeholder="t('lyricsEditor.placeholder')"></textarea>
          <p v-if="loadError" class="mt-3 text-xs text-muted">{{ t("lyricsEditor.loadFailed", { value: loadError }) }}</p>
          <div class="mt-4 flex flex-wrap items-center gap-3">
            <span v-if="dirty" class="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-accent"><span class="h-1.5 w-1.5 bg-accent"></span>{{ t("lyricsEditor.dirty") }}</span>
            <div class="ml-auto flex items-center gap-3">
              <button type="button" class="ak-clip-tr flex h-10 items-center gap-2 border border-line px-4 text-[13px] font-semibold transition-colors hover:border-accent hover:text-accent disabled:opacity-50" :disabled="!dirty" @click="reset"><RotateCcw :size="15" />{{ t("lyricsEditor.reset") }}</button>
              <button type="button" class="ak-clip-tr flex h-10 items-center gap-2 bg-accent px-5 text-[13px] font-bold text-accent-fg transition-transform hover:scale-[1.02] active:scale-95 disabled:opacity-50" :disabled="saving || !props.path" @click="save"><Save :size="15" />{{ saving ? t("lyricsEditor.saving") : t("lyricsEditor.save") }}</button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
        </div>
      </div>
    </div>
  </div>
</template>
