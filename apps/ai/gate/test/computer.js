// A stand-in T3 server.
const closes = [];
const calls = [];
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
const answers = {
  "server.getConfig": {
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
      { instanceId: "off", driver: "codex", enabled: false, status: "disabled", models: [] },
      { instanceId: "many", driver: "opencode", enabled: true, status: "ready", models: [{}] },
    ],
  },
  "orchestration.launchThread": { threadId: "t" },
  "orchestration.dispatchCommand": { sequence: 1 },
};
const reply = (body, type, extra = {}) =>
  new Response(body, { headers: { "content-type": type, ...extra } });

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const headers = Object.fromEntries(request.headers);
    const path = url.pathname;
    if (request.headers.get("upgrade") === "websocket") {
      if (path === "/ws/refuse") return new Response("secret detail", { status: 403 });
      const [client, server] = Object.values(new WebSocketPair());
      server.binaryType = "arraybuffer";
      server.accept();
      server.addEventListener("message", (event) => {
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
    if (path === "/closes") return Response.json(closes);
    if (path === "/calls") return Response.json(calls.splice(0));
    if (path === "/api/orchestration/shell") {
      if (headers["x-t3-orchestration-protocol"] !== "2") return new Response("", { status: 400 });
      return Response.json({
        projects: [{ id: "p1", title: "hello" }],
        threads: [
          thread("old", { updatedAt: "2026-12-25T10:00:00.000Z" }),
          thread("busy", { activeRunId: "run:1" }),
          thread("asks", { pendingRuntimeRequest: { id: "r" } }),
          thread("gone", { archivedAt: "2026-12-26T10:00:00.000Z" }),
          thread("child", { lineage: { parentThreadId: "old" } }),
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
    if (path.startsWith("/api/orchestration/threads/")) return new Response("no", { status: 404 });
    if (path === "/.well-known/t3/environment") return Response.json({});
    if (path === "/page.html")
      return reply("<script>1</script>", "text/html; charset=utf-8", {
        "content-security-policy": "sandbox allow-scripts allow-same-origin",
      });
    if (path === "/bare.html") return reply("<p>hi</p>", "text/html");
    if (path === "/image.svg") return reply("<svg/>", "image/svg+xml");
    if (path === "/feed.xml") return reply("<a/>", "application/xml");
    if (path === "/file.pdf") return reply("%PDF", "application/pdf");
    if (path === "/noisy")
      return reply("ok", "text/plain", {
        "set-cookie": "t3=1",
        server: "t3",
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
