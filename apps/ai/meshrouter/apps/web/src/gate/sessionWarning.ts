import { getMessages, msg } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { getClientSettings } from "../hooks/useSettings";
import { formatShortTimestamp } from "../timestampFormat";
import { checkedSession, readSessionEnd, warnBeforeSessionEnd } from "./session";

/** Unsent text is cleared when the session ends, so say when that is. */
export async function startSessionWarning(): Promise<void> {
  const endsAt = checkedSession()?.endsAt ?? (await readSessionEnd());
  if (endsAt === null) return;
  warnBeforeSessionEnd(endsAt, readSessionEnd, (end) => {
    let withdrawn = false;
    let toastId: ReturnType<typeof toastManager.add> | undefined;
    void getMessages().then((m) => {
      if (withdrawn) return;
      const time = formatShortTimestamp(end, getClientSettings().timestampFormat);
      toastId = toastManager.add({
        type: "warning",
        title: m(msg`You will be signed out at ${{ time }}`),
        description: m(
          msg("Send or copy unsent text before then. It is cleared when you sign out."),
        ),
        timeout: 0,
      });
    });
    return () => {
      withdrawn = true;
      if (toastId !== undefined) toastManager.close(toastId);
    };
  });
}
