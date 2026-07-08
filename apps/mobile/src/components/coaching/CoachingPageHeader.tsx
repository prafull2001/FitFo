import { View, type ViewStyle } from "react-native";

import { Text } from "../LocalizedText";
import { getTheme, type ThemeMode } from "../../theme";
import { createCoachingPageStyles } from "./coachingTabStyles";

interface CoachingPageHeaderProps {
  eyebrow: string;
  title: string;
  subtitle?: string;
  /** Green-dot member status line under the title. */
  statusLabel?: string;
  themeMode?: ThemeMode;
  style?: ViewStyle;
}

export function CoachingPageHeader({
  eyebrow,
  title,
  subtitle,
  statusLabel,
  themeMode = "dark",
  style,
}: CoachingPageHeaderProps) {
  const theme = getTheme(themeMode);
  const s = createCoachingPageStyles(theme);

  return (
    <View style={[s.header, style]}>
      <View style={{ gap: 6 }}>
        <Text style={s.eyebrow}>{eyebrow}</Text>
        <View style={s.titleBlock}>
          <Text style={s.title} numberOfLines={2}>
            {title}
          </Text>
          {subtitle && !statusLabel ? (
            <Text style={s.subtitle}>{subtitle}</Text>
          ) : null}
          {statusLabel ? (
            <View style={s.statusRow}>
              <View style={s.statusDot} />
              <Text style={s.subtitle}>{statusLabel}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}
