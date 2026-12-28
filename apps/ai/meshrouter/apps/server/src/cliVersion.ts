// A static JSON import: rolldown drops the manifest's named exports from the shared chunk when
// binMain reads `.default` off a dynamic `import("../package.json")`, breaking the whole bundle.
import packageJson from "../package.json" with { type: "json" };

/** Prints the product and version used by runtime identity probes. */
export function printCliVersion(): void {
  process.stdout.write(`MeshRouter v${packageJson.version}\n`);
}
