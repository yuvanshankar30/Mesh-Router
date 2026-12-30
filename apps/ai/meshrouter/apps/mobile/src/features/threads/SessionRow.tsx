import { Fragment, type ReactNode } from "react";
import { I18nManager, Pressable, useWindowDimensions, View } from "react-native";
import Animated, { Keyframe, ReduceMotion } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { DiffCounts } from "../../components/ui/DiffCounts";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { LARGE_TEXT_SCALE, MOBILE_TYPOGRAPHY } from "../../lib/typography";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import { useScaledTextRole, useTextScale } from "../settings/appearance/useScaledTextRole";
import type { SessionRowPresentation } from "./sessionRowPresentation";
import { SessionStatusGlyph } from "./SessionStatusGlyph";

/** How far a nested row starts from its parent. */
const INDENT = 20;
const CHECKBOX = { size: 22, gap: 16 };
const MARGIN = 24;
const SLOT = 24;
/** The dot between two parts of the grey line, with its space. */
const DOT_WIDTH = 17;
const PART_MIN_WIDTH = 56;

const slideIn = new Keyframe({
  from: {
    transform: [{ translateX: (CHECKBOX.size + CHECKBOX.gap) * (I18nManager.isRTL ? 1 : -1) }],
  },
  to: { transform: [{ translateX: 0 }] },
})
  .duration(MOBILE_MOTION.enter)
  .reduceMotion(ReduceMotion.System);

const LEAD_CLASS_NAME: Record<SessionRowPresentation["leadTone"], string> = {
  muted: "text-foreground-muted",
  waiting: "text-status-waiting",
  failed: "text-status-failed",
};

const TITLE_CLASS_NAME = {
  unread: "font-t3-medium text-foreground",
  read: "text-foreground",
  settled: "text-foreground-muted",
} as const;

/**
 * A short name keeps its width while a longer one beside it can still give some up, and a long
 * one stops at a width that still says something. Under ten letters a name can be narrower.
 */
export function sessionRowPartStyle(part: string, minWidth = PART_MIN_WIDTH) {
  return {
    flexShrink: part.length > 14 ? 100 : 1,
    ...(part.length < 10 ? {} : { minWidth }),
  };
}

/** About how wide the grey line draws a text, rather too wide than too narrow. */
const textWidth = (text: string) =>
  Array.from(text).reduce(
    (width, letter) => width + (/\d/.test(letter) ? 9.5 : letter > "\u2e7f" ? 15 : 8),
    0,
  );

/**
 * Makes room for the lead and the tail, which are never cut: the computer goes first, then names
 * may get narrower than they otherwise would, and a line with no room for any name wraps.
 */
export function fitSessionRowPlace(
  line: Pick<SessionRowPresentation, "lead" | "place" | "tail" | "computerLast">,
  options: { readonly width: number; readonly textScale: number; readonly locale: string },
) {
  const { lead, place, tail } = line;
  const { width, textScale, locale } = options;
  if (tail === null) return { place, minWidth: PART_MIN_WIDTH, wraps: false };
  const fixed =
    textWidth(lead ?? "") * textScale +
    (tail.kind === "time"
      ? textWidth(tail.label) * textScale
      : textWidth(
          `+${tail.additions.toLocaleString(locale)}−${tail.deletions.toLocaleString(locale)}`,
        ) *
          textScale +
        6);
  const roomFor = (parts: ReadonlyArray<string>) =>
    width - fixed - (parts.length + (lead === null ? 0 : 1)) * DOT_WIDTH;
  const needs = (parts: ReadonlyArray<string>, atMost: number) =>
    parts.reduce((total, part) => total + Math.min(atMost, textWidth(part) * textScale), 0);
  const shown =
    line.computerLast && needs(place, PART_MIN_WIDTH) > roomFor(place) ? place.slice(0, -1) : place;
  const room = roomFor(shown);
  if (room < needs(shown, 20)) return { place, minWidth: PART_MIN_WIDTH, wraps: true };
  return {
    place: shown,
    minWidth: Math.min(PART_MIN_WIDTH, Math.floor(room / Math.max(shown.length, 1))),
    wraps: false,
  };
}

function SessionRowLine(props: {
  readonly presentation: SessionRowPresentation;
  readonly large: boolean;
  readonly width: number;
  readonly textScale: number;
}) {
  const { lead, leadTone, tail } = props.presentation;
  const locale = useFormattingLocale();
  const fit = fitSessionRowPlace(props.presentation, {
    width: props.width,
    textScale: props.textScale,
    locale,
  });
  const wraps = props.large || fit.wraps;
  // A line that wraps has room for everything.
  const place = wraps ? props.presentation.place : fit.place;
  const items: Array<{ readonly key: string; readonly node: ReactNode }> = [];
  if (lead !== null) {
    items.push({
      key: "lead",
      node: (
        <AppText
          textRole="rowDetail"
          numberOfLines={1}
          className={cn("shrink-0 tabular-nums", LEAD_CLASS_NAME[leadTone])}
        >
          {lead}
        </AppText>
      ),
    });
  }
  for (const [index, part] of place.entries()) {
    items.push({
      key: `place:${index}`,
      node: (
        <AppText
          textRole="rowDetail"
          numberOfLines={1}
          className="text-foreground-muted"
          style={sessionRowPartStyle(part, wraps ? undefined : fit.minWidth)}
        >
          {part}
        </AppText>
      ),
    });
  }
  if (tail !== null) {
    items.push({
      key: "tail",
      node:
        tail.kind === "changes" ? (
          <DiffCounts additions={tail.additions} deletions={tail.deletions} />
        ) : (
          <AppText
            textRole="rowDetail"
            numberOfLines={1}
            className="shrink-0 tabular-nums text-foreground-muted"
          >
            {tail.label}
          </AppText>
        ),
    });
  }
  return (
    <View className={cn("flex-row items-center overflow-hidden", wraps && "flex-wrap")}>
      {items.map((item, index) => (
        <Fragment key={item.key}>
          {index > 0 ? (
            <View className="mx-[7px] size-[3px] shrink-0 rounded-full bg-foreground-muted" />
          ) : null}
          {item.node}
        </Fragment>
      ))}
    </View>
  );
}

function SessionRowCheckbox(props: { readonly checked: boolean }) {
  return (
    <View
      className={cn(
        "items-center justify-center rounded-full border-[1.5px]",
        props.checked ? "border-primary bg-primary" : "border-foreground-muted",
      )}
      style={{ width: CHECKBOX.size, height: CHECKBOX.size }}
    >
      {props.checked ? (
        <SymbolView
          name="checkmark"
          size={12}
          tintColorClassName="accent-primary-foreground"
          type="monochrome"
          weight="semibold"
        />
      ) : null}
    </View>
  );
}

/** What a phone's chat row shows: the title over one grey line, and the state's mark at the end. */
export function SessionRow(props: {
  readonly presentation: SessionRowPresentation;
  readonly title: string;
  readonly titleTone: keyof typeof TITLE_CLASS_NAME;
  /** A new title is on its way. */
  readonly titlePending?: boolean;
  readonly pr: ThreadPrPresentation | null;
  /** What a tap on the mark at the end does instead of opening the chat. */
  readonly glyphAction: { readonly label: string; readonly onPress: () => void } | null;
  /** Small marks at the end of the title's line, each with its own touches. */
  readonly marks?: ReactNode;
  readonly fold?: {
    readonly collapsed: boolean;
    readonly label: string;
    readonly onPress: () => void;
  } | null;
  readonly depth?: number | undefined;
  /** Its computer is still checking in, so what it says can be old. */
  readonly dimmed?: boolean;
  /** Shown in place of the grey line, such as the message a search found. */
  readonly detail?: ReactNode;
  /** Set while chats are being selected. */
  readonly checked?: boolean | undefined;
}) {
  const { presentation, fold, checked } = props;
  const textScale = useTextScale();
  const { width: windowWidth } = useWindowDimensions();
  const indent = (props.depth ?? 0) * INDENT;
  const large = textScale >= LARGE_TEXT_SCALE;
  // The app's own text size counts too, not only the system's.
  const detailScale =
    (useScaledTextRole("rowDetail").fontSize * textScale) / MOBILE_TYPOGRAPHY.rowDetail.fontSize;
  const titleLineHeight = useScaledTextRole("rowTitle").lineHeight * textScale;
  const marks = props.marks ? (
    <View className="shrink-0 flex-row items-center gap-[8px]">{props.marks}</View>
  ) : null;
  const selecting = checked !== undefined;
  const content = (
    <>
      {selecting ? (
        <View
          className="justify-center"
          style={large ? { height: titleLineHeight } : { alignSelf: "center" }}
        >
          <SessionRowCheckbox checked={checked} />
        </View>
      ) : null}
      <View
        className="min-w-0 flex-1 gap-[3px]"
        style={indent > 0 ? { marginLeft: indent } : undefined}
      >
        <View className="flex-row items-center gap-[8px]">
          <View className="min-w-0 flex-1 flex-row items-center gap-[6px]">
            <AppText
              textRole="rowTitle"
              numberOfLines={large ? 2 : 1}
              className={cn(
                "shrink",
                TITLE_CLASS_NAME[props.titleTone],
                props.titlePending && "opacity-55",
              )}
            >
              {props.title}
            </AppText>
            {fold ? (
              <Pressable
                // 44pt of touch in the arrow's 12pt of layout.
                className="-m-[16px] size-[44px] items-center justify-center active:opacity-60"
                accessibilityRole="button"
                accessibilityLabel={fold.label}
                accessibilityState={{ expanded: !fold.collapsed }}
                onPress={fold.onPress}
                onLongPress={() => undefined}
              >
                <SymbolView
                  name="chevron.down"
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                  style={{ transform: [{ rotate: fold.collapsed ? "-90deg" : "0deg" }] }}
                />
              </Pressable>
            ) : null}
          </View>
          {large ? null : marks}
        </View>
        {props.detail ?? (
          <SessionRowLine
            presentation={presentation}
            large={large}
            width={windowWidth - 2 * MARGIN - CHECKBOX.gap - SLOT - indent}
            textScale={detailScale}
          />
        )}
        {large ? marks : null}
      </View>
      {selecting ? null : (
        <View
          className="items-center justify-center"
          style={{
            width: SLOT,
            ...(large ? { height: titleLineHeight } : { alignSelf: "center", height: SLOT }),
          }}
        >
          <SessionStatusGlyph glyph={presentation.glyph} pr={props.pr} action={props.glyphAction} />
        </View>
      )}
    </>
  );
  const className = "flex-row items-start py-[13px]";
  const style = { gap: CHECKBOX.gap, paddingHorizontal: MARGIN, opacity: props.dimmed ? 0.76 : 1 };
  return selecting ? (
    <Animated.View entering={slideIn} className={className} style={style}>
      {content}
    </Animated.View>
  ) : (
    <View className={className} style={style}>
      {content}
    </View>
  );
}
