import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { subscribeAppActive } from "../../lib/appState";
import { meshrouterDictation } from "../../native/meshrouterDictation";
import type { DictationOutcome, DictationState } from "../../native/meshrouterDictation.types";

/** The key, tone and checklist marks, as the module has them. Null until first read. */
export const dictationStateAtom = Atom.make<DictationState | null>((get) => {
  // Only the latest read lands, so a slow earlier one cannot bring back an old state.
  let latest = 0;
  const refresh = () => {
    const read = ++latest;
    void meshrouterDictation.getState().then(
      (state) => {
        if (read === latest) get.setSelf(state);
      },
      () => {},
    );
  };
  const changes = meshrouterDictation.addListener("onChange", refresh);
  get.addFinalizer(() => changes.remove());
  const downloads = meshrouterDictation.addListener("onPhoneModel", (progress) => {
    const shown = Option.getOrNull(get.self<DictationState | null>());
    if (shown?.phone && (progress.state === "downloading" || progress.state === "waiting"))
      get.setSelf({ ...shown, phone: { ...shown.phone, ...progress } });
    else refresh();
  });
  get.addFinalizer(() => downloads.remove());
  // A locked Keychain and a renewed signing send no change.
  get.addFinalizer(subscribeAppActive(refresh));
  refresh();
  return null;
}).pipe(Atom.keepAlive);

/** How the app's last own dictation went, for the try-it box. */
export const lastDictationAtom = Atom.make<DictationOutcome | null>(null).pipe(Atom.keepAlive);
