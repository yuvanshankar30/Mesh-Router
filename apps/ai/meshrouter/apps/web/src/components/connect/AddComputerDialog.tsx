import { errorDisplayMessage } from "@meshrouter/client-runtime/errors";
import { squashAtomCommandFailure } from "@meshrouter/client-runtime/state/runtime";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { isLocalLoopbackHost } from "@meshrouter/shared/hostClassification";
import { T, useGT, useMessages } from "gt-react";
import { type FormEvent, useId, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { environmentCatalog } from "../../connection/catalog";
import { noComputerAnswered, usePairAskingFirst } from "../../connection/usePairAskingFirst";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsGroup } from "../settings/SettingsGroup";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";

/** Why this page cannot use a pairing link, or null to try it. */
export function pairingLinkProblem(
  link: string,
  pageProtocol: string,
): "loopback" | "insecure" | null {
  if (!URL.canParse(link)) return null;
  const url = new URL(link);
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  // Made by a computer that only answers itself: here it would reach this computer instead.
  if (isLocalLoopbackHost(url.hostname)) return "loopback";
  // A browser does not let an HTTPS page call a plain HTTP address.
  return pageProtocol === "https:" && url.protocol === "http:" ? "insecure" : null;
}

export function ComputersView({
  computers,
  primaryEnvironmentId,
  onAdd,
  onEnable,
  onRemove,
}: {
  /** The added computers, never this one. */
  computers: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly displayUrl: string | null;
    readonly entry: { readonly enabled: boolean };
  }>;
  primaryEnvironmentId: EnvironmentId | null;
  /** Null when the person said no to a question on the way. */
  onAdd: (
    pairingUrl: string,
  ) => Promise<
    { readonly environmentId: EnvironmentId } | { readonly error: string | null } | null
  >;
  /** Shows a computer's chats again after "Disconnect computer" hid them. */
  onEnable: (environmentId: EnvironmentId) => void;
  onRemove: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const inputId = useId();
  const [link, setLink] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const pairingUrl = link.trim();
    if (!pairingUrl || adding) return;
    const problem = pairingLinkProblem(pairingUrl, window.location.protocol);
    if (problem !== null) {
      setError(
        problem === "loopback"
          ? gt`That link only works on the computer that made it. There, choose Connect a phone and copy its link.`
          : gt`This page uses HTTPS, so it can't reach an http address. Use a Tailscale HTTPS link, or open MeshRouter on this computer at http://127.0.0.1.`,
      );
      return;
    }
    setError(null);
    setAdding(true);
    const result = await onAdd(pairingUrl);
    setAdding(false);
    if (result === null) return;
    if ("error" in result) {
      setError(result.error ?? gt`Couldn't add that computer. Check that it is on and reachable.`);
    } else if (result.environmentId === primaryEnvironmentId) {
      setError(gt`That link is for this computer.`);
    } else {
      setLink("");
    }
  };

  const remove = async (environmentId: EnvironmentId, name: string) => {
    const confirmed = await requestConfirmDialog(
      gt`Remove ${{ name }}? Its chats and unsent messages saved here are deleted. Nothing is deleted on that computer.`,
      { variant: "destructive" },
    );
    if (confirmed) onRemove(environmentId);
  };

  return (
    <div className="flex flex-col gap-5">
      <form className="flex flex-col gap-2" onSubmit={(event) => void add(event)}>
        <p className="text-sm text-muted-foreground">
          <T>On the other computer, open MeshRouter, choose Connect a phone, then Copy link.</T>{" "}
          <T>On a computer without a screen, run its link command.</T>
        </p>
        <label htmlFor={inputId} className="text-sm font-medium">
          <T>Pairing link</T>
        </label>
        <div className="flex gap-2">
          <Input
            id={inputId}
            value={link}
            onChange={(event) => setLink(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <Button type="submit" disabled={adding || !link.trim()}>
            {adding ? <Spinner aria-hidden /> : null}
            <T>Add a computer</T>
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </form>
      {computers.length > 0 ? (
        <SettingsGroup>
          {computers.map((computer) => (
            <div key={computer.environmentId} className="flex items-center gap-3 px-3.5 py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium break-words">{computer.label}</span>
                {computer.displayUrl ? (
                  <span className="text-xs text-muted-foreground break-all">
                    {computer.displayUrl}
                  </span>
                ) : null}
              </div>
              {computer.entry.enabled ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={gt`Turn on ${{ name: computer.label }}`}
                  onClick={() => onEnable(computer.environmentId)}
                >
                  <T>Turn on</T>
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => void remove(computer.environmentId, computer.label)}
              >
                <T>Remove</T>
              </Button>
            </div>
          ))}
        </SettingsGroup>
      ) : null}
    </div>
  );
}

/** Mounted each time the window opens, so a pasted link does not stay behind. */
function Computers() {
  const m = useMessages();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  // A failure is shown in the window and not logged, as it may quote the link, which signs in. The
  // exception below is an address nobody answered at, which holds no code.
  const connect = usePairAskingFirst({ reportFailure: false, reportDefect: false });
  const setEnabled = useAtomCommand(environmentCatalog.setEnabled);
  const forget = useAtomCommand(environmentCatalog.remove);
  return (
    <ComputersView
      computers={environments.filter(
        (environment) => environment.environmentId !== primaryEnvironmentId,
      )}
      primaryEnvironmentId={primaryEnvironmentId}
      onAdd={async (pairingUrl) => {
        const result = await connect({ pairingUrl });
        if (result === null) return null;
        if (result._tag === "Success") return { environmentId: result.value };
        const error = squashAtomCommandFailure(result);
        if (!noComputerAnswered(error)) return { error: errorDisplayMessage(error, m) };
        console.warn("Could not add a computer.", error);
        return { error: null };
      }}
      onEnable={(environmentId) => void setEnabled({ environmentId, enabled: true })}
      onRemove={(environmentId) => void forget(environmentId)}
    />
  );
}

export function AddComputerDialog({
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
            <T>Computers</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <Computers />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
