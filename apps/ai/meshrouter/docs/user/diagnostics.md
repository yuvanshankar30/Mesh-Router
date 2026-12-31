# Maintenance, power, and diagnostics

Control how aggressively MeshRouter runs background checks, keep your computer awake while agents work, inspect server health, and analyze local trace files.

## Background activity and power

Configure under the phone app's **Settings → Maintenance** (per computer):

- **Background activity**: Choose **Balanced**, **Performance**, or **Battery saver**—or expand **Advanced** to customize pausing on computer lock / low-power / battery, **Git fetch interval**, and provider health check intervals.

  Checks nobody asked for start a few seconds after a server starts or a device connects, take
  turns, and grow further apart while nobody is interacting, up to six times the interval. Usage
  limits that do not change are read at most two intervals apart, and every interval from 80%.
  Opening the limits reads old ones again, and refreshing them yourself always does.

- **Keep awake while agents work**: Prevents the computer from sleeping while an agent turn is running, or while a pull request watch waits on running checks to resume its chat.
- **Continue chats after restarts**: Automatically resumes supported active chats after an update, crash, or reboot ([details](./updating.md#continue-chats-after-restarts)).
- **Provider update checks**: Enables checking for newer provider CLIs and updated model catalogs.
- **Artifacts and logs / Delete now**: Manage disk cleanup ([Storage cleanup](./project-settings.md#storage-cleanup)) and database compaction ([Reclaim database space](./background-service.md#reclaim-database-space)).

## Diagnostics view

Open the phone app's **Settings → Maintenance → Diagnostics** (select a computer) to inspect:

- Live server logs and recent failures
- Trace spans and CPU/memory resource history
- Running child processes (with controls to signal or stop them)
- **OpenTelemetry export** (OTLP HTTP endpoints; see [Export diagnostics](./telemetry.md#export-diagnostics-to-your-own-opentelemetry-receiver))

On mobile, startup crashes from the last 7 days are recorded on the phone app's diagnostics screen for bug reports.

## Inspect local trace files (`meshrouter trace`)

Summarize latency, rates, interrupts, and failures from the server's rotated trace files directly from a terminal on that computer:

```sh
meshrouter trace summary                    # Top 25 busiest spans
meshrouter trace summary --since 30m        # Spans ended in the last 30 minutes
meshrouter trace summary --since 2h --limit 50
```

Pass `--base-dir <path>` (or set `MESHROUTER_HOME`) for a non-default data directory.
