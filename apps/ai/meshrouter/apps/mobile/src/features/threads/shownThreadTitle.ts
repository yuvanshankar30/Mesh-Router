import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

/**
 * A chat's title as people see it. The stored title of a chat without one stays "New thread": the
 * server compares it to know that the chat still needs a title. This phone may have stored it in its
 * own language.
 */
export function shownThreadTitle(title: string, resolve: MessageResolver): string {
  return title === "New thread" || title === resolve(msg("New thread"))
    ? resolve(msg("New chat"))
    : title;
}
