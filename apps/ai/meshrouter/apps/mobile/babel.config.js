const { loadHostingSettings } = require("../../scripts/lib/hosting-settings.ts");
const { precomputeMessages, lowerTaggedTemplates } = require("@generaltranslation/compiler/babel");

module.exports = function (api) {
  api.cache(true);
  // Metro bundles the same shared link helpers as Vite. Use the checked site in both.
  const origin = loadHostingSettings()?.origin ?? process.env.MESHROUTER_GATE_URL;
  const hostedSite = ({ types }) => ({
    visitor: {
      ReferencedIdentifier(path) {
        if (origin && path.node.name === "__MESHROUTER_SITE__")
          path.replaceWith(types.stringLiteral(origin));
      },
    },
  });
  return {
    // GT's plugins run before the preset's compiler. The first hashes each message at build time,
    // which Hermes is slow to do on a phone. The second turns tagged templates into calls: React
    // Compiler skips a component that holds a tagged template with a value in it.
    plugins: [hostedSite, precomputeMessages, lowerTaggedTemplates],
    presets: [["babel-preset-expo", { unstable_transformImportMeta: true }]],
  };
};
