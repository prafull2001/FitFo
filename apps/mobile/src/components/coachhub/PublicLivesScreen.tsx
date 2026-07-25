import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { COACHING_PAGE, createCoachingPageStyles } from "../coaching/coachingTabStyles";
import { getPublicLiveSessions, type CoachingLiveSession } from "../../lib/api";
import {
  liveSessionCalendarInputFromCoachingSession,
  syncUpcomingLiveSessionsToCalendar,
} from "../../lib/liveSessionCalendarSync";
import { HubScreenHeader } from "./HubScreenHeader";
import { LiveStreamViewerScreen } from "./LiveStreamViewerScreen";
import { PublicLiveSessionCard } from "./PublicLiveSessionCard";

function stubPublicLiveSession(sessionId: string): CoachingLiveSession {
  return {
    id: sessionId,
    coach_id: "",
    title: null,
    description: null,
    status: "live",
    scheduled_start_at: null,
    scheduled_end_at: null,
    join_url: null,
    replay_url: null,
    is_public: true,
    coach_handle: null,
    coach_name: null,
    community_path: null,
  };
}

interface PublicLivesScreenProps {
  accessToken: string;
  themeMode: ThemeMode;
  onBack: () => void;
  /** Deep link from push — open viewer immediately without waiting on the list. */
  initialSessionId?: string | null;
  onInitialSessionConsumed?: () => void;
  username?: string | null;
  onSaveUsername?: (username: string) => Promise<void>;
  usernameChangedAt?: string | null;
}

export function PublicLivesScreen({
  accessToken,
  themeMode,
  onBack,
  initialSessionId,
  onInitialSessionConsumed,
  username = null,
  onSaveUsername,
  usernameChangedAt = null,
}: PublicLivesScreenProps) {
  const theme = getTheme(themeMode);
  const shared = createCoachingPageStyles(theme);
  const s = createStyles(themeMode);

  const [sessions, setSessions] = useState<CoachingLiveSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewerSession, setViewerSession] = useState<CoachingLiveSession | null>(null);

  const load = useCallback(
    (quiet = false) => {
      if (!quiet) setLoading(true);
      return getPublicLiveSessions(accessToken)
        .then((next) => {
          setSessions(next);
          setError(null);
        })
        .catch((e: unknown) =>
          setError(e instanceof Error ? e.message : "Couldn't load public lives."),
        )
        .finally(() => {
          setLoading(false);
          setRefreshing(false);
        });
    },
    [accessToken],
  );

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(true), 15000);
    return () => clearInterval(id);
  }, [load]);

  useEffect(() => {
    const sessionId = initialSessionId?.trim();
    if (!sessionId) return;
    setViewerSession((current) => current ?? stubPublicLiveSession(sessionId));
    onInitialSessionConsumed?.();
  }, [initialSessionId, onInitialSessionConsumed]);

  useEffect(() => {
    if (loading) return;
    const inputs = sessions
      .filter((session) => session.status === "scheduled")
      .map((session) => liveSessionCalendarInputFromCoachingSession(session))
      .filter((row): row is NonNullable<typeof row> => row != null);
    if (inputs.length === 0) return;
    void syncUpcomingLiveSessionsToCalendar(inputs, { requestPermission: true });
  }, [loading, sessions]);

  useEffect(() => {
    if (!viewerSession) return;
    const fresh = sessions.find((row) => row.id === viewerSession.id);
    if (fresh) setViewerSession(fresh);
  }, [sessions, viewerSession?.id]);

  useEffect(() => {
    if (!viewerSession) return;
    if (!sessions.some((row) => row.id === viewerSession.id)) {
      setViewerSession(null);
    }
  }, [sessions, viewerSession]);

  if (viewerSession) {
    return (
      <LiveStreamViewerScreen
        accessToken={accessToken}
        session={viewerSession}
        coachName={viewerSession.coach_name || viewerSession.title || "FitFo Live"}
        themeMode={themeMode}
        onBack={() => setViewerSession(null)}
        isPublic
        onSaveUsername={onSaveUsername}
        username={username}
        usernameChangedAt={usernameChangedAt}
      />
    );
  }

  return (
    <View style={s.container}>
      <HubScreenHeader themeMode={themeMode} title="Live" onBack={onBack} />
      <ScrollView
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load(true);
            }}
            tintColor={theme.colors.primary}
          />
        }
      >
        <View style={[shared.header, s.headerSpacing]}>
          <Text style={shared.eyebrow}>Public streams</Text>
          <Text style={shared.title}>Watch live</Text>
          <Text style={shared.subtitle}>
            Free coaching lives, no subscription needed. Jump in while a coach is on air.
          </Text>
        </View>

        {loading && sessions.length === 0 ? (
          <View style={s.center}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : error && sessions.length === 0 ? (
          <View style={s.empty}>
            <Ionicons color={theme.colors.textMuted} name="cloud-offline-outline" size={32} />
            <Text style={s.emptyTitle}>Couldn&apos;t load lives</Text>
            <Text style={s.emptyBody}>{error}</Text>
            <Pressable onPress={() => void load()} style={s.retryBtn}>
              <Text style={s.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : sessions.length === 0 ? (
          <View style={[shared.card, shared.cardMuted, s.emptyCard]}>
            <View style={s.emptyIcon}>
              <Ionicons color={theme.colors.textMuted} name="radio-outline" size={26} />
            </View>
            <Text style={s.emptyTitle}>Nothing live right now</Text>
            <Text style={s.emptyBody}>
              When a coach starts a public stream, it&apos;ll show up here. Pull down to refresh.
            </Text>
          </View>
        ) : (
          <>
            <View style={s.countRow}>
              <View style={s.countDot} />
              <Text style={s.countText} translate={false}>
                {sessions.length} on air
              </Text>
            </View>
            {sessions.map((session, index) => (
              <PublicLiveSessionCard
                key={session.id}
                session={session}
                themeMode={themeMode}
                featured={index === 0}
                onPress={() => setViewerSession(session)}
              />
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    content: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: COACHING_PAGE.padTop,
      paddingBottom: 48,
      gap: COACHING_PAGE.gap,
    },
    headerSpacing: { marginTop: 16 },
    center: { paddingVertical: 48, alignItems: "center" },
    countRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 2,
    },
    countDot: {
      width: 8,
      height: 8,
      borderRadius: 999,
      backgroundColor: c.error,
    },
    countText: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.4,
      color: c.textSecondary,
    },
    empty: {
      alignItems: "center",
      gap: 10,
      paddingVertical: 40,
      paddingHorizontal: 20,
    },
    emptyCard: {
      alignItems: "center",
      paddingVertical: 28,
      paddingHorizontal: 20,
      gap: 10,
    },
    emptyIcon: {
      width: 52,
      height: 52,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(18,18,18,0.05)",
    },
    emptyTitle: {
      fontFamily: F.bold,
      fontSize: 18,
      letterSpacing: -0.35,
      color: c.textPrimary,
      textAlign: "center",
    },
    emptyBody: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: c.textSecondary,
      textAlign: "center",
    },
    retryBtn: {
      marginTop: 4,
      paddingVertical: 10,
      paddingHorizontal: 18,
      borderRadius: COACHING_PAGE.btnRadius,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    retryText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textPrimary,
    },
  });
}
