// Local use only (wrangler.dev.jsonc). index.ts must never import this file.
import { decodeJwt } from "jose";
import { checkClaims } from "./claims.ts";
import type { Env, GateConfig } from "./config.ts";
import { createGate } from "./core.ts";
import { bindingName } from "./settings.ts";

interface DevEnv extends Env {
  DEV_AUTH_EMULATOR_URL?: string;
  DEV_FIRESTORE_EMULATOR_URL?: string;
  [address: `DEV_COMPUTER_${string}`]: string | undefined;
}

const config: GateConfig<DevEnv> = {
  origin: (url) => (url.protocol === "http:" && url.hostname === "127.0.0.1" ? url.origin : null),
  cookie: { name: "mr_session", secure: false },
  async verify(idToken, settings) {
    // Firebase keeps "demo-" for projects that exist only in the emulator.
    if (!settings.firebase.projectId.startsWith("demo-")) return null;
    try {
      // Auth emulator tokens are unsigned: only the claims can be checked.
      return checkClaims(decodeJwt(idToken), settings);
    } catch {
      return null;
    }
  },
  computer(env, id) {
    const base = env[`DEV_COMPUTER_${bindingName(id)}`];
    return base ? (path, init) => fetch(new URL(path, base), init) : null;
  },
  extra(env) {
    const emulator = env.DEV_AUTH_EMULATOR_URL || "http://127.0.0.1:9099";
    const firestore = env.DEV_FIRESTORE_EMULATOR_URL || "http://127.0.0.1:8080";
    return { page: { emulatorUrl: emulator }, connect: `${emulator} ${firestore}` };
  },
};

const { Gate, handler } = createGate(config);

export { Gate };
export default handler;
