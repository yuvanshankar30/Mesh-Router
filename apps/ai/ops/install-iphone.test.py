#!/usr/bin/env python3
"""Runs install-iphone.sh from start to end with stand-ins for Xcode, the iPhone, the Watch, Apple
and the site. Needs no phone, Apple ID, network or packages: python3 apps/ai/ops/install-iphone.test.py"""
import json, os, pathlib, plistlib, shutil, subprocess, sys, tempfile, unittest

OPS = pathlib.Path(__file__).resolve().parent
APP, SITE, TEAM = "com.yourname.meshrouter", "https://meshrouter.test", "TEAM000001"
PHONE, WATCH = "PHONE-UDID", "WATCH-UDID"

# One program plays every tool. It reads the scene from a file and notes each call.
TOOL = r'''#!/usr/bin/env python3
import json, os, pathlib, plistlib, sys
home = pathlib.Path(os.environ["HOME"])
scene = json.loads((home / "scene.json").read_text())
name, args = pathlib.Path(sys.argv[0]).name, sys.argv[1:]
with open(home / "calls.txt", "a") as calls: calls.write(" ".join([name] + args) + "\n")
def value(flag): return args[args.index(flag) + 1]
def fail(text): sys.stderr.write(text + "\n"); sys.exit(1)

if name == "caffeinate":
    os.execvp(args[1], args[1:])
elif name == "xcodebuild":
    if "-version" in args: print("Xcode %s\nBuild version 1" % scene["xcode"])
    elif "-showsdks" in args: print("iOS 27 -sdk iphoneos27.3" + scene["watchos"])
    elif value("-scheme") == "MeshRouterWatch":
        if scene["watch_build"]: fail(scene["watch_build"])
    elif scene["build"]: fail(scene["build"])
    elif scene["no_account"] and "-allowProvisioningUpdates" in args: fail("error: No Accounts: Add a new account")
    else:
        env = os.environ
        app_id, group = env["MESHROUTER_IOS_PERSONAL_TEAM_BUNDLE_ID"], "group." + env["MESHROUTER_IOS_PERSONAL_TEAM_BUNDLE_ID"]
        gate = env.get("MESHROUTER_GATE_URL", "https://meshrouter.example.com")
        app = pathlib.Path(value("-derivedDataPath")) / "Build/Products/Release-iphoneos/MeshRouter.app"
        common = {"CFBundleShortVersionString": "0.1.0", "CFBundleVersion": "1", "NSMicrophoneUsageDescription": "x"}
        def part(path, info, rights, devices):
            path.mkdir(parents=True, exist_ok=True)
            (path / "Info.plist").write_bytes(plistlib.dumps({**common, **info}))
            (path / "rights").write_bytes(plistlib.dumps(rights))
            import datetime
            (path / "embedded.mobileprovision").write_bytes(plistlib.dumps(
                {"ExpirationDate": datetime.datetime(2030, 1, 8), "ProvisionedDevices": devices}))
        shared = {"com.apple.security.application-groups": [group], "keychain-access-groups": ["T." + group]}
        known = ["PHONE-UDID"] + ([] if scene["watch_build"] else ["WATCH-UDID"])
        part(app, {"CFBundleIdentifier": app_id, "MeshRouterGateURL": gate, "NSCameraUsageDescription": "x",
                   "UIBackgroundModes": ["audio"], "MinimumOSVersion": "18.0"}, {**shared, **scene["rights"]}, known)
        part(app / "PlugIns/MeshRouterKeyboard.appex", {"CFBundleIdentifier": app_id + ".keyboard", "NSExtension": {
            "NSExtensionPointIdentifier": "com.apple.keyboard-service",
            "NSExtensionAttributes": {"RequestsOpenAccess": scene["full_access"]}}}, shared, known)
        if env.get("MESHROUTER_NO_WATCH") != "1": part(app / "Watch/MeshRouterWatch.app", {"CFBundleIdentifier": app_id + ".watchkitapp", "MinimumOSVersion": "10.0",
            "MeshRouterGateURL": gate, "WKCompanionAppBundleIdentifier": app_id}, {}, known)
        (app / "main.jsbundle").write_bytes(b"x" * 1_000_001)
elif name == "xcrun":
    if args[1:3] == ["list", "devices"]:
        pathlib.Path(value("--json-output")).write_text(json.dumps({"result": {"devices": scene["devices"]}}))
    elif "lockState" in args:
        pathlib.Path(value("--json-output")).write_text(json.dumps({"result": {"passcodeRequired": scene["locked"]}}))
    elif "install" in args and value("--device") == "PHONE-UDID" and scene["install"]: fail(scene["install"])
    elif "launch" in args and scene["launch"]: fail(scene["launch"])
elif name == "defaults" and scene["blind"]: fail("Domain not found.")
elif name == "defaults": sys.stdout.buffer.write(plistlib.dumps(scene["xcode_settings"]))
elif name == "security" and "find-certificate" in args: print(scene["certificates"])
elif name == "security": sys.stdout.buffer.write(pathlib.Path(args[-1]).read_bytes())
elif name == "codesign": sys.stdout.buffer.write((pathlib.Path(args[-1]) / "rights").read_bytes())
elif name == "df": print("Filesystem x\ndisk 900 1 %s 1%%" % scene["free"])
elif name == "ioreg": print(scene["usb"])
elif name == "curl":
    pathlib.Path(value("-o")).write_text(scene["site"][1]); print(scene["site"][0], end="")
'''
TOOLS = "caffeinate xcodebuild xcrun defaults security codesign df ioreg curl pod pnpm node".split()


def device(kind, udid, **changes):
    has = {"pairing": "paired", "state": "disconnected", "developer": "enabled", "version": "27.3",
           "fidelity": "physical", **changes}
    return {"identifier": "ID", "properties": {
        "hardware": {"productFamily": kind, "udid": udid, "fidelity": has["fidelity"]},
        "connection": {"pairingState": has["pairing"], "state": has["state"]},
        "software": {"osVersionNumber": {"stringValue": has["version"]}},
        "state": {"developerModeStatus": has["developer"]}}}


def teams(*ids):
    return {"IDEProvisioningTeamByIdentifier": {"account": [
        {"teamID": i, "teamName": "Personal", "isFreeProvisioningTeam": True} for i in ids]}}


class Install(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = pathlib.Path(folder.name).resolve()
        self.home, ai = root / "home", root / "repo/apps/ai"
        tools = self.home / ".nvm/versions/node/v26.15.1/bin"
        expo = ai / "meshrouter/apps/mobile/node_modules/.bin/expo"
        for path in (tools, expo.parent, ai / "ops"): path.mkdir(parents=True)
        for path in [tools / name for name in TOOLS] + [expo]:
            path.write_text(TOOL)
            path.chmod(0o755)
        for name in ("install-iphone.sh", "check-gate.sh"): shutil.copy(OPS / name, ai / "ops")
        self.script = ai / "ops/install-iphone.sh"
        self.saved = self.home / "Library/Application Support/MeshRouter/iphone-install.txt"
        self.scene = {"xcode": "27.3", "free": 90, "usb": "", "site": [403, '{"error":"refused"}'], "locked": False,
                      "devices": [device("iPhone", "SIMULATED", fidelity="simulated"), device("iPhone", PHONE),
                                  device("appleWatch", WATCH)],
                      "xcode_settings": teams(TEAM), "watch_build": "", "build": "", "install": "", "launch": "",
                      "rights": {}, "full_access": True, "blind": False, "watchos": "\nwatchOS 27 -sdk watchos27.3",
                      "certificates": "", "no_account": False}

    def run_it(self, *args, env=None, **scene):
        (self.home / "scene.json").write_text(json.dumps({**self.scene, **scene}))
        (self.home / "calls.txt").write_text("")
        settings = {"MESHROUTER_APP_ID": APP, "MESHROUTER_GATE_URL": SITE} if env is None else env
        done = subprocess.run(["/bin/bash", self.script, *args], stdin=subprocess.DEVNULL, capture_output=True,
                              text=True, env={"HOME": str(self.home), "PATH": os.environ["PATH"], **settings})
        self.calls = (self.home / "calls.txt").read_text()
        return done.returncode, done.stdout + done.stderr

    def stops(self, says, *args, **scene):
        code, out = self.run_it(*args, **scene)
        self.assertEqual(code, 1, out)
        self.assertIn(says, out)
        return out

    def test_installs_on_the_iphone_and_watch_and_remembers(self):
        code, out = self.run_it()
        self.assertEqual(code, 0, out)
        for text in ("Installed on the iPhone.", "It opens until", "Installed on the Watch.", "Allow Full Access"):
            self.assertIn(text, out)
        self.assertEqual(self.saved.read_text(), f"site={SITE}\napp={APP}\nteam={TEAM}\n")
        builds = [line for line in self.calls.splitlines() if line.startswith("xcodebuild -workspace")]
        self.assertEqual([("MeshRouterWatch" in b, f"id={PHONE}" in b) for b in builds], [(True, False), (False, True)])
        # Both builds leave out the names of functions, a quarter of the app.
        self.assertTrue(all("DEPLOYMENT_POSTPROCESSING=YES" in b for b in builds), builds)
        self.assertIn(f"process launch --device {PHONE} {APP}", self.calls)
        # A server update left the iPhone app's packages alone, so they are fetched before the project is made.
        calls = self.calls.splitlines()
        self.assertLess(calls.index("pnpm install --frozen-lockfile"),
                        calls.index("expo prebuild --platform ios --no-install --clean"), self.calls)
        # Seven days later: the same, without the settings.
        code, out = self.run_it(env={})
        self.assertEqual(code, 0, out)

    def test_builds_without_a_phone_and_installs_later(self):
        settings = {"MESHROUTER_APP_ID": APP, "MESHROUTER_GATE_URL": SITE}
        code, out = self.run_it("build", devices=[], site=[401, "{}"])
        self.assertEqual(code, 0, out)
        self.assertIn("generic/platform=iOS", self.calls)
        self.assertNotIn("devicectl", self.calls)
        code, out = self.run_it(env={**settings, "MESHROUTER_KEEP_PROJECT": "1"})
        self.assertEqual(code, 0, out)
        self.assertIn("Installed on the iPhone.", out)
        self.assertNotIn("expo prebuild", self.calls)
        self.assertNotIn(f"-destination id={PHONE}", self.calls)
        # Another iPhone has to be named to Apple first.
        code, out = self.run_it(env={**settings, "MESHROUTER_KEEP_PROJECT": "1"}, devices=[device("iPhone", "NEW")])
        self.assertIn("-destination id=NEW", self.calls)

    def test_old_profiles_go_also_when_the_project_is_kept(self):
        import datetime
        now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
        folder = self.home / "Library/Developer/Xcode/UserData/Provisioning Profiles"
        def profile(name, app, days, team=TEAM):
            (folder / f"{name}.mobileprovision").write_bytes(plistlib.dumps({
                "Entitlements": {"application-identifier": f"{team}.{app}"}, "TeamIdentifier": [team],
                "ExpirationDate": now + datetime.timedelta(days=days)}))
        settings = {"MESHROUTER_APP_ID": APP, "MESHROUTER_GATE_URL": SITE}
        for args, env in ([], settings), (["build"], settings), ([], {**settings, "MESHROUTER_KEEP_PROJECT": "1"}):
            with self.subTest(args=args, kept="MESHROUTER_KEEP_PROJECT" in env):
                shutil.rmtree(folder, ignore_errors=True)
                folder.mkdir(parents=True)
                profile("old", APP, 2)
                profile("old-keyboard", APP + ".keyboard", 2)
                profile("last-day", APP, 6.5)
                profile("other-app", "com.yourname.other", 2)
                profile("other-team", APP, 2, "TEAM000002")
                code, out = self.run_it(*args, env=env)
                self.assertEqual(code, 0, out)
                self.assertEqual(sorted(path.stem for path in folder.iterdir()), ["last-day", "other-app", "other-team"])

    def test_check_builds_nothing(self):
        code, out = self.run_it("check")
        self.assertEqual(code, 0, out)
        self.assertNotIn("-workspace", self.calls)
        self.assertFalse(self.saved.exists())

    def test_says_what_is_missing(self):
        phone = lambda **changes: [device("iPhone", PHONE, **changes)]
        for says, scene in [
            ("Xcode 26 or later", {"xcode": "16.4"}),
            ("Disk space: 3 GB free", {"free": 3}),
            ("Apple ID in Xcode", {"xcode_settings": {}}),
            ("no team yet", {"xcode_settings": {"DVTDeveloperAccountManagerAppleIDLists": {"x": ["one"]}}}),
            ("Several teams", {"xcode_settings": teams(TEAM, "TEAM000002")}),
            ("Update your website first", {"site": [401, "{}"]}),
            ("connect it with a cable", {"devices": []}),
            ("doesn't trust this Mac", {"devices": [], "usb": "+-o iPhone@1"}),
            ("tap Trust and type", {"devices": phone(pairing="unpaired")}),
            ("out of reach", {"devices": phone(state="unavailable")}),
            ("Developer Mode on the iPhone", {"devices": phone(developer="disabled")}),
            ("too old", {"devices": phone(version="17.6")}),
            ("Several iPhones", {"devices": phone() + [device("iPhone", "OTHER")]}),
            ("The iPhone is locked", {"locked": True}),
        ]:
            with self.subTest(says):
                self.stops(says, **scene)
                self.assertNotIn("-workspace", self.calls)

    def test_settings(self):
        self.stops("placeholder", env={"MESHROUTER_APP_ID": "com.example.meshrouter", "MESHROUTER_GATE_URL": SITE})
        self.stops("https://host", env={"MESHROUTER_APP_ID": APP, "MESHROUTER_GATE_URL": "http://meshrouter.test"})
        self.stops("MESHROUTER_APP_ID", env={})

    def test_installs_with_no_website(self):
        code, out = self.run_it(env={"MESHROUTER_APP_ID": APP})
        self.assertEqual(code, 0, out)
        self.assertIn("No website", out)
        self.assertIn("Add a computer", out)
        self.assertNotIn("Your site", out)
        self.assertNotIn("curl", self.calls)
        # The Watch app works with the computers added on the iPhone, so it is installed too.
        self.assertIn("Installed on the Watch.", out)
        self.assertIn("site=\n", self.saved.read_text())

    def test_without_a_website_a_kept_project_is_kept(self):
        settings = {"MESHROUTER_APP_ID": APP}
        code, out = self.run_it("build", env=settings)
        self.assertEqual(code, 0, out)
        code, out = self.run_it(env={**settings, "MESHROUTER_KEEP_PROJECT": "1"})
        self.assertEqual(code, 0, out)
        self.assertIn("Using the project as it is", out)
        self.assertNotIn("expo prebuild", self.calls)
        # The website is built in, so with one it is another project.
        code, out = self.run_it(env={**settings, "MESHROUTER_GATE_URL": SITE, "MESHROUTER_KEEP_PROJECT": "1"})
        self.assertEqual(code, 0, out)
        self.assertIn("expo prebuild", self.calls)

    def test_without_the_watch_app_no_watch_parts_are_asked_for(self):
        settings = {"MESHROUTER_APP_ID": APP, "MESHROUTER_NO_WATCH": "1"}
        self.stops("watchOS parts", watchos="")
        code, out = self.run_it(env=settings, watchos="")
        self.assertEqual(code, 0, out)
        out = self.stops("Signing & Capabilities", env=settings, build='error: Provisioning profile '
                         '"x" doesn\'t match the entitlements file\'s value for the com.apple.security.application-groups')
        self.assertNotIn("MeshRouterWatch", out)

    def test_an_empty_site_forgets_the_remembered_one(self):
        code, out = self.run_it()
        self.assertEqual(code, 0, out)
        code, out = self.run_it(env={"MESHROUTER_GATE_URL": ""})
        self.assertEqual(code, 0, out)
        self.assertIn("No website", out)
        self.assertIn("site=\n", self.saved.read_text())
        code, out = self.run_it(env={})
        self.assertIn("No website", out)

    def test_keeps_the_app_id_and_team_of_the_first_install(self):
        self.saved.parent.mkdir(parents=True)
        self.saved.write_text(f"site={SITE}\napp={APP}\nteam={TEAM}\n")
        self.stops("second, empty app", env={"MESHROUTER_APP_ID": "com.yourname.other"})
        self.stops("no longer signed in to the Apple ID", xcode_settings=teams("TEAM000002"))
        code, out = self.run_it(xcode_settings=teams(TEAM, "TEAM000002"))
        self.assertEqual(code, 0, out)

    def test_without_a_watch_the_iphone_still_gets_the_app(self):
        code, out = self.run_it(devices=[device("iPhone", PHONE)])
        self.assertEqual(code, 0, out)
        self.assertIn("No Watch found", out)
        self.assertIn("open the Watch app on the iPhone", out)

    def test_once_without_the_watch_app_or_a_ready_site(self):
        settings = {"MESHROUTER_APP_ID": APP, "MESHROUTER_GATE_URL": SITE}
        out = self.stops("MESHROUTER_NO_WATCH=1", build="error: No profiles for 'x.watchkitapp' were found")
        self.assertNotIn("Installed", out)
        code, out = self.run_it(env={**settings, "MESHROUTER_NO_WATCH": "1", "MESHROUTER_SITE_LATER": "1"}, site=[401, "{}"])
        self.assertEqual(code, 0, out)
        self.assertIn("no Watch app", out)
        self.assertIn("It opens until Monday", out)
        self.assertNotIn("NO_WATCH", self.saved.read_text())
        self.stops("Update your website first", site=[401, "{}"])

    def test_keeps_the_project_only_with_the_watch_app(self):
        settings = {"MESHROUTER_APP_ID": APP, "MESHROUTER_GATE_URL": SITE, "MESHROUTER_KEEP_PROJECT": "1"}
        code, out = self.run_it(env=settings)
        self.assertEqual(code, 0, out)
        self.assertIn("Using the project as it is", out)
        self.assertNotIn("expo prebuild", self.calls)
        code, out = self.run_it(env={**settings, "MESHROUTER_NO_WATCH": "1"})
        self.assertEqual(code, 0, out)
        self.assertIn("MESHROUTER_KEEP_PROJECT is ignored", out)
        self.assertIn("expo prebuild", self.calls)

    def certificate(self, unit, days="30"):
        done = subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", os.devnull, "-days", days,
                               "-subj", f"/CN=Apple Development: x/OU={unit}/O=x"], capture_output=True, text=True, check=True)
        return done.stdout

    def test_settings_that_can_not_be_read(self):
        settings = {"MESHROUTER_APP_ID": APP, "MESHROUTER_GATE_URL": SITE}
        one, two = self.certificate(TEAM), self.certificate("TEAM000002")
        self.assertIn("settings service of macOS does not answer", self.stops("Manage", "check", blind=True))
        out = self.stops("Several teams", "check", blind=True, certificates=one + two)
        self.assertIn("MESHROUTER_TEAM=TEAM000002", out)
        # Two certificates of one team are one team. The team is not printed.
        code, out = self.run_it("check", blind=True, certificates=one + one)
        self.assertEqual(code, 0, out)
        self.assertNotIn(TEAM, out)
        # Readable settings without a team yet.
        for settings_now in ({}, {"DVTDeveloperAccountManagerAppleIDLists": {"x": ["one"]}}):
            code, out = self.run_it("check", xcode_settings=settings_now, certificates=one)
            self.assertEqual(code, 0, out)
        # The certificate is enough, also when only Xcode itself reaches the account.
        code, out = self.run_it(blind=True, certificates=one, no_account=True)
        self.assertEqual(code, 0, out)
        self.assertIn(f"DEVELOPMENT_TEAM={TEAM}", self.calls)
        self.assertIn("Trying with what Xcode already made", out)
        # Now remembered, so no certificate is needed; a given team comes first.
        code, out = self.run_it(env={}, blind=True)
        self.assertEqual(code, 0, out)
        code, out = self.run_it(env={**settings, "MESHROUTER_TEAM": "TEAM000009"}, blind=True)
        self.assertEqual(code, 0, out)
        self.assertIn("DEVELOPMENT_TEAM=TEAM000009", self.calls)
        self.stops("Personal Team", blind=True, certificates=one, build="error: No Accounts: Add a new account")

    def test_a_watch_apple_does_not_know(self):
        code, out = self.run_it(watch_build="error: Unable to find a destination")
        self.assertEqual(code, 0, out)
        self.assertIn("Apple has not been told about your Watch", out)
        self.assertNotIn("Installed on the Watch", out)

    def test_build_problems_in_plain_words(self):
        for xcode, says in [
            ('error: No Account for Team "X".', "Xcode has to sign in again"),
            ('error: "x" cannot be registered to your development team because it is not available.', "another Apple ID"),
            ("error: Your maximum App ID limit has been reached", "This app needs 3"),
            ('error: Provisioning profile "x" doesn\'t match the entitlements file\'s value for the '
             "com.apple.security.application-groups entitlement.", "Xcode itself has to make"),
            ("error: something new", "something new"),
        ]:
            with self.subTest(says):
                out = self.stops(says, build=xcode)
                self.assertNotIn("devicectl device install", self.calls)
                self.assertFalse(self.saved.exists(), out)
        # A Watch problem before it is not the reason.
        out = self.stops("something new", build="error: something new", watch_build="error: No Account for Team")
        self.assertNotIn("sign in again", out)

    def test_never_installs_a_wrong_app(self):
        self.stops("aps-environment", rights={"aps-environment": "development"})
        self.assertNotIn("devicectl device install", self.calls)
        self.stops("Full Access", full_access=False)
        self.assertNotIn("devicectl device install", self.calls)

    def test_install_and_open_problems(self):
        out = self.stops("already has 3 apps", install="reached the maximum number of installed apps using a free developer profile")
        self.assertNotIn("Installed on", out)
        code, out = self.run_it(launch="invalid code signature")
        self.assertEqual(code, 0, out)
        self.assertIn("VPN & Device Management", out)


if __name__ == "__main__":
    unittest.main()
