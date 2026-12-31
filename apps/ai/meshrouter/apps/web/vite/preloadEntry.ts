import type { HtmlTagDescriptor, Plugin } from "vite-plus";

interface BuiltChunk {
  readonly type: "chunk" | "asset";
  readonly fileName: string;
  readonly facadeModuleId?: string | null;
  readonly imports?: ReadonlyArray<string>;
  readonly viteMetadata?: { readonly importedCss?: ReadonlySet<string> };
}

/**
 * The page's first script is small and imports the app once it has run, so the browser learns of
 * the app's files only then. Naming them in the page starts those requests with the first one.
 */
export function entryPreloadTags(
  bundle: Readonly<Record<string, BuiltChunk>>,
  entry: string,
  base: string,
): HtmlTagDescriptor[] {
  const main = Object.values(bundle).find(
    (file) => file.type === "chunk" && file.facadeModuleId?.endsWith(entry),
  );
  if (!main) return [];
  const scripts = new Set<string>();
  const styles = new Set<string>();
  const visit = (fileName: string) => {
    const chunk = bundle[fileName];
    if (chunk?.type !== "chunk" || scripts.has(fileName)) return;
    scripts.add(fileName);
    for (const css of chunk.viteMetadata?.importedCss ?? []) styles.add(css);
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  visit(main.fileName);
  // `crossorigin` as on Vite's own tags: a request made another way would be made again.
  const tag = (attrs: Record<string, string>): HtmlTagDescriptor => ({
    tag: "link",
    attrs: { ...attrs, crossorigin: true },
    injectTo: "head",
  });
  return [
    ...[...styles].map((file) => tag({ rel: "preload", as: "style", href: `${base}${file}` })),
    ...[...scripts].map((file) => tag({ rel: "modulepreload", href: `${base}${file}` })),
  ];
}

/** For the app's own page only: the EPUB page is built with it and never uses the app. */
export function preloadEntryPlugin(entry: string): Plugin {
  let base = "/";
  return {
    name: "meshrouter:preload-entry",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(html, context) {
        if (context.path !== "/index.html") return [];
        // Vite has already named what the page's own script imports.
        const tags = entryPreloadTags(context.bundle ?? {}, entry, base).filter(
          (tag) => !html.includes(`"${String(tag.attrs?.href)}"`),
        );
        return tags;
      },
    },
  };
}
