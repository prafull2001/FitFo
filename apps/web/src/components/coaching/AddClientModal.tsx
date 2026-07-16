"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  Link2,
  Loader2,
  Mail,
  Search,
  UserPlus,
} from "lucide-react";

import {
  CoachingApiError,
  createCoachClient,
  inviteClientByEmail,
  searchFitfoProfiles,
  type ProfileSearchResult,
} from "@/lib/coachingApi";

type Method = "hub" | "search" | "email";

export function AddClientModal({
  existingProfileIds,
  coachHandle,
  onClose,
  onAdded,
  onOpenImport,
}: {
  existingProfileIds: Set<string>;
  coachHandle?: string | null;
  onClose: () => void;
  onAdded: () => void;
  onOpenImport?: () => void;
}) {
  const [method, setMethod] = useState<Method>("hub");

  // Search state
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProfileSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Email invite state
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviting, setInviting] = useState(false);
  const [invited, setInvited] = useState<{ email: string; code: string; sent: boolean } | null>(
    null,
  );

  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const shareUrl = coachHandle ? `fitfo.app/${coachHandle}` : null;

  useEffect(() => {
    if (method !== "search") return;
    const q = query.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = window.setTimeout(() => {
      searchFitfoProfiles(q)
        .then((r) => {
          if (!cancelled) setResults(r.results);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [method, query]);

  const visibleResults = useMemo(
    () => results.filter((p) => !existingProfileIds.has(p.id)),
    [existingProfileIds, results],
  );

  const copy = (text: string, key: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
    });
  };

  const add = async (profile: ProfileSearchResult) => {
    setBusyId(profile.id);
    setError(null);
    try {
      await createCoachClient({ profile_id: profile.id });
      onAdded();
      onClose();
    } catch (e) {
      setError(
        e instanceof CoachingApiError && e.status === 409
          ? "This person is already linked to another coach."
          : e instanceof Error
            ? e.message
            : "Could not add client.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const sendInvite = async () => {
    const email = inviteEmail.trim();
    if (!email || inviting) return;
    setInviting(true);
    setError(null);
    try {
      const res = await inviteClientByEmail({ email, name: inviteName.trim() || undefined });
      setInvited({ email: res.email, code: res.claim_code, sent: res.email_sent });
      onAdded();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the invite.");
    } finally {
      setInviting(false);
    }
  };

  const openMethod = (next: Method) => {
    setError(null);
    setMethod(next);
  };

  const headline =
    method === "search"
      ? "Find a FitFo account"
      : method === "email"
        ? "Invite by email"
        : "Add clients";
  const subline =
    method === "search"
      ? "Search by name or @username to add them instantly."
      : method === "email"
        ? "We email them a personal access code they redeem in the FitFo app."
        : "Pick how you want to bring clients in.";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-client-title"
    >
      <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border-soft bg-bg shadow-2xl">
        <div className="border-b border-border-soft px-6 py-5">
          <div className="flex items-center gap-2.5">
            {method !== "hub" ? (
              <button
                type="button"
                onClick={() => openMethod("hub")}
                className="-ml-1 rounded-md p-1 text-text-secondary hover:text-text-primary"
                aria-label="Back"
              >
                <ArrowLeft size={17} />
              </button>
            ) : null}
            <div>
              <h2 id="add-client-title" className="text-[18px] font-semibold text-text-primary">
                {headline}
              </h2>
              <p className="mt-0.5 text-[13px] text-text-secondary">{subline}</p>
            </div>
          </div>
          {error ? <p className="mt-2 text-[13px] text-red-400">{error}</p> : null}
        </div>

        {method === "hub" ? (
          <div className="flex-1 overflow-y-auto px-4 py-4">
            <div className="space-y-2">
              <MethodCard
                icon={Search}
                title="Search FitFo"
                description="They already use the app — add them to your roster instantly."
                onClick={() => openMethod("search")}
              />
              <MethodCard
                icon={Mail}
                title="Invite by email"
                description="No account yet — we email them an access code to join you in the app."
                onClick={() => openMethod("email")}
              />
              {onOpenImport ? (
                <MethodCard
                  icon={FileSpreadsheet}
                  title="Import a file"
                  description="Bring clients over from Sheets, Excel, or a client workbook PDF in one upload."
                  onClick={() => {
                    onClose();
                    onOpenImport();
                  }}
                />
              ) : null}
            </div>

            {shareUrl ? (
              <div className="mt-4 rounded-xl border border-border-soft bg-surface px-4 py-3.5">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-text-primary">
                  <Link2 size={14} className="text-primary" />
                  Or share your coaching link
                </div>
                <p className="mt-1 text-[12.5px] text-text-muted">
                  Put it in your bio — followers buy there and land on your roster automatically.
                </p>
                <button
                  type="button"
                  onClick={() => copy(`https://${shareUrl}`, "share")}
                  className="mt-2.5 flex w-full items-center justify-between gap-2 rounded-lg border border-border-soft bg-bg px-3 py-2 text-left transition hover:border-primary/40"
                >
                  <span className="truncate text-[13px] font-medium text-text-primary">
                    {shareUrl}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold text-primary">
                    {copied === "share" ? <Check size={13} /> : <Copy size={13} />}
                    {copied === "share" ? "Copied" : "Copy"}
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {method === "search" ? (
          <>
            <div className="border-b border-border-soft px-6 py-4">
              <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-surface px-3.5 py-2.5">
                <Search size={15} className="shrink-0 text-text-muted" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by name or @username"
                  className="min-w-0 flex-1 bg-transparent text-[14px] text-text-primary outline-none placeholder:text-text-muted"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-3">
              {!query.trim() ? (
                <p className="px-3 py-8 text-center text-[13px] text-text-muted">
                  Start typing a name or @username.
                </p>
              ) : searching ? (
                <div className="flex items-center justify-center gap-2 py-8 text-[13px] text-text-muted">
                  <Loader2 className="animate-spin" size={16} />
                  Searching…
                </div>
              ) : visibleResults.length === 0 ? (
                <div className="px-3 py-8 text-center">
                  <p className="text-[13px] text-text-muted">
                    {results.length > 0
                      ? "Everyone in these results is already on your roster."
                      : "No FitFo accounts match that search."}
                  </p>
                  {results.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => openMethod("email")}
                      className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary hover:underline"
                    >
                      <Mail size={13} />
                      Invite them by email instead
                    </button>
                  ) : null}
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {visibleResults.map((profile) => {
                    const busy = busyId === profile.id;
                    const label = profile.full_name || profile.username || "Unnamed";
                    return (
                      <li key={profile.id}>
                        <button
                          type="button"
                          disabled={busyId != null}
                          onClick={() => void add(profile)}
                          className="flex w-full items-center gap-3 rounded-xl border border-border-soft bg-surface px-3.5 py-3 text-left transition hover:border-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-muted text-xs font-bold text-text-secondary">
                            {profile.avatar_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={profile.avatar_url}
                                alt=""
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              label.slice(0, 2).toUpperCase()
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] font-medium text-text-primary">
                              {label}
                            </span>
                            {profile.username ? (
                              <span className="block truncate text-[12.5px] text-text-muted">
                                @{profile.username}
                              </span>
                            ) : null}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium text-primary">
                            {busy ? (
                              <Loader2 className="animate-spin" size={14} />
                            ) : (
                              <UserPlus size={14} />
                            )}
                            Add
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        ) : null}

        {method === "email" ? (
          <div className="flex-1 overflow-y-auto px-6 py-5">
            {invited ? (
              <div className="flex flex-col items-center gap-3 py-6 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/15">
                  <CheckCircle2 size={22} className="text-primary" />
                </span>
                <div>
                  <p className="text-[15px] font-semibold text-text-primary">
                    {invited.sent ? "Invite sent" : "Client added"}
                  </p>
                  <p className="mt-1 text-[13px] text-text-secondary">
                    {invited.sent
                      ? `${invited.email} got an email with their access code.`
                      : `We couldn't email ${invited.email} — share their code directly.`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copy(invited.code, "code")}
                  className="inline-flex items-center gap-2 rounded-xl border border-border-soft bg-surface px-4 py-2.5 font-mono text-[15px] font-bold tracking-[0.2em] text-text-primary transition hover:border-primary/40"
                >
                  {invited.code}
                  {copied === "code" ? (
                    <Check size={14} className="text-primary" />
                  ) : (
                    <Copy size={14} className="text-text-muted" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInvited(null);
                    setInviteName("");
                    setInviteEmail("");
                  }}
                  className="mt-1 text-[13px] font-semibold text-primary hover:underline"
                >
                  Invite another client
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendInvite();
                }}
                className="space-y-3"
              >
                <div>
                  <label className="mb-1 block text-[12.5px] font-medium text-text-secondary">
                    Name <span className="text-text-muted">(optional)</span>
                  </label>
                  <input
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Alex Smith"
                    className="w-full rounded-xl border border-border-soft bg-surface px-3.5 py-2.5 text-[14px] text-text-primary outline-none placeholder:text-text-muted focus:border-primary/50"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12.5px] font-medium text-text-secondary">
                    Email
                  </label>
                  <input
                    autoFocus
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="alex@email.com"
                    className="w-full rounded-xl border border-border-soft bg-surface px-3.5 py-2.5 text-[14px] text-text-primary outline-none placeholder:text-text-muted focus:border-primary/50"
                  />
                </div>
                <button
                  type="submit"
                  disabled={inviting || !inviteEmail.trim()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[14px] font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
                >
                  {inviting ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />}
                  Send invite
                </button>
                <p className="text-center text-[12px] text-text-muted">
                  They appear on your roster right away as a draft client.
                </p>
              </form>
            )}
          </div>
        ) : null}

        <div className="border-t border-border-soft px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-full border border-border-soft px-4 py-2.5 text-[14px] font-medium text-text-secondary hover:text-text-primary"
          >
            {invited ? "Done" : "Cancel"}
          </button>
        </div>
      </div>
    </div>
  );
}

function MethodCard({
  icon: Icon,
  title,
  description,
  onClick,
}: {
  icon: typeof Search;
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3.5 rounded-xl border border-border-soft bg-surface px-4 py-3.5 text-left transition hover:border-primary/40"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Icon size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-text-primary">{title}</span>
        <span className="mt-0.5 block text-[12.5px] leading-snug text-text-muted">
          {description}
        </span>
      </span>
      <ChevronRight size={16} className="shrink-0 text-text-muted" />
    </button>
  );
}
