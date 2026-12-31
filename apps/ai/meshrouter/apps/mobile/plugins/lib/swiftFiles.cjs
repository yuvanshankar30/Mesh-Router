const fs = require("node:fs");
const path = require("node:path");

// The dictation engine, which the keyboard and the Watch compile into themselves.
const ENGINE_DIR = path.join(__dirname, "../../modules/meshrouter-dictation/ios/Engine");

/** Also those in its folders. */
function swiftFilesIn(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true })
    .filter((file) => file.endsWith(".swift"))
    .sort()
    .map((file) => path.join(dir, file));
}

const unquoted = (text) => text?.replace(/^"(.*)"$/, "$1");

/** The xcode library keeps the names of targets it added in quotes. */
function findTarget(project, name) {
  return project.findTargetKey(name) ?? project.findTargetKey(`"${name}"`);
}

/** The group with this name under the project's main group, created on first use. */
function groupNamed(project, name, groupPath) {
  const groups = project.hash.project.objects.PBXGroup;
  const found = Object.keys(groups).find((key) => unquoted(groups[key].name) === name);
  if (found) return found;
  const { uuid, pbxGroup } = project.addPbxGroup([], name, groupPath && `"${groupPath}"`);
  if (!groupPath) delete pbxGroup.path;
  project.addToPbxGroup(uuid, project.getFirstProject().firstProject.mainGroup);
  return uuid;
}

/**
 * Compiles `files` into a target. `project.addSourceFile` can't do this: for a file another target
 * already has, it returns false and adds nothing. Here one file reference gets one entry per target.
 */
function addSwiftFiles(project, { target, group, files, projectRoot }) {
  const { objects } = project.hash.project;
  const phaseKey = objects.PBXNativeTarget[target]?.buildPhases.find(
    (phase) => phase.comment === "Sources",
  )?.value;
  const phase = objects.PBXSourcesBuildPhase?.[phaseKey];
  if (!phase) throw new Error(`Target ${target} has no Sources phase.`);

  for (const file of files) {
    if (!fs.existsSync(file)) throw new Error(`Missing Swift file: ${file}`);
    // From the project's folder, so that two files with one name keep two paths.
    const at = path.relative(projectRoot, file);
    const references = project.pbxFileReferenceSection();
    let fileRef = Object.keys(references).find((key) => unquoted(references[key].path) === at);
    if (!fileRef) {
      const added = project.addFile(at, group, { sourceTree: "SOURCE_ROOT" });
      if (!added) throw new Error(`Could not add ${file} to the project.`);
      fileRef = added.fileRef;
    }
    const buildFiles = project.pbxBuildFileSection();
    if (phase.files.some(({ value }) => buildFiles[value]?.fileRef === fileRef)) continue;
    const basename = path.basename(file);
    const uuid = project.generateUuid();
    project.addToPbxBuildFileSection({ uuid, fileRef, basename, group: "Sources" });
    phase.files.push({ value: uuid, comment: `${basename} in Sources` });
  }
}

module.exports = { ENGINE_DIR, swiftFilesIn, findTarget, groupNamed, addSwiftFiles };
