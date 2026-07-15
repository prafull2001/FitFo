import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import {
  getCreatorSocialLinks,
  openCreatorProfileUrl,
  type CreatorSocialLinks,
  type CreatorWorkoutCatalog,
} from "../../lib/creatorWorkouts";

type SocialIconName = "logo-tiktok" | "logo-instagram";

function SocialIconButton({
  accessibilityLabel,
  icon,
  url,
}: {
  accessibilityLabel: string;
  icon: SocialIconName;
  url: string;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      hitSlop={6}
      onPress={() => {
        void openCreatorProfileUrl(url);
      }}
      style={({ pressed }) => [styles.iconButton, pressed ? styles.iconButtonPressed : null]}
    >
      <Ionicons color="#FFFFFF" name={icon} size={20} />
    </Pressable>
  );
}

export function CreatorSocialIconRow({
  links,
  style,
}: {
  links: CreatorSocialLinks;
  style?: StyleProp<ViewStyle>;
}) {
  if (!links.tiktok && !links.instagram) {
    return null;
  }

  return (
    <View style={[styles.row, style]}>
      {links.tiktok ? (
        <SocialIconButton
          accessibilityLabel="Open TikTok"
          icon="logo-tiktok"
          url={links.tiktok}
        />
      ) : null}
      {links.instagram ? (
        <SocialIconButton
          accessibilityLabel="Open Instagram"
          icon="logo-instagram"
          url={links.instagram}
        />
      ) : null}
    </View>
  );
}

export function CreatorSocialIconRowForCreator({
  creator,
  style,
}: {
  creator: CreatorWorkoutCatalog;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <CreatorSocialIconRow links={getCreatorSocialLinks(creator)} style={style} />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 255, 255, 0.14)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255, 255, 255, 0.28)",
  },
  iconButtonPressed: {
    opacity: 0.82,
    backgroundColor: "rgba(255, 255, 255, 0.22)",
  },
});
