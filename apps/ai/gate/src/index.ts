import { createRemoteJWKSet, jwtVerify } from "jose";
import { checkClaims } from "./claims.ts";
import { type Env, type GateConfig, settingsOf } from "./config.ts";
import { createGate } from "./core.ts";
import { runScheduledMonitor } from "./monitor.ts";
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
    return service ? (path, init) => service.fetch(`http://meshrouter.internal${path}`, init) : null;
  },
};

const { Gate, handler } = createGate(config);

export { Gate };
export default {
  ...handler,
  async scheduled(controller: ScheduledController, env: Env) {
    const monitoring = settingsOf(env)?.monitoring;
    try {
      await runScheduledMonitor(
        monitoring,
        monitoring ? env[monitoring.webhookSecret] : undefined,
        controller.scheduledTime,
        Date.now(),
        async (time) => {
          const stub = env.GATE.get(env.GATE.idFromName("gate")) as DurableObjectStub &
            InstanceType<typeof Gate>;
          await stub.monitorComputers(time);
        },
      );
    } catch {
      // An exception may contain credentials or computer response details.
      console.error("monitor_failed");
    }
  },
};
