import { requireOptionalNativeModule } from "expo";

import { createFakeMeshRouterDictation } from "./meshrouterDictation.fake";
import type { MeshRouterDictation } from "./meshrouterDictation.types";
import { DICTATION_MODULE } from "./meshrouterDictationNames";

const native = requireOptionalNativeModule<MeshRouterDictation>(DICTATION_MODULE);

/** Off on Android, where nothing may offer the Dictation tab. */
export const hasMeshRouterDictation = native !== null;
export const meshrouterDictation = native ?? createFakeMeshRouterDictation();
