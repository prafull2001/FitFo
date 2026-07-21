import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Text } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as FileSystem from "expo-file-system/legacy";

import { useCoachingCoaches } from "../hooks/useCoachingCoaches";
import { F } from "../lib/fonts";
import { getCoachingIntake } from "../lib/api";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import {
  hasCoachingPlanEntitlement,
  isNonPlanHubEntitlement,
  resolveHubEntitlements,
} from "../lib/coachHub";
import { formatCoachDisplayName } from "../lib/coachingCommunityDisplay";
import {
  resolveCoachProfileFromHub,
  type CreatorWorkoutCatalog,
} from "../lib/creatorWorkouts";
import { getTheme, type ThemeMode } from "../theme";
import type {
  CoachingClientMe,
  CoachingIntakeSubmission,
  CoachingPlanDelivery,
  CoachingProgramWorkout,
  UserOnboarding,
} from "../types";
import { CoachingIntakeCard } from "../components/coaching/CoachingIntakeCard";
import { CoachHub } from "../components/coachhub/CoachHub";
import { PlanExerciseNotes } from "../components/coachhub/PlanExerciseNotes";
import { useCoachingHub } from "../hooks/useCoachingHub";
import { parseProgramHeadline } from "../lib/coachProgramsShared";

const COACHING_CONTACT_EMAIL = "coaching@fitfo.app";

interface CoachingScreenProps {
  me: CoachingClientMe | null;
  accessToken?: string | null;
  loading?: boolean;
  error?: string | null;
  onRefresh: () => void;
  onCompleteWorkout: (args: { week: number; day: number; name: string }) => Promise<void>;
  onSubmitIntake: (submission: CoachingIntakeSubmission) => Promise<void>;
  onViewWorkoutLogs?: (sessionId: string) => void;
  onClaimCode?: (code: string) => Promise<void>;
  onOpenCreatorWorkouts?: () => void;
  onOpenCoachProfile?: (coach: CreatorWorkoutCatalog) => void;
  onCoachingImmersiveChange?: (immersive: boolean) => void;
  onboarding?: UserOnboarding | null;
  themeMode?: ThemeMode;
  username?: string | null;
  onSaveUsername?: (username: string) => Promise<void>;
  usernameChangedAt?: string | null;
}

export function CoachingScreen({
  me,
  accessToken = null,
  loading = false,
  error = null,
  onRefresh,
  onCompleteWorkout,
  onSubmitIntake,
  onViewWorkoutLogs,
  onClaimCode,
  onOpenCreatorWorkouts,
  onOpenCoachProfile,
  onCoachingImmersiveChange,
  onboarding = null,
  themeMode = "dark",
  username = null,
  onSaveUsername,
  usernameChangedAt = null,
}: CoachingScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const { hub, loading: hubLoading, refetch: refetchHub } = useCoachingHub(accessToken);

  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [claimCode, setClaimCode] = useState("");
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const { catalog: coachingCoaches } = useCoachingCoaches();
  const planCoach = useMemo(() => {
    return (
      resolveHubEntitlements(hub).find((entry) => !isNonPlanHubEntitlement(entry))?.coach ??
      null
    );
  }, [hub]);
  const sameCoachAsMe = Boolean(planCoach?.id && planCoach.id === me?.coach?.id);
  const coachName = formatCoachDisplayName({
    coachName: planCoach?.name ?? me?.coach?.name,
    brandName: sameCoachAsMe || !planCoach ? me?.coach?.brand_name : null,
    handle: planCoach?.handle ?? me?.coach?.handle,
  });
  // Community-only members get a roster row too — don't force plan intake on them.
  const needsIntakeGate =
    !hubLoading &&
    hasCoachingPlanEntitlement(hub) &&
    Boolean(me?.client?.id) &&
    !me?.client?.intake_completed_at;

  const loadSavedIntake = useCallback(async () => {
    if (!accessToken) return null;
    const result = await getCoachingIntake(accessToken);
    return result.intake;
  }, [accessToken]);

  const refreshAll = useCallback(() => {
    refetchHub();
    onRefresh();
  }, [onRefresh, refetchHub]);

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

  const openCoachingContact = () => {
    const mailto = `mailto:${COACHING_CONTACT_EMAIL}?subject=${encodeURIComponent("Coaching question")}`;
    Linking.openURL(mailto).catch(() => {
      Alert.alert("Email unavailable", `Reach us at ${COACHING_CONTACT_EMAIL}`);
    });
  };

  const weekIndex = Math.max(0, (me?.current_week ?? 1) - 1);
  const week = me?.program?.weeks?.[weekIndex] ?? me?.program?.weeks?.[0] ?? null;
  const coachProfile = useMemo(() => {
    const coachId = me?.coach?.id;
    const coachHandle = me?.coach?.handle?.replace(/^@/, "").toLowerCase();
    return coachingCoaches.find(
      (coach) =>
        coach.id === coachId ||
        (Boolean(coachHandle) && coach.handle.replace(/^@/, "").toLowerCase() === coachHandle),
    );
  }, [coachingCoaches, me?.coach?.handle, me?.coach?.id]);
  const canOpenCoachProfile = Boolean(coachProfile && onOpenCoachProfile);
  const planDelivery = me?.plan_delivery ?? null;

  const downloadNutritionPlan = async () => {
    const markdown = planDelivery?.nutrition_markdown?.trim();
    if (!markdown) return;
    try {
      const uri = `${FileSystem.documentDirectory ?? ""}fitfo-nutrition-plan.md`;
      await FileSystem.writeAsStringAsync(uri, markdown, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      // Loaded lazily so the native `RNShare` module is only required when the
      // user actually shares — avoids a startup crash on builds that don't yet
      // bundle react-native-share's native code.
      const Share = (await import("react-native-share")).default;
      await Share.open({
        url: uri,
        type: "text/markdown",
        title: "FitFo Nutrition Plan",
        failOnCancel: false,
      });
    } catch (downloadError) {
      Alert.alert(
        "Download failed",
        downloadError instanceof Error
          ? downloadError.message
          : "We couldn't download your nutrition plan. Please try again.",
      );
    }
  };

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

  // Paid members land on the Coach Hub. Everyone else keeps the discovery /
  // claim / program experience below.
  const hubEntitlements = hub?.activeEntitlements ?? [];
  const waitingForPostJoinIntake =
    Boolean(me?.linked || me?.client?.id) &&
    !me?.client?.intake_completed_at &&
    (hubLoading || hub === null);

  if (waitingForPostJoinIntake) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  if (needsIntakeGate && accessToken) {
    return (
      <View style={styles.container}>
        <CoachingIntakeCard
          clientId={me?.client?.id}
          coachName={coachName}
          coachPhotoUrl={me?.coach?.photo_url}
          coachHandle={me?.coach?.handle}
          coachId={me?.coach?.id}
          completed={false}
          onSubmit={onSubmitIntake}
          onLoadIntake={loadSavedIntake}
          onCompleted={() => {
            // Defer refresh until Done so the gate doesn't unmount mid-submit.
            refreshAll();
          }}
          blocking
          forceOpen
          onboardingPrefill={onboarding}
          themeMode={themeMode}
        />
      </View>
    );
  }

  if (hubLoading && hubEntitlements.length === 0 && !me?.linked) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  if (accessToken && hubEntitlements.length > 0) {
    return (
      <CoachHub
        accessToken={accessToken}
        entitlements={hubEntitlements}
        themeMode={themeMode}
        onImmersiveChange={onCoachingImmersiveChange}
        program={me?.program ?? null}
        currentWeek={me?.current_week ?? null}
        planDelivery={planDelivery}
        recentSessions={me?.recent_sessions}
        onCompleteWorkout={onCompleteWorkout}
        onSubmitIntake={onSubmitIntake}
        onLoadIntake={loadSavedIntake}
        onViewWorkoutLogs={onViewWorkoutLogs}
        onRefresh={() => {
          refetchHub();
          onRefresh();
        }}
        onOpenDiscover={onOpenCreatorWorkouts}
        onViewCoachProfile={
          onOpenCoachProfile
            ? (coach) => {
                onOpenCoachProfile(resolveCoachProfileFromHub(coach, coachingCoaches));
              }
            : undefined
        }
        onSaveUsername={onSaveUsername}
        username={username}
        usernameChangedAt={usernameChangedAt}
      />
    );
  }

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
        <View style={styles.emptySection}>
          <View style={styles.emptyMain}>
            <View style={styles.codeBlock}>
            <View style={styles.codeCopy}>
              <Text style={styles.codeLabel}>Access code</Text>
              <Text style={styles.codeHint}>From your coaching purchase</Text>
            </View>

            <TextInput
              value={claimCode}
              onChangeText={(t) => setClaimCode(t.toUpperCase())}
              placeholder="XXXX-XXXX"
              placeholderTextColor={
                theme.mode === "dark" ? "rgba(255, 248, 245, 0.22)" : "rgba(22, 40, 103, 0.28)"
              }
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
              style={({ pressed }) => [
                styles.claimBtn,
                claimBusy || !claimCode.trim() ? styles.claimBtnDisabled : null,
                pressed && claimCode.trim() && !claimBusy ? styles.claimBtnPressed : null,
              ]}
            >
              {claimBusy ? (
                <ActivityIndicator
                  color={theme.mode === "dark" ? "#150803" : "#FFFFFF"}
                  size="small"
                />
              ) : (
                <Text style={styles.claimBtnText}>Unlock</Text>
              )}
            </Pressable>

            {claimError ? <Text style={styles.claimError}>{claimError}</Text> : null}
          </View>
          </View>

          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Email ${COACHING_CONTACT_EMAIL}`}
            onPress={openCoachingContact}
            style={({ pressed }) => [
              styles.contactCta,
              pressed ? styles.contactCtaPressed : null,
            ]}
          >
            <Text style={styles.contactLabel}>Any questions? Contact</Text>
            <Text style={styles.contactEmail}>{COACHING_CONTACT_EMAIL}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.linkedBody}>
          {!me.program && !planDelivery ? (
            <CoachingIntakeCard
              clientId={me.client?.id}
              coachName={coachName}
              coachPhotoUrl={me.coach?.photo_url}
              coachHandle={me.coach?.handle}
              coachId={me.coach?.id}
              completed={Boolean(me.client?.intake_completed_at)}
              onSubmit={onSubmitIntake}
              onLoadIntake={loadSavedIntake}
              onCompleted={refreshAll}
              onboardingPrefill={onboarding}
              themeMode={themeMode}
            />
          ) : null}

          {planDelivery ? (
            <PlanDeliveryCard
              clientId={me.client?.id}
              coachName={coachName}
              coachPhotoUrl={me.coach?.photo_url}
              coachHandle={me.coach?.handle}
              coachId={me.coach?.id}
              onDownload={downloadNutritionPlan}
              onLoadIntake={loadSavedIntake}
              onRefresh={refreshAll}
              onSubmitIntake={onSubmitIntake}
              plan={planDelivery}
              styles={styles}
              theme={theme}
              themeMode={themeMode}
            />
          ) : null}

          {/* Coach */}
          <Pressable
            accessibilityRole={canOpenCoachProfile ? "button" : undefined}
            accessibilityLabel={
              canOpenCoachProfile ? `View ${coachName}'s coaching profile` : undefined
            }
            disabled={!canOpenCoachProfile}
            onPress={() => {
              if (coachProfile && onOpenCoachProfile) {
                onOpenCoachProfile(coachProfile);
              }
            }}
            style={({ pressed }) => [
              styles.coachCard,
              pressed && canOpenCoachProfile ? styles.coachCardPressed : null,
            ]}
          >
            <LinearGradient
              colors={
                theme.mode === "dark"
                  ? ["rgba(255, 111, 34, 0.17)", "rgba(255, 111, 34, 0.0)"]
                  : ["rgba(71, 88, 240, 0.12)", "rgba(71, 88, 240, 0.0)"]
              }
              pointerEvents="none"
              style={styles.coachCardGlow}
            />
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
            {canOpenCoachProfile ? (
              <View style={styles.coachProfileAction}>
                <Ionicons color={theme.colors.primary} name="arrow-forward" size={18} />
              </View>
            ) : null}
            {me.coach?.bio ? (
              <Text numberOfLines={2} style={styles.coachBio}>
                {me.coach.bio}
              </Text>
            ) : null}
            {canOpenCoachProfile ? (
              <View style={styles.coachProfileFooter}>
                <Text style={styles.coachProfileText}>View coaching profile</Text>
                <Ionicons color={theme.colors.primary} name="chevron-forward" size={15} />
              </View>
            ) : null}
          </Pressable>

          {/* This week */}
          {me.program && week ? (
            <View style={styles.weekCard}>
              <ProgramHeadline name={me.program.name} styles={styles} />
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
                                <Text style={styles.exercisePrescription}>
                                  {ex.sets || "?"} × {ex.reps || "?"}
                                </Text>
                              ) : null}
                              <PlanExerciseNotes
                                notes={ex.notes}
                                sets={ex.sets}
                                reps={ex.reps}
                                themeMode={themeMode}
                              />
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
          ) : null}
        </View>
      )}
    </ScrollView>
  );
}

function ProgramHeadline({
  name,
  styles,
}: {
  name: string;
  styles: ReturnType<typeof createStyles>;
}) {
  const headline = parseProgramHeadline(name);
  return (
    <>
      <Text style={styles.programName}>{headline.title}</Text>
      {headline.chips.length ? (
        <View style={styles.programMetaRow}>
          {headline.chips.map((chip) => (
            <View key={chip} style={styles.programMetaChip}>
              <Text style={styles.programMetaChipText}>{chip}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}

function PlanDeliveryCard({
  clientId,
  coachName,
  coachPhotoUrl,
  coachHandle,
  coachId,
  onDownload,
  onLoadIntake,
  onRefresh,
  onSubmitIntake,
  plan,
  styles,
  theme,
  themeMode = "dark",
}: {
  clientId?: string | null;
  coachName: string;
  coachPhotoUrl?: string | null;
  coachHandle?: string | null;
  coachId?: string | null;
  onDownload: () => void;
  onLoadIntake: () => Promise<CoachingIntakeSubmission | null>;
  onRefresh: () => void;
  onSubmitIntake: (submission: CoachingIntakeSubmission) => Promise<void>;
  plan: CoachingPlanDelivery;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
  themeMode?: ThemeMode;
}) {
  const pendingReview = plan.status === "pending_review";
  const waiting = pendingReview || plan.status === "queued" || plan.status === "generating";
  const nutrition = plan.nutrition_plan;
  const ready = Boolean(plan.nutrition_markdown);

  return (
    <View style={[styles.planCard, waiting ? styles.planCardWaiting : null]}>
      <View style={styles.planHeaderRow}>
        <View style={styles.planIcon}>
          <Ionicons
            color={theme.colors.surface}
            name={waiting ? "hourglass-outline" : "checkmark"}
            size={20}
          />
        </View>
        <View style={styles.planHeaderCopy}>
          <Text style={styles.planEyebrow}>
            {waiting
              ? pendingReview
                ? "PLAN IN REVIEW"
                : plan.kind === "revision"
                  ? "PLAN UPDATE REQUESTED"
                  : "PLAN IN PROGRESS"
              : "YOUR COACHING PLAN"}
          </Text>
          <Text style={styles.planTitle}>
            {waiting
              ? pendingReview
                ? "Your coach is finalizing your plan"
                : plan.kind === "revision"
                  ? "We’re updating your plan"
                  : "We’re building your plan"
              : "Workouts + nutrition are ready"}
          </Text>
        </View>
      </View>

      {waiting ? (
        <>
          {pendingReview ? (
            <Text style={styles.planBody}>
              {`${coachName || "Your coach"} is reviewing your program. You'll get a notification the moment it's ready.`}
            </Text>
          ) : (
            <Text style={styles.planBody}>
              Your coach is building your program from your brief. You&apos;ll get a notification when it&apos;s ready.
            </Text>
          )}
          <CoachingIntakeCard
            clientId={clientId}
            coachName={coachName}
            coachPhotoUrl={coachPhotoUrl}
            coachHandle={coachHandle}
            coachId={coachId}
            completed
            onSubmit={onSubmitIntake}
            onLoadIntake={onLoadIntake}
            onCompleted={onRefresh}
            variant="plan-update"
            themeMode={themeMode}
          />
        </>
      ) : ready ? (
        <>
          <Text style={styles.planBody}>
            Your 10-week workouts are scheduled on your FitFo calendar. Your nutrition plan is below and can be downloaded anytime.
          </Text>
          {plan.change_pending ? (
            <View style={styles.planPendingNote}>
              <Ionicons color={theme.colors.primary} name="time-outline" size={16} />
              <Text style={styles.planPendingText}>Update in progress</Text>
            </View>
          ) : null}
          {nutrition ? (
            <View style={styles.macroGrid}>
              <PlanMacro label="Calories" value={nutrition.calories ? `${nutrition.calories}` : "—"} styles={styles} />
              <PlanMacro label="Protein" value={nutrition.protein_g ? `${nutrition.protein_g}g` : "—"} styles={styles} />
              <PlanMacro label="Carbs" value={nutrition.carbs_g ? `${nutrition.carbs_g}g` : "—"} styles={styles} />
              <PlanMacro label="Fat" value={nutrition.fat_g ? `${nutrition.fat_g}g` : "—"} styles={styles} />
            </View>
          ) : null}
          <Text numberOfLines={7} style={styles.planPreview}>
            {plan.nutrition_markdown}
          </Text>
          <View style={styles.planActions}>
            <Pressable onPress={onDownload} style={styles.planPrimaryBtn}>
              <Ionicons color={theme.colors.surface} name="download-outline" size={17} />
              <Text style={styles.planPrimaryBtnText}>Download diet plan</Text>
            </Pressable>
          </View>
          <CoachingIntakeCard
            clientId={clientId}
            coachName={coachName}
            coachPhotoUrl={coachPhotoUrl}
            coachHandle={coachHandle}
            coachId={coachId}
            completed
            onSubmit={onSubmitIntake}
            onLoadIntake={onLoadIntake}
            onCompleted={onRefresh}
            variant="plan-update"
            themeMode={themeMode}
          />
        </>
      ) : (
        <>
          <Text style={styles.planBody}>
            We ran into a problem preparing this plan. Your coaching team has been notified.
          </Text>
          <Pressable onPress={onRefresh} style={styles.planSecondaryBtn}>
            <Text style={styles.planSecondaryBtnText}>Refresh</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

function PlanMacro({
  label,
  value,
  styles,
}: {
  label: string;
  value: string;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.macroCell}>
      <Text style={styles.macroValue}>{value}</Text>
      <Text style={styles.macroLabel}>{label}</Text>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.colors.background },
    content: {
      flexGrow: 1,
      paddingHorizontal: 28,
      paddingTop: 8,
    },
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
      fontFamily: F.bold,
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 34,
      lineHeight: 38,
      fontFamily: F.bold,
      letterSpacing: -1.4,
    },
    center: { flex: 1, paddingVertical: 48, alignItems: "center", justifyContent: "center" },
    emptySection: {
      flex: 1,
      paddingBottom: 48,
      minHeight: 360,
    },
    emptyMain: {
      flex: 1,
      justifyContent: "center",
      gap: 36,
    },
    codeBlock: {
      gap: 20,
    },
    codeCopy: {
      gap: 6,
    },
    codeLabel: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: F.medium,
      letterSpacing: -0.2,
    },
    codeHint: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
    },
    claimInput: {
      height: 58,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.14)" : "rgba(22, 40, 103, 0.14)",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.03)" : "rgba(255, 255, 255, 0.72)",
      paddingHorizontal: 18,
      color: theme.colors.textPrimary,
      fontFamily: F.display,
      fontSize: 22,
      letterSpacing: 5,
      textAlign: "center",
    },
    claimBtn: {
      height: 52,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    claimBtnPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.992 }],
    },
    claimBtnDisabled: { opacity: 0.34 },
    claimBtnText: {
      color: theme.mode === "dark" ? "#150803" : "#FFFFFF",
      fontSize: 15,
      fontFamily: F.bold,
      letterSpacing: 0.2,
    },
    claimError: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 12,
      textAlign: "center",
      lineHeight: 17,
    },
    contactCta: {
      alignItems: "center",
      gap: 4,
      paddingTop: 8,
    },
    contactCtaPressed: {
      opacity: 0.72,
    },
    contactLabel: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: F.regular,
      textAlign: "center",
    },
    contactEmail: {
      color: theme.colors.primary,
      fontSize: 14,
      fontFamily: F.medium,
      textAlign: "center",
    },
    linkedBody: {
      gap: 16,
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
      fontFamily: "Satoshi-Regular",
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
      flexWrap: "wrap",
      alignItems: "center",
      gap: 14,
      borderRadius: 24,
      backgroundColor: theme.colors.surface,
      padding: 17,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      overflow: "hidden",
      ...theme.shadows.card,
    },
    coachCardPressed: { opacity: 0.88, transform: [{ scale: 0.992 }] },
    coachCardGlow: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: 24,
    },
    coachAvatar: {
      width: 54,
      height: 54,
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
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 13,
      lineHeight: 18,
      flexBasis: "100%",
      marginTop: -4,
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
    coachProfileAction: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.16)" : "rgba(71, 88, 240, 0.10)",
    },
    coachProfileFooter: {
      flexBasis: "100%",
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      borderTopWidth: 1,
      borderTopColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(18, 18, 18, 0.08)",
      marginTop: 2,
      paddingTop: 11,
    },
    coachProfileText: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      fontSize: 13,
      letterSpacing: -0.1,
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
    programMetaRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
      marginTop: 6,
      marginBottom: 2,
    },
    programMetaChip: {
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    programMetaChipText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      fontSize: 11,
      lineHeight: 14,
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
    exerciseList: { gap: 8 },
    exerciseRow: { gap: 2 },
    exerciseName: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    exercisePrescription: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    exerciseMeta: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Regular",
    },
    planCard: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 18,
      gap: 12,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    planCardWaiting: {
      borderColor: theme.mode === "dark" ? "rgba(255, 111, 34, 0.38)" : "rgba(71, 88, 240, 0.32)",
    },
    planHeaderRow: { flexDirection: "row", alignItems: "center", gap: 11 },
    planIcon: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    planHeaderCopy: { flex: 1, gap: 1 },
    planEyebrow: {
      color: theme.colors.primary,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.05,
    },
    planTitle: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.35,
    },
    planBody: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    planPendingNote: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 10,
      backgroundColor: theme.mode === "dark" ? "rgba(255, 111, 34, 0.12)" : "rgba(71, 88, 240, 0.08)",
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    planPendingText: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    macroGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    macroCell: {
      width: "23%",
      minWidth: 68,
      flexGrow: 1,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceMuted,
      paddingHorizontal: 9,
      paddingVertical: 10,
      gap: 2,
    },
    macroValue: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    macroLabel: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      textTransform: "uppercase",
    },
    planPreview: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 12,
    },
    planActions: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
    planPrimaryBtn: {
      minHeight: 42,
      borderRadius: 12,
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: "row",
      gap: 7,
      alignItems: "center",
      justifyContent: "center",
    },
    planPrimaryBtnText: {
      color: theme.colors.surface,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    planSecondaryBtn: {
      minHeight: 40,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingHorizontal: 12,
      paddingVertical: 9,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      alignSelf: "flex-start",
    },
    planSecondaryBtnText: {
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    planBtnDisabled: { opacity: 0.45 },
    changeForm: { gap: 8, paddingTop: 2 },
    changeLabel: {
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    changeInput: {
      minHeight: 96,
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceMuted,
      color: theme.colors.textPrimary,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    changeError: {
      color: theme.colors.error,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
  });
