import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, ControlText } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { lineLimit } from "../../lib/lineLimit";
import { LARGE_TEXT_SCALE } from "../../lib/typography";
import { SessionSectionHeading } from "../threads/SessionSectionHeading";
import { buildHomeComputerMenu, type HomeListComputer } from "./home-list-filter-menu";
import { WorkspaceConnectionLine } from "./WorkspaceConnectionTitle";

interface ComputerProps {
  readonly computers: ReadonlyArray<HomeListComputer>;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onManageEnvironments: () => void;
}

function ComputerRow(props: ComputerProps) {
  const gt = useGT();
  const m = useMessages();
  const { fontScale } = useWindowDimensions();
  // Beside the word, a long name would break inside itself at the largest text.
  const stacked = fontScale >= LARGE_TEXT_SCALE;
  const { computers } = props;
  const shown =
    computers.length === 1
      ? computers[0]
      : computers.find((computer) => computer.environmentId === props.selectedEnvironmentId);
  const listed = shown ? [shown] : computers;
  const online = listed.some((computer) => computer.connectionState === "connected");
  const offline = listed.every((computer) => computer.offline);
  const offlineWord = gt({ context: "connection status" })`Offline`;
  const name = shown?.label ?? gt`All computers`;
  const menu = buildHomeComputerMenu(
    {
      computers,
      selectedEnvironmentId: props.selectedEnvironmentId,
      onEnvironmentChange: props.onEnvironmentChange,
      onManage: props.onManageEnvironments,
    },
    m,
  );
  return (
    <Menu
      actions={menu.actions}
      onPressAction={({ nativeEvent }) => menu.onSelect(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityValue={offline ? { text: offlineWord } : undefined}
        className="min-h-[48px] flex-row items-center px-[24px] active:bg-row-hover"
      >
        <View className="size-[24px] items-center justify-center">
          <SymbolView
            name={shown?.icon ?? "laptopcomputer"}
            size={24}
            tintColorClassName={offline ? "accent-foreground-muted" : "accent-foreground"}
            type="monochrome"
          />
          {online ? (
            <View className="absolute right-0 top-[2px] size-[9px] rounded-full border-[1.5px] border-screen bg-status-online" />
          ) : null}
        </View>
        <View
          className={
            stacked
              ? "ml-[16px] min-w-0 flex-1 py-[8px]"
              : "ml-[16px] min-w-0 flex-1 flex-row items-center"
          }
        >
          <AppText
            textRole="rowTitle"
            numberOfLines={lineLimit(1, fontScale)}
            className={stacked ? "text-foreground" : "min-w-0 flex-1 text-foreground"}
          >
            {name}
          </AppText>
          {offline ? (
            <AppText
              textRole="rowDetail"
              className={
                stacked ? "text-foreground-muted" : "ml-[8px] shrink-0 text-foreground-muted"
              }
            >
              {offlineWord}
            </AppText>
          ) : null}
        </View>
        <View className="ml-[16px] w-[24px] items-center">
          <SymbolView
            name="chevron.up.chevron.down"
            size={16}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </View>
      </Pressable>
    </Menu>
  );
}

/** Says why chats are missing from the list, with the way back. */
function FilterLine(props: {
  readonly label: string;
  readonly clearHint: string;
  readonly onClear: () => void;
  readonly action?: ReactNode;
}) {
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  return (
    <View className="min-h-[44px] flex-row items-center gap-[8px] pl-[24px] pr-[12px]">
      <AppText
        textRole="rowDetail"
        numberOfLines={lineLimit(1, fontScale)}
        className="min-w-0 flex-1 text-foreground-muted"
      >
        {props.label}
      </AppText>
      {props.action}
      <Pressable
        accessibilityRole="button"
        accessibilityHint={props.clearHint}
        onPress={props.onClear}
        className="h-[44px] min-w-[44px] items-center justify-center px-[12px] active:opacity-60"
      >
        <ControlText textRole="rowDetail" className="font-t3-medium text-foreground">
          {gt({ context: "verb, turns a list filter off" })`Clear`}
        </ControlText>
      </Pressable>
    </View>
  );
}

/** What the phone's chat list starts with: its title, the computers and any filter that is on. */
export function HomeListHeader(
  props: ComputerProps & {
    /** Search takes the place of everything but the filters it runs in. */
    readonly searching: boolean;
    readonly loading: boolean;
    /** The line about a strained computer. */
    readonly pressure: ReactNode;
    /** Set while only chats that need the person are listed. */
    readonly onClearNeedsYou: (() => void) | undefined;
    readonly project: {
      readonly name: string;
      readonly onNewChat: (() => void) | undefined;
      readonly onClear: () => void;
    } | null;
  },
) {
  const gt = useGT();
  const { project } = props;
  return (
    <View className={props.searching ? "pt-[8px]" : "pt-[14px]"}>
      {props.searching ? null : (
        <>
          <View className="gap-[4px] px-[24px] pb-[12px]">
            <AppText
              accessibilityRole="header"
              textRole="pageTitle"
              className="font-t3-semibold text-foreground"
            >
              {gt({ context: "screen title, the list of chats" })`Chats`}
            </AppText>
            <WorkspaceConnectionLine loading={props.loading} onPress={props.onManageEnvironments} />
          </View>
          {props.computers.length > 0 ? (
            <>
              <SessionSectionHeading
                title={gt({ context: "list heading" })`Computers`}
                space="none"
              />
              <ComputerRow
                computers={props.computers}
                selectedEnvironmentId={props.selectedEnvironmentId}
                onEnvironmentChange={props.onEnvironmentChange}
                onManageEnvironments={props.onManageEnvironments}
              />
            </>
          ) : null}
          {props.pressure}
        </>
      )}
      {props.onClearNeedsYou ? (
        <FilterLine
          label={gt`Showing chats that need you`}
          clearHint={gt`Shows all chats`}
          onClear={props.onClearNeedsYou}
        />
      ) : null}
      {project ? (
        <FilterLine
          label={gt`Project: ${{ name: project.name }}`}
          clearHint={gt`Shows chats from all projects`}
          onClear={project.onClear}
          action={
            project.onNewChat ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`New chat in ${{ name: project.name }}`}
                onPress={project.onNewChat}
                className="size-[44px] items-center justify-center active:opacity-60"
              >
                <SymbolView
                  name="plus"
                  size={17}
                  tintColorClassName="accent-foreground"
                  type="monochrome"
                />
              </Pressable>
            ) : null
          }
        />
      ) : null}
    </View>
  );
}

const PLACEHOLDER_ROWS = ["w-3/5", "w-2/5", "w-1/2", "w-2/3", "w-1/3", "w-3/4"];

/** Stands where the chats will be while the first ones load. It does not move. */
export function HomeListPlaceholder() {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="pt-[24px]"
    >
      {PLACEHOLDER_ROWS.map((width) => (
        <View key={width} className="h-[71px] justify-center gap-[10px] px-[24px]">
          <View className={`h-[14px] rounded-full bg-subtle ${width}`} />
          <View className="h-[12px] w-1/3 rounded-full bg-subtle" />
        </View>
      ))}
    </View>
  );
}
