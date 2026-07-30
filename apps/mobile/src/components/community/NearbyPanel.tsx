import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import {
  getMyLocation,
  getNearbyMembers,
  type MemberLocation,
  type NearbyCity,
  type NearbyMember,
} from "../../lib/community";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { LocationPinSheet } from "./LocationPinSheet";

/** Server default — kept in sync with what most members leave selected. */
const DEFAULT_RADIUS_KM = 50;
const RADIUS_OPTIONS_KM = [10, 25, 50, 100, 250];
const MAX_CITIES_SHOWN = 8;

interface NearbyPanelProps {
  accessToken: string | null;
  themeMode?: ThemeMode;
  viewerUserId?: string | null;
  /** Open a member's profile sheet. */
  onOpenProfile?: (userId: string) => void;
  /** Start a DM with a member (only shown when provided). */
  onMessage?: (userId: string) => void;
}

/**
 * Full-panel "who's training near me" surface. Lives inside a tab rather than
 * a modal, so it owns its own loading/error/empty states end to end instead
 * of relying on a parent screen shell.
 */
export function NearbyPanel({
  accessToken,
  themeMode = "dark",
  viewerUserId = null,
  onOpenProfile,
  onMessage,
}: NearbyPanelProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [location, setLocation] = useState<MemberLocation | null>(null);
  const [needsLocation, setNeedsLocation] = useState(false);
  const [members, setMembers] = useState<NearbyMember[]>([]);
  const [cities, setCities] = useState<NearbyCity[]>([]);
  const [radiusKm, setRadiusKm] = useState(DEFAULT_RADIUS_KM);
  const [loading, setLoading] = useState(true);
  const [initialLoadDone, setInitialLoadDone] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pinSheetOpen, setPinSheetOpen] = useState(false);

  const load = useCallback(
    async (nextRadiusKm: number, isRefresh: boolean) => {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const [locationResp, nearbyResp] = await Promise.all([
          getMyLocation(accessToken),
          getNearbyMembers(accessToken, { radiusKm: nextRadiusKm }),
        ]);
        setLocation(locationResp.location);
        setNeedsLocation(nearbyResp.needs_location);
        setMembers(nearbyResp.members);
        setCities(nearbyResp.cities);
      } catch (cause: unknown) {
        setError(
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : "Couldn't load nearby members.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
        setInitialLoadDone(true);
      }
    },
    [accessToken],
  );

  // Mount-only fetch. Radius changes and pull-to-refresh call `load` directly
  // instead of going through state so they don't re-trigger this effect.
  useEffect(() => {
    void load(DEFAULT_RADIUS_KM, false);
  }, [load]);

  const handleRadiusChange = useCallback(
    (nextKm: number) => {
      setRadiusKm(nextKm);
      void load(nextKm, false);
    },
    [load],
  );

  const onRefresh = useCallback(() => {
    void load(radiusKm, true);
  }, [load, radiusKm]);

  const handleLocationSaved = useCallback(
    (nextLocation: MemberLocation | null) => {
      setPinSheetOpen(false);
      setLocation(nextLocation);
      void load(radiusKm, false);
    },
    [load, radiusKm],
  );

  const visibleMembers = useMemo(
    () => members.filter((member) => member.user_id !== viewerUserId),
    [members, viewerUserId],
  );

  if (!initialLoadDone && loading) {
    return (
      <View style={[styles.container, styles.centered]}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  if (needsLocation) {
    return (
      <View style={styles.container}>
        <ScrollView
          contentContainerStyle={styles.emptyScrollContent}
          refreshControl={
            <RefreshControl
              onRefresh={onRefresh}
              refreshing={refreshing}
              tintColor={theme.colors.primary}
            />
          }
        >
          <View style={styles.emptyWrap}>
            <View style={styles.emptyIcon}>
              <Ionicons color={theme.colors.primary} name="location-outline" size={26} />
            </View>
            <Text style={styles.emptyTitle}>Find your people</Text>
            <Text style={styles.emptyBody}>
              Add a general location and see who's training near you. FitFo
              only ever stores your city — never your exact spot.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPinSheetOpen(true)}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>Add my location</Text>
            </Pressable>
          </View>
        </ScrollView>
        <LocationPinSheet
          accessToken={accessToken}
          current={location}
          onClose={() => setPinSheetOpen(false)}
          onSaved={handleLocationSaved}
          themeMode={themeMode}
          visible={pinSheetOpen}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <FlatList
        contentContainerStyle={styles.listContent}
        data={visibleMembers}
        keyExtractor={(member) => member.user_id}
        ListEmptyComponent={
          error ? null : (
            <View style={styles.emptyWrap}>
              <Ionicons color={theme.colors.textMuted} name="people-outline" size={26} />
              <Text style={styles.emptyTitle}>Nobody nearby yet</Text>
              <Text style={styles.emptyBody}>
                You're early. Widen the radius, or check back as more people
                join.
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          cities.length > 0 ? (
            <View style={styles.citiesSection}>
              <Text style={styles.citiesTitle}>Biggest FitFo cities</Text>
              <View style={styles.citiesRow}>
                {cities.slice(0, MAX_CITIES_SHOWN).map((city) => (
                  <View key={city.label} style={styles.cityPill}>
                    <Text style={styles.cityPillText} translate={false}>
                      {city.label} · {city.member_count}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null
        }
        ListHeaderComponent={
          <View style={styles.headerSection}>
            <View style={styles.pinHeaderRow}>
              <View style={styles.pinHeaderCopy}>
                <Ionicons color={theme.colors.primary} name="location" size={14} />
                <Text numberOfLines={1} style={styles.pinHeaderLabel} translate={false}>
                  {location?.label ?? "My area"}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setPinSheetOpen(true)}
              >
                <Text style={styles.changeText}>Change</Text>
              </Pressable>
            </View>

            {error ? (
              <Pressable onPress={onRefresh} style={styles.errorCard}>
                <Text style={styles.errorText} translate={false}>
                  {error}
                </Text>
                <Text style={styles.retryText}>Tap to retry</Text>
              </Pressable>
            ) : null}

            <ScrollView
              horizontal
              contentContainerStyle={styles.radiusRow}
              showsHorizontalScrollIndicator={false}
            >
              {RADIUS_OPTIONS_KM.map((km) => {
                const active = km === radiusKm;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    key={km}
                    onPress={() => handleRadiusChange(km)}
                    style={[styles.radiusChip, active ? styles.radiusChipActive : null]}
                  >
                    <Text
                      style={[
                        styles.radiusChipText,
                        active ? styles.radiusChipTextActive : null,
                      ]}
                      translate={false}
                    >
                      {km} km
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        }
        refreshControl={
          <RefreshControl
            onRefresh={onRefresh}
            refreshing={refreshing}
            tintColor={theme.colors.primary}
          />
        }
        renderItem={({ item }) => (
          <MemberRow
            member={item}
            onMessage={onMessage}
            onOpenProfile={onOpenProfile}
            styles={styles}
            theme={theme}
          />
        )}
      />
      <LocationPinSheet
        accessToken={accessToken}
        current={location}
        onClose={() => setPinSheetOpen(false)}
        onSaved={handleLocationSaved}
        themeMode={themeMode}
        visible={pinSheetOpen}
      />
    </View>
  );
}

function MemberRow({
  member,
  onOpenProfile,
  onMessage,
  styles,
  theme,
}: {
  member: NearbyMember;
  onOpenProfile?: (userId: string) => void;
  onMessage?: (userId: string) => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const nameLine = member.username
    ? `@${member.username}`
    : member.full_name || "Member";
  const initial = (member.full_name || member.username || "?").trim().charAt(0).toUpperCase();
  const subline = [member.location_label, member.distance_label]
    .filter((part): part is string => Boolean(part))
    .join(" · ");

  return (
    <Pressable
      onPress={() => onOpenProfile?.(member.user_id)}
      style={({ pressed }) => [styles.memberRow, pressed ? styles.pressed : null]}
    >
      {member.avatar_url ? (
        <Image source={{ uri: member.avatar_url }} style={styles.avatar} />
      ) : (
        <View style={styles.avatarFallback}>
          <Text style={styles.avatarInitial} translate={false}>
            {initial}
          </Text>
        </View>
      )}
      <View style={styles.memberInfo}>
        <Text numberOfLines={1} style={styles.memberName} translate={false}>
          {nameLine}
        </Text>
        {subline ? (
          <Text numberOfLines={1} style={styles.memberSub} translate={false}>
            {subline}
          </Text>
        ) : null}
      </View>
      {onMessage ? (
        <Pressable
          accessibilityLabel="Message"
          hitSlop={8}
          onPress={() => onMessage(member.user_id)}
          style={styles.messageBtn}
        >
          <Ionicons color={theme.colors.textSecondary} name="chatbubble-outline" size={16} />
        </Pressable>
      ) : null}
      <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
    </Pressable>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: { flex: 1 },
    centered: { alignItems: "center", justifyContent: "center" },
    listContent: { paddingHorizontal: 16, paddingBottom: 24, flexGrow: 1 },
    headerSection: { gap: 12, paddingTop: 14, paddingBottom: 10 },
    pinHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    pinHeaderCopy: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
    pinHeaderLabel: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 15,
      flexShrink: 1,
    },
    changeText: {
      color: theme.colors.primary,
      fontFamily: F.semiBold,
      fontSize: 13,
    },
    radiusRow: { flexDirection: "row", gap: 8, paddingRight: 4 },
    radiusChip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: "transparent",
    },
    radiusChipActive: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.coachAccentSoft,
    },
    radiusChipText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12.5,
    },
    radiusChipTextActive: { color: theme.colors.primary },
    pressed: { opacity: 0.8 },
    memberRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    avatar: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: theme.colors.surfaceMuted,
    },
    avatarFallback: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    avatarInitial: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 16,
    },
    memberInfo: { flex: 1, gap: 2 },
    memberName: {
      color: theme.colors.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 14.5,
    },
    memberSub: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12.5,
    },
    messageBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    emptyScrollContent: { flexGrow: 1 },
    emptyWrap: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 32,
      paddingVertical: 40,
    },
    emptyIcon: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.coachAccentSoft,
      marginBottom: 4,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: 19,
      letterSpacing: -0.3,
    },
    emptyBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 13.5,
      lineHeight: 19,
      textAlign: "center",
    },
    primaryBtn: {
      marginTop: 10,
      paddingHorizontal: 22,
      paddingVertical: 13,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    primaryBtnText: { color: "#FFFFFF", fontFamily: F.bold, fontSize: 14.5 },
    citiesSection: { marginTop: 20, gap: 10 },
    citiesTitle: {
      color: theme.colors.textMuted,
      fontFamily: F.semiBold,
      fontSize: 11.5,
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    citiesRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    cityPill: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
    },
    cityPillText: {
      color: theme.colors.textSecondary,
      fontFamily: F.semiBold,
      fontSize: 12,
    },
    errorCard: {
      borderWidth: 1,
      borderColor: theme.colors.errorSoft,
      backgroundColor: theme.colors.errorSoft,
      borderRadius: 14,
      padding: 12,
      gap: 4,
    },
    errorText: { color: theme.colors.error, fontSize: 13, fontFamily: F.medium },
    retryText: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontFamily: F.semiBold,
    },
  });
