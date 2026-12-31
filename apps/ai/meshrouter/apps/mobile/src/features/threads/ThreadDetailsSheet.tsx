import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { resolveCheckoutBranch } from "@meshrouter/client-runtime/checkout-branch";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@meshrouter/client-runtime/state/context-window";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceBadges,
  resolveProviderInstanceDisplayName,
} from "@meshrouter/client-runtime/state/provider-instance-display";
import { atomCommandFailureMessage } from "@meshrouter/client-runtime/state/runtime";
import { projectMcpServerConfigs } from "@meshrouter/client-runtime/tools-settings";
import {
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
} from "@meshrouter/contracts/auth";
import { EnvironmentId, ThreadId } from "@meshrouter/contracts/baseSchemas";
import { EDITORS, type EditorId } from "@meshrouter/contracts/editor";
import type { VcsStatusResult } from "@meshrouter/contracts/git";
import type { ProjectScript } from "@meshrouter/contracts/project";
import { resolveEnvironmentMachineKind } from "@meshrouter/contracts/server";
import { isAgentMcpServerOff } from "@meshrouter/shared/agentTools";
import { formatBytes } from "@meshrouter/shared/formatBytes";
import { resolveProjectScripts } from "@meshrouter/shared/projectScripts";
import { formatTokens } from "@meshrouter/shared/usageFormat";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProviderInstanceIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { filesystemEnvironment } from "../../state/filesystem";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useComposerDraftSettings } from "../../state/use-composer-drafts";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { useThreadSelection } from "../../state/use-thread-selection";
import { vcsEnvironment } from "../../state/vcs";
import { fileRoutePathSegments, resolveWorkspaceRelativeFilePath } from "../files/filePath";
import { pushSettingsPage } from "../settings/settings-navigation";
import { ThreadRepositoryRows } from "./git/ThreadRepositoryRows";
import { McpSignInSheet, type McpSignInTarget } from "./McpSignInSheet";
import { mcpSignInNotices, threadOutputs, type McpSignInNotice } from "./threadDetails";
import { ThreadDetailsChanges } from "./ThreadDetailsChanges";
import { DetailRow, DetailSection, DetailSectionAction, DetailText } from "./ThreadDetailsRow";
import { ThreadDetailsTasks } from "./ThreadDetailsTasks";
import { ThreadLocalServers } from "./ThreadLocalServers";
import { RUNTIME_MODE_CHOICES } from "./thread-settings-options";
import { useRunProjectScript } from "./useRunProjectScript";

const OUTPUTS_SHOWN = 5;
const IMAGE_PATH = /\.(png|jpe?g|gif|webp|heic|svg)$/i;

const fileName = (path: string) =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop() || path;

type Target = { readonly environmentId: string; readonly threadId: string };

/** Everything about one chat: where it runs, what it made, changed and still has running. */
export function ThreadDetailsSheet({ route }: StaticScreenProps<Target>) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const target = {
    environmentId: EnvironmentId.make(route.params.environmentId),
    threadId: ThreadId.make(route.params.threadId),
  };
  const { selectedThread } = useThreadSelection();
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={gt`Details`} onClose={() => navigation.goBack()} />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="pt-1"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          {selectedThread === null ? null : <ThreadDetailsSections target={target} />}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

function ThreadDetailsSections({
  target,
}: {
  readonly target: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
}) {
  const navigation = useNavigation();
  const { selectedThread: thread, selectedThreadProject: project } = useThreadSelection();
  const { selectedThreadCwd: cwd } = useSelectedThreadWorktree();
  // Held through streamed text, so a long answer does not rescan the chat for every word.
  const structure = useQuietThreadStructure(target);
  // A No project chat's folder sits in the shared scratch root, so it gets no git.
  const offersGit = project !== null && project.isScratch !== true && cwd !== null;
  const gitStatus = useEnvironmentQuery(
    offersGit
      ? vcsEnvironment.status({ environmentId: target.environmentId, input: { cwd } })
      : null,
  );
  const tracked = project?.trackedFolders?.length ?? 0;
  // A worktree chat reaches tracked repositories only through its own task folder.
  const taskFolderQuery = useEnvironmentQuery(
    thread?.worktreePath && tracked > 0
      ? filesystemEnvironment.taskFolder({
          environmentId: target.environmentId,
          input: { worktreePath: thread.worktreePath },
        })
      : null,
  );
  const taskFolder = taskFolderQuery.data?.taskFolder ?? null;
  if (!thread) return null;
  // A page replaces the sheet, so back returns to the chat.
  const openPage = (name: string, params: object) =>
    navigation.dispatch(StackActions.replace(name, params));
  const projection = structure?.projection ?? null;
  // Until the status arrives, as while the computer is offline, the chat's own record decides.
  const isRepo =
    offersGit && (gitStatus.data?.isRepo ?? (thread.worktreePath ?? thread.branch) != null);
  // Discovered repositories are listed once the chat works in them; these someone added.
  const folders = (project?.trackedFolders ?? [])
    .filter((folder) => !folder.discovered)
    .map((folder) => folder.path);
  return (
    <>
      <EnvironmentSection
        openPage={openPage}
        isRepo={isRepo}
        gitStatus={gitStatus.data}
        folders={
          offersGit ? (
            <ThreadRepositoryRows
              threadRef={target}
              projectId={project.id}
              threadCwd={cwd}
              taskFolder={taskFolder}
              reachesTracked={tracked > 0 && (thread.worktreePath === null || taskFolder !== null)}
              onTaskFolderChange={taskFolderQuery.refresh}
              explainsEmpty={false}
              inline={{ folders }}
              onOpen={(section) =>
                openPage("GitOverview", {
                  ...routeParams(target),
                  repositoryCwd: section.cwd,
                  repositoryName: section.name,
                })
              }
            />
          ) : (
            folders.map((path) => (
              <DetailRow key={path} icon="folder" label={path} ellipsize="middle" />
            ))
          )
        }
      />
      <ThreadLocalServers
        {...target}
        onOpen={(url) =>
          openPage("ThreadLocalPreview", { environmentId: String(target.environmentId), url })
        }
      />
      <ContextSection projection={projection} />
      <ConnectorsSection projection={projection} />
      <OutputsSection projection={projection} openPage={openPage} />
      <ThreadDetailsChanges
        status={gitStatus.data}
        canReview={isRepo || (offersGit && tracked > 0)}
        onReview={() => openPage("ThreadReview", target)}
      />
      <ThreadDetailsTasks target={target} />
    </>
  );
}

const routeParams = (target: { readonly environmentId: string; readonly threadId: string }) => ({
  environmentId: String(target.environmentId),
  threadId: String(target.threadId),
});

type OpenPage = (name: string, params: object) => void;
type Projection = NonNullable<ReturnType<typeof useQuietThreadStructure>>["projection"];

function EnvironmentSection(props: {
  readonly openPage: OpenPage;
  readonly isRepo: boolean;
  /** Null until it arrives. */
  readonly gitStatus: VcsStatusResult | null;
  /** The other folders and repositories the chat works in. */
  readonly folders: ReactNode;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { selectedThread: thread, selectedThreadProject: project } = useThreadSelection();
  const { selectedThreadCwd: cwd } = useSelectedThreadWorktree();
  const environmentId = thread!.environmentId;
  const threadId = thread!.id;
  const threadKey = `${environmentId}:${threadId}`;
  const { presentation } = useEnvironmentPresentation(environmentId);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const phase = presentation?.connection.phase;
  const connected = phase === "connected";
  const load = useEnvironmentQuery(
    connected ? serverEnvironment.liveHostResources({ environmentId, input: {} }) : null,
  ).data;
  const { isRepo } = props;
  const draft = useComposerDraftSettings(threadKey);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canRunScripts = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const runScript = useRunProjectScript({
    thread,
    project,
    detailWorktreePath: thread!.worktreePath ?? null,
    openTerminal: (terminalId) =>
      props.openPage("ThreadTerminal", {
        environmentId: String(environmentId),
        threadId: String(threadId),
        terminalId,
      }),
  });

  const modelSelection = draft.modelSelection ?? thread!.modelSelection;
  const provider = serverConfig?.providers.find(
    (entry) => entry.instanceId === modelSelection.instanceId,
  );
  const providerBadgeText = provider
    ? resolveProviderInstanceBadges(
        (serverConfig?.providers ?? []).map((entry) => ({
          instanceId: entry.instanceId,
          displayName: resolveProviderInstanceDisplayName(entry),
          driverKind: entry.driver,
          apiProviderId: entry.apiProvider?.id,
          accentColor: normalizeProviderAccentColor(
            entry.accentColor ??
              serverConfig?.settings.providerInstances[entry.instanceId]?.accentColor,
          ),
          enabled: entry.enabled,
        })),
      ).get(provider.instanceId)
    : undefined;
  const providerAccentColor = provider
    ? normalizeProviderAccentColor(
        provider.accentColor ??
          serverConfig?.settings.providerInstances[provider.instanceId]?.accentColor,
      )
    : undefined;
  const model =
    provider?.models.find((entry) => entry.slug === modelSelection.model)?.name ??
    modelSelection.model;
  const account = provider?.displayName ?? provider?.driver ?? null;
  const runtimeMode = draft.runtimeMode ?? thread!.runtimeMode;
  const mode = RUNTIME_MODE_CHOICES.find((choice) => choice.mode === runtimeMode);
  const scripts: ReadonlyArray<ProjectScript> =
    canRunScripts && project?.workspaceRoot && serverConfig
      ? resolveProjectScripts(serverConfig.settings, project)
      : [];
  const editors = EDITORS.filter((editor) => serverConfig?.availableEditors.includes(editor.id));
  const checkoutBranch = resolveCheckoutBranch(props.gitStatus, thread!.branch ?? null);
  const branch = checkoutBranch ?? (props.gitStatus?.isRepo ? gt`Detached HEAD` : null);
  const openSettings = () =>
    navigation.dispatch(
      StackActions.push("ThreadSettingsSheet", {
        environmentId,
        threadId,
        draftKey: threadKey,
      }),
    );
  const openBranches = () =>
    navigation.navigate("GitBranches", {
      environmentId: String(environmentId),
      threadId: String(threadId),
    });
  const openEditor = async (editor: EditorId) => {
    if (cwd === null) return;
    const result = await openInEditor({ environmentId, input: { cwd, editor } });
    if (result._tag === "Failure") {
      const label = EDITORS.find((entry) => entry.id === editor)?.label ?? editor;
      Dialog.alert(gt`Open in ${{ editor: label }}`, atomCommandFailureMessage(result, m));
    }
  };
  const openFiles =
    project?.workspaceRoot === undefined
      ? undefined
      : () => props.openPage("ThreadFiles", { environmentId, threadId });

  return (
    <DetailSection title={gt`Computer`} first>
      <DetailRow
        key="computer"
        leading={
          <EnvironmentMachineSymbol
            kind={resolveEnvironmentMachineKind(serverConfig)}
            size={19}
            tintColorClassName="accent-icon"
          />
        }
        label={presentation?.entry.target.label ?? serverConfig?.environment.label ?? environmentId}
        detail={
          connected
            ? gt`Online`
            : phase === "connecting" || phase === "reconnecting"
              ? gt`Connecting…`
              : gt`Offline`
        }
      />
      {connected && load ? (
        <DetailRow
          key="load"
          icon="chart.bar.xaxis"
          label={
            load.cpuUtilization === null
              ? gt`Memory ${{ used: formatBytes(load.totalMemoryBytes - load.availableMemoryBytes) }} / ${{ total: formatBytes(load.totalMemoryBytes) }}`
              : gt`CPU ${{ cpu: Math.round(load.cpuUtilization * 100) }}% · Memory ${{ used: formatBytes(load.totalMemoryBytes - load.availableMemoryBytes) }} / ${{ total: formatBytes(load.totalMemoryBytes) }}`
          }
        />
      ) : null}
      {project && project.isScratch !== true ? (
        <DetailRow
          key="project"
          icon="folder"
          label={project.workspaceRoot}
          ellipsize="middle"
          onPress={openFiles}
        />
      ) : null}
      {props.folders}
      {isRepo ? (
        <DetailRow
          key="checkout"
          icon="square.on.square"
          label={thread!.worktreePath ? gt`Worktree` : gt`Current checkout`}
          detail={thread!.worktreePath ? fileName(thread!.worktreePath) : undefined}
          onPress={openBranches}
        />
      ) : null}
      {isRepo && branch !== null ? (
        <DetailRow
          key="branch"
          icon="arrow.triangle.branch"
          label={branch}
          ellipsize="middle"
          onPress={openBranches}
        />
      ) : null}
      {isRepo ? (
        <DetailRow
          key="git"
          icon="point.topleft.down.curvedto.point.bottomright.up"
          label={gt`Git actions`}
          onPress={() =>
            props.openPage("GitOverview", {
              environmentId: String(environmentId),
              threadId: String(threadId),
            })
          }
        />
      ) : null}
      <DetailRow
        key="model"
        leading={
          <ProviderInstanceIcon
            provider={provider?.driver}
            apiProviderId={provider?.apiProvider?.id}
            displayName={
              provider ? resolveProviderInstanceDisplayName(provider) : (account ?? model)
            }
            accentColor={providerAccentColor}
            showBadge={providerBadgeText !== undefined}
            badgeText={providerBadgeText}
            iconUrl={provider?.iconUrl}
            surfaceClassName="border-grouped-card"
            size={18}
          />
        }
        label={[account, model].filter(Boolean).join(" · ")}
        ellipsize="middle"
        onPress={openSettings}
      />
      {mode ? (
        <DetailRow
          key="mode"
          icon="checkmark.shield"
          label={m(mode.label)}
          onPress={openSettings}
        />
      ) : null}
      <DetailRow
        key="usage"
        icon="timer"
        label={gt`Usage limits`}
        onPress={() => pushSettingsPage(navigation, "SettingsUsage")}
      />
      {canOperate && cwd !== null && editors.length === 1 ? (
        <DetailRow
          key="editor"
          icon="desktopcomputer"
          label={gt`Open in ${{ editor: editors[0]!.label }}`}
          onPress={() => void openEditor(editors[0]!.id)}
        />
      ) : null}
      {canOperate && cwd !== null && editors.length > 1 ? (
        <Menu
          key="editor"
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Open in editor`}
          actions={editors.map((editor) => ({ id: editor.id, title: editor.label }))}
          onPressAction={({ nativeEvent }) => void openEditor(nativeEvent.event as EditorId)}
        >
          <DetailRow icon="desktopcomputer" label={gt`Open in editor`} />
        </Menu>
      ) : null}
      {scripts.map((script) => (
        <DetailRow
          key={`script:${script.id}`}
          icon="play"
          label={script.name}
          onPress={() => runScript(script)}
        />
      ))}
    </DetailSection>
  );
}

function ContextSection({ projection }: { readonly projection: Projection | null }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  if (projection === null) return null;
  const providerThread = projection.providerThreads.find(
    (entry) => entry.id === projection.thread.activeProviderThreadId,
  );
  const usage = deriveLatestContextWindowSnapshot(
    projection.visibleTurnItems,
    latestProviderTurnTokenUsage(keptProviderTurns(projection), projection, providerThread),
    providerThread,
  );
  if (usage === null) return null;
  const used = formatTokens(usage.usedTokens, locale);
  const percent = usage.usedPercentage === null ? null : Math.round(usage.usedPercentage);
  return (
    <DetailSection title={gt`Context`}>
      <View
        accessible
        accessibilityLabel={
          percent === null ? gt`${{ used }} tokens` : gt`${{ percent }}% of context used`
        }
        className="gap-2 px-4 pb-2"
      >
        <View className="flex-row justify-between gap-3">
          <Text textRole="body" className="shrink text-foreground" numberOfLines={1}>
            {percent === null ? gt`${{ used }} tokens` : gt`${{ percent }}% of context used`}
          </Text>
          {usage.maxTokens != null ? (
            <Text textRole="footnote" className="tabular-nums text-foreground-muted">
              {used} / {formatTokens(usage.maxTokens, locale)}
            </Text>
          ) : null}
        </View>
        {percent !== null ? (
          <View className="h-1.5 overflow-hidden rounded-full bg-border">
            <View className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
          </View>
        ) : null}
      </View>
    </DetailSection>
  );
}

/** The servers among these notices that haven't been signed in to since, one name per line. */
const signedInServersAtom = Atom.family((key: string) => {
  const [environmentId, notices] = JSON.parse(key) as [EnvironmentId, McpSignInNotice[]];
  return Atom.make((get) =>
    notices
      .filter(({ threadId, server, noticeAt }) =>
        get(threadEnvironment.mcpSignedInAtom(environmentId, { threadId, server, noticeAt })),
      )
      .map((notice) => notice.server)
      .join("\n"),
  );
});

function ConnectorsSection({ projection }: { readonly projection: Projection | null }) {
  const navigation = useNavigation();
  const gt = useGT();
  const { selectedThread: thread } = useThreadSelection();
  const environmentId = thread!.environmentId;
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canSignIn = useAtomValue(threadEnvironment.mcpSignInStart.permissionAtom(environmentId));
  const [signIn, setSignIn] = useState<McpSignInTarget | null>(null);
  const [open, setOpen] = useState(false);
  const notices =
    projection === null
      ? []
      : mcpSignInNotices(projection.visibleTurnItems, projection.thread.activeProviderThreadId);
  const signedIn = useAtomValue(
    signedInServersAtom(JSON.stringify([environmentId, notices])),
  ).split("\n");
  const settings = serverConfig?.settings;
  if (!settings) return null;

  const provider = serverConfig.providers.find(
    (entry) => entry.instanceId === thread!.modelSelection.instanceId,
  );
  /** Server name to the sign-in it can start here, or null when only Settings can fix it. */
  const attention = new Map<string, McpSignInTarget | null>();
  for (const failure of provider?.mcpStartupFailures ?? []) {
    if (failure.projectId !== null && failure.projectId !== thread!.projectId) continue;
    attention.set(
      failure.name,
      failure.signIn?.threadId === thread!.id ? { ...failure.signIn, server: failure.name } : null,
    );
  }
  for (const { server, threadId, providerThreadId } of notices) {
    if (signedIn.includes(server) || settings.dismissedMcpSignIns?.includes(server)) continue;
    attention.set(server, { threadId, providerThreadId, server });
  }
  for (const name of attention.keys()) {
    if (isAgentMcpServerOff(settings, name)) attention.delete(name);
  }

  const configured = new Set(
    Object.entries(settings.mcpServers)
      .filter(([, server]) => server.enabled)
      .map(([name]) => name),
  );
  for (const [name, server] of Object.entries(
    projectMcpServerConfigs(settings, thread!.projectId),
  )) {
    if (server.enabled) configured.add(name);
  }
  const names = new Set([...attention.keys(), ...configured]);
  if (names.size === 0) return null;
  const count = attention.size;
  const openTools = () => pushSettingsPage(navigation, "SettingsTools");

  return (
    <>
      <DetailSection
        title={
          <RowPressable
            accessibilityRole="button"
            accessibilityState={count > 0 ? { expanded: open } : {}}
            onPress={count > 0 ? () => setOpen(!open) : openTools}
            className="active:bg-row-hover"
          >
            <View className="min-h-11 flex-row items-center gap-2 px-4 pt-2">
              <Text textRole="footnote" className="font-mesh-medium text-foreground-muted">
                {gt`Connectors`}
              </Text>
              <SymbolView
                name={count > 0 && open ? "chevron.down" : "chevron.right"}
                size={11}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
              <View className="flex-1" />
              {count > 0 ? (
                <DetailText>
                  {gt`${plural(
                    { count },
                    {
                      one: part`${{ count }} needs attention`,
                      other: part`${{ count }} need attention`,
                    },
                  )}`}
                </DetailText>
              ) : null}
            </View>
          </RowPressable>
        }
      >
        {count > 0 && open ? (
          <>
            {[...attention].map(([name, target]) => (
              <DetailRow
                key={name}
                icon="exclamationmark.circle"
                label={name}
                detail={target && canSignIn ? gt`Sign in` : undefined}
                onPress={target && canSignIn ? () => setSignIn(target) : openTools}
              />
            ))}
            <DetailRow
              key="settings:tools"
              icon="cable.connector"
              label={gt`MCP servers`}
              onPress={openTools}
            />
          </>
        ) : null}
      </DetailSection>
      {signIn ? (
        <McpSignInSheet
          environmentId={environmentId}
          target={signIn}
          onClose={() => setSignIn(null)}
        />
      ) : null}
    </>
  );
}

function OutputsSection(props: {
  readonly projection: Projection | null;
  readonly openPage: OpenPage;
}) {
  const gt = useGT();
  const { selectedThread: thread } = useThreadSelection();
  const { selectedThreadCwd: cwd } = useSelectedThreadWorktree();
  const [showAll, setShowAll] = useState(false);
  const outputs = props.projection === null ? [] : threadOutputs(props.projection.visibleTurnItems);
  if (outputs.length === 0) return null;
  const params = routeParams({ environmentId: thread!.environmentId, threadId: thread!.id });
  return (
    <DetailSection
      title={gt`Outputs`}
      trailing={
        outputs.length > OUTPUTS_SHOWN ? (
          <DetailSectionAction
            label={showAll ? gt`Show less` : gt`Show more`}
            onPress={() => setShowAll(!showAll)}
          />
        ) : undefined
      }
    >
      {(showAll ? outputs : outputs.slice(0, OUTPUTS_SHOWN)).map((output) =>
        output.kind === "file" ? (
          <DetailRow
            key={output.key}
            icon={IMAGE_PATH.test(output.path) ? "photo" : "doc.text"}
            label={fileName(output.path)}
            ellipsize="middle"
            accessibilityLabel={output.path}
            onPress={() =>
              props.openPage("ThreadFile", {
                ...params,
                path: fileRoutePathSegments(
                  resolveWorkspaceRelativeFilePath(cwd, output.path) ?? output.path,
                ),
              })
            }
          />
        ) : (
          <DetailRow
            key={output.key}
            icon={output.attachment.type === "image" ? "photo" : "doc"}
            label={output.attachment.name}
            ellipsize="middle"
            onPress={() =>
              props.openPage("ThreadAttachment", {
                ...params,
                attachmentId: output.attachment.id,
                name: output.attachment.name,
                mimeType: output.attachment.mimeType,
                sizeBytes: String(output.attachment.sizeBytes),
              })
            }
          />
        ),
      )}
    </DetailSection>
  );
}
