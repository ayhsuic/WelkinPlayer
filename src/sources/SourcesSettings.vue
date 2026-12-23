<!--
 Copyright 2026 Atemukesu
 SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { Check, FolderOpen, HardDrive, LoaderCircle, Plus, Server, Trash2 } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { describeError } from "../core/api";
import { pushToast } from "../core/toast";
import { isAndroid } from "../core/platform";
import { SOURCE_KINDS } from "./sources";
import { useSourcesStore } from "./sourcesStore";
import type { SongSource, SourceKind } from "./sources";
import LayeredSelect from "../core/LayeredSelect.vue";

const { t } = useI18n();
const sources = useSourcesStore();
/**
 * Scopes the editor to one source kind (the 文件夹 / WebDAV pages): the kind
 * picker disappears and only that kind's sources are listed. Left empty from
 * Settings, where every source is managed together.
 */
const props = withDefaults(defineProps<{ onlyKind?: SourceKind | null; onlyId?: string | null; bare?: boolean }>(), { onlyKind: null, onlyId: null, bare: false });
const android = isAndroid();
/** Android needs "all files access" before local folders can be listed. */
const needsFileAccess = computed(() => android && !sources.fileAccessGranted);

function refreshFileAccess() {
  if (document.visibilityState === "visible") void sources.checkFileAccess();
}

onMounted(() => {
  if (!android) return;
  void sources.checkFileAccess();
  document.addEventListener("visibilitychange", refreshFileAccess);
});

onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", refreshFileAccess);
});

const sourceKindOptions = computed(() => SOURCE_KINDS.map((item) => ({ value: item.kind, label: t(item.labelKey) })));
const newKind = ref<SourceKind>(props.onlyKind ?? "webdav");
const passwordDrafts = reactive<Record<string, string>>({});
const status = reactive<Record<string, { testing: boolean; writeTesting: boolean; readOk: boolean; writeOk: boolean }>>({});

/** A scoped editor only ever lists its own kind, or the one picked in the rail. */
const visibleSources = computed(() => {
  const byKind = props.onlyKind ? sources.sources.filter((source) => source.kind === props.onlyKind) : sources.sources;
  return props.onlyId ? byKind.filter((source) => source.id === props.onlyId) : byKind;
});

/** Kind-aware empty hint so a scoped page does not talk about the other kind. */
const emptyLabel = computed(() =>
  props.onlyKind === "local" ? t("sources.foldersEmptyTitle") : props.onlyKind === "webdav" ? t("sources.webdavEmptyTitle") : t("settings.sources.empty"),
);

watch(() => props.onlyKind, (kind) => { if (kind) newKind.value = kind; });

function stateFor(id: string) {
  status[id] ??= { testing: false, writeTesting: false, readOk: false, writeOk: false };
  return status[id];
}

async function add() {
  const draft = sources.draft(newKind.value);
  await sources.addSource(draft);
  passwordDrafts[draft.id] = "";
}

async function chooseFolder(source: SongSource) {
  try {
    if (android) {
      await sources.checkFileAccess();
      if (!sources.fileAccessGranted) {
        pushToast("warning", t("settings.sources.localPermission"));
        await sources.requestFileAccess();
        return;
      }
    }
    const folder = await sources.pickFolder();
    if (!folder) return;
    await sources.updateSource(source.id, { rootPath: folder });
  } catch (error) {
    pushToast("error", describeError(error));
  }
}

async function saveWebdav(source: SongSource) {
  const risk = await sources.checkUrlRisk(source.url ?? "", !!source.allowInsecure);
  if (risk?.safety === "insecurePublic" && !source.allowInsecure) {
    pushToast("error", t("settings.webdav.insecurePublicBlocked"));
    return;
  }
  const warning = await sources.setPassword(source.id, passwordDrafts[source.id] ?? "");
  if (warning) pushToast("warning", t("settings.webdav.keychainUnavailable"));
  passwordDrafts[source.id] = "";
  pushToast("success", t("settings.saved"));
}

async function test(source: SongSource) {
  const current = stateFor(source.id);
  current.testing = true;
  current.readOk = false;
  try {
    await sources.testConnection(source.id);
    current.readOk = true;
    current.writeOk = false;
    if (source.kind === "webdav") {
      current.writeTesting = true;
      try {
        await sources.testWrite(source.id);
        current.writeOk = true;
      } catch (error) {
        pushToast("error", t("settings.webdav.writeFailed", { value: describeError(error) }));
      } finally {
        current.writeTesting = false;
      }
    }
    pushToast("success", t("settings.webdav.testOk"));
  } catch (error) {
    pushToast("error", describeError(error));
  } finally {
    current.testing = false;
  }
}

async function remove(source: SongSource) {
  await sources.removeSource(source.id);
  delete passwordDrafts[source.id];
}
</script>

<template>
  <section :class="bare ? 'grid gap-6' : 'ak-frame grid gap-6 border border-line bg-surface p-6'">
    <div v-if="!bare" class="flex flex-wrap items-center justify-end gap-2">
      <LayeredSelect v-if="!onlyKind" v-model="newKind" :options="sourceKindOptions" :label="t('settings.sources.kind')" class="w-40" />
      <button type="button" class="ak-clip-tr inline-flex h-10 items-center gap-2 border border-line px-4 text-[12px] font-semibold uppercase tracking-[0.2em] whitespace-nowrap" @click="add"><Plus :size="14" />{{ t("settings.sources.add") }}</button>
    </div>

    <p v-if="!sources.hasCloudSync && (!onlyKind || onlyKind === 'local')" class="border-l-2 border-accent/60 pl-3 text-xs text-muted">{{ t("settings.sources.localOnly") }}</p>
    <p v-if="sources.hasSources && !sources.syncId" class="border-l-2 border-accent/60 pl-3 text-xs text-muted">{{ t("settings.sources.syncMissing") }}</p>

    <p v-if="visibleSources.length === 0 && !bare" class="text-sm text-muted">{{ emptyLabel }}</p>

    <div v-else class="grid gap-4">
      <article v-for="source in visibleSources" :key="source.id" class="grid gap-4" :class="bare ? '' : 'border border-line bg-bg p-4'">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div class="flex min-w-[12rem] flex-1 items-center gap-3">
            <span class="grid h-10 w-10 shrink-0 place-items-center bg-accent/10 text-accent"><Server v-if="source.kind === 'webdav'" :size="17" /><HardDrive v-else :size="17" /></span>
            <input v-model="source.name" class="h-10 min-w-0 flex-1 border border-line bg-surface px-3 text-sm outline-none focus:border-accent" :placeholder="t('settings.sources.name')" @change="sources.updateSource(source.id, { name: source.name })" />
          </div>
          <div class="ml-auto flex shrink-0 items-center gap-2">
            <button type="button" class="ak-clip-tr inline-flex h-10 items-center gap-2 border px-4 text-[12px] font-semibold uppercase tracking-[0.2em] whitespace-nowrap" :class="sources.syncId === source.id ? 'border-accent text-accent' : 'border-line text-muted hover:text-fg'" :title="t('settings.sources.useForSync')" @click="sources.setSyncId(source.id)"><Check v-if="sources.syncId === source.id" :size="14" />{{ sources.syncId === source.id ? t("settings.sources.syncCurrent") : t("settings.sources.useForSync") }}</button>
            <button type="button" class="grid h-10 w-10 place-items-center border border-line text-dim transition-colors hover:border-accent hover:text-accent" :title="t('settings.sources.remove')" @click="remove(source)"><Trash2 :size="16" /></button>
          </div>
        </div>

        <template v-if="source.kind === 'webdav'">
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="grid gap-1 text-[13px] font-semibold text-dim">{{ t("settings.webdav.serverUrl") }}<input v-model="source.url" type="url" class="h-10 border border-line bg-surface px-3 text-sm font-normal text-fg outline-none focus:border-accent" placeholder="https://dav.example.com/music" @change="sources.updateSource(source.id, { url: source.url })" /></label>
            <label class="grid gap-1 text-[13px] font-semibold text-dim">{{ t("settings.webdav.username") }}<input v-model="source.username" autocomplete="username" class="h-10 border border-line bg-surface px-3 text-sm font-normal text-fg outline-none focus:border-accent" @change="sources.updateSource(source.id, { username: source.username })" /></label>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="grid gap-1 text-[13px] font-semibold text-dim">{{ t("settings.webdav.password") }}<input v-model="passwordDrafts[source.id]" type="password" autocomplete="current-password" class="h-10 border border-line bg-surface px-3 text-sm font-normal text-fg outline-none focus:border-accent" :placeholder="sources.hasPassword(source.id) ? t('settings.webdav.passwordStored') : ''" /></label>
            <label class="flex items-end gap-2 pb-1 text-[13px] font-semibold text-dim"><input v-model="source.allowInsecure" type="checkbox" class="ak-check" @change="sources.updateSource(source.id, { allowInsecure: source.allowInsecure })" />{{ t("settings.webdav.allowInsecure") }}</label>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <button type="button" class="ak-clip-tr inline-flex h-10 items-center gap-2 border border-line px-5 text-[12px] font-semibold uppercase tracking-[0.2em] whitespace-nowrap" :disabled="stateFor(source.id).testing" @click="test(source)"><LoaderCircle v-if="stateFor(source.id).testing" :size="14" class="animate-spin" />{{ t("settings.sources.test") }}</button>
            <button type="button" class="ak-clip-tr inline-flex h-10 items-center gap-2 border border-line px-5 text-[12px] font-semibold uppercase tracking-[0.2em] whitespace-nowrap" @click="saveWebdav(source)">{{ t("settings.sources.savePassword") }}</button>
            <span v-if="stateFor(source.id).readOk" class="flex items-center gap-1.5 text-[12px] font-semibold text-accent"><Check :size="14" />{{ t("settings.sources.readOk") }}</span>
            <span v-if="stateFor(source.id).writeOk" class="flex items-center gap-1.5 text-[12px] font-semibold text-accent"><Check :size="14" />{{ t("settings.sources.writeOk") }}</span>
          </div>
        </template>

        <template v-else>
          <label class="grid gap-1 text-[13px] font-semibold text-dim">{{ t("settings.sources.localFolder") }}<span class="flex items-stretch gap-2"><input v-model="source.rootPath" class="h-10 min-w-0 flex-1 border border-line bg-surface px-3 text-sm font-normal text-fg outline-none focus:border-accent" :placeholder="t('settings.sources.localFolderPlaceholder')" @change="sources.updateSource(source.id, { rootPath: source.rootPath })" /><button type="button" class="ak-clip-tr flex h-10 shrink-0 items-center gap-2 border border-line px-4 text-[12px] font-semibold uppercase tracking-[0.2em] text-fg whitespace-nowrap" @click="chooseFolder(source)"><FolderOpen :size="14" />{{ t("settings.sources.chooseFolder") }}</button></span></label>
          <p v-if="needsFileAccess" class="flex flex-wrap items-center gap-2 border-l-2 border-accent/60 pl-3 text-xs text-muted">
            {{ t("settings.sources.localPermission") }}
            <button type="button" class="ak-clip-tr inline-flex h-8 items-center border border-line px-3 text-[11px] font-semibold uppercase tracking-[0.2em] whitespace-nowrap" @click="sources.requestFileAccess()">{{ t("settings.sources.grantPermission") }}</button>
          </p>
          <div class="flex flex-wrap items-center gap-3">
            <button type="button" class="ak-clip-tr inline-flex h-10 items-center gap-2 border border-line px-5 text-[12px] font-semibold uppercase tracking-[0.2em] whitespace-nowrap" :disabled="stateFor(source.id).testing" @click="test(source)"><LoaderCircle v-if="stateFor(source.id).testing" :size="14" class="animate-spin" />{{ t("settings.sources.test") }}</button>
            <span v-if="stateFor(source.id).readOk" class="flex items-center gap-1.5 text-[12px] font-semibold text-accent"><Check :size="14" />{{ t("settings.sources.readOk") }}</span>
          </div>
        </template>
      </article>
    </div>

    <p class="flex items-center gap-2 text-[11px] text-dim"><span class="h-2 w-2" :class="sources.hasCloudSync ? 'bg-accent' : 'bg-dim'"></span>{{ sources.hasCloudSync ? t("settings.sources.cloudAvailable") : t("settings.sources.cloudUnavailable") }}</p>
  </section>
</template>
