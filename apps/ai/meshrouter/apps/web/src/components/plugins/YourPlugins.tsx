import { useAtomValue } from "@effect/atom-react";
import type { McpServerFormMode } from "@t3tools/client-runtime/mcp-server-form";
import {
  formatAgentSourcesCompact,
  isAgentMcpServerInT3,
  mcpServerNote,
  mcpServerNoteCopy,
  removeMcpServer,
  removeMcpServerCopy,
} from "@t3tools/client-runtime/tools-settings";
import { suggestMcpServerName, type AgentMcpServer } from "@t3tools/contracts/agentTools";
import type { InstalledPlugin, PluginsInstalled } from "@t3tools/contracts/plugins";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { part, plural, T, useGT, useLocale, useMessages } from "gt-react";
import { ArrowRightIcon, ChevronDownIcon, EllipsisIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { cn } from "../../lib/utils";
import { useEnvironmentProvidersIgnoringCheckedAt } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { McpServerIcon } from "../McpServerIcon";
import { Button, InlineButton } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { AddPluginMenu } from "./AddPluginMenu";
import {
  agentName,
  frontEntries,
  groupInstalled,
  type InstalledEntry,
  type PluginEntry,
  type ServerEntry,
  type SkillEntry,
} from "./installedItems";
import { McpServerDialog, McpServerSignIn } from "./McpServerDialog";
import { PluginIcon, usePluginIcons } from "./PluginIcon";
import { PluginOptionsDialog } from "./PluginOptionsDialog";
import { PLUGIN_GRID_CLASS } from "./PluginRow";
import type { PluginsPageProps } from "./pluginsSearch";
import { pluginTypeLabel } from "./pluginText";
import { UpdateDialog } from "./UpdateDialog";
import {
  accountSubject,
  useInstalled,
  usePluginChange,
  useSettingsChange,
  useSlow,
} from "./usePluginChange";

type Kind = "all" | "connectors" | "skills";

const GRID = cn(PLUGIN_GRID_CLASS, "m-0 list-none p-0");
/** The front page's rows: this many, and in one column half as many. */
const FRONT_ROWS = 8;
const FRONT_ROWS_NARROW = 4;
/** A row past those of one column. */
const WIDE_ROW = "hidden @xl:flex";

/** A switch that moves at once and goes back when the computer refuses. */
function ChangeSwitch({
  checked,
  label,
  disabled = false,
  onToggle,
}: {
  readonly checked: boolean;
  readonly label: string;
  readonly disabled?: boolean;
  readonly onToggle: (next: boolean) => Promise<boolean>;
}) {
  const [wanted, setWanted] = useState<boolean | null>(null);
  // The computer's answer has caught up, so it decides again.
  if (wanted !== null && wanted === checked) setWanted(null);
  return (
    <Switch
      aria-label={label}
      checked={wanted ?? checked}
      disabled={disabled}
      onCheckedChange={(next) => {
        setWanted(next);
        void onToggle(next).then((ok) => {
          if (!ok) setWanted(null);
        });
      }}
    />
  );
}

/** The "…" button of a row. */
function MoreMenu({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            className="pointer-coarse:size-11"
            aria-label={gt`More for ${{ name }}`}
          >
            <EllipsisIcon aria-hidden />
          </Button>
        }
      />
      <MenuPopup align="end">{children}</MenuPopup>
    </Menu>
  );
}

/** Asks, then says whether the person wants the plugin gone from these accounts. */
function useConfirmRemovePlugin() {
  const gt = useGT();
  return async (
    name: string,
    account: string,
    from: ReadonlyArray<Pick<InstalledPlugin, "uses">>,
  ) => {
    const uses = [...new Set(from.flatMap((plugin) => plugin.uses ?? []))].join(", ");
    const question = gt`Remove ${{ name }} from ${{ account }}? Its saved settings go too.`;
    // Other plugins may have come along with it, and the agent does not take them away again.
    const stay = uses === "" ? "" : `\n${gt`Plugins it uses stay installed: ${{ uses }}.`}`;
    return (await requestConfirmDialog(question + stay, { variant: "destructive" })) === true;
  };
}

/** What one account can do with a plugin it has: set up, update, switch and remove. */
export function PluginAccountControls({
  account,
  accountName,
  change,
  onSetup,
  onUpdate,
  onOpen,
}: {
  readonly account: InstalledPlugin;
  readonly accountName: string;
  readonly change: ReturnType<typeof usePluginChange>;
  readonly onSetup: () => void;
  /** Asks first. Absent when no marketplace lists the plugin any more. */
  readonly onUpdate?: (() => void) | undefined;
  /** Set where the row can open the plugin's own page. */
  readonly onOpen?: (() => void) | undefined;
}) {
  const gt = useGT();
  const confirmRemove = useConfirmRemovePlugin();
  const { targetId, pluginId, name } = account;
  const subject = accountSubject(account);
  const busy = change.isBusy(subject);
  const send = (type: "enable" | "disable" | "remove") =>
    change.apply(subject, { type, targetId, pluginId });
  const label = gt`${{ name }} on ${{ account: accountName }}`;
  return (
    <span className="flex shrink-0 flex-wrap items-center justify-end gap-2">
      {account.canChange ? (
        <>
          {account.needsSetup ? (
            <Button
              size="compact"
              variant="outline"
              className="pointer-coarse:h-11"
              disabled={busy}
              onClick={onSetup}
            >
              {gt`Set up`}
            </Button>
          ) : null}
          {account.newVersion !== undefined && onUpdate ? (
            <Button
              size="compact"
              variant="outline"
              className="pointer-coarse:h-11"
              disabled={busy}
              onClick={onUpdate}
            >
              {gt`Update to ${{ version: account.newVersion }}`}
            </Button>
          ) : null}
          <ChangeSwitch
            checked={account.enabled}
            label={label}
            disabled={busy}
            onToggle={(next) => send(next ? "enable" : "disable")}
          />
        </>
      ) : null}
      {account.canChange || onOpen ? (
        <MoreMenu name={label}>
          {onOpen ? <MenuItem onClick={onOpen}>{gt`Open`}</MenuItem> : null}
          {account.canChange ? (
            <>
              {account.hasSettings || account.needsSetup ? (
                <MenuItem onClick={onSetup}>{gt`Settings`}</MenuItem>
              ) : null}
              {onUpdate ? (
                <MenuItem disabled={busy} onClick={onUpdate}>
                  {gt`Update`}
                </MenuItem>
              ) : null}
              <MenuItem
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  void confirmRemove(name, accountName, [account]).then((yes) => {
                    if (yes) void send("remove");
                  })
                }
              >
                {gt`Remove`}
              </MenuItem>
            </>
          ) : null}
        </MoreMenu>
      ) : null}
    </span>
  );
}

interface Setup {
  readonly targetId: ProviderInstanceId;
  readonly pluginId: string;
  readonly name: string;
}

/** Everything the computer has, and what can be done with each. */
function useYourPlugins(props: PluginsPageProps, kind: Kind) {
  const { environmentId, canManage, open } = props;
  const gt = useGT();
  const m = useMessages();
  const installed = useInstalled(environmentId, canManage, { poll: true });
  const settingsChange = useSettingsChange(environmentId);
  const { settings, commands, report, setSkill } = settingsChange;
  const change = usePluginChange(environmentId);
  const capabilities = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.environment
    .capabilities;
  const servers = settings?.mcpServers ?? {};
  const gateway = useEnvironmentQuery(
    canManage && Object.keys(servers).length > 0
      ? serverEnvironment.mcpGatewayServers({ environmentId, input: {} })
      : null,
  ).data;
  const found = useEnvironmentQuery(
    canManage ? serverEnvironment.agentMcpServers({ environmentId, input: {} }) : null,
  ).data;
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? [];
  const data = installed.data;
  const groups = groupInstalled(
    {
      plugins: data?.plugins ?? [],
      skills: data?.skills ?? [],
      servers,
      gateway: gateway?.servers ?? [],
      found: found?.servers ?? [],
      failed: new Set(
        providers.flatMap((provider) =>
          (provider.mcpStartupFailures ?? [])
            .filter((failure) => failure.definedBy === "settings")
            .map((failure) => failure.name),
        ),
      ),
      disabledSkills: settings?.disabledSkills ?? [],
    },
    kind,
  );
  const icons = usePluginIcons(
    environmentId,
    groups.plugins.flatMap((entry) => entry.itemId ?? []),
  );
  const [form, setForm] = useState<McpServerFormMode | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [updating, setUpdating] = useState<{
    readonly itemId: string;
    readonly accounts: ReadonlyArray<InstalledPlugin>;
  } | null>(null);
  const confirmRemove = useConfirmRemovePlugin();

  const accountName = (id: ProviderInstanceId) =>
    data?.targets.find((target) => target.id === id)?.name ?? id;
  const isRunning = (...subjects: ReadonlyArray<string | undefined>) =>
    data?.running.some((entry) => subjects.includes(entry.subject)) === true;
  const openPlugin = (entry: PluginEntry) =>
    entry.itemId === undefined ? undefined : () => open({ item: entry.itemId });
  const setUp = (account: InstalledPlugin) =>
    setSetup({ targetId: account.targetId, pluginId: account.pluginId, name: account.name });

  const update = (accounts: ReadonlyArray<InstalledPlugin>) => {
    const itemId = accounts[0]?.itemId;
    return itemId === undefined ? undefined : () => setUpdating({ itemId, accounts });
  };

  const editServer = (entry: ServerEntry) =>
    setForm({ kind: "edit", name: entry.name, config: entry.config });
  const removeServer = async (entry: ServerEntry) => {
    const source = { transport: entry.config.transport };
    const yes = await requestConfirmDialog(
      `${gt`Remove ${{ name: entry.name }}?`} ${m(removeMcpServerCopy(source))}`,
      { variant: "destructive" },
    );
    if (yes) report(await removeMcpServer(entry.name, source, commands));
  };
  const switchServer = async (entry: ServerEntry, enabled: boolean) =>
    report(await commands.save({ mcpServers: { [entry.name]: { ...entry.config, enabled } } }));
  const removeSkill = async (name: string) => {
    const yes = await requestConfirmDialog(
      gt`Remove ${{ name }}? Its copied folder is deleted. The folder you added it from stays.`,
      { variant: "destructive" },
    );
    if (yes) await change.apply(name, { type: "skill.remove", name });
  };

  const placeNames = (entry: SkillEntry) =>
    entry.skill.places
      .map((id) => data?.skillPlaces.find((place) => place.id === id)?.name ?? id)
      .join(", ");

  const meta = (entry: InstalledEntry): string => {
    if (entry.type === "plugin") {
      const type = pluginTypeLabel(
        { kind: "plugin", ...(entry.parts ? { parts: entry.parts } : {}) },
        m,
      );
      const accounts = entry.accounts.map((account) => accountName(account.targetId)).join(", ");
      const subjects = [entry.itemId, ...entry.accounts.map((account) => account.pluginId)];
      const state = isRunning(...subjects)
        ? gt`Working…`
        : entry.accounts.every((account) => !account.enabled)
          ? gt({ context: "plugin state" })`Turned off`
          : entry.accounts.every((account) => !account.canChange)
            ? gt`Added by a project or an administrator.`
            : null;
      return [type, accounts, state].filter(Boolean).join(" · ");
    }
    if (entry.type === "skill") {
      return [
        gt`Skill`,
        placeNames(entry),
        isRunning(entry.name)
          ? gt`Working…`
          : entry.on
            ? null
            : gt({ context: "plugin state" })`Turned off`,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    const note = entry.gateway ? mcpServerNote(entry.gateway, entry.config) : null;
    return [
      gt`MCP server`,
      gt`every agent`,
      !entry.config.enabled
        ? gt({ context: "plugin state" })`Turned off`
        : entry.need === "failed"
          ? gt`Didn't start`
          : entry.need === "sign-in"
            ? gt`Needs sign-in`
            : note
              ? m(mcpServerNoteCopy(note, false).label)
              : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const icon = (entry: InstalledEntry) =>
    entry.type === "server" ? (
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
        <McpServerIcon
          icon={entry.gateway?.icon}
          command={entry.config.transport.type === "stdio"}
          className="size-5"
        />
      </span>
    ) : (
      <PluginIcon
        name={entry.name}
        icon={entry.type === "plugin" && entry.itemId ? icons[entry.itemId] : undefined}
      />
    );

  return {
    environmentId,
    settings,
    installed,
    groups,
    change,
    canSwitchFound: capabilities?.agentMcpServerUpdates === true,
    commands,
    report,
    setSkill,
    servers,
    accountName,
    meta,
    icon,
    openPlugin,
    setUp,
    update,
    editServer,
    removeServer,
    switchServer,
    removeSkill,
    importServer: (server: AgentMcpServer) =>
      setForm({
        kind: "import",
        name: suggestMcpServerName(server.name, new Set(Object.keys(servers))),
        server,
      }),
    confirmRemove,
    dialogs: (
      <>
        {form ? (
          <McpServerDialog
            environmentId={environmentId}
            environmentLabel={props.environmentLabel}
            mode={form}
            onClose={() => setForm(null)}
          />
        ) : null}
        {updating ? (
          <UpdateDialog
            environmentId={environmentId}
            environmentLabel={props.environmentLabel}
            itemId={updating.itemId}
            accounts={updating.accounts}
            accountName={accountName}
            change={change}
            onSetup={(targetId, pluginId) =>
              setSetup({ targetId, pluginId, name: updating.accounts[0]!.name })
            }
            onClose={() => setUpdating(null)}
          />
        ) : null}
        {setup ? (
          <PluginOptionsDialog
            environmentId={environmentId}
            environmentLabel={props.environmentLabel}
            targetId={setup.targetId}
            pluginId={setup.pluginId}
            name={setup.name}
            onClose={() => setSetup(null)}
          />
        ) : null}
      </>
    ),
  };
}

type Yours = ReturnType<typeof useYourPlugins>;

function Row({
  icon,
  name,
  meta,
  onOpen,
  action,
  children,
  className,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly meta: string;
  readonly onOpen?: (() => void) | undefined;
  readonly action?: ReactNode;
  /** Lines under the row, such as one per account. */
  readonly children?: ReactNode;
  readonly className?: string | undefined;
}) {
  const text = (
    <>
      <span dir="auto" className="block truncate text-sm font-medium">
        {name}
      </span>
      <span dir="auto" className="block truncate text-xs text-muted-foreground">
        {meta}
      </span>
    </>
  );
  return (
    <li className={cn("flex min-w-0 items-start gap-3", className)}>
      <span className="pt-3">{icon}</span>
      <div className="min-w-0 flex-1 border-b border-border/60">
        <div className="flex min-h-15 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2">
          {onOpen ? (
            <button
              type="button"
              className="min-h-9 min-w-32 flex-1 rounded-sm text-start hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={onOpen}
            >
              {text}
            </button>
          ) : (
            <div className="min-w-32 flex-1">{text}</div>
          )}
          {action}
        </div>
        {children}
      </div>
    </li>
  );
}

/** Grey rows as many and as high as the real ones, once a first load has taken long enough. */
function LoadingRows({ loading }: { readonly loading: boolean }) {
  const slow = useSlow(loading);
  return (
    <div aria-hidden data-your-plugins-loading className={GRID}>
      {Array.from({ length: FRONT_ROWS }, (_, index) => (
        <div
          key={index}
          className={cn(
            "box-content flex h-15 items-center gap-3 border-b border-transparent",
            index >= FRONT_ROWS_NARROW && WIDE_ROW,
          )}
        >
          {slow ? (
            <>
              <div className="size-9 shrink-0 rounded-lg bg-muted" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-3 w-1/3 rounded-sm bg-muted" />
                <div className="h-3 w-2/3 rounded-sm bg-muted" />
              </div>
            </>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function LoadFailed({
  environmentLabel,
  message,
  onRetry,
}: {
  readonly environmentLabel: string;
  readonly message: string;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return (
    <p
      role="alert"
      className="flex flex-wrap items-center gap-2 py-2 text-sm text-muted-foreground"
    >
      <span className="min-w-0 wrap-anywhere">
        {gt`Couldn't load what is on ${{ computer: environmentLabel }}. ${{ message }}`}
      </span>
      <Button size="compact" variant="outline" className="pointer-coarse:h-11" onClick={onRetry}>
        {gt`Try again`}
      </Button>
    </p>
  );
}

const brokenAccounts = (installed: PluginsInstalled) =>
  installed.targets.filter((target) => target.state === "failed");

/** Accounts whose plugins could not be read, so a missing row is not taken for "not installed". */
function BrokenAccounts({
  broken,
  onRetry,
}: {
  readonly broken: PluginsInstalled["targets"];
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return broken.map((target) => (
    <p
      key={target.id}
      className="flex flex-wrap items-center gap-2 py-1 text-sm text-muted-foreground"
    >
      <span className="min-w-0 wrap-anywhere">
        {gt`Couldn't read the plugins of ${{ account: target.name }}. ${{ message: target.message ?? "" }}`}
      </span>
      <Button size="compact" variant="outline" className="pointer-coarse:h-11" onClick={onRetry}>
        {gt`Try again`}
      </Button>
    </p>
  ));
}

/** The one button a front-page row needs, else its menu. */
function FrontAction({ entry, yours }: { readonly entry: InstalledEntry; readonly yours: Yours }) {
  const gt = useGT();
  const { change } = yours;
  if (entry.type === "server") {
    if (entry.need === "sign-in") {
      return <McpServerSignIn environmentId={yours.environmentId} server={entry.name} />;
    }
    return (
      <MoreMenu name={entry.name}>
        <MenuItem onClick={() => yours.editServer(entry)}>{gt`Open`}</MenuItem>
        <MenuItem onClick={() => void yours.switchServer(entry, !entry.config.enabled)}>
          {entry.config.enabled ? gt`Turn off` : gt`Turn on`}
        </MenuItem>
        <MenuItem variant="destructive" onClick={() => void yours.removeServer(entry)}>
          {gt`Remove`}
        </MenuItem>
      </MoreMenu>
    );
  }
  if (entry.type === "skill") {
    return (
      <MoreMenu name={entry.name}>
        <MenuItem onClick={() => void yours.setSkill(entry.name, !entry.on)}>
          {entry.on ? gt`Turn off` : gt`Turn on`}
        </MenuItem>
        {entry.skill.addedHere ? (
          <MenuItem variant="destructive" onClick={() => void yours.removeSkill(entry.name)}>
            {gt`Remove`}
          </MenuItem>
        ) : null}
      </MoreMenu>
    );
  }
  const changeable = entry.accounts.filter((account) => account.canChange);
  const asks = changeable.find((account) => account.needsSetup);
  const behind = changeable.filter((account) => account.newVersion !== undefined);
  const update = yours.update(behind);
  const busy = changeable.some((account) => change.isBusy(accountSubject(account)));
  const sendAll = async (
    type: "enable" | "disable" | "remove",
    accounts: ReadonlyArray<InstalledPlugin>,
  ) => {
    for (const account of accounts) {
      await change.apply(accountSubject(account), {
        type,
        targetId: account.targetId,
        pluginId: account.pluginId,
      });
    }
  };
  if (asks) {
    return (
      <Button
        size="compact"
        variant="outline"
        className="pointer-coarse:h-11"
        onClick={() => yours.setUp(asks)}
      >
        {gt`Set up`}
      </Button>
    );
  }
  if (update) {
    return (
      <Button
        size="compact"
        variant="outline"
        className="pointer-coarse:h-11"
        disabled={busy}
        aria-label={gt`Update ${{ name: entry.name }}`}
        onClick={update}
      >
        {gt`Update`}
      </Button>
    );
  }
  const openPage = yours.openPlugin(entry);
  if (!openPage && changeable.length === 0) return null;
  const on = changeable.some((account) => account.enabled);
  return (
    <MoreMenu name={entry.name}>
      {openPage ? <MenuItem onClick={openPage}>{gt`Open`}</MenuItem> : null}
      {changeable.length > 0 ? (
        <>
          <MenuItem
            disabled={busy}
            onClick={() => void sendAll(on ? "disable" : "enable", changeable)}
          >
            {on ? gt`Turn off` : gt`Turn on`}
          </MenuItem>
          <MenuItem
            variant="destructive"
            disabled={busy}
            onClick={() =>
              void yours
                .confirmRemove(
                  entry.name,
                  changeable.map((account) => yours.accountName(account.targetId)).join(", "),
                  changeable,
                )
                .then((yes) => {
                  if (yes) void sendAll("remove", changeable);
                })
            }
          >
            {gt`Remove`}
          </MenuItem>
        </>
      ) : null}
    </MoreMenu>
  );
}

/** The first few things this computer has, on the front page. */
export function YourPluginsSection(props: PluginsPageProps & { readonly kind: Kind }) {
  return props.canManage ? <FrontSection {...props} /> : null;
}

function FrontSection(props: PluginsPageProps & { readonly kind: Kind }) {
  const { kind, open, environmentLabel } = props;
  const gt = useGT();
  const locale = useLocale();
  const yours = useYourPlugins(props, kind);
  const { installed } = yours;
  const entries = frontEntries(yours.groups);
  const more = (from: number) => {
    const names = entries.slice(from).map((entry) => entry.name);
    if (names.length <= 3) return new Intl.ListFormat(locale).format(names);
    const count = names.length - 3;
    return gt`${{ names: names.slice(0, 3).join(", ") }} and ${{ count }} more`;
  };
  const showAll = () => open({ view: "installed", ...(kind === "all" ? {} : { kind }) });
  const loading = installed.data === null && !installed.error;
  return (
    <section aria-labelledby="your-plugins" className="min-w-0">
      <div className="mb-1 flex min-h-9 items-center justify-between gap-2 pointer-coarse:min-h-11">
        <h2 id="your-plugins" className="text-sm font-semibold">
          <T>Your plugins</T>
        </h2>
        {loading ? null : (
          <Button size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={showAll}>
            <T>Show all</T>
            <ArrowRightIcon aria-hidden className="rtl:rotate-180" />
          </Button>
        )}
      </div>
      {installed.data === null ? null : (
        <BrokenAccounts broken={brokenAccounts(installed.data)} onRetry={installed.refresh} />
      )}
      {installed.data === null ? (
        installed.error ? (
          <LoadFailed
            environmentLabel={environmentLabel}
            message={installed.error}
            onRetry={installed.refresh}
          />
        ) : (
          <LoadingRows loading={loading} />
        )
      ) : entries.length === 0 ? (
        <p className="flex flex-wrap items-center gap-2 py-2 text-sm text-muted-foreground">
          <T>Nothing added yet.</T>
          <AddPluginMenu {...props} quiet />
        </p>
      ) : (
        <>
          <ul className={GRID}>
            {entries.slice(0, FRONT_ROWS).map((entry, index) => (
              <Row
                key={entry.key}
                className={index >= FRONT_ROWS_NARROW ? WIDE_ROW : undefined}
                icon={yours.icon(entry)}
                name={entry.name}
                meta={yours.meta(entry)}
                onOpen={
                  entry.type === "plugin"
                    ? yours.openPlugin(entry)
                    : entry.type === "server"
                      ? () => yours.editServer(entry)
                      : showAll
                }
                action={<FrontAction entry={entry} yours={yours} />}
              />
            ))}
          </ul>
          {[
            { from: FRONT_ROWS_NARROW, className: "@xl:hidden" },
            { from: FRONT_ROWS, className: "hidden @xl:block" },
          ].map(({ from, className }) =>
            entries.length > from ? (
              <p key={from} className={cn("mt-2 text-xs text-muted-foreground", className)}>
                <InlineButton touchTarget="padded" onClick={showAll}>
                  {more(from)}
                </InlineButton>
              </p>
            ) : null,
          )}
        </>
      )}
      {yours.dialogs}
    </section>
  );
}

function Group({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="mb-1 text-sm font-semibold">{title}</h2>
      <ul className={cn(GRID, "items-start")}>{children}</ul>
    </section>
  );
}

function PluginRow({ entry, yours }: { readonly entry: PluginEntry; readonly yours: Yours }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const controls = (account: InstalledPlugin) => (
    <PluginAccountControls
      account={account}
      accountName={yours.accountName(account.targetId)}
      change={yours.change}
      onSetup={() => yours.setUp(account)}
      onUpdate={yours.update([account])}
      onOpen={yours.openPlugin(entry)}
    />
  );
  const [first] = entry.accounts;
  const count = entry.accounts.length;
  return (
    <Row
      icon={yours.icon(entry)}
      name={entry.name}
      meta={yours.meta(entry)}
      onOpen={yours.openPlugin(entry)}
      action={
        count === 1 ? (
          controls(first!)
        ) : (
          <Button
            size="compact"
            variant="ghost"
            className="pointer-coarse:h-11"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {gt`${plural(
              { count },
              { one: part`${{ count }} account`, other: part`${{ count }} accounts` },
            )}`}
            <ChevronDownIcon aria-hidden className={cn(expanded && "rotate-180")} />
          </Button>
        )
      }
    >
      {count > 1 && expanded ? (
        <ul className="m-0 list-none p-0 pb-2">
          {entry.accounts.map((account) => (
            <li
              key={`${account.targetId} ${account.pluginId}`}
              className="flex min-h-9 flex-wrap items-center gap-2 py-1"
            >
              <span dir="auto" className="min-w-24 flex-1 truncate text-xs">
                {yours.accountName(account.targetId)}
              </span>
              {controls(account)}
            </li>
          ))}
        </ul>
      ) : null}
    </Row>
  );
}

/** Everything this computer has, with its switches. */
export function YourPluginsPage(props: PluginsPageProps & { readonly kind: Kind }) {
  const gt = useGT();
  const { canManage, environmentLabel, kind, replace } = props;
  return (
    <div className="@container mx-auto w-full max-w-[90rem] px-5 pt-6 pb-16 sm:px-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="me-auto text-2xl font-semibold">
          <T>Your plugins</T>
        </h1>
        {canManage ? (
          <>
            <ToggleGroup
              aria-label={gt`What to show`}
              value={[kind]}
              onValueChange={(next) => {
                const [value] = next;
                // The switch only changes what is shown, so Back leaves the page.
                if (value === "all") replace({ view: "installed" });
                if (value === "connectors" || value === "skills") {
                  replace({ view: "installed", kind: value });
                }
              }}
            >
              <Toggle value="all" className="pointer-coarse:h-11">{gt({
                context: "plugin filter",
              })`All`}</Toggle>
              <Toggle value="connectors" className="pointer-coarse:h-11">{gt`Connectors`}</Toggle>
              <Toggle value="skills" className="pointer-coarse:h-11">{gt`Skills`}</Toggle>
            </ToggleGroup>
            <AddPluginMenu {...props} />
          </>
        ) : null}
      </div>
      {canManage ? (
        <YourGroups {...props} />
      ) : (
        <p className="mt-6 text-sm text-muted-foreground">
          {gt`This device may not change ${{ computer: environmentLabel }}, so it can't list what is installed.`}
        </p>
      )}
    </div>
  );
}

function YourGroups(props: PluginsPageProps & { readonly kind: Kind }) {
  const gt = useGT();
  const yours = useYourPlugins(props, props.kind);
  const { installed, groups } = yours;
  if (installed.data === null) {
    return (
      <div className="mt-6">
        {installed.error ? (
          <LoadFailed
            environmentLabel={props.environmentLabel}
            message={installed.error}
            onRetry={installed.refresh}
          />
        ) : (
          <LoadingRows loading />
        )}
      </div>
    );
  }
  const running = installed.data.running.length;
  const broken = brokenAccounts(installed.data);
  const empty =
    groups.plugins.length + groups.servers.length + groups.found.length + groups.skills.length ===
    0;
  return (
    <div className="mt-6 flex flex-col gap-10">
      {running > 0 || broken.length > 0 || installed.error ? (
        <div aria-live="polite" className="-mb-6 text-sm text-muted-foreground">
          {running > 0 ? (
            <p>
              {gt`${plural(
                { count: running },
                {
                  one: part`${{ count: running }} change is still running.`,
                  other: part`${{ count: running }} changes are still running.`,
                },
              )}`}
            </p>
          ) : null}
          <BrokenAccounts broken={broken} onRetry={installed.refresh} />
          {installed.error ? (
            <LoadFailed
              environmentLabel={props.environmentLabel}
              message={installed.error}
              onRetry={installed.refresh}
            />
          ) : null}
        </div>
      ) : null}
      {empty ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <T>Nothing added yet.</T>
          <AddPluginMenu {...props} quiet />
        </p>
      ) : null}
      {groups.plugins.length > 0 ? (
        <Group title={gt`Plugins`}>
          {groups.plugins.map((entry) => (
            <PluginRow key={entry.key} entry={entry} yours={yours} />
          ))}
        </Group>
      ) : null}
      {groups.servers.length > 0 ? (
        <Group title={gt`MCP servers`}>
          {groups.servers.map((entry) => (
            <Row
              key={entry.key}
              icon={yours.icon(entry)}
              name={entry.name}
              meta={yours.meta(entry)}
              onOpen={() => yours.editServer(entry)}
              action={
                <span className="flex shrink-0 items-center gap-2">
                  {entry.need === "sign-in" ? (
                    <McpServerSignIn environmentId={yours.environmentId} server={entry.name} />
                  ) : null}
                  <ChangeSwitch
                    checked={entry.config.enabled}
                    label={entry.name}
                    onToggle={(next) => yours.switchServer(entry, next)}
                  />
                  <MoreMenu name={entry.name}>
                    <MenuItem onClick={() => yours.editServer(entry)}>{gt`Edit`}</MenuItem>
                    {entry.gateway?.signIn === "signed-in" ? (
                      <MenuItem
                        onClick={() =>
                          void yours.commands
                            .signOut({ server: entry.name })
                            .then((result) => yours.report(result))
                        }
                      >
                        {gt`Sign out`}
                      </MenuItem>
                    ) : null}
                    <MenuItem variant="destructive" onClick={() => void yours.removeServer(entry)}>
                      {gt`Remove`}
                    </MenuItem>
                  </MoreMenu>
                </span>
              }
            />
          ))}
        </Group>
      ) : null}
      {groups.found.length > 0 ? (
        <Group title={gt`Found in your agents`}>
          {groups.found.map((server) => (
            <FoundRow key={server.name} server={server} yours={yours} />
          ))}
        </Group>
      ) : null}
      {groups.skills.length > 0 ? (
        <Group title={gt`Skills`}>
          {groups.skills.map((entry) => (
            <Row
              key={entry.key}
              icon={yours.icon(entry)}
              name={entry.name}
              meta={yours.meta(entry)}
              action={
                <span className="flex shrink-0 items-center gap-2">
                  <ChangeSwitch
                    checked={entry.on}
                    label={entry.name}
                    onToggle={(next) => yours.setSkill(entry.name, next)}
                  />
                  {entry.skill.addedHere ? (
                    <MoreMenu name={entry.name}>
                      <MenuItem
                        variant="destructive"
                        onClick={() => void yours.removeSkill(entry.name)}
                      >
                        {gt`Remove`}
                      </MenuItem>
                    </MoreMenu>
                  ) : null}
                </span>
              }
            />
          ))}
        </Group>
      ) : null}
      {yours.dialogs}
    </div>
  );
}

function FoundRow({ server, yours }: { readonly server: AgentMcpServer; readonly yours: Yours }) {
  const gt = useGT();
  const off = yours.settings?.disabledAgentMcpServers.includes(server.name) === true;
  const added = isAgentMcpServerInT3(server, yours.servers);
  const canAdd = server.transport !== undefined && !added;
  const meta = [
    formatAgentSourcesCompact(server.sources) || server.sources.map((s) => agentName(s.driver))[0],
    added ? gt`Added` : null,
    server.unsupported ? gt`Old connection type` : null,
    off ? gt({ context: "plugin state" })`Turned off` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Row
      icon={
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
          <McpServerIcon
            icon={server.icon}
            command={server.transport?.type === "stdio"}
            className="size-5"
          />
        </span>
      }
      name={server.name}
      meta={meta}
      action={
        canAdd || yours.canSwitchFound ? (
          <MoreMenu name={server.name}>
            {canAdd ? (
              <MenuItem onClick={() => yours.importServer(server)}>
                {gt`Use for every agent`}
              </MenuItem>
            ) : null}
            {yours.canSwitchFound ? (
              <MenuItem
                onClick={() =>
                  void yours.commands
                    .save({ setAgentMcpServerOff: { name: server.name, off: !off } })
                    .then((result) => yours.report(result))
                }
              >
                {off ? gt`Turn on` : gt`Turn off`}
              </MenuItem>
            ) : null}
          </MoreMenu>
        ) : null
      }
    />
  );
}
