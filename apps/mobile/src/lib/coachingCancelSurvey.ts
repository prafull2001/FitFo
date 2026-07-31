/**
 * Coaching cancellation exit survey (must match apps/api coaching_cancel_survey).
 * Server still enforces mins + AI quality; this is client-side gating only.
 */

export type ChoiceOption = { id: string; label: string };

export const PRIMARY_REASON_OPTIONS: ChoiceOption[] = [
  { id: "too_expensive", label: "Too expensive" },
  { id: "not_enough_support", label: "Not enough support" },
  { id: "program_not_working", label: "Program wasn't working" },
  { id: "coach_slow_to_reply", label: "Coach was slow to reply" },
  { id: "app_confusing", label: "App was confusing" },
  { id: "bugs_or_issues", label: "Bugs or issues" },
  { id: "not_seeing_results", label: "Not seeing results" },
  { id: "life_got_busy", label: "Life got busy" },
  { id: "found_alternative", label: "Found an alternative" },
  { id: "just_testing", label: "Just testing" },
  { id: "other", label: "Other" },
];

export const TENURE_OPTIONS: ChoiceOption[] = [
  { id: "under_1_week", label: "Under 1 week" },
  { id: "1_to_4_weeks", label: "1-4 weeks" },
  { id: "1_to_3_months", label: "1-3 months" },
  { id: "3_plus_months", label: "3+ months" },
];

export const CHECKIN_OPTIONS: ChoiceOption[] = [
  { id: "never", label: "Never" },
  { id: "rarely", label: "Rarely" },
  { id: "sometimes", label: "Sometimes" },
  { id: "most_weeks", label: "Most weeks" },
  { id: "every_week", label: "Every week" },
];

export const RESPONSIVENESS_OPTIONS: ChoiceOption[] = [
  { id: "very_slow", label: "Very slow" },
  { id: "slow", label: "Slow" },
  { id: "okay", label: "Okay" },
  { id: "fast", label: "Fast" },
  { id: "excellent", label: "Excellent" },
];

export const VALUE_OPTIONS: ChoiceOption[] = [
  { id: "poor", label: "Poor" },
  { id: "fair", label: "Fair" },
  { id: "good", label: "Good" },
  { id: "great", label: "Great" },
  { id: "excellent", label: "Excellent" },
];

export const RETURN_OPTIONS: ChoiceOption[] = [
  { id: "never", label: "Never" },
  { id: "maybe_later", label: "Maybe later" },
  { id: "if_cheaper", label: "If it were cheaper" },
  { id: "if_better_support", label: "If support improved" },
  { id: "yes_likely", label: "Yes, likely" },
];

export const RETENTION_LEVER_OPTIONS: ChoiceOption[] = [
  { id: "lower_price", label: "Lower price" },
  { id: "pause_billing", label: "Pause billing" },
  { id: "more_checkins", label: "More check-ins" },
  { id: "faster_replies", label: "Faster replies" },
  { id: "better_program", label: "Better program" },
  { id: "nutrition_help", label: "Nutrition help" },
  { id: "live_calls", label: "Live calls" },
  { id: "form_checks", label: "Form checks" },
  { id: "accountability", label: "More accountability" },
  { id: "community", label: "Stronger community" },
  { id: "nothing_would_keep_me", label: "Nothing would keep me" },
];

export const TALKED_TO_COACH_OPTIONS: ChoiceOption[] = [
  { id: "yes_they_helped", label: "Yes, and they helped" },
  { id: "yes_no_change", label: "Yes, but nothing changed" },
  { id: "no_didnt_want_to", label: "No, I didn't want to" },
  { id: "no_couldnt_reach", label: "No, I couldn't reach them" },
  { id: "no_didnt_know_how", label: "No, I didn't know how" },
];

export type TextFieldId =
  | "primary_reason_detail"
  | "retention_needs"
  | "what_we_could_do_differently"
  | "least_valuable"
  | "most_frustrating"
  | "coach_feedback"
  | "product_feedback"
  | "anything_else";

export const TEXT_FIELDS: {
  id: TextFieldId;
  minChars: number;
  minWords: number;
  prompt: string;
}[] = [
  {
    id: "primary_reason_detail",
    minChars: 100,
    minWords: 14,
    prompt:
      "In your own words, why are you cancelling coaching? Be specific about what happened and when.",
  },
  {
    id: "retention_needs",
    minChars: 100,
    minWords: 14,
    prompt:
      "What would FitFo or your coach need to change for you to stay? Include price, support, programming, communication, or anything else.",
  },
  {
    id: "what_we_could_do_differently",
    minChars: 100,
    minWords: 14,
    prompt:
      "Looking back, what could we have done differently so you would not be cancelling today?",
  },
  {
    id: "least_valuable",
    minChars: 80,
    minWords: 12,
    prompt: "What part of coaching felt least valuable to you, and why?",
  },
  {
    id: "most_frustrating",
    minChars: 80,
    minWords: 12,
    prompt:
      "Describe the most frustrating moment during coaching, with as much detail as you can.",
  },
  {
    id: "coach_feedback",
    minChars: 80,
    minWords: 12,
    prompt:
      "What feedback would you give your coach directly about how they coached you?",
  },
  {
    id: "product_feedback",
    minChars: 100,
    minWords: 14,
    prompt:
      "What should the FitFo product team fix or improve based on your experience?",
  },
  {
    id: "anything_else",
    minChars: 80,
    minWords: 12,
    prompt: "Anything else we should know before we process your cancellation?",
  },
];

export const MIN_PRIMARY_REASONS = 1;
export const MIN_RETENTION_LEVERS = 2;
