// What MeshRouter calls its own things. One place, so a name and everything that looks for it stay equal.
// The spellings from before are in legacyNames.ts. No imports in this file. Use these only where both are looked up.

/** The command people type. */
export const COMMAND = "meshrouter";
/** MeshRouter's own tool server, as agents see it. Codex also gets the direct one. */
export const MCP_SERVER = "meshrouter";
export const MCP_SERVER_DIRECT = "meshrouter-direct";
/** Starts the names of MeshRouter's own tools. */
export const TOOL = "mesh_";
export const ENV = "MESHROUTER_";
export const SHORT_ENV = "MESH_";
/** The file with settings at the top of a project. */
export const PROJECT_FILE = "meshrouter.json";
/** The folder in a person's home, and in a project. */
export const FOLDER = ".meshrouter";
/** Starts the branches MeshRouter makes. */
export const BRANCH_PREFIX = "meshrouter";
/** The object workflow files call: `MeshRouter.workflow(...)`. */
export const WORKFLOW_GLOBAL = "MeshRouter";
/** The background service. `.service` keeps its label apart from the app's own id. */
export const SERVICE = "meshrouter";
export const SERVICE_LABEL = "com.meshrouter.app.service";
export const LOG_FOLDER = "MeshRouter";
export const PROTECT_FILE = "90-meshrouter-protect.conf";
export const TOKEN_SECRET = "MESH_TOKEN_";
/** Processes and groups of agents on Linux. */
export const AGENT_SCOPE = "meshrouter-";
export const AGENT_SLICE = "app-meshrouter-agents";
export const POLICY_PLIST = "com.meshrouter.app";
export const POLICY_FOLDER_UNIX = "/etc/meshrouter/";
export const POLICY_FOLDER = "MeshRouter";
export const POLICY_REGISTRY = "SOFTWARE\\Policies\\MeshRouter\\App";
