import { OLD_CONTEXT_FRAGMENT, OLD_THREAD_LINK } from "@meshrouter/contracts/legacyNames";
import { requireNativeModule } from "expo";

/** The editor's clipboard, told the names that copied contexts and thread links have on every other device. */
export function composerClipboard() {
  const module = requireNativeModule<{
    /** iOS only. */
    setClipboardNames?: (fragmentAttribute: string, threadLink: string) => void;
    writeContextClipboard: (text: string, fragment: string) => Promise<void>;
    attachContextClipboard?: (
      text: string,
      fragment: string,
      expectedText?: string,
    ) => Promise<void>;
  }>("MeshComposerEditor");
  module.setClipboardNames?.(`data-${OLD_CONTEXT_FRAGMENT}`, OLD_THREAD_LINK);
  return module;
}
