import type { Settings } from "../src/settings.ts";

export function loadSettings(file?: string): Settings;
export function wranglerConfig(settings: Settings): {
  name: string;
  routes: { pattern: string; custom_domain: boolean }[];
  vars: { GATE_SETTINGS: Settings };
  vpc_services: { binding: string; service_id: string }[];
} & Record<string, unknown>;
