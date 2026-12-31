import type { OrchestrationProjectShell } from "@meshrouter/contracts/orchestrationProject";
import type {
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItemStatus,
  OrchestrationV2Subagent,
} from "@meshrouter/contracts/orchestrationV2";
import type {
  ProviderDriverKind,
  ProviderInstanceId,
} from "@meshrouter/contracts/providerInstance";
import type { ServerProvider } from "@meshrouter/contracts/server";
import {
  resolveSubagentMetadata,
  subagentCardPreview,
} from "@meshrouter/client-runtime/state/subagent-display";
import { formatSelectedEffort } from "@meshrouter/client-runtime/state/thread-execution";
import { resolveSelectableModel } from "@meshrouter/shared/model";
import { getTraitsSpeedDisplay, TraitsSpeedIcon } from "./TraitsSpeed";
import { part, plural, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";
import {
  BotIcon,
  CheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  FolderIcon,
  GitBranchIcon,
  TerminalIcon,
} from "lucide-react";
import { ThreadHoverCard } from "../ThreadHoverCard";
import { MiddleTruncate } from "../ui/middle-truncate";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { deriveProviderInstanceEntries, shouldShowInstanceBadge } from "../../providerInstances";

export function SubagentTooltipContent(props: {
  title: string;
  agentType?: string | undefined;
  model: string | null;
  tokens?: number | null | undefined;
  toolCalls?: number | undefined;
  providerInstanceId: ProviderInstanceId;
  origin: OrchestrationV2Subagent["origin"];
  modelSelection?: OrchestrationV2Subagent["modelSelection"];
  provider?: ServerProvider | undefined;
  providers?: ReadonlyArray<ServerProvider> | undefined;
  driver?: ProviderDriverKind | undefined;
  elapsed?: ReactNode;
  parentThread?: Pick<OrchestrationV2ThreadShell, "projectId" | "worktreePath"> | undefined;
  childThread?:
    | Pick<OrchestrationV2ThreadShell, "branch" | "worktreePath" | "modelSelection">
    | undefined;
  parentProject?: Pick<OrchestrationProjectShell, "workspaceRoot"> | undefined;
  childProject?: Pick<OrchestrationProjectShell, "id" | "title" | "workspaceRoot"> | undefined;
  status: OrchestrationV2TurnItemStatus;
  result?: string | null | undefined;
  progress?: string | null | undefined;
  accountReason?: string | undefined;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const messages = useMessages();
  const childSelection =
    props.modelSelection ??
    (props.origin === "app_owned" ? props.childThread?.modelSelection : undefined);
  const {
    modelLabel,
    modelSlug,
    workspace: metadata,
  } = resolveSubagentMetadata(
    {
      ...props,
      modelSelection: props.model?.trim() ? props.modelSelection : childSelection,
    },
    messages,
  );
  const hasProjectRow =
    props.parentThread !== undefined &&
    props.childProject !== undefined &&
    props.childProject.id !== props.parentThread.projectId;
  const preview = subagentCardPreview(props);
  const providerModel = props.provider?.models.find((candidate) => candidate.slug === modelSlug);
  const childModel = props.provider
    ? (resolveSelectableModel(
        props.provider.driver,
        childSelection?.model,
        props.provider.models,
      ) ?? childSelection?.model.trim())
    : childSelection?.model.trim();
  const provider = props.provider;
  const matchingSelection =
    childModel === modelSlug && childSelection?.instanceId === props.providerInstanceId
      ? childSelection
      : undefined;
  const effort = formatSelectedEffort(
    matchingSelection,
    providerModel?.capabilities?.optionDescriptors,
  );
  const speed = provider
    ? providerModel?.capabilities?.optionDescriptors
        ?.map((descriptor) => {
          const saved = matchingSelection?.options?.find((option) => option.id === descriptor.id);
          if (
            descriptor.id === "fastMode" &&
            descriptor.type === "boolean" &&
            typeof saved?.value === "boolean"
          ) {
            return getTraitsSpeedDisplay(
              {
                ...descriptor,
                currentValue: saved.value,
              },
              messages,
            );
          }
          if (
            descriptor.id === "serviceTier" &&
            descriptor.type === "select" &&
            typeof saved?.value === "string" &&
            descriptor.options.some((option) => option.id === saved.value)
          ) {
            return getTraitsSpeedDisplay(
              {
                ...descriptor,
                currentValue: saved.value,
              },
              messages,
            );
          }
          return null;
        })
        .find(Boolean)
    : undefined;
  const driver = props.provider?.driver ?? props.driver;
  const entries = deriveProviderInstanceEntries(props.providers ?? []);
  const entry = entries.find((candidate) => candidate.instanceId === props.provider?.instanceId);
  const showInstanceBadge = entry !== undefined && shouldShowInstanceBadge(entry, entries);
  const working = ["running", "in_progress", "pending", "waiting"].includes(props.status);
  const failed = ["failed", "error"].includes(props.status);
  const StatusIcon = working
    ? CircleDashedIcon
    : failed
      ? CircleXIcon
      : props.status === "completed"
        ? CheckIcon
        : CircleDashedIcon;
  return (
    <ThreadHoverCard title={props.title}>
      <div className="flex min-w-0 items-center gap-2">
        {driver ? (
          <ProviderInstanceIcon
            driverKind={driver}
            displayName={entry?.displayName ?? props.provider?.displayName ?? driver}
            accentColor={entry?.accentColor}
            acpRegistryIconUrl={props.provider?.iconUrl}
            apiProviderId={props.provider?.apiProvider?.id}
            showBadge={showInstanceBadge && entry?.accentColor !== undefined}
            badgeContent="none"
            badgeClassName="h-2 min-w-2 px-0"
            iconClassName="size-3 shrink-0 opacity-60"
          />
        ) : (
          <BotIcon className="size-3 shrink-0" />
        )}
        <span className="inline-flex min-w-0 items-center gap-1 text-foreground/75">
          <span className="min-w-0 truncate">
            {[props.agentType, modelLabel, showInstanceBadge ? entry.displayName : null]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {effort || speed?.speedIcon ? (
            <span className="inline-flex shrink-0 items-center gap-1">
              {effort ? " · " : null}
              {speed?.speedIcon && provider ? (
                <TraitsSpeedIcon provider={provider.driver} speedIcon={speed.speedIcon} size="xs" />
              ) : null}
              {effort}
            </span>
          ) : null}
        </span>
      </div>
      <div className="flex min-w-0 items-center justify-between gap-4">
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-sm font-medium capitalize",
            working
              ? "text-info"
              : failed
                ? "text-error"
                : props.status === "completed"
                  ? "text-success"
                  : "text-muted-foreground",
          )}
        >
          <StatusIcon aria-hidden className="size-3 shrink-0" />
          {props.status === "idle"
            ? gt({ context: "subagent status" })`idle`
            : props.status === "pending"
              ? gt({ context: "subagent status" })`pending`
              : props.status === "running"
                ? gt({ context: "subagent status" })`running`
                : props.status === "waiting"
                  ? gt({ context: "subagent status" })`waiting`
                  : props.status === "completed"
                    ? gt({ context: "subagent status" })`completed`
                    : props.status === "failed"
                      ? gt({ context: "subagent status" })`failed`
                      : props.status === "cancelled" || props.status === "interrupted"
                        ? gt({ context: "subagent status" })`stopped`
                        : (props.status as string).replaceAll("_", " ")}
        </span>
        {props.elapsed}
      </div>
      {props.tokens ? (
        <div className="tabular-nums">
          {props.toolCalls
            ? gt`${{ tokens: formatContextWindowTokens(props.tokens, locale) }} tokens · ${plural(
                { count: props.toolCalls },
                {
                  one: part`${{ count: props.toolCalls }} tool call`,
                  other: part`${{ count: props.toolCalls }} tool calls`,
                },
              )}`
            : gt`${{ tokens: formatContextWindowTokens(props.tokens, locale) }} tokens`}
        </div>
      ) : null}
      {props.accountReason ? (
        <p dir="auto" className="text-pretty wrap-anywhere">
          {props.accountReason}
        </p>
      ) : null}
      {metadata.map(({ label, value }, index) => {
        const Icon =
          props.childThread?.branch && !(hasProjectRow && index === 0) ? GitBranchIcon : FolderIcon;
        return (
          <div key={label} className="flex min-w-0 items-center gap-2">
            <Icon aria-hidden className="size-3 shrink-0" />
            <span className="sr-only">{label}</span>
            <MiddleTruncate value={value} className="flex" showTitle={false} />
          </div>
        );
      })}
      {preview ? (
        <div className="flex min-w-0 items-center gap-2">
          <TerminalIcon aria-hidden className="size-3 shrink-0" />
          <MiddleTruncate value={preview} className="flex" showTitle={false} />
        </div>
      ) : null}
    </ThreadHoverCard>
  );
}
