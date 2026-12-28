import * as Atom from "effect/reactivity/Atom";

import type { DictationOutcome, PlainReason, Tone } from "../../native/meshrouterDictation.types";
import { appAtomRegistry } from "../../state/atom-registry";

export interface PlainWords {
  readonly reason: PlainReason;
  /** Where the words landed. Null until a box takes them. */
  readonly box: { readonly ownerKey: string; readonly text: string } | null;
}

/** The last dictation, when it wrote plain words although the tone asked for clean-up. */
export const plainWordsAtom = Atom.make<PlainWords | null>(null).pipe(Atom.keepAlive);

export function forgetPlainWords() {
  appAtomRegistry.set(plainWordsAtom, null);
}

export function notePlainWords(outcome: DictationOutcome, tone: Tone) {
  const reason = outcome.ok && tone !== "exact" ? outcome.plainBecause : undefined;
  appAtomRegistry.set(plainWordsAtom, reason ? { reason, box: null } : null);
}

/** The box took the words. Returns the reason once, for VoiceOver to say. */
export function landPlainWords(ownerKey: string, text: string): PlainReason | null {
  const pending = appAtomRegistry.get(plainWordsAtom);
  if (!pending || pending.box) return null;
  appAtomRegistry.set(plainWordsAtom, { reason: pending.reason, box: { ownerKey, text } });
  return pending.reason;
}

/** The reason a box shows: only while its draft is still the one the words landed in. */
export function plainWordsFor(
  notice: PlainWords | null,
  ownerKey: string | null,
  draftText: string,
): PlainReason | null {
  return notice?.box && notice.box.ownerKey === ownerKey && notice.box.text === draftText
    ? notice.reason
    : null;
}

/** A box's draft changed, by sending or typing: its note is over and does not come back. */
export function draftChanged(ownerKey: string | null, draftText: string) {
  const box = appAtomRegistry.get(plainWordsAtom)?.box;
  if (box && box.ownerKey === ownerKey && box.text !== draftText) forgetPlainWords();
}
