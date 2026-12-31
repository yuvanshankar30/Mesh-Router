import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { SettingsGroup } from "../components/settings/SettingsGroup";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Spinner } from "../components/ui/spinner";
import { requestConfirmDialog } from "../confirmDialog";
import { useNowMinute } from "../hooks/useNowMinute";
import { useFormattingLocale } from "../i18n/I18nProvider";
import { type Device, type DeviceList, readDevices, removeDevice } from "./devices";

function DeviceRow({
  device,
  removing,
  onRemove,
}: {
  device: Device;
  /** The id being removed. One removal at a time. */
  removing: string | null;
  onRemove: (name: string) => void;
}) {
  const gt = useGT();
  const nameId = useId();
  const locale = useFormattingLocale();
  const today = new Date(`${useNowMinute()}Z`).toDateString();
  const name = device.name || gt`Web browser or older app`;
  const day = (at: string | number) =>
    new Date(at).toLocaleDateString(locale, { day: "numeric", month: "short" });
  const connected = day(device.createdAt);
  const usedToday = new Date(device.seenAt).toDateString() === today;
  return (
    <div className="flex items-center gap-3 px-3.5 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span id={nameId} className="text-sm font-medium break-words">
          {device.current ? gt`This browser` : name}
        </span>
        <span className="text-xs text-muted-foreground">
          {usedToday
            ? gt`Connected ${{ connected }}. Last used today.`
            : gt`Connected ${{ connected }}. Last used ${{ used: day(device.seenAt) }}.`}
        </span>
        {device.watch ? (
          <span className="text-xs text-muted-foreground">
            <T>With Apple Watch.</T>
          </span>
        ) : null}
      </div>
      {device.current ? null : (
        <Button
          size="sm"
          variant="outline"
          aria-describedby={nameId}
          disabled={removing !== null}
          onClick={() => onRemove(name)}
        >
          {removing === device.id ? <Spinner aria-hidden /> : null}
          <T>Remove</T>
        </Button>
      )}
    </div>
  );
}

/** Mounted each time the window opens, so it asks the gate afresh. */
function Devices() {
  const gt = useGT();
  /** The last list the gate gave. A failed read keeps it on screen. */
  const [list, setList] = useState<Exclude<DeviceList, { state: "unreachable" }> | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [removeFailed, setRemoveFailed] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const asked = useRef(0);
  const newest = useRef<Promise<boolean>>(null);

  /** Only the newest read counts: a late, older one could bring back a removed device. */
  const load = () => {
    const turn = ++asked.current;
    const read: Promise<boolean> = readDevices().then((answer) => {
      if (turn !== asked.current) return newest.current ?? false;
      setReadFailed(answer.state === "unreachable");
      if (answer.state !== "unreachable") setList(answer);
      return answer.state === "ok";
    });
    newest.current = read;
    return read;
  };
  /** A good list the person came back to, or asked for, ends the old error. */
  const reload = () =>
    void load().then((ok) => {
      if (ok) setRemoveFailed(false);
    });

  const onShown = useEffectEvent(reload);

  // Asks on opening, and on the way back from the tab that connects a device.
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- follows the window's focus and the gate
  useEffect(() => {
    const show = () => onShown();
    show();
    window.addEventListener("focus", show);
    return () => {
      asked.current++;
      window.removeEventListener("focus", show);
    };
  }, []);

  const remove = async (id: string, name: string) => {
    const confirmed = await requestConfirmDialog(
      gt`Remove ${{ name }}? It is signed out now, and so is its Apple Watch.`,
      { variant: "destructive" },
    );
    if (!confirmed) return;
    setRemoveFailed(false);
    setRemoving(id);
    const removed = await removeDevice(id);
    await load();
    setRemoving(null);
    setRemoveFailed(!removed);
    // Its button is gone, and focus must not fall behind this window.
    if (removed) listRef.current?.focus();
  };
  const failed = removeFailed || readFailed;

  return (
    <div className="flex flex-col gap-3">
      {list === null && !failed ? <Spinner className="mx-auto" /> : null}
      {list?.state === "websiteOnly" ? (
        <p className="text-sm">
          <T>See and remove devices on your website, in a browser.</T>
        </p>
      ) : null}
      {failed ? (
        <div className="flex items-center justify-between gap-3">
          <p role="alert" className="text-sm text-destructive">
            <T>Couldn't reach MeshRouter. Try again.</T>
          </p>
          <Button size="sm" variant="outline" onClick={reload}>
            <T>Try again</T>
          </Button>
        </div>
      ) : null}
      {list?.state === "ok" ? (
        <>
          <SettingsGroup ref={listRef} tabIndex={-1} className="outline-none">
            {list.devices.map((device) => (
              <DeviceRow
                key={device.id}
                device={device}
                removing={removing}
                onRemove={(name) => void remove(device.id, name)}
              />
            ))}
          </SettingsGroup>
          <p className="text-xs text-muted-foreground">
            <T>Lost or stolen? Choose Sign out everywhere, then follow the guide.</T>
          </p>
        </>
      ) : null}
    </div>
  );
}

export function DevicesDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Devices</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <Devices />
        </DialogPanel>
        <DialogFooter>
          {/* The gate's own page, outside this app: it alone may run Google's sign-in. */}
          <Button render={<a href="/signin/connect" target="_blank" rel="noreferrer noopener" />}>
            <T>Connect a device</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
