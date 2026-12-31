/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real field and fade rendered to text; the native views and the microphone they read are stood in */
import { RegistryProvider } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import { phoneDockMetrics } from "../layout/workspace/phone-dock-metrics";
import { voiceInputAvailableAtom } from "../voice-input/VoiceInputProvider";
import { PhoneDockFade, StartSessionBar } from "./StartSessionBar";

vi.mock("react-native", () => {
  const Box = (props: {
    accessibilityLabel?: string;
    accessibilityHint?: string;
    accessibilityRole?: string;
    testID?: string;
    style?: object;
    children?: ReactNode;
  }) => (
    <div
      role={props.accessibilityRole}
      aria-label={props.accessibilityLabel}
      aria-description={props.accessibilityHint}
      data-testid={props.testID}
      data-style={JSON.stringify(props.style)}
    >
      {props.children}
    </div>
  );
  return { Pressable: Box, View: Box };
});
vi.mock("uniwind", () => ({ withUniwind: (component: unknown) => component }));
vi.mock("../../components/ui/AppText", () => ({
  ControlText: (props: { children: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string }) => <i data-symbol={props.name} />,
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: (props: { children: ReactNode }) => props.children,
}));
vi.mock("../../components/ui/useControlTheme", () => ({
  useControlTheme: () => ({ colorScheme: "light" }),
}));
vi.mock("../voice-input/VoiceInputProvider", () => ({
  voiceInputAvailableAtom: Atom.make(true),
}));

const dock = phoneDockMetrics({ width: 402, bottomInset: 34, tabCount: 5 });
const render = (element: ReactElement) => renderToStaticMarkup(element);

it("is one button, with the microphone as a second", () => {
  const markup = render(<StartSessionBar dock={dock} onStart={() => {}} />);
  expect(markup).toContain(
    'aria-label="Start a chat" aria-description="Opens a new chat" data-testid="start-session"',
  );
  expect(markup).toContain('aria-label="Start by voice" data-testid="start-by-voice"');
  expect(markup.split('role="button"')).toHaveLength(3);
  expect(markup).toContain("&quot;bottom&quot;:85");
});

it("has no microphone where dictation cannot run", () => {
  const markup = render(
    <RegistryProvider initialValues={[[voiceInputAvailableAtom, false]]}>
      <StartSessionBar dock={dock} onStart={() => {}} />
    </RegistryProvider>,
  );
  expect(markup).not.toContain("start-by-voice");
  expect(markup).toContain('data-symbol="arrow.up"');
});

it("fades the list out behind the field, or above the tabs without it", () => {
  const fade = (hasStartField: boolean) =>
    render(<PhoneDockFade dock={dock} hasStartField={hasStartField} color="#ffffff" />);
  expect(fade(true)).toContain(
    "&quot;height&quot;:174,&quot;experimental_backgroundImage&quot;:&quot;linear-gradient(to bottom, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.55) 18.97%, rgba(255, 255, 255, 1) 51.15%)",
  );
  expect(fade(false)).toContain(
    "&quot;height&quot;:130,&quot;experimental_backgroundImage&quot;:&quot;linear-gradient(to bottom, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 1) 43.08%)",
  );
});
