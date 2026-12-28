// Runs in an isolated world, so page script can neither see it nor change what it reads.
// oxlint-disable-next-line no-unused-vars -- Chrome evaluates this function in the page.
function inspectPage(input) {
  // Viewers name their anchors with random ids, so one map serves them all, and a viewer whose
  // connection dropped finds its own again.
  if (!(globalThis.meshRouterInspect instanceof Map)) globalThis.meshRouterInspect = new Map();
  const anchors = globalThis.meshRouterInspect;
  const MAX_ANCHORS = 5000;
  const setAnchor = (id, element) => {
    anchors.set(id, new WeakRef(element));
    if (anchors.size > MAX_ANCHORS) anchors.delete(anchors.keys().next().value);
  };

  // A form's fields and a document's named elements stand in front of its own properties, so every
  // node is read through the prototype of its kind.
  const PROTOTYPES = { 1: HTMLElement.prototype, 9: Document.prototype, 11: ShadowRoot.prototype };
  const kindOf = (node) => Reflect.get(Node.prototype, "nodeType", node);
  const read = (node, name) => Reflect.get(PROTOTYPES[kindOf(node)], name, node);
  const call = (node, name, ...values) => read(node, name).apply(node, values);
  const viewOf = (element) => read(read(element, "ownerDocument"), "defaultView");
  const hostOf = (element) => {
    const root = call(element, "getRootNode");
    return kindOf(root) === 11 ? read(root, "host") : null;
  };

  const looks = new Map();
  const lookOf = (element) => {
    let look = looks.get(element);
    if (!look) {
      const style = viewOf(element).getComputedStyle(element);
      const box = call(element, "getBoundingClientRect");
      // An open dialog or popover is drawn over the page, free of everything around it.
      const free = call(element, "matches", ":modal, :popover-open, :fullscreen");
      const parent = free
        ? null
        : (read(element, "assignedSlot") ?? read(element, "parentElement") ?? hostOf(element));
      looks.set(element, (look = { style, box, parent }));
    }
    return look;
  };

  // What holds an absolute box is its nearest positioned parent, and a fixed one's is the page,
  // unless a parent is moved or filtered as one piece.
  const ONE_PIECE = "transform translate scale rotate perspective filter backdropFilter".split(" ");
  const holds = (style, position) =>
    /static|relative|sticky/.test(position) ||
    (position === "absolute" && style.position !== "static") ||
    ONE_PIECE.some((name) => style[name] !== "none");

  const isHtml = (element) => read(element, "namespaceURI") === "http://www.w3.org/1999/xhtml";
  // What an element shows inside its border is drawn at the element's own scale.
  const insetOf = (element) => {
    const { box } = lookOf(element);
    const html = isHtml(element);
    const scaleX = (html && box.width / read(element, "offsetWidth")) || 1;
    const scaleY = (html && box.height / read(element, "offsetHeight")) || 1;
    return {
      left: box.left + read(element, "clientLeft") * scaleX,
      top: box.top + read(element, "clientTop") * scaleY,
      scaleX,
      scaleY,
    };
  };

  // The part of its own document that a box can show in, after every pane around it.
  const clipInDocument = (element) => {
    const view = viewOf(element);
    const documentElement = read(view.document, "documentElement");
    const body = read(view.document, "body");
    const clip = { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight };
    let { style, parent } = lookOf(element);
    let { position } = style;
    for (; parent && parent !== documentElement; parent = lookOf(parent).parent) {
      ({ style } = lookOf(parent));
      if (!holds(style, position)) continue;
      position = style.position;
      // The page itself scrolls for a body whose root does not.
      if (parent === body && lookOf(documentElement).style.overflow === "visible") continue;
      // These have no box of their own to cut with.
      if (/^(inline|contents|table-(row|header|footer|column).*)$/.test(style.display)) continue;
      if (!isHtml(parent) && read(parent, "clientWidth") === 0) continue;
      const { left, top, scaleX, scaleY } = insetOf(parent);
      if (style.overflowX !== "visible") {
        clip.left = Math.max(clip.left, left);
        clip.right = Math.min(clip.right, left + read(parent, "clientWidth") * scaleX);
      }
      if (style.overflowY !== "visible") {
        clip.top = Math.max(clip.top, top);
        clip.bottom = Math.min(clip.bottom, top + read(parent, "clientHeight") * scaleY);
      }
    }
    return clip;
  };

  // The same-origin frames around an element, innermost first. Another origin's is out of reach.
  const framesAround = (element) => {
    const frames = [];
    try {
      for (let view = viewOf(element); view !== window; view = viewOf(frames.at(-1)))
        frames.push(view.frameElement);
    } catch {
      return null;
    }
    return frames;
  };
  const outOf = (frame, { left, top, right, bottom }) => {
    const inset = insetOf(frame);
    return {
      left: inset.left + left * inset.scaleX,
      top: inset.top + top * inset.scaleY,
      right: inset.left + right * inset.scaleX,
      bottom: inset.top + bottom * inset.scaleY,
    };
  };
  const toRect = ({ left, top, right, bottom }) => ({
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  });
  const boxOf = (element) => {
    const frames = framesAround(element);
    return frames && toRect(frames.reduce((box, frame) => outOf(frame, box), lookOf(element).box));
  };
  // `clip` is where on the page the element can show at all, so a mark can go where it goes.
  const placeOf = (element) => {
    const frames = framesAround(element);
    if (!frames) return null;
    const clip = frames.reduce((inner, frame) => {
      const cut = outOf(frame, inner);
      const around = clipInDocument(frame);
      return {
        left: Math.max(cut.left, around.left),
        top: Math.max(cut.top, around.top),
        right: Math.min(cut.right, around.right),
        bottom: Math.min(cut.bottom, around.bottom),
      };
    }, clipInDocument(element));
    return { ...boxOf(element), clip: toRect(clip) };
  };

  const frameDocument = (element) => {
    if (!/^I?FRAME$/.test(read(element, "tagName"))) return null;
    try {
      return element.contentDocument;
    } catch {
      return null;
    }
  };

  const elementAt = (x, y) => {
    let root = document;
    let found = null;
    for (;;) {
      const next = call(root, "elementFromPoint", x, y);
      if (!next || next === found) return found;
      found = next;
      const inner = frameDocument(next);
      if (inner) {
        const inset = insetOf(next);
        x = (x - inset.left) / inset.scaleX;
        y = (y - inset.top) / inset.scaleY;
        root = inner;
      } else if (read(next, "shadowRoot")) root = read(next, "shadowRoot");
      else return found;
    }
  };

  const selectorInRoot = (element, root) => {
    const only = (selector) => {
      try {
        return call(root, "querySelectorAll", selector).length === 1;
      } catch {
        return false;
      }
    };
    const ownSelector = (node) => {
      const id = CSS.escape(read(node, "id"));
      if (id && only(`#${id}`)) return `#${id}`;
      for (const name of ["data-testid", "data-test", "data-cy"]) {
        const value = call(node, "getAttribute", name);
        if (!value) continue;
        const selector = `[${name}="${CSS.escape(value)}"]`;
        if (only(selector)) return selector;
      }
      return null;
    };
    let path = "";
    for (let node = element; node; node = read(node, "parentElement")) {
      const own = ownSelector(node);
      if (own) return path ? `${own} > ${path}` : own;
      const name = read(node, "localName");
      const tag = CSS.escape(name);
      const parent = read(node, "parentElement");
      const twins = parent
        ? [...read(parent, "children")].filter((child) => read(child, "localName") === name)
        : [node];
      const step = twins.length > 1 ? `${tag}:nth-of-type(${twins.indexOf(node) + 1})` : tag;
      path = path ? `${step} > ${path}` : step;
      if (only(path)) return path;
    }
    return path;
  };

  // " >> " steps into a frame or a shadow root, which no plain CSS selector can cross.
  const selectorOf = (element) => {
    const steps = [];
    for (let node = element; node;) {
      steps.unshift(selectorInRoot(node, call(node, "getRootNode")));
      node = hostOf(node) ?? viewOf(node).frameElement;
    }
    return steps.join(" >> ");
  };

  const clippedAway = ({ position, clip, clipPath }) => {
    const [top, right, bottom, left] = clip.replace("rect(", "").split(",").map(parseFloat);
    const cut = /absolute|fixed/.test(position) && (bottom - top <= 1 || right - left <= 1);
    return cut || /^(inset\((5\d|[6-9]\d|\d{3})[\d.]*%|circle\(0)/.test(clipPath);
  };

  // Whether any of a text's box is left once everything around it has cut it to size. What a pane
  // or the page can scroll to counts as seen.
  const textIsSeen = (text) => {
    const range = text.ownerDocument.createRange();
    range.selectNodeContents(text);
    let { left, top, right, bottom } = range.getBoundingClientRect();
    const gone = () => right - left <= 1 || bottom - top <= 1;
    if (gone()) return false;
    let position = "static";
    const documentElement = read(text.ownerDocument, "documentElement");
    const body = read(text.ownerDocument, "body");
    for (let element = text.parentElement; element; element = lookOf(element).parent) {
      const { style, box } = lookOf(element);
      if (clippedAway(style)) return false;
      if (element === documentElement || element === body) break;
      if (!holds(style, position)) continue;
      position = style.position;
      if (/^(inline|contents)$/.test(style.display)) continue;
      if (/auto|scroll/.test(style.overflow)) {
        if (right + read(element, "scrollLeft") <= box.left && style.direction !== "rtl")
          return false;
        if (bottom + read(element, "scrollTop") <= box.top) return false;
        ({ left, top, right, bottom } = box);
      } else {
        if (style.overflowX !== "visible") {
          left = Math.max(left, box.left);
          right = Math.min(right, box.right);
        }
        if (style.overflowY !== "visible") {
          top = Math.max(top, box.top);
          bottom = Math.min(bottom, box.bottom);
        }
      }
      if (gone()) return false;
    }
    const view = read(text.ownerDocument, "defaultView");
    const start =
      lookOf(documentElement).style.direction === "rtl"
        ? documentElement.clientWidth - documentElement.scrollWidth
        : 0;
    return right + view.scrollX > start && bottom + view.scrollY > 0;
  };

  const HTML_NODES = 1500;
  // Copied into an empty document, where custom elements stay inert and nothing loads.
  const htmlOf = (element) => {
    const copy = read(document, "implementation").createHTMLDocument("").importNode(element, true);
    const originals = call(element, "querySelectorAll", "*");
    const copies = call(copy, "querySelectorAll", "*");
    const walk = (root, kind) => call(read(root, "ownerDocument"), "createTreeWalker", root, kind);
    const texts = walk(element, NodeFilter.SHOW_TEXT);
    const textCopies = walk(copy, NodeFilter.SHOW_TEXT);
    const unseen = [];
    for (let read = 0; read < HTML_NODES && texts.nextNode() && textCopies.nextNode(); read += 1) {
      const text = texts.currentNode;
      // A closed list and a text field draw their words themselves.
      if (
        text.data.trim() &&
        !call(text.parentElement, "closest", "select, textarea") &&
        !textIsSeen(text)
      )
        unseen.push(textCopies.currentNode);
    }
    let hidden = 0;
    for (let index = 0; index < copies.length; index += 1) {
      const node = copies[index];
      const original = originals[index];
      if (index >= HTML_NODES || call(node, "matches", "script, style, noscript, template"))
        call(node, "remove");
      else if (
        // A closed list draws none of its options, and they are no secret.
        !call(call(original, "closest", "select") ?? original, "checkVisibility", {
          opacityProperty: true,
          visibilityProperty: true,
        })
      ) {
        // Text nobody can see on the page is a place to hide words meant for the agent.
        if (call(copy, "contains", node)) hidden += 1;
        call(node, "remove");
      }
    }
    for (const text of unseen) {
      if (call(copy, "contains", text)) hidden += 1;
      text.remove();
    }
    const comments = walk(copy, NodeFilter.SHOW_COMMENT);
    const found = [];
    while (comments.nextNode()) found.push(comments.currentNode);
    for (const comment of found) comment.remove();
    for (const node of [copy, ...call(copy, "querySelectorAll", "*")]) {
      if (read(node, "localName") === "input" && /^(password|hidden)$/i.test(node.type))
        node.removeAttribute("value");
      call(node, "removeAttribute", "nonce");
      for (const attribute of read(node, "attributes")) {
        if (attribute.value.length > 300) attribute.value = `${attribute.value.slice(0, 300)}…`;
      }
    }
    return {
      html: read(copy, "outerHTML").slice(0, 4000),
      text: read(copy, "textContent").trim().slice(0, 600),
      hidden,
    };
  };

  const STYLES = [
    "display",
    "position",
    "color",
    "background-color",
    "font-family",
    "font-size",
    "font-weight",
    "line-height",
    "margin",
    "padding",
    "gap",
    "border",
    "border-radius",
  ];

  // A scrolling pane stays put while its rows move, so a mark in a gap between rows hangs on one.
  const scrolledPartOf = (element, x, y) => {
    const page = read(element, "ownerDocument");
    const scrolls =
      read(element, "scrollHeight") > read(element, "clientHeight") ||
      read(element, "scrollWidth") > read(element, "clientWidth");
    if (!scrolls || element === read(page, "documentElement") || element === read(page, "body"))
      return element;
    let nearest = element;
    let distance = Infinity;
    for (const child of read(element, "children")) {
      const box = boxOf(child);
      if (box.width === 0 && box.height === 0) continue;
      const away = Math.hypot(
        Math.max(box.x - x, 0, x - box.x - box.width),
        Math.max(box.y - y, 0, y - box.y - box.height),
      );
      if (away < distance) [nearest, distance] = [child, away];
    }
    return nearest;
  };

  const label = (element) => ({
    tag: read(element, "localName"),
    id: read(element, "id"),
    classes: [...read(element, "classList")].slice(0, 4).join(" "),
    box: placeOf(element),
  });

  // Changes when another document loads or the page moves to another path.
  const documentId = `${performance.timeOrigin} ${location.origin}${location.pathname}`;
  const title = read(document, "title");

  if (input.what === "page") {
    const boxes = {};
    for (const id of input.anchors) {
      if (!anchors.has(id)) continue;
      const element = anchors.get(id).deref();
      boxes[id] = element && read(element, "isConnected") ? placeOf(element) : null;
    }
    return {
      document: documentId,
      url: location.href,
      title,
      width: innerWidth,
      height: innerHeight,
      boxes,
    };
  }

  const element = elementAt(input.x, input.y);
  if (!element) return null;
  if (input.what === "hover") return label(element);
  if (input.what === "anchor") {
    const anchor = scrolledPartOf(element, input.x, input.y);
    setAnchor(input.anchor, anchor);
    // Nobody can tell when another site's frame scrolls its own page.
    const closed = /^I?FRAME$/.test(read(anchor, "tagName")) && !frameDocument(anchor);
    return { document: documentId, box: placeOf(anchor), closed };
  }
  setAnchor(input.anchor, element);
  const computed = viewOf(element).getComputedStyle(element);
  return {
    ...label(element),
    ...htmlOf(element),
    document: documentId,
    selector: selectorOf(element),
    url: location.href,
    title,
    styles: Object.fromEntries(STYLES.map((name) => [name, computed.getPropertyValue(name)])),
  };
}
