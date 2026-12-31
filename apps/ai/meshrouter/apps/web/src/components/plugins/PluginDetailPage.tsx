import type {
  InstalledPlugin,
  PluginDetail,
  PluginItem,
  PluginTarget,
} from "@t3tools/contracts/plugins";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { offersMcpSignIn } from "@t3tools/client-runtime/tools-settings";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { pluginsEnvironment } from "../../state/plugins";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { InstallDialog, type InstallAccount } from "./InstallDialog";
import { accountsWith, agentName, agentProgram, savedServerName } from "./installedItems";
import { McpServerDialog, McpServerSignIn } from "./McpServerDialog";
import { pluginCategoryName } from "./pluginCategories";
import { mcpContents, PluginContentsList } from "./PluginContentsList";
import { PluginIcon, usePluginIcons } from "./PluginIcon";
import { PluginOptionsDialog } from "./PluginOptionsDialog";
import type { PluginsPageProps } from "./pluginsSearch";
import { pluginTypeLabel } from "./pluginText";
import { UpdateDialog } from "./UpdateDialog";
import { useInstalled, usePluginChange, useSettingsChange, useSlow } from "./usePluginChange";
import { usePluginLook } from "./usePluginLook";
import { PluginAccountControls } from "./YourPlugins";

const PAGE = "@container mx-auto w-full max-w-[72rem] px-5 pt-6 pb-16 sm:px-8";

const UNSUPPORTED = {
  sse: msg("It uses an old connection type MeshRouter can't use."),
  package: msg("MeshRouter can't start this kind of package."),
  template: msg("Its address has parts to fill in. Add it by hand from its website."),
} as const;

const BLOCKED = {
  command: msg("Its marketplace builds it by running a command. Install it in Claude Code itself."),
  policy: msg("Not allowed on this account."),
  agent: msg("It is made for another agent."),
} as const;

type ItemPageProps = PluginsPageProps & {
  readonly itemId: string;
  /** The row that was opened, to show until the computer has said the rest. */
  readonly row?: PluginItem | undefined;
};

/** One plugin's or MCP server's own page. */
export function PluginDetailPage(props: ItemPageProps) {
  // A new item starts with nothing open and nothing remembered.
  return <ItemPage key={`${props.environmentId} ${props.itemId}`} {...props} />;
}

function ItemPage({ row, ...props }: ItemPageProps) {
  const { environmentId, itemId, open, environmentLabel } = props;
  const gt = useGT();
  const detail = useEnvironmentQuery(
    pluginsEnvironment.detail({ environmentId, input: { id: itemId } }),
  );
  const slow = useSlow(detail.data === null && detail.isPending);
  if (detail.data !== null) {
    return (
      <Item
        {...props}
        detail={detail.data}
        reloading={detail.isPending}
        reloadError={detail.error}
        onReload={detail.refresh}
      />
    );
  }
  if (detail.failure !== null || detail.error !== null) {
    const gone =
      typeof detail.failure === "object" &&
      detail.failure !== null &&
      "reason" in detail.failure &&
      detail.failure.reason === "not-found";
    return (
      <div className={PAGE}>
        <p role="alert" className="text-sm text-muted-foreground wrap-anywhere">
          {gone
            ? gt`This plugin is not in the library any more.`
            : gt`Couldn't load it from ${{ computer: environmentLabel }}. ${{ message: detail.error ?? "" }}`}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {gone ? null : (
            <Button size="sm" variant="outline" onClick={detail.refresh}>
              <T>Try again</T>
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => open({})}>
            <T>Back to Plugins</T>
          </Button>
        </div>
      </div>
    );
  }
  if (row !== undefined) {
    return (
      <div className={PAGE} aria-busy>
        <ItemHeader environmentId={environmentId} item={row} />
        {row.description ? (
          <p dir="auto" className="mt-5 max-w-[70ch] text-sm wrap-anywhere">
            {row.description}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div className={PAGE} aria-hidden>
      {slow ? (
        <div className="flex gap-4">
          <div className="size-16 rounded-lg bg-muted" />
          <div className="flex-1 space-y-2">
            <div className="h-7 w-1/3 rounded-sm bg-muted" />
            <div className="h-5 w-1/4 rounded-sm bg-muted" />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ItemHeader({
  environmentId,
  item,
  action = null,
}: {
  readonly environmentId: PluginsPageProps["environmentId"];
  readonly item: PluginItem;
  readonly action?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const icons = usePluginIcons(environmentId, [item.id]);
  const by = item.publisher ?? item.repository;
  const meta = [
    pluginTypeLabel(item, m),
    by === undefined ? null : gt`By ${{ publisher: by }}`,
    item.kind === "mcp"
      ? gt`for every agent`
      : item.agents.length > 0
        ? gt`for ${{ agents: item.agents.map(agentName).join(", ") }}`
        : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <header className="flex flex-wrap items-start gap-4">
      <PluginIcon name={item.name} icon={icons[item.id]} className="size-16 text-2xl" />
      <div className="min-w-0 flex-1">
        <h1 dir="auto" className="text-2xl font-semibold wrap-anywhere">
          {item.name}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground wrap-anywhere">{meta}</p>
      </div>
      {action === null ? null : (
        <div className="flex w-full flex-wrap items-center gap-2 *:data-[slot=button]:flex-1 @2xl:w-auto @2xl:*:data-[slot=button]:flex-none">
          {action}
        </div>
      )}
    </header>
  );
}

function Item({
  environmentId,
  environmentLabel,
  canManage,
  itemId,
  detail,
  reloading,
  reloadError,
  onReload,
}: PluginsPageProps & {
  readonly itemId: string;
  readonly detail: PluginDetail;
  readonly reloading: boolean;
  readonly reloadError: string | null;
  readonly onReload: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item } = detail;
  const plugin = item.kind === "plugin";
  const look = usePluginLook({
    environmentId,
    itemId,
    detail,
    detailPending: reloading,
    detailError: reloadError,
    canManage,
    onReload,
  });
  const contents = detail.mcp ? mcpContents(detail.mcp) : look.contents;
  const readingSlow = useSlow(plugin && look.reading);
  const installed = useInstalled(environmentId, canManage, { poll: true });
  const change = usePluginChange(environmentId);
  const { settings } = useSettingsChange(environmentId);
  const [installing, setInstalling] = useState(false);
  const [updating, setUpdating] = useState<InstalledPlugin | null>(null);
  const [adding, setAdding] = useState<"add" | "edit" | null>(null);
  const [setup, setSetup] = useState<{
    readonly targetId: ProviderInstanceId;
    readonly pluginId: string;
  } | null>(null);

  const has = accountsWith(installed.data?.plugins ?? [], item);
  const targetOf = (id: ProviderInstanceId): PluginTarget | undefined =>
    installed.data?.targets.find((target) => target.id === id);
  const eligible: ReadonlyArray<InstallAccount> = detail.targets.flatMap((target) => {
    const account = targetOf(target.targetId);
    return target.blocked === undefined &&
      account?.state === "ready" &&
      !has.some((entry) => entry.targetId === target.targetId)
      ? [{ targetId: target.targetId, name: account.name, addsMarketplace: target.addsMarketplace }]
      : [];
  });
  const subjects = new Set([
    item.id,
    ...(item.aliases ?? []),
    ...has.map((entry) => entry.pluginId),
  ]);
  const running = change.isBusy(item.id)
    ? "install"
    : installed.data?.running.find((entry) => subjects.has(entry.subject))?.action;
  const everyAccount =
    installed.data !== null &&
    detail.targets.length > 0 &&
    detail.targets.every((target) => has.some((entry) => entry.targetId === target.targetId));
  const blocked =
    detail.targets.length > 0 && detail.targets.every((target) => target.blocked !== undefined)
      ? detail.targets[0]!.blocked
      : undefined;

  const servers = settings?.mcpServers ?? {};
  const saved = savedServerName(servers, detail.mcp?.transport);
  const gateway = useEnvironmentQuery(
    canManage && saved !== undefined
      ? serverEnvironment.mcpGatewayServers({ environmentId, input: {} })
      : null,
  ).data?.servers.find((server) => server.name === saved);
  const unsupported = detail.mcp?.unsupported;

  const action = !canManage ? null : detail.mcp ? (
    saved !== undefined ? (
      <>
        <span className="text-sm text-muted-foreground">
          <T>Added</T>
        </span>
        {gateway && offersMcpSignIn(gateway) ? (
          <McpServerSignIn environmentId={environmentId} server={saved} />
        ) : null}
        <Button variant="outline" onClick={() => setAdding("edit")}>
          <T>Edit</T>
        </Button>
      </>
    ) : (
      <Button
        disabled={settings === null || detail.mcp.transport === undefined}
        onClick={() => setAdding("add")}
      >
        <T context="button, adds an MCP server">Add</T>
      </Button>
    )
  ) : running !== undefined ? (
    <Button disabled>{running === "install" ? <T>Installing…</T> : <T>Working…</T>}</Button>
  ) : everyAccount ? null : (
    <Button
      disabled={installed.data === null || eligible.length === 0}
      onClick={() => {
        setInstalling(true);
        // Files at no fixed commit may be other ones than those read earlier.
        if (detail.commit === undefined && !look.pending) look.refresh();
      }}
    >
      <T>Install</T>
    </Button>
  );

  const description = detail.description ?? item.description;
  const reason = unsupported
    ? m(UNSUPPORTED[unsupported])
    : blocked !== undefined
      ? m(BLOCKED[blocked])
      : null;

  return (
    <div className={PAGE}>
      <ItemHeader environmentId={environmentId} item={item} action={action} />
      {reason ? <p className="mt-3 text-sm text-muted-foreground">{reason}</p> : null}
      {canManage ? null : (
        <p className="mt-3 text-sm text-muted-foreground">
          {gt`You can look, but this device may not change ${{ computer: environmentLabel }}.`}
        </p>
      )}
      {description ? (
        <p dir="auto" className="mt-5 max-w-[70ch] text-sm whitespace-pre-line wrap-anywhere">
          {description}
        </p>
      ) : null}
      <div className="mt-8 grid min-w-0 gap-10 @4xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-8">
          {plugin && canManage && detail.targets.length > 0 ? (
            <section aria-label={gt`On ${{ computer: environmentLabel }}`}>
              <h2 className="mb-2 text-sm font-semibold">
                {gt`On ${{ computer: environmentLabel }}`}
              </h2>
              {installed.data === null ? (
                installed.error ? (
                  <p role="alert" className="text-sm text-muted-foreground wrap-anywhere">
                    {gt`Couldn't load what is on ${{ computer: environmentLabel }}. ${{ message: installed.error }}`}{" "}
                    <Button
                      size="compact"
                      variant="outline"
                      className="pointer-coarse:h-11"
                      onClick={installed.refresh}
                    >
                      <T>Try again</T>
                    </Button>
                  </p>
                ) : (
                  <div className="min-h-10" />
                )
              ) : (
                <ul className="m-0 list-none divide-y divide-border/60 border-y border-border/60 p-0">
                  {detail.targets.map((target) => {
                    const account = targetOf(target.targetId);
                    const entry = has.find((candidate) => candidate.targetId === target.targetId);
                    const driver = account?.driver ?? item.agents[0] ?? "";
                    const name = account?.name ?? target.targetId;
                    const program = agentProgram(driver);
                    const state = entry
                      ? !entry.canChange
                        ? gt`Added by a project or an administrator.`
                        : !entry.enabled
                          ? gt({ context: "plugin state" })`Turned off`
                          : entry.version !== undefined
                            ? gt`Installed ${{ version: entry.version }}`
                            : gt`Installed`
                      : account?.state === "missing"
                        ? gt`Install ${{ program }} first.`
                        : account?.state === "old"
                          ? gt`Update ${{ program }} first.`
                          : account?.state === "failed"
                            ? (account.message ?? gt`That didn't work.`)
                            : target.blocked !== undefined && blocked === undefined
                              ? m(BLOCKED[target.blocked])
                              : gt`Not installed`;
                    return (
                      <li
                        key={target.targetId}
                        className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 py-2"
                      >
                        <div className="min-w-40 flex-1">
                          <span dir="auto" className="block text-sm font-medium wrap-anywhere">
                            {name}
                          </span>
                          <span className="block text-xs text-muted-foreground wrap-anywhere">
                            {[
                              account && account.alsoFor.length > 0
                                ? gt`also for ${{ accounts: account.alsoFor.join(", ") }}`
                                : null,
                              state,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </div>
                        {entry ? (
                          <PluginAccountControls
                            account={entry}
                            accountName={name}
                            change={change}
                            onUpdate={() => setUpdating(entry)}
                            onSetup={() =>
                              setSetup({ targetId: entry.targetId, pluginId: entry.pluginId })
                            }
                          />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ) : null}
          <section aria-label={gt`What it brings`} className="min-w-0">
            <h2 className="mb-3 text-sm font-semibold">
              <T>What it brings</T>
            </h2>
            {plugin && look.reading ? (
              <p className="mb-3 min-h-5 text-sm text-muted-foreground" aria-live="polite">
                {readingSlow ? gt`Reading its files…` : null}
              </p>
            ) : null}
            {/* A plugin made by a command has no files to read; the line on top says so. */}
            {plugin && canManage && look.error !== null && blocked !== "command" ? (
              <p role="alert" className="mb-3 text-sm text-muted-foreground wrap-anywhere">
                {gt`Couldn't read its files. ${{ message: look.error }}`}{" "}
                <Button
                  size="compact"
                  variant="outline"
                  className="pointer-coarse:h-11"
                  onClick={look.refresh}
                >
                  <T>Try again</T>
                </Button>
              </p>
            ) : null}
            {!canManage && plugin && detail.contents?.complete !== true ? (
              <p className="mb-3 text-sm text-muted-foreground">
                <T>People who can change this computer see what is inside.</T>
              </p>
            ) : null}
            {contents ? <PluginContentsList contents={contents} /> : null}
          </section>
        </div>
        <Facts environmentId={environmentId} detail={detail} commit={contents?.commit} />
      </div>
      {installing ? (
        <InstallDialog
          environmentLabel={environmentLabel}
          name={item.name}
          detail={detail}
          look={look}
          accounts={eligible}
          change={change}
          onSetup={(targetId, pluginId) => setSetup({ targetId, pluginId })}
          onClose={() => setInstalling(false)}
        />
      ) : null}
      {updating ? (
        <UpdateDialog
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          itemId={itemId}
          accounts={[updating]}
          accountName={(id) => targetOf(id)?.name ?? id}
          change={change}
          onSetup={(targetId, pluginId) => setSetup({ targetId, pluginId })}
          onClose={() => setUpdating(null)}
        />
      ) : null}
      {adding && detail.mcp?.transport ? (
        <McpServerDialog
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          mode={
            adding === "edit" && saved !== undefined
              ? { kind: "edit", name: saved, config: servers[saved]! }
              : {
                  kind: "copy",
                  name: detail.mcp.suggestedName,
                  transport: detail.mcp.transport,
                }
          }
          inputs={detail.mcp.inputs}
          from={
            adding === "add"
              ? {
                  source: detail.links.source ?? item.repository,
                  publisher: item.publisher,
                }
              : undefined
          }
          onClose={() => setAdding(null)}
        />
      ) : null}
      {setup ? (
        <PluginOptionsDialog
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          targetId={setup.targetId}
          pluginId={setup.pluginId}
          name={item.name}
          onClose={() => setSetup(null)}
        />
      ) : null}
    </div>
  );
}

function ExternalLink({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  return (
    <a
      className="underline underline-offset-2 wrap-anywhere"
      href={href}
      target="_blank"
      rel="noreferrer noopener"
    >
      {children}
    </a>
  );
}

/** Only what is known, so nothing here is a guess. */
function Facts({
  environmentId,
  detail,
  commit,
}: {
  readonly environmentId: PluginsPageProps["environmentId"];
  readonly detail: PluginDetail;
  /** The commit whose files were read, when the library names none. */
  readonly commit: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { item, links } = detail;
  // The day the counts are from comes with the library's front page.
  const countedAt = useEnvironmentQuery(
    item.installs === undefined
      ? null
      : pluginsEnvironment.overview({ environmentId, input: { kind: "all" } }),
  ).data?.installsAsOf;
  const https = (url: string | undefined) => (url?.startsWith("https://") ? url : undefined);
  const day = (iso: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(iso));
  const source = https(links.source);
  const shortCommit = (detail.commit ?? commit)?.slice(0, 7);
  const sourceName = item.repository ?? source?.replace("https://", "");
  const program = agentProgram(item.agents[0] ?? "claudeAgent");
  const count =
    item.installs === undefined ? "" : new Intl.NumberFormat(locale).format(item.installs);
  const link = (url: string | undefined) => {
    const safe = https(url);
    return safe === undefined ? null : (
      <ExternalLink href={safe}>{safe.replace("https://", "")}</ExternalLink>
    );
  };
  const facts: ReadonlyArray<readonly [label: string, value: ReactNode]> = [
    [
      gt`Source`,
      sourceName === undefined ? null : (
        <>
          {source === undefined ? (
            sourceName
          ) : (
            <ExternalLink href={source}>{sourceName}</ExternalLink>
          )}
          {shortCommit ? (
            <span className="ms-2 font-mono text-xs text-muted-foreground">{shortCommit}</span>
          ) : null}
        </>
      ),
    ],
    [gt`Marketplace`, item.marketplace ?? null],
    [gt`Version`, detail.version ?? null],
    [gt`Updated`, item.updatedAt ? day(item.updatedAt, { dateStyle: "medium" }) : null],
    [
      gt`Category`,
      item.category ? pluginCategoryName({ id: item.category, name: item.category }, m) : null,
    ],
    [
      gt`Installs`,
      item.installs === undefined
        ? null
        : countedAt
          ? gt`${{ count }} in ${{ program }}, counted ${{ date: day(countedAt, { month: "short", day: "numeric" }) }}`
          : gt`${{ count }} in ${{ program }}`,
    ],
    [gt`License`, detail.license ?? null],
    [gt`Website`, link(links.homepage)],
    [gt`Documentation`, link(links.documentation)],
    [gt`Privacy`, link(links.privacy)],
  ];
  return (
    <dl className="m-0 flex min-w-0 flex-col gap-3 self-start text-sm">
      {facts.map(([label, value]) =>
        value === null ? null : (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="m-0 wrap-anywhere">{value}</dd>
          </div>
        ),
      )}
    </dl>
  );
}
