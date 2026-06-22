import { useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type { CoachingClientMe, CoachingProgramWorkout } from "../types";
import { CreatorSpotlightCard } from "./SavedWorkoutsScreen";

interface CoachingScreenProps {
  me: CoachingClientMe | null;
  loading?: boolean;
  error?: string | null;
  onRefresh: () => void;
  onCompleteWorkout: (args: { week: number; day: number; name: string }) => Promise<void>;
  onCheckin: () => Promise<void>;
  onClaimCode?: (code: string) => Promise<void>;
  onOpenCreatorWorkouts?: () => void;
  themeMode?: ThemeMode;
}

export function CoachingScreen({
  me,
  loading = false,
  error = null,
  onRefresh,
  onCompleteWorkout,
  onCheckin,
  onClaimCode,
  onOpenCreatorWorkouts,
  themeMode = "dark",
}: CoachingScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);

  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [checkedIn, setCheckedIn] = useState(false);
  const [claimCode, setClaimCode] = useState("");
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  const submitClaim = async () => {
    const code = claimCode.trim();
    if (!code || claimBusy || !onClaimCode) return;
    setClaimBusy(true);
    setClaimError(null);
    try {
      await onClaimCode(code);
      setClaimCode("");
    } catch (e) {
      setClaimError(
        e instanceof Error && e.message ? e.message : "That code didn't work. Check and retry.",
      );
    } finally {
      setClaimBusy(false);
    }
  };

  const weekIndex = Math.max(0, (me?.current_week ?? 1) - 1);
  const week = me?.program?.weeks?.[weekIndex] ?? me?.program?.weeks?.[0] ?? null;
  const coachName = me?.coach?.brand_name || me?.coach?.name || "Your coach";

  const markDone = async (dayIdx: number, workout: CoachingProgramWorkout) => {
    const key = `${weekIndex}-${dayIdx}`;
    if (busy[key] || done[key]) return;
    setBusy((b) => ({ ...b, [key]: true }));
    try {
      await onCompleteWorkout({
        week: weekIndex + 1,
        day: workout.day ?? dayIdx + 1,
        name: workout.name,
      });
      setDone((d) => ({ ...d, [key]: true }));
    } finally {
      setBusy((b) => ({ ...b, [key]: false }));
    }
  };

  const doCheckin = async () => {
    if (checkinBusy) return;
    setCheckinBusy(true);
    try {
      await onCheckin();
      setCheckedIn(true);
    } finally {
      setCheckinBusy(false);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingBottom: tabBarScrollPad }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <View style={styles.titleBlock}>
          <Text style={styles.eyebrow}>Get Help</Text>
          <Text style={styles.title}>Coaching</Text>
        </View>
      </View>

      {onOpenCreatorWorkouts ? (
        <CreatorSpotlightCard onPress={onOpenCreatorWorkouts} theme={theme} />
      ) : null}

      {loading && !me ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.stateCard}>
          <Text style={styles.stateBody}>{error}</Text>
          <Pressable onPress={onRefresh} style={styles.ghostBtn}>
            <Text style={styles.ghostBtnText}>Retry</Text>
          </Pressable>
        </View>
      ) : !me?.linked ? (
        <View style={styles.emptyCard}>
          <View style={styles.emptyCopy}>
            <Text style={styles.emptyTitle}>Have an access code?</Text>
            <Text style={styles.emptyBody}>
              Enter the code from your coaching purchase to unlock your program.
            </Text>
          </View>

          <View style={styles.claimRow}>
            <TextInput
              value={claimCode}
              onChangeText={(t) => setClaimCode(t.toUpperCase())}
              placeholder="XXXX-XXXX"
              placeholderTextColor={theme.colors.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!claimBusy}
              style={styles.claimInput}
              onSubmitEditing={() => void submitClaim()}
              returnKeyType="done"
            />
            <Pressable
              disabled={claimBusy || !claimCode.trim()}
              onPress={() => void submitClaim()}
              style={[
                styles.claimBtn,
                claimBusy || !claimCode.trim() ? styles.claimBtnDisabled : null,
              ]}
            >
              {claimBusy ? (
                <ActivityIndicator color={theme.colors.surface} size="small" />
              ) : (
                <Text style={styles.claimBtnText}>Unlock</Text>
              )}
            </Pressable>
          </View>
          {claimError ? <Text style={styles.claimError}>{claimError}</Text> : null}

          <Text style={styles.claimDivider}>or share your username with your coach</Text>
          {me?.my_username ? (
            <View style={styles.usernameBox}>
              <Text style={styles.usernameLabel}>Your username</Text>
              <Text style={styles.usernameValue}>@{me.my_username}</Text>
            </View>
          ) : null}
        </View>
      ) : (
        <>
          {/* Coach */}
          <View style={styles.coachCard}>
            <View style={styles.coachAvatar}>
              {me.coach?.photo_url ? (
                <Image
                  source={{ uri: me.coach.photo_url }}
                  style={styles.coachAvatarImg}
                  resizeMode="cover"
                />
              ) : (
                <Ionicons color={theme.colors.surface} name="barbell" size={20} />
              )}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.coachEyebrow}>YOUR COACH</Text>
              <Text style={styles.coachName}>{coachName}</Text>
              {me.coach?.handle ? (
                <Text style={styles.coachHandle}>@{me.coach.handle}</Text>
              ) : null}
            </View>
          </View>
          {me.coach?.bio ? <Text style={styles.coachBio}>{me.coach.bio}</Text> : null}

          {/* This week */}
          {me.program && week ? (
            <View style={styles.weekCard}>
              <Text style={styles.programName}>{me.program.name}</Text>
              <Text style={styles.weekLabel}>{week.label || `Week ${weekIndex + 1}`}</Text>

              <View style={styles.dayList}>
                {week.workouts.map((workout, di) => {
                  const key = `${weekIndex}-${di}`;
                  const isDone = done[key];
                  return (
                    <View key={di} style={styles.dayCard}>
                      <View style={styles.dayHeader}>
                        <Text style={styles.dayName}>{workout.name}</Text>
                        <Pressable
                          disabled={busy[key] || isDone}
                          onPress={() => markDone(di, workout)}
                          style={[styles.doneBtn, isDone ? styles.doneBtnDone : null]}
                        >
                          {busy[key] ? (
                            <ActivityIndicator color={theme.colors.surface} size="small" />
                          ) : (
                            <Text style={[styles.doneBtnText, isDone ? styles.doneBtnTextDone : null]}>
                              {isDone ? "Done ✓" : "Mark done"}
                            </Text>
                          )}
                        </Pressable>
                      </View>
                      {workout.exercises.length > 0 ? (
                        <View style={styles.exerciseList}>
                          {workout.exercises.map((ex, ei) => (
                            <View key={ei} style={styles.exerciseRow}>
                              <Text style={styles.exerciseName}>{ex.name}</Text>
                              {ex.sets || ex.reps ? (
                                <Text style={styles.exerciseMeta}>
                                  {ex.sets || "?"} × {ex.reps || "?"}
                                  {ex.notes ? `  ·  ${ex.notes}` : ""}
                                </Text>
                              ) : ex.notes ? (
                                <Text style={styles.exerciseMeta}>{ex.notes}</Text>
                              ) : null}
                            </View>
                          ))}
                        </View>
                      ) : (
                        <Text style={styles.exerciseMeta}>Rest / no exercises</Text>
                      )}
                    </View>
                  );
                })}
              </View>
            </View>
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyBody}>
                {coachName} hasn&apos;t assigned a program yet. It&apos;ll show up here.
              </Text>
            </View>
          )}

          {/* Daily check-in */}
          <Pressable
            disabled={checkinBusy || checkedIn}
            onPress={doCheckin}
            style={[styles.checkinBtn, checkedIn ? styles.checkinBtnDone : null]}
          >
            {checkinBusy ? (
              <ActivityIndicator color={theme.colors.surface} />
            ) : (
              <>
                <Ionicons
                  color={checkedIn ? theme.colors.success : theme.colors.surface}
                  name={checkedIn ? "checkmark-circle" : "create-outline"}
                  size={18}
                />
                <Text style={[styles.checkinText, checkedIn ? styles.checkinTextDone : null]}>
                  {checkedIn ? "Checked in today" : "Log today's check-in"}
                </Text>
              </>
            )}
          </Pressable>
        </>
      )}
    </ScrollView>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.colors.background },
    content: { paddingHorizontal: 20, paddingTop: 24, gap: 16 },
    header: {
      paddingHorizontal: 2,
      marginTop: 4,
      marginBottom: 4,
    },
    titleBlock: {
      gap: 4,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 34,
      lineHeight: 38,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -1.4,
    },
    center: { paddingVertical: 48, alignItems: "center" },
    emptyCard: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 18,
      gap: 14,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    emptyCopy: {
      gap: 6,
    },
    emptyTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    emptyBody: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 13,
      lineHeight: 18,
    },
    claimRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    claimInput: {
      flex: 1,
      height: 48,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 14,
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 16,
      letterSpacing: 2,
    },
    claimBtn: {
      height: 48,
      borderRadius: 14,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 18,
      alignItems: "center",
      justifyContent: "center",
      minWidth: 88,
    },
    claimBtnDisabled: { opacity: 0.4 },
    claimBtnText: {
      color: theme.colors.surface,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    claimError: {
      color: theme.colors.error,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 12,
    },
    claimDivider: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 12,
      textAlign: "center",
    },
    usernameBox: {
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 4,
    },
    usernameLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    usernameValue: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    stateCard: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 22,
      gap: 10,
      alignItems: "center",
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    stateBody: {
      color: theme.colors.textSecondary,
      fontFamily: "satoshi",
      fontSize: 14,
      lineHeight: 20,
      textAlign: "center",
    },
    ghostBtn: {
      marginTop: 6,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    ghostBtnText: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      fontSize: 14,
    },
    coachCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 16,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.card,
    },
    coachAvatar: {
      width: 48,
      height: 48,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      overflow: "hidden",
    },
    coachAvatarImg: {
      width: "100%",
      height: "100%",
    },
    coachBio: {
      color: theme.colors.textSecondary,
      fontFamily: "satoshi",
      fontSize: 14,
      lineHeight: 20,
      paddingHorizontal: 2,
      marginTop: -6,
    },
    coachEyebrow: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.1,
    },
    coachName: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    coachHandle: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    weekCard: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 18,
      gap: 4,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    programName: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.4,
    },
    weekLabel: {
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    dayList: { marginTop: 10, gap: 12 },
    dayCard: {
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 14,
      gap: 8,
    },
    dayHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    dayName: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    doneBtn: {
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 14,
      paddingVertical: 7,
      minWidth: 92,
      alignItems: "center",
      justifyContent: "center",
    },
    doneBtnDone: { backgroundColor: theme.colors.surfaceStrong },
    doneBtnText: {
      color: theme.colors.surface,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    doneBtnTextDone: { color: theme.colors.success },
    exerciseList: { gap: 6 },
    exerciseRow: { gap: 1 },
    exerciseName: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    exerciseMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "satoshi",
    },
    checkinBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      minHeight: 54,
      borderRadius: 18,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    checkinBtnDone: {
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.success,
      shadowOpacity: 0,
      elevation: 0,
    },
    checkinText: {
      color: theme.colors.surface,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    checkinTextDone: { color: theme.colors.success },
  });
