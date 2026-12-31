import type { PluginsPageProps } from "./pluginsSearch";

/** The first few things this computer has, on the front page. Piece "detail" builds it. */
export function YourPluginsSection(
  _props: PluginsPageProps & { readonly kind: "all" | "connectors" | "skills" },
) {
  return null;
}

/** Everything this computer has, with its switches. Piece "detail" builds it. */
export function YourPluginsPage(
  _props: PluginsPageProps & { readonly kind: "all" | "connectors" | "skills" },
) {
  return null;
}
