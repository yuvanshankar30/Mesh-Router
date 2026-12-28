const fs = require("node:fs");
const path = require("node:path");
const { withXcodeProject } = require("expo/config-plugins");

const TARGETS = ["ExpoWidgetsTarget", "expo-sharing-extension", "MeshRouterKeyboard"];
const FILE = "PrivacyInfo.xcprivacy";
const PHASE = "Copy Privacy Manifest";

// Every extension reaches the app group's user defaults. Each bundle declares that for itself.
const MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>NSPrivacyTracking</key>
  <false/>
  <key>NSPrivacyAccessedAPITypes</key>
  <array>
    <dict>
      <key>NSPrivacyAccessedAPIType</key>
      <string>NSPrivacyAccessedAPICategoryUserDefaults</string>
      <key>NSPrivacyAccessedAPITypeReasons</key>
      <array>
        <string>CA92.1</string>
        <string>1C8F.1</string>
      </array>
    </dict>
  </array>
</dict>
</plist>
`;

/**
 * Puts a privacy manifest into each iOS extension. List it before the plugins that create those
 * targets: mods run in reverse order. A build without extensions is left alone.
 */
module.exports = function withExtensionPrivacyManifests(config) {
  return withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    for (const name of TARGETS) {
      // The xcode library keeps some names in quotes.
      const uuid = project.findTargetKey(name) ?? project.findTargetKey(`"${name}"`);
      if (!uuid) continue;
      const target = project.pbxNativeTargetSection()[uuid];
      if (target.buildPhases.some((phase) => phase.comment === PHASE)) continue;

      const folder = path.join(modConfig.modRequest.platformProjectRoot, name);
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, FILE), MANIFEST);
      // A script, as for the widget's assets: xcodebuild skips Resources phases on widget targets.
      const source = `$(SRCROOT)/${name}/${FILE}`;
      const built = `$(TARGET_BUILD_DIR)/$(UNLOCALIZED_RESOURCES_FOLDER_PATH)/${FILE}`;
      project.addBuildPhase([], "PBXShellScriptBuildPhase", PHASE, uuid, {
        shellPath: "/bin/sh",
        shellScript: 'cp "$SCRIPT_INPUT_FILE_0" "$SCRIPT_OUTPUT_FILE_0"',
        inputPaths: [`"${source}"`],
        outputPaths: [`"${built}"`],
      });
    }
    return modConfig;
  });
};
