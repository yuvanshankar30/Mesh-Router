# Home Screen widgets

> Home Screen widgets are in preview. Start the MeshRouter server with `T3CODE_FEATURE_FLAGS=home_widgets` to give agents the widget tools. Placing a widget also needs the iPhone app built from this source and signed with a paid Apple developer account: an install signed with a free Apple ID has no widgets.

Ask any agent to make a widget for your phone, such as "a widget with my open PRs and which ones fail CI" or "a scoreboard for tonight's game". The agent gathers the data and lays it out as text, gauges and checklists. You then place it on your iPhone Home Screen with the MeshRouter app.

## Add a widget

1. In a thread, describe the widget you want. The agent saves it to that environment.
2. On your phone, open that thread in MeshRouter. The widget shows up as a card in the conversation.
3. Tap **Add to Home Screen**. iOS doesn't let apps place widgets, so follow the steps the app shows: add the **Custom Widget** from MeshRouter, then edit it and pick your widget by title.

The website and Mac app show the card, but only the iPhone app can place it.

Tapping a widget opens the thread that made it.

## Buttons, checklists, and counters

Ask for interactive pieces and the agent adds them:

- **Buttons** open a web page, send a message to the thread that made the widget (handy for "Refresh"), or run one of your scheduled tasks. A button that messages an agent or runs a task opens MeshRouter to do it.
- **Checklists** you can tick off and **counters** with − and + change right on your Home Screen, without opening the app. MeshRouter sends the changes to your machine the next time it syncs, so the agent sees them too.

If the agent rewrites a widget before your taps reach it, your taps still apply to any item or counter that keeps its name and its place in the widget. Taps on ones the agent removed, renamed or moved are skipped.

## Keep it up to date

A widget shows what the agent last wrote. To refresh it on a schedule, ask for that too, for example "update this widget every morning at 8": the agent sets up a [scheduled task](./project-settings.md) that rewrites it. Your phone picks up changes when the MeshRouter app syncs with that environment.

## Remove a widget

Remove it from your Home Screen as usual. To delete it everywhere, ask an agent to delete it.
