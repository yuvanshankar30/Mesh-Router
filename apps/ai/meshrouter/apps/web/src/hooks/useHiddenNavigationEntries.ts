import { OPTIONAL_NAVIGATION_ENTRIES } from "@meshrouter/client-runtime/navigation-entries";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "./useLocalStorage";
import { OLD_KEY } from "@meshrouter/contracts/legacyNames";

const HiddenNavigationEntries = Schema.Array(Schema.Literals(OPTIONAL_NAVIGATION_ENTRIES));
const DEFAULT_HIDDEN_ENTRIES: typeof HiddenNavigationEntries.Type = [];

export function useHiddenNavigationEntries() {
  return useLocalStorage(
    `${OLD_KEY}.hiddenNavigationEntries`,
    DEFAULT_HIDDEN_ENTRIES,
    HiddenNavigationEntries,
  );
}
