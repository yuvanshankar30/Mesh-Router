import type { PluginCategory } from "@meshrouter/contracts/plugins";
import { msg } from "gt-react";
import {
  ActivityIcon,
  ArrowRightLeftIcon,
  CodeIcon,
  DatabaseIcon,
  FlaskConicalIcon,
  GraduationCapIcon,
  ListTodoIcon,
  type LucideIcon,
  MapPinIcon,
  MessageSquareIcon,
  PaletteIcon,
  RocketIcon,
  ShieldIcon,
  SigmaIcon,
  TagIcon,
  WorkflowIcon,
} from "lucide-react";

import type { MessageResolver } from "../../i18n/messages";

const CATEGORIES: Readonly<Record<string, { readonly name: string; readonly icon: LucideIcon }>> = {
  automation: { name: msg("Automation"), icon: WorkflowIcon },
  communication: { name: msg("Communication"), icon: MessageSquareIcon },
  database: { name: msg("Databases"), icon: DatabaseIcon },
  deployment: { name: msg("Deployment"), icon: RocketIcon },
  design: { name: msg("Design"), icon: PaletteIcon },
  development: { name: msg("Development"), icon: CodeIcon },
  learning: { name: msg("Learning"), icon: GraduationCapIcon },
  location: { name: msg("Places and maps"), icon: MapPinIcon },
  math: { name: msg("Math"), icon: SigmaIcon },
  migration: { name: msg("Migration"), icon: ArrowRightLeftIcon },
  monitoring: { name: msg("Monitoring"), icon: ActivityIcon },
  productivity: { name: msg("Productivity"), icon: ListTodoIcon },
  security: { name: msg("Security"), icon: ShieldIcon },
  testing: { name: msg("Testing"), icon: FlaskConicalIcon },
};

/** A category's name in the app's language, or the publisher's own word for one we don't know. */
export function pluginCategoryName(
  { id, name }: Pick<PluginCategory, "id" | "name">,
  resolve: MessageResolver,
): string {
  return Object.hasOwn(CATEGORIES, id) ? resolve(CATEGORIES[id]!.name) : name;
}

/** The mark beside a category's name; a plain tag for one we don't know. */
export function pluginCategoryIcon(id: string): LucideIcon {
  return Object.hasOwn(CATEGORIES, id) ? CATEGORIES[id]!.icon : TagIcon;
}
