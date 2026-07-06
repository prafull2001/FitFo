"use client";

import { useMemo, useState } from "react";

import {
  PRESALE_AUDIENCE_QUIZ,
  type PresaleAudienceQuizAnswers,
  type PresaleQuizQuestionId,
} from "@/lib/presaleAudienceQuiz";

type PresaleAudienceQuizProps = {
  variant?: "dark" | "light";
  onComplete: (answers: Record<PresaleQuizQuestionId, string>) => void;
};

export function PresaleAudienceQuiz({
  variant = "dark",
  onComplete,
}: PresaleAudienceQuizProps) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<PresaleAudienceQuizAnswers>({});

  const question = PRESALE_AUDIENCE_QUIZ[step];
  const progress = ((step + 1) / PRESALE_AUDIENCE_QUIZ.length) * 100;

  const styles = useMemo(() => {
    if (variant === "light") {
      return {
        eyebrow: "text-primary",
        prompt: "text-text-primary",
        hint: "text-text-secondary",
        barTrack: "bg-surface-muted",
        barFill: "bg-primary",
        option:
          "rounded-xl border border-border-soft bg-surface-muted px-4 py-3.5 text-left text-[15px] font-medium text-text-primary transition hover:border-primary/40 hover:bg-white/[0.06] active:scale-[0.99]",
      };
    }
    return {
      eyebrow: "text-[#ff8a4c]",
      prompt: "text-[#f5f5f4]",
      hint: "text-[#a1a1aa]",
      barTrack: "bg-white/10",
      barFill: "bg-primary",
      option:
        "rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3.5 text-left text-[15px] font-medium text-[#f5f5f4] transition hover:border-primary/50 hover:bg-white/[0.07] active:scale-[0.99]",
    };
  }, [variant]);

  function pick(value: string) {
    const next = { ...answers, [question.id]: value };
    setAnswers(next);
    if (step >= PRESALE_AUDIENCE_QUIZ.length - 1) {
      onComplete(next as Record<PresaleQuizQuestionId, string>);
      return;
    }
    setStep(step + 1);
  }

  return (
    <div className="text-left">
      <p className={`text-[11px] font-bold uppercase tracking-[0.16em] ${styles.eyebrow}`}>
        Quick quiz · {step + 1} of {PRESALE_AUDIENCE_QUIZ.length}
      </p>
      <div className={`mt-3 h-1 overflow-hidden rounded-full ${styles.barTrack}`}>
        <div
          className={`h-full rounded-full transition-all duration-300 ${styles.barFill}`}
          style={{ width: `${progress}%` }}
        />
      </div>
      <h3
        className={`mt-5 text-[clamp(20px,4.5vw,24px)] font-bold leading-tight tracking-[-0.02em] ${styles.prompt}`}
        style={{ fontFamily: "var(--font-clash), var(--font-sans), sans-serif" }}
      >
        {question.prompt}
      </h3>
      <p className={`mt-2 text-sm ${styles.hint}`}>Tap one — takes about 15 seconds.</p>
      <div className="mt-5 grid gap-2.5">
        {question.options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => pick(option.value)}
            className={styles.option}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
