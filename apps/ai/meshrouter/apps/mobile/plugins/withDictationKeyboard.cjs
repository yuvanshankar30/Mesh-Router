const fs = require("node:fs");
const path = require("node:path");
const { withEntitlementsPlist, withXcodeProject } = require("expo/config-plugins");
const {
  ENGINE_DIR,
  swiftFilesIn,
  findTarget,
  groupNamed,
  addSwiftFiles,
} = require("./lib/swiftFiles.cjs");

const KEYBOARD_DIR = path.join(__dirname, "../../keyboard");
// From the generated `ios` folder.
const KEYBOARD_PATH = "../../keyboard";
const APP_GROUPS = "com.apple.security.application-groups";
const KEYCHAIN_GROUPS = "keychain-access-groups";
// The word list that corrections, suggestions and swiping work from.
const WORDS = "Resources/Typing/English.bin";
const WORDS_PHASE = "Copy Word Data";
const quoted = (text) => `"${text}"`;

function addKeyboardTarget(project, name, bundleIdentifier) {
  const { objects } = project.hash.project;
  // xcode writes dependencies only into sections that exist.
  objects.PBXTargetDependency ??= {};
  objects.PBXContainerItemProxy ??= {};

  const target = project.addTarget(name, "app_extension", name, bundleIdentifier);
  project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", target.uuid);
  project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
  project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);

  // `addTarget` puts the product into the first "Copy Files" phase of the project, which can be
  // another plugin's. Move it into the phase it just made for the app.
  const phases = project.getFirstTarget().firstTarget.buildPhases;
  const embed = phases.findLast((phase) => objects.PBXCopyFilesBuildPhase[phase.value]);
  const buildFiles = project.pbxBuildFileSection();
  const product = Object.keys(buildFiles).find(
    (key) => buildFiles[key].fileRef === target.pbxNativeTarget.productReference,
  );
  for (const phase of Object.values(objects.PBXCopyFilesBuildPhase)) {
    if (phase.files) phase.files = phase.files.filter((file) => file.value !== product);
  }
  const phase = objects.PBXCopyFilesBuildPhase[embed.value];
  phase.files.push({ value: product, comment: `${name}.appex in Embed Keyboard` });
  phase.name = quoted("Embed Keyboard");
  embed.comment = objects.PBXCopyFilesBuildPhase[`${embed.value}_comment`] = "Embed Keyboard";
}

/** A script, as for the privacy manifests. Without the list the keyboard would type but never suggest a word. */
function addWordData(project, target) {
  const file = path.join(KEYBOARD_DIR, WORDS);
  if (!fs.existsSync(file)) throw new Error(`The keyboard's word list is missing: ${file}`);
  const phases = project.pbxNativeTargetSection()[target].buildPhases;
  if (phases.some((phase) => phase.comment === WORDS_PHASE)) return;
  const built = `$(TARGET_BUILD_DIR)/$(UNLOCALIZED_RESOURCES_FOLDER_PATH)/${path.basename(WORDS)}`;
  project.addBuildPhase([], "PBXShellScriptBuildPhase", WORDS_PHASE, target, {
    shellPath: "/bin/sh",
    shellScript: 'cp "$SCRIPT_INPUT_FILE_0" "$SCRIPT_OUTPUT_FILE_0"',
    inputPaths: [quoted(`$(SRCROOT)/${KEYBOARD_PATH}/${WORDS}`)],
    outputPaths: [quoted(built)],
  });
}

/** Builds the keyboard in `apps/keyboard` with the iPhone app and puts it inside. */
module.exports = function withDictationKeyboard(config, options) {
  const { target: name, principalClass, bundleIdentifier, appGroup } = options;

  config = withEntitlementsPlist(config, (modConfig) => {
    const entitlements = modConfig.modResults;
    entitlements[APP_GROUPS] = [...new Set([...(entitlements[APP_GROUPS] ?? []), appGroup])];
    // The Engine uses the plain app group id as its Keychain group, which iOS allows only when
    // the app group is also a Keychain access group. Existing groups keep their place, so the
    // app's own stays first.
    entitlements[KEYCHAIN_GROUPS] = [
      ...new Set([...(entitlements[KEYCHAIN_GROUPS] ?? []), `$(AppIdentifierPrefix)${appGroup}`]),
    ];
    return modConfig;
  });

  return withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    if (!findTarget(project, name)) addKeyboardTarget(project, name, bundleIdentifier);
    const target = findTarget(project, name);

    // Also on a later run, for Swift files added since.
    const projectRoot = modConfig.modRequest.platformProjectRoot;
    for (const [group, dir] of [
      [name, path.join(KEYBOARD_DIR, "Sources")],
      ["DictationEngine", ENGINE_DIR],
    ]) {
      addSwiftFiles(project, {
        target,
        group: groupNamed(project, group),
        files: swiftFilesIn(dir),
        projectRoot,
      });
    }

    addWordData(project, target);

    const configurations = project.pbxXCBuildConfigurationSection();
    const listKey = project.pbxNativeTargetSection()[target].buildConfigurationList;
    for (const { value } of project.pbxXCConfigurationList()[listKey].buildConfigurations) {
      const one = configurations[value];
      const debug = one.name === "Debug";
      delete one.buildSettings.GCC_PREPROCESSOR_DEFINITIONS;
      Object.assign(one.buildSettings, {
        // Read by the entitlements file and Info.plist in `apps/keyboard`.
        APP_GROUP_IDENTIFIER: quoted(appGroup),
        KEYBOARD_CLASS: quoted(principalClass),
        APPLICATION_EXTENSION_API_ONLY: "YES",
        CODE_SIGN_ENTITLEMENTS: quoted(`${KEYBOARD_PATH}/MeshRouterKeyboard.entitlements`),
        CODE_SIGN_STYLE: "Automatic",
        // Both must match the iPhone app's.
        CURRENT_PROJECT_VERSION: quoted(modConfig.ios.buildNumber ?? "1"),
        MARKETING_VERSION: quoted(modConfig.ios.version ?? modConfig.version),
        GENERATE_INFOPLIST_FILE: "NO",
        INFOPLIST_FILE: quoted(`${KEYBOARD_PATH}/Info.plist`),
        IPHONEOS_DEPLOYMENT_TARGET: "18.0",
        SDKROOT: "iphoneos",
        SUPPORTED_PLATFORMS: quoted("iphoneos iphonesimulator"),
        SWIFT_DEFAULT_ACTOR_ISOLATION: "MainActor",
        SWIFT_VERSION: "6.0",
        ...(debug
          ? {
              SWIFT_ACTIVE_COMPILATION_CONDITIONS: "DEBUG",
              SWIFT_OPTIMIZATION_LEVEL: quoted("-Onone"),
            }
          : { SWIFT_COMPILATION_MODE: "wholemodule" }),
        TARGETED_DEVICE_FAMILY: quoted("1,2"),
      });
    }
    return modConfig;
  });
};
