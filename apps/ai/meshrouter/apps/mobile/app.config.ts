import type { ExpoConfig } from "expo/config";

import { loadHostingSettings } from "../../scripts/lib/hosting-settings.ts";
import { loadRepoEnv } from "../../scripts/lib/public-config.ts";
import {
  dictationIds,
  KEYBOARD_CLASS,
  KEYBOARD_TARGET,
} from "./src/native/meshrouterDictationNames.ts";
import { fillNewEnv } from "../../packages/contracts/src/envNames.ts";

type AppVariant = "development" | "preview" | "production";

const repoEnv = loadRepoEnv();
fillNewEnv(repoEnv);
Object.assign(process.env, repoEnv);
// Expo's TypeScript setup otherwise installs `typescript` on every start; we typecheck with tsrs.
process.env.EXPO_NO_TYPESCRIPT_SETUP = "1";

// A hosted copy's settings file, when there is one, names the site and the app id.
const hosting = loadHostingSettings();
if (hosting) {
  if (repoEnv.MESHROUTER_GATE_URL && repoEnv.MESHROUTER_GATE_URL !== hosting.origin) {
    throw new Error("MESHROUTER_GATE_URL differs from the selected hosting settings.");
  }
  repoEnv.MESHROUTER_GATE_URL = hosting.origin;
  if (hosting.appBundleId) {
    repoEnv.MESHROUTER_APP_ID = hosting.appBundleId;
    repoEnv.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID = hosting.appBundleId;
  }
}

const APP_VARIANT = resolveAppVariant(repoEnv.APP_VARIANT);
const isIosPersonalTeamBuild = repoEnv.T3CODE_IOS_PERSONAL_TEAM === "1";
const runtimeVersionPolicy =
  process.env.MOBILE_VERSION_POLICY ??
  (APP_VARIANT === "development" ? "appVersion" : "fingerprint");

const personalTeamBundleIdentifier = repoEnv.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID?.trim();
const IOS_BUNDLE_IDENTIFIER_PATTERN = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

// Compiled into the native project. Observe's native side could dispatch to Expo's own ingest
// before observe.ts turns it off; `.invalid` never resolves (RFC 6761).
const observeEndpointUrl = "https://observe.invalid";

if (
  isIosPersonalTeamBuild &&
  (!personalTeamBundleIdentifier ||
    !IOS_BUNDLE_IDENTIFIER_PATTERN.test(personalTeamBundleIdentifier))
) {
  throw new Error(
    "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID must be a reverse-DNS identifier such as com.example.t3code when T3CODE_IOS_PERSONAL_TEAM=1.",
  );
}

const ASSETS = {
  appIcon: "./assets/meshrouter/icon.png",
  androidAdaptiveForeground: "./assets/meshrouter/android-foreground.png",
  androidAdaptiveBackgroundColor: "#161616",
  androidMonochromeIcon: "./assets/meshrouter/android-mark.png",
  androidNotificationIcon: "./assets/meshrouter/android-mark.png",
  androidNotificationColor: "#161616",
} as const;

const VARIANT_CONFIG = {
  development: {
    appName: "MeshRouter Dev",
    scheme: "meshrouter-dev",
    iosBundleIdentifier: "com.example.meshrouter.dev",
    androidPackage: "com.example.meshrouter.dev",
  },
  preview: {
    appName: "MeshRouter",
    scheme: "meshrouter-preview",
    iosBundleIdentifier: "com.example.meshrouter.preview",
    androidPackage: "com.example.meshrouter.preview",
  },
  production: {
    appName: "MeshRouter",
    scheme: "meshrouter",
    iosBundleIdentifier: "com.example.meshrouter",
    androidPackage: "com.example.meshrouter",
  },
} as const;

function resolveAppVariant(value: string | undefined): AppVariant {
  switch (value) {
    case "development":
    case "preview":
    case "production":
      return value;
    case undefined:
      return "production";
    default:
      throw new Error("APP_VARIANT must be development, preview, or production.");
  }
}

// A TestFlight or App Store build uses your own app id, which is not stored in this repo.
const ownBundleIdentifier =
  APP_VARIANT === "production" ? repoEnv.MESHROUTER_APP_ID?.trim() : undefined;
if (ownBundleIdentifier && !IOS_BUNDLE_IDENTIFIER_PATTERN.test(ownBundleIdentifier)) {
  throw new Error("MESHROUTER_APP_ID must be a reverse-DNS identifier.");
}

// App Store Connect takes a build only if its number is higher than the last one. The app, its
// extensions and the watch app all read this one.
const iosBuildNumber = repoEnv.MESHROUTER_BUILD_NUMBER?.trim() || "1";
if (!/^\d+(\.\d+){0,2}$/.test(iosBuildNumber)) {
  throw new Error("MESHROUTER_BUILD_NUMBER must be a number such as 42 or 1.2.3.");
}

const variant = VARIANT_CONFIG[APP_VARIANT];
const iosBundleIdentifier = isIosPersonalTeamBuild
  ? personalTeamBundleIdentifier!
  : (ownBundleIdentifier ?? variant.iosBundleIdentifier);

const dictation = dictationIds(iosBundleIdentifier);

const dmSansFonts = {
  regular: "@expo-google-fonts/dm-sans/400Regular/DMSans_400Regular.ttf",
  medium: "@expo-google-fonts/dm-sans/500Medium/DMSans_500Medium.ttf",
  bold: "@expo-google-fonts/dm-sans/700Bold/DMSans_700Bold.ttf",
} as const;

const mesloFonts = {
  regular: "./assets/fonts/MesloLGS-NF-Regular.ttf",
  bold: "./assets/fonts/MesloLGS-NF-Bold.ttf",
} as const;

const widgetsPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-widgets",
  {
    bundleIdentifier: `${iosBundleIdentifier}.widgets`,
    groupIdentifier: `group.${iosBundleIdentifier}`,
    enablePushNotifications: true,
    // Frequent updates need the iOS entitlement to avoid early throttling.
    frequentUpdates: true,
    enableAndroid: true,
    widgets: [
      {
        name: "SubscriptionUsage",
        displayName: "Subscription usage",
        description: "Subscription quotas from your connected MeshRouter computers.",
        ios: {
          configuration: {
            title: "Subscription usage",
            description:
              "Both shows Session and Weekly when available. The Lock Screen shows the tightest selected limit.",
            parameters: {
              codexPeriod: {
                title: "Codex limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: "Both", value: "auto" },
                  { name: "Session", value: "session" },
                  { name: "Weekly", value: "weekly" },
                ],
              },
              claudePeriod: {
                title: "Claude limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: "Both", value: "auto" },
                  { name: "Session", value: "session" },
                  { name: "Weekly", value: "weekly" },
                ],
              },
            },
          },
          supportedFamilies: [
            "systemSmall",
            "systemMedium",
            "systemLarge",
            "systemExtraLarge",
            "accessoryRectangular",
          ],
        },
        android: {
          minWidth: 250,
          minHeight: 180,
          minResizeWidth: 180,
          minResizeHeight: 130,
          targetCellWidth: 4,
          targetCellHeight: 3,
          resizeMode: "both",
          // The embedded layout renders before first launch; publishing replaces it with stored props.
          initialLayout: "./src/widgets/SubscriptionUsage.android.tsx",
        },
      },
      {
        name: "AgentActivity",
        displayName: "Agent Activity",
        description: "Shows the current state of active MeshRouter agents.",
        android: null,
        ios: {
          supportedFamilies: ["systemSmall", "systemMedium", "accessoryRectangular"],
          // Embeds the layout so the gallery preview and a new widget render
          // before the app has run once; the app replaces it on publish.
          initialLayout: "./src/widgets/AgentActivityWidget.tsx",
        },
      },
    ],
  },
];

const sharingPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-sharing",
  {
    ios: {
      // The share extension stays off in personal-team builds; the keyboard and its app group stay.
      enabled: !isIosPersonalTeamBuild,
      extensionBundleIdentifier: `${iosBundleIdentifier}.sharing`,
      appGroupId: `group.${iosBundleIdentifier}`,
      activationRule: {
        supportsText: true,
        supportsWebUrlWithMaxCount: 1,
        supportsImageWithMaxCount: 8,
        supportsMovieWithMaxCount: 8,
        supportsFileWithMaxCount: 8,
      },
    },
    android: {
      enabled: true,
      singleShareMimeTypes: ["*/*"],
      multipleShareMimeTypes: ["*/*"],
    },
  },
];

// Match iOS PostScript names on Android so RN and the native composer share fonts before runtime loading.

const microphonePermission =
  "Allow MeshRouter to use your microphone for voice input and video recording.";

const config: ExpoConfig = {
  name: variant.appName,
  slug: "meshrouter",
  platforms: ["ios", "android"],
  scheme: variant.scheme,
  version: "1.0.0",
  runtimeVersion: {
    // Skip costly fingerprinting on dev launches; preview and production OTAs require matching native projects.
    policy: runtimeVersionPolicy,
  },
  orientation: "portrait",
  icon: ASSETS.appIcon,
  userInterfaceStyle: "automatic",
  // This fork must never download MeshRouter's over-the-air updates.
  updates: {
    enabled: false,
  },
  ios: {
    icon: ASSETS.appIcon,
    supportsTablet: true,
    requireFullScreen: process.env.T3_SHOWCASE_CAPTURE_BUILD === "1",
    bundleIdentifier: iosBundleIdentifier,
    buildNumber: iosBuildNumber,
    // The app target's own required-reason APIs. CocoaPods adds what the libraries declare, and
    // plugins/withExtensionPrivacyManifests.cjs covers the extensions.
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyAccessedAPITypes: [
        {
          NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults",
          NSPrivacyAccessedAPITypeReasons: ["CA92.1", "1C8F.1"],
        },
        {
          NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryFileTimestamp",
          NSPrivacyAccessedAPITypeReasons: ["C617.1"],
        },
      ],
    },
    entitlements: {
      "keychain-access-groups": [`$(AppIdentifierPrefix)${iosBundleIdentifier}`],
    },
    infoPlist: {
      // For the native code that signs the watch app in.
      MeshRouterGateURL: repoEnv.MESHROUTER_GATE_URL ?? "https://meshrouter.example.com",
      UISupportedInterfaceOrientations: [
        "UIInterfaceOrientationPortrait",
        "UIInterfaceOrientationLandscapeLeft",
        "UIInterfaceOrientationLandscapeRight",
      ],
      NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: true,
      },
      NSLocalNetworkUsageDescription:
        "Allow MeshRouter to connect to your MeshRouter computers on your local network or tailnet.",
      // Built with the iOS 27 SDK, only view controllers can hide or style the status bar.
      UIViewControllerBasedStatusBarAppearance: true,
      // Apple's dictation runs on the iPhone and asks for nothing. iOS closes an app without this
      // text if it ever does ask.
      NSSpeechRecognitionUsageDescription:
        "Lets MeshRouter turn what you say into text on this iPhone.",
      NSPhotoLibraryAddUsageDescription:
        "Allow MeshRouter to save images and videos to your photo library.",
      // System picture in picture needs background audio to start and survive outside the app.
      UIBackgroundModes: ["audio"],
      ITSAppUsesNonExemptEncryption: false,
      // Capture builds disable multitasking because iPadOS otherwise ignores orientation requests.
      ...(process.env.T3_SHOWCASE_CAPTURE_BUILD === "1"
        ? {
            "UISupportedInterfaceOrientations~ipad": [
              "UIInterfaceOrientationPortrait",
              "UIInterfaceOrientationPortraitUpsideDown",
              "UIInterfaceOrientationLandscapeLeft",
              "UIInterfaceOrientationLandscapeRight",
            ],
          }
        : {}),
    },
  },
  android: {
    icon: ASSETS.appIcon,
    package: variant.androidPackage,
    ...(repoEnv.T3CODE_ANDROID_GOOGLE_SERVICES_FILE
      ? { googleServicesFile: repoEnv.T3CODE_ANDROID_GOOGLE_SERVICES_FILE }
      : {}),
    adaptiveIcon: {
      backgroundColor: ASSETS.androidAdaptiveBackgroundColor,
      foregroundImage: ASSETS.androidAdaptiveForeground,
      monochromeImage: ASSETS.androidMonochromeIcon,
    },
    // JS back dispatch needs RN's Android 16 shim and withAndroidPredictiveBackCompat on Android 13-15.
    predictiveBackGestureEnabled: true,
    // expo-sensors declares this for its pedometer, which the app does not use.
    blockedPermissions: ["android.permission.ACTIVITY_RECOGNITION"],
  },
  web: {
    favicon: ASSETS.appIcon,
  },
  plugins: [
    // Mods run in reverse order, so this is first to strip what expo-notifications and others add.
    ...(isIosPersonalTeamBuild ? ["./plugins/withoutIosPersonalTeamCapabilities.cjs"] : []),
    "./plugins/withExtensionPrivacyManifests.cjs",
    // MESHROUTER_NO_WATCH: for a free Apple ID that can't sign the watch app. See ops/install-iphone.sh.
    ...(repoEnv.MESHROUTER_NO_WATCH === "1" ? [] : ["./plugins/withWatchApp.cjs"]),
    ["./plugins/withLocalSpeech.cjs", { keyboard: KEYBOARD_TARGET }],
    // After the privacy manifests and the speech model, so that the keyboard exists when they are added.
    [
      "./plugins/withDictationKeyboard.cjs",
      {
        target: KEYBOARD_TARGET,
        principalClass: KEYBOARD_CLASS,
        bundleIdentifier: dictation.keyboard,
        appGroup: dictation.appGroup,
      },
    ],
    "expo-asset",
    [
      "expo-font",
      {
        ios: {
          fonts: [
            dmSansFonts.regular,
            dmSansFonts.medium,
            dmSansFonts.bold,
            mesloFonts.regular,
            mesloFonts.bold,
          ],
        },
        android: {
          fonts: [
            {
              fontFamily: "DMSans-Regular",
              fontDefinitions: [{ path: dmSansFonts.regular, weight: 400 }],
            },
            {
              fontFamily: "DMSans-Medium",
              fontDefinitions: [{ path: dmSansFonts.medium, weight: 500 }],
            },
            {
              fontFamily: "DMSans-Bold",
              // Android picks fallback glyphs (such as Vietnamese) at the requested weight, so bold text
              // asks for 700; the 400 entry lets a relative bold step (Typeface.BOLD) land on 700 too.
              fontDefinitions: [
                { path: dmSansFonts.bold, weight: 400 },
                { path: dmSansFonts.bold, weight: 700 },
              ],
            },
            {
              // One family for both weights, as on iOS, so fontWeight picks the bold file.
              fontFamily: "MesloLGS-NF-Regular",
              fontDefinitions: [
                { path: mesloFonts.regular, weight: 400 },
                { path: mesloFonts.bold, weight: 700 },
              ],
            },
          ],
        },
      },
    ],
    "expo-secure-store",
    "expo-sqlite",
    ...(isIosPersonalTeamBuild
      ? [sharingPlugin]
      : ["./plugins/withShareExtensionDisplayName.cjs", sharingPlugin]),
    [
      "expo-notifications",
      {
        icon: ASSETS.androidNotificationIcon,
        color: ASSETS.androidNotificationColor,
        mode: APP_VARIANT === "development" ? "development" : "production",
      },
    ],
    ["@clerk/expo", { theme: "./clerk-theme.json", appleSignIn: false }],
    "expo-web-browser",
    [
      "expo-quick-actions",
      {
        androidIcons: {
          shortcut_icon: {
            foregroundImage: ASSETS.androidAdaptiveForeground,
            backgroundColor: ASSETS.androidAdaptiveBackgroundColor,
          },
        },
      },
    ],
    [
      "expo-audio",
      {
        microphonePermission,
        recordAudioAndroid: true,
        enableBackgroundPlayback: true,
        enableBackgroundRecording: false,
      },
    ],
    [
      "expo-camera",
      {
        cameraPermission:
          "Allow MeshRouter to use your camera to scan the code from your website, and to capture photos and videos to attach.",
        microphonePermission,
        barcodeScannerEnabled: true,
        recordAudioAndroid: true,
      },
    ],
    [
      "expo-image-picker",
      {
        // Apple rejects an upload that links the photo library without this text.
        photosPermission:
          "Allow MeshRouter to choose photos and videos from your library to attach them.",
        // `false` makes this plugin add RECORD_AUDIO to blockedPermissions, breaking Android dictation.
        microphonePermission,
      },
    ],
    [
      "expo-splash-screen",
      {
        backgroundColor: "#ffffff",
        dark: {
          // The dark theme's page color, so a dark start never shows black first.
          backgroundColor: "#191919",
        },
        // The welcome animation starts from this exact frame (WelcomeIntro). The legacy
        // full-screen mode is the only way to fit it to the screen width.
        ios: {
          image: "./assets/splash/welcome-light.png",
          resizeMode: "contain",
          enableFullScreenImage_legacy: true,
          dark: {
            image: "./assets/splash/welcome-dark.png",
            backgroundColor: "#191919",
          },
        },
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          minSdkVersion: 24,
          // SDK 58 lacks Kotlin 2.3's runtime-inert annotation. R8 needs explicit InputMerger constructors for widgets.
          extraProguardRules: [
            "-dontwarn kotlin.MustUseReturnValues",
            "-keep class * extends androidx.work.InputMerger { <init>(); }",
          ].join("\n"),
        },
        ios: {
          deploymentTarget: "18.0",
          // AppCheckCore 11.3+ includes Swift and needs module maps for these Objective-C dependencies.
          extraPods: [
            { name: "GoogleUtilities", modular_headers: true },
            { name: "RecaptchaInterop", modular_headers: true },
          ],
        },
      },
    ],
    "./plugins/withIosCocoaPodsUuidCache.cjs",
    // Compile out the unused pedometer to avoid an iOS motion purpose string.
    ["expo-sensors", { motionPermission: false }],
    // Mods run in reverse order; expo-widgets must create and wipe the target before assets are added.
    ...(!isIosPersonalTeamBuild ? ["./plugins/withWidgetLogoAsset.cjs", widgetsPlugin] : []),
    "./plugins/withAndroidNetworkSecurityConfig.cjs",
    "./plugins/withAndroidOptionalHardwareFeatures.cjs",
    "./plugins/withAndroidGradleHeap.cjs",
    "./plugins/withAndroidInputBackground.cjs",
    "./plugins/withAndroidModernPopupMenu.cjs",
    "./plugins/withAndroidModernAlertDialog.cjs",
    "./plugins/withAndroidPredictiveBackCompat.cjs",
    // MainActivity mods run in reverse order; extend the tablet-orientation override.
    "./plugins/withAndroidWindowDisplayMetrics.cjs",
    "./plugins/withAndroidTabletOrientation.cjs",
    "./plugins/withAndroidFreshLaunchIntent.cjs",
  ],
  extra: {
    appVariant: APP_VARIANT,
    iosPersonalTeamBuild: isIosPersonalTeamBuild,
    gateUrl: repoEnv.MESHROUTER_GATE_URL ?? "https://meshrouter.example.com",
    // MeshRouter Connect and telemetry are off: no relay, Clerk or traces endpoint, whatever the env says.
    relay: {
      url: null,
    },
    clerk: {
      publishableKey: null,
      jwtTemplate: null,
    },
    observability: {
      tracesUrl: null,
      tracesDataset: null,
      tracesToken: null,
    },
    eas: {
      observe: { endpointUrl: observeEndpointUrl },
    },
  },
  experiments: {
    // Metro only runs babel-plugin-react-compiler when this is set; see src/reactCompilerCoverage.test.ts.
    reactCompiler: true,
  },
};

export default config;
