// Runs the recorder's web page, read out of WebRecorder.swift, against a fake microphone.
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeVM from "node:vm";

const swift = NodeFS.readFileSync(new URL("../Sources/WebRecorder.swift", import.meta.url), "utf8");
const script = swift.match(/<script>\n([\s\S]*?)<\/script>/)[1];
NodeAssert.ok(
  !script.includes("\\"),
  "a backslash would mean something else inside the Swift string",
);

const posted = [];
let node,
  stopped,
  broken = false;
class AudioContext {
  constructor(options) {
    this.sampleRate = options?.sampleRate ?? 48000;
    this.state = "suspended";
  }
  async resume() {
    this.state = "running";
  }
  async suspend() {
    this.state = "suspended";
  }
  async close() {
    this.state = "closed";
  }
  createMediaStreamSource() {
    if (broken) throw new Error("no graph");
    return { connect() {}, disconnect() {} };
  }
  createScriptProcessor(size) {
    NodeAssert.equal(size, 1024);
    node = { connect() {}, disconnect() {} };
    return node;
  }
}
const track = {
  stop() {
    stopped += 1;
  },
};
const page = NodeVM.createContext({
  AudioContext,
  navigator: {
    mediaDevices: {
      getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }),
      addEventListener() {},
      enumerateDevices: async () => [],
    },
  },
  webkit: { messageHandlers: { mic: { postMessage: (message) => posted.push(message) } } },
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  btoa,
  Date,
  Math,
  Int16Array,
  Uint8Array,
  Promise,
  String,
});
NodeVM.runInContext(script, page);

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const block = (value) =>
  node.onaudioprocess({
    inputBuffer: { getChannelData: () => new Float32Array(1024).fill(value) },
  });
const types = () => posted.map((message) => message.type);
const start = async (id) => {
  posted.length = 0;
  stopped = 0;
  page.micStart(id);
  await tick();
};

// At load the devices are listed, which warms WebKit up and shows the page works.
await tick();
NodeAssert.deepEqual(types(), ["healthy"]);

// Silence before the first sound is dropped; then every block is sent as 16-bit samples.
await start(1);
block(0);
NodeAssert.deepEqual(types(), []);
block(0.05);
block(0);
NodeAssert.deepEqual(types(), ["pcm", "pcm"]);
NodeAssert.equal(Buffer.from(posted[0].data, "base64").length, 2048);
NodeAssert.equal(posted[0].id, 1);
NodeAssert.ok(posted[0].level > 0 && posted[0].level <= 1);

// The line's scale: near-silence rests, soft and normal speech move it clearly, and only loud speech fills it.
const loudness = (decibels) => {
  posted.length = 0;
  block(10 ** (decibels / 20));
  return posted[0].level;
};
NodeAssert.equal(loudness(-76), 0);
NodeAssert.ok(Math.abs(loudness(-55) - 0.4) < 0.01);
NodeAssert.ok(Math.abs(loudness(-45) - 0.6) < 0.01);
NodeAssert.ok(loudness(-30) < 1 && loudness(-20) === 1);
block(0);
NodeAssert.equal(posted[1].level, 0, "pure zero is a number too");

// Done waits for the last block before the mic goes.
posted.length = 0;
const done = page.micStop(true);
await tick();
NodeAssert.equal(stopped, 0, "mic still open while waiting");
block(0.05);
await done;
NodeAssert.deepEqual(types(), ["pcm", "stopped", "released"]);
NodeAssert.equal(stopped, 1);

// Done with a page gone quiet gives up after 250 ms.
await start(2);
block(0.05);
posted.length = 0;
const began = Date.now();
await page.micStop(true);
NodeAssert.ok(Date.now() - began >= 240);
NodeAssert.deepEqual(types(), ["stopped", "released"]);

// Cancel does not wait, also while Done is waiting.
await start(3);
block(0.05);
const waiting = page.micStop(true);
page.micStop(false);
await waiting;
NodeAssert.equal(stopped, 1);

// Stopped while the mic was still opening: it is let go.
posted.length = 0;
stopped = 0;
page.micStart(4);
await page.micStop(false);
await tick();
NodeAssert.equal(stopped, 1);
NodeAssert.ok(!types().includes("pcm") && !types().includes("failed"));

// The mic opened but the graph can't be built: it is let go before the failure is told.
broken = true;
await start(5);
NodeAssert.equal(stopped, 1, "mic released");
NodeAssert.ok(types().includes("failed"));
broken = false;
await start(6);
block(0.05);
NodeAssert.deepEqual(types(), ["pcm"], "and the next start works");

console.log("recorder page: all passed");
process.exit(0);
