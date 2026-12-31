/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real module in node; only the phone's native parts, its connections and the computers are stood in */
import * as Option from "effect/Option";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type * as DirectAtoms from "effect/reactivity/Atom";

interface Saved {
  readonly id: string;
  readonly label: string;
  readonly gate?: boolean;
  readonly address?: string;
  readonly tag?: string;
  /** The pairing in use, where the computer has several. */
  readonly pairing?: string;
}

const mocks = vi.hoisted(() => ({
  catalog: undefined as unknown as DirectAtoms.Writable<any>,
  ready: true,
  list: null as string | null,
  locked: false,
  /** What was handed to the Watch's side, in order with the calls to the computers. */
  log: [] as string[],
  changed: undefined as (() => void) | undefined,
  appState: undefined as ((state: string) => void) | undefined,
  minted: [] as Array<{ environmentId: string; input: unknown }>,
  canMint: true,
  revoked: [] as Array<{ from: string; sessionId: string }>,
  /** This iPhone's own session on the computers. */
  own: "phone-1" as string | undefined,
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({
    watchReady: () => mocks.ready,
    computers: () => {
      if (mocks.locked) throw new Error("locked");
      return mocks.list;
    },
    setComputers: (json: string) => {
      mocks.log.push(`list ${JSON.parse(json).map((one: Saved) => one.id)}`);
      mocks.list = json;
    },
    addListener: (_event: string, listener: () => void) => {
      mocks.changed = listener;
      return { remove: () => {} };
    },
  }),
}));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mocks.appState = listener;
      return { remove: () => {} };
    },
  },
}));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: "runtime" }));
vi.mock("../state/auth", () => ({ authEnvironment: { createPairingCredential: "mint" } }));
vi.mock("@meshrouter/client-runtime/state/runtime", () => ({
  createRuntimeCommand: (_runtime: unknown, { label }: { label: string }) =>
    label.endsWith("own-session") ? "own" : "revoke",
  runAtomCommand: async (_registry: unknown, command: unknown, input: any) => {
    if (command === "own") return { _tag: "Success", value: { sessionId: mocks.own } };
    if (command === "revoke") {
      mocks.log.push(`end ${input.sessionId}`);
      mocks.revoked.push({ from: input.prepared.httpBaseUrl, sessionId: input.sessionId });
      return { _tag: "Success" };
    }
    if (!mocks.canMint) return { _tag: "Failure" };
    mocks.minted.push(input);
    return { _tag: "Success", value: { credential: `code-${input.environmentId}` } };
  },
}));
vi.mock("../connection/catalog", async () => {
  const Atom = await import("effect/reactivity/Atom");
  mocks.catalog = Atom.make<any>([]).pipe(Atom.keepAlive);
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make((get) => {
        const saved = get(mocks.catalog) as Saved[] | null;
        return {
          isReady: saved !== null,
          entries: new Map((saved ?? []).map((one) => [one.id, { target: target(one) }])),
        };
      }),
      stateAtom: Atom.family((id: string) =>
        Atom.make((get) =>
          AsyncResultSuccess({ phase: find(get, id)?.address ? "connected" : "backoff" }),
        ),
      ),
    },
  };
});
vi.mock("../state/session", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return {
    environmentSession: {
      preparedConnectionValueAtom: Atom.family((id: string) =>
        Atom.make((get) => {
          const one = find(get, id);
          return one?.address
            ? Option.some({ httpBaseUrl: `${one.address}/`, target: target(one) })
            : Option.none();
        }),
      ),
    },
  };
});

const find = (get: DirectAtoms.AtomContext, id: string) =>
  ((get(mocks.catalog) ?? []) as Saved[]).find((one) => one.id === id);
const target = ({ id, label, gate, tag = "BearerConnectionTarget", pairing = id }: Saved) => ({
  _tag: tag,
  connectionId: gate ? `gate:${id}` : pairing,
  environmentId: id,
  label,
});
const AsyncResultSuccess = <A>(value: A) => ({
  _tag: "Success",
  value,
  waiting: false,
  timestamp: 0,
  "~effect/reactivity/AsyncResult": { E: (_: never) => _, A: (_: never) => _ },
});

const DAY = 86_400_000;
let keys = 0;
/** Sessions the computers accept, by key. */
let sessions: Map<string, { sessionId: string; expiresAt: string }>;
let lifetime = 30 * DAY;
const computers = vi.fn<typeof fetch>();
const list = () => JSON.parse(mocks.list ?? "[]") as Array<Record<string, string>>;

let app: { stop: () => void; show: (saved: Saved[] | null) => void };
async function launch(saved: Saved[] | null) {
  vi.resetModules();
  const { installWatchComputers } = await import("./watchComputers");
  const { appAtomRegistry } = await import("../state/atom-registry");
  const show = (next: Saved[] | null) => appAtomRegistry.set(mocks.catalog, next);
  show(saved);
  app = { stop: installWatchComputers(), show };
}
/** Lets everything that waits on the stand-ins finish. */
const settled = async () => {
  // oxlint-disable-next-line meshrouter/no-real-time-wait-in-tests -- no clock: only turns of the event loop, to see that nothing happens
  for (let turn = 0; turn < 50; turn++) await new Promise((resolve) => setImmediate(resolve));
};

const studio: Saved = { id: "a", label: "Studio", address: "http://192.0.2.7:3773" };
const attic: Saved = { id: "b", label: "Attic", address: "https://attic.example.com" };

beforeEach(() => {
  Object.assign(mocks, { ready: true, list: null, locked: false, canMint: true });
  Object.assign(mocks, { log: [], minted: [], revoked: [], own: "phone-1" });
  keys = 0;
  lifetime = 30 * DAY;
  sessions = new Map();
  computers.mockReset().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/oauth/token") {
      const key = `key-${++keys}`;
      sessions.set(key, {
        sessionId: `session-${keys}`,
        expiresAt: new Date(Date.now() + lifetime).toISOString(),
      });
      return Response.json({ access_token: key });
    }
    const key = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
    const session = sessions.get(key);
    return Response.json({ authenticated: session !== undefined, ...session });
  });
  vi.stubGlobal("fetch", computers);
});
afterEach(() => app.stop());

describe("the Watch's own keys", () => {
  it("makes one for each computer added by address, and none for a website's", async () => {
    await launch([studio, attic, { ...studio, id: "listed", gate: true }]);
    await vi.waitFor(() => expect(list()).toHaveLength(2));
    expect(list()).toEqual([
      expect.objectContaining({ id: "a", label: "Studio", address: "http://192.0.2.7:3773" }),
      expect.objectContaining({ id: "b", label: "Attic", address: "https://attic.example.com" }),
    ]);
    expect(new Set(list().map((one) => one.key)).size).toBe(2);
    expect(list()[0]!.sessionId).toMatch(/^session-/);
    expect(mocks.minted.map((one) => one.environmentId).sort()).toEqual(["a", "b"]);
    expect(mocks.minted[0]!.input).toEqual({
      label: "Apple Watch",
      scopes: ["orchestration:read", "orchestration:operate"],
    });
    const trade = computers.mock.calls.find(([url]) => String(url).endsWith("/oauth/token"))!;
    const form = new URLSearchParams(String(trade[1]?.body));
    expect(form.get("scope")).toBe("orchestration:read orchestration:operate");
    expect(form.get("client_label")).toBe("Apple Watch");
    for (const [, init] of computers.mock.calls) expect(init?.credentials).toBe("omit");
  });

  it("makes none while no Watch with the app is paired, then one when there is", async () => {
    mocks.ready = false;
    await launch([studio]);
    await settled();
    expect(mocks.minted).toEqual([]);
    expect(mocks.list).toBeNull();
    mocks.ready = true;
    mocks.changed!();
    await vi.waitFor(() => expect(list()).toHaveLength(1));
  });

  it("waits for a computer that is off, and skips MeshRouter Connect's own way", async () => {
    await launch([
      { id: "a", label: "Studio" },
      { ...attic, tag: "RelayConnectionTarget" },
    ]);
    await settled();
    expect(mocks.minted).toEqual([]);
    app.show([studio]);
    await vi.waitFor(() => expect(list().map((one) => one.id)).toEqual(["a"]));
  });

  it("leaves out a computer that gives this phone no code, and tries again when opened", async () => {
    mocks.canMint = false;
    await launch([studio]);
    await settled();
    expect(mocks.list).toBeNull();
    mocks.canMint = true;
    mocks.appState!("active");
    await vi.waitFor(() => expect(list()).toHaveLength(1));
  });

  it("follows a new address or name with the same key", async () => {
    await launch([studio]);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    const [before] = list();
    app.show([{ ...studio, label: "Workshop", address: "http://192.0.2.9:3773" }]);
    await vi.waitFor(() =>
      expect(list()).toEqual([{ ...before, label: "Workshop", address: "http://192.0.2.9:3773" }]),
    );
    expect(mocks.minted).toHaveLength(1);
    expect(mocks.revoked).toEqual([]);
  });

  it("keeps a good key over launches, and asks the computer about it once", async () => {
    await launch([studio]);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    app.stop();
    const saved = mocks.list;
    computers.mockClear();
    await launch([studio]);
    await vi.waitFor(() => expect(computers).toHaveBeenCalledTimes(1));
    app.show([{ ...studio }]);
    await settled();
    expect(computers).toHaveBeenCalledTimes(1);
    expect(mocks.list).toBe(saved);
  });

  it("renews one that ends within 10 days, and lets the old one run out", async () => {
    lifetime = 9 * DAY;
    await launch([studio]);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    lifetime = 30 * DAY;
    mocks.appState!("active");
    await vi.waitFor(() => expect(list()[0]!.key).toBe("key-2"));
    await settled();
    // A Watch away from the iPhone still uses it.
    expect(mocks.revoked).toEqual([]);
    expect(list()).toHaveLength(1);
    app.show([]);
    expect(mocks.revoked.map((one) => one.sessionId)).toEqual(["session-2", "session-1"]);
  });

  it("makes no new one after a person removed it on the computer, until it is added again", async () => {
    await launch([studio]);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    sessions.clear();
    mocks.appState!("active");
    await vi.waitFor(() => expect(list()[0]).toMatchObject({ id: "a", key: "", removed: true }));
    mocks.appState!("active");
    app.show([{ ...studio, address: "http://192.0.2.9:3773" }]);
    await settled();
    expect(mocks.minted).toHaveLength(1);
    app.show([]);
    app.show([studio]);
    await vi.waitFor(() => expect(list()[0]!.key).toBe("key-2"));
    expect(list()[0]).not.toHaveProperty("removed");
  });

  it("makes a new one after this iPhone was removed there and connected again", async () => {
    await launch([studio]);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    // The computer ended both.
    sessions.clear();
    mocks.own = "phone-2";
    mocks.appState!("active");
    await vi.waitFor(() => expect(list()[0]).toMatchObject({ key: "key-2", madeBy: "phone-2" }));
    expect(list()[0]).not.toHaveProperty("removed");
  });

  it("replaces a good one that would not end with this iPhone", async () => {
    await launch([studio]);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    // Paired again after its own 30 days, or a key from before the phone noted who made it.
    mocks.own = "phone-2";
    mocks.appState!("active");
    await vi.waitFor(() =>
      expect(list()[0]).toMatchObject({ key: "key-2", madeBy: "phone-2", previous: "session-1" }),
    );
    mocks.appState!("active");
    await settled();
    expect(mocks.minted).toHaveLength(2);
  });

  it("keeps its key while another pairing of the computer is in use", async () => {
    await launch([studio]);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    // Paired by a second address too, which has a session of its own.
    mocks.own = "phone-2";
    app.show([{ ...studio, address: "https://studio.example.com", pairing: "a-second" }]);
    mocks.appState!("active");
    await settled();
    expect(mocks.minted).toHaveLength(1);
    // A person removing "Apple Watch" there still counts.
    sessions.clear();
    mocks.appState!("active");
    await vi.waitFor(() => expect(list()[0]).toMatchObject({ removed: true }));
    expect(mocks.minted).toHaveLength(1);
  });

  it("does not take a key in its last days for a removed one, nor the other way round", async () => {
    lifetime = 9 * DAY;
    await launch([studio]);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    lifetime = 30 * DAY;
    sessions.clear();
    mocks.appState!("active");
    await vi.waitFor(() => expect(list()[0]).toMatchObject({ removed: true }));
    expect(mocks.minted).toHaveLength(1);
  });

  it("replaces one that ran out", async () => {
    lifetime = -DAY;
    await launch([studio]);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    lifetime = 30 * DAY;
    sessions.clear();
    mocks.appState!("active");
    await vi.waitFor(() => expect(list()[0]!.key).toBe("key-2"));
    expect(list()[0]).not.toHaveProperty("previous");
  });

  it("keeps the key of a computer that does not answer", async () => {
    await launch([studio]);
    await vi.waitFor(() => expect(list()).toHaveLength(1));
    const saved = mocks.list;
    computers.mockRejectedValue(new Error("offline"));
    mocks.appState!("active");
    await settled();
    expect(mocks.list).toBe(saved);
    expect(mocks.minted).toHaveLength(1);
  });

  it("takes a removed computer from the Watch first, then ends its key", async () => {
    await launch([studio, attic]);
    await vi.waitFor(() => expect(list()).toHaveLength(2));
    const { sessionId } = list()[0]!;
    mocks.log = [];
    app.show([attic]);
    expect(list().map((one) => one.id)).toEqual(["b"]);
    expect(mocks.log).toEqual(["list b", `end ${sessionId}`]);
  });

  it("drops a removed computer without a Watch near, and with the computer never reached", async () => {
    mocks.list = JSON.stringify([{ id: "a", label: "Studio", key: "old", sessionId: "s" }]);
    mocks.ready = false;
    await launch([]);
    expect(list()).toEqual([]);
    expect(mocks.revoked).toEqual([]);
  });

  it("changes nothing before the computers are read, or while the Keychain is locked", async () => {
    const saved = JSON.stringify([{ id: "a", label: "Studio", key: "old", sessionId: "s" }]);
    mocks.list = saved;
    await launch(null);
    await settled();
    expect(mocks.list).toBe(saved);
    mocks.locked = true;
    app.show([]);
    await settled();
    expect(mocks.list).toBe(saved);
    expect(mocks.minted).toEqual([]);
  });

  it("ends a key made for a computer that was removed meanwhile", async () => {
    let answer = () => {};
    const usual = computers.getMockImplementation()!;
    computers.mockImplementation(async (input, init) => {
      if (String(input).endsWith("/oauth/token"))
        await new Promise<void>((resolve) => (answer = resolve));
      return usual(input, init);
    });
    await launch([studio]);
    await vi.waitFor(() => expect(computers).toHaveBeenCalled());
    app.show([]);
    answer();
    await settled();
    expect(list()).toEqual([]);
    expect(mocks.revoked.map((one) => one.sessionId)).toEqual(["session-1"]);
  });
});
