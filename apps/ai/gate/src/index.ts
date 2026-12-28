import { createRemoteJWKSet, jwtVerify } from "jose";
import { checkClaims } from "./claims.ts";
import type { GateConfig } from "./config.ts";
import { createGate } from "./core.ts";
import { bindingName } from "./settings.ts";

const JWKS = createRemoteJWKSet(
  new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
  ),
);

const config: GateConfig = {
  origin: (url, { origin }) => (url.origin === origin ? origin : null),
  upgradeHttp: true,
  cookie: { name: "__Host-mr_session", secure: true },
  async verify(idToken, settings) {
    try {
      const { payload } = await jwtVerify(idToken, JWKS, { algorithms: ["RS256"] });
      return checkClaims(payload, settings);
    } catch {
      return null;
    }
  },
  computer(env, id) {
    const service = env[`COMPUTER_${bindingName(id)}`];
    // The VPC service decides where this goes; the host name is only a label.
    return service ? (path, init) => service.fetch(`http://t3.internal${path}`, init) : null;
  },
};

const { Gate, handler } = createGate(config);

export { Gate };
export default handler;
