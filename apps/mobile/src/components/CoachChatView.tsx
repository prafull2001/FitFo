import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  buildCoachFeatureFeedbackMessage,
  COACH_FEATURE_FEEDBACK_LINK_LABEL,
  incrementCoachLifetimeUserMessageCount,
  markCoachFeatureFeedbackShown,
  shouldInjectCoachFeatureFeedback,
  type CoachFeatureFeedbackTrigger,
} from "../lib/coachFeatureFeedback";
import {
  ChatApiError,
  ChatTurn,
  WorkoutContext,
  sendChatMessage,
} from "../lib/chat";
import { prepareChatContent } from "../lib/chatContent";
import type { ChatCitation, CoachChatMessage } from "../types";
import { F } from "../lib/fonts";
import { buildCoachQuickPromptPool, pickCoachQuickPrompts, type CoachQuickPrompt } from "../lib/coachQuickPrompts";
import { buildCoachSwapSuggestionMessage } from "../lib/coachSwapSuggestion";
import { sanitizeCoachText } from "../lib/coachConversationStorage";
import { MarkdownBlock, MarkdownInline, parseMarkdown } from "../lib/markdown";
import { getTheme, radii, type ThemeMode } from "../theme";

export interface CoachChatViewProps {
  workout: WorkoutContext | null;
  messages: CoachChatMessage[];
  setMessages: Dispatch<SetStateAction<CoachChatMessage[]>>;
  /** True when this view is on screen — controls scroll behavior and blink animation. */
  isActive: boolean;
  themeMode?: ThemeMode;
  userId?: string | null;
  accessToken?: string | null;
  /** Coach display name from the user's locked AI coach selection. */
  coachName?: string | null;
  onOpenSuggestFeatures?: () => void;
  /** Pass when the parent already handles safe-area insets (e.g. inside a Modal where insets report 0). */
  composerBottomInsetOverride?: number;
  /** Open the catalog swap sheet for a coach-suggested replacement. */
  onApplySwap?: (exerciseName: string) => void;
}

/** Open Jacob's corpus clip when available; otherwise the workout source reel. */
function resolveCoachCitationTapUrl(
  workoutSourceUrl: string | null | undefined,
  citationSourceUrl: string | null | undefined,
): string | undefined {
  const w = workoutSourceUrl?.trim();
  const c = citationSourceUrl?.trim();
  const httpW = w?.startsWith("http") ? w : undefined;
  const httpC = c?.startsWith("http") ? c : undefined;
  if (httpC) return httpC;
  if (httpW) return httpW;
  return undefined;
}

function clipReferenceSnippet(snippet: string, maxLen: number): string {
  const s = snippet.replace(/\s+/g, " ").trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1)}…`;
}

const MAX_COACH_REFERENCES_DISPLAY = 2;

function topCoachReferences(citations: readonly ChatCitation[]): ChatCitation[] {
  return [...citations]
    .sort((left, right) => left.index - right.index)
    .slice(0, MAX_COACH_REFERENCES_DISPLAY);
}

function renderFeatureFeedbackBody(
  content: string,
  linkLabel: string,
  onPressLink: () => void,
  styles: ReturnType<typeof createStyles>,
) {
  const parts = content.split(`"${linkLabel},"`);
  if (parts.length !== 2) {
    return <Text style={styles.assistantText}>{content}</Text>;
  }

  return (
    <Text style={styles.assistantText}>
      {parts[0]}"{" "}
      <Text
        accessibilityHint="Opens feature suggestion email"
        accessibilityRole="link"
        onPress={onPressLink}
        style={styles.featureFeedbackLink}
      >
        {linkLabel}
      </Text>
      ,{parts[1]}
    </Text>
  );
}

function CoachAvatar({
  styles,
  size = "md",
}: {
  styles: ReturnType<typeof createStyles>;
  size?: "md" | "sm";
}) {
  return (
    <View style={size === "sm" ? styles.coachAvatarSmall : styles.coachAvatar}>
      <Ionicons name="barbell-outline" size={size === "sm" ? 14 : 16} color="#FFFFFF" />
    </View>
  );
}

function AssistantMessageShell({
  children,
  label,
  styles,
  onLayout,
  bubbleStyle,
}: {
  children: ReactNode;
  label?: string;
  styles: ReturnType<typeof createStyles>;
  onLayout?: (event: { nativeEvent: { layout: { y: number } } }) => void;
  bubbleStyle?: object | object[] | null;
}) {
  return (
    <View style={styles.assistantRow} onLayout={onLayout}>
      <CoachAvatar styles={styles} size="sm" />
      <View style={styles.assistantContent}>
        {label ? <Text style={styles.coachLabel}>{label}</Text> : null}
        <View style={[styles.assistantBubble, bubbleStyle]}>{children}</View>
      </View>
    </View>
  );
}

export default function CoachChatView({
  workout,
  messages,
  setMessages,
  isActive,
  themeMode = "dark",
  userId = null,
  accessToken = null,
  coachName = null,
  onOpenSuggestFeatures,
  composerBottomInsetOverride,
  onApplySwap,
}: CoachChatViewProps) {
  const posthog = usePostHog();
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  const composerBottomInset =
    composerBottomInsetOverride !== undefined
      ? composerBottomInsetOverride
      : insets.bottom > 0
        ? insets.bottom
        : Platform.OS === "ios"
          ? 8
          : 6;
  const styles = useMemo(
    () => createStyles(theme, composerBottomInset),
    [theme, composerBottomInset],
  );
  const assistantLabel = coachName?.trim() || "Coach";

  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [composerDockHeight, setComposerDockHeight] = useState(96);
  const [quickPromptRotation, setQuickPromptRotation] = useState(0);
  const [usedQuickPromptLabels, setUsedQuickPromptLabels] = useState<string[]>([]);
  const scrollRef = useRef<ScrollView | null>(null);
  const messagePositionsRef = useRef<Record<number, number>>({});
  const previousMessageCountRef = useRef(messages.length);
  const previousPendingRef = useRef(pending);
  const previousActiveRef = useRef(false);
  const shouldScrollToEndOnLayoutRef = useRef(false);
  const workoutRef = useRef(workout);
  useEffect(() => {
    workoutRef.current = workout;
  }, [workout]);

  const quickPrompts = useMemo(
    () =>
      pickCoachQuickPrompts(workout, {
        rotation: quickPromptRotation,
        excludeLabels: usedQuickPromptLabels,
      }),
    [workout, quickPromptRotation, usedQuickPromptLabels],
  );

  useEffect(() => {
    setQuickPromptRotation(0);
    setUsedQuickPromptLabels([]);
  }, [
    workout?.current_exercise_index,
    workout?.current_set_number,
    workout?.completed_set_count,
    workout?.current_exercise_name,
  ]);

  const handleQuickPromptPress = (prompt: CoachQuickPrompt) => {
    posthog.capture("coach_quick_prompt_tapped", {
      label: prompt.label,
    });
    setUsedQuickPromptLabels((prev) => [...prev, prompt.label]);
    setQuickPromptRotation((prev) => prev + 1);
    void send(prompt.message);
  };

  const introMessage = useMemo(() => {
    if (!workout) {
      return "Hey. What can I help with today? Form, programming, recovery. Ask anything or tap a starter below.";
    }
    const exercise = workout.current_exercise_name?.trim();
    const title = workout.title?.trim();
    if (exercise) {
      return `Locked in on ${exercise}. Ask me about form, load, or a swap whenever you want.`;
    }
    if (title) {
      return `With you on ${title}. Hit me for form cues, weight calls, or exercise swaps.`;
    }
    return "I'm with you this session. Ask about form, load, or swaps anytime.";
  }, [workout]);

  useEffect(() => {
    const wasActive = previousActiveRef.current;
    const wasPending = previousPendingRef.current;
    const previousMessageCount = previousMessageCountRef.current;
    const justOpened = isActive && !wasActive;
    const firstNewAssistantIndex = messages.findIndex(
      (message, idx) =>
        idx >= previousMessageCount &&
        message.role === "assistant" &&
        message.variant !== "feature_feedback",
    );
    let latestAssistantIndex = -1;
    for (let idx = messages.length - 1; idx >= 0; idx -= 1) {
      const message = messages[idx];
      if (message?.role === "assistant" && message.variant !== "feature_feedback") {
        latestAssistantIndex = idx;
        break;
      }
    }
    const answerAnchorIndex =
      firstNewAssistantIndex >= 0
        ? firstNewAssistantIndex
        : latestAssistantIndex;
    const shouldScrollToLatestOnOpen = justOpened && messages.length > 0;
    const shouldAnchorAnswer =
      isActive &&
      !justOpened &&
      answerAnchorIndex >= 0 &&
      (wasPending || messages.length > previousMessageCount);
    const shouldScrollToPending =
      isActive &&
      pending &&
      (messages.length > previousMessageCount || !wasPending);

    previousActiveRef.current = isActive;
    previousPendingRef.current = pending;
    previousMessageCountRef.current = messages.length;

    if (!isActive) {
      shouldScrollToEndOnLayoutRef.current = false;
      return;
    }

    if (shouldScrollToLatestOnOpen) {
      shouldScrollToEndOnLayoutRef.current = true;
    }

    const scrollToLatest = (animated: boolean) => {
      scrollRef.current?.scrollToEnd({ animated });
    };

    const t = setTimeout(() => {
      if (shouldScrollToLatestOnOpen || shouldScrollToPending) {
        scrollToLatest(!justOpened);
        return;
      }
      if (shouldAnchorAnswer) {
        const y = messagePositionsRef.current[answerAnchorIndex];
        if (typeof y === "number") {
          scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
          return;
        }
        scrollToLatest(true);
      }
    }, 80);

    const retry = shouldScrollToLatestOnOpen
      ? setTimeout(() => scrollToLatest(false), 240)
      : undefined;

    return () => {
      clearTimeout(t);
      if (retry) {
        clearTimeout(retry);
      }
    };
  }, [messages, pending, isActive]);

  const send = async (override?: string) => {
    const trimmed = prepareChatContent(override ?? input);
    if (!trimmed || pending) return;
    setError(null);

    const newUser: CoachChatMessage = { role: "user", content: trimmed };
    const historySnapshot = messages;
    setMessages((prev) => [...prev, newUser]);
    setInput("");
    setPending(true);
    posthog.capture("coach_message_sent", {
      message_index: historySnapshot.length,
      has_workout_context: Boolean(workoutRef.current),
    });

    const history: ChatTurn[] = historySnapshot
      .filter(
        (m) =>
          (m.role === "user" || m.role === "assistant") &&
          m.variant !== "feature_feedback" &&
          Boolean(m.content?.trim()),
      )
      .map((m) => ({
        role: m.role,
        content: m.content.trim(),
      }));

    let lifetimeUserMessageCount = 0;
    try {
      if (userId) {
        try {
          lifetimeUserMessageCount =
            await incrementCoachLifetimeUserMessageCount(userId);
        } catch {
          lifetimeUserMessageCount =
            historySnapshot.filter((m) => m.role === "user").length + 1;
        }
      }

      const result = await sendChatMessage(
        {
          message: trimmed,
          history,
          workout: workoutRef.current ?? undefined,
          top_k: 8,
        },
        accessToken,
      );
      const assistantReply: CoachChatMessage = {
        role: "assistant",
        content: sanitizeCoachText(result.answer),
        citations:
          result.citations.length > 0 ? [...result.citations] : undefined,
      };
      const swapSuggestion = buildCoachSwapSuggestionMessage({
        userMessage: trimmed,
        assistantAnswer: assistantReply.content,
        fromExerciseName: workoutRef.current?.current_exercise_name,
      });
      if (swapSuggestion && onApplySwap) {
        assistantReply.variant = "swap_suggestion";
        assistantReply.swapExerciseName = swapSuggestion.swapExerciseName;
        assistantReply.swapFromExerciseName =
          workoutRef.current?.current_exercise_name ?? undefined;
      }

      let feedbackTrigger: CoachFeatureFeedbackTrigger | null = null;
      if (userId && onOpenSuggestFeatures) {
        try {
          feedbackTrigger = await shouldInjectCoachFeatureFeedback({
            userId,
            messages: [...historySnapshot, newUser],
            userMessage: trimmed,
            lifetimeUserMessageCount,
          });
        } catch {
          feedbackTrigger = null;
        }
      }

      const nextMessages: CoachChatMessage[] = [assistantReply];
      if (feedbackTrigger) {
        await markCoachFeatureFeedbackShown(userId!);
        nextMessages.push(
          buildCoachFeatureFeedbackMessage() as CoachChatMessage,
        );
        posthog.capture("coach_feature_feedback_shown", {
          trigger: feedbackTrigger,
          lifetime_user_messages: lifetimeUserMessageCount,
        });
      }

      // Append onto latest state so in-flight set-recs aren't wiped.
      // Re-include the user turn if a parent setter raced and dropped it.
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        const hasUserTurn =
          last?.role === "user" && last.content.trim() === trimmed;
        return hasUserTurn
          ? [...prev, ...nextMessages]
          : [...prev, newUser, ...nextMessages];
      });
    } catch (exc) {
      const rawMessage =
        exc instanceof Error && typeof exc.message === "string"
          ? exc.message.trim()
          : "";
      const safeMessage =
        rawMessage && rawMessage !== "[object Object]"
          ? rawMessage
          : "Coach is unavailable right now. Try again in a bit.";
      if (exc instanceof ChatApiError) {
        if (exc.status === 402 || exc.status === 403) {
          setError(
            safeMessage ||
              "FitFo Pro is required for AI Coach. Upgrade to keep chatting.",
          );
          return;
        }
        if (exc.status === 504) {
          setError(safeMessage || "Coach is taking too long. Try again.");
          return;
        }
        setError(safeMessage);
      } else {
        setError(safeMessage);
      }
    } finally {
      setPending(false);
    }
  };

  const handleApplySwapSuggestion = (messageIndex: number, exerciseName: string) => {
    if (!onApplySwap) return;
    onApplySwap(exerciseName);
    posthog.capture("coach_swap_suggestion_opened", {
      exercise_name: exerciseName,
      from_exercise_name: workoutRef.current?.current_exercise_name ?? null,
      message_index: messageIndex,
    });
  };

  const citationLookup = (
    citations: ChatCitation[] | undefined,
    index: number,
  ): ChatCitation | undefined => citations?.find((c) => c.index === index);

  const renderInline = (
    inlines: MarkdownInline[],
    keyPrefix: string,
    citations: ChatCitation[] | undefined,
  ) =>
    inlines.map((inline, idx) => {
      const key = `${keyPrefix}-${idx}`;
      if (inline.kind === "bold") {
        return (
          <Text key={key} style={styles.bold}>
            {inline.value}
          </Text>
        );
      }
      if (inline.kind === "citation") {
        const cite = citationLookup(citations, inline.index);
        if (!cite) {
          return null;
        }
        const url = resolveCoachCitationTapUrl(
          workoutRef.current?.source_url,
          cite?.source_url,
        );
        const label = `[${inline.index}]`;
        const openCitation = () => {
          if (!url) return;
          posthog.capture("coach_reference_open", {
            citation_index: inline.index,
            source: "inline",
          });
          void Linking.openURL(url);
        };
        return (
          <Text
            key={key}
            accessibilityHint={url ? "Opens Jacob coaching video" : undefined}
            accessibilityLabel={`Reference ${inline.index}${url ? ", opens video" : ""}`}
            accessibilityRole={url ? "link" : "text"}
            onPress={url ? openCitation : undefined}
            suppressHighlighting={false}
            style={[
              styles.assistantText,
              url ? styles.citationBadge : styles.citationMutedInline,
            ]}
          >
            {label}
          </Text>
        );
      }
      return <Text key={key}>{inline.value}</Text>;
    });

  const renderMarkdown = (
    markdown: string,
    prefix: string,
    citations?: ChatCitation[],
  ) => {
    const cleaned = sanitizeCoachText(markdown);
    const blocks: MarkdownBlock[] = parseMarkdown(cleaned);
    if (blocks.length === 0) {
      return <Text style={styles.assistantText}>{cleaned}</Text>;
    }
    return (
      <View>
        {blocks.map((block, idx) => {
          if (block.kind === "bullet_list") {
            return (
              <View key={`${prefix}-${idx}`} style={styles.bulletList}>
                {block.items.map((item, itemIdx) => (
                  <View key={`${prefix}-${idx}-${itemIdx}`} style={styles.bulletRow}>
                    <Text style={styles.bulletDot}>•</Text>
                    <Text style={[styles.assistantText, styles.bulletText]}>
                      {renderInline(item, `${prefix}-${idx}-${itemIdx}`, citations)}
                    </Text>
                  </View>
                ))}
              </View>
            );
          }
          return (
            <Text
              key={`${prefix}-${idx}`}
              style={[styles.assistantText, idx > 0 ? styles.paragraphGap : null]}
            >
              {renderInline(block.inlines, `${prefix}-${idx}`, citations)}
            </Text>
          );
        })}
      </View>
    );
  };

  const showIntroLayout = messages.length === 0 && !pending;

  return (
    <View style={styles.root}>
      <ScrollView
        ref={scrollRef}
        style={styles.messages}
        contentContainerStyle={[
          styles.messagesContent,
          showIntroLayout ? styles.messagesContentIntro : null,
          { paddingBottom: composerDockHeight + 8 },
        ]}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (!shouldScrollToEndOnLayoutRef.current) {
            return;
          }
          scrollRef.current?.scrollToEnd({ animated: false });
          shouldScrollToEndOnLayoutRef.current = false;
        }}
      >
        {messages.length === 0 && !pending && (
          <AssistantMessageShell styles={styles} label={assistantLabel}>
            <Text style={styles.assistantText}>{introMessage}</Text>
          </AssistantMessageShell>
        )}

        {messages.map((message, idx) => {
          if (message.role === "user") {
            if (message.variant === "set_logged") {
              return (
                <View
                  key={idx}
                  onLayout={(event) => {
                    messagePositionsRef.current[idx] = event.nativeEvent.layout.y;
                  }}
                  style={styles.setLoggedRow}
                >
                  <Text style={styles.setLoggedText}>{message.content}</Text>
                </View>
              );
            }
            return (
              <View key={idx} style={styles.userRow}>
                <View style={styles.userBubble}>
                  <Text style={styles.userText}>{message.content}</Text>
                </View>
              </View>
            );
          }
          const displayedAssistantCitations =
            message.citations && message.citations.length > 0
              ? topCoachReferences(message.citations)
              : [];
          if (message.variant === "feature_feedback") {
            return (
              <AssistantMessageShell
                key={idx}
                styles={styles}
                label={assistantLabel}
                bubbleStyle={styles.featureFeedbackBubble}
                onLayout={(event) => {
                  messagePositionsRef.current[idx] = event.nativeEvent.layout.y;
                }}
              >
                {onOpenSuggestFeatures
                  ? renderFeatureFeedbackBody(
                      message.content,
                      COACH_FEATURE_FEEDBACK_LINK_LABEL,
                      () => {
                        posthog.capture("coach_feature_feedback_tapped");
                        onOpenSuggestFeatures();
                      },
                      styles,
                    )
                  : (
                    <Text style={styles.assistantText}>
                      {message.content}
                    </Text>
                  )}
              </AssistantMessageShell>
            );
          }

          if (message.variant === "set_recommendation") {
            return (
              <View
                key={idx}
                onLayout={(event) => {
                  messagePositionsRef.current[idx] = event.nativeEvent.layout.y;
                }}
                style={styles.assistantRow}
              >
                <CoachAvatar styles={styles} size="sm" />
                <View style={styles.assistantContent}>
                  <Text style={styles.setRecommendationLabel}>Next set</Text>
                  <View style={[styles.assistantBubble, styles.setRecommendationBubble]}>
                    {renderMarkdown(
                      message.content,
                      `m${idx}`,
                      displayedAssistantCitations,
                    )}
                    {displayedAssistantCitations.length > 0 ? (
                      <CoachReferences
                        citations={displayedAssistantCitations}
                        onOpenReference={(citationIndex, tapUrl) => {
                          posthog.capture("coach_reference_open", {
                            citation_index: citationIndex,
                            source: "list",
                          });
                          void Linking.openURL(tapUrl);
                        }}
                        sourceUrl={workoutRef.current?.source_url}
                        styles={styles}
                        theme={theme}
                      />
                    ) : null}
                  </View>
                </View>
              </View>
            );
          }

          if (
            message.variant === "swap_suggestion" &&
            message.swapExerciseName &&
            onApplySwap
          ) {
            const swapApplied = Boolean(message.swapApplied);
            return (
              <AssistantMessageShell
                key={idx}
                styles={styles}
                label={assistantLabel}
                bubbleStyle={styles.swapSuggestionBubble}
                onLayout={(event) => {
                  messagePositionsRef.current[idx] = event.nativeEvent.layout.y;
                }}
              >
                {renderMarkdown(
                  message.content,
                  `m${idx}`,
                  displayedAssistantCitations,
                )}
                {displayedAssistantCitations.length > 0 ? (
                  <CoachReferences
                    citations={displayedAssistantCitations}
                    onOpenReference={(citationIndex, tapUrl) => {
                      posthog.capture("coach_reference_open", {
                        citation_index: citationIndex,
                        source: "list",
                      });
                      void Linking.openURL(tapUrl);
                    }}
                    sourceUrl={workoutRef.current?.source_url}
                    styles={styles}
                    theme={theme}
                  />
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: swapApplied }}
                  disabled={swapApplied}
                  onPress={() => {
                    if (swapApplied) return;
                    handleApplySwapSuggestion(idx, message.swapExerciseName!);
                  }}
                  style={({ pressed }) => [
                    styles.swapActionButton,
                    swapApplied && styles.swapActionButtonApplied,
                    pressed && !swapApplied && styles.swapActionButtonPressed,
                  ]}
                >
                  <Ionicons
                    color={swapApplied ? theme.colors.textSecondary : "#FFFFFF"}
                    name={swapApplied ? "checkmark-circle" : "swap-horizontal"}
                    size={16}
                  />
                  <Text
                    style={[
                      styles.swapActionButtonText,
                      swapApplied && styles.swapActionButtonTextApplied,
                    ]}
                    translate={false}
                  >
                    {swapApplied
                      ? `Substituted · ${message.swapExerciseName}`
                      : `Pick substitute · ${message.swapExerciseName}`}
                  </Text>
                </Pressable>
              </AssistantMessageShell>
            );
          }

          return (
            <AssistantMessageShell
              key={idx}
              styles={styles}
              label={assistantLabel}
              onLayout={(event) => {
                messagePositionsRef.current[idx] = event.nativeEvent.layout.y;
              }}
            >
              {renderMarkdown(
                message.content,
                `m${idx}`,
                displayedAssistantCitations,
              )}
              {displayedAssistantCitations.length > 0 ? (
                <CoachReferences
                  citations={displayedAssistantCitations}
                  onOpenReference={(citationIndex, tapUrl) => {
                    posthog.capture("coach_reference_open", {
                      citation_index: citationIndex,
                      source: "list",
                    });
                    void Linking.openURL(tapUrl);
                  }}
                  sourceUrl={workoutRef.current?.source_url}
                  styles={styles}
                  theme={theme}
                />
              ) : null}
            </AssistantMessageShell>
          );
        })}

        {pending && (
          <AssistantMessageShell styles={styles} label={assistantLabel}>
            <View style={styles.thinking}>
              <ActivityIndicator
                size="small"
                color={theme.colors.textSecondary}
              />
              <Text style={styles.thinkingText}>One sec…</Text>
            </View>
          </AssistantMessageShell>
        )}

        {error && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}
      </ScrollView>

      <View
        style={styles.composerDock}
        onLayout={(event) => {
          const nextHeight = Math.ceil(event.nativeEvent.layout.height);
          if (nextHeight > 0 && nextHeight !== composerDockHeight) {
            setComposerDockHeight(nextHeight);
          }
        }}
      >
        {quickPrompts.length > 0 ? (
          <View style={styles.quickPromptRow}>
            {quickPrompts.map((prompt) => (
              <Pressable
                key={`${prompt.label}-${quickPromptRotation}`}
                onPress={() => handleQuickPromptPress(prompt)}
                style={({ pressed }) => [
                  styles.quickPromptChip,
                  pressed ? styles.quickPromptChipPressed : null,
                  pending ? styles.quickPromptChipDisabled : null,
                ]}
                disabled={pending}
              >
                <Text style={styles.quickPromptText} numberOfLines={1}>
                  {prompt.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <View style={styles.composer}>
          <View style={styles.inputRow}>
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder="Message…"
              placeholderTextColor={theme.colors.textMuted}
              style={styles.input}
              editable={!pending}
              multiline
              onSubmitEditing={() => send()}
              returnKeyType="send"
              blurOnSubmit
            />
            <Pressable
              onPress={() => send()}
              disabled={pending || !prepareChatContent(input)}
              style={[
                styles.sendButton,
                (pending || !prepareChatContent(input)) && styles.sendButtonDisabled,
              ]}
            >
              <Ionicons name="arrow-up" size={18} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

function CoachReferences({
  citations,
  onOpenReference,
  sourceUrl,
  styles,
  theme,
}: {
  citations: ChatCitation[];
  onOpenReference: (citationIndex: number, tapUrl: string) => void;
  sourceUrl: string | null | undefined;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const [expanded, setExpanded] = useState(false);
  const countLabel = citations.length === 1 ? "1 ref" : `${citations.length} refs`;

  return (
    <>
      <View style={styles.refsDivider} />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => [
          styles.refsToggle,
          pressed ? styles.refsTogglePressed : null,
        ]}
      >
        <View style={styles.refsToggleLeft}>
          <Ionicons
            color={theme.colors.textSecondary}
            name={expanded ? "chevron-up" : "chevron-down"}
            size={16}
          />
          <Text style={styles.refsToggleText}>
            {expanded ? "Hide references" : "Show references"}
          </Text>
        </View>
        <Text style={styles.refsToggleCount}>{countLabel}</Text>
      </Pressable>
      {expanded ? (
        <View style={styles.refsList}>
          {citations.map((cite) => {
            const tapUrl = resolveCoachCitationTapUrl(sourceUrl, cite.source_url);
            const preview = clipReferenceSnippet(cite.snippet ?? "", 200);
            return (
              <Pressable
                key={`ref-${cite.index}`}
                accessibilityLabel={`Reference ${cite.index}. Open source`}
                accessibilityRole={tapUrl ? "link" : "button"}
                disabled={!tapUrl}
                hitSlop={10}
                onPress={tapUrl ? () => onOpenReference(cite.index, tapUrl) : undefined}
                style={[
                  styles.refRow,
                  !tapUrl && styles.refRowDisabled,
                ]}
              >
                <View style={styles.refIndexBadge}>
                  <Text style={styles.refIndexBadgeText}>
                    {cite.index}
                  </Text>
                </View>
                <View style={styles.refMiddle}>
                  <Text style={styles.refSnippetText} numberOfLines={4}>
                    {preview || cite.source_url || "Creator coaching tip"}
                  </Text>
                  {tapUrl ? (
                    <View style={styles.refOpenRow}>
                      <Ionicons
                        color={theme.colors.primary}
                        name="open-outline"
                        size={14}
                      />
                      <Text style={styles.refOpenLink}>Open reel</Text>
                    </View>
                  ) : (
                    <Text style={styles.refNoLinkText}>No link for this cite</Text>
                  )}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>, composerBottomInset: number) {
  const { colors } = theme;
  return StyleSheet.create({
    root: {
      flex: 1,
      minHeight: 0,
      position: "relative",
    },
    coachAvatar: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    coachAvatarSmall: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 2,
    },
    coachLabel: {
      color: colors.textMuted,
      fontSize: 11,
      fontFamily: F.semiBold,
      letterSpacing: 0.1,
      marginLeft: 2,
    },
    messages: {
      flex: 1,
      minHeight: 0,
    },
    messagesContent: {
      flexGrow: 1,
      justifyContent: "flex-end",
      paddingHorizontal: 16,
      paddingTop: 12,
      gap: 14,
    },
    /** Pin the intro bubble just above the composer dock instead of the sheet top. */
    messagesContentIntro: {
      flexGrow: 1,
      justifyContent: "flex-end",
    },
    quickPromptRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 4,
    },
    quickPromptChip: {
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderSoft,
      backgroundColor: "transparent",
    },
    quickPromptChipPressed: {
      opacity: 0.75,
      borderColor: colors.primary,
    },
    quickPromptChipDisabled: {
      opacity: 0.45,
    },
    quickPromptText: {
      color: colors.textSecondary,
      fontSize: 13,
      lineHeight: 16,
      fontFamily: F.medium,
    },
    userRow: {
      alignItems: "flex-end",
    },
    userBubble: {
      backgroundColor: colors.primary,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 18,
      borderTopRightRadius: 6,
      maxWidth: "85%",
    },
    userText: {
      color: "#FFFFFF",
      fontSize: 14,
      lineHeight: 20,
      fontFamily: F.medium,
    },
    setLoggedRow: {
      alignItems: "center",
      paddingVertical: 2,
    },
    setLoggedText: {
      color: colors.textMuted,
      fontSize: 12,
      fontFamily: F.medium,
      letterSpacing: 0.1,
    },
    setRecommendationLabel: {
      color: colors.primary,
      fontSize: 11,
      fontFamily: F.bold,
      letterSpacing: 0.12,
      textTransform: "uppercase",
      marginLeft: 2,
    },
    setRecommendationBubble: {
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.35)"
          : "rgba(255, 111, 34, 0.25)",
    },
    swapSuggestionBubble: {
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.28)"
          : "rgba(255, 111, 34, 0.2)",
    },
    swapActionButton: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor: colors.primary,
      borderRadius: radii.medium,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      marginTop: 12,
      minHeight: 40,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    swapActionButtonApplied: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : colors.surfaceMuted,
      borderColor: colors.borderSoft,
      borderWidth: StyleSheet.hairlineWidth,
    },
    swapActionButtonPressed: {
      opacity: 0.88,
    },
    swapActionButtonText: {
      color: "#FFFFFF",
      fontFamily: F.bold,
      fontSize: 13,
    },
    swapActionButtonTextApplied: {
      color: colors.textSecondary,
      fontFamily: F.medium,
    },
    assistantRow: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 10,
      width: "100%",
    },
    assistantContent: {
      flex: 1,
      gap: 4,
      minWidth: 0,
    },
    assistantBubble: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.05)"
          : colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: 18,
      borderTopLeftRadius: 6,
      alignSelf: "stretch",
      maxWidth: "100%",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderSoft,
    },
    assistantText: {
      color: colors.textPrimary,
      fontSize: 14,
      lineHeight: 21,
      fontFamily: F.regular,
    },
    featureFeedbackBubble: {
      borderWidth: 1,
      borderColor: colors.primary,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.12)"
          : "rgba(255, 111, 34, 0.08)",
    },
    featureFeedbackLink: {
      color: colors.primary,
      fontFamily: F.bold,
      textDecorationLine: "underline",
    },
    paragraphGap: {
      marginTop: 8,
    },
    bulletList: {
      gap: 4,
      marginTop: 4,
    },
    bulletRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    bulletDot: {
      color: colors.textSecondary,
      fontSize: 14,
      lineHeight: 21,
      fontFamily: F.regular,
    },
    bulletText: {
      flex: 1,
    },
    bold: {
      color: colors.textPrimary,
      fontFamily: F.bold,
    },
    citationBadge: {
      color: colors.primaryBright,
      fontFamily: F.bold,
      textDecorationLine: "underline",
    },
    citationMutedInline: {
      color: colors.textMuted,
      fontFamily: F.medium,
    },
    refsDivider: {
      marginTop: 12,
      marginBottom: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSoft,
    },
    refsToggle: {
      alignItems: "center",
      backgroundColor: colors.background,
      borderColor: colors.borderSoft,
      borderRadius: radii.medium,
      borderWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 42,
      paddingHorizontal: 10,
      paddingVertical: 9,
    },
    refsTogglePressed: {
      opacity: 0.82,
    },
    refsToggleLeft: {
      alignItems: "center",
      flex: 1,
      flexDirection: "row",
      gap: 7,
      minWidth: 0,
    },
    refsToggleText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 12,
    },
    refsToggleCount: {
      color: colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 11,
      marginLeft: 10,
    },
    refsList: {
      marginTop: 8,
    },
    refRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      paddingVertical: 8,
      borderRadius: radii.medium,
      backgroundColor: colors.background,
      paddingHorizontal: 10,
      marginBottom: 6,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderSoft,
    },
    refRowDisabled: {
      opacity: 0.92,
    },
    refIndexBadge: {
      minWidth: 28,
      height: 28,
      borderRadius: 8,
      backgroundColor: colors.surfaceStrong,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderSoft,
    },
    refIndexBadgeText: {
      color: colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 12,
    },
    refMiddle: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    refSnippetText: {
      color: colors.textSecondary,
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 17,
    },
    refOpenRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      alignSelf: "flex-start",
    },
    refOpenLink: {
      color: colors.primary,
      fontFamily: F.bold,
      fontSize: 12,
    },
    refNoLinkText: {
      color: colors.textMuted,
      fontFamily: F.medium,
      fontSize: 11,
    },
    thinking: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    thinkingText: {
      color: colors.textSecondary,
      fontSize: 13,
      fontFamily: F.medium,
    },
    errorBanner: {
      backgroundColor: colors.errorSoft,
      borderColor: colors.error,
      borderWidth: 1,
      borderRadius: radii.small,
      padding: 10,
    },
    errorText: {
      color: colors.error,
      fontSize: 12,
      fontFamily: F.medium,
    },
    composerDock: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      backgroundColor: colors.surface,
    },
    composer: {
      paddingTop: 0,
    },
    inputRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: Math.max(composerBottomInset, 6),
      flexShrink: 0,
    },
    input: {
      flex: 1,
      backgroundColor: "transparent",
      borderRadius: 20,
      paddingHorizontal: 4,
      paddingTop: Platform.OS === "ios" ? 8 : 6,
      paddingBottom: Platform.OS === "ios" ? 8 : 6,
      color: colors.textPrimary,
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 20,
      maxHeight: 100,
      minHeight: 36,
    },
    sendButton: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    sendButtonDisabled: {
      backgroundColor: colors.border,
      opacity: 0.6,
    },
  });
}
