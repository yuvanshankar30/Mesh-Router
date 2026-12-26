# Product usage data and diagnostics

**MeshRouter collects no usage data.** Telemetry is off, and the server has no address to send it to. MeshRouter runs no analytics service, and nothing goes to T3 Code's.

Your chats, settings and logs stay on the computer that runs the server, in `~/.t3` or in the folder you set with `T3CODE_HOME`. Your prompts and files go to the AI provider you choose, under that provider's own privacy policy.

## What a new server contacts by itself

On start, before you do anything:

- **GitHub**: the server reads MeshRouter's own list of models from this repository. To turn it off, set `"enableProviderUpdateChecks": false` in `userdata/settings.json` in that same folder.
- **Your agent programs**: the server starts the agent programs it finds, such as Claude Code or Codex, to see their version and sign-in. Those programs can contact their own makers.

When you first open the web app, the welcome page also makes the server ask Google which version of the Antigravity program is current. The same setting turns this off. Nothing is downloaded until you select **Set up**.

Everything else, such as pull requests, provider installs and voice models, is contacted when you use that feature.

## Environment variables and managed policies

The welcome page shows telemetry as locked by `T3CODE_TELEMETRY_HOST`. That variable is the address of a telemetry service, and it has no default. Without it the level is Off, whatever was saved before or set in another variable. A setting saved by T3 Code in a shared `~/.t3` is ignored too.

If you run your own service that accepts these events, set `T3CODE_TELEMETRY_HOST` to its address. The level is then decided in this order: managed policy, `DO_NOT_TRACK`, `T3CODE_TELEMETRY_ENABLED=false`, `T3CODE_TELEMETRY_TIER=off|minimal|full`, `T3CODE_TELEMETRY_ENABLED=true`, CI detection, then the saved setting, which starts at Off. An unknown `T3CODE_TELEMETRY_TIER` value means Off.

## Agent feedback

Your agent can write a report about a problem in the app. With telemetry off, reports stay on your computer and the card says the report was not sent. See them with the `feedback list` command. To tell us about a problem, open an [issue](https://github.com/yuvanshankar30/Mesh-Router/issues).

## Agent activity for mobile notifications

**Settings → Sharing & access → Publish agent activity** sends project and thread titles, model names, and turn status to the T3 Connect relay for [mobile notifications and live activities](./mobile-notifications.md). This is not telemetry, and the telemetry level does not change it. Turn it off on the host if you don't want it.

## Export diagnostics to your own OpenTelemetry receiver

This sends traces, metrics, and logs to a receiver that you run. It is separate from T3 Code telemetry, and Off does not stop it.

Open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to check the connection.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved settings. For auth and protobuf, use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents.

Saved endpoints are sent without headers. For a receiver that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
