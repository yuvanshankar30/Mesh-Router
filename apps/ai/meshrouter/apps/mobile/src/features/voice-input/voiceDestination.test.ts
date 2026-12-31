import { EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { VoiceTranscriber } from "@meshrouter/client-runtime/voice-input";
import * as HttpClient from "effect/http/HttpClient";
import * as Atom from "effect/reactivity/Atom";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { it } from "@effect/vitest";
import { expect, vi } from "vite-plus/test";
import {
  checkGateSession,
  gateFetchWith,
  gateSessionAtom,
  gateSignOutsAtom,
  setOwnerChangedHook,
  signOutOfGate,
  writeKnownComputers,
} from "../../gate/session";
import { gateRegistrations, installGatePolling, unseenComputersAtom } from "../../gate/computers";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  chooseVoiceDestination,
  runSpeech,
  voiceGrantAtom,
  voicePrewarmConnectionAtom,
  voiceRouteAtom,
} from "./voiceDestination";
import { micWriterAtom } from "./dictationState";
import { readVoiceGrant } from "./voiceGrantStorage";

const mocks = vi.hoisted(() => ({
  read: vi.fn<() => Promise<string | null>>(async () => null),
  write: vi.fn(),
  markerRead: vi.fn<() => string>(),
  markerWrite: vi.fn<(id: string) => void>(),
  probe: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
  gate: false,
  onAppState: vi.fn((_event: string, _change: (state: string) => void) => ({ remove: () => {} })),
  gateFetch: vi.fn<typeof fetch>(),
  bytes: vi.fn<() => Promise<Uint8Array>>(),
  savedComputers: vi.fn<(key: string) => string | null>(() => null),
  forgetComputers: vi.fn(async (_key: string) => {}),
  apple: vi.fn<() => Promise<VoiceTranscriber | null>>(async () => null),
  dictation: {
    getState: vi.fn(async () => ({ key: "none", settings: { tone: "formal" } })),
    warm: vi.fn(),
    write: vi.fn(),
    cancel: vi.fn(),
  },
}));
// Off for the original destinations; MeshRouter's default turns it on.
vi.mock("../../gate/isGateApp", () => ({
  get isGateApp() {
    return mocks.gate;
  },
}));
vi.mock("../../gate/session", async (original) => ({
  ...(await original<typeof import("../../gate/session")>()),
  gateFetch: mocks.gateFetch,
}));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { gateUrl: "https://gate.test" } } },
}));
vi.mock("expo-crypto", () => ({}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: mocks.onAppState },
}));
vi.mock("expo", () => ({
  requireOptionalNativeModule: (name: string) =>
    name === "MeshRouterDictation"
      ? mocks.dictation
      : { decodeRecording: async () => new Uint8Array([0, 0]) },
}));
vi.mock("../../native/voiceTranscription", () => ({ getLocalVoiceTranscriber: mocks.apple }));
vi.mock("expo/fetch", () => ({ fetch: mocks.fetch }));
vi.mock("expo-file-system", () => ({
  Paths: { document: "file:///app/" },
  File: class {
    bytes = mocks.bytes;
    textSync = mocks.markerRead;
    writeSync = mocks.markerWrite;
    write(id: string) {
      return Promise.resolve().then(() => mocks.markerWrite(id));
    }
  },
}));
vi.mock("expo-secure-store", () => ({
  getItem: mocks.savedComputers,
  deleteItemAsync: mocks.forgetComputers,
  getItemAsync: mocks.read,
  setItem: mocks.write,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
}));
vi.mock("../../lib/uuid", () => {
  let nextGrant = 0;
  return { uuidv4: () => `test-grant-${++nextGrant}` };
});
vi.mock("../../lib/protectedData", () => ({ whenProtectedDataAvailable: async () => {} }));
vi.mock("../../connection/runtime", async () => ({
  connectionAtomRuntime: Atom.runtime((await import("effect/http")).FetchHttpClient.layer),
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: {
    presentationAtom: Atom.family((id: string) => {
      mocks.probe(id);
      return Atom.make({
        connection: { phase: id === "offline" ? "offline" : "connected" },
        serverConfig: {
          environment: {
            capabilities: { voiceTranscription: true, cloudVoiceTranscription: true },
          },
        },
      });
    }),
  },
}));
vi.mock("../../state/session", async () => {
  const Option = await import("effect/Option");
  return {
    environmentSession: {
      preparedConnectionValueAtom: Atom.family((environmentId: string) =>
        Atom.make(
          Option.some({
            environmentId,
            httpBaseUrl: `https://${environmentId}.test`,
            httpAuthorization: { _tag: "Bearer", token: "fixture" },
          }),
        ),
      ),
      sessionStateAtom: Atom.family((_id: string) => Atom.make(true)),
    },
    sessionHasScope: () => true,
  };
});

// Lives here because this file already loads the real gate/session.ts.
it.effect("forgets the computers only when the gate itself says the phone was removed", () => {
  const signedOut = () => Response.json({ error: "signed_out" }, { status: 401 });
  const removed = () => Response.json({ error: "signed_out", removed: true }, { status: 401 });
  const gateSays = vi.fn(async () => Response.json({ email: "person@example.com" }));
  vi.stubGlobal("fetch", gateSays);
  const unmount = appAtomRegistry.mount(gateSignOutsAtom);
  const before = appAtomRegistry.get(gateSignOutsAtom);
  const answer = (path: string, response: Response) =>
    gateFetchWith(async () => response)(`https://gate.test${path}`);
  return Effect.gen(function* () {
    yield* Effect.promise(() => answer("/gate/session", signedOut()));
    // A computer can answer anything; the gate is asked instead.
    yield* Effect.promise(() => answer("/env/pc/api/auth/session", removed()));
    yield* Effect.promise(() => answer("/gate/../env/pc/api/auth/session", removed()));
    yield* Effect.promise(() => vi.waitFor(() => expect(gateSays).toHaveBeenCalledTimes(2)));
    expect(mocks.forgetComputers).not.toHaveBeenCalled();
    expect(appAtomRegistry.get(gateSignOutsAtom)).toBe(before);

    // At launch the gate can answer before the saved computers were read: they must wait.
    vi.useFakeTimers();
    const forgetting = answer("/gate/session", removed());
    // Lets the answer be read, so that only the wait can be holding the delete back.
    yield* Effect.promise(() => vi.advanceTimersByTimeAsync(0));
    vi.useRealTimers();
    expect(mocks.forgetComputers).not.toHaveBeenCalled();
    yield* Stream.runHead(gateRegistrations).pipe(Effect.provide(FetchHttpClient.layer));
    yield* Effect.promise(() => forgetting);
    expect(mocks.forgetComputers).toHaveBeenCalledExactlyOnceWith("meshrouter.computers");
    expect(appAtomRegistry.get(gateSignOutsAtom)).toBe(before + 1);
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        unmount();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        appAtomRegistry.reset();
      }),
    ),
  );
});

it.effect.each([
  { change: "explicit", keeps: false },
  { change: "expired", keeps: false },
  { change: "changed email", keeps: false },
  // The same person again, after their sign-in ran out: their unsent drafts are still theirs.
  { change: "same person", keeps: true },
  // An older app saved computers without saying whose they were.
  { change: "app update", keeps: true },
])(
  "clears phone titles and drafts before another person's sign-in ($change)",
  ({ change, keeps }) =>
    Effect.gen(function* () {
      const saved = new Map<string, string>();
      mocks.savedComputers.mockImplementation((key) => saved.get(key) ?? null);
      mocks.write.mockImplementation((key: string, value: string) => saved.set(key, value));
      mocks.forgetComputers.mockImplementation(async (key) => {
        saved.delete(key);
      });
      let email = "a@example.com";
      let createdAt = "first";
      let expired = false;
      // Always set in the app. Without it another person is kept out.
      setOwnerChangedHook(async () => {});
      vi.stubGlobal("fetch", async () =>
        expired
          ? Response.json({ error: "signed_out" }, { status: 401 })
          : Response.json({ email, createdAt }),
      );
      yield* Effect.promise(checkGateSession);
      writeKnownComputers(JSON.stringify([{ id: "a-mac", label: "Office", environmentId: "a" }]));
      appAtomRegistry.set(unseenComputersAtom, "Office");
      const listed = Promise.withResolvers<void>();
      const content = new Map([["a", { title: "Old title", draft: "Old draft" }]]);
      // The registry clears the environment's shell and drafts when it processes a removal.
      yield* gateRegistrations.pipe(
        Stream.runForEach((entries) =>
          Effect.promise(async () => {
            if (entries.length > 0) listed.resolve();
            else content.clear();
          }),
        ),
        Effect.provide(FetchHttpClient.layer),
        Effect.forkScoped,
      );
      yield* Effect.promise(() => listed.promise);
      const visible: unknown[] = [];
      const unsubscribe = appAtomRegistry.subscribe(gateSessionAtom, (session) => {
        if (session.state === "signed-in") visible.push(...content.values());
      });
      try {
        if (change === "explicit") yield* Effect.promise(() => signOutOfGate(false));
        if (change === "app update") {
          saved.delete("meshrouter.session-owner");
          appAtomRegistry.set(gateSessionAtom, { state: "unknown" });
        }
        if (change === "expired" || change === "same person") {
          expired = true;
          yield* Effect.promise(checkGateSession);
          expired = false;
        }
        if (!keeps) email = "b@example.com";
        if (change !== "changed email") createdAt = "next";
        yield* Effect.promise(checkGateSession);
        expect(appAtomRegistry.get(gateSessionAtom)).toEqual({ state: "signed-in", email });
        expect(visible).toHaveLength(keeps ? 1 : 0);
        expect(saved.has("meshrouter.computers")).toBe(keeps);
        if (!keeps) expect(appAtomRegistry.get(unseenComputersAtom)).toBeNull();
      } finally {
        unsubscribe();
      }
    }).pipe(
      Effect.scoped,
      Effect.ensuring(
        Effect.sync(() => {
          mocks.savedComputers.mockReset();
          mocks.write.mockReset();
          mocks.forgetComputers.mockReset();
          appAtomRegistry.reset();
          vi.unstubAllGlobals();
        }),
      ),
    ),
);

it("opens with its chats when the gate gives no answer, unless that sign-in had ended", async () => {
  vi.useFakeTimers();
  const saved = new Map<string, string>();
  mocks.savedComputers.mockImplementation((key) => saved.get(key) ?? null);
  mocks.write.mockImplementation((key: string, value: string) => saved.set(key, value));
  const answers = {
    signedIn: async () => Response.json({ email: "a@example.com", createdAt: "first" }),
    offline: () => Promise.reject(new TypeError("offline")),
    unwell: async () => Response.json({ error: "unavailable" }, { status: 503 }),
    silent: () => new Promise<Response>(() => {}),
    ended: async () => Response.json({ error: "signed_out" }, { status: 401 }),
  };
  /** The app starts again, and the gate answers like this. */
  const launch = async (answer: keyof typeof answers) => {
    appAtomRegistry.reset();
    vi.stubGlobal("fetch", answers[answer]);
    void checkGateSession();
    await vi.advanceTimersByTimeAsync(5_000);
    return appAtomRegistry.get(gateSessionAtom);
  };
  const signedIn = { state: "signed-in", email: "a@example.com" };
  try {
    expect(await launch("signedIn")).toEqual(signedIn);
    writeKnownComputers(JSON.stringify([{ id: "a-mac", label: "Office", environmentId: "a" }]));
    expect(await launch("offline")).toEqual(signedIn);
    expect(await launch("unwell")).toEqual(signedIn);
    expect(await launch("silent")).toEqual(signedIn);
    expect(await launch("ended")).toEqual({ state: "signed-out" });
    expect(await launch("offline")).toEqual({ state: "signed-out" });
    expect(await launch("silent")).toEqual({ state: "unknown" });

    // The first start after an update from an app that kept no record of the sign-in.
    const computers = saved.get("meshrouter.computers");
    const older = { state: "signed-in", email: "" };
    saved.delete("meshrouter.session-owner");
    expect(await launch("offline")).toEqual(older);
    expect(await launch("silent")).toEqual(older);
    // Signed out there, it stays signed out, and the same computers come back with the sign-in.
    expect(await launch("ended")).toEqual({ state: "signed-out" });
    expect(await launch("offline")).toEqual({ state: "signed-out" });
    expect(await launch("signedIn")).toEqual(signedIn);
    expect(saved.get("meshrouter.computers")).toBe(computers);
    // The gate's answer can also come after the chats opened.
    saved.delete("meshrouter.session-owner");
    expect(await launch("offline")).toEqual(older);
    vi.stubGlobal("fetch", answers.signedIn);
    await checkGateSession();
    expect(appAtomRegistry.get(gateSessionAtom)).toEqual(signedIn);
    expect(saved.get("meshrouter.computers")).toBe(computers);
  } finally {
    mocks.savedComputers.mockReset();
    mocks.write.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    appAtomRegistry.reset();
  }
});

it.each(["secure store", "marker"])(
  "revokes across restarts when writing the %s fails",
  async (failedStore) => {
    let saved: string | null = null;
    let marker = "";
    mocks.read.mockImplementation(async () => saved);
    mocks.write.mockImplementation((_key: string, value: string) => {
      saved = value;
    });
    mocks.markerRead.mockImplementation(() => marker);
    mocks.markerWrite.mockImplementation((id) => {
      marker = id;
    });
    const host = EnvironmentId.make("my-server");
    try {
      chooseVoiceDestination(host);
      expect(marker).toBe(appAtomRegistry.get(voiceGrantAtom)?.id);
      expect((await readVoiceGrant())?.destination.environmentId).toBe(host);
      mocks.markerRead.mockReturnValueOnce("");
      expect(await readVoiceGrant()).toBeNull();
      const old = { saved, marker };
      const failedWrite = failedStore === "secure store" ? mocks.write : mocks.markerWrite;
      failedWrite.mockImplementationOnce(() => {
        throw new Error("storage unavailable");
      });
      chooseVoiceDestination(null);
      expect(failedStore === "secure store" ? saved : marker).toBe(
        failedStore === "secure store" ? old.saved : old.marker,
      );
      expect(await readVoiceGrant()).toBeNull();
      chooseVoiceDestination(host);
      failedWrite.mockImplementationOnce(() => {
        throw new Error("storage unavailable");
      });
      expect(() => chooseVoiceDestination(EnvironmentId.make("other-host"))).toThrow();
      expect(appAtomRegistry.get(voiceGrantAtom)).toBeNull();
      expect(await readVoiceGrant()).toBeNull();
    } finally {
      mocks.read.mockReset();
      mocks.write.mockReset();
      mocks.markerRead.mockReset();
      mocks.markerWrite.mockReset();
      appAtomRegistry.reset();
    }
  },
);

it("keeps local as the default and never reuses consent for an offline or reselected host", async () => {
  const unmount = appAtomRegistry.mount(voiceRouteAtom);
  try {
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    expect(mocks.probe).not.toHaveBeenCalled();
    chooseVoiceDestination(EnvironmentId.make("offline"));
    expect(appAtomRegistry.get(voiceRouteAtom)).toEqual({ transcriber: null });
    const host = EnvironmentId.make("my-server");
    chooseVoiceDestination(host);
    const first = appAtomRegistry.get(voiceRouteAtom)?.transcriber;
    expect(first).toBeTruthy();
    chooseVoiceDestination(null);
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    chooseVoiceDestination(host);
    const current = appAtomRegistry.get(voiceRouteAtom)?.transcriber;
    await expect(first!.prepare({ signal: new AbortController().signal })).rejects.toThrow(
      "Your transcription choice changed.",
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
    mocks.fetch
      .mockResolvedValueOnce(
        Response.json({
          supported: true,
          state: "ready",
          modelId: "fixture",
          model: "Fixture",
          size: 1,
          supportsStreaming: false,
          supportsTranslation: false,
          acceleration: "cpu",
          modelUnloadTimeout: "never",
          gpuDevices: [],
          benchmarkTier: "cpu",
        }),
      )
      .mockResolvedValueOnce(Response.json({ text: "hello" }));
    const options = { signal: new AbortController().signal };
    const recording = await current!.prepare(options);
    await expect(recording.transcribe("file:///voice.m4a", options)).resolves.toBe("hello");
    expect(mocks.fetch.mock.calls.map(([url, init]) => [String(url), init?.redirect])).toEqual([
      ["https://my-server.test/api/voice/status", "error"],
      ["https://my-server.test/api/voice/transcribe", "error"],
    ]);
    chooseVoiceDestination(host, "openai");
    const cloud = appAtomRegistry.get(voiceRouteAtom)!.transcriber!;
    mocks.fetch.mockResolvedValueOnce(Response.json({ openai: false, xai: true }));
    const missingKey = await cloud.prepare(options);
    await expect(missingKey.start?.("file:///voice.m4a", options)).rejects.toMatchObject({
      code: "unavailable",
      message: expect.stringContaining("No OpenAI API key is set"),
    });
    mocks.fetch.mockResolvedValueOnce(Response.json({ openai: true, xai: true }));
    const recorded = await cloud.prepare(options);
    chooseVoiceDestination(host, "xai");
    await expect(recorded.transcribe("file:///voice.m4a", options)).rejects.toThrow(
      "Your transcription choice changed.",
    );
    mocks.fetch
      .mockResolvedValueOnce(Response.json({ openai: true, xai: true }))
      .mockResolvedValueOnce(Response.json({ text: "cloud" }));
    const next = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
    await expect(next.transcribe("file:///voice.m4a", options)).resolves.toBe("cloud");
    mocks.fetch.mockResolvedValueOnce(
      Response.json(
        {
          _tag: "CloudSpeechError",
          provider: "xai",
          reason: "rejected-key",
        },
        { status: 422 },
      ),
    );
    await expect(next.transcribe("file:///voice.m4a", options)).rejects.toMatchObject({
      _tag: "VoiceTranscriptionError",
      code: "transcription-failed",
      message: expect.stringContaining("rejected this API key"),
    });
    expect(mocks.fetch.mock.calls.slice(2).map(([url]) => new URL(String(url)).pathname)).toEqual([
      "/api/voice/cloud/keys",
      "/api/voice/cloud/keys",
      "/api/voice/cloud/keys",
      "/api/voice/cloud/xai/transcribe",
      "/api/voice/cloud/xai/transcribe",
    ]);
    // OpenRouter without a model is no destination; with one, the exact id travels with the audio.
    chooseVoiceDestination(host, "openrouter");
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    chooseVoiceDestination(host, "openrouter", "acme/transcribe-1");
    mocks.fetch
      .mockResolvedValueOnce(Response.json({ openai: true, xai: true, openrouter: true }))
      .mockResolvedValueOnce(Response.json({ text: "routed" }));
    const routed = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
    await expect(routed.transcribe("file:///voice.m4a", options)).resolves.toBe("routed");
    const upload = new URL(String(mocks.fetch.mock.lastCall![0]));
    expect(upload.pathname).toBe("/api/voice/cloud/openrouter/transcribe");
    expect(upload.searchParams.get("model")).toBe("acme/transcribe-1");
    const failWrite = () => {
      throw new Error("Device storage is unavailable");
    };
    mocks.markerWrite.mockImplementationOnce(failWrite);
    mocks.write.mockImplementationOnce(failWrite);
    expect(() => chooseVoiceDestination(null)).toThrow("Device storage is unavailable");
    expect(appAtomRegistry.get(voiceGrantAtom)).toBeNull();
    await expect(current!.prepare(options)).rejects.toThrow("Your transcription choice changed.");
  } finally {
    unmount();
    appAtomRegistry.reset();
  }
});

it("uses the gate with no grant or computer, and sends the M4A untouched", async () => {
  mocks.gate = true;
  const unmount = appAtomRegistry.mount(voiceRouteAtom);
  try {
    const route = appAtomRegistry.get(voiceRouteAtom);
    expect(route?.transcriber).toBeTruthy();

    // A grant left over from MeshRouter, or a computer that is offline, changes nothing.
    chooseVoiceDestination(EnvironmentId.make("offline"), "openai");
    expect(appAtomRegistry.get(voiceRouteAtom)).toBe(route);
    expect(appAtomRegistry.get(voicePrewarmConnectionAtom)).toBeNull();

    const m4a = new Uint8Array([0, 0, 0, 24, 102]);
    mocks.bytes.mockResolvedValue(m4a);
    mocks.gateFetch.mockImplementation(async (url) =>
      Response.json(String(url).endsWith("/gate/voice") ? { available: true } : { text: "hello" }),
    );
    const options = { signal: new AbortController().signal };
    await route!.transcriber!.check!(options);
    const recording = await route!.transcriber!.prepare(options);
    expect(appAtomRegistry.get(micWriterAtom)).toBe("website");
    await expect(recording.transcribe("file:///voice.m4a", options)).resolves.toBe("hello");
    const [url, init] = mocks.gateFetch.mock.calls[1]!;
    expect(url).toBe("https://gate.test/gate/transcribe");
    expect(init?.headers).toEqual({ "content-type": "audio/mp4" });
    expect(init?.body).toBe(m4a);

    mocks.bytes.mockResolvedValue(new Uint8Array());
    await expect(recording.transcribe("file:///voice.m4a", options)).rejects.toMatchObject({
      code: "transcription-failed",
    });
    expect(mocks.gateFetch).toHaveBeenCalledTimes(2);
  } finally {
    mocks.gate = false;
    unmount();
    appAtomRegistry.reset();
  }
});

it.each([
  { website: "signed out", asked: 0 },
  { website: "without a Groq key", asked: 1 },
])("uses Apple's dictation with no key and a website $website", async ({ asked }) => {
  mocks.gate = true;
  mocks.gateFetch.mockReset();
  mocks.gateFetch.mockImplementation(async () => Response.json({ available: false }));
  const transcribe = vi.fn(async () => "Hello from Apple.");
  mocks.apple.mockResolvedValueOnce({ prepare: async () => ({ locale: "en-US", transcribe }) });
  if (asked === 0) appAtomRegistry.set(gateSessionAtom, { state: "signed-out" });
  try {
    // The mic shows wherever the route has a transcriber.
    const mic = appAtomRegistry.get(voiceRouteAtom)!.transcriber!;
    const options = { signal: new AbortController().signal };
    await mic.check!(options);
    const recording = await mic.prepare(options);
    expect(appAtomRegistry.get(micWriterAtom)).toBe("apple");
    await expect(recording.transcribe("file:///voice.m4a", options)).resolves.toBe(
      "Hello from Apple.",
    );
    expect(mocks.gateFetch).toHaveBeenCalledTimes(asked);
    expect(mocks.dictation.warm).not.toHaveBeenCalled();
  } finally {
    mocks.gate = false;
    appAtomRegistry.reset();
  }
});

it("uses the engine with a key, and never the gate when the key fails", async () => {
  mocks.gate = true;
  mocks.gateFetch.mockClear();
  const unmount = appAtomRegistry.mount(voiceRouteAtom);
  try {
    const route = appAtomRegistry.get(voiceRouteAtom)!.transcriber!;
    const options = { signal: new AbortController().signal };

    mocks.dictation.getState.mockResolvedValueOnce({ key: "saved", settings: { tone: "formal" } });
    mocks.dictation.write.mockResolvedValueOnce({ ok: true, text: "Hello.", heard: "hello" });
    const withKey = await route.prepare(options);
    await expect(withKey.transcribe("file:///voice.m4a", options)).resolves.toBe("Hello.");

    mocks.dictation.getState.mockResolvedValueOnce({ key: "saved", settings: { tone: "formal" } });
    mocks.dictation.write.mockResolvedValueOnce({ ok: false, problem: "badKey" });
    const refused = await route.prepare(options);
    await expect(refused.transcribe("file:///voice.m4a", options)).rejects.toMatchObject({
      message: expect.stringContaining("refused your key"),
    });

    mocks.dictation.getState.mockResolvedValueOnce({
      key: "unreadable",
      settings: { tone: "formal" },
    });
    await expect(route.prepare(options)).rejects.toMatchObject({
      message: expect.stringContaining("can’t be read"),
    });
    expect(mocks.gateFetch).not.toHaveBeenCalled();
  } finally {
    mocks.gate = false;
    unmount();
    appAtomRegistry.reset();
  }
});

it("names the gate's origin when speech goes to a computer behind it", async () => {
  mocks.fetch.mockResolvedValue(new Response(null, { status: 204 }));
  const origins: Array<string | null> = [];
  for (const url of [
    "https://gate.test/env/pc/api/voice/x",
    "https://my-server.test/api/voice/x",
  ]) {
    await runSpeech(HttpClient.post(url));
    const [sentTo, init] = mocks.fetch.mock.lastCall!;
    expect([String(sentTo), init?.redirect]).toEqual([url, "error"]);
    origins.push(new Headers(init?.headers).get("origin"));
  }
  expect(origins).toEqual(["https://gate.test", null]);
});

it("asks the gate who is signed in again after a failed first check", async () => {
  vi.useFakeTimers();
  const tick = vi.fn();
  const stop = installGatePolling(tick);
  try {
    expect(appAtomRegistry.get(unseenComputersAtom)).toBeNull();
    // The sheet that says "sign in again" must not appear for a gate that is only unwell.
    mocks.gateFetch.mockReset();
    mocks.fetch.mockResolvedValue(Response.json({ error: "unavailable" }, { status: 503 }));
    vi.stubGlobal("fetch", mocks.fetch);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(appAtomRegistry.get(gateSessionAtom).state).toBe("unknown");

    mocks.fetch.mockResolvedValue(Response.json({ email: "owner@kite.example" }));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(appAtomRegistry.get(gateSessionAtom)).toEqual({
      state: "signed-in",
      email: "owner@kite.example",
    });
    const asked = mocks.fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mocks.fetch).toHaveBeenCalledTimes(asked);
    // Computer polls start only once the gate has confirmed the session.
    expect(tick).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    appAtomRegistry.reset();
  }
});

it("asks the gate once when Control Center was opened and closed", () => {
  const tick = vi.fn();
  appAtomRegistry.set(gateSessionAtom, { state: "signed-in", email: "owner@kite.example" });
  mocks.onAppState.mockClear();
  const stop = installGatePolling(tick);
  try {
    tick.mockClear();
    const change = mocks.onAppState.mock.lastCall![1];
    for (const state of ["inactive", "active"]) change(state);
    expect(tick).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    appAtomRegistry.reset();
  }
});
