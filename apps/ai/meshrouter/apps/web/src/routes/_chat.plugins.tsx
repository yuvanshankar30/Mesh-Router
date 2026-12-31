import { createFileRoute } from "@tanstack/react-router";

import { PluginsPage } from "../components/plugins/PluginsPage";
import { readPluginsSearch } from "../components/plugins/pluginsSearch";

export const Route = createFileRoute("/_chat/plugins")({
  validateSearch: readPluginsSearch,
  component: PluginsPage,
});
