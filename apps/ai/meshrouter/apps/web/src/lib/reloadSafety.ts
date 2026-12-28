// Decides when the page may reload by itself. Modules that hold work a reload would lose register
// a blocker here, so this file imports none of them.
import { isElementOfAnyWindow } from "./ownerWindow";

const blockers = new Set<() => boolean>();

export function blockReloadWhile(busy: () => boolean): () => void {
  blockers.add(busy);
  return () => void blockers.delete(busy);
}

/** No reload under a person's hands. */
const SETTLE_MS = 10_000;
/** The shell keeps a half-typed command, but the person is still busy with it. */
const TERMINAL_MS = 60_000;
/** A one-line field, such as a search, holds less than a comment does, so it stops counting. */
const ONE_LINE_FIELD_MS = 10 * 60_000;

const LAYER_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[aria-modal="true"]',
  "dialog[open]",
  '[data-context-menu="true"]',
  '[data-slot$="-popup"]:not([data-slot="tooltip-popup"], [data-slot="preview-card-popup"])',
].join(",");
// Toasts are dialogs to a screen reader. Thread details stay open while a person works.
const NOT_A_LAYER =
  '[data-slot^="toast-viewport"], [data-slot="popover-popup"][data-workspace-area="details"]';

let lastInputAt = Number.NEGATIVE_INFINITY;
let terminalInputAt = Number.NEGATIVE_INFINITY;
const typedFields = new Map<Element, number>();
/** Embedded pages keep their input to themselves, so one that was used may hold text. */
const usedFrames = new Set<Element>();

function noteFocusedFrame(): void {
  const focused = document.activeElement;
  if (focused?.matches("iframe, embed, object")) usedFrames.add(focused);
}

function onInput(event: Event): void {
  lastInputAt = Date.now();
  const target = event.composedPath()[0];
  if (!isElementOfAnyWindow(target ?? null)) return;
  const element = target as Element;
  if ((event.target as Element).closest("[data-terminal-owner]")) {
    if (event.type === "keydown") terminalInputAt = lastInputAt;
    return;
  }
  // Only text entry sends an InputEvent; a checkbox sends a plain one. The composer saves itself.
  if (event.type !== "input" || !("inputType" in event)) return;
  if (!element.closest('[data-workspace-area="composer"]')) typedFields.set(element, lastInputAt);
}

export function watchInput(): () => void {
  const names = ["pointerdown", "keydown", "wheel", "touchstart", "input"];
  const options = { capture: true, passive: true };
  for (const name of names) window.addEventListener(name, onInput, options);
  // Going from the page to a frame blurs the window. Going from one frame to another tells the page
  // nothing, so the pointer's next move over the page looks again.
  window.addEventListener("blur", noteFocusedFrame);
  window.addEventListener("pointerover", noteFocusedFrame, options);
  return () => {
    window.removeEventListener("blur", noteFocusedFrame);
    window.removeEventListener("pointerover", noteFocusedFrame, options);
    for (const name of names) window.removeEventListener(name, onInput, options);
  };
}

function hasTypedField(now: number): boolean {
  for (const [field, typedAt] of typedFields) {
    const text = "value" in field ? String(field.value) : (field.textContent ?? "");
    const expired = field.tagName === "INPUT" && now - typedAt >= ONE_LINE_FIELD_MS;
    if (!field.isConnected || text.trim() === "" || expired) typedFields.delete(field);
  }
  return typedFields.size > 0;
}

function hasUsedFrame(): boolean {
  noteFocusedFrame();
  for (const frame of usedFrames) if (!frame.isConnected) usedFrames.delete(frame);
  return usedFrames.size > 0;
}

function hasOpenLayer(): boolean {
  return Array.from(document.querySelectorAll(LAYER_SELECTOR)).some(
    (layer) => layer.closest(NOT_A_LAYER) === null && layer.checkVisibility(),
  );
}

/** Whether a reload now loses nothing and interrupts nobody. Saves what was waiting to be saved. */
export function canReloadNow(): boolean {
  const now = Date.now();
  if (now - lastInputAt < SETTLE_MS || now - terminalInputAt < TERMINAL_MS) return false;
  if (hasTypedField(now) || hasUsedFrame() || hasOpenLayer()) return false;
  for (const busy of blockers) if (busy()) return false;
  return saveBeforeReload();
}

/** The page's own unload handlers save drafts and files; one that cannot yet refuses the event. */
export function saveBeforeReload(): boolean {
  return window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}
