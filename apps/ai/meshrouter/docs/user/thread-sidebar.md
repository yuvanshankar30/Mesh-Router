# Working with chats

Use a separate chat for each task. Choose **New worktree** when a task needs its own Git branch and working directory; chats sharing a checkout share its branch, so MeshRouter blocks branch switches while one is running.

## Filter the chat list

On web and Mac, open **Projects** beside Search. If you have multiple computers, expand **All computers** and uncheck the ones you want to hide. This also hides their drafts and search results. Check **All computers** to show everything again.

The app remembers your choices on this device. New computers appear by default. If you hide the last computer that contains your selected project, the filter switches to **All projects**. If you uncheck every computer, the app remembers the project and restores it when you select a computer that contains it.

### On iPhone

The **Chats** tab lists pinned chats, then **Recent**. Each row says what the chat is doing, its project, and how many lines it changed.

- **One computer**: Tap the computer's name under **Computers**, then pick a computer or **All computers**.
- **More** (the three dots): Choose **Select chats**, **Needs you**, one of the **Projects**, **Group by project**, or **Arrange chats**. A line above the list shows a filter that is on. Tap **Clear** there to turn it off.
- **Search**: Tap the magnifying glass at the top.

## Start a chat

- **Web and Mac**: **New chat** opens the project picker when you have multiple open projects (unless the sidebar is filtered to one project). `Shift`-click to start in the current project. To reuse an existing worktree, choose **New chat in this worktree** from the branch toolbar.
- **Mobile**: On iPhone, tap **Start a chat** under the chat list, or its microphone to start by voice. On the other tabs, tap the pencil at the top right. A new chat uses the current, filtered, or last-opened project. Disable the phone app's **Settings → General → Use last project** to pick every time.
- **Defaults**: New chats inherit your last model and mode unless the project sets its own model default.

### Start without a project

Chats don't require a project. Pick **No project** (or press `mod+alt+n` on web/Mac) to start a scratch chat in `~/.meshrouter/scratch/<date>-<slug>-<id>`.

- Deleting a scratch chat leaves its folder on disk.
- Git branch, worktree, and diff controls are hidden (and scratch chats are unavailable if your MeshRouter data directory itself is inside a Git repo).
- Choose **Turn into project** from the chat menu to make the folder a project in place. To start a repository, choose **Initialize Git** in [Git actions](./source-control.md#show-git-actions).

### Start in the background and multi-model runs

- **Background start** (web/Mac): Press `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) in a new chat to submit it and immediately open another draft with the same workspace mode and base branch.
- **Send and go to next** (web/Mac): Press the same shortcut in an existing idle chat to send and open the next chat in the list. After the last chat, it opens a new chat. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`.
- **Same prompt, multiple models** (web/Mac, Git projects): `Shift`-click models in a new chat's model picker to select several. Sending starts a separate chat and worktree for each model.

## Move a chat on the same computer

Choose **Move to project…** from an idle chat's menu or the command palette. The chat keeps its messages and link. The next message runs in the destination project folder. Files stay in the folder where you left them.

If a turn fails because its workspace folder is missing, MeshRouter pauses sending and shows recovery options at the end of the chat. If you restore the folder yourself, use **Check again** to re-enable sending.

- **Change project folder** opens the folder picker on the chat's computer. Chats that use the project folder pick up the new path. For a chat in a missing worktree, **Choose folder** changes that chat's workspace.
- **Continue without project** moves only this chat to an empty folder managed by MeshRouter. Use **Move to project…** when you want to attach it to a project again.

## Sidebar layout and organization

- **Resize or hide** (web/Mac): Drag the sidebar's right edge past its minimum width to hide it; hover the left window edge and click or drag the handle to bring it back.
- **Drop files onto a chat** (web/Mac): Drag files from your computer onto any chat row to open it and attach them to its composer.
- **Pin and reorder**: Pin a chat from its menu or drag chats between **Pinned**, **Active**, and **Settled** (or drag out of **Snoozed** to wake). On mobile, use **Arrange chats** in the chat menu (or **More → Arrange chats** above the list on iPhone) or **Move up / Move down** in the chat menu. Custom order syncs across devices (requires an up-to-date MeshRouter).
- **Undo** (web/Mac): Unpinning, settling, snoozing, archiving, or discarding a draft shows a 5-second **Undo** toast (`mod+z`).
- **Titles**: Choose **Regenerate title** from a chat's menu, or customize title style with the **Chat title instructions** setting (global or per-project).

### Working section (beta)

Enabled by default (the phone app's **Settings → General → Working section**, per device). Unpinned chats that are actively running—or waiting on subagents, watched PRs, or monitors—collapse into a **Working** section below Active, and return to the top of Active when they finish, fail, or need input. Chats in a group (beta) stay with their group in Active or Pinned.

On web and Mac, drag a chat in **Active** to change its position. When a chat returns from **Working**, it goes to the top of **Active**. The other chats keep their order.

### Chat groups (beta)

Enable the phone app's **Settings → Labs → Chat groups** for each computer. The setting belongs to the computer, so web, Mac, and mobile all follow it. A group keeps chats with a shared goal together in the sidebar. Its chats can be in different projects and on different computers.

**Add to group** and **Move to group** hide a group once all its chats are settled. Reopen a chat to list the group again. Typing a listed group's name joins it. Typing a settled group's name creates a separate group.

- **Add chats** (web/Mac): Open a chat's sidebar menu and choose **Add to group…**. When the menu has more organize actions, it is under **Organize**. In the dialog, pick a group, or type a name and click **Create group**. **Remove from group** takes a chat out.
- **Add chats** (mobile): Long press a chat and open **More**. **Add to group** lists the groups to join and **New group…**, which asks for a name. When there is no group to join, **Add to group…** asks for a name right away. For a chat already in a group, **More → Group** (iOS) lists the other groups, **New group…**, and **Remove from group**.
- **Add several chats** (web/Mac): Select the chats and right-click one of them. Choose **Add to group**, then pick a group or **New group…**. When there is no group to join, **Add to group…** opens the same dialog. In both menus, **Add** becomes **Move** when the chat, or any selected chat, is already in a group.
- **Start a chat in a group**: Choose **New chat in group** in the group's **⋯** menu. It opens a draft that joins the group when you send it. When the group's chats are in more than one project or on more than one computer, pick where the chat starts. The draft is separate from the project's normal new-thread draft.
- **Drag** (web/Mac): In **Pinned** and **Active**, drop a chat on a group's heading or between its chats to add it. Drag a chat out of the group to remove it. Drag the heading to move the whole group. In **Active**, groups list above ungrouped chats.
- **Chats an agent starts**: When a chat starts another chat, the new chat joins its group. If the first chat has no group, both join a new group named after it. This also applies to a chat started on a linked computer when both computers have the setting on. A fork joins the group of the chat you forked, and a chat with no group joins a new group with its first fork. Subagents, side chats, delegated tasks, and workflow steps do not join groups, and a chat one of them starts gets no new group. A chat you take out of a group stays out. If you take the first chat out, the next chat it starts joins a new group with it.
- **Ask an agent**: Agents can read each chat's group and add or remove chats, on this computer and on linked computers. Ask one to organize your chats, or schedule a task that keeps them organized. Agents can also choose an icon for a group.
- **What each row shows**: On web and Mac, grouped rows follow your sidebar row settings and show the provider icon without the model name. On mobile, rows show only the details that differ between the group's chats.
- **Collapse a group**: Click or tap its heading. Groups in **Snoozed** and **Settled** start collapsed. On web and Mac, a collapsed group shows its most urgent chat status in place of the count. Mobile shows a status dot. Working and waiting chats take priority over unread results. The chat you have open stays visible. Each device remembers which groups you opened or closed.
- **Act on the group**: Right-click the group's heading or open its **⋯** menu (web/Mac), or long press the heading or tap its **⋯** (mobile). It ungroups the group's chats, or opens **Edit group** to change its name and icon. Pin, settle, reopen, snooze, and wake act on the chats under that heading. **Unpin group** in **Pinned** unpins every pinned chat in the group, also chats in other projects and snoozed chats. Snoozed chats stay snoozed. A group with chats in more than one section has a heading in each. Each chat still has its own menu and hover controls. **Settled** lists a large group one page at a time: a count such as **10+** means more of the group's settled chats are below **Show more**.
- **Order**: A group stays in place while its chats run, ask for input, or finish, also with the **Working** section on. The first chat in the group lists first, and new chats join below the others. Snoozed and settled chats stay in their sections.
- **Snoozed groups**: A chat you add to a group whose open chats on that computer are all snoozed is snoozed with them, until the latest wake time set when it joins. Settled and archived chats do not count, and a chat that waits on you stays awake.

While the setting is off for a computer, its chats list as normal chats on every device, and its agents cannot see or change groups. The chats keep their groups, which show again when you turn the setting on. A group with chats on several computers shows only the chats from computers that have it on.

Mobile cannot drag chats or add several selected chats to a group; use web or Mac for those. Chats on a computer with an older MeshRouter cannot join a group until you update it. Rename and ungroup do not reach archived chats, or older settled chats this device has not loaded.

### Group chats by project (beta)

Turn this on per device to group active chats into collapsible project folders. On web and Mac it is the **Boring sidebar (group by project)** setting, which this build has no page for. In the phone app it is **Settings → Labs → Group by project**, also in **More** above the chat list on iPhone. Pinned chats stay above; Snoozed and Settled stay below. In this mode, the Working section and active chat reordering are disabled (dragging a chat onto the composer on web/Mac still works). On web and Mac, drop a chat on another project's folder to open **Move to project…** with that project first.

With the **Project order** setting on **Manual**, drag a project heading onto another heading to move the folder and its chats. Pinned projects stay above unpinned projects.

## Settle, snooze, and archive

| Action      | When to use          | Effect                                                                                                                                                         |
| ----------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Settle**  | Task is done for now | Moves to **Settled**; stays searchable; any new message reactivates it. Closes idle terminals (and stops actions with `stopOnSettle: true`).                   |
| **Snooze**  | Defer until later    | Hides until wake time (chat keeps working in the background). Wakes early on approvals, questions, errors, or new messages.                                    |
| **Archive** | Out of the way       | Leaves sidebar and search; lives in the phone app's **Settings → Archive**. Refuses new messages (including from agents and scheduled tasks) until unarchived. |

> Tip: If a scheduled task targets a chat, settle it instead of archiving—archiving causes scheduled runs to fail.

### Settlement rules and hooks

- **Automatic settlement** runs even while your apps are closed. By default, MeshRouter settles a chat after 7 days of inactivity or when [its PR](#link-a-pull-request) merges or closes. Active work, pending questions or approvals, and background work the agent is waiting for block automatic settlement. Configure rules in the phone app's **Settings → New chats** (per computer or **All computers**), including **Keep chats with a PR**. When an agent merges a PR or is woken by its merge or close, it can keep the chat open if work or a question for you is left.
- **Per-thread override**: Click the chat's title above the chat → **Auto-settle behavior → Never** to exempt a single chat.
- **Drag-to-settle** (web/Mac): Press and drag down/up from a chat's **Settle**, **Un-settle**, or **Wake** button to act on a contiguous range (`Esc` cancels).
- **Offline settle/snooze**: Queues locally (**Pending** / **Waiting to sync**) and syncs on reconnect; remote changes take precedence if the chat changed in the meantime.
- **Worktree cleanup on settle**: Enable **Run in the chat's worktree when the chat settles** on a project action (or `"runOnSettle": true` in `meshrouter.json`), e.g. `cargo clean`, to reclaim disk space automatically in worktree chats.

![Dragging down from one chat's Settle button selects the chats below it; releasing settles all of them and the Settled count goes up](./images/drag-to-settle.webp)

### Snooze options

Presets are a setting (durations like `3 hours` or times like `9:00 PM tomorrow`). Pick one, or pick **Snooze → Custom…** for an exact date/time or duration. **Snooze → Indefinitely** keeps a chat snoozed until you wake it (it still wakes early on approvals, questions, errors, or new messages). Choose **Wake chat** to bring a chat back early.

## Link a pull request

MeshRouter automatically links open PRs matching an unsettled chat's branch. On web/Mac, right-click any PR link in a chat and choose **Link to chat** or **Unlink from chat** to override it.

Merging or closing a PR can settle the chat if you opened it there, checked it out there, or linked it yourself. This also applies to other PRs in the same stack. While any linked PR is open, merging or closing another PR cannot settle the chat.

An agent can also designate a PR for review when it launches a dedicated chat. That PR can settle the review chat even in a separate worktree. A fork keeps the PR link but loses the review designation. Asking for a review in an existing chat or having the agent link a PR for context doesn’t give it that designation.

## Find and reference work

- **Command palette** (`Cmd/Ctrl+K`): Searches chats across connected computers by title, branch, PR, project, and message contents (use `"exact phrase"` for exact matches). On mobile, use the chat list search (or `Cmd+K` on iPad with a keyboard).
- **Copy reference**: Copies the linked PR URL if one exists, otherwise a chat link that pastes into any composer as a chat chip. Use **Copy link** in the chat menu (or **Copy chat** on mobile) to force a chat link, or **Copy other → Chat ID** for scripts and the `meshrouter` CLI.

## Usage limits, subagents, and chat details

- **Usage limits**: When a provider hits a rate/usage limit (**Limited**), press **Resume** in an empty composer after reset (or send a message). If the provider reports a reset time, choose **Resume at reset** or **Snooze until reset**—or enable defaults in the phone app's **Settings → New chats** (**Resume after usage limits** / **Snooze until limits reset**). If the provider refuses a scheduled resume without giving a new reset time, MeshRouter retries after 2, 5, and 15 minutes. Choose **Cancel auto-resume** or stop the chat to cancel the next retry.
- **Subagents**: Follow delegated work in the chat or tap the agent count beside the collapsed work duration on mobile. A subagent shows its task, type, model, time, latest activity and, when the provider reports them, tokens. On web and Mac, you can also use **Lineage** or the right panel's **Subagents** tab. With proactive panels enabled, the tab opens automatically when a new subagent starts. After you dismiss it, it stays closed until another subagent starts or you reopen it. Stopping a parent chat also stops its delegated subagents. Subagents started internally by the provider are read-only. Message the parent chat instead.
- **Running dev servers** (web/Mac): The chat details card lists local servers started by the chat's terminals or Claude agent with their ports. Click one to open it in the browser panel, or **Stop** to end it (macOS/Linux only).
- **Customize chat details**: Right-click the chat details card to show or hide rows.

## Open a chat beside the one you are in

On web and Mac, subagents, side chats, and [chats on linked computers](./remote-access.md#read-a-linked-computers-chats) open as a tab in the right panel by default so your main chat stays visible.

![The right panel, highlighted, open beside a chat. Its + button opens a new tab: Browser, Terminal, Files, Diff, Pull request, Linked items, Device, or Side chat](./images/right-panel.webp)

- Hold `Cmd`/`Ctrl` while clicking (or middle-click) to open in the main view instead.
- The **Open subagents and side chats in** setting changes the default.
- From a right-panel tab, choose **Open in main view** to promote it.
- On mobile, they open in the inspector where available, or full screen otherwise.

## Side chats

Ask a quick side question about a chat without polluting its history. A side chat starts with the parent chat's context, folder, model, and permissions while the parent keeps working.

- **Start** (web/Mac): Send `/side <question>` or `/btw <question>`, or choose **Side chat** from the right panel's **+** menu.
- **Ask about a passage** (web/Mac): Select text in an assistant message or an HTML preview in the chat and click **Ask in side chat**. A new side chat opens with the selection quoted in its composer. Nothing is sent until you send it, and the parent chat's draft stays as it is. The action shows once the chat's worktree is set up, and needs a MeshRouter version that supports side chats.
- Side chats stay in their original project. To continue in another project, choose **Fork from this response** under a reply, then move the new chat. On web and Mac, **Context from** links back to the chat that supplied the side chat's context.
- **Find later**: Listed under **Side chats** in chat details (web/Mac) or above the composer (mobile); hidden from the main sidebar.
- **Bring results back**: Click **Add to chat** in the side chat, or `@`-mention its title in the parent composer (not readable by external OpenCode servers).
- **Lifecycle**: Closing an unused side chat deletes it. Deleting or archiving the parent chat deletes or archives its side chats.
