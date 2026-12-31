import { HStack, Image, ProgressView, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  accessibilityLabel,
  containerBackground,
  environment,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  progressViewStyle,
  tint,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { SubscriptionUsageSnapshot as SubscriptionUsageProps } from "./subscriptionUsageSnapshot";

type UsageConfiguration = {
  codexPeriod?: "auto" | "session" | "weekly";
  claudePeriod?: "auto" | "session" | "weekly";
};

function SubscriptionUsage(
  props: SubscriptionUsageProps,
  widgetEnvironment: WidgetEnvironment<UsageConfiguration> & {
    showsContainerBackground?: boolean;
  },
) {
  "widget";
  // The extension evaluates this function without the app's module scope.
  const family = widgetEnvironment.widgetFamily;
  // Gallery snapshots can render an old timeline entry after it has expired.
  const now = Math.max(widgetEnvironment.date?.getTime() ?? 0, Date.now());
  const accessory = family === "accessoryRectangular";
  const compact =
    family === "systemSmall" || accessory || widgetEnvironment.levelOfDetail === "simplified";
  // How many accounts fit.
  const limit = compact ? 2 : family === "systemExtraLarge" ? 8 : family === "systemLarge" ? 7 : 3;
  const monochrome =
    widgetEnvironment.widgetRenderingMode !== "fullColor" || widgetEnvironment.isLuminanceReduced;
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark"
      ? mode
      : widgetEnvironment.colorScheme === "dark"
        ? "dark"
        : "light";
  // StandBy can remove the card even in full color; text must then follow the host.
  const palette =
    !accessory && !monochrome && widgetEnvironment.showsContainerBackground !== false
      ? props.theme?.[appearance]
      : undefined;
  const primary = palette?.foreground ?? "primary";
  const secondary = palette?.secondary ?? "secondary";
  // English until the app publishes its first snapshot in the UI language.
  const text = props.text ?? {
    refresh: "Open MeshRouter to refresh",
    noSessionLimit: "No 5-hour limit reported",
    noWeeklyLimit: "No weekly limit reported",
    noLimits: "No subscription limits available.",
    asOf: "As of {time}",
    nextReset: "Next reset {time}",
    tapToConnect: "Tap to connect in MeshRouter",
    windowAccessibility: "{provider}, {window}, {remaining} percent remaining. {reset}. {detail}.",
    moreInApp: {} as Record<string, string>,
  };
  const providers = props.providers ?? [
    // oxlint-disable-next-line meshrouter/no-untranslated-copy -- widget fallback until the app publishes translated text
    { name: "Codex", detail: "Open MeshRouter to connect", windows: [], expiresAt: 0 },
    // oxlint-disable-next-line meshrouter/no-untranslated-copy -- widget fallback until the app publishes translated text
    { name: "Claude", detail: "Open MeshRouter to connect", windows: [], expiresAt: 0 },
  ];

  type Cell = { label: string; remaining: number; reset?: string | undefined };
  type Account = {
    provider: string;
    name: string;
    detail: string;
    /** Whether the widget shows both the 5-hour and the weekly limit, not one the person chose. */
    both: boolean;
    /** Its numbers are too old to show, although another account's are not. */
    stale: boolean;
    checkedAt?: number | undefined;
    session?: Cell;
    weekly?: Cell;
    others: Cell[];
  };
  const accounts: Account[] = [];
  const notes: { provider: string; detail: string }[] = [];
  for (const provider of [...providers].sort((a, b) => a.name.localeCompare(b.name))) {
    const stale = provider.windows.length > 0 && now >= provider.expiresAt;
    const period =
      widgetEnvironment.configuration?.[
        provider.name === "Claude" ? "claudePeriod" : "codexPeriod"
      ] ?? "auto";
    const windows = stale
      ? []
      : provider.windows.filter((window) => period === "auto" || window.kind === period);
    const byName = new Map<string, Account>();
    // The snapshot lists accounts under each window; the widget lists windows under each account.
    for (const window of windows) {
      // A snapshot stored by an earlier version may have no accounts, only the total.
      const members = window.accounts ?? [
        {
          name: "",
          remaining: window.remaining,
          reset: undefined,
          checkedAt: undefined,
          expiresAt: undefined,
        },
      ];
      for (const member of members) {
        if (member.remaining === undefined) continue;
        const account = byName.get(member.name) ?? {
          provider: provider.name,
          name: member.name,
          detail: provider.detail,
          both: period === "auto",
          stale: now >= (member.expiresAt ?? provider.expiresAt),
          checkedAt: member.checkedAt,
          others: [],
        };
        byName.set(member.name, account);
        const cell = { label: window.label, remaining: member.remaining, reset: member.reset };
        if (window.kind === "session" && !window.scoped && !account.session) account.session = cell;
        else if (window.kind === "weekly" && !window.scoped && !account.weekly)
          account.weekly = cell;
        else account.others.push(cell);
      }
    }
    if (byName.size === 0) {
      notes.push({
        provider: provider.name,
        detail: stale
          ? text.refresh
          : period !== "auto" && provider.windows.length > 0
            ? period === "session"
              ? text.noSessionLimit
              : text.noWeeklyLimit
            : provider.detail,
      });
    }
    accounts.push(...[...byName.values()].sort((a, b) => a.name.localeCompare(b.name)));
  }
  // The 5-hour and weekly limits; an account with neither, such as a free plan, shows its own.
  const cellsOf = (account: Account) => {
    const main = [account.session, account.weekly].filter((cell) => cell !== undefined);
    return main.length > 0 ? main : account.others.slice(0, 2);
  };
  // One with old numbers comes last, so it only takes a place that is free.
  const leastLeft = (account: Account) =>
    account.stale ? 101 : Math.min(100, ...cellsOf(account).map((cell) => cell.remaining));
  // The tightest accounts are never the hidden ones.
  const tightest = [...accounts].sort((a, b) => leastLeft(a) - leastLeft(b)).slice(0, limit);
  const shown = compact ? tightest : accounts.filter((account) => tightest.includes(account));
  const hidden = accounts.length - shown.length;
  const checks = shown.flatMap((account) => (account.stale ? [] : (account.checkedAt ?? [])));
  const checkedAt = checks.length > 0 ? Math.min(...checks) : props.checkedAt;

  const light = palette ? appearance === "light" : widgetEnvironment.colorScheme !== "dark";
  const tintOf = (remaining: number) =>
    monochrome || remaining > 30
      ? undefined
      : remaining > 10
        ? light
          ? "#8a5200"
          : "#f0b429"
        : (palette?.danger ?? (light ? "#b42318" : "#ff7a7a"));
  const bar = (remaining: number) => (
    <ProgressView
      value={remaining / 100}
      modifiers={[
        progressViewStyle("linear"),
        frame({ height: 4 }),
        ...(monochrome ? [] : [tint(tintOf(remaining) ?? primary)]),
      ]}
    />
  );
  const spoken = (account: Account) =>
    account.stale
      ? [account.name, account.provider, text.refresh].filter(Boolean).join(", ")
      : cellsOf(account)
          .map((cell) =>
            text.windowAccessibility
              .replace("{provider}", [account.name, account.provider].filter(Boolean).join(", "))
              .replace("{window}", cell.label)
              .replace("{remaining}", String(cell.remaining))
              .replace(
                "{reset}",
                cell.reset ? (text.nextReset ?? "{time}").replace("{time}", cell.reset) : "",
              )
              .replace("{detail}", account.detail),
          )
          .join(" ");
  const small = (content: string, color: string, bold?: boolean) => (
    <Text
      modifiers={[
        font({ textStyle: "caption2", ...(bold ? { weight: "semibold" as const } : {}) }),
        lineLimit(1),
        foregroundStyle(color),
      ]}
    >
      {content}
    </Text>
  );
  const compactRow = (account: Account) => (
    <VStack
      key={`${account.provider}:${account.name}`}
      alignment="leading"
      spacing={0}
      modifiers={[
        frame({ maxWidth: Infinity, alignment: "leading" }),
        accessibilityElement("ignore"),
        accessibilityLabel(spoken(account)),
      ]}
    >
      {small([account.name, account.provider].filter(Boolean).join(" · "), primary, true)}
      {account.stale ? small(text.refresh, secondary) : null}
      <HStack spacing={3}>
        {(account.stale ? [] : cellsOf(account)).flatMap((cell, index) => [
          ...(index > 0
            ? [
                <Text
                  key="between"
                  modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary)]}
                >
                  ·
                </Text>,
              ]
            : []),
          <Text
            key={cell.label}
            modifiers={[
              font({ textStyle: "caption2" }),
              lineLimit(1),
              foregroundStyle(tintOf(cell.remaining) ?? primary),
            ]}
          >
            {`${cell.label} ${cell.remaining}%`}
          </Text>,
        ])}
      </HStack>
    </VStack>
  );
  const column = (cell: Cell | undefined, missing: string) => (
    <VStack
      key={cell?.label ?? missing}
      alignment="leading"
      spacing={1}
      modifiers={[frame({ maxWidth: Infinity, alignment: "leading" })]}
    >
      {cell ? (
        <HStack spacing={4}>
          {small(cell.label, secondary)}
          <Spacer />
          {small(`${cell.remaining}%`, tintOf(cell.remaining) ?? primary, true)}
        </HStack>
      ) : (
        <Text
          modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(2)]}
        >
          {missing}
        </Text>
      )}
      {cell ? bar(cell.remaining) : null}
      {cell?.reset ? (
        <HStack spacing={2}>
          <Image systemName="arrow.clockwise" size={8} modifiers={[foregroundStyle(secondary)]} />
          <Text modifiers={[font({ size: 10 }), foregroundStyle(secondary), lineLimit(1)]}>
            {cell.reset}
          </Text>
        </HStack>
      ) : null}
    </VStack>
  );
  const wideRow = (account: Account) => (
    <HStack
      key={`${account.provider}:${account.name}`}
      alignment="top"
      spacing={8}
      modifiers={[accessibilityElement("ignore"), accessibilityLabel(spoken(account))]}
    >
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[frame({ width: 72, alignment: "leading" })]}
      >
        {small(account.name || account.provider, primary, true)}
        {account.name ? small(account.provider, secondary) : null}
      </VStack>
      {account.stale ? (
        small(text.refresh, secondary)
      ) : account.both && (account.session || account.weekly) ? (
        <HStack alignment="top" spacing={8}>
          {column(account.session, text.noSessionLimit)}
          {column(account.weekly, text.noWeeklyLimit)}
        </HStack>
      ) : (
        <HStack alignment="top" spacing={8}>
          {cellsOf(account).map((cell) => column(cell, cell.label))}
        </HStack>
      )}
    </HStack>
  );
  return (
    <VStack
      alignment="leading"
      spacing={accessory ? 2 : compact ? 6 : 4}
      modifiers={[
        ...(props.url ? [widgetURL(props.url)] : []),
        ...(palette
          ? [
              containerBackground(palette.background, "widget"),
              environment("colorScheme", appearance),
            ]
          : []),
      ]}
    >
      {providers.length === 0 ? (
        <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(secondary)]}>
          {text.noLimits}
        </Text>
      ) : null}
      {shown.map(compact ? compactRow : wideRow)}
      {notes.slice(0, limit - shown.length).map((note) => (
        <VStack key={note.provider} alignment="leading" spacing={0}>
          {small(note.provider, primary, true)}
          {small(note.detail, secondary)}
        </VStack>
      ))}
      {!accessory && hidden > 0
        ? small(text.moreInApp[String(hidden)] ?? `${hidden} more in MeshRouter`, secondary)
        : null}
      {!accessory ? <Spacer /> : null}
      {!accessory
        ? small(
            checkedAt
              ? text.asOf.replace(
                  "{time}",
                  new Date(checkedAt).toLocaleString(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                    month: "short",
                    day: "numeric",
                  }),
                )
              : text.tapToConnect,
            secondary,
          )
        : null}
    </VStack>
  );
}

export default createWidget("SubscriptionUsage", SubscriptionUsage);
