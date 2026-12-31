// Names from before MeshRouter had its own. Older computers and phones, saved chats, saved keys and people's
// repositories still use them, so each one stays exactly as it is. This is the only TypeScript file that spells them;
// everything else imports from here. No imports in this file: the gate and the first script of the page read it too.

// Said between computers, phones and the gate. Everyone still sends and reads exactly these.
export const OLD_WELL_KNOWN = "/.well-known/t3/";
export const OLD_CONNECT_API = "/api/t3-connect";
export const OLD_PARTNER_LINK_API = "/v1/client/t3chat-link";
export const OLD_PROTOCOL_HEADER = "x-t3-orchestration-protocol";
/** Both tunnel headers and the relay's start with it. */
export const OLD_X_HEADER = "x-t3-";
/** t3-mode-limit, t3-sender-*, t3-question-cursor, t3-link-*: what one linked computer tells another. */
export const OLD_LINK_HEADER = "t3-";
export const OLD_SESSION_COOKIE = "t3_session";
export const OLD_GUEST_COOKIE = "t3_guest_";
export const OLD_BOOTSTRAP_TOKEN = "urn:t3:params:oauth:token-type:environment-bootstrap";
export const OLD_PEER_LINK_ID = "t3code-peer-link";
/** Starts the relay's token types and issuers, and the text in host-request and desktop digests. */
export const OLD_SIGNED = "t3-";
export const OLD_POLICY_TOKEN = "t3-managed-policy+jwt";
export const OLD_CONNECT = "t3-connect";
export const OLD_RELAY_KIND = "t3_relay";
export const OLD_PHONE_CLIENT = "t3-mobile";
export const OLD_WEB_CLIENT = "t3-web";
export const OLD_NOT_OURS = "not_a_t3_environment";
export const OLD_FOLDER_MISSING = "t3_workspace_missing";
export const OLD_LAUNCHER = "t3-launcher";
export const OLD_UNKNOWN_PROCESS = "unknown-t3";
export const OLD_OWNER = "t3" as const;
export const OLD_OWN_STORAGE_KEY = "isT3Storage";
export const OLD_OWN_TOTAL_KEY = "allT3";
export const OLD_OWN_COST_KEY = "t3CostUsd";
/** Sent by the desktop wrapper at start. */
export const OLD_HOME_KEY = "t3Home";
/** In model-manifest.json, which running computers fetch from the main branch. */
export const OLD_VERSION_RANGE_KEY = "t3CodeRange";
/** Pages shown in a frame, saved ones too, and the app around them. */
export const OLD_FRAME_METHOD = "t3/";
export const OLD_FRAME_KEY = "t3-";
/** The field that marks our own messages between a tool's page and the app around it: `{ t3: "navigated" }`. */
export const OLD_FRAME_FIELD = "t3";
export const OLD_MCP_APP_KEY = "t3McpApp";
export const OLD_DESKTOP_SCHEME = "t3code";
export const OLD_APP_SCHEMES = [
  "t3code:",
  "t3code-dev:",
  "t3code-preview:",
  "t3nitro:",
  "t3nitro-dev:",
] as const;

// Inside saved chats, clipboards and what agent programs saved.
export const OLD_THREAD_LINK = "t3-thread";
export const OLD_CONTEXT_LINK = "t3-context";
export const OLD_CITATION_LINK = "t3-citation";
export const OLD_CONTEXT_FRAGMENT = "t3-context-fragment";
export const OLD_CONTEXT_TAG = "t3_context";
export const OLD_INSTRUCTIONS_TAGS = [
  "t3_code_instructions",
  "t3_code_orchestration_instructions",
] as const;
/** Lines of the hidden instructions in chats from before, which are cut off again when a chat is shown. */
export const OLD_FEEDBACK_LINES = [
  "Use `t3_feedback` only when the user asks you to send T3 feedback.",
  "`t3_feedback` reports are wanted and cheap. Send one, then continue, when a T3 tool or `t3` command fails or gives a wrong result, the user corrects how you use T3 Code, or a T3 capability you looked for is missing. Once per problem; also when the user asks. Only about T3 Code, never the user's code or other tools.",
  "Use `t3_feedback` only when the user asks you to send MeshRouter feedback.",
  "`t3_feedback` reports are wanted and cheap. Send one, then continue, when a MeshRouter tool or `t3` command fails or gives a wrong result, the user corrects how you use MeshRouter, or a MeshRouter capability you looked for is missing. Once per problem; also when the user asks. Only about MeshRouter, never the user's code or other tools.",
] as const;
export const OLD_OPENCODE_MESSAGE = "msg_t3_";
export const OLD_ACP_META = "_t3/";
export const OLD_COMPACTED_KEY = "t3CompactedFrom";
export const OLD_CHILD_RULES_KEY = "t3code/child-rules";
export const OLD_DEFAULT_VARIANT = "t3:default";
export const OLD_COMPACTION_TITLE = "T3 Code (background compaction)";

// Tools for agents. Agents see the new names. Older computers and phones, and saved chats, know these.
export const OLD_MCP_SERVER = "t3-code";
export const OLD_MCP_SERVER_DIRECT = "t3-code-direct";
export const OLD_MCP_SERVERS = [
  "t3-code",
  "t3_code",
  "t3code",
  "t3-code-direct",
  "t3_code_direct",
] as const;
/** The same names in a regular expression, however a program separates the words. */
export const OLD_MCP_SERVER_PATTERN = "t3[-_ ]?code";
/** Starts the second name Pi has for each of our tools. */
export const OLD_PI_TOOL = "mcp__t3_code__";
export const OLD_THREAD_SERVER = "t3u-";
export const OLD_TOOL = "t3_";
/** What the server calls itself and Codex. Approvals and OpenAI's model list go by it. */
export const OLD_APP_NAME = "T3 Code";
/** Claude Code calls itself this in each request. People have it in the settings of their model hubs. */
export const OLD_CLAUDE_ENTRYPOINT = "t3-code";
export const OLD_MUSE_CLIENT = "t3_code";

// In people's repositories.
export const OLD_REFS = "refs/t3/";
export const OLD_HANDOFF_REFS = "refs/t3code/";
export const OLD_BRANCH = "t3code/";
export const OLD_BRANCH_PREFIX = "t3";
export const OLD_BRANCH_CONFIG = "t3-";
export const OLD_STACK_PULL_KEY = "t3TanstackSourcePull";
export const OLD_HEAD_TRAILER = "T3-Head-Moved-At";
export const OLD_CHECKPOINT_MESSAGE = "t3 checkpoint ";
/** t3-submodules-pending, t3-removing, t3-create-<id>: notes in a worktree's Git folder. */
export const OLD_WORKTREE_NOTE = "t3-";
export const OLD_PROJECT_FILE = "t3.json";
export const OLD_FOLDER = ".t3";
/** Holds vcs.json in a project. */
export const OLD_VCS_FOLDER = ".t3code";

// On this computer or phone.
export const OLD_KEY = "t3code";
export const OLD_SHORT_KEY = "t3";
export const OLD_PHONE_DATABASE = "t3code-client.db";
export const OLD_PHONE_ATTACHMENTS = "t3-composer-attachments";
export const OLD_THEME_DEFAULT = "t3-code";
export const OLD_THEME_ROSE = "t3-chat";
export const OLD_THEME = "t3-";
export const OLD_RULE_COPIES = ".t3-rule-copies.json";
export const OLD_RUNTIME_MODES = "t3-runtime-modes.json";
export const OLD_VOICE_DONE = ".t3-complete";
export const OLD_COMMAND = "t3";
/** The data folder beside the program, where the installers made one before `data`. */
export const OLD_DATA_FOLDER = "t3";
export const OLD_SERVICE = "t3code";
/** The folder of its log in ~/Library/Logs. */
export const OLD_LOG_FOLDER = "T3Code";
export const OLD_PROTECT_FILE = "90-t3code-protect.conf";
export const OLD_SERVICE_LABEL = "com.t3tools.t3code";
export const OLD_AGENT_SCOPE = "t3code-";
export const OLD_AGENT_SLICE = "app-t3code-agents";
export const OLD_POLICY_PLIST = "com.t3tools.t3code";
export const OLD_POLICY_FOLDER_UNIX = "/etc/t3code/";
export const OLD_POLICY_FOLDER = "T3Code";
export const OLD_POLICY_REGISTRY = "SOFTWARE\\Policies\\T3Tools\\T3Code";
/** The object workflow files call: `T3.workflow(...)`. */
export const OLD_WORKFLOW_GLOBAL = "T3";

// Settings in the environment, `service.env` and the gate's secrets.
export const OLD_ENV = "T3CODE_";
export const OLD_SHORT_ENV = "T3_";
export const OLD_TOKEN_SECRET = "T3_TOKEN_";

// Addresses that belong to others.
export const AUDIO_CPP_REPOSITORY = "pingdotgg/audio.cpp";
export const AUDIO_CPP_TAG = "t3-";
export const PARTNER_GITHUB_APP = "https://github.com/apps/t3-code-for-github/installations/new";
export const PARTNER_SUBSCRIPTION = "https://t3.chat/settings/subscription";
/** Downloads from here would put another program over MeshRouter. */
export const NOT_OUR_RELEASES = /pingdotgg|\bt3\.(?:codes|chat|gg|tools)\b|\bt3tools\.com\b/i;
/** The same for a shell's `case`, in lower case. */
export const NOT_OUR_RELEASES_SH =
  "*pingdotgg* | *t3[.]codes* | *t3[.]chat* | *t3[.]gg* | *t3[.]tools* | *t3tools[.]com*";
