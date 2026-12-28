import type { Settings } from "../src/settings.ts";

export function loadSettings(file?: string): Settings;
export function wranglerConfig(
  settings: Settings,
  environment?: "test" | "live",
): {
  name: string;
  routes: { pattern: string; custom_domain: boolean }[];
  vars: { GATE_SETTINGS: Settings };
  vpc_services: { binding: string; service_id: string }[];
} & Record<string, unknown>;

export function checkIsolation(live: Settings, test: Settings): void;
export function deploymentSettings(environment: "test" | "live"): {
  file: string;
  settings: Settings;
};
