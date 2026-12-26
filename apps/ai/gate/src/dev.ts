// Local use only (wrangler.dev.jsonc). index.ts must never import this file.
import { decodeJwt } from "jose";
import { checkClaims } from "./claims.ts";
import type { Env, GateConfig } from "./config.ts";
import { createGate } from "./core.ts";

interface DevEnv extends Env {
  DEV_AUTH_EMULATOR_URL?: string;
  DEV_FIRESTORE_EMULATOR_URL?: string;
  DEV_COMPUTER_YPC?: string;
  DEV_COMPUTER_MAC?: string;
}

const PROJECT_ID = "demo-yshankar";

const config: GateConfig<DevEnv> = {
  origin: (url) => (url.protocol === "http:" && url.hostname === "127.0.0.1" ? url.origin : null),
  cookie: { name: "mr_session", secure: false },
  projectId: PROJECT_ID,
  async verify(idToken) {
    try {
      // Auth emulator tokens are unsigned: only the claims can be checked.
      return checkClaims(decodeJwt(idToken), PROJECT_ID);
    } catch {
      return null;
    }
  },
  computer(env, id) {
    const base = id === "ypc" ? env.DEV_COMPUTER_YPC : env.DEV_COMPUTER_MAC;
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
export default {
  fetch(request: Request, env: DevEnv) {
    return handler.fetch(request, {
      ...env,
      FIREBASE_API_KEY: env.FIREBASE_API_KEY || "demo-api-key",
      FIREBASE_AUTH_DOMAIN: env.FIREBASE_AUTH_DOMAIN || `${PROJECT_ID}.firebaseapp.com`,
    });
  },
};
