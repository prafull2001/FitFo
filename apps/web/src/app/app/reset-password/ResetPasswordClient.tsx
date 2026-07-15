"use client";

import { FormEvent, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { APP_STORE_URL, PLAY_STORE_URL, SITE_LOGO_SRC, SITE_URL } from "@/lib/siteUrls";

type Mode = "request" | "reset" | "done";

function appDeepLink(token: string): string {
  const encoded = encodeURIComponent(token);
  return `fitfo://reset-password?token=${encoded}`;
}

export default function ResetPasswordClient() {
  const searchParams = useSearchParams();
  const tokenFromUrl = (searchParams.get("token") || "").trim();

  const initialMode: Mode = tokenFromUrl ? "reset" : "request";
  const [mode, setMode] = useState<Mode>(initialMode);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const token = useMemo(() => tokenFromUrl, [tokenFromUrl]);

  const submitRequest = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const cleaned = identifier.trim().toLowerCase();
    if (cleaned.length < 3) {
      setError("Enter your email or username.");
      setBusy(false);
      return;
    }
    try {
      const body = cleaned.includes("@")
        ? { email: cleaned }
        : { username: cleaned.replace(/^@/, "") };
      const res = await fetch("/api/auth/request-password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        detail?: string;
      };
      if (!res.ok) {
        throw new Error(
          typeof data.detail === "string" ? data.detail : "Could not send reset email.",
        );
      }
      setNotice(
        data.message ||
          "If an account exists for that email, we sent a link to reset your password.",
      );
      setMode("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    if (!token) {
      setError("Missing reset token. Open the link from your email again.");
      setBusy(false);
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      setBusy(false);
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      setBusy(false);
      return;
    }
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        detail?: string;
      };
      if (!res.ok) {
        throw new Error(
          typeof data.detail === "string" ? data.detail : "Could not reset password.",
        );
      }
      setNotice(data.message || "Password updated. Open the FitFo app and sign in.");
      setMode("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-[calc(100dvh-4rem)] max-w-md flex-col items-center justify-center gap-8 px-6 py-16">
      <Image
        src={SITE_LOGO_SRC}
        alt="FitFo"
        width={88}
        height={88}
        className="rounded-3xl shadow-lg shadow-black/40"
        priority
      />

      <div className="w-full space-y-2 text-center">
        <p className="text-sm font-semibold tracking-wide text-primary">Password reset</p>
        <h1 className="text-3xl font-bold tracking-tight text-text-primary">
          {mode === "reset" ? "Choose a new password" : "Reset your password"}
        </h1>
        <p className="text-pretty text-sm text-text-secondary">
          {mode === "reset"
            ? "Enter a new password for your FitFo account. You can also open this link in the app."
            : mode === "done"
              ? notice
              : "Enter the email or username on your account. We’ll send a reset link if email is on file."}
        </p>
      </div>

      {mode === "request" ? (
        <form onSubmit={submitRequest} className="flex w-full flex-col gap-3">
          <label className="text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
            Email or username
            <input
              type="text"
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="you@example.com or nwest01"
              className="mt-1.5 h-12 w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-base text-text-primary outline-none focus:border-primary/50"
            />
          </label>
          {error ? <p className="text-sm text-red-400">{error}</p> : null}
          <button
            type="submit"
            disabled={busy}
            className="mt-1 h-12 rounded-xl bg-primary text-base font-semibold text-black disabled:opacity-60"
          >
            {busy ? "Sending…" : "Send reset link"}
          </button>
        </form>
      ) : null}

      {mode === "reset" ? (
        <form onSubmit={submitReset} className="flex w-full flex-col gap-3">
          <label className="text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
            New password
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="mt-1.5 h-12 w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-base text-text-primary outline-none focus:border-primary/50"
            />
          </label>
          <label className="text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
            Confirm password
            <input
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Repeat password"
              className="mt-1.5 h-12 w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-base text-text-primary outline-none focus:border-primary/50"
            />
          </label>
          {error ? <p className="text-sm text-red-400">{error}</p> : null}
          <button
            type="submit"
            disabled={busy}
            className="mt-1 h-12 rounded-xl bg-primary text-base font-semibold text-black disabled:opacity-60"
          >
            {busy ? "Updating…" : "Update password"}
          </button>
          {token ? (
            <a
              href={appDeepLink(token)}
              className="mt-1 text-center text-sm font-medium text-primary hover:underline"
            >
              Prefer to finish in the app?
            </a>
          ) : null}
        </form>
      ) : null}

      {mode === "done" ? (
        <div className="flex w-full flex-col gap-3">
          {notice && mode === "done" ? (
            <p className="rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-sm text-text-secondary">
              {notice}
            </p>
          ) : null}
          <a
            href={APP_STORE_URL}
            className="h-12 rounded-xl bg-primary px-5 text-center text-base font-semibold leading-[3rem] text-black"
          >
            Open FitFo on the App Store
          </a>
          {PLAY_STORE_URL ? (
            <a
              href={PLAY_STORE_URL}
              className="h-12 rounded-xl border border-border-soft bg-surface-muted px-5 text-center text-base font-medium leading-[3rem] text-text-primary"
            >
              Get it on Google Play
            </a>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setMode("request");
              setNotice(null);
              setError(null);
            }}
            className="text-sm text-text-muted hover:text-text-primary"
          >
            Request another link
          </button>
        </div>
      ) : null}

      <Link href={SITE_URL} className="text-sm text-text-muted hover:text-primary hover:underline">
        Back to fitfo.app
      </Link>
    </main>
  );
}
