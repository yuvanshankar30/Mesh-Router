import { Button } from "../../components/ui/Button";
import { AuthSettingsWriteScope } from "@meshrouter/contracts/auth";
import type { EnvironmentId, RuntimeRequestId } from "@meshrouter/contracts/baseSchemas";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
} from "@meshrouter/contracts/providerPolicy";
import {
  type ApprovalTextPart,
  approvalTextParts,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PROJECT_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
} from "@meshrouter/client-runtime/state/thread-requests";
import { T, useGT, useMessages, plural, part as gtPart } from "gt-react-native";
import { type ComponentRef, Fragment, useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { RequestCard } from "../../components/ui/RequestCard";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { PendingApproval } from "@meshrouter/client-runtime/work-log/thread-feed";
import { useEnvironmentScope } from "../../state/session";
import {
  APPROVAL_ANSWER_GAP,
  APPROVAL_DENY_GAP,
  stacksApprovalAnswers,
} from "./pendingApprovalLayout";

export interface PendingApprovalCardProps {
  readonly environmentId: EnvironmentId;
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}

export function PendingApprovalCard(props: PendingApprovalCardProps) {
  const gt = useGT();
  const m = useMessages();
  const canRememberApproval = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const locale = useFormattingLocale();
  const options: ReadonlyArray<ProviderApprovalOption> = props.approval.options ?? [
    { decision: "accept", label: gt({ context: "verb, approves the request" })`Allow` },
    { decision: "acceptForSession", label: gt`Allow session` },
    {
      decision: "decline",
      label: gt({ context: "verb, rejects the approval request" })`Deny`,
    },
  ];
  const offered = options.filter((option) => option.scope !== "project" || canRememberApproval);
  const deny = offered.find((option) => option.decision === "decline");
  const allow = offered.find((option) => option.decision === "accept");
  const answers = [deny, allow].filter((option) => option !== undefined);
  const extras = offered.filter((option) => option !== deny && option !== allow);
  const warning = options.find((option) => option.warning)?.warning;
  const canRespond = props.approval.responseCapability === "live";
  const disabled = !canRespond || props.respondingApprovalId === props.approval.requestId;
  const { fontScale } = useWindowDimensions();
  const [rowWidth, setRowWidth] = useState(0);
  const [labelWidths, setLabelWidths] = useState<Readonly<Record<string, number>>>({});
  const stacked = stacksApprovalAnswers({
    fontScale,
    rowWidth,
    labelWidths: answers.map((option) => labelWidths[option.decision] ?? 0),
  });
  const [explanationOpen, setExplanationOpen] = useState(false);
  // MeshRouter's own question reads as the app asking: a plain sentence, then what it names.
  const { pushHooks } = props.approval;
  const detail =
    !pushHooks && props.approval.detail ? approvalTextParts(props.approval.detail) : null;
  const labelOf = (option: ProviderApprovalOption) =>
    option.scope === "project" ? m(PROJECT_APPROVAL_LABEL) : option.label;
  const answer = (option: ProviderApprovalOption) => (
    <Button
      label={labelOf(option)}
      tone={option === allow ? "primary" : "secondary"}
      disabled={disabled || !props.canOperateThread}
      onPress={() => void props.onRespond(props.approval.requestId, option.decision)}
      fullWidth
    />
  );
  return (
    <RequestCard
      icon="checkmark.shield"
      tone="warning"
      title={gt`Needs approval`}
      actions={
        <View style={{ gap: APPROVAL_ANSWER_GAP }}>
          {answers.length > 0 ? (
            <View
              style={
                stacked
                  ? { gap: APPROVAL_DENY_GAP }
                  : { flexDirection: "row", gap: APPROVAL_ANSWER_GAP }
              }
              onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
            >
              {/* Each label on one line, out of sight, to learn whether it fits half the row. */}
              <View
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                className="absolute inset-x-0 items-start opacity-0"
              >
                {answers.map((option) => (
                  <Text
                    key={option.decision}
                    numberOfLines={1}
                    className="font-mesh-medium"
                    onLayout={(event) => {
                      const { width } = event.nativeEvent.layout;
                      setLabelWidths((widths) => ({ ...widths, [option.decision]: width }));
                    }}
                  >
                    {labelOf(option)}
                  </Text>
                ))}
              </View>
              {answers.map((option) => (
                <View key={option.decision} className={stacked ? undefined : "min-w-0 flex-1"}>
                  {answer(option)}
                </View>
              ))}
            </View>
          ) : null}
          {extras.map((option) => (
            <Fragment key={option.decision}>{answer(option)}</Fragment>
          ))}
          {!props.canOperateThread ? (
            <Text className="font-sans text-xs text-foreground-muted">
              <T>This connection cannot respond to approvals.</T>
            </Text>
          ) : null}
        </View>
      }
    >
      <Text className="font-mesh-medium text-base text-foreground">
        {pushHooks
          ? m(PUSH_HOOKS_APPROVAL_QUESTION)
          : (props.approval.appName ?? props.approval.requestKind)}
      </Text>
      {pushHooks ? (
        <View className="gap-1.5">
          {pushHooksApprovalRows(pushHooks, m).map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two hooks may read alike
            <View key={index} className="gap-0.5">
              <Text className="font-sans text-xs text-foreground-muted">{row.label}</Text>
              <Text selectable className="font-sans text-sm leading-normal text-foreground">
                {row.name ? `${row.name}  ` : null}
                <Text className="font-mono text-sm text-foreground">{row.code}</Text>
              </Text>
            </View>
          ))}
        </View>
      ) : detail ? (
        <>
          <ApprovalTextScroll parts={detail.parts} />
          {detail.hiddenLength > 0 ? (
            <>
              <Text className="font-sans text-xs leading-normal text-warning-foreground">
                {gt`${plural(
                  { count: detail.hiddenLength },
                  {
                    one: gtPart`… ${{ hidden: detail.hiddenLength.toLocaleString(locale) }} character in the middle is not shown.`,
                    other: gtPart`… ${{ hidden: detail.hiddenLength.toLocaleString(locale) }} characters in the middle are not shown.`,
                  },
                )} The text ends with:`}
              </Text>
              <ApprovalTextScroll parts={detail.tail} fromEnd />
            </>
          ) : null}
        </>
      ) : null}
      {props.approval.reason ? (
        <Text className="font-sans text-xs leading-normal text-warning-foreground">
          {props.approval.reason}
        </Text>
      ) : null}
      {props.approval.fullAccessOverride ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: explanationOpen }}
          onPress={() => setExplanationOpen((open) => !open)}
        >
          <Text className="font-mesh-medium text-xs text-foreground-secondary underline">
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </Text>
          {explanationOpen ? (
            <Text className="mt-1 font-sans text-xs leading-normal text-foreground-muted">
              {fullAccessOverrideExplanation(props.approval.fullAccessOverride, m)}
            </Text>
          ) : null}
        </Pressable>
      ) : null}
      {!canRespond ? (
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          <T>
            The provider process for this request is no longer available. Interrupt or restart the
            run to continue.
          </T>
        </Text>
      ) : null}
      {warning ? (
        <Text className="font-sans text-xs leading-normal text-warning-foreground">{warning}</Text>
      ) : null}
    </RequestCard>
  );
}

/**
 * Approval text in a height-capped box that scrolls on its own, so long prompts never push
 * the approval buttons off-screen. When `fromEnd` is set, the box opens on its last line.
 */
function ApprovalTextScroll(props: {
  readonly parts: ReadonlyArray<ApprovalTextPart>;
  readonly fromEnd?: boolean;
}) {
  const box = useRef<ComponentRef<typeof ScrollView>>(null);
  return (
    <ScrollView
      ref={box}
      className="max-h-40 grow-0"
      nestedScrollEnabled
      alwaysBounceVertical={false}
      onContentSizeChange={
        props.fromEnd ? () => box.current?.scrollToEnd({ animated: false }) : undefined
      }
    >
      <ApprovalTextParts parts={props.parts} />
    </ScrollView>
  );
}

function ApprovalTextParts(props: { readonly parts: ReadonlyArray<ApprovalTextPart> }) {
  return (
    <Text className="font-sans text-sm leading-normal text-foreground-secondary">
      {props.parts.map((part, index) =>
        part.named ? (
          // Tinted only: a second font inside wrapped lines makes Android lay the text out shorter
          // than it draws, which cuts off its last lines.
          // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
          <Text key={index} className="text-warning-foreground">
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}
