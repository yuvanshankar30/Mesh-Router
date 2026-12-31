import * as Schema from "effect/Schema";
import { readLocalStorageValue, useLocalStorage } from "./useLocalStorage";
import { OLD_KEY } from "@meshrouter/contracts/legacyNames";

const RESIZE_IMAGE_ATTACHMENTS_KEY = `${OLD_KEY}.resizeImageAttachments` as const;
export const DEFAULT_RESIZE_IMAGE_ATTACHMENTS = true;

export function readResizeImageAttachments(): boolean {
  return readLocalStorageValue(
    RESIZE_IMAGE_ATTACHMENTS_KEY,
    DEFAULT_RESIZE_IMAGE_ATTACHMENTS,
    Schema.Boolean,
  );
}

export function useResizeImageAttachments() {
  return useLocalStorage(
    RESIZE_IMAGE_ATTACHMENTS_KEY,
    DEFAULT_RESIZE_IMAGE_ATTACHMENTS,
    Schema.Boolean,
  );
}
