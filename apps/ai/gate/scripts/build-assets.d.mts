export const GATE_TAG: string;
export function inlineScriptHashes(html: string): string[];
export function buildAssets(options?: {
  appDist?: string;
  out?: string;
}): Promise<{ out: string; hashes: string[] }>;
