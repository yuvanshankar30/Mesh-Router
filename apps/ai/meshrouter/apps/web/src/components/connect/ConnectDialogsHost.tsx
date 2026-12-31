import { useEffect, useState } from "react";

import { isGateApp } from "../../env";
import { AddComputerDialog } from "./AddComputerDialog";
import { COMPUTERS_EVENT, CONNECT_PHONE_EVENT } from "./connectEvents";
import { ConnectPhoneDialog } from "./ConnectPhoneDialog";

/**
 * Mounted beside the app, not in the sidebar: a narrow window's sidebar is not there while closed,
 * and the Mac app's menu must still open these. The website has its own Devices window instead.
 */
export function ConnectDialogsHost() {
  const [open, setOpen] = useState<"phone" | "computers" | null>(null);

  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- window events from the menu and the Mac app
  useEffect(() => {
    if (isGateApp()) return;
    const phone = () => setOpen("phone");
    const computers = () => setOpen("computers");
    window.addEventListener(CONNECT_PHONE_EVENT, phone);
    window.addEventListener(COMPUTERS_EVENT, computers);
    return () => {
      window.removeEventListener(CONNECT_PHONE_EVENT, phone);
      window.removeEventListener(COMPUTERS_EVENT, computers);
    };
  }, []);

  const close = (next: boolean) => {
    if (!next) setOpen(null);
  };
  return (
    <>
      <ConnectPhoneDialog open={open === "phone"} onOpenChange={close} />
      <AddComputerDialog open={open === "computers"} onOpenChange={close} />
    </>
  );
}
