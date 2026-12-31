// Runs the plugins that shape the iPhone project on a small one. `node --test <this file>`.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

// Under pnpm, `xcode` is only Expo's dependency.
function loadXcode() {
  try {
    return require("xcode");
  } catch {
    const expo = Module.createRequire(require.resolve("expo/config-plugins"));
    return Module.createRequire(expo.resolve("@expo/config-plugins"))("xcode");
  }
}
const xcode = loadXcode();

// Expo's two helpers, reduced to a list of steps.
const mod = (kind) => (config, run) => {
  config.mods.push({ kind, run });
  return config;
};
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request !== "expo/config-plugins") return load.call(this, request, ...rest);
  return {
    withXcodeProject: mod("xcode"),
    withEntitlementsPlist: mod("entitlements"),
  };
};

const withoutPersonalTeam = require("./withoutIosPersonalTeamCapabilities.cjs");
const withPrivacyManifests = require("./withExtensionPrivacyManifests.cjs");
const withWatchApp = require("./withWatchApp.cjs");
const withLocalSpeech = require("./withLocalSpeech.cjs");
const withKeyboard = require("./withDictationKeyboard.cjs");
const { ENGINE_DIR, swiftFilesIn, findTarget, addSwiftFiles } = require("./lib/swiftFiles.cjs");

const APP_PROJECT = `// !$*UTF8*$!
{
	archiveVersion = 1;
	objectVersion = 54;
	objects = {
/* Begin PBXBuildFile section */
/* End PBXBuildFile section */
/* Begin PBXFileReference section */
		A1 /* MeshRouter.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; path = MeshRouter.app; sourceTree = BUILT_PRODUCTS_DIR; };
/* End PBXFileReference section */
/* Begin PBXGroup section */
		B1 = {isa = PBXGroup; children = (B2 /* Products */, ); sourceTree = "<group>"; };
		B2 /* Products */ = {isa = PBXGroup; children = (A1 /* MeshRouter.app */, ); name = Products; sourceTree = "<group>"; };
/* End PBXGroup section */
/* Begin PBXCopyFilesBuildPhase section */
		C3 /* Copy Files */ = {isa = PBXCopyFilesBuildPhase; buildActionMask = 2147483647; dstPath = ""; dstSubfolderSpec = 7; files = (); name = "Copy Files"; runOnlyForDeploymentPostprocessing = 0; };
/* End PBXCopyFilesBuildPhase section */
/* Begin PBXSourcesBuildPhase section */
		C1 /* Sources */ = {isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; };
/* End PBXSourcesBuildPhase section */
/* Begin PBXNativeTarget section */
		D1 /* MeshRouter */ = {isa = PBXNativeTarget; buildConfigurationList = E3; buildPhases = (C1 /* Sources */, C3 /* Copy Files */, ); buildRules = (); dependencies = (); name = MeshRouter; productName = MeshRouter; productReference = A1; productType = "com.apple.product-type.application"; };
/* End PBXNativeTarget section */
/* Begin PBXProject section */
		F1 /* Project object */ = {isa = PBXProject; buildConfigurationList = E3; mainGroup = B1; productRefGroup = B2; targets = (D1 /* MeshRouter */, ); };
/* End PBXProject section */
/* Begin XCBuildConfiguration section */
		E1 /* Debug */ = {isa = XCBuildConfiguration; buildSettings = {PRODUCT_NAME = MeshRouter; }; name = Debug; };
		E2 /* Release */ = {isa = XCBuildConfiguration; buildSettings = {PRODUCT_NAME = MeshRouter; }; name = Release; };
/* End XCBuildConfiguration section */
/* Begin XCConfigurationList section */
		E3 /* list */ = {isa = XCConfigurationList; buildConfigurations = (E1 /* Debug */, E2 /* Release */, ); };
/* End XCConfigurationList section */
	};
	rootObject = F1 /* Project object */;
}
`;

// The widget and share targets a paid-account build has before the plugins run.
const PAID_PROJECT = APP_PROJECT.replace(
  "/* Begin PBXNativeTarget section */",
  `/* Begin PBXNativeTarget section */
		D2 /* ExpoWidgetsTarget */ = {isa = PBXNativeTarget; buildPhases = (); buildRules = (); dependencies = (); name = ExpoWidgetsTarget; productType = "com.apple.product-type.app-extension"; };
		D3 /* expo-sharing-extension */ = {isa = PBXNativeTarget; buildPhases = (); buildRules = (); dependencies = (); name = expo-sharing-extension; productType = "com.apple.product-type.app-extension"; };`,
).replace(
  "targets = (D1 /* MeshRouter */, );",
  "targets = (D1 /* MeshRouter */, D2 /* ExpoWidgetsTarget */, D3 /* expo-sharing-extension */, );",
);

const GROUP = "group.com.example.meshrouter";
const APP_GROUPS = "com.apple.security.application-groups";
const KEYCHAIN_GROUPS = "keychain-access-groups";
const OLD_KEYCHAIN = "$(AppIdentifierPrefix)com.example.meshrouter";
const SHARED_KEYCHAIN = `$(AppIdentifierPrefix)${GROUP}`;

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dictation-plugins-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function parse(dir, text) {
  const file = path.join(dir, "project.pbxproj");
  fs.writeFileSync(file, text);
  const project = xcode.project(file);
  project.parseSync();
  return project;
}

/** One prebuild: the plugins in `app.config.ts`'s order, mods in reverse. Free builds also drop paid-only entitlements. */
function prebuild(project, entitlements, root, { paid = false } = {}) {
  let config = {
    mods: [],
    version: "0.1.0",
    ios: { bundleIdentifier: "com.example.meshrouter", buildNumber: "42" },
    extra: { gateUrl: "https://meshrouter.example.com" },
  };
  if (!paid) config = withoutPersonalTeam(config);
  config = withPrivacyManifests(config);
  config = withWatchApp(config);
  config = withLocalSpeech(config, { keyboard: "MeshRouterKeyboard" });
  config = withKeyboard(config, {
    target: "MeshRouterKeyboard",
    principalClass: "KeyboardViewController",
    bundleIdentifier: "com.example.meshrouter.keyboard",
    appGroup: GROUP,
  });
  for (const { kind, run } of config.mods.toReversed()) {
    run({
      ...config,
      modResults: kind === "xcode" ? project : entitlements,
      modRequest: { platformProjectRoot: root },
    });
  }
}

function target(project, name) {
  return project.pbxNativeTargetSection()[findTarget(project, name)];
}

/** The paths of the files a target compiles. */
function sources(project, name) {
  const { objects } = project.hash.project;
  const key = target(project, name).buildPhases.find((phase) => phase.comment === "Sources").value;
  return objects.PBXSourcesBuildPhase[key].files.map(({ value }) => {
    const { fileRef } = objects.PBXBuildFile[value];
    return path.basename(objects.PBXFileReference[fileRef].path.replaceAll('"', ""));
  });
}

test("the keyboard and the Watch both compile every Engine file", (t) => {
  const root = temporary(t);
  const project = parse(root, APP_PROJECT);
  prebuild(project, {}, root);

  const engine = swiftFilesIn(ENGINE_DIR).map((file) => path.basename(file));
  assert.ok(engine.length > 0);
  for (const [name, own] of [
    ["MeshRouterKeyboard", "../../keyboard/Sources"],
    ["MeshRouterWatch", "../../watch/Sources"],
  ]) {
    const mine = swiftFilesIn(path.join(__dirname, own)).map((file) => path.basename(file));
    assert.deepEqual(sources(project, name).sort(), [...mine, ...engine].sort(), name);
  }
});

test("Swift files are found in folders too, in a fixed order", (t) => {
  const dir = temporary(t);
  fs.mkdirSync(path.join(dir, "Words/Deep"), { recursive: true });
  for (const file of [
    "b.swift",
    "Words/a.swift",
    "Words/Deep/c.swift",
    "a.swift",
    "Words/README.md",
  ]) {
    fs.writeFileSync(path.join(dir, file), "");
  }
  assert.deepEqual(
    swiftFilesIn(dir).map((file) => path.relative(dir, file)),
    ["Words/Deep/c.swift", "Words/a.swift", "a.swift", "b.swift"],
  );
  assert.deepEqual(swiftFilesIn(path.join(dir, "gone")), []);

  const root = temporary(t);
  const project = parse(root, APP_PROJECT);
  prebuild(project, {}, root);
  assert.ok(sources(project, "MeshRouterKeyboard").includes("WordEngine.swift"));
});

test("the keyboard brings its word list, once", (t) => {
  const root = temporary(t);
  const project = parse(root, APP_PROJECT);
  prebuild(project, {}, root);
  prebuild(project, {}, root);
  const again = parse(root, project.writeSync());
  prebuild(again, {}, root);
  const { objects } = again.hash.project;

  const phases = target(again, "MeshRouterKeyboard").buildPhases.filter(
    (phase) => phase.comment === "Copy Word Data",
  );
  assert.equal(phases.length, 1);
  const phase = objects.PBXShellScriptBuildPhase[phases[0].value];
  assert.match(phase.shellScript, /cp .*SCRIPT_INPUT_FILE_0.*SCRIPT_OUTPUT_FILE_0/);
  assert.deepEqual(phase.outputPaths, [
    '"$(TARGET_BUILD_DIR)/$(UNLOCALIZED_RESOURCES_FOLDER_PATH)/English.bin"',
  ]);
  // The project is in `ios`, beside this folder.
  const source = phase.inputPaths[0]
    .replaceAll('"', "")
    .replace("$(SRCROOT)", path.join(__dirname, "../ios"));
  assert.ok(fs.statSync(path.resolve(source)).size > 0);
});

test("a missing word list stops the prebuild", (t) => {
  const root = temporary(t);
  const project = parse(root, APP_PROJECT);
  const exists = fs.existsSync;
  t.mock.method(fs, "existsSync", (file) => !`${file}`.endsWith("English.bin") && exists(file));
  assert.throws(() => prebuild(project, {}, root), /word list is missing: .*English\.bin/);
});

test("the app and the keyboard link the speech package, and the Watch does not", (t) => {
  const root = temporary(t);
  const first = parse(root, APP_PROJECT);
  prebuild(first, {}, root);
  // As Xcode and CocoaPods will read it.
  const project = parse(root, first.writeSync());
  const { objects } = project.hash.project;

  const references = Object.values(objects.XCLocalSwiftPackageReference).filter(({ isa }) => isa);
  assert.deepEqual(
    references.map(({ relativePath }) => relativePath),
    ['"../../local-speech"'],
  );
  assert.equal(project.getFirstProject().firstProject.packageReferences.length, 1);
  assert.ok(fs.existsSync(path.join(__dirname, "../../local-speech/Package.swift")));

  const linked = (name) => {
    const native = name === "MeshRouter" ? objects.PBXNativeTarget.D1 : target(project, name);
    const phase = native.buildPhases.find(({ comment }) => comment === "Frameworks")?.value;
    return (native.packageProductDependencies ?? []).map(({ value }) => {
      const files = objects.PBXFrameworksBuildPhase[phase].files;
      assert.ok(
        files.some((file) => objects.PBXBuildFile[file.value].productRef === value),
        `${name} links it`,
      );
      return objects.XCSwiftPackageProductDependency[value].productName;
    });
  };
  assert.deepEqual(linked("MeshRouter"), ["LocalSpeech"]);
  assert.deepEqual(linked("MeshRouterKeyboard"), ["LocalSpeech"]);
  assert.deepEqual(linked("MeshRouterWatch"), []);
  assert.ok(!sources(project, "MeshRouterKeyboard").includes("LocalSpeechStart.swift"));
});

test("the keyboard is an embedded extension with the app's version", (t) => {
  const root = temporary(t);
  const project = parse(root, APP_PROJECT);
  prebuild(project, {}, root);
  const { objects } = project.hash.project;

  const keyboard = target(project, "MeshRouterKeyboard");
  assert.equal(keyboard.productType, '"com.apple.product-type.app-extension"');
  const list = objects.XCConfigurationList[keyboard.buildConfigurationList];
  for (const { value } of list.buildConfigurations) {
    const settings = objects.XCBuildConfiguration[value].buildSettings;
    assert.equal(settings.IPHONEOS_DEPLOYMENT_TARGET, "18.0");
    assert.equal(settings.SWIFT_VERSION, "6.0");
    assert.equal(settings.SWIFT_DEFAULT_ACTOR_ISOLATION, "MainActor");
    assert.equal(settings.MARKETING_VERSION, '"0.1.0"');
    assert.equal(settings.CURRENT_PROJECT_VERSION, '"42"');
    assert.equal(settings.APP_GROUP_IDENTIFIER, `"${GROUP}"`);
    assert.equal(settings.KEYBOARD_CLASS, '"KeyboardViewController"');
  }

  // Only in the plugins folder of the app, not in the other plugin's "Copy Files".
  const app = objects.PBXNativeTarget.D1;
  const holding = app.buildPhases
    .map((phase) => objects.PBXCopyFilesBuildPhase[phase.value])
    .filter((phase) =>
      phase?.files.some(
        ({ value }) => objects.PBXBuildFile[value].fileRef === keyboard.productReference,
      ),
    );
  assert.equal(holding.length, 1);
  assert.equal(holding[0].dstSubfolderSpec, 13);
  assert.deepEqual(objects.PBXCopyFilesBuildPhase.C3.files, []);

  assert.ok(keyboard.buildPhases.some((phase) => phase.comment === "Copy Privacy Manifest"));
});

test("a second run changes nothing, also after writing and reading the project", (t) => {
  const root = temporary(t);
  const project = parse(root, APP_PROJECT);
  const entitlements = {};
  prebuild(project, entitlements, root);
  const first = project.writeSync();

  prebuild(project, entitlements, root);
  assert.equal(project.writeSync(), first);

  const again = parse(root, first);
  const before = again.writeSync();
  prebuild(again, entitlements, root);
  assert.equal(again.writeSync(), before);
  assert.deepEqual(entitlements[APP_GROUPS], [GROUP]);
  assert.deepEqual(entitlements[KEYCHAIN_GROUPS], [SHARED_KEYCHAIN]);
});

test("a free-account build keeps the app group, after the app's old Keychain group", (t) => {
  const root = temporary(t);
  const entitlements = {
    "aps-environment": "development",
    [APP_GROUPS]: [GROUP],
    [KEYCHAIN_GROUPS]: [OLD_KEYCHAIN],
  };
  prebuild(parse(root, APP_PROJECT), entitlements, root);
  assert.deepEqual(entitlements, {
    [APP_GROUPS]: [GROUP],
    [KEYCHAIN_GROUPS]: [OLD_KEYCHAIN, SHARED_KEYCHAIN],
  });
});

test("a paid-account build keeps its entitlements and adds privacy manifests to the widget and share targets", (t) => {
  const root = temporary(t);
  const project = parse(root, PAID_PROJECT);
  const entitlements = {
    "aps-environment": "development",
    "com.apple.developer.applesignin": ["Default"],
  };
  prebuild(project, entitlements, root, { paid: true });

  assert.deepEqual(entitlements, {
    "aps-environment": "development",
    "com.apple.developer.applesignin": ["Default"],
    [APP_GROUPS]: [GROUP],
    [KEYCHAIN_GROUPS]: [SHARED_KEYCHAIN],
  });
  for (const name of ["ExpoWidgetsTarget", "expo-sharing-extension", "MeshRouterKeyboard"]) {
    const phases = target(project, name).buildPhases;
    assert.ok(
      phases.some((phase) => phase.comment === "Copy Privacy Manifest"),
      name,
    );
    assert.ok(fs.existsSync(path.join(root, name, "PrivacyInfo.xcprivacy")), name);
  }
});

test("the keyboard's files name the principal class, the microphone and the app group", () => {
  const folder = path.join(__dirname, "../../keyboard");
  const plist = fs.readFileSync(path.join(folder, "Info.plist"), "utf8");
  assert.match(plist, /NSExtensionPrincipalClass<\/key>\s*<string>\$\(KEYBOARD_CLASS\)<\/string>/);
  assert.match(plist, /RequestsOpenAccess<\/key>\s*<true\/>/);
  assert.match(plist, /IsASCIICapable<\/key>\s*<true\/>/);
  assert.match(plist, /PrimaryLanguage<\/key>\s*<string>mul<\/string>/);
  assert.match(plist, /NSMicrophoneUsageDescription<\/key>\s*<string>[^<]+<\/string>/);
  assert.ok(!plist.includes("hasDictationKey"));

  const entitlements = fs.readFileSync(
    path.join(folder, "MeshRouterKeyboard.entitlements"),
    "utf8",
  );
  assert.match(
    entitlements,
    /com\.apple\.security\.application-groups<\/key>\s*<array>\s*<string>\$\(APP_GROUP_IDENTIFIER\)<\/string>/,
  );
  assert.match(
    entitlements,
    /keychain-access-groups<\/key>\s*<array>\s*<string>\$\(AppIdentifierPrefix\)\$\(APP_GROUP_IDENTIFIER\)<\/string>/,
  );
});

test("a missing Swift file throws", (t) => {
  const root = temporary(t);
  const project = parse(root, APP_PROJECT);
  const files = [path.join(root, "Gone.swift")];
  assert.throws(
    () => addSwiftFiles(project, { target: "D1", group: "B1", files, projectRoot: root }),
    /Missing Swift file/,
  );
});
