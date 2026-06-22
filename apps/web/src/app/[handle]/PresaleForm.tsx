"use client";

import { useState } from "react";

import { joinPresale } from "@/lib/coachingApi";

/**
 * Pre-launch interest capture for a coach's storefront. Collects a phone (the
 * key field for the launch-day Twilio blast) + optional name, no payment.
 */
export function PresaleForm({
  handle,
  brandName,
}: {
  handle: string;
  brandName: string;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (phone.trim().length < 7) {
      setError("Enter a valid phone number.");
      return;
    }
    setStatus("loading");
    setError(null);
    try {
      await joinPresale({ handle, name: name.trim() || undefined, phone: phone.trim(), source: "storefront" });
      setStatus("done");
    } catch {
      setError("Something went wrong. Try again.");
      setStatus("idle");
    }
  }

  if (status === "done") {
    return (
      <div className="rounded-2xl border border-primary/30 bg-primary/10 p-6 text-center">
        <p className="text-[15px] font-semibold text-text-primary">You&apos;re on the list 🎉</p>
        <p className="mt-1.5 text-[14px] text-text-secondary">
          We&apos;ll text you the moment {brandName} opens for coaching.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="rounded-2xl border border-border-soft bg-surface p-6">
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
        Coming soon
      </p>
      <h3 className="mt-2 text-[18px] font-semibold text-text-primary">
        Get early access
      </h3>
      <p className="mt-1.5 text-[14px] leading-relaxed text-text-secondary">
        Drop your number and we&apos;ll text you the second {brandName} opens — first
        access, best pricing.
      </p>

      <div className="mt-5 grid gap-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your name (optional)"
          className="w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-[15px] text-text-primary outline-none transition focus:border-primary"
        />
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          inputMode="tel"
          autoComplete="tel"
          placeholder="Phone number"
          className="w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-[15px] text-text-primary outline-none transition focus:border-primary"
        />
      </div>

      {error ? <p className="mt-2 text-[13px] text-red-400">{error}</p> : null}

      <button
        type="submit"
        disabled={status === "loading"}
        className="mt-4 inline-flex h-12 w-full items-center justify-center rounded-full bg-primary px-6 text-[15px] font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
      >
        {status === "loading" ? "Joining…" : "Notify me at launch"}
      </button>
      <p className="mt-3 text-center text-[12px] text-text-muted">
        No payment now. You only pay when coaching goes live.
      </p>
    </form>
  );
}
