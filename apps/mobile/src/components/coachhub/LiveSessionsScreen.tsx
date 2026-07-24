import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { formatLiveTime } from "../../lib/coachHub";
import {
  ApiError,
  getCoachLiveSessions,
  type CoachingLiveSession,
} from "../../lib/api";
import { HubScreenHeader } from "./HubScreenHeader";
import { JoinUrlRow, LinkifiedText } from "./LinkifiedText";
import { LiveStreamViewerScreen } from "./LiveStreamViewerScreen";
import {
  liveSessionCalendarInputFromCoachingSession,
  syncUpcomingLiveSessionsToCalendar,
} from "../../lib/liveSessionCalendarSync";
import {
  LiveReplayPlayerScreen,
  sessionWatchUrl,
} from "./LiveReplayPlayerScreen";

const LIVE_ERROR_MESSAGES: Record<string, string> = {
  no_entitlement: "You don't have access to this coach's live calls.",
  not_linked: "Link your coaching account before joining live calls.",
};

interface LiveSessionsScreenProps {
  accessToken: string;
  coachId: string;
  coachName: string;
  themeMode: ThemeMode;
  onBack: () => void;
  username?: string | null;
  onSaveUsername?: (username: string) => Promise<void>;
  usernameChangedAt?: string | null;
}

type LibraryTab = "live" | "library";

export function LiveSessionsScreen({
  accessToken,
  coachId,
  coachName,
  themeMode,
  onBack,
  username = null,
  onSaveUsername,
  usernameChangedAt = null,
}: LiveSessionsScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);

  const [sessions, setSessions] = useState<CoachingLiveSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewerSession, setViewerSession] = useState<CoachingLiveSession | null>(null);
  const [replaySession, setReplaySession] = useState<CoachingLiveSession | null>(null);
  const [tab, setTab] = useState<LibraryTab>("live");

  const load = () => {
    setLoading(true);
    getCoachLiveSessions(accessToken, coachId)
      .then(setSessions)
      .catch((e: unknown) => {
        const code = e instanceof ApiError ? e.message : null;
        setError(
          (code && LIVE_ERROR_MESSAGES[code]) ||
            (e instanceof Error ? e.message : "Couldn't load lives."),
        );
      })
      .finally(() => setLoading(false));
  };

  useEffect(load, [accessToken, coachId]);

  const { liveNow, upcoming, library } = useMemo(() => {
    const live: CoachingLiveSession[] = [];
    const soon: CoachingLiveSession[] = [];
    const videos: CoachingLiveSession[] = [];
    for (const session of sessions) {
      if (session.status === "live") {
        live.push(session);
        continue;
      }
      if (session.status === "scheduled") {
        soon.push(session);
        continue;
      }
      if (session.status === "replay" || sessionWatchUrl(session)) {
        videos.push(session);
      }
    }
    soon.sort((a, b) => {
      const aTime = a.scheduled_start_at ? new Date(a.scheduled_start_at).getTime() : 0;
      const bTime = b.scheduled_start_at ? new Date(b.scheduled_start_at).getTime() : 0;
      return aTime - bTime;
    });
    videos.sort((a, b) => {
      const aTime = new Date(a.ended_at || a.scheduled_start_at || 0).getTime();
      const bTime = new Date(b.ended_at || b.scheduled_start_at || 0).getTime();
      return bTime - aTime;
    });
    return { liveNow: live, upcoming: soon, library: videos };
  }, [sessions]);

  useEffect(() => {
    if (loading || upcoming.length === 0) return;
    const inputs = upcoming
      .map((session) => liveSessionCalendarInputFromCoachingSession(session))
      .filter((row): row is NonNullable<typeof row> => row != null);
    if (inputs.length === 0) return;
    void syncUpcomingLiveSessionsToCalendar(inputs, { requestPermission: true });
  }, [loading, upcoming]);

  useEffect(() => {
    if (loading) return;
    if (liveNow.length === 0 && upcoming.length === 0 && library.length > 0) {
      setTab("library");
    }
  }, [loading, liveNow.length, upcoming.length, library.length]);

  if (viewerSession) {
    return (
      <LiveStreamViewerScreen
        accessToken={accessToken}
        session={viewerSession}
        coachName={coachName}
        themeMode={themeMode}
        onBack={() => setViewerSession(null)}
        isPublic={Boolean(viewerSession.is_public)}
        onSaveUsername={onSaveUsername}
        username={username}
        usernameChangedAt={usernameChangedAt}
      />
    );
  }

  if (replaySession) {
    const watchUrl = sessionWatchUrl(replaySession);
    if (watchUrl) {
      return (
        <LiveReplayPlayerScreen
          title={replaySession.title?.trim() || "Coaching call replay"}
          watchUrl={watchUrl}
          themeMode={themeMode}
          onBack={() => setReplaySession(null)}
        />
      );
    }
  }

  const showLiveTab = tab === "live";

  return (
    <View style={s.container}>
      <HubScreenHeader themeMode={themeMode} title="Calls & video library" onBack={onBack} />
      <View style={s.tabs}>
        <Pressable
          onPress={() => setTab("live")}
          style={[s.tab, showLiveTab ? s.tabActive : null]}
        >
          <Text style={[s.tabText, showLiveTab ? s.tabTextActive : null]}>Live</Text>
        </Pressable>
        <Pressable
          onPress={() => setTab("library")}
          style={[s.tab, !showLiveTab ? s.tabActive : null]}
        >
          <Text style={[s.tabText, !showLiveTab ? s.tabTextActive : null]}>
            Video library
            {library.length > 0 ? ` · ${library.length}` : ""}
          </Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
        {loading ? (
          <View style={s.center}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : error ? (
          <View style={s.empty}>
            <Text style={s.emptyBody}>{error}</Text>
            <Pressable onPress={load} style={s.ghostBtn}>
              <Text style={s.ghostText}>Retry</Text>
            </Pressable>
          </View>
        ) : showLiveTab ? (
          liveNow.length === 0 && upcoming.length === 0 ? (
            <View style={s.empty}>
              <Ionicons name="videocam-outline" size={34} color={theme.colors.textMuted} />
              <Text style={s.emptyTitle}>No live calls right now</Text>
              <Text style={s.emptyBody}>
                When {coachName} goes live, join here. Missed a call? Catch the replay in Video
                library.
              </Text>
              {library.length > 0 ? (
                <Pressable onPress={() => setTab("library")} style={s.ghostBtn}>
                  <Text style={s.ghostText}>Open video library</Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <>
              {liveNow.map((session) => (
                <SessionCard
                  key={session.id}
                  session={session}
                  themeMode={themeMode}
                  onJoinLive={() => {
                    if (session.provider_channel_id) {
                      setViewerSession(session);
                      return;
                    }
                    if (session.join_url) {
                      void Linking.openURL(session.join_url);
                    }
                  }}
                />
              ))}
              {upcoming.length > 0 ? (
                <Text style={s.sectionLabel}>Upcoming</Text>
              ) : null}
              {upcoming.map((session) => (
                <SessionCard
                  key={session.id}
                  session={session}
                  themeMode={themeMode}
                />
              ))}
            </>
          )
        ) : library.length === 0 ? (
          <View style={s.empty}>
            <Ionicons name="library-outline" size={34} color={theme.colors.textMuted} />
            <Text style={s.emptyTitle}>No replays yet</Text>
            <Text style={s.emptyBody}>
              After a live call ends, {coachName} can post the recording here so you can watch
              anything you missed.
            </Text>
          </View>
        ) : (
          <>
            <Text style={s.sectionIntro}>
              Watch past coaching calls you missed — newest first.
            </Text>
            {library.map((session) => (
              <SessionCard
                key={session.id}
                session={session}
                themeMode={themeMode}
                onWatchReplay={() => setReplaySession(session)}
              />
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function SessionCard({
  session,
  themeMode,
  onJoinLive,
  onWatchReplay,
}: {
  session: CoachingLiveSession;
  themeMode: ThemeMode;
  onJoinLive?: () => void;
  onWatchReplay?: () => void;
}) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const isLive = session.status === "live";
  const watchUrl = sessionWatchUrl(session);
  const isReplay = Boolean(watchUrl) && !isLive && session.status !== "scheduled";
  const joinUrl = session.join_url?.trim() || null;
  const when =
    formatLiveTime(session.scheduled_start_at) ||
    formatLiveTime(session.ended_at) ||
    formatLiveTime(session.started_at);
  const canJoinLive =
    isLive && (session.provider_channel_id || joinUrl) && Boolean(onJoinLive);

  return (
    <View style={[s.card, isLive ? s.cardLive : null]}>
      <View style={s.cardHead}>
        <Text style={s.cardTitle} numberOfLines={2}>
          {session.title?.trim() || (isReplay ? "Call replay" : "Live coaching call")}
        </Text>
        <View style={[s.pill, isLive ? s.pillLive : isReplay ? s.pillReplay : null]}>
          <Text style={[s.pillText, isLive || isReplay ? s.pillTextLive : null]}>
            {isLive ? "LIVE NOW" : isReplay ? "REPLAY" : when ?? "Scheduled"}
          </Text>
        </View>
      </View>
      {session.description ? (
        <LinkifiedText style={s.cardBody} linkStyle={s.cardLink}>
          {session.description}
        </LinkifiedText>
      ) : isReplay && when ? (
        <Text style={s.cardBody}>Recorded {when}</Text>
      ) : null}

      {joinUrl ? (
        <JoinUrlRow
          url={joinUrl}
          colors={theme.colors}
          darkMode={themeMode === "dark"}
        />
      ) : null}

      <View style={s.actions}>
        {canJoinLive ? (
          <Pressable style={s.joinBtn} onPress={onJoinLive}>
            <Text style={s.joinText}>
              {session.provider_channel_id ? "Join live" : "Join meeting"}
            </Text>
          </Pressable>
        ) : null}
        {isReplay && onWatchReplay ? (
          <Pressable style={s.joinBtn} onPress={onWatchReplay}>
            <Ionicons
              name="play"
              size={14}
              color={themeMode === "dark" ? "#1a1208" : "#fff"}
              style={{ marginRight: 6 }}
            />
            <Text style={s.joinText}>Watch</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    tabs: {
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 20,
      paddingTop: 4,
      paddingBottom: 8,
    },
    tab: {
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    tabActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    tabText: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: c.textSecondary,
    },
    tabTextActive: {
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
    content: { padding: 20, paddingBottom: 60, gap: 14 },
    center: { paddingVertical: 60, alignItems: "center" },
    empty: { alignItems: "center", gap: 10, paddingVertical: 50, paddingHorizontal: 24 },
    emptyTitle: { fontFamily: F.display, fontSize: 18, color: c.textPrimary },
    emptyBody: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: c.textSecondary,
      textAlign: "center",
    },
    ghostBtn: {
      marginTop: 8,
      paddingVertical: 10,
      paddingHorizontal: 20,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.border,
    },
    ghostText: { fontFamily: F.semiBold, fontSize: 14, color: c.textPrimary },
    sectionLabel: {
      marginTop: 6,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    sectionIntro: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 20,
      color: c.textSecondary,
      marginBottom: 2,
    },
    card: {
      borderRadius: theme.radii.large,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: 18,
      gap: 10,
    },
    cardLive: { borderColor: c.primary, ...theme.shadows.primary },
    cardHead: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 10,
    },
    cardTitle: { flex: 1, fontFamily: F.display, fontSize: 18, color: c.textPrimary },
    cardBody: { fontFamily: F.regular, fontSize: 14, lineHeight: 20, color: c.textSecondary },
    cardLink: { color: c.primary, textDecorationLine: "underline" },
    pill: {
      paddingVertical: 5,
      paddingHorizontal: 10,
      borderRadius: 999,
      backgroundColor: c.surfaceMuted,
    },
    pillLive: { backgroundColor: c.primary },
    pillReplay: { backgroundColor: "rgba(56, 189, 248, 0.2)" },
    pillText: { fontFamily: F.bold, fontSize: 11, letterSpacing: 0.4, color: c.textSecondary },
    pillTextLive: { color: "#fff" },
    actions: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 2 },
    joinBtn: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: c.primary,
      paddingVertical: 11,
      paddingHorizontal: 18,
      borderRadius: 999,
    },
    joinText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
  });
}
