/**
 * A provider on 127.0.0.1 for tests: it records every request and answers with whatever the test
 * scripts, as recorded Chat Completions, Messages or Responses streams. Never used with a real key.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a plain fake HTTP server.
import * as NodeHttp from "node:http";

import { isRecord, parseJson, type Json } from "../json.ts";

export const FAKE_KEY = "sk-test-REALKEY-do-not-leak";

export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  readonly body: Json;
  /** Resolves when the exchange closes: true when the caller hung up before the reply ended. */
  readonly aborted: Promise<boolean>;
}

export type FakeHandler = (
  request: FakeRequest,
  response: NodeHttp.ServerResponse,
  index: number,
) => void;

export const startFakeProvider = async (handler: FakeHandler) => {
  const requests: Array<FakeRequest> = [];
  const server = NodeHttp.createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const parsed = parseJson(Buffer.concat(chunks).toString("utf8"));
      const closed = new Promise<boolean>((resolve) => {
        response.once("close", () => resolve(!response.writableFinished));
      });
      const seen: FakeRequest = {
        method: request.method ?? "",
        path: request.url ?? "",
        headers: request.headers,
        body: isRecord(parsed) ? parsed : {},
        aborted: closed,
      };
      requests.push(seen);
      handler(seen, response, requests.length - 1);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
};

export const replyJson = (
  response: NodeHttp.ServerResponse,
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) => {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(body));
};

export const openStream = (response: NodeHttp.ServerResponse) => {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.flushHeaders();
};

/** Chat Completions chunks, then [DONE]. */
export const replyChat = (response: NodeHttp.ServerResponse, chunks: ReadonlyArray<unknown>) => {
  openStream(response);
  for (const chunk of chunks) response.write(`data: ${JSON.stringify(chunk)}\n\n`);
  response.end("data: [DONE]\n\n");
};

/** Named events, as Anthropic Messages and OpenAI Responses stream. */
export const replyEvents = (
  response: NodeHttp.ServerResponse,
  events: ReadonlyArray<{ readonly type: string }>,
) => {
  openStream(response);
  for (const event of events) {
    response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  }
  response.end();
};

export const chunk = (delta: Json, finish: string | null = null) => ({
  id: "chatcmpl-fake",
  object: "chat.completion.chunk",
  choices: [{ index: 0, delta, finish_reason: finish }],
});

export const usageChunk = (prompt: number, completion: number, cached = 0) => ({
  id: "chatcmpl-fake",
  choices: [],
  usage: {
    prompt_tokens: prompt,
    completion_tokens: completion,
    prompt_tokens_details: { cached_tokens: cached },
  },
});

/** A tool call as providers stream it: the name first, then the arguments in pieces. */
export const toolCallChunks = (index: number, id: string, name: string, args: unknown) => {
  const json = JSON.stringify(args);
  const half = Math.ceil(json.length / 2);
  return [
    chunk({ tool_calls: [{ index, id, type: "function", function: { name, arguments: "" } }] }),
    chunk({ tool_calls: [{ index, function: { arguments: json.slice(0, half) } }] }),
    chunk({ tool_calls: [{ index, function: { arguments: json.slice(half) } }] }),
  ];
};

export const textReply = (...pieces: ReadonlyArray<string>) => [
  ...pieces.map((content) => chunk({ content })),
  chunk({}, "stop"),
  usageChunk(300, 40, 100),
];

/** Text, then two calls whose pieces arrive interleaved. */
export const PARALLEL_CALLS = [
  chunk({ content: "Let me look." }),
  chunk({
    tool_calls: [{ index: 0, id: "call_a", function: { name: "Read", arguments: '{"file_' } }],
  }),
  chunk({
    tool_calls: [{ index: 1, id: "call_b", function: { name: "Bash", arguments: '{"command"' } }],
  }),
  chunk({ tool_calls: [{ index: 0, function: { arguments: 'path":"a.txt"}' } }] }),
  chunk({ tool_calls: [{ index: 1, function: { arguments: ':"ls"}' } }] }),
  chunk({}, "tool_calls"),
  usageChunk(300, 40, 100),
];
