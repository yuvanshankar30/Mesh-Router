// A stand-in MeshRouter server. test/harness.ts puts the OLD_ names in front.
const closes = [];
const calls = [];
/** What the other computer does when asked for its list: "refuse", "silent" or nothing, for an empty list. */
let linked = "";
const thread = (id, more = {}) => ({
  id,
  projectId: "p1",
  title: `Chat ${id}`,
  updatedAt: "2026-12-26T10:00:00.000Z",
  status: "completed",
  activeRunId: null,
  modelSelection: {
    instanceId: "claude",
    model: "opus",
    options: [{ id: "ultracode", value: true }],
  },
  lineage: { parentThreadId: null },
  ...more,
});
const agent = (id, parent, more = {}) =>
  thread(id, {
    lineage: { parentThreadId: parent, relationshipToParent: "subagent", rootThreadId: "busy" },
    ...more,
  });
const answers = {
  "server.getConfig": {
    environment: { capabilities: { threadStop: true } },
    settings: {
      defaultRuntimeMode: "auto",
      projectSettingsOverrides: {
        careful: { defaultRuntimeMode: "approval-required" },
        open: { defaultRuntimeMode: "full-access" },
      },
    },
    managedPolicy: { limits: { maxRuntimeMode: "auto" } },
    providers: [
      {
        instanceId: "claude",
        driver: "claudeAgent",
        displayName: "me@example.com",
        enabled: true,
        status: "ready",
        models: [
          { slug: "small" },
          {
            slug: "opus",
            name: "Opus",
            isDefault: true,
            capabilities: {
              optionDescriptors: [
                {
                  id: "effort",
                  label: "Reasoning",
                  type: "select",
                  options: [
                    { id: "low", label: "Low" },
                    { id: "high", label: "High", isDefault: true },
                    { id: "ultrathink", label: "Ultrathink" },
                  ],
                  promptInjectedValues: ["ultrathink"],
                },
                { id: "ultracode", label: "Ultracode", type: "boolean" },
                {
                  id: "serviceTier",
                  label: "Service Tier",
                  type: "select",
                  currentValue: "default",
                  options: [
                    { id: "default", label: "Standard" },
                    { id: "priority", label: "Priority" },
                  ],
                },
                {
                  id: "only",
                  label: "One choice",
                  type: "select",
                  currentValue: "a",
                  options: [{ id: "a", label: "A" }],
                },
              ],
            },
          },
        ],
      },
      {
        instanceId: "api-openrouter",
        driver: "codex",
        displayName: "Work key",
        apiProvider: { id: "openrouter", name: "OpenRouter" },
        enabled: true,
        status: "ready",
        models: [{ slug: "z-ai/glm-5.4", name: "GLM 5.4", isDefault: true }],
      },
      { instanceId: "off", driver: "codex", enabled: false, status: "disabled", models: [] },
      { instanceId: "many", driver: "opencode", enabled: true, status: "ready", models: [{}] },
      {
        instanceId: "plain",
        driver: "opencode",
        enabled: true,
        status: "ready",
        models: [{ slug: "first" }, { slug: "second" }],
      },
    ],
  },
  "orchestration.launchThread": { threadId: "t" },
  "orchestration.dispatchCommand": { sequence: 1 },
};
const reply = (body, type, extra = {}) =>
  new Response(body, { headers: { "content-type": type, ...extra } });

let monitorDown = false;
/** How long its status takes. */
let stall = 0;
/** How many bytes of nothing come before its status and its chat list. */
let pad = 0;
const padded = (value) => reply(" ".repeat(pad) + JSON.stringify(value), "application/json");
/** Everything this computer was asked since the last look. */
const asked = [];

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const headers = Object.fromEntries(request.headers);
    const path = url.pathname;
    if (path === "/asked") return Response.json(asked.splice(0));
    asked.push(`${request.method} ${path}${url.search}`);
    // Accepts the request and never answers, like a frozen server.
    if (headers.authorization === "Bearer frozen")
      await new Promise((resolve) => setTimeout(resolve, 60_000));
    // Answers later than most requests may take, like a server that installs its browser first.
    if (url.searchParams.has("slow")) await new Promise((resolve) => setTimeout(resolve, 3000));
    const expired = headers.authorization === "Bearer expired";
    if (path === "/monitor-down") {
      monitorDown = url.search === "?on";
      return new Response("");
    }
    if (path === "/stall") {
      stall = Number(url.search.slice(1));
      return new Response("");
    }
    // Packed when asked for, as a MeshRouter server packs a big answer.
    if (path === "/packed") {
      const body = new Blob([JSON.stringify({ asked: headers["accept-encoding"] })]).stream();
      return headers["accept-encoding"] === "gzip"
        ? new Response(body.pipeThrough(new CompressionStream("gzip")), {
            headers: { "content-type": "application/json", "content-encoding": "gzip" },
            encodeBody: "manual",
          })
        : new Response(body, { headers: { "content-type": "application/json" } });
    }
    if (path === "/api/auth/session") {
      if (stall) await new Promise((resolve) => setTimeout(resolve, stall));
      if (monitorDown) return new Response("private detail", { status: 503 });
      return padded({ authenticated: !expired });
    }
    if (path === "/pad") {
      pad = Number(url.search.slice(1));
      return new Response("");
    }
    if (expired && (path.startsWith("/api/") || path === "/ws"))
      return Response.json({ code: "auth_invalid" }, { status: 401 });
    if (request.headers.get("upgrade") === "websocket") {
      if (path === "/ws/refuse") return new Response("secret detail", { status: 403 });
      if (path === "/api/preview/tunnel" && url.searchParams.get("port") === "1")
        return new Response("secret detail", {
          status: 404,
          headers: { [`${OLD_X_HEADER}tunnel-port-refused`]: "secret detail" },
        });
      const [client, server] = Object.values(new WebSocketPair());
      server.binaryType = "arraybuffer";
      server.accept();
      server.addEventListener("message", (event) => {
        asked.push(`message ${event.data}`);
        if (event.data === "headers")
          server.send(JSON.stringify({ path: path + url.search, headers }));
        else if (event.data === "close-me") server.close(4001, "bye");
        else if (String(event.data).startsWith('{"_tag":"Request","id"')) {
          const { id, tag, payload } = JSON.parse(event.data);
          calls.push({ tag, payload, auth: headers.authorization, query: url.search });
          const fail = payload.text === "refuse me";
          const exit = fail
            ? { _tag: "Failure", cause: { secret: "detail" } }
            : { _tag: "Success", value: answers[tag] };
          server.send(JSON.stringify({ _tag: "Exit", requestId: id, exit }));
        } else server.send(event.data);
      });
      server.addEventListener("close", (event) => closes.push(event.code));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (path === "/thread-stop") {
      answers["server.getConfig"].environment.capabilities.threadStop = url.search === "?on";
      return new Response("");
    }
    if (path === "/linked") {
      linked = url.search.slice(1);
      return new Response("");
    }
    // A chat and a signed file link that only the computer with this token has made.
    const mine = headers.authorization?.slice("Bearer ".length);
    if (path === `/api/orchestration/threads/chat-${mine}/bounded`)
      return Response.json({
        projection: { thread: thread(`chat-${mine}`), runs: [], runtimeRequests: [], messages: [] },
      });
    if (path.startsWith("/api/assets/"))
      return path === `/api/assets/signed-${mine}/note.txt`
        ? reply(`note of ${mine}`, "text/plain")
        : new Response("", { status: 403 });
    if (path === "/closes") return Response.json(closes);
    if (path === "/calls") return Response.json(calls.splice(0));
    if (path === "/api/orchestration/shell") {
      if (headers[OLD_PROTOCOL_HEADER] !== "2") return new Response("", { status: 400 });
      if (headers.authorization === "Bearer token-mac") {
        if (linked === "refuse") return new Response("", { status: 500 });
        if (linked === "silent") await new Promise((resolve) => setTimeout(resolve, 10_000));
        return Response.json({ projects: [], threads: [] });
      }
      return padded({
        projects: [{ id: "p1", title: "hello" }],
        threads: [
          thread("old", { updatedAt: "2026-12-25T10:00:00.000Z" }),
          thread("busy", { activeRunId: "run:1" }),
          thread("asks", { pendingRuntimeRequest: { id: "r" } }),
          thread("gone", { archivedAt: "2026-12-26T10:00:00.000Z" }),
          thread("child", { lineage: { parentThreadId: "old" } }),
          agent("helper", "busy", { status: "running", activeRunId: "run:h" }),
          agent("nested", "helper", { status: "waiting" }),
          agent("own", "helper", { status: "running", creationSource: "provider" }),
          agent("finished", "busy"),
          // Its turn is over, and it waits for its own build.
          agent("builds", "finished", {
            pendingBackgroundTasks: [{ taskId: "b", kind: "command", awaited: true }],
          }),
          // The archived fork of "busy" that it works for is not listed.
          agent("fork-helper", "fork", { status: "running", activeRunId: "run:f" }),
        ],
      });
    }
    if (path === "/api/orchestration/threads/busy/bounded")
      return Response.json({
        projection: {
          thread: thread("busy"),
          runs: [
            { id: "run:0", status: "completed" },
            { id: "run:1", status: "running" },
            { id: "run:2", status: "queued" },
          ],
          runtimeRequests: [],
          messages: [
            { id: "m1", role: "user", text: "Hi", createdAt: "2026-12-26T10:00:00.000Z" },
            {
              id: "m2",
              role: "assistant",
              text: "x".repeat(5000),
              createdAt: "2026-12-26T10:00:01.000Z",
            },
            { id: "m3", role: "assistant", text: " ", createdAt: "2026-12-26T10:00:02.000Z" },
          ],
        },
      });
    if (path === "/api/orchestration/threads/helped/bounded") {
      const message = (id, text, more = {}) => ({
        id,
        role: "user",
        text,
        createdAt: "2026-12-26T10:00:00.000Z",
        createdBy: "user",
        creationSource: "web",
        ...more,
      });
      const server = { createdBy: "agent", creationSource: "server" };
      return Response.json({
        projection: {
          thread: thread("helped"),
          runs: [],
          runtimeRequests: [],
          messages: [
            message("m1", "Get the site ready"),
            message(
              "m2",
              [
                'Delegated task "Check "every" link" [completed] in child thread thread:delegated-task:command%3Amcp%3Ade56 (…a1b2):\nAll links work.\n\nNo more to do.',
                "Delegated task [failed] (…c3d4). Use task_status with taskId node:c3d4 to read the result.",
                "Delegated task node:e5f6 reached a terminal state. Use task_status with taskId node:e5f6 to read the result.",
              ].join("\n\n"),
              server,
            ),
            message("m3", "Delegated task node:1 asked a question and is still working. Read it…", {
              ...server,
              notification: { summary: 'Delegated task "Links" has a question' },
            }),
            message("m4", "Continue where you left off.", server),
            message("m5", "Please also check the menu", {
              createdBy: "agent",
              creationSource: "mcp",
            }),
            message("m6", "All done", { role: "assistant", createdBy: "agent" }),
          ],
        },
      });
    }
    if (path === "/api/orchestration/threads/broken/bounded")
      return Response.json({
        projection: {
          thread: thread("broken"),
          runs: [
            { id: "run:0", status: "failed" },
            { id: "run:1", status: "failed" },
          ],
          runtimeRequests: [],
          messages: [],
          turnItems: [
            { type: "error", runId: "run:0", failure: { message: "An older problem" } },
            {
              type: "error",
              runId: "run:1",
              failure: { message: `Not found. ${"x".repeat(500)}` },
            },
            { type: "user_message", runId: "run:1" },
          ],
        },
      });
    if (path.startsWith("/api/orchestration/threads/")) return new Response("no", { status: 404 });
    if (path === `${OLD_WELL_KNOWN}environment`) return Response.json({});
    if (path === "/page.html")
      return reply("<script>1</script>", "text/html; charset=utf-8", {
        "content-security-policy": "sandbox allow-scripts allow-same-origin",
      });
    if (path === "/bare.html") return reply("<p>hi</p>", "text/html");
    if (path === "/image.svg") return reply("<svg/>", "image/svg+xml");
    if (path === "/feed.xml") return reply("<a/>", "application/xml");
    if (path === "/file.pdf") return reply("%PDF", "application/pdf");
    // What a taken-over computer could send.
    if (path === "/fake.pdf")
      return reply("<script>1</script>", "application/pdf; a=b, text/html");
    if (path === "/fake-list.pdf")
      return reply("<script>1</script>", "application/pdf, text/html; a=b");
    if (path === "/fake-mark")
      return new Response("", { headers: { "x-meshrouter-signin": "1" } });
    if (path === "/noisy")
      return reply("ok", "text/plain", {
        "set-cookie": "meshrouter=1",
        server: "meshrouter",
        "access-control-allow-origin": "*",
        "access-control-allow-credentials": "true",
        "clear-site-data": '"*"',
        refresh: "0;url=https://evil.example",
        link: "<https://evil.example>; rel=preload",
        "service-worker-allowed": "/",
      });
    if (path === "/redirect")
      return new Response(null, { status: 302, headers: { location: url.searchParams.get("to") } });
    return Response.json({
      method: request.method,
      path: path + url.search,
      headers,
      body: await request.text(),
    });
  },
};
