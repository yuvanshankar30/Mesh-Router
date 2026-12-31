import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import { expect, it } from "vite-plus/test";

const file = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));

// The answer is Swift, so this compiles and runs it on a Mac.
it.runIf(HostProcess.Platform.defaultValue() === "darwin")(
  "gives an ordinary iPhone one hinge answer for good and lets a folding model turn true later",
  () => {
    using folder = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "mesh-hinge-"));
    const program = NodePath.join(folder.path, "hinge");
    NodeChildProcess.execFileSync(
      "xcrun",
      ["swiftc", file("../ios/MeshHingeAnswer.swift"), file("./main.swift"), "-o", program],
      { stdio: "pipe" },
    );
    const run = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
      NodeChildProcess.execFileSync(program, args, {
        encoding: "utf8",
        env: { NODE_ENV: "test", ...env },
      })
        .trim()
        .split("\n");

    // known : reported : folding model
    const answers = {
      // Silent at launch.
      "nil:false:false": "false",
      // iOS reports a hinge after a push or a keyboard on an ordinary iPhone.
      "false:true:false": "false",
      // A folding phone that is not in the list yet, with a hinge in its first update.
      "nil:true:false": "true",
      "true:false:false": "true",
      // The folding model may answer late, and never turns back.
      "nil:false:true": "false",
      "false:true:true": "true",
      "true:false:true": "true",
    };
    expect(run(Object.keys(answers))).toEqual(Object.values(answers));

    expect(run(["model"], { SIMULATOR_MODEL_IDENTIFIER: "iPhone19,4" })).toEqual(["iPhone19,4"]);
    expect(run(["model"])[0]).toMatch(/\S/);
  },
);
