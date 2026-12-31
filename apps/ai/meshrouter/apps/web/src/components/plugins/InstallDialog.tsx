import type { PluginContents, PluginDetail, PluginsChangeResult } from "@t3tools/contracts/plugins";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogAction,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { PluginContentsList } from "./PluginContentsList";
import { useSlow, type usePluginChange } from "./usePluginChange";

/** An account the plugin can still be installed into. */
export interface InstallAccount {
  readonly targetId: ProviderInstanceId;
  readonly name: string;
  /** Installing adds this marketplace to the account first. */
  readonly addsMarketplace?: string | undefined;
}

type Connect = PluginsChangeResult["connect"];

/**
 * The question before every install: where the code comes from, everything in it that runs or
 * connects, and which accounts get it.
 */
export function InstallDialog({
  environmentLabel,
  detail,
  contents,
  reading,
  readError,
  reloading,
  accounts,
  change,
  onReload,
  onSetup,
  onClose,
}: {
  readonly environmentLabel: string;
  readonly detail: PluginDetail;
  readonly contents: PluginContents | null;
  /** The files are still being read, so there is nothing to agree to yet. */
  readonly reading: boolean;
  readonly readError: string | null;
  readonly reloading: boolean;
  readonly accounts: ReadonlyArray<InstallAccount>;
  readonly change: ReturnType<typeof usePluginChange>;
  readonly onReload: () => void;
  readonly onSetup: (targetId: ProviderInstanceId, pluginId: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { item } = detail;
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [failed, setFailed] = useState<ReadonlyArray<{
    readonly targetId: ProviderInstanceId;
    readonly message: string;
  }> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    readonly connect: Connect;
    readonly setup: { readonly targetId: ProviderInstanceId; readonly pluginId: string } | null;
  } | null>(null);
  const slow = useSlow(reading);

  const chosen = picked ?? new Set(accounts.slice(0, 1).map((account) => account.targetId));
  const targets = failed
    ? failed.map((entry) => entry.targetId)
    : accounts.filter((account) => chosen.has(account.targetId)).map((account) => account.targetId);
  const busy = change.isBusy(item.id);
  const unreadable = !reading && (readError !== null || contents === null || !contents.complete);
  const source = item.repository ?? detail.links.source ?? item.marketplace ?? item.name;
  const commit = (detail.commit ?? contents?.commit)?.slice(0, 7);
  const publisher = item.publisher;
  const marketplaces = [
    ...new Set(
      accounts
        .filter((account) => targets.includes(account.targetId))
        .flatMap((account) => account.addsMarketplace ?? []),
    ),
  ];
  const nameOf = (targetId: ProviderInstanceId) =>
    accounts.find((account) => account.targetId === targetId)?.name ?? targetId;

  const install = async () => {
    setNotice(null);
    setError(null);
    const outcome = await change.run(item.id, {
      type: "install",
      id: item.id,
      targets,
      ...(detail.commit === undefined ? {} : { commit: detail.commit }),
    });
    if (!outcome.ok) {
      if (outcome.reason === "changed") {
        setNotice(gt`It changed while you were looking. Here is the new version.`);
        onReload();
      } else {
        setError(`${outcome.title} ${outcome.message}`);
      }
      return;
    }
    const { results, connect } = outcome.result;
    const bad = results.flatMap((result) =>
      result.ok || result.targetId === undefined
        ? []
        : [{ targetId: result.targetId, message: result.message ?? outcome.result.name ?? "" }],
    );
    if (bad.length > 0) {
      setFailed(bad);
      return;
    }
    const asks = results.find(
      (result) => result.needsSetup && result.targetId !== undefined && result.pluginId,
    );
    const setup = asks ? { targetId: asks.targetId!, pluginId: asks.pluginId! } : null;
    toastManager.add({
      type: "success",
      title: gt`${{ name: item.name }} is installed. New chats get it.`,
    });
    if (connect.length > 0) {
      setDone({ connect, setup });
      return;
    }
    onClose();
    if (setup) onSetup(setup.targetId, setup.pluginId);
  };

  const finish = () => {
    onClose();
    if (done?.setup) onSetup(done.setup.targetId, done.setup.pluginId);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {done ? gt`${{ name: item.name }} is installed` : gt`Install ${{ name: item.name }}?`}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {done ? (
            <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
              {done.connect.map((service) => (
                <li key={service.name} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 wrap-anywhere">
                    {gt`Connect ${{ service: service.name }} to Codex first`}
                  </span>
                  {service.url?.startsWith("https://") ? (
                    <a
                      className="underline underline-offset-2"
                      href={service.url}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      {gt`Open its page`}
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <>
              {notice ? (
                <p role="alert" className="text-sm font-medium">
                  {notice}
                </p>
              ) : null}
              <p className="text-sm text-muted-foreground wrap-anywhere">
                {publisher === undefined
                  ? commit === undefined
                    ? gt`From ${{ source }}. Its publisher gives no name.`
                    : gt`From ${{ source }} at ${{ commit }}. Its publisher gives no name.`
                  : commit === undefined
                    ? gt`From ${{ source }}, by ${{ publisher }}.`
                    : gt`From ${{ source }} at ${{ commit }}, by ${{ publisher }}.`}
              </p>
              {reading ? (
                <p className="min-h-5 text-sm text-muted-foreground" aria-live="polite">
                  {slow ? gt`Reading its files…` : null}
                </p>
              ) : (
                <>
                  {unreadable ? (
                    <p className="text-sm font-medium wrap-anywhere">
                      {gt`MeshRouter couldn't see what is inside: ${{ reason: readError ?? gt`Some of its files could not be read.` }}`}
                    </p>
                  ) : null}
                  {contents ? <PluginContentsList contents={contents} consent /> : null}
                </>
              )}
              <p className="rounded-md border p-3 text-sm wrap-anywhere">
                {publisher === undefined
                  ? gt`This is someone else's code. It runs on ${{ computer: environmentLabel }} with your rights. MeshRouter has not checked it.`
                  : gt`This is ${{ publisher }}'s code. It runs on ${{ computer: environmentLabel }} with your rights. MeshRouter has not checked it.`}
              </p>
              {failed === null && accounts.length > 1 ? (
                <fieldset className="grid gap-2">
                  <legend className="mb-1.5 text-sm font-medium">
                    <T>Install for</T>
                  </legend>
                  {accounts.map((account) => (
                    <label
                      key={account.targetId}
                      className="flex min-h-6 items-center gap-2 text-sm"
                    >
                      <Checkbox
                        checked={chosen.has(account.targetId)}
                        onCheckedChange={(checked) => {
                          const next = new Set(chosen);
                          if (checked) next.add(account.targetId);
                          else next.delete(account.targetId);
                          setPicked(next);
                        }}
                      />
                      <span dir="auto" className="min-w-0 wrap-anywhere">
                        {account.name}
                      </span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
              {marketplaces.map((marketplace) => (
                <p key={marketplace} className="text-sm text-muted-foreground wrap-anywhere">
                  {gt`Also adds the marketplace ${{ marketplace }}.`}
                </p>
              ))}
              {failed ? (
                <ul role="alert" className="m-0 grid list-none gap-1 p-0 text-sm">
                  {failed.map((entry) => (
                    <li key={entry.targetId} className="text-destructive-foreground wrap-anywhere">
                      {gt`${{ account: nameOf(entry.targetId) }}: ${{ message: entry.message }}`}
                    </li>
                  ))}
                </ul>
              ) : null}
              {error ? (
                <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
                  {error}
                </p>
              ) : null}
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          {done ? (
            <DialogAction onClick={finish}>
              <T>Done</T>
            </DialogAction>
          ) : (
            <>
              <DialogAction variant="outline" onClick={onClose}>
                <T>Cancel</T>
              </DialogAction>
              <Button
                disabled={reading || reloading || busy || targets.length === 0}
                onClick={() => void install()}
              >
                {busy ? gt`Installing…` : unreadable ? gt`Install anyway` : gt`Install`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
