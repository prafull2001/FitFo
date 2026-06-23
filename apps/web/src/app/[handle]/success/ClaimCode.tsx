"use client";

import { useEffect, useState } from "react";

import { COACHING_API_BASE } from "@/lib/coachingApi";

function formatCode(code: string): string {
  // Display 8-char codes as XXXX-XXXX for readability.
  if (code.length === 8) return `${code.slice(0, 4)}-${code.slice(4)}`;
  return code;
}

export function ClaimCode({ sessionId }: { sessionId: string }) {
  const [code, setCode] = useState<string | null>(null);
  const [linked, setLinked] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    let attempts = 0;

    const poll = async () => {
      attempts += 1;
      try {
        const res = await fetch(
          `${COACHING_API_BASE}/checkout/status?session_id=${encodeURIComponent(sessionId)}`,
          { cache: "no-store" },
        );
        if (res.ok) {
          const data = (await res.json()) as {
            ready: boolean;
            claim_code?: string;
            linked?: boolean;
          };
          if (data.ready && data.linked) {
            // Purchase was auto-attached to an existing FitFo account at
            // checkout — no claim code needed, just open the app.
            if (active) setLinked(true);
            return;
          }
          if (data.ready && data.claim_code) {
            if (active) setCode(data.claim_code);
            return;
          }
        }
      } catch {
        /* keep polling */
      }
      if (attempts >= 15) {
        if (active) setTimedOut(true);
        return;
      }
      setTimeout(poll, 2000);
    };
    void poll();

    return () => {
      active = false;
    };
  }, [sessionId]);

  if (linked) {
    return (
      <div className="mt-6 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-emerald-300">
          You&apos;re all set
        </p>
        <p className="mt-2 text-[17px] font-bold text-text-primary">
          Coaching added to your FitFo account.
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-text-secondary">
          Open the FitFo app and head to <span className="font-semibold">Coaching</span> — your
          coach and program are waiting. No code needed.
        </p>
      </div>
    );
  }

  if (code) {
    return (
      <div className="mt-6 rounded-2xl border border-primary/30 bg-primary/5 p-5">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-text-muted">
          Your access code
        </p>
        <p className="mt-2 select-all font-mono text-[28px] font-bold tracking-[0.2em] text-text-primary">
          {formatCode(code)}
        </p>
        <p className="mt-3 text-[13px] leading-relaxed text-text-secondary">
          Open the Fitfo app, go to <span className="font-semibold">Coaching</span>, and enter
          this code to unlock your program.
        </p>
      </div>
    );
  }

  if (timedOut) {
    return (
      <p className="mt-6 text-[13px] text-text-muted">
        Your access code is being generated and will arrive in your email receipt shortly. You can
        also find it in the Fitfo app under Coaching.
      </p>
    );
  }

  return (
    <p className="mt-6 text-[13px] text-text-muted">Generating your access code…</p>
  );
}
