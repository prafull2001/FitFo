"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { Camera } from "lucide-react";

import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import {
  COACHES_API_BASE,
  CoachDetailPanel,
  coachAdminApi,
  coachInitials,
  isTestCoach,
  uploadCoachAdminAvatar,
  type CoachDetail,
  type CoachSummary,
} from "@/components/admin/coachAdminShared";
import { CoachPresalePanel } from "@/components/admin/CoachPresalePanel";
import { CoachDuoPanel } from "@/components/admin/CoachDuoPanel";

export default function AdminCoachDetailPage() {
  const params = useParams();
  const router = useRouter();
  const coachId = String(params.id ?? "");

  const [detail, setDetail] = useState<CoachDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);

  const load = useCallback(async () => {
    if (!coachId) return;
    setLoading(true);
    setError(null);
    try {
      setDetail(await coachAdminApi<CoachDetail>(`${COACHES_API_BASE}/${coachId}`));
    } catch (e) {
      setDetail(null);
      setError(e instanceof Error ? e.message : "Failed to load coach.");
    } finally {
      setLoading(false);
    }
  }, [coachId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!success) return;
    const t = window.setTimeout(() => setSuccess(null), 4000);
    return () => window.clearTimeout(t);
  }, [success]);

  const coach = detail?.coach;
  const label = coach?.name ?? coach?.email ?? "Coach";

  const savePassword = async () => {
    if (!coach || passwordSaving) return;
    const pc = newPassword.trim();
    if (pc.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    setPasswordSaving(true);
    setError(null);
    try {
      await coachAdminApi(`${COACHES_API_BASE}/${coach.id}/password`, {
        method: "POST",
        body: JSON.stringify({ password: pc }),
      });
      setPasswordOpen(false);
      setNewPassword("");
      setSuccess("Password updated.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to set password.");
    } finally {
      setPasswordSaving(false);
    }
  };

  const toggleActive = async () => {
    if (!coach) return;
    setError(null);
    try {
      await coachAdminApi(`${COACHES_API_BASE}/${coach.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !coach.active }),
      });
      setSuccess(coach.active ? "Coach deactivated." : "Coach activated.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update coach.");
    }
  };

  const toggleTestCoach = async () => {
    if (!coach) return;
    setError(null);
    const nextListed = isTestCoach(coach);
    try {
      await coachAdminApi(`${COACHES_API_BASE}/${coach.id}`, {
        method: "PATCH",
        body: JSON.stringify({ listed_in_discover: nextListed }),
      });
      setSuccess(
        nextListed
          ? "Coach will show in Discover."
          : "Marked as test coach — hidden from Discover.",
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update coach.");
    }
  };

  const deleteCoach = async () => {
    if (!coach) return;
    if (
      !window.confirm(
        `Delete ${label}? This permanently removes the coach and their coaching data.`,
      )
    ) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await coachAdminApi(`${COACHES_API_BASE}/${coach.id}`, { method: "DELETE" });
      router.push("/admin/coaching");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete coach.");
      setDeleting(false);
    }
  };

  const onPickAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !coach || avatarBusy) return;
    setAvatarBusy(true);
    setError(null);
    try {
      const updated = await uploadCoachAdminAvatar(coach.id, file);
      setDetail((prev) =>
        prev ? { ...prev, coach: { ...prev.coach, photo_url: updated.photo_url } } : prev,
      );
      setSuccess("Profile photo updated.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not upload photo.");
    } finally {
      setAvatarBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-bg">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,90,20,0.07),transparent_50%)]" />

      <div className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col px-5 py-8 sm:px-8 lg:px-10">
        <AdminPageHeader
          title={loading ? "Loading coach…" : label}
          description={
            coach ? (
              <>
                {coach.email ?? "—"}
                {coach.handle ? ` · @${coach.handle}` : ""}
              </>
            ) : undefined
          }
          actions={
            coach ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setPasswordOpen(true);
                    setNewPassword("");
                    setError(null);
                  }}
                  className="rounded-lg border border-border-soft px-3 py-2 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
                >
                  Set password
                </button>
                <button
                  type="button"
                  onClick={() => void toggleActive()}
                  className="rounded-lg border border-border-soft px-3 py-2 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
                >
                  {coach.active ? "Deactivate" : "Activate"}
                </button>
                <button
                  type="button"
                  onClick={() => void toggleTestCoach()}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                    isTestCoach(coach)
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15"
                      : "border-border-soft text-text-secondary hover:border-primary/40 hover:text-text-primary"
                  }`}
                >
                  {isTestCoach(coach) ? "Show in Discover" : "Mark as test coach"}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void deleteCoach()}
                  className="rounded-lg border border-red-500/30 px-3 py-2 text-xs font-medium text-red-300 transition hover:border-red-400/50 hover:bg-red-500/10 disabled:opacity-50"
                >
                  {deleting ? "Deleting…" : "Delete"}
                </button>
              </>
            ) : undefined
          }
        >
          <nav className="mt-3 flex flex-wrap gap-4 text-sm">
            <Link
              href="/admin/coaching"
              className="font-medium text-text-muted transition hover:text-text-primary"
            >
              ← All coaches
            </Link>
            <Link
              href="/admin/board?s=hub"
              className="font-medium text-text-muted transition hover:text-text-primary"
            >
              Admin dashboard
            </Link>
          </nav>
        </AdminPageHeader>

        {(error || success) && (
          <div
            className={`mt-6 rounded-xl border px-4 py-3 text-sm ${
              error
                ? "border-red-500/30 bg-red-500/10 text-red-300"
                : "border-primary/30 bg-primary-soft text-primary-soft-text"
            }`}
          >
            {error ?? success}
          </div>
        )}

        <div className="mt-8 pb-10">
          {loading ? (
            <p className="text-sm text-text-muted">Loading coach details…</p>
          ) : detail ? (
            <>
              <div className="mb-6 flex items-center gap-4">
                <div className="relative">
                  <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-sm font-bold text-primary-soft-text">
                    {coach?.photo_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={coach.photo_url}
                        alt=""
                        className="h-full w-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      coachInitials(coach as CoachSummary)
                    )}
                  </div>
                  <label className="absolute -bottom-1 -right-1 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-primary text-black shadow-lg">
                    {avatarBusy ? "…" : <Camera size={13} />}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => void onPickAvatar(e)}
                      disabled={avatarBusy}
                      className="hidden"
                    />
                  </label>
                </div>
                <div>
                  <p className="font-semibold text-text-primary">{coach?.brand_name ?? label}</p>
                  <p className="text-sm text-text-muted">
                    {coach?.active ? "Active" : "Inactive"}
                    {coach?.has_password ? " · Password set" : " · No password"}
                    {coach && isTestCoach(coach) ? " · Test coach (hidden from Discover)" : ""}
                  </p>
                </div>
              </div>
              <CoachDetailPanel detail={detail} />
              {coach ? (
                <CoachPresalePanel
                  coachId={coach.id}
                  coachHandle={coach.handle}
                  coachName={coach.brand_name ?? coach.name}
                />
              ) : null}
              {coach ? <CoachDuoPanel coach={coach} /> : null}
            </>
          ) : (
            <p className="text-sm text-red-300">Coach not found.</p>
          )}
        </div>
      </div>

      {passwordOpen && coach ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm"
          onClick={() => !passwordSaving && setPasswordOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-border-soft bg-surface p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              className="text-lg font-bold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Set password
            </h3>
            <p className="mt-1 text-sm text-text-secondary">For {label}</p>
            <input
              className="mt-4 w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-sm text-text-primary outline-none transition focus:border-primary"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="min 6 characters"
              autoFocus
              autoComplete="new-password"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={passwordSaving}
                onClick={() => setPasswordOpen(false)}
                className="rounded-lg border border-border-soft px-4 py-2 text-sm text-text-secondary transition hover:text-text-primary disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={passwordSaving || newPassword.trim().length < 6}
                onClick={() => void savePassword()}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-black transition hover:bg-primary-bright disabled:opacity-50"
              >
                {passwordSaving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
