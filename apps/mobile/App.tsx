import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState } from "react";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import {
  ActivityIndicator,
  Alert,
  AppState,
  InteractionManager,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "./src/components/LocalizedText";
import {
  initialWindowMetrics,
  SafeAreaProvider,
  SafeAreaView,
} from "react-native-safe-area-context";
import {
  AppShellInsetsProvider,
  AppScreenFrame,
  DeviceInsetsProvider,
  FitFoModal,
  resolveShellTopInset,
  resolveScreenBottomInset,
} from "./src/lib/appInsets";
import { Ionicons } from "@expo/vector-icons";
import {
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFonts } from "expo-font";
import { PostHogProvider } from "posthog-react-native";

import { posthog } from "./src/lib/posthog";
import {
  getWorkoutEventContextFromRoutine,
  inferWorkoutSource,
  markFirstExerciseLoggedIfNeeded,
  syncPaidUserPersonProperties,
  trackAppOpened,
  trackFirstExerciseLogged,
  trackStartWorkoutTapped,
  trackWorkoutCardViewed,
  trackWorkoutCompleted,
  trackWorkoutPreviewOpened,
  type WorkoutAnalyticsSource,
} from "./src/lib/activationAnalytics";
import {
  trackAccountCreated,
  trackCancelRefundRequest,
  trackCommunityJoined,
  trackProgramJoined,
} from "./src/lib/launchAnalytics";
import {
  applySignupAttributionToPostHog,
  captureSignupAttributionFromUrl,
  mergePendingSignupAttribution,
  readJoinCreatorHandle,
  trackFirstCreatorSelected,
} from "./src/lib/growthAnalytics";
import {
  getWorkoutCompletionRatio,
  maybePromptStoreReviewAfterWorkout,
  qualifiesForStoreReviewPrompt,
} from "./src/lib/storeReviewPrompt";
import {
  markBodyMeasurementPromptHandled,
  shouldPromptBodyMeasurementCheckin,
} from "./src/lib/bodyMeasurementPrompt";
import { applyDefaultFont, SATOSHI_FONT_ASSETS } from "./src/lib/fonts";
import { useHardwareBackHandler } from "./src/hooks/useHardwareBackHandler";

const LogCardioModal = lazy(() =>
  import("./src/components/LogCardioModal").then((mod) => ({
    default: mod.LogCardioModal,
  })),
);
import { AddWorkoutModal } from "./src/components/AddWorkoutModal";
import { CustomProgramBuilderModal } from "./src/components/CustomProgramBuilderModal";
import {
  CancellationFeedbackModal,
  type CancellationFeedbackSubmit,
} from "./src/components/CancellationFeedbackModal";
import { CancelRetentionModal } from "./src/components/CancelRetentionModal";
import {
  ManageProCreatorCodeModal,
} from "./src/components/ManageProCreatorCodeModal";
import {
  ManageProMenuModal,
  type ManageProMenuAction,
} from "./src/components/ManageProMenuModal";
import { ActiveWorkoutReplaceConfirmModal } from "./src/components/ActiveWorkoutReplaceConfirmModal";
import { WorkoutDiscardFeedbackModal } from "./src/components/WorkoutDiscardFeedbackModal";
import { RemoveWorkoutConfirmModal } from "./src/components/RemoveWorkoutConfirmModal";
import { UnscheduleWorkoutConfirmModal } from "./src/components/UnscheduleWorkoutConfirmModal";
import { FirstHubTipModal } from "./src/components/FirstHubTipModal";
import { FirstWorkoutPromptSheet } from "./src/components/FirstWorkoutPromptSheet";
import { BodyMeasurementLogSheet } from "./src/components/progress/BodyMeasurementLogSheet";
import { WorkoutTogetherInviteSheet } from "./src/components/friends/WorkoutTogetherInviteSheet";
import { AddFriendsSheet } from "./src/components/friends/AddFriendsSheet";
import { PostPaywallWelcomeModal } from "./src/components/PostPaywallWelcomeModal";
import { CoachProUnlockedModal } from "./src/components/CoachProUnlockedModal";
import { InvitePeopleModal } from "./src/components/InvitePeopleModal";
import { WelcomeBackModal } from "./src/components/WelcomeBackModal";
import { ServerUnavailableModal } from "./src/components/ServerUnavailableModal";
import { VoiceWorkoutCreatedModal } from "./src/components/VoiceWorkoutCreatedModal";
import { WorkoutProgressionNoticeModal } from "./src/components/WorkoutProgressionNoticeModal";
import {
  SavedWorkoutsCoachmark,
  type CoachmarkPlacement,
  type CoachmarkRect,
} from "./src/components/SavedWorkoutsCoachmark";
import { FitfoLoadingAnimation } from "./src/components/FitfoLoadingAnimation";
import { RootErrorBoundary } from "./src/components/RootErrorBoundary";
import { BottomNav, type BottomNavTabRect } from "./src/components/BottomNav";
import { CoachingTabTip } from "./src/components/CoachingTabTip";
import { MainTabPager } from "./src/components/MainTabPager";
import {
  ScheduleWorkoutModal,
  HUB_SCHEDULE_PLACEHOLDER_ID,
  QUICK_START_SCHEDULE_ID,
  buildQuickStartScheduleTarget,
  type ScheduleWorkoutTarget,
} from "./src/components/ScheduleWorkoutModal";
import { useShareIntent } from "expo-share-intent";
import { useIngestionJob } from "./src/hooks/useIngestionJob";
import { useRevenueCat } from "./src/hooks/useRevenueCat";
import { useCoachingHub } from "./src/hooks/useCoachingHub";
import { useFriends } from "./src/hooks/useFriends";
import { useFriendRequests } from "./src/hooks/useFriendRequests";
import { useFriendChallenges } from "./src/hooks/useFriendChallenges";
import { useAppVersionGate } from "./src/hooks/useAppVersionGate";
import {
  appleWatchSessionIdFor,
  markAppleWatchSessionOutcome,
  useAppleWatchWorkoutSync,
} from "./src/hooks/useAppleWatchWorkoutSync";
import {
  extractIngestibleUrlFromSharePayload,
  useSharedIngestUrl,
} from "./src/hooks/useSharedIngestUrl";
import {
  clearStoredActiveSession,
  countLoggedSetsInSession,
  getStoredActiveSession,
  storeActiveSession,
} from "./src/lib/activeSessionStorage";
import {
  buildActiveWorkoutPresencePayload,
} from "./src/lib/activeWorkoutPresence";
import {
  syncCompletedWorkoutToAppleHealth,
  syncCardioWorkoutToAppleHealth,
} from "./src/lib/appleHealthService";
import type { AppleHealthWorkoutSyncResult } from "./src/lib/appleHealthService";
import {
  clearActiveWorkoutPresence,
  completeCommunityWorkout,
  upsertActiveWorkoutPresence,
} from "./src/lib/api";
import {
  clearAuthSession,
  getStoredAuthSession,
  storeAuthSession,
} from "./src/lib/authStorage";
import {
  hasCoachingPlanEntitlement,
  isCoachingTabMember,
  isCommunityOnlyHubEntitlement,
  isNonPlanHubEntitlement,
  isOutreachOnlyHubEntitlement,
  resolveCoachingTier,
  resolveHubEntitlements,
  resolveOutreachCoaches,
  shouldOpenDmInCommunityInbox,
} from "./src/lib/coachHub";
import {
  COMMUNITY_PROGRESSION_FAILED_MESSAGE,
  communityLogsFromSession,
  communityProgrammingErrorMessage,
  communityWorkoutToPlan,
  isCommunityProgrammingGateActive,
  isCommunityProgressionAlreadyAppliedError,
  type CommunityNextWorkoutResponse,
} from "./src/lib/communityProgramming";
import type { CommunityTab } from "./src/screens/CommunityScreen";
import {
  clearCachedCoachingMe,
  readCachedCoachingMe,
  writeCachedCoachingMe,
} from "./src/lib/coachingMeStorage";
import { clearCachedCoachingHub } from "./src/lib/coachingHubStorage";
import {
  clearPendingIngestJob,
  readPendingIngestJob,
  writePendingIngestJob,
} from "./src/lib/ingestJobStorage";
import {
  getStoredMeasurementUnit,
  storeMeasurementUnit,
} from "./src/lib/measurementUnitStorage";
import type { MeasurementUnitSystem } from "./src/lib/measurementUnits";
import { weightUnitForSystem } from "./src/lib/measurementUnits";
import {
  isPasswordResetUrl,
  parsePasswordResetToken,
} from "./src/lib/passwordResetLink";
import {
  isClaimCodeRedeemUrl,
  parseClaimCodeFromUrl,
  parseClaimUsernameFromUrl,
} from "./src/lib/claimCodeLink";
import {
  clearPendingClaimCode,
  readPendingClaimCode,
  readPendingClaimUsername,
  storePendingClaimCode,
} from "./src/lib/pendingClaimCode";
import {
  ApiError,
  appleSignIn,
  googleSignIn,
  emailLogin,
  emailSignup,
  passwordLogin,
  passwordSignup,
  requestPasswordReset,
  resetPassword,
  checkAccountStatus,
  isAuthInfrastructureError,
  completeCoachingWorkout,
  createBodyWeightEntry,
  createBodyWaistEntry,
  createCardioLog,
  createCompletedWorkout,
  createRestDayWorkout,
  createIngestionJob,
  claimCoaching,
  createScheduledWorkout,
  fetchCoachingClientMe,
  getDailyCheckinToday,
  redeemLaunchCommunityCode,
  scheduleCoachingProgramWeek,
  deleteBodyProgressGoal,
  deleteAccount,
  deleteCompletedWorkout,
  deleteProfileAvatar,
  deleteSavedWorkout,
  deleteScheduledWorkout,
  fetchLiftLatestSnapshot,
  fetchMemberCompletedWorkout,
  getCompletedWorkout,
  getCurrentUser,
  createWorkoutGroup,
  joinWorkoutGroup,
  leaveWorkoutGroup,
  listBodyProgressGoals,
  listBodyWaistEntries,
  listBodyWeightEntries,
  listCompletedWorkouts,
  listSavedWorkouts,
  listScheduledWorkouts,
  patchProfile,
  redeemReferralCode,
  saveInstagramHandle,
  instagramHandleSaveErrorMessage,
  saveMeasurementUnit,
  saveOnboarding,
  saveUsername,
  saveWorkoutForLater,
  sendEmailOtp,
  sendOtp,
  startFreeAccess,
  submitCoachingIntake,
  syncDeviceTimezone,
  syncRevenueCatUser,
  logRevenueCatSyncError,
  recordNotificationOpen,
  updateCompletedWorkout,
  updateSavedWorkout,
  updateScheduledWorkout,
  upsertBodyProgressGoal,
  uploadProfileAvatar,
  verifyEmailOtp,
  verifyOtp,
} from "./src/lib/api";
import type { CoachingChatKind } from "./src/lib/api";
import type { VoiceWorkoutDraft } from "./src/lib/voiceWorkout";
import * as Application from "expo-application";

import {
  submitCancelFeedback,
  submitCancelFeedbackToApi,
  type CancelReasonId,
} from "./src/lib/cancelFeedback";
import {
  shouldAskWorkoutDiscardFeedback,
  type WorkoutDiscardFeedbackContext,
  type WorkoutDiscardReasonId,
} from "./src/lib/workoutDiscardFeedback";
import { countProgress } from "./src/components/workout/workoutUtils";
import {
  deleteCalendarEventForScheduledWorkout,
  getCalendarAddMode,
  getCalendarSyncStatus,
  ensureCalendarSyncReady,
  getCalendarSyncEnabled,
  isCalendarSyncSupported,
  syncScheduledWorkoutToCalendar,
  updateCalendarEventForScheduledWorkout,
} from "./src/lib/calendarSyncService";
import {
  formatScheduleDateAndTime,
  formatScheduleWhen,
  DEFAULT_SCHEDULE_TIME_MINUTES,
  getTomorrowIsoDate,
  normalizeScheduleTimeMinutes,
} from "./src/lib/scheduleTime";
import {
  getNextUpcomingScheduledWorkout,
  type NextSessionSummary,
} from "./src/lib/stats";
import { humanizeIngestError } from "./src/lib/ingestErrors";
import { openFeatureSuggestion } from "./src/lib/featureSuggestion";
import { hasBillingBypassForUser } from "./src/lib/billingBypass";
import {
  buildRevenueCatSyncSubscriptionSnapshot,
  getPaywallPackages,
  hasFitfoPro,
  packageHasIntroTrial,
  REVENUECAT_PRODUCT_IDS,
} from "./src/lib/revenueCat";
import { shouldPresentProIntroTrial } from "./src/lib/proTrial";
import { LiveWorkoutActivity } from "./src/lib/liveWorkoutActivity";
import { getWorkoutHubFreezeReferenceMs } from "./src/lib/workoutTimer";
import { monotonicToWallMs } from "./src/lib/monotonicClock";
import {
  buildWorkoutEnergySummary,
  type WorkoutEnergySummary,
} from "./src/lib/workoutEnergyEstimate";
import { signInWithApple } from "./src/lib/appleAuth";
import { completeOAuthBrowserSessionIfNeeded } from "./src/lib/expoWebBrowser";
import {
  GOOGLE_SIGN_IN_UNAVAILABLE_MESSAGE,
  signInWithGoogle,
} from "./src/lib/googleAuth";
import {
  CUSTOM_PROGRAM_BADGE_LABEL,
  buildCustomProgramScheduledWorkouts,
  createCustomProgramBuildResult,
  daysBetweenIsoDates,
  deleteStoredCustomProgramRecord,
  getCustomProgramTailShiftUpdates,
  isCustomProgramScheduledWorkout,
  readStoredCustomProgramRecord,
  storeCustomProgramRecord,
  type CustomProgramBuildResult,
  type CustomProgramConfig,
  type CustomProgramGenerationMode,
  type StoredCustomProgramRecord,
} from "./src/lib/customProgram";
import { createTodayWorkoutRoutinePreview } from "./src/lib/generateTodayWorkout";
import {
  buildActivationQuickWorkout,
  markFirstWorkoutPromptDismissed,
  resolveNextWorkoutOffer,
  type NextWorkoutOffer,
} from "./src/lib/firstWorkoutFlow";
import { canSaveMoreWorkouts, FREE_SAVED_WORKOUTS } from "./src/lib/freemium";
import {
  recordGeneratedWorkoutSignature,
} from "./src/lib/quickStart/generatedWorkoutHistory";
import {
  generateQuickStartWorkout,
  type GeneratedQuickStartWorkout,
  type QuickStartWorkoutType,
} from "./src/lib/quickStart/workoutGenerator";
import {
  buildAthleteScoreContextFromProfile,
  computeFitFoWorkoutScore,
} from "./src/lib/fitfoWorkoutScore";
import {
  buildCardioCompletedWorkoutRequest,
  buildCardioExercises,
  buildRecentCardioSessions,
  cardioPriorLongestMi,
  createOptimisticCardioCompletedWorkout,
} from "./src/lib/cardio/cardioCompletedWorkout";
import { normalizeModalityKey } from "./src/lib/cardio/cardioMetrics";
import type { CardioSessionResult } from "./src/components/cardio/CardioSessionScreen";
import { energySummaryFromStoredCalories } from "./src/lib/workoutEnergyEstimate";
import {
  resolveAthleteHeightInches,
  resolveAthleteWeightLbs,
} from "./src/lib/athleteBodyMetrics";
import {
  buildCompletedWorkoutRequest,
  createOptimisticCompletedWorkoutRecord,
  dedupeCompletedWorkouts,
  canReplayCompletedSession,
  countExercisesInPlan,
  createActiveSessionFromCompletedWorkout,
  createActiveSessionFromPlan,
  createDefaultActiveSession,
  createImportedRoutinePreview,
  createRoutinePreviewFromCompletedWorkout,
  createSavedRoutinePreviewFromRecord,
  createScheduledRoutinePreview,
  CUSTOM_DRAFT_WORKOUT_TITLE,
  createEmptyCustomWorkoutPlan,
  getCompletedWorkoutMeta,
  isCompletedWorkoutSavedInLibrary,
  isManualWorkoutInProgress,
  MANUAL_WORKOUT_IN_PROGRESS_BADGE,
  resolveManualWorkoutStatusFields,
  resolveReplayWorkoutPlan,
  getCompletedWorkoutSetCount,
  getCreatorDisplayLabel,
  getRoutineDisplayTitle,
  normalizeExerciseKeyForLiftHistory,
  formatLastLiftSnapshotLine,
  formatPersonalRecordLiftLine,
} from "./src/lib/fitfo";
import {
  coachingLogsFromSession,
  coachingSessionAlreadyCoversPlanDay,
  coachingWorkoutToPlan,
  coachingWorkoutToRoutine,
  findCoachingPlanDayByCompletedWorkout,
  findCoachingPlanDayByName,
  parseCoachingSessionNotes,
  sessionKeyForCoachingWorkout,
} from "./src/lib/coachingProgramPlan";
import { coachingAssignmentsFromScheduled } from "./src/lib/coachingWeekSchedule";
import { toIsoDate } from "./src/lib/workoutCalendarDates";
import {
  ensureStarterWorkoutsSeeded,
  getFirstHubTipModalBody,
  getFirstHubTipModalTitle,
  getFirstHubTipStorageKey,
  getHubTourDoneStorageKey,
  getHubTourFinishCoachmarkBody,
  getHubTourFinishCoachmarkTitle,
  getHubTourLibraryCoachmarkBody,
  getHubTourLibraryCoachmarkTitle,
  getHubTourScrollCoachmarkBody,
  getHubTourScrollCoachmarkTitle,
  getHubTourStartSessionCoachmarkBody,
  getHubTourStartSessionCoachmarkTitle,
  getHubTourStepStorageKey,
  getPostPaywallInviteDismissedStorageKey,
  getPostPaywallWelcomeDismissedStorageKey,
  getSavedWorkoutsCoachmarkBody,
  getSavedWorkoutsCoachmarkTitle,
  getStarterDemoTitleForSex,
  type HubTourStep,
  isStarterDemoWorkoutTitle,
} from "./src/lib/starterHubWelcome";
import { checkIsWelcomeBackEligible } from "./src/lib/welcomeBack";
import {
  readCoachConversations,
  writeCoachConversations,
} from "./src/lib/coachConversationStorage";
import { selectHistoricalSetSnapshot } from "./src/lib/suggestedNextSet";
import * as Notifications from "expo-notifications";
import * as ImagePicker from "expo-image-picker";
import {
  cancelCoachingLogReminder,
  cancelGymScheduleNudge,
  cancelWorkoutReminder,
  getAutoNotifyImportsPreference,
  cancelPostWorkoutRecoveryReminders,
  cancelRestCompleteCue,
  cancelWorkoutPausedNudge,
  INGESTION_READY_NOTIFICATION_KIND,
  scheduleWorkoutPausedNudge,
  WORKOUT_PAUSED_NOTIFICATION_KIND,
  WORKOUT_PAUSED_NUDGE_DELAY_MS,
  notifyCoachingPlansWelcome,
  markCoachingPlansWelcomePending,
  isCoachingPlansWelcomePending,
  reconcileScheduledNotifications,
  requestNotificationPermissionForOnboarding,
  scheduleNextWorkoutNudgeIfNeeded,
  schedulePostWorkoutRecoveryReminders,
  scheduleWorkoutReminder,
  setAutoNotifyImportsPreference,
  hasCompletedWorkoutOnLocalDay,
  syncCoachingLogReminder,
  syncExpoPushTokenWithBackend,
  syncGymScheduleNudgeIfNeeded,
  TRIAL_PRE_CHARGE_NOTIFICATION_KIND,
  V2_LAUNCH_WINBACK_NOTIFICATION_KIND,
  V2_LAUNCH_BROADCAST_NOTIFICATION_KIND,
  COACHING_FIRST_STREAM_NOTIFICATION_KIND,
  COACHING_ONE_WEEK_NOTIFICATION_KIND,
  ENGAGEMENT_NOTIFICATION_KIND,
  COACHING_PLANS_WELCOME_NOTIFICATION_KIND,
  COACHING_NEXT_TASK_NOTIFICATION_KIND,
  FRIEND_LIVE_NOTIFICATION_KIND,
  FRIEND_PASSED_NOTIFICATION_KIND,
  POST_WORKOUT_RECOVERY_NOTIFICATION_KIND,
  type EngagementNotificationScreen,
} from "./src/lib/notifications";
import { buildWorkoutReadyNotificationCopy } from "./src/lib/workoutReadyNotificationCopy";
import { ActiveWorkoutScreen } from "./src/screens/ActiveWorkoutScreen";
import { AuthLandingScreen } from "./src/screens/AuthLandingScreen";
import { CoachAuthScreen } from "./src/screens/CoachAuthScreen";
import { CoachingCodeEntryScreen } from "./src/screens/CoachingCodeEntryScreen";
import { CoachShell } from "./src/screens/coach/CoachShell";
import {
  clearCoachSession,
  getStoredCoachSession,
  type CoachSession,
} from "./src/lib/coachApi";
import { RecoveryMapScreen } from "./src/screens/RecoveryMapScreen";
import { LogsScreen } from "./src/screens/LogsScreen";
import { OtpVerificationScreen } from "./src/screens/OtpVerificationScreen";
import { PaywallScreen } from "./src/screens/PaywallScreen";
import { EntitlementsProvider } from "./src/context/EntitlementsContext";
import { ViewPlansScreen } from "./src/screens/ViewPlansScreen";
import {
  getLegacyUpgradePrompt,
  type UpgradePromptKey,
} from "./src/lib/fitfoProContent";
import { InstagramHandleScreen } from "./src/screens/InstagramHandleScreen";
import { ProfilePhotoOnboardingScreen } from "./src/screens/ProfilePhotoOnboardingScreen";
import { JoinCommunityScreen } from "./src/screens/JoinCommunityScreen";
import {
  isIntakeReviewCompleted,
  isOnboardingReviewCompleted,
  markIntakeReviewCompleted,
  markOnboardingReviewCompleted,
} from "./src/lib/onboardingReviewPrompt";
import { OnboardingReviewScreen } from "./src/screens/OnboardingReviewScreen";
import { ReviewPromptModal } from "./src/components/ReviewPromptModal";
import { CustomExerciseSuggestionModal } from "./src/components/CustomExerciseSuggestionModal";
import { sessionUsedCustomExercises, collectCustomExercisesForSuggestion, type ExerciseSuggestionPrefill } from "./src/lib/customExercise";
import {
  clearCommunityJoinPending,
  isCommunityJoinPending,
  isCommunityJoinSkipped,
  markCommunityJoinSkipped,
} from "./src/lib/communityJoinPrompt";
import { UsernameScreen } from "./src/screens/UsernameScreen";
import { FitnessProfileScreen } from "./src/screens/FitnessProfileScreen";
import { V2MigrationScreen } from "./src/screens/V2MigrationScreen";
import { UpdateRequiredScreen } from "./src/screens/UpdateRequiredScreen";
import {
  getV2MigrationDoneKey,
  isV2MigrationNeeded,
} from "./src/lib/v2Migration";
import { mergeProfilePreservingIdentity } from "./src/lib/profileMerge";
import { ReferralScreen } from "./src/screens/ReferralScreen";
import { CoachingTabScreen } from "./src/screens/CoachingTabScreen";
import { LowTierCoachingScreen } from "./src/screens/LowTierCoachingScreen";
import { PublicLivesScreen } from "./src/components/coachhub/PublicLivesScreen";
import { loadAgoraNative } from "./src/lib/agoraNative";
import { ClientPrivateCallHost } from "./src/components/calls/ClientPrivateCallHost";
import type { CoachingSection } from "./src/components/coaching/CoachingBottomNav";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import {
  NotificationsScreen,
  type InboxNotificationAction,
} from "./src/screens/NotificationsScreen";
import {
  countUnreadInboxNotifications,
  ensureWelcomeInboxNotification,
  inboxItemFromPushPayload,
  inboxItemFromWorkoutReady,
  markAllInboxNotificationsRead,
  markInboxNotificationRead,
  readInboxNotifications,
  upsertInboxNotification,
  type InboxNotification,
} from "./src/lib/notificationInbox";
import {
  COACHING_CHAT_NOTIFICATION_KIND,
  getUnreadCoachDirectDm,
  markCoachingChatSeenFromPush,
  parseCoachingChatNotificationData,
  syncCoachingChatNotifications,
} from "./src/lib/coachingChatNotifications";
// Push `data.kind` for "a coach is live now" (server: coaching_notifications.notify_live_started).
const COACHING_LIVE_NOTIFICATION_KIND = "coaching-live";
// Push `data.kind` for instant private 1:1 call ring.
const PRIVATE_CALL_NOTIFICATION_KIND = "private-call";
import { isCoachingChatMuted, syncCoachingChatMutesFromServer } from "./src/lib/coachingChatMute";
import { formatCoachDisplayName } from "./src/lib/coachingCommunityDisplay";
import { ProgressChartsScreen } from "./src/screens/ProgressChartsScreen";
import { CustomProgramScreen } from "./src/screens/CustomProgramScreen";
import { HubQuickAccessModal } from "./src/components/HubQuickAccessModal";
import { HubFullScreenPage } from "./src/components/HubFullScreenPage";
import { WorkoutPreviewScreen } from "./src/screens/WorkoutPreviewScreen";
import {
  SavedWorkoutDetailScreen,
  type SavedRoutineUpdate,
} from "./src/screens/SavedWorkoutDetailScreen";
import { SavedLibraryScreen } from "./src/screens/SavedLibraryScreen";
import { SavedWorkoutsScreen } from "./src/screens/SavedWorkoutsScreen";
import { LeaderboardScreen } from "./src/screens/LeaderboardScreen";
import { CommunityScreen } from "./src/screens/CommunityScreen";
import {
  fetchCommunityUnreadCount,
  markCommunityFeedSeen,
  trackCommunity,
} from "./src/lib/community";
import {
  shareCardioWinToCommunity,
  shareSessionWinsToCommunity,
} from "./src/lib/communityWins";
import { refreshLeaderboardAfterWorkout, refreshLeaderboardCaches, refreshStreakLeaderboard, getCachedLeaderboard } from "./src/hooks/useLeaderboard";
import { resolveCurrentUserStreakDays } from "./src/lib/currentUserStreak";
import { refetchCoachingCoaches } from "./src/hooks/useCoachingCoaches";
import { CreatorWorkoutsScreen } from "./src/screens/CreatorWorkoutsScreen";
import { CreatorWorkoutLibraryScreen } from "./src/screens/CreatorWorkoutLibraryScreen";
import { type CreatorWorkoutCatalog } from "./src/lib/creatorWorkouts";
import { ScheduledConfirmationScreen } from "./src/screens/ScheduledConfirmationScreen";
import { WorkoutSummaryScreen } from "./src/screens/WorkoutSummaryScreen";
import { WorkoutHistoryTimelineScreen } from "./src/screens/WorkoutHistoryTimelineScreen";
import { CompletedWorkoutEditScreen } from "./src/screens/CompletedWorkoutEditScreen";
import { WorkoutCelebrationScreen } from "./src/screens/WorkoutCelebrationScreen";
import { WorkoutLogDetailScreen } from "./src/components/coachhub/WorkoutLogDetailScreen";
import { HubNutritionScreen } from "./src/components/coachhub/HubNutritionScreen";
import { DailyCheckInScreen } from "./src/components/coachhub/DailyCheckInScreen";
import { CoachScreen } from "./src/screens/CoachScreen";
import { getTheme, type ThemeMode } from "./src/theme";
import { LocalizationProvider } from "./src/lib/localization";
import type {
  ActiveExercisePreview,
  ActiveSessionPreview,
  AppTab,
  AuthMode,
  BodyWeightEntryRecord,
  BodyWaistEntryRecord,
  BodyProgressGoalRecord,
  BodyMeasurementLogPayload,
  ChatCitation,
  CoachChatMessage,
  CoachConversation,
  CompletedWorkoutRecord,
  CompletedWorkoutUpdateRequest,
  LiftLatestSetSnapshot,
  OnboardingGoal,
  OtpIntent,
  PendingOtpChallenge,
  PhoneAuthInput,
  SaveOnboardingRequest,
  SavedRoutinePreview,
  ScheduledWorkoutRecord,
  SendOtpRequest,
  TrainingSplit,
  UserProfile,
  WorkoutPlan,
  CoachingClientMe,
  CoachingIntakeSubmission,
  LeaderboardResponse,
  LiveHopInResponse,
} from "./src/types";

// Fabric: skipped inside `fonts.ts`; Paper legacy may patch Text/TextInput.
applyDefaultFont();

interface ScheduleAgainTarget {
  id: string;
  title: string;
  description: string | null;
  workoutId: string | null;
  jobId: string | null;
  sourceUrl: string | null;
  workoutPlan: WorkoutPlan | null;
  metaLeft: string;
  metaRight: string;
  badgeLabel: string | null;
  thumbnailUrl?: string | null;
  // When set, the workout already lives in the user's saved library and we
  // should reuse that row as the schedule's source instead of round-tripping
  // through saveWorkoutForLater again (which would create a duplicate).
  savedWorkoutId: string | null;
  /** When set, confirm updates this row instead of creating a new schedule. */
  scheduledWorkoutId?: string | null;
  initialScheduledFor?: string | null;
  initialScheduledTimeMinutes?: number | null;
  mode?: "schedule" | "reschedule" | "repeat";
}

const HUB_SCHEDULE_TARGET_ID = HUB_SCHEDULE_PLACEHOLDER_ID;

function buildHubSchedulePlaceholderTarget(): ScheduleWorkoutTarget {
  return {
    id: HUB_SCHEDULE_TARGET_ID,
    title: "Workout",
    description: null,
    workoutId: null,
    jobId: null,
    sourceUrl: null,
    workoutPlan: null,
    metaLeft: "",
    metaRight: "",
    badgeLabel: null,
    savedWorkoutId: null,
    mode: "schedule",
  };
}

/**
 * A scheduled preview that belongs to a coach-assigned plan (vs. a self-built
 * custom program or an ad-hoc saved workout). Coaching plan days carry a
 * "Week N of M" marker in their meta; custom programs are explicitly excluded
 * so a member's own program is never hidden by the intake gate. Mirrors the
 * `isCoachingProgramWorkout` check in SavedWorkoutsScreen.
 */
function isCoachingProgramPreview(routine: SavedRoutinePreview): boolean {
  if (routine.badgeLabel === CUSTOM_PROGRAM_BADGE_LABEL) return false;
  return /week\s+\d+/i.test(`${routine.metaLeft ?? ""} ${routine.metaRight ?? ""}`);
}

function buildScheduleTargetFromSavedRoutine(
  routine: SavedRoutinePreview,
): ScheduleWorkoutTarget {
  const savedWorkoutId = routine.savedWorkoutId || routine.id;
  return {
    id: `saved-${savedWorkoutId}`,
    title: routine.title,
    description: routine.description ? routine.description : null,
    workoutId: routine.workoutId ?? null,
    jobId: routine.jobId ?? null,
    sourceUrl: routine.sourceUrl ?? null,
    workoutPlan: routine.workoutPlan ?? null,
    metaLeft: routine.metaLeft,
    metaRight: routine.metaRight,
    badgeLabel: routine.badgeLabel ?? null,
    thumbnailUrl: routine.thumbnailUrl ?? null,
    savedWorkoutId,
    mode: "schedule",
  };
}

function buildScheduleWorkoutOptions(
  savedWorkouts: SavedRoutinePreview[],
  initialTarget: ScheduleWorkoutTarget,
): ScheduleWorkoutTarget[] {
  const fromSaved = savedWorkouts
    .filter((routine) => !isManualWorkoutInProgress(routine))
    .map(buildScheduleTargetFromSavedRoutine);

  const initialIndex = fromSaved.findIndex(
    (option) =>
      option.id === initialTarget.id ||
      (initialTarget.savedWorkoutId != null &&
        option.savedWorkoutId === initialTarget.savedWorkoutId),
  );

  if (initialIndex >= 0) {
    if (initialIndex === 0) {
      return fromSaved;
    }
    const ordered = [...fromSaved];
    const [match] = ordered.splice(initialIndex, 1);
    return [match, ...ordered];
  }

  return [initialTarget, ...fromSaved];
}

function buildPastScheduleWorkoutOptions(
  completedWorkouts: CompletedWorkoutRecord[],
): ScheduleWorkoutTarget[] {
  const seenTitles = new Set<string>();
  const options: ScheduleWorkoutTarget[] = [];

  for (const record of completedWorkouts) {
    const displayTitle = getRoutineDisplayTitle({
      sourceUrl: record.source_url,
      title: record.title,
      workoutPlan: record.workout_plan,
    });
    const dedupeKey = displayTitle.trim().toLowerCase();
    if (!dedupeKey || seenTitles.has(dedupeKey)) {
      continue;
    }
    seenTitles.add(dedupeKey);
    const meta = getCompletedWorkoutMeta(record);
    options.push({
      id: record.id,
      title: displayTitle,
      description: record.description,
      workoutId: record.workout_id,
      jobId: record.job_id,
      sourceUrl: record.source_url,
      workoutPlan: resolveReplayWorkoutPlan(record) ?? record.workout_plan,
      metaLeft: meta.metaLeft,
      metaRight: meta.metaRight,
      badgeLabel: "Scheduled",
      savedWorkoutId: null,
      mode: "schedule",
    });
  }

  return options;
}

function buildScheduleAgainTargetFromRoutine(
  routine: SavedRoutinePreview,
  mode: "schedule" | "reschedule" = "reschedule",
): ScheduleAgainTarget {
  const scheduledWorkoutId =
    routine.scheduledWorkoutId?.trim() || routine.id;
  return {
    id: scheduledWorkoutId,
    scheduledWorkoutId,
    title: routine.title,
    description: routine.description ? routine.description : null,
    workoutId: routine.workoutId ?? null,
    jobId: routine.jobId ?? null,
    sourceUrl: routine.sourceUrl ?? null,
    workoutPlan: routine.workoutPlan ?? null,
    metaLeft: routine.metaLeft,
    metaRight: routine.metaRight,
    badgeLabel: routine.badgeLabel ?? "Scheduled",
    thumbnailUrl: routine.thumbnailUrl ?? null,
    savedWorkoutId: routine.savedWorkoutId ?? null,
    initialScheduledFor: routine.scheduledFor ?? null,
    initialScheduledTimeMinutes: routine.scheduledTimeMinutes ?? null,
    mode,
  };
}

type AuthSubmitMode =
  | "login"
  | "signup"
  | "otp"
  | "apple"
  | "google"
  | "email"
  | "username"
  | "password_reset"
  | "password_reset_request"
  | "bootstrap";

interface ScheduledConfirmationState {
  title: string;
  scheduledFor: string;
  scheduledTimeMinutes: number | null;
  origin: "share" | "manual";
}

type ScheduleConflictAlertButton = {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void;
};

/** iOS won't deliver Alert button taps while our schedule Modal is still open. */
function presentScheduleConflictAlert(
  title: string,
  message: string,
  buttons: ScheduleConflictAlertButton[],
  dismissModal: () => void,
) {
  dismissModal();
  InteractionManager.runAfterInteractions(() => {
    Alert.alert(title, message, buttons);
  });
}

function resolveAuthErrorMessage(
  error: unknown,
  fallbackMessage: string,
): { message: string | null; showInfrastructureAlert: boolean } {
  if (error instanceof ApiError && error.status === 429) {
    // Rate limits are actionable (cooldown / too many attempts) — show inline.
    return { message: error.message, showInfrastructureAlert: false };
  }
  if (
    error instanceof ApiError &&
    error.status === 503 &&
    /verification|otp|text|sms|sign in with apple/i.test(error.message)
  ) {
    // OTP provider misconfig / outage returns a safe 503 with useful copy.
    // Don't replace it with the generic "Servers might be down" modal.
    return { message: error.message, showInfrastructureAlert: false };
  }
  if (isAuthInfrastructureError(error)) {
    return { message: null, showInfrastructureAlert: true };
  }
  return {
    message: error instanceof Error ? error.message : fallbackMessage,
    showInfrastructureAlert: false,
  };
}

function reportAuthError(
  error: unknown,
  fallbackMessage: string,
  setAuthError: (message: string | null) => void,
  onShowInfrastructureAlert: () => void,
) {
  const resolved = resolveAuthErrorMessage(error, fallbackMessage);
  if (resolved.showInfrastructureAlert) {
    setAuthError(null);
    onShowInfrastructureAlert();
    return;
  }
  setAuthError(resolved.message);
}

const AUTH_LANDING_AUTH_INDEX = 12;
const SIGNUP_INTRO_SLIDE_INDEX = 1;

// Coaching-code signups skip the athlete onboarding. We still write a
// minimal onboarding record so the app-access gate (which requires
// `currentUser.onboarding`) is satisfied and every existing flow keeps working
// untouched. The coach builds the real plan and the coaching intake collects
// the member's specifics once they're in, so these are neutral placeholders.
const CODE_SIGNUP_MINIMAL_ONBOARDING: SaveOnboardingRequest = {
  goals: ["build_muscle"],
  sex: "prefer_not_to_say",
  training_split: "ppl",
  custom_split_notes: null,
  days_per_week: 4,
  weight_lbs: 170,
  height_inches: 68,
  experience_level: "intermediate",
  age: 30,
  available_equipment: [],
  birth_date: null,
};
const ADD_WORKOUT_MODAL_DISMISSAL_BUFFER_MS = 360;
const POST_SIGNUP_HUB_GUIDANCE_ENABLED = false;

/**
 * Contextual copy for the Fitfo Pro upgrade sheet. In the freemium model we
 * never hard-wall the app; instead we surface this sheet at high-intent moments
 * (hitting a free cap, reaching for a Pro-only feature). Leading with the
 * specific reason converts far better than a generic pitch, so every soft gate
 * passes a key here. `generic` is the catch-all fallback.
 */
const upgradePromptCopy = (key: UpgradePromptKey) => getLegacyUpgradePrompt(key);

function waitForAddWorkoutModalDismissal() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ADD_WORKOUT_MODAL_DISMISSAL_BUFFER_MS);
  });
}

function isLiveWorkoutDeepLink(rawUrl: string | null | undefined): boolean {
  const normalized = (rawUrl || "").trim().toLowerCase();
  return (
    normalized.startsWith("fitfo://workout/live") ||
    normalized.startsWith("fitfo:///workout/live")
  );
}


function getOnboardingReviewPayload(
  profile: UserProfile | null,
  pendingPayload: SaveOnboardingRequest | null,
): SaveOnboardingRequest | null {
  if (pendingPayload) {
    return pendingPayload;
  }

  const onboarding = profile?.onboarding;
  if (!onboarding?.sex) {
    return null;
  }

  return {
    age: onboarding.age,
    birth_date: onboarding.birth_date ?? null,
    custom_split_notes: onboarding.custom_split_notes,
    days_per_week: onboarding.days_per_week,
    experience_level: onboarding.experience_level,
    goals: onboarding.goals,
    height_inches: onboarding.height_inches,
    sex: onboarding.sex,
    training_split: onboarding.training_split,
    weight_lbs: onboarding.weight_lbs,
  };
}

function isRejectedAuthSessionError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 401 &&
    /account not found|invalid|expired access token|not authorized/i.test(
      error.message,
    )
  );
}

function trainingSplitForCustomProgram(
  frequency: CustomProgramConfig["frequency"],
): TrainingSplit {
  if (frequency <= 3) {
    return "full_body";
  }
  if (frequency === 4) {
    return "upper_lower";
  }
  return "ppl";
}

function mergeProgramGoalsIntoOnboarding(
  existingGoals: readonly OnboardingGoal[],
  programGoals: readonly CustomProgramConfig["goals"][number][],
): OnboardingGoal[] {
  const merged = new Set<OnboardingGoal>();
  for (const goal of existingGoals) {
    if (goal !== "build_muscle" && goal !== "lose_fat") {
      merged.add(goal);
    }
  }
  for (const goal of programGoals) {
    merged.add(goal);
  }
  return Array.from(merged);
}

function formatRelativeLiftHistoryDate(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) {
    return null;
  }
  const diffMs = Date.now() - timestamp;
  const minuteMs = 60 * 1000;
  const hourMs = 60 * minuteMs;
  const dayMs = 24 * hourMs;
  if (diffMs < hourMs) {
    return "today";
  }
  if (diffMs < dayMs) {
    const hours = Math.max(1, Math.round(diffMs / hourMs));
    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }
  const days = Math.max(1, Math.round(diffMs / dayMs));
  if (days < 30) {
    return `${days} ${days === 1 ? "day" : "days"} ago`;
  }
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export default function App() {
  const { width: windowWidth } = useWindowDimensions();
  const splashLogoSize = Math.round(
    Math.min(176, Math.max(120, windowWidth * 0.38)),
  );
  // Top padding for tab branches whose screens are also hosted inside hub
  // sheets (Logs, Recovery). Android chrome is global via AppScreenFrame +
  // root SafeAreaView — only iOS needs extra top inset here.
  const screenTopInset = resolveShellTopInset();
  const screenBottomInset = resolveScreenBottomInset();
  const loadingScreenStyle = useMemo(
    () => [
      {
        paddingTop: screenTopInset,
        paddingBottom: Platform.OS === "android" ? 0 : screenBottomInset,
      },
    ],
    [screenBottomInset, screenTopInset],
  );
  // Fitfo is dark-only. The mode stays fixed so colors are consistent app-wide.
  const themeMode: ThemeMode = "dark";
  // Measurement-unit preference: local cache + account (profile_onboarding).
  // Hydrated from AsyncStorage on launch, then overridden by the account value
  // once the session loads so devices stay in sync.
  const [unitSystem, setUnitSystem] =
    useState<MeasurementUnitSystem>("imperial");
  const [unitSystemHydrated, setUnitSystemHydrated] = useState(false);
  const [fontsLoaded, fontError] = useFonts({
    // Body family — Satoshi (Fontshare TTF; matches expo-font native embed).
    ...SATOSHI_FONT_ASSETS,
    // Display family — Clash Display (Fontshare). Used for hero headlines.
    "ClashDisplay-Medium": require("./assets/fonts/ClashDisplay-Medium.ttf"),
    "ClashDisplay-Semibold": require("./assets/fonts/ClashDisplay-Semibold.ttf"),
    "ClashDisplay-Bold": require("./assets/fonts/ClashDisplay-Bold.ttf"),
  });
  const fontsReady = fontsLoaded || Boolean(fontError);
  useEffect(() => {
    completeOAuthBrowserSessionIfNeeded();
  }, []);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>("signup");
  // Coaches sign in on a separate track from athletes (email/password -> coach
  // token), so their session lives in its own state alongside the auth flow.
  const [coachAuthVisible, setCoachAuthVisible] = useState(false);
  const [coachSession, setCoachSession] = useState<CoachSession | null>(null);
  // Coaching-code signup: a member with a coach's code taps "I have a coaching
  // code" on the landing screen, enters it, then signs up (name + auth) while
  // skipping the athlete onboarding carousel. The code is redeemed right after
  // auth and the coaching intake collects their details in-app.
  const [coachingCodeEntryVisible, setCoachingCodeEntryVisible] =
    useState(false);
  const codeSignupActiveRef = useRef(false);
  const codeSignupCodeRef = useRef<string | null>(null);
  // True while a coaching access code is being redeemed (right after signup or
  // via a deep link). Holds the "getting your account ready" screen so a paid
  // coaching member never flashes the Pro trial/paywall before their
  // entitlement resolves.
  const [isRedeemingCoachingCode, setIsRedeemingCoachingCode] = useState(false);
  const [authLandingIndex, setAuthLandingIndex] = useState(0);
  const [signupOnboardingFromLogin, setSignupOnboardingFromLogin] =
    useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [workoutProgressionNotice, setWorkoutProgressionNotice] = useState<
    string | null
  >(null);
  const [pendingOpenProgramming, setPendingOpenProgramming] = useState(false);
  const [isServerUnavailableModalVisible, setIsServerUnavailableModalVisible] =
    useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [passwordResetToken, setPasswordResetToken] = useState<string | null>(null);
  const [authSubmittingMode, setAuthSubmittingMode] =
    useState<AuthSubmitMode | null>(null);
  const [authPrefillPhone, setAuthPrefillPhone] = useState("");
  const [authPrefillFullName, setAuthPrefillFullName] = useState("");
  const [authLandingOnboardingPayload, setAuthLandingOnboardingPayload] =
    useState<SaveOnboardingRequest | null>(null);
  // Username chosen during the onboarding carousel. We claim it via
  // `PUT /auth/username` right after the onboarding payload saves so most
  // users skip the post-auth UsernameScreen entirely. The screen still
  // renders (and is unskippable) for any account where claiming fails or
  // for legacy users created before this slide existed.
  const [usernameChangedAt, setUsernameChangedAt] = useState<string | null>(null);
  const [proposedUsername, setProposedUsername] = useState<string | null>(null);
  const [pendingOtpChallenge, setPendingOtpChallenge] =
    useState<PendingOtpChallenge | null>(null);
  const [isUsernameSubmitting, setIsUsernameSubmitting] = useState(false);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [pendingInstagramOnboarding, setPendingInstagramOnboarding] =
    useState(false);
  const [pendingProfilePhotoOnboarding, setPendingProfilePhotoOnboarding] =
    useState(false);
  const [isOnboardingReviewVisible, setIsOnboardingReviewVisible] =
    useState(false);
  const [isInstagramSubmitting, setIsInstagramSubmitting] = useState(false);
  const [instagramError, setInstagramError] = useState<string | null>(null);
  // One-time v2 welcome + missing-info migration. Decided once per user during
  // hydration and only flipped to "done" by `handleCompleteV2Migration`, so
  // saving fields mid-wizard can't collapse the flow early.
  const [v2MigrationState, setV2MigrationState] = useState<
    "unknown" | "needed" | "done"
  >("unknown");
  const [v2MigrationTimedOut, setV2MigrationTimedOut] = useState(false);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isMinSplashDone, setIsMinSplashDone] = useState(false);
  const [fontsTimedOut, setFontsTimedOut] = useState(false);
  const canRenderApp = fontsReady || fontsTimedOut;
  const appVersionGate = useAppVersionGate();
  useEffect(() => {
    // Keep the launch loading animation on screen for at least 2s so the
    // brand moment doesn't flash by even when auth restore is instant.
    const timeout = setTimeout(() => setIsMinSplashDone(true), 2000);
    return () => clearTimeout(timeout);
  }, []);

  useEffect(() => {
    if (fontsReady) {
      setFontsTimedOut(false);
      return;
    }
    // Don't sit on a black splash for 10s if font load hangs in TestFlight.
    const timeout = setTimeout(() => setFontsTimedOut(true), 3_000);
    return () => clearTimeout(timeout);
  }, [fontsReady]);

  // Hand off from native splash → in-app loader as soon as fonts can render.
  useEffect(() => {
    if (!canRenderApp) {
      return;
    }
    void SplashScreen.hideAsync().catch(() => undefined);
  }, [canRenderApp]);

  // Belt-and-suspenders: hide splash on first paint even if font flags stall.
  useEffect(() => {
    const timeout = setTimeout(() => {
      void SplashScreen.hideAsync().catch(() => undefined);
    }, 1500);
    return () => clearTimeout(timeout);
  }, []);

  useEffect(() => {
    let alive = true;
    void getStoredMeasurementUnit()
      .then((stored) => {
        if (!alive) {
          return;
        }
        if (stored) {
          setUnitSystem(stored);
        }
      })
      .finally(() => {
        if (alive) {
          setUnitSystemHydrated(true);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  const applyUnitSystem = useCallback(
    (
      next: MeasurementUnitSystem,
      { persistAccount }: { persistAccount: boolean },
    ) => {
      setUnitSystem(next);
      void storeMeasurementUnit(next);
      if (!persistAccount) {
        return;
      }
      const token = accessToken?.trim();
      if (!token) {
        return;
      }
      void saveMeasurementUnit(token, next).catch(() => undefined);
      setCurrentUser((previous) => {
        if (!previous?.onboarding) {
          return previous;
        }
        return {
          ...previous,
          onboarding: {
            ...previous.onboarding,
            measurement_unit: next,
          },
        };
      });
    },
    [accessToken],
  );

  const handleUnitSystemChange = useCallback(
    (next: MeasurementUnitSystem) => {
      applyUnitSystem(next, { persistAccount: true });
    },
    [applyUnitSystem],
  );

  // Sync units with the account once local storage + profile are ready:
  // account wins when set; otherwise push the device preference up once.
  useEffect(() => {
    if (!unitSystemHydrated || !currentUser?.onboarding) {
      return;
    }
    const fromAccount = currentUser.onboarding.measurement_unit;
    if (fromAccount === "imperial" || fromAccount === "metric") {
      if (fromAccount !== unitSystem) {
        applyUnitSystem(fromAccount, { persistAccount: false });
      }
      return;
    }
    applyUnitSystem(unitSystem, { persistAccount: true });
  }, [
    applyUnitSystem,
    currentUser?.id,
    currentUser?.onboarding?.measurement_unit,
    unitSystem,
    unitSystemHydrated,
  ]);

  // Decide once per user whether the v2 migration wizard should run. Keyed on
  // identity + onboarding-presence (not every profile field) so per-step saves
  // during the wizard don't re-trigger this and reshape the flow.
  useEffect(() => {
    const profileId = currentUser?.id;
    if (!profileId || !currentUser?.onboarding) {
      setV2MigrationState("unknown");
      return;
    }
    let alive = true;
    const evaluate = async () => {
      try {
        const flag = await AsyncStorage.getItem(getV2MigrationDoneKey(profileId));
        if (!alive) {
          return;
        }
        if (flag === "1") {
          setV2MigrationState("done");
          return;
        }
        if (isV2MigrationNeeded(currentUser)) {
          setV2MigrationState("needed");
          return;
        }
        // New v2 user who already provided everything during onboarding —
        // seed the flag so the wizard never appears for them.
        await AsyncStorage.setItem(getV2MigrationDoneKey(profileId), "1").catch(
          () => undefined,
        );
        if (alive) {
          setV2MigrationState("done");
        }
      } catch {
        if (alive) {
          setV2MigrationState(
            isV2MigrationNeeded(currentUser) ? "needed" : "done",
          );
        }
      }
    };
    void evaluate();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, Boolean(currentUser?.onboarding)]);

  useEffect(() => {
    if (!currentUser?.onboarding || v2MigrationState !== "unknown") {
      setV2MigrationTimedOut(false);
      return;
    }
    const id = setTimeout(() => setV2MigrationTimedOut(true), 5000);
    return () => clearTimeout(id);
  }, [currentUser?.onboarding, v2MigrationState]);

  useEffect(() => {
    let cancelled = false;
    InteractionManager.runAfterInteractions(() => {
      void import("./src/lib/reportAppleSearchAdsAttribution").then(
        ({ reportAppleSearchAdsAttribution }) => {
          if (!cancelled) {
            void reportAppleSearchAdsAttribution(posthog);
          }
        },
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const [isResendingOtp, setIsResendingOtp] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>("saved");
  const hubPreviousTabRef = useRef<AppTab>("saved");

  // Profile was removed from bottom nav; normalize any stale persisted tab.
  useEffect(() => {
    if (activeTab === "profile") {
      setActiveTab("saved");
    }
  }, [activeTab]);
  const [isProfileVisible, setIsProfileVisible] = useState(false);
  const [isFitnessProfileVisible, setIsFitnessProfileVisible] = useState(false);
  const [isSettingsVisible, setIsSettingsVisible] = useState(false);
  const [debugOnboardingIndex, setDebugOnboardingIndex] = useState<number | null>(
    null,
  );
  const [isNotificationsVisible, setIsNotificationsVisible] = useState(false);
  const [isReferralsVisible, setIsReferralsVisible] = useState(false);
  // Invite code captured at signup, redeemed once the new account has a token.
  const [pendingReferralCode, setPendingReferralCode] = useState<string | null>(null);
  // After a new signup finishes onboarding we surface the "Join your community"
  // step, where the user enters the access code their coach DM'd them.
  const [pendingCommunityJoin, setPendingCommunityJoin] = useState(false);
  const [pendingOnboardingReview, setPendingOnboardingReview] = useState(false);
  const [intakeReviewPromptVisible, setIntakeReviewPromptVisible] = useState(false);
  const [isClaimingCommunity, setIsClaimingCommunity] = useState(false);
  // After joining a coach's community, confirm the Fitfo Pro grant. Holds the
  // coach name for the confirmation copy; null means the modal is hidden.
  const [pendingCoachProUnlock, setPendingCoachProUnlock] = useState<{
    coachName: string | null;
  } | null>(null);
  const [coachProUnlock, setCoachProUnlock] = useState<{
    coachName: string | null;
  } | null>(null);
  const [communityJoinError, setCommunityJoinError] = useState<string | null>(null);
  const [inboxNotifications, setInboxNotifications] = useState<InboxNotification[]>(
    [],
  );
  const [isSavedLibraryVisible, setIsSavedLibraryVisible] = useState(false);
  const [viewingWorkoutLogsSessionId, setViewingWorkoutLogsSessionId] = useState<
    string | null
  >(null);
  const [hubSubpage, setHubSubpage] = useState<
    | "progress"
    | "workout-history"
    | "recovery"
    | "leaderboard"
    | "nutrition"
    | null
  >(null);
  const [isCreatorWorkoutsVisible, setIsCreatorWorkoutsVisible] = useState(false);
  const [isCoachingConnectionVisible, setIsCoachingConnectionVisible] =
    useState(false);
  const [isCoachingDiscoveryVisible, setIsCoachingDiscoveryVisible] =
    useState(false);
  const [coachingSection, setCoachingSection] = useState<CoachingSection>("today");
  const [pendingCoachingChat, setPendingCoachingChat] = useState<{
    coachId: string;
    kind: CoachingChatKind;
  } | null>(null);
  const [pendingOpenLive, setPendingOpenLive] = useState(false);
  const [unreadCoachDm, setUnreadCoachDm] = useState<{
    coachId: string;
    coachName: string;
    preview: string;
    messageId: string;
  } | null>(null);
  const [pendingPublicLive, setPendingPublicLive] = useState(false);
  const [pendingPublicLiveSessionId, setPendingPublicLiveSessionId] = useState<string | null>(
    null,
  );
  const [pendingPrivateCallId, setPendingPrivateCallId] = useState<string | null>(null);
  const [showPublicLives, setShowPublicLives] = useState(false);
  const [isCoachHubVisible, setIsCoachHubVisible] = useState(false);
  const [selectedCreator, setSelectedCreator] = useState<
    CreatorWorkoutCatalog | null
  >(null);
  const [activeSession, setActiveSession] = useState<ActiveSessionPreview | null>(
    null,
  );
  const [isActiveWorkoutVisible, setIsActiveWorkoutVisible] = useState(false);
  const prevActiveWorkoutVisibleRef = useRef(isActiveWorkoutVisible);
  /** AI coach turns per in-progress session (`startedAt`), survives hub ↔ workout navigation. */
  const [coachMessagesByStartedAt, setCoachMessagesByStartedAt] = useState<
    Record<string, CoachChatMessage[]>
  >({});
  const [coachConversations, setCoachConversations] = useState<CoachConversation[]>([]);
  const [selectedCompletedWorkout, setSelectedCompletedWorkout] =
    useState<CompletedWorkoutRecord | null>(null);
  const [isEditingCompletedWorkout, setIsEditingCompletedWorkout] = useState(false);
  const [workoutHistoryDetail, setWorkoutHistoryDetail] =
    useState<CompletedWorkoutRecord | null>(null);
  const [workoutHistoryEditing, setWorkoutHistoryEditing] = useState(false);
  const [workoutCelebration, setWorkoutCelebration] = useState<{
    workout: CompletedWorkoutRecord;
    durationSec: number;
    streakDays: number;
    nextSession: NextSessionSummary | null;
    nextWorkoutOffer: NextWorkoutOffer | null;
    promptStoreReview: boolean;
    promptExerciseSuggestion: boolean;
    customExercisePrefill: ExerciseSuggestionPrefill[];
    energySummary: WorkoutEnergySummary | null;
    appleHealthSync: AppleHealthWorkoutSyncResult | null;
  } | null>(null);
  const [voiceWorkoutCreatedWarnings, setVoiceWorkoutCreatedWarnings] = useState<
    string[] | null
  >(null);
  const [selectedSavedRoutine, setSelectedSavedRoutine] =
    useState<SavedRoutinePreview | null>(null);
  const [workoutPreviewRoutine, setWorkoutPreviewRoutine] =
    useState<SavedRoutinePreview | null>(null);
  const [workoutPreviewReplayRecord, setWorkoutPreviewReplayRecord] =
    useState<CompletedWorkoutRecord | null>(null);
  const workoutAnalyticsSourceRef = useRef<WorkoutAnalyticsSource>("unknown");
  const appOpenedTrackedRef = useRef(false);
  const freeAccessLockedRef = useRef(false);
  const activeSessionFirstSetLoggedRef = useRef(false);
  const activeSessionRef = useRef<ActiveSessionPreview | null>(null);
  /** Survives session copies that drop coachingContext so plan finish still records. */
  const coachingSessionContextRef = useRef<{
    programId: string;
    week: number;
    day: number;
    clientId: string;
    name: string;
  } | null>(null);
  const discardActiveWorkoutRef = useRef<
    (options?: { askWhy?: boolean }) => void
  >(() => {});
  const [isAddWorkoutVisible, setIsAddWorkoutVisible] = useState(false);
  const [isLogCardioVisible, setIsLogCardioVisible] = useState(false);
  // When the create modal is opened from the Library, every add method saves
  // the workout to the library instead of starting a live session.
  const [addWorkoutSaveMode, setAddWorkoutSaveMode] = useState(false);
  const [openManualExercisePicker, setOpenManualExercisePicker] = useState(false);
  const [openFinishOnActiveWorkout, setOpenFinishOnActiveWorkout] = useState(false);
  const [openCalendarSettingsOnMount, setOpenCalendarSettingsOnMount] = useState(false);
  const [isExtractSubmitting, setIsExtractSubmitting] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [latestImportedRoutine, setLatestImportedRoutine] =
    useState<SavedRoutinePreview | null>(null);
  // True while a slow import is running with the modal closed. We keep
  // polling alive in `useIngestionJob` and fire a local notification on
  // completion. Cleared when the user opens the modal again or the job
  // resolves.
  const [isImportRunningInBackground, setIsImportRunningInBackground] =
    useState(false);
  /** After we finish reading `readPendingIngestJob` for the signed-in user. */
  const [pendingIngestHydrated, setPendingIngestHydrated] = useState(false);
  // Persisted user choice — once true, future slow imports auto-promote to
  // background mode at the threshold without showing the inline opt-in card.
  const [autoNotifyImports, setAutoNotifyImports] = useState(false);
  const [savedWorkouts, setSavedWorkouts] = useState<SavedRoutinePreview[]>([]);
  const [savedWorkoutsLoading, setSavedWorkoutsLoading] = useState(false);
  const [savedWorkoutsError, setSavedWorkoutsError] = useState<string | null>(null);
  const [scheduledWorkouts, setScheduledWorkouts] = useState<
    ScheduledWorkoutRecord[]
  >([]);
  const [scheduledWorkoutsLoading, setScheduledWorkoutsLoading] = useState(false);
  const [scheduledWorkoutsError, setScheduledWorkoutsError] = useState<string | null>(
    null,
  );
  const scheduledWorkoutsRef = useRef<ScheduledWorkoutRecord[]>([]);
  const scheduleNextFromCelebrationRef = useRef(false);
  const [isSchedulingWorkout, setIsSchedulingWorkout] = useState(false);
  const [scheduleAgainTarget, setScheduleAgainTarget] =
    useState<ScheduleAgainTarget | null>(null);
  const [isSchedulingAgain, setIsSchedulingAgain] = useState(false);
  const [scheduleAgainError, setScheduleAgainError] = useState<string | null>(null);
  const [isSavingImportedWorkout, setIsSavingImportedWorkout] = useState(false);
  const [isCancellationFeedbackVisible, setIsCancellationFeedbackVisible] =
    useState(false);
  const [isCancellationFeedbackSubmitting, setIsCancellationFeedbackSubmitting] =
    useState(false);
  const [cancellationFeedbackError, setCancellationFeedbackError] = useState<
    string | null
  >(null);
  const [discardFeedbackContext, setDiscardFeedbackContext] =
    useState<WorkoutDiscardFeedbackContext | null>(null);
  const [isManageProMenuVisible, setIsManageProMenuVisible] = useState(false);
  const [isManageProPlansVisible, setIsManageProPlansVisible] = useState(false);
  const [isManageProCreatorCodeVisible, setIsManageProCreatorCodeVisible] =
    useState(false);
  const [creatorCodePrefill, setCreatorCodePrefill] = useState<string | null>(null);
  const [autoApplyCreatorCode, setAutoApplyCreatorCode] = useState(false);
  const [isCancelRetentionVisible, setIsCancelRetentionVisible] = useState(false);
  const [pendingCancelReason, setPendingCancelReason] =
    useState<CancelReasonId | null>(null);
  const [removeSavedWorkoutConfirm, setRemoveSavedWorkoutConfirm] = useState<{
    savedWorkoutId: string;
    workoutTitle?: string;
    afterConfirm?: () => void;
  } | null>(null);
  const [isRemovingSavedWorkout, setIsRemovingSavedWorkout] = useState(false);
  const [activeWorkoutReplaceConfirm, setActiveWorkoutReplaceConfirm] = useState<{
    workoutLabel: string;
    routine?: SavedRoutinePreview;
    source: WorkoutAnalyticsSource;
  } | null>(null);
  const [unscheduleWorkoutConfirm, setUnscheduleWorkoutConfirm] = useState<{
    scheduledWorkoutId: string;
    workoutTitle?: string;
    afterConfirm?: () => void;
  } | null>(null);
  const [isUnschedulingWorkout, setIsUnschedulingWorkout] = useState(false);
  const [isUpgradePaywallVisible, setIsUpgradePaywallVisible] = useState(false);
  // Free community (Home → community feed overlay).
  const [isCommunityVisible, setIsCommunityVisible] = useState(false);
  const [communityInitialTab, setCommunityInitialTab] =
    useState<CommunityTab | null>(null);
  const [pendingCommunityCoachDmId, setPendingCommunityCoachDmId] = useState<
    string | null
  >(null);
  /** Member to open a friend DM with when Community mounts. */
  const [pendingCommunityDmUserId, setPendingCommunityDmUserId] = useState<
    string | null
  >(null);
  const [communityUnreadCount, setCommunityUnreadCount] = useState(0);
  /** Post to focus/highlight when Community mounts on the Feed tab (deep link). */
  const [pendingCommunityFocusPostId, setPendingCommunityFocusPostId] =
    useState<string | null>(null);
  const communityImpressionRef = useRef(false);
  // Which soft gate opened the upgrade sheet, so the paywall can lead with
  // context ("You've hit your free limit") instead of a generic pitch.
  const [upgradePromptKey, setUpgradePromptKey] =
    useState<UpgradePromptKey>("generic");
  const [isCustomProgramBuilderVisible, setIsCustomProgramBuilderVisible] =
    useState(false);
  const [isCustomProgramVisible, setIsCustomProgramVisible] = useState(false);
  const [customProgramGenerationMode, setCustomProgramGenerationMode] =
    useState<CustomProgramGenerationMode>("restart");
  const [storedCustomProgram, setStoredCustomProgram] =
    useState<StoredCustomProgramRecord | null>(null);
  const [completedWorkouts, setCompletedWorkouts] = useState<CompletedWorkoutRecord[]>(
    [],
  );
  const completedWorkoutsRef = useRef<CompletedWorkoutRecord[]>([]);
  completedWorkoutsRef.current = completedWorkouts;
  const [completedWorkoutsLoading, setCompletedWorkoutsLoading] = useState(false);
  const [completedWorkoutsLoaded, setCompletedWorkoutsLoaded] = useState(false);
  const [completedWorkoutsError, setCompletedWorkoutsError] = useState<string | null>(
    null,
  );
  const [deletingCompletedWorkoutId, setDeletingCompletedWorkoutId] =
    useState<string | null>(null);
  const [savingCompletedWorkoutId, setSavingCompletedWorkoutId] =
    useState<string | null>(null);
  const [savedPastSessionIds, setSavedPastSessionIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [updatingCompletedWorkoutId, setUpdatingCompletedWorkoutId] =
    useState<string | null>(null);
  // Coaching (client side)
  const [coachingMe, setCoachingMe] = useState<CoachingClientMe | null>(null);
  const coachingMeRef = useRef<CoachingClientMe | null>(null);
  coachingMeRef.current = coachingMe;
  const coachingCacheUserIdRef = useRef<string | null>(null);
  if (currentUser?.id) {
    coachingCacheUserIdRef.current = currentUser.id;
  }
  const [coachingLoading, setCoachingLoading] = useState(false);
  const [coachingMeHydrated, setCoachingMeHydrated] = useState(false);
  const [coachingError, setCoachingError] = useState<string | null>(null);
  const [coachingHubImmersive, setCoachingHubImmersive] = useState(false);
  const [lowTierCommunityProgramReady, setLowTierCommunityProgramReady] =
    useState(false);
  const handleLowTierCommunityProgramReady = useCallback(() => {
    setLowTierCommunityProgramReady(true);
  }, []);
  const {
    hub: coachingHubPayload,
    loading: coachingHubLoading,
    refetch: refetchCoachingHub,
    refetchAsync: refetchCoachingHubAsync,
  } = useCoachingHub(accessToken, currentUser?.id ?? null);
  const resolvedCoachingHubEntitlements = useMemo(
    () => resolveHubEntitlements(coachingHubPayload),
    [coachingHubPayload],
  );
  // Low-tier (self-serve community) members don't get 1:1 DMs with the coach.
  const isLowTierCoaching = useMemo(
    () => resolveCoachingTier(coachingHubPayload) === "low_tier",
    [coachingHubPayload],
  );
  const lowTierCommunityIntakeGateActive =
    isCommunityProgrammingGateActive(
      isLowTierCoaching,
      lowTierCommunityProgramReady,
    );

  useEffect(() => {
    setLowTierCommunityProgramReady(false);
  }, [currentUser?.id]);
  const hasMemberCommunity = (coachingHubPayload?.communities?.length ?? 0) > 0;
  const hasCommunityEntitlement = resolvedCoachingHubEntitlements.some(
    isCommunityOnlyHubEntitlement,
  );
  const isCoachingMember = isCoachingTabMember(coachingMe, coachingHubPayload, {
    hubLoading: coachingHubLoading,
  });
  const hasCoachingPlan = hasCoachingPlanEntitlement(coachingHubPayload);
  // Real coaching community / plan — not webinar outreach waitlist leads.
  const isHubCommunityMember =
    hasCoachingPlan || hasMemberCommunity || hasCommunityEntitlement;
  const outreachCoaches = useMemo(
    () => resolveOutreachCoaches(coachingHubPayload),
    [coachingHubPayload],
  );
  /** Inbound coach DMs for public Community → Messages inbox. */
  const communityCoachInbox = useMemo(() => {
    // Always return a list (possibly empty) so the Messages tab stays visible.
    // Paid members still need this for outreach DMs (Jesse live, etc.) — never
    // hide the tab just because they joined a coaching plan.
    const byId = new Map<
      string,
      {
        id: string;
        name: string;
        handle: string | null;
        avatarUrl: string | null;
      }
    >();
    for (const coach of outreachCoaches) {
      const id = coach?.id?.trim();
      if (!id) continue;
      byId.set(id, {
        id,
        name: coach.name?.trim() || coach.handle?.trim() || "Coach",
        handle: coach.handle ?? null,
        avatarUrl: coach.avatarUrl ?? null,
      });
    }
    if (
      unreadCoachDm &&
      shouldOpenDmInCommunityInbox(coachingHubPayload, unreadCoachDm.coachId)
    ) {
      const id = unreadCoachDm.coachId.trim();
      if (id && !byId.has(id)) {
        byId.set(id, {
          id,
          name: unreadCoachDm.coachName,
          handle: null,
          avatarUrl: null,
        });
      }
    }
    if (
      pendingCommunityCoachDmId &&
      shouldOpenDmInCommunityInbox(coachingHubPayload, pendingCommunityCoachDmId)
    ) {
      const id = pendingCommunityCoachDmId.trim();
      if (id && !byId.has(id)) {
        byId.set(id, {
          id,
          name: "Message",
          handle: null,
          avatarUrl: null,
        });
      }
    }
    return Array.from(byId.values());
  }, [
    coachingHubPayload,
    outreachCoaches,
    pendingCommunityCoachDmId,
    unreadCoachDm,
  ]);
  // The member's authoritative plan / community coach — the coach the Coach Hub
  // shows. Prefer the hub entitlement's coach over `coachingMe.coach`: when a
  // member has touched more than one coach (e.g. a Jesse live-outreach lead plus
  // a real Gabe plan), `/coaching/me` can resolve to the stale/lead roster row,
  // which mislabels the Workouts hub banner and "Assigned by" line. The hub
  // entitlements are the same source the Coach Hub header reads, so this keeps
  // every surface pointing at the same coach.
  const hubPlanCoach = useMemo(() => {
    const planEntitlement =
      resolvedCoachingHubEntitlements.find(
        (entitlement) =>
          !isOutreachOnlyHubEntitlement(entitlement) &&
          !isNonPlanHubEntitlement(entitlement),
      ) ??
      resolvedCoachingHubEntitlements.find(
        (entitlement) => !isOutreachOnlyHubEntitlement(entitlement),
      ) ??
      null;
    if (planEntitlement?.coach?.id) {
      return {
        id: planEntitlement.coach.id,
        name: planEntitlement.coach.name,
        handle: planEntitlement.coach.handle ?? null,
        photo_url: planEntitlement.coach.avatarUrl ?? null,
        brand_name: null as string | null,
        isLive: planEntitlement.live?.status === "live",
      };
    }
    if (coachingMe?.coach?.id) {
      return {
        id: coachingMe.coach.id,
        name: coachingMe.coach.name,
        handle: coachingMe.coach.handle ?? null,
        photo_url: coachingMe.coach.photo_url ?? null,
        brand_name: coachingMe.coach.brand_name ?? null,
        isLive: false,
      };
    }
    return null;
  }, [coachingMe?.coach, resolvedCoachingHubEntitlements]);

  const hubMessageCoach = useMemo(() => {
    // Workouts hub banner is for the member's coaching / community coach.
    // Outreach-only inbound DMs (e.g. Jesse live follow-up) stay under
    // Community → Messages — never replace Gabe with an unread from Jesse.
    if (!isHubCommunityMember) {
      return null;
    }
    // Low-tier members can't message the coach directly - no DM banner.
    if (isLowTierCoaching) {
      return null;
    }
    const hubCoach = hubPlanCoach;

    // Unread preview only when it belongs to this hub coach — not another
    // coach's outreach thread.
    const coachIsLive = Boolean(hubCoach?.isLive);

    if (unreadCoachDm && hubCoach?.id && unreadCoachDm.coachId === hubCoach.id) {
      return {
        coachId: unreadCoachDm.coachId,
        coachName: unreadCoachDm.coachName,
        coachPhotoUrl: hubCoach.photo_url ?? null,
        preview: unreadCoachDm.preview,
        isLive: coachIsLive,
      };
    }

    if (!hubCoach?.id) {
      // Community-only (no plan coach yet): allow unread to pick the thread.
      if (unreadCoachDm) {
        return {
          coachId: unreadCoachDm.coachId,
          coachName: unreadCoachDm.coachName,
          coachPhotoUrl: null as string | null,
          preview: unreadCoachDm.preview,
          isLive: false,
        };
      }
      return null;
    }
    return {
      coachId: hubCoach.id,
      coachName: formatCoachDisplayName({
        coachName: hubCoach.name,
        brandName: hubCoach.brand_name,
        handle: hubCoach.handle,
      }),
      coachPhotoUrl: hubCoach.photo_url ?? null,
      preview: null as string | null,
      isLive: coachIsLive,
    };
  }, [hubPlanCoach, isHubCommunityMember, isLowTierCoaching, unreadCoachDm]);
  const needsCoachingIntake = Boolean(
    !coachingHubLoading &&
      coachingHubPayload !== null &&
      !isLowTierCoaching &&
      hasCoachingPlanEntitlement(coachingHubPayload) &&
      coachingMe?.client?.id &&
      !coachingMe.client.intake_completed_at,
  );
  // Tip pointing at the Coaching tab — looser than the blocking intake gate so
  // linked members without a client id yet (or low-tier plan members) still get
  // nudged when their brief is unfinished.
  const needsCoachingIntakeTip = Boolean(
    coachingMeHydrated &&
      !coachingHubLoading &&
      coachingHubPayload !== null &&
      hasCoachingPlanEntitlement(coachingHubPayload) &&
      Boolean(coachingMe?.linked || coachingMe?.client?.id) &&
      !coachingMe?.client?.intake_completed_at,
  );

  const isCreatorCommunityMember = useCallback(
    (creator: CreatorWorkoutCatalog) => {
      const handle = creator.handle.replace(/^@/, "").toLowerCase();
      const inHub = resolvedCoachingHubEntitlements.some((ent) => {
        if (ent.coach.id === creator.id) return true;
        const entHandle = ent.coach.handle?.replace(/^@/, "").toLowerCase();
        return Boolean(handle) && entHandle === handle;
      });
      if (inHub) return true;
      if (!coachingMe?.linked || !coachingMe.coach) return false;
      if (coachingMe.coach.id === creator.id) return true;
      const meHandle = coachingMe.coach.handle?.replace(/^@/, "").toLowerCase();
      return Boolean(handle) && meHandle === handle;
    },
    [coachingMe, resolvedCoachingHubEntitlements],
  );

  const openCoachingHub = useCallback(() => {
    setSelectedCreator(null);
    setIsCreatorWorkoutsVisible(false);
    setIsCoachingDiscoveryVisible(false);
    setIsCoachingConnectionVisible(false);
    setCoachingSection("today");
    setActiveTab("coaching");
  }, []);

  const openCoachingSectionFromHome = useCallback(
    (section: "today" | "plan" | "fuel") => {
      setCoachingSection(section);
      setActiveTab("coaching");
    },
    [],
  );
  const [latestLiftSnapshots, setLatestLiftSnapshots] = useState<LiftLatestSetSnapshot[]>(
    [],
  );
  const [bodyWeightEntries, setBodyWeightEntries] = useState<BodyWeightEntryRecord[]>(
    [],
  );
  const [bodyWeightEntriesLoading, setBodyWeightEntriesLoading] = useState(false);
  const [bodyWeightEntriesError, setBodyWeightEntriesError] = useState<string | null>(
    null,
  );
  const [isBodyWeightSubmitting, setIsBodyWeightSubmitting] = useState(false);
  const [bodyWaistEntries, setBodyWaistEntries] = useState<BodyWaistEntryRecord[]>([]);
  const [bodyProgressGoals, setBodyProgressGoals] = useState<BodyProgressGoalRecord[]>(
    [],
  );
  const [bodyProgressLoading, setBodyProgressLoading] = useState(false);
  const [bodyProgressError, setBodyProgressError] = useState<string | null>(null);
  const [isBodyProgressSubmitting, setIsBodyProgressSubmitting] = useState(false);
  const [bodyMeasurementSheet, setBodyMeasurementSheet] = useState<{
    visible: boolean;
    isCheckinPrompt: boolean;
  }>({ visible: false, isCheckinPrompt: false });
  const [workoutTogetherVisible, setWorkoutTogetherVisible] = useState(false);
  const [addFriendsVisible, setAddFriendsVisible] = useState(false);
  const [resumeWorkoutTogetherAfterFriends, setResumeWorkoutTogetherAfterFriends] =
    useState(false);
  const [workoutTogetherRoutine, setWorkoutTogetherRoutine] =
    useState<SavedRoutinePreview | null>(null);
  const [isWorkoutTogetherSubmitting, setIsWorkoutTogetherSubmitting] =
    useState(false);
  const pendingBodyMeasurementCheckinRef = useRef<number | null>(null);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [isAvatarBusy, setIsAvatarBusy] = useState(false);
  const [sharedIngestUrl, setSharedIngestUrl] = useState<string | null>(null);
  const [isShareDrivenIngest, setIsShareDrivenIngest] = useState(false);
  const [scheduledConfirmation, setScheduledConfirmation] = useState<
    ScheduledConfirmationState | null
  >(null);
  const [isFirstHubTipVisible, setIsFirstHubTipVisible] = useState(false);
  const [isFirstWorkoutPromptVisible, setIsFirstWorkoutPromptVisible] =
    useState(false);
  const [isPostPaywallWelcomeVisible, setIsPostPaywallWelcomeVisible] =
    useState(false);
  const [isPostPaywallInviteVisible, setIsPostPaywallInviteVisible] =
    useState(false);
  const [isWelcomeBackVisible, setIsWelcomeBackVisible] = useState(false);
  const welcomeBackCheckedRef = useRef(false);
  const [hubTourStep, setHubTourStep] = useState<HubTourStep | null>(null);
  const [hubTourCoachRect, setHubTourCoachRect] = useState<CoachmarkRect | null>(null);
  const hubTourStepRef = useRef<HubTourStep | null>(null);

  // One-time overlay teaching users where the Coach entry point lives.

  /** Calendar + upcoming only show rows still waiting to be trained. */
  const upcomingScheduledRows = useMemo(
    () => scheduledWorkouts.filter((row) => row.status === "scheduled"),
    [scheduledWorkouts],
  );
  const customProgramScheduledRoutines = useMemo(
    () =>
      upcomingScheduledRows
        .filter((row) => row.badge_label === CUSTOM_PROGRAM_BADGE_LABEL)
        .map(createScheduledRoutinePreview),
    [upcomingScheduledRows],
  );
  const hubScheduledRoutinePreviews = useMemo(() => {
    const previews = upcomingScheduledRows.map(createScheduledRoutinePreview);
    // Invariant: a coaching plan workout must never surface before the member
    // finishes intake — the plan is built from those answers. While intake is
    // still pending we hide coaching-program rows so the hub can't show an
    // "assigned by <coach>" workout that directly contradicts the intake gate
    // shown in the coaching tab. Self-built custom programs are unaffected.
    if (!needsCoachingIntake) return previews;
    return previews.filter((preview) => !isCoachingProgramPreview(preview));
  }, [needsCoachingIntake, upcomingScheduledRows]);

  /** Next upcoming scheduled workout for the Create modal Scheduled filter. */
  const createModalScheduledRoutine = useMemo(() => {
    const next = getNextUpcomingScheduledWorkout(upcomingScheduledRows);
    if (!next) return null;
    return (
      hubScheduledRoutinePreviews.find(
        (preview) => preview.scheduledWorkoutId === next.scheduledWorkoutId,
      ) ?? null
    );
  }, [hubScheduledRoutinePreviews, upcomingScheduledRows]);

  const handledImportedWorkoutId = useRef<string | null>(null);
  const handledNativeShareUrls = useRef(new Set<string>());
  const handledImportLaunchNotificationRef = useRef(false);
  const pendingPostPaywallWelcomeRef = useRef(false);
  const finishingWorkoutStartedAtRef = useRef<number | null>(null);
  const recordInboxNotificationRef = useRef<
    (
      item: Omit<InboxNotification, "createdAt" | "readAt"> & {
        createdAt?: string;
        readAt?: string | null;
      },
    ) => Promise<void>
  >(async () => undefined);
  // Tracks any pending post-close cleanup of AddWorkoutModal so we can cancel
  // it if the user re-opens the modal before the cleanup fires (otherwise a
  // late reset would wipe out freshly re-populated state).
  const pendingAddWorkoutCleanupRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  /** Delayed open after Create dismisses — iOS drops stacked Modal presents. */
  const pendingLogCardioOpenRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { isReady: isShareIntentReady, hasShareIntent, shareIntent, resetShareIntent } =
    useShareIntent();
  const { job, workout, error: pollError } = useIngestionJob(jobId, accessToken);

  useEffect(() => {
    if (!isAuthReady || !accessToken || !currentUser?.id) {
      setPendingIngestHydrated(false);
      return;
    }
    let cancelled = false;
    setPendingIngestHydrated(false);
    const uid = currentUser.id;
    void (async () => {
      const pending = await readPendingIngestJob();
      if (cancelled) {
        return;
      }
      let restored = false;
      setJobId((currentJobId) => {
        if (currentJobId != null) {
          return currentJobId;
        }
        if (
          pending?.userId === uid &&
          pending.jobId &&
          pending.jobId.trim().length > 0
        ) {
          restored = true;
          return pending.jobId;
        }
        return currentJobId;
      });
      if (restored && pending) {
        setIsImportRunningInBackground(pending.background);
      }
      if (!cancelled) {
        setPendingIngestHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthReady, accessToken, currentUser?.id]);

  useEffect(() => {
    if (!accessToken) {
      handledImportLaunchNotificationRef.current = false;
    }
  }, [accessToken]);

  useEffect(() => {
    if (!isAuthReady || !accessToken?.trim() || !currentUser?.id) {
      return;
    }
    void syncExpoPushTokenWithBackend(accessToken);
    // Sync timezone even when push is denied — the server streak buckets days
    // by profiles.timezone and falls back to UTC when it's unset.
    void syncDeviceTimezone(accessToken)
      .then(() => {
        refreshStreakLeaderboard(accessToken);
      })
      .catch(() => {});
    refreshStreakLeaderboard(accessToken);
  }, [isAuthReady, accessToken, currentUser?.id]);

  useEffect(() => {
    scheduledWorkoutsRef.current = scheduledWorkouts;
  }, [scheduledWorkouts]);

  useEffect(() => {
    const userId = currentUser?.id;
    if (!userId) {
      setStoredCustomProgram(null);
      setIsCustomProgramBuilderVisible(false);
      setIsCustomProgramVisible(false);
      return;
    }
    let cancelled = false;
    void readStoredCustomProgramRecord(userId).then((record) => {
      if (!cancelled) {
        setStoredCustomProgram(record);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  useEffect(() => {
    if (isCustomProgramVisible && !storedCustomProgram) {
      setIsCustomProgramVisible(false);
    }
  }, [isCustomProgramVisible, storedCustomProgram]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active" && isAuthReady && accessToken?.trim() && currentUser?.id) {
        void syncExpoPushTokenWithBackend(accessToken);
        void syncGymScheduleNudgeIfNeeded(scheduledWorkoutsRef.current);
        void revenueCat.refreshCustomerInfo({ silent: true });
        void (async () => {
          try {
            const response = await getCurrentUser(accessToken);
            if (!response?.profile) {
              return;
            }
            setCurrentUser((previous) =>
              mergeProfilePreservingIdentity(previous, response.profile),
            );
          } catch {
            // Non-fatal: cached profile + RevenueCat still apply.
          }
        })();
        if (!isBillingCheckPending && hasProAccess) {
          const userId = currentUser.id;
          void (async () => {
            if (welcomeBackCheckedRef.current) return;
            welcomeBackCheckedRef.current = true;
            const eligible = await checkIsWelcomeBackEligible(userId);
            if (eligible) {
              setIsWelcomeBackVisible(true);
            }
          })();
        }
      }
    });
    return () => sub.remove();
  }, [isAuthReady, accessToken, currentUser?.id]);

  useEffect(() => {
    if (!pendingIngestHydrated || !currentUser?.id || !accessToken) {
      return;
    }
    if (!jobId) {
      void clearPendingIngestJob();
      return;
    }
    void writePendingIngestJob({
      jobId,
      background: isImportRunningInBackground,
      userId: currentUser.id,
    });
  }, [
    pendingIngestHydrated,
    jobId,
    isImportRunningInBackground,
    currentUser?.id,
    accessToken,
  ]);

  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const revenueCat = useRevenueCat(currentUser);
  const { friends, refresh: refreshFriends } = useFriends(accessToken);
  const {
    incoming: friendIncoming,
    outgoing: friendOutgoing,
    sendRequest: sendFriendRequestAction,
    acceptRequest: acceptFriendRequestAction,
    refresh: refreshFriendRequests,
  } = useFriendRequests(accessToken);
  const {
    sentCount: friendChallengeSentCount,
    canSendMore: canSendMoreFriendChallenges,
    refresh: refreshFriendChallengeCap,
  } = useFriendChallenges(accessToken);

  useEffect(() => {
    if (!isAuthReady || !accessToken?.trim() || !currentUser?.id || !revenueCat.customerInfo) {
      return;
    }
    const token = accessToken;
    const subscription = buildRevenueCatSyncSubscriptionSnapshot(
      revenueCat.customerInfo,
    );
    // On-device the store entitlement already unlocks Pro via revenueCat.hasPro,
    // but the server-authoritative profile flag (has_fitfo_pro_access) powers
    // cross-device + server-gated surfaces. When the entitlement is active but
    // the cached profile hasn't caught up, push the snapshot then re-pull the
    // profile so the whole app reflects Pro immediately — no restart needed.
    const entitled = hasFitfoPro(revenueCat.customerInfo);
    const needsProfileRefresh =
      entitled && currentUser?.has_fitfo_pro_access !== true;
    let cancelled = false;

    void (async () => {
      try {
        await syncRevenueCatUser(token, subscription);
      } catch (error) {
        logRevenueCatSyncError("sync-user snapshot failed", error, subscription);
      }

      if (cancelled || !needsProfileRefresh) {
        return;
      }

      // Retry briefly: the server may still be recording the RevenueCat sync /
      // processing the store webhook when we first ask for the fresh profile.
      for (let attempt = 0; attempt < 3 && !cancelled; attempt += 1) {
        try {
          const response = await getCurrentUser(token);
          if (cancelled) {
            return;
          }
          setCurrentUser((previous) => {
            const merged = mergeProfilePreservingIdentity(
              previous,
              response.profile,
            );
            void storeAuthSession(token, merged);
            return merged;
          });
          if (response.profile?.has_fitfo_pro_access === true) {
            return;
          }
        } catch {
          // Non-fatal: on-device RevenueCat entitlement already unlocks Pro.
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isAuthReady,
    accessToken,
    currentUser?.id,
    currentUser?.has_fitfo_pro_access,
    revenueCat.customerInfo,
  ]);

  const isAccountBillingBypass = hasBillingBypassForUser(currentUser);
  const isServerProAccess = currentUser?.has_fitfo_pro_access === true;
  const hasProAccess =
    isAccountBillingBypass ||
    isServerProAccess ||
    revenueCat.hasPro;
  const isProEntitlementLoading =
    Boolean(currentUser?.id) &&
    !isAccountBillingBypass &&
    !isServerProAccess &&
    !revenueCat.hasPro &&
    (revenueCat.isLoading ||
      (!revenueCat.isConfigured && !revenueCat.error));
  // `hasProAccess` / `hasBillingAccess` gate premium features. Main app entry
  // requires finishing onboarding steps, then Pro (or an explicit "continue free").
  const isPro = hasProAccess;
  const hasBillingAccess = hasProAccess;
  const activationAnalyticsContext = useMemo(
    () => ({
      userId: currentUser?.id ?? null,
      profile: currentUser,
      isPaid: hasProAccess,
      completedWorkoutCount: completedWorkouts.length,
    }),
    [completedWorkouts.length, currentUser, hasProAccess],
  );

  const userPastOnboarding = Boolean(currentUser?.onboarding);
  const needsUsername = Boolean(
    currentUser && userPastOnboarding && !currentUser.username?.trim(),
  );
  // ANY coaching member has already paid (low-tier community, high-tier plan,
  // or a redeemed access code). Used to skip Pro paywall and the v2 What's New
  // wizard (code signup writes minimal onboarding that would otherwise look
  // incomplete; coaching intake collects the real details).
  const isPaidCoachingMember = isCoachingMember || isHubCommunityMember;
  // One-time v2 welcome + missing-info wizard for pre-v2 users. Gated by the
  // hydrated state machine (not live profile fields) and suppressed during the
  // brand-new signup flow.
  const needsV2Migration =
    userPastOnboarding &&
    v2MigrationState === "needed" &&
    !isOnboardingReviewVisible &&
    !pendingInstagramOnboarding &&
    !pendingProfilePhotoOnboarding &&
    !isPaidCoachingMember &&
    !isRedeemingCoachingCode;
  // Persisted when the user taps "continue free" on the post-onboarding paywall.
  const [freeAppAccessGranted, setFreeAppAccessGranted] = useState(false);
  const onboardingSetupComplete =
    Boolean(currentUser) &&
    userPastOnboarding &&
    !needsUsername &&
    !pendingInstagramOnboarding &&
    !pendingProfilePhotoOnboarding &&
    !pendingCommunityJoin &&
    (!pendingOnboardingReview || lowTierCommunityIntakeGateActive) &&
    !needsV2Migration &&
    !isOnboardingReviewVisible;
  // An explicit paywall choice (continue free, purchase — all of
  // which set freeAppAccessGranted) must always unlock the app. Accounts with
  // no onboarding data skip every earlier setup gate and land on the paywall,
  // so requiring onboarding in this clause traps them there forever.
  // Grant access the moment the coaching hub resolves membership, without
  // waiting on the (sometimes-lagging) Pro entitlement flag or the rest of
  // onboarding setup (username still renders above this gate).
  const hasAppAccess =
    (Boolean(currentUser?.id) && freeAppAccessGranted) ||
    (Boolean(currentUser?.id) && isPaidCoachingMember) ||
    (onboardingSetupComplete && hasProAccess) ||
    (onboardingSetupComplete && isLowTierCoaching);
  // A signed-in user whose coaching entitlement hasn't resolved yet (hub still
  // loading, or a code mid-redeem) must NOT see the paywall — that's the bug
  // where paid coaching members got the trial screen. Hold the loading screen
  // until coaching resolves; genuine free users fall through to the paywall
  // once the hub finishes (it always clears its loading flag).
  const coachingAccessResolving =
    Boolean(currentUser?.id) &&
    !hasAppAccess &&
    !freeAppAccessGranted &&
    (isRedeemingCoachingCode || (!isPaidCoachingMember && coachingHubLoading));
  const onboardingReviewPayload = useMemo(
    () => getOnboardingReviewPayload(currentUser, authLandingOnboardingPayload),
    [authLandingOnboardingPayload, currentUser],
  );
  const onboardingReviewUsername =
    proposedUsername ?? currentUser?.username ?? "";

  const [billingCheckGiveUp, setBillingCheckGiveUp] = useState(false);
  const [billingCheckShowBuyNow, setBillingCheckShowBuyNow] = useState(false);
  /**
   * Two-step Pro upsell flow: post-onboarding users first see the Pro explainer,
   * then the paywall. Persisted per-user so subsequent launches skip the
   * explainer (the paywall itself still gates access until purchase).
   */
  const [hasSeenTrialExplainer, setHasSeenTrialExplainer] = useState(false);

  // One-time tip pointing at the Coaching tab. Persisted per-user so it never
  // replays. Defaults to `true` (skip) until hydrated to avoid a flash for
  // returning users. Incomplete-intake tip is separate: dismissible for this
  // session only, then returns on the next app open until intake is done.
  const [hasSeenCoachingIntro, setHasSeenCoachingIntro] = useState(true);
  const [intakeTipDismissedThisSession, setIntakeTipDismissedThisSession] =
    useState(false);
  const [coachingTabRect, setCoachingTabRect] =
    useState<BottomNavTabRect | null>(null);

  // First open of each calendar day, a coaching member who hasn't logged their
  // daily check-in yet gets the check-in auto-opened as a reminder. They can
  // back out; we stamp the day either way so it only fires once per day.
  const [showDailyCheckin, setShowDailyCheckin] = useState(false);
  const [dailyCheckinRefreshKey, setDailyCheckinRefreshKey] = useState(0);
  const dailyCheckinAutoAttempted = useRef(false);

  // Restore the post-onboarding community join and review steps if relaunched mid-flow.
  useEffect(() => {
    if (
      !isAuthReady ||
      !accessToken ||
      !currentUser?.id ||
      !currentUser.onboarding ||
      needsUsername
    ) {
      return;
    }

    let cancelled = false;
    void (async () => {
      if (!(await isCommunityJoinSkipped(currentUser.id))) {
        if (await isCommunityJoinPending(currentUser.id)) {
          try {
            const me = await fetchCoachingClientMe(accessToken);
            if (cancelled) {
              return;
            }
            if (me.linked) {
              await clearCommunityJoinPending(currentUser.id);
            } else {
              setPendingCommunityJoin(true);
              return;
            }
          } catch {
            if (!cancelled) {
              setPendingCommunityJoin(true);
              return;
            }
          }
        }
      }

      if (!(await isOnboardingReviewCompleted(currentUser.id))) {
        setPendingOnboardingReview(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    accessToken,
    currentUser?.id,
    currentUser?.onboarding,
    isAuthReady,
    needsUsername,
  ]);

  const needsBillingVerification =
    Boolean(currentUser && userPastOnboarding) &&
    !needsUsername &&
    !isAccountBillingBypass &&
    !isServerProAccess;

  const isBillingCheckStalled =
    needsBillingVerification &&
    (revenueCat.isLoading ||
      (!revenueCat.isConfigured && !revenueCat.error));

  useEffect(() => {
    if (!isBillingCheckStalled) {
      setBillingCheckGiveUp(false);
    }
  }, [isBillingCheckStalled]);

  const isBillingCheckPending =
    isBillingCheckStalled && !billingCheckGiveUp;

  useEffect(() => {
    if (!isBillingCheckPending) {
      setBillingCheckShowBuyNow(false);
      return;
    }
    const id = setTimeout(() => setBillingCheckShowBuyNow(true), 10_000);
    return () => clearTimeout(id);
  }, [isBillingCheckPending]);

  useEffect(() => {
    if (!isBillingCheckPending) {
      return;
    }
    const id = setTimeout(() => setBillingCheckGiveUp(true), 20_000);
    return () => clearTimeout(id);
  }, [isBillingCheckPending]);

  const trialExplainerStorageKey = currentUser?.id
    ? `@fitfo:trial-explainer-seen:v1:${currentUser.id}`
    : null;

  // Hydrate "saw explainer" from disk so we don't replay it on every relaunch.
  // Reset to false when the user signs out so the next signup sees it again.
  useEffect(() => {
    if (!trialExplainerStorageKey) {
      setHasSeenTrialExplainer(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const flag = await AsyncStorage.getItem(trialExplainerStorageKey);
        if (!cancelled) {
          setHasSeenTrialExplainer(flag === "1");
        }
      } catch {
        if (!cancelled) {
          setHasSeenTrialExplainer(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [trialExplainerStorageKey]);

  const coachingIntroStorageKey = currentUser?.id
    ? `@fitfo:coaching-intro-seen:v1:${currentUser.id}`
    : null;

  // Hydrate "saw coaching intro" from disk. Skip (treat as seen) while there's
  // no user, and reset when the user changes so a fresh signup sees it once.
  useEffect(() => {
    if (!coachingIntroStorageKey) {
      setHasSeenCoachingIntro(true);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const flag = await AsyncStorage.getItem(coachingIntroStorageKey);
        if (!cancelled) {
          setHasSeenCoachingIntro(flag === "1");
        }
      } catch {
        if (!cancelled) {
          setHasSeenCoachingIntro(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [coachingIntroStorageKey]);

  const handleFinishCoachingIntro = useCallback(() => {
    setHasSeenCoachingIntro(true);
    if (coachingIntroStorageKey) {
      void AsyncStorage.setItem(coachingIntroStorageKey, "1").catch(() => undefined);
    }
  }, [coachingIntroStorageKey]);

  // Fresh session (or account switch) → show the intake tip again if needed.
  useEffect(() => {
    setIntakeTipDismissedThisSession(false);
  }, [currentUser?.id]);

  const handleExploreCoachingFromIntro = useCallback(() => {
    if (needsCoachingIntakeTip) {
      // Hide for this session; returns on next app open if intake still open.
      setIntakeTipDismissedThisSession(true);
    } else {
      handleFinishCoachingIntro();
    }
    setActiveTab("coaching");
  }, [handleFinishCoachingIntro, needsCoachingIntakeTip]);

  const handleDismissCoachingTabTip = useCallback(() => {
    if (needsCoachingIntakeTip) {
      setIntakeTipDismissedThisSession(true);
      return;
    }
    handleFinishCoachingIntro();
  }, [handleFinishCoachingIntro, needsCoachingIntakeTip]);

  // If the user is already a coaching/community member (e.g. they redeemed a
  // coaching code) AND intake is done, skip the hub tip. Incomplete intake
  // still gets the tip pointing at Coaching so they finish their brief.
  const alreadyCoachingMember = isCoachingMember || isHubCommunityMember;
  useEffect(() => {
    if (
      !hasSeenCoachingIntro &&
      alreadyCoachingMember &&
      !coachingHubLoading &&
      !needsCoachingIntakeTip
    ) {
      handleFinishCoachingIntro();
    }
  }, [
    alreadyCoachingMember,
    coachingHubLoading,
    handleFinishCoachingIntro,
    hasSeenCoachingIntro,
    needsCoachingIntakeTip,
  ]);

  // Per-user, per-day key: stores the last calendar day (YYYY-MM-DD) the daily
  // check-in was auto-surfaced so it only pops once a day.
  const dailyCheckinAutoKey = currentUser?.id
    ? `@fitfo:daily-checkin-autoopen:v1:${currentUser.id}`
    : null;

  // Reset the once-per-session guard when the signed-in user changes.
  useEffect(() => {
    dailyCheckinAutoAttempted.current = false;
  }, [dailyCheckinAutoKey]);

  // On the first open of the day, auto-open the daily check-in for every user
  // who hasn't logged it yet. Coaching members get the coach-reported version;
  // everyone else gets the lightweight self-tracked log. Best-effort and
  // non-blocking: any failure (offline, etc.) just skips the reminder.
  useEffect(() => {
    if (dailyCheckinAutoAttempted.current) return;
    if (!isAuthReady || !accessToken || !dailyCheckinAutoKey) return;
    if (needsUsername || coachingHubLoading) return;
    // Never surface over the paywall/onboarding or an in-progress workout.
    if (!hasAppAccess || activeSession) return;
    // For coaching members, don't interrupt the one-time coaching intro.
    if (isCoachingMember && !hasSeenCoachingIntro && !alreadyCoachingMember) return;

    dailyCheckinAutoAttempted.current = true;
    const today = new Date().toISOString().slice(0, 10);
    let cancelled = false;
    void (async () => {
      try {
        const last = await AsyncStorage.getItem(dailyCheckinAutoKey);
        if (cancelled || last === today) return;
        const status = await getDailyCheckinToday(accessToken);
        if (cancelled) return;
        // Stamp the day up front so backing out doesn't re-trigger it today.
        await AsyncStorage.setItem(dailyCheckinAutoKey, today).catch(() => undefined);
        if (!status.completed && !status.checkin) {
          setShowDailyCheckin(true);
        }
      } catch {
        // Never block the app on a reminder.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    isAuthReady,
    accessToken,
    dailyCheckinAutoKey,
    needsUsername,
    coachingHubLoading,
    isCoachingMember,
    hasAppAccess,
    activeSession,
    hasSeenCoachingIntro,
    alreadyCoachingMember,
  ]);

  // Lead with the 3-day trial: the explainer + trial-first paywall show whenever
  // the store offering carries a free intro offer OR we're forcing trial framing
  // (see FORCE_PRO_INTRO_TRIAL). The real free trial must still be configured as
  // an introductory offer on the store products for Apple/Google to honor it.
  const [introTrialAvailable, setIntroTrialAvailable] = useState(
    shouldPresentProIntroTrial(false),
  );
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { annualPackage, monthlyPackage } = await getPaywallPackages();
        if (!cancelled) {
          setIntroTrialAvailable(
            shouldPresentProIntroTrial(
              packageHasIntroTrial(annualPackage) ||
                packageHasIntroTrial(monthlyPackage),
            ),
          );
        }
      } catch {
        if (!cancelled) {
          setIntroTrialAvailable(shouldPresentProIntroTrial(false));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  const freeAccessStorageKey = currentUser?.id
    ? `@fitfo:free-access-granted:v1:${currentUser.id}`
    : null;

  // Hydrate the "continued free" grant so the Pro gate doesn't replay on every
  // relaunch once a user has chosen to skip into the free app.
  useEffect(() => {
    if (!freeAccessStorageKey) {
      if (!freeAccessLockedRef.current) {
        setFreeAppAccessGranted(false);
      }
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const flag = await AsyncStorage.getItem(freeAccessStorageKey);
        if (!cancelled) {
          setFreeAppAccessGranted((current) =>
            freeAccessLockedRef.current || current || flag === "1",
          );
        }
      } catch {
        if (!cancelled && !freeAccessLockedRef.current) {
          setFreeAppAccessGranted((current) => current);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [freeAccessStorageKey]);

  // Unlock the main app after a coaching access-code redeem. Must run before
  // clearing `isRedeemingCoachingCode`, otherwise hub/Pro state can lag one
  // frame and flash the FitFo Pro paywall at paid coaching members.
  const unlockAppAfterCoachingRedeem = useCallback(
    (userId?: string | null) => {
      freeAccessLockedRef.current = true;
      setFreeAppAccessGranted(true);
      setIsUpgradePaywallVisible(false);
      const key = userId
        ? `@fitfo:free-access-granted:v1:${userId}`
        : freeAccessStorageKey;
      if (key) {
        void AsyncStorage.setItem(key, "1").catch(() => undefined);
      }
      // Coaching intake owns profile details — never show Fitfo v2 What's New.
      if (userId) {
        void AsyncStorage.setItem(getV2MigrationDoneKey(userId), "1").catch(
          () => undefined,
        );
      }
      setV2MigrationState("done");
    },
    [freeAccessStorageKey],
  );

  // Enter the free app without subscribing. Must not mark the trial explainer
  // as seen here — that would route to PaywallScreen if access isn't granted yet.
  const handleContinueFree = useCallback(() => {
    freeAccessLockedRef.current = true;
    setFreeAppAccessGranted(true);
    setIsUpgradePaywallVisible(false);
    setActiveTab("saved");
    if (freeAccessStorageKey) {
      void AsyncStorage.setItem(freeAccessStorageKey, "1").catch(() => undefined);
    }
    if (accessToken?.trim()) {
      void startFreeAccess(accessToken).catch(() => undefined);
    }
    posthog.capture("paywall_continue_free_to_app");
  }, [accessToken, freeAccessStorageKey, posthog]);

  const handleDismissUpgradePaywall = useCallback(() => {
    setIsUpgradePaywallVisible(false);
    posthog.capture("upgrade_prompt_dismissed", {
      reason: upgradePromptKey,
    });
  }, [posthog, upgradePromptKey]);

  const refreshCommunityUnread = useCallback(async () => {
    if (!accessToken || !currentUser?.id) {
      setCommunityUnreadCount(0);
      return;
    }
    try {
      const count = await fetchCommunityUnreadCount(accessToken, currentUser.id);
      setCommunityUnreadCount(count);
    } catch {
      // keep last known count
    }
  }, [accessToken, currentUser?.id]);

  useEffect(() => {
    if (
      !accessToken ||
      !currentUser?.id ||
      (activeTab !== "saved" && activeTab !== "feed")
    ) {
      return;
    }
    void refreshCommunityUnread();
    const timer = setInterval(() => {
      void refreshCommunityUnread();
    }, 60_000);
    return () => clearInterval(timer);
  }, [accessToken, activeTab, currentUser?.id, refreshCommunityUnread]);

  // Feed tab becomes active → clear its badge, same as the FAB's
  // handleOpenCommunity did. Keyed on activeTab so this fires whether the
  // tab was reached by tapping it directly or via a notification deep link
  // (handleInboxNotificationAction sets activeTab without going through
  // handleSelectMainTab).
  useEffect(() => {
    if (activeTab !== "feed") {
      return;
    }
    setCommunityUnreadCount(0);
    void markCommunityFeedSeen().catch(() => undefined);
  }, [activeTab]);

  const handleCloseCommunity = useCallback(() => {
    setIsCommunityVisible(false);
    setCommunityInitialTab(null);
    setPendingCommunityCoachDmId(null);
    setPendingCommunityDmUserId(null);
  }, []);

  /**
   * Leaderboard (hub sheet) → member profile → "Message". Friend DMs live in
   * Community → Chat → Friends, so close the hub page and open Community there.
   * When the board is already embedded in Community, messaging is handled
   * in-screen and this path is unused.
   */
  const handleMessageMember = useCallback((memberId: string) => {
    setHubSubpage(null);
    setPendingCommunityCoachDmId(null);
    setPendingCommunityDmUserId(memberId);
    setCommunityInitialTab("chat");
    setIsCommunityVisible(true);
  }, []);

  const openCoachChatThread = useCallback(
    (chat: { coachId: string; kind: CoachingChatKind; coachName?: string }) => {
      // Outreach / external coach DMs always open in Community → Messages so
      // they never hijack the Coaching tab (Gabe plan vs Jesse live follow-up).
      // Only the member's plan coach stays in the Coaching shell.
      if (!shouldOpenDmInCommunityInbox(coachingHubPayload, chat.coachId)) {
        setActiveTab("coaching");
        setCoachingSection("coach");
        setPendingCoachingChat({
          coachId: chat.coachId,
          kind: chat.kind,
        });
        return;
      }
      // Overlay Community on top of whatever tab you're on — close returns you
      // to the same place (Workouts / Coaching / etc.) without losing context.
      setPendingCommunityCoachDmId(chat.coachId);
      setCommunityInitialTab("coach");
      setIsCommunityVisible(true);
    },
    [coachingHubPayload],
  );

  /** Wins feed unread + outreach coach DMs for the planet FAB badge. */
  const communityFabUnreadCount = useMemo(() => {
    const coachUnread =
      unreadCoachDm &&
      shouldOpenDmInCommunityInbox(coachingHubPayload, unreadCoachDm.coachId)
        ? 1
        : 0;
    return Math.min(99, communityUnreadCount + coachUnread);
  }, [coachingHubPayload, communityUnreadCount, unreadCoachDm]);

  const handleOpenCommunity = useCallback(() => {
    // Outreach / external unread DM → Community Messages (never Coaching tab).
    if (
      unreadCoachDm &&
      shouldOpenDmInCommunityInbox(coachingHubPayload, unreadCoachDm.coachId)
    ) {
      openCoachChatThread({
        coachId: unreadCoachDm.coachId,
        kind: "direct",
        coachName: unreadCoachDm.coachName,
      });
      return;
    }

    // Otherwise Wins (newest posts first) and clear the feed badge.
    setPendingCommunityCoachDmId(null);
    setCommunityInitialTab("wins");
    setIsCommunityVisible(true);
    setCommunityUnreadCount(0);
    void markCommunityFeedSeen().catch(() => undefined);
  }, [
    coachingHubPayload,
    openCoachChatThread,
    unreadCoachDm,
  ]);

  const handleOpenCommunityUpgrade = useCallback(() => {
    setIsCommunityVisible(false);
    setActiveTab("coaching");
  }, []);

  // Funnel: top-of-funnel FAB impression, once per session on the home tab.
  useEffect(() => {
    if (activeTab === "saved" && currentUser && !communityImpressionRef.current) {
      communityImpressionRef.current = true;
      trackCommunity(accessToken, "fab_impression", {});
    }
  }, [activeTab, currentUser, accessToken]);

  /** Purchase, restore, or creator-code unlock — exit paywall and enter the app. */
  const handlePaywallUnlocked = useCallback(() => {
    freeAccessLockedRef.current = true;
    setFreeAppAccessGranted(true);
    if (freeAccessStorageKey) {
      void AsyncStorage.setItem(freeAccessStorageKey, "1").catch(() => undefined);
    }
    pendingPostPaywallWelcomeRef.current = true;
    setIsUpgradePaywallVisible(false);
    void (async () => {
      if (!accessToken?.trim()) {
        return;
      }
      const token = accessToken;
      // Retry: Play/App Store entitlement can land before our server mirror.
      // AI coach + Fuel are server-gated, so keep syncing until Pro is on profile.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          const info = await revenueCat.refreshCustomerInfo({ silent: true });
          const subscription = info
            ? buildRevenueCatSyncSubscriptionSnapshot(info)
            : null;
          await syncRevenueCatUser(token, subscription);
          const response = await getCurrentUser(token);
          setCurrentUser((previous) => {
            const merged = mergeProfilePreservingIdentity(
              previous,
              response.profile,
            );
            void storeAuthSession(token, merged);
            return merged;
          });
          if (response.profile?.has_fitfo_pro_access === true) {
            return;
          }
        } catch {
          // Non-fatal: on-device RevenueCat entitlement still unlocks local UI.
        }
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
    })();
  }, [accessToken, freeAccessStorageKey, revenueCat]);

  const handleCreatorPassRedeemed = useCallback(async () => {
    if (!accessToken?.trim()) {
      return;
    }
    const response = await getCurrentUser(accessToken);
    setCurrentUser(response.profile);
  }, [accessToken]);

  /**
   * Open the contextual Fitfo Pro upgrade sheet. Pass the soft gate that
   * triggered it so the paywall can lead with the right reason. No-ops for
   * users who already have Pro (nothing to upsell). Instrumented so we can see
   * which gates actually drive conversion and tune the free caps from data.
   */
  const openUpgradePrompt = useCallback(
    (key: UpgradePromptKey = "generic") => {
      if (isPro || isProEntitlementLoading) {
        return;
      }
      // Hub sheets and builder modals sit in native Modal layers — the upgrade
      // paywall uses its own full-screen Modal rendered last so it stays on top.
      setIsAddWorkoutVisible(false);
      setHubSubpage(null);
      setIsCustomProgramBuilderVisible(false);
      setIsCustomProgramVisible(false);
      setIsSettingsVisible(false);
      setIsFitnessProfileVisible(false);
      setIsProfileVisible(false);
      setUpgradePromptKey(key);
      setIsUpgradePaywallVisible(true);
      posthog.capture("upgrade_prompt_shown", { reason: key });
    },
    [isPro, isProEntitlementLoading, posthog],
  );

  const handleCoachingStreamOfferFromNotification = useCallback(
    (data: Record<string, unknown>) => {
      const kind = typeof data.kind === "string" ? data.kind : "";
      const promoCode =
        typeof data.promoCode === "string" ? data.promoCode.trim().toUpperCase() : "";
      if (accessToken && kind) {
        void recordNotificationOpen(accessToken, {
          kind,
          promo_code: promoCode || null,
        }).catch(() => undefined);
      }
      posthog.capture("notification_opened", {
        kind,
        promo_code: promoCode || null,
      });
      if (isPro || isProEntitlementLoading) {
        return;
      }
      if (promoCode) {
        setCreatorCodePrefill(promoCode);
        setAutoApplyCreatorCode(kind === COACHING_ONE_WEEK_NOTIFICATION_KIND);
        setIsManageProCreatorCodeVisible(true);
      }
      setHasSeenTrialExplainer(false);
      openUpgradePrompt("generic");
    },
    [accessToken, isPro, isProEntitlementLoading, openUpgradePrompt, posthog],
  );

  const handleDismissPostPaywallWelcome = useCallback(async () => {
    const userId = currentUser?.id;
    setIsPostPaywallWelcomeVisible(false);
    if (!userId) {
      return;
    }
    try {
      await AsyncStorage.setItem(
        getPostPaywallWelcomeDismissedStorageKey(userId),
        "1",
      );
    } catch {
      // non-fatal
    }
    posthog.capture("post_paywall_welcome_dismissed");
  }, [currentUser?.id]);

  // Shows the "Build Your First Plan" sheet unless it was already dismissed.
  // Runs after the invite step so the two never overlap.
  const showPostPaywallWelcomeIfNeeded = useCallback(async (userId: string) => {
    try {
      const dismissed = await AsyncStorage.getItem(
        getPostPaywallWelcomeDismissedStorageKey(userId),
      );
      if (dismissed === "1") {
        return;
      }
      setIsPostPaywallWelcomeVisible(true);
    } catch {
      // non-fatal
    }
  }, []);

  // The invite sheet is shown first (right after the paywall). Dismissing it
  // (share or "Maybe later") chains into the Build-Your-First-Plan welcome.
  const handleContinuePostPaywallInvite = useCallback(async () => {
    const userId = currentUser?.id;
    setIsPostPaywallInviteVisible(false);
    if (!userId) {
      return;
    }
    try {
      await AsyncStorage.setItem(
        getPostPaywallInviteDismissedStorageKey(userId),
        "1",
      );
    } catch {
      // non-fatal
    }
    posthog.capture("post_paywall_invite_dismissed");
    await showPostPaywallWelcomeIfNeeded(userId);
  }, [currentUser?.id, showPostPaywallWelcomeIfNeeded]);

  const handleDismissWelcomeBack = useCallback(() => {
    setIsWelcomeBackVisible(false);
  }, []);

  useEffect(() => {
    if (!isAuthReady || isBillingCheckPending || !hasProAccess || !currentUser?.id) {
      return;
    }
    const userId = currentUser.id;
    void (async () => {
      if (welcomeBackCheckedRef.current) return;
      welcomeBackCheckedRef.current = true;
      const eligible = await checkIsWelcomeBackEligible(userId);
      if (eligible) {
        setIsWelcomeBackVisible(true);
      }
    })();
  }, [isAuthReady, isBillingCheckPending, hasProAccess, currentUser?.id]);

  /**
   * After the paywall success screen taps through, we refresh entitlement state,
   * then run a one-time post-paywall sequence once `hasBillingAccess` flips true:
   * first the "invite friends" sheet, then "Build Your First Plan".
   */
  useEffect(() => {
    if (!hasBillingAccess || !currentUser?.id || isBillingCheckPending) {
      return;
    }
    if (!pendingPostPaywallWelcomeRef.current) {
      return;
    }
    const userId = currentUser.id;
    let cancelled = false;
    void (async () => {
      try {
        const inviteDismissed = await AsyncStorage.getItem(
          getPostPaywallInviteDismissedStorageKey(userId),
        );
        if (cancelled) {
          return;
        }
        // Consume the one-shot flag now; the invite-dismiss handler chains to
        // the welcome sheet so we never double-trigger from this effect.
        pendingPostPaywallWelcomeRef.current = false;
        if (inviteDismissed !== "1") {
          setIsPostPaywallInviteVisible(true);
          return;
        }
        await showPostPaywallWelcomeIfNeeded(userId);
      } catch {
        pendingPostPaywallWelcomeRef.current = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    currentUser?.id,
    hasBillingAccess,
    isBillingCheckPending,
    showPostPaywallWelcomeIfNeeded,
  ]);

  useEffect(() => {
    if (!isAuthReady || isBillingCheckPending || !hasAppAccess || !currentUser?.id) {
      return;
    }
    if (appOpenedTrackedRef.current) {
      return;
    }
    appOpenedTrackedRef.current = true;
    trackAppOpened(activationAnalyticsContext, { tab: activeTab });
  }, [
    activationAnalyticsContext,
    activeTab,
    currentUser?.id,
    hasAppAccess,
    isAuthReady,
    isBillingCheckPending,
  ]);

  useEffect(() => {
    if (!currentUser?.id || isBillingCheckPending) {
      return;
    }
    syncPaidUserPersonProperties(currentUser.id, hasProAccess);
  }, [currentUser?.id, hasProAccess, isBillingCheckPending]);

  const resetNavigationAfterLogin = useCallback(() => {
    setActiveTab("saved");
    setIsActiveWorkoutVisible(false);
    setIsFitnessProfileVisible(false);
    setIsProfileVisible(false);
    setIsSettingsVisible(false);
    setIsCustomProgramVisible(false);
    setCoachMessagesByStartedAt({});
    setCoachConversations([]);
    void LiveWorkoutActivity.end();
    setSelectedCompletedWorkout(null);
    setWorkoutCelebration(null);
    setSelectedSavedRoutine(null);
    setWorkoutPreviewRoutine(null);
    setWorkoutPreviewReplayRecord(null);
    workoutAnalyticsSourceRef.current = "unknown";
    appOpenedTrackedRef.current = false;
    activeSessionFirstSetLoggedRef.current = false;
  }, []);

  const resetPostLoginState = useCallback(() => {
    resetNavigationAfterLogin();
    setActiveSession(null);
    void cancelWorkoutPausedNudge();
  }, [resetNavigationAfterLogin]);

  const restorePersistedActiveSession = useCallback((userId: string) => {
    void getStoredActiveSession(userId).then((restored) => {
      // Clear a rest-complete notification orphaned by a force-quit / discard
      // mid-rest. If this session is genuinely still resting, ActiveWorkoutScreen
      // re-schedules it on mount, so only cancel when nothing is actively resting.
      const restEndAtMs = restored?.restEndAtMs ?? null;
      // restEndAtMs lives in the monotonic domain — convert before comparing
      // against the wall clock (identity in a fresh process, where the
      // monotonic clock re-anchored to wall time at load).
      const stillResting =
        restEndAtMs != null && monotonicToWallMs(restEndAtMs) > Date.now();
      if (!stillResting) {
        void cancelRestCompleteCue();
      }
      if (restored?.workoutPausedAtWallMs == null) {
        void cancelWorkoutPausedNudge();
      }
      if (!restored) {
        // Empty disk must not wipe a live in-memory session (race with auth
        // re-apply mid-workout). Only hydrate when storage has data.
        //
        // ActivityKit activities outlive the process: with no session on disk
        // AND none in memory, any surviving Live Activity is an orphan from a
        // force-quit workout — end it or it haunts the Lock Screen for hours.
        if (activeSessionRef.current == null) {
          void LiveWorkoutActivity.end();
        }
        return;
      }
      setActiveSession({
        ...restored,
        hubTimerFrozenWallMs:
          restored.hubTimerFrozenWallMs ??
          getWorkoutHubFreezeReferenceMs(restored),
      });
    });
  }, []);

  activeSessionRef.current = activeSession;

  useEffect(() => {
    const wasVisible = prevActiveWorkoutVisibleRef.current;
    prevActiveWorkoutVisibleRef.current = isActiveWorkoutVisible;

    if (!activeSession) {
      return;
    }

    if (wasVisible && !isActiveWorkoutVisible) {
      setActiveSession((current) =>
        current
          ? {
              ...current,
              hubTimerFrozenWallMs: getWorkoutHubFreezeReferenceMs(current),
            }
          : current,
      );
      return;
    }

    if (!wasVisible && isActiveWorkoutVisible) {
      setActiveSession((current) =>
        current && current.hubTimerFrozenWallMs != null
          ? {
              ...current,
              hubTimerFrozenWallMs: undefined,
            }
          : current,
      );
    }
  }, [activeSession, isActiveWorkoutVisible]);

  // Persist in-progress workouts locally so backgrounding / relaunch can resume.
  useEffect(() => {
    const userId = currentUser?.id;
    if (!userId || !activeSession) {
      return;
    }
    void storeActiveSession(userId, activeSession);
  }, [activeSession, currentUser?.id]);

  // Flush + reconcile when the app leaves or returns from the background.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      const userId = currentUser?.id;
      if (!userId) {
        return;
      }

      if (next === "background" || next === "inactive") {
        const session = activeSessionRef.current;
        if (session) {
          void storeActiveSession(userId, session);
        }
        return;
      }

      if (next !== "active") {
        return;
      }

      void getStoredActiveSession(userId).then((stored) => {
        if (!stored) {
          return;
        }
        setActiveSession((current) => {
          if (!current) {
            return {
              ...stored,
              hubTimerFrozenWallMs:
                stored.hubTimerFrozenWallMs ??
                getWorkoutHubFreezeReferenceMs(stored),
            };
          }
          if (current.startedAt !== stored.startedAt) {
            return current;
          }
          const currentLogged = countLoggedSetsInSession(current.exercises);
          const storedLogged = countLoggedSetsInSession(stored.exercises);
          if (storedLogged <= currentLogged) {
            return current;
          }
          // Adopt only the newer logged sets from disk. The live timer state
          // (pause/freeze/accumulator) in `current` is authoritative — never
          // coalesce with `??`, because `null` here means "running"/"unfrozen",
          // a meaningful value that stale disk state must not overwrite.
          return {
            ...stored,
            hubTimerFrozenWallMs: current.hubTimerFrozenWallMs,
            workoutPausedAtWallMs: current.workoutPausedAtWallMs,
            workoutPausedAccumulatorMs: current.workoutPausedAccumulatorMs,
          };
        });
      });
    });

    return () => sub.remove();
  }, [currentUser?.id]);

  // Bug athletes who leave a workout paused — local ping after a short delay.
  // Lives in App (not ActiveWorkoutScreen) so minimizing the workout UI doesn't
  // cancel the schedule; resume/finish/discard still clear it.
  useEffect(() => {
    const pausedAtWallMs = activeSession?.workoutPausedAtWallMs ?? null;
    if (!activeSession || pausedAtWallMs == null) {
      void cancelWorkoutPausedNudge();
      return;
    }

    void scheduleWorkoutPausedNudge({
      fireAtMs: monotonicToWallMs(pausedAtWallMs) + WORKOUT_PAUSED_NUDGE_DELAY_MS,
      workoutTitle: activeSession.title,
    });
  }, [activeSession?.title, activeSession?.workoutPausedAtWallMs]);

  // Publish mid-workout presence for the live leaderboard.
  useEffect(() => {
    if (!accessToken || !currentUser?.id) {
      return;
    }

    if (!activeSession) {
      void clearActiveWorkoutPresence(accessToken);
      return;
    }

    // A frozen hub timer means the workout UI was dismissed (or the session
    // was restored from disk after a relaunch) — the athlete isn't actively
    // training. Skip heartbeats so the row ages out via the server's 20-min
    // staleness window instead of zombie-ing ("65h · 0/17 sets"). We don't
    // DELETE here so a quick return to the workout doesn't look like a new
    // session and re-fire "went live" friend notifications.
    if (activeSession.hubTimerFrozenWallMs != null) {
      return;
    }

    const syncPresence = () => {
      void upsertActiveWorkoutPresence(
        accessToken,
        buildActiveWorkoutPresencePayload(activeSession),
      );
    };

    syncPresence();
    const intervalId = setInterval(syncPresence, 12_000);
    const appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        syncPresence();
      }
    });

    return () => {
      clearInterval(intervalId);
      appStateSub.remove();
    };
  }, [
    accessToken,
    activeSession,
    currentUser?.id,
  ]);

  useEffect(() => {
    setActiveSession((current) => {
      if (!current?.workoutPlan) {
        return current;
      }
      const nextTitle = getRoutineDisplayTitle({
        sourceUrl: current.sourceUrl,
        title: current.title,
        workoutPlan: current.workoutPlan,
      }).trim();
      if (!nextTitle || nextTitle === current.title) {
        return current;
      }
      return { ...current, title: nextTitle };
    });
  }, [activeSession?.sourceUrl, activeSession?.title, activeSession?.workoutPlan]);

  useEffect(() => {
    if (!workout || handledImportedWorkoutId.current === workout.id) {
      return;
    }

    handledImportedWorkoutId.current = workout.id;
    setLatestImportedRoutine(
      createImportedRoutinePreview(workout, {
        job,
      }),
    );
    posthog.capture("workout_import_completed", {
      workout_id: workout.id,
      job_id: job?.id ?? null,
      source_url: job?.source_url ?? null,
    });
  }, [job, workout]);

  // Background-import completion → local notification. Fires only when the
  // job finishes while the modal is closed (foreground users already see the
  // preview card and don't need a banner) and the routine is fully built.
  // The flag is cleared either way so the effect doesn't re-fire on every
  // poll tick after completion.
  useEffect(() => {
    if (!isImportRunningInBackground) {
      return;
    }
    if (job?.status === "complete" && latestImportedRoutine && jobId) {
      setIsImportRunningInBackground(false);
      if (!isAddWorkoutVisible) {
        const creatorHandle = getCreatorDisplayLabel(
          latestImportedRoutine.sourceUrl ?? null,
          latestImportedRoutine.title,
        );
        const copy = buildWorkoutReadyNotificationCopy({
          title: latestImportedRoutine.title,
          creatorHandle,
        });
        void recordInboxNotificationRef.current(
          inboxItemFromWorkoutReady({
            title: copy.title,
            body: copy.body,
            jobId,
          }),
        );
        // OS alert comes from the server Expo push on job complete; inbox only here
        // so we don't double-notify with a local banner on top of the remote push.
      }
      return;
    }
    // Silent fail: clear background state and reset the import flow so the
    // user gets a fresh slate next time they open the modal. We could surface
    // a "your import didn't finish" notification here, but for v1 we keep
    // failures invisible to avoid notification fatigue.
    if (job?.status === "failed" && !isAddWorkoutVisible) {
      setIsImportRunningInBackground(false);
      setJobId(null);
      setLatestImportedRoutine(null);
      handledImportedWorkoutId.current = null;
      void clearPendingIngestJob();
    }
  }, [
    isAddWorkoutVisible,
    isImportRunningInBackground,
    job?.status,
    jobId,
    latestImportedRoutine,
  ]);

  const resetImportFlow = useCallback(() => {
    setIsExtractSubmitting(false);
    setJobId(null);
    setSubmitError(null);
    setLatestImportedRoutine(null);
    setIsImportRunningInBackground(false);
    handledImportedWorkoutId.current = null;
    void clearPendingIngestJob();
  }, []);

  const applyIncomingIngestUrl = useCallback(
    (sharedUrl: string) => {
      if (!accessToken) {
        setSharedIngestUrl(sharedUrl);
        setIsShareDrivenIngest(true);
        return;
      }
      setSharedIngestUrl(sharedUrl);
      setIsShareDrivenIngest(true);
      resetImportFlow();
      setIsAddWorkoutVisible(true);
    },
    [accessToken, resetImportFlow],
  );

  const cancelPendingAddWorkoutCleanup = useCallback(() => {
    if (pendingAddWorkoutCleanupRef.current) {
      clearTimeout(pendingAddWorkoutCleanupRef.current);
      pendingAddWorkoutCleanupRef.current = null;
    }
  }, []);

  // Clears state that feeds AddWorkoutModal's preview content after a short
  // delay so the modal can fade out cleanly without its body visibly snapping
  // back to the URL-import form mid-animation. Matches the iOS Modal fade-out
  // duration (~300ms) with a small buffer.
  const scheduleAddWorkoutCleanup = useCallback(() => {
    cancelPendingAddWorkoutCleanup();
    pendingAddWorkoutCleanupRef.current = setTimeout(() => {
      pendingAddWorkoutCleanupRef.current = null;
      resetImportFlow();
    }, 320);
  }, [cancelPendingAddWorkoutCleanup, resetImportFlow]);

  const handleCloseAddWorkout = useCallback(() => {
    cancelPendingAddWorkoutCleanup();
    setIsAddWorkoutVisible(false);
    setAddWorkoutSaveMode(false);
    setSharedIngestUrl(null);
    setIsShareDrivenIngest(false);
    resetImportFlow();
  }, [cancelPendingAddWorkoutCleanup, resetImportFlow]);

  const dismissHubQuickAccessSheets = useCallback(() => {
    setIsSavedLibraryVisible(false);
    setIsCustomProgramVisible(false);
    setHubSubpage(null);
  }, []);

  const handleOpenAddWorkout = useCallback(() => {
    cancelPendingAddWorkoutCleanup();
    if (pendingLogCardioOpenRef.current) {
      clearTimeout(pendingLogCardioOpenRef.current);
      pendingLogCardioOpenRef.current = null;
    }
    setIsLogCardioVisible(false);
    setAddWorkoutSaveMode(false);
    // Dismiss hub quick-access sheets first — RN stacks Modals in tree order,
    // and the library sheet is rendered after AddWorkoutModal.
    dismissHubQuickAccessSheets();
    setIsAddWorkoutVisible(true);
    setSharedIngestUrl(null);
    setIsShareDrivenIngest(false);
    resetImportFlow();
  }, [cancelPendingAddWorkoutCleanup, dismissHubQuickAccessSheets, resetImportFlow]);

  // Library entry point: opens the same create modal but in "save to library"
  // mode so adding a workout stores it for later instead of starting it live.
  const handleOpenAddWorkoutToLibrary = useCallback(() => {
    cancelPendingAddWorkoutCleanup();
    setAddWorkoutSaveMode(true);
    dismissHubQuickAccessSheets();
    setIsAddWorkoutVisible(true);
    setSharedIngestUrl(null);
    setIsShareDrivenIngest(false);
    resetImportFlow();
  }, [cancelPendingAddWorkoutCleanup, dismissHubQuickAccessSheets, resetImportFlow]);

  // Slow-import → "notify me" path. Closes the modal but keeps `jobId` /
  // `latestImportedRoutine` alive so `useIngestionJob` keeps polling. The
  // completion effect below fires the local notification when the job
  // finishes while the modal is closed. `remember` persists the auto-notify
  // preference so subsequent slow imports skip the inline opt-in card.
  const handleSendImportToBackground = useCallback(
    ({ remember }: { remember: boolean }) => {
      cancelPendingAddWorkoutCleanup();
      setIsImportRunningInBackground(true);
      setIsAddWorkoutVisible(false);
      setSharedIngestUrl(null);
      setIsShareDrivenIngest(false);
      if (remember) {
        setAutoNotifyImports(true);
        void setAutoNotifyImportsPreference(true);
      }
    },
    [cancelPendingAddWorkoutCleanup],
  );

  // Re-opens the AddWorkoutModal when the user taps the "Workout's ready"
  // notification (local or server push). Optionally restores `jobId` from payload.
  const inboxUnreadCount = useMemo(
    () => countUnreadInboxNotifications(inboxNotifications),
    [inboxNotifications],
  );

  const recordInboxNotification = useCallback(
    async (
      item: Omit<InboxNotification, "createdAt" | "readAt"> & {
        createdAt?: string;
        readAt?: string | null;
      },
    ) => {
      if (!currentUser?.id) {
        return;
      }
      const next = await upsertInboxNotification(currentUser.id, item);
      setInboxNotifications(next);
    },
    [currentUser?.id],
  );
  recordInboxNotificationRef.current = recordInboxNotification;

  const recordInboxFromPush = useCallback(
    async (content: Notifications.NotificationContent) => {
      const mapped = inboxItemFromPushPayload({
        title: content.title,
        body: content.body,
        data: (content.data ?? null) as Record<string, unknown> | null,
      });
      if (!mapped) {
        return;
      }
      await recordInboxNotification(mapped);
    },
    [recordInboxNotification],
  );

  const handleEngagementFromNotification = useCallback(
    (screen?: EngagementNotificationScreen | null) => {
      switch (screen) {
        case "import":
          setIsAddWorkoutVisible(true);
          return;
        case "library":
          setActiveTab("saved");
          setIsSavedLibraryVisible(true);
          return;
        case "coach":
          setActiveTab("coach");
          return;
        case "workouts":
        default:
          setActiveTab("saved");
          return;
      }
    },
    [],
  );

  const handleReopenImportFromNotification = useCallback(
    (jobIdFromNotification?: string | null) => {
      cancelPendingAddWorkoutCleanup();
      const trimmed = jobIdFromNotification?.trim();
      if (trimmed) {
        setJobId(trimmed);
      }
      setIsImportRunningInBackground(false);
      setIsAddWorkoutVisible(true);
    },
    [cancelPendingAddWorkoutCleanup],
  );

  const handleOpenNotifications = useCallback(() => {
    setIsNotificationsVisible(true);
  }, []);

  const openCoachingChatFromNotification = useCallback(
    (data: Record<string, unknown>) => {
      const parsed = parseCoachingChatNotificationData(data);
      if (!parsed) {
        return;
      }
      openCoachChatThread(parsed);
    },
    [openCoachChatThread],
  );

  const openMessageCoachFromHub = useCallback(() => {
    if (!hubMessageCoach) {
      return;
    }
    openCoachChatThread({
      coachId: hubMessageCoach.coachId,
      kind: "direct",
      coachName: hubMessageCoach.coachName,
    });
  }, [hubMessageCoach, openCoachChatThread]);

  const openPublicLives = useCallback(() => {
    setShowPublicLives(true);
    setCoachingHubImmersive(true);
  }, []);

  const closePublicLives = useCallback(() => {
    setShowPublicLives(false);
    setCoachingHubImmersive(false);
  }, []);

  useEffect(() => {
    if (!pendingPublicLive) return;
    openPublicLives();
    setPendingPublicLive(false);
  }, [openPublicLives, pendingPublicLive]);

  const openLiveFromNotification = useCallback((sessionId?: string | null) => {
    void loadAgoraNative();
    setActiveTab("saved");
    setPendingPublicLiveSessionId(sessionId?.trim() || null);
    setPendingPublicLive(true);
  }, []);

  const openPrivateCallFromNotification = useCallback((callId?: string | null) => {
    void loadAgoraNative();
    const id = callId?.trim() || null;
    if (id) setPendingPrivateCallId(id);
  }, []);

  // Friend-activity pushes (live / passed you) land on Community → Leaderboard.
  const openLeaderboardFromNotification = useCallback(() => {
    setHubSubpage(null);
    setActiveTab("feed");
    setCommunityInitialTab("leaderboard");
    setIsCommunityVisible(false);
  }, []);

  const openRecoveryFromNotification = useCallback(() => {
    setActiveTab("saved");
    setHubSubpage("recovery");
  }, []);

  const handleOpenNutritionFromHub = useCallback(() => {
    // Workouts hub Fuel always opens self-serve FitFo Pro nutrition — never
    // routes into the coaching Fuel tab (that's only from the Coaching bottom nav).
    if (hasProAccess) {
      setActiveTab("saved");
      setHubSubpage("nutrition");
      return;
    }
    openUpgradePrompt("nutrition");
  }, [hasProAccess, openUpgradePrompt]);

  const handleInboxNotificationAction = useCallback(
    (action: InboxNotificationAction) => {
      setIsNotificationsVisible(false);
      switch (action.type) {
        case "tab":
          if (action.tab === "profile") {
            setActiveTab("saved");
            setIsSettingsVisible(true);
            return;
          }
          setActiveTab(action.tab);
          return;
        case "saved_library":
          setActiveTab("saved");
          setIsSavedLibraryVisible(true);
          return;
        case "import":
          handleReopenImportFromNotification(action.jobId ?? null);
          return;
        case "add_workout":
          handleOpenAddWorkout();
          return;
        case "coaching":
          setActiveTab("coaching");
          return;
        case "coaching_chat": {
          const rawKind = action.chatKind === "community" ? "general" : action.chatKind;
          openCoachChatThread({
            coachId: action.coachId,
            kind: rawKind as CoachingChatKind,
          });
          return;
        }
        case "creator_workouts":
          setActiveTab("saved");
          setIsCreatorWorkoutsVisible(true);
          setSelectedCreator(null);
          return;
        case "community_post":
          // Direct setActiveTab (not handleSelectMainTab, which is declared
          // later in this component and isn't safe to reference from a
          // callback created up here) — matches the existing "tab"/"coaching"
          // cases just above.
          setPendingCommunityFocusPostId(action.postId);
          setActiveTab("feed");
          return;
        case "leaderboard":
          openLeaderboardFromNotification();
          return;
        case "recovery":
          openRecoveryFromNotification();
          return;
        case "settings":
          setIsSettingsVisible(true);
          return;
        case "none":
        default:
          return;
      }
    },
    [
      handleOpenAddWorkout,
      handleReopenImportFromNotification,
      openCoachChatThread,
      openLeaderboardFromNotification,
      openRecoveryFromNotification,
    ],
  );

  const handleOpenInboxNotification = useCallback(
    async (notification: InboxNotification) => {
      if (currentUser?.id && !notification.readAt) {
        const next = await markInboxNotificationRead(
          currentUser.id,
          notification.id,
        );
        setInboxNotifications(next);
      }
      handleInboxNotificationAction(notification.action);
    },
    [currentUser?.id, handleInboxNotificationAction],
  );

  const handleMarkAllInboxRead = useCallback(async () => {
    if (!currentUser?.id) {
      return;
    }
    const next = await markAllInboxNotificationsRead(currentUser.id);
    setInboxNotifications(next);
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser?.id) {
      setInboxNotifications([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      await ensureWelcomeInboxNotification(currentUser.id);
      if (cancelled) {
        return;
      }
      const rows = await readInboxNotifications(currentUser.id);
      if (!cancelled) {
        setInboxNotifications(rows);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  // Cold start: user opened the app by tapping an import-ready or trial
  // lifecycle push. Each `kind` routes to its own handler — the import case
  // pops the AddWorkoutModal, the 48h pre-charge case opens Manage Subscription.
  useEffect(() => {
    if (
      !isAuthReady ||
      !accessToken?.trim() ||
      !currentUser?.id ||
      handledImportLaunchNotificationRef.current
    ) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const last = await Notifications.getLastNotificationResponseAsync();
      if (cancelled || !last?.notification?.request?.content?.data) {
        return;
      }
      void recordInboxFromPush(last.notification.request.content);
      const raw = last.notification.request.content.data as Record<string, unknown>;
      if (
        raw?.kind === INGESTION_READY_NOTIFICATION_KIND &&
        typeof raw.jobId === "string" &&
        raw.jobId.trim()
      ) {
        handledImportLaunchNotificationRef.current = true;
        handleReopenImportFromNotification(raw.jobId.trim());
        return;
      }
      if (raw?.kind === TRIAL_PRE_CHARGE_NOTIFICATION_KIND) {
        handledImportLaunchNotificationRef.current = true;
        void revenueCat.openCustomerCenter();
        return;
      }
      if (
        raw?.kind === V2_LAUNCH_WINBACK_NOTIFICATION_KIND ||
        raw?.kind === V2_LAUNCH_BROADCAST_NOTIFICATION_KIND
      ) {
        handledImportLaunchNotificationRef.current = true;
        setHasSeenTrialExplainer(false);
        return;
      }
      if (
        raw?.kind === COACHING_FIRST_STREAM_NOTIFICATION_KIND ||
        raw?.kind === COACHING_ONE_WEEK_NOTIFICATION_KIND
      ) {
        handledImportLaunchNotificationRef.current = true;
        handleCoachingStreamOfferFromNotification(raw);
        return;
      }
      if (raw?.kind === ENGAGEMENT_NOTIFICATION_KIND) {
        handledImportLaunchNotificationRef.current = true;
        const screen =
          typeof raw.screen === "string"
            ? (raw.screen as EngagementNotificationScreen)
            : null;
        handleEngagementFromNotification(screen);
        return;
      }
      if (
        raw?.kind === COACHING_PLANS_WELCOME_NOTIFICATION_KIND ||
        raw?.kind === COACHING_NEXT_TASK_NOTIFICATION_KIND
      ) {
        handledImportLaunchNotificationRef.current = true;
        setActiveTab("coaching");
        return;
      }
      if (raw?.kind === COACHING_CHAT_NOTIFICATION_KIND) {
        handledImportLaunchNotificationRef.current = true;
        openCoachingChatFromNotification(raw);
        return;
      }
      if (raw?.kind === COACHING_LIVE_NOTIFICATION_KIND) {
        handledImportLaunchNotificationRef.current = true;
        const sessionId =
          typeof raw.sessionId === "string" ? raw.sessionId.trim() : null;
        openLiveFromNotification(sessionId);
        return;
      }
      if (raw?.kind === PRIVATE_CALL_NOTIFICATION_KIND) {
        handledImportLaunchNotificationRef.current = true;
        const callId =
          typeof raw.callId === "string"
            ? raw.callId.trim()
            : typeof raw.call_id === "string"
              ? raw.call_id.trim()
              : null;
        openPrivateCallFromNotification(callId);
        return;
      }
      if (
        raw?.kind === FRIEND_LIVE_NOTIFICATION_KIND ||
        raw?.kind === FRIEND_PASSED_NOTIFICATION_KIND
      ) {
        handledImportLaunchNotificationRef.current = true;
        openLeaderboardFromNotification();
        return;
      }
      if (raw?.kind === POST_WORKOUT_RECOVERY_NOTIFICATION_KIND) {
        handledImportLaunchNotificationRef.current = true;
        openRecoveryFromNotification();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    isAuthReady,
    accessToken,
    currentUser?.id,
    handleReopenImportFromNotification,
    handleEngagementFromNotification,
    handleCoachingStreamOfferFromNotification,
    openCoachingChatFromNotification,
    openLiveFromNotification,
    openPrivateCallFromNotification,
    openLeaderboardFromNotification,
    openRecoveryFromNotification,
    recordInboxFromPush,
    revenueCat,
  ]);
  useEffect(() => {
    let isMounted = true;
    void getAutoNotifyImportsPreference().then((value) => {
      if (isMounted) {
        setAutoNotifyImports(value);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  // Foreground tap routing. Import-ready → AddWorkoutModal preview card.
  // Trial 48h pre-charge → RC Customer Center (Apple subscription page on
  // fallback). Scheduled-workout reminders fall through to the no-op default.
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        void recordInboxFromPush(response.notification.request.content);
        const data = response.notification.request.content.data as
          | { kind?: string; jobId?: string }
          | undefined;
        if (data?.kind === INGESTION_READY_NOTIFICATION_KIND) {
          const jid = typeof data.jobId === "string" ? data.jobId : null;
          handleReopenImportFromNotification(jid);
          return;
        }
        if (data?.kind === TRIAL_PRE_CHARGE_NOTIFICATION_KIND) {
          void revenueCat.openCustomerCenter();
          return;
        }
        if (
          data?.kind === V2_LAUNCH_WINBACK_NOTIFICATION_KIND ||
          data?.kind === V2_LAUNCH_BROADCAST_NOTIFICATION_KIND
        ) {
          setHasSeenTrialExplainer(false);
          return;
        }
        if (
          data?.kind === COACHING_FIRST_STREAM_NOTIFICATION_KIND ||
          data?.kind === COACHING_ONE_WEEK_NOTIFICATION_KIND
        ) {
          handleCoachingStreamOfferFromNotification(
            data as Record<string, unknown>,
          );
          return;
        }
        if (data?.kind === ENGAGEMENT_NOTIFICATION_KIND) {
          const screen =
            typeof (data as { screen?: string }).screen === "string"
              ? ((data as { screen?: string }).screen as EngagementNotificationScreen)
              : null;
          handleEngagementFromNotification(screen);
          return;
        }
        if (
          data?.kind === COACHING_PLANS_WELCOME_NOTIFICATION_KIND ||
          data?.kind === COACHING_NEXT_TASK_NOTIFICATION_KIND
        ) {
          setActiveTab("coaching");
          return;
        }
        if (data?.kind === COACHING_LIVE_NOTIFICATION_KIND) {
          const sessionId =
            typeof (data as { sessionId?: string }).sessionId === "string"
              ? (data as { sessionId?: string }).sessionId?.trim()
              : null;
          openLiveFromNotification(sessionId);
          return;
        }
        if (data?.kind === PRIVATE_CALL_NOTIFICATION_KIND) {
          const callIdRaw = data as { callId?: string; call_id?: string };
          const callId =
            typeof callIdRaw.callId === "string"
              ? callIdRaw.callId.trim()
              : typeof callIdRaw.call_id === "string"
                ? callIdRaw.call_id.trim()
                : null;
          openPrivateCallFromNotification(callId);
          return;
        }
        if (data?.kind === COACHING_CHAT_NOTIFICATION_KIND) {
          openCoachingChatFromNotification(data as Record<string, unknown>);
          return;
        }
        if (
          data?.kind === FRIEND_LIVE_NOTIFICATION_KIND ||
          data?.kind === FRIEND_PASSED_NOTIFICATION_KIND
        ) {
          openLeaderboardFromNotification();
          return;
        }
        if (data?.kind === POST_WORKOUT_RECOVERY_NOTIFICATION_KIND) {
          openRecoveryFromNotification();
          return;
        }
        if (data?.kind === WORKOUT_PAUSED_NOTIFICATION_KIND) {
          if (activeSessionRef.current) {
            setIsActiveWorkoutVisible(true);
          }
        }
      },
    );
    return () => subscription.remove();
  }, [
    handleReopenImportFromNotification,
    handleEngagementFromNotification,
    handleCoachingStreamOfferFromNotification,
    openCoachingChatFromNotification,
    openLiveFromNotification,
    openPrivateCallFromNotification,
    openLeaderboardFromNotification,
    openRecoveryFromNotification,
    recordInboxFromPush,
    revenueCat,
  ]);

  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener(
      (notification) => {
        const data = notification.request.content.data as Record<string, unknown> | undefined;
        void (async () => {
          if (data?.kind === COACHING_CHAT_NOTIFICATION_KIND && currentUser?.id) {
            const parsed = parseCoachingChatNotificationData(data);
            if (parsed) {
              const muted = await isCoachingChatMuted(
                currentUser.id,
                parsed.coachId,
                parsed.kind,
              );
              if (muted) {
                await markCoachingChatSeenFromPush(currentUser.id, data);
                return;
              }
            }
            await markCoachingChatSeenFromPush(currentUser.id, data);
          }
          await recordInboxFromPush(notification.request.content);
        })();
      },
    );
    return () => subscription.remove();
  }, [currentUser?.id, recordInboxFromPush]);

  useEffect(() => {
    if (!isAuthReady || !accessToken?.trim() || !currentUser?.id) {
      return;
    }
    void syncCoachingChatMutesFromServer({
      accessToken,
      userId: currentUser.id,
    });

    const run = () => {
      void syncCoachingChatNotifications({
        accessToken,
        userId: currentUser.id,
        appIsActive: AppState.currentState === "active",
      });
      void getUnreadCoachDirectDm({
        accessToken,
        userId: currentUser.id,
      }).then((unread) => {
        setUnreadCoachDm(unread);
      });
    };

    run();
    const interval = setInterval(run, 30_000);
    const appStateSub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void syncCoachingChatMutesFromServer({
          accessToken,
          userId: currentUser.id,
        });
        run();
      }
    });
    return () => {
      clearInterval(interval);
      appStateSub.remove();
    };
  }, [isAuthReady, accessToken, currentUser?.id]);

  useEffect(
    () => () => {
      cancelPendingAddWorkoutCleanup();
    },
    [cancelPendingAddWorkoutCleanup],
  );

  const loadSavedWorkouts = useCallback(async (token: string) => {
    setSavedWorkoutsLoading(true);
    setSavedWorkoutsError(null);

    try {
      // Saved workouts come from the signed-in account so the backend stays the source of truth.
      const rows = await listSavedWorkouts(token);
      setSavedWorkouts(rows.map(createSavedRoutinePreviewFromRecord));
    } catch (error) {
      setSavedWorkoutsError(
        error instanceof Error ? error.message : "Unable to load saved workouts.",
      );
    } finally {
      setSavedWorkoutsLoading(false);
    }
  }, []);

  const loadScheduledWorkouts = useCallback(async (token: string) => {
    if (scheduledWorkoutsRef.current.length === 0) {
      setScheduledWorkoutsLoading(true);
    }
    setScheduledWorkoutsError(null);

    try {
      const rows = await listScheduledWorkouts(token);
      setScheduledWorkouts(rows);
      // Clear any local notifications whose schedule rows were removed elsewhere.
      void reconcileScheduledNotifications(
        rows.filter((row) => row.status === "scheduled").map((row) => row.id),
      );
      void syncGymScheduleNudgeIfNeeded(rows);
    } catch (error) {
      setScheduledWorkoutsError(
        error instanceof Error
          ? error.message
          : "Unable to load scheduled workouts.",
      );
    } finally {
      setScheduledWorkoutsLoading(false);
    }
  }, []);

  const loadCompletedWorkouts = useCallback(async (token: string) => {
    setCompletedWorkoutsLoading(true);
    setCompletedWorkoutsError(null);

    try {
      // Completed workout history is account-backed and should survive logout/login and device switches.
      const rows = await listCompletedWorkouts(token);
      setCompletedWorkouts(dedupeCompletedWorkouts(rows));
      setCompletedWorkoutsLoaded(true);
    } catch (error) {
      setCompletedWorkoutsError(
        error instanceof Error ? error.message : "Unable to load workout history.",
      );
    } finally {
      setCompletedWorkoutsLoading(false);
    }
  }, []);

  const loadCoachingMe = useCallback(async (token: string) => {
    const userId = coachingCacheUserIdRef.current;

    if (!coachingMeRef.current && userId) {
      const cached = await readCachedCoachingMe(userId);
      if (cached) {
        coachingMeRef.current = cached;
        setCoachingMe(cached);
      }
    }

    if (!coachingMeRef.current) {
      setCoachingLoading(true);
    }
    setCoachingError(null);
    try {
      const me = await fetchCoachingClientMe(token);
      setCoachingMe(me);
      if (userId) {
        await writeCachedCoachingMe(userId, me);
      }
      // Client-side accountability loop: keep a "log your workout" reminder
      // while linked (cancels when not). Skips today if they already trained.
      void syncCoachingLogReminder({
        linked: Boolean(me?.linked),
        coachName: me?.coach?.name ?? me?.coach?.brand_name ?? null,
        trainedToday: hasCompletedWorkoutOnLocalDay([
          ...completedWorkoutsRef.current,
          ...(me?.recent_sessions ?? []),
        ]),
      });
    } catch (error) {
      setCoachingError(
        error instanceof Error ? error.message : "Unable to load coaching.",
      );
    } finally {
      setCoachingLoading(false);
      setCoachingMeHydrated(true);
    }
  }, []);

  const refreshCoachingMe = useCallback(() => {
    if (accessToken) {
      void loadCoachingMe(accessToken);
    }
  }, [accessToken, loadCoachingMe]);

  // History can load after coaching/me — re-sync so a logged workout today
  // cancels the evening "Don't break the chain" nudge.
  useEffect(() => {
    if (!coachingMe?.linked) return;
    void syncCoachingLogReminder({
      linked: true,
      coachName: coachingMe.coach?.name ?? coachingMe.coach?.brand_name ?? null,
      trainedToday: hasCompletedWorkoutOnLocalDay([
        ...completedWorkouts,
        ...(coachingMe.recent_sessions ?? []),
      ]),
    });
  }, [
    coachingMe?.linked,
    coachingMe?.coach?.name,
    coachingMe?.coach?.brand_name,
    coachingMe?.recent_sessions,
    completedWorkouts,
  ]);

  // After redeem, hold the Pro unlock celebration until we know whether
  // mandatory intake will cover the screen — stacking both modals leaves a
  // black blank on iOS (Jacob & Nuno join). Also wait out the post-intake
  // review prompt for the same reason.
  useEffect(() => {
    if (!pendingCoachProUnlock) return;
    if (!coachingMeHydrated) return;
    if (intakeReviewPromptVisible) return;
    if (lowTierCommunityIntakeGateActive) return;
    if (pendingOnboardingReview) return;
    if (!coachingMe?.linked && !coachingMe?.client?.intake_completed_at) return;
    if (coachingHubLoading || coachingHubPayload === null) return;
    if (
      hasCoachingPlanEntitlement(coachingHubPayload) &&
      coachingMe?.client?.id &&
      !coachingMe.client.intake_completed_at
    ) {
      return;
    }
    setCoachProUnlock(pendingCoachProUnlock);
    setPendingCoachProUnlock(null);
  }, [
    coachingMeHydrated,
    coachingMe?.linked,
    coachingMe?.client?.id,
    coachingMe?.client?.intake_completed_at,
    coachingHubLoading,
    coachingHubPayload,
    intakeReviewPromptVisible,
    lowTierCommunityIntakeGateActive,
    pendingOnboardingReview,
    pendingCoachProUnlock,
  ]);

  const handleCompleteCoachingWorkout = useCallback(
    async (args: { week: number; day: number; name: string }) => {
      if (!accessToken) {
        return;
      }
      await completeCoachingWorkout(accessToken, args);
      void loadCoachingMe(accessToken);
    },
    [accessToken, loadCoachingMe],
  );

  // Heal: FitFo completed_workouts can land without a coaching_workout_sessions
  // row (library start, failed write, stale alreadyDone skip). Reconcile recent
  // matching titles so Training plan / Up next stay in sync — not just today
  // (users often notice yesterday’s Upper/Lower B still showing incomplete).
  // Attribute each history title to the program week that contained its
  // completed_at (via start_date), not always current_week — otherwise week-1
  // Upper/Lower B can paint week-2 B done after rollover.
  const coachingSessionHealAttemptedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!accessToken || !coachingMe?.linked || !coachingMe.program) return;
    const now = Date.now();
    const healWindowMs = 7 * 24 * 60 * 60 * 1000;
    const program = coachingMe.program;
    const week = coachingMe.current_week ?? 1;
    const sessions = coachingMe.recent_sessions ?? [];

    for (const workout of completedWorkouts) {
      if (!workout.completed_at || !workout.title?.trim()) continue;
      const completedAtMs = new Date(workout.completed_at).getTime();
      if (
        !Number.isFinite(completedAtMs) ||
        now - completedAtMs > healWindowMs ||
        completedAtMs > now + 60_000
      ) {
        continue;
      }
      const matched = findCoachingPlanDayByCompletedWorkout(
        program,
        workout.title,
        workout.completed_at,
        week,
      );
      if (!matched) continue;
      const key = sessionKeyForCoachingWorkout(matched.week, matched.day);
      if (coachingSessionAlreadyCoversPlanDay(sessions, matched)) continue;
      if (coachingSessionHealAttemptedRef.current.has(key)) continue;
      coachingSessionHealAttemptedRef.current.add(key);

      const notesPayload = JSON.stringify({
        week: matched.week,
        day: matched.day,
        name: matched.name,
        program_id: matched.program_id,
      });
      setCoachingMe((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          recent_sessions: [
            {
              id: `heal-${key}`,
              day: matched.day,
              completed_at: workout.completed_at,
              notes: notesPayload,
            },
            ...(prev.recent_sessions ?? []),
          ],
        };
      });
      void completeCoachingWorkout(accessToken, {
        week: matched.week,
        day: matched.day,
        name: matched.name,
        program_id: matched.program_id,
      })
        .then(() => loadCoachingMe(accessToken))
        .catch(() => {
          coachingSessionHealAttemptedRef.current.delete(key);
          void loadCoachingMe(accessToken);
        });
    }
  }, [
    accessToken,
    coachingMe?.linked,
    coachingMe?.program,
    coachingMe?.current_week,
    coachingMe?.recent_sessions,
    completedWorkouts,
    loadCoachingMe,
  ]);

  const handleScheduleCoachingProgramWeek = useCallback(
    async (assignments: { day: number; weekday: number }[]) => {
      if (!accessToken) return;
      const week = coachingMe?.current_week ?? 1;
      await scheduleCoachingProgramWeek(accessToken, week, assignments);
      await loadScheduledWorkouts(accessToken);
      void loadCoachingMe(accessToken);
    },
    [accessToken, coachingMe?.current_week, loadCoachingMe, loadScheduledWorkouts],
  );

  const coachingWeekScheduleAssignments = useMemo(() => {
    const week = coachingMe?.current_week ?? 1;
    return coachingAssignmentsFromScheduled(upcomingScheduledRows, week);
  }, [upcomingScheduledRows, coachingMe?.current_week]);

  const handleStartCoachingWorkout = useCallback(
    (args: {
      workout: import("./src/types").CoachingProgramWorkout;
      weekNumber: number;
      program: import("./src/types").CoachingProgram;
      clientId: string;
    }) => {
      const plan = coachingWorkoutToPlan(args.workout, {
        programName: args.program.name,
        weekNumber: args.weekNumber,
      });
      // Keep the fallback identical to HubPlanScreen's `workout.day ?? di + 1`
      // so the recorded session key matches the plan card even when a program
      // omits an explicit `day`.
      const weekWorkouts = args.program.weeks?.[args.weekNumber - 1]?.workouts ?? [];
      const workoutIndex = weekWorkouts.indexOf(args.workout);
      const day = args.workout.day ?? (workoutIndex >= 0 ? workoutIndex + 1 : 1);
      workoutAnalyticsSourceRef.current = "coaching_program";
      activeSessionFirstSetLoggedRef.current = false;
      coachingSessionContextRef.current = {
        programId: args.program.id,
        week: args.weekNumber,
        day,
        clientId: args.clientId,
        name: args.workout.name?.trim() || plan.title || "Workout",
      };
      setActiveSession({
        ...createActiveSessionFromPlan(plan, { title: plan.title ?? args.workout.name }),
        coachingContext: {
          programId: args.program.id,
          week: args.weekNumber,
          day,
          clientId: args.clientId,
        },
      });
      setIsActiveWorkoutVisible(true);
      setSelectedCompletedWorkout(null);
      setWorkoutCelebration(null);
      setWorkoutPreviewRoutine(null);
    },
    [],
  );

  const handleStartCommunityProgramWorkout = useCallback(
    (next: CommunityNextWorkoutResponse) => {
      const plan = communityWorkoutToPlan(next);
      const communityWeightUnit = weightUnitForSystem(unitSystem);
      const session = createActiveSessionFromPlan(plan, {
        title: plan.title ?? next.workout.day_name,
        description: plan.notes ?? undefined,
      });
      const assignments = next.workout.exercises.filter(
        (exercise) => !exercise.disabled,
      );
      const exerciseAssignments: NonNullable<
        ActiveSessionPreview["communityProgrammingContext"]
      >["exerciseAssignments"] = [];
      const exercises = session.exercises.map((exercise, index) => {
        const assignment = assignments[index];
        if (!assignment) return exercise;
        const sessionExerciseId = assignment.id;
        exerciseAssignments.push({
          assignmentId: assignment.id,
          sessionExerciseId,
          prescribedWeight: assignment.prescribed_weight,
        });
        return {
          ...exercise,
          id: sessionExerciseId,
          sets: exercise.sets.map((set) => ({
            ...set,
            loggedWeight:
              assignment.prescribed_weight != null
                ? String(
                    communityWeightUnit === "kg"
                      ? Math.round(
                          (assignment.prescribed_weight / 2.20462) * 10,
                        ) / 10
                      : assignment.prescribed_weight,
                  )
                : set.loggedWeight,
            weightUnit: communityWeightUnit,
          })),
        };
      });

      workoutAnalyticsSourceRef.current = "coaching_program";
      activeSessionFirstSetLoggedRef.current = false;
      coachingSessionContextRef.current = null;
      setActiveSession({
        ...session,
        exercises,
        communityProgrammingContext: {
          programId: next.program_id,
          workoutId: next.workout_id,
          dayIndex: next.workout.day_index,
          exerciseAssignments,
        },
      });
      setIsActiveWorkoutVisible(true);
      setSelectedCompletedWorkout(null);
      setWorkoutCelebration(null);
      setWorkoutPreviewRoutine(null);
    },
    [unitSystem],
  );

  const handlePreviewCoachingWorkout = useCallback(
    (args: {
      workout: import("./src/types").CoachingProgramWorkout;
      weekNumber: number;
      program: import("./src/types").CoachingProgram;
      lockedUntil?: string | null;
    }) => {
      const coachName =
        coachingMeRef.current?.coach?.brand_name ||
        coachingMeRef.current?.coach?.name ||
        null;
      const routine = {
        ...coachingWorkoutToRoutine(args.workout, {
          program: args.program,
          weekNumber: args.weekNumber,
          coachName,
        }),
        startLockedUntil: args.lockedUntil ?? null,
      };
      workoutAnalyticsSourceRef.current = "coaching_program";
      setSelectedCompletedWorkout(null);
      setWorkoutCelebration(null);
      setWorkoutPreviewReplayRecord(null);
      setWorkoutPreviewRoutine(routine);
    },
    [],
  );

  const handleSubmitCoachingIntake = useCallback(
    async (submission: CoachingIntakeSubmission) => {
      if (!accessToken) {
        throw new Error("Please sign in again to send your coaching brief.");
      }
      // Do not refresh coaching/me here — the blocking intake gate stays up until
      // the Done screen dismisses (see handleCoachingIntakeUiFinished).
      await submitCoachingIntake(accessToken, submission);
    },
    [accessToken],
  );

  /** After intake Done: optional review first, then reload (Pro unlock waits on review). */
  const handleCoachingIntakeUiFinished = useCallback(async () => {
    if (!accessToken) {
      return;
    }
    const profileId = currentUser?.id;
    if (profileId && !(await isIntakeReviewCompleted(profileId))) {
      // Set before refreshing me so the Pro-unlock effect doesn't race a second modal.
      setIntakeReviewPromptVisible(true);
    }
    await loadCoachingMe(accessToken);
    await refetchCoachingHubAsync();
  }, [accessToken, currentUser?.id, loadCoachingMe, refetchCoachingHubAsync]);

  const handleDismissIntakeReview = useCallback(() => {
    setIntakeReviewPromptVisible(false);
    if (currentUser?.id) {
      void markIntakeReviewCompleted(currentUser.id);
    }
  }, [currentUser?.id]);

  // Joining a coach's community grants Fitfo Pro for the life of the
  // entitlement (server-computed). Refresh the profile so `fitfo_pro_bypass`
  // flips on right away and the app unlocks Pro without waiting for relaunch.
  const refreshProfileAfterClaim = useCallback(async () => {
    if (!accessToken) {
      return;
    }
    try {
      const response = await getCurrentUser(accessToken);
      setCurrentUser((previous) => {
        const merged = mergeProfilePreservingIdentity(
          previous,
          response.profile,
        );
        void storeAuthSession(accessToken, merged);
        return merged;
      });
    } catch {
      // Non-fatal: the grant still applies on the next profile refresh.
    }
  }, [accessToken]);

  const handleProfileEmailSaved = useCallback((email: string) => {
    setCurrentUser((profile) => {
      if (!profile) {
        return profile;
      }
      const next = { ...profile, email };
      if (accessToken) {
        void storeAuthSession(accessToken, next);
      }
      return next;
    });
  }, [accessToken]);

  // Single source of truth for redeeming a code: a coach claim code links to a
  // specific coach; a 2:1 launch access code (JN-XXXXXX from the launch receipt)
  // is redeemed separately. We try the coach claim first, then fall back to the
  // launch redeem, so both kinds of code work from one field/modal. Throws on
  // failure so callers can surface the error.
  const redeemCodeWithFallback = useCallback(
    async (
      code: string,
      tokenOverride?: string,
    ): Promise<{ coachName: string | null }> => {
      // A fresh signup hasn't propagated `accessToken` into state yet, so the
      // code-signup path passes the token explicitly.
      const token = tokenOverride ?? accessToken;
      if (!token) {
        throw new Error("You need to be signed in to redeem a code.");
      }
      try {
        const result = await claimCoaching(token, code);
        return {
          coachName: result?.coach?.brand_name || result?.coach?.name || null,
        };
      } catch (claimError) {
        if (!(claimError instanceof ApiError && claimError.status === 404)) {
          throw claimError;
        }
        const launch = await redeemLaunchCommunityCode(token, code);
        return {
          coachName:
            launch?.coach?.brand_name ||
            launch?.coach?.name ||
            launch?.community_name ||
            null,
        };
      }
    },
    [accessToken],
  );

  const handleClaimCoachingCode = useCallback(
    async (code: string) => {
      if (!accessToken) {
        return;
      }
      const { coachName } = await redeemCodeWithFallback(code);
      unlockAppAfterCoachingRedeem(currentUser?.id);
      await loadCoachingMe(accessToken);
      await refetchCoachingHubAsync();
      void refreshProfileAfterClaim();
      setCoachingSection("today");
      setActiveTab("coaching");
      setLowTierCommunityProgramReady(false);
      setPendingCoachProUnlock({ coachName });
    },
    [
      accessToken,
      currentUser?.id,
      redeemCodeWithFallback,
      loadCoachingMe,
      refetchCoachingHubAsync,
      refreshProfileAfterClaim,
      unlockAppAfterCoachingRedeem,
    ],
  );

  const redeemPendingClaimInFlightRef = useRef(false);

  const redeemPendingClaimCode = useCallback(async () => {
    if (!accessToken || redeemPendingClaimInFlightRef.current) {
      return;
    }
    const code = await readPendingClaimCode();
    if (!code) {
      return;
    }
    redeemPendingClaimInFlightRef.current = true;
    // Hold the loading screen so a paid member never flashes the paywall while
    // their pending code redeems on first launch after signup.
    setIsRedeemingCoachingCode(true);
    try {
      const pendingUsername = await readPendingClaimUsername();
      if (
        pendingUsername &&
        currentUser?.username?.trim().toLowerCase() !== pendingUsername
      ) {
        try {
          const usernameResponse = await saveUsername(accessToken, {
            username: pendingUsername,
          });
          setCurrentUser(usernameResponse.profile);
          await storeAuthSession(accessToken, usernameResponse.profile);
          setUsernameError(null);
        } catch (error) {
          setUsernameError(
            error instanceof Error
              ? error.message
              : "That username could not be claimed. Pick another one to continue.",
          );
        }
      }
      const { coachName } = await redeemCodeWithFallback(code);
      unlockAppAfterCoachingRedeem(currentUser?.id);
      trackCommunityJoined({
        user_id: currentUser?.id ?? null,
        source: "deep_link_redeem",
        coach_name: coachName,
      });
      if (currentUser?.id) {
        trackFirstCreatorSelected(currentUser.id, {
          handle: coachName,
          source: "deep_link_redeem",
        });
        trackProgramJoined({
          user_id: currentUser.id,
          source: "deep_link_redeem",
          coach_name: coachName,
        });
        await clearCommunityJoinPending(currentUser.id);
      }
      await clearPendingClaimCode();
      await loadCoachingMe(accessToken);
      await refetchCoachingHubAsync();
      await refreshProfileAfterClaim();
      setPendingCommunityJoin(false);
      setIsCoachingConnectionVisible(false);
      setIsCoachingDiscoveryVisible(false);
      setCoachingSection("today");
      setActiveTab("coaching");
      setLowTierCommunityProgramReady(false);
      setPendingCoachProUnlock({ coachName });
    } catch (error) {
      const permanentFailure =
        error instanceof ApiError && (error.status === 404 || error.status === 409);
      if (permanentFailure) {
        await clearPendingClaimCode();
      }
      console.warn("pending claim redeem failed", error);
    } finally {
      redeemPendingClaimInFlightRef.current = false;
      setIsRedeemingCoachingCode(false);
    }
  }, [
    accessToken,
    currentUser?.id,
    currentUser?.username,
    redeemCodeWithFallback,
    loadCoachingMe,
    refetchCoachingHubAsync,
    refreshProfileAfterClaim,
    unlockAppAfterCoachingRedeem,
  ]);

  // Onboarding "Join your community" step: redeem the access code the coach DM'd
  // the user, link them to the community, then drop into the app.
  const handleClaimCommunityCode = useCallback(
    async (code: string) => {
      if (!accessToken || isClaimingCommunity) {
        return;
      }
      setIsClaimingCommunity(true);
      setCommunityJoinError(null);
      try {
        const { coachName } = await redeemCodeWithFallback(code);
        unlockAppAfterCoachingRedeem(currentUser?.id);
        trackCommunityJoined({
          user_id: currentUser?.id ?? null,
          source: "onboarding",
          coach_name: coachName,
        });
        if (currentUser?.id) {
          trackFirstCreatorSelected(currentUser.id, {
            handle: coachName,
            source: "onboarding_community",
          });
        }
        trackProgramJoined({
          user_id: currentUser?.id ?? null,
          source: "onboarding",
          coach_name: coachName,
        });
        await loadCoachingMe(accessToken);
        await refetchCoachingHubAsync();
        await refreshProfileAfterClaim();
        if (currentUser?.id) {
          void clearCommunityJoinPending(currentUser.id);
        }
        setPendingCommunityJoin(false);
        setIsCoachingConnectionVisible(false);
        setIsCoachingDiscoveryVisible(false);
        setCoachingSection("today");
        setActiveTab("coaching");
        setLowTierCommunityProgramReady(false);
        setPendingCoachProUnlock({ coachName });
        if (
          currentUser?.id &&
          !(await isOnboardingReviewCompleted(currentUser.id))
        ) {
          setPendingOnboardingReview(true);
        }
      } catch (error) {
        setCommunityJoinError(
          error instanceof Error
            ? error.message
            : "Couldn't join with that code. Try again.",
        );
      } finally {
        setIsClaimingCommunity(false);
      }
    },
    [
      accessToken,
      redeemCodeWithFallback,
      currentUser?.id,
      isClaimingCommunity,
      loadCoachingMe,
      refreshProfileAfterClaim,
      refetchCoachingHubAsync,
      unlockAppAfterCoachingRedeem,
    ],
  );

  const handleSkipCommunityJoin = useCallback(() => {
    setCommunityJoinError(null);
    setPendingCommunityJoin(false);
    if (currentUser?.id) {
      void markCommunityJoinSkipped(currentUser.id);
      void (async () => {
        if (!(await isOnboardingReviewCompleted(currentUser.id))) {
          setPendingOnboardingReview(true);
        }
      })();
    }
  }, [currentUser?.id]);

  const handleBackFromCommunityJoin = useCallback(() => {
    setCommunityJoinError(null);
    setIsClaimingCommunity(false);
    setIsFirstWorkoutPromptVisible(false);
    setPendingCommunityJoin(false);
    setPendingProfilePhotoOnboarding(true);
  }, []);

  const handleCompleteOnboardingReview = useCallback(() => {
    if (currentUser?.id) {
      void markOnboardingReviewCompleted(currentUser.id);
    }
    setPendingOnboardingReview(false);
  }, [currentUser?.id]);

  const maybeShowDeferredCommunityJoin = useCallback(async () => {
    if (!accessToken || !currentUser?.id) {
      return;
    }
    if (await isCommunityJoinSkipped(currentUser.id)) {
      return;
    }
    if (!(await isCommunityJoinPending(currentUser.id))) {
      return;
    }
    try {
      const me = await fetchCoachingClientMe(accessToken);
      if (me.linked) {
        await clearCommunityJoinPending(currentUser.id);
        return;
      }
    } catch {
      // Fall through to the access-code screen.
    }
    setPendingCommunityJoin(true);
  }, [accessToken, currentUser?.id]);

  const loadLatestLiftSnapshots = useCallback(async (token: string) => {
    try {
      const rows = await fetchLiftLatestSnapshot(token);
      setLatestLiftSnapshots(rows);
    } catch {
      setLatestLiftSnapshots([]);
    }
  }, []);

  const handleDeleteCompletedWorkoutRecord = useCallback(
    async (record: CompletedWorkoutRecord) => {
      if (!accessToken) {
        throw new Error("You need to be signed in to delete workouts.");
      }
      setDeletingCompletedWorkoutId(record.id);
      try {
        await deleteCompletedWorkout(accessToken, record.id);
        setCompletedWorkouts((curr) =>
          curr.filter((row) => row.id !== record.id),
        );
        setSelectedCompletedWorkout((curr) =>
          curr?.id === record.id ? null : curr,
        );
        setWorkoutHistoryDetail((curr) =>
          curr?.id === record.id ? null : curr,
        );
        setWorkoutHistoryEditing(false);
        setCompletedWorkoutsError(null);
        await loadLatestLiftSnapshots(accessToken);
      } finally {
        setDeletingCompletedWorkoutId(null);
      }
    },
    [accessToken, loadLatestLiftSnapshots],
  );

  const handleUpdateCompletedWorkoutRecord = useCallback(
    async (recordId: string, patch: CompletedWorkoutUpdateRequest) => {
      if (!accessToken) {
        throw new Error("You need to be signed in to update workouts.");
      }
      setUpdatingCompletedWorkoutId(recordId);
      try {
        const updated = await updateCompletedWorkout(accessToken, recordId, patch);
        setCompletedWorkouts((curr) =>
          dedupeCompletedWorkouts(
            curr.map((row) => (row.id === recordId ? updated : row)),
          ),
        );
        setSelectedCompletedWorkout((curr) =>
          curr?.id === recordId ? updated : curr,
        );
        setWorkoutHistoryDetail((curr) =>
          curr?.id === recordId ? updated : curr,
        );
        setCompletedWorkoutsError(null);
        await loadLatestLiftSnapshots(accessToken);
      } finally {
        setUpdatingCompletedWorkoutId(null);
      }
    },
    [accessToken, loadLatestLiftSnapshots],
  );

  const loadBodyWeightEntries = useCallback(async (token: string) => {
    setBodyWeightEntriesLoading(true);
    setBodyWeightEntriesError(null);

    try {
      const rows = await listBodyWeightEntries(token);
      setBodyWeightEntries(rows);
    } catch (error) {
      setBodyWeightEntriesError(
        error instanceof Error ? error.message : "Unable to load body weight history.",
      );
    } finally {
      setBodyWeightEntriesLoading(false);
    }
  }, []);

  const loadBodyProgressData = useCallback(async (token: string) => {
    setBodyProgressLoading(true);
    setBodyProgressError(null);

    try {
      const [waistRows, goalRows] = await Promise.all([
        listBodyWaistEntries(token),
        listBodyProgressGoals(token),
      ]);
      setBodyWaistEntries(waistRows);
      setBodyProgressGoals(goalRows);
    } catch (error) {
      setBodyProgressError(
        error instanceof Error ? error.message : "Unable to load body progress.",
      );
    } finally {
      setBodyProgressLoading(false);
    }
  }, []);

  const applyAuthLandingOnboarding = useCallback(
    async (profile: UserProfile, token: string) => {
      if (!authLandingOnboardingPayload) {
        return profile;
      }

      const isInitialOnboarding = !profile.onboarding;
      const response = await saveOnboarding(token, authLandingOnboardingPayload);
      setAuthLandingOnboardingPayload(null);
      posthog.capture(
        isInitialOnboarding ? "onboarding_completed" : "onboarding_updated",
        { user_id: response.profile.id },
      );
      await loadBodyWeightEntries(token);
      await loadBodyProgressData(token);
      if (isInitialOnboarding) {
        setTimeout(() => {
          void requestNotificationPermissionForOnboarding().then(() => {
            void syncExpoPushTokenWithBackend(token);
          });
        }, 400);
      }

      // If the user picked or changed a username during onboarding, claim it
      // with the final profile save. If it races / fails (409, etc), we
      // silently swallow so the existing username fallback flow can handle it.
      let finalProfile: UserProfile = {
        ...response.profile,
        instagram_handle:
          response.profile.instagram_handle ?? profile.instagram_handle ?? null,
        instagram_status:
          response.profile.instagram_status ?? profile.instagram_status ?? null,
      };
      if (
        proposedUsername &&
        finalProfile.username?.trim().toLowerCase() !== proposedUsername
      ) {
        try {
          const usernameResponse = await saveUsername(token, {
            username: proposedUsername,
          });
          finalProfile = {
            ...usernameResponse.profile,
            instagram_handle:
              usernameResponse.profile.instagram_handle ??
              finalProfile.instagram_handle ??
              profile.instagram_handle ??
              null,
            instagram_status:
              usernameResponse.profile.instagram_status ??
              finalProfile.instagram_status ??
              profile.instagram_status ??
              null,
          };
          posthog.capture("username_created", {
            user_id: finalProfile.id,
            username: finalProfile.username ?? proposedUsername,
            source: "onboarding_carousel",
          });
        } catch {
          // Fall through — UsernameScreen handles the retry path.
        }
      }
      setProposedUsername(null);

      // No-code onboarding already chose "I don't have a coaching code" — skip
      // the access-code screen and go straight to the review ask. Users can
      // still join a community later from Coaching.
      if (isInitialOnboarding) {
        void markCommunityJoinSkipped(finalProfile.id);
        setPendingOnboardingReview(true);
        void markCoachingPlansWelcomePending(finalProfile.id);
        // Don't ambush brand-new accounts with an auto-generated random workout
        // the instant they finish joining. Pre-dismiss the first-workout prompt
        // so they land on the hub and start a workout on their own terms; the
        // quick-start CTA still opens it on demand.
        void markFirstWorkoutPromptDismissed(finalProfile.id);
      }

      return finalProfile;
    },
    [authLandingOnboardingPayload, loadBodyProgressData, loadBodyWeightEntries, proposedUsername],
  );

  const handleSaveUsername = useCallback(
    async (username: string) => {
      if (!accessToken) {
        setUsernameError("You need to be signed in to claim a username.");
        return;
      }
      setIsUsernameSubmitting(true);
      setUsernameError(null);
      try {
        const response = await saveUsername(accessToken, { username });
        setCurrentUser(response.profile);
        await storeAuthSession(accessToken, response.profile);
        posthog.capture("username_created", {
          user_id: response.profile.id,
          username: response.profile.username ?? username,
        });
      } catch (error) {
        setUsernameError(
          error instanceof Error
            ? error.message
            : "Unable to save that username right now.",
        );
      } finally {
        setIsUsernameSubmitting(false);
      }
    },
    [accessToken],
  );

  useEffect(() => {
    if (!currentUser || !accessToken) {
      setSavedWorkouts([]);
      setSavedWorkoutsError(null);
      setScheduledWorkouts([]);
      setScheduledWorkoutsError(null);
      setCompletedWorkouts([]);
      setCompletedWorkoutsLoaded(false);
      setCompletedWorkoutsError(null);
      setDeletingCompletedWorkoutId(null);
      setCoachingMe(null);
      setCoachingMeHydrated(false);
      setCoachingError(null);
      if (coachingCacheUserIdRef.current) {
        void clearCachedCoachingMe(coachingCacheUserIdRef.current);
        void clearCachedCoachingHub(coachingCacheUserIdRef.current);
      }
      void cancelCoachingLogReminder();
      setLatestLiftSnapshots([]);
      setBodyWeightEntries([]);
      setBodyWeightEntriesError(null);
      setBodyWaistEntries([]);
      setBodyProgressGoals([]);
      setBodyProgressError(null);
      setBodyMeasurementSheet({ visible: false, isCheckinPrompt: false });
      pendingBodyMeasurementCheckinRef.current = null;
      setUsernameError(null);
      setIsUsernameSubmitting(false);
      setCoachConversations([]);
      hubPreviousTabRef.current = "saved";
      return;
    }

    // The backend/database is the source of truth for per-user workout data.
    void loadSavedWorkouts(accessToken);
    void loadScheduledWorkouts(accessToken);
    void loadCompletedWorkouts(accessToken);
    void loadLatestLiftSnapshots(accessToken);
    void loadBodyWeightEntries(accessToken);
    void loadBodyProgressData(accessToken);
    void loadCoachingMe(accessToken);
    void readCoachConversations(currentUser.id).then((stored) => {
      setCoachConversations(stored);
    });
  }, [
    accessToken,
    currentUser?.id,
    loadBodyWeightEntries,
    loadBodyProgressData,
    loadCoachingMe,
    loadCompletedWorkouts,
    loadLatestLiftSnapshots,
    loadSavedWorkouts,
    loadScheduledWorkouts,
  ]);

  useEffect(() => {
    const previousTab = hubPreviousTabRef.current;
    hubPreviousTabRef.current = activeTab;

    const cameBackToHub = activeTab === "saved" && previousTab !== "saved";
    const openedRecoveryTab = activeTab === "coach" && previousTab !== "coach";

    if (!accessToken || !currentUser?.id || (!cameBackToHub && !openedRecoveryTab)) {
      return;
    }
    void loadCompletedWorkouts(accessToken);
  }, [accessToken, activeTab, currentUser?.id, loadCompletedWorkouts]);

  // Warm coaching membership as soon as auth is ready so the Coaching tab does
  // not flash the claim-code / discover empty states while data resolves.
  useEffect(() => {
    if (!isAuthReady || !accessToken || !currentUser?.id || coachingMeHydrated) {
      return;
    }
    void loadCoachingMe(accessToken);
  }, [
    accessToken,
    coachingMeHydrated,
    currentUser?.id,
    isAuthReady,
    loadCoachingMe,
  ]);

  // Keep coaching membership fresh whenever the Coaches tab opens.
  useEffect(() => {
    if (activeTab !== "coaching" || !accessToken || !currentUser?.id) {
      return;
    }
    void loadCoachingMe(accessToken);
    void refetchCoachingHubAsync();
    void refetchCoachingCoaches();
  }, [
    activeTab,
    accessToken,
    currentUser?.id,
    loadCoachingMe,
    refetchCoachingHubAsync,
  ]);

  // Warm the public coach catalog as soon as the user is signed in so Discover
  // is ready when they open the Coaching tab.
  useEffect(() => {
    if (!isAuthReady || !currentUser) {
      return;
    }
    void refetchCoachingCoaches();
  }, [currentUser?.id, isAuthReady, refetchCoachingCoaches]);

  useEffect(() => {
    if (activeTab !== "coaching") {
      setCoachingHubImmersive(false);
    }
  }, [activeTab]);

  // Coach profile is a stack overlay on saved/coaching — restore the tab bar.
  useEffect(() => {
    if (selectedCreator) {
      setCoachingHubImmersive(false);
    }
  }, [selectedCreator]);

  const refreshHubWorkoutData = useCallback(async () => {
    if (!accessToken) {
      return;
    }
    await Promise.all([
      loadSavedWorkouts(accessToken),
      loadScheduledWorkouts(accessToken),
      loadCompletedWorkouts(accessToken),
      loadLatestLiftSnapshots(accessToken),
    ]);
  }, [
    accessToken,
    loadCompletedWorkouts,
    loadLatestLiftSnapshots,
    loadSavedWorkouts,
    loadScheduledWorkouts,
  ]);

  const hasHubLoadError = Boolean(
    completedWorkoutsError ||
      savedWorkoutsError ||
      scheduledWorkoutsError ||
      coachingError,
  );

  useEffect(() => {
    let debounceId: ReturnType<typeof setTimeout> | null = null;
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "active" || !isAuthReady || !accessToken?.trim() || !currentUser?.id) {
        return;
      }
      if (debounceId) {
        clearTimeout(debounceId);
      }
      debounceId = setTimeout(() => {
        debounceId = null;
        void refreshHubWorkoutData();
        void loadCoachingMe(accessToken);
      }, 450);
    });
    return () => {
      if (debounceId) {
        clearTimeout(debounceId);
      }
      sub.remove();
    };
  }, [
    accessToken,
    currentUser?.id,
    isAuthReady,
    loadCoachingMe,
    refreshHubWorkoutData,
  ]);

  useEffect(() => {
    if (!accessToken?.trim() || !currentUser?.id || !hasHubLoadError) {
      return;
    }
    const retry = () => {
      void refreshHubWorkoutData();
      void loadCoachingMe(accessToken);
    };
    const id = setInterval(retry, 30_000);
    return () => clearInterval(id);
  }, [
    accessToken,
    currentUser?.id,
    hasHubLoadError,
    loadCoachingMe,
    refreshHubWorkoutData,
  ]);

  const latestLiftSnapshotLookup = useMemo(() => {
    const outer = new Map<string, Map<number, LiftLatestSetSnapshot>>();
    for (const row of latestLiftSnapshots) {
      let inner = outer.get(row.exercise_key);
      if (!inner) {
        inner = new Map();
        outer.set(row.exercise_key, inner);
      }
      inner.set(row.set_position, row);
    }
    return outer;
  }, [latestLiftSnapshots]);

  const resolveLastLiftLabel = useCallback(
    (exerciseName: string, setPositionOneBased: number): string | null => {
      const key = normalizeExerciseKeyForLiftHistory(exerciseName);
      if (!key) {
        return null;
      }
      // Prefer this set slot from the newest session (same rules as suggestions),
      // so LAST still shows when set counts differ across workouts.
      const snapshot = selectHistoricalSetSnapshot(
        latestLiftSnapshotLookup.get(key)?.values(),
        setPositionOneBased,
      );
      if (!snapshot) {
        return null;
      }
      const line = formatLastLiftSnapshotLine(
        snapshot,
        weightUnitForSystem(unitSystem),
      );
      return line.trim() ? line : null;
    },
    [latestLiftSnapshotLookup, unitSystem],
  );

  const resolveHistoricalLiftSetSnapshot = useCallback(
    (
      exerciseName: string,
      setPositionOneBased: number,
    ): LiftLatestSetSnapshot | null => {
      const key = normalizeExerciseKeyForLiftHistory(exerciseName);
      if (!key) {
        return null;
      }
      const snapshots = latestLiftSnapshotLookup.get(key);
      return selectHistoricalSetSnapshot(
        snapshots?.values(),
        setPositionOneBased,
      );
    },
    [latestLiftSnapshotLookup],
  );

  const resolveExerciseLiftSummary = useCallback(
    (
      exerciseName: string,
    ): { lastSessionLabel: string | null; personalRecordLabel: string | null } | null => {
      const key = normalizeExerciseKeyForLiftHistory(exerciseName);
      if (!key) {
        return null;
      }
      const snapshots = latestLiftSnapshotLookup.get(key);
      const snapshot = snapshots?.values().next().value as
        | LiftLatestSetSnapshot
        | undefined;
      if (!snapshot) {
        return null;
      }

      const lastSessionLabel = formatRelativeLiftHistoryDate(
        snapshot.last_session_recorded_at ?? snapshot.recorded_at,
      );
      const personalRecordLabel = formatPersonalRecordLiftLine(
        snapshot,
        weightUnitForSystem(unitSystem),
      );
      if (!lastSessionLabel && !personalRecordLabel) {
        return null;
      }
      return { lastSessionLabel, personalRecordLabel };
    },
    [latestLiftSnapshotLookup, unitSystem],
  );

  const onboardingSex = currentUser?.onboarding?.sex ?? null;
  const starterDemoTitle = getStarterDemoTitleForSex(onboardingSex);

  const markHubTourComplete = useCallback(async () => {
    const userId = currentUser?.id;
    setHubTourStep(null);
    setHubTourCoachRect(null);
    if (!userId) {
      return;
    }
    try {
      await AsyncStorage.setItem(getHubTourDoneStorageKey(userId), "1");
      await AsyncStorage.removeItem(getHubTourStepStorageKey(userId));
    } catch {
      // Best-effort persistence.
    }
  }, [currentUser?.id]);

  const handleDismissFirstHubTip = useCallback(async () => {
    const userId = currentUser?.id;
    if (!userId) {
      setIsFirstHubTipVisible(false);
      return;
    }
    try {
      await AsyncStorage.setItem(getFirstHubTipStorageKey(userId), "1");
    } catch {
      // Still close the sheet so onboarding never traps the hub.
    } finally {
      setIsFirstHubTipVisible(false);
      try {
        const tourDone = await AsyncStorage.getItem(getHubTourDoneStorageKey(userId));
        if (tourDone === "1") {
          return;
        }
        const savedStep = await AsyncStorage.getItem(getHubTourStepStorageKey(userId));
        const nextStep = (savedStep as HubTourStep) || "saved_card";
        setHubTourStep(nextStep);
      } catch {
        setHubTourStep("saved_card");
      }
    }
  }, [currentUser?.id]);

  const handleDismissFirstWorkoutPrompt = useCallback(async () => {
    setIsFirstWorkoutPromptVisible(false);
    if (currentUser?.id) {
      await markFirstWorkoutPromptDismissed(currentUser.id);
    }
  }, [currentUser?.id]);

  // The first-workout prompt is no longer surfaced automatically after signup.
  // Auto-popping a generated workout the moment an account is created ambushes
  // new users (and, worse, layered on top of the coaching intro). It now only
  // opens on demand from the hub via `handleStartQuickWorkoutFromHub`.

  useEffect(() => {
    if (
      !hasAppAccess ||
      !currentUser?.id ||
      coachingMe?.linked ||
      pendingOnboardingReview ||
      pendingCommunityJoin ||
      pendingInstagramOnboarding ||
      pendingProfilePhotoOnboarding
    ) {
      return undefined;
    }

    let alive = true;
    const timer = setTimeout(() => {
      void (async () => {
        if (!(await isCoachingPlansWelcomePending(currentUser.id))) {
          return;
        }
        const creatorHandle = await readJoinCreatorHandle(currentUser.id);
        if (!alive) {
          return;
        }
        await notifyCoachingPlansWelcome({
          userId: currentUser.id,
          creatorHandle,
        });
      })();
    }, 2500);

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [
    coachingMe?.linked,
    currentUser?.id,
    hasAppAccess,
    pendingCommunityJoin,
    pendingInstagramOnboarding,
    pendingOnboardingReview,
    pendingProfilePhotoOnboarding,
  ]);

  useEffect(() => {
    hubTourStepRef.current = hubTourStep;
  }, [hubTourStep]);

  useEffect(() => {
    if (!currentUser?.id || !hubTourStep) {
      return;
    }
    void AsyncStorage.setItem(
      getHubTourStepStorageKey(currentUser.id),
      hubTourStep,
    ).catch(() => undefined);
  }, [hubTourStep, currentUser?.id]);

  useEffect(() => {
    if (
      !POST_SIGNUP_HUB_GUIDANCE_ENABLED ||
      !currentUser?.id ||
      !hasBillingAccess ||
      isBillingCheckPending
    ) {
      return undefined;
    }
    let alive = true;
    void (async () => {
      try {
        const tourDone = await AsyncStorage.getItem(
          getHubTourDoneStorageKey(currentUser.id),
        );
        if (!alive || tourDone === "1") {
          return;
        }
        const tipDone = await AsyncStorage.getItem(
          getFirstHubTipStorageKey(currentUser.id),
        );
        if (tipDone !== "1") {
          return;
        }
        const savedStep = await AsyncStorage.getItem(
          getHubTourStepStorageKey(currentUser.id),
        );
        if (
          savedStep === "saved_card" ||
          savedStep === "library_demo" ||
          savedStep === "start_session" ||
          savedStep === "active_scroll" ||
          savedStep === "finish_workout"
        ) {
          setHubTourStep((current) => current ?? (savedStep as HubTourStep));
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      alive = false;
    };
  }, [currentUser?.id, hasBillingAccess, isBillingCheckPending]);

  useEffect(() => {
    if (hubTourStep !== "saved_card") {
      return;
    }
    if (isSavedLibraryVisible) {
      setHubTourStep("library_demo");
      setHubTourCoachRect(null);
    }
  }, [hubTourStep, isSavedLibraryVisible]);

  useEffect(() => {
    if (hubTourStep !== "library_demo" || !workoutPreviewRoutine) {
      return;
    }
    if (
      isStarterDemoWorkoutTitle(workoutPreviewRoutine.title, onboardingSex)
    ) {
      setHubTourStep("start_session");
      setHubTourCoachRect(null);
    }
  }, [hubTourStep, workoutPreviewRoutine, onboardingSex]);

  useEffect(() => {
    if (hubTourStep !== "library_demo") {
      return;
    }
    if (
      !isSavedLibraryVisible &&
      !selectedSavedRoutine &&
      !workoutPreviewRoutine
    ) {
      setHubTourStep("saved_card");
      setHubTourCoachRect(null);
    }
  }, [
    hubTourStep,
    isSavedLibraryVisible,
    selectedSavedRoutine,
    workoutPreviewRoutine,
  ]);

  const handleHubTourFinishButtonVisible = useCallback(
    () => {
      if (hubTourStep !== "active_scroll") {
        return;
      }
      setHubTourStep("finish_workout");
      setHubTourCoachRect(null);
    },
    [hubTourStep],
  );

  useEffect(() => {
    if (!currentUser?.id) {
      setIsFirstHubTipVisible(false);
      setIsPostPaywallWelcomeVisible(false);
      setIsPostPaywallInviteVisible(false);
      pendingPostPaywallWelcomeRef.current = false;
    }
  }, [currentUser?.id]);

  useEffect(() => {
    if (!accessToken || !currentUser?.onboarding) {
      return undefined;
    }

    let alive = true;
    void (async () => {
      try {
        await ensureStarterWorkoutsSeeded(
          accessToken,
          async () => {
            if (!alive) {
              return;
            }
            await loadSavedWorkouts(accessToken);
          },
          currentUser.onboarding?.sex ?? null,
          currentUser.id,
        );
        if (!alive) {
          return;
        }
        // Hub guidance (coachmarks + tip modal) remains opt-in and can be
        // gated by billing access, but seeding starter workouts should happen
        // for all onboarded users.
        if (
          !POST_SIGNUP_HUB_GUIDANCE_ENABLED ||
          !hasBillingAccess ||
          isBillingCheckPending ||
          needsCoachingIntake
        ) {
          setIsFirstHubTipVisible(false);
          setHubTourStep(null);
          setHubTourCoachRect(null);
          return;
        }
        const tipKey = getFirstHubTipStorageKey(currentUser.id);
        const tipDone = await AsyncStorage.getItem(tipKey);
        if (tipDone === "1") {
          return;
        }

        // Show the nudge immediately after seed completes so users see it
        // right when they land in the hub.
        setIsFirstHubTipVisible(true);
      } catch {
        // Starter rows + deferred hub tip remain best-effort.
      }
    })();

    return () => {
      alive = false;
    };
  }, [
    accessToken,
    currentUser?.id,
    currentUser?.onboarding,
    currentUser?.onboarding?.sex,
    hasBillingAccess,
    isBillingCheckPending,
    loadSavedWorkouts,
    needsCoachingIntake,
  ]);

  const handleExtractWorkout = useCallback(async (url: string) => {
    if (!accessToken) {
      setSubmitError("You need to be logged in to import workouts.");
      return;
    }

    setSubmitError(null);
    setLatestImportedRoutine(null);
    setJobId(null);
    setIsExtractSubmitting(true);

    try {
      const response = await createIngestionJob(url, accessToken);

      if (!response.ok || !response.job_id) {
        const detail = response.error?.trim();
        setSubmitError(
          detail ? humanizeIngestError(detail) : "Failed to start extraction",
        );
        return;
      }

      setJobId(response.job_id);
      posthog.capture("workout_import_initiated", { source_url: url, job_id: response.job_id });
    } catch (error) {
      setSubmitError(
        humanizeIngestError(
          error instanceof Error ? error.message : "Something went wrong",
        ),
      );
    } finally {
      setIsExtractSubmitting(false);
    }
  }, [accessToken]);

  useSharedIngestUrl(applyIncomingIngestUrl);

  useEffect(() => {
    if (!isShareIntentReady || !hasShareIntent) {
      return;
    }
    const candidate = extractIngestibleUrlFromSharePayload(
      shareIntent.webUrl,
      shareIntent.text,
    );
    if (!candidate) {
      resetShareIntent();
      return;
    }
    if (handledNativeShareUrls.current.has(candidate)) {
      resetShareIntent();
      return;
    }
    handledNativeShareUrls.current.add(candidate);
    applyIncomingIngestUrl(candidate);
    resetShareIntent();
  }, [
    applyIncomingIngestUrl,
    hasShareIntent,
    isShareIntentReady,
    resetShareIntent,
    shareIntent.text,
    shareIntent.webUrl,
  ]);

  // If the share hand-off arrived before auth was ready, replay it as soon as
  // the user is authenticated so their brainrot-to-workout pipeline keeps
  // flowing without them having to open the app manually.
  useEffect(() => {
    if (!accessToken || !sharedIngestUrl || isAddWorkoutVisible) {
      return;
    }
    setIsAddWorkoutVisible(true);
  }, [accessToken, isAddWorkoutVisible, sharedIngestUrl]);

  const handleReplayCompletedWorkout = useCallback(
    (record: CompletedWorkoutRecord) => {
      workoutAnalyticsSourceRef.current = "replay";
      activeSessionFirstSetLoggedRef.current = false;
      trackStartWorkoutTapped(
        {
          ...getWorkoutEventContextFromRoutine(
            createRoutinePreviewFromCompletedWorkout(record),
            "replay",
          ),
          title: record.title,
          workoutId: record.id,
        },
        activationAnalyticsContext,
      );
      setActiveSession(createActiveSessionFromCompletedWorkout(record));
      setIsActiveWorkoutVisible(true);
      setSelectedCompletedWorkout(null);
    setWorkoutCelebration(null);
      setSelectedSavedRoutine(null);
      setWorkoutPreviewRoutine(null);
      setWorkoutPreviewReplayRecord(null);
      setIsAddWorkoutVisible(false);
      setSharedIngestUrl(null);
      setIsShareDrivenIngest(false);
      resetImportFlow();
    },
    [activationAnalyticsContext, resetImportFlow],
  );

  const handleReplayCompletedWorkoutWithPreview = useCallback(
    (record: CompletedWorkoutRecord) => {
      if (!canReplayCompletedSession(record)) {
        return;
      }
      const routine = createRoutinePreviewFromCompletedWorkout(record);
      workoutAnalyticsSourceRef.current = "replay";
      trackWorkoutPreviewOpened(
        {
          ...getWorkoutEventContextFromRoutine(routine, "replay"),
          title: record.title ?? routine.title,
          workoutId: record.id,
        },
        activationAnalyticsContext,
      );
      setSelectedCompletedWorkout(null);
    setWorkoutCelebration(null);
      setWorkoutPreviewReplayRecord(record);
      setWorkoutPreviewRoutine(routine);
    },
    [activationAnalyticsContext],
  );

  const beginWorkoutSession = useCallback(
    (
      routine?: SavedRoutinePreview,
      source: WorkoutAnalyticsSource = workoutAnalyticsSourceRef.current,
    ) => {
      const sourceRoutine = routine || latestImportedRoutine;
      const resolvedSource =
        source === "unknown" ? inferWorkoutSource(sourceRoutine) : source;
      workoutAnalyticsSourceRef.current = resolvedSource;
      activeSessionFirstSetLoggedRef.current = false;
      const tourStepNow = hubTourStepRef.current;
      const advanceTourToActiveScroll =
        POST_SIGNUP_HUB_GUIDANCE_ENABLED &&
        (tourStepNow === "start_session" || tourStepNow === "library_demo") &&
        Boolean(
          sourceRoutine &&
            isStarterDemoWorkoutTitle(sourceRoutine.title, onboardingSex),
        );

      if (
        resolvedSource === "quick_start" ||
        resolvedSource === "import" ||
        resolvedSource === "manual"
      ) {
        setIsFirstWorkoutPromptVisible(false);
        scheduleAddWorkoutCleanup();
        if (currentUser?.id) {
          void markFirstWorkoutPromptDismissed(currentUser.id);
        }
      }

      if (sourceRoutine?.workoutPlan) {
        setActiveSession(
          createActiveSessionFromPlan(sourceRoutine.workoutPlan, {
            description: sourceRoutine.description,
            scheduledWorkoutId: sourceRoutine.scheduledWorkoutId ?? null,
            sourceJobId: sourceRoutine.jobId ?? null,
            sourceUrl: sourceRoutine.sourceUrl ?? null,
            sourceWorkoutId: sourceRoutine.workoutId ?? null,
            title: sourceRoutine.title,
          }),
        );
      } else {
        setActiveSession(
          createDefaultActiveSession({
            description: sourceRoutine?.description,
            scheduledWorkoutId: sourceRoutine?.scheduledWorkoutId ?? null,
            sourceJobId: sourceRoutine?.jobId ?? null,
            sourceUrl: sourceRoutine?.sourceUrl ?? null,
            sourceWorkoutId: sourceRoutine?.workoutId ?? null,
            title: sourceRoutine?.title,
            workoutPlan: sourceRoutine?.workoutPlan ?? null,
          }),
        );
      }

      trackStartWorkoutTapped(
        getWorkoutEventContextFromRoutine(sourceRoutine, resolvedSource),
        activationAnalyticsContext,
      );
      setIsActiveWorkoutVisible(true);
      setSelectedCompletedWorkout(null);
    setWorkoutCelebration(null);
      setSelectedSavedRoutine(null);
      setWorkoutPreviewRoutine(null);
      setWorkoutPreviewReplayRecord(null);
      setIsAddWorkoutVisible(false);
      // Clear the share-driven state too so the auto-replay effect below
      // doesn't re-open the modal and kick off a second ingestion job.
      setSharedIngestUrl(null);
      setIsShareDrivenIngest(false);
      resetImportFlow();

      if (advanceTourToActiveScroll) {
        setHubTourStep("active_scroll");
        setHubTourCoachRect(null);
      }
    },
    [
      activationAnalyticsContext,
      currentUser?.id,
      latestImportedRoutine,
      onboardingSex,
      resetImportFlow,
      scheduleAddWorkoutCleanup,
    ],
  );

  const handleStartSession = useCallback(
    (
      routine?: SavedRoutinePreview,
      source: WorkoutAnalyticsSource = workoutAnalyticsSourceRef.current,
    ) => {
      const existing = activeSessionRef.current;
      if (existing) {
        const workoutLabel = existing.title?.trim() || "your current workout";
        if (isAddWorkoutVisible) {
          setIsAddWorkoutVisible(false);
        }
        setActiveWorkoutReplaceConfirm({ workoutLabel, routine, source });
        return;
      }
      beginWorkoutSession(routine, source);
    },
    [beginWorkoutSession, isAddWorkoutVisible],
  );

  /** Quick-start buttons open a read-only preview; Begin starts the session. */
  const handleStartSessionWithPreview = useCallback(
    (
      routine?: SavedRoutinePreview,
      source: WorkoutAnalyticsSource = inferWorkoutSource(routine),
    ) => {
      dismissHubQuickAccessSheets();
      workoutAnalyticsSourceRef.current = source;
      if (routine) {
        trackWorkoutPreviewOpened(
          getWorkoutEventContextFromRoutine(routine, source),
          activationAnalyticsContext,
        );
        setSelectedCompletedWorkout(null);
    setWorkoutCelebration(null);
        setWorkoutPreviewReplayRecord(null);
        setWorkoutPreviewRoutine(routine);
        return;
      }
      handleStartSession(undefined, source);
    },
    [activationAnalyticsContext, dismissHubQuickAccessSheets, handleStartSession],
  );

  /** Hub first-workout row: one tap goes straight into the session, no preview. */
  const handleQuickStartSavedWorkout = useCallback(
    (routine: SavedRoutinePreview) => {
      dismissHubQuickAccessSheets();
      handleStartSession(routine, inferWorkoutSource(routine));
    },
    [dismissHubQuickAccessSheets, handleStartSession],
  );

  const persistScheduledWorkoutCalendarEventId = useCallback(
    (scheduledWorkoutId: string, eventId: string) => {
      if (!accessToken) {
        return;
      }
      void updateScheduledWorkout(accessToken, scheduledWorkoutId, {
        calendar_event_id: eventId,
      })
        .then((updated) => {
          setScheduledWorkouts((current) =>
            current.map((item) => (item.id === updated.id ? updated : item)),
          );
        })
        .catch(() => {
          // Without the persisted id a later reschedule just can't move the
          // calendar event; not worth surfacing to the user.
        });
    },
    [accessToken],
  );

  const calendarSyncPromptActiveRef = useRef(false);

  /**
   * Runs after every new scheduled workout. Respects calendar settings:
   * sync must be enabled in Settings, and auto-add vs ask-every-time controls
   * whether we mirror immediately or confirm first.
   */
  const handleScheduledWorkoutCreated = useCallback(
    async (scheduled: ScheduledWorkoutRecord) => {
      try {
        if (!isPro || !isCalendarSyncSupported()) {
          return;
        }
        if (!(await getCalendarSyncEnabled())) {
          return;
        }
        if ((await getCalendarSyncStatus()) !== "connected") {
          const ensured = await ensureCalendarSyncReady({ requestPermission: false });
          if (!ensured.ready) {
            return;
          }
        }

        const syncAndPersist = async () => {
          const sync = await syncScheduledWorkoutToCalendar(scheduled);
          if (sync.result === "synced") {
            persistScheduledWorkoutCalendarEventId(scheduled.id, sync.eventId);
          }
        };

        if ((await getCalendarAddMode()) === "auto") {
          await syncAndPersist();
          return;
        }

        if (calendarSyncPromptActiveRef.current) {
          return;
        }
        calendarSyncPromptActiveRef.current = true;
        Alert.alert(
          "Add to your calendar?",
          `Add "${scheduled.title}" to your calendar?`,
          [
            {
              text: "Not now",
              style: "cancel",
              onPress: () => {
                calendarSyncPromptActiveRef.current = false;
              },
            },
            {
              text: "Add to calendar",
              onPress: () => {
                void (async () => {
                  try {
                    await syncAndPersist();
                  } finally {
                    calendarSyncPromptActiveRef.current = false;
                  }
                })();
              },
            },
          ],
        );
      } catch (error) {
        console.warn("[calendarSync] post-schedule sync failed:", error);
      }
    },
    [isPro, persistScheduledWorkoutCalendarEventId],
  );

  const handleScheduleImportedWorkout = useCallback(
    async (scheduledFor: string, scheduledTimeMinutes: number) => {
      if (!accessToken || !latestImportedRoutine) {
        return;
      }

      setIsSchedulingWorkout(true);
      try {
        const importWorkoutId =
          workout?.id ?? latestImportedRoutine.workoutId ?? null;
        const isNewSavedWorkout =
          !importWorkoutId ||
          !savedWorkouts.some((item) => item.workoutId === importWorkoutId);
        if (isNewSavedWorkout && !canSaveMoreWorkouts(savedWorkouts.length, isPro)) {
          openUpgradePrompt("save_limit");
          return;
        }

        const importThumbnailUrl =
          job?.thumbnail_url ?? latestImportedRoutine.thumbnailUrl ?? null;
        // Always mirror the imported workout into the saved library first so schedules
        // point at a persistent source record that the user can edit or reuse later.
        const saved = await saveWorkoutForLater(accessToken, {
          workout_id: importWorkoutId,
          job_id: job?.id ?? latestImportedRoutine.jobId ?? null,
          source_url: job?.source_url ?? latestImportedRoutine.sourceUrl ?? null,
          thumbnail_url: importThumbnailUrl,
          title: latestImportedRoutine.title,
          description: latestImportedRoutine.description,
          meta_left: latestImportedRoutine.metaLeft,
          meta_right: latestImportedRoutine.metaRight,
          badge_label: latestImportedRoutine.badgeLabel ?? null,
          workout_plan: latestImportedRoutine.workoutPlan ?? null,
        });
        const savedPreview = createSavedRoutinePreviewFromRecord(saved);
        setSavedWorkouts((current) => {
          const withoutDuplicate = current.filter(
            (item) => item.id !== savedPreview.id,
          );
          return [savedPreview, ...withoutDuplicate];
        });

        const scheduled = await createScheduledWorkout(accessToken, {
          source_workout_id: saved.id,
          workout_id: saved.workout_id ?? null,
          job_id: saved.job_id ?? null,
          source_url: saved.source_url ?? null,
          thumbnail_url: importThumbnailUrl,
          scheduled_for: scheduledFor,
          scheduled_time_minutes: scheduledTimeMinutes,
          title: latestImportedRoutine.title,
          description: latestImportedRoutine.description,
          meta_left: latestImportedRoutine.metaLeft,
          meta_right: latestImportedRoutine.metaRight,
          badge_label: latestImportedRoutine.badgeLabel ?? null,
          workout_plan: latestImportedRoutine.workoutPlan ?? null,
        });
        setScheduledWorkouts((current) => {
          const withoutDuplicate = current.filter(
            (item) => item.id !== scheduled.id,
          );
          return [...withoutDuplicate, scheduled].sort((left, right) =>
            left.scheduled_for.localeCompare(right.scheduled_for),
          );
        });

        void scheduleWorkoutReminder(scheduled);
        // A real schedule means any "pick your next lift" nudge is no longer needed.
        void cancelGymScheduleNudge();
        void handleScheduledWorkoutCreated(scheduled);

        setSavedWorkoutsError(null);
        setScheduledWorkoutsError(null);
        setSubmitError(null);
        setActiveTab("saved");
        // Clear the share replay trigger before closing the modal. Otherwise
        // the shared-URL effect can see "URL present + modal closed" and reopen
        // the import form on top of the scheduled confirmation screen.
        posthog.capture("workout_scheduled", {
          scheduled_workout_id: scheduled.id,
          title: latestImportedRoutine.title ?? null,
          scheduled_for: scheduled.scheduled_for,
          origin: isShareDrivenIngest ? "share" : "manual",
        });
        setSharedIngestUrl(null);
        setIsShareDrivenIngest(false);
        setIsAddWorkoutVisible(false);
        setScheduledConfirmation({
          title: latestImportedRoutine.title,
          scheduledFor: scheduled.scheduled_for,
          scheduledTimeMinutes:
            scheduled.scheduled_time_minutes ?? scheduledTimeMinutes,
          origin: isShareDrivenIngest ? "share" : "manual",
        });
        // Defer clearing the state that feeds AddWorkoutModal's rendered
        // preview content (routine/job) until after the modal has finished its
        // fade-out animation.
        scheduleAddWorkoutCleanup();
      } catch (error) {
        if (error instanceof ApiError && error.status === 402) {
          openUpgradePrompt("save_limit");
          return;
        }
        setSubmitError(
          error instanceof Error
            ? error.message
            : "Unable to schedule this workout right now.",
        );
      } finally {
        setIsSchedulingWorkout(false);
      }
    },
    [
      accessToken,
      handleScheduledWorkoutCreated,
      isPro,
      isShareDrivenIngest,
      job,
      latestImportedRoutine,
      openUpgradePrompt,
      savedWorkouts,
      scheduleAddWorkoutCleanup,
      workout,
    ],
  );

  const handleSaveImportedWorkout = useCallback(async () => {
    if (!accessToken || !latestImportedRoutine) {
      return;
    }

    setIsSavingImportedWorkout(true);
    try {
      const importWorkoutId =
        workout?.id ?? latestImportedRoutine.workoutId ?? null;
      const isNewSavedWorkout =
        !importWorkoutId ||
        !savedWorkouts.some((item) => item.workoutId === importWorkoutId);
      if (isNewSavedWorkout && !canSaveMoreWorkouts(savedWorkouts.length, isPro)) {
        openUpgradePrompt("save_limit");
        return;
      }

      const importThumbnailUrl =
        job?.thumbnail_url ?? latestImportedRoutine.thumbnailUrl ?? null;
      const saved = await saveWorkoutForLater(accessToken, {
        workout_id: importWorkoutId,
        job_id: job?.id ?? latestImportedRoutine.jobId ?? null,
        source_url: job?.source_url ?? latestImportedRoutine.sourceUrl ?? null,
        thumbnail_url: importThumbnailUrl,
        title: latestImportedRoutine.title,
        description: latestImportedRoutine.description,
        meta_left: latestImportedRoutine.metaLeft,
        meta_right: latestImportedRoutine.metaRight,
        badge_label: latestImportedRoutine.badgeLabel ?? null,
        workout_plan: latestImportedRoutine.workoutPlan ?? null,
      });
      const savedPreview = createSavedRoutinePreviewFromRecord(saved);
      setSavedWorkouts((current) => {
        const withoutDuplicate = current.filter(
          (item) => item.id !== savedPreview.id,
        );
        return [savedPreview, ...withoutDuplicate];
      });

      posthog.capture("workout_saved", {
        saved_workout_id: savedPreview.id,
        title: savedPreview.title ?? null,
        source_url: savedPreview.sourceUrl ?? null,
      });
      void scheduleNextWorkoutNudgeIfNeeded({
        rows: scheduledWorkoutsRef.current,
        reason: "saved_workout",
        workoutTitle: savedPreview.title,
        requestPermission: true,
      });
      setSavedWorkoutsError(null);
      setSubmitError(null);
      setActiveTab("saved");
      setSharedIngestUrl(null);
      setIsShareDrivenIngest(false);
      setIsAddWorkoutVisible(false);
      // Same rationale as handleScheduleImportedWorkout: defer clearing the
      // modal's preview props (routine/job) until the fade-out is done,
      // otherwise the preview visibly snaps back to the URL form while the
      // modal is still animating closed.
      scheduleAddWorkoutCleanup();
    } catch (error) {
      if (error instanceof ApiError && error.status === 402) {
        openUpgradePrompt("save_limit");
        return;
      }
      setSubmitError(
        error instanceof Error
          ? error.message
          : "Unable to save this workout right now.",
      );
    } finally {
      setIsSavingImportedWorkout(false);
    }
  }, [
    accessToken,
    isPro,
    job,
    latestImportedRoutine,
    openUpgradePrompt,
    savedWorkouts,
    scheduleAddWorkoutCleanup,
    workout,
  ]);

  /**
   * Wraps RevenueCat's customer-center entry point with a "why are you
   * canceling?" intermediary. The modal is only shown for users who actually
   * have an active Fitfo Pro subscription — for everyone else (restore-
   * purchase taps, expired subs, bypass accounts) we fall straight through.
   *
 * Both modal CTAs (Submit and Skip) advance to the retention offer before
 * Apple Subscriptions. The native customer center is only opened after the
 * user declines the retention discount or dismisses the manage menu cancel path.
   */
  const proceedToCustomerCenter = useCallback(async (): Promise<boolean> => {
    try {
      return await revenueCat.openCustomerCenter();
    } catch (error) {
      console.warn("[Fitfo] openCustomerCenter failed", error);
      return false;
    }
  }, [revenueCat]);

  const openCancelRetentionStep = useCallback(() => {
    setIsCancellationFeedbackVisible(false);
    setIsCancelRetentionVisible(true);
  }, []);

  const handleManageSubscription = useCallback(async (): Promise<boolean> => {
    if (!hasProAccess) {
      // Free users have no subscription to manage — open the full paywall.
      openUpgradePrompt("generic");
      return true;
    }
    setIsManageProMenuVisible(true);
    return true;
  }, [hasProAccess, openUpgradePrompt]);

  const handleManageProMenuSelect = useCallback((action: ManageProMenuAction) => {
    setIsManageProMenuVisible(false);
    if (action === "switch_plan") {
      setIsManageProPlansVisible(true);
      return;
    }
    if (action === "creator_code") {
      setIsManageProCreatorCodeVisible(true);
      return;
    }
    setPendingCancelReason(null);
    setCancellationFeedbackError(null);
    setIsCancellationFeedbackVisible(true);
  }, []);

  const handleCancellationFeedbackSubmit = useCallback(
    async ({ reason, freeText }: CancellationFeedbackSubmit) => {
      if (isCancellationFeedbackSubmitting) {
        return;
      }
      setIsCancellationFeedbackSubmitting(true);
      setCancellationFeedbackError(null);
      setPendingCancelReason(reason);

      posthog.capture("trial_cancellation_feedback_submitted", {
        reason,
        has_free_text: freeText.length > 0,
        free_text_length: freeText.length,
      });
      trackCancelRefundRequest({
        source: "mobile_trial_cancel",
        reason,
        has_free_text: freeText.length > 0,
      });

      const feedbackOptions = {
        reason,
        freeText,
        user: {
          id: currentUser?.id ?? null,
          email: currentUser?.email ?? null,
          username: currentUser?.username ?? null,
        },
        appVersion: Application.nativeApplicationVersion ?? null,
      };

      // Postgres is required for quality gate; sheet is best-effort.
      const storedInApi = await submitCancelFeedbackToApi(feedbackOptions);
      if (!storedInApi.ok) {
        setIsCancellationFeedbackSubmitting(false);
        setCancellationFeedbackError(storedInApi.message);
        // Rejected answers (spam / too short) must not continue to cancel.
        if (storedInApi.rejected) {
          return;
        }
        // Transient API failure: still allow cancel so Apple path isn't stuck,
        // but keep the local quality gate from the modal as the main friction.
      } else {
        void submitCancelFeedback(feedbackOptions);
      }

      setIsCancellationFeedbackSubmitting(false);
      openCancelRetentionStep();
    },
    [
      currentUser?.email,
      currentUser?.id,
      currentUser?.username,
      isCancellationFeedbackSubmitting,
      openCancelRetentionStep,
      posthog,
    ],
  );

  const handleCancellationFeedbackClose = useCallback(() => {
    if (isCancellationFeedbackSubmitting) {
      return;
    }
    posthog.capture("trial_cancellation_feedback_dismissed");
    setCancellationFeedbackError(null);
    setIsCancellationFeedbackVisible(false);
  }, [isCancellationFeedbackSubmitting, posthog]);

  const handleCancelRetentionAccept = useCallback(
    (promoCode: string) => {
      posthog.capture("cancel_retention_offer_accepted", {
        promo_code: promoCode,
        cancel_reason: pendingCancelReason,
      });
      setIsCancelRetentionVisible(false);
      setPendingCancelReason(null);
      Alert.alert(
        "Code copied",
        `${promoCode} is on your clipboard. Apply it before your next renewal to keep Pro at 50% off.`,
      );
    },
    [pendingCancelReason, posthog],
  );

  const handleCancelRetentionContinue = useCallback(() => {
    posthog.capture("cancel_retention_offer_declined", {
      cancel_reason: pendingCancelReason,
    });
    setIsCancelRetentionVisible(false);
    setPendingCancelReason(null);
    void proceedToCustomerCenter();
  }, [pendingCancelReason, posthog, proceedToCustomerCenter]);

  const handleCancelRetentionClose = useCallback(() => {
    setIsCancelRetentionVisible(false);
  }, []);

  const activeSubscriptionProductId = useMemo(() => {
    const snapshot = buildRevenueCatSyncSubscriptionSnapshot(
      revenueCat.customerInfo,
    );
    return snapshot?.product_id ?? null;
  }, [revenueCat.customerInfo]);

  const handleUnscheduleWorkout = useCallback(
    (
      scheduledWorkoutId: string,
      options?: { afterConfirm?: () => void },
    ) => {
      if (!accessToken) {
        return;
      }

      const scheduled = scheduledWorkouts.find((item) => item.id === scheduledWorkoutId);
      const routine = savedWorkouts.find(
        (item) =>
          item.scheduledWorkoutId === scheduledWorkoutId ||
          item.id === scheduledWorkoutId,
      );

      setUnscheduleWorkoutConfirm({
        scheduledWorkoutId,
        workoutTitle: routine?.title ?? scheduled?.title,
        afterConfirm: options?.afterConfirm,
      });
    },
    [accessToken, savedWorkouts, scheduledWorkouts],
  );

  const handleConfirmUnscheduleWorkout = useCallback(() => {
    if (!accessToken || !unscheduleWorkoutConfirm) {
      return;
    }

    const { scheduledWorkoutId, afterConfirm } = unscheduleWorkoutConfirm;
    afterConfirm?.();

    const removedRow = scheduledWorkoutsRef.current.find(
      (item) => item.id === scheduledWorkoutId,
    );
    let previous: ScheduledWorkoutRecord[] = [];
    setScheduledWorkouts((current) => {
      previous = current;
      return current.filter((item) => item.id !== scheduledWorkoutId);
    });
    setScheduledWorkoutsError(null);
    setIsUnschedulingWorkout(true);
    void cancelWorkoutReminder(scheduledWorkoutId);

    void deleteScheduledWorkout(accessToken, scheduledWorkoutId)
      .then(() => {
        if (removedRow?.calendar_event_id) {
          void deleteCalendarEventForScheduledWorkout(
            removedRow.calendar_event_id,
            removedRow.id,
          );
        }
        setScheduledWorkoutsError(null);
        setUnscheduleWorkoutConfirm(null);
      })
      .catch((error) => {
        setScheduledWorkouts(previous);
        setScheduledWorkoutsError(
          error instanceof Error
            ? error.message
            : "Unable to remove that scheduled workout.",
        );
      })
      .finally(() => {
        setIsUnschedulingWorkout(false);
      });
  }, [accessToken, unscheduleWorkoutConfirm]);

  const handleUpdateSavedRoutine = useCallback(
    (updates: SavedRoutineUpdate) => {
      if (!accessToken) {
        return;
      }
      const targetId = selectedSavedRoutine?.id;
      if (!targetId) {
        return;
      }
      const scheduledId = selectedSavedRoutine?.scheduledWorkoutId ?? null;
      const savedId = selectedSavedRoutine?.savedWorkoutId ?? null;
      // Editing a scheduled view should patch the scheduled_workouts row (so
      // the calendar stays correct). Editing a plain saved view should patch
      // saved_workouts. If neither id is present there's nothing to persist.
      if (!scheduledId && !savedId) {
        return;
      }

      // Optimistically merge the edit into the currently-displayed routine
      // and all cached lists so the UI reflects the change instantly while
      // the PATCH is in flight. On failure we refetch to snap back.
      const mergeIntoPreview = (
        preview: SavedRoutinePreview,
        patch: SavedRoutineUpdate,
      ): SavedRoutinePreview => ({
        ...preview,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.description !== undefined
          ? { description: patch.description }
          : {}),
        ...(patch.metaLeft !== undefined ? { metaLeft: patch.metaLeft } : {}),
        ...(patch.metaRight !== undefined ? { metaRight: patch.metaRight } : {}),
        ...(patch.badgeLabel !== undefined
          ? { badgeLabel: patch.badgeLabel ?? undefined }
          : {}),
        ...(patch.workoutPlan !== undefined
          ? { workoutPlan: patch.workoutPlan }
          : {}),
      });

      const statusFields = selectedSavedRoutine
        ? resolveManualWorkoutStatusFields(selectedSavedRoutine, updates)
        : null;
      const effectiveUpdates: SavedRoutineUpdate = statusFields
        ? {
            ...updates,
            metaLeft: statusFields.meta_left ?? undefined,
            badgeLabel: statusFields.badge_label,
          }
        : updates;

      setSelectedSavedRoutine((current) =>
        current && current.id === targetId
          ? mergeIntoPreview(current, effectiveUpdates)
          : current,
      );
      if (savedId) {
        setSavedWorkouts((current) =>
          current.map((item) =>
            item.id === savedId || item.savedWorkoutId === savedId
              ? mergeIntoPreview(item, effectiveUpdates)
              : item,
          ),
        );
      }
      if (scheduledId) {
        setScheduledWorkouts((current) =>
          current.map((record) => {
            if (record.id !== scheduledId) {
              return record;
            }
            return {
              ...record,
              title: effectiveUpdates.title ?? record.title,
              description:
                effectiveUpdates.description !== undefined
                  ? effectiveUpdates.description
                  : record.description,
              meta_left:
                effectiveUpdates.metaLeft !== undefined
                  ? effectiveUpdates.metaLeft
                  : record.meta_left,
              meta_right:
                effectiveUpdates.metaRight !== undefined
                  ? effectiveUpdates.metaRight
                  : record.meta_right,
              workout_plan:
                effectiveUpdates.workoutPlan !== undefined
                  ? effectiveUpdates.workoutPlan
                  : record.workout_plan,
            };
          }),
        );
      }

      // Build the actual PATCH body. We only send the fields that changed so
      // the server-side allowlists leave every other column untouched.
      const payload: {
        title?: string;
        description?: string | null;
        meta_left?: string | null;
        meta_right?: string | null;
        badge_label?: string | null;
        workout_plan?: WorkoutPlan | null;
      } = {};
      if (effectiveUpdates.title !== undefined) {
        payload.title = effectiveUpdates.title;
      }
      if (effectiveUpdates.description !== undefined) {
        payload.description = effectiveUpdates.description || null;
      }
      if (effectiveUpdates.metaLeft !== undefined) {
        payload.meta_left = effectiveUpdates.metaLeft || null;
      }
      if (effectiveUpdates.metaRight !== undefined) {
        payload.meta_right = effectiveUpdates.metaRight || null;
      }
      if (effectiveUpdates.badgeLabel !== undefined) {
        payload.badge_label = effectiveUpdates.badgeLabel;
      }
      if (effectiveUpdates.workoutPlan !== undefined) {
        payload.workout_plan = effectiveUpdates.workoutPlan;
      }
      if (statusFields && payload.badge_label === undefined) {
        payload.badge_label = statusFields.badge_label;
      }
      if (statusFields && payload.meta_left === undefined) {
        payload.meta_left = statusFields.meta_left;
      }
      if (Object.keys(payload).length === 0) {
        return;
      }

      void (async () => {
        try {
          if (scheduledId) {
            await updateScheduledWorkout(accessToken, scheduledId, payload);
          } else if (savedId) {
            await updateSavedWorkout(accessToken, savedId, payload);
          }
        } catch (error) {
          // Best-effort recovery: surface the error on the relevant list and
          // reload authoritative data so the UI stops showing stale edits.
          const message =
            error instanceof Error
              ? error.message
              : "Couldn't save that change. Try again.";
          if (scheduledId) {
            setScheduledWorkoutsError(message);
            void loadScheduledWorkouts(accessToken);
          } else {
            setSavedWorkoutsError(message);
            void loadSavedWorkouts(accessToken);
          }
        }
      })();
    },
    [
      accessToken,
      loadSavedWorkouts,
      loadScheduledWorkouts,
      selectedSavedRoutine,
    ],
  );

  const handleRequestScheduleAgainForCompleted = useCallback(
    (record: CompletedWorkoutRecord) => {
      const meta = getCompletedWorkoutMeta(record);
      const displayTitle = getRoutineDisplayTitle({
        sourceUrl: record.source_url,
        title: record.title,
        workoutPlan: record.workout_plan,
      });
      setScheduleAgainError(null);
      setScheduleAgainTarget({
        id: record.id,
        title: displayTitle,
        description: record.description,
        workoutId: record.workout_id,
        jobId: record.job_id,
        sourceUrl: record.source_url,
        workoutPlan: record.workout_plan,
        metaLeft: meta.metaLeft,
        metaRight: meta.metaRight,
        badgeLabel: "Scheduled",
        savedWorkoutId: null,
        mode: "repeat",
      });
    },
    [],
  );

  const handleSaveCompletedWorkoutToLibrary = useCallback(
    async (record: CompletedWorkoutRecord) => {
      if (!accessToken) {
        return;
      }

      const routine = createRoutinePreviewFromCompletedWorkout(record);
      if (
        savedPastSessionIds.has(record.id) ||
        isCompletedWorkoutSavedInLibrary(record, savedWorkouts)
      ) {
        return;
      }

      if (!canSaveMoreWorkouts(savedWorkouts.length, isPro)) {
        openUpgradePrompt("save_limit");
        return;
      }

      setSavingCompletedWorkoutId(record.id);
      try {
        const saved = await saveWorkoutForLater(accessToken, {
          workout_id: record.workout_id,
          job_id: record.job_id,
          source_url: record.source_url,
          thumbnail_url: null,
          title: routine.title,
          description: routine.description,
          meta_left: routine.metaLeft,
          meta_right: routine.metaRight,
          badge_label: "Saved",
          workout_plan: routine.workoutPlan ?? null,
        });
        const savedPreview = createSavedRoutinePreviewFromRecord(saved);
        setSavedWorkouts((current) => {
          const withoutDuplicate = current.filter(
            (item) => item.id !== savedPreview.id,
          );
          return [savedPreview, ...withoutDuplicate];
        });

        posthog.capture("workout_saved", {
          saved_workout_id: savedPreview.id,
          title: savedPreview.title ?? null,
          source_url: savedPreview.sourceUrl ?? null,
          origin: "past_session",
        });
        void scheduleNextWorkoutNudgeIfNeeded({
          rows: scheduledWorkoutsRef.current,
          reason: "saved_workout",
          workoutTitle: savedPreview.title,
          requestPermission: true,
        });
        setSavedWorkoutsError(null);
        setSavedPastSessionIds((current) => {
          const next = new Set(current);
          next.add(record.id);
          return next;
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 402) {
          openUpgradePrompt("save_limit");
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : "Unable to save this workout right now.";
        Alert.alert("Couldn't save workout", message);
        throw error;
      } finally {
        setSavingCompletedWorkoutId(null);
      }
    },
    [accessToken, isPro, openUpgradePrompt, savedPastSessionIds, savedWorkouts],
  );

  const handleScheduleTomorrowFromCompleted = useCallback(
    (record: CompletedWorkoutRecord) => {
      const meta = getCompletedWorkoutMeta(record);
      const displayTitle = getRoutineDisplayTitle({
        sourceUrl: record.source_url,
        title: record.title,
        workoutPlan: record.workout_plan,
      });
      setScheduleAgainError(null);
      setScheduleAgainTarget({
        id: record.id,
        title: displayTitle,
        description: record.description,
        workoutId: record.workout_id,
        jobId: record.job_id,
        sourceUrl: record.source_url,
        workoutPlan: record.workout_plan,
        metaLeft: meta.metaLeft,
        metaRight: meta.metaRight,
        badgeLabel: "Scheduled",
        savedWorkoutId: null,
        mode: "repeat",
        initialScheduledFor: getTomorrowIsoDate(),
        initialScheduledTimeMinutes: DEFAULT_SCHEDULE_TIME_MINUTES,
      });
    },
    [],
  );

  // Schedule a workout that's already in the user's saved library. The
  // existing saved row is reused as the schedule's source — no need to
  // re-save it.
  const handleRequestScheduleSavedWorkout = useCallback(
    (routine: SavedRoutinePreview) => {
      dismissHubQuickAccessSheets();
      const savedWorkoutId = routine.savedWorkoutId || routine.id;
      setScheduleAgainError(null);
      setScheduleAgainTarget({
        id: `saved-${savedWorkoutId}`,
        title: routine.title,
        description: routine.description ? routine.description : null,
        workoutId: routine.workoutId ?? null,
        jobId: routine.jobId ?? null,
        sourceUrl: routine.sourceUrl ?? null,
        workoutPlan: routine.workoutPlan ?? null,
        metaLeft: routine.metaLeft,
        metaRight: routine.metaRight,
        badgeLabel: routine.badgeLabel ?? "Scheduled",
        thumbnailUrl: routine.thumbnailUrl ?? null,
        savedWorkoutId,
        mode: "schedule",
      });
    },
    [dismissHubQuickAccessSheets],
  );

  const handleOpenScheduleWorkoutModal = useCallback(
    (scheduledFor?: string) => {
      dismissHubQuickAccessSheets();
      setScheduleAgainError(null);

      setScheduleAgainTarget({
        ...buildQuickStartScheduleTarget(),
        initialScheduledFor: scheduledFor?.trim() || null,
        initialScheduledTimeMinutes: DEFAULT_SCHEDULE_TIME_MINUTES,
        mode: "schedule",
      });
    },
    [dismissHubQuickAccessSheets],
  );

  const handleScheduleAgainFromCelebration = useCallback(() => {
    if (!workoutCelebration) {
      return;
    }
    scheduleNextFromCelebrationRef.current = true;
    handleRequestScheduleAgainForCompleted(workoutCelebration.workout);
  }, [handleRequestScheduleAgainForCompleted, workoutCelebration]);

  const handleRequestRescheduleScheduledWorkout = useCallback(
    (routine: SavedRoutinePreview) => {
      const scheduledWorkoutId =
        routine.scheduledWorkoutId?.trim() || routine.id;
      if (!scheduledWorkoutId) {
        return;
      }
      setScheduleAgainError(null);
      setScheduleAgainTarget(buildScheduleAgainTargetFromRoutine(routine));
    },
    [],
  );

  const handleCloseScheduleAgain = useCallback(() => {
    if (isSchedulingAgain) {
      return;
    }
    scheduleNextFromCelebrationRef.current = false;
    setScheduleAgainTarget(null);
    setScheduleAgainError(null);
  }, [isSchedulingAgain]);

  const performScheduleAgain = useCallback(
    async (
      scheduledFor: string,
      scheduledTimeMinutes: number | null,
      options?: {
        swapWith?: ScheduledWorkoutRecord;
        postponeProgramTail?: boolean;
        target?: ScheduleAgainTarget;
        skipConfirmation?: boolean;
      },
    ) => {
      const activeTarget = options?.target ?? scheduleAgainTarget;
      if (!accessToken || !activeTarget) {
        return;
      }

      const scheduledWorkoutId =
        activeTarget.scheduledWorkoutId?.trim() ||
        (activeTarget.mode === "reschedule" ? activeTarget.id : null);

      setIsSchedulingAgain(true);
      setScheduleAgainError(null);
      const applyCelebrationNextSession = (
        scheduled: ScheduledWorkoutRecord,
        title: string,
        timeMinutes: number | null,
      ) => {
        if (!scheduleNextFromCelebrationRef.current) {
          return;
        }
        scheduleNextFromCelebrationRef.current = false;
        setWorkoutCelebration((prev) =>
          prev
            ? {
                ...prev,
                nextSession: {
                  scheduledWorkoutId: scheduled.id,
                  title,
                  whenLabel: formatScheduleWhen(
                    scheduled.scheduled_for,
                    scheduled.scheduled_time_minutes ?? timeMinutes,
                  ),
                },
              }
            : null,
        );
      };
      try {
        if (scheduledWorkoutId) {
          const tailShiftUpdates =
            options?.postponeProgramTail &&
            activeTarget.initialScheduledFor
              ? getCustomProgramTailShiftUpdates(
                  scheduledWorkoutsRef.current,
                  scheduledWorkoutId,
                  activeTarget.initialScheduledFor,
                  scheduledFor,
                )
              : [];
          const scheduled = await updateScheduledWorkout(
            accessToken,
            scheduledWorkoutId,
            {
              scheduled_for: scheduledFor,
              scheduled_time_minutes: scheduledTimeMinutes,
            },
          );
          let swapped: ScheduledWorkoutRecord | null = null;
          if (options?.swapWith && activeTarget.initialScheduledFor) {
            swapped = await updateScheduledWorkout(
              accessToken,
              options.swapWith.id,
              {
                scheduled_for: activeTarget.initialScheduledFor,
                scheduled_time_minutes:
                  activeTarget.initialScheduledTimeMinutes ??
                  options.swapWith.scheduled_time_minutes ??
                  scheduledTimeMinutes,
              },
            );
          }
          const shiftedRows: ScheduledWorkoutRecord[] = [];
          for (const update of tailShiftUpdates) {
            const existing = scheduledWorkoutsRef.current.find(
              (row) => row.id === update.id,
            );
            const shifted = await updateScheduledWorkout(accessToken, update.id, {
              scheduled_for: update.scheduled_for,
              scheduled_time_minutes:
                existing?.scheduled_time_minutes ?? scheduledTimeMinutes,
            });
            shiftedRows.push(shifted);
            void cancelWorkoutReminder(update.id);
            void scheduleWorkoutReminder(shifted);
            if (shifted.calendar_event_id && isPro) {
              void updateCalendarEventForScheduledWorkout(
                shifted.calendar_event_id,
                shifted,
              );
            }
          }
          const shiftedIds = new Set(shiftedRows.map((row) => row.id));
          setScheduledWorkouts((current) => {
            const withoutDuplicate = current.filter(
              (item) =>
                item.id !== scheduled.id &&
                item.id !== (swapped?.id ?? null) &&
                !shiftedIds.has(item.id),
            );
            return [
              ...withoutDuplicate,
              scheduled,
              ...(swapped ? [swapped] : []),
              ...shiftedRows,
            ].sort((left, right) => {
              const dateCompare = left.scheduled_for.localeCompare(
                right.scheduled_for,
              );
              if (dateCompare !== 0) {
                return dateCompare;
              }
              return (
                (left.scheduled_time_minutes ?? 0) -
                (right.scheduled_time_minutes ?? 0)
              );
            });
          });
          void cancelWorkoutReminder(scheduledWorkoutId);
          void scheduleWorkoutReminder(scheduled);
          if (scheduled.calendar_event_id && isPro) {
            void updateCalendarEventForScheduledWorkout(
              scheduled.calendar_event_id,
              scheduled,
            );
          }
          if (swapped) {
            void cancelWorkoutReminder(swapped.id);
            void scheduleWorkoutReminder(swapped);
            if (swapped.calendar_event_id && isPro) {
              void updateCalendarEventForScheduledWorkout(
                swapped.calendar_event_id,
                swapped,
              );
            }
          }
          setScheduledWorkoutsError(null);
          setScheduleAgainTarget(null);
          setSelectedSavedRoutine((current) => {
            if (
              !current ||
              current.scheduledWorkoutId !== scheduledWorkoutId
            ) {
              return current;
            }
            return createScheduledRoutinePreview(scheduled);
          });
          applyCelebrationNextSession(
            scheduled,
            activeTarget.title,
            scheduledTimeMinutes,
          );
          if (!options?.skipConfirmation) {
            setScheduledConfirmation({
              title: activeTarget.title,
              scheduledFor: scheduled.scheduled_for,
              scheduledTimeMinutes:
                scheduled.scheduled_time_minutes ?? scheduledTimeMinutes,
              origin: "manual",
            });
          }
          return;
        }

        // If the target is already a saved-library row, skip the round trip
        // through saveWorkoutForLater (which would create a duplicate). Otherwise
        // mirror the workout into the saved library first so the schedule has a
        // persistent source record (same pattern as scheduling freshly
        // imported workouts).
        let sourceWorkoutId: string | null = activeTarget.savedWorkoutId;
        let sourceWorkoutWorkoutId: string | null = activeTarget.workoutId;
        let sourceJobId: string | null = activeTarget.jobId;
        let sourceSourceUrl: string | null = activeTarget.sourceUrl;
        let scheduleThumbnailUrl: string | null =
          activeTarget.thumbnailUrl ?? null;

        if (!sourceWorkoutId) {
          const isNewSavedWorkout =
            !activeTarget.workoutId ||
            !savedWorkouts.some(
              (item) => item.workoutId === activeTarget.workoutId,
            );
          if (isNewSavedWorkout && !canSaveMoreWorkouts(savedWorkouts.length, isPro)) {
            openUpgradePrompt("save_limit");
            setScheduleAgainError(
              `You've saved ${FREE_SAVED_WORKOUTS} workouts on free Fitfo.`,
            );
            return;
          }

          const saved = await saveWorkoutForLater(accessToken, {
            workout_id: activeTarget.workoutId,
            job_id: activeTarget.jobId,
            source_url: activeTarget.sourceUrl,
            thumbnail_url: activeTarget.thumbnailUrl ?? null,
            title: activeTarget.title,
            description: activeTarget.description,
            meta_left: activeTarget.metaLeft,
            meta_right: activeTarget.metaRight,
            badge_label: activeTarget.badgeLabel,
            workout_plan: activeTarget.workoutPlan,
          });
          sourceWorkoutId = saved.id;
          sourceWorkoutWorkoutId = saved.workout_id ?? null;
          sourceJobId = saved.job_id ?? null;
          sourceSourceUrl = saved.source_url ?? null;
          scheduleThumbnailUrl = saved.thumbnail_url ?? scheduleThumbnailUrl;
          const savedPreview = createSavedRoutinePreviewFromRecord(saved);
          setSavedWorkouts((current) => {
            const withoutDuplicate = current.filter(
              (item) => item.id !== savedPreview.id,
            );
            return [savedPreview, ...withoutDuplicate];
          });
        }

        const scheduled = await createScheduledWorkout(accessToken, {
          source_workout_id: sourceWorkoutId,
          workout_id: sourceWorkoutWorkoutId,
          job_id: sourceJobId,
          source_url: sourceSourceUrl,
          thumbnail_url: scheduleThumbnailUrl,
          scheduled_for: scheduledFor,
          scheduled_time_minutes: scheduledTimeMinutes,
          title: activeTarget.title,
          description: activeTarget.description,
          meta_left: activeTarget.metaLeft,
          meta_right: activeTarget.metaRight,
          badge_label: activeTarget.badgeLabel,
          workout_plan: activeTarget.workoutPlan,
        });
        setScheduledWorkouts((current) => {
          const withoutDuplicate = current.filter(
            (item) => item.id !== scheduled.id,
          );
          return [...withoutDuplicate, scheduled].sort((left, right) =>
            left.scheduled_for.localeCompare(right.scheduled_for),
          );
        });
        void scheduleWorkoutReminder(scheduled);
        void cancelGymScheduleNudge();
        void handleScheduledWorkoutCreated(scheduled);

        setSavedWorkoutsError(null);
        setScheduledWorkoutsError(null);
        setScheduleAgainTarget(null);
        applyCelebrationNextSession(
          scheduled,
          activeTarget.title,
          scheduledTimeMinutes,
        );
        if (!options?.skipConfirmation) {
          setScheduledConfirmation({
            title: activeTarget.title,
            scheduledFor: scheduled.scheduled_for,
            scheduledTimeMinutes:
              scheduled.scheduled_time_minutes ?? scheduledTimeMinutes,
            origin: "manual",
          });
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 402) {
          openUpgradePrompt("save_limit");
          setScheduleAgainError(
            `You've saved ${FREE_SAVED_WORKOUTS} workouts on free Fitfo.`,
          );
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : "Unable to schedule that workout right now.";
        if (options?.target) {
          setScheduleAgainError(message);
          const revertId =
            activeTarget.scheduledWorkoutId?.trim() ||
            (activeTarget.mode === "reschedule" ? activeTarget.id : null);
          setSelectedSavedRoutine((current) => {
            if (!current || current.scheduledWorkoutId !== revertId) {
              return current;
            }
            return {
              ...current,
              scheduledFor: activeTarget.initialScheduledFor ?? current.scheduledFor,
              scheduledTimeMinutes:
                activeTarget.initialScheduledTimeMinutes ??
                current.scheduledTimeMinutes,
            };
          });
        } else {
          setScheduleAgainError(message);
        }
      } finally {
        setIsSchedulingAgain(false);
      }
    },
    [
      accessToken,
      handleScheduledWorkoutCreated,
      isPro,
      openUpgradePrompt,
      savedWorkouts,
      scheduleAgainTarget,
    ],
  );

  const confirmScheduleForTarget = useCallback(
    (
      target: ScheduleAgainTarget,
      scheduledFor: string,
      scheduledTimeMinutes: number | null,
      options?: { skipConfirmation?: boolean },
    ) => {
      const scheduledWorkoutId =
        target.scheduledWorkoutId?.trim() ||
        (target.mode === "reschedule" ? target.id : null);
      const isCustomProgramReschedule =
        target.mode === "reschedule" &&
        isCustomProgramScheduledWorkout(target.badgeLabel);
      const initialScheduledFor = target.initialScheduledFor;
      const isForwardProgramMove =
        isCustomProgramReschedule &&
        Boolean(initialScheduledFor) &&
        daysBetweenIsoDates(initialScheduledFor!, scheduledFor) > 0;
      const performBase = {
        target,
        skipConfirmation: options?.skipConfirmation,
      };

      if (scheduledWorkoutId) {
        const conflict = scheduledWorkoutsRef.current.find(
          (row) =>
            row.status === "scheduled" &&
            row.scheduled_for === scheduledFor &&
            row.id !== scheduledWorkoutId,
        );
        if (conflict) {
          if (options?.skipConfirmation) {
            const scheduledWorkoutId =
              target.scheduledWorkoutId?.trim() ||
              (target.mode === "reschedule" ? target.id : null);
            if (scheduledWorkoutId) {
              setSelectedSavedRoutine((current) => {
                if (!current || current.scheduledWorkoutId !== scheduledWorkoutId) {
                  return current;
                }
                return {
                  ...current,
                  scheduledFor: target.initialScheduledFor ?? current.scheduledFor,
                  scheduledTimeMinutes:
                    target.initialScheduledTimeMinutes ??
                    current.scheduledTimeMinutes,
                };
              });
            }
          }
          if (isForwardProgramMove) {
            const buttons: ScheduleConflictAlertButton[] = [
              {
                text: "Pick another day",
                style: "cancel",
                onPress: () => {
                  setScheduleAgainError(null);
                  setScheduleAgainTarget(target);
                },
              },
              {
                text: "Postpone program",
                onPress: () => {
                  void performScheduleAgain(scheduledFor, scheduledTimeMinutes, {
                    ...performBase,
                    postponeProgramTail: true,
                  });
                },
              },
            ];
            if (initialScheduledFor) {
              buttons.splice(1, 0, {
                text: "Swap",
                onPress: () => {
                  void performScheduleAgain(scheduledFor, scheduledTimeMinutes, {
                    ...performBase,
                    swapWith: conflict,
                  });
                },
              });
            }
            presentScheduleConflictAlert(
              "Workout already scheduled",
              `You already have ${conflict.title} on this day. Postpone the rest of your program so nothing stacks on the same day.`,
              buttons,
              () => setScheduleAgainTarget(null),
            );
            return;
          }

          const buttons: ScheduleConflictAlertButton[] = [
            {
              text: "Pick another day",
              style: "cancel",
              onPress: () => {
                setScheduleAgainError(null);
                setScheduleAgainTarget(target);
              },
            },
          ];
          if (initialScheduledFor) {
            buttons.push({
              text: "Swap days",
              onPress: () => {
                void performScheduleAgain(scheduledFor, scheduledTimeMinutes, {
                  ...performBase,
                  swapWith: conflict,
                });
              },
            });
          }
          buttons.push({
            text: "Schedule anyway",
            onPress: () => {
              void performScheduleAgain(scheduledFor, scheduledTimeMinutes, performBase);
            },
          });
          presentScheduleConflictAlert(
            "Workout already scheduled",
            `You already have "${conflict.title}" on this day. Swap days or pick a different day to avoid scheduling two workouts at once.`,
            buttons,
            () => setScheduleAgainTarget(null),
          );
          return;
        }
      }

      void performScheduleAgain(scheduledFor, scheduledTimeMinutes, performBase);
    },
    [performScheduleAgain],
  );

  const handleConfirmScheduleAgain = useCallback(
    (
      scheduledFor: string,
      scheduledTimeMinutes: number | null,
      target: ScheduleWorkoutTarget,
    ) => {
      confirmScheduleForTarget(target, scheduledFor, scheduledTimeMinutes);
    },
    [confirmScheduleForTarget],
  );

  const scheduleWorkoutOptions = useMemo(() => {
    if (!scheduleAgainTarget) {
      return [];
    }
    if (
      scheduleAgainTarget.id === HUB_SCHEDULE_TARGET_ID ||
      scheduleAgainTarget.id === QUICK_START_SCHEDULE_ID
    ) {
      return savedWorkouts
        .filter((routine) => !isManualWorkoutInProgress(routine))
        .map(buildScheduleTargetFromSavedRoutine);
    }
    return buildScheduleWorkoutOptions(savedWorkouts, scheduleAgainTarget);
  }, [savedWorkouts, scheduleAgainTarget]);

  const schedulePastWorkoutOptions = useMemo(
    () => buildPastScheduleWorkoutOptions(completedWorkouts),
    [completedWorkouts],
  );

  const handleStartEmptyWorkout = useCallback(() => {
    setSubmitError(null);

    const plan = createEmptyCustomWorkoutPlan("Workout");
    const preview: SavedRoutinePreview = {
      id: `empty-${Date.now()}`,
      title: "Workout",
      description: "",
      metaLeft: "",
      metaRight: "",
      workoutPlan: plan,
    };

    setOpenManualExercisePicker(true);
    handleStartSession(preview, "manual");
  }, [handleStartSession]);

  // "Build for later": author a workout plan ahead of time WITHOUT starting a
  // live session (the restored "create in advance" flow). Saves an in-progress
  // draft to the library and opens the plan editor with the exercise picker so
  // users can build exercises + sets on a rest day, then save/schedule it for
  // any future day. The draft's in-progress badge clears automatically once it
  // has a real title + at least one exercise (see resolveManualWorkoutStatusFields).
  const handleBuildWorkoutForLater = useCallback(() => {
    if (!accessToken) {
      return;
    }
    setSubmitError(null);
    setIsAddWorkoutVisible(false);
    resetImportFlow();
    scheduleAddWorkoutCleanup();

    void (async () => {
      try {
        if (!canSaveMoreWorkouts(savedWorkouts.length, isPro)) {
          openUpgradePrompt("save_limit");
          return;
        }

        await waitForAddWorkoutModalDismissal();
        const saved = await saveWorkoutForLater(accessToken, {
          title: CUSTOM_DRAFT_WORKOUT_TITLE,
          description: null,
          meta_left: null,
          meta_right: null,
          badge_label: MANUAL_WORKOUT_IN_PROGRESS_BADGE,
          workout_plan: createEmptyCustomWorkoutPlan(),
        });
        const preview = createSavedRoutinePreviewFromRecord(saved);
        setSavedWorkouts((current) => {
          const withoutDuplicate = current.filter(
            (item) => item.id !== preview.id,
          );
          return [preview, ...withoutDuplicate];
        });
        setSavedWorkoutsError(null);
        setIsSavedLibraryVisible(false);
        setActiveTab("saved");
        setSelectedSavedRoutine(preview);
        setOpenManualExercisePicker(true);
      } catch (error) {
        if (error instanceof ApiError && error.status === 402) {
          openUpgradePrompt("save_limit");
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : "Unable to create that workout right now.";
        setSavedWorkoutsError(message);
        Alert.alert("Couldn't create workout", message);
      }
    })();
  }, [
    accessToken,
    isPro,
    openUpgradePrompt,
    resetImportFlow,
    savedWorkouts,
    scheduleAddWorkoutCleanup,
  ]);

  // Voice flow from the create modal: persist the spoken draft as a fresh saved
  // workout and drop the user into the same editor as "Create manually", so the
  // generated plan is always reviewed/edited before it counts as final.
  const handleVoiceWorkoutDraft = useCallback(
    (draft: VoiceWorkoutDraft) => {
      if (!accessToken) {
        return;
      }
      setSubmitError(null);
      setIsAddWorkoutVisible(false);
      scheduleAddWorkoutCleanup();

      void (async () => {
        try {
          if (!canSaveMoreWorkouts(savedWorkouts.length, isPro)) {
            openUpgradePrompt("save_limit");
            return;
          }

          await waitForAddWorkoutModalDismissal();
          const plan = draft.plan;
          const title = (plan.title && plan.title.trim()) || "Workout";
          const difficultyLabel = draft.difficulty
            ? draft.difficulty.charAt(0).toUpperCase() + draft.difficulty.slice(1)
            : null;
          const exerciseCount = plan.blocks.reduce(
            (total, block) => total + block.exercises.length,
            0,
          );
          const saved = await saveWorkoutForLater(accessToken, {
            title,
            description: null,
            meta_left:
              exerciseCount > 0
                ? `${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`
                : null,
            meta_right: difficultyLabel,
            badge_label: null,
            workout_plan: plan,
          });
          const preview = createSavedRoutinePreviewFromRecord(saved);
          setSavedWorkouts((current) => {
            const withoutDuplicate = current.filter((item) => item.id !== preview.id);
            return [preview, ...withoutDuplicate];
          });
          setSelectedSavedRoutine(preview);
          setActiveTab("saved");
          setIsSavedLibraryVisible(false);
          setSavedWorkoutsError(null);
          if (draft.warnings.length > 0) {
            setVoiceWorkoutCreatedWarnings(draft.warnings);
          }
        } catch (error) {
          if (error instanceof ApiError && error.status === 402) {
            openUpgradePrompt("save_limit");
            return;
          }
          const message =
            error instanceof Error
              ? error.message
              : "Unable to create that workout right now.";
          setSavedWorkoutsError(message);
          Alert.alert("Couldn't create workout", message);
        }
      })();
    },
    [accessToken, isPro, openUpgradePrompt, savedWorkouts, scheduleAddWorkoutCleanup],
  );

  const handleStartGeneratedTodayWorkout = useCallback(
    (workout: GeneratedQuickStartWorkout) => {
      const preview = createTodayWorkoutRoutinePreview(workout);
      void recordGeneratedWorkoutSignature(currentUser?.id, workout.signature);
      handleStartSession(preview, "quick_start");
    },
    [currentUser?.id, handleStartSession],
  );

  const handleStartCommunityWorkout = useCallback(
    async (payload: {
      summary: { title?: string; focus?: string; completed_workout_id?: string };
      authorProfileId: string | null;
    }) => {
      const summary = payload.summary;
      const workoutId = (summary.completed_workout_id || "").trim();
      const authorId = (payload.authorProfileId || "").trim();

      if (workoutId && accessToken) {
        try {
          const isOwn =
            Boolean(authorId) &&
            Boolean(currentUser?.id) &&
            authorId === currentUser?.id;
          const record = isOwn
            ? await getCompletedWorkout(accessToken, workoutId)
            : authorId
              ? await fetchMemberCompletedWorkout(
                  accessToken,
                  authorId,
                  workoutId,
                )
              : null;
          if (record) {
            const preview = createRoutinePreviewFromCompletedWorkout(record);
            setIsCommunityVisible(false);
            handleStartSessionWithPreview(preview, "replay");
            return;
          }
        } catch (error) {
          const message =
            error instanceof ApiError
              ? error.message
              : error instanceof Error
                ? error.message
                : "Couldn't open that workout.";
          Alert.alert("Do this workout", message);
          return;
        }
      }

      if (!summary.focus) {
        Alert.alert(
          "Do this workout",
          "This workout isn't available to start yet.",
        );
        return;
      }

      const focus = summary.focus as QuickStartWorkoutType;
      const workout = generateQuickStartWorkout({ workoutType: focus });
      const preview = createTodayWorkoutRoutinePreview(workout);
      if (summary.title?.trim()) {
        preview.title = summary.title.trim();
      }
      setIsCommunityVisible(false);
      void recordGeneratedWorkoutSignature(currentUser?.id, workout.signature);
      handleStartSessionWithPreview(preview, "quick_start");
    },
    [
      accessToken,
      currentUser?.id,
      handleStartSessionWithPreview,
    ],
  );

  // Library "save" flow variant of the generated-workout action: persists the
  // generated plan to the library (no live timer), mirroring the voice-draft
  // save path, then lands the user on the saved tab.
  const handleSaveGeneratedForLater = useCallback(
    (workout: GeneratedQuickStartWorkout) => {
      if (!accessToken) {
        return;
      }
      setSubmitError(null);
      setIsAddWorkoutVisible(false);
      scheduleAddWorkoutCleanup();

      void (async () => {
        try {
          if (!canSaveMoreWorkouts(savedWorkouts.length, isPro)) {
            openUpgradePrompt("save_limit");
            return;
          }

          await waitForAddWorkoutModalDismissal();
          const preview = createTodayWorkoutRoutinePreview(workout);
          const plan = preview.workoutPlan;
          const exerciseCount = plan
            ? plan.blocks.reduce(
                (total, block) => total + block.exercises.length,
                0,
              )
            : 0;
          const saved = await saveWorkoutForLater(accessToken, {
            title: (preview.title && preview.title.trim()) || "Workout",
            description: preview.description || null,
            meta_left:
              exerciseCount > 0
                ? `${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`
                : null,
            meta_right: null,
            badge_label: null,
            workout_plan: plan,
          });
          const savedPreview = createSavedRoutinePreviewFromRecord(saved);
          setSavedWorkouts((current) => {
            const withoutDuplicate = current.filter(
              (item) => item.id !== savedPreview.id,
            );
            return [savedPreview, ...withoutDuplicate];
          });
          setSelectedSavedRoutine(savedPreview);
          setActiveTab("saved");
          setIsSavedLibraryVisible(false);
          setSavedWorkoutsError(null);
        } catch (error) {
          if (error instanceof ApiError && error.status === 402) {
            openUpgradePrompt("save_limit");
            return;
          }
          const message =
            error instanceof Error
              ? error.message
              : "Unable to save that workout right now.";
          setSavedWorkoutsError(message);
          Alert.alert("Couldn't save workout", message);
        }
      })();
    },
    [accessToken, isPro, openUpgradePrompt, savedWorkouts, scheduleAddWorkoutCleanup],
  );

  const handleStartQuickStartFromHub = useCallback(
    (workout: GeneratedQuickStartWorkout) => {
      handleStartGeneratedTodayWorkout(workout);
    },
    [handleStartGeneratedTodayWorkout],
  );

  const handleStartQuickWorkoutFromHub = useCallback(() => {
    if (completedWorkouts.length === 0) {
      setIsFirstWorkoutPromptVisible(true);
      return;
    }
    handleStartGeneratedTodayWorkout(
      buildActivationQuickWorkout(completedWorkouts),
    );
  }, [completedWorkouts, handleStartGeneratedTodayWorkout]);

  const handleScheduleNextFromCelebration = useCallback(() => {
    if (!workoutCelebration?.nextWorkoutOffer) {
      return;
    }
    const preview = workoutCelebration.nextWorkoutOffer.preview;
    scheduleNextFromCelebrationRef.current = true;
    setScheduleAgainError(null);
    setScheduleAgainTarget({
      id: preview.id || `next-${Date.now()}`,
      title: preview.title,
      description: preview.description ?? null,
      workoutId: preview.workoutId ?? null,
      jobId: preview.jobId ?? null,
      sourceUrl: preview.sourceUrl ?? null,
      workoutPlan: preview.workoutPlan ?? null,
      metaLeft: preview.metaLeft,
      metaRight: preview.metaRight,
      badgeLabel: preview.badgeLabel ?? null,
      thumbnailUrl: preview.thumbnailUrl ?? null,
      savedWorkoutId: preview.savedWorkoutId ?? null,
      mode: "schedule",
    });
  }, [workoutCelebration?.nextWorkoutOffer]);

  const handleCelebrationDone = useCallback(() => {
    setWorkoutCelebration(null);
    void maybeShowDeferredCommunityJoin();

    const pendingCount = pendingBodyMeasurementCheckinRef.current;
    if (pendingCount != null && currentUser?.id && hasProAccess) {
      pendingBodyMeasurementCheckinRef.current = null;
      void markBodyMeasurementPromptHandled(currentUser.id, pendingCount);
      setBodyMeasurementSheet({ visible: true, isCheckinPrompt: true });
    }
  }, [currentUser?.id, hasProAccess, maybeShowDeferredCommunityJoin]);

  const handleOpenRecoveryFromCelebration = useCallback(() => {
    setWorkoutCelebration(null);
    setActiveTab("saved");
    setHubSubpage("recovery");
  }, []);

  const handleBuildCustomProgram = useCallback(
    async (
      config: CustomProgramConfig,
      options?: {
        existingProgram?: StoredCustomProgramRecord | null;
        generationMode?: CustomProgramGenerationMode;
      },
    ): Promise<CustomProgramBuildResult> => {
      if (!accessToken || !currentUser) {
        throw new Error("You need to be logged in to build a program.");
      }

      const generationMode = options?.generationMode ?? "restart";
      const generationOptions = {
        existingProgram: options?.existingProgram ?? null,
        generationMode,
      };
      const scheduleRequests = buildCustomProgramScheduledWorkouts(
        config,
        generationOptions,
      );
      if (scheduleRequests.length === 0) {
        throw new Error("No workouts were generated for this program.");
      }

      if (currentUser.onboarding) {
        const onboarding = currentUser.onboarding;
        const response = await saveOnboarding(accessToken, {
          age: onboarding.age,
          birth_date: onboarding.birth_date ?? null,
          custom_split_notes: null,
          days_per_week: config.frequency,
          experience_level: config.experienceLevel,
          goals: mergeProgramGoalsIntoOnboarding(onboarding.goals, config.goals),
          available_equipment: config.availableEquipment,
          height_inches: onboarding.height_inches,
          sex: onboarding.sex ?? "prefer_not_to_say",
          training_split: trainingSplitForCustomProgram(config.frequency),
          weight_lbs: onboarding.weight_lbs,
        });
        setCurrentUser((previous) => {
          const merged = mergeProfilePreservingIdentity(
            previous,
            response.profile,
          );
          void storeAuthSession(accessToken, merged);
          return merged;
        });
      }

      const existingProgramRows = scheduledWorkoutsRef.current.filter(
        (row) => row.badge_label === CUSTOM_PROGRAM_BADGE_LABEL,
      );
      for (const row of existingProgramRows) {
        await deleteScheduledWorkout(accessToken, row.id);
        void cancelWorkoutReminder(row.id);
        if (row.calendar_event_id) {
          void deleteCalendarEventForScheduledWorkout(row.calendar_event_id, row.id);
        }
      }

      const createdRows: ScheduledWorkoutRecord[] = [];
      for (const request of scheduleRequests) {
        const scheduled = await createScheduledWorkout(accessToken, request);
        createdRows.push(scheduled);
      }

      setScheduledWorkouts((current) => {
        const existingProgramIds = new Set(
          existingProgramRows.map((row) => row.id),
        );
        const createdIds = new Set(createdRows.map((row) => row.id));
        const withoutDuplicates = current.filter(
          (row) =>
            !createdIds.has(row.id) &&
            !existingProgramIds.has(row.id) &&
            row.badge_label !== CUSTOM_PROGRAM_BADGE_LABEL,
        );
        return [...withoutDuplicates, ...createdRows].sort((left, right) => {
          const dateCompare = left.scheduled_for.localeCompare(right.scheduled_for);
          if (dateCompare !== 0) {
            return dateCompare;
          }
          return (
            (left.scheduled_time_minutes ?? 0) -
            (right.scheduled_time_minutes ?? 0)
          );
        });
      });

      // Avoid trying to queue every notification for a multi-month block at once.
      // The calendar is the source of truth; local reminders are seeded for
      // the nearest sessions so we do not exhaust the platform notification cap.
      for (const row of createdRows.slice(0, 10)) {
        void scheduleWorkoutReminder(row);
      }
      for (const row of createdRows) {
        void handleScheduledWorkoutCreated(row);
      }
      void cancelGymScheduleNudge();
      setScheduledWorkoutsError(null);
      posthog.capture("custom_program_built", {
        duration_weeks: config.durationWeeks,
        frequency: config.frequency,
        generation_mode: generationMode,
        goals: config.goals,
        schedule_mode: config.scheduleMode,
        scheduled_count: createdRows.length,
      });

      return createCustomProgramBuildResult(
        config,
        scheduleRequests,
        generationOptions,
      );
    },
    [accessToken, currentUser, handleScheduledWorkoutCreated],
  );

  const openCustomProgramBuilder = useCallback(
    (mode: CustomProgramGenerationMode) => {
      setCustomProgramGenerationMode(mode);
      setIsAddWorkoutVisible(false);
      setIsCustomProgramVisible(false);
      setIsCustomProgramBuilderVisible(true);
    },
    [],
  );

  const handleOpenCustomProgramBuilder = useCallback(() => {
    if (storedCustomProgram) {
      setIsAddWorkoutVisible(false);
      setIsCustomProgramVisible(true);
      return;
    }
    openCustomProgramBuilder("restart");
  }, [
    openCustomProgramBuilder,
    storedCustomProgram,
  ]);

  const handleDeleteCustomProgram = useCallback(() => {
    if (!accessToken || !currentUser?.id || !storedCustomProgram) {
      return;
    }

    const rowsToDelete = scheduledWorkoutsRef.current.filter(
      (row) =>
        row.badge_label === CUSTOM_PROGRAM_BADGE_LABEL &&
        row.status === "scheduled",
    );
    const previousRows = scheduledWorkoutsRef.current;
    const previousRecord = storedCustomProgram;

    setIsCustomProgramVisible(false);
    setStoredCustomProgram(null);
    setScheduledWorkouts((current) =>
      current.filter((row) => !rowsToDelete.some((item) => item.id === row.id)),
    );
    setScheduledWorkoutsError(null);

    void (async () => {
      try {
        for (const row of rowsToDelete) {
          await deleteScheduledWorkout(accessToken, row.id);
          void cancelWorkoutReminder(row.id);
          if (row.calendar_event_id) {
            void deleteCalendarEventForScheduledWorkout(row.calendar_event_id, row.id);
          }
        }
        await deleteStoredCustomProgramRecord(currentUser.id);
        posthog.capture("custom_program_deleted", {
          scheduled_count: rowsToDelete.length,
        });
      } catch (error) {
        setScheduledWorkouts(previousRows);
        setStoredCustomProgram(previousRecord);
        setIsCustomProgramVisible(true);
        setScheduledWorkoutsError(
          error instanceof Error
            ? error.message
            : "Unable to delete your custom program.",
        );
      }
    })();
  }, [accessToken, currentUser?.id, storedCustomProgram]);

  const handleGenerateCustomProgram = useCallback(
    async (config: CustomProgramConfig): Promise<CustomProgramBuildResult> => {
      if (!isPro) {
        openUpgradePrompt("program_generation");
        throw new Error("Custom programs are part of Fitfo Pro.");
      }
      if (!currentUser?.id) {
        throw new Error("Sign in before building a custom program.");
      }
      const result = await handleBuildCustomProgram(config, {
        existingProgram: storedCustomProgram,
        generationMode: customProgramGenerationMode,
      });
      const record: StoredCustomProgramRecord = {
        ...result,
        builtAt: new Date().toISOString(),
        feedback: null,
      };
      await storeCustomProgramRecord(currentUser.id, record);
      setStoredCustomProgram(record);
      return result;
    },
    [
      currentUser?.id,
      customProgramGenerationMode,
      handleBuildCustomProgram,
      isPro,
      openUpgradePrompt,
      storedCustomProgram,
    ],
  );

  /** One-tap repeat chips for the cardio quick-log setup. */
  const recentCardioSessions = useMemo(
    () => buildRecentCardioSessions(completedWorkouts),
    [completedWorkouts],
  );

  const handleCardioSessionComplete = useCallback(
    async (result: CardioSessionResult) => {
      if (!accessToken || !currentUser?.id) {
        throw new Error("Sign in to log cardio.");
      }

      setIsLogCardioVisible(false);

      const bodyWeightLbs = resolveAthleteWeightLbs(
        currentUser,
        bodyWeightEntries,
      ).weightLbs;

      const log = await createCardioLog(accessToken, {
        modality: result.modality,
        durationMin: result.durationMin,
        distance: result.distance,
        distanceUnit: result.distanceUnit,
        intensity: result.intensity,
        calories: result.calories,
        avgHr: result.avgHr,
        notes: result.notes,
        bodyWeightLbs: bodyWeightLbs ?? undefined,
        metrics: result.metrics,
        route: result.route,
        source: result.source,
      });

      if (result.source === "gps" || result.source === "timer") {
        const distanceMeters =
          result.distance != null && result.distanceUnit != null
            ? result.distance * (result.distanceUnit === "mi" ? 1609.344 : 1000)
            : null;
        void syncCardioWorkoutToAppleHealth({
          modality: normalizeModalityKey(result.modality),
          startedAtMs: result.startedAtMs,
          endedAtMs: result.endedAtMs,
          activeCaloriesKcal: result.calories ?? null,
          distanceMeters,
          indoor: result.source !== "gps",
        });
      }

      const durationSec = Math.max(5, result.activeSeconds);
      const exercises = buildCardioExercises(result);
      const workoutPlan = {
        // Prefer the athlete's own title ("Morning Row") over the modality label.
        title: result.title?.trim() || exercises[0]?.name || "Cardio",
        workout_type: "cardio",
        equipment: [] as string[],
        blocks: [],
        notes: null as string | null,
      };
      const fitfoScoreResult = computeFitFoWorkoutScore({
        exercises,
        durationSec,
        priorWorkouts: completedWorkouts,
        liftSnapshots: latestLiftSnapshots,
        title: workoutPlan.title,
        workoutPlan,
        athlete: buildAthleteScoreContextFromProfile(currentUser),
      });

      const request = buildCardioCompletedWorkoutRequest(result, log, fitfoScoreResult);
      const optimisticId = `optimistic-cardio-${result.startedAtMs}`;
      const optimistic = createOptimisticCardioCompletedWorkout(
        currentUser.id,
        request,
        optimisticId,
      );

      setCompletedWorkouts((current) =>
        dedupeCompletedWorkouts([
          optimistic,
          ...current.filter((record) => record.id !== optimisticId),
        ]),
      );
      refreshLeaderboardAfterWorkout(accessToken);

      const allCompletedOptimistic = dedupeCompletedWorkouts([
        optimistic,
        ...completedWorkouts,
      ]);
      const { streakDays } = resolveCurrentUserStreakDays({
        accessToken,
        completedWorkouts: allCompletedOptimistic,
        leaderboardData:
          (getCachedLeaderboard("score") as LeaderboardResponse | null) ??
          (getCachedLeaderboard("streak") as LeaderboardResponse | null),
        userId: currentUser.id,
      });
      const shouldPromptForReview =
        Boolean(currentUser.id) &&
        durationSec >= 600 &&
        qualifiesForStoreReviewPrompt(1);

      setActiveTab("saved");
      setIsSavedLibraryVisible(false);
      setHubSubpage(null);

      setWorkoutCelebration({
        workout: optimistic,
        durationSec,
        streakDays,
        nextSession: getNextUpcomingScheduledWorkout(scheduledWorkoutsRef.current),
        nextWorkoutOffer: resolveNextWorkoutOffer({
          completedWorkout: optimistic,
          allCompletedWorkouts: allCompletedOptimistic,
          savedWorkouts,
        }),
        promptStoreReview: shouldPromptForReview,
        promptExerciseSuggestion: false,
        customExercisePrefill: [],
        energySummary: energySummaryFromStoredCalories(result.calories),
        appleHealthSync: null,
      });

      const completed = await createCompletedWorkout(accessToken, request);
      setCompletedWorkouts((current) =>
        dedupeCompletedWorkouts([
          completed,
          ...current.filter(
            (record) => record.id !== optimisticId && record.id !== completed.id,
          ),
        ]),
      );
      setCompletedWorkoutsLoaded(true);
      setCompletedWorkoutsError(null);

      trackWorkoutCompleted(
        {
          source: "manual",
          workoutId: completed.id,
          title: completed.title ?? null,
          exerciseCount: completed.exercises?.length ?? null,
          durationSeconds: durationSec,
          difficulty: result.intensity ?? null,
          fitfoScore: fitfoScoreResult?.score ?? null,
          scheduledWorkoutId: null,
        },
        activationAnalyticsContext,
      );

      const allCompleted = dedupeCompletedWorkouts([completed, ...completedWorkouts]);
      const streak = resolveCurrentUserStreakDays({
        accessToken,
        completedWorkouts: allCompleted,
        leaderboardData:
          (getCachedLeaderboard("score") as LeaderboardResponse | null) ??
          (getCachedLeaderboard("streak") as LeaderboardResponse | null),
        userId: currentUser.id,
      });

      setWorkoutCelebration((prev) =>
        prev
          ? {
              ...prev,
              workout: completed,
              durationSec,
              streakDays: streak.streakDays,
              nextSession: getNextUpcomingScheduledWorkout(scheduledWorkoutsRef.current),
              nextWorkoutOffer: resolveNextWorkoutOffer({
                completedWorkout: completed,
                allCompletedWorkouts: allCompleted,
                savedWorkouts,
              }),
            }
          : prev,
      );

      // Cardio belongs in the Wins feed exactly like lifting sessions do —
      // best-effort, never blocks the save/celebration path.
      const distanceMi =
        result.distance != null && result.distance > 0
          ? result.distanceUnit === "km"
            ? result.distance / 1.609344
            : result.distance
          : null;
      const cardioModalityKey = normalizeModalityKey(result.modality);
      void shareCardioWinToCommunity({
        accessToken,
        userId: currentUser.id,
        completedWorkoutId: completed.id,
        title: workoutPlan.title,
        modality: cardioModalityKey,
        durationSec,
        distanceMi,
        streakDays: streak.streakDays,
        source: result.source,
        priorLongestMi: cardioPriorLongestMi(
          completedWorkouts,
          cardioModalityKey,
          completed.id,
        ),
      });

      void scheduleNextWorkoutNudgeIfNeeded({
        rows: scheduledWorkoutsRef.current,
        reason: "completed_workout",
        workoutTitle: completed.title,
        streakDays: streak.streakDays,
        requestPermission: true,
      });
    },
    [
      accessToken,
      activationAnalyticsContext,
      bodyWeightEntries,
      completedWorkouts,
      currentUser,
      latestLiftSnapshots,
      savedWorkouts,
    ],
  );

  const handleFinishWorkout = useCallback(
    async (
      finishedSession?: ActiveSessionPreview,
      selfGrade?: string | null,
      sessionNotes?: string | null,
    ) => {
      const session = finishedSession ?? activeSession;
      // A watch-side finish can be applied long after it happened (the command
      // queues while the phone app is dead) — trust its timestamp over "now".
      const finishedAtMs = Math.max(
        session?.startedAt ?? 0,
        session?.watchFinishedAtMs ?? Date.now(),
      );
      const durationSec = session
        ? Math.round((finishedAtMs - session.startedAt) / 1000)
        : 0;
      // Local score only on the finish path — never await the AI endpoint here
      // (it can take 15s+ and leaves the Finish modal stuck on "Saving…").
      const fitfoScoreResult = session
        ? computeFitFoWorkoutScore({
            exercises: session.exercises,
            durationSec,
            priorWorkouts: completedWorkouts,
            liftSnapshots: latestLiftSnapshots,
            title: session.title,
            workoutId: session.sourceWorkoutId ?? null,
            jobId: session.sourceJobId ?? null,
            workoutPlan: session.workoutPlan ?? null,
            athlete: buildAthleteScoreContextFromProfile(currentUser),
          })
        : null;
      const fitfoScore = fitfoScoreResult?.score ?? null;
      const scheduledWorkoutIdToComplete = session?.scheduledWorkoutId ?? null;
      const finishedCoachKey = session ? String(session.startedAt) : null;
      const shouldCompleteHubTour = hubTourStepRef.current === "finish_workout";
      const completionRatio = session
        ? getWorkoutCompletionRatio(session.exercises)
        : 0;
      const shouldPromptForReview =
        Boolean(currentUser?.id) &&
        session != null &&
        qualifiesForStoreReviewPrompt(completionRatio);
      const shouldPromptExerciseSuggestion =
        hasProAccess &&
        session != null &&
        sessionUsedCustomExercises(session.exercises);

      if (shouldCompleteHubTour) {
        void markHubTourComplete();
      }

      // The watch must SAVE its HealthKit recording for a phone-side finish —
      // mark the outcome before the session teardown triggers the clear.
      if (session) {
        markAppleWatchSessionOutcome(
          appleWatchSessionIdFor(currentUser?.id ?? null, session.startedAt),
          "finished",
        );
      }

      // Drop the in-memory session before awaiting clear so background flushes
      // cannot rewrite disk after discard/finish.
      activeSessionRef.current = null;
      if (currentUser?.id) {
        void clearStoredActiveSession(currentUser.id);
      }

      if (accessToken && session?.workoutGroupId) {
        void leaveWorkoutGroup(accessToken, session.workoutGroupId);
      }

      setActiveSession(null);
      setIsActiveWorkoutVisible(false);
      setActiveTab("saved");
      setIsSavedLibraryVisible(false);
      setHubSubpage(null);
      void cancelRestCompleteCue();
      void cancelWorkoutPausedNudge();
      void LiveWorkoutActivity.end();

      if (finishedCoachKey) {
        const finishedMessages = coachMessagesByStartedAt[finishedCoachKey];
        if (finishedMessages && finishedMessages.length > 0 && currentUser?.id) {
          const workoutTitle = session?.title ?? undefined;
          const convId = String(finishedCoachKey);
          const now = new Date().toISOString();
          const newConv: CoachConversation = {
            id: convId,
            title: workoutTitle?.trim() || `Workout - ${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })}`,
            lastMessagePreview: finishedMessages[finishedMessages.length - 1]?.content.slice(0, 60) ?? "",
            updatedAt: now,
            messages: finishedMessages,
            type: "workout",
            workoutTitle,
          };
          setCoachConversations((prev) => {
            const filtered = prev.filter((c) => c.id !== convId);
            const next = [newConv, ...filtered];
            void writeCoachConversations(currentUser.id, next);
            return next;
          });
        }
        setCoachMessagesByStartedAt((prev) => {
          if (!(finishedCoachKey in prev)) {
            return prev;
          }
          const { [finishedCoachKey]: _removed, ...rest } = prev;
          return rest;
        });
      }

      if (!session || !accessToken) {
        return;
      }

      if (finishingWorkoutStartedAtRef.current === session.startedAt) {
        return;
      }
      finishingWorkoutStartedAtRef.current = session.startedAt;

      // Mirror the finished session into Apple Health. No-op unless the
      // athlete connected it in Settings; runs alongside the backend save so
      // a failure on either side never blocks the other.
      const healthFinishedAtMs = finishedAtMs;
      // workoutPausedAtWallMs is a monotonic-domain stamp; convert before
      // differencing against the wall-clock finish time.
      const healthPausedMs =
        (session.workoutPausedAccumulatorMs ?? 0) +
        (session.workoutPausedAtWallMs != null
          ? Math.max(
              0,
              healthFinishedAtMs - monotonicToWallMs(session.workoutPausedAtWallMs),
            )
          : 0);
      const activeDurationSeconds = Math.max(
        0,
        durationSec - Math.round(healthPausedMs / 1000),
      );
      const bodyWeightLbs = resolveAthleteWeightLbs(
        currentUser,
        bodyWeightEntries,
      ).weightLbs;
      const trimmedSessionNotes = sessionNotes?.trim() || null;
      const workoutRequestOptions = {
        activeDurationSeconds,
        bodyWeightLbs,
        defaultWeightUnit: weightUnitForSystem(unitSystem),
        notes: trimmedSessionNotes,
      };
      const energySummary = buildWorkoutEnergySummary({
        activeDurationSeconds,
        bodyWeightLbs,
        exercises: session.exercises,
        measuredActiveCaloriesKcal: session.watchMetrics?.activeCaloriesKcal ?? null,
      });

      const optimisticId = `optimistic-${session.startedAt}`;
      const optimistic =
        currentUser?.id != null
          ? createOptimisticCompletedWorkoutRecord(
              session,
              currentUser.id,
              selfGrade,
              fitfoScoreResult,
              workoutRequestOptions,
            )
          : null;
      if (optimistic) {
        setCompletedWorkouts((current) =>
          dedupeCompletedWorkouts([
            optimistic,
            ...current.filter((record) => record.id !== optimisticId),
          ]),
        );
        if (accessToken) {
          refreshLeaderboardAfterWorkout(accessToken);
        }
      }

      const remainingScheduled = scheduledWorkoutIdToComplete
        ? scheduledWorkoutsRef.current.filter(
            (item) => item.id !== scheduledWorkoutIdToComplete,
          )
        : scheduledWorkoutsRef.current;
      const celebrationSeed = optimistic;
      if (celebrationSeed) {
        const allCompletedOptimistic = dedupeCompletedWorkouts([
          celebrationSeed,
          ...completedWorkouts,
        ]);
        const { streakDays } = resolveCurrentUserStreakDays({
          accessToken,
          completedWorkouts: allCompletedOptimistic,
          leaderboardData:
            (getCachedLeaderboard("score") as LeaderboardResponse | null) ??
            (getCachedLeaderboard("streak") as LeaderboardResponse | null),
          userId: currentUser?.id ?? null,
        });
        setWorkoutCelebration({
          workout: celebrationSeed,
          durationSec,
          streakDays,
          nextSession: getNextUpcomingScheduledWorkout(remainingScheduled),
          nextWorkoutOffer: resolveNextWorkoutOffer({
            completedWorkout: celebrationSeed,
            allCompletedWorkouts: allCompletedOptimistic,
            savedWorkouts,
          }),
          promptStoreReview: shouldPromptForReview,
          promptExerciseSuggestion: shouldPromptExerciseSuggestion,
          customExercisePrefill: collectCustomExercisesForSuggestion(
            session.exercises,
          ),
          energySummary,
          appleHealthSync: null,
        });
      }

      try {
        // Apple Health must never gate celebration — HealthKit can hang with no timeout.
        const appleHealthPromise: Promise<AppleHealthWorkoutSyncResult> =
          session.appleHealthWorkoutOwner === "watch"
            ? Promise.resolve("saved_on_watch")
            : syncCompletedWorkoutToAppleHealth({
                title: session.title ?? null,
                startedAtMs: session.startedAt,
                endedAtMs: healthFinishedAtMs,
                activeDurationSeconds,
                bodyWeightLbs,
                activeCaloriesKcal: energySummary?.activeCaloriesKcal ?? null,
              });

        const completed = await createCompletedWorkout(
          accessToken,
          buildCompletedWorkoutRequest(
            session,
            selfGrade,
            fitfoScoreResult,
            workoutRequestOptions,
          ),
        );
        const communityContext = session.communityProgrammingContext;
        if (communityContext) {
          const progressionLogs = communityLogsFromSession(session);
          if (progressionLogs.length === 0) {
            console.warn(
              "[community-programming] progression skipped — empty exercise logs",
            );
            setWorkoutProgressionNotice(COMMUNITY_PROGRESSION_FAILED_MESSAGE);
          } else {
            try {
              await completeCommunityWorkout(accessToken, {
                workoutId: communityContext.workoutId,
                programId: communityContext.programId,
                dayIndex: communityContext.dayIndex,
                exercises: progressionLogs,
              });
            } catch (communityError) {
              if (isCommunityProgressionAlreadyAppliedError(communityError)) {
                console.warn(
                  "[community-programming] progression already applied",
                  communityError,
                );
              } else {
                console.warn(
                  "[community-programming] progression update failed",
                  communityError,
                );
                setWorkoutProgressionNotice(
                  communityProgrammingErrorMessage(
                    communityError,
                    COMMUNITY_PROGRESSION_FAILED_MESSAGE,
                  ),
                );
              }
            }
          }
        }
        setCompletedWorkouts((current) =>
          dedupeCompletedWorkouts([
            completed,
            ...current.filter(
              (record) => record.id !== optimisticId && record.id !== completed.id,
            ),
          ]),
        );
        setCompletedWorkoutsLoaded(true);
        setCompletedWorkoutsError(null);
        void loadLatestLiftSnapshots(accessToken);
        trackWorkoutCompleted(
          {
            source: workoutAnalyticsSourceRef.current,
            workoutId: completed.id,
            title: completed.title ?? null,
            exerciseCount: completed.exercises?.length ?? null,
            durationSeconds: durationSec > 0 ? durationSec : null,
            difficulty: selfGrade ?? null,
            fitfoScore: fitfoScore ?? null,
            scheduledWorkoutId: activeSession?.scheduledWorkoutId ?? null,
          },
          activationAnalyticsContext,
        );

        const allCompleted = dedupeCompletedWorkouts([completed, ...completedWorkouts]);
        const { streakDays } = resolveCurrentUserStreakDays({
          accessToken,
          completedWorkouts: allCompleted,
          leaderboardData:
            (getCachedLeaderboard("score") as LeaderboardResponse | null) ??
            (getCachedLeaderboard("streak") as LeaderboardResponse | null),
          userId: currentUser?.id ?? null,
        });
        const nextSession = getNextUpcomingScheduledWorkout(remainingScheduled);
        const nextWorkoutOffer = resolveNextWorkoutOffer({
          completedWorkout: completed,
          allCompletedWorkouts: [completed, ...completedWorkouts],
          savedWorkouts,
        });

        setWorkoutCelebration((prev) => ({
          workout: completed,
          durationSec,
          streakDays,
          nextSession,
          nextWorkoutOffer,
          promptStoreReview: shouldPromptForReview,
          promptExerciseSuggestion: shouldPromptExerciseSuggestion,
          customExercisePrefill: collectCustomExercisesForSuggestion(
            session.exercises,
          ),
          energySummary,
          appleHealthSync: prev?.appleHealthSync ?? null,
        }));
        void appleHealthPromise.then((appleHealthSync) => {
          setWorkoutCelebration((prev) =>
            prev &&
            (prev.workout.id === completed.id || prev.workout.id === optimisticId)
              ? { ...prev, appleHealthSync }
              : prev,
          );
        });

        // Auto-post PRs / notable wins to Community → Wins (best-effort).
        // Use pre-save lift snapshots so "new PR" compares against history.
        void shareSessionWinsToCommunity({
          accessToken,
          userId: currentUser?.id ?? null,
          session,
          completed,
          liftSnapshots: latestLiftSnapshots,
          priorWorkouts: completedWorkouts,
          streakDays,
          durationSec,
        });

        const completedCount = dedupeCompletedWorkouts([
          completed,
          ...completedWorkouts,
        ]).length;
        if (hasProAccess && currentUser?.id) {
          void shouldPromptBodyMeasurementCheckin({
            userId: currentUser.id,
            completedWorkouts: completedCount,
            isPro: hasProAccess,
          }).then((shouldPrompt) => {
            if (shouldPrompt) {
              pendingBodyMeasurementCheckinRef.current = completedCount;
            }
          });
        }

        if (scheduledWorkoutIdToComplete) {
          void cancelWorkoutReminder(scheduledWorkoutIdToComplete);
          void updateScheduledWorkout(accessToken, scheduledWorkoutIdToComplete, {
            status: "completed",
          })
            .then(() => {
              setScheduledWorkouts((prev) =>
                prev.filter((item) => item.id !== scheduledWorkoutIdToComplete),
              );
            })
            .catch(() => {
              // Row may still appear until the next hub refresh patches state.
              void loadScheduledWorkouts(accessToken);
            });
        }
        void scheduleNextWorkoutNudgeIfNeeded({
          rows: remainingScheduled,
          reason: "completed_workout",
          workoutTitle: completed.title,
          streakDays,
          requestPermission: true,
        });
        void schedulePostWorkoutRecoveryReminders({
          workout: completed,
          durationSec,
          requestPermission: true,
        });
        // Push the evening "log it" nudge to tomorrow now that they trained.
        if (coachingMeRef.current?.linked) {
          void syncCoachingLogReminder({
            linked: true,
            coachName:
              coachingMeRef.current.coach?.name ??
              coachingMeRef.current.coach?.brand_name ??
              null,
            trainedToday: true,
          });
        }
        refreshLeaderboardAfterWorkout(accessToken);

        const coachingCtx =
          session.coachingContext ??
          (coachingSessionContextRef.current
            ? {
                programId: coachingSessionContextRef.current.programId,
                week: coachingSessionContextRef.current.week,
                day: coachingSessionContextRef.current.day,
                clientId: coachingSessionContextRef.current.clientId,
              }
            : undefined);
        // Prefer the explicit context set by the plan's "Start" button. When a
        // plan workout is finished via any other route (Workouts tab, scheduled
        // calendar, Library) there's no context, so reconcile by matching the
        // title back to a plan day in the current week — otherwise the Hub plan
        // never flips to "Done" and the coach never sees the session.
        let coachingComplete:
          | { week: number; day: number; name: string; programId: string }
          | null = coachingCtx
          ? {
              week: coachingCtx.week,
              day: coachingCtx.day,
              name:
                coachingSessionContextRef.current?.name?.trim() ||
                session.title,
              programId: coachingCtx.programId,
            }
          : null;
        if (!coachingComplete && !session.communityProgrammingContext) {
          const me = coachingMeRef.current;
          if (me?.program) {
            const matched = findCoachingPlanDayByName(
              me.program,
              me.current_week,
              session.title,
            );
            if (matched) {
              // Always record (server is idempotent for the same week/day). Skipping
              // when a stale recent_sessions row looked "done" left FitFo history
              // completed while Training plan stayed on Up next.
              coachingComplete = {
                week: matched.week,
                day: matched.day,
                name: matched.name,
                programId: matched.program_id,
              };
            }
          }
        }
        coachingSessionContextRef.current = null;
        if (coachingComplete && accessToken) {
          const durationMin = durationSec > 0 ? Math.max(1, Math.round(durationSec / 60)) : undefined;
          const notesPayload = JSON.stringify({
            week: coachingComplete.week,
            day: coachingComplete.day,
            name: coachingComplete.name,
            program_id: coachingComplete.programId,
          });
          // Optimistic hub update so Training plan flips Done before /me returns.
          setCoachingMe((prev) => {
            if (!prev) return prev;
            const key = sessionKeyForCoachingWorkout(
              coachingComplete.week,
              coachingComplete.day,
            );
            const already = (prev.recent_sessions ?? []).some((s) => {
              if (!s.completed_at) return false;
              const meta = parseCoachingSessionNotes(s.notes);
              const week = meta.week ?? coachingComplete.week;
              const day = meta.day ?? s.day;
              return (
                day != null && sessionKeyForCoachingWorkout(week, day) === key
              );
            });
            if (already) return prev;
            return {
              ...prev,
              recent_sessions: [
                {
                  id: `optimistic-${Date.now()}`,
                  day: coachingComplete.day,
                  completed_at: new Date().toISOString(),
                  notes: notesPayload,
                },
                ...(prev.recent_sessions ?? []),
              ],
            };
          });
          void completeCoachingWorkout(accessToken, {
            week: coachingComplete.week,
            day: coachingComplete.day,
            name: coachingComplete.name,
            program_id: coachingComplete.programId,
            duration_min: durationMin,
            started_at: new Date(session.startedAt).toISOString(),
            logs: coachingLogsFromSession(session),
          })
            .then(() => loadCoachingMe(accessToken))
            .catch(() => {
              // Roll back optimistic row if the server rejected the write.
              void loadCoachingMe(accessToken);
            });
        }
      } catch (error) {
        finishingWorkoutStartedAtRef.current = null;
        const raw =
          error instanceof Error ? error.message : "Unable to save your workout log.";
        const message = /foreign key|23503|completed_workouts_workout_id/i.test(raw)
          ? "We couldn't link this session to its original template. Pull to refresh and try finishing again — your sets are still on this device."
          : raw;
        setCompletedWorkoutsError(message);
        Alert.alert(
          "Couldn't save workout",
          `${message}\n\nYour session is still in history on this device. Try again when you're online.`,
        );
      }
    },
    [
      accessToken,
      activeSession,
      activationAnalyticsContext,
      coachingMe,
      coachMessagesByStartedAt,
      completedWorkouts,
      completedWorkoutsLoaded,
      currentUser,
      bodyWeightEntries,
      hasProAccess,
      latestLiftSnapshots,
      loadLatestLiftSnapshots,
      loadCoachingMe,
      loadScheduledWorkouts,
      markHubTourComplete,
      savedWorkouts,
      unitSystem,
    ],
  );

  useEffect(() => {
    if (!workoutCelebration?.promptStoreReview || !currentUser?.id) {
      return;
    }

    const completionRatio = getWorkoutCompletionRatio(
      workoutCelebration.workout.exercises,
    );
    void maybePromptStoreReviewAfterWorkout({
      userId: currentUser.id,
      completionRatio,
      trigger: "workout_completed",
    });
  }, [
    currentUser?.id,
    workoutCelebration?.promptStoreReview,
    workoutCelebration?.workout.id,
  ]);

  const applyAuthenticatedSession = useCallback(
    (profile: UserProfile, token: string) => {
      setAccessToken(token);
      setCurrentUser(profile);
      setAuthPrefillPhone(profile.phone ?? "");
      setAuthPrefillFullName(profile.full_name);
      setAuthError(null);
      setAuthNotice(null);
      setPendingOtpChallenge(null);
      setAuthLandingIndex(0);
      setAuthMode("signup");
      setIsOnboardingReviewVisible(false);
      resetNavigationAfterLogin();
      restorePersistedActiveSession(profile.id);

      if (
        profile.onboarding?.completed_at &&
        profile.username?.trim()
      ) {
        void AsyncStorage.setItem(getV2MigrationDoneKey(profile.id), "1").catch(
          () => undefined,
        );
        setV2MigrationState("done");
      }

      // Mirror the Supabase ↔ RevenueCat mapping to the API. The RC SDK
      // is configured with appUserID = profile.id by useRevenueCat
      // (Purchases.logIn under the hood), and this call gives the
      // backend the corresponding row so webhooks can resolve the user.
      // Fire-and-forget: network hiccups must not block sign-in.
      void syncRevenueCatUser(token).catch((error) => {
        logRevenueCatSyncError("sync-user mapping failed", error);
      });
    },
    [resetNavigationAfterLogin, restorePersistedActiveSession],
  );

  const shouldShowInstagramOnboarding = useCallback(
    (profile: UserProfile) =>
      Boolean(authLandingOnboardingPayload && !profile.onboarding),
    [authLandingOnboardingPayload],
  );

  // Fast path for members who signed up with a coach's code: skip the athlete
  // onboarding carousel, write a minimal onboarding record so the app-access
  // gate is satisfied, then redeem the code (which links the coach and grants
  // Pro). The coaching intake collects the real details once they're in.
  const completeCoachingCodeSignup = useCallback(
    async (profile: UserProfile, token: string) => {
      // Hold the "getting your account ready" screen for the whole flow so the
      // paywall/trial never flashes before the coaching entitlement resolves.
      setIsRedeemingCoachingCode(true);
      // Establish the session up front so any token-driven effects can run.
      applyAuthenticatedSession(profile, token);
      setIsOnboardingReviewVisible(false);
      setPendingInstagramOnboarding(false);
      setPendingProfilePhotoOnboarding(false);
      setAuthLandingOnboardingPayload(null);
      setProposedUsername(null);
      // Minimal onboarding has no username/birthday — seed the done flag now
      // so the v2 What's New wizard never races in before redeem finishes.
      void AsyncStorage.setItem(getV2MigrationDoneKey(profile.id), "1").catch(
        () => undefined,
      );
      setV2MigrationState("done");

      let updated: UserProfile = profile;
      try {
        // Minimal onboarding so `currentUser.onboarding` is set and the gate opens.
        try {
          if (!profile.onboarding) {
            const response = await saveOnboarding(
              token,
              CODE_SIGNUP_MINIMAL_ONBOARDING,
            );
            updated = response.profile;
          }
        } catch (error) {
          console.warn("code-signup minimal onboarding failed", error);
        }

        // Skip the App Store review ask + community-join step for this fast path.
        void markOnboardingReviewCompleted(updated.id);

        const code = codeSignupCodeRef.current;
        if (code) {
          try {
            const { coachName } = await redeemCodeWithFallback(code, token);
            // Unlock before hub/Pro state lands — otherwise clearing
            // isRedeemingCoachingCode can flash the FitFo Pro paywall.
            unlockAppAfterCoachingRedeem(updated.id);
            void clearPendingClaimCode();
            posthog.capture("coaching_code_signup_redeemed", {
              user_id: updated.id,
            });
            // Refresh the profile so the server-computed Pro bypass applies, then
            // load coaching state so the intake gate shows immediately.
            try {
              const refreshed = await getCurrentUser(token);
              updated = mergeProfilePreservingIdentity(
                updated,
                refreshed.profile,
              );
            } catch {
              // Non-fatal: the grant still applies on the next profile refresh.
            }
            await loadCoachingMe(token);
            await refetchCoachingHubAsync();
            setLowTierCommunityProgramReady(false);
            setCoachingSection("today");
            // Land on Workouts so the coach-tab tip can point at the icon
            // (Coaching member shell hides the bottom nav).
            setActiveTab("saved");
            setPendingCoachProUnlock({ coachName });
          } catch (error) {
            void clearPendingClaimCode();
            console.warn("code-signup redeem failed", error);
            Alert.alert(
              "That code didn't work",
              "We couldn't find that coaching code. You're all set up — you can add your code any time from the Coaching tab.",
            );
          }
        }

        codeSignupActiveRef.current = false;
        codeSignupCodeRef.current = null;
        await storeAuthSession(token, updated);
        applyAuthenticatedSession(updated, token);
        return updated;
      } finally {
        setIsRedeemingCoachingCode(false);
      }
    },
    [
      applyAuthenticatedSession,
      loadCoachingMe,
      posthog,
      redeemCodeWithFallback,
      refetchCoachingHubAsync,
      unlockAppAfterCoachingRedeem,
    ],
  );

  const finalizeAuthSession = useCallback(
    async (
      profile: UserProfile,
      token: string,
      authIntent: OtpIntent | "oauth" = "oauth",
    ) => {
      // The coaching-code path sets this ref before any provider (Apple/Google
      // pass "oauth", phone/email pass "signup"), so key off the ref, not the
      // intent, to cover every sign-up method.
      if (codeSignupActiveRef.current) {
        return await completeCoachingCodeSignup(profile, token);
      }

      if (
        authIntent === "signup" &&
        shouldShowInstagramOnboarding(profile)
      ) {
        await storeAuthSession(token, profile);
        applyAuthenticatedSession(profile, token);
        setIsOnboardingReviewVisible(false);
        setPendingProfilePhotoOnboarding(false);
        setPendingInstagramOnboarding(true);
        return profile;
      }

      const updated =
        authIntent === "login" || profile.onboarding
          ? profile
          : await applyAuthLandingOnboarding(profile, token);
      await storeAuthSession(token, updated);
      applyAuthenticatedSession(updated, token);
      setIsOnboardingReviewVisible(false);
      setPendingInstagramOnboarding(false);
      setPendingProfilePhotoOnboarding(false);
      if (
        updated.onboarding &&
        !profile.onboarding &&
        !(await isOnboardingReviewCompleted(updated.id))
      ) {
        setPendingOnboardingReview(true);
      }
      return updated;
    },
    [
      applyAuthLandingOnboarding,
      applyAuthenticatedSession,
      completeCoachingCodeSignup,
      shouldShowInstagramOnboarding,
    ],
  );

  const handleRejectedAuthSession = useCallback(() => {
    const fallbackPhone = currentUser?.phone || authPrefillPhone;
    void clearAuthSession().catch(() => undefined);
    setAccessToken(null);
    setCurrentUser(null);
    setPendingInstagramOnboarding(false);
    setPendingProfilePhotoOnboarding(false);
    setIsOnboardingReviewVisible(false);
    setIsInstagramSubmitting(false);
    setInstagramError(null);
    setPendingOtpChallenge(null);
    setAuthMode("login");
    setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX);
    setAuthNotice(null);
    setAuthError("Your session expired. Please log in again.");
    if (fallbackPhone) {
      setAuthPrefillPhone(fallbackPhone);
    }
  }, [authPrefillPhone, currentUser?.phone]);

  const handleUpdateFitnessProfile = useCallback(
    async (payload: SaveOnboardingRequest) => {
      if (!accessToken) {
        throw new Error("You need to be signed in to update your fitness profile.");
      }

      try {
        const response = await saveOnboarding(accessToken, payload);
        let mergedProfile: UserProfile | null = null;
        setCurrentUser((previous) => {
          mergedProfile = mergeProfilePreservingIdentity(
            previous,
            response.profile,
          );
          return mergedProfile;
        });
        // Assertion needed: the updater above runs synchronously, but TS's
        // flow analysis concludes mergedProfile is still null past the callback.
        const merged = mergedProfile as UserProfile | null;
        if (merged) {
          await storeAuthSession(accessToken, merged);
          if (merged.username?.trim() && merged.onboarding?.birth_date) {
            await AsyncStorage.setItem(
              getV2MigrationDoneKey(merged.id),
              "1",
            ).catch(() => undefined);
            setV2MigrationState("done");
          }
        }
        posthog.capture("onboarding_updated", {
          source: "fitness_profile",
          user_id: response.profile.id,
        });
        await loadBodyWeightEntries(accessToken);
        await loadBodyProgressData(accessToken);
      } catch (error) {
        if (isRejectedAuthSessionError(error)) {
          handleRejectedAuthSession();
          throw new Error("Your session expired. Please log in again.");
        }
        throw error;
      }
    },
    [accessToken, handleRejectedAuthSession, loadBodyProgressData, loadBodyWeightEntries, posthog],
  );

  const handleUpdateFitnessProfileInstagram = useCallback(
    async (
      handle: string,
      instagramStatus?: "none" | "valid" | "invalid" | "unavailable",
    ) => {
      if (!accessToken) {
        throw new Error("You need to be signed in to update your Instagram.");
      }

      try {
        const response = await saveInstagramHandle(accessToken, {
          instagram_handle: handle,
          instagram_status: instagramStatus,
        });
        const nextProfile = {
          ...response.profile,
          instagram_handle: response.profile.instagram_handle ?? handle,
        };
        await storeAuthSession(accessToken, nextProfile);
        setCurrentUser(nextProfile);
        posthog.capture("instagram_handle_updated", {
          user_id: response.profile.id,
          instagram_handle: handle,
          source: "fitness_profile",
        });
      } catch (error) {
        if (isRejectedAuthSessionError(error)) {
          handleRejectedAuthSession();
          throw new Error("Your session expired. Please log in again.");
        }
        throw error;
      }
    },
    [accessToken, handleRejectedAuthSession],
  );

  // Wizard username save: unlike `handleSaveUsername` (which owns the standalone
  // UsernameScreen's own error state), this rejects on failure so the wizard
  // keeps the user on the step and surfaces the message.
  const handleV2SaveUsername = useCallback(
    async (username: string) => {
      if (!accessToken) {
        throw new Error("You need to be signed in to claim a username.");
      }
      const response = await saveUsername(accessToken, { username });
      await storeAuthSession(accessToken, response.profile);
      setCurrentUser(response.profile);
      posthog.capture("username_created", {
        user_id: response.profile.id,
        username: response.profile.username ?? username,
        source: "v2_migration",
      });
    },
    [accessToken],
  );

  const handleCompleteV2Migration = useCallback(async () => {
    const profileId = currentUser?.id;
    if (profileId) {
      void AsyncStorage.setItem(getV2MigrationDoneKey(profileId), "1").catch(
        () => undefined,
      );
      posthog.capture("v2_migration_completed", { user_id: profileId });
    }
    // Flip the gate immediately so the wizard unmounts and the app proceeds.
    setV2MigrationState("done");
    // Per-step saves already refreshed `currentUser`; pull once more so any
    // server-derived fields stay in sync. Best-effort.
    if (accessToken) {
      try {
        const response = await getCurrentUser(accessToken);
        setCurrentUser((previous) => {
          const merged = mergeProfilePreservingIdentity(
            previous,
            response.profile,
          );
          void storeAuthSession(accessToken, merged);
          return merged;
        });
      } catch {
        // ignore — the wizard's own saves already updated the profile.
      }
    }
  }, [accessToken, currentUser?.id]);

  const completeSignupOnboardingAfterInstagram = useCallback(async (
    profileOverride?: UserProfile,
  ) => {
    const baseProfile = profileOverride ?? currentUser;
    if (!accessToken || !baseProfile) {
      return;
    }

    setIsInstagramSubmitting(true);
    setInstagramError(null);

    try {
      const finalProfile = await applyAuthLandingOnboarding(
        baseProfile,
        accessToken,
      );
      const mergedProfile: UserProfile = {
        ...finalProfile,
        avatar_url: finalProfile.avatar_url ?? baseProfile.avatar_url ?? null,
        instagram_handle:
          finalProfile.instagram_handle ?? baseProfile.instagram_handle ?? null,
        instagram_status:
          finalProfile.instagram_status ?? baseProfile.instagram_status ?? null,
      };
      await storeAuthSession(accessToken, mergedProfile);
      setCurrentUser(mergedProfile);
      // A freshly-onboarded v2 user already provided everything — mark the
      // migration done so the welcome/re-ask wizard never shows for them.
      void AsyncStorage.setItem(
        getV2MigrationDoneKey(finalProfile.id),
        "1",
      ).catch(() => undefined);
      setV2MigrationState("done");
      setIsOnboardingReviewVisible(false);
      setPendingInstagramOnboarding(false);
      setPendingProfilePhotoOnboarding(false);
      // Offer-build phase after carousel stories — always surface post-signup.
      if (!(await isOnboardingReviewCompleted(finalProfile.id))) {
        setPendingOnboardingReview(true);
      }
    } catch (error) {
      if (isRejectedAuthSessionError(error)) {
        handleRejectedAuthSession();
        return;
      }
      setInstagramError(
        error instanceof Error
          ? error.message
          : "Unable to finish setup right now.",
      );
    } finally {
      setIsInstagramSubmitting(false);
    }
  }, [
    accessToken,
    applyAuthLandingOnboarding,
    currentUser,
    handleRejectedAuthSession,
  ]);

  const advanceToProfilePhotoOnboarding = useCallback(() => {
    setInstagramError(null);
    setIsInstagramSubmitting(false);
    setPendingInstagramOnboarding(false);
    setPendingProfilePhotoOnboarding(true);
  }, []);

  const handleBackFromInstagramOnboarding = useCallback(() => {
    setInstagramError(null);
    setIsInstagramSubmitting(false);
    setPendingInstagramOnboarding(false);
    setPendingProfilePhotoOnboarding(false);
    setIsOnboardingReviewVisible(true);
    setAuthMode("signup");
    setAuthError(null);
    setAuthNotice(null);
    setPendingOtpChallenge(null);
    setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX - 1);
  }, []);

  const handleBackFromProfilePhotoOnboarding = useCallback(() => {
    setPendingProfilePhotoOnboarding(false);
    setPendingInstagramOnboarding(true);
  }, []);

  const handleCompleteAuthLandingReview = useCallback(() => {
    setAuthError(null);
    setAuthNotice(null);
    setIsOnboardingReviewVisible(false);
    setPendingProfilePhotoOnboarding(false);
    setPendingInstagramOnboarding(true);
    setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX - 1);
  }, []);

  const handleSelectModeFromOnboardingReview = useCallback(
    (mode: Exclude<AuthMode, "otp">) => {
      setAuthMode(mode);
      setPendingOtpChallenge(null);
      setAuthError(null);
      setAuthNotice(null);
      setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX);
      if (mode === "login") {
        setAuthLandingOnboardingPayload(null);
        setProposedUsername(null);
        setSignupOnboardingFromLogin(false);
      }
    },
    [],
  );

  const handleInstagramOnboardingContinue = useCallback(
    async (
      handle: string,
      instagramStatus?: "none" | "valid" | "invalid" | "unavailable",
    ) => {
      if (!accessToken || !currentUser) {
        setInstagramError("You need to be signed in to save your Instagram handle.");
        return;
      }

      setIsInstagramSubmitting(true);
      setInstagramError(null);

      try {
        const response = await saveInstagramHandle(accessToken, {
          instagram_handle: handle,
          instagram_status: instagramStatus,
        });
        const nextProfile: UserProfile = {
          ...response.profile,
          instagram_handle: response.profile.instagram_handle ?? handle,
          instagram_status:
            instagramStatus ?? response.profile.instagram_status ?? null,
        };
        setCurrentUser(nextProfile);
        await storeAuthSession(accessToken, nextProfile);
        posthog.capture("instagram_handle_added", {
          user_id: nextProfile.id,
          instagram_handle: handle,
        });
        advanceToProfilePhotoOnboarding();
      } catch (error) {
        if (isRejectedAuthSessionError(error)) {
          handleRejectedAuthSession();
          return;
        }
        setInstagramError(instagramHandleSaveErrorMessage(error));
        setIsInstagramSubmitting(false);
      }
    },
    [
      accessToken,
      advanceToProfilePhotoOnboarding,
      currentUser,
      handleRejectedAuthSession,
    ],
  );

  const handleInstagramOnboardingSkip = useCallback(() => {
    if (!accessToken || !currentUser) {
      return;
    }

    posthog.capture("instagram_handle_skipped", { user_id: currentUser.id });
    advanceToProfilePhotoOnboarding();
  }, [
    accessToken,
    advanceToProfilePhotoOnboarding,
    currentUser,
  ]);

  const handleProfilePhotoOnboardingContinue = useCallback(async () => {
    if (!accessToken || !currentUser || isAvatarBusy) {
      return;
    }
    // Profile photo is optional — allow continuing (skipping) without one.
    posthog.capture("onboarding_profile_photo_continued", {
      user_id: currentUser.id,
      has_photo: Boolean(currentUser.avatar_url?.trim()),
    });
    await completeSignupOnboardingAfterInstagram();
  }, [
    accessToken,
    completeSignupOnboardingAfterInstagram,
    currentUser,
    isAvatarBusy,
  ]);

  useEffect(() => {
    const openPasswordResetFromUrl = (url: string | null) => {
      if (!url || !isPasswordResetUrl(url)) {
        return;
      }
      const token = parsePasswordResetToken(url);
      if (!token) {
        return;
      }
      setPasswordResetToken(token);
      setAuthMode("login");
      setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX);
      setAuthError(null);
      setAuthNotice(null);
      setPendingOtpChallenge(null);
    };

    void Linking.getInitialURL().then(openPasswordResetFromUrl);
    const subscription = Linking.addEventListener("url", ({ url }) => {
      openPasswordResetFromUrl(url);
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const captureClaimCodeFromUrl = async (url: string | null) => {
      if (!url || !isClaimCodeRedeemUrl(url)) {
        return;
      }
      const code = parseClaimCodeFromUrl(url);
      if (!code) {
        return;
      }
      const username = parseClaimUsernameFromUrl(url);
      await storePendingClaimCode(code, username);
      if (username) {
        setProposedUsername(username);
      }
      if (accessToken) {
        void redeemPendingClaimCode();
      }
    };

    void Linking.getInitialURL().then((url) => {
      void captureClaimCodeFromUrl(url);
    });
    const subscription = Linking.addEventListener("url", ({ url }) => {
      void captureClaimCodeFromUrl(url);
    });
    return () => subscription.remove();
  }, [accessToken, redeemPendingClaimCode]);

  useEffect(() => {
    void readPendingClaimUsername().then((username) => {
      if (username) {
        setProposedUsername(username);
      }
    });
  }, []);

  useEffect(() => {
    if (!accessToken || !isAuthReady) {
      return;
    }
    void redeemPendingClaimCode();
  }, [accessToken, isAuthReady, redeemPendingClaimCode]);

  useEffect(() => {
    const captureAttribution = (url: string | null | undefined) => {
      void captureSignupAttributionFromUrl(url);
    };
    void Linking.getInitialURL().then(captureAttribution);
    const subscription = Linking.addEventListener("url", ({ url }) => {
      captureAttribution(url);
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let isMounted = true;
    const AUTH_BOOTSTRAP_TIMEOUT_MS = 12_000;

    const bootstrapAuth = async () => {
      setAuthSubmittingMode("bootstrap");
      let storedSession: Awaited<ReturnType<typeof getStoredAuthSession>> = null;

      const restoreSession = async () => {
        storedSession = await getStoredAuthSession();
        if (!storedSession?.accessToken) {
          // No athlete session — a coach may still be signed in on their own
          // track. Restore it so they land back on their dashboard.
          const storedCoach = await getStoredCoachSession();
          if (isMounted) {
            setCurrentUser(null);
            if (storedCoach) {
              setCoachSession(storedCoach);
            }
          }
          return;
        }

        const response = await getCurrentUser(storedSession.accessToken);
        await storeAuthSession(storedSession.accessToken, response.profile);

        if (isMounted) {
          applyAuthenticatedSession(response.profile, storedSession.accessToken);
          posthog.identify(response.profile.id, {
            $set: { name: response.profile.full_name, phone: response.profile.phone },
          });
        }
      };

      try {
        await Promise.race([
          restoreSession(),
          new Promise<never>((_, reject) => {
            setTimeout(
              () => reject(new Error("auth_bootstrap_timeout")),
              AUTH_BOOTSTRAP_TIMEOUT_MS,
            );
          }),
        ]);
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.status === 401 &&
          isRejectedAuthSessionError(error)
        ) {
          await clearAuthSession().catch(() => undefined);
        }

        if (isMounted) {
          // Timeout / network: prefer cached profile over hanging on a dark loader.
          if (
            !storedSession &&
            error instanceof Error &&
            error.message === "auth_bootstrap_timeout"
          ) {
            storedSession = await getStoredAuthSession().catch(() => null);
          }

          if (
            storedSession?.accessToken &&
            storedSession.profile &&
            !(
              error instanceof ApiError &&
              error.status === 401 &&
              isRejectedAuthSessionError(error)
            )
          ) {
            applyAuthenticatedSession(
              storedSession.profile,
              storedSession.accessToken,
            );
            posthog.identify(storedSession.profile.id, {
              $set: {
                name: storedSession.profile.full_name,
                phone: storedSession.profile.phone,
              },
            });
            return;
          }

          setAccessToken(null);
          setCurrentUser(null);
          if (
            !(error instanceof ApiError && error.status === 401) &&
            !(error instanceof Error && error.message === "auth_bootstrap_timeout")
          ) {
            setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX);
            reportAuthError(
              error,
              "Unable to restore your session right now.",
              setAuthError,
              () => setIsServerUnavailableModalVisible(true),
            );
          }
        }
      } finally {
        if (isMounted) {
          setAuthSubmittingMode(null);
          setIsAuthReady(true);
        }
      }
    };

    void bootstrapAuth();

    return () => {
      isMounted = false;
    };
  }, [applyAuthenticatedSession]);

  const handleStartSignupOnboarding = useCallback((phone?: string) => {
    // Starting the athlete onboarding carousel means they're not using the
    // coaching-code fast path; clear it so their answers aren't skipped.
    codeSignupActiveRef.current = false;
    codeSignupCodeRef.current = null;
    setSignupOnboardingFromLogin(true);
    setAuthLandingIndex(SIGNUP_INTRO_SLIDE_INDEX);
    setAuthMode("signup");
    setPendingOtpChallenge(null);
    setAuthError(null);
    setAuthNotice(null);
    setAuthLandingOnboardingPayload(null);
    setAuthPrefillFullName("");
    setProposedUsername(null);
    if (phone) {
      setAuthPrefillPhone(phone);
    }
  }, []);

  const handleBeginSignupOnboarding = useCallback(() => {
    codeSignupActiveRef.current = false;
    codeSignupCodeRef.current = null;
    setAuthMode("signup");
    setSignupOnboardingFromLogin(false);
    setAuthError(null);
    setAuthNotice(null);
  }, []);

  const handleSelectCoachingCode = useCallback(() => {
    setAuthError(null);
    setAuthNotice(null);
    setCoachingCodeEntryVisible(true);
  }, []);

  // Code entered → jump straight to the auth slide (name + provider), skipping
  // the onboarding carousel. The code is stashed and redeemed after auth.
  const handleCoachingCodeContinue = useCallback((code: string) => {
    codeSignupCodeRef.current = code;
    codeSignupActiveRef.current = true;
    setCoachingCodeEntryVisible(false);
    setAuthLandingOnboardingPayload(null);
    setProposedUsername(null);
    setSignupOnboardingFromLogin(false);
    setAuthMode("signup");
    setAuthError(null);
    setAuthNotice(null);
    setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX);
  }, []);

  const handleCoachingCodeBack = useCallback(() => {
    codeSignupActiveRef.current = false;
    codeSignupCodeRef.current = null;
    setCoachingCodeEntryVisible(false);
  }, []);

  const handleShowLogin = useCallback((notice?: string, phone?: string) => {
    setSignupOnboardingFromLogin(false);
    setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX);
    setAuthMode("login");
    setPendingOtpChallenge(null);
    setAuthError(null);
    setAuthNotice(notice || null);
    setAuthLandingOnboardingPayload(null);
    setAuthPrefillFullName("");
    if (phone) {
      setAuthPrefillPhone(phone);
    }
  }, []);

  const beginOtpChallenge = useCallback(
    async ({
      intent,
      phone,
      fullName,
      countryCode,
      smsMarketingConsent,
    }: {
      intent: OtpIntent;
      phone: string;
      fullName: string | null;
      countryCode?: string | null;
      smsMarketingConsent?: boolean;
    }) => {
      const body: SendOtpRequest = {
        phone,
        intent,
        ...(countryCode ? { country_code: countryCode } : {}),
      };
      if (intent === "signup") {
        body.full_name = (fullName ?? "").trim();
        body.sms_marketing_consent = smsMarketingConsent === true;
      }
      const response = await sendOtp(body);

      setPendingOtpChallenge({
        intent,
        phone: response.normalized_phone,
        countryCode: countryCode ?? null,
        fullName: intent === "signup" ? (fullName ?? "").trim() || null : null,
        sentAt: Date.now(),
        ...(intent === "signup"
          ? { smsMarketingConsent: smsMarketingConsent === true }
          : {}),
      });
      setAuthMode("otp");
      setAuthNotice(response.message);
    },
    [],
  );

  const handleAppleSignIn = useCallback(async () => {
    setAuthSubmittingMode("apple");
    setAuthError(null);
    setAuthNotice(null);

    try {
      const credential = await signInWithApple();
      if (!credential) {
        // User dismissed the Apple sheet — silent no-op.
        return;
      }

      const response = await appleSignIn({
        identity_token: credential.identityToken,
        raw_nonce: credential.rawNonce,
        full_name: credential.fullName ?? undefined,
        email: credential.email ?? undefined,
      });

      const profile = await finalizeAuthSession(
        response.profile,
        response.access_token,
      );
      posthog.identify(profile.id, {
        $set: { name: profile.full_name, phone: profile.phone },
        $set_once: {
          first_sign_in_date: new Date().toISOString(),
          signed_up_at: profile.created_at ?? new Date().toISOString(),
        },
      });
      posthog.capture("apple_sign_in_completed", { user_id: profile.id });
    } catch (error) {
      reportAuthError(
        error,
        "Unable to sign in with Apple right now.",
        setAuthError,
        () => setIsServerUnavailableModalVisible(true),
      );
    } finally {
      setAuthSubmittingMode(null);
    }
  }, [finalizeAuthSession]);

  const handleGoogleSignIn = useCallback(async () => {
    // Don't mark submitting until after the Google UI finishes — presenting a
    // loading state underneath the auth sheet can cancel / break the flow.
    setAuthError(null);
    setAuthNotice(null);

    try {
      const credential = await signInWithGoogle();
      if (!credential) {
        // User dismissed the Google sheet — silent no-op.
        return;
      }

      setAuthSubmittingMode("google");
      const response = await googleSignIn({
        id_token: credential.idToken,
      });

      const profile = await finalizeAuthSession(
        response.profile,
        response.access_token,
      );
      posthog.identify(profile.id, {
        $set: { name: profile.full_name, phone: profile.phone },
        $set_once: {
          first_sign_in_date: new Date().toISOString(),
          signed_up_at: profile.created_at ?? new Date().toISOString(),
        },
      });
      posthog.capture("google_sign_in_completed", { user_id: profile.id });
    } catch (error) {
      // Whatever went wrong — browser OAuth, native SDK, network, backend —
      // never surface a raw error (or crash): one friendly retry message.
      if (isAuthInfrastructureError(error)) {
        setAuthError(null);
        setIsServerUnavailableModalVisible(true);
      } else {
        setAuthError(GOOGLE_SIGN_IN_UNAVAILABLE_MESSAGE);
      }
    } finally {
      setAuthSubmittingMode(null);
    }
  }, [finalizeAuthSession]);

  const handleEmailSignup = useCallback(
    async (fullName: string, email: string, password: string) => {
      setAuthSubmittingMode("email");
      setAuthError(null);
      setAuthNotice(null);
      setAuthPrefillFullName(fullName);

      // Legacy immediate signup (no email verification). Kept as the fallback
      // so turning EMAIL_OTP_ENABLED off server-side can never brick signup.
      const legacyDirectSignup = async () => {
        const response = await emailSignup({
          full_name: fullName,
          email,
          password,
        });
        const profile = await finalizeAuthSession(
          response.profile,
          response.access_token,
          "signup",
        );
        posthog.identify(profile.id, {
          $set: { name: profile.full_name, email: profile.email },
          $set_once: {
            first_sign_in_date: new Date().toISOString(),
            signed_up_at: profile.created_at ?? new Date().toISOString(),
          },
        });
        posthog.capture("email_sign_up_completed", { user_id: profile.id });
        void applySignupAttributionToPostHog(profile.id);
      };

      try {
        try {
          const response = await sendEmailOtp({
            email,
            intent: "signup",
            full_name: fullName,
          });
          setPendingOtpChallenge({
            intent: "signup",
            phone: response.email,
            countryCode: null,
            fullName: fullName.trim() || null,
            sentAt: Date.now(),
            channel: "email",
            password,
          });
          setAuthMode("otp");
          setAuthNotice(response.message);
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) {
            // Email OTP is disabled server-side — sign up without verification.
            await legacyDirectSignup();
            return;
          }
          throw error;
        }
      } catch (error) {
        reportAuthError(
          error,
          "Unable to create your account right now.",
          setAuthError,
          () => setIsServerUnavailableModalVisible(true),
        );
      } finally {
        setAuthSubmittingMode(null);
      }
    },
    [finalizeAuthSession],
  );

  const handleEmailLogin = useCallback(
    async (email: string, password: string) => {
      setAuthSubmittingMode("email");
      setAuthError(null);
      setAuthNotice(null);

      try {
        const response = await emailLogin({ email, password });
        const profile = await finalizeAuthSession(
          response.profile,
          response.access_token,
          "login",
        );
        posthog.identify(profile.id, {
          $set: { name: profile.full_name, email: profile.email },
        });
        posthog.capture("email_sign_in_completed", { user_id: profile.id });
      } catch (error) {
        reportAuthError(
          error,
          "Invalid email or password.",
          setAuthError,
          () => setIsServerUnavailableModalVisible(true),
        );
      } finally {
        setAuthSubmittingMode(null);
      }
    },
    [finalizeAuthSession],
  );

  const handleEmailLoginWithCode = useCallback(
    async (email: string) => {
      const cleaned = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
        setAuthError("Enter a valid email to receive a sign-in code.");
        return;
      }

      setAuthSubmittingMode("email");
      setAuthError(null);
      setAuthNotice(null);

      try {
        const response = await sendEmailOtp({
          email: cleaned,
          intent: "login",
        });
        setPendingOtpChallenge({
          intent: "login",
          phone: response.email,
          countryCode: null,
          fullName: null,
          sentAt: Date.now(),
          channel: "email",
        });
        setAuthMode("otp");
        setAuthNotice(response.message);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          setAuthError(
            "Email code sign-in isn't available right now. Use your password instead.",
          );
          return;
        }
        reportAuthError(
          error,
          "Unable to send a sign-in code.",
          setAuthError,
          () => setIsServerUnavailableModalVisible(true),
        );
      } finally {
        setAuthSubmittingMode(null);
      }
    },
    [],
  );

  const handleRequestPasswordReset = useCallback(async (emailOrUsername: string) => {
    setAuthSubmittingMode("password_reset_request");
    setAuthError(null);
    setAuthNotice(null);

    try {
      const cleaned = emailOrUsername.trim().toLowerCase();
      const response = await requestPasswordReset(
        cleaned.includes("@")
          ? { email: cleaned }
          : { username: cleaned.replace(/^@/, "") },
      );
      setAuthNotice(response.message);
    } catch (error) {
      reportAuthError(
        error,
        "Unable to send a reset email right now.",
        setAuthError,
        () => setIsServerUnavailableModalVisible(true),
      );
    } finally {
      setAuthSubmittingMode(null);
    }
  }, []);

  const handleResetPassword = useCallback(
    async (token: string, password: string) => {
      setAuthSubmittingMode("password_reset");
      setAuthError(null);
      setAuthNotice(null);

      try {
        const response = await resetPassword({ token, password });
        setPasswordResetToken(null);
        const profile = await finalizeAuthSession(
          response.profile,
          response.access_token,
          "login",
        );
        posthog.identify(profile.id, {
          $set: { name: profile.full_name, email: profile.email },
        });
        posthog.capture("password_reset_completed", { user_id: profile.id });
      } catch (error) {
        reportAuthError(
          error,
          "Unable to reset your password. Request a new link and try again.",
          setAuthError,
          () => setIsServerUnavailableModalVisible(true),
        );
      } finally {
        setAuthSubmittingMode(null);
      }
    },
    [finalizeAuthSession],
  );

  const handleUsernameSignup = useCallback(
    async (fullName: string, username: string, password: string) => {
      setAuthSubmittingMode("username");
      setAuthError(null);
      setAuthNotice(null);
      setAuthPrefillFullName(fullName);

      try {
        const response = await passwordSignup({
          full_name: fullName,
          username,
          password,
        });
        const profile = await finalizeAuthSession(
          response.profile,
          response.access_token,
          "signup",
        );
        posthog.identify(profile.id, {
          $set: { name: profile.full_name, username: profile.username ?? null },
          $set_once: {
            first_sign_in_date: new Date().toISOString(),
            signed_up_at: profile.created_at ?? new Date().toISOString(),
          },
        });
        posthog.capture("username_sign_up_completed", { user_id: profile.id });
        void applySignupAttributionToPostHog(profile.id);
      } catch (error) {
        reportAuthError(
          error,
          "Unable to create your account right now.",
          setAuthError,
          () => setIsServerUnavailableModalVisible(true),
        );
      } finally {
        setAuthSubmittingMode(null);
      }
    },
    [finalizeAuthSession],
  );

  const handleUsernameLogin = useCallback(
    async (username: string, password: string) => {
      setAuthSubmittingMode("username");
      setAuthError(null);
      setAuthNotice(null);

      try {
        const response = await passwordLogin({ username, password });
        const profile = await finalizeAuthSession(
          response.profile,
          response.access_token,
          "login",
        );
        posthog.identify(profile.id, {
          $set: { name: profile.full_name, username: profile.username ?? null },
        });
        posthog.capture("username_sign_in_completed", { user_id: profile.id });
      } catch (error) {
        reportAuthError(
          error,
          "Invalid username or password.",
          setAuthError,
          () => setIsServerUnavailableModalVisible(true),
        );
      } finally {
        setAuthSubmittingMode(null);
      }
    },
    [finalizeAuthSession],
  );

  const handleLogin = useCallback(
    async ({ phone, country_code }: PhoneAuthInput) => {
      setAuthSubmittingMode("login");
      setAuthError(null);
      setAuthNotice(null);
      setAuthPrefillPhone(phone);

      try {
        const response = await checkAccountStatus(phone, country_code);
        setAuthPrefillPhone(response.normalized_phone);

        if (!response.exists) {
          handleStartSignupOnboarding(response.normalized_phone);
          posthog.capture("signup_onboarding_started_from_login");
          return;
        }

        await beginOtpChallenge({
          intent: "login",
          phone: response.normalized_phone,
          fullName: null,
          countryCode: country_code,
        });
        posthog.capture("login_initiated");
      } catch (error) {
        reportAuthError(
          error,
          "Unable to send the login code.",
          setAuthError,
          () => setIsServerUnavailableModalVisible(true),
        );
      } finally {
        setAuthSubmittingMode(null);
      }
    },
    [beginOtpChallenge, handleStartSignupOnboarding, posthog],
  );

  const handleCreateAccount = useCallback(
    async (
      fullName: string,
      { phone, country_code, sms_marketing_consent }: PhoneAuthInput,
      inviteCode?: string,
    ) => {
      setAuthSubmittingMode("signup");
      setAuthError(null);
      setAuthNotice(null);
      setAuthPrefillFullName(fullName);
      // Hold the code through the OTP step; applied after the account exists.
      const trimmedInvite = inviteCode?.trim() ? inviteCode.trim() : null;
      setPendingReferralCode(trimmedInvite);
      if (trimmedInvite) {
        void mergePendingSignupAttribution({ referral_code: trimmedInvite });
      }

      try {
        const response = await checkAccountStatus(phone, country_code);
        setAuthPrefillPhone(response.normalized_phone);

        if (response.exists) {
          handleShowLogin(
            response.message || "You already have an account. Please log in.",
            response.normalized_phone,
          );
          return;
        }

        await beginOtpChallenge({
          intent: "signup",
          phone: response.normalized_phone,
          fullName,
          countryCode: country_code,
          smsMarketingConsent: sms_marketing_consent === true,
        });
        posthog.capture("sign_up_initiated");
      } catch (error) {
        reportAuthError(
          error,
          "Unable to send the signup code.",
          setAuthError,
          () => setIsServerUnavailableModalVisible(true),
        );
      } finally {
        setAuthSubmittingMode(null);
      }
    },
    [beginOtpChallenge, handleShowLogin, posthog],
  );

  const handleVerifyOtp = useCallback(
    async (code: string) => {
      if (!pendingOtpChallenge) {
        return;
      }

      setAuthSubmittingMode("otp");
      setAuthError(null);

      const isEmailChallenge = pendingOtpChallenge.channel === "email";

      try {
        const response = isEmailChallenge
          ? await verifyEmailOtp({
              email: pendingOtpChallenge.phone,
              code,
              intent: pendingOtpChallenge.intent,
              ...(pendingOtpChallenge.fullName
                ? { full_name: pendingOtpChallenge.fullName }
                : {}),
              ...(pendingOtpChallenge.password
                ? { password: pendingOtpChallenge.password }
                : {}),
            })
          : await verifyOtp({
              phone: pendingOtpChallenge.phone,
              code,
              intent: pendingOtpChallenge.intent,
              ...(pendingOtpChallenge.countryCode
                ? { country_code: pendingOtpChallenge.countryCode }
                : {}),
              ...(pendingOtpChallenge.fullName
                ? { full_name: pendingOtpChallenge.fullName }
                : {}),
              ...(pendingOtpChallenge.intent === "signup"
                ? {
                    sms_marketing_consent:
                      pendingOtpChallenge.smsMarketingConsent === true,
                  }
                : {}),
            });

        const profile = await finalizeAuthSession(
          response.profile,
          response.access_token,
          pendingOtpChallenge.intent,
        );

        // Apply a referral code captured at signup. Best-effort: a bad/duplicate
        // code must never block the user from getting into the app.
        if (pendingOtpChallenge.intent === "signup" && pendingReferralCode) {
          try {
            const reward = await redeemReferralCode(
              response.access_token,
              pendingReferralCode,
            );
            setAuthNotice(
              `Invite applied — you've got ${Math.round(reward.referred_reward_days / 30)} month of Pro free.`,
            );
            posthog.capture("referral_redeemed", { user_id: profile.id });
          } catch (referralError) {
            // Surface nothing intrusive; the account is already created.
            console.warn("referral redeem failed", referralError);
          } finally {
            setPendingReferralCode(null);
          }
        }

        posthog.identify(profile.id, {
          $set: isEmailChallenge
            ? { name: profile.full_name, email: profile.email }
            : { name: profile.full_name, phone: profile.phone },
          $set_once: {
            first_sign_in_date: new Date().toISOString(),
            signed_up_at: profile.created_at ?? new Date().toISOString(),
          },
        });
        if (pendingOtpChallenge.intent === "signup") {
          if (isEmailChallenge) {
            // Match the historical email-signup event so funnels stay intact.
            posthog.capture("email_sign_up_completed", { user_id: profile.id });
          } else {
            trackAccountCreated({ user_id: profile.id });
          }
          void applySignupAttributionToPostHog(profile.id, {
            referralCode: pendingReferralCode,
          });
        } else {
          posthog.capture("login_completed", { user_id: profile.id });
        }
      } catch (error) {
        reportAuthError(
          error,
          "Unable to verify that code.",
          setAuthError,
          () => setIsServerUnavailableModalVisible(true),
        );
      } finally {
        setAuthSubmittingMode(null);
      }
    },
    [finalizeAuthSession, pendingOtpChallenge, pendingReferralCode],
  );

  const handleResendOtp = useCallback(async () => {
    if (!pendingOtpChallenge) {
      return;
    }

    setIsResendingOtp(true);
    setAuthError(null);

    try {
      if (pendingOtpChallenge.channel === "email") {
        const response = await sendEmailOtp({
          email: pendingOtpChallenge.phone,
          intent: pendingOtpChallenge.intent,
          ...(pendingOtpChallenge.fullName
            ? { full_name: pendingOtpChallenge.fullName }
            : {}),
        });
        setPendingOtpChallenge({
          ...pendingOtpChallenge,
          sentAt: Date.now(),
        });
        setAuthNotice(response.message);
      } else {
        await beginOtpChallenge({
          intent: pendingOtpChallenge.intent,
          phone: pendingOtpChallenge.phone,
          fullName: pendingOtpChallenge.fullName,
          countryCode: pendingOtpChallenge.countryCode,
          smsMarketingConsent: pendingOtpChallenge.smsMarketingConsent,
        });
      }
    } catch (error) {
      reportAuthError(
        error,
        "Unable to resend the code.",
        setAuthError,
        () => setIsServerUnavailableModalVisible(true),
      );
    } finally {
      setIsResendingOtp(false);
    }
  }, [beginOtpChallenge, pendingOtpChallenge]);

  const handleBackFromOtp = useCallback(() => {
    if (!pendingOtpChallenge) {
      setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX);
      setAuthMode("signup");
      return;
    }

    setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX);
    setAuthError(null);
    setAuthNotice(null);
    if (pendingOtpChallenge.channel !== "email") {
      // Email challenges store the address in `phone` — never prefill the
      // phone field with it.
      setAuthPrefillPhone(pendingOtpChallenge.phone);
    }
    setAuthPrefillFullName(pendingOtpChallenge.fullName || "");
    setPendingOtpChallenge(null);

    if (pendingOtpChallenge.intent === "signup") {
      setAuthMode("signup");
      return;
    }

    setAuthMode("login");
  }, [pendingOtpChallenge]);

  const resetAuthenticatedState = useCallback(() => {
    void cancelGymScheduleNudge();
    setAccessToken(null);
    setCurrentUser(null);
    setSavedWorkouts([]);
    setSavedWorkoutsError(null);
    setScheduledWorkouts([]);
    setScheduledWorkoutsError(null);
    setCompletedWorkouts([]);
    setCompletedWorkoutsError(null);
    setBodyWeightEntries([]);
    setBodyWeightEntriesError(null);
    setIsBodyWeightSubmitting(false);
    setPendingOtpChallenge(null);
    setAuthLandingIndex(0);
    setSignupOnboardingFromLogin(false);
    setAuthMode("signup");
    setAuthNotice(null);
    setAuthPrefillPhone("");
    setAuthPrefillFullName("");
    setAuthSubmittingMode(null);
    setAuthLandingOnboardingPayload(null);
    setProposedUsername(null);
    setPendingInstagramOnboarding(false);
    setPendingProfilePhotoOnboarding(false);
    setIsOnboardingReviewVisible(false);
    setIsFitnessProfileVisible(false);
    setIsProfileVisible(false);
    setIsCustomProgramVisible(false);
    setIsInstagramSubmitting(false);
    setInstagramError(null);
    setPendingCommunityJoin(false);
    setPendingOnboardingReview(false);
    setIntakeReviewPromptVisible(false);
    setCommunityJoinError(null);
    setIsClaimingCommunity(false);
    setFreeAppAccessGranted(false);
    freeAccessLockedRef.current = false;
    setV2MigrationState("unknown");
    setUsernameError(null);
    setIsUsernameSubmitting(false);
  }, []);

  const handleLogout = useCallback(async () => {
    setAuthSubmittingMode("bootstrap");

    try {
      posthog.reset();
      await revenueCat.logOut();
      await clearAuthSession();
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : "Unable to log out right now.",
      );
    } finally {
      resetAuthenticatedState();
      handleCloseAddWorkout();
      resetPostLoginState();
    }
  }, [
    handleCloseAddWorkout,
    resetAuthenticatedState,
    resetPostLoginState,
    revenueCat,
  ]);

  // App Store Guideline 5.1.1(v): users must be able to delete their account
  // from inside the app. Calls the backend cascade-delete, clears local
  // session storage, and drops the UI back to the auth landing.
  const handleDeleteAccount = useCallback(async (): Promise<boolean> => {
    if (isDeletingAccount) {
      return false;
    }
    if (!accessToken) {
      Alert.alert(
        "Couldn't delete your account",
        "Your session expired. Log out, sign back in, and try again.",
      );
      return false;
    }
    setIsDeletingAccount(true);
    try {
      const userId = currentUser?.id;
      await deleteAccount(accessToken);
      try {
        if (userId) {
          await clearStoredActiveSession(userId);
        }
        await clearAuthSession();
        await revenueCat.logOut();
      } catch {
        // Keep deletion successful even if local storage clear fails; the
        // session token is already invalidated server-side.
      }
      posthog.capture("account_deleted");
      setIsProfileVisible(false);
      setIsSettingsVisible(false);
      resetAuthenticatedState();
      handleCloseAddWorkout();
      resetPostLoginState();
      Alert.alert(
        "Account deleted",
        "Your account and all associated data have been permanently removed.",
      );
      return true;
    } catch (error) {
      Alert.alert(
        "Couldn't delete your account",
        error instanceof Error
          ? error.message
          : "Something went wrong. Please try again or contact support.",
      );
      return false;
    } finally {
      setIsDeletingAccount(false);
    }
  }, [
    accessToken,
    currentUser?.id,
    handleCloseAddWorkout,
    isDeletingAccount,
    revenueCat,
    resetAuthenticatedState,
    resetPostLoginState,
  ]);

  const handleActiveSessionExercisesUpdate = useCallback(
    (exercises: ActiveExercisePreview[]) => {
      setActiveSession((current) => {
        if (!current) {
          return current;
        }
        if (current.exercises === exercises) {
          return current;
        }
        const next = { ...current, exercises };
        // Keep the AppState flush ref current before React re-renders.
        activeSessionRef.current = next;
        return next;
      });
    },
    [],
  );

  const handleActiveSessionTimerUpdate = useCallback(
    (state: {
      workoutPausedAtWallMs: number | null;
      workoutPausedAccumulatorMs: number;
    }) => {
      setActiveSession((current) => {
        if (!current) {
          return current;
        }
        if (
          current.workoutPausedAtWallMs === state.workoutPausedAtWallMs &&
          current.workoutPausedAccumulatorMs === state.workoutPausedAccumulatorMs
        ) {
          return current;
        }
        const next = {
          ...current,
          workoutPausedAtWallMs: state.workoutPausedAtWallMs,
          workoutPausedAccumulatorMs: state.workoutPausedAccumulatorMs,
        };
        activeSessionRef.current = next;
        return next;
      });
    },
    [],
  );

  const handleActiveSessionRestTimerUpdate = useCallback(
    (restEndAtMs: number | null) => {
      setActiveSession((current) => {
        if (!current || current.restEndAtMs === restEndAtMs) return current;
        const next = { ...current, restEndAtMs };
        activeSessionRef.current = next;
        return next;
      });
    },
    [],
  );

  /** Immediate disk flush from the workout screen (AppState background/kill). */
  const handleActiveSessionPersistFlush = useCallback(
    (patch: {
      exercises: ActiveExercisePreview[];
      workoutPausedAtWallMs: number | null;
      workoutPausedAccumulatorMs: number;
    }) => {
      const userId = currentUser?.id;
      const current = activeSessionRef.current;
      if (!userId || !current) {
        return;
      }
      const next: ActiveSessionPreview = {
        ...current,
        exercises: patch.exercises,
        workoutPausedAtWallMs: patch.workoutPausedAtWallMs,
        workoutPausedAccumulatorMs: patch.workoutPausedAccumulatorMs,
      };
      activeSessionRef.current = next;
      setActiveSession(next);
      void storeActiveSession(userId, next);
    },
    [currentUser?.id],
  );

  const handleActiveSetLogged = useCallback(
    (payload: {
      exerciseName: string;
      setIndex: number;
    }) => {
      if (activeSessionFirstSetLoggedRef.current) {
        return;
      }
      activeSessionFirstSetLoggedRef.current = true;

      void (async () => {
        const userId = currentUser?.id;
        const isFirstSetEver = userId
          ? await markFirstExerciseLoggedIfNeeded(userId)
          : false;

        trackFirstExerciseLogged(
          {
            source: workoutAnalyticsSourceRef.current,
            title: activeSession?.title ?? null,
            exerciseName: payload.exerciseName,
            setIndex: payload.setIndex,
            isFirstSetInSession: true,
            isFirstSetEver,
            scheduledWorkoutId: activeSession?.scheduledWorkoutId ?? null,
          },
          activationAnalyticsContext,
        );
      })();
    },
    [activeSession, activationAnalyticsContext, currentUser?.id],
  );

  const handleActiveSessionRename = useCallback((title: string) => {
    const trimmed = title.trim();
    if (!trimmed) {
      return;
    }
    setActiveSession((current) =>
      current ? { ...current, title: trimmed } : current,
    );
  }, []);

  const handleResumeActiveWorkout = useCallback(() => {
    if (!activeSession) {
      return;
    }

    setSelectedCompletedWorkout(null);
    setWorkoutCelebration(null);
    setSelectedSavedRoutine(null);
    setWorkoutPreviewRoutine(null);
    setWorkoutPreviewReplayRecord(null);
    setIsActiveWorkoutVisible(true);
  }, [activeSession]);

  const handleLogRestDay = useCallback(async () => {
    if (!accessToken) return;
    const row = await createRestDayWorkout(accessToken);
    setCompletedWorkouts((current) => dedupeCompletedWorkouts([row, ...current]));
    refreshStreakLeaderboard(accessToken);
  }, [accessToken]);

  const handleEndWorkoutFromHub = useCallback(() => {
    if (!activeSession) {
      return;
    }
    setOpenFinishOnActiveWorkout(true);
    handleResumeActiveWorkout();
  }, [activeSession, handleResumeActiveWorkout]);

  const handleDiscardActiveWorkout = useCallback(
    (options?: { askWhy?: boolean }) => {
      if (!activeSession) {
        return;
      }

      const askWhy = options?.askWhy !== false;
      const progress = countProgress(activeSession.exercises ?? []);
      let pausedMs = activeSession.workoutPausedAccumulatorMs ?? 0;
      if (
        activeSession.workoutPausedAtWallMs != null &&
        Number.isFinite(activeSession.workoutPausedAtWallMs)
      ) {
        // Monotonic-domain stamp — convert before differencing against wall.
        pausedMs +=
          Date.now() - monotonicToWallMs(activeSession.workoutPausedAtWallMs);
      }
      const endMs = activeSession.hubTimerFrozenWallMs ?? Date.now();
      const durationSeconds = Math.max(
        0,
        Math.floor((endMs - activeSession.startedAt - pausedMs) / 1000),
      );
      const feedbackContext: WorkoutDiscardFeedbackContext = {
        title: activeSession.title.trim() || "Workout",
        durationSeconds,
        setsCompleted: progress.done,
        exerciseCount: activeSession.exercises?.length ?? 0,
      };

      const groupId = activeSession.workoutGroupId;
      if (accessToken && groupId) {
        void leaveWorkoutGroup(accessToken, groupId);
      }

      const discardedCoachKey = String(activeSession.startedAt);
      const userId = currentUser?.id;
      // Explicit discard: the watch should throw away its HealthKit recording.
      markAppleWatchSessionOutcome(
        appleWatchSessionIdFor(userId ?? null, activeSession.startedAt),
        "discarded",
      );
      activeSessionRef.current = null;
      coachingSessionContextRef.current = null;
      setActiveSession(null);
      setIsActiveWorkoutVisible(false);
      void cancelRestCompleteCue();
      void cancelWorkoutPausedNudge();
      void LiveWorkoutActivity.end();
      if (userId) {
        void clearStoredActiveSession(userId);
      }
      setCoachMessagesByStartedAt((prev) => {
        if (!(discardedCoachKey in prev)) {
          return prev;
        }
        const { [discardedCoachKey]: _removed, ...rest } = prev;
        return rest;
      });

      posthog.capture("workout_discarded", {
        title: feedbackContext.title,
        duration_seconds: feedbackContext.durationSeconds,
        sets_completed: feedbackContext.setsCompleted,
        exercise_count: feedbackContext.exerciseCount,
      });

      if (askWhy && shouldAskWorkoutDiscardFeedback(feedbackContext)) {
        setDiscardFeedbackContext(feedbackContext);
      }
    },
    [accessToken, activeSession, currentUser?.id, posthog],
  );

  const handleDiscardFeedbackSelect = useCallback(
    (reason: WorkoutDiscardReasonId) => {
      if (!discardFeedbackContext) {
        return;
      }
      posthog.capture("workout_discard_feedback_submitted", {
        reason,
        title: discardFeedbackContext.title,
        duration_seconds: discardFeedbackContext.durationSeconds,
        sets_completed: discardFeedbackContext.setsCompleted,
        exercise_count: discardFeedbackContext.exerciseCount,
      });
      setDiscardFeedbackContext(null);
    },
    [discardFeedbackContext, posthog],
  );

  const handleDiscardFeedbackSkip = useCallback(() => {
    if (discardFeedbackContext) {
      posthog.capture("workout_discard_feedback_skipped", {
        title: discardFeedbackContext.title,
        duration_seconds: discardFeedbackContext.durationSeconds,
        sets_completed: discardFeedbackContext.setsCompleted,
        exercise_count: discardFeedbackContext.exerciseCount,
      });
    }
    setDiscardFeedbackContext(null);
  }, [discardFeedbackContext, posthog]);

  useEffect(() => {
    discardActiveWorkoutRef.current = handleDiscardActiveWorkout;
  }, [handleDiscardActiveWorkout]);

  const handleAppleWatchSessionChange = useCallback(
    (next: ActiveSessionPreview) => {
      activeSessionRef.current = next;
      setActiveSession(next);
      if (currentUser?.id) {
        void storeActiveSession(currentUser.id, next);
      }
    },
    [currentUser?.id],
  );

  const appleWatchLiveMetrics = useAppleWatchWorkoutSync({
    session: activeSession,
    userId: currentUser?.id ?? null,
    onSessionChange: handleAppleWatchSessionChange,
    onFinish: handleFinishWorkout,
    onDiscard: handleDiscardActiveWorkout,
  });

  const replaceActiveWorkoutWithRoutine = useCallback(
    (routine: SavedRoutinePreview, source: WorkoutAnalyticsSource) => {
      if (!activeSession) {
        return;
      }

      const discardedCoachKey = String(activeSession.startedAt);
      activeSessionRef.current = null;
      if (currentUser?.id) {
        void clearStoredActiveSession(currentUser.id);
      }
      void LiveWorkoutActivity.end();
      setCoachMessagesByStartedAt((prev) => {
        if (!(discardedCoachKey in prev)) {
          return prev;
        }
        const { [discardedCoachKey]: _removed, ...rest } = prev;
        return rest;
      });
      handleStartSession(routine, source);
    },
    [activeSession, currentUser?.id, handleStartSession],
  );

  const handleSwapActiveWorkout = useCallback(
    (routine: SavedRoutinePreview) => {
      replaceActiveWorkoutWithRoutine(routine, "hub_library");
    },
    [replaceActiveWorkoutWithRoutine],
  );

  const handleSwapToQuickStart = useCallback(
    (workout: GeneratedQuickStartWorkout) => {
      if (!activeSession) {
        return;
      }
      void recordGeneratedWorkoutSignature(currentUser?.id, workout.signature);
      replaceActiveWorkoutWithRoutine(
        createTodayWorkoutRoutinePreview(workout),
        "quick_start",
      );
    },
    [activeSession, currentUser?.id, replaceActiveWorkoutWithRoutine],
  );

  useEffect(() => {
    const maybeOpenActiveWorkout = (url: string | null | undefined) => {
      if (!activeSession || !isLiveWorkoutDeepLink(url)) {
        return;
      }
      posthog.capture("live_activity_opened", { source: "deep_link" });
      handleResumeActiveWorkout();
    };

    void Linking.getInitialURL()
      .then(maybeOpenActiveWorkout)
      .catch(() => undefined);

    const subscription = Linking.addEventListener("url", (event) => {
      maybeOpenActiveWorkout(event.url);
    });

    return () => {
      subscription.remove();
    };
  }, [activeSession, handleResumeActiveWorkout]);

  const handleUpdateFullName = useCallback(
    async (fullName: string) => {
      const trimmed = fullName.trim();
      if (!accessToken) {
        throw new Error("You need to be logged in to update your name.");
      }
      if (!trimmed) {
        throw new Error("Enter a name to save.");
      }
      const response = await patchProfile(accessToken, { full_name: trimmed });
      posthog.capture("profile_name_updated");
      setCurrentUser(response.profile);
      setAuthPrefillFullName(response.profile.full_name);
      await storeAuthSession(accessToken, response.profile);
    },
    [accessToken],
  );

  const handleUpdateUsername = useCallback(
    async (username: string) => {
      if (!accessToken || !currentUser?.id) {
        throw new Error("You need to be signed in to change your username.");
      }
      const response = await saveUsername(accessToken, { username });
      const now = new Date().toISOString();
      posthog.capture("username_updated", { username });
      setCurrentUser(response.profile);
      setUsernameChangedAt(now);
      await storeAuthSession(accessToken, response.profile);
      try {
        await AsyncStorage.setItem(`username_changed_at_${currentUser.id}`, now);
      } catch {
        // non-fatal
      }
    },
    [accessToken, currentUser?.id],
  );

  // Load username cooldown timestamp for the current user.
  useEffect(() => {
    const userId = currentUser?.id;
    if (!userId) {
      setUsernameChangedAt(null);
      return;
    }
    let cancelled = false;
    void AsyncStorage.getItem(`username_changed_at_${userId}`).then((v) => {
      if (!cancelled) setUsernameChangedAt(v ?? null);
    });
    return () => { cancelled = true; };
  }, [currentUser?.id]);

  const finalizeAvatarProfile = useCallback(
    async (nextProfile: UserProfile) => {
      setCurrentUser(nextProfile);
      if (accessToken) {
        await storeAuthSession(accessToken, nextProfile);
      }
    },
    [accessToken],
  );

  const handleManageProfilePhoto = useCallback(() => {
    if (!accessToken || isAvatarBusy) {
      return;
    }

    const runRemoval = async () => {
      setIsAvatarBusy(true);
      try {
        const response = await deleteProfileAvatar(accessToken);
        await finalizeAvatarProfile(response.profile);
        posthog.capture("profile_avatar_removed");
      } catch (error) {
        Alert.alert(
          "Couldn't remove photo",
          error instanceof Error ? error.message : "Something went wrong. Try again.",
        );
      } finally {
        setIsAvatarBusy(false);
      }
    };

    const uploadFromLibrary = async () => {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          "Photo library",
          "Allow photo library access in Settings to pick a profile picture.",
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        allowsEditing: true,
        aspect: [1, 1],
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.88,
      });
      const asset = result.assets?.[0];
      if (result.canceled || !asset) {
        return;
      }
      setIsAvatarBusy(true);
      try {
        const response = await uploadProfileAvatar(accessToken, {
          mimeType: asset.mimeType,
          uri: asset.uri,
        });
        await finalizeAvatarProfile(response.profile);
        posthog.capture("profile_avatar_updated");
      } catch (error) {
        Alert.alert(
          "Couldn't update photo",
          error instanceof Error ? error.message : "Something went wrong. Try again.",
        );
      } finally {
        setIsAvatarBusy(false);
      }
    };

    const uploadFromCamera = async () => {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          "Camera",
          "Allow camera access in Settings to take a profile picture.",
        );
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.88,
      });
      const asset = result.assets?.[0];
      if (result.canceled || !asset) {
        return;
      }
      setIsAvatarBusy(true);
      try {
        const response = await uploadProfileAvatar(accessToken, {
          mimeType: asset.mimeType,
          uri: asset.uri,
        });
        await finalizeAvatarProfile(response.profile);
        posthog.capture("profile_avatar_updated");
      } catch (error) {
        Alert.alert(
          "Couldn't update photo",
          error instanceof Error ? error.message : "Something went wrong. Try again.",
        );
      } finally {
        setIsAvatarBusy(false);
      }
    };

    Alert.alert("Profile photo", undefined, [
      { text: "Choose from library", onPress: () => void uploadFromLibrary() },
      { text: "Take photo", onPress: () => void uploadFromCamera() },
      ...(currentUser?.avatar_url
        ? ([
            {
              style: "destructive",
              text: "Remove photo",
              onPress: () => void runRemoval(),
            },
          ] as const)
        : []),
      { style: "cancel", text: "Cancel" },
    ]);
  }, [
    accessToken,
    currentUser?.avatar_url,
    finalizeAvatarProfile,
    isAvatarBusy,
  ]);
  const handleAddBodyWeightEntry = useCallback(
    async (weightLbs: number) => {
      if (!accessToken) {
        throw new Error("You need to be logged in to save weight.");
      }

      setIsBodyWeightSubmitting(true);
      setBodyWeightEntriesError(null);

      try {
        const created = await createBodyWeightEntry(accessToken, {
          weight_lbs: weightLbs,
        });
        posthog.capture("weight_entry_logged", { weight_lbs: weightLbs });
        setBodyWeightEntries((current) => [...current, created].sort((left, right) => {
          return (
            new Date(left.recorded_at).getTime() - new Date(right.recorded_at).getTime()
          );
        }));
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unable to save body weight.";
        setBodyWeightEntriesError(message);
        throw error instanceof Error ? error : new Error(message);
      } finally {
        setIsBodyWeightSubmitting(false);
      }
    },
    [accessToken],
  );

  const handleBodyMeasurementLog = useCallback(
    async (payload: BodyMeasurementLogPayload) => {
      if (!accessToken) {
        throw new Error("You need to be logged in to save measurements.");
      }

      setIsBodyProgressSubmitting(true);
      setBodyProgressError(null);
      setBodyWeightEntriesError(null);

      try {
        if (payload.weightLbs != null) {
          const created = await createBodyWeightEntry(accessToken, {
            weight_lbs: payload.weightLbs,
          });
          setBodyWeightEntries((current) =>
            [...current, created].sort(
              (left, right) =>
                new Date(left.recorded_at).getTime() -
                new Date(right.recorded_at).getTime(),
            ),
          );
        }

        if (payload.waistIn != null) {
          const created = await createBodyWaistEntry(accessToken, {
            waist_in: payload.waistIn,
          });
          setBodyWaistEntries((current) =>
            [...current, created].sort(
              (left, right) =>
                new Date(left.recorded_at).getTime() -
                new Date(right.recorded_at).getTime(),
            ),
          );
        }

        if (payload.goals) {
          const nextGoals = [...bodyProgressGoals];
          for (const metric of ["weight", "waist", "bmi"] as const) {
            if (!(metric in payload.goals)) {
              continue;
            }
            const targetValue = payload.goals[metric];
            if (targetValue == null) {
              await deleteBodyProgressGoal(accessToken, metric);
              const index = nextGoals.findIndex((goal) => goal.metric === metric);
              if (index >= 0) {
                nextGoals.splice(index, 1);
              }
              continue;
            }
            const saved = await upsertBodyProgressGoal(accessToken, {
              metric,
              target_value: targetValue,
            });
            const index = nextGoals.findIndex((goal) => goal.metric === metric);
            if (index >= 0) {
              nextGoals[index] = saved;
            } else {
              nextGoals.push(saved);
            }
          }
          setBodyProgressGoals(nextGoals);
        }

        posthog.capture("body_measurement_logged", {
          has_weight: payload.weightLbs != null,
          has_waist: payload.waistIn != null,
          goal_count: payload.goals
            ? Object.values(payload.goals).filter((value) => value != null).length
            : 0,
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unable to save measurements.";
        setBodyProgressError(message);
        throw error instanceof Error ? error : new Error(message);
      } finally {
        setIsBodyProgressSubmitting(false);
      }
    },
    [accessToken, bodyProgressGoals],
  );

  const handleInviteFriendsWorkoutTogether = useCallback(
    async (friendUserIds: string[]) => {
      if (!accessToken) {
        throw new Error("Sign in to invite friends.");
      }
      if (!isPro) {
        openUpgradePrompt("workout_together");
        throw new Error("Workout Together requires Pro.");
      }
      setIsWorkoutTogetherSubmitting(true);
      try {
        const routine = workoutTogetherRoutine;
        const title =
          routine?.title?.trim() ||
          activeSession?.title?.trim() ||
          "Workout";
        const workoutPlan =
          routine?.workoutPlan ?? activeSession?.workoutPlan ?? null;
        const group = await createWorkoutGroup(accessToken, {
          title,
          workout_plan: workoutPlan,
          saved_workout_id: routine?.savedWorkoutId ?? undefined,
          friend_user_ids: friendUserIds,
        });
        if (routine && !activeSession) {
          handleStartSession(routine);
        }
        setActiveSession((current) =>
          current ? { ...current, workoutGroupId: group.id } : current,
        );
        setWorkoutTogetherRoutine(null);
        posthog.capture("workout_together_group_created", {
          friend_count: friendUserIds.length,
          group_id: group.id,
        });
      } finally {
        setIsWorkoutTogetherSubmitting(false);
      }
    },
    [
      accessToken,
      activeSession,
      handleStartSession,
      isPro,
      openUpgradePrompt,
      workoutTogetherRoutine,
    ],
  );

  const handleHopInFromLive = useCallback(
    async (preview: LiveHopInResponse) => {
      if (!accessToken || !preview.workout_plan) {
        throw new Error("Unable to hop in to this workout.");
      }
      if (activeSession) {
        throw new Error("Finish or leave your current workout first.");
      }
      const routine: SavedRoutinePreview = {
        id: `hop-in-${preview.user_id}-${Date.now()}`,
        title: preview.workout_title,
        description: "",
        metaLeft: "",
        metaRight: "",
        workoutPlan: preview.workout_plan,
        workoutId: preview.saved_workout_id ?? null,
        savedWorkoutId: preview.saved_workout_id ?? undefined,
        jobId: null,
        sourceUrl: null,
      };
      handleStartSession(routine, "hub_detail");
      if (preview.host_group_id && preview.is_friend && isPro) {
        try {
          const group = await joinWorkoutGroup(accessToken, preview.host_group_id);
          setActiveSession((current) =>
            current ? { ...current, workoutGroupId: group.id } : current,
          );
        } catch {
          // Hop-in still works solo if the group is full or unavailable.
        }
      }
      setHubSubpage(null);
      posthog.capture("live_hop_in_started", {
        host_user_id: preview.user_id,
        joined_group: Boolean(preview.host_group_id && preview.is_friend && isPro),
      });
    },
    [accessToken, activeSession, handleStartSession, isPro],
  );

  const openWorkoutTogetherSheet = useCallback(
    (routine?: SavedRoutinePreview | null) => {
      setWorkoutTogetherRoutine(routine ?? workoutPreviewRoutine ?? null);
      setWorkoutTogetherVisible(true);
    },
    [workoutPreviewRoutine],
  );

  const openAddFriendsFromWorkoutTogether = useCallback(() => {
    setResumeWorkoutTogetherAfterFriends(true);
    setWorkoutTogetherVisible(false);
    setAddFriendsVisible(true);
  }, []);

  const handleRemoveSavedWorkout = useCallback(
    (savedWorkoutId: string, options?: { afterConfirm?: () => void }) => {
      if (!accessToken) {
        return;
      }

      const routine = savedWorkouts.find(
        (item) =>
          item.id === savedWorkoutId || item.savedWorkoutId === savedWorkoutId,
      );

      setRemoveSavedWorkoutConfirm({
        savedWorkoutId,
        workoutTitle: routine?.title,
        afterConfirm: options?.afterConfirm,
      });
    },
    [accessToken, savedWorkouts],
  );

  const handleConfirmRemoveSavedWorkout = useCallback(() => {
    if (!accessToken || !removeSavedWorkoutConfirm) {
      return;
    }

    const { savedWorkoutId, afterConfirm } = removeSavedWorkoutConfirm;
    afterConfirm?.();

    let previous: SavedRoutinePreview[] = [];
    setSavedWorkouts((current) => {
      previous = current;
      return current.filter(
        (routine) =>
          routine.id !== savedWorkoutId &&
          routine.savedWorkoutId !== savedWorkoutId,
      );
    });
    setSavedWorkoutsError(null);
    setIsRemovingSavedWorkout(true);

    void deleteSavedWorkout(accessToken, savedWorkoutId)
      .then(() => {
        setSavedWorkoutsError(null);
        setRemoveSavedWorkoutConfirm(null);
      })
      .catch((error) => {
        setSavedWorkouts(previous);
        setSavedWorkoutsError(
          error instanceof Error
            ? error.message
            : "Unable to remove that workout.",
        );
      })
      .finally(() => {
        setIsRemovingSavedWorkout(false);
      });
  }, [accessToken, removeSavedWorkoutConfirm]);

  const handleOpenCompletedWorkout = useCallback(
    async (record: CompletedWorkoutRecord) => {
      setIsEditingCompletedWorkout(false);
      setSelectedCompletedWorkout(record);

      if (!accessToken) {
        return;
      }

      try {
        const freshRecord = await getCompletedWorkout(accessToken, record.id);
        setSelectedCompletedWorkout(freshRecord);
        setCompletedWorkouts((current) =>
          current.map((item) => (item.id === freshRecord.id ? freshRecord : item)),
        );
      } catch {
        // The list already contains enough data to render the summary screen.
      }
    },
    [accessToken],
  );

  const handleOpenWorkoutFromHistory = useCallback(
    async (record: CompletedWorkoutRecord) => {
      setWorkoutHistoryEditing(false);
      setWorkoutHistoryDetail(record);

      if (!accessToken) {
        return;
      }

      try {
        const freshRecord = await getCompletedWorkout(accessToken, record.id);
        setWorkoutHistoryDetail(freshRecord);
        setCompletedWorkouts((current) =>
          current.map((item) => (item.id === freshRecord.id ? freshRecord : item)),
        );
      } catch {
        // The list already contains enough data to render the summary screen.
      }
    },
    [accessToken],
  );

  const handleEditWorkoutFromHistory = useCallback(
    async (record: CompletedWorkoutRecord) => {
      setWorkoutHistoryDetail(record);
      setWorkoutHistoryEditing(true);

      if (!accessToken) {
        return;
      }

      try {
        const freshRecord = await getCompletedWorkout(accessToken, record.id);
        setWorkoutHistoryDetail(freshRecord);
        setCompletedWorkouts((current) =>
          current.map((item) => (item.id === freshRecord.id ? freshRecord : item)),
        );
      } catch {
        // The list already contains enough data to render the edit screen.
      }
    },
    [accessToken],
  );

  const handleWorkoutHistoryBack = useCallback(() => {
    if (workoutHistoryDetail) {
      if (workoutHistoryEditing) {
        setWorkoutHistoryEditing(false);
        return;
      }
      setWorkoutHistoryDetail(null);
      return;
    }
    setWorkoutHistoryDetail(null);
    setWorkoutHistoryEditing(false);
    setHubSubpage("progress");
  }, [workoutHistoryDetail, workoutHistoryEditing]);

  useEffect(() => {
    if (hubSubpage !== "workout-history") {
      setWorkoutHistoryDetail(null);
      setWorkoutHistoryEditing(false);
    }
  }, [hubSubpage]);

  const handleOpenSuggestFeaturesFromCoach = useCallback(() => {
    openFeatureSuggestion((event) => posthog.capture(event));
  }, []);

  const handleOpenSavedRoutine = useCallback(
    (routine: SavedRoutinePreview) => {
      dismissHubQuickAccessSheets();
      setSelectedSavedRoutine(routine);
    },
    [dismissHubQuickAccessSheets],
  );

  const handleOpenCoachChat = useCallback(() => {
    dismissHubQuickAccessSheets();
    setIsCoachHubVisible(true);
  }, [dismissHubQuickAccessSheets]);

  const activeWorkoutCoachMessages = activeSession?.startedAt
    ? (coachMessagesByStartedAt[String(activeSession.startedAt)] ?? null)
    : null;

  const renderAuthenticatedScreen = (forcedTab?: AppTab) => {
    const tab = forcedTab ?? activeTab;
    const isPagerSidePage = forcedTab != null && forcedTab !== activeTab;

    if (!isPagerSidePage) {
    if (activeSession && isActiveWorkoutVisible) {
      const activeCoachKey = String(activeSession.startedAt);
      return (
        <ActiveWorkoutScreen
          session={activeSession}
          watchHeartRateBpm={
            appleWatchLiveMetrics &&
            appleWatchLiveMetrics.heartRateBpm > 0
              ? Math.round(appleWatchLiveMetrics.heartRateBpm)
              : null
          }
          coachMessages={coachMessagesByStartedAt[activeCoachKey] ?? []}
          setCoachMessages={(update) =>
            setCoachMessagesByStartedAt((prev) => {
              const current = prev[activeCoachKey] ?? [];
              const next =
                typeof update === "function"
                  ? (update as (c: CoachChatMessage[]) => CoachChatMessage[])(
                      current,
                    )
                  : update;
              return { ...prev, [activeCoachKey]: next };
            })
          }
          hubTourStep={
            POST_SIGNUP_HUB_GUIDANCE_ENABLED &&
            (hubTourStep === "active_scroll" || hubTourStep === "finish_workout")
              ? hubTourStep
              : null
          }
          onBack={() => {
            // Keep the session alive so the user can resume from where they left off.
            setIsActiveWorkoutVisible(false);
          }}
          onSessionUpdate={handleActiveSessionExercisesUpdate}
          onTimerStateChange={handleActiveSessionTimerUpdate}
          onRestTimerChange={handleActiveSessionRestTimerUpdate}
          onPersistFlush={handleActiveSessionPersistFlush}
          onSetLogged={handleActiveSetLogged}
          onRenameWorkout={handleActiveSessionRename}
          onDiscard={handleDiscardActiveWorkout}
          onFinish={handleFinishWorkout}
          onHubTourFinishButtonMeasured={(rect) => {
            if (hubTourStep === "finish_workout") {
              setHubTourCoachRect(rect);
            }
          }}
          onHubTourListViewportMeasured={(rect) => {
            if (hubTourStep === "active_scroll") {
              setHubTourCoachRect(rect);
            }
          }}
          onHubTourFinishButtonVisible={handleHubTourFinishButtonVisible}
          resolveLastLiftLabel={resolveLastLiftLabel}
          resolveHistoricalLiftSetSnapshot={resolveHistoricalLiftSetSnapshot}
          resolveExerciseLiftSummary={resolveExerciseLiftSummary}
          themeMode={themeMode}
          unitSystem={unitSystem}
          onUnitSystemChange={handleUnitSystemChange}
          userId={currentUser?.id ?? null}
          accessToken={accessToken}
          onOpenSuggestFeatures={handleOpenSuggestFeaturesFromCoach}
          openExercisePickerOnMount={openManualExercisePicker}
          onExercisePickerOpened={() => setOpenManualExercisePicker(false)}
          openFinishOnMount={openFinishOnActiveWorkout}
          onFinishOpened={() => setOpenFinishOnActiveWorkout(false)}
          onInviteFriends={
            isHubCommunityMember
              ? undefined
              : () => openWorkoutTogetherSheet(null)
          }
          workoutGroupId={activeSession.workoutGroupId ?? null}
          hideRestCoachPromo={isHubCommunityMember}
        />
      );
    }

    if (workoutPreviewRoutine) {
      const routine = workoutPreviewRoutine;
      const replayRecord = workoutPreviewReplayRecord;
      const coachingCoachName =
        hubPlanCoach?.brand_name || hubPlanCoach?.name || null;
      return (
        <WorkoutPreviewScreen
          routine={routine}
          coachName={coachingCoachName}
          onBack={() => {
            setWorkoutPreviewRoutine(null);
            setWorkoutPreviewReplayRecord(null);
            if (hubTourStep === "start_session") {
              setHubTourStep("library_demo");
              setHubTourCoachRect(null);
            }
          }}
          onBegin={(nextRoutine) => {
            if (nextRoutine.startLockedUntil) {
              return;
            }
            setWorkoutPreviewRoutine(null);
            setWorkoutPreviewReplayRecord(null);
            if (replayRecord) {
              // Prefer the completed log (keeps last-session weights). Use the
              // preview plan when the user changed the exercise list there.
              const previewCount = countExercisesInPlan(nextRoutine.workoutPlan);
              const logCount = replayRecord.exercises.length;
              if (
                logCount > 0 &&
                (previewCount === 0 || previewCount === logCount)
              ) {
                handleReplayCompletedWorkout(replayRecord);
              } else if (previewCount > 0) {
                handleStartSession(nextRoutine, "replay");
              } else {
                handleReplayCompletedWorkout(replayRecord);
              }
              return;
            }
            if (nextRoutine.generatedQuickStart) {
              void recordGeneratedWorkoutSignature(
                currentUser?.id,
                nextRoutine.generatedQuickStart.signature,
              );
            }
            handleStartSession(nextRoutine);
          }}
          onBeginMeasured={(rect) => {
            if (hubTourStep === "start_session") {
              setHubTourCoachRect(rect);
            }
          }}
          themeMode={themeMode}
          accessToken={accessToken}
          userId={currentUser?.id ?? null}
        />
      );
    }

    if (selectedCompletedWorkout && isEditingCompletedWorkout) {
      return (
        <CompletedWorkoutEditScreen
          isSaving={updatingCompletedWorkoutId === selectedCompletedWorkout.id}
          onBack={() => setIsEditingCompletedWorkout(false)}
          onSave={async (patch) => {
            await handleUpdateCompletedWorkoutRecord(selectedCompletedWorkout.id, patch);
            setIsEditingCompletedWorkout(false);
          }}
          themeMode={themeMode}
          workout={selectedCompletedWorkout}
        />
      );
    }

    if (selectedCompletedWorkout) {
      return (
        <WorkoutSummaryScreen
          workout={selectedCompletedWorkout}
          priorWorkouts={completedWorkouts.filter(
            (record) => record.id !== selectedCompletedWorkout.id,
          )}
          liftSnapshots={latestLiftSnapshots}
          profile={currentUser}
          onBack={() => {
            setIsEditingCompletedWorkout(false);
            setSelectedCompletedWorkout(null);
          }}
          onEditWorkout={() => setIsEditingCompletedWorkout(true)}
          onScheduleAgain={() =>
            handleRequestScheduleAgainForCompleted(selectedCompletedWorkout)
          }
          onDeleteWorkout={() =>
            handleDeleteCompletedWorkoutRecord(selectedCompletedWorkout)
          }
          onUpdateWorkout={(patch) =>
            handleUpdateCompletedWorkoutRecord(selectedCompletedWorkout.id, patch)
          }
          isDeleting={
            deletingCompletedWorkoutId === selectedCompletedWorkout.id
          }
          isUpdating={
            updatingCompletedWorkoutId === selectedCompletedWorkout.id
          }
          themeMode={themeMode}
        />
      );
    }

    if (selectedSavedRoutine) {
      const routine = selectedSavedRoutine;
      const isScheduledView = Boolean(routine.scheduledWorkoutId);
      const removeTargetId = isScheduledView
        ? routine.scheduledWorkoutId
        : routine.savedWorkoutId;
      return (
        <SavedWorkoutDetailScreen
          routine={routine}
          accessToken={accessToken}
          onBack={() => {
            setSelectedSavedRoutine(null);
            setOpenManualExercisePicker(false);
            if (hubTourStep === "start_session") {
              setHubTourStep("library_demo");
              setHubTourCoachRect(null);
            }
          }}
          onStart={() => {
            setSelectedSavedRoutine(null);
            handleStartSession(routine, "hub_detail");
          }}
          onStartSessionMeasured={(rect) => {
            if (hubTourStep === "start_session") {
              setHubTourCoachRect(rect);
            }
          }}
          onRemove={
            removeTargetId
              ? () => {
                  if (isScheduledView) {
                    handleUnscheduleWorkout(removeTargetId, {
                      afterConfirm: () => setSelectedSavedRoutine(null),
                    });
                  } else {
                    handleRemoveSavedWorkout(removeTargetId, {
                      afterConfirm: () => setSelectedSavedRoutine(null),
                    });
                  }
                }
              : undefined
          }
          onSchedule={
            isScheduledView
              ? undefined
              : () => handleRequestScheduleSavedWorkout(routine)
          }
          onReschedule={
            isScheduledView
              ? () => handleRequestRescheduleScheduledWorkout(routine)
              : undefined
          }
          onUpdate={handleUpdateSavedRoutine}
          openExercisePickerOnMount={openManualExercisePicker}
          onExercisePickerOpened={() => setOpenManualExercisePicker(false)}
          removeLabel={isScheduledView ? "Unschedule" : "Unsave"}
          themeMode={themeMode}
          userId={currentUser?.id ?? null}
        />
      );
    }

    if (isCoachHubVisible) {
      return (
        <CoachScreen
          conversations={coachConversations}
          onConversationsChange={(update) => {
            setCoachConversations((prev) => {
              const next =
                typeof update === "function" ? update(prev) : update;
              if (currentUser?.id) {
                void writeCoachConversations(currentUser.id, next);
              }
              return next;
            });
          }}
          activeWorkoutMessages={activeWorkoutCoachMessages}
          onActiveWorkoutMessagesChange={(update) =>
            setCoachMessagesByStartedAt((prev) => {
              const key = activeSession ? String(activeSession.startedAt) : null;
              if (!key) return prev;
              const current = prev[key] ?? [];
              const next = typeof update === "function" ? update(current) : update;
              return { ...prev, [key]: next };
            })
          }
          themeMode={themeMode}
          userId={currentUser?.id}
          accessToken={accessToken}
          onOpenSuggestFeatures={() =>
            openFeatureSuggestion((event) => posthog.capture(event))
          }
          onBack={() => setIsCoachHubVisible(false)}
        />
      );
    }

    // Settings, notifications, referrals, and fitness profile render as shell
    // overlays in the main return so the tab pager stays mounted for instant back.
    }

    if (tab === "saved") {
      const selectedCreatorProfile = selectedCreator;
      if (!isPagerSidePage && selectedCreatorProfile) {
        return (
          <CreatorWorkoutLibraryScreen
            creator={selectedCreatorProfile}
            onBack={() => setSelectedCreator(null)}
            onOpenWorkout={handleOpenSavedRoutine}
            onStartSession={handleStartSessionWithPreview}
            themeMode={themeMode}
            userId={currentUser?.id ?? null}
            isCommunityMember={isCreatorCommunityMember(selectedCreatorProfile)}
            onGoToCommunity={openCoachingHub}
          />
        );
      }
      if (!isPagerSidePage && isCreatorWorkoutsVisible) {
        return (
          <CreatorWorkoutsScreen
            onBack={() => setIsCreatorWorkoutsVisible(false)}
            onOpenCreator={(creator) => setSelectedCreator(creator)}
            onOpenWorkout={handleOpenSavedRoutine}
            onStartSession={handleStartSessionWithPreview}
            themeMode={themeMode}
            userId={currentUser?.id ?? null}
            userAvatarUrl={currentUser?.avatar_url ?? null}
            userDisplayName={currentUser?.full_name ?? null}
            availableEquipment={currentUser?.onboarding?.available_equipment ?? null}
          />
        );
      }
      return (
        <View style={{ flex: 1 }}>
        <SavedWorkoutsScreen
          activeWorkout={activeSession}
          coachingMe={coachingMe}
          coachingCoachId={hubPlanCoach?.id ?? null}
          coachingHomeActive={activeTab === "saved"}
          dailyCheckinRefreshKey={dailyCheckinRefreshKey}
          completedWorkouts={completedWorkouts}
          completedWorkoutsError={completedWorkoutsError}
          completedWorkoutsLoading={completedWorkoutsLoading}
          hasCustomProgram={Boolean(storedCustomProgram)}
          importedWorkouts={savedWorkouts}
          isScheduleLoading={scheduledWorkoutsLoading}
          onAddWorkout={handleOpenAddWorkout}
          onBuildCustomProgram={handleOpenCustomProgramBuilder}
          onOpenCardio={() => {
            // Wait for the lazy chunk so the first tap isn't a blank frame.
            void import("./src/components/LogCardioModal").then(() => {
              setIsLogCardioVisible(true);
            });
          }}
          onOpenProgress={() => setHubSubpage("progress")}
          onOpenCoach={handleOpenCoachChat}
          onOpenCoachingSection={openCoachingSectionFromHome}
          onOpenCommunity={handleOpenCommunity}
          communityUnreadCount={communityFabUnreadCount}
          onOpenRecovery={() => setHubSubpage("recovery")}
          onOpenNutrition={handleOpenNutritionFromHub}
          onOpenNotifications={handleOpenNotifications}
          onOpenDailyCheckin={() => setShowDailyCheckin(true)}
          notificationUnreadCount={inboxUnreadCount}
          onOpenSavedList={() => setIsSavedLibraryVisible(true)}
          onOpenScheduleWorkout={handleOpenScheduleWorkoutModal}
          onSavedWorkoutsCardMeasured={(rect) => {
            if (hubTourStep === "saved_card") {
              setHubTourCoachRect(rect);
            }
          }}
          tourSpotlightsSavedWorkoutsCard={
            POST_SIGNUP_HUB_GUIDANCE_ENABLED && hubTourStep === "saved_card"
          }
          onOpenWorkout={handleOpenSavedRoutine}
          onPullToRefresh={refreshHubWorkoutData}
          onRemoveWorkout={handleRemoveSavedWorkout}
          onOpenCompletedSession={handleOpenCompletedWorkout}
          onResumeWorkout={handleResumeActiveWorkout}
          onLogRestDay={handleLogRestDay}
          onDiscardWorkout={handleDiscardActiveWorkout}
          onEndWorkout={handleEndWorkoutFromHub}
          onSwapWorkout={handleSwapActiveWorkout}
          onSwapQuickStart={handleSwapToQuickStart}
          onStartQuickStart={handleStartQuickStartFromHub}
          onRetry={() => {
            if (accessToken) {
              void loadSavedWorkouts(accessToken);
              void loadScheduledWorkouts(accessToken);
              void loadCompletedWorkouts(accessToken);
            }
          }}
          onScheduleWorkout={handleRequestScheduleSavedWorkout}
          onRescheduleScheduledWorkout={handleRequestRescheduleScheduledWorkout}
          onStartSession={handleStartSessionWithPreview}
          onStartQuickWorkout={handleStartQuickWorkoutFromHub}
          onQuickStartWorkout={handleQuickStartSavedWorkout}
          onUnschedule={handleUnscheduleWorkout}
          onWorkoutCardViewed={(workout) =>
            trackWorkoutCardViewed(workout, activationAnalyticsContext)
          }
          scheduledError={scheduledWorkoutsError}
          scheduledWorkouts={hubScheduledRoutinePreviews}
          themeMode={themeMode}
          assignedByCoachName={
            coachingMe?.linked
              ? hubPlanCoach?.brand_name?.trim() ||
                hubPlanCoach?.name?.trim() ||
                null
              : null
          }
          accessToken={accessToken}
          onOpenPublicLives={openPublicLives}
          messageCoach={
            hubMessageCoach
              ? {
                  coachName: hubMessageCoach.coachName,
                  coachPhotoUrl: hubMessageCoach.coachPhotoUrl,
                  preview: hubMessageCoach.preview,
                  isLive: hubMessageCoach.isLive,
                  onPress: openMessageCoachFromHub,
                }
              : null
          }
          onOpenLeaderboard={() => setHubSubpage("leaderboard")}
          onOpenSettings={() => setIsSettingsVisible(true)}
          userId={currentUser?.id ?? null}
        />
        </View>
      );
    }

    if (tab === "coach" && !mainTabPagerMounted) {
      return (
        <View style={{ flex: 1, paddingTop: screenTopInset }}>
        <RecoveryMapScreen
          completedWorkouts={completedWorkouts}
          onBack={() => setActiveTab("saved")}
          onOpenWorkouts={() => setActiveTab("saved")}
          onStartWorkout={handleOpenAddWorkout}
          profile={currentUser}
          themeMode={themeMode}
        />
        </View>
      );
    }

    if (tab === "ai_coach") {
      return (
        <CoachScreen
          conversations={coachConversations}
          onConversationsChange={(update) => {
            setCoachConversations((prev) => {
              const next =
                typeof update === "function" ? update(prev) : update;
              if (currentUser?.id) {
                void writeCoachConversations(currentUser.id, next);
              }
              return next;
            });
          }}
          activeWorkoutMessages={activeWorkoutCoachMessages}
          onActiveWorkoutMessagesChange={(update) =>
            setCoachMessagesByStartedAt((prev) => {
              const key = activeSession ? String(activeSession.startedAt) : null;
              if (!key) return prev;
              const current = prev[key] ?? [];
              const next = typeof update === "function" ? update(current) : update;
              return { ...prev, [key]: next };
            })
          }
          themeMode={themeMode}
          userId={currentUser?.id}
          accessToken={accessToken}
          onOpenSuggestFeatures={() => openFeatureSuggestion((event) => posthog.capture(event))}
        />
      );
    }

    if (tab === "coaching") {
      if (!currentUser) {
        return null;
      }

      if (!isPagerSidePage && selectedCreator) {
        return (
          <CreatorWorkoutLibraryScreen
            creator={selectedCreator}
            onBack={() => setSelectedCreator(null)}
            onOpenWorkout={handleOpenSavedRoutine}
            onStartSession={handleStartSessionWithPreview}
            themeMode={themeMode}
            userId={currentUser.id}
            isCommunityMember={isCreatorCommunityMember(selectedCreator)}
            onGoToCommunity={openCoachingHub}
          />
        );
      }

      const coachingTabDataReady =
        coachingMeHydrated &&
        !coachingHubLoading &&
        coachingHubPayload !== null;

      if (!coachingTabDataReady || (coachingLoading && !isCoachingMember)) {
        return (
          <View style={styles.coachingTabLoading}>
            <ActivityIndicator color={theme.colors.primary} size="large" />
          </View>
        );
      }

      if (isPagerSidePage && !isCoachingMember) {
        return (
          <View style={styles.coachingTabLoading}>
            <ActivityIndicator color={theme.colors.primary} size="large" />
          </View>
        );
      }

      if (!isCoachingMember) {
        return (
          <View style={{ flex: 1 }}>
            <CreatorWorkoutsScreen
              onOpenCreator={setSelectedCreator}
              onOpenWorkout={handleOpenSavedRoutine}
              onStartSession={handleStartSessionWithPreview}
              onClaimCode={handleClaimCoachingCode}
              themeMode={themeMode}
              userId={currentUser.id}
              userAvatarUrl={currentUser.avatar_url ?? null}
              userDisplayName={currentUser.full_name ?? null}
              availableEquipment={currentUser.onboarding?.available_equipment ?? null}
              variant="coaching"
            />
          </View>
        );
      }

      const hubEntitlement =
        resolvedCoachingHubEntitlements.find(
          (ent) => !ent.id?.startsWith("community:"),
        ) ?? resolvedCoachingHubEntitlements[0];
      const coachingTabMe: CoachingClientMe = coachingMe?.linked
        ? coachingMe
        : {
            ...coachingMe,
            // Spread first, then force linked — otherwise a `linked: false` on
            // coachingMe clobbers the intended `true` for the coaching tab.
            linked: true,
            coach:
              coachingMe?.coach ??
              (hubEntitlement?.coach
                ? {
                    id: hubEntitlement.coach.id,
                    name: hubEntitlement.coach.name,
                    handle: hubEntitlement.coach.handle,
                    photo_url: hubEntitlement.coach.avatarUrl,
                  }
                : null),
          };

      // low_tier packages get the lighter self-serve (demo) shell; everything
      // else — including legacy/missing offer tiers — stays on the full flow.
      const coachingTier = resolveCoachingTier(coachingHubPayload);
      if (coachingTier === "low_tier") {
        return (
          <LowTierCoachingScreen
            section={coachingSection}
            onSectionChange={setCoachingSection}
            me={coachingTabMe}
            accessToken={accessToken ?? ""}
            coachingLoading={coachingLoading}
            onRefresh={refreshCoachingMe}
            onCompleteWorkout={handleCompleteCoachingWorkout}
            onViewWorkoutLogs={setViewingWorkoutLogsSessionId}
            onStartCoachingWorkout={handleStartCoachingWorkout}
            onStartCommunityWorkout={handleStartCommunityProgramWorkout}
            onPreviewCoachingWorkout={handlePreviewCoachingWorkout}
            onScheduleCoachingProgramWeek={handleScheduleCoachingProgramWeek}
            weekScheduleAssignments={coachingWeekScheduleAssignments}
            onOpenCoachProfile={(coach) => setSelectedCreator(coach)}
            onCoachingImmersiveChange={setCoachingHubImmersive}
            themeMode={themeMode}
            userId={currentUser.id}
            userEmail={currentUser.email ?? null}
            onProfileEmailSaved={handleProfileEmailSaved}
            userDisplayName={currentUser.full_name ?? null}
            onboarding={currentUser.onboarding ?? null}
            pendingCoachingChat={pendingCoachingChat}
            onPendingCoachingChatHandled={() => setPendingCoachingChat(null)}
            pendingOpenLive={pendingOpenLive}
            onPendingOpenLiveHandled={() => setPendingOpenLive(false)}
            pendingOpenProgramming={pendingOpenProgramming}
            onPendingOpenProgrammingHandled={() =>
              setPendingOpenProgramming(false)
            }
            onOpenPublicLives={openPublicLives}
            onSaveUsername={handleUpdateUsername}
            username={currentUser.username ?? null}
            usernameChangedAt={usernameChangedAt}
            hub={coachingHubPayload}
            hubLoading={coachingHubLoading}
            onRefetchHub={refetchCoachingHub}
            tabActive={tab === "coaching" && !isPagerSidePage}
            onBackToWorkouts={() => handleSelectMainTab("saved")}
            onCommunityProgramReady={handleLowTierCommunityProgramReady}
          />
        );
      }

      return (
        <CoachingTabScreen
          section={coachingSection}
          onSectionChange={setCoachingSection}
          me={coachingTabMe}
          accessToken={accessToken ?? ""}
          coachingLoading={coachingLoading}
          onRefresh={refreshCoachingMe}
          onCompleteWorkout={handleCompleteCoachingWorkout}
          onViewWorkoutLogs={setViewingWorkoutLogsSessionId}
          onStartCoachingWorkout={handleStartCoachingWorkout}
          onPreviewCoachingWorkout={handlePreviewCoachingWorkout}
          onScheduleCoachingProgramWeek={handleScheduleCoachingProgramWeek}
          weekScheduleAssignments={coachingWeekScheduleAssignments}
          onSubmitIntake={handleSubmitCoachingIntake}
          onIntakeUiFinished={handleCoachingIntakeUiFinished}
          onOpenCoachProfile={(coach) => setSelectedCreator(coach)}
          onCoachingImmersiveChange={setCoachingHubImmersive}
          themeMode={themeMode}
          userId={currentUser.id}
          userEmail={currentUser.email ?? null}
          onProfileEmailSaved={handleProfileEmailSaved}
          userDisplayName={currentUser.full_name ?? null}
          onboarding={currentUser.onboarding ?? null}
          pendingCoachingChat={pendingCoachingChat}
          onPendingCoachingChatHandled={() => setPendingCoachingChat(null)}
          pendingOpenLive={pendingOpenLive}
          onPendingOpenLiveHandled={() => setPendingOpenLive(false)}
          onOpenPublicLives={openPublicLives}
          onSaveUsername={handleUpdateUsername}
          username={currentUser.username ?? null}
          usernameChangedAt={usernameChangedAt}
          hub={coachingHubPayload}
          hubLoading={coachingHubLoading}
          onRefetchHub={refetchCoachingHub}
          tabActive={tab === "coaching" && !isPagerSidePage}
          onBackToWorkouts={() => handleSelectMainTab("saved")}
        />
      );
    }

    if (tab === "feed") {
      if (!currentUser) {
        return null;
      }
      // No `onClose` — Community renders embedded (no chevron, tab-bar-aware
      // scroll padding). `focusPostId` deep-links a tapped "community_post"
      // inbox notification straight to that post (see
      // handleInboxNotificationAction above).
      return (
        <CommunityScreen
          accessToken={accessToken}
          coachInbox={communityCoachInbox}
          completedWorkouts={completedWorkouts}
          focusPostId={pendingCommunityFocusPostId}
          initialTab={communityInitialTab}
          themeMode={themeMode}
          viewerUserId={currentUser.id}
          onHopInWorkout={handleHopInFromLive}
          onOpenPaywall={handleOpenCommunityUpgrade}
          onStartWorkout={handleStartCommunityWorkout}
        />
      );
    }

    if (tab === "charts") {
      return currentUser ? (
        <ProgressChartsScreen
          accessToken={accessToken}
          bodyWeightError={bodyWeightEntriesError}
          completedWorkouts={completedWorkouts}
          error={bodyWeightEntriesError || completedWorkoutsError}
          isLoading={bodyWeightEntriesLoading || completedWorkoutsLoading}
          isSubmittingWeightEntry={isBodyWeightSubmitting}
          onAddWeightEntry={handleAddBodyWeightEntry}
          onRetry={() => {
            if (accessToken) {
              void loadCompletedWorkouts(accessToken);
              void loadBodyWeightEntries(accessToken);
            }
          }}
          profile={currentUser}
          themeMode={themeMode}
          unitSystem={unitSystem}
          weightEntries={bodyWeightEntries}
        />
      ) : null;
    }

    return (
      <View style={[styles.loadingScreen, ...loadingScreenStyle]}>
        <Text style={styles.loadingBody}>
          This screen did not load. Go back to Workouts to continue.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to workouts"
          onPress={() => {
            setIsReferralsVisible(false);
            setIsCustomProgramVisible(false);
            setIsCustomProgramBuilderVisible(false);
            setIsNotificationsVisible(false);
            setIsSettingsVisible(false);
            setIsFitnessProfileVisible(false);
            setWorkoutPreviewRoutine(null);
            setWorkoutPreviewReplayRecord(null);
            setActiveTab("saved");
          }}
          style={({ pressed }) => [
            styles.billingCheckBuyNowButton,
            pressed ? styles.billingCheckBuyNowButtonPressed : null,
          ]}
        >
          <Text style={styles.billingCheckBuyNowText}>Back to workouts</Text>
        </Pressable>
      </View>
    );
  };

  const importError = submitError || pollError;

  const hubTourCoachmarkPlacement = useMemo<CoachmarkPlacement>(() => {
    return hubTourStep === "active_scroll" ? "topBanner" : "auto";
  }, [hubTourStep]);

  const hubTourCoachmarkCopy = useMemo(() => {
    switch (hubTourStep) {
      case "saved_card":
        return {
          title: getSavedWorkoutsCoachmarkTitle(onboardingSex),
          body: getSavedWorkoutsCoachmarkBody(onboardingSex),
        };
      case "library_demo":
        return {
          title: getHubTourLibraryCoachmarkTitle(onboardingSex),
          body: getHubTourLibraryCoachmarkBody(onboardingSex),
        };
      case "start_session":
        return {
          title: getHubTourStartSessionCoachmarkTitle(onboardingSex),
          body: getHubTourStartSessionCoachmarkBody(onboardingSex),
        };
      case "active_scroll":
        return {
          title: getHubTourScrollCoachmarkTitle(onboardingSex),
          body: getHubTourScrollCoachmarkBody(onboardingSex),
        };
      case "finish_workout":
        return {
          title: getHubTourFinishCoachmarkTitle(onboardingSex),
          body: getHubTourFinishCoachmarkBody(onboardingSex),
        };
      default:
        return { title: "", body: "" };
    }
  }, [hubTourStep, onboardingSex]);

  const hubTourCoachmarkShows = useMemo(() => {
    if (
      !POST_SIGNUP_HUB_GUIDANCE_ENABLED ||
      hubTourStep == null ||
      !hasBillingAccess ||
      needsCoachingIntake ||
      isFirstHubTipVisible ||
      isPostPaywallWelcomeVisible ||
      isPostPaywallInviteVisible ||
      isWelcomeBackVisible ||
      isAddWorkoutVisible
    ) {
      return false;
    }
    switch (hubTourStep) {
      case "saved_card":
        return (
          activeTab === "saved" &&
          !isSavedLibraryVisible &&
          !selectedSavedRoutine &&
          !workoutPreviewRoutine &&
          !selectedCompletedWorkout &&
          !isProfileVisible &&
          !(activeSession && isActiveWorkoutVisible) &&
          hubTourCoachRect != null
        );
      case "library_demo":
        return (
          isSavedLibraryVisible &&
          !selectedSavedRoutine &&
          !workoutPreviewRoutine
        );
      case "start_session":
        return (
          workoutPreviewRoutine != null &&
          isStarterDemoWorkoutTitle(workoutPreviewRoutine.title, onboardingSex)
        );
      case "active_scroll":
      case "finish_workout":
        return Boolean(activeSession && isActiveWorkoutVisible);
      default:
        return false;
    }
  }, [
    activeSession,
    activeTab,
    hasBillingAccess,
    hubTourCoachRect,
    hubTourStep,
    isActiveWorkoutVisible,
    isAddWorkoutVisible,
    isFirstHubTipVisible,
    needsCoachingIntake,
    isPostPaywallWelcomeVisible,
    isPostPaywallInviteVisible,
    isProfileVisible,
    isSavedLibraryVisible,
    onboardingSex,
    selectedCompletedWorkout,
    selectedSavedRoutine,
    workoutPreviewRoutine,
  ]);

  const handleHubTourTargetPress = useCallback(() => {
    switch (hubTourStep) {
      case "saved_card":
        setIsSavedLibraryVisible(true);
        return;
      case "library_demo": {
        const starterRoutine = savedWorkouts.find((routine) =>
          isStarterDemoWorkoutTitle(routine.title, onboardingSex),
        );
        if (starterRoutine) {
          // Open the preview first; the tour advances to "start_session" there.
          handleStartSessionWithPreview(starterRoutine);
        }
        return;
      }
      case "start_session":
        if (workoutPreviewRoutine) {
          const routine = workoutPreviewRoutine;
          setWorkoutPreviewRoutine(null);
          handleStartSession(routine);
        }
        return;
      default:
        return;
    }
  }, [
    handleStartSession,
    handleStartSessionWithPreview,
    hubTourStep,
    onboardingSex,
    savedWorkouts,
    selectedSavedRoutine,
    workoutPreviewRoutine,
  ]);

  const hubTourCoachmarkTargetPress =
    hubTourStep === "saved_card" ||
    hubTourStep === "library_demo" ||
    hubTourStep === "start_session"
      ? handleHubTourTargetPress
      : undefined;

  const hubQuickAccessBlocked = Boolean(
    selectedSavedRoutine ||
      workoutPreviewRoutine ||
      selectedCompletedWorkout ||
      workoutCelebration ||
      (activeSession && isActiveWorkoutVisible),
  );

  const hubQuickAccessBaseVisible =
    activeTab === "saved" && !hubQuickAccessBlocked && hasAppAccess;

  // Switch to one of the two primary bottom-nav tabs, clearing any open
  // subpage/modal state.
  const handleSelectMainTab = useCallback((tab: AppTab) => {
    setIsActiveWorkoutVisible(false);
    setSelectedCompletedWorkout(null);
    setIsEditingCompletedWorkout(false);
    setWorkoutCelebration(null);
    setWorkoutPreviewRoutine(null);
    setWorkoutPreviewReplayRecord(null);
    setIsFitnessProfileVisible(false);
    setIsSettingsVisible(false);
    setIsNotificationsVisible(false);
    setIsProfileVisible(false);
    setIsCustomProgramVisible(false);
    setIsCustomProgramBuilderVisible(false);
    setIsSavedLibraryVisible(false);
    setHubSubpage(null);
    setWorkoutHistoryDetail(null);
    setWorkoutHistoryEditing(false);
    setIsCoachingConnectionVisible(false);
    setIsCoachHubVisible(false);
    setSelectedCreator(null);
    setIsCreatorWorkoutsVisible(false);
    setIsCoachingDiscoveryVisible(false);
    setCoachingHubImmersive(false);
    setActiveTab(tab);
  }, []);

  const handleAndroidBackPress = useCallback((): boolean => {
    if (appVersionGate.state === "blocked") {
      return false;
    }

    if (!currentUser) {
      if (coachAuthVisible) {
        setCoachAuthVisible(false);
        return true;
      }
      if (coachingCodeEntryVisible) {
        handleCoachingCodeBack();
        return true;
      }
      if (authMode === "otp" && pendingOtpChallenge) {
        handleBackFromOtp();
        return true;
      }
      return false;
    }

    if (isOnboardingReviewVisible || needsV2Migration || needsUsername) {
      return false;
    }

    if (authMode === "otp" && pendingOtpChallenge) {
      handleBackFromOtp();
      return true;
    }

    if (pendingProfilePhotoOnboarding) {
      handleBackFromProfilePhotoOnboarding();
      return true;
    }

    if (pendingInstagramOnboarding) {
      handleBackFromInstagramOnboarding();
      return true;
    }

    if (pendingCommunityJoin) {
      handleBackFromCommunityJoin();
      return true;
    }

    if (scheduleAgainTarget != null && !isSchedulingAgain) {
      handleCloseScheduleAgain();
      return true;
    }
    if (hasAppAccess && isAddWorkoutVisible) {
      handleCloseAddWorkout();
      return true;
    }
    if (voiceWorkoutCreatedWarnings != null) {
      setVoiceWorkoutCreatedWarnings(null);
      return true;
    }
    if (scheduledConfirmation != null) {
      setScheduledConfirmation(null);
      return true;
    }
    if (isUpgradePaywallVisible) {
      handleDismissUpgradePaywall();
      return true;
    }
    if (coachProUnlock != null) {
      setCoachProUnlock(null);
      return true;
    }
    if (isServerUnavailableModalVisible) {
      setIsServerUnavailableModalVisible(false);
      return true;
    }
    if (isWelcomeBackVisible) {
      handleDismissWelcomeBack();
      return true;
    }
    if (isPostPaywallWelcomeVisible) {
      void handleDismissPostPaywallWelcome();
      return true;
    }
    if (isPostPaywallInviteVisible) {
      void handleContinuePostPaywallInvite();
      return true;
    }
    if (
      POST_SIGNUP_HUB_GUIDANCE_ENABLED &&
      isFirstHubTipVisible &&
      hasAppAccess
    ) {
      void handleDismissFirstHubTip();
      return true;
    }
    if (unscheduleWorkoutConfirm != null && !isUnschedulingWorkout) {
      setUnscheduleWorkoutConfirm(null);
      return true;
    }
    if (removeSavedWorkoutConfirm != null && !isRemovingSavedWorkout) {
      setRemoveSavedWorkoutConfirm(null);
      return true;
    }
    if (hubSubpage === "workout-history") {
      if (workoutHistoryDetail) {
        if (workoutHistoryEditing) {
          setWorkoutHistoryEditing(false);
          return true;
        }
        setWorkoutHistoryDetail(null);
        return true;
      }
      setHubSubpage("progress");
      return true;
    }
    if (hubSubpage != null) {
      setHubSubpage(null);
      return true;
    }
    if (isEditingCompletedWorkout) {
      setIsEditingCompletedWorkout(false);
      return true;
    }
    if (hubQuickAccessBaseVisible && isCustomProgramVisible) {
      setIsCustomProgramVisible(false);
      return true;
    }
    if (hubQuickAccessBaseVisible && isSavedLibraryVisible) {
      setIsSavedLibraryVisible(false);
      if (hubTourStep === "library_demo") {
        setHubTourStep("saved_card");
        setHubTourCoachRect(null);
      }
      return true;
    }
    if (isCustomProgramBuilderVisible) {
      setIsCustomProgramBuilderVisible(false);
      return true;
    }
    if (isManageProPlansVisible) {
      setIsManageProPlansVisible(false);
      return true;
    }
    if (isCancelRetentionVisible) {
      handleCancelRetentionClose();
      return true;
    }
    if (intakeReviewPromptVisible) {
      handleDismissIntakeReview();
      return true;
    }
    if (isCancellationFeedbackVisible) {
      handleCancellationFeedbackClose();
      return true;
    }
    if (isManageProCreatorCodeVisible) {
      setIsManageProCreatorCodeVisible(false);
      return true;
    }
    if (isManageProMenuVisible) {
      setIsManageProMenuVisible(false);
      return true;
    }
    if (viewingWorkoutLogsSessionId != null) {
      setViewingWorkoutLogsSessionId(null);
      return true;
    }
    if (activeSession && isActiveWorkoutVisible) {
      return false;
    }
    if (workoutCelebration) {
      setWorkoutCelebration(null);
      return true;
    }
    if (showPublicLives) {
      closePublicLives();
      return true;
    }
    if (workoutPreviewRoutine) {
      setWorkoutPreviewRoutine(null);
      setWorkoutPreviewReplayRecord(null);
      if (hubTourStep === "start_session") {
        setHubTourStep("library_demo");
        setHubTourCoachRect(null);
      }
      return true;
    }
    if (selectedCompletedWorkout) {
      setIsEditingCompletedWorkout(false);
      setSelectedCompletedWorkout(null);
      return true;
    }
    if (selectedSavedRoutine) {
      setSelectedSavedRoutine(null);
      setOpenManualExercisePicker(false);
      if (hubTourStep === "start_session") {
        setHubTourStep("library_demo");
        setHubTourCoachRect(null);
      }
      return true;
    }
    if (isCoachHubVisible) {
      setIsCoachHubVisible(false);
      return true;
    }
    if (isFitnessProfileVisible) {
      setIsFitnessProfileVisible(false);
      return true;
    }
    if (debugOnboardingIndex != null) {
      setDebugOnboardingIndex(null);
      return true;
    }
    if (isSettingsVisible) {
      setIsSettingsVisible(false);
      return true;
    }
    if (isReferralsVisible) {
      setIsReferralsVisible(false);
      return true;
    }
    if (isNotificationsVisible) {
      setIsNotificationsVisible(false);
      return true;
    }
    if (coachingHubImmersive) {
      setCoachingHubImmersive(false);
      return true;
    }
    if (isCoachingDiscoveryVisible) {
      setIsCoachingDiscoveryVisible(false);
      return true;
    }
    if (selectedCreator) {
      setSelectedCreator(null);
      return true;
    }
    if (isCreatorWorkoutsVisible) {
      setIsCreatorWorkoutsVisible(false);
      return true;
    }
    if (activeTab !== "saved") {
      setActiveTab("saved");
      return true;
    }

    return false;
  }, [
    activeSession,
    activeTab,
    appVersionGate.state,
    authMode,
    closePublicLives,
    coachAuthVisible,
    coachProUnlock,
    coachingCodeEntryVisible,
    coachingHubImmersive,
    currentUser,
    debugOnboardingIndex,
    handleCoachingCodeBack,
    handleBackFromCommunityJoin,
    handleBackFromInstagramOnboarding,
    handleBackFromProfilePhotoOnboarding,
    handleBackFromOtp,
    handleCancelRetentionClose,
    handleCancellationFeedbackClose,
    handleCloseAddWorkout,
    handleCloseScheduleAgain,
    handleContinuePostPaywallInvite,
    handleDismissFirstHubTip,
    handleDismissIntakeReview,
    handleDismissPostPaywallWelcome,
    handleDismissUpgradePaywall,
    handleDismissWelcomeBack,
    hasAppAccess,
    hasSeenTrialExplainer,
    introTrialAvailable,
    hubQuickAccessBaseVisible,
    hubSubpage,
    hubTourStep,
    intakeReviewPromptVisible,
    isActiveWorkoutVisible,
    isAddWorkoutVisible,
    isCancelRetentionVisible,
    isCancellationFeedbackVisible,
    isCoachHubVisible,
    isCoachingDiscoveryVisible,
    isCreatorWorkoutsVisible,
    isCustomProgramBuilderVisible,
    isCustomProgramVisible,
    isEditingCompletedWorkout,
    isFirstHubTipVisible,
    isFitnessProfileVisible,
    isManageProCreatorCodeVisible,
    isManageProMenuVisible,
    isManageProPlansVisible,
    isNotificationsVisible,
    isOnboardingReviewVisible,
    isPostPaywallInviteVisible,
    isPostPaywallWelcomeVisible,
    isReferralsVisible,
    isRemovingSavedWorkout,
    isSavedLibraryVisible,
    isSchedulingAgain,
    isServerUnavailableModalVisible,
    isSettingsVisible,
    isUnschedulingWorkout,
    isUpgradePaywallVisible,
    isWelcomeBackVisible,
    needsUsername,
    needsV2Migration,
    pendingCommunityJoin,
    pendingInstagramOnboarding,
    pendingProfilePhotoOnboarding,
    pendingOtpChallenge,
    posthog,
    removeSavedWorkoutConfirm,
    scheduleAgainTarget,
    scheduledConfirmation,
    selectedCompletedWorkout,
    selectedCreator,
    selectedSavedRoutine,
    setCoachingHubImmersive,
    showPublicLives,
    unscheduleWorkoutConfirm,
    upgradePromptKey,
    viewingWorkoutLogsSessionId,
    voiceWorkoutCreatedWarnings,
    workoutCelebration,
    workoutHistoryDetail,
    workoutHistoryEditing,
    workoutPreviewRoutine,
  ]);

  useHardwareBackHandler(handleAndroidBackPress);

  // The redesigned coaching member experience renders its own full-width
  // bottom bar (Today/Plan/Fuel/Coach), so the global Workouts|Coaching pill is
  // hidden while it's showing. Non-member coaching paths (discovery/connection)
  // and creator subpages keep the global pill for navigation back to Workouts.
  const coachingMemberTabVisible =
    activeTab === "coaching" &&
    isCoachingMember &&
    !selectedCreator &&
    !isCoachingDiscoveryVisible &&
    !isCoachingConnectionVisible;

  // Bottom nav is only available on the primary tab screens — not during a
  // workout, modal, or subpage.
  const isBottomNavVisible =
    !coachingMemberTabVisible &&
    !isFitnessProfileVisible &&
    !isSettingsVisible &&
    !isNotificationsVisible &&
    !isReferralsVisible &&
    !isCustomProgramVisible &&
    !isCustomProgramBuilderVisible &&
    !isSavedLibraryVisible &&
    !hubSubpage &&
    activeTab !== "coach" &&
    activeTab !== "logs" &&
    !(activeSession && isActiveWorkoutVisible) &&
    !workoutPreviewRoutine &&
    !selectedSavedRoutine &&
    !selectedCompletedWorkout &&
    !workoutCelebration &&
    !coachingHubImmersive &&
    !showPublicLives &&
    !isCoachHubVisible;

  const tabSwipeEnabled =
    // Coaching has its own section pager (Today/Plan/Fuel/Coach) plus a
    // "Back to hub" chip — disable the outer Workouts↔Coaching swipe here so
    // the two horizontal pagers don't fight.
    isBottomNavVisible &&
    activeTab !== "coaching" &&
    !selectedCreator &&
    !isCreatorWorkoutsVisible &&
    !isCoachingDiscoveryVisible &&
    !isCoachingConnectionVisible &&
    !selectedSavedRoutine &&
    !selectedCompletedWorkout &&
    (["saved", "feed", "coaching"] as AppTab[]).includes(activeTab);

  // Keep the pager mounted for shell overlays (settings, logs, etc.) so back
  // navigation is instant instead of remounting three tab pages. Hub immersive
  // sub-views (check-in, chat, live) are modals rendered inside CoachHub, so
  // the pager MUST stay mounted while they're open — unmounting it here would
  // destroy the modal the moment it opens.
  const mainTabPagerMounted =
    hasAppAccess &&
    (["saved", "feed", "coaching", "logs", "coach"] as AppTab[]).includes(
      activeTab === "profile" ? "saved" : activeTab,
    ) &&
    !(activeSession && isActiveWorkoutVisible) &&
    !workoutPreviewRoutine &&
    !selectedSavedRoutine &&
    !selectedCompletedWorkout &&
    !isCoachHubVisible &&
    !showPublicLives;

  const pagerActiveTab: AppTab =
    activeTab === "logs" || activeTab === "coach" || activeTab === "profile"
      ? "saved"
      : activeTab;

  const bottomNavActiveTab: AppTab =
    activeTab === "profile" ? "saved" : activeTab;

  const analyticsScreenName = !currentUser
    ? "authentication"
    : !hasAppAccess
      ? "access"
      : isSettingsVisible
        ? "settings"
        : isNotificationsVisible
          ? "notifications"
          : isReferralsVisible
            ? "referrals"
            : isFitnessProfileVisible
              ? "fitness_profile"
              : isProfileVisible
                ? "profile"
                : activeSession && isActiveWorkoutVisible
                  ? "active_workout"
                  : workoutPreviewRoutine
                    ? "workout_preview"
                    : selectedSavedRoutine
                      ? "saved_workout"
                      : selectedCompletedWorkout
                        ? "completed_workout"
                        : isCoachHubVisible
                          ? "coach_hub"
                          : showPublicLives
                            ? "public_lives"
                            : activeTab;

  useEffect(() => {
    posthog.register({
      active_tab: activeTab,
      screen_name: analyticsScreenName,
    });
    posthog.screen(analyticsScreenName, {
      active_tab: activeTab,
      authenticated: Boolean(currentUser?.id),
    });
  }, [activeTab, analyticsScreenName, currentUser?.id]);

  const mainTabScreen = mainTabPagerMounted ? (
    <MainTabPager
      activeTab={pagerActiveTab}
      scrollEnabled={tabSwipeEnabled}
      onTabChange={handleSelectMainTab}
      renderPage={(tab) => renderAuthenticatedScreen(tab)}
    />
  ) : (
    renderAuthenticatedScreen()
  );

  return (
    <RootErrorBoundary
      userId={currentUser?.id ?? null}
      userEmail={currentUser?.email ?? null}
      userName={currentUser?.full_name ?? null}
    >
    <LocalizationProvider>
    <PostHogProvider
      autocapture={{
        captureTouches: true,
        captureScreens: false,
        customLabelProp: "ph-label",
        maxElementsCaptured: 20,
        propsToCapture: [
          "testID",
          "accessibilityLabel",
          "accessibilityRole",
          "ph-label",
          "children",
        ],
      }}
      client={posthog}
      debug={false}
    >
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
    <GestureHandlerRootView style={[styles.flexRoot, styles.flexRootBg]}>
    <EntitlementsProvider
      isPro={isPro}
      isProLoading={isProEntitlementLoading}
      userId={currentUser?.id ?? null}
      onPromptUpgrade={(key) => openUpgradePrompt(key as UpgradePromptKey)}
    >
      <DeviceInsetsProvider>
      <SafeAreaView
        edges={
          // Welcome landing is edge-to-edge under the status bar (video hero).
          !currentUser &&
          !coachSession &&
          !coachAuthVisible &&
          !coachingCodeEntryVisible &&
          authMode !== "otp" &&
          authLandingIndex === 0
            ? ["left", "right"]
            : Platform.OS === "android"
              ? ["top", "left", "right", "bottom"]
              : ["left", "right"]
        }
        style={styles.safeArea}
      >
      <AppShellInsetsProvider>
      <StatusBar style={themeMode === "dark" ? "light" : "dark"} />
      <AppScreenFrame style={styles.appShell}>
        {appVersionGate.state === "blocked" ? (
          <UpdateRequiredScreen
            onRecheck={appVersionGate.recheck}
            themeMode={themeMode}
          />
        ) : appVersionGate.state === "checking" ||
        !isAuthReady ||
        !canRenderApp ||
        !isMinSplashDone ||
        (userPastOnboarding &&
          v2MigrationState === "unknown" &&
          !v2MigrationTimedOut) ? (
          <View style={[styles.loadingScreen, ...loadingScreenStyle]}>
            <FitfoLoadingAnimation
              caption="LOADING"
              label="FitFo is loading"
              showBrandPrefix
              size={splashLogoSize}
              themeMode={themeMode}
            />
          </View>
        ) : currentUser ? (
          authMode === "otp" && pendingOtpChallenge ? (
            <OtpVerificationScreen
              error={authError}
              intent={pendingOtpChallenge.intent}
              isResending={isResendingOtp}
              isSubmitting={authSubmittingMode === "otp"}
              notice={authNotice}
              onBack={handleBackFromOtp}
              onResend={handleResendOtp}
              onVerify={handleVerifyOtp}
              channel={pendingOtpChallenge.channel ?? "sms"}
              phone={pendingOtpChallenge.phone}
              sentAt={pendingOtpChallenge.sentAt}
              themeMode={themeMode}
            />
          ) : isOnboardingReviewVisible ? (
            <AuthLandingScreen
              activeIndex={authLandingIndex}
              authMode={authMode === "login" ? "login" : "signup"}
              error={authError}
              initialFullName={authPrefillFullName || currentUser.full_name}
              initialOnboardingPayload={onboardingReviewPayload}
              initialPhoneNumber={authPrefillPhone || currentUser.phone || ""}
              initialProposedUsername={onboardingReviewUsername}
              initialUsernameAvailable={Boolean(onboardingReviewUsername)}
              isAppleSubmitting={authSubmittingMode === "apple"}
              isGoogleSubmitting={authSubmittingMode === "google"}
              isEmailSubmitting={authSubmittingMode === "email"}
              isUsernameSubmitting={authSubmittingMode === "username"}
              isSubmitting={
                authMode === "signup"
                  ? authSubmittingMode === "signup"
                  : authSubmittingMode === "login"
              }
              notice={authNotice}
              onAppleSignIn={handleAppleSignIn}
              onGoogleSignIn={handleGoogleSignIn}
              onChangeIndex={setAuthLandingIndex}
              onCompleteReview={handleCompleteAuthLandingReview}
              onCreateAccount={handleCreateAccount}
              onLogin={handleLogin}
              onEmailLogin={handleEmailLogin}
              onEmailLoginWithCode={handleEmailLoginWithCode}
              onEmailSignup={handleEmailSignup}
              onRequestPasswordReset={handleRequestPasswordReset}
              onResetPassword={handleResetPassword}
              passwordResetToken={passwordResetToken}
              onClearPasswordResetToken={() => setPasswordResetToken(null)}
              isPasswordResetSubmitting={
                authSubmittingMode === "password_reset" ||
                authSubmittingMode === "password_reset_request"
              }
              onUsernameLogin={handleUsernameLogin}
              onUsernameSignup={handleUsernameSignup}
              onOnboardingPayloadChange={setAuthLandingOnboardingPayload}
              onProposedUsernameChange={setProposedUsername}
              onSelectMode={handleSelectModeFromOnboardingReview}
              onBeginSignupOnboarding={handleBeginSignupOnboarding}
              onSignupOnboardingFromLoginChange={setSignupOnboardingFromLogin}
              onUnitSystemChange={handleUnitSystemChange}
              signupOnboardingFromLogin={signupOnboardingFromLogin}
              themeMode={themeMode}
            />
          ) : needsV2Migration ? (
            <V2MigrationScreen
              accessToken={accessToken}
              onComplete={handleCompleteV2Migration}
              onSaveInstagram={handleUpdateFitnessProfileInstagram}
              onSaveProfile={handleUpdateFitnessProfile}
              onSaveUsername={handleV2SaveUsername}
              onUnitSystemChange={handleUnitSystemChange}
              profile={currentUser}
              themeMode={themeMode}
              unitSystem={unitSystem}
            />
          ) : pendingInstagramOnboarding ? (
            <InstagramHandleScreen
              accessToken={accessToken}
              error={instagramError}
              initialHandle={currentUser?.instagram_handle}
              isSubmitting={isInstagramSubmitting}
              onBack={handleBackFromInstagramOnboarding}
              onContinue={handleInstagramOnboardingContinue}
              onSkip={handleInstagramOnboardingSkip}
              themeMode={themeMode}
            />
          ) : pendingProfilePhotoOnboarding ? (
            <ProfilePhotoOnboardingScreen
              avatarRevision={currentUser?.updated_at}
              avatarUrl={currentUser?.avatar_url}
              fallbackInitials={(
                currentUser?.full_name?.trim() ||
                currentUser?.username?.trim() ||
                proposedUsername?.trim() ||
                "F"
              )
                .split(/\s+/)
                .map((part) => part[0] || "")
                .join("")
                .slice(0, 2)
                .toUpperCase()}
              isBusy={isAvatarBusy || isInstagramSubmitting}
              onBack={handleBackFromProfilePhotoOnboarding}
              onContinue={() => {
                void handleProfilePhotoOnboardingContinue();
              }}
              onManagePhoto={handleManageProfilePhoto}
              themeMode={themeMode}
            />
          ) : needsUsername ? (
            <UsernameScreen
              accessToken={accessToken}
              error={usernameError}
              isSubmitting={isUsernameSubmitting}
              onSubmit={handleSaveUsername}
              themeMode={themeMode}
            />
          ) : pendingCommunityJoin ? (
            <JoinCommunityScreen
              accessToken={accessToken}
              error={communityJoinError}
              isSubmitting={isClaimingCommunity}
              onBack={handleBackFromCommunityJoin}
              onClaim={handleClaimCommunityCode}
              onSkip={handleSkipCommunityJoin}
              themeMode={themeMode}
            />
          ) : pendingOnboardingReview ? (
            <OnboardingReviewScreen
              daysPerWeek={currentUser.onboarding?.days_per_week}
              firstName={currentUser.full_name?.trim().split(/\s+/)[0] || null}
              goal={currentUser.onboarding?.goals?.[0] ?? null}
              // Stories already ran in the onboarding carousel — jump to offer build.
              initialPhase="personalizing"
              onContinue={handleCompleteOnboardingReview}
              themeMode={themeMode}
            />
          ) : (isBillingCheckPending || coachingAccessResolving) &&
            !hasAppAccess ? (
            <View style={[styles.loadingScreen, ...loadingScreenStyle]}>
              <FitfoLoadingAnimation
                caption="checking access"
                label="Getting your account ready"
                showBrandPrefix
                size={splashLogoSize}
                themeMode={themeMode}
              />
              {billingCheckShowBuyNow ? (
                <View
                  style={[
                    styles.billingCheckActions,
                    { paddingBottom: screenBottomInset },
                  ]}
                >
                  <Text style={styles.billingCheckHint}>
                    Taking longer than usual? Continue to subscribe.
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Continue with free Fitfo"
                    onPress={handleContinueFree}
                    style={({ pressed }) => [
                      styles.billingCheckBuyNowButton,
                      pressed ? styles.billingCheckBuyNowButtonPressed : null,
                    ]}
                  >
                    <Text style={styles.billingCheckBuyNowText}>
                      Continue with free Fitfo
                    </Text>
                    <Ionicons
                      color={theme.colors.surface}
                      name="arrow-forward"
                      size={18}
                    />
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : !hasAppAccess ? (
            <PaywallScreen
              error={revenueCat.error}
              isLoading={revenueCat.isLoading}
              onContinueFree={handleContinueFree}
              onManageSubscription={handleManageSubscription}
              onPurchasePackage={revenueCat.purchasePackage}
              onRestorePurchases={revenueCat.restorePurchases}
              onUnlocked={handlePaywallUnlocked}
              themeMode={themeMode}
            />
          ) : (
            <View style={styles.appShell}>
              <View style={styles.screenArea}>
                {mainTabScreen}
                <FitFoModal
                  animationType="slide"
                  onRequestClose={handleCloseCommunity}
                  presentationStyle="fullScreen"
                  reserveSystemChrome={false}
                  visible={isCommunityVisible}
                >
                  <CommunityScreen
                    accessToken={accessToken}
                    coachInbox={communityCoachInbox}
                    completedWorkouts={completedWorkouts}
                    initialCoachDmId={pendingCommunityCoachDmId}
                    initialDmUserId={pendingCommunityDmUserId}
                    initialTab={communityInitialTab}
                    themeMode={themeMode}
                    viewerUserId={currentUser.id}
                    onClose={handleCloseCommunity}
                    onHopInWorkout={handleHopInFromLive}
                    onOpenPaywall={handleOpenCommunityUpgrade}
                    onStartWorkout={handleStartCommunityWorkout}
                  />
                </FitFoModal>
                {isSettingsVisible && currentUser ? (
                  <View style={styles.fullScreenOverlay}>
                    <SettingsScreen
                      onClose={() => setIsSettingsVisible(false)}
                      onLogout={handleLogout}
                      onDeleteAccount={handleDeleteAccount}
                      onManageSubscription={handleManageSubscription}
                      onEditOnboarding={() => setIsFitnessProfileVisible(true)}
                      onPreviewOnboarding={() => setDebugOnboardingIndex(2)}
                      onUpdateUsername={handleUpdateUsername}
                      usernameChangedAt={usernameChangedAt}
                      isDeletingAccount={isDeletingAccount}
                      profile={currentUser}
                      themeMode={themeMode}
                      accessToken={accessToken}
                      onProfileUpdated={setCurrentUser}
                      onProCodeRedeemed={async () => {
                        await handleCreatorPassRedeemed();
                        void revenueCat.refreshCustomerInfo();
                      }}
                      openCalendarSettingsOnMount={openCalendarSettingsOnMount}
                      onCalendarSettingsOpened={() => setOpenCalendarSettingsOnMount(false)}
                      onOpenReferrals={() => setIsReferralsVisible(true)}
                      onWorkoutsImported={() => {
                        if (accessToken) {
                          void loadSavedWorkouts(accessToken);
                        }
                      }}
                    />
                  </View>
                ) : null}
                {isFitnessProfileVisible && currentUser ? (
                  <View style={styles.fullScreenOverlay}>
                    <FitnessProfileScreen
                      accessToken={accessToken}
                      isProfilePhotoBusy={isAvatarBusy}
                      onBack={() => setIsFitnessProfileVisible(false)}
                      onManageProfilePhoto={handleManageProfilePhoto}
                      onSave={handleUpdateFitnessProfile}
                      onSaveInstagram={handleUpdateFitnessProfileInstagram}
                      onUnitSystemChange={handleUnitSystemChange}
                      profile={currentUser}
                      themeMode={themeMode}
                      unitSystem={unitSystem}
                    />
                  </View>
                ) : null}
                {__DEV__ && debugOnboardingIndex != null && currentUser ? (
                  <View style={styles.fullScreenOverlay}>
                    <AuthLandingScreen
                      activeIndex={debugOnboardingIndex}
                      authMode="signup"
                      initialFullName={currentUser.full_name}
                      initialOnboardingPayload={onboardingReviewPayload}
                      initialPhoneNumber={currentUser.phone ?? undefined}
                      initialProposedUsername={currentUser.username}
                      initialUsernameAvailable={Boolean(currentUser.username)}
                      onAppleSignIn={() => undefined}
                      onChangeIndex={setDebugOnboardingIndex}
                      onCompleteReview={() => setDebugOnboardingIndex(null)}
                      onCreateAccount={() => undefined}
                      onLogin={() => undefined}
                      onSelectMode={() => setDebugOnboardingIndex(null)}
                      themeMode={themeMode}
                    />
                  </View>
                ) : null}
                {isNotificationsVisible ? (
                  <View style={styles.fullScreenOverlay}>
                    <NotificationsScreen
                      notifications={inboxNotifications}
                      onBack={() => setIsNotificationsVisible(false)}
                      onMarkAllRead={() => {
                        void handleMarkAllInboxRead();
                      }}
                      onOpenNotification={(notification) => {
                        void handleOpenInboxNotification(notification);
                      }}
                      themeMode={themeMode}
                    />
                  </View>
                ) : null}
                {isReferralsVisible ? (
                  <View style={styles.fullScreenOverlay}>
                    {!accessToken ? (
                      <View style={[styles.loadingScreen, ...loadingScreenStyle]}>
                        <ActivityIndicator color={theme.colors.primary} size="large" />
                      </View>
                    ) : (
                      <ReferralScreen
                        accessToken={accessToken}
                        onBack={() => setIsReferralsVisible(false)}
                        themeMode={themeMode}
                      />
                    )}
                  </View>
                ) : null}
                {activeTab === "coach" && mainTabPagerMounted && currentUser ? (
                  <View style={styles.fullScreenOverlay}>
                    <RecoveryMapScreen
                      completedWorkouts={completedWorkouts}
                      onBack={() => setActiveTab("saved")}
                      onOpenWorkouts={() => setActiveTab("saved")}
                      onStartWorkout={handleOpenAddWorkout}
                      profile={currentUser}
                      themeMode={themeMode}
                      variant="modal"
                    />
                  </View>
                ) : null}
                {showPublicLives && accessToken ? (
                  <View style={styles.publicLivesOverlay}>
                    <PublicLivesScreen
                      accessToken={accessToken}
                      themeMode={themeMode}
                      onBack={closePublicLives}
                      initialSessionId={pendingPublicLiveSessionId}
                      onInitialSessionConsumed={() => setPendingPublicLiveSessionId(null)}
                      onSaveUsername={handleUpdateUsername}
                      username={currentUser?.username ?? null}
                      usernameChangedAt={usernameChangedAt}
                    />
                  </View>
                ) : null}
                {accessToken ? (
                  <ClientPrivateCallHost
                    accessToken={accessToken}
                    pendingCallId={pendingPrivateCallId}
                    themeMode={themeMode}
                    onConsumePendingCallId={() => setPendingPrivateCallId(null)}
                  />
                ) : null}
                {workoutCelebration ? (
                  <WorkoutCelebrationScreen
                    appleHealthSync={workoutCelebration.appleHealthSync}
                    durationSec={workoutCelebration.durationSec}
                    energySummary={workoutCelebration.energySummary}
                    liftSnapshots={latestLiftSnapshots}
                    nextSession={workoutCelebration.nextSession}
                    nextWorkoutOffer={workoutCelebration.nextWorkoutOffer}
                    onDone={handleCelebrationDone}
                    onOpenRecovery={handleOpenRecoveryFromCelebration}
                    onScheduleAgain={
                      workoutCelebration.nextSession
                        ? undefined
                        : handleScheduleAgainFromCelebration
                    }
                    onScheduleNextWorkout={handleScheduleNextFromCelebration}
                    priorWorkouts={completedWorkouts.filter(
                      (record) => record.id !== workoutCelebration.workout.id,
                    )}
                    profile={currentUser}
                    streakDays={workoutCelebration.streakDays}
                    themeMode={themeMode}
                    username={currentUser?.username ?? null}
                    workout={workoutCelebration.workout}
                  />
                ) : null}
                <SavedWorkoutsCoachmark
                  body={hubTourCoachmarkCopy.body}
                  onTargetPress={hubTourCoachmarkTargetPress}
                  placement={hubTourCoachmarkPlacement}
                  rect={hubTourCoachRect}
                  themeMode={themeMode}
                  title={hubTourCoachmarkCopy.title}
                  visible={
                    POST_SIGNUP_HUB_GUIDANCE_ENABLED && hubTourCoachmarkShows
                  }
                />
              </View>
              {isBottomNavVisible ? (
                <BottomNav
                  activeTab={bottomNavActiveTab}
                  badges={{ feed: communityFabUnreadCount }}
                  onChangeTab={handleSelectMainTab}
                  onCoachingTabMeasured={setCoachingTabRect}
                  onImportWorkout={() => {
                    setIsFitnessProfileVisible(false);
                    setIsSettingsVisible(false);
                    setIsNotificationsVisible(false);
                    setIsProfileVisible(false);
                    setIsCustomProgramVisible(false);
                    setIsCustomProgramBuilderVisible(false);
                    handleOpenAddWorkout();
                  }}
                  themeMode={themeMode}
                />
              ) : null}
              <CoachingTabTip
                body={
                  needsCoachingIntakeTip
                    ? undefined
                    : "Plan, check-ins, and coach chat."
                }
                onDismiss={handleDismissCoachingTabTip}
                onOpenCoaching={handleExploreCoachingFromIntro}
                primaryLabel={
                  needsCoachingIntakeTip ? "Complete intake" : "Open Coaching"
                }
                rect={coachingTabRect}
                themeMode={themeMode}
                title={
                  needsCoachingIntakeTip
                    ? "Finish your coaching brief"
                    : "Coaching lives here"
                }
                visible={
                  Boolean(currentUser) &&
                  hasAppAccess &&
                  isBottomNavVisible &&
                  Boolean(coachingTabRect) &&
                  activeTab !== "coaching" &&
                  !needsUsername &&
                  !lowTierCommunityIntakeGateActive &&
                  !pendingOnboardingReview &&
                  !pendingCommunityJoin &&
                  ((needsCoachingIntakeTip &&
                    !intakeTipDismissedThisSession) ||
                    (!needsCoachingIntakeTip &&
                      !hasSeenCoachingIntro &&
                      !alreadyCoachingMember &&
                      !coachingHubLoading))
                }
              />
            </View>
          )
        ) : coachSession ? (
          <CoachShell
            session={coachSession}
            onSignOut={() => {
              setCoachSession(null);
              setCoachAuthVisible(false);
              void clearCoachSession();
            }}
            themeMode={themeMode}
          />
        ) : coachAuthVisible ? (
          <CoachAuthScreen
            onAuthed={(session) => {
              setCoachAuthVisible(false);
              setCoachSession(session);
            }}
            onBack={() => setCoachAuthVisible(false)}
            themeMode={themeMode}
          />
        ) : coachingCodeEntryVisible ? (
          <CoachingCodeEntryScreen
            onBack={handleCoachingCodeBack}
            onContinue={handleCoachingCodeContinue}
            themeMode={themeMode}
          />
        ) : authMode === "otp" && pendingOtpChallenge ? (
          <OtpVerificationScreen
            error={authError}
            intent={pendingOtpChallenge.intent}
            isResending={isResendingOtp}
            isSubmitting={authSubmittingMode === "otp"}
            notice={authNotice}
            onBack={handleBackFromOtp}
            onResend={handleResendOtp}
            onVerify={handleVerifyOtp}
            channel={pendingOtpChallenge.channel ?? "sms"}
            phone={pendingOtpChallenge.phone}
            sentAt={pendingOtpChallenge.sentAt}
            themeMode={themeMode}
          />
        ) : (
          <AuthLandingScreen
            activeIndex={authLandingIndex}
            error={authError}
            initialFullName={authPrefillFullName}
            initialPhoneNumber={authPrefillPhone}
            initialProposedUsername={proposedUsername}
            initialUsernameAvailable={Boolean(proposedUsername)}
            isAppleSubmitting={authSubmittingMode === "apple"}
            isGoogleSubmitting={authSubmittingMode === "google"}
            isEmailSubmitting={authSubmittingMode === "email"}
            isUsernameSubmitting={authSubmittingMode === "username"}
            isSubmitting={
              authMode === "signup"
                ? authSubmittingMode === "signup"
                : authSubmittingMode === "login"
            }
            notice={authNotice}
            onAppleSignIn={handleAppleSignIn}
            onGoogleSignIn={handleGoogleSignIn}
            onChangeIndex={setAuthLandingIndex}
            onCreateAccount={handleCreateAccount}
            onLogin={handleLogin}
            onEmailLogin={handleEmailLogin}
            onEmailLoginWithCode={handleEmailLoginWithCode}
            onEmailSignup={handleEmailSignup}
            onRequestPasswordReset={handleRequestPasswordReset}
            onResetPassword={handleResetPassword}
            passwordResetToken={passwordResetToken}
            onClearPasswordResetToken={() => setPasswordResetToken(null)}
            isPasswordResetSubmitting={
              authSubmittingMode === "password_reset" ||
              authSubmittingMode === "password_reset_request"
            }
            onUsernameLogin={handleUsernameLogin}
            onUsernameSignup={handleUsernameSignup}
            onOnboardingPayloadChange={setAuthLandingOnboardingPayload}
            onProposedUsernameChange={setProposedUsername}
            onUnitSystemChange={handleUnitSystemChange}
            onSelectCoach={() => {
              setAuthError(null);
              setAuthNotice(null);
              setCoachAuthVisible(true);
            }}
            onSelectCoachingCode={handleSelectCoachingCode}
            onSelectMode={(mode) => {
              setAuthLandingIndex(AUTH_LANDING_AUTH_INDEX);
              setPendingOtpChallenge(null);
              setAuthError(null);
              setAuthNotice(null);
              if (mode === "login") {
                setAuthLandingOnboardingPayload(null);
                setSignupOnboardingFromLogin(false);
              }
              setAuthMode(mode);
            }}
            onBeginSignupOnboarding={handleBeginSignupOnboarding}
            onSignupOnboardingFromLoginChange={setSignupOnboardingFromLogin}
            signupOnboardingFromLogin={signupOnboardingFromLogin}
            authMode={authMode === "signup" ? "signup" : "login"}
            themeMode={themeMode}
          />
        )}
      </AppScreenFrame>

      <HubQuickAccessModal
        onClose={() => setViewingWorkoutLogsSessionId(null)}
        themeMode={themeMode}
        visible={Boolean(accessToken && viewingWorkoutLogsSessionId)}
      >
        {accessToken && viewingWorkoutLogsSessionId ? (
          <WorkoutLogDetailScreen
            accessToken={accessToken}
            sessionId={viewingWorkoutLogsSessionId}
            themeMode={themeMode}
            onBack={() => setViewingWorkoutLogsSessionId(null)}
          />
        ) : null}
      </HubQuickAccessModal>

      <ManageProMenuModal
        onClose={() => setIsManageProMenuVisible(false)}
        onSelect={handleManageProMenuSelect}
        themeMode={themeMode}
        visible={isManageProMenuVisible}
      />

      <ManageProCreatorCodeModal
        accessToken={accessToken}
        autoApplyInitialCode={autoApplyCreatorCode}
        initialCode={creatorCodePrefill}
        onClose={() => {
          setIsManageProCreatorCodeVisible(false);
          setCreatorCodePrefill(null);
          setAutoApplyCreatorCode(false);
        }}
        onRedeemed={async () => {
          await handleCreatorPassRedeemed();
          void revenueCat.refreshCustomerInfo();
          setCreatorCodePrefill(null);
          setAutoApplyCreatorCode(false);
        }}
        themeMode={themeMode}
        visible={isManageProCreatorCodeVisible}
      />

      <CancellationFeedbackModal
        isSubmitting={isCancellationFeedbackSubmitting}
        submitError={cancellationFeedbackError}
        onClose={handleCancellationFeedbackClose}
        onSubmit={handleCancellationFeedbackSubmit}
        themeMode={themeMode}
        visible={isCancellationFeedbackVisible}
      />

      <WorkoutDiscardFeedbackModal
        onSelect={handleDiscardFeedbackSelect}
        onSkip={handleDiscardFeedbackSkip}
        themeMode={themeMode}
        visible={discardFeedbackContext != null}
      />

      <CustomExerciseSuggestionModal
        onDismiss={() =>
          setWorkoutCelebration((current) =>
            current
              ? { ...current, promptExerciseSuggestion: false }
              : current,
          )
        }
        prefill={workoutCelebration?.customExercisePrefill ?? []}
        themeMode={themeMode}
        userEmail={currentUser?.email ?? null}
        visible={Boolean(workoutCelebration?.promptExerciseSuggestion)}
      />

      <ReviewPromptModal
        analyticsContext="intake"
        eyebrow="Brief sent to your coach"
        onDismiss={handleDismissIntakeReview}
        themeMode={themeMode}
        title="You're all set. Mind leaving a review?"
        visible={
          intakeReviewPromptVisible && !lowTierCommunityIntakeGateActive
        }
      />

      <CancelRetentionModal
        cancelReason={pendingCancelReason}
        onAcceptOffer={handleCancelRetentionAccept}
        onClose={handleCancelRetentionClose}
        onContinueCancel={handleCancelRetentionContinue}
        themeMode={themeMode}
        visible={isCancelRetentionVisible}
      />

      {isManageProPlansVisible ? (
        <View style={[StyleSheet.absoluteFill, styles.upgradePaywallOverlay]}>
          <ViewPlansScreen
            currentProductId={activeSubscriptionProductId}
            error={revenueCat.error}
            isLoading={revenueCat.isLoading}
            onBack={() => setIsManageProPlansVisible(false)}
            onPurchaseProduct={revenueCat.purchaseProduct}
            onRestorePurchases={revenueCat.restorePurchases}
            onUnlocked={() => {
              setIsManageProPlansVisible(false);
              void (async () => {
                const info = await revenueCat.refreshCustomerInfo({ silent: true });
                if (!accessToken?.trim()) {
                  return;
                }
                try {
                  const subscription = info
                    ? buildRevenueCatSyncSubscriptionSnapshot(info)
                    : null;
                  await syncRevenueCatUser(accessToken, subscription);
                  const response = await getCurrentUser(accessToken);
                  setCurrentUser((previous) => {
                    const merged = mergeProfilePreservingIdentity(
                      previous,
                      response.profile,
                    );
                    void storeAuthSession(accessToken, merged);
                    return merged;
                  });
                } catch {
                  // Non-fatal: plan change still applies from RevenueCat on device.
                }
              })();
            }}
            themeMode={themeMode}
            variant="manage"
          />
        </View>
      ) : null}

      {currentUser ? (
        <HubFullScreenPage
          themeMode={themeMode}
          visible={isCustomProgramBuilderVisible}
        >
          <CustomProgramBuilderModal
            generationMode={customProgramGenerationMode}
            initialConfig={storedCustomProgram?.config ?? null}
            initialProgram={storedCustomProgram}
            onClose={() => setIsCustomProgramBuilderVisible(false)}
            onGenerate={handleGenerateCustomProgram}
            onOpenWorkouts={() => {
              setIsCustomProgramBuilderVisible(false);
              setIsActiveWorkoutVisible(false);
              setSelectedSavedRoutine(null);
              setSelectedCompletedWorkout(null);
              setWorkoutCelebration(null);
              setIsProfileVisible(false);
              setIsSavedLibraryVisible(false);
              setActiveTab("saved");
            }}
            presentation="page"
            profile={currentUser}
            themeMode={themeMode}
            visible={isCustomProgramBuilderVisible}
          />
        </HubFullScreenPage>
      ) : null}

      <HubFullScreenPage
        onSwipeBack={() => {
          setIsSavedLibraryVisible(false);
          if (hubTourStep === "library_demo") {
            setHubTourStep("saved_card");
            setHubTourCoachRect(null);
          }
        }}
        themeMode={themeMode}
        visible={hubQuickAccessBaseVisible && isSavedLibraryVisible}
      >
        <SavedLibraryScreen
          accessToken={accessToken}
          coachId={hubPlanCoach?.id ?? null}
          coachName={hubPlanCoach?.brand_name || hubPlanCoach?.name || null}
          completedWorkouts={completedWorkouts}
          deletingCompletedWorkoutId={deletingCompletedWorkoutId}
          historyError={completedWorkoutsError}
          historyIsLoading={completedWorkoutsLoading}
          importedWorkouts={savedWorkouts}
          onAddWorkout={handleOpenAddWorkoutToLibrary}
          onBack={() => {
            setIsSavedLibraryVisible(false);
            if (hubTourStep === "library_demo") {
              setHubTourStep("saved_card");
              setHubTourCoachRect(null);
            }
          }}
          onDeleteCompletedSession={handleDeleteCompletedWorkoutRecord}
          onOpenCompletedWorkout={handleOpenCompletedWorkout}
          onOpenSavedWorkout={handleOpenSavedRoutine}
          onRemoveWorkout={handleRemoveSavedWorkout}
          onRetryHistory={() => {
            if (accessToken) {
              void loadCompletedWorkouts(accessToken);
            }
          }}
          onRetrySaved={() => {
            if (accessToken) {
              void loadSavedWorkouts(accessToken);
            }
          }}
          onSavePastSession={handleSaveCompletedWorkoutToLibrary}
          onScheduleAgain={handleRequestScheduleAgainForCompleted}
          savedPastSessionIds={savedPastSessionIds}
          savingCompletedWorkoutId={savingCompletedWorkoutId}
          onScheduleWorkout={handleRequestScheduleSavedWorkout}
          onStartFromCompleted={handleReplayCompletedWorkoutWithPreview}
          onStartSession={handleStartSessionWithPreview}
          onStarterDemoCardMeasured={(rect) => {
            if (hubTourStep === "library_demo") {
              setHubTourCoachRect(rect);
            }
          }}
          savedError={savedWorkoutsError}
          savedIsLoading={savedWorkoutsLoading}
          schedulingWorkoutId={
            isSchedulingAgain ? scheduleAgainTarget?.id ?? null : null
          }
          scheduledWorkouts={hubScheduledRoutinePreviews}
          starterDemoTitle={starterDemoTitle}
          themeMode={themeMode}
        />
      </HubFullScreenPage>

      {storedCustomProgram ? (
        <HubFullScreenPage
          onSwipeBack={() => setIsCustomProgramVisible(false)}
          themeMode={themeMode}
          visible={hubQuickAccessBaseVisible && isCustomProgramVisible}
        >
          <CustomProgramScreen
            onBack={() => setIsCustomProgramVisible(false)}
            onDeleteProgram={handleDeleteCustomProgram}
            onEditProgram={() => openCustomProgramBuilder("update")}
            onOpenWorkout={setSelectedSavedRoutine}
            onRestartProgram={() => openCustomProgramBuilder("restart")}
            onStartSession={(routine) => {
              setIsCustomProgramVisible(false);
              handleStartSessionWithPreview(routine);
            }}
            program={storedCustomProgram}
            scheduledWorkouts={customProgramScheduledRoutines}
            themeMode={themeMode}
          />
        </HubFullScreenPage>
      ) : null}

      <HubFullScreenPage
        onSwipeBack={() => setHubSubpage(null)}
        themeMode={themeMode}
        visible={hubQuickAccessBaseVisible && hubSubpage === "progress"}
      >
        <LogsScreen
          activeWorkout={activeSession}
          bodyProgressGoals={bodyProgressGoals}
          error={completedWorkoutsError || bodyProgressError}
          isBodyProgressSubmitting={isBodyProgressSubmitting}
          isLoading={completedWorkoutsLoading || bodyProgressLoading}
          onBack={() => setHubSubpage(null)}
          onOpenBodyProgressLog={() =>
            setBodyMeasurementSheet({ visible: true, isCheckinPrompt: false })
          }
          onOpenWorkoutHistory={() => setHubSubpage("workout-history")}
          onResumeWorkout={handleResumeActiveWorkout}
          onDiscardWorkout={handleDiscardActiveWorkout}
          onRetry={() => {
            if (accessToken) {
              void loadCompletedWorkouts(accessToken);
              void loadBodyWeightEntries(accessToken);
              void loadBodyProgressData(accessToken);
            }
          }}
          onStartWorkout={handleOpenAddWorkout}
          profile={currentUser}
          themeMode={themeMode}
          unitSystem={unitSystem}
          variant="page"
          waistEntries={bodyWaistEntries}
          weightEntries={bodyWeightEntries}
          workouts={completedWorkouts}
        />

        {currentUser && hasProAccess ? (
          <BodyMeasurementLogSheet
            completedWorkoutCount={completedWorkouts.length}
            goals={bodyProgressGoals}
            heightInches={resolveAthleteHeightInches(currentUser)}
            isCheckinPrompt={bodyMeasurementSheet.isCheckinPrompt}
            isSubmitting={isBodyProgressSubmitting}
            latestWaistIn={
              bodyWaistEntries.length
                ? bodyWaistEntries[bodyWaistEntries.length - 1]?.waist_in ?? null
                : null
            }
            latestWeightLbs={resolveAthleteWeightLbs(currentUser, bodyWeightEntries).weightLbs}
            onDismiss={() =>
              setBodyMeasurementSheet({ visible: false, isCheckinPrompt: false })
            }
            onSubmit={handleBodyMeasurementLog}
            themeMode={themeMode}
            visible={bodyMeasurementSheet.visible}
          />
        ) : null}
      </HubFullScreenPage>

      <HubFullScreenPage
        onSwipeBack={handleWorkoutHistoryBack}
        themeMode={themeMode}
        visible={hubQuickAccessBaseVisible && hubSubpage === "workout-history"}
      >
        {workoutHistoryDetail && workoutHistoryEditing ? (
          <CompletedWorkoutEditScreen
            isSaving={updatingCompletedWorkoutId === workoutHistoryDetail.id}
            onBack={() => setWorkoutHistoryEditing(false)}
            onSave={async (patch) => {
              await handleUpdateCompletedWorkoutRecord(workoutHistoryDetail.id, patch);
              setWorkoutHistoryEditing(false);
            }}
            themeMode={themeMode}
            workout={workoutHistoryDetail}
          />
        ) : workoutHistoryDetail ? (
          <WorkoutSummaryScreen
            workout={workoutHistoryDetail}
            priorWorkouts={completedWorkouts.filter(
              (record) => record.id !== workoutHistoryDetail.id,
            )}
            liftSnapshots={latestLiftSnapshots}
            profile={currentUser}
            onBack={() => setWorkoutHistoryDetail(null)}
            onEditWorkout={() => setWorkoutHistoryEditing(true)}
            onScheduleAgain={() =>
              handleRequestScheduleAgainForCompleted(workoutHistoryDetail)
            }
            onDeleteWorkout={() =>
              handleDeleteCompletedWorkoutRecord(workoutHistoryDetail)
            }
            onUpdateWorkout={(patch) =>
              handleUpdateCompletedWorkoutRecord(workoutHistoryDetail.id, patch)
            }
            isDeleting={deletingCompletedWorkoutId === workoutHistoryDetail.id}
            isUpdating={updatingCompletedWorkoutId === workoutHistoryDetail.id}
            themeMode={themeMode}
          />
        ) : (
          <WorkoutHistoryTimelineScreen
            deletingCompletedWorkoutId={deletingCompletedWorkoutId}
            onBack={handleWorkoutHistoryBack}
            onDeleteCompletedSession={handleDeleteCompletedWorkoutRecord}
            onEditWorkout={handleEditWorkoutFromHistory}
            onOpenWorkout={handleOpenWorkoutFromHistory}
            themeMode={themeMode}
            workouts={completedWorkouts}
          />
        )}
      </HubFullScreenPage>

      {currentUser ? (
        <HubFullScreenPage
          onSwipeBack={() => setHubSubpage(null)}
          themeMode={themeMode}
          visible={hubQuickAccessBaseVisible && hubSubpage === "recovery"}
        >
          <RecoveryMapScreen
            completedWorkouts={completedWorkouts}
            onBack={() => setHubSubpage(null)}
            onBuildCustomProgram={handleBuildCustomProgram}
            onOpenWorkouts={() => setHubSubpage(null)}
            onStartWorkout={handleOpenAddWorkout}
            profile={currentUser}
            themeMode={themeMode}
            variant="page"
          />
        </HubFullScreenPage>
      ) : null}

      {currentUser && accessToken ? (
        <HubFullScreenPage
          onSwipeBack={() => setHubSubpage(null)}
          themeMode={themeMode}
          visible={hubQuickAccessBaseVisible && hubSubpage === "nutrition"}
        >
          <HubNutritionScreen
            accessToken={accessToken}
            active={hubSubpage === "nutrition"}
            clientId={null}
            experience="pro"
            onBack={() => setHubSubpage(null)}
            themeMode={themeMode}
          />
        </HubFullScreenPage>
      ) : null}

      <HubQuickAccessModal
        onClose={() => setHubSubpage(null)}
        sheetHeightFraction={0.94}
        themeMode={themeMode}
        visible={hubQuickAccessBaseVisible && hubSubpage === "leaderboard"}
      >
        <LeaderboardScreen
          accessToken={accessToken}
          completedWorkouts={completedWorkouts}
          onClose={() => setHubSubpage(null)}
          onHopInWorkout={handleHopInFromLive}
          onMessageMember={handleMessageMember}
          themeMode={themeMode}
          userId={currentUser?.id ?? null}
        />
      </HubQuickAccessModal>

      <ActiveWorkoutReplaceConfirmModal
        onCancel={() => setActiveWorkoutReplaceConfirm(null)}
        onConfirm={() => {
          const pending = activeWorkoutReplaceConfirm;
          setActiveWorkoutReplaceConfirm(null);
          if (!pending) {
            return;
          }
          discardActiveWorkoutRef.current({ askWhy: false });
          beginWorkoutSession(pending.routine, pending.source);
        }}
        themeMode={themeMode}
        visible={activeWorkoutReplaceConfirm != null}
        workoutTitle={activeWorkoutReplaceConfirm?.workoutLabel}
      />

      <RemoveWorkoutConfirmModal
        isRemoving={isRemovingSavedWorkout}
        onCancel={() => {
          if (!isRemovingSavedWorkout) {
            setRemoveSavedWorkoutConfirm(null);
          }
        }}
        onConfirm={handleConfirmRemoveSavedWorkout}
        themeMode={themeMode}
        visible={removeSavedWorkoutConfirm != null}
        workoutTitle={removeSavedWorkoutConfirm?.workoutTitle}
      />

      <UnscheduleWorkoutConfirmModal
        isUnscheduling={isUnschedulingWorkout}
        onCancel={() => {
          if (!isUnschedulingWorkout) {
            setUnscheduleWorkoutConfirm(null);
          }
        }}
        onConfirm={handleConfirmUnscheduleWorkout}
        themeMode={themeMode}
        visible={unscheduleWorkoutConfirm != null}
        workoutTitle={unscheduleWorkoutConfirm?.workoutTitle}
      />

      <FirstHubTipModal
        body={getFirstHubTipModalBody(currentUser?.onboarding?.sex ?? null)}
        title={getFirstHubTipModalTitle(currentUser?.onboarding?.sex ?? null)}
        themeMode={themeMode}
        visible={
          POST_SIGNUP_HUB_GUIDANCE_ENABLED &&
          isFirstHubTipVisible &&
          hasAppAccess &&
          !needsCoachingIntake &&
          !lowTierCommunityIntakeGateActive &&
          !isPostPaywallWelcomeVisible &&
          !isPostPaywallInviteVisible
        }
        onDismiss={handleDismissFirstHubTip}
      />

      <FirstWorkoutPromptSheet
        completedWorkouts={completedWorkouts}
        onDismiss={() => {
          void handleDismissFirstWorkoutPrompt();
        }}
        onStartWorkout={handleStartGeneratedTodayWorkout}
        themeMode={themeMode}
        userId={currentUser?.id ?? null}
        visible={
          Boolean(currentUser) &&
          hasAppAccess &&
          isFirstWorkoutPromptVisible &&
          // Never let it layer over the coaching intro screen.
          (hasSeenCoachingIntro || alreadyCoachingMember) &&
          !lowTierCommunityIntakeGateActive &&
          !needsCoachingIntake &&
          !intakeReviewPromptVisible &&
          !pendingOnboardingReview &&
          !pendingCommunityJoin &&
          !pendingInstagramOnboarding &&
          !pendingProfilePhotoOnboarding
        }
      />

      {currentUser &&
      hasProAccess &&
      !(hubQuickAccessBaseVisible && hubSubpage === "progress") ? (
        <BodyMeasurementLogSheet
          completedWorkoutCount={completedWorkouts.length}
          goals={bodyProgressGoals}
          heightInches={resolveAthleteHeightInches(currentUser)}
          isCheckinPrompt={bodyMeasurementSheet.isCheckinPrompt}
          isSubmitting={isBodyProgressSubmitting}
          latestWaistIn={
            bodyWaistEntries.length
              ? bodyWaistEntries[bodyWaistEntries.length - 1]?.waist_in ?? null
              : null
          }
          latestWeightLbs={resolveAthleteWeightLbs(currentUser, bodyWeightEntries).weightLbs}
          onDismiss={() =>
            setBodyMeasurementSheet({ visible: false, isCheckinPrompt: false })
          }
          onSubmit={handleBodyMeasurementLog}
          themeMode={themeMode}
          visible={bodyMeasurementSheet.visible}
        />
      ) : null}

      {currentUser ? (
        <>
          <WorkoutTogetherInviteSheet
            friends={friends}
            isSubmitting={isWorkoutTogetherSubmitting}
            onAddFriends={openAddFriendsFromWorkoutTogether}
            onDismiss={() => {
              setWorkoutTogetherVisible(false);
              setWorkoutTogetherRoutine(null);
              setResumeWorkoutTogetherAfterFriends(false);
            }}
            onInvite={handleInviteFriendsWorkoutTogether}
            themeMode={themeMode}
            visible={workoutTogetherVisible}
            workoutTitle={
              workoutTogetherRoutine?.title ??
              activeSession?.title ??
              null
            }
          />
          <AddFriendsSheet
            accessToken={accessToken}
            friends={friends}
            incoming={friendIncoming}
            onAcceptRequest={async (userId) => {
              await acceptFriendRequestAction(userId);
              refreshFriends();
              refreshFriendRequests();
            }}
            onClose={() => {
              setAddFriendsVisible(false);
              refreshFriends();
              refreshFriendRequests();
              if (resumeWorkoutTogetherAfterFriends) {
                setResumeWorkoutTogetherAfterFriends(false);
                setWorkoutTogetherVisible(true);
              }
            }}
            onSendRequest={async (userId) => {
              await sendFriendRequestAction(userId);
              refreshFriendRequests();
            }}
            outgoing={friendOutgoing}
            themeMode={themeMode}
            userId={currentUser.id}
            visible={addFriendsVisible}
          />
        </>
      ) : null}

      <InvitePeopleModal
        accessToken={accessToken}
        themeMode={themeMode}
        visible={Boolean(
          currentUser && hasBillingAccess && isPostPaywallInviteVisible,
        )}
        onContinue={handleContinuePostPaywallInvite}
      />

      <PostPaywallWelcomeModal
        themeMode={themeMode}
        visible={Boolean(currentUser && hasBillingAccess && isPostPaywallWelcomeVisible)}
        onDismiss={handleDismissPostPaywallWelcome}
        onBuildPlan={handleOpenCustomProgramBuilder}
      />

      <WelcomeBackModal
        themeMode={themeMode}
        visible={Boolean(currentUser && hasProAccess && isWelcomeBackVisible)}
        onDismiss={handleDismissWelcomeBack}
        onCreateWorkout={handleOpenAddWorkout}
      />

      <ServerUnavailableModal
        themeMode={themeMode}
        visible={isServerUnavailableModalVisible}
        onDismiss={() => setIsServerUnavailableModalVisible(false)}
      />

      <WorkoutProgressionNoticeModal
        themeMode={themeMode}
        visible={workoutProgressionNotice != null}
        message={
          workoutProgressionNotice ?? COMMUNITY_PROGRESSION_FAILED_MESSAGE
        }
        onDismiss={() => setWorkoutProgressionNotice(null)}
        onOpenProgramming={() => {
          setWorkoutProgressionNotice(null);
          setActiveTab("coaching");
          setPendingOpenProgramming(true);
        }}
      />

      <CoachProUnlockedModal
        themeMode={themeMode}
        visible={
          coachProUnlock != null &&
          !intakeReviewPromptVisible &&
          !lowTierCommunityIntakeGateActive
        }
        coachName={coachProUnlock?.coachName}
        onDismiss={() => setCoachProUnlock(null)}
      />

      {scheduledConfirmation ? (
        <View style={styles.confirmationOverlay}>
          <ScheduledConfirmationScreen
            title={scheduledConfirmation.title}
            scheduledFor={scheduledConfirmation.scheduledFor}
            scheduledTimeMinutes={scheduledConfirmation.scheduledTimeMinutes}
            origin={scheduledConfirmation.origin}
            onDismiss={() => setScheduledConfirmation(null)}
            themeMode={themeMode}
          />
        </View>
      ) : null}

      <VoiceWorkoutCreatedModal
        onDismiss={() => setVoiceWorkoutCreatedWarnings(null)}
        themeMode={themeMode}
        visible={voiceWorkoutCreatedWarnings != null}
        warnings={voiceWorkoutCreatedWarnings ?? []}
      />

      <AddWorkoutModal
        autoNotifyImports={autoNotifyImports}
        autoSubmit={isShareDrivenIngest}
        error={importError}
        initialUrl={sharedIngestUrl}
        isSaving={isSavingImportedWorkout}
        isScheduling={isSchedulingWorkout}
        isSubmitting={isExtractSubmitting}
        job={job}
        ingestionJobId={jobId}
        onClose={handleCloseAddWorkout}
        onScheduleWorkout={() => {
          cancelPendingAddWorkoutCleanup();
          setIsAddWorkoutVisible(false);
          // Present schedule picker after Create dismisses (same pattern as Cardio).
          setTimeout(() => {
            handleOpenScheduleWorkoutModal();
          }, 380);
        }}
        scheduledRoutine={createModalScheduledRoutine}
        onStartScheduled={(routine) => {
          handleCloseAddWorkout();
          handleStartSession(routine, "hub_scheduled");
        }}
        accessToken={accessToken}
        onVoiceWorkoutDraft={handleVoiceWorkoutDraft}
        onContinueInBackground={handleSendImportToBackground}
        onCreateManual={handleStartEmptyWorkout}
        onLogCardio={() => {
          // Dismiss Create first, then present Cardio. Presenting a pageSheet
          // while Create (overFullScreen) is still up is dropped on iOS.
          cancelPendingAddWorkoutCleanup();
          if (pendingLogCardioOpenRef.current) {
            clearTimeout(pendingLogCardioOpenRef.current);
          }
          setIsAddWorkoutVisible(false);
          pendingLogCardioOpenRef.current = setTimeout(() => {
            pendingLogCardioOpenRef.current = null;
            setIsLogCardioVisible(true);
          }, 380);
        }}
        onBuildForLater={handleBuildWorkoutForLater}
        onJoinCommunity={() => {
          handleCloseAddWorkout();
          setActiveTab("coaching");
        }}
        onStartGeneratedToday={handleStartGeneratedTodayWorkout}
        saveToLibrary={addWorkoutSaveMode}
        onSaveGeneratedForLater={handleSaveGeneratedForLater}
        completedWorkouts={completedWorkouts}
        userId={currentUser?.id ?? null}
        onSaveImported={handleSaveImportedWorkout}
        onScheduleImported={handleScheduleImportedWorkout}
        onStartImported={() => {
          if (latestImportedRoutine) {
            handleStartSession(latestImportedRoutine, "import");
            return;
          }
          handleStartSession(undefined, "import");
        }}
        onSubmit={handleExtractWorkout}
        routine={latestImportedRoutine}
        themeMode={themeMode}
        visible={hasAppAccess && isAddWorkoutVisible}
      />

      {accessToken && isLogCardioVisible ? (
        <Suspense fallback={null}>
          <LogCardioModal
            themeMode={themeMode}
            bodyWeightLbs={resolveAthleteWeightLbs(currentUser, bodyWeightEntries).weightLbs}
            recentSessions={recentCardioSessions}
            visible={hasAppAccess && isLogCardioVisible}
            onClose={() => setIsLogCardioVisible(false)}
            onComplete={handleCardioSessionComplete}
          />
        </Suspense>
      ) : null}

      <ScheduleWorkoutModal
        error={scheduleAgainError}
        initialTarget={scheduleAgainTarget}
        isScheduling={isSchedulingAgain}
        onClose={handleCloseScheduleAgain}
        onConfirm={handleConfirmScheduleAgain}
        pastWorkoutOptions={schedulePastWorkoutOptions}
        themeMode={themeMode}
        visible={scheduleAgainTarget != null}
        workoutOptions={scheduleWorkoutOptions}
      />

      <FitFoModal
        animationType="slide"
        onRequestClose={handleDismissUpgradePaywall}
        presentationStyle="fullScreen"
        visible={isUpgradePaywallVisible}
      >
        <View style={styles.upgradePaywallOverlay}>
          <PaywallScreen
            error={revenueCat.error}
            isLoading={revenueCat.isLoading}
            onBack={handleDismissUpgradePaywall}
            onContinueFree={handleDismissUpgradePaywall}
            onManageSubscription={handleManageSubscription}
            onPurchasePackage={revenueCat.purchasePackage}
            onRestorePurchases={revenueCat.restorePurchases}
            onUnlocked={handlePaywallUnlocked}
            reason={upgradePromptCopy(upgradePromptKey)}
            reasonKey={upgradePromptKey}
            themeMode={themeMode}
          />
        </View>
      </FitFoModal>

      <FitFoModal
        animationType="slide"
        onRequestClose={() => setShowDailyCheckin(false)}
        presentationStyle="fullScreen"
        visible={showDailyCheckin}
      >
        {showDailyCheckin && accessToken ? (
          <DailyCheckInScreen
            accessToken={accessToken}
            themeMode={themeMode}
            coaching={isCoachingMember}
            onBack={() => setShowDailyCheckin(false)}
            onSubmitted={() => {
              setShowDailyCheckin(false);
              setDailyCheckinRefreshKey((current) => current + 1);
            }}
          />
        ) : null}
      </FitFoModal>
    </AppShellInsetsProvider>
    </SafeAreaView>
    </DeviceInsetsProvider>
    </EntitlementsProvider>
    </GestureHandlerRootView>
    </SafeAreaProvider>
    </PostHogProvider>
    </LocalizationProvider>
    </RootErrorBoundary>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    flexRoot: {
      flex: 1,
    },
    flexRootBg: {
      backgroundColor: theme.colors.background,
    },
    safeArea: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    appShell: {
      flex: 1,
    },
    screenArea: {
      flex: 1,
    },
    publicLivesOverlay: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 50,
    },
    fullScreenOverlay: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 45,
      backgroundColor: theme.colors.background,
    },
    coachingTabLoading: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.background,
    },
    loadingScreen: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
      paddingHorizontal: 24,
      backgroundColor: theme.colors.background,
    },
    billingCheckActions: {
      alignItems: "center",
      gap: 14,
      marginTop: 8,
      maxWidth: 320,
    },
    billingCheckHint: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      textAlign: "center",
    },
    billingCheckBuyNowButton: {
      minHeight: 54,
      minWidth: 220,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 24,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    billingCheckBuyNowButtonPressed: {
      opacity: 0.9,
    },
    billingCheckBuyNowText: {
      color: theme.colors.surface,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    loadingTitle: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontWeight: "800",
      textAlign: "center",
    },
    loadingBody: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      textAlign: "center",
    },
    confirmationOverlay: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: theme.colors.background,
    },
    upgradePaywallOverlay: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
  });
