import React from "react";
import {
  Image,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from "react-native";

import { Text } from "../LocalizedText";
import { darkColors } from "../../theme";
import { F } from "../../lib/fonts";
import {
  absolutizeRestTipAvatar,
  type RestCoachTipPayload,
} from "../../lib/restCoachTip";

const C = darkColors;

interface RestCoachTipCardProps {
  tip: RestCoachTipPayload;
  onJoin?: () => void;
}

export function RestCoachTipCard({ tip, onJoin }: RestCoachTipCardProps) {
  const avatarUrl = absolutizeRestTipAvatar(tip.coach.avatar_url);
  const communityLabel =
    tip.coach.community_name?.trim() || tip.coach.name?.trim() || "Coach";

  const handleJoin = () => {
    if (onJoin) {
      onJoin();
      return;
    }
    void Linking.openURL(tip.checkout_url).catch(() => undefined);
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        {avatarUrl ? (
          <Image
            accessibilityIgnoresInvertColors
            source={{ uri: avatarUrl }}
            style={styles.avatar}
          />
        ) : (
          <View style={styles.avatarFallback}>
            <Text style={styles.avatarInitial}>
              {(tip.coach.name || "?").trim().charAt(0).toUpperCase()}
            </Text>
          </View>
        )}
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>COACH TIP</Text>
          <Text style={styles.coachName} numberOfLines={1}>
            {communityLabel}
          </Text>
        </View>
      </View>

      <Text style={styles.tipText}>{tip.tip}</Text>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${tip.cta_label} — ${communityLabel}`}
        onPress={handleJoin}
        style={({ pressed }) => [styles.joinBtn, pressed ? styles.joinBtnPressed : null]}
      >
        <Text style={styles.joinBtnText}>{tip.cta_label}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: "rgba(255, 111, 34, 0.22)",
    gap: 10,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.surfaceMuted,
  },
  avatarFallback: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255, 111, 34, 0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarInitial: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.primaryBright,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.3,
    color: C.textMuted,
  },
  coachName: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.textPrimary,
    marginTop: 1,
  },
  tipText: {
    fontFamily: F.medium,
    fontSize: 14,
    lineHeight: 20,
    color: C.textSecondary,
  },
  joinBtn: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: "rgba(255, 111, 34, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(255, 111, 34, 0.35)",
  },
  joinBtnPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
  joinBtnText: {
    fontFamily: F.bold,
    fontSize: 13,
    color: C.primaryBright,
  },
});

export default RestCoachTipCard;
