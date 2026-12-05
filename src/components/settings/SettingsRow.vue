<!--
 Copyright 2026 Atemukesu
 SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
/**
 * One settings row: label (plus optional second line) on the left, the control
 * in the `control` slot on the right. Geometry follows the home folded-list row
 * (`--ch * 0.25 / 3` tall), so a level-three page reads as the same list family
 * as the play queue.
 */
withDefaults(defineProps<{
  title?: string;
  hint?: string;
  /** Danger rows paint their label red (clear cache). */
  tone?: "danger";
  /** The whole row is the hit target; ignored when the slot carries its own controls. */
  clickable?: boolean;
}>(), { title: "", hint: "", clickable: false });

const emit = defineEmits<{ click: [] }>();

function activate() {
  emit("click");
}
</script>

<template>
  <div
    class="settings-row flex items-center gap-3"
    :class="{ 'is-clickable': clickable }"
    :role="clickable ? 'button' : undefined"
    :tabindex="clickable ? 0 : undefined"
    @click="clickable && activate()"
    @keydown.enter.prevent="clickable && activate()"
  >
    <div class="min-w-0 flex-1">
      <p class="home-card-title settings-row__title truncate font-medium" :class="tone === 'danger' ? 'text-rose-500' : 'text-fg'">{{ title }}</p>
      <p v-if="hint" class="home-card-artist home-mt-caption settings-row__hint text-muted">{{ hint }}</p>
    </div>
    <div class="settings-row__control flex shrink-0 items-center gap-2">
      <slot name="control" />
    </div>
  </div>
</template>

<style scoped>
.settings-row {
  min-height: calc(var(--ch, 100vh) * 0.25 / 3);
  padding-top: calc(var(--ch, 100vh) * 0.011);
  padding-bottom: calc(var(--ch, 100vh) * 0.011);
  padding-left: calc(var(--cw, 100vw) * 0.038);
  padding-right: calc(var(--cw, 100vw) * 0.038);
  transition: background-color 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.settings-row + .settings-row {
  border-top: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
}

.settings-row.is-clickable {
  cursor: pointer;
}

.settings-row.is-clickable:hover {
  background-color: color-mix(in srgb, var(--fg) 5%, transparent);
}

.settings-row.is-clickable:active {
  background-color: color-mix(in srgb, var(--fg) 9%, transparent);
}

/* The control column never eats the label: at most half the row, wrapped. */
.settings-row__control {
  max-width: 52%;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.settings-row__control > * {
  max-width: 100%;
}

.settings-row__hint {
  display: -webkit-box;
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  line-height: 1.35;
}
</style>
