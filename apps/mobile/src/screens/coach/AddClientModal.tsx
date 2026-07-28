import { useEffect, useMemo, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  addClient,
  searchFitfoProfiles,
  type ProfileSearchResult,
} from "../../lib/coachApi";

type Theme = ReturnType<typeof getTheme>;

interface AddClientModalProps {
  token: string;
  visible: boolean;
  onClose: () => void;
  onAdded: () => void;
  /** Profile ids already on this coach's roster — filtered out of results. */
  existingProfileIds?: Set<string>;
  themeMode?: ThemeMode;
}

/**
 * Add a FitFo user to the roster via instant name / @username search
 * (`GET /coaching/profiles/search` → `POST /coaching/clients`).
 */
export function AddClientModal({
  token,
  visible,
  onClose,
  onAdded,
  existingProfileIds,
  themeMode = "dark",
}: AddClientModalProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProfileSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setQuery("");
    setResults([]);
    setSearching(false);
    setBusyId(null);
    setError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  useEffect(() => {
    if (!visible) return;
    const q = query.trim().replace(/^@+/, "");
    if (q.length < 1) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(() => {
      void searchFitfoProfiles(token, q)
        .then((res) => {
          if (!cancelled) setResults(res.results ?? []);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, token, visible]);

  const visibleResults = useMemo(() => {
    if (!existingProfileIds?.size) return results;
    return results.filter((p) => !existingProfileIds.has(p.id));
  }, [existingProfileIds, results]);

  const add = async (profile: ProfileSearchResult) => {
    if (busyId) return;
    setBusyId(profile.id);
    setError(null);
    try {
      await addClient(token, { profile_id: profile.id });
      reset();
      onAdded();
      onClose();
    } catch (err) {
      const status = err instanceof CoachApiError ? err.status : 0;
      setError(
        status === 409
          ? "Already on a coach’s roster."
          : err instanceof CoachApiError
            ? err.message
            : "Couldn’t add this person.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const trimmed = query.trim().replace(/^@+/, "");

  return (
    <FitFoModal animationType="slide" transparent visible={visible} onRequestClose={close}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable style={styles.backdropFill} onPress={close} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <Text style={styles.title}>Add client</Text>
            <Pressable onPress={close} hitSlop={8}>
              <Ionicons color={theme.colors.textMuted} name="close" size={22} />
            </Pressable>
          </View>
          <Text style={styles.sub}>Search FitFo by name or @username</Text>

          <View style={styles.searchShell}>
            <Ionicons color={theme.colors.textMuted} name="search" size={18} />
            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              clearButtonMode="while-editing"
              keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
              onChangeText={setQuery}
              placeholder="Name or @username"
              placeholderTextColor={theme.colors.textMuted}
              style={styles.searchInput}
              translatePlaceholder={false}
              value={query}
            />
            {searching ? (
              <ActivityIndicator color={theme.colors.textMuted} size="small" />
            ) : null}
          </View>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View style={styles.resultsWrap}>
            {trimmed.length === 0 ? (
              <Text style={styles.emptyHint}>Start typing to find people on FitFo.</Text>
            ) : searching && visibleResults.length === 0 ? (
              <View style={styles.centered}>
                <ActivityIndicator color={theme.colors.primary} />
              </View>
            ) : visibleResults.length === 0 ? (
              <Text style={styles.emptyHint}>No matches for “{trimmed}”</Text>
            ) : (
              <FlatList
                data={visibleResults}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item, index }) => {
                  const label =
                    item.full_name?.trim() ||
                    (item.username ? `@${item.username}` : "FitFo user");
                  const handle = item.username ? `@${item.username}` : null;
                  const busy = busyId === item.id;
                  return (
                    <Pressable
                      disabled={Boolean(busyId)}
                      onPress={() => void add(item)}
                      style={({ pressed }) => [
                        styles.resultRow,
                        index > 0 ? styles.resultRowBorder : null,
                        pressed || busy ? styles.pressed : null,
                      ]}
                    >
                      <View style={styles.avatar}>
                        <Text translate={false} style={styles.avatarText}>
                          {label.charAt(0).toUpperCase() || "?"}
                        </Text>
                      </View>
                      <View style={styles.resultCopy}>
                        <Text numberOfLines={1} style={styles.resultName}>
                          {label}
                        </Text>
                        {handle && item.full_name?.trim() ? (
                          <Text numberOfLines={1} style={styles.resultHandle}>
                            {handle}
                          </Text>
                        ) : null}
                      </View>
                      {busy ? (
                        <ActivityIndicator color={theme.colors.primary} size="small" />
                      ) : (
                        <View style={styles.addPill}>
                          <Text style={styles.addPillText}>Add</Text>
                        </View>
                      )}
                    </Pressable>
                  );
                }}
                style={styles.resultsList}
              />
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </FitFoModal>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  return StyleSheet.create({
    backdrop: { flex: 1, justifyContent: "flex-end" },
    backdropFill: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      gap: 12,
      maxHeight: "78%",
      paddingBottom: 28,
      paddingHorizontal: 20,
      paddingTop: 10,
    },
    handle: {
      alignSelf: "center",
      backgroundColor: colors.borderSoft,
      borderRadius: 2,
      height: 4,
      marginBottom: 4,
      width: 40,
    },
    headerRow: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 22,
      letterSpacing: -0.4,
    },
    sub: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
      marginTop: -4,
    },
    searchShell: {
      alignItems: "center",
      backgroundColor: colors.background,
      borderColor: colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 10,
      minHeight: 48,
      paddingHorizontal: 14,
    },
    searchInput: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 16,
      paddingVertical: 12,
    },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 14 },
    resultsWrap: {
      backgroundColor: colors.background,
      borderColor: colors.borderSoft,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      minHeight: 160,
      overflow: "hidden",
    },
    resultsList: { maxHeight: 320 },
    resultRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    resultRowBorder: {
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    avatar: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.16)",
      borderRadius: 16,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    avatarText: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    resultCopy: { flex: 1, gap: 2, minWidth: 0 },
    resultName: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    resultHandle: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    addPill: {
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    addPillText: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 13,
    },
    emptyHint: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
      paddingHorizontal: 16,
      paddingVertical: 28,
      textAlign: "center",
    },
    centered: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 36,
    },
    pressed: { opacity: 0.88 },
  });
}
