/**
 * Bootleg-free geometry for the two cover shapes the app uses. Both the home
 * page and the settings page read their numbers from here, so a band keeps the
 * same height on every page instead of re-deriving the budget per view.
 *
 *   big cover    square, edge = --ch × 0.25        (home "daily", settings root)
 *   rail card    square cover = min(--ch × 0.25 / 3, --cw × 0.3), caption below
 *
 * `ch`/`cw` are the real viewport budgets published by the shell as CSS custom
 * properties; `measure()` reads them off a host element once it is mounted.
 */
import { computed, ref } from "vue";

function readBudget(host: HTMLElement | null, ch: { value: number }, cw: { value: number }) {
  if (!host) return;
  const style = getComputedStyle(host);
  const nextCh = parseFloat(style.getPropertyValue("--ch"));
  const nextCw = parseFloat(style.getPropertyValue("--cw"));
  if (!Number.isNaN(nextCh)) ch.value = nextCh;
  if (!Number.isNaN(nextCw)) cw.value = nextCw;
}

export function useRecRail() {
  const ch = ref(0);
  const cw = ref(0);
  const cardW = computed(() => Math.round((ch.value || window.innerHeight) * 0.25));
  const gap = computed(() => Math.min(Math.round((cw.value || 312) * 0.044), Math.round((ch.value || 840) * 0.02)));
  const slotW = computed(() => cardW.value + gap.value);
  const measure = (host: HTMLElement | null) => readBudget(host, ch, cw);
  return { ch, cw, cardW, gap, slotW, measure };
}

export function useRailBudget() {
  const ch = ref(0);
  const cw = ref(0);
  // Square cover: one third of the big card, but never wider than 30% of the page.
  const cover = computed(() => Math.round(Math.min((ch.value || window.innerHeight) * 0.25 / 3, (cw.value || 312) * 0.3)));
  const cardW = computed(() => cover.value);
  const gap = computed(() => Math.min(Math.round((cw.value || 312) * 0.044), Math.round((ch.value || 840) * 0.02)));
  const slotW = computed(() => cardW.value + gap.value);
  // Caption slot: title line + caption line, both from the type scale below.
  const textSlot = computed(() => {
    const c = ch.value || window.innerHeight;
    const w = cw.value || window.innerWidth;
    const titleFs = Math.min(w * 0.036, c * 0.026);
    const artistFs = Math.min(w * 0.03, c * 0.022);
    return Math.round(titleFs * 1.5 + c * 0.01 + artistFs * 1.5);
  });
  // Fixed strip height: square cover + caption slot + the strip's own bottom
  // padding. The padding has to be inside the sum, otherwise the caption's
  // second line is clipped by the host's overflow (the strip hides its Y axis).
  const stripPad = computed(() => Math.round((ch.value || window.innerHeight) * 0.012));
  const cardH = computed(() => cardW.value + textSlot.value + stripPad.value);
  const measure = (host: HTMLElement | null) => readBudget(host, ch, cw);
  return { ch, cw, cover, cardW, gap, slotW, textSlot, stripPad, cardH, measure };
}
