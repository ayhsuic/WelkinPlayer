<!--
 Copyright 2026 Atemukesu
 SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { computed, ref } from "vue";
import type { MainTab } from "../lib/app";

/**
 * Primary destinations stacked in place: switching tabs cross-fades the active
 * page in and out. This component owns no scroll container and no swipe gesture
 * itself — the outer drawer/split pane keeps the single vertical scroll, and
 * overview <-> search shell switching is handled inside the library view.
 * Every page is provided through a named slot so the parent keeps owning each
 * page's props and events.
 */
defineProps<{ active: MainTab }>();
defineEmits<{ select: [tab: MainTab] }>();

/** Slide direction for the page transition: 1 enters from the right, -1 from the left. */
const dir = ref<1 | -1>(1);

const slideVars = computed(() => ({
  "--enter-x": dir.value >= 0 ? "48px" : "-48px",
  "--leave-x": dir.value >= 0 ? "-48px" : "48px",
}));
</script>

<template>
  <div class="main-pager flex w-full flex-col" :style="slideVars" style="touch-action: pan-x pan-y">
    <div class="relative overflow-x-clip">
      <Transition name="page-slide" mode="out-in">
        <section class="min-w-0">
          <slot name="home" />
        </section>
      </Transition>
    </div>
  </div>
</template>
