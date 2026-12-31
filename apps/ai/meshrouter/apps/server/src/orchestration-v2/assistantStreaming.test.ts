import { MessageId, ThreadId, TurnItemId } from "@meshrouter/contracts/baseSchemas";
import { ProviderDriverKind } from "@meshrouter/contracts/providerInstance";
import type * as ProviderAdapter from "@meshrouter/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import { assert, it } from "vite-plus/test";
import { makeAssistantStreamingFilter } from "./assistantStreaming.ts";

type Step =
  // A snapshot at `at` ms, and the text it delivers at once (null when held back).
  | { readonly at: number; readonly text: string; readonly shows: string | null }
  | { readonly at: number; readonly final: string; readonly hidden?: true }
  | {
      readonly id: string;
      readonly at: number;
      readonly text: string;
      readonly shows: string | null;
    }
  // Held snapshots due by `idle` ms, delivered whole.
  | { readonly idle: number; readonly shows: ReadonlyArray<string> }
  | { readonly dueAt: number | null };

const createdAt = DateTime.makeUnsafe(0);
const snapshot = (id: string, text: string, streaming: boolean) =>
  ({
    type: "message.updated",
    driver: ProviderDriverKind.make("codex"),
    message: {
      createdBy: "agent",
      creationSource: "provider",
      id: MessageId.make(id),
      threadId: ThreadId.make("thread"),
      runId: null,
      nodeId: null,
      role: "assistant",
      text,
      attachments: [],
      streaming,
      createdAt,
      updatedAt: createdAt,
    },
  }) satisfies ProviderAdapter.ProviderAdapterEvent;
const reasoning = (id: string, text: string, streaming: boolean) =>
  ({
    type: "turn_item.updated",
    driver: ProviderDriverKind.make("codex"),
    turnItem: {
      id: TurnItemId.make(id),
      threadId: ThreadId.make("thread"),
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: streaming ? "running" : "completed",
      title: null,
      startedAt: createdAt,
      completedAt: null,
      updatedAt: createdAt,
      type: "reasoning",
      text,
      streaming,
    },
  }) satisfies ProviderAdapter.ProviderAdapterEvent;
const shown = (event: ProviderAdapter.ProviderAdapterEvent | null) =>
  event?.type === "message.updated"
    ? event.message.text
    : event?.type === "turn_item.updated" && event.turnItem.type === "reasoning"
      ? event.turnItem.text
      : null;

const paragraphCases: ReadonlyArray<{
  readonly name: string;
  readonly mode?: "turn";
  readonly reasoning?: true;
  readonly steps: ReadonlyArray<Step>;
}> = [
  {
    name: "an unfinished code fence",
    steps: [
      { at: 0, text: "A\n\n```ts\nx()", shows: "A\n\n" },
      { dueAt: 800 },
      { idle: 799, shows: [] },
      { idle: 800, shows: ["A\n\n```ts\nx()"] },
      { dueAt: null },
      { at: 1_300, text: "A\n\n```ts\nx()\n```\n\nB", shows: "A\n\n```ts\nx()\n```\n\n" },
    ],
  },
  {
    name: "a list's partial last item",
    steps: [
      { at: 0, text: "Steps:\n\n- one\n- tw", shows: "Steps:\n\n- one\n" },
      { idle: 800, shows: ["Steps:\n\n- one\n- tw"] },
      { at: 1_300, text: "Steps:\n\n- one\n- two\n- th", shows: "Steps:\n\n- one\n- two\n" },
    ],
  },
  {
    name: "an incomplete table row",
    steps: [
      { at: 0, text: "Intro.\n\n| a | b |\n|---|---|\n| 1 |", shows: "Intro.\n\n" },
      { idle: 800, shows: ["Intro.\n\n| a | b |\n|---|---|\n| 1 |"] },
      {
        at: 1_300,
        text: "Intro.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nAfter",
        shows: "Intro.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n",
      },
    ],
  },
  {
    name: "more of the same paragraph after an idle delivery",
    steps: [
      { at: 0, text: "A\n\nB", shows: "A\n\n" },
      { idle: 800, shows: ["A\n\nB"] },
      { at: 900, text: "A\n\nB more", shows: null },
      { idle: 1_699, shows: [] },
      { idle: 1_700, shows: ["A\n\nB more"] },
      { idle: 5_000, shows: [] },
      // Its only boundary is behind what the idle delivery showed.
      { at: 5_100, text: "A\n\nB more and", shows: null },
      { at: 5_200, text: "A\n\nB more and.\n\nC", shows: "A\n\nB more and.\n\n" },
      { at: 5_300, final: "A\n\nB more and.\n\nC." },
      { idle: 10_000, shows: [] },
    ],
  },
  {
    name: "completion at the idle deadline",
    steps: [
      { at: 0, text: "A\n\nB", shows: "A\n\n" },
      { at: 800, final: "A\n\nB." },
      { idle: 800, shows: [] },
    ],
  },
  {
    name: "completion right after an idle delivery at the same instant",
    steps: [
      { at: 0, text: "A\n\nB", shows: "A\n\n" },
      { idle: 800, shows: ["A\n\nB"] },
      { at: 800, final: "A\n\nB." },
      { idle: 5_000, shows: [] },
    ],
  },
  {
    name: "several fast paragraphs inside the throttle",
    steps: [
      { at: 0, text: "A\n\nB", shows: "A\n\n" },
      { at: 100, text: "A\n\nB\n\nC", shows: null },
      { at: 200, text: "A\n\nB\n\nC\n\nD", shows: null },
      { at: 300, text: "A\n\nB\n\nC\n\nD\n\nE", shows: null },
      { idle: 1_099, shows: [] },
      { idle: 1_100, shows: ["A\n\nB\n\nC\n\nD\n\nE"] },
    ],
  },
  {
    name: "two messages due at different times",
    steps: [
      { id: "a", at: 0, text: "A\n\nx", shows: "A\n\n" },
      { id: "b", at: 300, text: "B\n\ny", shows: "B\n\n" },
      { dueAt: 800 },
      { idle: 800, shows: ["A\n\nx"] },
      { dueAt: 1_100 },
      { idle: 1_100, shows: ["B\n\ny"] },
    ],
  },
  {
    name: "empty text",
    steps: [{ at: 0, text: "", shows: null }, { dueAt: null }],
  },
  {
    name: "whitespace-only text",
    steps: [
      { at: 0, text: " \n", shows: null },
      { idle: 800, shows: [" \n"] },
      { idle: 5_000, shows: [] },
    ],
  },
  {
    // Rewrites replace delivered text: shorter at once, same length after the throttle.
    name: "provider rewrites and truncation",
    steps: [
      { at: 0, text: "Original long paragraph.\n\n", shows: "Original long paragraph.\n\n" },
      { at: 1_000, text: "New.\n\n", shows: "New.\n\n" },
      { at: 1_100, text: "Old.\n\n", shows: null },
      { idle: 1_900, shows: ["Old.\n\n"] },
      { at: 2_500, text: "Old", shows: null },
      { idle: 3_300, shows: ["Old"] },
      { at: 4_000, text: "", shows: null },
      { idle: 4_800, shows: [""] },
    ],
  },
  {
    name: "a rewrite that drops an open code fence",
    steps: [
      { at: 0, text: "Intro\n\n```ts\nx()\n", shows: "Intro\n\n" },
      { at: 400, text: "Retry\n\n- a\n- b", shows: "Retry\n\n- a\n" },
    ],
  },
  {
    name: "paragraphs separated by carriage-return line endings",
    steps: [
      { at: 0, text: "Intro\r\rBody", shows: "Intro\r\r" },
      { dueAt: 800 },
      { idle: 800, shows: ["Intro\r\rBody"] },
      { at: 1_200, text: "Intro\r\rBody\r\rNext", shows: "Intro\r\rBody\r\r" },
    ],
  },
  {
    name: "CRLF split across snapshots",
    steps: [
      { at: 0, text: "Intro\r", shows: null },
      { at: 400, text: "Intro\r\nBody", shows: null },
      { at: 800, text: "Intro\r\nBody\r\n\r", shows: "Intro\r\nBody\r\n\r" },
      { at: 1_200, text: "Intro\r\nBody\r\n\r\nNext", shows: "Intro\r\nBody\r\n\r\n" },
      { idle: 2_000, shows: ["Intro\r\nBody\r\n\r\nNext"] },
    ],
  },
  {
    name: "reasoning that keeps growing without a boundary",
    reasoning: true,
    steps: [
      { at: 0, text: "Checking", shows: null },
      { at: 500, text: "Checking the diff", shows: null },
      { idle: 800, shows: ["Checking the diff"] },
      { at: 900, text: "Checking the diff again", shows: null },
      { dueAt: 1_700 },
    ],
  },
  {
    name: "nothing of a browser-complete marker",
    steps: [
      { at: 0, text: "::browser-", shows: null },
      { at: 100, text: '::browser-complete{title="Checked {a} and', shows: null },
      { idle: 900, shows: [] },
      { at: 1_000, final: '::browser-complete{title="Checked {a} and {b}"}\n', hidden: true },
      { at: 1_300, text: '::browser-complete{title="A"} is', shows: null },
      { idle: 2_100, shows: ['::browser-complete{title="A"} is'] },
      { at: 2_200, final: '::browser-complete{title="A"} is like ::browser-complete{title="B"}' },
    ],
  },
  {
    name: "a turn's first sentence before its paragraph ends, then paragraphs",
    steps: [
      { at: 0, text: "I will look at", shows: null },
      { at: 100, text: "I will look at the files. Then", shows: "I will look at the files." },
      { at: 600, text: "I will look at the files. Then change them. And", shows: null },
      {
        at: 700,
        text: "I will look at the files. Then change them. And test.\n\nNext",
        shows: "I will look at the files. Then change them. And test.\n\n",
      },
    ],
  },
  {
    name: "a turn's first words after 400 ms without a sentence end",
    steps: [
      { at: 0, text: "Looking through the", shows: null },
      { at: 399, text: "Looking through the whole proj", shows: null },
      {
        at: 400,
        text: "Looking through the whole project fo",
        shows: "Looking through the whole project",
      },
      { at: 900, text: "Looking through the whole project for it", shows: null },
    ],
  },
  {
    name: "a long unbroken word through its final emoji until idle",
    steps: [
      { at: 0, text: "abcdefghijklmnopqrst", shows: null },
      { at: 400, text: "abcdefghijklmnopqrst🙂", shows: null },
      { idle: 1200, shows: ["abcdefghijklmnopqrst🙂"] },
    ],
  },
  {
    name: "no first words that cut Markdown or a number",
    steps: [
      { at: 0, text: "Run the `npm test. now", shows: null },
      {
        at: 100,
        text: "Run the `npm test. now` first. Then",
        shows: "Run the `npm test. now` first.",
      },
    ],
  },
  {
    name: "no first words with unfinished bold",
    steps: [
      { at: 0, text: "This step is **very important. Do", shows: null },
      {
        at: 100,
        text: "This step is **very important. Do** it now. Then",
        shows: "This step is **very important. Do** it now.",
      },
    ],
  },
  {
    name: "no first words with unfinished italics, formula or HTML",
    steps: [
      { id: "italic", at: 0, text: "The _very important. thing", shows: null },
      { id: "formula", at: 0, text: "$$x = a + b + c + d. e", shows: null },
      { id: "html", at: 0, text: "<details><summary>Hi there. All", shows: null },
      {
        id: "name",
        at: 0,
        text: "The file_name_here is wrong. It",
        shows: "The file_name_here is wrong.",
      },
    ],
  },
  {
    name: "no first words far into a text that offered none",
    steps: [
      { at: 0, text: `An open **mark ${"word. ".repeat(140)}`, shows: null },
      { at: 500, text: `An open **mark ${"word. ".repeat(140)}** ends. Then`, shows: null },
    ],
  },
  {
    name: "no sentence end after a number",
    steps: [{ at: 0, text: "The change is in version 2. It", shows: null }],
  },
  {
    name: "only the first reply of a turn early",
    steps: [
      {
        id: "a",
        at: 0,
        text: "I will look at the files. Then",
        shows: "I will look at the files.",
      },
      { id: "b", at: 900, text: "Now I am changing the files. And", shows: null },
    ],
  },
  {
    name: "turn mode",
    mode: "turn",
    steps: [{ at: 0, text: "A\n\nB", shows: null }, { dueAt: null }],
  },
];
it.each(paragraphCases)(
  "paragraph streaming holds and idle-delivers $name",
  ({ mode, reasoning: isReasoning, steps }) => {
    const filter = makeAssistantStreamingFilter(mode ?? "paragraph", 800);
    const item = isReasoning ? reasoning : snapshot;
    for (const step of steps) {
      if ("dueAt" in step) assert.equal(filter.nextIdleFlushAt(), step.dueAt);
      else if ("idle" in step)
        assert.deepEqual(filter.takeIdleFlushes(step.idle).map(shown), [...step.shows]);
      else if ("final" in step)
        assert.equal(
          shown(filter.filter(item("m", step.final, false), step.at)),
          step.hidden ? null : step.final,
        );
      else
        assert.equal(
          shown(filter.filter(item("id" in step ? step.id : "m", step.text, true), step.at)),
          step.shows,
        );
    }
  },
);
