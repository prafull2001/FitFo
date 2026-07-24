import { useEffect, useMemo, useRef } from "react";
import { Image, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";

import { Text } from "../components/LocalizedText";
import { CoachDiscoverCards } from "../components/coaching/CoachDiscoverCard";
import { useCreatorWorkoutCatalog } from "../hooks/useCreatorWorkoutCatalog";
import { sortDiscoverCoaches } from "../lib/coachDiscoverUtils";
import {
  coachCheckoutUrl,
  openCreatorProfileUrl,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";
import { useFullScreenFooterLayout, useScreenTopInset } from "../lib/appInsets";
import { getTheme, type ThemeMode } from "../theme";

interface CoachingIntroScreenProps {
  /** Advances past the intro into the app. */
  onContinue: () => void;
  /** Optional secondary action to jump straight into the coaching tab. */
  onExploreCoaching?: () => void;
  themeMode?: ThemeMode;
}

type IntroRow = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
};

const WHAT_YOU_GET: IntroRow[] = [
  {
    icon: "barbell-outline",
    title: "Personalized programming",
    body: "Training built around your goals, schedule, and the equipment you actually have.",
  },
  {
    icon: "nutrition-outline",
    title: "Nutrition that fits",
    body: "Targets and guidance matched to your body and lifestyle, not a crash diet.",
  },
  {
    icon: "refresh-outline",
    title: "Weekly check-ins",
    body: "Your coach reviews what you logged and adjusts your plan around your real week.",
  },
  {
    icon: "videocam-outline",
    title: "Form feedback",
    body: "Send clips and get notes that actually change your lifts.",
  },
];

const FOOTER_SCROLL_PAD = 176;

export function CoachingIntroScreen({
  onContinue,
  onExploreCoaching,
  themeMode = "dark",
}: CoachingIntroScreenProps) {
  const posthog = usePostHog();
  const tracked = useRef(false);
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { pageStyle, footerGap } = useFullScreenFooterLayout();
  const topInset = useScreenTopInset(Platform.OS === "ios" ? 8 : 12);

  const { catalog, loading: coachesLoading, error: coachesError, refetch } =
    useCreatorWorkoutCatalog();
  const coaches = useMemo(
    () => sortDiscoverCoaches([...catalog], "recommended"),
    [catalog],
  );

  useEffect(() => {
    if (tracked.current) {
      return;
    }
    tracked.current = true;
    posthog.capture("coaching_intro_viewed");
  }, [posthog]);

  // Tap a coach: hand off straight to their web checkout page to pay.
  const handleOpenCoach = (creator: CreatorWorkoutCatalog) => {
    const url = coachCheckoutUrl(creator.handle);
    if (!url) {
      return;
    }
    posthog.capture("coaching_intro_coach_tap", {
      coach_id: creator.id,
      coach_handle: creator.handle,
    });
    void openCreatorProfileUrl(url);
  };

  const renderRow = ({ icon, title, body }: IntroRow) => (
    <View key={title} style={styles.row}>
      <View style={styles.rowIconWrap}>
        <Ionicons color={theme.colors.primary} name={icon} size={18} />
      </View>
      <View style={styles.rowTextWrap}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowBody}>{body}</Text>
      </View>
    </View>
  );

  return (
    <View style={[styles.page, pageStyle]}>
      <ScrollView
        bounces={false}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingBottom: FOOTER_SCROLL_PAD + footerGap,
            paddingTop: topInset,
          },
        ]}
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        <View style={styles.heroIcon}>
          <Image
            accessibilityIgnoresInvertColors
            resizeMode="contain"
            source={require("../../assets/vector-no-bg.png")}
            style={styles.logo}
          />
        </View>

        <Text style={styles.eyebrow}>FitFo Coaching</Text>
        <Text
          adjustsFontSizeToFit
          numberOfLines={1}
          minimumFontScale={0.7}
          style={styles.title}
        >
          Introducing FitFo Coaching
        </Text>
        <Text style={styles.subtitle}>
          Real coaches, a plan that bends around your life, and someone in your
          corner every week.
        </Text>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Meet your coaches</Text>
          <Text style={styles.sectionHelp}>
            Hand-picked, experienced coaches. Tap one to see their plans and get
            started.
          </Text>
          <CoachDiscoverCards
            creators={coaches}
            emptyTitle="Coaches coming soon"
            emptyBody="New coaches are being added. Check back shortly."
            error={coaches.length === 0 ? coachesError : null}
            loading={coachesLoading}
            onOpenCreator={handleOpenCoach}
            onRetry={() => void refetch()}
            themeMode={themeMode}
          />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>What you get</Text>
          <View style={styles.rows}>{WHAT_YOU_GET.map(renderRow)}</View>
        </View>
      </ScrollView>

      <View
        pointerEvents="box-none"
        style={[styles.footer, { paddingBottom: footerGap + 8 }]}
      >
        {onExploreCoaching ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Explore FitFo Coaching"
            onPress={() => {
              posthog.capture("coaching_intro_explore");
              onExploreCoaching();
            }}
            style={({ pressed }) => [
              styles.primaryButton,
              pressed ? styles.primaryButtonPressed : null,
            ]}
          >
            <Text style={styles.primaryButtonText}>Explore Coaching</Text>
            <Ionicons color={theme.colors.surface} name="arrow-forward" size={18} />
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Continue into the app"
          onPress={() => {
            posthog.capture("coaching_intro_continue");
            onContinue();
          }}
          style={({ pressed }) =>
            onExploreCoaching
              ? [styles.secondaryButton, pressed ? styles.secondaryButtonPressed : null]
              : [styles.primaryButton, pressed ? styles.primaryButtonPressed : null]
          }
        >
          <Text
            style={onExploreCoaching ? styles.secondaryButtonText : styles.primaryButtonText}
          >
            {onExploreCoaching ? "Maybe later" : "Continue"}
          </Text>
          {onExploreCoaching ? null : (
            <Ionicons color={theme.colors.surface} name="arrow-forward" size={18} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    page: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
    scroll: {
      flex: 1,
      flexShrink: 1,
    },
    scrollContent: {
      alignItems: "center",
      gap: 16,
      paddingHorizontal: 28,
    },
    footer: {
      backgroundColor: theme.colors.background,
      borderTopColor: theme.colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      elevation: 8,
      flexShrink: 0,
      gap: 10,
      paddingHorizontal: 28,
      paddingTop: 12,
      zIndex: 2,
    },
    heroIcon: {
      alignItems: "center",
      height: 96,
      justifyContent: "center",
      marginBottom: 4,
      width: 96,
    },
    logo: {
      height: 50,
      width: 50,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Black",
      fontSize: 12,
      fontWeight: "900",
      letterSpacing: 2,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Black",
      fontSize: 27,
      fontWeight: "900",
      letterSpacing: -1,
      lineHeight: 32,
      marginBottom: 2,
      alignSelf: "stretch",
      textAlign: "center",
    },
    subtitle: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "500",
      lineHeight: 20,
      marginBottom: 4,
      maxWidth: 330,
      textAlign: "center",
    },
    section: {
      gap: 10,
      maxWidth: 360,
      width: "100%",
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Black",
      fontSize: 11,
      fontWeight: "900",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    sectionHelp: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 12.5,
      fontWeight: "500",
      lineHeight: 17,
      marginTop: -2,
    },
    rows: {
      gap: 10,
    },
    row: {
      alignItems: "flex-start",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    rowIconWrap: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.16)"
          : "rgba(71, 88, 240, 0.12)",
      borderRadius: 12,
      height: 34,
      justifyContent: "center",
      marginTop: 2,
      width: 34,
    },
    rowTextWrap: {
      flex: 1,
      gap: 2,
    },
    rowTitle: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 14,
      fontWeight: "800",
      lineHeight: 19,
    },
    rowBody: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontSize: 12.5,
      fontWeight: "500",
      lineHeight: 17,
    },
    primaryButton: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor: theme.colors.primary,
      borderRadius: 18,
      flexDirection: "row",
      gap: 10,
      justifyContent: "center",
      maxWidth: 360,
      minHeight: 56,
      ...theme.shadows.primary,
    },
    primaryButtonPressed: {
      opacity: 0.9,
    },
    primaryButtonText: {
      color: theme.colors.surface,
      fontFamily: "Satoshi-Bold",
      fontSize: 16,
      fontWeight: "800",
    },
    secondaryButton: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.04)"
          : "rgba(18, 25, 48, 0.04)",
      borderColor: theme.colors.borderSoft,
      borderRadius: 16,
      borderWidth: 1,
      justifyContent: "center",
      maxWidth: 360,
      minHeight: 48,
    },
    secondaryButtonPressed: {
      opacity: 0.75,
    },
    secondaryButtonText: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "800",
    },
  });
