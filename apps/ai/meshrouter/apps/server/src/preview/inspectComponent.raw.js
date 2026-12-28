// Runs in the page's own world, the only one where frameworks leave their notes on elements.
// Everything it returns is the page's word: the caller checks and marks it.
// oxlint-disable-next-line no-unused-vars -- Chrome evaluates this function in the page.
function inspectComponent() {
  const nameOf = (type) => {
    if (typeof type === "function") return type.displayName || type.name || null;
    if (typeof type !== "object" || type === null) return null;
    return type.displayName || nameOf(type.render) || nameOf(type.type);
  };
  // React 19 keeps a stack instead of a file name, with line numbers of the built code.
  const fileInStack = (stack) => {
    for (const line of String(stack ?? "").split("\n")) {
      const url = /(https?:\/\/[^\s()]+?)(?::\d+){1,2}\)?$/.exec(line)?.[1];
      if (url && !/node_modules|react-dom|react-server|jsx-(dev-)?runtime|\.vite\/deps/.test(url))
        return new URL(url).pathname;
    }
    return null;
  };
  for (let element = this, depth = 0; element && depth < 40; depth += 1) {
    const key = Object.keys(element).find((name) =>
      /^__react(Fiber|InternalInstance)\$/.test(name),
    );
    if (key) {
      let component = null;
      let source = null;
      for (let fiber = element[key], steps = 0; fiber && steps < 60; steps += 1) {
        source ??= fiber._debugSource
          ? { file: fiber._debugSource.fileName, line: fiber._debugSource.lineNumber }
          : null;
        const file = source ? null : fileInStack(fiber._debugStack?.stack);
        if (file) source = { file, line: null };
        component ??= nameOf(fiber.type);
        if (component && source) break;
        fiber = fiber.return;
      }
      return { component, file: source?.file ?? null, line: source?.line ?? null };
    }
    const vue = element.__vueParentComponent?.type;
    if (vue)
      return { component: vue.name || vue.__name || null, file: vue.__file ?? null, line: null };
    const svelte = element.__svelte_meta?.loc;
    if (svelte) return { component: null, file: svelte.file ?? null, line: svelte.line ?? null };
    // A form's field of that name would stand in front of the form's own.
    element = Reflect.get(Node.prototype, "parentElement", element);
  }
  return null;
}
