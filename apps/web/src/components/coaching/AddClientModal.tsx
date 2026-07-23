"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Mail,
  Search,
  UserPlus,
} from "lucide-react";

import {
  CoachingApiError,
  createClientAccessCode,
  createCoachClient,
  inviteClientByEmail,
  searchFitfoProfiles,
  type ClientAccessCodeResult,
  type CoachingClientType,
  type CoachingTier,
  type ProfileSearchResult,
} from "@/lib/coachingApi";

type Method = "hub" | "code" | "search" | "email";

const CLIENT_TYPES: { value: CoachingClientType; label: string; blurb: string }[] = [
  { value: "one_on_one", label: "1:1 Coaching", blurb: "Private plans, check-ins, full coaching flow" },
  { value: "community", label: "Coaching Community", blurb: "Group access, self-serve community flow" },
];

// Within the community product a coach can admit someone at either tier. 1:1 is
// always high tier, so the tier sub-choice only appears for community.
const COMMUNITY_TIERS: { value: CoachingTier; label: string; blurb: string }[] = [
  { value: "high_tier", label: "High tier", blurb: "Full coach-reviewed community access" },
  { value: "low_tier", label: "Low tier", blurb: "Lighter, self-serve community access" },
];

function OptionCard({
  selected,
  label,
  blurb,
  onSelect,
}: {
  selected: boolean;
  label: string;
  blurb: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`rounded-xl border px-3 py-2.5 text-left transition ${
        selected
          ? "border-primary bg-primary/10"
          : "border-border-soft hover:border-border"
      }`}
    >
      <span
        className={`block text-[13.5px] font-semibold ${
          selected ? "text-primary" : "text-text-primary"
        }`}
      >
        {label}
      </span>
      <span className="mt-0.5 block text-[11.5px] leading-snug text-text-muted">
        {blurb}
      </span>
    </button>
  );
}

/**
 * Which product this code admits someone to, and from that which mobile flow
 * it opens. 1:1 is always the full high-tier coaching flow. Community members
 * can be admitted at either tier, so a tier sub-choice appears when community
 * is picked.
 *
 * Only needed for codes a coach mints by hand: people who sign themselves up
 * through a community entry point are typed from their origin server-side.
 */
function JoiningAsPicker({
  clientType,
  onClientTypeChange,
  communityTier,
  onCommunityTierChange,
}: {
  clientType: CoachingClientType;
  onClientTypeChange: (next: CoachingClientType) => void;
  communityTier: CoachingTier;
  onCommunityTierChange: (next: CoachingTier) => void;
}) {
  return (
    <div className="space-y-3">
      <div>
        <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-text-muted">
          Joining as
        </p>
        <div className="grid grid-cols-2 gap-2">
          {CLIENT_TYPES.map((option) => (
            <OptionCard
              key={option.value}
              selected={option.value === clientType}
              label={option.label}
              blurb={option.blurb}
              onSelect={() => onClientTypeChange(option.value)}
            />
          ))}
        </div>
      </div>
      {clientType === "community" ? (
        <div>
          <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-text-muted">
            Community tier
          </p>
          <div className="grid grid-cols-2 gap-2">
            {COMMUNITY_TIERS.map((option) => (
              <OptionCard
                key={option.value}
                selected={option.value === communityTier}
                label={option.label}
                blurb={option.blurb}
                onSelect={() => onCommunityTierChange(option.value)}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AddClientModal({
  existingProfileIds,
  coachHandle,
  onClose,
  onAdded,
  onOpenImport,
  initialMethod = "hub",
}: {
  existingProfileIds: Set<string>;
  coachHandle?: string | null;
  onClose: () => void;
  onAdded: () => void;
  onOpenImport?: () => void;
  /** Open directly on generate-code (e.g. from a “Get access code” button). */
  initialMethod?: Method;
}) {
  const [method, setMethod] = useState<Method>(initialMethod);

  // Search state
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProfileSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Access code / email invite state
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  // Which product the code admits them to. Self-serve signups from a community
  // entry point are typed server-side from their origin; codes a coach mints by
  // hand have no origin to read, so the coach picks here.
  const [clientType, setClientType] = useState<CoachingClientType>("one_on_one");
  // 1:1 is always the full high-tier flow. Community members can be admitted at
  // either tier, so the coach picks a community tier; we default to low tier
  // (the lighter self-serve flow) to match the community's usual entry point.
  const [communityTier, setCommunityTier] = useState<CoachingTier>("low_tier");
  const tier: CoachingTier =
    clientType === "community" ? communityTier : "high_tier";
  const [inviting, setInviting] = useState(false);
  const [invited, setInvited] = useState<{ email: string; code: string; sent: boolean } | null>(
    null,
  );
  const [generated, setGenerated] = useState<ClientAccessCodeResult | null>(null);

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
      const res = await inviteClientByEmail({
        email,
        name: inviteName.trim() || undefined,
        clientType,
        tier,
      });
      const code = res.claim_code_display || res.claim_code;
      setInvited({ email: res.email, code, sent: res.email_sent });
      onAdded();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the invite.");
    } finally {
      setInviting(false);
    }
  };

  const generateCode = async () => {
    if (inviting) return;
    setInviting(true);
    setError(null);
    try {
      const res = await createClientAccessCode({ clientType, tier });
      setGenerated(res);
      onAdded();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create an access code.");
    } finally {
      setInviting(false);
    }
  };

  const openMethod = (next: Method) => {
    setError(null);
    setGenerated(null);
    setInvited(null);
    setMethod(next);
  };

  const displayGenerated =
    generated?.claim_code_display || generated?.claim_code || null;

  const headline =
    method === "search"
      ? "Find a FitFo account"
      : method === "email"
        ? "Invite by email"
        : method === "code"
          ? "Generate access code"
          : "Add clients";
  const subline =
    method === "search"
      ? "Search by name or @username to add them instantly."
      : method === "email"
        ? "We email them a personal access code they redeem in the FitFo app."
        : method === "code"
          ? "One-time use. Text or DM it. They redeem once in the FitFo app under Community."
          : "Generate a code to send, or add someone who already has FitFo.";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-client-title"
    >
      <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border-soft bg-bg shadow-2xl">
        <div className="px-6 pb-2 pt-6">
          <div className="flex items-start gap-2.5">
            {method !== "hub" ? (
              <button
                type="button"
                onClick={() => openMethod("hub")}
                className="-ml-1 mt-0.5 rounded-md p-1 text-text-secondary hover:text-text-primary"
                aria-label="Back"
              >
                <ArrowLeft size={17} />
              </button>
            ) : null}
            <div className="min-w-0 flex-1">
              <h2 id="add-client-title" className="text-[20px] font-semibold tracking-tight text-text-primary">
                {headline}
              </h2>
              <p className="mt-1 text-[13.5px] leading-snug text-text-muted">{subline}</p>
            </div>
          </div>
          {error ? <p className="mt-3 text-[13px] text-red-400">{error}</p> : null}
        </div>

        {method === "hub" ? (
          <div className="flex-1 overflow-y-auto px-6 py-6">
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => openMethod("code")}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3.5 text-[15px] font-semibold text-black transition hover:bg-primary-bright"
              >
                <KeyRound size={17} />
                Generate access code
              </button>
              <button
                type="button"
                onClick={() => openMethod("search")}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-border-soft bg-transparent px-4 py-3.5 text-[15px] font-semibold text-text-primary transition hover:border-primary/40 hover:bg-surface"
              >
                <Search size={17} />
                Search FitFo
              </button>
              <button
                type="button"
                onClick={() => openMethod("email")}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-border-soft bg-transparent px-4 py-3.5 text-[15px] font-semibold text-text-primary transition hover:border-primary/40 hover:bg-surface"
              >
                <Mail size={17} />
                Invite by email
              </button>
              {onOpenImport ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenImport();
                  }}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[14px] font-medium text-text-secondary transition hover:text-text-primary"
                >
                  <FileSpreadsheet size={15} />
                  Import a file
                </button>
              ) : null}
            </div>

            {shareUrl ? (
              <div className="mt-8 border-t border-border-soft pt-6">
                <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-text-muted">
                  Or share your link
                </p>
                <p className="mt-1.5 text-[13px] leading-snug text-text-secondary">
                  Bio link. Buyers land on your roster automatically.
                </p>
                <div className="mt-3.5 flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-text-primary">
                    {shareUrl}
                  </span>
                  <button
                    type="button"
                    onClick={() => copy(`https://${shareUrl}`, "share")}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold text-primary transition hover:bg-primary/10"
                  >
                    {copied === "share" ? <Check size={14} /> : <Copy size={14} />}
                    {copied === "share" ? "Copied" : "Copy"}
                  </button>
                </div>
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

        {method === "code" ? (
          <div className="flex-1 overflow-y-auto px-6 py-5">
            {displayGenerated ? (
              <div className="flex flex-col items-center gap-3 py-4 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/15">
                  <KeyRound size={22} className="text-primary" />
                </span>
                <div>
                  <p className="text-[15px] font-semibold text-text-primary">One-time code ready</p>
                  <p className="mt-1 text-[13px] text-text-secondary">
                    Works once. Send it to your client. In the app: Community → Join with access
                    code.
                  </p>
                </div>
                <p className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-primary">
                  One-time use
                </p>
                <button
                  type="button"
                  onClick={() => copy(displayGenerated, "gen")}
                  className="inline-flex items-center gap-2 rounded-xl border border-border-soft bg-surface px-5 py-3 font-mono text-[20px] font-bold tracking-[0.18em] text-text-primary transition hover:border-primary/40"
                >
                  {displayGenerated}
                  {copied === "gen" ? (
                    <Check size={16} className="text-primary" />
                  ) : (
                    <Copy size={16} className="text-text-muted" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => copy(displayGenerated, "gen")}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[14px] font-semibold text-black transition hover:bg-primary-bright"
                >
                  {copied === "gen" ? <Check size={15} /> : <Copy size={15} />}
                  {copied === "gen" ? "Copied" : "Copy code"}
                </button>
                <button
                  type="button"
                  onClick={() => setGenerated(null)}
                  className="mt-1 text-[13px] font-semibold text-primary hover:underline"
                >
                  Generate another
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void generateCode();
                }}
                className="space-y-4"
              >
                <JoiningAsPicker
                  clientType={clientType}
                  onClientTypeChange={setClientType}
                  communityTier={communityTier}
                  onCommunityTierChange={setCommunityTier}
                />

                <div className="rounded-xl border border-primary/25 bg-primary/10 px-4 py-3.5 text-center">
                  <p className="text-[13px] font-semibold text-primary">One-time use code</p>
                  <p className="mt-1 text-[12.5px] leading-snug text-text-secondary">
                    Each code works for one person, one time. After they redeem it, it can&apos;t be
                    used again.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={inviting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-[15px] font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
                >
                  {inviting ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <KeyRound size={15} />
                  )}
                  {inviting ? "Creating…" : "Generate one-time code"}
                </button>
                <p className="text-center text-[12px] text-text-muted">
                  They show up on your roster as a draft until they redeem the code.
                </p>
              </form>
            )}
          </div>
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
                      : `We couldn't email ${invited.email}. Share their code directly.`}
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
                <JoiningAsPicker
                  clientType={clientType}
                  onClientTypeChange={setClientType}
                  communityTier={communityTier}
                  onCommunityTierChange={setCommunityTier}
                />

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

        <div className="px-6 pb-5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 text-[14px] font-medium text-text-muted transition hover:text-text-primary"
          >
            {invited || generated ? "Done" : "Cancel"}
          </button>
        </div>
      </div>
    </div>
  );
}
