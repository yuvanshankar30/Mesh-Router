import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { expect, it } from "vite-plus/test";

// These screens need most of the app to draw, so their code is read instead: a chat's stored title
// ("New thread" while it has none) may only reach the person through `shownThreadTitle`.
const FEATURES = NodePath.join(import.meta.dirname, "..");
const STORED_TITLE =
  /\b(?:thread|selectedThread|strandedThread|senderShell|threadShell|linkedSender|childInput)\??\.title\b|\bsenderShellTitle \|\|/gu;

/** The file without its `shownThreadTitle(…)` calls, whatever they hold. */
function withoutShownTitles(source: string): string {
  let rest = source;
  for (;;) {
    const start = rest.indexOf("shownThreadTitle(");
    if (start === -1) return rest;
    let end = start + "shownThreadTitle(".length;
    for (let depth = 1; depth > 0; end++) {
      if (rest[end] === "(") depth++;
      if (rest[end] === ")") depth--;
    }
    rest = rest.slice(0, start) + rest.slice(end);
  }
}

it.each<[file: string, passedOn: ReadonlyArray<string>]>([
  ["issues/IssueRouteScreen.tsx", []],
  ["threads/ThreadComposer.tsx", []],
  // Handed to AgentMessageFoldHeader, which shows it through `shownThreadTitle`.
  ["threads/ThreadFeed.tsx", ["linkedSender.title"]],
  ["threads/ThreadQueueControl.tsx", []],
  ["threads/NewTaskDraftScreen.tsx", []],
  // Handed to `useForkFromRun`, which names the fork through `shownThreadTitle`.
  ["threads/ThreadDetailScreen.tsx", ["selectedThread.title", "selectedThread.title"]],
])("%s shows no stored chat title", (file, passedOn) => {
  const source = withoutShownTitles(NodeFS.readFileSync(NodePath.join(FEATURES, file), "utf8"));
  expect(source.match(STORED_TITLE) ?? []).toEqual(passedOn);
});

it("the work log names a read chat by its shown title", () => {
  const source = NodeFS.readFileSync(
    NodePath.join(FEATURES, "threads/thread-work-log.tsx"),
    "utf8",
  );
  expect(source).toMatch(/const readTitle = storedReadTitle && shownThreadTitle\(/u);
});
