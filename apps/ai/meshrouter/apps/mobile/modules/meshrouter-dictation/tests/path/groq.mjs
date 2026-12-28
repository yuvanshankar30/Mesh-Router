// Groq on 127.0.0.1, answering in the shape Groq documents. `POST /plan` sets the answers, `GET /seen` lists what
// was asked. Plan: { connect: ms, uplink: kbit/s, speech: [step], chat: [step], models: [step] }; the last step repeats.
// Step: { delay, status, headers, text, language, noSpeech, logprob, finish, raw, fault }.
// Fault: "cut" (half the promised bytes), "cutChunked" (half, no length promised), "hang", "drop" or "drip".
import * as NodeHttp from "node:http";

const KEY = process.argv[2];
let plan = {};
let seen = [];
let sound = Buffer.alloc(0);
const known = new WeakSet();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const refusal = (message, code) => ({
  error: { message, type: "invalid_request_error", ...(code && { code }) },
});

function transcription(step) {
  const text = ` ${step.text ?? "hello there"}`;
  const segment = {
    id: 0,
    seek: 0,
    start: 0,
    end: 3.2,
    text,
    tokens: [50365, 2425, 456],
    temperature: 0,
    avg_logprob: step.logprob ?? -0.21,
    compression_ratio: 1.1,
    no_speech_prob: step.noSpeech ?? 0.01,
  };
  return {
    task: "transcribe",
    language: step.language ?? "English",
    duration: 3.2,
    text,
    segments: [segment],
    x_groq: { id: "req_standin" },
  };
}

const completion = (step, model) => ({
  id: "chatcmpl-standin",
  object: "chat.completion",
  created: 1_790_000_000,
  model,
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: step.text ?? "Hello there." },
      logprobs: null,
      finish_reason: step.finish ?? "stop",
    },
  ],
  usage: { prompt_tokens: 320, completion_tokens: 12, total_tokens: 332 },
  x_groq: { id: "req_standin" },
});

/** The fields of a multipart body, and its file. */
function form(body, type) {
  const boundary = Buffer.from(`--${/boundary=(.+)$/.exec(type ?? "")?.[1]}`);
  const fields = {};
  for (let at = body.indexOf(boundary); at >= 0;) {
    const next = body.indexOf(boundary, at + boundary.length);
    if (next < 0) break;
    const part = body.subarray(at + boundary.length + 2, next - 2);
    const split = part.indexOf("\r\n\r\n");
    const name = /name="([^"]+)"/.exec(part.subarray(0, split).toString())?.[1];
    fields[name] = name === "file" ? part.subarray(split + 4) : part.subarray(split + 4).toString();
    at = next;
  }
  return fields;
}

/** What Groq would refuse, or null. Fills in `asked`. */
function fault(kind, request, body, asked) {
  if (asked.auth !== "ok") return [401, refusal("Invalid API Key", "invalid_api_key")];
  if (kind === "models") return null;
  if (request.method !== "POST") return [405, refusal("Method not allowed")];
  if (kind === "chat") {
    Object.assign(asked, JSON.parse(body.toString()));
    return asked.model && asked.messages?.length ? null : [400, refusal("messages is missing")];
  }
  const { file, ...fields } = form(body, request.headers["content-type"]);
  Object.assign(asked, fields);
  if (!file || !fields.model) return [400, refusal("file or model is missing")];
  sound = file;
  return file.subarray(4, 8).toString() === "ftyp"
    ? null
    : [400, refusal("could not process file - is it a valid media file?")];
}

async function answer(request, response) {
  const at = performance.now();
  const { socket } = request;
  const newConnection = !known.has(socket);
  known.add(socket);
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);

  if (request.url === "/plan") {
    plan = JSON.parse(body.toString());
    seen = [];
    return response.end("{}");
  }
  if (request.url === "/seen") return response.end(JSON.stringify(seen));
  if (request.url === "/sound") return response.end(sound);

  const kind = { transcriptions: "speech", completions: "chat", models: "models" }[
    request.url.split("/").at(-1)
  ];
  const auth = request.headers.authorization;
  const { authorization: _, ...otherHeaders } = request.headers;
  const asked = {
    kind,
    method: request.method,
    newConnection,
    auth: auth === `Bearer ${KEY}` ? "ok" : auth ? "wrong" : "none",
    keyElsewhere:
      `${request.url}${JSON.stringify(otherHeaders)}${body.toString("latin1")}`.includes(KEY),
    bytes: body.length,
  };
  const turn = seen.filter((one) => one.kind === kind && one.auth !== "none").length;
  seen.push(asked);

  const steps = plan[kind] ?? [{}];
  const step = steps[Math.min(turn, steps.length - 1)];
  const refused = fault(kind, request, body, asked);
  const pause =
    (newConnection ? (plan.connect ?? 0) : 0) +
    (kind === "speech" && plan.uplink ? (body.length * 8) / plan.uplink : 0) +
    (refused ? 0 : (step.delay ?? 0));
  if (pause) await wait(pause);
  asked.ms = performance.now() - at;

  if (step.fault === "hang" && !refused) return;
  if (step.fault === "drop" && !refused) return socket.destroy();
  const status = refused?.[0] ?? step.status ?? 200;
  const good = {
    speech: transcription,
    chat: completion,
    models: () => ({ object: "list", data: [] }),
  };
  const shape =
    refused?.[1] ??
    (status === 200 ? good[kind](step, asked.model) : refusal(step.text ?? `status ${status}`));
  const bytes = Buffer.from(step.raw ?? JSON.stringify(shape));
  const headers = { "content-type": "application/json", ...step.headers };
  if (step.fault !== "cutChunked") headers["content-length"] = bytes.length;
  response.writeHead(status, headers);
  if (request.method === "HEAD") return response.end();
  if (step.fault?.startsWith("cut")) {
    response.write(bytes.subarray(0, bytes.length / 2), () => socket.destroy());
    return;
  }
  if (step.fault === "drip") {
    // One byte at a time: never quite silent, never done in time.
    for (const byte of bytes) {
      if (socket.destroyed) return;
      response.write(Buffer.of(byte));
      await wait(50);
    }
  }
  response.end(step.fault === "drip" ? undefined : bytes);
}

const server = NodeHttp.createServer((request, response) => {
  answer(request, response).catch((error) => {
    console.error(`stand-in: ${error.message}`);
    response.destroy();
  });
});
server.keepAliveTimeout = 400_000;
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
process.stdin.resume().on("end", () => process.exit(0));
