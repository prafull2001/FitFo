import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { getPublicLiveSessions, type CoachingLiveSession } from "../../lib/api";
import { HubScreenHeader } from "./HubScreenHeader";
import { LiveStreamViewerScreen } from "./LiveStreamViewerScreen";

interface PublicLivesScreenProps {
  accessToken: string;
  themeMode: ThemeMode;
  onBack: () => void;
}

/**
 * Free public coaching lives — visible to any logged-in member with no coaching
 * entitlement. Lists whatever public rooms are on air and opens the shared
 * Agora viewer (public variant) on tap.
 */
export function PublicLivesScreen({ accessToken, themeMode, onBack }: PublicLivesScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);

  const [sessions, setSessions] = useState<CoachingLiveSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewerSession, setViewerSession] = useState<CoachingLiveSession | null>(null);

  const load = useCallback(
    (quiet = false) => {
      if (!quiet) setLoading(true);
      getPublicLiveSessions(accessToken)
        .then((next) => {
          setSessions(next);
          setError(null);
        })
        .catch((e: unknown) =>
          setError(e instanceof Error ? e.message : "Couldn't load public lives."),
        )
        .finally(() => setLoading(false));
    },
    [accessToken],
  );

  useEffect(() => {
    load();
    const id = setInterval(() => load(true), 15000);
    return () => clearInterval(id);
  }, [load]);

  if (viewerSession) {
    return (
      <LiveStreamViewerScreen
        accessToken={accessToken}
        session={viewerSession}
        coachName={viewerSession.title || "FitFo Live"}
        themeMode={themeMode}
        onBack={() => setViewerSession(null)}
        isPublic
      />
    );
  }

  return (
    <View style={s.container}>
      <HubScreenHeader themeMode={themeMode} title="Public Lives" onBack={onBack} />
      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
        {loading ? (
          <View style={s.center}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : error ? (
          <View style={s.empty}>
            <Text style={s.emptyBody}>{error}</Text>
            <Pressable onPress={() => load()} style={s.ghostBtn}>
              <Text style={s.ghostText}>Retry</Text>
            </Pressable>
          </View>
        ) : sessions.length === 0 ? (
          <View style={s.empty}>
            <Ionicons name="radio-outline" size={34} color={theme.colors.textMuted} />
            <Text style={s.emptyTitle}>No public lives right now</Text>
            <Text style={s.emptyBody}>
              When a coach goes live publicly, it&apos;ll show up here for anyone to join — free.
            </Text>
          </View>
        ) : (
          sessions.map((session) => (
            <View key={session.id} style={[s.card, s.cardLive]}>
              <View style={s.cardHead}>
                <Text style={s.cardTitle} numberOfLines={2}>
                  {session.title ?? "Public live"}
                </Text>
                <View style={s.pillLive}>
                  <View style={s.liveDot} />
                  <Text style={s.pillTextLive}>LIVE</Text>
                </View>
              </View>
              {session.description ? (
                <Text style={s.cardBody} numberOfLines={3}>
                  {session.description}
                </Text>
              ) : null}
              <View style={s.actions}>
                <Pressable style={s.joinBtn} onPress={() => setViewerSession(session)}>
                  <Text style={s.joinText}>Join live</Text>
                </Pressable>
              </View>
            </View>
          ))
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
    pillLive: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 5,
      paddingHorizontal: 10,
      borderRadius: 999,
      backgroundColor: c.primary,
    },
    liveDot: { width: 7, height: 7, borderRadius: 999, backgroundColor: "#fff" },
    pillTextLive: { fontFamily: F.bold, fontSize: 11, letterSpacing: 0.4, color: "#fff" },
    actions: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 2 },
    joinBtn: {
      backgroundColor: c.primary,
      paddingVertical: 11,
      paddingHorizontal: 18,
      borderRadius: 999,
    },
    joinText: { fontFamily: F.bold, fontSize: 14, color: mode === "dark" ? "#1a1208" : "#fff" },
  });
}
