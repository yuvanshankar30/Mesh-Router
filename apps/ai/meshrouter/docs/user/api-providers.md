# API providers

Run Claude Code, Codex or Pi on an API key instead of a subscription. The provider bills you for what you use.

## Add an API account

1. Open the model picker in a chat and select **+** (**Add provider**). With no agent signed in yet, select **Set up a provider** in the message box, then **Add a key** beside **Use an API key**. On a phone, open **Settings → Providers → Add provider**.
2. Pick a provider under **API providers**. Search finds any of them by name.
3. Paste the API key. **Get an API key** opens the provider's own page for one.
4. Under **Run it with**, choose **Claude Code**, **Codex** or [**Pi**](#run-an-account-on-pi). That program must be installed on the computer you add the account to. If it is missing, MeshRouter says so. Install Claude Code or Codex with the button on the notice in the chat, or on a phone from the program's own page in **Settings → Providers**. You don't need to sign in to the program to use an API account.
5. Select **Check key**, then choose the models you want. The first one is the default.
6. Select **Add account**. The account appears in the model picker with the provider's logo.

To use one key through more than one program, add the provider once for each. Some providers only work with Claude Code or only with Codex, and the form says so. All of them work with Pi. Accounts from your subscriptions are not changed, and new chats and scheduled tasks keep starting on them. An API account is used only when you pick it, or when no other account can run.

## Providers

- **Popular**: OpenRouter, Anthropic, OpenAI, Google Gemini, xAI Grok, Mistral, Cohere, OpenCode Zen.
- **Open models**: Z.ai GLM, Zhipu BigModel (China), DeepSeek, Moonshot Kimi, Qwen (Alibaba, Singapore), MiniMax, Hugging Face, Groq, Cerebras, Together AI, Fireworks AI, DeepInfra, SambaNova, Novita AI, Nebius Token Factory, NVIDIA, Hyperbolic.
- **On your computer**: LM Studio, Ollama, vLLM, llama.cpp.
- **Your own address**: OpenAI-compatible or Anthropic-compatible.

### Local servers and your own address

- The address is reached from the computer that runs the account, not from your phone or browser. `localhost` means that computer.
- Use `https`. Plain `http` works only for an address on your own network.
- A key is optional for local servers and for your own address.
- Start vLLM with `--enable-auto-tool-choice` and a tool call parser, or the model cannot use tools.
- If the server lists no models, add one by its ID.

### Choose a model that fits

Claude Code and Codex send long instructions and about 100 tool descriptions with every message. Pi sends much less. Pick a model that can call tools and has a context window of at least 64,000 tokens; 128,000 or more is better. For a local server, raise its context length to match.

**Effort** works as for other models. **Default** sends no level, and a provider that refuses a level is asked again without it.

## Run an account on Pi

[Pi](https://pi.dev) is a small coding agent. It is suggested for DeepSeek, Nebius Token Factory and OpenAI-compatible addresses, including a Vercel AI Gateway token. While a chat starts, it says **Starting Pi** beside Pi's logo, with the account's initials.

- **Install.** Each computer needs Pi once. When it is missing, MeshRouter shows the command for that computer. Run it in a terminal there, or select **Open terminal** in the browser or Mac app.
- **Switch a saved account.** Open **Manage account**, choose **Pi** under **Run it with**, and save. Do this for each account you want on Pi. No account changes by itself.
- **Old chats** carry on in the new program. The next message starts a new conversation there with a summary of the chat so far. A reply that is running when you switch may stop.
- **Your own Pi.** An API account has a Pi folder of its own, so the sign-ins, extensions, skills and settings in your own Pi are not used, and neither are a project's Pi settings. One exception: Pi always loads the skills in `~/.agents/skills`.

Pi does less than Claude Code and Codex:

- There is no Plan mode, and no proposed plan or to-do panel.
- There is no sandbox. [Permission modes](./providers-pi.md#permission-modes) still ask before commands and file edits, and **Auto** asks like **Supervised**.
- It reads, writes and edits files and runs commands. It has no web search or web fetch tool of its own, and no `/goal`.
- Skills, hooks, plugins, subagents and MCP servers that you set up in Claude Code or Codex are not there.
- Rewinding right after a switch, before you have sent a new message, shows an error. Send a message first.

## Change, turn off, or remove an account

Open the account in the model picker and choose **Manage account**, or open **Settings** and select **Manage** beside it. On a phone, select the account in **Settings → Providers**.

- **Name** and **Accent color** change how the account looks in lists. An empty name goes back to the provider's own.
- **Change key** replaces the key. Chats carry on with the new one.
- **Address** can be changed for local servers and your own address. If the account has a key, enter it again when you change the address. After **Check key**, models the new address does not list are unticked, so choose again.
- **Models** adds or removes models and sets the default.
- **Account on** turns the account off without deleting it. Turn it back on in **Settings**.
- **Remove account** deletes the key. Chats stay, but need another account to continue.

## Your key

The key is stored on the computer you add the account to, and it is never shown again. Your other devices can use the account but cannot read the key. It is sent only to the provider's address, not to Claude Code, Codex or Pi.

## If something goes wrong

| Message                                    | What to do                                                                                    |
| ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| **rejected the API key**                   | Choose **Manage account → Change key**.                                                       |
| **no credit left**                         | Add credit on the provider's site.                                                            |
| **Couldn't reach**                         | Check the internet connection. For your own address, check it and that the server is running. |
| **took too long to answer**                | Try again, or pick a faster model.                                                            |
| The conversation is too long for the model | Send `/compact`, or pick a model with a larger context window.                                |

## What is different from a subscription

- Usage limits are shown as unknown. Check spending on the provider's site.
- Features that run on Anthropic's or OpenAI's own servers, such as web search, may be missing.
- [Next-message suggestions](./composer.md) are off, because each one would be an extra paid request.
- Some providers accept at most 128 tools. Turn off MCP servers you do not need if requests are refused.
- A [managed policy](./managed-policy.md) that limits providers also turns API accounts off.
