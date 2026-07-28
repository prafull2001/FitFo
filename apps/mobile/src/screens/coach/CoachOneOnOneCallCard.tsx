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
 * Compact 1:1 call picker — name + call button only.
 */
export function CoachOneOnOneCallCard({
  session,
  themeMode = "dark",
  hideHeader = false,
}: {
  session: CoachSession;
  themeMode?: ThemeMode;
  hideHeader?: boolean;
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
    if (!q) return clients.slice(0, 8);
    return clients
      .filter((c) => {
        const hay = `${clientLabel(c)} ${c.email || ""}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 8);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCallId, selected?.id]);

  return (
    <View style={styles.section}>
      {!hideHeader ? (
        <View style={styles.sectionTitleRow}>
          <View style={styles.sectionIcon}>
            <Ionicons color={theme.colors.primary} name="call" size={14} />
          </View>
          <Text style={styles.sectionTitle}>1:1</Text>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.empty}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : clients.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>No clients</Text>
        </View>
      ) : (
        <>
          <View style={styles.searchShell}>
            <Ionicons color={theme.colors.textMuted} name="search-outline" size={16} />
            <TextInput
              keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
              onChangeText={setQuery}
              placeholder="Search"
              placeholderTextColor={theme.colors.textMuted}
              style={styles.search}
              value={query}
            />
          </View>
          <View style={styles.list}>
            {filtered.map((c) => {
              const name = clientLabel(c);
              return (
                <Pressable
                  key={c.id}
                  accessibilityLabel={`Call ${name}`}
                  accessibilityRole="button"
                  disabled={privateCall.busy}
                  onPress={() => {
                    setSelected(c);
                    setPendingCallId(c.id);
                  }}
                  style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
                >
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>
                      {name.charAt(0).toUpperCase() || "?"}
                    </Text>
                  </View>
                  <Text numberOfLines={1} style={styles.rowName}>
                    {name}
                  </Text>
                  <View style={styles.callBtn}>
                    <Ionicons color={theme.colors.background} name="videocam" size={16} />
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
    section: { gap: 12 },
    sectionTitleRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    sectionIcon: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.14)",
      borderRadius: 9,
      height: 26,
      justifyContent: "center",
      width: 26,
    },
    sectionTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    empty: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 18,
      paddingVertical: 24,
    },
    emptyText: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
    },
    searchShell: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 12,
    },
    search: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 15,
      minHeight: 44,
      paddingVertical: 10,
    },
    list: { gap: 10 },
    row: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    pressed: { opacity: 0.88 },
    avatar: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.14)",
      borderRadius: 16,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    avatarText: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    rowName: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 15,
      minWidth: 0,
    },
    callBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 14,
      height: 34,
      justifyContent: "center",
      width: 34,
    },
  });
}
