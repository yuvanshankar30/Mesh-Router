export const LOOPBACK = /^(?:localhost|127\.0\.0\.1|::1|\[::1\]|0\.0\.0\.0|::)$/;

// Loaded into every Node process of the start: writes down each address outside this computer and
// refuses the connection.
export const RECORDER = `
import NodeDns from "node:dns";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
const loopback = ${LOOPBACK};
const record = (address) => process.env.OUTGOING_LOG && NodeFS.appendFileSync(process.env.OUTGOING_LOG, address + "\\n");
const refuse = (address) => {
  record(address);
  return Object.assign(new Error("No network in this test: " + address), { code: "ENETUNREACH" });
};
const fetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (/^https?:$/.test(url.protocol) && !loopback.test(url.hostname)) throw refuse(url.href);
  return fetch(input, init);
};
const connect = NodeNet.Socket.prototype.connect;
NodeNet.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const options = typeof first === "object" ? first : { port: first, host: args[1] };
  const host = typeof options.host === "string" ? options.host : "localhost";
  if (!options.path && !loopback.test(host)) {
    const error = refuse(host + ":" + options.port);
    process.nextTick(() => this.destroy(error));
    return this;
  }
  return connect.apply(this, args);
};
for (const api of [NodeDns, NodeDns.promises]) {
  const lookup = api.lookup;
  api.lookup = (host, ...rest) => {
    if (!loopback.test(host) && !NodeNet.isIP(host)) record(host);
    return lookup(host, ...rest);
  };
}
`;
