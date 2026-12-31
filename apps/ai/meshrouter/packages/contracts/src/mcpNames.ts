// MeshRouter's own tool server and tools have two spellings: ours, which agents see, and the one from before, which
// saved chats, saved approvals, older phones and older linked computers know.
import {
  OLD_MCP_SERVER,
  OLD_MCP_SERVER_PATTERN,
  OLD_MCP_SERVERS,
  OLD_TOOL,
} from "./legacyNames.ts";
import { MCP_SERVER, MCP_SERVER_DIRECT, TOOL } from "./names.ts";

const OWN_MCP_SERVERS: ReadonlySet<string> = new Set([
  MCP_SERVER,
  MCP_SERVER_DIRECT,
  MCP_SERVER_DIRECT.replaceAll("-", "_"),
  ...OLD_MCP_SERVERS,
]);

/** Whether MeshRouter's own server goes by this name, in either spelling. */
export const isOwnMcpServer = (name: string): boolean => OWN_MCP_SERVERS.has(name.toLowerCase());

/** For a regular expression without case: MeshRouter's own server as a program may write it. */
export const OWN_MCP_SERVER_PATTERN = `(?:${MCP_SERVER}|${OLD_MCP_SERVER_PATTERN})`;

/** The same tool under its other spelling. Tools whose name has no prefix have only one. */
export const otherToolName = (name: string): string | undefined =>
  name.startsWith(TOOL)
    ? `${OLD_TOOL}${name.slice(TOOL.length)}`
    : name.startsWith(OLD_TOOL)
      ? `${TOOL}${name.slice(OLD_TOOL.length)}`
      : undefined;

/** What an older computer calls this tool. */
export const oldToolName = (name: string): string =>
  name.startsWith(TOOL) ? `${OLD_TOOL}${name.slice(TOOL.length)}` : name;

const OWN_CALL = new RegExp(`^(?:mcp[-_]{1,2})?${OWN_MCP_SERVER_PATTERN}(?=[-_.:/ ])`, "i");
const SERVER_IN_NAME = new RegExp(`^((?:mcp[-_]{1,2})?)${MCP_SERVER}(?=[-_.:/ ])`, "i");
const TOOL_IN_NAME = new RegExp(`([-_.:/ ])${TOOL}(?=[a-z_]+$)`);

/** The name of a call to one of our tools, with or without its server, as saved chats and older phones have it. */
export const oldQualifiedToolName = (name: string): string =>
  OWN_CALL.test(name)
    ? name.replace(SERVER_IN_NAME, `$1${OLD_MCP_SERVER}`).replace(TOOL_IN_NAME, `$1${OLD_TOOL}`)
    : oldToolName(name);
