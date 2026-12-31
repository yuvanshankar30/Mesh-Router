import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { OLD_KEY } from "@meshrouter/contracts/legacyNames";

const HIDE_TEST_FILES_STORAGE_KEY = `${OLD_KEY}.diffHideTestFiles` as const;

export function useHideTestFiles() {
  return useLocalStorage(HIDE_TEST_FILES_STORAGE_KEY, false, Schema.Boolean);
}
