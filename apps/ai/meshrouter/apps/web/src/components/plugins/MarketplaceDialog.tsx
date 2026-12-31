import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { PluginMarketplace, PluginTarget } from "@meshrouter/contracts/plugins";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { part, plural, T, useGT } from "gt-react";
import { useEffect, useId, useRef, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { pluginsFrom } from "./installedItems";
import { toastFailure, useInstalled, usePluginChange } from "./usePluginChange";

/**
 * Adds a plugin marketplace, and updates or removes the ones already added. Adding only brings the
 * marketplace's list: nothing is installed.
 */
export function MarketplaceDialog({
  environmentId,
  environmentLabel,
  onAdded,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  /** The person waited for it, so show its list. */
  readonly onAdded: (name: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const formId = useId();
  const installed = useInstalled(environmentId, true, { poll: true });
  const change = usePluginChange(environmentId);
  const [source, setSource] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Adding can take minutes. Closing the dialog leaves it running, and must not move the page.
  const open = useRef(true);
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- a ref that says the dialog is mounted
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const ready: ReadonlyArray<PluginTarget> =
    installed.data?.targets.filter((target) => target.state === "ready") ?? [];
  const chosen = picked ?? new Set(ready.slice(0, 1).map((target) => target.id));
  const targets = ready.filter((target) => chosen.has(target.id)).map((target) => target.id);
  const trimmed = source.trim();
  const adding = change.isBusy("marketplace.add");
  const marketplaces = installed.data?.marketplaces ?? [];
  const accountNames = (ids: ReadonlyArray<ProviderInstanceId>) =>
    ids
      .map((id) => installed.data?.targets.find((target) => target.id === id)?.name ?? id)
      .join(", ");

  const add = async () => {
    setFailure(null);
    if (adding || trimmed === "" || targets.length === 0) return;
    const outcome = await change.run("marketplace.add", {
      type: "marketplace.add",
      source: trimmed,
      targets,
    });
    const refused = outcome.ok ? outcome.result.results.filter((result) => !result.ok) : [];
    const message = !outcome.ok
      ? `${outcome.title} ${outcome.message}`
      : refused.map((result) => result.message ?? "").join(" ");
    if (!outcome.ok || refused.length > 0) {
      if (open.current) setFailure(message);
      else toastFailure(gt`The marketplace was not added`, message);
      return;
    }
    const name = outcome.result.name ?? trimmed;
    toastManager.add({ type: "success", title: gt`Added ${{ name }}.` });
    if (!open.current) return;
    onClose();
    onAdded(name);
  };

  const remove = async (marketplace: PluginMarketplace) => {
    const { name } = marketplace;
    const count = pluginsFrom(installed.data?.plugins ?? [], name);
    const question =
      count === 0
        ? gt`Remove ${{ name }}?`
        : gt`${plural(
            { count },
            {
              one: part`Remove ${{ name }}? This also removes the ${{ count }} plugin you installed from it, with its saved settings and keys.`,
              other: part`Remove ${{ name }}? This also removes the ${{ count }} plugins you installed from it, with their saved settings and keys.`,
            },
          )}`;
    if (!(await requestConfirmDialog(question, { variant: "destructive" }))) return;
    await change.apply(name, {
      type: "marketplace.remove",
      name,
      targets: marketplace.targets,
    });
  };

  const running = installed.data?.running ?? [];
  const isBusy = (name: string) =>
    change.isBusy(name) || running.some((entry) => entry.subject === name);

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`Plugin marketplace`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void add();
            }}
          >
            <div className="grid gap-1.5">
              <label className="grid gap-1.5 text-sm font-medium">
                <T>Marketplace</T>
                <Input
                  font="mono"
                  value={source}
                  maxLength={2048}
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="off"
                  onChange={(event) => setSource(event.target.value)}
                />
              </label>
              <p className="text-xs text-muted-foreground">
                {gt`owner/name, a git address or a folder on ${{ computer: environmentLabel }}`}
              </p>
            </div>
            {ready.length > 1 ? (
              <fieldset className="grid gap-2">
                <legend className="mb-1.5 text-sm font-medium">
                  <T>Add for</T>
                </legend>
                {ready.map((target) => (
                  <label key={target.id} className="flex min-h-6 items-center gap-2 text-sm">
                    <Checkbox
                      checked={chosen.has(target.id)}
                      onCheckedChange={(checked) => {
                        const next = new Set(chosen);
                        if (checked) next.add(target.id);
                        else next.delete(target.id);
                        setPicked(next);
                      }}
                    />
                    <span dir="auto">{target.name}</span>
                  </label>
                ))}
              </fieldset>
            ) : null}
            <p className="text-sm text-muted-foreground">
              <T>This only adds its list. Nothing is installed.</T>
            </p>
            {installed.data && ready.length === 0 ? (
              <p className="text-sm">
                {gt`Install or update Claude Code or Codex on ${{ computer: environmentLabel }} first.`}
              </p>
            ) : null}
            {failure ? (
              <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
                {failure}
              </p>
            ) : null}
          </form>
          {marketplaces.length > 0 ? (
            <section aria-label={gt`Added marketplaces`} className="min-w-0">
              <h3 className="mb-1 text-xs font-semibold text-muted-foreground">
                <T>Added marketplaces</T>
              </h3>
              <ul className="m-0 list-none divide-y divide-border/60 p-0">
                {marketplaces.map((marketplace) => (
                  <li key={marketplace.name} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="min-w-32 flex-1">
                      <span dir="auto" className="block truncate text-sm font-medium">
                        {marketplace.name}
                      </span>
                      <span dir="ltr" className="block truncate text-xs text-muted-foreground">
                        {marketplace.source}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {isBusy(marketplace.name)
                          ? gt`Working…`
                          : accountNames(marketplace.targets)}
                      </span>
                    </span>
                    {marketplace.local ? null : (
                      <Button
                        size="compact"
                        variant="outline"
                        disabled={isBusy(marketplace.name)}
                        aria-label={gt`Update ${{ name: marketplace.name }}`}
                        onClick={() =>
                          void change.apply(marketplace.name, {
                            type: "marketplace.update",
                            name: marketplace.name,
                            targets: marketplace.targets,
                          })
                        }
                      >
                        <T>Update</T>
                      </Button>
                    )}
                    {marketplace.canRemove ? (
                      <Button
                        size="compact"
                        variant="ghost-destructive"
                        disabled={isBusy(marketplace.name)}
                        aria-label={gt`Remove ${{ name: marketplace.name }}`}
                        onClick={() => void remove(marketplace)}
                      >
                        <T>Remove</T>
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <T>Close</T>
          </Button>
          <Button type="submit" form={formId} disabled={adding || !trimmed || !targets.length}>
            {adding ? gt`Adding…` : gt`Add`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
