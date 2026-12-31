import { OLD_FRAME_KEY, OLD_FRAME_METHOD } from "@meshrouter/contracts/legacyNames";

export const HOST_CONTEXT_CHANGED_METHOD = "ui/notifications/host-context-changed";
export const OPEN_LINK_METHOD = "ui/open-link";
export const SIZE_CHANGED_METHOD = "ui/notifications/size-changed";
// Custom bridge forwards app shortcuts because focused frames otherwise capture them.
export const SHORTCUTS_METHOD = `${OLD_FRAME_METHOD}notifications/shortcuts` as const;
export const KEY_DOWN_METHOD = `${OLD_FRAME_METHOD}notifications/keydown` as const;
export const OPEN_IMAGE_METHOD = `${OLD_FRAME_METHOD}notifications/open-image` as const;

export const THEME_FRAGMENT_KEY = `${OLD_FRAME_KEY}theme` as const;

export const CONTAIN_SCROLL_FRAGMENT_KEY = `${OLD_FRAME_KEY}contain-scroll` as const;

export const INERT_LINKS_FRAGMENT_KEY = `${OLD_FRAME_KEY}inert-links` as const;

export const FILE_PREVIEW_SCROLL_METHOD =
  `${OLD_FRAME_METHOD}notifications/file-preview-scroll` as const;
export const FILE_PREVIEW_RESTORE_SCROLL_METHOD =
  `${OLD_FRAME_METHOD}file-preview/restore-scroll` as const;
export const FILE_PREVIEW_SCROLL_RESTORED_METHOD =
  `${OLD_FRAME_METHOD}notifications/file-preview-scroll-restored` as const;
export const SELECTION_METHOD = `${OLD_FRAME_METHOD}notifications/selection` as const;
