import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../../components/LocalizedText";
import { F } from "../../lib/fonts";
import {
  BRIEF_SCREENS,
  PROGRAM_EQUIPMENT,
  PROGRAM_EXPERIENCE,
  PROGRAM_GOALS,
  PROGRAM_SESSION_LENGTHS,
  PROGRAM_SPLITS,
  buildAudienceFromDeepDive,
  clientDisplayName,
  countDraftTotals,
  draftToWeeks,
  emptyDraftExercise,
  emptyProgramBrief,
  emptyProgramDraft,
  generatedToDraft,
  parseProgramHeadline,
  prefillBriefFromIntake,
  programToDraftWeeks,
  stripEmDash,
  type ProgramBrief,
  type ProgramChoice,
  type ProgramDraft,
  type ProgramTarget,
  type ProgramsStep,
} from "../../lib/coachProgramsShared";
import { useCoachTabBarFooterInset, useTabBarScrollPadding } from "../../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../../theme";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  CoachApiError,
  assignTemplateBulk,
  approvePlanReview,
  createProgram,
  fetchPlanReview,
  generatePlanReviewMealPlan,
  generateProgram,
  getClientDeepDive,
  getClientNutritionPlan,
  getCohort,
  getProgramLibrary,
  importProgramFromPhotos,
  listPlanReviews,
  regeneratePlanReview,
  savePlanReview,
  updateProgram,
  updateClientNutritionPlan,
    type BulkAssignResult,
    type ClientDeepDive,
    type CoachProgram,
    type ClientNutritionPlan,
    type CoachProgramLibrary,
    type CoachSession,
    type CohortClient,
    type PlanReviewCard,
    type ProgramWeek,
} from "../../lib/coachApi";
import { ClientContextPanel, ProgramAiEditBox, ProgramLogicPanel } from "../../components/coaching/ProgramAiEditBox";
import { pickProgramPlanPhotos } from "../../lib/pickProgramPlanPhotos";

type Theme = ReturnType<typeof getTheme>;
const CARDIO_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function planReviewErrorMessage(error: unknown): string {
  const raw = error instanceof CoachApiError ? error.code : error instanceof Error ? error.message : "";
  if (/meal.?plan|recipe|no_targets/i.test(raw)) {
    return "Recipes could not be generated. Check the nutrition targets, then tap send to retry.";
  }
  return error instanceof Error ? error.message : "Couldn't send the plan. Please try again.";
}

interface CoachProgramsScreenProps {
  session: CoachSession;
  themeMode?: ThemeMode;
  /** Hide the coach tab bar while building a program. */
  onProgramWizardActiveChange?: (active: boolean) => void;
  /** Deep-link from a plan review notification into the review editor. */
  initialReviewClientId?: string | null;
  onInitialReviewHandled?: () => void;
  /** Open an already assigned client program for in-place editing. */
  initialEditProgram?: { client: CohortClient; program: CoachProgram } | null;
  onInitialEditHandled?: () => void;
}

export function CoachProgramsScreen({
  session,
  themeMode = "dark",
  onProgramWizardActiveChange,
  initialReviewClientId = null,
  onInitialReviewHandled,
  initialEditProgram = null,
  onInitialEditHandled,
}: CoachProgramsScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const tabBarScrollPad = useTabBarScrollPadding();
  const coachTabBarPad = useCoachTabBarFooterInset();
  const scrollBottomPad = Math.max(tabBarScrollPad, coachTabBarPad);

  const [step, setStep] = useState<ProgramsStep>("start");
  const [showScratch, setShowScratch] = useState(false);
  const [brief, setBrief] = useState<ProgramBrief>(emptyProgramBrief());
  const [draft, setDraft] = useState<ProgramDraft>(emptyProgramDraft());
  const [activeWeek, setActiveWeek] = useState(0);
  const [genWarnings, setGenWarnings] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<BulkAssignResult | null>(null);
  const [editingProgramId, setEditingProgramId] = useState<string | null>(null);

  const [clients, setClients] = useState<CohortClient[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [programTarget, setProgramTarget] = useState<ProgramTarget>("community");
  const [loadingClient, setLoadingClient] = useState(false);
  const lastLoadedClientRef = useRef<string | null>(null);

  const [library, setLibrary] = useState<CoachProgramLibrary | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  const [reviews, setReviews] = useState<PlanReviewCard[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [reviewingJobId, setReviewingJobId] = useState<string | null>(null);
  const [reviewEditorStep, setReviewEditorStep] = useState<"program" | "cardio" | "nutrition">("program");
  const [clientDeep, setClientDeep] = useState<ClientDeepDive | null>(null);
  const [clientDeepLoading, setClientDeepLoading] = useState(false);
  const [reviewProgramLogic, setReviewProgramLogic] = useState<Record<string, unknown> | null>(null);
  const [reviewClientName, setReviewClientName] = useState<string | null>(null);
  const [nutritionMarkdown, setNutritionMarkdown] = useState("");
  const [nutritionPlan, setNutritionPlan] = useState<Record<string, unknown> | null>(null);
  const [nutritionSkeleton, setNutritionSkeleton] = useState<Record<string, unknown> | null>(null);
  const [mealPlan, setMealPlan] = useState<{ days?: unknown[] } | null>(null);
  const [mealPlanDirty, setMealPlanDirty] = useState(true);
  const [mealPlanFingerprint, setMealPlanFingerprint] = useState<string | null>(null);
  const [generatingMeals, setGeneratingMeals] = useState(false);

  const communitySize = clients.length;
  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) ?? null,
    [clients, selectedClientId],
  );

  const loadLibrary = useCallback(async () => {
    setLibraryLoading(true);
    setLibraryError(null);
    try {
      const data = await getProgramLibrary(session.token);
      setLibrary(data);
    } catch (err) {
      setLibraryError(err instanceof CoachApiError ? err.message : "Couldn't load your programs.");
    } finally {
      setLibraryLoading(false);
    }
  }, [session.token]);

  const loadReviews = useCallback(async () => {
    setReviewsLoading(true);
    try {
      const data = await listPlanReviews(session.token);
      setReviews(data.reviews ?? []);
    } catch {
      /* non-fatal */
    } finally {
      setReviewsLoading(false);
    }
  }, [session.token]);

  const loadRoster = useCallback(async () => {
    try {
      const cohort = await getCohort(session.token);
      setClients(cohort.clients ?? []);
    } catch {
      /* generate still works without roster */
    }
  }, [session.token]);

  useEffect(() => {
    void loadLibrary();
    void loadReviews();
    void loadRoster();
  }, [loadLibrary, loadReviews, loadRoster]);

  const programWizardActive = !(step === "start" && !showScratch);

  useEffect(() => {
    onProgramWizardActiveChange?.(programWizardActive);
    return () => onProgramWizardActiveChange?.(false);
  }, [programWizardActive, onProgramWizardActiveChange]);

  const selectClient = async (client: CohortClient) => {
    lastLoadedClientRef.current = client.id;
    setProgramTarget("client");
    setSelectedClientId(client.id);
    setLoadingClient(true);
    setError(null);
    try {
      const deep = await getClientDeepDive(session.token, client.id);
      setClientDeep(deep);
      setBrief((b) =>
        prefillBriefFromIntake({ ...b, audience: buildAudienceFromDeepDive(deep, client) }, deep),
      );
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn't load client profile.");
    } finally {
      setLoadingClient(false);
    }
  };

  const selectCommunity = () => {
    lastLoadedClientRef.current = null;
    setProgramTarget("community");
    setSelectedClientId(null);
    setClientDeep(null);
    setError(null);
  };

  // Apply an AI-proposed program into the editor's local state (nothing saved
  // until the coach approves/publishes through the existing paths).
  const applyAiWeeks = (weeks: ProgramWeek[]) => {
    mutateDraft((d) => {
      d.weeks = programToDraftWeeks(weeks);
    });
    setActiveWeek(0);
  };

  const mutateDraft = (fn: (d: ProgramDraft) => void) => {
    setDraft((prev) => {
      const next: ProgramDraft = JSON.parse(JSON.stringify(prev));
      fn(next);
      return next;
    });
  };

  const generate = async () => {
    if (generating) return;
    if (!brief.goal) {
      setError("Pick a goal so the AI knows what to build.");
      return;
    }
    if (communitySize > 0 && programTarget === "client" && !selectedClientId) {
      setError("Pick a client to build this program for.");
      return;
    }
    setGenerating(true);
    setError(null);
    setGenWarnings([]);
    setReviewingJobId(null);
    try {
      const result = await generateProgram(session.token, {
        goal: brief.goal,
        audience: brief.audience.trim() || undefined,
        experience_level: brief.experience || undefined,
        days_per_week: brief.daysPerWeek,
        weeks: brief.weeks,
        split: brief.split || undefined,
        equipment: brief.equipment || undefined,
        session_length: brief.sessionLength || undefined,
        coaching_style: brief.coachingStyle.trim() || undefined,
        extra_notes: brief.extraNotes.trim() || undefined,
        instagram_handle: brief.instagram.trim().replace(/^@+/, "") || undefined,
        tiktok_handle: brief.tiktok.trim().replace(/^@+/, "") || undefined,
        program_name: brief.programName.trim() || undefined,
        client_id: programTarget === "client" ? selectedClientId || undefined : undefined,
      });
      setDraft(generatedToDraft(result));
      setGenWarnings(result.warnings ?? []);
      setActiveWeek(0);
      setStep("build");
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn't generate the program. Try again.");
    } finally {
      setGenerating(false);
    }
  };

  // Start a brand-new program by importing photos/PDF of an existing plan.
  const importFromPhotos = async () => {
    if (importing) return;
    const picked = await pickProgramPlanPhotos();
    if (!picked?.length) return;
    setImporting(true);
    setError(null);
    setGenWarnings([]);
    setReviewingJobId(null);
    try {
      const result = await importProgramFromPhotos(session.token, { files: picked });
      setDraft({
        id: null,
        name: "Imported Program",
        description: "",
        weeks: programToDraftWeeks(result.proposed_weeks),
      });
      setGenWarnings(result.warnings ?? []);
      setActiveWeek(0);
      setShowScratch(true);
      setStep("build");
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn't import that plan. Try clearer photos.");
    } finally {
      setImporting(false);
    }
  };

  const openReview = async (jobId: string) => {
    setError(null);
    try {
      const detail = await fetchPlanReview(session.token, jobId);
      setReviewingJobId(jobId);
      setReviewClientName(detail.client_name?.trim() || null);
      setReviewProgramLogic((detail.program_logic as Record<string, unknown>) ?? null);
      setNutritionMarkdown(detail.nutrition_markdown ?? "");
      setNutritionPlan(detail.nutrition_plan ?? null);
      setNutritionSkeleton(detail.nutrition_skeleton ?? null);
      setMealPlan(detail.meal_plan ?? null);
      setMealPlanDirty(Boolean(detail.meal_plan_dirty ?? true));
      setMealPlanFingerprint(detail.meal_plan_fingerprint ?? null);
      setReviewEditorStep("program");
      setShowScratch(false);
      setProgramTarget("client");
      setSelectedClientId(detail.client_id);
      setDraft({
        id: detail.program.id,
        name: detail.program.name,
        description: detail.program.description ?? "",
        weeks: programToDraftWeeks(detail.program.weeks),
      });
      setGenWarnings([]);
      setActiveWeek(0);
      setStep("build");
      setClientDeep(null);
      if (detail.client_id) {
        setClientDeepLoading(true);
        getClientDeepDive(session.token, detail.client_id)
          .then((deep) => setClientDeep(deep))
          .catch(() => setClientDeep(null))
          .finally(() => setClientDeepLoading(false));
      }
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Couldn't open the plan.");
    }
  };

  const openReviewRef = useRef(openReview);
  openReviewRef.current = openReview;
  const handledInitialReviewRef = useRef<string | null>(null);

  useEffect(() => {
    const clientId = initialReviewClientId?.trim();
    if (!clientId) {
      handledInitialReviewRef.current = null;
      return;
    }
    if (handledInitialReviewRef.current === clientId) {
      return;
    }
    if (reviewsLoading) {
      return;
    }

    const review = reviews.find((row) => row.client_id === clientId);
    handledInitialReviewRef.current = clientId;
    if (review) {
      void openReviewRef.current(review.job_id).finally(() => onInitialReviewHandled?.());
      return;
    }
    onInitialReviewHandled?.();
  }, [initialReviewClientId, onInitialReviewHandled, reviews, reviewsLoading]);

  const handledInitialEditRef = useRef<string | null>(null);
  useEffect(() => {
    const request = initialEditProgram;
    const programId = request?.program.id?.trim();
    if (!request || !programId) {
      handledInitialEditRef.current = null;
      return;
    }
    if (handledInitialEditRef.current === programId) return;

    handledInitialEditRef.current = programId;
    setEditingProgramId(programId);
    setReviewingJobId(null);
    setReviewEditorStep("program");
    setReviewClientName(clientDisplayName(request.client));
    setProgramTarget("client");
    setSelectedClientId(request.client.id);
    setDraft({
      id: programId,
      name: request.program.name,
      description: request.program.description ?? "",
      weeks: programToDraftWeeks(request.program.weeks),
    });
    setActiveWeek(0);
    setError(null);
    setShowScratch(false);
    setStep("build");
    void selectClient(request.client);
    void getClientNutritionPlan(session.token, request.client.id)
      .then(({ plan }) => {
        setNutritionPlan(plan.nutrition_plan ?? null);
        setNutritionMarkdown(plan.nutrition_markdown ?? "");
        setNutritionSkeleton(plan.nutrition_skeleton ?? null);
        setMealPlan(plan.meal_plan ?? null);
        setMealPlanFingerprint(plan.meal_plan_fingerprint ?? null);
        setMealPlanDirty(Boolean(plan.meal_plan_dirty));
      })
      .catch((err) => {
        setError(err instanceof CoachApiError ? err.message : "Couldn't load the nutrition plan.");
      });
    onInitialEditHandled?.();
  }, [initialEditProgram, onInitialEditHandled, session.token]);

  const ensureMealPlan = async (jobId: string) => {
    if (!mealPlanDirty && mealPlan?.days?.length) return;
    setGeneratingMeals(true);
    try {
      const result = await generatePlanReviewMealPlan(session.token, jobId);
      const review = result.review;
      setMealPlan(result.meal_plan ?? review?.meal_plan ?? null);
      setMealPlanDirty(Boolean(result.meal_plan_dirty ?? false));
      setMealPlanFingerprint(result.meal_plan_fingerprint ?? review?.meal_plan_fingerprint ?? null);
      if (review?.nutrition_plan) setNutritionPlan(review.nutrition_plan);
      if (review?.nutrition_skeleton) setNutritionSkeleton(review.nutrition_skeleton);
      if (review?.nutrition_markdown != null) setNutritionMarkdown(review.nutrition_markdown);
      if (result.status !== "completed" && !(result.meal_plan?.days?.length || review?.meal_plan?.days?.length)) {
        throw new Error("meal_plan_required_before_send");
      }
    } finally {
      setGeneratingMeals(false);
    }
  };

  const approveReview = async () => {
    if (!reviewingJobId || saving) return;
    if (!draft.name.trim()) {
      setError("Give the program a name.");
      setStep("build");
      setReviewEditorStep("program");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await savePlanReview(session.token, reviewingJobId, {
        name: draft.name.trim(),
        description: draft.description.trim(),
        weeks: draftToWeeks(draft),
        nutrition_markdown: nutritionMarkdown.trim() || undefined,
        nutrition_plan: nutritionPlan ?? undefined,
        nutrition_skeleton: nutritionSkeleton ?? undefined,
        meal_plan: mealPlan ?? undefined,
        meal_plan_fingerprint: mealPlanFingerprint ?? undefined,
      });
      await ensureMealPlan(reviewingJobId);
      await approvePlanReview(session.token, reviewingJobId);
      setReviewingJobId(null);
      setReviewEditorStep("program");
      setStep("done");
      void loadLibrary();
      void loadReviews();
    } catch (err) {
      const raw = err instanceof CoachApiError ? err.code : err instanceof Error ? err.message : "Couldn't approve the plan.";
      if (/meal_plan_required_before_send/i.test(raw)) {
        setError("Meals aren't ready yet. Stay on Nutrition until recipes finish, then send.");
        setReviewEditorStep("nutrition");
      } else if (/not pending review/i.test(raw)) {
        setError("This plan was already sent or left review. Refresh the queue and open it again if needed.");
        setReviewingJobId(null);
        void loadReviews();
      } else {
        setError(planReviewErrorMessage(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const publish = async () => {
    if (saving) return;
    if (!draft.name.trim()) {
      setError("Give the program a name.");
      setStep("build");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const weeks = draftToWeeks(draft);
      if (editingProgramId) {
        await updateProgram(session.token, editingProgramId, {
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
        });
        if (selectedClientId && nutritionPlan) {
          const numericNutrition = (key: keyof ClientNutritionPlan): number | undefined => {
            const value = nutritionPlan[key];
            const parsed = typeof value === "number" ? value : Number(value);
            return Number.isFinite(parsed) ? Math.round(parsed) : undefined;
          };
          await updateClientNutritionPlan(session.token, selectedClientId, {
            calories: numericNutrition("calories"),
            protein_g: numericNutrition("protein_g"),
            carbs_g: numericNutrition("carbs_g"),
            fat_g: numericNutrition("fat_g"),
            water_oz: numericNutrition("water_oz"),
            steps: numericNutrition("steps"),
            meals_per_day: numericNutrition("meals_per_day"),
          });
        }
        setBulkResult(null);
      } else if (selectedClientId) {
        const res = await assignTemplateBulk(session.token, {
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
          client_ids: [selectedClientId],
        });
        setBulkResult(res);
      } else if (communitySize > 0) {
        const res = await assignTemplateBulk(session.token, {
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
        });
        setBulkResult(res);
      } else {
        await createProgram(session.token, {
          name: draft.name.trim(),
          description: draft.description.trim(),
          weeks,
          is_template: true,
        });
        setBulkResult(null);
      }
      setStep("done");
      void loadLibrary();
    } catch (err) {
      setError(err instanceof CoachApiError ? err.message : "Failed to publish.");
    } finally {
      setSaving(false);
    }
  };

  const resetFlow = () => {
    setShowScratch(false);
    setEditingProgramId(null);
    setReviewingJobId(null);
    setReviewEditorStep("program");
    setReviewClientName(null);
    setNutritionMarkdown("");
    setNutritionPlan(null);
    setNutritionSkeleton(null);
    setMealPlan(null);
    setMealPlanDirty(true);
    setMealPlanFingerprint(null);
    setBrief(emptyProgramBrief());
    setDraft(emptyProgramDraft());
    setGenWarnings([]);
    setBulkResult(null);
    setStep("start");
    setError(null);
    lastLoadedClientRef.current = null;
    if (clients.length === 1) {
      setProgramTarget("client");
      void selectClient(clients[0]);
    } else {
      setProgramTarget("community");
      setSelectedClientId(null);
    }
  };

  const publishLabel =
    editingProgramId
      ? "Save changes"
      : programTarget === "client" && selectedClient && communitySize > 0
      ? `Approve & send to ${clientDisplayName(selectedClient)}`
      : communitySize > 0
        ? `Approve & send to all ${communitySize}`
        : "Approve & save";

  const totals = useMemo(() => countDraftTotals(draft), [draft]);

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={styles.header}>
        {step === "start" && showScratch ? (
          <Pressable
            hitSlop={8}
            onPress={() => {
              setShowScratch(false);
              setError(null);
            }}
            style={styles.headerBack}
          >
            <Ionicons color={theme.colors.textMuted} name="chevron-back" size={22} />
            <Text style={styles.headerBackText}>Programs</Text>
          </Pressable>
        ) : (
          <Text style={styles.title}>Programs</Text>
        )}
      </View>

      {step === "start" && showScratch ? (
        <LaunchBriefWizard
          brief={brief}
          clients={clients}
          communitySize={communitySize}
          generating={generating}
          loadingClient={loadingClient}
          onGenerate={() => void generate()}
          onSelectClient={(c) => void selectClient(c)}
          onSelectCommunity={selectCommunity}
          onFocusClientTarget={() => setProgramTarget("client")}
          programTarget={programTarget}
          selectedClientId={selectedClientId}
          setBrief={setBrief}
          theme={theme}
        />
      ) : step === "build" ? (
        <BuildStep
          activeWeek={activeWeek}
          draft={draft}
          mutate={mutateDraft}
          token={session.token}
          clientDeep={clientDeep}
          clientDeepLoading={clientDeepLoading}
          reviewingJobId={reviewingJobId}
          editingProgramId={editingProgramId}
          reviewEditorStep={reviewEditorStep}
          reviewProgramLogic={reviewProgramLogic}
          reviewClientName={reviewClientName}
          nutritionPlan={nutritionPlan}
          onChangeNutrition={(key, value) =>
            setNutritionPlan((current) => ({ ...(current ?? {}), [key]: value }))
          }
          mealPlan={mealPlan}
          mealPlanDirty={mealPlanDirty}
          generatingMeals={generatingMeals || saving}
          selectedClientId={selectedClientId}
          onApplyAiWeeks={applyAiWeeks}
          themeMode={themeMode}
          error={error}
          onBack={() => {
            if ((reviewingJobId || editingProgramId) && reviewEditorStep === "nutrition") {
              setReviewEditorStep("cardio");
              return;
            }
            if ((reviewingJobId || editingProgramId) && reviewEditorStep === "cardio") {
              setReviewEditorStep("program");
              return;
            }
            if (reviewingJobId) {
              setReviewingJobId(null);
              setReviewEditorStep("program");
              setShowScratch(false);
            }
            setEditingProgramId(null);
            setStep("start");
          }}
          onNextCardio={() => {
            if (!draft.name.trim()) {
              setError("Give the program a name.");
              return;
            }
            setError(null);
            setReviewEditorStep("cardio");
          }}
          onNextNutrition={() => {
            if (!draft.name.trim()) {
              setError("Give the program a name.");
              return;
            }
            setError(null);
            setReviewEditorStep("nutrition");
            if (reviewingJobId && (mealPlanDirty || !mealPlan?.days?.length)) {
              void ensureMealPlan(reviewingJobId).catch((err) => {
                setError(planReviewErrorMessage(err));
              });
            }
          }}
          onSendReview={() => void approveReview()}
          onSaveExisting={() => void publish()}
          onReview={() => {
            if (!draft.name.trim()) {
              setError("Give the program a name.");
              return;
            }
            setError(null);
            setStep("review");
          }}
          setActiveWeek={setActiveWeek}
          theme={theme}
          warnings={genWarnings}
        />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: scrollBottomPad }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {step === "review" ? (
            <FlowStepper step={step} theme={theme} />
          ) : null}

          {error ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {step === "start" && !showScratch ? (
            <View style={styles.startStack}>
              <PlanReviewSection
                loading={reviewsLoading}
                onRegenerate={(jobId) => {
                  void regeneratePlanReview(session.token, jobId).then(() => loadReviews());
                }}
                onReview={(jobId) => void openReview(jobId)}
                reviews={reviews}
                theme={theme}
              />
              <ProgramLibrarySection
                error={libraryError}
                library={library}
                loading={libraryLoading}
                onRetry={() => void loadLibrary()}
                theme={theme}
              />
              <View style={styles.createPanel}>
                <Pressable
                  accessibilityLabel="New program"
                  onPress={() => {
                    resetFlow();
                    setShowScratch(true);
                  }}
                  style={({ pressed }) => [
                    styles.createTile,
                    styles.createTilePrimary,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <View style={styles.createTileIcon}>
                    <Ionicons color={theme.colors.background} name="add" size={22} />
                  </View>
                  <Text style={styles.createTileLabelOnPrimary}>New</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel="Import from photos"
                  disabled={importing}
                  onPress={() => void importFromPhotos()}
                  style={({ pressed }) => [
                    styles.createTile,
                    styles.createTileSecondary,
                    pressed || importing ? styles.pressed : null,
                  ]}
                >
                  <View style={styles.createTileIconSecondary}>
                    {importing ? (
                      <ActivityIndicator color={theme.colors.primary} size="small" />
                    ) : (
                      <Ionicons color={theme.colors.primary} name="images" size={20} />
                    )}
                  </View>
                  <Text style={styles.createTileLabel}>
                    {importing ? "…" : "Import"}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {step === "review" && !reviewingJobId ? (
            <ReviewStep
              draft={draft}
              onBack={() => setStep("build")}
              onPublish={() => void publish()}
              publishLabel={publishLabel}
              saving={saving}
              theme={theme}
              totals={totals}
            />
          ) : null}

          {step === "done" ? (
            <DoneStep
              bulkResult={bulkResult}
              clientName={selectedClient ? clientDisplayName(selectedClient) : null}
              communitySize={communitySize}
              name={draft.name}
              onDone={resetFlow}
              theme={theme}
              updatedExisting={Boolean(editingProgramId)}
            />
          ) : null}
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}

function FlowStepper({
  step,
  theme,
  editorPhase,
}: {
  step: ProgramsStep;
  theme: Theme;
  editorPhase?: "program" | "cardio" | "nutrition" | null;
}) {
  const styles = createStyles(theme);

  // Plan review / existing edit uses Plan → Cardio → Nutrition as the real flow.
  if (editorPhase) {
    const phases = [
      { key: "program" as const, label: "Plan" },
      { key: "cardio" as const, label: "Cardio" },
      { key: "nutrition" as const, label: "Nutrition" },
    ];
    const phaseOrder = ["program", "cardio", "nutrition"] as const;
    const idx = phaseOrder.indexOf(editorPhase);
    return (
      <View style={styles.stepperWrap}>
        <View style={styles.stepper}>
          {phases.map((s, i) => {
            const done = idx > i;
            const active = editorPhase === s.key;
            return (
              <View key={s.key} style={styles.stepperItem}>
                <View
                  style={[
                    styles.stepDot,
                    active ? styles.stepDotActive : done ? styles.stepDotDone : null,
                  ]}
                >
                  {done ? (
                    <Ionicons color={theme.colors.primary} name="checkmark" size={12} />
                  ) : (
                    <Text
                      style={[styles.stepDotText, active ? styles.stepDotTextActive : null]}
                    >
                      {i + 1}
                    </Text>
                  )}
                </View>
                <Text
                  style={[
                    styles.stepLabel,
                    active ? styles.stepLabelActive : done ? styles.stepLabelDone : null,
                  ]}
                >
                  {s.label}
                </Text>
                {i < phases.length - 1 ? <View style={styles.stepSepLine} /> : null}
              </View>
            );
          })}
        </View>
      </View>
    );
  }

  const steps = [
    { key: "start" as const, label: "Brief" },
    { key: "build" as const, label: "Edit" },
    { key: "review" as const, label: "Send" },
  ];
  const order: ProgramsStep[] = ["start", "build", "review", "done"];
  const idx = order.indexOf(step);

  return (
    <View style={styles.stepperWrap}>
      <View style={styles.stepper}>
        {steps.map((s, i) => {
          const sIdx = order.indexOf(s.key);
          const done = idx > sIdx;
          const active = step === s.key;
          return (
            <View key={s.key} style={styles.stepperItem}>
              <View
                style={[
                  styles.stepDot,
                  active ? styles.stepDotActive : done ? styles.stepDotDone : null,
                ]}
              >
                {done ? (
                  <Ionicons color={theme.colors.primary} name="checkmark" size={12} />
                ) : (
                  <Text
                    style={[styles.stepDotText, active ? styles.stepDotTextActive : null]}
                  >
                    {i + 1}
                  </Text>
                )}
              </View>
              <Text
                style={[
                  styles.stepLabel,
                  active ? styles.stepLabelActive : done ? styles.stepLabelDone : null,
                ]}
              >
                {s.label}
              </Text>
              {i < steps.length - 1 ? <View style={styles.stepSepLine} /> : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}

function PlanReviewSection({
  reviews,
  loading,
  onReview,
  onRegenerate,
  theme,
}: {
  reviews: PlanReviewCard[];
  loading: boolean;
  onReview: (jobId: string) => void;
  onRegenerate: (jobId: string) => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.panel}>
      <View style={styles.sectionTitleRow}>
        <View style={styles.sectionIcon}>
          <Ionicons color={theme.colors.primary} name="eye" size={14} />
        </View>
        <Text style={styles.sectionTitle}>Review</Text>
        {!loading ? (
          <View
            style={[
              styles.countBadge,
              reviews.length > 0 ? styles.countBadgeActive : null,
            ]}
          >
            <Text
              style={[
                styles.countBadgeText,
                reviews.length > 0 ? styles.countBadgeTextActive : null,
              ]}
            >
              {reviews.length}
            </Text>
          </View>
        ) : null}
      </View>
      {loading && reviews.length === 0 ? (
        <View style={styles.emptyState}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : reviews.length === 0 ? (
        <View style={styles.emptyState}>
          <Ionicons color={theme.colors.textMuted} name="checkmark-circle" size={26} />
          <Text style={styles.emptyStateText}>All clear</Text>
        </View>
      ) : (
        <View style={styles.reviewList}>
          {reviews.map((review, index) => (
            <Pressable
              key={review.job_id}
              accessibilityLabel={`Review ${review.client_name}`}
              onPress={() => onReview(review.job_id)}
              style={({ pressed }) => [
                styles.reviewRow,
                index > 0 ? styles.reviewRowBorder : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <View style={styles.reviewAvatar}>
                <Text translate={false} style={styles.reviewAvatarText}>
                  {(review.client_name || "?").trim().charAt(0).toUpperCase()}
                </Text>
              </View>
              <View style={styles.reviewCardCopy}>
                <Text numberOfLines={1} style={styles.reviewName}>
                  {review.client_name}
                </Text>
                <Text numberOfLines={1} style={styles.reviewMeta}>
                  {review.weeks}w · {review.workouts} workouts
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Regenerate"
                hitSlop={8}
                onPress={() => onRegenerate(review.job_id)}
                style={({ pressed }) => [
                  styles.reviewRegenBtn,
                  pressed ? styles.pressed : null,
                ]}
              >
                <Ionicons color={theme.colors.textMuted} name="refresh" size={18} />
              </Pressable>
              <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function ProgramLibrarySection({
  library,
  loading,
  error,
  onRetry,
  theme,
}: {
  library: CoachProgramLibrary | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  const community = library?.community ?? [];
  const clientSections = (library?.clients ?? []).filter((s) => s.programs.length > 0);
  const hasPrograms = community.length > 0 || clientSections.length > 0;
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const [openClientId, setOpenClientId] = useState<string | null>(null);
  const toggleGroup = (id: string) =>
    setOpenGroupId((prev) => (prev === id ? null : id));

  return (
    <View style={styles.panel}>
      <View style={styles.sectionTitleRow}>
        <View style={[styles.sectionIcon, styles.sectionIconMuted]}>
          <Ionicons color={theme.colors.textSecondary} name="folder" size={14} />
        </View>
        <Text style={styles.sectionTitle}>Library</Text>
      </View>
      {loading && !library ? (
        <View style={styles.emptyState}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.emptyState}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable
            accessibilityLabel="Retry"
            onPress={onRetry}
            style={({ pressed }) => [styles.iconBtn, pressed ? styles.pressed : null]}
          >
            <Ionicons color={theme.colors.textPrimary} name="refresh" size={18} />
          </Pressable>
        </View>
      ) : !hasPrograms ? (
        <View style={styles.emptyState}>
          <Ionicons color={theme.colors.textMuted} name="folder-open-outline" size={26} />
          <Text style={styles.emptyStateText}>Empty</Text>
        </View>
      ) : (
        <View style={styles.libraryList}>
          <LibraryGroup
            count={community.length}
            open={openGroupId === "community"}
            onToggle={() => toggleGroup("community")}
            theme={theme}
            title="Community"
            variant="community"
            first
          >
            {community.length === 0 ? (
              <Text style={styles.mutedText}>None yet</Text>
            ) : (
              community.map((p) => (
                <ProgramRow key={p.id} program={p} theme={theme} variant="community" />
              ))
            )}
          </LibraryGroup>
          <LibraryGroup
            count={clientSections.length}
            open={openGroupId === "clients"}
            onToggle={() => toggleGroup("clients")}
            theme={theme}
            title="Clients"
            variant="client"
          >
            {clientSections.length === 0 ? (
              <Text style={styles.mutedText}>None yet</Text>
            ) : (
              clientSections.map((section) => {
                const clientOpen = openClientId === section.client_id;
                return (
                  <View key={section.client_id} style={styles.clientBlock}>
                    <Pressable
                      onPress={() =>
                        setOpenClientId((prev) =>
                          prev === section.client_id ? null : section.client_id,
                        )
                      }
                      style={({ pressed }) => [
                        styles.clientToggle,
                        pressed ? styles.pressed : null,
                      ]}
                    >
                      <View style={styles.clientToggleAvatar}>
                        <Text translate={false} style={styles.reviewAvatarText}>
                          {(section.client_name || "?").trim().charAt(0).toUpperCase()}
                        </Text>
                      </View>
                      <Text numberOfLines={1} style={styles.clientToggleName}>
                        {section.client_name}
                      </Text>
                      <View style={styles.countPill}>
                        <Text translate={false} style={styles.countPillText}>
                          {section.programs.length}
                        </Text>
                      </View>
                      <Ionicons
                        color={theme.colors.textMuted}
                        name={clientOpen ? "chevron-up" : "chevron-down"}
                        size={15}
                      />
                    </Pressable>
                    {clientOpen
                      ? section.programs.map((p) => (
                          <ProgramRow key={p.id} program={p} theme={theme} variant="client" />
                        ))
                      : null}
                  </View>
                );
              })
            )}
          </LibraryGroup>
        </View>
      )}
    </View>
  );
}

/** Collapsed-by-default dropdown card for one program group (community or all clients). */
function LibraryGroup({
  title,
  count,
  variant,
  open,
  onToggle,
  children,
  theme,
  first = false,
}: {
  title: string;
  count: number;
  variant: "community" | "client";
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  theme: Theme;
  first?: boolean;
}) {
  const styles = createStyles(theme);
  const isCommunity = variant === "community";
  return (
    <View>
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => [
          styles.libraryToggle,
          !first ? styles.libraryToggleBorder : null,
          pressed ? styles.pressed : null,
        ]}
      >
        <View
          style={[
            styles.libraryIcon,
            isCommunity ? styles.libraryIconCommunity : styles.libraryIconClient,
          ]}
        >
          <Ionicons
            color={isCommunity ? theme.colors.primary : theme.colors.textSecondary}
            name={isCommunity ? "people" : "person"}
            size={16}
          />
        </View>
        <Text style={styles.libraryGroupTitle}>{title}</Text>
        <View style={styles.countPill}>
          <Text translate={false} style={styles.countPillText}>
            {count}
          </Text>
        </View>
        <Ionicons
          color={theme.colors.textMuted}
          name={open ? "chevron-up" : "chevron-down"}
          size={16}
        />
      </Pressable>
      {open ? <View style={styles.libraryGroupBody}>{children}</View> : null}
    </View>
  );
}

function ProgramRow({
  program,
  variant,
  theme,
}: {
  program: CoachProgram;
  variant: "community" | "client";
  theme: Theme;
}) {
  const styles = createStyles(theme);
  const weekCount = program.weeks?.length ?? 0;
  const status = (program.status || "draft").toLowerCase();
  const active = status === "active";

  return (
    <View style={styles.programRow}>
      <View style={styles.programRowIcon}>
        <Ionicons
          color={theme.colors.textMuted}
          name={variant === "community" ? "globe-outline" : "fitness-outline"}
          size={16}
        />
      </View>
      <View style={styles.programRowCopy}>
        <Text numberOfLines={1} style={styles.programName}>
          {program.name}
        </Text>
        <View style={styles.metaChipRow}>
          <View style={styles.metaChip}>
            <Text style={styles.metaChipText}>{weekCount}w</Text>
          </View>
          {variant === "community" && program.is_broadcast && program.client_count ? (
            <View style={styles.metaChip}>
              <Ionicons color={theme.colors.textMuted} name="people-outline" size={11} />
              <Text style={styles.metaChipText}>{program.client_count}</Text>
            </View>
          ) : null}
        </View>
      </View>
      <View style={[styles.statusDot, active ? styles.statusDotActive : null]} />
    </View>
  );
}

function LaunchBriefWizard(props: {
  brief: ProgramBrief;
  setBrief: (updater: (b: ProgramBrief) => ProgramBrief) => void;
  generating: boolean;
  communitySize: number;
  clients: CohortClient[];
  selectedClientId: string | null;
  programTarget: ProgramTarget;
  loadingClient: boolean;
  onSelectClient: (client: CohortClient) => void;
  onSelectCommunity: () => void;
  onFocusClientTarget: () => void;
  onGenerate: () => void;
  theme: Theme;
}) {
  const {
    brief,
    setBrief,
    generating,
    communitySize,
    clients,
    selectedClientId,
    programTarget,
    loadingClient,
    onSelectClient,
    onSelectCommunity,
    onFocusClientTarget,
    onGenerate,
    theme,
  } = props;
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const safeBottom = Math.max(insets.bottom, 8);
  const WIZARD_NAV_HEIGHT = 68;
  const [sub, setSub] = useState(0);
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const set = <K extends keyof ProgramBrief>(key: K, value: ProgramBrief[K]) =>
    setBrief((b) => ({ ...b, [key]: value }));

  const last = BRIEF_SCREENS.length - 1;
  const canNext =
    sub !== 0 ||
    (Boolean(brief.goal) &&
      (clients.length === 0 || programTarget === "community" || Boolean(selectedClientId)));
  const selectedClient = clients.find((c) => c.id === selectedClientId) ?? null;
  const isCommunityProgram = programTarget === "community";
  const isClientProgram = programTarget === "client";

  const heroDetail = selectedClient && !isCommunityProgram
    ? `Personalized for ${clientDisplayName(selectedClient)}.`
    : communitySize > 0 && isCommunityProgram
      ? `Shared with your community (${communitySize} member${communitySize === 1 ? "" : "s"}).`
      : communitySize > 0
        ? "Pick a client or your whole community below."
        : "Launch your paid community before your first client joins.";

  return (
    <View style={styles.wizardShell}>
      <ScrollView
        contentContainerStyle={[
          styles.wizardScrollContent,
          { paddingBottom: safeBottom + WIZARD_NAV_HEIGHT + 16 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.wizardScroll}
      >
        <View style={styles.wizardIntro}>
          <Text style={styles.heroTitle}>Build your program</Text>
          <Text numberOfLines={2} style={styles.heroSub}>
            {heroDetail}
          </Text>
        </View>

        <View style={styles.progressRow}>
        {BRIEF_SCREENS.map((label, i) => (
          <View key={label} style={styles.progressItem}>
            <View style={[styles.progressBar, i <= sub ? styles.progressBarActive : null]} />
            <Text style={[styles.progressLabel, i === sub ? styles.progressLabelActive : null]}>{label}</Text>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        {sub === 0 ? (
          <>
            {clients.length > 0 ? (
              <Question subtitle="Personalize for one client, or build one shared program for your whole community." theme={theme} title="Who is this for?">
                <View style={styles.targetGrid}>
                  <TargetCard
                    active={isCommunityProgram}
                    icon="people"
                    onPress={onSelectCommunity}
                    subtitle={`One program for all ${communitySize} member${communitySize === 1 ? "" : "s"}`}
                    theme={theme}
                    title="Whole community"
                  />
                  <TargetCard
                    active={isClientProgram}
                    icon="person"
                    loading={loadingClient}
                    onPress={() => {
                      onFocusClientTarget();
                      setClientModalOpen(true);
                    }}
                    subtitle={
                      selectedClient && isClientProgram
                        ? clientDisplayName(selectedClient)
                        : "Pick from your roster"
                    }
                    theme={theme}
                    title="Specific client"
                  />
                </View>
              </Question>
            ) : null}
            <Question
              subtitle={
                selectedClient && !isCommunityProgram
                  ? "Confirm or adjust the goal for this client."
                  : isCommunityProgram
                    ? "The outcome this community program delivers."
                    : "The outcome this program delivers."
              }
              theme={theme}
              title="What's the goal?"
            >
              <ChoiceGrid onChange={(v) => set("goal", v)} options={PROGRAM_GOALS} theme={theme} value={brief.goal} />
            </Question>
            {selectedClient && !isCommunityProgram && brief.audience ? (
              <Question subtitle="Pulled from their intake. Edit if you want the AI to see something different." theme={theme} title="Client context">
                <TextInput
                  keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                  multiline
                  onChangeText={(v) => set("audience", v)}
                  placeholderTextColor={theme.colors.textMuted}
                  style={[styles.input, styles.inputMultiline]}
                  value={brief.audience}
                />
              </Question>
            ) : isCommunityProgram || clients.length === 0 ? (
              <Question
                subtitle={
                  isCommunityProgram
                    ? "Optional. Describe your community so the shared program fits them."
                    : "Optional. Describe your ideal client so the program fits them."
                }
                theme={theme}
                title={isCommunityProgram ? "Community context" : "Who is this for?"}
              >
                <TextInput
                  keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                  multiline
                  onChangeText={(v) => set("audience", v)}
                  placeholder={
                    isCommunityProgram
                      ? "e.g. Busy women 25–40 who train at home and want to lose fat without crash dieting."
                      : "e.g. Busy women 25–40 who train at home and want to lose fat without crash dieting."
                  }
                  placeholderTextColor={theme.colors.textMuted}
                  style={[styles.input, styles.inputMultiline]}
                  value={brief.audience}
                />
              </Question>
            ) : null}
          </>
        ) : null}

        {sub === 1 ? (
          <>
            <Question subtitle="Who you're programming for." theme={theme} title="Experience level">
              <ChipRow onChange={(v) => set("experience", v)} options={PROGRAM_EXPERIENCE} theme={theme} value={brief.experience} />
            </Question>
            <Question subtitle="Days per week and how long the program runs." theme={theme} title="How often do they train?">
              <View style={styles.stepperPair}>
                <NumberStepper label="Days / week" max={7} min={1} onChange={(n) => set("daysPerWeek", n)} theme={theme} value={brief.daysPerWeek} />
                <NumberStepper label="Weeks" max={16} min={1} onChange={(n) => set("weeks", n)} theme={theme} value={brief.weeks} />
              </View>
            </Question>
            <Question subtitle="How you like to organize the training week." theme={theme} title="Preferred split">
              <ChipRow onChange={(v) => set("split", v)} options={PROGRAM_SPLITS} theme={theme} value={brief.split} />
            </Question>
          </>
        ) : null}

        {sub === 2 ? (
          <>
            <Question subtitle="The program only uses what your clients can access." theme={theme} title="What equipment do they have?">
              <ChipRow onChange={(v) => set("equipment", v)} options={PROGRAM_EQUIPMENT} theme={theme} value={brief.equipment} />
            </Question>
            <Question subtitle="Roughly how long each workout should take." theme={theme} title="Session length">
              <ChipRow onChange={(v) => set("sessionLength", v)} options={PROGRAM_SESSION_LENGTHS} theme={theme} value={brief.sessionLength} />
            </Question>
          </>
        ) : null}

        {sub === 3 ? (
          <>
            <Question subtitle="How you coach. FitFo writes the program notes in your voice." theme={theme} title="Your coaching style">
              <TextInput
                keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                multiline
                onChangeText={(v) => set("coachingStyle", v)}
                placeholder="e.g. High intensity, progressive overload, big focus on form and mind-muscle connection."
                placeholderTextColor={theme.colors.textMuted}
                style={[styles.input, styles.inputMultiline]}
                value={brief.coachingStyle}
              />
            </Question>
            <Question subtitle="Optional. Paste TikTok/IG captions or describe your signature method." theme={theme} title="Your method or content">
              <TextInput
                keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                multiline
                onChangeText={(v) => set("extraNotes", v)}
                placeholder="Paste captions, notes, or describe the principles you always coach by…"
                placeholderTextColor={theme.colors.textMuted}
                style={[styles.input, styles.inputTall]}
                value={brief.extraNotes}
              />
            </Question>
            <Question subtitle="Optional. Add your handles and we'll pull your content to learn your style." theme={theme} title="Your TikTok & Instagram">
              <View style={styles.handleRow}>
                <Text style={styles.handlePrefix}>@</Text>
                <TextInput
                  autoCapitalize="none"
                  keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                  onChangeText={(v) => set("instagram", v.replace(/^@+/, ""))}
                  placeholder="instagram handle"
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.handleInput}
                  value={brief.instagram}
                />
              </View>
              <View style={styles.handleRow}>
                <Text style={styles.handlePrefix}>@</Text>
                <TextInput
                  autoCapitalize="none"
                  keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                  onChangeText={(v) => set("tiktok", v.replace(/^@+/, ""))}
                  placeholder="tiktok handle"
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.handleInput}
                  value={brief.tiktok}
                />
              </View>
            </Question>
            <Question subtitle="Optional. Leave blank and AI will name it for you." theme={theme} title="Program name">
              <TextInput
                keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                onChangeText={(v) => set("programName", v)}
                placeholder="e.g. The 6-Week Recomp"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.input}
                value={brief.programName}
              />
            </Question>
          </>
        ) : null}
        </View>
      </ScrollView>

      <View style={[styles.wizardNavBar, { paddingBottom: safeBottom }]}>
        <View style={styles.wizardNav}>
          <Pressable disabled={sub === 0 || generating} onPress={() => setSub((s) => Math.max(0, s - 1))} style={styles.ghostBtn}>
            <Text style={styles.ghostBtnText}>Back</Text>
          </Pressable>
          {sub < last ? (
            <Pressable disabled={!canNext} onPress={() => canNext && setSub((s) => Math.min(last, s + 1))} style={[styles.primaryBtn, !canNext ? styles.btnDisabled : null]}>
              <Text style={styles.primaryBtnText}>Continue</Text>
            </Pressable>
          ) : (
            <Pressable disabled={generating} onPress={onGenerate} style={[styles.primaryBtn, generating ? styles.btnDisabled : null]}>
              {generating ? (
                <ActivityIndicator color={theme.colors.background} size="small" />
              ) : (
                <Text style={styles.primaryBtnText}>Generate program</Text>
              )}
            </Pressable>
          )}
        </View>
      </View>

      <ClientPickerModal
        clients={clients}
        onClose={() => setClientModalOpen(false)}
        onSelect={(c) => {
          onSelectClient(c);
          setClientModalOpen(false);
        }}
        selectedClientId={selectedClientId}
        theme={theme}
        visible={clientModalOpen}
      />
    </View>
  );
}

function BuildStep({
  draft,
  activeWeek,
  setActiveWeek,
  mutate,
  warnings,
  token,
  clientDeep,
  clientDeepLoading,
  reviewingJobId,
  editingProgramId,
  reviewEditorStep,
  reviewProgramLogic,
  reviewClientName,
  nutritionPlan,
  onChangeNutrition,
  mealPlan,
  mealPlanDirty,
  generatingMeals,
  selectedClientId,
  onApplyAiWeeks,
  themeMode,
  error,
  onBack,
  onReview,
  onNextCardio,
  onNextNutrition,
  onSendReview,
  onSaveExisting,
  theme,
}: {
  draft: ProgramDraft;
  activeWeek: number;
  setActiveWeek: (n: number) => void;
  mutate: (fn: (d: ProgramDraft) => void) => void;
  warnings: string[];
  token: string;
  clientDeep: ClientDeepDive | null;
  clientDeepLoading: boolean;
  reviewingJobId: string | null;
  editingProgramId: string | null;
  reviewEditorStep: "program" | "cardio" | "nutrition";
  reviewProgramLogic: Record<string, unknown> | null;
  reviewClientName: string | null;
  nutritionPlan: Record<string, unknown> | null;
  onChangeNutrition: (key: string, value: string) => void;
  mealPlan: { days?: unknown[] } | null;
  mealPlanDirty: boolean;
  generatingMeals: boolean;
  selectedClientId: string | null;
  onApplyAiWeeks: (weeks: ProgramWeek[]) => void;
  themeMode: ThemeMode;
  error: string | null;
  onBack: () => void;
  onReview: () => void;
  onNextCardio: () => void;
  onNextNutrition: () => void;
  onSendReview: () => void;
  onSaveExisting: () => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const safeBottom = Math.max(insets.bottom, 8);
  const BUILD_NAV_HEIGHT = 68;
  const [programPane, setProgramPane] = useState<"workout" | "cardio">("workout");
  const wi = Math.min(activeWeek, Math.max(0, draft.weeks.length - 1));
  const week = draft.weeks[wi];
  const isPlanReview = Boolean(reviewingJobId);
  const isExistingEdit = Boolean(editingProgramId);
  const isThreeStepEditor = isPlanReview || isExistingEdit;
  const isNutrition = isThreeStepEditor && reviewEditorStep === "nutrition";
  const isCardio = isThreeStepEditor && reviewEditorStep === "cardio";
  const effectivePane = isThreeStepEditor ? (isCardio ? "cardio" : "workout") : programPane;
  const mealReady = Boolean(mealPlan?.days?.length) && !mealPlanDirty;
  const goalTier = String(nutritionPlan?.goal_tier || "").trim().toLowerCase();
  const goalReason = String(nutritionPlan?.goal_tier_reason || "").trim();
  const macro = (key: string) => {
    const raw = nutritionPlan?.[key];
    if (typeof raw === "number" && Number.isFinite(raw)) return String(Math.round(raw));
    if (typeof raw === "string" && raw.trim()) return raw.trim();
    return "—";
  };

  const stickyNav = isNutrition ? (
    <View style={styles.wizardNav}>
      <Pressable onPress={onBack} style={styles.ghostBtn}>
        <Text style={styles.ghostBtnText}>Back to Cardio</Text>
      </Pressable>
      <Pressable
        disabled={generatingMeals && isPlanReview}
        onPress={isExistingEdit ? onSaveExisting : onSendReview}
        style={[styles.primaryBtn, generatingMeals ? styles.btnDisabled : null]}
      >
        {generatingMeals ? (
          <ActivityIndicator color={theme.colors.background} size="small" />
        ) : (
          <Text style={styles.primaryBtnText}>
            {isExistingEdit
              ? "Save plan, cardio & nutrition"
              : `${mealReady ? "Send Week 1" : "Generate meals & send"}${
                  reviewClientName ? ` to ${reviewClientName}` : ""
                }`}
          </Text>
        )}
      </Pressable>
    </View>
  ) : (
    <View style={styles.wizardNav}>
      <Pressable onPress={onBack} style={styles.ghostBtn}>
        <Text style={styles.ghostBtnText}>
          {isCardio ? "Back to Plan" : "Back"}
        </Text>
      </Pressable>
      {isThreeStepEditor ? (
        <Pressable
          onPress={isCardio ? onNextNutrition : onNextCardio}
          style={styles.primaryBtn}
        >
          <Text style={styles.primaryBtnText}>
            {isCardio ? "Next: Nutrition" : "Next: Cardio"}
          </Text>
        </Pressable>
      ) : (
        <Pressable onPress={onReview} style={styles.primaryBtn}>
          <Text style={styles.primaryBtnText}>Review & send</Text>
        </Pressable>
      )}
    </View>
  );

  if (isNutrition) {
    return (
      <View style={styles.wizardShell}>
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            styles.sectionBlock,
            { paddingBottom: safeBottom + BUILD_NAV_HEIGHT + 16 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <FlowStepper
            editorPhase="nutrition"
            step="build"
            theme={theme}
          />
          {error ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
          {reviewClientName ? (
            <Text style={styles.editorClientLabel}>{reviewClientName}</Text>
          ) : null}
          {goalTier === "cut" || goalTier === "maintain" || goalTier === "bulk" ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{goalTier.toUpperCase()}</Text>
              <Text style={styles.mutedText}>
                Maintenance {macro("maintenance_calories")} → {macro("calories")} kcal
              </Text>
              {goalReason ? <Text style={styles.mutedText}>{goalReason}</Text> : null}
            </View>
          ) : null}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Daily targets</Text>
            <View style={styles.cardioFieldRow}>
              {([
                ["calories", "CALORIES", "kcal"],
                ["protein_g", "PROTEIN", "g"],
                ["carbs_g", "CARBS", "g"],
                ["fat_g", "FAT", "g"],
              ] as const).map(([key, label, unit]) => (
                <View key={key} style={{ flex: 1, minWidth: 125 }}>
                  <Text style={styles.exerciseMetaLabel}>{label}</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <TextInput
                      keyboardType="number-pad"
                      onChangeText={(value) => onChangeNutrition(key, value.replace(/[^0-9]/g, ""))}
                      placeholder="0"
                      placeholderTextColor={theme.colors.textMuted}
                      style={[styles.input, { flex: 1 }]}
                      value={macro(key) === "—" ? "" : macro(key)}
                    />
                    <Text style={styles.mutedText}>{unit}</Text>
                  </View>
                </View>
              ))}
            </View>
            <Text style={[styles.mutedText, { marginTop: 8 }]}>
              {isExistingEdit
                ? "Recipes will refresh from these targets after you save."
                : generatingMeals
                ? "Generating suggested meals…"
                : mealReady
                  ? "Suggested meals ready"
                  : "Meals will generate before you send"}
            </Text>
          </View>
        </ScrollView>
        <View style={[styles.wizardNavBar, { paddingBottom: safeBottom }]}>{stickyNav}</View>
      </View>
    );
  }

  return (
    <View style={styles.wizardShell}>
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          styles.sectionBlock,
          { paddingBottom: safeBottom + BUILD_NAV_HEIGHT + 16 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <FlowStepper
          editorPhase={isThreeStepEditor ? (isCardio ? "cardio" : "program") : null}
          step="build"
          theme={theme}
        />
        {error ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}
      {isThreeStepEditor && reviewClientName ? (
        <Text style={styles.editorClientLabel}>{reviewClientName}</Text>
      ) : null}

      {!isCardio && reviewingJobId && reviewProgramLogic ? (
        <ProgramLogicPanel logic={reviewProgramLogic} themeMode={themeMode} />
      ) : null}

      {!isCardio ? <ProgramAiEditBox
        token={token}
        themeMode={themeMode}
        source={{
          programId: reviewingJobId ? undefined : draft.id ?? undefined,
          planReviewJobId: reviewingJobId ?? undefined,
          clientId: selectedClientId,
          weeks: draftToWeeks(draft),
        }}
        onApply={onApplyAiWeeks}
      /> : null}
      {!isCardio && (clientDeepLoading || clientDeep) ? (
        <ClientContextPanel deep={clientDeep} loading={clientDeepLoading} themeMode={themeMode} />
      ) : null}

      {!isCardio && warnings.length ? (
        <View style={styles.warnBanner}>
          {warnings.map((w, i) => (
            <Text key={i} style={styles.warnText}>
              • {w}
            </Text>
          ))}
        </View>
      ) : null}
      {!isCardio ? <>
      <TextInput
        keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
        onChangeText={(v) => mutate((d) => void (d.name = v))}
        placeholder="Untitled program"
        placeholderTextColor={theme.colors.textMuted}
        style={styles.draftTitleInput}
        value={draft.name}
      />
      <TextInput
        keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
        multiline
        onChangeText={(v) => mutate((d) => void (d.description = v))}
        placeholder="Program description & coaching notes…"
        placeholderTextColor={theme.colors.textMuted}
        style={[styles.input, styles.inputMultiline]}
        value={draft.description}
      />
      </> : null}
      {!isThreeStepEditor ? <View style={styles.editorPaneTabs}>
        {(["workout", "cardio"] as const).map((pane) => {
          const active = programPane === pane;
          return (
            <Pressable
              key={pane}
              onPress={() => setProgramPane(pane)}
              style={[styles.editorPaneTab, active ? styles.editorPaneTabActive : null]}
            >
              <Ionicons
                color={active ? theme.colors.background : theme.colors.textSecondary}
                name={pane === "workout" ? "barbell-outline" : "heart-outline"}
                size={16}
              />
              <Text style={[styles.editorPaneTabText, active ? styles.editorPaneTabTextActive : null]}>
                {pane === "workout" ? "Workout" : "Cardio"}
              </Text>
            </Pressable>
          );
        })}
      </View> : null}
      {!((reviewingJobId || editingProgramId) && draft.weeks.length <= 1) ? (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.weekTabs}>
        {draft.weeks.map((w, i) => {
          const locked = /unlock/i.test(w.label);
          const active = i === wi;
          return (
          <Pressable
            key={i}
            onPress={() => setActiveWeek(i)}
            style={[
              styles.weekTab,
              active ? styles.weekTabActive : null,
              locked && !active ? styles.weekTabLocked : null,
            ]}
          >
            <Text
              style={[
                styles.weekTabText,
                active ? styles.weekTabTextActive : null,
                locked && !active ? styles.weekTabTextLocked : null,
              ]}
            >
              {stripEmDash(w.label) || `Week ${i + 1}`}
            </Text>
          </Pressable>
          );
        })}
      </ScrollView>
      ) : null}
      {week && effectivePane === "workout" ? (
        week.workouts.map((day, di) => (
          <View key={di} style={styles.card}>
            <TextInput
              keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
              onChangeText={(v) => mutate((d) => void (d.weeks[wi].workouts[di].name = v))}
              placeholder="Day name"
              placeholderTextColor={theme.colors.textMuted}
              style={styles.dayTitleInput}
              value={day.name}
            />
            {day.exercises.map((ex, ei) => (
              <View key={ei} style={styles.exerciseBlock}>
                <TextInput
                  keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                  onChangeText={(v) => mutate((d) => void (d.weeks[wi].workouts[di].exercises[ei].name = v))}
                  placeholder="Exercise"
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.exerciseNameInput}
                  value={ex.name}
                />
                <View style={styles.exerciseMetaRow}>
                  <View style={styles.exerciseMetaField}>
                    <Text translate={false} style={styles.exerciseMetaLabel}>
                      SETS
                    </Text>
                    <TextInput
                      keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                      onChangeText={(v) => mutate((d) => void (d.weeks[wi].workouts[di].exercises[ei].sets = v))}
                      placeholder="3"
                      placeholderTextColor={theme.colors.textMuted}
                      style={styles.miniInput}
                      value={ex.sets}
                    />
                  </View>
                  <View style={styles.exerciseMetaField}>
                    <Text translate={false} style={styles.exerciseMetaLabel}>
                      REPS
                    </Text>
                    <TextInput
                      keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                      onChangeText={(v) => mutate((d) => void (d.weeks[wi].workouts[di].exercises[ei].reps = v))}
                      placeholder="8-12"
                      placeholderTextColor={theme.colors.textMuted}
                      style={styles.miniInput}
                      value={ex.reps}
                    />
                  </View>
                </View>
              </View>
            ))}
            <Pressable
              onPress={() =>
                mutate((d) => {
                  d.weeks[wi].workouts[di].exercises.push(emptyDraftExercise());
                })
              }
              style={styles.addLink}
            >
              <Text style={styles.addLinkText}>+ Add exercise</Text>
            </Pressable>
          </View>
        ))
      ) : null}
      {week && effectivePane === "cardio" ? (
        <View style={styles.cardioEditor}>
          <View style={styles.editorPaneTabs}>
            <Pressable
              onPress={() => mutate((d) => void (d.weeks[wi].cardioTarget = undefined))}
              style={[styles.editorPaneTab, !week.cardioTarget ? styles.editorPaneTabActive : null]}
            >
              <Text style={[styles.editorPaneTabText, !week.cardioTarget ? styles.editorPaneTabTextActive : null]}>Specific days</Text>
            </Pressable>
            <Pressable
              onPress={() => mutate((d) => {
                d.weeks[wi].cardio = [];
                d.weeks[wi].cardioTarget ??= {
                  totalMinutes: "150",
                  recommendedModality: "Zone 2 cardio",
                  recommendedSessionMinutes: "30",
                  minSessionMinutes: "20",
                  maxSessionMinutes: "60",
                  allowClientModality: true,
                  notes: "Complete this across as many sessions as you want before Sunday.",
                };
              })}
              style={[styles.editorPaneTab, week.cardioTarget ? styles.editorPaneTabActive : null]}
            >
              <Text style={[styles.editorPaneTabText, week.cardioTarget ? styles.editorPaneTabTextActive : null]}>Weekly target</Text>
            </Pressable>
          </View>
          {week.cardioTarget ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Weekly cardio target</Text>
              <View style={styles.cardioFieldRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.exerciseMetaLabel}>TOTAL MINUTES</Text>
                  <TextInput keyboardType="number-pad" style={styles.input} value={week.cardioTarget.totalMinutes} onChangeText={(v) => mutate((d) => void (d.weeks[wi].cardioTarget!.totalMinutes = v.replace(/[^0-9]/g, "")))} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.exerciseMetaLabel}>SESSION MINUTES</Text>
                  <TextInput keyboardType="number-pad" style={styles.input} value={week.cardioTarget.recommendedSessionMinutes} onChangeText={(v) => mutate((d) => void (d.weeks[wi].cardioTarget!.recommendedSessionMinutes = v.replace(/[^0-9]/g, "")))} />
                </View>
              </View>
              <Text style={styles.exerciseMetaLabel}>RECOMMENDED MODALITY</Text>
              <TextInput style={styles.input} value={week.cardioTarget.recommendedModality} onChangeText={(v) => mutate((d) => void (d.weeks[wi].cardioTarget!.recommendedModality = v))} />
              <TextInput multiline style={[styles.input, styles.inputMultiline]} value={week.cardioTarget.notes} onChangeText={(v) => mutate((d) => void (d.weeks[wi].cardioTarget!.notes = v))} />
              <Pressable onPress={() => mutate((d) => void (d.weeks[wi].cardioTarget!.allowClientModality = !d.weeks[wi].cardioTarget!.allowClientModality))} style={styles.addLink}>
                <Text style={styles.addLinkText}>{week.cardioTarget.allowClientModality ? "✓ " : ""}Client can choose modality</Text>
              </Pressable>
            </View>
          ) : <>
          <View style={styles.cardioEditorHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Cardio sessions</Text>
              <Text style={styles.mutedText}>Set the day, modality, minutes, and client notes.</Text>
            </View>
            <Pressable
              onPress={() =>
                mutate((d) => {
                  const used = new Set(d.weeks[wi].cardio.map((session) => session.weekday));
                  const weekday = CARDIO_DAYS.findIndex((_, day) => !used.has(day));
                  d.weeks[wi].cardio.push({
                    id: `cardio-${Date.now()}-${d.weeks[wi].cardio.length}`,
                    weekday: weekday >= 0 ? weekday : 0,
                    modality: "Zone 2",
                    durationMin: "20",
                    notes: "",
                  });
                })
              }
              style={styles.addCardioBtn}
            >
              <Ionicons color={theme.colors.background} name="add" size={17} />
              <Text style={styles.addCardioBtnText}>Add</Text>
            </Pressable>
          </View>
          {week.cardio.length === 0 ? (
            <View style={styles.cardioEmpty}>
              <Text style={styles.mutedText}>No cardio assigned for this week.</Text>
            </View>
          ) : (
            week.cardio.map((session, ci) => (
              <View key={session.id || ci} style={styles.card}>
                <View style={styles.cardioSessionHeader}>
                  <Text style={styles.programName}>Session {ci + 1}</Text>
                  <Pressable
                    hitSlop={8}
                    onPress={() => mutate((d) => void d.weeks[wi].cardio.splice(ci, 1))}
                  >
                    <Ionicons color={theme.colors.error} name="trash-outline" size={18} />
                  </Pressable>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.cardioDayRow}>
                    {CARDIO_DAYS.map((label, day) => {
                      const selected = session.weekday === day;
                      return (
                        <Pressable
                          key={label}
                          onPress={() => mutate((d) => void (d.weeks[wi].cardio[ci].weekday = day))}
                          style={[styles.cardioDayChip, selected ? styles.cardioDayChipActive : null]}
                        >
                          <Text style={[styles.cardioDayText, selected ? styles.cardioDayTextActive : null]}>
                            {label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </ScrollView>
                <View style={styles.cardioFieldRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.exerciseMetaLabel}>MODALITY</Text>
                    <TextInput
                      onChangeText={(value) =>
                        mutate((d) => void (d.weeks[wi].cardio[ci].modality = value))
                      }
                      placeholder="Zone 2, incline walk…"
                      placeholderTextColor={theme.colors.textMuted}
                      style={styles.input}
                      value={session.modality}
                    />
                  </View>
                  <View style={styles.cardioMinutesField}>
                    <Text style={styles.exerciseMetaLabel}>MINUTES</Text>
                    <TextInput
                      keyboardType="number-pad"
                      maxLength={3}
                      onChangeText={(value) =>
                        mutate((d) => void (d.weeks[wi].cardio[ci].durationMin = value))
                      }
                      placeholder="20"
                      placeholderTextColor={theme.colors.textMuted}
                      style={styles.input}
                      value={session.durationMin}
                    />
                  </View>
                </View>
                <TextInput
                  multiline
                  onChangeText={(value) => mutate((d) => void (d.weeks[wi].cardio[ci].notes = value))}
                  placeholder="Notes for the client (pace, heart-rate zone, intensity…)"
                  placeholderTextColor={theme.colors.textMuted}
                  style={[styles.input, styles.inputMultiline]}
                  value={session.notes}
                />
              </View>
            ))
          )}
          </>}
        </View>
      ) : null}
      </ScrollView>
      <View style={[styles.wizardNavBar, { paddingBottom: safeBottom }]}>{stickyNav}</View>
    </View>
  );
}

function ReviewStep({
  draft,
  totals,
  saving,
  publishLabel,
  onBack,
  onPublish,
  theme,
}: {
  draft: ProgramDraft;
  totals: { weeks: number; workouts: number; exercises: number };
  saving: boolean;
  publishLabel: string;
  onBack: () => void;
  onPublish: () => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  const headline = parseProgramHeadline(draft.name, draft.description);
  return (
    <View style={styles.sectionBlock}>
      <Text style={styles.heroTitle}>{headline.title}</Text>
      {headline.chips.length ? (
        <View style={styles.metaChipRow}>
          {headline.chips.map((chip) => (
            <View key={chip} style={styles.metaChip}>
              <Text style={styles.metaChipText}>{chip}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <Text style={styles.heroSub}>
        {totals.weeks} weeks · {totals.workouts} workouts · {totals.exercises} exercises
      </Text>
      {draft.weeks.map((week, wi) => (
        <View key={wi} style={styles.card}>
          <Text style={styles.cardTitle}>{stripEmDash(week.label) || `Week ${wi + 1}`}</Text>
          {week.workouts.map((day, di) => (
            <View key={di} style={styles.reviewDay}>
              <Text style={styles.reviewDayTitle}>{day.name}</Text>
              {day.exercises.filter((e) => e.name.trim()).map((e, ei) => (
                <View key={ei} style={styles.reviewExercise}>
                  <Text style={styles.programName}>{e.name}</Text>
                  <Text style={styles.mutedText}>
                    {(e.sets || "?") + " × " + (e.reps || "?")}
                  </Text>
                </View>
              ))}
            </View>
          ))}
        </View>
      ))}
      <View style={styles.wizardNav}>
        <Pressable onPress={onBack} style={styles.ghostBtn}>
          <Text style={styles.ghostBtnText}>Back</Text>
        </Pressable>
        <Pressable disabled={saving} onPress={onPublish} style={[styles.primaryBtn, saving ? styles.btnDisabled : null]}>
          {saving ? (
            <ActivityIndicator color={theme.colors.background} size="small" />
          ) : (
            <Text style={styles.primaryBtnText}>{publishLabel}</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

function DoneStep({
  communitySize,
  clientName,
  name,
  bulkResult,
  onDone,
  theme,
  updatedExisting,
}: {
  communitySize: number;
  clientName: string | null;
  name: string;
  bulkResult: BulkAssignResult | null;
  onDone: () => void;
  theme: Theme;
  updatedExisting?: boolean;
}) {
  const styles = createStyles(theme);
  const broadcasted = communitySize > 0;
  const sentCount = bulkResult?.assigned_count ?? 0;
  const failedCount = bulkResult?.failed_count ?? 0;
  return (
    <View style={styles.doneWrap}>
      <View style={styles.doneIcon}>
        <Ionicons color={theme.colors.primary} name="checkmark" size={36} />
      </View>
      <Text style={styles.heroTitle}>
        {updatedExisting
          ? `"${name}" was updated.`
          : broadcasted
          ? clientName
            ? `"${name}" sent to ${clientName}.`
            : `"${name}" sent to ${sentCount} client${sentCount === 1 ? "" : "s"}.`
          : `"${name}" is ready to launch.`}
      </Text>
      <Text style={[styles.heroSub, styles.doneSub]}>
        {updatedExisting
          ? "The changes are live in the client's app now."
          : broadcasted
          ? `It's live in their apps now and replaced each one's previous active program.${
              failedCount ? ` ${failedCount} couldn't be sent. Try again.` : ""
            }`
          : "Saved to your program library. Next up: create your presale page and invite your founding members."}
      </Text>
      <Pressable onPress={onDone} style={[styles.primaryBtn, styles.doneBtn]}>
        <Text style={styles.primaryBtnText}>Done</Text>
      </Pressable>
    </View>
  );
}

function Question({
  title,
  subtitle,
  children,
  theme,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.question}>
      <Text style={styles.questionTitle}>{title}</Text>
      {subtitle ? <Text style={styles.questionSub}>{subtitle}</Text> : null}
      <View style={styles.questionBody}>{children}</View>
    </View>
  );
}

function ChoiceGrid({
  options,
  value,
  onChange,
  theme,
}: {
  options: ProgramChoice[];
  value: string;
  onChange: (v: string) => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.choiceGrid}>
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <Pressable
            key={opt.value || "default"}
            onPress={() => onChange(opt.value)}
            style={[styles.choiceCard, selected ? styles.choiceCardActive : null]}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.choiceLabel}>{opt.label}</Text>
              {opt.hint ? <Text style={styles.choiceHint}>{opt.hint}</Text> : null}
            </View>
            {selected ? <Ionicons color={theme.colors.primary} name="checkmark" size={18} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function ChipRow({
  options,
  value,
  onChange,
  theme,
}: {
  options: ProgramChoice[];
  value: string;
  onChange: (v: string) => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.chipRow}>
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <Pressable
            key={opt.value || "default"}
            onPress={() => onChange(opt.value)}
            style={[styles.chip, selected ? styles.chipActive : null]}
          >
            <Text style={[styles.chipText, selected ? styles.chipTextActive : null]}>{opt.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function NumberStepper({
  label,
  min,
  max,
  value,
  onChange,
  theme,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (n: number) => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  return (
    <View style={styles.numberStepper}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.numberRow}>
        <Pressable disabled={value <= min} onPress={() => onChange(Math.max(min, value - 1))} style={styles.numberBtn}>
          <Text style={styles.numberBtnText}>−</Text>
        </Pressable>
        <Text style={styles.numberValue}>{value}</Text>
        <Pressable disabled={value >= max} onPress={() => onChange(Math.min(max, value + 1))} style={styles.numberBtn}>
          <Text style={styles.numberBtnText}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

function TargetCard({
  title,
  subtitle,
  icon,
  active,
  loading,
  onPress,
  theme,
}: {
  title: string;
  subtitle: string;
  icon: "people" | "person";
  active: boolean;
  loading?: boolean;
  onPress: () => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  return (
    <Pressable onPress={onPress} style={[styles.targetCard, active ? styles.targetCardActive : null]}>
      <View style={[styles.targetIcon, active ? styles.targetIconActive : null]}>
        <Ionicons color={active ? theme.colors.background : theme.colors.textSecondary} name={icon} size={18} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.targetTitle}>{title}</Text>
        <Text numberOfLines={2} style={styles.targetSub}>
          {subtitle}
        </Text>
      </View>
      {loading ? (
        <ActivityIndicator color={theme.colors.primary} size="small" />
      ) : active ? (
        <Ionicons color={theme.colors.primary} name="checkmark" size={18} />
      ) : null}
    </Pressable>
  );
}

function ClientPickerModal({
  visible,
  clients,
  selectedClientId,
  onSelect,
  onClose,
  theme,
}: {
  visible: boolean;
  clients: CohortClient[];
  selectedClientId: string | null;
  onSelect: (client: CohortClient) => void;
  onClose: () => void;
  theme: Theme;
}) {
  const styles = createStyles(theme);
  return (
    <FitFoModal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalSheet}>
          <View style={styles.modalHeader}>
            <Text style={styles.cardTitle}>Pick a client</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons color={theme.colors.textMuted} name="close" size={22} />
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 360 }}>
            {clients.map((c) => {
              const active = c.id === selectedClientId;
              return (
                <Pressable
                  key={c.id}
                  onPress={() => onSelect(c)}
                  style={[styles.clientPickRow, active ? styles.clientPickRowActive : null]}
                >
                  <Text style={styles.programName}>{clientDisplayName(c)}</Text>
                  {active ? <Ionicons color={theme.colors.primary} name="checkmark" size={18} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </FitFoModal>
  );
}

function createStyles(theme: Theme) {
  const { colors } = theme;
  const GAP = 16;
  return StyleSheet.create({
    container: { backgroundColor: colors.background, flex: 1 },
    header: { paddingBottom: 8, paddingHorizontal: 20, paddingTop: 8 },
    headerBack: { alignItems: "center", flexDirection: "row", gap: 2 },
    headerBackText: { color: colors.textPrimary, fontFamily: F.semiBold, fontSize: 17, letterSpacing: -0.2 },
    title: { color: colors.textPrimary, fontFamily: F.display, fontSize: 26, letterSpacing: -0.5 },
    scroll: { gap: 20, paddingHorizontal: 20, paddingTop: 12 },
    startStack: { gap: 20 },
    sectionBlock: { gap: 16 },
    sectionHeader: { gap: 4 },
    panel: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 22,
      borderWidth: StyleSheet.hairlineWidth,
      gap: GAP,
      padding: GAP,
    },
    sectionTitleRow: { alignItems: "center", flexDirection: "row", gap: 8 },
    sectionIcon: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.14)",
      borderRadius: 9,
      height: 26,
      justifyContent: "center",
      width: 26,
    },
    sectionIconMuted: {
      backgroundColor: colors.surfaceMuted,
    },
    countBadge: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 10,
      height: 20,
      justifyContent: "center",
      marginLeft: "auto",
      minWidth: 20,
      paddingHorizontal: 6,
    },
    countBadgeActive: {
      backgroundColor: colors.primary,
    },
    countBadgeText: {
      color: colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
    },
    countBadgeTextActive: {
      color: colors.background,
    },
    sectionTitle: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 16,
    },
    heroTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 22, letterSpacing: -0.35 },
    heroSub: { color: colors.textSecondary, fontFamily: F.regular, fontSize: 14, lineHeight: 20 },
    metaChipRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
    metaChip: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 999,
      flexDirection: "row",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    metaChipText: {
      color: colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 11,
      lineHeight: 14,
    },
    reviewList: {
      borderColor: colors.borderSoft,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      overflow: "hidden",
    },
    reviewRow: {
      alignItems: "center",
      backgroundColor: colors.background,
      flexDirection: "row",
      gap: 12,
      minHeight: 64,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    reviewRowBorder: {
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    reviewAvatar: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.18)",
      borderRadius: 16,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    reviewAvatarText: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    reviewCardCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    reviewName: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    reviewMeta: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
    },
    reviewRegenBtn: {
      alignItems: "center",
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    emptyState: {
      alignItems: "center",
      gap: 8,
      paddingVertical: 18,
    },
    emptyStateText: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
    },
    iconBtn: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 12,
      height: 42,
      justifyContent: "center",
      width: 42,
    },
    libraryList: {
      borderColor: colors.borderSoft,
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      overflow: "hidden",
    },
    libraryGroupTitle: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 15,
      minWidth: 0,
    },
    libraryGroupBody: {
      backgroundColor: colors.background,
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      gap: 8,
      padding: 12,
    },
    countPill: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 10,
      height: 20,
      justifyContent: "center",
      minWidth: 20,
      paddingHorizontal: 6,
    },
    countPillText: {
      color: colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 11,
    },
    clientBlock: {
      gap: 8,
    },
    clientToggleAvatar: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 14,
      height: 28,
      justifyContent: "center",
      width: 28,
    },
    createPanel: {
      flexDirection: "row",
      gap: GAP,
    },
    createTile: {
      alignItems: "center",
      borderRadius: 18,
      flex: 1,
      gap: 8,
      justifyContent: "center",
      minHeight: 96,
      paddingVertical: 16,
    },
    createTilePrimary: {
      backgroundColor: colors.primary,
    },
    createTileSecondary: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderWidth: StyleSheet.hairlineWidth,
    },
    createTileIcon: {
      alignItems: "center",
      backgroundColor: "rgba(0,0,0,0.18)",
      borderRadius: 14,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    createTileIconSecondary: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.14)",
      borderRadius: 14,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    createTileLabel: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    createTileLabelOnPrimary: {
      color: colors.background,
      fontFamily: F.bold,
      fontSize: 14,
    },
    programRowIcon: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 12,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    programRowCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    statusDot: {
      backgroundColor: colors.textMuted,
      borderRadius: 4,
      height: 8,
      width: 8,
    },
    statusDotActive: {
      backgroundColor: colors.primary,
    },
    wizardShell: { flex: 1, position: "relative" },
    wizardScroll: { flex: 1 },
    wizardScrollContent: { gap: 12, paddingHorizontal: 20, paddingTop: 4 },
    wizardIntro: { gap: 4 },
    wizardNavBar: {
      backgroundColor: colors.background,
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      bottom: 0,
      left: 0,
      paddingHorizontal: 20,
      paddingTop: 12,
      position: "absolute",
      right: 0,
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.borderSoft,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    editorPaneTabs: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 12,
      flexDirection: "row",
      gap: 4,
      padding: 4,
    },
    editorPaneTab: {
      alignItems: "center",
      borderRadius: 9,
      flex: 1,
      flexDirection: "row",
      gap: 7,
      justifyContent: "center",
      paddingVertical: 10,
    },
    editorPaneTabActive: { backgroundColor: colors.primary },
    editorPaneTabText: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 14 },
    editorPaneTabTextActive: { color: colors.background },
    cardioEditor: { gap: 12 },
    cardioEditorHeader: { alignItems: "center", flexDirection: "row", gap: 12 },
    addCardioBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 10,
      flexDirection: "row",
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    addCardioBtnText: { color: colors.background, fontFamily: F.bold, fontSize: 13 },
    cardioEmpty: {
      alignItems: "center",
      borderColor: colors.borderSoft,
      borderRadius: 14,
      borderStyle: "dashed",
      borderWidth: 1,
      padding: 24,
    },
    cardioSessionHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
    cardioDayRow: { flexDirection: "row", gap: 6 },
    cardioDayChip: {
      borderColor: colors.borderSoft,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 11,
      paddingVertical: 7,
    },
    cardioDayChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    cardioDayText: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 12 },
    cardioDayTextActive: { color: colors.background },
    cardioFieldRow: { flexDirection: "row", gap: 10 },
    cardioMinutesField: { width: 92 },
    cardTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 15, letterSpacing: -0.2 },
    mutedText: { color: colors.textMuted, fontFamily: F.regular, fontSize: 14, lineHeight: 20 },
    emptyCard: { alignItems: "center", gap: 10 },
    errorBanner: {
      backgroundColor: colors.errorSoft,
      borderColor: colors.error,
      borderRadius: 12,
      borderWidth: 1,
      padding: 12,
    },
    errorText: { color: colors.error, fontFamily: F.medium, fontSize: 14 },
    stepperWrap: {
      alignItems: "center",
      gap: 8,
      marginBottom: 8,
    },
    stepper: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
    },
    stepperItem: { alignItems: "center", flexDirection: "row", gap: 6 },
    stepDot: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 11,
      height: 22,
      justifyContent: "center",
      width: 22,
    },
    stepDotActive: { backgroundColor: colors.primary },
    stepDotDone: { backgroundColor: "rgba(255,111,34,0.18)" },
    stepDotText: { color: colors.textMuted, fontFamily: F.bold, fontSize: 11 },
    stepDotTextActive: { color: colors.background },
    stepLabel: { color: colors.textMuted, fontFamily: F.medium, fontSize: 13 },
    stepLabelActive: { color: colors.textPrimary, fontFamily: F.bold },
    stepLabelDone: { color: colors.textSecondary },
    stepSepLine: {
      backgroundColor: colors.borderSoft,
      height: StyleSheet.hairlineWidth,
      marginHorizontal: 2,
      width: 18,
    },
    editorClientLabel: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 17,
      letterSpacing: -0.2,
    },
    wizard: { gap: 10 },
    progressRow: { flexDirection: "row", gap: 6 },
    progressItem: { flex: 1, gap: 4 },
    progressBar: { backgroundColor: colors.borderSoft, borderRadius: 999, height: 3 },
    progressBarActive: { backgroundColor: colors.primary },
    progressLabel: { color: colors.textMuted, fontFamily: F.bold, fontSize: 9, letterSpacing: 0.5, textTransform: "uppercase" },
    progressLabelActive: { color: colors.textSecondary },
    wizardNav: { alignItems: "center", flexDirection: "row", gap: 10, justifyContent: "space-between" },
    question: { gap: 4 },
    questionTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 16, letterSpacing: -0.2 },
    questionSub: { color: colors.textMuted, fontFamily: F.regular, fontSize: 13, lineHeight: 18 },
    questionBody: { gap: 6, marginTop: 2 },
    choiceGrid: { gap: 8 },
    choiceCard: {
      alignItems: "center",
      backgroundColor: colors.background,
      borderColor: colors.borderSoft,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    choiceCardActive: { backgroundColor: "rgba(255,111,34,0.1)", borderColor: "rgba(255,111,34,0.45)" },
    choiceLabel: { color: colors.textPrimary, fontFamily: F.semiBold, fontSize: 14 },
    choiceHint: { color: colors.textMuted, fontFamily: F.regular, fontSize: 12, lineHeight: 16, marginTop: 1 },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      backgroundColor: colors.background,
      borderColor: colors.borderSoft,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    chipActive: { backgroundColor: "rgba(255,111,34,0.15)", borderColor: "rgba(255,111,34,0.45)" },
    chipText: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 13 },
    chipTextActive: { color: colors.primary },
    stepperPair: { flexDirection: "row", flexWrap: "wrap", gap: 16 },
    numberStepper: { gap: 6 },
    fieldLabel: { color: colors.textSecondary, fontFamily: F.bold, fontSize: 12 },
    numberRow: { alignItems: "center", flexDirection: "row", gap: 10 },
    numberBtn: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 8,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    numberBtnText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 18 },
    numberValue: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 18, minWidth: 28, textAlign: "center" },
    input: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderRadius: 10,
      borderWidth: 1,
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      minHeight: 46,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    inputMultiline: { minHeight: 88, textAlignVertical: "top" },
    inputTall: { minHeight: 110, textAlignVertical: "top" },
    handleRow: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderRadius: 13,
      borderWidth: 1,
      flexDirection: "row",
      marginBottom: 8,
    },
    handlePrefix: { color: colors.textMuted, fontFamily: F.medium, fontSize: 14, paddingLeft: 12 },
    handleInput: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      minHeight: 44,
      paddingHorizontal: 8,
      paddingVertical: 10,
    },
    targetGrid: { gap: 10 },
    targetCard: {
      alignItems: "center",
      backgroundColor: colors.background,
      borderColor: colors.borderSoft,
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      padding: 12,
    },
    targetCardActive: { backgroundColor: "rgba(255,111,34,0.1)", borderColor: "rgba(255,111,34,0.45)" },
    targetIcon: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 20,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    targetIconActive: { backgroundColor: colors.primary },
    targetTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    targetSub: { color: colors.textMuted, fontFamily: F.medium, fontSize: 12, marginTop: 2 },
    primaryBtn: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 14,
      flex: 1,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 16,
    },
    primaryBtnText: { color: colors.background, fontFamily: F.black, fontSize: 15 },
    ghostBtn: {
      alignItems: "center",
      borderColor: colors.borderSoft,
      borderRadius: 13,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 16,
    },
    ghostBtnText: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    btnDisabled: { opacity: 0.5 },
    pressed: { opacity: 0.88 },
    rowActions: { flexDirection: "row", gap: 8 },
    libraryToggle: {
      alignItems: "center",
      backgroundColor: colors.background,
      flexDirection: "row",
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    libraryToggleBorder: {
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    clientToggle: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 12,
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 10,
    },
    clientToggleName: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.semiBold,
      fontSize: 14,
    },
    libraryIcon: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 12,
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    libraryIconCommunity: { backgroundColor: "rgba(255,111,34,0.18)" },
    libraryIconClient: { backgroundColor: colors.surfaceMuted },
    programRow: {
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderRadius: 12,
      flexDirection: "row",
      gap: 10,
      padding: 12,
    },
    programName: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 14 },
    infoBanner: {
      backgroundColor: "rgba(255,111,34,0.1)",
      borderColor: "rgba(255,111,34,0.25)",
      borderRadius: 14,
      borderWidth: 1,
      padding: 12,
    },
    infoBannerText: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 13, lineHeight: 18 },
    reviewBanner: {
      alignItems: "flex-start",
      backgroundColor: "rgba(245,158,11,0.08)",
      borderColor: "rgba(245,158,11,0.38)",
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      padding: 14,
    },
    reviewBannerIcon: { marginTop: 1 },
    reviewBannerText: {
      color: colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
    },
    warnBanner: {
      backgroundColor: "rgba(245,158,11,0.12)",
      borderColor: "rgba(245,158,11,0.35)",
      borderRadius: 14,
      borderWidth: 1,
      gap: 4,
      padding: 12,
    },
    warnText: { color: colors.warning, fontFamily: F.medium, fontSize: 13, lineHeight: 18 },
    draftTitleInput: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 28,
      letterSpacing: -0.5,
      paddingVertical: 4,
    },
    weekTabs: { marginVertical: 4 },
    weekTab: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: 11,
      marginRight: 8,
      maxWidth: 220,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    weekTabActive: { backgroundColor: colors.primary },
    weekTabLocked: {
      backgroundColor: colors.background,
      borderColor: colors.borderSoft,
      borderWidth: 1,
      opacity: 0.85,
    },
    weekTabText: { color: colors.textMuted, fontFamily: F.bold, fontSize: 13 },
    weekTabTextActive: { color: colors.background },
    weekTabTextLocked: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 12 },
    dayTitleInput: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 16,
      marginBottom: 4,
    },
    exerciseBlock: {
      backgroundColor: colors.background,
      borderColor: colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      gap: 10,
      padding: 10,
    },
    exerciseNameInput: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderRadius: 10,
      borderWidth: 1,
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      minHeight: 44,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    exerciseMetaRow: { flexDirection: "row", gap: 10 },
    exerciseMetaField: { flex: 1, gap: 4 },
    exerciseMetaLabel: {
      color: colors.textMuted,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.8,
    },
    exerciseRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8 },
    miniInput: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderRadius: 8,
      borderWidth: 1,
      color: colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 14,
      minHeight: 40,
      paddingHorizontal: 10,
      width: "100%",
    },
    addLink: { marginTop: 4 },
    addLinkText: { color: colors.primary, fontFamily: F.bold, fontSize: 13 },
    reviewDescription: { color: colors.textSecondary, fontFamily: F.medium, fontSize: 14, lineHeight: 20 },
    reviewDay: { gap: 6, marginTop: 8 },
    reviewDayTitle: { color: colors.textPrimary, fontFamily: F.bold, fontSize: 15 },
    reviewExercise: {
      alignItems: "center",
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      justifyContent: "space-between",
      paddingVertical: 8,
    },
    doneWrap: { alignItems: "center", gap: 12, paddingVertical: 32 },
    doneIcon: {
      alignItems: "center",
      backgroundColor: "rgba(255,111,34,0.15)",
      borderColor: "rgba(255,111,34,0.3)",
      borderRadius: 24,
      borderWidth: 1,
      height: 78,
      justifyContent: "center",
      width: 78,
    },
    doneSub: { textAlign: "center" },
    doneBtn: { flex: 0, marginTop: 8, minWidth: 160, paddingHorizontal: 32 },
    modalBackdrop: { backgroundColor: colors.overlay, flex: 1, justifyContent: "flex-end" },
    modalSheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      padding: 18,
    },
    modalHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginBottom: 12 },
    clientPickRow: {
      alignItems: "center",
      borderBottomColor: colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      justifyContent: "space-between",
      paddingVertical: 14,
    },
    clientPickRowActive: { backgroundColor: "rgba(255,111,34,0.08)" },
  });
}
