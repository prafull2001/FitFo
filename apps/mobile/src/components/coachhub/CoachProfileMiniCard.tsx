import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { Pressable } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { CoachingHubCoach } from "../../lib/api";
import {
  formatCoachDisplayName,
  isJacobNunoDuoIdentity,
} from "../../lib/coachingCommunityDisplay";
import { resolveDuoAvatarUrls } from "../../lib/creatorWorkouts";
import { resolveCommunityAvatarSource } from "../../lib/communityFacepile";
import { COACHING_PAGE, createCoachingPageStyles } from "../coaching/coachingTabStyles";

interface CoachProfileMiniCardProps {
  themeMode: ThemeMode;
  coach: CoachingHubCoach;
  onViewProfile?: () => void;
}

export function CoachProfileMiniCard({ themeMode, coach, onViewProfile }: CoachProfileMiniCardProps) {
  const theme = getTheme(themeMode);
  const shared = createCoachingPageStyles(theme);
  const s = createStyles(themeMode);
  const name = formatCoachDisplayName({
    coachName: coach.name,
    handle: coach.handle,
  });
  const isDuo = isJacobNunoDuoIdentity({
    coachName: coach.name,
    handle: coach.handle,
  });
  const duoUrls = isDuo
    ? resolveDuoAvatarUrls({
        communityName: name,
        avatarUrl: coach.avatarUrl,
        handle: coach.handle,
      })
    : null;
  const handle = isDuo ? null : coach.handle?.replace(/^@/, "");

  return (
    <View style={[shared.card, shared.cardMuted]}>
      <View style={s.row}>
        {duoUrls && duoUrls.length >= 2 ? (
          <View style={s.duoWrap}>
            {duoUrls.slice(0, 2).map((url, index) => (
              <Image
                key={url}
                source={resolveCommunityAvatarSource(url)}
                style={[s.duoAvatar, index > 0 ? s.duoAvatarTrail : s.duoAvatarLead]}
                contentFit="cover"
                transition={0}
              />
            ))}
          </View>
        ) : coach.avatarUrl ? (
          <Image source={{ uri: coach.avatarUrl }} style={s.avatar} contentFit="cover" />
        ) : (
          <View style={[s.avatar, s.avatarFallback]}>
            <Ionicons name="barbell" size={20} color="#fff" />
          </View>
        )}
        <View style={s.info}>
          <Text style={shared.cardEyebrow}>{isDuo ? "Your coaches" : "Your coach"}</Text>
          <Text style={shared.cardTitle} numberOfLines={1}>
            {name}
          </Text>
          {handle ? <Text style={shared.cardBody}>@{handle}</Text> : null}
        </View>
      </View>
      {onViewProfile ? (
        <Pressable style={s.link} onPress={onViewProfile} accessibilityRole="button">
          <Text style={shared.textLink}>View coaching profile</Text>
          <Ionicons name="chevron-forward" size={16} color={theme.colors.primary} />
        </Pressable>
      ) : null}
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: 14 },
    avatar: {
      width: COACHING_PAGE.iconSize,
      height: COACHING_PAGE.iconSize,
      borderRadius: COACHING_PAGE.iconRadius,
      backgroundColor: c.surfaceMuted,
    },
    duoWrap: {
      width: COACHING_PAGE.iconSize + 14,
      height: COACHING_PAGE.iconSize,
      position: "relative",
    },
    duoAvatar: {
      position: "absolute",
      width: COACHING_PAGE.iconSize - 4,
      height: COACHING_PAGE.iconSize - 4,
      borderRadius: (COACHING_PAGE.iconSize - 4) / 2,
      top: 2,
      backgroundColor: c.surfaceMuted,
      borderWidth: 2,
      borderColor: c.surface,
    },
    duoAvatarLead: { left: 0, zIndex: 2 },
    duoAvatarTrail: { left: 14, zIndex: 1 },
    avatarFallback: { backgroundColor: c.primary, alignItems: "center", justifyContent: "center" },
    info: { flex: 1, gap: 2 },
    link: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
      paddingTop: 12,
    },
  });
}
