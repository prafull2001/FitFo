import { useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { submitClientTestimonial, type CoachingHubTestimonial } from "../../lib/api";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";
import { HubScreenHeader } from "./HubScreenHeader";

interface AddTestimonialScreenProps {
  accessToken: string;
  coachId: string;
  coachName: string;
  testimonial: CoachingHubTestimonial;
  themeMode: ThemeMode;
  onBack: () => void;
  onSubmitted: () => void;
}

const MAX_QUOTE_LEN = 500;

export function AddTestimonialScreen({
  accessToken,
  coachId,
  coachName,
  testimonial,
  themeMode,
  onBack,
  onSubmitted,
}: AddTestimonialScreenProps) {
  const theme = getTheme(themeMode);
  const s = createStyles(themeMode);
  const insets = useSafeAreaInsets();
  const androidBottomInset = Platform.OS === "android" ? insets.bottom : 0;

  const [quote, setQuote] = useState(testimonial.submittedQuote ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(testimonial.hasSubmitted);

  const submit = async () => {
    const trimmed = quote.trim();
    if (trimmed.length < 3) {
      setError("Please write at least a few words.");
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await submitClientTestimonial(accessToken, { coachId, quote: trimmed });
      setDone(true);
      onSubmitted();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not submit right now. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={s.root}>
      <HubScreenHeader title="Add testimonial" themeMode={themeMode} onBack={onBack} />
      <ScrollView
        style={s.scroll}
        contentContainerStyle={[s.content, { paddingBottom: 24 + androidBottomInset }]}
        keyboardShouldPersistTaps="handled"
      >
        {done ? (
          <View style={s.doneCard}>
            <View style={s.doneIcon}>
              <Ionicons name="checkmark" size={28} color={theme.colors.primary} />
            </View>
            <Text style={s.doneTitle}>Thank you</Text>
            <Text style={s.doneBody}>
              Your testimonial was sent to {coachName}. They may share it on their coaching page.
            </Text>
            {quote.trim() ? (
              <Text style={s.doneQuote}>&ldquo;{quote.trim()}&rdquo;</Text>
            ) : null}
          </View>
        ) : (
          <>
            <Text style={s.lead}>
              Share a short quote about your experience with {coachName}. This helps other people
              decide if coaching is right for them.
            </Text>
            <TextInput
              value={quote}
              onChangeText={(text) => {
                setQuote(text.slice(0, MAX_QUOTE_LEN));
                setError(null);
              }}
              placeholder={`"Best coach I've ever had."`}
              placeholderTextColor={theme.colors.textMuted}
              multiline
              textAlignVertical="top"
              style={s.input}
            />
            <Text style={s.counter}>
              {quote.trim().length}/{MAX_QUOTE_LEN}
            </Text>
            {error ? <Text style={s.error}>{error}</Text> : null}
            <Pressable
              accessibilityRole="button"
              disabled={submitting}
              onPress={() => void submit()}
              style={({ pressed }) => [
                s.submitBtn,
                submitting ? s.submitBtnDisabled : null,
                pressed && !submitting ? s.pressed : null,
              ]}
            >
              {submitting ? (
                <ActivityIndicator color={themeMode === "dark" ? "#1a1208" : "#fff"} />
              ) : (
                <Text style={s.submitText}>Submit testimonial</Text>
              )}
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function createStyles(mode: ThemeMode) {
  const theme = getTheme(mode);
  const c = theme.colors;
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    scroll: { flex: 1 },
    content: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: 8,
      gap: 12,
    },
    lead: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 21,
      color: c.textSecondary,
    },
    input: {
      minHeight: 140,
      borderRadius: COACHING_PAGE.cardRadius,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      paddingHorizontal: COACHING_PAGE.cardPad,
      paddingVertical: 14,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      color: c.textPrimary,
    },
    counter: {
      alignSelf: "flex-end",
      fontFamily: F.regular,
      fontSize: 12,
      color: c.textMuted,
    },
    error: {
      fontFamily: F.regular,
      fontSize: 13,
      color: "#f87171",
    },
    submitBtn: {
      marginTop: 4,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 14,
      backgroundColor: c.primary,
      paddingVertical: 15,
    },
    submitBtnDisabled: { opacity: 0.6 },
    submitText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: mode === "dark" ? "#1a1208" : "#fff",
    },
    pressed: { opacity: 0.88 },
    doneCard: {
      alignItems: "center",
      borderRadius: COACHING_PAGE.cardRadius,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      paddingHorizontal: COACHING_PAGE.cardPad,
      paddingVertical: 28,
      gap: 10,
    },
    doneIcon: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: mode === "dark" ? "rgba(255,90,20,0.15)" : "rgba(255,90,20,0.12)",
    },
    doneTitle: {
      fontFamily: F.bold,
      fontSize: 20,
      color: c.textPrimary,
    },
    doneBody: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 21,
      color: c.textSecondary,
      textAlign: "center",
    },
    doneQuote: {
      marginTop: 8,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      color: c.textPrimary,
      textAlign: "center",
      fontStyle: "italic",
    },
  });
}
