const fs = require("node:fs");
const path = require("node:path");
const { withXcodeProject } = require("expo/config-plugins");

const NAME = "MeshRouterWatch";
const WATCH_DIR = path.join(__dirname, "../../watch");
// From the generated `ios` folder.
const WATCH_PATH = "../../watch";
const quoted = (text) => `"${text}"`;

/** Builds the Apple Watch app in `apps/watch` with the iPhone app and puts it inside. */
module.exports = function withWatchApp(config) {
  return withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    if (project.pbxTargetByName(NAME)) return modConfig;

    // xcode writes dependencies only into sections that exist.
    project.hash.project.objects.PBXTargetDependency ??= {};
    project.hash.project.objects.PBXContainerItemProxy ??= {};

    const target = project.addTarget(
      NAME,
      "watch2_app",
      NAME,
      `${modConfig.ios.bundleIdentifier}.watchkitapp`,
    );
    // Since watchOS 7 a watch app is one plain application target.
    target.pbxNativeTarget.productType = quoted("com.apple.product-type.application");

    const files = fs
      .readdirSync(path.join(WATCH_DIR, "Sources"))
      .filter((file) => file.endsWith(".swift"))
      .map((file) => `Sources/${file}`)
      .sort();
    const group = project.addPbxGroup([], NAME, quoted(WATCH_PATH));
    const main = project.getFirstProject().firstProject.mainGroup;
    project.addToPbxGroup(group.uuid, main);
    project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", target.uuid);
    project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
    project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
    for (const file of files) project.addSourceFile(file, { target: target.uuid }, group.uuid);
    project.addResourceFile(
      "Assets.xcassets",
      { target: target.uuid, lastKnownFileType: "folder.assetcatalog" },
      group.uuid,
    );

    const configurations = project.pbxXCBuildConfigurationSection();
    const list = project.pbxXCConfigurationList()[target.pbxNativeTarget.buildConfigurationList];
    for (const { value } of list.buildConfigurations) {
      const one = configurations[value];
      const debug = one.name === "Debug";
      delete one.buildSettings.GCC_PREPROCESSOR_DEFINITIONS;
      Object.assign(one.buildSettings, {
        ASSETCATALOG_COMPILER_APPICON_NAME: "AppIcon",
        CODE_SIGN_STYLE: "Automatic",
        // Both must match the iPhone app's, or it cannot be installed.
        CURRENT_PROJECT_VERSION: quoted(modConfig.ios.buildNumber ?? "1"),
        MARKETING_VERSION: quoted(modConfig.version),
        GENERATE_INFOPLIST_FILE: "YES",
        INFOPLIST_FILE: quoted(`${WATCH_PATH}/Info.plist`),
        INFOPLIST_KEY_WKCompanionAppBundleIdentifier: quoted(modConfig.ios.bundleIdentifier),
        // Into its Info.plist, as the iPhone app has it.
        MESHROUTER_GATE_URL: quoted(modConfig.extra.gateUrl),
        LD_RUNPATH_SEARCH_PATHS: quoted("$(inherited) @executable_path/Frameworks"),
        SDKROOT: "watchos",
        SUPPORTED_PLATFORMS: quoted("watchos watchsimulator"),
        SWIFT_DEFAULT_ACTOR_ISOLATION: "MainActor",
        SWIFT_VERSION: "6.0",
        ...(debug
          ? { SWIFT_ACTIVE_COMPILATION_CONDITIONS: "DEBUG", SWIFT_OPTIMIZATION_LEVEL: quoted("-Onone") }
          : { SWIFT_COMPILATION_MODE: "wholemodule" }),
        TARGETED_DEVICE_FAMILY: "4",
        WATCHOS_DEPLOYMENT_TARGET: "10.0",
      });
    }
    return modConfig;
  });
};
