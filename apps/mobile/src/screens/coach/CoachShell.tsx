import { useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { clearCoachSession, type CoachSession, type CohortClient } from "../../lib/coachApi";
import { CoachDashboardScreen } from "../CoachDashboardScreen";
import { CoachClientScreen } from "../CoachClientScreen";
import { CoachProgramsScreen } from "./CoachProgramsScreen";
import { CoachCallsScreen } from "./CoachCallsScreen";
import { CoachInboxScreen } from "./CoachInboxScreen";
import { CoachProfileScreen } from "./CoachProfileScreen";

type CoachTab = "home" | "programs" | "calls" | "inbox" | "profile";

const TABS: { key: CoachTab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: "home", label: "Home", icon: "grid-outline" },
  { key: "programs", label: "Programs", icon: "barbell-outline" },
  { key: "calls", label: "Calls", icon: "videocam-outline" },
  { key: "inbox", label: "Inbox", icon: "chatbubble-outline" },
  { key: "profile", label: "Profile", icon: "person-outline" },
];

interface CoachShellProps {
  session: CoachSession;
  onSignOut: () => void;
  themeMode?: ThemeMode;
}

/**
 * The coach app shell — bottom-tab navigation across every coach surface
 * (Home/roster, Programs, Calls, Inbox, Profile) plus the client drill-down,
 * mirroring the six views of the web coach dashboard. Owns all coach-side
 * navigation so App.tsx only needs to mount this once a coach is signed in.
 */
export function CoachShell({ session, onSignOut, themeMode = "dark" }: CoachShellProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();

  const [tab, setTab] = useState<CoachTab>("home");
  // The client drill-down floats above the tabs; tapping back returns to Home.
  const [client, setClient] = useState<CohortClient | null>(null);

  const handleSignOut = () => {
    void clearCoachSession();
    onSignOut();
  };

  if (client) {
    return (
      <CoachClientScreen
        session={session}
        client={client}
        onBack={() => setClient(null)}
        themeMode={themeMode}
      />
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.body}>
        {tab === "home" ? (
          <CoachDashboardScreen
            session={session}
            onOpenClient={setClient}
            onSignOut={handleSignOut}
            themeMode={themeMode}
          />
        ) : tab === "programs" ? (
          <CoachProgramsScreen session={session} themeMode={themeMode} />
        ) : tab === "calls" ? (
          <CoachCallsScreen session={session} themeMode={themeMode} />
        ) : tab === "inbox" ? (
          <CoachInboxScreen session={session} onOpenClient={setClient} themeMode={themeMode} />
        ) : (
          <CoachProfileScreen session={session} onSignOut={handleSignOut} themeMode={themeMode} />
        )}
      </View>

      <View style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        {TABS.map((t) => {
          const active = tab === t.key;
          return (
            <Pressable key={t.key} onPress={() => setTab(t.key)} style={styles.tabItem}>
              <Ionicons
                color={active ? theme.colors.primary : theme.colors.textMuted}
                name={t.icon}
                size={22}
              />
              <Text style={[styles.tabLabel, active ? styles.tabLabelActive : null]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const { colors } = theme;
  return StyleSheet.create({
    root: { backgroundColor: colors.background, flex: 1 },
    body: { flex: 1 },
    tabBar: {
      backgroundColor: colors.surface,
      borderTopColor: colors.borderSoft,
      borderTopWidth: 1,
      flexDirection: "row",
      paddingTop: 8,
    },
    tabItem: { alignItems: "center", flex: 1, gap: 3 },
    tabLabel: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 10,
      letterSpacing: 0.2,
    },
    tabLabelActive: { color: colors.primary, fontFamily: Platform.OS === "ios" ? F.bold : F.bold },
  });
}
