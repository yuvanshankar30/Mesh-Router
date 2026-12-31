import { errorDisplayMessage } from "@meshrouter/client-runtime/errors";
import { msg, useGT, useMessages } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { ConnectionTraceId } from "./ConnectionTraceId";
import { SymbolView } from "../../components/ui/AppSymbol";
import { hasSavedBearerRoute, hostFreezeNotice } from "@meshrouter/client-runtime/connection";
import type { AtomCommandResult } from "@meshrouter/client-runtime/state/runtime";
import type { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@meshrouter/contracts/server";
import { useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import { lineLimit } from "../../lib/lineLimit";
import { LARGE_TEXT_SCALE } from "../../lib/typography";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { serverEnvironment } from "../../state/server";
import { environmentPresentations } from "../../state/presentation";
import { ConnectionDiagnosisDetails, useConnectionDiagnosis } from "./ConnectionDiagnosisDetails";
import { ConnectionFormField } from "./ConnectionFormField";
import { EnvironmentConnectionIcon } from "./ConnectionStatusDot";
import { environmentStatusText } from "./environmentStatusText";
import type { MessageResolver } from "../../i18n/messages";

function connectionStatusLabel(
  environment: ConnectedEnvironmentSummary,
  resolve: MessageResolver,
): string | null {
  if (!environment.isEnabled && environment.connectionState !== "unsupported") {
    return resolve(msg({ context: "environment is switched off" })`Off`);
  }
  return environmentStatusText(
    {
      phase: environment.connectionState,
      error: environment.connectionError,
      ...(environment.i18nConnectionError === undefined
        ? {}
        : { i18nError: environment.i18nConnectionError }),
      traceId: environment.connectionErrorTraceId,
    },
    resolve,
  );
}

export function ConnectionEnvironmentRow(props: {
  readonly environment: ConnectedEnvironmentSummary;
  readonly expanded: boolean;
  readonly opensDetails?: boolean;
  /** On the computer's own page, where the address is not cut. */
  readonly wholeAddress?: boolean;
  readonly onToggle: () => void;
  readonly onReconnect: (environmentId: EnvironmentId) => void;
  readonly onRemove: (environmentId: EnvironmentId) => void;
  readonly onSetEnabled: (environmentId: EnvironmentId, enabled: boolean) => void;
  readonly onSetPinned?: (environmentId: EnvironmentId, pinned: boolean) => void;
  readonly draftUrl?: string | undefined;
  readonly onDraftUrlChange?: (environmentId: EnvironmentId, url: string | undefined) => void;
  readonly onUpdate: (
    environmentId: EnvironmentId,
    updates: { readonly displayUrl: string },
  ) => Promise<AtomCommandResult<unknown, unknown>>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { fontScale } = useWindowDimensions();
  // Beside large text, the controls leave a name too little room for one word.
  const stacked = fontScale >= LARGE_TEXT_SCALE;
  const [localUrl, setLocalUrl] = useState(props.environment.displayUrl);
  const url = props.draftUrl ?? localUrl;
  const setUrl = (nextUrl: string) => {
    setLocalUrl(nextUrl);
    props.onDraftUrlChange?.(props.environment.environmentId, nextUrl);
  };
  const serverConfig = useAtomValue(
    serverEnvironment.configValueAtom(props.environment.environmentId),
  );
  const unsupported = props.environment.connectionState === "unsupported";
  const presentation = useAtomValue(
    environmentPresentations.presentationAtom(props.environment.environmentId),
  );
  const canRetry = presentation !== null && hasSavedBearerRoute(presentation.entry);
  const { diagnosis } = useConnectionDiagnosis(props.environment.environmentId, presentation);
  const enabled = props.environment.isEnabled && !unsupported;
  const statusLabel = connectionStatusLabel(props.environment, m);
  const statusTraceId = enabled ? props.environment.connectionErrorTraceId : null;
  const hasConnectionFailure = enabled && props.environment.connectionError !== null;
  const freeze = enabled
    ? hostFreezeNotice(props.environment.environmentLabel, serverConfig?.lastEventLoopStall, m)
    : null;
  const handleSave = async () => {
    const trimmedUrl = url.trim();
    const result = await props.onUpdate(props.environment.environmentId, {
      displayUrl: trimmedUrl,
    });
    if (AsyncResult.isSuccess(result)) {
      setLocalUrl(trimmedUrl);
      props.onDraftUrlChange?.(props.environment.environmentId, undefined);
      props.onToggle();
      return;
    }
    const error = Cause.squash(result.cause);
    Dialog.alert(
      gt`Could not update computer`,
      error instanceof Error
        ? (errorDisplayMessage(error, m) ?? error.message)
        : gt`The computer could not be updated.`,
    );
  };

  // The gate decides which computers there are and where; the switch above turns one off.
  const fixedAddress = props.environment.isGate || props.environment.isRelayManaged;
  const toggleLabel = props.opensDetails
    ? gt`Manage ${{ environment: props.environment.environmentLabel }}`
    : props.expanded
      ? gt`Collapse details for ${{ environment: props.environment.environmentLabel }}`
      : gt`Expand details for ${{ environment: props.environment.environmentLabel }}`;

  return (
    <View className="bg-grouped-card">
      <View
        className={cn("gap-3 px-4 py-3.5", stacked ? "items-stretch" : "flex-row items-center")}
      >
        <Pressable
          className={cn(
            "flex-row items-center gap-[16px] active:opacity-70",
            !stacked && "min-w-0 flex-1",
          )}
          accessibilityRole="button"
          accessibilityLabel={toggleLabel}
          onPress={props.onToggle}
        >
          <EnvironmentConnectionIcon
            kind={resolveEnvironmentMachineKind(serverConfig)}
            state={enabled || unsupported ? props.environment.connectionState : "available"}
          />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              textRole="rowTitle"
              className="text-foreground"
              numberOfLines={lineLimit(1, fontScale)}
            >
              {props.environment.environmentLabel}
            </Text>
            {!props.environment.isRelayManaged && props.environment.displayUrl.trim() ? (
              // Cut in the middle: the port at its end tells two servers on one computer apart.
              <Text
                textRole="rowDetail"
                className="text-foreground-muted"
                numberOfLines={
                  props.wholeAddress || props.expanded ? undefined : lineLimit(1, fontScale)
                }
                ellipsizeMode="middle"
              >
                {props.environment.displayUrl}
              </Text>
            ) : null}
            {diagnosis ? (
              <>
                <Text textRole="rowDetail" className="text-danger-foreground">
                  {diagnosis.headline}
                </Text>
                {diagnosis.retryAttempt !== null ? (
                  <Text textRole="rowDetail" className="text-foreground-muted">
                    {gt`Retrying · attempt ${{ attempt: diagnosis.retryAttempt }}`}
                  </Text>
                ) : null}
              </>
            ) : statusLabel ? (
              <Text
                textRole="rowDetail"
                className={cn(
                  hasConnectionFailure ? "text-danger-foreground" : "text-foreground-muted",
                )}
                numberOfLines={props.expanded ? undefined : lineLimit(2, fontScale)}
                selectable={props.expanded}
              >
                {statusLabel}
                {statusTraceId ? (
                  <ConnectionTraceId
                    traceId={statusTraceId}
                    tone={hasConnectionFailure ? "danger" : "muted"}
                    activation="longPress"
                  />
                ) : null}
              </Text>
            ) : null}
            {freeze ? (
              <Text
                textRole="rowDetail"
                className="text-warning-foreground"
                numberOfLines={props.expanded ? undefined : lineLimit(1, fontScale)}
              >
                {`${freeze.title}. ${freeze.description}`}
              </Text>
            ) : null}
          </View>
        </Pressable>

        <View className="flex-row items-center justify-end gap-3">
          {props.onSetPinned ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                props.environment.isPinned
                  ? gt`Unpin ${{ environment: props.environment.environmentLabel }}`
                  : gt`Pin ${{ environment: props.environment.environmentLabel }}`
              }
              accessibilityState={{ selected: props.environment.isPinned }}
              onPress={() =>
                props.onSetPinned?.(props.environment.environmentId, !props.environment.isPinned)
              }
              hitSlop={5}
              className="min-h-10 min-w-10 items-center justify-center rounded-xl active:opacity-65"
            >
              <SymbolView
                name="pin"
                size={15}
                tintColorClassName={
                  props.environment.isPinned ? "accent-foreground" : "accent-icon-muted"
                }
                type="monochrome"
              />
            </Pressable>
          ) : null}

          <ThemedSwitch
            accessibilityLabel={gt`Enable ${{ environment: props.environment.environmentLabel }}`}
            style={{ alignSelf: "center" }}
            disabled={unsupported && !canRetry}
            onValueChange={(next) => props.onSetEnabled(props.environment.environmentId, next)}
            value={enabled}
          />
          {!props.opensDetails ? (
            <Pressable
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              onPress={props.onToggle}
              style={{
                minWidth: 44,
                minHeight: 44,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SymbolView
                name="chevron.down"
                size={12}
                tintColorClassName="accent-icon-subtle"
                type="monochrome"
                style={{ transform: [{ rotate: props.expanded ? "180deg" : "0deg" }] }}
              />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Opens in place without a resize or fade: those animations held the details back for
          about half a second on slower Android phones. */}
      {props.expanded ? (
        <View className="gap-3 px-4 pb-4">
          {diagnosis ? (
            <ConnectionDiagnosisDetails
              hostLabel={props.environment.environmentLabel}
              diagnosis={diagnosis}
            />
          ) : null}
          {props.environment.isRelayManaged ? (
            <Text className="text-sm text-foreground-muted">
              {gt`Managed by ${{ product: "MeshRouter Connect" }}. Tunnel details update automatically.`}
            </Text>
          ) : props.environment.isGate ? null : (
            <ConnectionFormField
              label="URL"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="192.168.1.100:8080"
              value={url}
              onChangeText={setUrl}
            />
          )}

          <View className="flex-row items-center justify-end gap-2">
            {fixedAddress ? null : (
              <View className="flex-1">
                <Button
                  label={gt`Save`}
                  tone="primary"
                  fullWidth
                  onPress={() => {
                    void handleSave();
                  }}
                />
              </View>
            )}
            <IconButton
              accessibilityLabel={gt`Reconnect computer`}
              icon="arrow.clockwise"
              variant="tonal"
              disabled={!enabled}
              onPress={() => props.onReconnect(props.environment.environmentId)}
            />
            {props.environment.isGate ? null : (
              <IconButton
                accessibilityLabel={gt`Remove computer`}
                icon="trash"
                variant="danger"
                onPress={() => props.onRemove(props.environment.environmentId)}
              />
            )}
          </View>
        </View>
      ) : null}
    </View>
  );
}
