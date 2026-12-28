const path = require("node:path");
const { withXcodeProject } = require("expo/config-plugins");
const {
  ENGINE_DIR,
  swiftFilesIn,
  findTarget,
  groupNamed,
  addSwiftFiles,
} = require("./lib/swiftFiles.cjs");

const NAME = "MeshRouterWatch";
const WATCH_DIR = path.join(__dirname, "../../watch");
// From the generated `ios` folder.
const WATCH_PATH = "../../watch";
const quoted = (text) => `"${text}"`;

function addWatchTarget(project, appId) {
  // xcode writes dependencies only into sections that exist.
  project.hash.project.objects.PBXTargetDependency ??= {};
  project.hash.project.objects.PBXContainerItemProxy ??= {};

  const target = project.addTarget(NAME, "watch2_app", NAME, `${appId}.watchkitapp`);
  // Since watchOS 7 a watch app is one plain application target.
  target.pbxNativeTarget.productType = quoted("com.apple.product-type.application");

  const group = groupNamed(project, NAME, WATCH_PATH);
  project.addBuildPhase([], "PBXSourcesBuildPhase", "Sources", target.uuid);
  project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
  project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
  for (const [file, lastKnownFileType] of [
    ["Assets.xcassets", "folder.assetcatalog"],
    ["PrivacyInfo.xcprivacy", "text.xml"],
  ]) {
    project.addResourceFile(file, { target: target.uuid, lastKnownFileType }, group);
  }
}

/** Builds the Apple Watch app in `apps/watch` with the iPhone app and puts it inside. */
module.exports = function withWatchApp(config) {
  return withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    if (!findTarget(project, NAME)) addWatchTarget(project, modConfig.ios.bundleIdentifier);
    const target = findTarget(project, NAME);

    // Also on a later run, for Swift files added since.
    const projectRoot = modConfig.modRequest.platformProjectRoot;
    for (const [group, dir, groupPath] of [
      [NAME, path.join(WATCH_DIR, "Sources"), WATCH_PATH],
      ["DictationEngine", ENGINE_DIR],
    ]) {
      addSwiftFiles(project, {
        target,
        group: groupNamed(project, group, groupPath),
        files: swiftFilesIn(dir),
        projectRoot,
      });
    }

    const configurations = project.pbxXCBuildConfigurationSection();
    const listKey = project.pbxNativeTargetSection()[target].buildConfigurationList;
    const list = project.pbxXCConfigurationList()[listKey];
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
        // Info.plist hands the same site address as the iPhone app's to the watch app.
        MESHROUTER_GATE_URL: quoted(modConfig.extra.gateUrl),
        LD_RUNPATH_SEARCH_PATHS: quoted("$(inherited) @executable_path/Frameworks"),
        SDKROOT: "watchos",
        // Without it an archive holds a second app beside the iPhone app and can't be uploaded.
        SKIP_INSTALL: "YES",
        SUPPORTED_PLATFORMS: quoted("watchos watchsimulator"),
        SWIFT_DEFAULT_ACTOR_ISOLATION: "MainActor",
        SWIFT_VERSION: "6.0",
        ...(debug
          ? {
              SWIFT_ACTIVE_COMPILATION_CONDITIONS: "DEBUG",
              SWIFT_OPTIMIZATION_LEVEL: quoted("-Onone"),
            }
          : { SWIFT_COMPILATION_MODE: "wholemodule" }),
        TARGETED_DEVICE_FAMILY: "4",
        WATCHOS_DEPLOYMENT_TARGET: "10.0",
      });
    }
    return modConfig;
  });
};
