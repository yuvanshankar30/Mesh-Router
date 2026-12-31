import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { PluginOption } from "@meshrouter/contracts/plugins";
import type { ProviderInstanceId } from "@meshrouter/contracts/providerInstance";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { pluginsEnvironment } from "../../state/plugins";
import { useEnvironmentQuery } from "../../state/query";
import { SecretInput } from "../settings/SecretInput";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { usePluginChange, useSlow } from "./usePluginChange";

/** The choice that leaves a yes/no or a list value as the computer has it. */
const KEEP = "";

/**
 * The values a plugin asks for. The computer never sends one back: a field starts empty, and only
 * what the person enters is sent.
 */
export function PluginOptionsDialog({
  environmentId,
  environmentLabel,
  targetId,
  pluginId,
  name,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly targetId: ProviderInstanceId;
  readonly pluginId: string;
  readonly name: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const formId = useId();
  const query = useEnvironmentQuery(
    pluginsEnvironment.options({ environmentId, input: { targetId, pluginId } }),
  );
  const change = usePluginChange(environmentId);
  const [entered, setEntered] = useState<Readonly<Record<string, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const options = query.data?.options ?? null;
  const slow = useSlow(options === null && query.isPending);
  const values = (options ?? []).flatMap((option) => {
    const value = entered[option.name];
    return value === undefined || value === KEEP ? [] : [{ name: option.name, value }];
  });
  const notNumber = (option: PluginOption) =>
    option.type === "number" &&
    (entered[option.name] ?? "") !== "" &&
    !Number.isFinite(Number(entered[option.name]));
  const busy = change.isBusy(pluginId);

  const save = async () => {
    setFailure(null);
    if (busy || values.length === 0 || (options ?? []).some(notNumber)) return;
    const outcome = await change.run(pluginId, {
      type: "configure",
      targetId,
      pluginId,
      values,
    });
    if (!outcome.ok) {
      setFailure(`${outcome.title} ${outcome.message}`);
      return;
    }
    const refused = outcome.result.results.find((result) => !result.ok);
    if (refused) {
      setFailure(refused.message ?? gt`That didn't work.`);
      return;
    }
    toastManager.add({ type: "success", title: gt`Settings of ${{ name }} are saved.` });
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{gt`Settings of ${{ name }}`}</DialogTitle>
          <DialogDescription>
            {gt`Saved on ${{ computer: environmentLabel }}. A saved value is never shown again.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {options === null ? (
            query.error ? (
              <div className="grid gap-2">
                <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
                  {query.error}
                </p>
                <Button size="sm" variant="outline" className="w-fit" onClick={query.refresh}>
                  <T>Try again</T>
                </Button>
              </div>
            ) : (
              <div className="min-h-24">
                {slow ? <div className="h-9 w-full rounded-sm bg-muted" /> : null}
              </div>
            )
          ) : options.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <T>It asks for nothing.</T>
            </p>
          ) : (
            <form
              id={formId}
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              {options.map((option) => (
                <OptionField
                  key={option.name}
                  option={option}
                  value={entered[option.name] ?? KEEP}
                  problem={notNumber(option) ? gt`Enter a number.` : undefined}
                  onChange={(value) =>
                    setEntered((current) => ({ ...current, [option.name]: value }))
                  }
                />
              ))}
            </form>
          )}
          {failure ? (
            <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
              {failure}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId} disabled={busy || values.length === 0}>
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function OptionField({
  option,
  value,
  problem,
  onChange,
}: {
  readonly option: PluginOption;
  readonly value: string;
  readonly problem: string | undefined;
  readonly onChange: (value: string) => void;
}) {
  const gt = useGT();
  const id = useId();
  const title = option.title || option.name;
  const choices =
    option.type === "boolean"
      ? [
          { value: "true", label: gt`Yes` },
          { value: "false", label: gt`No` },
        ]
      : option.choices?.map((choice) => ({ value: choice, label: choice }));
  const keep = option.saved ? gt`Keep as saved` : gt`Not set`;
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-sm font-medium wrap-anywhere">
        {title}
        {option.required ? (
          <span className="ms-2 text-xs font-normal text-muted-foreground">
            <T>Required</T>
          </span>
        ) : null}
      </label>
      {choices ? (
        <Select value={value} onValueChange={(next) => onChange(next ?? KEEP)}>
          <SelectTrigger id={id}>
            <SelectValue>
              {choices.find((choice) => choice.value === value)?.label ?? keep}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value={KEEP}>{keep}</SelectItem>
            {choices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : option.secret ? (
        <SecretInput
          id={id}
          font="mono"
          configured={option.saved === true}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input
          id={id}
          font="mono"
          inputMode={option.type === "number" ? "decimal" : undefined}
          value={value}
          placeholder={option.saved ? gt`Saved, type to replace` : gt`Not set`}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {option.description ? (
        <p dir="auto" className="text-xs text-muted-foreground wrap-anywhere">
          {option.description}
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
