import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ClientCapabilities from "../platform/capabilities.ts";
import * as Persistence from "../platform/persistence.ts";
import {
  type ConnectionCatalogDocument,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
  registerConnectionInCatalog,
  removeConnectionFromCatalog,
  setRoutesInCatalog,
} from "../platform/storageDocument.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  type ConnectionCatalogEntry,
} from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import * as CredentialStore from "./credentialStore.ts";
import * as ConnectionDriver from "./driver.ts";
import { gateRegistration } from "./gateComputers.ts";
import { BearerConnectionTarget, isGateTarget } from "./model.ts";
import * as ProfileStore from "./profileStore.ts";
import {
  makePullRequestRoutingPermissions,
  PullRequestRoutingPermissions,
} from "./pullRequestRoutingPermissions.ts";
import * as ConnectionOnboarding from "./onboarding.ts";
import * as EnvironmentRegistry from "./registry.ts";
import * as ConnectionWakeups from "./wakeups.ts";

const ID = EnvironmentId.make("computer-1");

/** The person paired this computer by its own address. */
const direct = new BearerConnectionRegistration({
  target: new BearerConnectionTarget({
    environmentId: ID,
    label: "Desk",
    connectionId: "bearer:computer-1",
  }),
  profile: new BearerConnectionProfile({
    connectionId: "bearer:computer-1",
    environmentId: ID,
    label: "Desk",
    httpBaseUrl: "http://desk.example.test:3000/",
    wsBaseUrl: "ws://desk.example.test:3000/",
  }),
  credential: new BearerConnectionCredential({ token: "paired" }),
});
/** The website lists the same computer. */
const website = gateRegistration(
  { id: "desk", environmentId: ID, label: "Desk" },
  "https://meshrouter.example.com",
);

/** A registry over `disk`, which outlives it like the phone's storage does. */
const openRegistry = Effect.fn(function* (disk: { document: ConnectionCatalogDocument }) {
  const dialled = yield* Deferred.make<ConnectionCatalogEntry>();
  const cleared: Array<EnvironmentId> = [];
  const update = (change: (document: ConnectionCatalogDocument) => ConnectionCatalogDocument) =>
    Effect.sync(() => {
      disk.document = change(disk.document);
    });
  const read = <A>(select: (document: ConnectionCatalogDocument) => A) =>
    Effect.sync(() => select(disk.document));
  const permissions = yield* makePullRequestRoutingPermissions({
    read: Effect.succeed([]),
    write: () => Effect.void,
  });
  const layer = Layer.mergeAll(
    Layer.succeed(
      Persistence.ConnectionTargetStore,
      Persistence.ConnectionTargetStore.of({
        list: read((document) => document.targets),
        listDisabled: read((document) => document.disabledEnvironmentIds),
        listRemoved: read((document) => document.removedEnvironmentIds ?? []),
        listPinned: read((document) => document.pinnedEnvironmentIds),
        listLastConnectedRoutes: Effect.succeed(new Map()),
      }),
    ),
    Layer.succeed(
      Persistence.ConnectionRegistrationStore,
      Persistence.ConnectionRegistrationStore.of({
        register: (registration, routes) =>
          update((document) => registerConnectionInCatalog(document, registration, routes)),
        setRoutes: (id, routes) => update((document) => setRoutesInCatalog(document, id, routes)),
        remove: (id, options) =>
          update((document) => removeConnectionFromCatalog(document, id, options)),
        setEnabled: () => Effect.void,
        forgetRemoved: Effect.void,
        setPinned: () => Effect.void,
        setLastConnectedRoute: () => Effect.void,
      }),
    ),
    Layer.succeed(Persistence.EnvironmentCacheStore, {
      clear: () => Effect.void,
    } as unknown as Persistence.EnvironmentCacheStore["Service"]),
    Layer.succeed(Persistence.EnvironmentOwnedDataCleanup, {
      clear: (id: EnvironmentId) => Effect.sync(() => void cleared.push(id)),
    }),
    Layer.succeed(
      ProfileStore.ConnectionProfileStore,
      ProfileStore.make({
        get: (id) =>
          read((document) =>
            Option.fromUndefinedOr(document.profiles.find((value) => value.connectionId === id)),
          ),
        put: () => Effect.void,
        remove: () => Effect.void,
      }),
    ),
    Layer.succeed(
      CredentialStore.ConnectionCredentialStore,
      CredentialStore.make({
        get: () => Effect.succeedNone,
        put: () => Effect.void,
        remove: () => Effect.void,
      }),
    ),
    Layer.succeed(PullRequestRoutingPermissions, permissions),
    Connectivity.layer({ status: Effect.succeed("online"), changes: Stream.never }),
    ConnectionWakeups.layer({ changes: Stream.never }),
    Layer.succeed(ConnectionDriver.ConnectionDriver, {
      connect: (entry) => Deferred.succeed(dialled, entry).pipe(Effect.andThen(Effect.never)),
      preflight: () => Effect.succeed("unchecked"),
      checkHost: () => Effect.succeed("unchecked"),
    }),
    Layer.succeed(
      ClientCapabilities.SshEnvironmentGateway,
      {} as ClientCapabilities.SshEnvironmentGateway["Service"],
    ),
  );
  const registry = yield* EnvironmentRegistry.make.pipe(Effect.provide(layer));
  const entry = SubscriptionRef.get(registry.entries).pipe(Effect.map((all) => all.get(ID)));
  return { registry, entry, dialled, cleared };
});

it.effect("does not spend a pairing code on a computer the website lists", () =>
  Effect.gen(function* () {
    const { registry } = yield* openRegistry({ document: EMPTY_CONNECTION_CATALOG_DOCUMENT });
    yield* registry.reconcilePlatform([website]);
    const asked: Array<string> = [];
    const onboarding = yield* ConnectionOnboarding.make.pipe(
      Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
      Effect.provideService(ClientCapabilities.ClientPresentation, {
        metadata: { deviceType: "mobile" },
      } as unknown as ClientCapabilities.ClientPresentation["Service"]),
      Effect.provideService(
        ClientCapabilities.SshEnvironmentGateway,
        {} as ClientCapabilities.SshEnvironmentGateway["Service"],
      ),
      Effect.provideService(
        CredentialStore.ConnectionCredentialStore,
        {} as CredentialStore.ConnectionCredentialStore["Service"],
      ),
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          asked.push(new URL(request.url).pathname);
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                environmentId: ID,
                label: "Desk",
                platform: { os: "linux", arch: "x64" },
                serverVersion: "1.0.0",
                capabilities: { repositoryIdentity: true },
              }),
            ),
          );
        }),
      ),
    );
    for (const expected of [{}, { expectedEnvironmentId: ID }]) {
      const error = yield* onboarding
        .registerPairing({ pairingUrl: "http://desk.example.test/pair#token=one", ...expected })
        .pipe(Effect.flip);
      expect(error.message).toBe("That computer is already connected through your website.");
    }
    expect(new Set(asked)).toEqual(new Set(["/.well-known/t3/environment"]));
  }),
);

describe("a computer the person added themselves", () => {
  it.effect("is saved, and connects again after the app restarts", () =>
    Effect.gen(function* () {
      const disk = { document: EMPTY_CONNECTION_CATALOG_DOCUMENT };
      const first = yield* openRegistry(disk);
      expect(yield* first.registry.register(direct)).toBe(true);

      const second = yield* openRegistry(disk);
      yield* second.registry.start;
      expect((yield* second.entry)?.target).toEqual(direct.target);
      expect((yield* Deferred.await(second.dialled)).target).toEqual(direct.target);
    }),
  );

  it.effect(
    "is not replaced when the website lists it, nor deleted when the website drops it",
    () =>
      Effect.gen(function* () {
        const disk = { document: EMPTY_CONNECTION_CATALOG_DOCUMENT };
        const { registry, entry, cleared } = yield* openRegistry(disk);
        yield* registry.register(direct);

        yield* registry.reconcilePlatform([website]);
        expect((yield* entry)?.target).toEqual(direct.target);
        expect(disk.document.targets).toEqual([direct.target]);

        // Signing out of the website empties its list.
        yield* registry.reconcilePlatform([]);
        expect((yield* entry)?.target).toEqual(direct.target);
        expect(disk.document.targets).toEqual([direct.target]);
        expect(cleared).toEqual([]);
      }),
  );

  it.effect("gives way to the website's copy once the person removes it", () =>
    Effect.gen(function* () {
      const disk = { document: EMPTY_CONNECTION_CATALOG_DOCUMENT };
      const { registry, entry } = yield* openRegistry(disk);
      yield* registry.register(direct);
      yield* registry.reconcilePlatform([website]);

      yield* registry.remove(ID);
      expect(yield* entry).toBeUndefined();
      // The website's next poll repeats the same list.
      yield* registry.reconcilePlatform([website]);
      const back = yield* entry;
      expect(back !== undefined && isGateTarget(back.target)).toBe(true);
    }),
  );
});
