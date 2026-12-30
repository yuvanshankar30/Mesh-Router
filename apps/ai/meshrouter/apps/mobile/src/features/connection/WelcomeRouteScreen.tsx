import { useAtomValue } from "@effect/atom-react";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useGT, useMessages } from "gt-react-native";
import { Camera, CameraView } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import * as Device from "expo-device";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, StatusBar, StyleSheet, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { preloadWelcomeArt, WelcomeIntro } from "../../components/ui/WelcomeIntro";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { cn } from "../../lib/cn";
import * as Dialog from "../../components/ui/Dialog";
import { environmentCatalog } from "../../connection/catalog";
import { releaseLaunchSplashForWelcome } from "../../lib/launch-splash";
import { resetRootStack } from "../../lib/root-stack-reset";
import { NativeScrollEdgeEffectsContext } from "../../native/NativeScrollViewMarker";
import { PAGE_HEADER_SCROLL_EDGE_EFFECTS } from "../../native/scrollEdgeEffects";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { CONNECT_PROBLEMS, type ConnectProblem, leaveConnecting } from "../../gate/connectCode";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  connectToGate,
  gateSessionAtom,
  HAS_GATE_ADDRESS,
  hasWebsiteComputers,
  leaveWebsite,
  readKnownComputers,
} from "../../gate/session";
import { hasDirectComputerAtom } from "../../gate/directComputers";
import { accountSheetPresentedAtom } from "../layout/account-presentation";
import { createCodeScan } from "./codeScan";

// The welcome artwork and the native splash are opaque, so the page behind them matches their
// black or white rather than the theme's page colour.
const ART_BACKGROUND = { dark: "bg-black", light: "bg-white" } as const;

type Progress =
  | { readonly step: "start"; readonly problem?: ConnectProblem }
  | { readonly step: "scanning" }
  | { readonly step: "connecting" }
  | { readonly step: "waiting"; readonly number: string };

export function WelcomeRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation<NativeStackNavigationProp<ReactNavigation.RootParamList>>();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const accountPresented = useAtomValue(accountSheetPresentedAtom);
  const { colorScheme } = useControlTheme();
  const background = ART_BACKGROUND[colorScheme];
  const isSignedIn = useAtomValue(gateSessionAtom, (session) => session.state === "signed-in");
  const isSignedOut = useAtomValue(gateSessionAtom, (session) => session.state === "signed-out");
  const catalogReady = useAtomValue(environmentCatalog.catalogValueAtom, (value) => value.isReady);
  const hasDirectComputer = useAtomValue(hasDirectComputerAtom);
  // True when the person opened this screen themselves, over the computers they added. A screen
  // that opened before the saved computers were read was not opened by them.
  const [openedWithDirect] = useState(() => catalogReady && hasDirectComputer);
  const [progress, setProgress] = useState<Progress>({ step: "start" });
  const attempt = useRef<AbortController | null>(null);
  const [codeScan] = useState(createCodeScan);
  const waitingText = (number: string) =>
    gt`Your website should show ${{ number }}. Choose Connect there.`;

  function fail(problem: ConnectProblem) {
    setProgress({ step: "start", problem });
    AccessibilityInfo.announceForAccessibility(m(CONNECT_PROBLEMS[problem]));
  }

  function connect(text: string) {
    attempt.current?.abort();
    const controller = new AbortController();
    attempt.current = controller;
    setProgress({ step: "connecting" });
    void connectToGate(text, {
      name: Device.modelName ?? "",
      signal: controller.signal,
      onNumber: (number) => {
        setProgress({ step: "waiting", number });
        AccessibilityInfo.announceForAccessibility(waitingText(number));
      },
    })
      // Never log the error: it could carry the code.
      .catch((): ConnectProblem => "offline")
      .then((problem) => {
        if (controller.signal.aborted) return;
        if (problem) fail(problem);
        else setProgress({ step: "start" });
      });
  }

  // The app's own camera, not Apple's scanner sheet: `launchScanner` drops the error when the
  // camera fails to start, which leaves a sheet with no picture and nothing said.
  function scanCode() {
    void codeScan.open(Camera.requestCameraPermissionsAsync).then((problem) => {
      if (problem) return fail(problem);
      // Paste code may have started connecting while iOS was asking.
      setProgress((now) => (now.step === "start" ? { step: "scanning" } : now));
    });
  }

  function readCode({ data }: { readonly data: string }) {
    if (codeScan.first()) connect(data);
  }

  function pasteCode() {
    codeScan.first(); // From here on the camera has no say.
    Clipboard.getStringAsync().then(connect, () => fail("notCode"));
  }

  function cancel() {
    codeScan.first();
    attempt.current?.abort();
    setProgress({ step: "start" });
  }

  function confirmOwnComputersOnly() {
    void Dialog.confirm({
      title: gt`Use only my own computers`,
      message: gt`Remove your website's computers from this iPhone? Unsent messages for them are deleted.`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () => {
        leaveWebsite().catch((error: unknown) => {
          console.warn("[gate] could not remove the website's computers", error);
        });
      },
    });
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the screen stops the questions to the gate.
  useEffect(
    () => () =>
      leaveConnecting(attempt.current, appAtomRegistry.get(gateSessionAtom).state === "signed-in"),
    [],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React mounts Welcome before iOS presents it; hiding the launch splash before then shows what is under it.
  useEffect(
    () =>
      navigation.addListener("transitionEnd", (event) => {
        if (event.data.closing) return;
        releaseLaunchSplashForWelcome();
        uncoverSignOut?.();
      }),
    [navigation],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The gate answers outside this screen. Leave any link or subsequent sheet in control.
  useEffect(() => {
    // Connected: leaving this screen must no longer count as Cancel.
    if (isSignedIn) attempt.current = null;
    if (!accountPresented && focused && isSignedIn) navigation.goBack();
  }, [accountPresented, focused, isSignedIn, navigation]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the form over this screen saves the first computer; then there is something to show without a website.
  useEffect(() => {
    if (accountPresented || !focused || openedWithDirect || !hasDirectComputer) return;
    // A website's chats stay covered until its person signs in.
    if (isSignedIn || hasWebsiteComputers()) return;
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.dispatch(StackActions.replace("Home"));
  }, [accountPresented, focused, hasDirectComputer, isSignedIn, navigation, openedWithDirect]);

  if (isSignedIn) {
    return (
      <View className={cn("flex-1 items-center justify-center", background)}>
        <AppActivityIndicator />
      </View>
    );
  }

  return (
    <View className={cn("flex-1", background)}>
      {focused ? (
        <StatusBar barStyle={colorScheme === "dark" ? "light-content" : "dark-content"} />
      ) : null}
      {/* No bar here, so no line under one. */}
      <NativeScrollEdgeEffectsContext value={PAGE_HEADER_SCROLL_EDGE_EFFECTS}>
        <ScreenScrollView
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator={false}
          alwaysBounceVertical={false}
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            alignItems: "center",
            paddingTop: insets.top,
            paddingBottom: Math.max(insets.bottom, 20) + 24,
          }}
        >
          <WelcomeIntro>
            <Text
              accessibilityRole="header"
              className="text-center text-[32px] font-t3-semibold leading-[39px] text-foreground"
            >
              {gt`Welcome to ${{ product: "MeshRouter" }}`}
            </Text>
            <Text className="mt-3 max-w-[246px] text-center text-row-title text-foreground-muted">
              {gt`Connect to your own computer, or to your website.`}
            </Text>
            <View className="mt-6 w-full items-center gap-3">
              {progress.step === "start" || progress.step === "scanning" ? (
                <>
                  <Button
                    fullWidth
                    tone="primary"
                    label={gt`Add a computer`}
                    icon="desktopcomputer"
                    onPress={() => navigation.navigate("ConnectionsNew")}
                  />
                  <Text className="px-3 text-center text-row-detail text-foreground-muted">
                    {gt`On the computer, open ${{ product: "MeshRouter" }} and choose Connect a phone.`}
                    {"\n"}
                    {gt`No screen there? Run its link command.`}
                  </Text>
                  {HAS_GATE_ADDRESS ? (
                    <View className="mt-3 w-full items-center gap-3">
                      <Button
                        fullWidth
                        label={gt`Scan website code`}
                        icon="qrcode.viewfinder"
                        onPress={scanCode}
                      />
                      <Text className="px-3 text-center text-row-detail text-foreground-muted">
                        {gt`On your website, open Devices and choose Connect a device.`}
                      </Text>
                      {progress.step === "start" && progress.problem ? (
                        <Text className="text-center text-row-detail font-t3-medium text-foreground">
                          {m(CONNECT_PROBLEMS[progress.problem])}
                        </Text>
                      ) : null}
                      <Button
                        fullWidth
                        tone="text"
                        label={gt`Paste website code`}
                        onPress={pasteCode}
                      />
                    </View>
                  ) : null}
                  {isSignedOut && hasWebsiteComputers() ? (
                    <Button
                      fullWidth
                      tone="text"
                      label={gt`Use only my own computers`}
                      onPress={confirmOwnComputersOnly}
                    />
                  ) : null}
                  {openedWithDirect && !hasWebsiteComputers() ? (
                    <Button
                      fullWidth
                      tone="text"
                      label={gt`Close`}
                      onPress={() => navigation.goBack()}
                    />
                  ) : null}
                </>
              ) : (
                <>
                  {progress.step === "waiting" ? (
                    <Text className="mb-1 text-center text-row-title text-foreground">
                      {waitingText(progress.number)}
                    </Text>
                  ) : null}
                  <AppActivityIndicator />
                  <Button fullWidth label={gt`Cancel`} onPress={cancel} />
                </>
              )}
            </View>
          </WelcomeIntro>
        </ScreenScrollView>
      </NativeScrollEdgeEffectsContext>
      {/* Over the page, so the welcome animation does not play again on the way back. */}
      {progress.step === "scanning" && focused ? (
        <View
          accessibilityViewIsModal
          className={background}
          style={[
            StyleSheet.absoluteFill,
            { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 20) },
          ]}
        >
          <View className="flex-1 overflow-hidden bg-black">
            <CameraView
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={readCode}
              onMountError={() => {
                if (codeScan.first()) fail("noCamera");
              }}
              style={StyleSheet.absoluteFill}
            />
          </View>
          <View className="items-center gap-3 px-6 pt-3">
            <Text className="text-center text-row-detail text-foreground-muted">
              {gt`On your website, open Devices and choose Connect a device.`}
            </Text>
            <Button
              fullWidth
              label={gt`Paste website code`}
              icon="doc.on.doc"
              onPress={pasteCode}
            />
            <Button fullWidth tone="text" label={gt`Cancel`} onPress={cancel} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const SIGN_OUT_FADE_MS = 250;
// Bundled images decode in a few frames; the limits keep a failed decode or a stuck navigation
// from holding the cover.
const SIGN_OUT_PRELOAD_MS = 1_500;
const SIGN_OUT_COVER_MS = 4_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let uncoverSignOut: (() => void) | null = null;

/**
 * Signing out, or a session that ended, leaves the app with nothing it can reach, so it fades to
 * Welcome's background and opens Welcome behind it. Welcome's route cannot fade itself: a modal
 * cross-dissolve dims both screens over the black window.
 */
export function WelcomeAfterSignOut() {
  const session = useAtomValue(gateSessionAtom, (value) => value.state);
  const { colorScheme } = useControlTheme();
  const accountPresented = useAtomValue(accountSheetPresentedAtom);
  const hasDirectComputer = useAtomValue(hasDirectComputerAtom);
  // A phone with computers opened Home before the gate answered.
  const wasSignedIn = useRef(readKnownComputers() !== null);
  const [cover, setCover] = useState<"hidden" | "fading" | "ready">("hidden");
  const covering = cover !== "hidden";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the gate ends a session outside React; that starts the cover.
  useEffect(() => {
    if (session === "signed-in") wasSignedIn.current = true;
    if (session !== "signed-out") return;
    // With a computer of its own left, the app stays open.
    if (hasDirectComputer && !hasWebsiteComputers()) wasSignedIn.current = false;
    if (!wasSignedIn.current) return;
    wasSignedIn.current = false;
    setCover("fading");
  }, [hasDirectComputer, session]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the cover until Welcome reports its native presentation has finished.
  useEffect(() => {
    if (!covering) return;
    const uncover = () => setCover("hidden");
    uncoverSignOut = uncover;
    let cancelled = false;
    // Welcome's first frame must already hold the decoded artwork, as at launch.
    void Promise.all([
      Promise.race([preloadWelcomeArt(colorScheme).catch(() => {}), wait(SIGN_OUT_PRELOAD_MS)]),
      wait(SIGN_OUT_FADE_MS),
    ]).then(() => {
      if (!cancelled) setCover("ready");
    });
    const limit = setTimeout(uncover, SIGN_OUT_COVER_MS);
    return () => {
      cancelled = true;
      clearTimeout(limit);
      if (uncoverSignOut === uncover) uncoverSignOut = null;
    };
  }, [colorScheme, covering]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit cannot present Welcome until the account sheet has finished dismissing.
  useEffect(() => {
    if (cover !== "ready" || accountPresented) return;
    whenRootNavigationReady(() =>
      resetRootStack(rootNavigationRef, (state) => {
        const home = state.routes.find((route) => route.name === "Home") ?? { name: "Home" };
        return { ...state, index: 1, routes: [home, { name: "Welcome" }] };
      }),
    );
  }, [accountPresented, cover]);

  if (!covering) return null;
  return (
    <Animated.View
      entering={FadeIn.duration(SIGN_OUT_FADE_MS)}
      className={ART_BACKGROUND[colorScheme]}
      style={StyleSheet.absoluteFill}
    />
  );
}
