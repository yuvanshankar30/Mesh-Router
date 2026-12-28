const path = require("node:path");
const { withXcodeProject } = require("expo/config-plugins");
const { swiftFilesIn, findTarget, groupNamed, addSwiftFiles } = require("./lib/swiftFiles.cjs");

const PACKAGE = "LocalSpeech";
// From the generated `ios` folder.
const PACKAGE_PATH = "../../local-speech";
const START_DIR = path.join(__dirname, "../local-speech-start");

const entries = (section) => Object.entries(section).filter(([key]) => !key.endsWith("_comment"));

/** The object that `matches`, or a new one. The xcode library has no functions for packages. */
function objectOf(project, isa, comment, matches, values) {
  const section = (project.hash.project.objects[isa] ??= {});
  const found = entries(section).find(([, value]) => matches(value));
  if (found) return found[0];
  const uuid = project.generateUuid();
  section[uuid] = { isa, ...values };
  section[`${uuid}_comment`] = comment;
  return uuid;
}

function addTo(list, value, comment) {
  if (!list.some((one) => one.value === value)) list.push({ value, comment });
}

/** Links the package's product into a target. */
function linkPackage(project, target) {
  const { objects } = project.hash.project;
  const native = objects.PBXNativeTarget[target];
  native.packageProductDependencies ??= [];
  // Each target has a product entry of its own, as Xcode writes them.
  if (native.packageProductDependencies.some(({ comment }) => comment === PACKAGE)) return;
  const product = objectOf(project, "XCSwiftPackageProductDependency", PACKAGE, () => false, {
    productName: PACKAGE,
  });
  addTo(native.packageProductDependencies, product, PACKAGE);

  let phaseKey = native.buildPhases.find((phase) => phase.comment === "Frameworks")?.value;
  if (!phaseKey) {
    phaseKey = project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target).uuid;
  }
  const comment = `${PACKAGE} in Frameworks`;
  const file = project.generateUuid();
  objects.PBXBuildFile[file] = {
    isa: "PBXBuildFile",
    productRef: product,
    productRef_comment: PACKAGE,
  };
  objects.PBXBuildFile[`${file}_comment`] = comment;
  objects.PBXFrameworksBuildPhase[phaseKey].files.push({ value: file, comment });
}

/**
 * Speech to text on the iPhone: gives the package in `apps/local-speech` to the app and the keyboard. The Watch
 * doesn't get it. Its mod must run after the one that makes the keyboard.
 */
module.exports = function withLocalSpeech(config, { keyboard }) {
  return withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    const root = project.getFirstProject().firstProject;
    const comment = `XCLocalSwiftPackageReference "${PACKAGE_PATH}"`;
    const reference = objectOf(
      project,
      "XCLocalSwiftPackageReference",
      comment,
      ({ relativePath }) => relativePath.replaceAll('"', "") === PACKAGE_PATH,
      { relativePath: `"${PACKAGE_PATH}"` },
    );
    root.packageReferences ??= [];
    addTo(root.packageReferences, reference, comment);

    const app = project.getFirstTarget().uuid;
    const keyboardTarget = findTarget(project, keyboard);
    if (!keyboardTarget) throw new Error(`No target ${keyboard}: list withLocalSpeech before it.`);
    linkPackage(project, app);
    linkPackage(project, keyboardTarget);
    addSwiftFiles(project, {
      target: app,
      group: groupNamed(project, "LocalSpeechStart"),
      files: swiftFilesIn(START_DIR),
      projectRoot: modConfig.modRequest.platformProjectRoot,
    });
    return modConfig;
  });
};
