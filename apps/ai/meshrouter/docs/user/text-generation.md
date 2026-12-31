# Text generation models

MeshRouter uses an LLM for lightweight background text tasks: chat titles, branch names, commit messages, PR titles/descriptions, and voice transcript cleanup. Configure the default in **Settings → Chats → Text generation model** (overridable separately in the phone app's **Settings → Source control & issues** and the phone app's **Settings → Voice**).

By default, a coding agent handles these tasks by starting a session per request. Adding a dedicated **text generator** API is usually much faster and cheaper.

## Add a text generator

In the phone app, choose **Add text generator** ( stored per computer; API keys support [Secrets](./secrets.md)):

- **OpenAI** or **Anthropic**: Enter an API key.
- **OpenRouter**: Enter an OpenRouter API key to use any model it serves.
- **Custom (OpenAI-compatible)**: Enter a base URL (e.g. Ollama at `http://localhost:11434/v1` or LM Studio—`localhost` resolves on the computer's server).

Click **Test** beside a model picker to verify the key works, or **Show models** to refresh the catalog. On mobile, **Test** and **Models** are on the generator's own page; pull the list down to refresh it. Disabling or removing a generator falls back to the computer's default text generation model.

## Limitations

- **Review guides** always require a coding agent (Codex or Claude), not a text generator—the `reviewGuideModelSelection` setting picks which. This build has no page for it.
- A [managed policy](./managed-policy.md) that restricts providers also disables text generators.
