import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { PluginsSkillCheck } from "@meshrouter/contracts/plugins";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { pluginsEnvironment } from "../../state/plugins";
import { formatEnvironmentQueryError } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { useInstalled, usePluginChange } from "./usePluginChange";

/** Copies a skill from a folder on the computer to the folders its agents read. */
export function SkillDialog({
  environmentId,
  environmentLabel,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const formId = useId();
  const installed = useInstalled(environmentId, true);
  const check = useAtomCommand(pluginsEnvironment.skillCheck, { reportFailure: false });
  const change = usePluginChange(environmentId);
  const [path, setPath] = useState("");
  const [checked, setChecked] = useState<{
    readonly path: string;
    readonly skill: PluginsSkillCheck;
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const [unpicked, setUnpicked] = useState<ReadonlySet<string>>(new Set());
  const [failure, setFailure] = useState<string | null>(null);

  const trimmed = path.trim();
  // A result belongs to the folder it was read from, not to what was typed since.
  const skill = checked?.path === trimmed ? checked.skill : null;
  const places = installed.data?.skillPlaces ?? [];
  const chosen = skill
    ? places.filter((place) => !skill.taken.includes(place.id) && !unpicked.has(place.id))
    : [];
  const adding = change.isBusy("skill.add");

  const look = async () => {
    setFailure(null);
    if (checking || trimmed === "") return;
    setChecking(true);
    const result = await check({ environmentId, input: { path: trimmed } });
    setChecking(false);
    if (result._tag === "Failure") {
      setChecked(null);
      setFailure(formatEnvironmentQueryError(result.cause, m));
    } else {
      setChecked({ path: trimmed, skill: result.value });
    }
  };

  const add = async () => {
    setFailure(null);
    if (adding || !skill || chosen.length === 0) return;
    const outcome = await change.run("skill.add", {
      type: "skill.add",
      path: trimmed,
      places: chosen.map((place) => place.id),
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
    toastManager.add({ type: "success", title: gt`Added ${{ name: skill.name }}.` });
    onClose();
  };

  const files = skill?.files ?? 0;
  const programs = skill?.programs.length ?? 0;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`Skill from a folder`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            className="grid min-w-0 gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void (skill ? add() : look());
            }}
          >
            <div className="flex min-w-0 items-end gap-2">
              <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-medium">
                <span>{gt`Folder on ${{ computer: environmentLabel }}`}</span>
                <Input
                  font="mono"
                  value={path}
                  maxLength={4096}
                  placeholder="~/skills/notes"
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="off"
                  onChange={(event) => setPath(event.target.value)}
                />
              </label>
              {/* Enter presses the form's first submit button: this one until the folder is read. */}
              <Button
                type={skill ? "button" : "submit"}
                variant="outline"
                disabled={checking || trimmed === ""}
                onClick={skill ? () => void look() : undefined}
              >
                <T>Check</T>
              </Button>
            </div>
            {skill ? (
              <>
                <div className="min-w-0 text-sm">
                  <p dir="auto" className="font-medium wrap-anywhere">
                    {skill.name}
                  </p>
                  <p dir="auto" className="text-muted-foreground wrap-anywhere">
                    {skill.description}
                  </p>
                  <p className="mt-1 text-muted-foreground wrap-anywhere">
                    {gt`${plural(
                      { count: files },
                      {
                        one: part`${{ count: files }} file`,
                        other: part`${{ count: files }} files`,
                      },
                    )}`}
                    {programs > 0
                      ? `, ${gt`${plural(
                          { count: programs },
                          {
                            one: part`${{ count: programs }} script`,
                            other: part`${{ count: programs }} scripts`,
                          },
                        )}`}: ${skill.programs.join(", ")}`
                      : null}
                  </p>
                </div>
                {programs > 0 ? (
                  <p className="rounded-md border p-3 text-sm">
                    {gt`An agent may run these scripts on ${{ computer: environmentLabel }} with your rights. MeshRouter has not checked them.`}
                  </p>
                ) : null}
                <fieldset className="grid gap-2">
                  <legend className="mb-1.5 text-sm font-medium">
                    <T>Add for</T>
                  </legend>
                  {places.map((place) => {
                    const taken = skill.taken.includes(place.id);
                    return (
                      <label key={place.id} className="flex min-h-6 items-start gap-2 text-sm">
                        <Checkbox
                          className="mt-0.5"
                          disabled={taken}
                          checked={!taken && !unpicked.has(place.id)}
                          onCheckedChange={(on) => {
                            const next = new Set(unpicked);
                            if (on) next.delete(place.id);
                            else next.add(place.id);
                            setUnpicked(next);
                          }}
                        />
                        <span className="min-w-0">
                          <span dir="auto">{place.name}</span>
                          {taken ? (
                            <span className="ms-2 text-xs text-muted-foreground">
                              <T>already there</T>
                            </span>
                          ) : null}
                          <span
                            dir="ltr"
                            className="block text-xs text-muted-foreground wrap-anywhere"
                          >
                            {place.path}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </fieldset>
              </>
            ) : null}
            {failure ? (
              <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
                {failure}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId} disabled={adding || !skill || chosen.length === 0}>
            {adding ? gt`Adding…` : gt`Add`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
