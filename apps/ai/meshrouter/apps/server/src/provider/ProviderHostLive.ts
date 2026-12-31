import type { ServerProvider } from "@meshrouter/contracts/server";
import * as ProviderHost from "@meshrouter/provider-core/server/ProviderHost";
import { ProviderCredentialError } from "@meshrouter/provider-core/server/errors";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { canReadThreadAttachment, resolveAttachmentPath } from "../attachmentStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ServerConfig from "../config.ts";
import * as PortScanner from "../preview/PortScanner.ts";
import * as ServerLifecycleEvents from "../serverLifecycleEvents.ts";
import { isOtherServerOnBaseDir } from "../serverOwnership.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as DocumentText from "./DocumentText.ts";
import * as ModelManifest from "./ModelManifest.ts";
import * as ProviderCredentialStore from "./ProviderCredentialStore.ts";
import * as ProviderUpkeep from "./ProviderUpkeep.ts";
import {
  isCachedProviderCorrelated,
  readProviderStatusCache,
  resolveProviderStatusCachePath,
} from "./providerStatusCache.ts";

export const layer = Layer.effect(
  ProviderHost.ProviderHost,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const backgroundPolicy = yield* BackgroundPolicy.BackgroundPolicy;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const digest = yield* Digest.Digest;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // Optional so standalone provider layers in tests probe at once.
    const lifecycleEvents = yield* Effect.serviceOption(
      ServerLifecycleEvents.ServerLifecycleEvents,
    );
    // Optional so hosts built without the preview layer still construct.
    const portDiscovery = yield* Effect.serviceOption(PortScanner.PortDiscovery);
    // Optional for the same reason as the lifecycle events.
    const upkeep = yield* Effect.serviceOption(ProviderUpkeep.ProviderUpkeep);
    // Optional like the services above; without it the bundled policy still applies.
    const manifest = yield* Effect.serviceOption(ModelManifest.ModelManifest);
    const currentManifest = Option.match(manifest, {
      onNone: () => Effect.succeed(ModelManifest.BUNDLED_MODEL_MANIFEST),
      onSome: (service) => service.current,
    });
    return ProviderHost.ProviderHost.of({
      compatibility: Effect.fn("ProviderHost.compatibility")(function* (driver, version) {
        return ModelManifest.providerCompatibility(yield* currentManifest, driver, version);
      }),
      paths: {
        cwd: config.cwd,
        baseDir: config.baseDir,
        stateDir: config.stateDir,
        providerStatusCacheDir: config.providerStatusCacheDir,
        attachmentsDir: config.attachmentsDir,
      },
      settings: {
        get: serverSettings.getSettings,
        withSnapshot: serverSettings.withSettingsSnapshot,
        changes: serverSettings.streamChanges,
        subscribe: serverSettings.subscribeChanges,
      },
      shouldRunBackgroundWork: Option.match(upkeep, {
        onNone: () => backgroundPolicy.shouldRunScopeWork,
        // A provider asks twice, without and with its instance. Only the second can be paced.
        onSome: (pacing) => (scope) =>
          scope.type !== "provider-status"
            ? backgroundPolicy.shouldRunScopeWork(scope)
            : scope.instanceId === undefined
              ? Effect.succeed(false)
              : Effect.gen(function* () {
                  const wanted =
                    (yield* backgroundPolicy.shouldRunScopeWork({ type: scope.type })) ||
                    (yield* backgroundPolicy.shouldRunScopeWork(scope));
                  return wanted && (yield* pacing.checkDue(scope.instanceId!));
                }),
      }),
      isBaseDirShared: Effect.sync(() => isOtherServerOnBaseDir(config.baseDir, config.stateDir)),
      ...Option.match(lifecycleEvents, {
        onNone: () => ({}),
        onSome: (events) => ({
          awaitServerReady: events.awaitReady,
        }),
      }),
      ...Option.match(upkeep, {
        onNone: () => ({}),
        onSome: (pacing) => ({
          paceFirstCheck: (provider: ServerProvider, check: Effect.Effect<void>) =>
            provider.enabled
              ? resolveProviderStatusCachePath({
                  cacheDir: config.providerStatusCacheDir,
                  instanceId: provider.instanceId,
                }).pipe(
                  Effect.flatMap(readProviderStatusCache),
                  Effect.provideService(FileSystem.FileSystem, fileSystem),
                  Effect.provideService(Path.Path, path),
                  Effect.flatMap((cachedProvider) =>
                    pacing.firstCheck(
                      cachedProvider?.enabled === true &&
                        isCachedProviderCorrelated({ cachedProvider, fallbackProvider: provider }),
                      check,
                    ),
                  ),
                )
              : check,
        }),
      }),
      ...Option.match(portDiscovery, {
        onNone: () => ({}),
        onSome: (discovery) => ({ trackAgent: discovery.trackAgent }),
      }),
      resolveAttachmentPath: (attachment) =>
        resolveAttachmentPath({ attachmentsDir: config.attachmentsDir, attachment }),
      canReadThreadAttachment: canReadThreadAttachment(fileSystem, config.attachmentsDir),
      // DocumentText owns the path-resolution span.
      resolveExtractedTextPath: Effect.fnUntraced(
        function* (path) {
          return yield* DocumentText.resolveExtractedTextPath(path);
        },
        Effect.provideService(FileSystem.FileSystem, fileSystem),
      ),
      credentials: Effect.fn("ProviderHost.credentials")(function (namespace, bindingId) {
        return ProviderCredentialStore.make(namespace, bindingId).pipe(
          Effect.map((store) => ({
            binding: store.binding,
            get: store.get.pipe(
              Effect.mapError((cause) => new ProviderCredentialError({ operation: "get", cause })),
            ),
            set: (credentials: Uint8Array) =>
              store
                .set(credentials)
                .pipe(
                  Effect.mapError(
                    (cause) => new ProviderCredentialError({ operation: "set", cause }),
                  ),
                ),
            remove: store.remove.pipe(
              Effect.mapError(
                (cause) => new ProviderCredentialError({ operation: "remove", cause }),
              ),
            ),
          })),
          Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
          Effect.provideService(Digest.Digest, digest),
        );
      }),
    });
  }),
);
