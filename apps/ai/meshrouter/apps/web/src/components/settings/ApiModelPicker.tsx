import { apiModelRows } from "@meshrouter/client-runtime/api-accounts";
import type { ApiProviderModel } from "@meshrouter/contracts/apiProvider";
import { useGT } from "gt-react";
import { useId, useState } from "react";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";

// Some services list thousands of models. Search reaches the ones past this.
const SHOWN_MODELS = 100;

/** Tick boxes over the found models. The first ticked one is the default. */
export function ApiModelPicker({
  found,
  chosen,
  onChange,
  problem,
  usesSmallestContext,
}: {
  readonly found: ReadonlyArray<ApiProviderModel>;
  readonly chosen: ReadonlyArray<ApiProviderModel>;
  readonly onChange: (chosen: ReadonlyArray<ApiProviderModel>) => void;
  readonly problem: string | null;
  readonly usesSmallestContext: boolean;
}) {
  const gt = useGT();
  const id = useId();
  const [query, setQuery] = useState("");
  const [manual, setManual] = useState("");

  const [kept, setKept] = useState(chosen);
  const chosenIds = new Set(chosen.map((model) => model.id));
  // Models typed by hand, or no longer listed, stay on top; ticking never moves or removes a row.
  const { kept: nextKept, all } = apiModelRows(kept, chosen, found);
  const change = (next: ReadonlyArray<ApiProviderModel>) => {
    setKept(nextKept);
    onChange(next);
  };
  const needle = query.trim().toLowerCase();
  const matches = needle
    ? all.filter((model) => `${model.id} ${model.name}`.toLowerCase().includes(needle))
    : all;
  const rows = matches.filter((model, index) => index < SHOWN_MODELS || chosenIds.has(model.id));

  const addManual = () => {
    const slug = manual.trim();
    if (!slug) return;
    if (!chosenIds.has(slug)) {
      change([...chosen, all.find((model) => model.id === slug) ?? { id: slug, name: slug }]);
    }
    setManual("");
    setQuery("");
  };

  return (
    <fieldset
      className="grid min-w-0 gap-2"
      aria-describedby={problem ? `${id}-problem` : undefined}
    >
      <legend className="mb-2 text-sm font-medium text-foreground">{gt`Models`}</legend>
      {usesSmallestContext ? (
        <p className="text-xs text-muted-foreground">
          {gt`Every model in this account runs with the smallest context size among the models you choose.`}
        </p>
      ) : null}
      {all.length > 8 ? (
        <Input
          size="sm"
          type="search"
          aria-label={gt`Search models`}
          placeholder={gt`Search models…`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
      ) : null}
      {rows.length > 0 ? (
        <ul className="max-h-56 divide-y divide-border/50 overflow-y-auto rounded-lg border border-border/60">
          {rows.map((model) => {
            const index = chosen.findIndex((entry) => entry.id === model.id);
            return (
              <li key={model.id} className="flex min-h-11 items-center gap-2 px-3 py-1.5">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                  <Checkbox
                    checked={index >= 0}
                    onCheckedChange={(checked) =>
                      change(
                        checked
                          ? [...chosen, model]
                          : chosen.filter((entry) => entry.id !== model.id),
                      )
                    }
                  />
                  <span className="min-w-0">
                    <span dir="auto" className="block truncate text-sm text-foreground">
                      {model.name}
                    </span>
                    {model.name === model.id ? null : (
                      <span dir="ltr" className="block truncate text-xs text-muted-foreground">
                        {model.id}
                      </span>
                    )}
                  </span>
                </label>
                {index === 0 ? (
                  <Badge size="sm" variant="secondary">
                    {gt({ context: "the model used unless another is picked" })`Default`}
                  </Badge>
                ) : index > 0 ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost-muted"
                    aria-label={gt`Make ${{ name: model.name }} the default`}
                    onClick={() => change([model, ...chosen.filter((e) => e.id !== model.id)])}
                  >
                    {gt`Make default`}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {matches.length > rows.length ? (
        <p className="text-xs text-muted-foreground">{gt`Search to find more models.`}</p>
      ) : null}
      <div className="flex gap-2">
        <Input
          size="sm"
          dir="ltr"
          spellCheck={false}
          autoCapitalize="off"
          aria-label={gt`Add a model by ID`}
          placeholder={gt`Add a model by ID`}
          value={manual}
          onChange={(event) => setManual(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            addManual();
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!manual.trim()}
          onClick={addManual}
        >
          {gt({ context: "verb, adds a model to the list" })`Add`}
        </Button>
      </div>
      {problem ? (
        <p id={`${id}-problem`} className="text-xs text-muted-foreground">
          {problem}
        </p>
      ) : null}
    </fieldset>
  );
}
