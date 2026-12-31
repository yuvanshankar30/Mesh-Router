/* oxlint-disable meshrouter/no-mock-soup-in-tests -- the real session and hook in node; only the phone's storage, the website and the registry are stood in */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  gateUrl: undefined as string | undefined,
  saved: new Map<string, string>(),
  alert: vi.fn(),
  /** The computers the registry holds, by id; `true` for one the website listed. */
  computers: new Map<string, boolean>(),
  ready: true,
  removeFails: false,
  onRemove: undefined as (() => void) | undefined,
}));
vi.mock("expo-constants", () => ({
  default: {
    get expoConfig() {
      return { extra: { gateUrl: mocks.gateUrl } };
    },
  },
}));
vi.mock("expo-crypto", () => ({}));
vi.mock("expo-secure-store", () => ({
  getItem: (key: string) => mocks.saved.get(key) ?? null,
  setItem: (key: string, value: string) => void mocks.saved.set(key, value),
  deleteItemAsync: async (key: string) => void mocks.saved.delete(key),
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock("gt-react-native", () => ({
  getMessages: async () => (text: string) => text,
  msg: (text: string) => text,
}));
vi.mock("../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("@meshrouter/client-runtime/connection", () => ({
  isGateTarget: (target: { readonly gate: boolean }) => target.gate,
}));
vi.mock("../connection/catalog", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const changes = Atom.make(0).pipe(Atom.keepAlive);
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make((get) => {
        get(changes);
        return {
          isReady: mocks.ready,
          entries: new Map([...mocks.computers].map(([id, gate]) => [id, { target: { gate } }])),
        };
      }),
      changes,
      remove: "remove",
    },
  };
});
vi.mock("@meshrouter/client-runtime/state/runtime", () => ({
  runAtomCommand: async (registry: unknown, _command: unknown, id: string) => {
    if (mocks.removeFails) return { _tag: "Failure" };
    mocks.onRemove?.();
    mocks.computers.delete(id);
    await catalogChanged(registry);
    return { _tag: "Success" };
  },
}));

/** Tells the app its computers changed, as the registry does. */
async function catalogChanged(registry?: unknown) {
  const { environmentCatalog } = (await import("../connection/catalog")) as unknown as {
    environmentCatalog: { changes: never };
  };
  const { appAtomRegistry } = await import("../state/atom-registry");
  ((registry ?? appAtomRegistry) as typeof appAtomRegistry).update(
    environmentCatalog.changes,
    (count: number) => count + 1,
  );
}

const gate = vi.fn<typeof fetch>();
const signIn = (email: string) => gate.mockImplementation(async () => Response.json({ email }));
const owner = (email: string, ended?: boolean) =>
  mocks.saved.set(
    "meshrouter.session-owner",
    JSON.stringify({ origin: "https://gate.test", email, ended }),
  );

/** The app, freshly started with what this phone has saved. */
async function launch(hooks = true) {
  vi.resetModules();
  const session = await import("./session");
  const direct = await import("./directComputers");
  if (hooks) direct.installDirectComputerHooks();
  const { appAtomRegistry } = await import("../state/atom-registry");
  return { session, direct, state: () => appAtomRegistry.get(session.gateSessionAtom) };
}

beforeEach(() => {
  mocks.gateUrl = "https://gate.test";
  mocks.saved.clear();
  mocks.computers = new Map();
  mocks.ready = true;
  mocks.removeFails = false;
  mocks.onRemove = undefined;
  mocks.alert.mockClear();
  gate.mockReset();
  vi.stubGlobal("fetch", gate);
});

describe("a phone with no website link", () => {
  it("asks nobody in a build with no website address", async () => {
    mocks.gateUrl = undefined;
    owner("someone@example.com");
    const { session, state } = await launch();
    session.installGateSession();
    expect(state()).toEqual({ state: "signed-out" });
    expect(gate).not.toHaveBeenCalled();
  });

  it("ignores computers an earlier build saved from a website", async () => {
    mocks.gateUrl = undefined;
    mocks.saved.set("meshrouter.computers", '[{"environmentId":"listed"}]');
    const { session } = await launch();
    expect(session.readKnownComputers()).toBeNull();
    expect(session.hasWebsiteComputers()).toBe(false);
  });

  it("asks nobody before it was ever connected, or after a sign-out", async () => {
    const first = await launch();
    first.session.installGateSession();
    expect(first.state()).toEqual({ state: "signed-out" });

    owner("someone@example.com", true);
    (await launch()).session.installGateSession();
    expect(gate).not.toHaveBeenCalled();
  });

  it("asks the website it is linked to", async () => {
    owner("someone@example.com");
    signIn("someone@example.com");
    const { session, state } = await launch();
    session.installGateSession();
    await vi.waitFor(() => expect(state()).toMatchObject({ state: "signed-in" }));
    expect(gate).toHaveBeenCalled();
  });
});

describe("computers the person added themselves", () => {
  beforeEach(() => {
    mocks.computers = new Map([
      ["mine", false],
      ["listed", true],
    ]);
  });

  it("go when another account signs in", async () => {
    owner("first@example.com", true);
    signIn("second@example.com");
    const { session, state } = await launch();
    await session.checkGateSession();
    expect([...mocks.computers.keys()]).toEqual(["listed"]);
    expect(state()).toEqual({ state: "signed-in", email: "second@example.com" });
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith(
      "Computers added by the last account were removed from this iPhone.",
    );
  });

  it("stay for the same account, and for the first one", async () => {
    signIn("first@example.com");
    await (await launch()).session.checkGateSession();
    await (await launch()).session.checkGateSession();
    expect([...mocks.computers.keys()]).toEqual(["mine", "listed"]);
    expect(mocks.alert).not.toHaveBeenCalled();
  });

  it("keep the next account out when they can't be removed", async () => {
    owner("first@example.com", true);
    signIn("second@example.com");
    mocks.removeFails = true;
    const { session, state } = await launch();
    await session.checkGateSession();
    expect(state()).toEqual({ state: "signed-out" });
    expect(mocks.saved.get("meshrouter.session-owner")).toContain("first@example.com");
  });

  it("keep the next account out while nothing is set to remove them", async () => {
    owner("first@example.com");
    signIn("second@example.com");
    const app = await launch(false);
    await app.session.checkGateSession();
    expect(app.state().state).not.toBe("signed-in");
    expect([...mocks.computers.values()]).toContain(false);

    app.direct.installDirectComputerHooks();
    await app.session.checkGateSession();
    expect(app.state()).toEqual({ state: "signed-in", email: "second@example.com" });
    expect([...mocks.computers.values()]).not.toContain(false);
  });

  it("stay for another account when added after the sign-out", async () => {
    owner("first@example.com");
    const { session } = await launch();
    gate.mockImplementation(async () => Response.json({}));
    // The website's computers are listed, so a sign-out can clear them.
    (await import("./session")).noteComputersListed();
    await session.signOutOfGate(false);
    await vi.waitFor(() =>
      expect(mocks.saved.get("meshrouter.session-owner")).toContain('"own":["mine"]'),
    );

    mocks.computers.set("added", false);
    signIn("second@example.com");
    await (await launch()).session.checkGateSession();
    expect([...mocks.computers.keys()]).toEqual(["listed", "added"]);
  });

  it("stay for another account when removed and added again after the sign-out", async () => {
    owner("first@example.com");
    const { session, direct } = await launch();
    gate.mockImplementation(async () => Response.json({}));
    session.noteComputersListed();
    await session.signOutOfGate(false);
    await vi.waitFor(() =>
      expect(mocks.saved.get("meshrouter.session-owner")).toContain('"own":["mine"]'),
    );

    await direct.removeDirectComputers(["mine"]);
    mocks.computers.set("mine", false);
    await catalogChanged();

    signIn("second@example.com");
    await (await launch()).session.checkGateSession();
    expect([...mocks.computers.keys()]).toEqual(["listed", "mine"]);
    expect(mocks.alert).not.toHaveBeenCalled();
  });

  it("stay when added after a sign-out an older app noted without a list", async () => {
    mocks.computers.delete("listed");
    // As that app left it: ended, and no list of what was the person's own.
    owner("first@example.com", true);
    (await launch()).session.installGateSession();
    await vi.waitFor(() =>
      expect(mocks.saved.get("meshrouter.session-owner")).toContain('"own":["mine"]'),
    );

    mocks.computers.set("added", false);
    signIn("second@example.com");
    await (await launch()).session.checkGateSession();
    expect([...mocks.computers.keys()]).toEqual(["added"]);
  });

  describe("at a sign-out that removes them too", () => {
    async function signedIn() {
      owner("first@example.com");
      signIn("first@example.com");
      const app = await launch();
      await app.session.checkGateSession();
      app.session.noteComputersListed();
      gate.mockImplementation(async () => Response.json({}));
      return app;
    }

    it("go while the app still shows as signed in", async () => {
      const { direct, state } = await signedIn();
      let left: ReadonlyArray<string> = [];
      mocks.onRemove = () => {
        left = [state().state];
      };
      await direct.signOutRemovingDirect(false, vi.fn());
      expect(left).toEqual(["signed-in"]);
      expect([...mocks.computers.keys()]).toEqual(["listed"]);
      expect(state()).toEqual({ state: "signed-out" });
    });

    it("do not undo the sign-out when they can't be removed", async () => {
      const { direct, state } = await signedIn();
      mocks.removeFails = true;
      const failed = vi.fn();
      await direct.signOutRemovingDirect(false, failed);
      expect(failed).toHaveBeenCalledOnce();
      expect(state()).toEqual({ state: "signed-out" });
    });

    it("stay when the website refuses", async () => {
      const { direct, state } = await signedIn();
      gate.mockImplementation(async () => new Response(null, { status: 500 }));
      await expect(direct.signOutRemovingDirect(false, vi.fn())).rejects.toThrow("500");
      expect([...mocks.computers.keys()]).toEqual(["mine", "listed"]);
      expect(state()).toMatchObject({ state: "signed-in" });
    });
  });
});
