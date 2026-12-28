import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { expect, it } from "vite-plus/test";

const PASSWORD = "kept-by-the-app";
const NO_PASSWORD = Buffer.from([5, 1, 0]);
const WITH_PASSWORD = Buffer.from([5, 1, 2]);
const CONNECT = Buffer.from([5, 1, 0, 3, 9, ...Buffer.from("t3lo.test"), 0x10, 0xe1]);
const signIn = (password: string) =>
  Buffer.from([1, 2, ...Buffer.from("t3"), password.length, ...Buffer.from(password)]);

/** What the listener answers to each message, sent one after the other. */
async function talk(port: number, messages: ReadonlyArray<Buffer>) {
  const socket = NodeNet.connect(port, "127.0.0.1");
  const replies: string[] = [];
  for (const message of messages) {
    const answered = new Promise<Buffer>((resolve) => socket.once("data", resolve));
    socket.write(message);
    const reply = await answered;
    replies.push(reply.subarray(0, 2).toString("hex"));
  }
  socket.destroy();
  return replies;
}

// The listener is Swift, so this compiles and runs it on a Mac.
it.runIf(HostProcess.Platform.defaultValue() === "darwin")(
  "opens the preview tunnel only for a client that knows the password",
  async () => {
    using folder = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "t3-socks-"));
    const program = NodePath.join(folder.path, "listener");
    const file = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));
    NodeChildProcess.execFileSync(
      "xcrun",
      ["swiftc", file("../ios/T3SocksListener.swift"), file("./main.swift"), "-o", program],
      { stdio: "pipe" },
    );
    using listener = NodeChildProcess.spawn(program, [PASSWORD]);
    const lines = NodeReadline.createInterface({ input: listener.stdout });
    const printed: string[] = [];
    lines.on("line", (line) => printed.push(line));
    const port = await new Promise<number>((resolve) =>
      lines.once("line", (line) => resolve(Number(line))),
    );

    expect(await talk(port, [NO_PASSWORD])).toEqual(["05ff"]);
    expect(await talk(port, [WITH_PASSWORD, signIn("guessed-by-other")])).toEqual(["0502", "0101"]);
    expect(await talk(port, [WITH_PASSWORD, signIn("")])).toEqual(["0502", "0101"]);
    expect(printed).toHaveLength(1);

    // Past the password, the only refusal left is this test's own: it grants no tunnel.
    expect(await talk(port, [WITH_PASSWORD, signIn(PASSWORD), CONNECT])).toEqual([
      "0502",
      "0100",
      "0501",
    ]);
    expect(printed.slice(1)).toEqual(["asked"]);
  },
);
