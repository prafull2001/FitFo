import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  } from "react";
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  KeyboardAvoidingView,
  Linking,
  Modal,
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
  ChatCitation,
  ChatTurn,
  WorkoutContext,
  sendChatMessage,
} from "../lib/chat";
import { F } from "../lib/fonts";
import { buildCoachQuickPrompts } from "../lib/coachQuickPrompts";
import { MarkdownBlock, MarkdownInline, parseMarkdown } from "../lib/markdown";
import { getTheme, radii, type ThemeMode } from "../theme";

export interface CoachChatMessage {
  role: "user" | "assistant";
  content: string;
  /** Populated when the API returns grounding references for this reply. */
  citations?: ChatCitation[];
  /** One-time in-coach invite to submit product feedback via profile → Suggest features. */
  variant?: "feature_feedback" | "set_recommendation" | "set_logged";
  loggedSetLabel?: string;
}

interface CoachSheetProps {
  visible: boolean;
  onClose: () => void;
  workout: WorkoutContext | null;
  messages: CoachChatMessage[];
  setMessages: Dispatch<SetStateAction<CoachChatMessage[]>>;
  themeMode?: ThemeMode;
  /** Used for lifetime coach engagement + one-time feedback prompt gating. */
  userId?: string | null;
  accessToken?: string | null;
  /** Deep link: opens the same mail flow as Profile → Suggest features. */
  onOpenSuggestFeatures?: () => void;
}

function isLikelyTikTokUrl(raw: string): boolean {
  return raw.toLowerCase().includes("tiktok.com");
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

export default function CoachSheet({
  visible,
  onClose,
  workout,
  messages,
  setMessages,
  themeMode = "dark",
  userId = null,
  accessToken = null,
  onOpenSuggestFeatures,
}: CoachSheetProps) {
  const posthog = usePostHog();
  const theme = getTheme(themeMode);
  const insets = useSafeAreaInsets();
  /** Modals often report 0 bottom inset — use a small fallback only then. */
  const composerBottomInset =
    insets.bottom > 0 ? insets.bottom : Platform.OS === "ios" ? 8 : 6;
  const styles = useMemo(
    () => createStyles(theme, composerBottomInset),
    [theme, composerBottomInset],
  );

  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);
  const messagePositionsRef = useRef<Record<number, number>>({});
  const previousMessageCountRef = useRef(messages.length);
  const previousPendingRef = useRef(pending);
  const previousVisibleRef = useRef(visible);
  const workoutRef = useRef(workout);
  useEffect(() => {
    workoutRef.current = workout;
  }, [workout]);

  const quickPrompts = useMemo(
    () => buildCoachQuickPrompts(workout),
    [workout],
  );

  const coachStatusBlink = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!visible) {
      coachStatusBlink.setValue(1);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(coachStatusBlink, {
          toValue: 0.28,
          duration: 600,
          useNativeDriver: true,
        }),
        Animated.timing(coachStatusBlink, {
          toValue: 1,
          duration: 600,
          useNativeDriver: true,
        }),
      ]),
    );

    loop.start();
    return () => {
      loop.stop();
      coachStatusBlink.setValue(1);
    };
  }, [visible, coachStatusBlink]);

  useEffect(() => {
    const wasVisible = previousVisibleRef.current;
    const wasPending = previousPendingRef.current;
    const previousMessageCount = previousMessageCountRef.current;
    const justOpened = visible && !wasVisible;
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
        : justOpened
          ? latestAssistantIndex
          : -1;
    const shouldAnchorAnswer =
      visible &&
      answerAnchorIndex >= 0 &&
      (wasPending || messages.length > previousMessageCount || justOpened);
    const shouldScrollToPending =
      visible &&
      pending &&
      (messages.length > previousMessageCount || !wasPending || justOpened);

    previousVisibleRef.current = visible;
    previousPendingRef.current = pending;
    previousMessageCountRef.current = messages.length;

    if (!visible) return;
    const t = setTimeout(() => {
      if (shouldAnchorAnswer) {
        const y = messagePositionsRef.current[answerAnchorIndex];
        if (typeof y === "number") {
          scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
        }
        return;
      }
      if (shouldScrollToPending) {
        scrollRef.current?.scrollToEnd({ animated: true });
      }
    }, 80);
    return () => clearTimeout(t);
  }, [messages, pending, visible]);

  const send = async (override?: string) => {
    const trimmed = (override ?? input).trim();
    if (!trimmed || pending) return;
    setError(null);

    const newUser: CoachChatMessage = { role: "user", content: trimmed };
    const updated = [...messages, newUser];
    setMessages(updated);
    setInput("");
    setPending(true);
    posthog.capture("coach_message_sent", { message_index: updated.length - 1, has_workout_context: Boolean(workoutRef.current) });

    const history: ChatTurn[] = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    let lifetimeUserMessageCount = 0;
    if (userId) {
      try {
        lifetimeUserMessageCount =
          await incrementCoachLifetimeUserMessageCount(userId);
      } catch {
        lifetimeUserMessageCount = updated.filter((m) => m.role === "user").length;
      }
    }

    try {
      const result = await sendChatMessage({
        message: trimmed,
        history,
        workout: workoutRef.current ?? undefined,
        top_k: 8,
      }, accessToken);
      const assistantReply: CoachChatMessage = {
        role: "assistant",
        content: result.answer,
        citations:
          result.citations.length > 0 ? [...result.citations] : undefined,
      };

      let feedbackTrigger: CoachFeatureFeedbackTrigger | null = null;
      if (userId && onOpenSuggestFeatures) {
        try {
          feedbackTrigger = await shouldInjectCoachFeatureFeedback({
            userId,
            messages: updated,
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

      setMessages([...updated, ...nextMessages]);
    } catch (exc) {
      if (exc instanceof ChatApiError) {
        if (exc.status === 402) {
          setError(exc.message || "Coach access is unavailable right now.");
          return;
        }
        setError(exc.message);
      } else if (exc instanceof Error && exc.message) {
        setError(exc.message);
      } else {
        setError("Coach is unavailable right now. Try again in a bit.");
      }
    } finally {
      setPending(false);
    }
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
    const blocks: MarkdownBlock[] = parseMarkdown(markdown);
    if (blocks.length === 0) {
      return <Text style={styles.assistantText}>{markdown}</Text>;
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

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropTouch} onPress={onClose} />
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.sheetWrap}
        >
          <View style={styles.sheet}>
            <View style={styles.handle} />
            <View style={styles.header}>
              <View style={styles.headerTitleRow}>
                <Animated.View
                  style={[styles.statusDot, { opacity: coachStatusBlink }]}
                />
                <Text style={styles.headerTitle}>Coach</Text>
              </View>
              <Pressable
                onPress={onClose}
                hitSlop={12}
                style={styles.closeButton}
              >
                <Ionicons
                  name="close"
                  size={18}
                  color={theme.colors.textSecondary}
                />
              </Pressable>
            </View>

            <ScrollView
              ref={scrollRef}
              style={styles.messages}
              contentContainerStyle={[
                styles.messagesContent,
                messages.length === 0 && !pending
                  ? styles.messagesContentIntro
                  : null,
              ]}
              keyboardShouldPersistTaps="handled"
            >
              {messages.length === 0 && !pending && (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>Ask anything in this workout.</Text>
                  <Text style={styles.emptySub}>
                    Form cues, weight selection, swaps, programming. Tap a quick
                    prompt below or type your own question.
                  </Text>
                </View>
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
                    <View
                      key={idx}
                      onLayout={(event) => {
                        messagePositionsRef.current[idx] = event.nativeEvent.layout.y;
                      }}
                      style={styles.assistantRow}
                    >
                      <View
                        style={[
                          styles.assistantBubble,
                          styles.featureFeedbackBubble,
                        ]}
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
                      </View>
                    </View>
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
                  );
                }

                return (
                  <View
                    key={idx}
                    onLayout={(event) => {
                      messagePositionsRef.current[idx] = event.nativeEvent.layout.y;
                    }}
                    style={styles.assistantRow}
                  >
                    <View style={styles.assistantBubble}>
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
                );
              })}

              {pending && (
                <View style={styles.assistantRow}>
                  <View style={styles.assistantBubble}>
                    <View style={styles.thinking}>
                      <ActivityIndicator
                        size="small"
                        color={theme.colors.textSecondary}
                      />
                      <Text style={styles.thinkingText}>Thinking…</Text>
                    </View>
                  </View>
                </View>
              )}

              {error && (
                <View style={styles.errorBanner}>
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              )}
            </ScrollView>

            {!pending && quickPrompts.length > 0 ? (
              <View style={styles.quickPromptRow}>
                {quickPrompts.map((prompt) => (
                  <Pressable
                    key={prompt.label}
                    onPress={() => {
                      posthog.capture("coach_quick_prompt_tapped", {
                        label: prompt.label,
                      });
                      void send(prompt.message);
                    }}
                    style={({ pressed }) => [
                      styles.quickPromptChip,
                      pressed ? styles.quickPromptChipPressed : null,
                    ]}
                    disabled={pending}
                  >
                    <Text style={styles.quickPromptText} numberOfLines={2}>
                      {prompt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            <View style={styles.inputRow}>
              <TextInput
                value={input}
                onChangeText={setInput}
                placeholder="Ask the coach…"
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
                disabled={pending || !input.trim()}
                style={[
                  styles.sendButton,
                  (pending || !input.trim()) && styles.sendButtonDisabled,
                ]}
              >
                <Ionicons name="arrow-up" size={20} color="#FFFFFF" />
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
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
    backdrop: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: "flex-end",
    },
    backdropTouch: {
      ...StyleSheet.absoluteFillObject,
    },
    sheetWrap: {
      width: "100%",
    },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      paddingBottom: 0,
      height: Math.round(Dimensions.get("window").height * 0.7),
      maxHeight: "96%",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSoft,
    },
    handle: {
      alignSelf: "center",
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.border,
      marginTop: 8,
      marginBottom: 4,
      opacity: 0.7,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 18,
      paddingTop: 8,
      paddingBottom: 12,
    },
    headerTitleRow: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: colors.success,
    },
    headerTitle: {
      color: colors.textPrimary,
      fontSize: 17,
      fontFamily: F.bold,
      letterSpacing: -0.2,
    },
    closeButton: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceMuted,
    },
    messages: {
      flex: 1,
    },
    messagesContent: {
      flexGrow: 1,
      justifyContent: "flex-end",
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 4,
      gap: 10,
    },
    /** Without chat history we don't consume the full viewport — tighter intro layout. */
    messagesContentIntro: {
      flexGrow: 0,
      justifyContent: "flex-start",
      paddingBottom: 12,
    },
    emptyState: {
      paddingVertical: 6,
      gap: 8,
      width: "100%",
    },
    emptyTitle: {
      color: colors.textPrimary,
      fontSize: 15,
      fontFamily: F.semiBold,
      letterSpacing: -0.1,
    },
    emptySub: {
      color: colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: F.regular,
    },
    quickPromptRow: {
      flexDirection: "row",
      alignItems: "stretch",
      gap: 8,
      paddingHorizontal: 14,
      paddingTop: 6,
      paddingBottom: 14,
    },
    quickPromptChip: {
      flex: 1,
      minHeight: 40,
      paddingHorizontal: 6,
      paddingVertical: 10,
      borderRadius: radii.medium,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : colors.surfaceMuted,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    quickPromptChipPressed: {
      opacity: 0.82,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(255, 111, 34, 0.08)",
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.45)"
          : colors.primary,
    },
    quickPromptText: {
      color: colors.textPrimary,
      fontSize: 11,
      lineHeight: 14,
      fontFamily: F.semiBold,
      textAlign: "center",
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
    assistantRow: {
      alignItems: "flex-start",
      gap: 6,
      width: "100%",
    },
    assistantBubble: {
      backgroundColor: colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: 18,
      borderTopLeftRadius: 6,
      alignSelf: "stretch",
      maxWidth: "100%",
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
    refsHeading: {
      color: colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.14,
      textTransform: "uppercase",
      marginBottom: 8,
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
    inputRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 8,
      paddingHorizontal: 14,
      paddingTop: 4,
      paddingBottom: composerBottomInset,
      flexShrink: 0,
      borderTopColor: colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    input: {
      flex: 1,
      backgroundColor: colors.surfaceMuted,
      borderRadius: 22,
      paddingHorizontal: 14,
      paddingVertical: 11,
      color: colors.textPrimary,
      fontSize: 14,
      maxHeight: 120,
      fontFamily: F.regular,
      borderWidth: 1,
      borderColor: colors.borderSoft,
    },
    sendButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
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
