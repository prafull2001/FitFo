import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import { useCoachTabBarFooterInset, useTabBarScrollPadding } from "../../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../../theme";
import {
  CoachApiError,
  getCohort,
  type CohortClient,
  type CoachSession,
} from "../../lib/coachApi";
import { AddClientModal } from "./AddClientModal";

const PAGE_SIZE = 30;

interface CoachClientsScreenProps {
  session: CoachSession;
  onOpenClient: (client: CohortClient) => void;
  themeMode?: ThemeMode;
}

function clientDisplayName(client: CohortClient): string {
  return client.preferred_name?.trim() || client.name?.trim() || "Client";
}

/**
 * Full coach roster — searchable, paginated, with add-client.
 * Overview only deep-links here; this is the place to scan everyone.
 */
export function CoachClientsScreen({
  session,
  onOpenClient,
  themeMode = "dark",
}: CoachClientsScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const coachTabBarPad = useCoachTabBarFooterInset();
  const listBottomPad = Math.max(tabBarScrollPad, coachTabBarPad) + 8;

  const [clients, setClients] = useState<CohortClient[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const hasLoadedOnce = useRef(false);
  const requestGen = useRef(0);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query.trim()), 280);
    return () => clearTimeout(id);
  }, [query]);

  const loadPage = useCallback(
    async (mode: "initial" | "refresh" | "search", offset = 0) => {
      const gen = ++requestGen.current;
      if (mode === "refresh") {
        setRefreshing(true);
      } else if (mode === "search" || !hasLoadedOnce.current) {
        setLoading(true);
      }
      setError(null);
      try {
        const data = await getCohort(session.token, {
          limit: PAGE_SIZE,
          offset,
          q: debouncedQuery || undefined,
          with_leads: false,
        });
        if (gen !== requestGen.current) return;
        setClients(data.clients);
        setTotal(data.clients_pagination?.total ?? data.clients.length);
        setHasMore(Boolean(data.clients_pagination?.has_more));
      } catch (err) {
        if (gen !== requestGen.current) return;
        setError(
          err instanceof CoachApiError ? err.message : "Couldn't load clients.",
        );
      } finally {
        if (gen === requestGen.current) {
          hasLoadedOnce.current = true;
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [debouncedQuery, session.token],
  );

  useEffect(() => {
    void loadPage(hasLoadedOnce.current ? "search" : "initial");
  }, [loadPage]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || loading) return;
    setLoadingMore(true);
    const gen = requestGen.current;
    try {
      const page = await getCohort(session.token, {
        limit: PAGE_SIZE,
        offset: clients.length,
        q: debouncedQuery || undefined,
        with_leads: false,
      });
      if (gen !== requestGen.current) return;
      setClients((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const merged = [...prev];
        for (const client of page.clients) {
          if (!seen.has(client.id)) merged.push(client);
        }
        return merged;
      });
      setHasMore(Boolean(page.clients_pagination?.has_more));
      if (page.clients_pagination?.total != null) {
        setTotal(page.clients_pagination.total);
      }
    } catch {
      /* keep list */
    } finally {
      setLoadingMore(false);
    }
  }, [
    clients.length,
    debouncedQuery,
    hasMore,
    loading,
    loadingMore,
    session.token,
  ]);

  const renderItem = useCallback(
    ({ item }: { item: CohortClient }) => {
      const name = clientDisplayName(item);
      const subtitle =
        item.tier?.trim() ||
        item.goal_statement?.trim() ||
        item.email?.trim() ||
        "Client";
      return (
        <Pressable
          onPress={() => onOpenClient(item)}
          style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
        >
          <View style={styles.avatar}>
            <Text translate={false} style={styles.avatarText}>
              {name.charAt(0).toUpperCase() || "?"}
            </Text>
          </View>
          <View style={styles.rowBody}>
            <Text numberOfLines={1} translate={false} style={styles.rowName}>
              {name}
            </Text>
            <Text numberOfLines={1} translate={false} style={styles.rowSub}>
              {subtitle}
            </Text>
          </View>
          {item.unread_message_count > 0 ? (
            <View style={styles.unreadBadge}>
              <Text translate={false} style={styles.unreadBadgeText}>
                {item.unread_message_count}
              </Text>
            </View>
          ) : null}
          <Ionicons
            color={theme.colors.textMuted}
            name="chevron-forward"
            size={17}
          />
        </Pressable>
      );
    },
    [onOpenClient, styles, theme.colors.textMuted],
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Clients</Text>
          <Text translate={false} style={styles.subtitle}>
            {total} on your roster
          </Text>
        </View>
        <Pressable
          accessibilityLabel="Add client"
          hitSlop={8}
          onPress={() => setAddOpen(true)}
          style={({ pressed }) => [
            styles.addBtn,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons color={theme.colors.background} name="add" size={22} />
        </Pressable>
      </View>

      <View style={styles.searchShell}>
        <Ionicons
          color={theme.colors.textMuted}
          name="search-outline"
          size={18}
        />
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          onChangeText={setQuery}
          placeholder="Search by name or email"
          placeholderTextColor={theme.colors.textMuted}
          style={styles.searchInput}
          translatePlaceholder={false}
          value={query}
        />
      </View>

      {loading && !refreshing ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable
            onPress={() => void loadPage("initial")}
            style={styles.retry}
          >
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: listBottomPad },
            clients.length === 0 ? styles.listEmptyPad : null,
          ]}
          data={clients}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>
                {debouncedQuery ? "No matches" : "No clients yet"}
              </Text>
              <Text style={styles.emptyBody}>
                {debouncedQuery
                  ? "Try another name or clear search."
                  : "Add someone to start coaching."}
              </Text>
              {!debouncedQuery ? (
                <Pressable
                  onPress={() => setAddOpen(true)}
                  style={styles.emptyCta}
                >
                  <Text style={styles.emptyCtaText}>Add client</Text>
                </Pressable>
              ) : null}
            </View>
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footerSpinner}>
                <ActivityIndicator color={theme.colors.textMuted} size="small" />
              </View>
            ) : null
          }
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.35}
          refreshControl={
            <RefreshControl
              onRefresh={() => void loadPage("refresh")}
              refreshing={refreshing}
              tintColor={theme.colors.textMuted}
            />
          }
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          style={styles.list}
        />
      )}

      <AddClientModal
        onAdded={() => void loadPage("refresh")}
        onClose={() => setAddOpen(false)}
        themeMode={themeMode}
        token={session.token}
        visible={addOpen}
      />
    </View>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const { colors } = theme;
  return StyleSheet.create({
    container: {
      backgroundColor: colors.background,
      flex: 1,
      paddingTop: 8,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingTop: 4,
    },
    headerCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    title: {
      color: colors.textPrimary,
      fontFamily: F.display,
      fontSize: 24,
    },
    subtitle: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
    },
    addBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 18,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    searchShell: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 10,
      marginHorizontal: 20,
      marginTop: 14,
      minHeight: 46,
      paddingHorizontal: 14,
    },
    searchInput: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 15,
      letterSpacing: 0,
      paddingVertical: 11,
    },
    list: {
      flex: 1,
      marginTop: 12,
    },
    listContent: {
      paddingHorizontal: 20,
    },
    listEmptyPad: {
      flexGrow: 1,
    },
    row: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 12,
      marginBottom: 10,
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    avatar: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 18,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    avatarText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    rowBody: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    rowName: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    rowSub: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    unreadBadge: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 10,
      height: 20,
      justifyContent: "center",
      minWidth: 20,
      paddingHorizontal: 6,
    },
    unreadBadgeText: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 11,
    },
    centered: {
      alignItems: "center",
      flex: 1,
      gap: 12,
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    errorText: {
      color: colors.error,
      fontFamily: F.medium,
      fontSize: 14,
      textAlign: "center",
    },
    retry: {
      borderColor: colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    retryText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    empty: {
      alignItems: "center",
      gap: 8,
      paddingTop: 48,
    },
    emptyTitle: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    emptyBody: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
      textAlign: "center",
    },
    emptyCta: {
      backgroundColor: colors.primary,
      borderRadius: 12,
      marginTop: 8,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    emptyCtaText: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 13,
    },
    footerSpinner: {
      alignItems: "center",
      paddingVertical: 18,
    },
    pressed: {
      opacity: 0.86,
    },
  });
}
