import "@/global.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import "react-native-reanimated";
import { Platform } from "react-native";
import "@/lib/_core/nativewind-pressable";
import { ThemeProvider } from "@/lib/theme-provider";
import { StudioSettingsProvider } from "@/lib/studio-settings";
import { WorkspaceProvider } from "@/lib/workspace-context";
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import type { EdgeInsets, Metrics, Rect } from "react-native-safe-area-context";

import { trpc, createTRPCClient } from "@/lib/trpc";
import { initManusRuntime, subscribeSafeAreaInsets } from "@/lib/_core/manus-runtime";
import { usePushNotifications } from "@/hooks/use-push-notifications";
import { initCrashReporter } from "@/components/crash-reporting/crash-reporter";
import { useAdminAutoSetup } from "@/lib/use-admin-autosetup";
import { useAdminAutonomousAgent } from "@/lib/use-admin-autonomous-agent";
import { useAdminFullIntegration } from "@/lib/use-admin-full-integration";
import { DesignThemeProfileSync } from "@/lib/design-theme-profile-sync";
import { getSessionToken } from "@/lib/_core/auth";
import { setBackendSessionTokenProvider } from "@/lib/cybersarah-backend-client";

setBackendSessionTokenProvider(getSessionToken);

const DEFAULT_WEB_INSETS: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const DEFAULT_WEB_FRAME: Rect = { x: 0, y: 0, width: 0, height: 0 };

export const unstable_settings = {
  anchor: "(tabs)",
};

export default function RootLayout() {
  initCrashReporter();
  usePushNotifications();

  const initialInsets = initialWindowMetrics?.insets ?? DEFAULT_WEB_INSETS;
  const initialFrame = initialWindowMetrics?.frame ?? DEFAULT_WEB_FRAME;

  const [insets, setInsets] = useState<EdgeInsets>(initialInsets);
  const [frame, setFrame] = useState<Rect>(initialFrame);

  // Initialize Manus runtime for cookie injection from parent container
  useEffect(() => {
    initManusRuntime();
  }, []);

  // Sprint 73 DIAGNOSE-Build: Signal an das Diagnose-Overlay im +html.tsx,
  // dass React erfolgreich gemountet hat (WebView-Diagnose weisser Screen).
  useEffect(() => {
    // Sprint 160: __csMounted bleibt fuer das Diagnose-Overlay (+html.tsx)
    // erhalten. Das Ausblenden der Startup-Shell passiert NICHT mehr hier,
    // sondern in ThemeProvider — erst wenn die gespeicherte Design-Wahl aus
    // AsyncStorage geladen ist, damit kein Standarddesign aufblitzt.
    if (Platform.OS === "web" && typeof window !== "undefined") {
      (window as unknown as { __csMounted?: boolean }).__csMounted = true;
    }
  }, []);

  const handleSafeAreaUpdate = useCallback((metrics: Metrics) => {
    setInsets(metrics.insets);
    setFrame(metrics.frame);
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const unsubscribe = subscribeSafeAreaInsets(handleSafeAreaUpdate);
    return () => unsubscribe();
  }, [handleSafeAreaUpdate]);

  // Create clients once and reuse them
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Disable automatic refetching on window focus for mobile
            refetchOnWindowFocus: false,
            // Retry failed requests once
            retry: 1,
          },
        },
      }),
  );
  const [trpcClient] = useState(() => createTRPCClient());

  // Ensure minimum 8px padding for top and bottom on mobile
  const providerInitialMetrics = useMemo(() => {
    const metrics = initialWindowMetrics ?? { insets: initialInsets, frame: initialFrame };
    return {
      ...metrics,
      insets: {
        ...metrics.insets,
        top: Math.max(metrics.insets.top, 16),
        bottom: Math.max(metrics.insets.bottom, 12),
      },
    };
  }, [initialInsets, initialFrame]);

  const content = (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Sprint 73 FIX: trpc.Provider/QueryClientProvider muessen den Baum
          umschliessen, BEVOR StudioSettingsProvider gerendert wird - dieser
          ruft trpc.useUtils() auf. War die Reihenfolge vertauscht, wirft
          React beim Mount "Unable to find tRPC Context" -> Absturz vor dem
          ersten Paint -> dauerhaft weisser WebView-Screen. */}
      <trpc.Provider client={trpcClient} queryClient={queryClient}>
        <QueryClientProvider client={queryClient}>
          <StudioSettingsProvider>
            <AdminAutonomyBootstrap />
            <DesignThemeProfileSync />
            <WorkspaceProvider>
            {/* Default to hiding native headers so raw route segments don't appear (e.g. "(tabs)", "products/[id]"). */}
            {/* If a screen needs the native header, explicitly enable it and set a human title via Stack.Screen options. */}
            {/* in order for ios apps tab switching to work properly, use presentation: "fullScreenModal" for login page, whenever you decide to use presentation: "modal*/}
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="onboarding" />
              {/* Sprint 373: Login-Bereich als Einstieg der App — das Gate leitet hierher. */}
              <Stack.Screen name="login" />
              <Stack.Screen name="oauth/callback" />
            </Stack>
            <StatusBar style="auto" />
            </WorkspaceProvider>
          </StudioSettingsProvider>
        </QueryClientProvider>
      </trpc.Provider>
    </GestureHandlerRootView>
  );

  const shouldOverrideSafeArea = Platform.OS === "web";

  if (shouldOverrideSafeArea) {
    return (
      <ThemeProvider>
        <SafeAreaProvider initialMetrics={providerInitialMetrics}>
          <SafeAreaFrameContext.Provider value={frame}>
            <SafeAreaInsetsContext.Provider value={insets}>
              {content}
            </SafeAreaInsetsContext.Provider>
          </SafeAreaFrameContext.Provider>
        </SafeAreaProvider>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <SafeAreaProvider initialMetrics={providerInitialMetrics}>{content}</SafeAreaProvider>
    </ThemeProvider>
  );
}

/** Startet die idempotente Admin-Konfiguration unabhängig vom aktuell sichtbaren Screen. */
function AdminAutonomyBootstrap() {
  const accountQuery = trpc.account.me.useQuery(undefined, { retry: false });
  useAdminAutoSetup(accountQuery.data ?? null);
  // Sprint 142: Autonomer System-Agent — scannt, analysiert und behebt
  // nach dem Admin-Login selbststaendig, bis das System wieder gruen ist.
  useAdminAutonomousAgent(accountQuery.data ?? null);
  // Sprint 149: Alle Rechte/Tools/Anbindungen (Router, GitHub-Token, Design,
  // Repository) nach dem Admin-Login GLOBAL integrieren — auf jedem Screen,
  // inklusive Superagent-Tab und Entwicklungs-Chat, ohne manuelle Klicks.
  useAdminFullIntegration(accountQuery.data ?? null);
  return null;
}
