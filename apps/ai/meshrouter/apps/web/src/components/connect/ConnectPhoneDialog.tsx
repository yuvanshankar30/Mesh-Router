import { useAtomValue } from "@effect/atom-react";
import {
  clientSessionName,
  resolveDirectPairingUrl,
  revokeClientConsequence,
} from "@meshrouter/client-runtime/environment-access";
import { qrCodePath } from "@meshrouter/client-runtime/qr-code-path";
import type { AuthClientSession } from "@meshrouter/contracts/auth";
import type { AuthSessionId, EnvironmentId } from "@meshrouter/contracts/baseSchemas";
import type { ExecutionEnvironmentPlatformOs } from "@meshrouter/contracts/environment";
import type { ServerDirectEndpoint } from "@meshrouter/contracts/server";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { authEnvironment } from "../../state/auth";
import { usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSlow } from "../plugins/usePluginChange";
import { SettingsGroup } from "../settings/SettingsGroup";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Spinner } from "../ui/spinner";

// Commands, typed from the MeshRouter folder. They stay as they are in every language.
const WINDOWS_SCRIPT =
  "powershell -ExecutionPolicy Bypass -File apps\\ai\\ops\\windows\\meshrouter.ps1";
const BACKGROUND_COMMANDS = {
  darwin: {
    system: "Mac",
    lanOn: "apps/ai/ops/mac/meshrouter.sh lan on",
    tailscale: "apps/ai/ops/mac/meshrouter.sh link --tailscale",
  },
  linux: {
    system: "Linux",
    lanOn: "apps/ai/ops/linux/meshrouter.sh lan on",
    tailscale: "apps/ai/ops/linux/meshrouter.sh link --tailscale",
  },
  windows: {
    system: "Windows",
    lanOn: `${WINDOWS_SCRIPT} lan on`,
    tailscale: `${WINDOWS_SCRIPT} link -Tailscale`,
  },
} as const;
const SERVE_COMMAND = "node apps/ai/meshrouter/apps/server/dist/bin.mjs serve --lan";
const TAILSCALE_COMMAND = "node apps/ai/meshrouter/apps/server/dist/bin.mjs pair --tailscale";

function Command({ children }: { children: string }) {
  return (
    <code className="block rounded-md bg-muted px-2 py-1 font-mono text-xs wrap-anywhere select-all">
      {children}
    </code>
  );
}

/** The commands for a MeshRouter that runs in the background, for each system named. */
function BackgroundCommands({
  platform,
  command,
}: {
  platform: ExecutionEnvironmentPlatformOs;
  command: "lanOn" | "tailscale";
}) {
  // A computer that does not say what it runs gets all three, each under its name.
  const systems =
    platform === "unknown" ? Object.values(BACKGROUND_COMMANDS) : [BACKGROUND_COMMANDS[platform]];
  return systems.map((entry) => (
    <div key={entry.system} className="flex flex-col gap-1">
      {systems.length > 1 ? (
        <span className="text-xs text-muted-foreground">{entry.system}</span>
      ) : null}
      <Command>{entry[command]}</Command>
    </div>
  ));
}

function Unreachable({ platform }: { platform: ExecutionEnvironmentPlatformOs }) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="font-medium">
        <T>Phones can't reach this computer yet.</T>
      </p>
      <p className="text-muted-foreground">
        <T>Run one of these in your MeshRouter folder, then open this window again.</T>
      </p>
      <p>
        <T>Same Wi-Fi, with MeshRouter running in the background:</T>
      </p>
      <BackgroundCommands platform={platform} command="lanOn" />
      <p>
        <T>Same Wi-Fi, when you start MeshRouter yourself. Stop it first:</T>
      </p>
      <Command>{SERVE_COMMAND}</Command>
      <p>
        <T>With Tailscale. This shows its own code to scan:</T>
      </p>
      <p>
        <T>With MeshRouter running in the background:</T>
      </p>
      <BackgroundCommands platform={platform} command="tailscale" />
      <p>
        <T>When you start MeshRouter yourself:</T>
      </p>
      <Command>{TAILSCALE_COMMAND}</Command>
    </div>
  );
}

// As long as the server keeps a one-time code (PairingGrantStore.ts).
const CODE_LIFETIME_MS = 5 * 60_000;

/**
 * A new one-time link each time this mounts. The link signs a device in, so it lives only here:
 * it is drawn and copied, never logged, and its token sits after the `#`, which no server is sent.
 */
function PairingCode({
  endpoints,
  createCredential,
}: {
  endpoints: ReadonlyArray<ServerDirectEndpoint>;
  createCredential: () => Promise<string | null>;
}) {
  const gt = useGT();
  const [code, setCode] = useState<{ credential: string; expiresAt: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const expired = useDeadlinePassed(code?.expiresAt ?? null);
  const slow = useSlow(code === null && !failed);
  const [picked, setPicked] = useState<string | null>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const asked = useRef(false);

  const mint = async () => {
    setFailed(false);
    setCode(null);
    // Counted from before the request, so the code never shows for longer than it works.
    const expiresAt = Date.now() + CODE_LIFETIME_MS;
    const credential = await createCredential();
    if (credential === null) setFailed(true);
    else setCode({ credential, expiresAt });
  };
  const onMount = useEffectEvent(() => {
    if (asked.current) return;
    asked.current = true;
    void mint();
  });
  // oxlint-disable-next-line meshrouter/no-unreasoned-state-sync -- asks the server for one link
  useEffect(() => onMount(), []);

  // Same network first, then Tailscale.
  const ordered = endpoints.toSorted((a, b) => Number(a.kind !== "lan") - Number(b.kind !== "lan"));
  const endpoint = ordered.find((entry) => entry.httpBaseUrl === picked) ?? ordered[0]!;

  if (failed) {
    return (
      <div className="flex items-center justify-between gap-3">
        <p role="alert" className="text-sm text-destructive">
          <T>Couldn't make a link. Try again.</T>
        </p>
        <Button size="sm" variant="outline" onClick={() => void mint()}>
          <T>Try again</T>
        </Button>
      </div>
    );
  }
  if (code === null) {
    return (
      <div className="flex min-h-56 items-center justify-center">{slow ? <Spinner /> : null}</div>
    );
  }
  if (expired) {
    return (
      <div className="flex min-h-56 flex-col items-center justify-center gap-3 text-sm">
        <p role="status">
          <T>The code expired.</T>
        </p>
        <Button size="sm" variant="outline" onClick={() => void mint()}>
          {gt`New code`}
        </Button>
      </div>
    );
  }

  const url = resolveDirectPairingUrl(endpoint.httpBaseUrl, code.credential);
  const { path, size } = qrCodePath(url, "M", 2);
  return (
    <div className="flex flex-col items-center gap-3 text-center text-sm">
      <p>
        <T>On your phone, open MeshRouter, choose Add a computer and scan this.</T>
      </p>
      {/* Black on white in every theme: phone cameras read that best. */}
      <svg
        role="img"
        aria-label={gt`QR code`}
        viewBox={`0 0 ${size} ${size}`}
        shapeRendering="crispEdges"
        className="size-56 rounded-md bg-white text-black"
      >
        <path d={path} fill="currentColor" />
      </svg>
      {ordered.length > 1 ? (
        <div className="flex flex-wrap justify-center gap-2">
          {ordered.map((entry) => (
            <Button
              key={entry.httpBaseUrl}
              size="sm"
              variant={entry === endpoint ? "secondary" : "ghost"}
              aria-pressed={entry === endpoint}
              onClick={() => setPicked(entry.httpBaseUrl)}
            >
              {new URL(entry.httpBaseUrl).host}
            </Button>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground">{new URL(endpoint.httpBaseUrl).host}</p>
      )}
      <Button size="sm" variant="outline" onClick={() => copyToClipboard(url)}>
        {isCopied ? <T>Copied</T> : <T>Copy link</T>}
      </Button>
      <p className="text-xs text-muted-foreground">
        <T>It works once, for 5 minutes. Anyone who has it can use this computer.</T>
      </p>
      {endpoint.httpBaseUrl.startsWith("http:") ? (
        <p className="text-xs text-muted-foreground">
          <T>This address is not encrypted. Use it only on a network you trust.</T>
        </p>
      ) : null}
    </div>
  );
}

function ConnectedDevices({
  sessions,
  error,
  deviceKey,
  onRemove,
}: {
  /** Null until the computer has answered. */
  sessions: ReadonlyArray<AuthClientSession> | null;
  error: string | null;
  deviceKey: string | null;
  onRemove: (sessionId: AuthSessionId) => Promise<boolean>;
}) {
  const gt = useGT();
  const m = useMessages();
  const [failed, setFailed] = useState(false);
  // This browser cannot sign itself out here.
  const others = sessions?.filter((session) => !session.current) ?? null;

  const remove = async (session: AuthClientSession, name: string, isWebsite: boolean) => {
    const question = gt`Remove ${{ name }}? It is signed out now.`;
    // The website's token is kept by the website: a pairing link cannot bring it back.
    const consequence = isWebsite
      ? gt`Your website can't reach this computer until you run renew on it.`
      : revokeClientConsequence(session, deviceKey, undefined, m);
    const confirmed = await requestConfirmDialog(`${question} ${consequence}`, {
      variant: "destructive",
    });
    if (!confirmed) return;
    setFailed(false);
    setFailed(!(await onRemove(session.sessionId)));
  };

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">
        <T>Connected devices</T>
      </h3>
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          <T>Couldn't remove it. Try again.</T>
        </p>
      ) : null}
      {others === null ? (
        error ? (
          <p className="text-sm text-muted-foreground">{error}</p>
        ) : (
          <Spinner className="mx-auto" />
        )
      ) : others.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No other devices are connected.</T>
        </p>
      ) : (
        <SettingsGroup>
          {others.map((session) => {
            const label = clientSessionName(session);
            // How gate-token.mjs labels it. A device picks its own label, so the row stays.
            const isWebsite = label === "gate" || label.startsWith("gate:");
            const name = isWebsite ? gt`Your website` : label;
            return (
              <div key={session.sessionId} className="flex items-center gap-3 px-3.5 py-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-medium break-words">{name}</span>
                  {isWebsite ? (
                    <span className="text-xs break-all text-muted-foreground">{label}</span>
                  ) : null}
                  {session.connected ? (
                    <span className="text-xs text-muted-foreground">
                      <T>Connected now</T>
                    </span>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void remove(session, name, isWebsite)}
                >
                  <T>Remove</T>
                </Button>
              </div>
            );
          })}
        </SettingsGroup>
      )}
    </div>
  );
}

export function ConnectPhoneView({
  endpoints,
  platform = "unknown",
  createCredential,
  ...devices
}: {
  /** The addresses other devices can use. None means this computer only answers itself. */
  endpoints: ReadonlyArray<ServerDirectEndpoint>;
  /** What this computer runs, which decides the commands shown. */
  platform?: ExecutionEnvironmentPlatformOs;
  createCredential: () => Promise<string | null>;
} & Parameters<typeof ConnectedDevices>[0]) {
  return (
    <div className="flex flex-col gap-5">
      {endpoints.length === 0 ? (
        <Unreachable platform={platform} />
      ) : (
        <PairingCode endpoints={endpoints} createCredential={createCredential} />
      )}
      <ConnectedDevices {...devices} />
    </div>
  );
}

/** Mounted each time the window opens, so each opening gets a new link. */
function ConnectPhone({
  environmentId,
  endpoints,
  platform,
}: {
  environmentId: EnvironmentId;
  endpoints: ReadonlyArray<ServerDirectEndpoint>;
  platform: ExecutionEnvironmentPlatformOs;
}) {
  const create = useAtomCommand(authEnvironment.createPairingCredential, { reportFailure: false });
  const revoke = useAtomCommand(authEnvironment.revokeClient, { reportFailure: false });
  const access = useEnvironmentQuery(authEnvironment.accessChanges({ environmentId, input: null }));
  const deviceKey = useAtomValue(authEnvironment.deviceKeyAtom);
  return (
    <ConnectPhoneView
      endpoints={endpoints}
      platform={platform}
      createCredential={async () => {
        const result = await create({ environmentId, input: {} });
        return result._tag === "Success" ? result.value.credential : null;
      }}
      sessions={access.data?.type === "snapshot" ? access.data.payload.clientSessions : null}
      error={access.error}
      deviceKey={deviceKey}
      onRemove={async (sessionId) =>
        (await revoke({ environmentId, input: { sessionId } }))._tag === "Success"
      }
    />
  );
}

function PrimaryConnectPhone() {
  const primary = usePrimaryEnvironment();
  const config = primary?.serverConfig;
  if (!primary || !config) return <Spinner className="mx-auto" />;
  return (
    <ConnectPhone
      environmentId={primary.environmentId}
      endpoints={config.directEndpoints ?? []}
      platform={config.environment.platform.os}
    />
  );
}

export function ConnectPhoneDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Connect a phone</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <PrimaryConnectPhone />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
