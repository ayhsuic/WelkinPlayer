/**
 * Copyright 2026 Atemukesu
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * Android back coordination: each mounted page registers one handler while it
 * is on screen. A back press walks the newest handler first and the first one
 * that reports `true` consumed the press (it popped a frame, cleared a keyword
 * or closed an overlay). The shell only leaves the page when nobody consumed it.
 */
export type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

/** Register a page-level back handler; the returned function detaches it. */
export function registerBackHandler(handler: BackHandler): () => void {
  handlers.push(handler);
  return () => {
    const index = handlers.indexOf(handler);
    if (index >= 0) handlers.splice(index, 1);
  };
}

/** Run the newest handler that consumes the press; `false` means nobody did. */
export function runBackHandlers(): boolean {
  for (let index = handlers.length - 1; index >= 0; index -= 1) {
    if (handlers[index]?.()) return true;
  }
  return false;
}