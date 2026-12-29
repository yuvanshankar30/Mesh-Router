import { createFileRoute } from "@tanstack/react-router";

import { SettingsPage } from "../components/settings/SettingsPage";

// Matches /settings and the old page of each topic below it. A second route for those would also
// match /settings, and win over it.
export const Route = createFileRoute("/_chat/settings/$")({
  component: SettingsPage,
});
