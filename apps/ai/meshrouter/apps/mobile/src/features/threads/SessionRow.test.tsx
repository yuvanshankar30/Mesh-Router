/* oxlint-disable t3code/no-mock-soup-in-tests -- the real row and its glyph rendered to text; the native views they draw with are stood in */
import { mSource } from "gt-react-native";
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import { MOBILE_TYPOGRAPHY } from "../../lib/typography";
import { presentSessionRow } from "./sessionRowPresentation";
import { fitSessionRowPlace, SessionRow } from "./SessionRow";

const text = vi.hoisted(() => ({ scale: 1 }));
const screen = vi.hoisted(() => ({ width: 402 }));

vi.mock("react-native", () => {
  const Box = (props: {
    accessibilityLabel?: string;
    accessibilityRole?: string;
    className?: string;
    style?: object | ((state: { pressed: boolean }) => object);
    children?: ReactNode;
  }) => (
    <div
      role={props.accessibilityRole}
      aria-label={props.accessibilityLabel}
      className={props.className}
      data-style={JSON.stringify(props.style)}
    >
      {props.children}
    </div>
  );
  return {
    I18nManager: { isRTL: false },
    Pressable: Box,
    View: Box,
    useWindowDimensions: () => ({ width: screen.width }),
  };
});
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: { className: string; children: ReactNode }) => (
      <div data-slides className={props.className}>
        {props.children}
      </div>
    ),
  },
  Keyframe: class {
    duration() {
      return this;
    }
    reduceMotion() {
      return this;
    }
  },
  ReduceMotion: { System: "system" },
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: {
    textRole: string;
    className: string;
    numberOfLines?: number;
    style?: object;
    children: ReactNode;
  }) => (
    <span
      className={`${props.textRole} ${props.className}`}
      data-lines={props.numberOfLines}
      data-style={JSON.stringify(props.style)}
    >
      {props.children}
    </span>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string | { ios: string } }) => (
    <i data-symbol={typeof props.name === "string" ? props.name : props.name.ios} />
  ),
}));
vi.mock("../../components/ui/WorkingRing", () => ({ WorkingRing: () => <i data-symbol="ring" /> }));
vi.mock("../settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: (role: keyof typeof MOBILE_TYPOGRAPHY) => MOBILE_TYPOGRAPHY[role],
  useTextScale: () => text.scale,
}));

type Input = Parameters<typeof presentSessionRow>[0];

const present = (input: Partial<Input> = {}) =>
  presentSessionRow(
    {
      title: "Fix login",
      project: "app",
      projectShown: true,
      branch: null,
      computer: null,
      thread: { activityLine: null, changes: null, runtime: null },
      status: "ready",
      unread: false,
      woke: false,
      snoozed: false,
      settled: false,
      pendingSync: false,
      snoozeWakeLabel: undefined,
      elapsedLabel: "2h",
      pr: null,
      notes: [],
      locale: "en-US",
      ...input,
    },
    mSource,
  );

const render = (props: Partial<ComponentProps<typeof SessionRow>> = {}, scale = 1) => {
  text.scale = scale;
  return renderToStaticMarkup(
    <SessionRow
      presentation={present()}
      title="Fix login"
      titleTone="read"
      pr={null}
      glyphAction={null}
      {...props}
    />,
  );
};

const count = (markup: string, part: string) => markup.split(part).length - 1;
const DOT = "size-[3px]";
/** The text element that holds exactly `value`. */
const spanOf = (markup: string, value: string) =>
  markup.match(new RegExp(`<span[^>]*>${value}</span>`))![0];

const LONG_PROJECT = "internal-developer-platform-monorepo";
const LONG_BRANCH = "feature/rewrite-the-billing-service-export";

describe("the phone's chat row", () => {
  it("puts a dot between known parts only", () => {
    expect(count(render(), DOT)).toBe(1);
    expect(count(render({ presentation: present({ project: null }) }), DOT)).toBe(0);
    expect(count(render({ presentation: present({ branch: "fix" }) }), DOT)).toBe(2);
  });

  it("lets long names give way to each other and never cuts the numbers", () => {
    const markup = render({
      presentation: present({
        project: LONG_PROJECT,
        branch: LONG_BRANCH,
        thread: {
          activityLine: null,
          changes: { additions: 462060, deletions: 94840 },
          runtime: null,
        },
      }),
    });
    for (const name of [LONG_PROJECT, LONG_BRANCH]) {
      const part = spanOf(markup, name);
      expect(part).toContain('data-lines="1"');
      expect(part).toContain("{&quot;flexShrink&quot;:100,&quot;minWidth&quot;:56}");
    }
    expect(markup).toContain("max-w-full shrink-0 flex-row flex-wrap items-center gap-x-[6px]");
    expect(markup).toMatch(/\+(<!-- -->)?462,060/);
    expect(markup).toMatch(/−(<!-- -->)?94,840/);
  });

  describe("on a 375 pt phone", () => {
    /** What the names, the lead and the tail share: the screen without margins, gap and slot. */
    const WIDTH = 375 - 48 - 16 - 24;
    const working = (additions: number, deletions: number) =>
      present({
        status: "working",
        project: LONG_PROJECT,
        computer: "workstation",
        elapsedLabel: "1h 25m",
        thread: { activityLine: null, changes: { additions, deletions }, runtime: null },
      });
    const fitLine = (presentation: ReturnType<typeof present>, width = WIDTH, textScale = 1) =>
      fitSessionRowPlace(presentation, { width, textScale, locale: "en-US" });

    it("leaves the computer out only when the numbers need its room", () => {
      expect(fitLine(working(31, 4)).place).toEqual([LONG_PROJECT, "workstation"]);
      const full = working(462060, 194840);
      expect(fitLine(full)).toMatchObject({ place: [LONG_PROJECT], wraps: false });
      expect(full.accessibilityLabel).toContain("workstation");

      screen.width = 375;
      const markup = render({ presentation: full });
      screen.width = 402;
      expect(markup).not.toContain("workstation");
      expect(markup).toMatch(/−(<!-- -->)?194,840/);
    });

    it("then narrows the names, and wraps when no name has room", () => {
      const full = working(462060, 194840);
      const nested = fitLine(full, WIDTH - 20);
      expect(nested.minWidth).toBeLessThan(56);
      expect(nested.wraps).toBe(false);
      expect(fitLine(full, WIDTH, 1.4).wraps).toBe(true);
    });

    it("keeps a line without numbers or time as it is", () => {
      expect(fitLine(present({ status: "approval", computer: "workstation" }), 10)).toMatchObject({
        place: ["app", "workstation"],
        minWidth: 56,
        wraps: false,
      });
    });
  });

  it("keeps a short name whole while the long one beside it shrinks", () => {
    const markup = render({
      presentation: present({ project: "app", branch: LONG_BRANCH }),
    });
    expect(spanOf(markup, "app")).toContain("{&quot;flexShrink&quot;:1}");
    expect(spanOf(markup, LONG_BRANCH)).toContain("&quot;flexShrink&quot;:100");
    expect(spanOf(markup, "2h")).toContain("shrink-0");
  });

  it("gives large text a second title line, a wrapping line, and the marks a line of their own", () => {
    const marks = <b>marks</b>;
    const normal = render({ marks });
    expect(spanOf(normal, "Fix login")).toContain('data-lines="1"');
    expect(normal).not.toContain("flex-wrap");
    expect(normal.indexOf("marks")).toBeLessThan(normal.indexOf("2h"));

    const large = render({ marks }, 1.5);
    expect(spanOf(large, "Fix login")).toContain('data-lines="2"');
    expect(large).toContain("flex-wrap");
    expect(large.indexOf("marks")).toBeGreaterThan(large.indexOf("2h"));
  });

  it("makes the mark a button only when a tap on it does something else", () => {
    const presentation = present({ woke: true });
    expect(render({ presentation })).not.toContain('role="button"');
    const markup = render({ presentation, glyphAction: { label: "Clear", onPress: () => {} } });
    expect(markup).toContain('role="button" aria-label="Clear"');
    expect(markup).toContain('data-symbol="alarm"');
  });

  it("shows a checkbox in place of the mark while chats are being selected", () => {
    const presentation = present({ status: "working" });
    expect(render({ presentation })).toContain('data-symbol="ring"');
    const off = render({ presentation, checked: false });
    expect(off).toContain("data-slides");
    expect(off).not.toContain("data-symbol");
    expect(render({ presentation, checked: true })).toContain('data-symbol="checkmark"');
  });

  it("shows what a search found in place of the grey line", () => {
    const markup = render({ detail: <em>the matching message</em> });
    expect(markup).toContain("the matching message");
    expect(markup).not.toContain("2h");
  });

  it("starts a sub-chat further in and dims a chat still checking in", () => {
    expect(render({ depth: 2 })).toContain("&quot;marginLeft&quot;:40");
    expect(render({ dimmed: true })).toContain("&quot;opacity&quot;:0.76");
  });
});
