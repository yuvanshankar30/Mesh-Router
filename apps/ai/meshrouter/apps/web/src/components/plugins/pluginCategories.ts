import type { PluginCategory } from "@t3tools/contracts/plugins";
import { msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

const CATEGORY_NAMES: Readonly<Record<string, string>> = {
  automation: msg("Automation"),
  communication: msg("Communication"),
  database: msg("Databases"),
  deployment: msg("Deployment"),
  design: msg("Design"),
  development: msg("Development"),
  learning: msg("Learning"),
  location: msg("Places and maps"),
  math: msg("Math"),
  migration: msg("Migration"),
  monitoring: msg("Monitoring"),
  productivity: msg("Productivity"),
  security: msg("Security"),
  testing: msg("Testing"),
};

/** A category's name in the app's language, or the publisher's own word for one we don't know. */
export function pluginCategoryName(
  { id, name }: Pick<PluginCategory, "id" | "name">,
  resolve: MessageResolver,
): string {
  return Object.hasOwn(CATEGORY_NAMES, id) ? resolve(CATEGORY_NAMES[id]!) : name;
}
