import type { PluginContents, PluginMcpServer } from "@meshrouter/contracts/plugins";
import { part, plural, useGT } from "gt-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { InlineButton } from "../ui/button";

/** Rows of a group shown before "Show all". */
const GROUP_ROWS = 8;
/** A command longer than this is folded to three lines. */
const LONG_COMMAND = 180;

/** What one plugin brings: the plugin itself, or another one that comes with it. */
type Contents = Omit<PluginContents, "dependencies" | "digest">;

interface Row {
  readonly name: string;
  readonly description?: string | undefined;
  /** A command line or address, shown in code type. */
  readonly runs?: string | undefined;
  readonly note?: string | undefined;
  /** The version on this computer doesn't have it. */
  readonly added?: boolean | undefined;
}

interface Group {
  readonly id: string;
  readonly title: string;
  readonly rows: ReadonlyArray<Row>;
}

/** An MCP server from the registry, listed the way a plugin's contents are. */
export function mcpContents(mcp: PluginMcpServer): PluginContents {
  const transport = mcp.transport;
  return {
    complete: true,
    hooks: [],
    mcpServers:
      transport === undefined
        ? []
        : [
            transport.type === "stdio"
              ? {
                  name: mcp.suggestedName,
                  runs: [transport.command, ...transport.args].join(" "),
                  local: true,
                }
              : { name: mcp.suggestedName, runs: transport.url, local: false },
          ],
    lspServers: [],
    programs: [],
    skills: [],
    commands: [],
    agents: [],
    options: mcp.inputs.map((input) => ({ ...input, title: input.name, type: "string" as const })),
  };
}

const isRemote = (server: PluginContents["mcpServers"][number]) =>
  server.local === false || (server.local === undefined && /^https?:\/\//.test(server.runs ?? ""));

function useGroups(contents: Contents): {
  readonly risky: ReadonlyArray<Group>;
  readonly rest: ReadonlyArray<Group>;
  readonly counts: ReadonlyArray<string>;
} {
  const gt = useGT();
  const risky: Array<Group> = [
    {
      id: "hooks",
      title: gt`Runs by itself`,
      rows: contents.hooks.map((hook) => ({ name: hook.event, runs: hook.command })),
    },
    {
      id: "programs",
      title: gt`Starts programs`,
      rows: [
        ...contents.mcpServers.filter((server) => !isRemote(server)),
        ...contents.lspServers,
        ...contents.programs.map((name) => ({ name, runs: undefined })),
      ].map(({ name, runs }) => ({ name, runs })),
    },
    {
      id: "connects",
      title: gt`Connects to`,
      rows: contents.mcpServers.filter(isRemote).map(({ name, runs }) => ({ name, runs })),
    },
  ];
  const rest: Array<Group> = [
    { id: "skills", title: gt`Skills`, rows: contents.skills },
    { id: "commands", title: gt`Commands`, rows: contents.commands },
    { id: "agents", title: gt`Agents`, rows: contents.agents },
    { id: "workflows", title: gt`Workflows`, rows: contents.workflows ?? [] },
    {
      id: "options",
      title: gt`Asks you for`,
      rows: contents.options.map((option) => ({
        name: option.title || option.name,
        description: option.description,
        note: option.secret ? gt`kept secret` : undefined,
      })),
    },
  ];
  const skills = contents.skills.length;
  const commands = contents.commands.length;
  const agents = contents.agents.length;
  const workflows = contents.workflows?.length ?? 0;
  return {
    risky: risky.filter((group) => group.rows.length > 0),
    rest: rest.filter((group) => group.rows.length > 0),
    counts: [
      ...(skills === 0
        ? []
        : [
            gt`${plural(
              { count: skills },
              { one: part`${{ count: skills }} skill`, other: part`${{ count: skills }} skills` },
            )}`,
          ]),
      ...(commands === 0
        ? []
        : [
            gt`${plural(
              { count: commands },
              {
                one: part`${{ count: commands }} command`,
                other: part`${{ count: commands }} commands`,
              },
            )}`,
          ]),
      ...(agents === 0
        ? []
        : [
            gt`${plural(
              { count: agents },
              { one: part`${{ count: agents }} agent`, other: part`${{ count: agents }} agents` },
            )}`,
          ]),
      ...(workflows === 0
        ? []
        : [
            gt`${plural(
              { count: workflows },
              {
                one: part`${{ count: workflows }} workflow`,
                other: part`${{ count: workflows }} workflows`,
              },
            )}`,
          ]),
    ],
  };
}

const rowKey = (group: Group, row: Row) => JSON.stringify([group.id, row.name, row.runs]);

/**
 * What a plugin brings, and what the plugins that come with it bring. `consent` is the list a
 * person reads before installing: everything that runs or connects, in full, then only how much
 * else there is. With `before`, the version this computer has, what is new is marked.
 */
export function PluginContentsList({
  contents,
  consent = false,
  before,
}: {
  readonly contents: PluginContents;
  readonly consent?: boolean;
  readonly before?: PluginContents | undefined;
}) {
  const gt = useGT();
  const { dependencies = [], unread = [] } = contents;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <OnePlugin contents={contents} consent={consent} before={before} />
      {dependencies.map(({ pluginId, ...own }) => (
        <section
          key={pluginId}
          aria-label={pluginId}
          className="flex min-w-0 flex-col gap-3 border-s ps-3"
        >
          <h3 className="text-sm font-medium wrap-anywhere">
            {gt`Also installs ${{ plugin: pluginId }}`}
          </h3>
          <OnePlugin contents={own} consent={consent} />
        </section>
      ))}
      {unread.length > 0 ? (
        <p className="text-sm text-muted-foreground wrap-anywhere">
          {gt`Could not be read: ${{ files: unread.join(", ") }}`}
        </p>
      ) : null}
    </div>
  );
}

const EMPTY: Contents = {
  complete: true,
  hooks: [],
  mcpServers: [],
  lspServers: [],
  programs: [],
  skills: [],
  commands: [],
  agents: [],
  options: [],
};

function OnePlugin({
  contents,
  consent,
  before,
}: {
  readonly contents: Contents;
  readonly consent: boolean;
  readonly before?: Contents | undefined;
}) {
  const gt = useGT();
  const { risky, rest, counts } = useGroups(contents);
  const old = useGroups(before ?? EMPTY);
  const had = new Set(
    [...old.risky, ...old.rest].flatMap((group) => group.rows.map((row) => rowKey(group, row))),
  );
  if (risky.length === 0 && rest.length === 0) {
    return contents.complete ? (
      <p className="text-sm text-muted-foreground">{gt`It lists nothing that runs or adds a skill.`}</p>
    ) : null;
  }
  return (
    <>
      {(consent ? risky : [...risky, ...rest]).map((group) => (
        <ContentsGroup
          key={group.id}
          group={
            before === undefined
              ? group
              : {
                  ...group,
                  rows: group.rows.map((row) => ({ ...row, added: !had.has(rowKey(group, row)) })),
                }
          }
          full={consent}
        />
      ))}
      {consent && counts.length > 0 ? (
        <p className="text-sm text-muted-foreground">{counts.join(", ")}</p>
      ) : null}
    </>
  );
}

function ContentsGroup({ group, full }: { readonly group: Group; readonly full: boolean }) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const shown = full || all ? group.rows : group.rows.slice(0, GROUP_ROWS);
  const total = group.rows.length;
  return (
    <section aria-label={group.title} className="min-w-0">
      <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">{group.title}</h3>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map((row, index) => (
          // Two hooks can share an event, so the place is part of the key.
          // eslint-disable-next-line react/no-array-index-key
          <li key={`${row.name} ${index}`} className="min-w-0 text-sm">
            <span dir="auto" className="font-medium wrap-anywhere">
              {row.name}
            </span>
            {row.note ? (
              <span className="ms-2 text-xs text-muted-foreground">{row.note}</span>
            ) : null}
            {row.added ? (
              <span className="ms-2 text-xs font-medium">{gt`New in this version`}</span>
            ) : null}
            {row.description ? (
              <span
                dir="auto"
                className={cn("block text-muted-foreground wrap-anywhere", !full && "line-clamp-2")}
              >
                {row.description}
              </span>
            ) : null}
            {row.runs ? <Command text={row.runs} full={full} /> : null}
          </li>
        ))}
      </ul>
      {shown.length < total ? (
        <div className="mt-2 text-sm">
          <InlineButton onClick={() => setAll(true)}>
            {gt`Show all ${{ count: total }}`}
          </InlineButton>
        </div>
      ) : null}
    </section>
  );
}

function Command({ text, full }: { readonly text: string; readonly full: boolean }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const folds = !full && (text.length > LONG_COMMAND || text.split("\n").length > 3);
  return (
    <>
      <code
        dir="ltr"
        className={cn(
          "mt-0.5 block whitespace-pre-wrap rounded-sm bg-muted px-2 py-1 font-mono text-xs wrap-anywhere",
          folds && !open && "line-clamp-3",
        )}
      >
        {text}
      </code>
      {folds && !open ? (
        <div className="text-xs">
          <InlineButton onClick={() => setOpen(true)}>{gt`Show all`}</InlineButton>
        </div>
      ) : null}
    </>
  );
}
