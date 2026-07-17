import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../../components/LocalizedText";
import {
  PrivateCallOverlay,
  useCoachPrivateCall,
} from "../../components/calls/PrivateCallOverlay";
import { F } from "../../lib/fonts";
import {
  cancelPrivateCall,
  endCoachPrivateCall,
  getCohort,
  getCoachPrivateCall,
  joinCoachPrivateCall,
  startPrivateCall,
  type CohortClient,
  type CoachSession,
} from "../../lib/coachApi";
import { getTheme, type ThemeMode } from "../../theme";

type Theme = ReturnType<typeof getTheme>;

function clientLabel(c: CohortClient): string {
  return (c.preferred_name || c.name || c.email || "Client").trim();
}

/**
 * 1:1 call picker on the Calls tab — pick a linked client and ring them.
 */
export function CoachOneOnOneCallCard({
  session,
  themeMode = "dark",
}: {
  session: CoachSession;
  themeMode?: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const [clients, setClients] = useState<CohortClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<CohortClient | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const cohort = await getCohort(session.token, { limit: 80 });
      const linked = (cohort.clients || []).filter((c) => Boolean(c.profile_id));
      setClients(linked);
    } catch {
      setClients([]);
    } finally {
      setLoading(false);
    }
  }, [session.token]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return clients.slice(0, 12);
    return clients
      .filter((c) => {
        const hay = `${clientLabel(c)} ${c.email || ""}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 12);
  }, [clients, query]);

  const privateCall = useCoachPrivateCall({
    token: session.token,
    clientId: selected?.id || "",
    peerLabel: selected ? clientLabel(selected) : "Client",
    startPrivateCall,
    getCall: getCoachPrivateCall,
    cancelCall: cancelPrivateCall,
    endCall: endCoachPrivateCall,
    joinCall: joinCoachPrivateCall,
  });

  const [pendingCallId, setPendingCallId] = useState<string | null>(null);
  useEffect(() => {
    if (!pendingCallId || !selected || selected.id !== pendingCallId) return;
    setPendingCallId(null);
    void privateCall.start("video");
    // Start once after the selected client id is wired into the call hook.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCallId, selected?.id]);

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Ionicons color={theme.colors.primary} name="call-outline" size={18} />
        <View style={styles.headCopy}>
          <Text style={styles.title}>1:1 call</Text>
          <Text style={styles.sub}>Ring one client — they get a push to answer in FitFo.</Text>
        </View>
      </View>

      {loading ? (
        <ActivityIndicator color={theme.colors.primary} style={{ marginTop: 12 }} />
      ) : clients.length === 0 ? (
        <Text style={styles.empty}>
          No linked clients yet. Once someone joins with an access code, you can call them here.
        </Text>
      ) : (
        <>
          <TextInput
            keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
            onChangeText={setQuery}
            placeholder="Search client…"
            placeholderTextColor={theme.colors.textMuted}
            style={styles.search}
            value={query}
          />
          <View style={styles.list}>
            {filtered.map((c) => {
              const name = clientLabel(c);
              return (
                <Pressable
                  key={c.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Call ${name}`}
                  disabled={privateCall.busy}
                  onPress={() => {
                    setSelected(c);
                    setPendingCallId(c.id);
                  }}
                  style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
                >
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>
                      {name.charAt(0).toUpperCase() || "?"}
                    </Text>
                  </View>
                  <View style={styles.rowCopy}>
                    <Text numberOfLines={1} style={styles.rowName}>
                      {name}
                    </Text>
                    {c.email ? (
                      <Text numberOfLines={1} style={styles.rowMeta}>
                        {c.email}
                      </Text>
                    ) : null}
                  </View>
                  <View style={styles.callChip}>
                    <Ionicons color={theme.colors.background} name="videocam" size={14} />
                    <Text style={styles.callChipText}>Call</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </>
      )}

      {selected ? (
        <PrivateCallOverlay
          busy={privateCall.busy}
          call={privateCall.call}
          error={privateCall.error}
          join={privateCall.join}
          peerLabel={clientLabel(selected)}
          role="coach"
          themeMode={themeMode}
          onCancel={() => void privateCall.cancel()}
          onDismissTerminal={() => {
            privateCall.clear();
            setSelected(null);
          }}
          onEnd={() => void privateCall.end()}
        />
      ) : null}
    </View>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      marginTop: 14,
      padding: 16,
    },
    head: { alignItems: "flex-start", flexDirection: "row", gap: 10 },
    headCopy: { flex: 1, gap: 2 },
    title: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 16 },
    sub: { color: colors.textMuted, fontFamily: F.regular, fontSize: 13, lineHeight: 18 },
    empty: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      marginTop: 12,
    },
    search: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderRadius: 10,
      borderWidth: 1,
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
      marginTop: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    list: { gap: 8, marginTop: 12 },
    row: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 12,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    rowPressed: { opacity: 0.88 },
    avatar: {
      alignItems: "center",
      backgroundColor: colors.background,
      borderRadius: 18,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    avatarText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    rowCopy: { flex: 1, gap: 1, minWidth: 0 },
    rowName: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    rowMeta: { color: colors.textMuted, fontFamily: F.medium, fontSize: 11 },
    callChip: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 999,
      flexDirection: "row",
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    callChipText: { color: colors.background, fontFamily: F.bold, fontSize: 12 },
  });
}
