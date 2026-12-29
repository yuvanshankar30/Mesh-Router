/* oxlint-disable t3code/no-mock-soup-in-tests -- the real session and hook in node; only the phone's storage, the website and the registry are stood in */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  gateUrl: undefined as string | undefined,
  saved: new Map<string, string>(),
  alert: vi.fn(),
  /** The computers the registry holds, by id; `true` for one the website listed. */
  computers: new Map<string, boolean>(),
  ready: true,
  removeFails: false,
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
vi.mock("@t3tools/client-runtime/connection", () => ({
  isGateTarget: (target: { readonly gate: boolean }) => target.gate,
}));
vi.mock("../connection/catalog", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make(() => ({
        isReady: mocks.ready,
        entries: new Map([...mocks.computers].map(([id, gate]) => [id, { target: { gate } }])),
      })),
      remove: "remove",
    },
  };
});
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  runAtomCommand: async (_registry: unknown, _command: unknown, id: string) => {
    if (mocks.removeFails) return { _tag: "Failure" };
    mocks.computers.delete(id);
    return { _tag: "Success" };
  },
}));

const gate = vi.fn<typeof fetch>();
const signIn = (email: string) => gate.mockImplementation(async () => Response.json({ email }));
const owner = (email: string, ended?: boolean) =>
  mocks.saved.set(
    "meshrouter.session-owner",
    JSON.stringify({ origin: "https://gate.test", email, ended }),
  );

/** The app, freshly started with what this phone has saved. */
async function launch() {
  vi.resetModules();
  const session = await import("./session");
  await import("./directComputers");
  const { appAtomRegistry } = await import("../state/atom-registry");
  return { session, state: () => appAtomRegistry.get(session.gateSessionAtom) };
}

beforeEach(() => {
  mocks.gateUrl = "https://gate.test";
  mocks.saved.clear();
  mocks.computers = new Map();
  mocks.ready = true;
  mocks.removeFails = false;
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
});
