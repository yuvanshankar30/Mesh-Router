import { msg } from "gt-i18n";
import { translatableDetail } from "../errors/translatable.ts";
import type { ExecutionEnvironmentDescriptor } from "@meshrouter/contracts/environment";
import { withRelayClientTracing } from "@meshrouter/shared/relayTracing";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";

import {
  appendClientAnalyticsParams,
  currentClientAnalyticsParams,
  rpcSocketUrl,
} from "../authorization/remote.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as Persistence from "../platform/persistence.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
  SshConnectionProfile,
} from "./catalog.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import {
  credentialMissingError,
  environmentMismatchError,
  mapRemoteEnvironmentError,
  profileMissingError,
} from "./errors.ts";
import {
  PullRequestRoutingPermissions,
  pullRequestRoutingConnectionKey,
} from "./pullRequestRoutingPermissions.ts";
import type {
  BearerConnectionTarget,
  ConnectionTarget,
  PreparedConnection,
  PrimaryConnectionTarget,
  RelayConnectionTarget,
  SessionRead,
  SshConnectionTarget,
} from "./model.ts";
import { ConnectionBlockedError, type ConnectionAttemptError, isGateTarget } from "./model.ts";
import * as ConnectionProfileStore from "./profileStore.ts";
import {
  appendOrchestrationProtocol,
  orchestrationProtocolCompatibilityError,
} from "./compatibility.ts";
import { describeGateComputer, readGateSession } from "./gateComputers.ts";
import { credentialConnectionId } from "./routes.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { OLD_CONNECT } from "@meshrouter/contracts/legacyNames";

/** A computer behind the gate that this device has connected to before. */
export interface KnownGateConnection {
  /** Carries the descriptor the computer gave last time. */
  readonly prepared: PreparedConnection;
  readonly readSession: Effect.Effect<SessionRead | null>;
  /**
   * What `prepare` would have checked first, given the session read. Its socket is refused without
   * a reason, so a computer that is off, turned the gate away or was updated says so here.
   */
  readonly confirm: (
    session: Effect.Effect<SessionRead | null>,
  ) => Effect.Effect<void, ConnectionAttemptError>;
}

export class ConnectionResolver extends Context.Service<
  ConnectionResolver,
  {
    readonly prepare: (
      entry: ConnectionCatalogEntry,
    ) => Effect.Effect<PreparedConnection, ConnectionAttemptError>;
    /**
     * For a computer behind the gate whose last descriptor is saved: everything its socket needs,
     * without asking the computer. The socket's first config still proves which computer it is, and
     * the gate and the computer check the sign-in as they do for `prepare`. None: use `prepare`.
     */
    readonly prepareKnown: (
      entry: ConnectionCatalogEntry,
    ) => Effect.Effect<Option.Option<KnownGateConnection>>;
    /**
     * Authorizes a socket without the orchestration protocol gate, for hosts
     * too old to connect normally. Only update RPCs may run over it.
     */
    readonly prepareForUpdate: (entry: ConnectionCatalogEntry) => Effect.Effect<
      {
        readonly prepared: PreparedConnection;
        readonly descriptor: ExecutionEnvironmentDescriptor;
      },
      ConnectionAttemptError
    >;
  }
>()("@meshrouter/client-runtime/connection/resolver/ConnectionResolver") {}

const isBearerProfile = Schema.is(BearerConnectionProfile);
const isSshProfile = Schema.is(SshConnectionProfile);
const isBearerCredential = Schema.is(BearerConnectionCredential);

const makePrimaryBroker = Effect.fn("clientRuntime.connection.broker.makePrimary")(function* () {
  const auth = yield* ClientCapabilities.PrimaryEnvironmentAuth;
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;

  return Effect.fn("clientRuntime.connection.broker.primary")(function* (
    target: PrimaryConnectionTarget,
  ) {
    const bearerToken = yield* auth.bearerToken;
    if (Option.isNone(bearerToken)) {
      const url = rpcSocketUrl(target.wsBaseUrl);
      yield* appendClientAnalyticsParams(url, presentation.metadata, "direct");
      return {
        environmentId: target.environmentId,
        label: target.label,
        httpBaseUrl: target.httpBaseUrl,
        socketUrl: url.toString(),
        httpAuthorization: null,
        target,
      } satisfies PreparedConnection;
    }

    const authorized = yield* remote.authorizeBearer({
      expectedEnvironmentId: target.environmentId,
      httpBaseUrl: target.httpBaseUrl,
      wsBaseUrl: target.wsBaseUrl,
      bearerToken: bearerToken.value,
      connectionMethod: "direct",
    });
    return {
      ...authorized,
      target,
    } satisfies PreparedConnection;
  });
});

/** The gate's cookie authorizes the requests, so the address is all there is to prepare. */
const gateConnection = Effect.fnUntraced(function* (
  target: BearerConnectionTarget,
  profile: BearerConnectionProfile,
  metadata: ClientCapabilities.ClientPresentation["Service"]["metadata"],
) {
  const url = rpcSocketUrl(profile.wsBaseUrl);
  yield* appendClientAnalyticsParams(url, metadata, "direct");
  return {
    environmentId: target.environmentId,
    label: target.label,
    httpBaseUrl: profile.httpBaseUrl,
    socketUrl: url.toString(),
    httpAuthorization: null,
    target,
  } satisfies PreparedConnection;
});

const makeBearerBroker = Effect.fn("clientRuntime.connection.broker.makeBearer")(function* () {
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;
  const httpClient = yield* HttpClient.HttpClient;

  return Effect.fn("clientRuntime.connection.broker.bearer")(function* (
    entry: ConnectionCatalogEntry & { readonly target: BearerConnectionTarget },
  ) {
    const target = entry.target;
    const profile = yield* Effect.fromOption(entry.profile, () =>
      profileMissingError(target.connectionId),
    );
    if (!isBearerProfile(profile)) {
      return yield* new ConnectionBlockedError({
        reason: "configuration",
        ...translatableDetail(
          msg`Connection profile ${{ connectionId: target.connectionId }} is not a bearer connection.`,
        ),
      });
    }
    if (profile.environmentId !== target.environmentId) {
      return yield* environmentMismatchError({
        expected: target.environmentId,
        actual: profile.environmentId,
      });
    }
    if (isGateTarget(target)) {
      const { httpBaseUrl } = profile;
      const session = yield* readGateSession({ httpBaseUrl }).pipe(
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.cached,
      );
      const descriptor = yield* describeGateComputer({
        label: target.label,
        httpBaseUrl,
        session,
      }).pipe(Effect.provideService(HttpClient.HttpClient, httpClient));
      return {
        ...(yield* gateConnection(target, profile, presentation.metadata)),
        sessionRead: session,
        descriptor,
      } satisfies PreparedConnection;
    }
    if (profile.authorization === OLD_CONNECT) {
      const authorized = yield* remote.authorizeDpop({
        expectedEnvironmentId: target.environmentId,
        directEndpoint: { httpBaseUrl: profile.httpBaseUrl, wsBaseUrl: profile.wsBaseUrl },
      });
      return { ...authorized, target } satisfies PreparedConnection;
    }
    const credential = yield* credentials.get(credentialConnectionId(target.connectionId)).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(credentialMissingError(target.connectionId)),
          onSome: Effect.succeed,
        }),
      ),
    );
    const authorized =
      credential._tag === "DpopConnectionCredential"
        ? yield* remote.authorizeDirectDpop({
            expectedEnvironmentId: target.environmentId,
            connectionId: credentialConnectionId(target.connectionId),
            httpBaseUrl: profile.httpBaseUrl,
            wsBaseUrl: profile.wsBaseUrl,
          })
        : yield* remote.authorizeBearer({
            expectedEnvironmentId: target.environmentId,
            httpBaseUrl: profile.httpBaseUrl,
            wsBaseUrl: profile.wsBaseUrl,
            bearerToken: credential.token,
            connectionMethod: "direct",
          });
    return {
      ...authorized,
      target,
    } satisfies PreparedConnection;
  });
});

const makeRelayBroker = Effect.fn("clientRuntime.connection.broker.makeRelay")(function* () {
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;

  return Effect.fnUntraced(
    function* (target: RelayConnectionTarget) {
      const authorized = yield* remote.authorizeDpop({
        expectedEnvironmentId: target.environmentId,
      });
      return {
        ...authorized,
        target,
      } satisfies PreparedConnection;
    },
    Effect.withSpan("clientRuntime.connection.broker.relay"),
    withRelayClientTracing,
  );
});

const makeSshBroker = Effect.fn("clientRuntime.connection.broker.makeSsh")(function* () {
  const profiles = yield* ConnectionProfileStore.ConnectionProfileStore;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const ssh = yield* ClientCapabilities.SshEnvironmentGateway;
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;

  return Effect.fn("clientRuntime.connection.broker.ssh")(function* (
    entry: ConnectionCatalogEntry & { readonly target: SshConnectionTarget },
  ) {
    const target = entry.target;
    const profile = yield* Effect.fromOption(entry.profile, () =>
      profileMissingError(target.connectionId),
    );
    if (!isSshProfile(profile)) {
      return yield* new ConnectionBlockedError({
        reason: "configuration",
        ...translatableDetail(
          msg`Connection profile ${{ connectionId: target.connectionId }} is not an SSH connection.`,
        ),
      });
    }
    if (profile.environmentId !== target.environmentId) {
      return yield* environmentMismatchError({
        expected: target.environmentId,
        actual: profile.environmentId,
      });
    }
    // Each pairing adds a session on the host, so connects reuse the saved token.
    const saved = Option.getOrUndefined(yield* credentials.get(target.connectionId));
    const savedToken = saved !== undefined && isBearerCredential(saved) ? saved.token : undefined;
    const prepared = yield* ssh.prepare({
      connectionId: target.connectionId,
      expectedEnvironmentId: target.environmentId,
      target: profile.target,
      ...(savedToken === undefined ? {} : { bearerToken: savedToken }),
    });
    if (prepared.bearerToken !== savedToken) {
      yield* credentials.put(
        target.connectionId,
        new BearerConnectionCredential({ token: prepared.bearerToken }),
      );
    }
    const preparedProfile = new SshConnectionProfile({
      connectionId: profile.connectionId,
      environmentId: profile.environmentId,
      label: profile.label,
      target: prepared.bootstrap.target,
    });
    if (
      pullRequestRoutingConnectionKey(entry) !==
      pullRequestRoutingConnectionKey({ ...entry, profile: Option.some(preparedProfile) })
    ) {
      const permissions = yield* PullRequestRoutingPermissions;
      yield* permissions.forget(target.environmentId);
    }
    yield* profiles.put(preparedProfile);
    const authorized = yield* remote.authorizeBearer({
      expectedEnvironmentId: target.environmentId,
      httpBaseUrl: prepared.bootstrap.httpBaseUrl,
      wsBaseUrl: prepared.bootstrap.wsBaseUrl,
      bearerToken: prepared.bearerToken,
      connectionMethod: "ssh",
    });
    return {
      ...authorized,
      target,
    } satisfies PreparedConnection;
  });
});

/** @public */
export const make = Effect.gen(function* () {
  const primary = yield* makePrimaryBroker();
  const bearer = yield* makeBearerBroker();
  const relay = yield* makeRelayBroker();
  const ssh = yield* makeSshBroker();
  const httpClient = yield* HttpClient.HttpClient;
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const cacheStore = yield* Effect.serviceOption(Persistence.EnvironmentCacheStore);

  const expectEnvironment = (
    target: ConnectionTarget,
    descriptor: ExecutionEnvironmentDescriptor,
  ) =>
    descriptor.environmentId === target.environmentId
      ? Effect.void
      : Effect.fail(
          environmentMismatchError({
            expected: target.environmentId,
            actual: descriptor.environmentId,
          }),
        );

  const authorize = Effect.fn("clientRuntime.connection.broker.authorize")(function* (
    entry: ConnectionCatalogEntry,
  ) {
    const target: ConnectionTarget = entry.target;
    yield* Effect.annotateCurrentSpan({
      "connection.environment.id": target.environmentId,
      "connection.target.kind": target._tag,
    });
    const authorized: PreparedConnection & {
      readonly descriptor?: ExecutionEnvironmentDescriptor;
    } = yield* (() => {
      switch (target._tag) {
        case "PrimaryConnectionTarget":
          return primary(target);
        case "BearerConnectionTarget":
          return bearer({ ...entry, target });
        case "RelayConnectionTarget":
          return relay(target);
        case "SshConnectionTarget":
          return ssh({ ...entry, target });
      }
    })();
    const { descriptor: authorizedDescriptor, ...prepared } = authorized;
    const descriptor =
      authorizedDescriptor ??
      (yield* fetchRemoteEnvironmentDescriptor({
        httpBaseUrl: prepared.httpBaseUrl,
      }).pipe(
        Effect.mapError(mapRemoteEnvironmentError),
        Effect.provideService(HttpClient.HttpClient, httpClient),
      ));
    yield* expectEnvironment(target, descriptor);
    // The descriptor fetch takes time, and the user can turn telemetry off during it.
    const socketUrl = yield* currentClientAnalyticsParams(prepared.socketUrl);
    return { prepared: { ...prepared, socketUrl }, descriptor };
  });

  const prepare = Effect.fn("clientRuntime.connection.broker.prepare")(function* (
    entry: ConnectionCatalogEntry,
  ) {
    const { prepared, descriptor } = yield* authorize(entry);
    const compatibilityError = orchestrationProtocolCompatibilityError(descriptor);
    if (compatibilityError !== null) {
      return yield* compatibilityError;
    }
    return {
      ...prepared,
      descriptor,
      socketUrl: appendOrchestrationProtocol(prepared.socketUrl),
    };
  });

  const prepareKnown = Effect.fn("clientRuntime.connection.broker.prepareKnown")(function* (
    entry: ConnectionCatalogEntry,
  ) {
    const { target } = entry;
    const profile = Option.getOrUndefined(entry.profile);
    if (
      Option.isNone(cacheStore) ||
      target._tag !== "BearerConnectionTarget" ||
      !isGateTarget(target) ||
      !isBearerProfile(profile) ||
      profile.environmentId !== target.environmentId
    ) {
      return Option.none<KnownGateConnection>();
    }
    const saved = yield* cacheStore.value
      .loadServerConfig(target.environmentId)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    const descriptor = Option.getOrUndefined(saved)?.environment;
    if (
      descriptor?.environmentId !== target.environmentId ||
      orchestrationProtocolCompatibilityError(descriptor) !== null
    ) {
      return Option.none<KnownGateConnection>();
    }
    const { httpBaseUrl } = profile;
    const connection = yield* gateConnection(target, profile, presentation.metadata);
    return Option.some<KnownGateConnection>({
      prepared: {
        ...connection,
        descriptor,
        socketUrl: appendOrchestrationProtocol(connection.socketUrl),
      },
      readSession: readGateSession({ httpBaseUrl }).pipe(
        Effect.provideService(HttpClient.HttpClient, httpClient),
      ),
      confirm: Effect.fnUntraced(function* (session) {
        const current = yield* describeGateComputer({
          label: target.label,
          httpBaseUrl,
          session,
        }).pipe(Effect.provideService(HttpClient.HttpClient, httpClient));
        yield* expectEnvironment(target, current);
        const compatibilityError = orchestrationProtocolCompatibilityError(current);
        if (compatibilityError !== null) return yield* compatibilityError;
      }),
    });
  });

  return ConnectionResolver.of({ prepare, prepareKnown, prepareForUpdate: authorize });
});

export const layer = Layer.effect(ConnectionResolver, make);
