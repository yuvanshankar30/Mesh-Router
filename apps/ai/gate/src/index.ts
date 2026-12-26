import { createRemoteJWKSet, jwtVerify } from "jose";
import { checkClaims } from "./claims.ts";
import type { GateConfig } from "./config.ts";
import { createGate } from "./core.ts";

const PROJECT_ID = "meshrouter";
const ORIGIN = "https://meshrouter.example.com";

const JWKS = createRemoteJWKSet(
  new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
  ),
);

const config: GateConfig = {
  origin: (url) => (url.origin === ORIGIN ? ORIGIN : null),
  upgradeHttp: true,
  cookie: { name: "__Host-mr_session", secure: true },
  projectId: PROJECT_ID,
  async verify(idToken) {
    try {
      const { payload } = await jwtVerify(idToken, JWKS, { algorithms: ["RS256"] });
      return checkClaims(payload, PROJECT_ID);
    } catch {
      return null;
    }
  },
  computer(env, id) {
    const service = id === "pc" ? env.COMPUTER_PC : env.COMPUTER_MAC;
    // The VPC service decides where this goes; the host name is only a label.
    return service ? (path, init) => service.fetch(`http://t3.internal${path}`, init) : null;
  },
};

const { Gate, handler } = createGate(config);

export { Gate };
export default handler;
