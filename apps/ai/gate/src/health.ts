import { type Env, type GateConfig, LIMITS } from "./config.ts";
import { jsonUpTo } from "./http.ts";
import { computer, requestHeaders } from "./proxy.ts";
import type { Computer } from "./settings.ts";

/** The same authenticated probe serves the computer list and the scheduled monitor. */
export async function computerStatus<E extends Env>(
  config: GateConfig<E>,
  env: E,
  entry: Computer,
) {
  const upstream = computer(config, env, entry);
  const { id, label } = entry;
  const off = { id, label, online: false };
  if (!upstream) return off;
  try {
    const response = await upstream.send("/api/auth/session", {
      headers: requestHeaders(new Headers(), upstream.token),
      redirect: "manual",
      signal: AbortSignal.timeout(LIMITS.statusMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return off;
    }
    const answer = await jsonUpTo(response, LIMITS.statusBytes);
    const session = answer as { authenticated?: boolean } | null;
    if (session?.authenticated === true) return { ...off, online: true };
    if (session?.authenticated === false)
      return { ...off, online: true, problem: "token" as const };
    return off;
  } catch {
    return off;
  }
}
