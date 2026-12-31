import type {
  InstalledPlugin,
  PluginContents,
  PluginDetail,
  PluginsChangeResult,
} from "@meshrouter/contracts/plugins";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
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
import { PluginContentsList } from "./PluginContentsList";
import type { PluginLook } from "./usePluginLook";
import {
  accountSubject,
  toastChanged,
  useSlow,
  type ChangeOutcome,
  type usePluginChange,
} from "./usePluginChange";

/** An account the plugin can still be installed into. */
export interface InstallAccount {
  readonly targetId: ProviderInstanceId;
  readonly name: string;
  /** Installing adds this marketplace to the account first. */
  readonly addsMarketplace?: string | undefined;
}

type Connect = PluginsChangeResult["connect"];

/** What an update replaces, when the question is about one. */
export interface PluginUpdate {
  readonly accounts: ReadonlyArray<InstalledPlugin>;
  readonly accountName: (id: ProviderInstanceId) => string;
  /** The files the first account has now. Null while they are read, or when they can't be. */
  readonly before: PluginContents | null;
  readonly reading: boolean;
}

/**
 * The question before every install and update: where the code comes from, everything in it that
 * runs or connects, and which accounts get it.
 */
export function InstallDialog({
  environmentLabel,
  name,
  detail,
  look,
  accounts,
  update,
  change,
  onSetup,
  onClose,
}: {
  readonly environmentLabel: string;
  readonly name: string;
  /** Null until the computer has said what it is. */
  readonly detail: PluginDetail | null;
  readonly look: PluginLook;
  /** Where it can be installed. Empty for an update, which names its own. */
  readonly accounts: ReadonlyArray<InstallAccount>;
  readonly update?: PluginUpdate | undefined;
  readonly change: ReturnType<typeof usePluginChange>;
  readonly onSetup: (targetId: ProviderInstanceId, pluginId: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [failed, setFailed] = useState<ReadonlyArray<{
    readonly targetId: ProviderInstanceId;
    readonly message: string;
  }> | null>(null);
  const [moved, setMoved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    readonly connect: Connect;
    readonly setup: { readonly targetId: ProviderInstanceId; readonly pluginId: string } | null;
  } | null>(null);
  const { contents } = look;
  // Without a fixed commit only files read just now are the ones that would come.
  const unfixed = detail?.commit === undefined;
  const reading = look.reading || (unfixed && look.pending) || update?.reading === true;
  const slow = useSlow(reading);

  const chosen = picked ?? new Set(accounts.slice(0, 1).map((account) => account.targetId));
  const targets = failed
    ? failed.map((entry) => entry.targetId)
    : update
      ? update.accounts.map((account) => account.targetId)
      : accounts
          .filter((account) => chosen.has(account.targetId))
          .map((account) => account.targetId);
  const busy = update
    ? update.accounts.some((account) => change.isBusy(accountSubject(account)))
    : detail !== null && change.isBusy(detail.item.id);
  const unreadable = !reading && !(look.known && contents?.complete === true);
  const digest = look.known ? contents?.digest : undefined;
  const item = detail?.item;
  const source = item?.repository ?? detail?.links.source ?? item?.marketplace ?? name;
  const commit = (detail?.commit ?? contents?.commit)?.slice(0, 7);
  const publisher = item?.publisher;
  const marketplaces = [
    ...new Set(
      accounts
        .filter((account) => targets.includes(account.targetId))
        .flatMap((account) => account.addsMarketplace ?? []),
    ),
  ];
  const nameOf = (targetId: ProviderInstanceId) =>
    update?.accountName(targetId) ??
    accounts.find((account) => account.targetId === targetId)?.name ??
    targetId;
  const from = update?.accounts[0]?.version;
  const to = update?.accounts[0]?.newVersion;

  const seen = digest === undefined ? {} : { seen: digest };
  const send = async (shown: PluginDetail): Promise<ChangeOutcome> => {
    if (!update) {
      return change.run(shown.item.id, {
        type: "install",
        id: shown.item.id,
        targets,
        ...(shown.commit === undefined ? {} : { commit: shown.commit }),
        ...seen,
      });
    }
    // An update names one account, so several are joined into one answer.
    const results: Array<PluginsChangeResult["results"][number]> = [];
    const connect: Array<Connect[number]> = [];
    for (const account of update.accounts) {
      const { targetId, pluginId } = account;
      if (!targets.includes(targetId)) continue;
      const one = await change.run(accountSubject(account), {
        type: "update",
        targetId,
        pluginId,
        ...seen,
      });
      if (!one.ok) {
        if (one.reason === "changed" || update.accounts.length === 1) return one;
        results.push({ targetId, ok: false, message: one.message });
        continue;
      }
      results.push(...one.result.results);
      connect.push(...one.result.connect);
    }
    return { ok: true, result: { results, connect } };
  };

  const install = async () => {
    if (detail === null) return;
    setMoved(false);
    setError(null);
    const outcome = await send(detail);
    if (!outcome.ok) {
      if (outcome.reason === "changed") {
        setMoved(true);
        look.refuse();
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
    toastChanged(results, {
      good: update
        ? gt`${{ name }} is updated. New chats get it.`
        : gt`${{ name }} is installed. New chats get it.`,
      warning: update ? gt`${{ name }} is updated` : gt`${{ name }} is installed`,
      also: (plugins) => gt`Also installed: ${{ plugins }}`,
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
            {done
              ? update
                ? gt`${{ name }} is updated`
                : gt`${{ name }} is installed`
              : update
                ? gt`Update ${{ name }}?`
                : gt`Install ${{ name }}?`}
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
              {moved ? (
                <p role="alert" className="text-sm font-medium">
                  {reading || unreadable
                    ? gt`It changed while you were looking.`
                    : gt`It changed while you were looking. Here is the new version.`}
                </p>
              ) : null}
              {update ? (
                <p className="text-sm wrap-anywhere">
                  {to === undefined
                    ? gt`No newer version is known. This looks for one.`
                    : from === undefined
                      ? gt`To version ${{ to }}.`
                      : gt`From version ${{ from }} to ${{ to }}.`}{" "}
                  {gt`For ${{ accounts: targets.map(nameOf).join(", ") }}.`}
                </p>
              ) : null}
              <p className="text-sm text-muted-foreground wrap-anywhere">
                {detail === null
                  ? null
                  : publisher === undefined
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
                      {gt`MeshRouter couldn't see what is inside: ${{ reason: look.error ?? gt`Some of its files could not be read.` }}`}
                      {unfixed && digest === undefined && detail !== null
                        ? ` ${gt`It names no fixed version, so newer files may come.`}`
                        : null}
                    </p>
                  ) : null}
                  {update && update.before === null ? (
                    <p className="text-sm text-muted-foreground">
                      {gt`MeshRouter couldn't compare it with the version you have.`}
                    </p>
                  ) : null}
                  {contents ? (
                    <PluginContentsList
                      contents={contents}
                      consent
                      before={update?.before ?? undefined}
                    />
                  ) : null}
                </>
              )}
              <p className="rounded-md border p-3 text-sm wrap-anywhere">
                {publisher === undefined
                  ? gt`This is someone else's code. It runs on ${{ computer: environmentLabel }} with your rights. MeshRouter has not checked it.`
                  : gt`This is ${{ publisher }}'s code. It runs on ${{ computer: environmentLabel }} with your rights. MeshRouter has not checked it.`}
              </p>
              {failed === null && !update && accounts.length > 1 ? (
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
                disabled={detail === null || reading || busy || targets.length === 0}
                onClick={() => void install()}
              >
                {update
                  ? busy
                    ? gt`Updating…`
                    : unreadable
                      ? gt`Update anyway`
                      : gt`Update`
                  : busy
                    ? gt`Installing…`
                    : unreadable
                      ? gt`Install anyway`
                      : gt`Install`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
