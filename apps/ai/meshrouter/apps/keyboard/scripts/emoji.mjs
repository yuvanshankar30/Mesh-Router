// Writes Sources/EmojiList.swift from the emojibase-data that is already installed. No download.
// Run from anywhere: node apps/keyboard/scripts/emoji.mjs
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const version = "18.0.0";
const require = createRequire(
  new URL("../../../packages/client-runtime/package.json", import.meta.url),
);
const installed = require("emojibase-data/package.json").version;
if (installed !== version)
  throw new Error(`emojibase-data ${version} expected, found ${installed}`);
const data = require("emojibase-data/en/data.json");

// The groups of the signs under the grid, in their order, by emojibase's numbers.
// 2 is "component" (skin tones and hair on their own), and letters of flags have no group.
const signs = [[0, 1], [3], [4], [6], [5], [7], [8], [9]];
const emoji = data.filter((entry) => signs.some((groups) => groups.includes(entry.group)));
emoji.sort((a, b) => a.order - b.order);

/** Twenty to a line, so a change to the data reads as a change. */
const lines = (items, size) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size).join(" "),
  ).join("\n");
const literal = (text) => `"""\n${text.replace(/^/gm, "        ")}\n        """`;

const groups = signs.map((groups) =>
  emoji.filter((entry) => groups.includes(entry.group)).map((entry) => entry.emoji),
);
// The plain one, then its five single tones. Pairs with two different tones are left out.
const tones = emoji
  .filter((entry) => entry.skins)
  .map((entry) => {
    const own = entry.skins.filter((skin) => typeof skin.tone === "number");
    own.sort((a, b) => a.tone - b.tone);
    if (own.length !== 5) throw new Error(`${entry.label}: ${own.length} skin tones`);
    return [entry.emoji, ...own.map((skin) => skin.emoji)].join(" ");
  });
const newer = emoji.filter((entry) => entry.version >= 16).map((entry) => entry.emoji);

const swift = `// Made by scripts/emoji.mjs from emojibase-data ${version} (MIT, (c) 2017-2019 Miles Johnson). Do not edit.
// ${emoji.length} emoji without skin tones, ${tones.length} of them with tones.

nonisolated enum EmojiList {
    /// A string for each sign under the grid but the first (recent): smileys and people, animals, food,
    /// activity, travel, objects, symbols, flags. Emoji apart by a space or a new line.
    static let groups: [String] = [
${groups.map((group) => `        ${literal(lines(group, 20))},`).join("\n")}
    ]

    /// Emoji with skin tones: a line each, the plain one and then light to dark.
    static let tones = ${literal(tones.join("\n")).replace(/^ {4}/gm, "")}

    /// Of emoji 16 and newer, which a phone's font may not draw as one sign yet.
    static let newer = ${literal(lines(newer, 20)).replace(/^ {4}/gm, "")}
}
`;
writeFileSync(new URL("../Sources/EmojiList.swift", import.meta.url), swift);
console.log(
  `EmojiList.swift: ${emoji.length} emoji, ${tones.length} with tones, ${newer.length} newer`,
);
