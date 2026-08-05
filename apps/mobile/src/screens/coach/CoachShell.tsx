import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Notifications from "expo-notifications";

import { getTheme, type ThemeMode } from "../../theme";
import { useHardwareBackHandler } from "../../hooks/useHardwareBackHandler";
import { useScreenTopInset } from "../../lib/appInsets";
import { findRosterClientMatch } from "../../lib/coachWelcome";
import {
  clearCoachSession,
  coachHasCompletedOnboarding,
  getClientDeepDive,
  getCohort,
  refreshCoachProfile,
  type CoachChatRoom,
  type CoachSession,
  type CoachProgram,
  type CohortClient,
} from "../../lib/coachApi";
import { CoachDashboardScreen } from "../CoachDashboardScreen";
import { CoachClientScreen } from "../CoachClientScreen";
import { CoachChatScreen, clearCoachDirectThreadCache } from "./CoachChatScreen";
import { CoachClientsScreen } from "./CoachClientsScreen";
import { CoachProgramsScreen } from "./CoachProgramsScreen";
import { CoachCallsScreen } from "./CoachCallsScreen";
import { CoachInboxScreen } from "./CoachInboxScreen";
import { CoachOnboardingGateScreen } from "./CoachOnboardingGateScreen";
import { CoachProfileScreen } from "./CoachProfileScreen";
import { CoachRoomChatScreen, clearCoachRoomThreadCache } from "./CoachRoomChatScreen";

type CoachTab = "home" | "clients" | "programs" | "calls" | "inbox" | "profile";
type ClientTab = "intake" | "about" | "program" | "logs" | "checkins";

function TabPanel({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <View
      style={{ flex: 1, display: active ? "flex" : "none" }}
      pointerEvents={active ? "auto" : "none"}
    >
      {children}
    </View>
  );
}

/** Primary tabs only — Calls via Overview “Go live”, Profile via Overview header. */
const TABS: {
  key: Exclude<CoachTab, "calls" | "profile">;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}[] = [
  { key: "home", label: "Overview", icon: "grid-outline", activeIcon: "grid" },
  { key: "clients", label: "Clients", icon: "people-outline", activeIcon: "people" },
  { key: "programs", label: "Programs", icon: "barbell-outline", activeIcon: "barbell" },
  { key: "inbox", label: "Inbox", icon: "chatbubble-outline", activeIcon: "chatbubble" },
];

interface CoachShellProps {
  session: CoachSession;
  onSignOut: () => void;
  themeMode?: ThemeMode;
}

/**
 * Coach app shell — 4 primary tabs (Home, Clients, Programs, Inbox).
 * Calls and Profile open from Overview as secondary surfaces.
 */
export function CoachShell({ session, onSignOut, themeMode = "dark" }: CoachShellProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Coach surface has no per-screen top handling — pad the shell once so every
  // tab and overlay clears the status bar on iOS. Android reserves top chrome
  // in the root SafeAreaView; this hook only adds the visual gap.
  const topInset = useScreenTopInset(12);
  const isDark = theme.mode === "dark";
  const sideInset = Math.max(12, Math.min(28, Math.round(width * 0.055)));
  const bottomInset = Math.max(insets.bottom, Platform.OS === "ios" ? 10 : 8) + 8;

  const inactiveColor = isDark
    ? "rgba(255, 255, 255, 0.72)"
    : "rgba(20, 25, 45, 0.62)";
  const activeColor = isDark ? "#FFFFFF" : theme.colors.textPrimary;

  const [tab, setTab] = useState<CoachTab>("home");
  const [mountedTabs, setMountedTabs] = useState<Record<CoachTab, boolean>>({
    home: true,
    clients: false,
    programs: false,
    calls: false,
    inbox: false,
    profile: false,
  });
  const [client, setClient] = useState<CohortClient | null>(null);
  const [clientInitialTab, setClientInitialTab] = useState<ClientTab>("intake");
  const [chatClient, setChatClient] = useState<CohortClient | null>(null);
  const [chatRoom, setChatRoom] = useState<CoachChatRoom | null>(null);
  const [programWizardActive, setProgramWizardActive] = useState(false);
  const [pendingReviewClientId, setPendingReviewClientId] = useState<string | null>(null);
  const [pendingEditProgram, setPendingEditProgram] = useState<{
    client: CohortClient;
    program: CoachProgram;
  } | null>(null);
  // null = still checking; false = must finish web setup; true = ok to use shell
  const [onboardingReady, setOnboardingReady] = useState<boolean | null>(
    () =>
      session.profile && "onboarded_at" in session.profile
        ? coachHasCompletedOnboarding(session.profile)
        : null,
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const profile = await refreshCoachProfile(session.token);
        if (!cancelled) {
          setOnboardingReady(coachHasCompletedOnboarding(profile));
        }
      } catch {
        // If profile fetch fails, keep any login-known status; otherwise allow
        // through only when the stored session already has onboarded_at.
        if (!cancelled) {
          setOnboardingReady((prev) =>
            prev != null ? prev : coachHasCompletedOnboarding(session.profile),
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Intentionally once per session token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token]);

  const handleOnboardingCheckAgain = useCallback(async () => {
    const profile = await refreshCoachProfile(session.token);
    const done = coachHasCompletedOnboarding(profile);
    setOnboardingReady(done);
    return done;
  }, [session.token]);

  useHardwareBackHandler(() => {
    if (client) {
      setClient(null);
      setClientInitialTab("intake");
      return true;
    }
    if (chatClient) {
      setChatClient(null);
      return true;
    }
    if (chatRoom) {
      setChatRoom(null);
      return true;
    }
    if (tab === "calls" || tab === "profile") {
      setTab("home");
      return true;
    }
    return false;
  });

  const openClientById = useCallback(
    async (clientId: string, initialTab: ClientTab = "intake") => {
      try {
        const overview = await getCohort(session.token);
        let match = overview.clients.find((row) => row.id === clientId);
        if (!match) {
          const deep = await getClientDeepDive(session.token, clientId);
          match =
            findRosterClientMatch(overview.clients, deep.client as CohortClient) ??
            (deep.client as CohortClient);
        }
        setClientInitialTab(initialTab);
        setClient(match);
        setTab("clients");
      } catch {
        /* best-effort deep link */
      }
    },
    [session.token],
  );

  const openPlanReview = useCallback((clientId: string) => {
    setPendingReviewClientId(clientId);
    setTab("programs");
  }, []);

  useEffect(() => {
    setMountedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
  }, [tab]);

  useEffect(() => {
    const openFromPush = (data: Record<string, unknown> | undefined) => {
      if (!data) return;
      if (
        data.type === "coaching_launch_calendar" ||
        data.kind === "launch_calendar" ||
        data.kind === "coach-launch-calendar"
      ) {
        setTab("home");
        return;
      }
      const clientId = typeof data.client_id === "string" ? data.client_id.trim() : "";
      if (!clientId) return;
      if (data.type === "coaching_weekly_checkin") {
        void openClientById(clientId, "checkins");
        return;
      }
      if (data.type === "coaching_workout_completed") {
        void openClientById(clientId, "logs");
        return;
      }
      if (data.type === "coaching_plan_needs_review") {
        openPlanReview(clientId);
      }
    };

    void Notifications.getLastNotificationResponseAsync().then((response) => {
      openFromPush(response?.notification?.request?.content?.data as Record<string, unknown>);
    });

    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      openFromPush(response.notification.request.content.data as Record<string, unknown>);
    });
    return () => sub.remove();
  }, [openClientById, openPlanReview]);

  const openClientChat = useCallback((client: CohortClient) => {
    setTab("inbox");
    setChatClient(client);
  }, []);

  const handleSignOut = () => {
    clearCoachDirectThreadCache();
    clearCoachRoomThreadCache();
    void clearCoachSession();
    void import("../../lib/notifications").then(({ cancelLaunchCalendarReminders }) =>
      cancelLaunchCalendarReminders(),
    );
    onSignOut();
  };

  const overlayActive = Boolean(chatRoom || chatClient || client);
  const showTabBar = !programWizardActive && !overlayActive;

  if (onboardingReady === null) {
    return (
      <View style={[styles.root, styles.gateLoading, { paddingTop: topInset }]}>
        <ActivityIndicator color={theme.colors.primary} size="large" />
      </View>
    );
  }

  if (!onboardingReady) {
    return (
      <CoachOnboardingGateScreen
        coachName={session.profile?.name || session.profile?.brand_name}
        onCheckAgain={handleOnboardingCheckAgain}
        onSignOut={handleSignOut}
        themeMode={themeMode}
      />
    );
  }

  const tabRow = (
    <View style={styles.row}>
      {TABS.map((t) => {
        const active = tab === t.key;
        const iconColor = active ? activeColor : inactiveColor;
        return (
          <Pressable
            key={t.key}
            accessibilityLabel={t.label}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => setTab(t.key)}
            style={({ pressed }) => [styles.item, pressed ? styles.itemPressed : null]}
            hitSlop={4}
          >
            <View style={[styles.iconWrap, active ? styles.iconWrapActive : null]}>
              <Ionicons
                color={iconColor}
                name={active ? t.activeIcon : t.icon}
                size={24}
              />
            </View>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <View style={[styles.root, { paddingTop: topInset }]}>
      <View style={styles.body}>
        {mountedTabs.home ? (
          <TabPanel active={tab === "home"}>
            <CoachDashboardScreen
              session={session}
              onOpenClientById={(clientId, initialTab = "intake") => {
                void openClientById(clientId, initialTab);
              }}
              onOpenPlanReview={openPlanReview}
              onOpenClientChat={openClientChat}
              onGoLive={() => setTab("calls")}
              onOpenInbox={() => setTab("inbox")}
              onOpenPrograms={() => setTab("programs")}
              onOpenClients={() => setTab("clients")}
              onOpenProfile={() => setTab("profile")}
              themeMode={themeMode}
            />
          </TabPanel>
        ) : null}
        {mountedTabs.clients ? (
          <TabPanel active={tab === "clients"}>
            <CoachClientsScreen
              session={session}
              onOpenClient={(row) => {
                setClientInitialTab("intake");
                setClient(row);
              }}
              themeMode={themeMode}
            />
          </TabPanel>
        ) : null}
        {mountedTabs.programs ? (
          <TabPanel active={tab === "programs"}>
            <CoachProgramsScreen
              session={session}
              themeMode={themeMode}
              initialReviewClientId={pendingReviewClientId}
              onInitialReviewHandled={() => setPendingReviewClientId(null)}
              initialEditProgram={pendingEditProgram}
              onInitialEditHandled={() => setPendingEditProgram(null)}
              onProgramWizardActiveChange={setProgramWizardActive}
            />
          </TabPanel>
        ) : null}
        {mountedTabs.calls ? (
          <TabPanel active={tab === "calls"}>
            <CoachCallsScreen session={session} themeMode={themeMode} />
          </TabPanel>
        ) : null}
        {mountedTabs.inbox ? (
          <TabPanel active={tab === "inbox"}>
            <CoachInboxScreen
              session={session}
              onOpenClient={setChatClient}
              onOpenRoom={setChatRoom}
              themeMode={themeMode}
            />
          </TabPanel>
        ) : null}
        {mountedTabs.profile ? (
          <TabPanel active={tab === "profile"}>
            <CoachProfileScreen session={session} onSignOut={handleSignOut} themeMode={themeMode} />
          </TabPanel>
        ) : null}
      </View>

      {chatRoom ? (
        <View style={styles.overlay}>
          <CoachRoomChatScreen
            key={chatRoom.id}
            session={session}
            room={chatRoom}
            onBack={() => setChatRoom(null)}
            themeMode={themeMode}
          />
        </View>
      ) : null}

      {chatClient ? (
        <View style={styles.overlay}>
          <CoachChatScreen
            key={chatClient.id}
            session={session}
            client={chatClient}
            onBack={() => setChatClient(null)}
            themeMode={themeMode}
          />
        </View>
      ) : null}

      {client ? (
        <View style={styles.overlay}>
          <CoachClientScreen
            session={session}
            client={client}
            initialTab={clientInitialTab}
            onBack={() => {
              setClient(null);
              setClientInitialTab("intake");
            }}
            onOpenChat={(row) => {
              setClient(null);
              setClientInitialTab("intake");
              setChatClient(row);
            }}
            onEditProgram={(program) => {
              setPendingEditProgram({ client, program });
              setClient(null);
              setClientInitialTab("intake");
              setMountedTabs((current) => ({ ...current, programs: true }));
              setTab("programs");
            }}
            themeMode={themeMode}
          />
        </View>
      ) : null}

      {showTabBar ? (
      <View
        style={[styles.shell, { left: sideInset, right: sideInset, bottom: bottomInset }]}
        pointerEvents="box-none"
      >
        {Platform.OS === "ios" ? (
          <BlurView
            intensity={72}
            tint={isDark ? "dark" : "light"}
            style={styles.blurContainer}
          >
            <View style={styles.glassTint} pointerEvents="none" />
            {tabRow}
          </BlurView>
        ) : (
          <View style={styles.androidPill}>
            <View style={styles.glassTint} pointerEvents="none" />
            {tabRow}
          </View>
        )}
      </View>
      ) : null}
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const isDark = theme.mode === "dark";
  const pillBorderColor = isDark
    ? "rgba(255, 255, 255, 0.18)"
    : "rgba(15, 23, 42, 0.1)";
  const pillFill = isDark
    ? "rgba(42, 42, 44, 0.58)"
    : "rgba(255, 255, 255, 0.72)";

  return StyleSheet.create({
    root: { backgroundColor: theme.colors.background, flex: 1 },
    gateLoading: { alignItems: "center", justifyContent: "center" },
    body: { flex: 1 },
    overlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: theme.colors.background,
      zIndex: 30,
    },
    shell: {
      position: "absolute",
      zIndex: 40,
      borderRadius: 999,
      overflow: "hidden",
      ...(Platform.OS === "android"
        ? {
            backgroundColor: pillFill,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: pillBorderColor,
            elevation: 10,
          }
        : {
            backgroundColor: "transparent",
            shadowColor: "#000000",
            shadowOpacity: isDark ? 0.38 : 0.14,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 10 },
          }),
    },
    blurContainer: {
      overflow: "hidden",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: pillBorderColor,
    },
    androidPill: {
      overflow: "hidden",
    },
    glassTint: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: Platform.OS === "ios" ? pillFill : "transparent",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 10,
      paddingVertical: 13,
    },
    item: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      minWidth: 0,
    },
    itemPressed: {
      opacity: 0.72,
      ...(Platform.OS === "ios" ? { transform: [{ scale: 0.97 }] } : null),
    },
    iconWrap: {
      width: 48,
      height: 44,
      borderRadius: 14,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "transparent",
    },
    iconWrapActive: {
      backgroundColor: isDark
        ? "rgba(255, 255, 255, 0.16)"
        : "rgba(15, 23, 42, 0.08)",
    },
  });
}
