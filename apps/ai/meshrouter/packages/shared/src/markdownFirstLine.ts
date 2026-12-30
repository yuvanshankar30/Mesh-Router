import { markdownLinkDestinationScanner } from "./markdownLinks.ts";

function stripMarkdownLinks(text: string): string {
  const scan = markdownLinkDestinationScanner(text);
  const brackets = /\\[!\\[\]]|!\[|[[\]]/g;
  const openers: Array<{ index: number; image: boolean; linkGeneration: number }> = [];
  const matchedOpeners = new Set<number>();
  const destinationEnds = new Map<number, number>();
  let linkGeneration = 0;
  for (let match = brackets.exec(text); match; match = brackets.exec(text)) {
    if (match[0].endsWith("[") && !match[0].startsWith("\\")) {
      const image = match[0] === "![";
      openers.push({ index: match.index, image, linkGeneration });
      continue;
    }
    if (match[0] !== "]") continue;
    const opener = openers.pop();
    if (opener === undefined) continue;
    if (!opener.image && opener.linkGeneration !== linkGeneration) continue;
    const dest = scan(match.index + 1);
    if (dest === null) continue;
    // A link deactivates all earlier link openers, even across image boundaries.
    if (!opener.image) linkGeneration += 1;
    matchedOpeners.add(opener.index);
    destinationEnds.set(match.index, dest.end);
    brackets.lastIndex = dest.end;
  }
  if (matchedOpeners.size === 0) return text;

  let out = "";
  let cursor = 0;
  let labelDepth = 0;
  for (let match = brackets.exec(text); match; match = brackets.exec(text)) {
    const index = match.index;
    const end = destinationEnds.get(index);
    if (matchedOpeners.has(index)) {
      out += text.slice(cursor, index);
      cursor = brackets.lastIndex;
      labelDepth += 1;
    } else if (end !== undefined) {
      out += text.slice(cursor, index);
      cursor = end;
      brackets.lastIndex = end;
      labelDepth -= 1;
    } else if (labelDepth > 0 && match[0].startsWith("\\")) {
      out += text.slice(cursor, index) + match[0][1];
      cursor = brackets.lastIndex;
    }
  }
  return out + text.slice(cursor);
}

/**
 * The first line of prose in a reply, as plain text: headings, tables, and fenced
 * code blocks are skipped; indented text is a fallback. List marks, code, emphasis, and links read as words.
 * Code keeps its text, and an underscore inside a word, as in snake_case, is not emphasis.
 * With `firstSentence` the line stops after its first sentence.
 */
export function markdownFirstLine(
  text: string,
  options?: { readonly firstSentence?: boolean },
): string {
  let fence: string | null = null;
  let fenceQuoteDepth = 0;
  let indented: string | undefined;
  const line =
    text
      .split(/\r\n?|\n/)
      .find((candidate) => {
        const quote = /^(?: {0,3}>[ \t]?)+/.exec(candidate)?.[0] ?? "";
        const quoteDepth = quote.replace(/[^>]/g, "").length;
        const content = candidate.slice(quote.length);
        const [, marker, rest] = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(content) ?? [];
        if (quoteDepth < fenceQuoteDepth) fence = null;
        if (fence !== null) {
          if (
            quoteDepth === fenceQuoteDepth &&
            marker?.startsWith(fence) &&
            /^[ \t]*$/.test(rest ?? "")
          ) {
            fence = null;
          }
          return false;
        }
        if (marker !== undefined && !(marker[0] === "`" && rest?.includes("`"))) {
          fence = marker;
          fenceQuoteDepth = quoteDepth;
          return false;
        }
        if (
          /^\s*$/.test(content) ||
          /^ {0,3}#{1,6}(?:[ \t]|$)/.test(content) ||
          /^[ \t]*\|/.test(candidate)
        )
          return false;
        if (!/^(?: {4}| {0,3}\t)/.test(content)) return true;
        indented ??= candidate;
        return false;
      })
      ?.trim() ??
    indented?.trim() ??
    "";
  const code: string[] = [];
  const stripped = line
    .replace(/^(?:>\s*)+/, "")
    .replace(/^([-*]|\d+\.)\s+/, "")
    .replace(/(`+)(.+?)\1(?!`)/g, (_, _ticks, inner: string) => `\0${code.push(inner) - 1}\0`);
  const plain = stripMarkdownLinks(stripped)
    .replace(/(?<![\p{L}\p{M}\p{N}_/])(__|_)(\S(?:.*?\S)?)\1(?![\p{L}\p{M}\p{N}_/])/gu, "$2")
    // A glob star is not an emphasis delimiter: none opens beside a path separator or as `*.ext`,
    // and none closes after a separator, so `src/**/*.ts` and `*.ts,*.tsx` stay as written.
    .replace(
      /(?<![/\\*])(?!\*\.[\p{L}\p{N}_{*])(\*{1,3})(?![*/])(\S(?:.*?\S)??)(?<![/\\*])\1(?!\*)/gu,
      "$2",
    );
  // CJK sentences end in full-width marks with no space after them, before any closing quote.
  // Code is still a placeholder here, so its punctuation never ends the sentence.
  const end = options?.firstSentence
    ? /(?<!(?:^|\s)["'“‘])[.!?]["'”’]?(?=\s|$)|[。！？]["'”’）」』]?/.exec(plain)
    : null;
  const sentence = end === null ? plain : plain.slice(0, end.index + end[0].length);
  return sentence.replace(/\0(\d+)\0/g, (match, index: string) => code[Number(index)] ?? match);
}
