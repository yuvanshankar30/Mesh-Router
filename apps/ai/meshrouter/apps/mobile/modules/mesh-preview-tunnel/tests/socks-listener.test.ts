import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import * as HostProcess from "@meshrouter/shared/HostProcess";
import { expect, it } from "vite-plus/test";

const PASSWORD = "kept-by-the-app";
const NO_PASSWORD = Buffer.from([5, 1, 0]);
const WITH_PASSWORD = Buffer.from([5, 1, 2]);
const CONNECT = Buffer.from([5, 1, 0, 3, 9, ...Buffer.from("mesh.test"), 0x10, 0xe1]);
const WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const signIn = (password: string) =>
  Buffer.from([1, 2, ...Buffer.from("mr"), password.length, ...Buffer.from(password)]);

class SocketReader {
  private buffer: Buffer = Buffer.alloc(0);
  private ended = false;
  private error: Error | null = null;
  private waiters: Array<() => void> = [];

  constructor(socket: NodeNet.Socket) {
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.flush();
    });
    socket.on("error", (err: Error) => {
      this.error = err;
      this.ended = true;
      this.flush();
    });
    socket.on("end", () => {
      this.ended = true;
      this.flush();
    });
    socket.on("close", () => {
      this.ended = true;
      this.flush();
    });
  }

  private flush() {
    for (const wake of this.waiters.splice(0)) wake();
  }

  private wait(): Promise<void> {
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  async read(length: number): Promise<Buffer> {
    while (this.buffer.length < length && !this.ended) await this.wait();
    if (this.error) throw this.error;
    const out = this.buffer.subarray(0, length);
    this.buffer = this.buffer.subarray(length);
    return out;
  }

  async readRest(): Promise<Buffer> {
    while (!this.ended) await this.wait();
    if (this.error) throw this.error;
    const out = this.buffer;
    this.buffer = Buffer.alloc(0);
    return out;
  }
}

/** What the listener answers to each SOCKS handshake message, sent one after the other. */
async function talk(port: number, messages: ReadonlyArray<Buffer>) {
  const socket = NodeNet.connect(port, "127.0.0.1");
  const reader = new SocketReader(socket);
  const replies: string[] = [];
  for (let i = 0; i < messages.length; i++) {
    socket.write(messages[i]!);
    const reply = await reader.read(i === 2 ? 10 : 2);
    replies.push(reply.subarray(0, 2).toString("hex"));
  }
  socket.destroy();
  return replies;
}

/** Opens a SOCKS5 tunnel, sends `payload`, and reads everything the tunnel sends back. */
async function exchange(port: number, payload: Buffer) {
  const socket = NodeNet.connect(port, "127.0.0.1");
  const reader = new SocketReader(socket);
  try {
    socket.write(WITH_PASSWORD);
    expect((await reader.read(2)).toString("hex")).toBe("0502");
    socket.write(signIn(PASSWORD));
    expect((await reader.read(2)).toString("hex")).toBe("0100");
    socket.write(CONNECT);
    expect((await reader.read(10)).subarray(0, 2).toString("hex")).toBe("0500");
    socket.write(payload);
    return await reader.readRest();
  } finally {
    socket.destroy();
  }
}

function compileListener(folder: string) {
  const program = NodePath.join(folder, "listener");
  const file = (path: string) => NodeURL.fileURLToPath(new URL(path, import.meta.url));
  NodeChildProcess.execFileSync(
    "xcrun",
    [
      "swiftc",
      file("../ios/MeshSocksListener.swift"),
      file("../ios/MeshPreviewUrls.swift"),
      file("./main.swift"),
      "-o",
      program,
    ],
    { stdio: "pipe" },
  );
  return program;
}

async function startListener(program: string, args: ReadonlyArray<string>) {
  const child = NodeChildProcess.spawn(program, args);
  const lines = NodeReadline.createInterface({ input: child.stdout });
  const printed: string[] = [];
  const lineWaiters: Array<() => void> = [];
  const port = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`listener exited with code ${code}`)));
    lines.once("line", (line) => {
      printed.push(line);
      resolve(Number(line));
    });
  });
  lines.on("line", (line) => {
    printed.push(line);
    for (const wake of lineWaiters.splice(0)) wake();
  });
  return {
    port,
    printed,
    async waitForLines(count: number) {
      while (printed.length < count) {
        await new Promise<void>((resolve) => lineWaiters.push(resolve));
      }
      return printed.slice(1);
    },
    [Symbol.dispose]() {
      lines.close();
      child[Symbol.dispose]();
    },
  };
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const header =
    payload.length < 126
      ? Buffer.from([0x80 | opcode, payload.length])
      : payload.length < 65_536
        ? Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 0xff])
        : (() => {
            const buf = Buffer.alloc(10);
            buf[0] = 0x80 | opcode;
            buf[1] = 127;
            buf.writeBigUInt64BE(BigInt(payload.length), 2);
            return buf;
          })();
  return Buffer.concat([header, payload]);
}

async function startTunnelServer(onMessage: (url: string, payload: Buffer) => Buffer) {
  const seen: Array<{ readonly url: string; readonly payload: Buffer }> = [];
  const sockets = new Set<NodeNet.Socket>();
  const server = NodeHttp.createServer();
  server.on("upgrade", (req, socket: NodeNet.Socket, head) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    const key = req.headers["sec-websocket-key"];
    if (typeof key !== "string") {
      socket.destroy();
      return;
    }
    const accept = NodeCrypto.createHash("sha1")
      .update(key + WS_MAGIC)
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    let buffer: Buffer = Buffer.from(head);
    const parseFrames = () => {
      while (buffer.length >= 2) {
        const opcode = buffer[0]! & 0x0f;
        const masked = (buffer[1]! & 0x80) !== 0;
        let length = buffer[1]! & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (buffer.length < 10) return;
          length = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        const maskOffset = offset;
        if (masked) offset += 4;
        if (buffer.length < offset + length) return;
        const payload = Buffer.from(buffer.subarray(offset, offset + length));
        if (masked) {
          for (let i = 0; i < payload.length; i++) {
            payload[i] = payload[i]! ^ buffer[maskOffset + (i & 3)]!;
          }
        }
        buffer = buffer.subarray(offset + length);
        if (opcode === 0x9) {
          socket.write(encodeWsFrame(0xa, payload));
        } else if (opcode === 0x8) {
          // The client also answers a close this server sent first.
          if (!socket.writableEnded) socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
        } else if (opcode === 0x1 || opcode === 0x2) {
          const url = req.url ?? "";
          seen.push({ url, payload });
          const reply = onMessage(url, payload);
          socket.write(encodeWsFrame(0x2, reply));
          socket.write(encodeWsFrame(0x8, Buffer.from([0x03, 0xe8])));
          socket.end();
        }
      }
    };
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      parseFrames();
    });
    parseFrames();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP server address");
  }
  return {
    port: address.port,
    seen,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// The listener is Swift, so these compile and run it on a Mac.
it.runIf(HostProcess.Platform.defaultValue() === "darwin")(
  "opens the preview tunnel only for a client that knows the password and reports the requested port",
  async () => {
    using folder = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "mesh-socks-"));
    const program = compileListener(folder.path);

    {
      using listener = await startListener(program, [PASSWORD]);
      expect(await talk(listener.port, [NO_PASSWORD])).toEqual(["05ff"]);
      expect(await talk(listener.port, [WITH_PASSWORD, signIn("guessed-by-other")])).toEqual([
        "0502",
        "0101",
      ]);
      expect(await talk(listener.port, [WITH_PASSWORD, signIn("")])).toEqual(["0502", "0101"]);
      expect(listener.printed).toHaveLength(1);

      // Past the password, nil access means unreachable (reply 1).
      expect(await talk(listener.port, [WITH_PASSWORD, signIn(PASSWORD), CONNECT])).toEqual([
        "0502",
        "0100",
        "0501",
      ]);
      expect(await listener.waitForLines(2)).toEqual(["asked 4321"]);
    }

    {
      // Empty string means refused by the phone (reply 2).
      using listener = await startListener(program, [PASSWORD, ""]);
      expect(await talk(listener.port, [WITH_PASSWORD, signIn(PASSWORD), CONNECT])).toEqual([
        "0502",
        "0100",
        "0502",
      ]);
      expect(await listener.waitForLines(2)).toEqual(["asked 4321"]);
    }
  },
);

it.runIf(HostProcess.Platform.defaultValue() === "darwin")(
  "carries ?port=, swaps loopback hosts in plain HTTP, and leaves TLS bytes alone",
  async () => {
    using folder = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "mesh-socks-"));
    const program = compileListener(folder.path);
    const httpReply = Buffer.from("HTTP/1.1 200 OK\r\nLocation: http://localhost:4321/\r\n\r\n");
    const tlsReply = Buffer.concat([Buffer.from([0x16, 0x03, 0x03]), Buffer.from("localhost")]);
    const tunnel = await startTunnelServer((_url, payload) =>
      payload[0] === 0x16 ? tlsReply : httpReply,
    );
    try {
      using listener = await startListener(program, [
        PASSWORD,
        `ws://127.0.0.1:${tunnel.port}/api/preview/tunnel`,
      ]);

      const httpOut = await exchange(
        listener.port,
        Buffer.from("GET / HTTP/1.1\r\nHost: mesh.test:4321\r\n\r\n"),
      );
      expect(tunnel.seen[0]?.url).toBe("/api/preview/tunnel?port=4321");
      expect(tunnel.seen[0]?.payload.toString("utf8")).toBe(
        "GET / HTTP/1.1\r\nHost: localhost:4321\r\n\r\n",
      );
      expect(httpOut.toString("utf8")).toBe(
        "HTTP/1.1 200 OK\r\nLocation: http://mesh.test:4321/\r\n\r\n",
      );

      const tlsIn = Buffer.concat([Buffer.from([0x16, 0x03, 0x01]), Buffer.from("mesh.test")]);
      const tlsOut = await exchange(listener.port, tlsIn);
      expect(tunnel.seen[1]?.url).toBe("/api/preview/tunnel?port=4321");
      expect(tunnel.seen[1]?.payload).toEqual(tlsIn);
      expect(tlsOut).toEqual(tlsReply);
      expect(await listener.waitForLines(3)).toEqual(["asked 4321", "asked 4321"]);
    } finally {
      await tunnel.close();
    }
  },
);
