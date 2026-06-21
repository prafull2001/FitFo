# Coach Onboarding Redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Update the coach onboarding wizard from a narrow single-column layout to a full-screen two-panel split with a persistent live preview, grouped chips, a custom top bar, and a publish success overlay.

**Architecture:** Surgical in-place update — all logic/API/state unchanged; only presentational JSX and CSS changes. The outer wrapper of `CoachOnboarding.tsx` becomes `h-screen flex-col overflow-hidden` with a top bar + two scrollable panels. `CoachOnboardingPreview.tsx` is fully replaced with the richer design card.

**Tech Stack:** Next.js 14, React, Tailwind v4 (CSS custom properties), lucide-react

## Global Constraints

- Do NOT change any logic, validation, API calls, state shapes, or types
- Keep all existing `BEST_FOR`, `INCLUDES_OPTIONS` flat exports as aliases — do not remove them
- All new CSS uses the project's existing token classes (`text-primary`, `border-border-soft`, etc.) except for literal hex values that have no token equivalent
- Run `cd apps/web && npx tsc --noEmit` after every task to verify no type errors before committing

---

## File Map

| Action | File |
|--------|------|
| Modify | `apps/web/src/components/coaching/coachOnboardingShared.ts` |
| Modify | `apps/web/src/components/coaching/coachOnboardingUi.tsx` |
| Modify | `apps/web/src/components/coaching/CoachOnboardingPreview.tsx` |
| Modify | `apps/web/src/components/coaching/CoachOnboarding.tsx` |
| Modify | `apps/web/src/app/globals.css` |

---

## Task 1: Grouped data structures + `GroupedMultiChip` component

**Files:**
- Modify: `apps/web/src/components/coaching/coachOnboardingShared.ts` (after line 49, after `BEST_FOR`)
- Modify: `apps/web/src/components/coaching/coachOnboardingUi.tsx` (append at end)

**Interfaces:**
- Produces: `BEST_FOR_GROUPS`, `INCLUDES_GROUPS` (used in Task 4); `GroupedMultiChip` component (used in Task 4)

- [ ] **Step 1: Add `BEST_FOR_GROUPS` to shared file**

In `coachOnboardingShared.ts`, insert after the `BEST_FOR` const (after line 43):

```ts
export const BEST_FOR_GROUPS = [
  { label: "Experience level", items: ["Beginners", "Intermediate lifters", "Advanced lifters"] },
  { label: "Main goal",        items: ["Muscle growth", "Fat loss", "Strength", "Consistency"] },
  { label: "Training setup",   items: ["Full gym access", "Home workouts", "Dumbbells only"] },
  { label: "Weekly commitment",items: ["3 days/week", "4–5 days/week", "6 days/week"] },
  { label: "Coaching style",   items: ["People who want accountability", "People who want structure"] },
] as const satisfies readonly { label: string; items: readonly string[] }[];
```

- [ ] **Step 2: Add `INCLUDES_GROUPS` to shared file**

Insert after the `INCLUDES_OPTIONS` const (after line 78):

```ts
export const INCLUDES_GROUPS = [
  {
    label: "The program",
    items: ["Workout plan", "Exercise videos", "Sets and reps", "Rest times", "Progression targets", "Form notes", "Sample workout"],
  },
  {
    label: "Tracking & coaching",
    items: ["Workout logging", "Weekly check-ins", "Coach messages", "Coach broadcasts", "Form checks", "Program updates"],
  },
  { label: "Nutrition",  items: ["Nutrition guidance", "Grocery list", "Supplement guidance"] },
  { label: "Community",  items: ["Community access"] },
] as const satisfies readonly { label: string; items: readonly string[] }[];
```

- [ ] **Step 3: Add `GroupedMultiChip` to ui file**

Append at the end of `coachOnboardingUi.tsx`:

```tsx
export function GroupedMultiChip({
  groups,
  selected,
  onToggle,
  max,
}: {
  groups: readonly { label: string; items: readonly string[] }[];
  selected: string[];
  onToggle: (value: string) => void;
  max?: number;
}) {
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <div key={g.label}>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted">
            {g.label}
          </p>
          <div className="flex flex-wrap gap-2">
            {g.items.map((o) => {
              const active = selected.includes(o);
              return (
                <button
                  key={o}
                  type="button"
                  onClick={() => onToggle(o)}
                  className={`rounded-full border px-3.5 py-2 text-[13px] font-medium transition ${
                    active
                      ? "border-primary/55 bg-primary/10 text-primary-bright"
                      : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
                  } ${!active && max && selected.length >= max ? "opacity-40" : ""}`}
                >
                  {active ? "✓ " : ""}
                  {o}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
```

- [ ] **Step 4: Type-check**

```bash
cd apps/web && npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/coaching/coachOnboardingShared.ts \
        apps/web/src/components/coaching/coachOnboardingUi.tsx
git commit -m "feat(onboarding): add grouped chip data and GroupedMultiChip component"
```

---

## Task 2: Rebuild `CoachOnboardingPreview` with design card

**Files:**
- Modify: `apps/web/src/components/coaching/CoachOnboardingPreview.tsx` (full replacement)

**Interfaces:**
- Consumes: `labelForValue`, `formatPrice`, `pricingSuffix`, `CTA_OPTIONS`, `PRIMARY_RESULTS`, `CoachOnboardingWizardState` from `./coachOnboardingShared`
- Produces: `CoachOnboardingPreview({ state: CoachOnboardingWizardState })` — no `large` prop

- [ ] **Step 1: Replace the entire file**

```tsx
"use client";

import {
  CTA_OPTIONS,
  PRIMARY_RESULTS,
  formatPrice,
  labelForValue,
  pricingSuffix,
  type CoachOnboardingWizardState,
} from "./coachOnboardingShared";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

export function CoachOnboardingPreview({ state }: { state: CoachOnboardingWizardState }) {
  const pub = state.publicProfile;
  const offer = state.offer;
  const fitCheck = state.fitCheck;

  const priceLabel =
    offer.pricing_model === "free"
      ? "Free"
      : offer.pricing_model === "application"
        ? "Apply"
        : `${formatPrice(offer.price_cents)}${pricingSuffix(offer.pricing_model)}`;

  const stats: { num: string; label: string }[] = [];
  if (pub.years_coaching) stats.push({ num: `${pub.years_coaching}+`, label: "Years coaching" });
  if (pub.clients_helped) stats.push({ num: `${pub.clients_helped}+`, label: "Clients helped" });
  if (pub.years_training && stats.length < 3)
    stats.push({ num: `${pub.years_training}+`, label: "Years training" });

  const certs = (pub.certifications ?? []).filter((c) => c.trim());
  const allIncludes = offer.includes ?? [];
  const visibleIncludes = allIncludes.slice(0, 5);
  const extraIncludes = allIncludes.length - visibleIncludes.length;
  const primaryLabel = labelForValue(PRIMARY_RESULTS, pub.primary_result);
  const ctaLabel = labelForValue(CTA_OPTIONS, offer.cta_text) || "Get started";
  const qCount = (fitCheck.selected_questions ?? []).filter((q) => q.trim()).length;
  const handleDisplay = pub.brand_name || (pub.handle ? `@${pub.handle}` : "Your brand");

  return (
    <div className="w-full max-w-[380px]">
      <div className="mb-4 flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
          Live preview
        </span>
        <span className="text-[11.5px] text-[#52525b]">
          fitfo.app/c/{pub.handle || "…"}
        </span>
      </div>

      <div className="overflow-hidden rounded-[22px] border border-white/[0.09] bg-gradient-to-b from-[#161619] to-[#0e0e10] shadow-[0_30px_70px_-30px_rgba(0,0,0,.9),inset_0_1px_0_rgba(255,255,255,.05)]">
        {/* Hero */}
        <div className="h-[74px] bg-gradient-to-br from-[rgba(255,122,60,.4)] to-[rgba(255,90,20,.15)]" />

        {/* Body */}
        <div className="-mt-[34px] px-[22px] pb-[22px]">
          {/* Avatar */}
          <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-[18px] border-[3px] border-[#0e0e10] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] text-[22px] font-black text-[#1a0a02] shadow-[0_8px_20px_-6px_rgba(255,90,20,.5)]">
            {pub.profile_photo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={pub.profile_photo_url} alt="" className="h-full w-full object-cover" />
            ) : (
              initials(pub.display_name || "RO")
            )}
          </div>

          <p className="mt-3 text-[20px] font-extrabold leading-tight tracking-[-0.3px] text-white">
            {pub.display_name || "Your name"}
          </p>
          <p className="mt-0.5 text-[13px] text-[#71717a]">{handleDisplay}</p>
          <p
            className={`mt-3 text-[15px] font-medium leading-relaxed ${
              pub.one_line_promise ? "text-[#e4e4e7]" : "text-[#52525b]"
            }`}
          >
            {pub.one_line_promise || "Your one-line promise will appear here as you type it."}
          </p>

          {/* Stats */}
          {stats.length > 0 && (
            <div className="mt-4 flex gap-2.5">
              {stats.map((st) => (
                <div
                  key={st.label}
                  className="flex flex-1 flex-col items-center rounded-[12px] border border-white/[0.07] bg-white/[0.04] px-2 py-3 text-center"
                >
                  <span className="text-[19px] font-black text-[#ff8a4d]">{st.num}</span>
                  <span className="mt-0.5 text-[10.5px] leading-tight text-[#71717a]">
                    {st.label}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Specialties */}
          {(pub.training_specialties?.length ?? 0) > 0 && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {pub.training_specialties!.map((sp) => (
                <span
                  key={sp}
                  className="rounded-full border border-white/[0.09] bg-white/[0.06] px-3 py-1 text-[12px] font-semibold text-[#d4d4d8]"
                >
                  {sp}
                </span>
              ))}
            </div>
          )}

          {/* Certs */}
          {certs.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {certs.map((ct) => (
                <span
                  key={ct}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(255,90,20,.28)] bg-[rgba(255,90,20,.1)] px-3 py-1 text-[12px] font-bold text-[#ff8a4d]"
                >
                  <span className="text-[11px]">🏅</span>
                  {ct}
                </span>
              ))}
            </div>
          )}

          {/* Best for */}
          {(pub.best_for?.length ?? 0) > 0 && (
            <div className="mt-4 border-t border-white/[0.07] pt-4">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[#52525b]">
                Best for
              </p>
              <div className="flex flex-col gap-1.5">
                {pub.best_for!.slice(0, 4).map((b) => (
                  <div key={b} className="flex items-center gap-2 text-[13.5px] text-[#d4d4d8]">
                    <span className="font-bold text-primary">✓</span>
                    {b}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Requirements */}
          {pub.client_requirements?.trim() && (
            <div className="mt-3.5 flex gap-2.5 rounded-[13px] border border-white/[0.08] bg-white/[0.03] p-3">
              <span className="shrink-0 text-sm">📋</span>
              <div>
                <p className="mb-0.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#52525b]">
                  Requirements
                </p>
                <p className="text-[13px] leading-snug text-[#d4d4d8]">
                  {pub.client_requirements}
                </p>
              </div>
            </div>
          )}

          {/* Offer card */}
          <div className="mt-4 rounded-[16px] border border-white/[0.08] bg-white/[0.03] p-[15px]">
            <div className="flex items-center gap-3">
              <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[12px] bg-gradient-to-br from-[rgba(255,122,60,.3)] to-[rgba(255,90,20,.12)] text-[18px]">
                🏋️
              </div>
              <div className="min-w-0">
                <p className="truncate text-[14.5px] font-bold text-white">
                  {offer.offer_name || "Your offer"}
                </p>
                <p className="mt-0.5 text-[12px] text-[#71717a]">
                  {[primaryLabel, offer.offer_duration].filter(Boolean).join("  ·  ")}
                </p>
              </div>
            </div>
            {visibleIncludes.length > 0 && (
              <div className="mt-3 flex flex-col gap-1.5">
                {visibleIncludes.map((inc) => (
                  <div key={inc} className="flex items-center gap-2 text-[12.5px] text-[#a1a1aa]">
                    <span className="text-primary">•</span>
                    {inc}
                  </div>
                ))}
                {extraIncludes > 0 && (
                  <p className="pl-4 text-[11.5px] text-[#52525b]">+ {extraIncludes} more</p>
                )}
              </div>
            )}
          </div>

          {/* Fit Check badge */}
          {fitCheck.enable_fit_check && (
            <div className="mt-3 rounded-[14px] border border-[rgba(255,90,20,.2)] bg-[rgba(255,90,20,.06)] px-[15px] py-[13px]">
              <p className="text-[13px] font-bold text-[#ff8a4d]">Fit Check</p>
              <p className="mt-0.5 text-[12px] text-[#a1a1aa]">
                {qCount} intake questions before joining
              </p>
            </div>
          )}

          {/* Price + CTA */}
          <div className="mt-4 flex items-center gap-3">
            <div className="flex-1">
              <p className="text-[22px] font-black leading-none tracking-[-0.5px] text-white">
                {priceLabel}
              </p>
              {offer.free_trial_enabled && (
                <p className="mt-1 text-[11.5px] font-semibold text-[#34d399]">
                  Free trial available
                </p>
              )}
            </div>
            <button
              type="button"
              className="rounded-[12px] border-none bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] px-5 py-3 text-[14px] font-extrabold text-[#1a0a02] shadow-[0_8px_20px_-8px_rgba(255,90,20,.6)]"
            >
              {ctaLabel}
            </button>
          </div>
        </div>
      </div>

      <p className="mt-3.5 text-center text-[11.5px] text-[#3f3f46]">
        This is exactly what clients will see.
      </p>
    </div>
  );
}
```

- [ ] **Step 2: Type-check**

```bash
cd apps/web && npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add apps/web/src/components/coaching/CoachOnboardingPreview.tsx
git commit -m "feat(onboarding): rebuild live preview card to match design"
```

---

## Task 3: Full-screen two-panel layout + top bar + progress segments

**Files:**
- Modify: `apps/web/src/components/coaching/CoachOnboarding.tsx`
- Modify: `apps/web/src/app/globals.css`

**Interfaces:**
- Consumes: `CoachOnboardingPreview` (no `large` prop — removed in Task 2)
- Produces: new `go(i: number)` function, `published` state, `exit()` async function

- [ ] **Step 1: Add CSS to globals.css**

Append before the closing of the file (or after the existing animation section):

```css
/* ── Coach onboarding panel scrollbars ───────────────────────────────────── */
.fo-scroll::-webkit-scrollbar { width: 9px; }
.fo-scroll::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.09);
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: padding-box;
}
.fo-scroll::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.16);
  background-clip: padding-box;
}

/* ── Coach onboarding publish overlay animations ─────────────────────────── */
@keyframes fo-check-pop {
  0%   { transform: scale(0) rotate(-20deg); opacity: 0; }
  60%  { transform: scale(1.15) rotate(0); }
  100% { transform: scale(1); opacity: 1; }
}
@keyframes fo-ring-spin {
  to { transform: rotate(360deg); }
}
```

- [ ] **Step 2: Add `go`, `exit`, `published` to `CoachOnboarding.tsx`**

After the existing `const [showPreview, setShowPreview] = useState(false);` line, add:

```tsx
const [published, setPublished] = useState(false);
```

After the `goBack` function, add:

```tsx
const go = (i: number) => {
  setError(null);
  setState((s) => ({ ...s, step: i }));
};

const exit = async () => {
  try {
    await persist(step);
  } catch {
    // best-effort save on exit
  }
  onComplete();
};
```

- [ ] **Step 3: Update `finish` to set `published` state instead of calling `onComplete()` on publish**

Replace the existing `finish` function body:

```tsx
const finish = async (publishStatus: "draft" | "published") => {
  setError(null);
  const msg = validateStep(9, state);
  if (msg) {
    setError(msg);
    return;
  }
  setSaving(true);
  try {
    await persist(9, true, publishStatus);
    if (publishStatus === "published") {
      setPublished(true);
    } else {
      onComplete();
    }
  } catch (err) {
    setError(err instanceof Error ? err.message : "Could not finish setup.");
  } finally {
    setSaving(false);
  }
};
```

- [ ] **Step 4: Replace the `loading` guard and main return with two-panel layout**

Replace the entire `if (loading) { return ... }` guard and the `return (` block (from line 252 to the end of the component) with:

```tsx
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-text-muted">
        Loading your progress…
      </div>
    );
  }

  const pub = state.publicProfile;
  const priv = state.privateProfile;
  const offer = state.offer;
  const fitCheck = state.fitCheck;
  const isFinal = step === ONBOARDING_STEP_COUNT - 1;
  const isPaid =
    offer.pricing_model !== "free" && offer.pricing_model !== "application";
  const firstName = pub.display_name.trim().split(/\s+/)[0] || "Coach";

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg text-text-primary">
      {/* ── Top bar ────────────────────────────────────────────────────────── */}
      <div className="flex h-[58px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[rgba(8,8,10,.6)] px-[22px] backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-[30px] w-[30px] items-center justify-center rounded-[9px] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] text-base font-black text-[#1a0a02] shadow-[0_4px_14px_-4px_rgba(255,90,20,.6)]">
            F
          </div>
          <span className="text-[14.5px] font-bold tracking-[-0.2px]">Fitfo</span>
          <span className="text-[#3f3f46]">/</span>
          <span className="text-[13.5px] font-medium text-text-muted">Coach setup</span>
        </div>
        <div className="flex items-center gap-3.5">
          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[#71717a]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#34d399] shadow-[0_0_8px_#34d399]" />
            {saving ? "Saving…" : "Saved as you go"}
          </span>
          <button
            type="button"
            onClick={() => setShowPreview(true)}
            className="text-[13px] font-medium text-text-muted hover:text-text-primary lg:hidden"
          >
            Preview
          </button>
          <button
            type="button"
            onClick={() => void exit()}
            className="text-[13px] font-medium text-text-muted hover:text-text-primary"
          >
            Exit
          </button>
        </div>
      </div>

      {/* ── Two-panel body ─────────────────────────────────────────────────── */}
      <div className="flex min-h-0 flex-1">
        {/* Left: scrollable form */}
        <div className="fo-scroll flex-[0_0_100%] overflow-y-auto lg:flex-[0_0_55%]">
          <div className="mx-auto max-w-[600px] px-8 py-[46px] pb-20 sm:px-14">
            {/* Progress segments */}
            <div className="mb-[30px]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">
                  Step {step + 1} of {ONBOARDING_STEP_COUNT}
                </span>
                <span className="text-[12px] font-semibold text-[#52525b]">
                  {Math.round(((step + 1) / ONBOARDING_STEP_COUNT) * 100)}% complete
                </span>
              </div>
              <div className="mt-[11px] flex gap-[5px]">
                {Array.from({ length: ONBOARDING_STEP_COUNT }).map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Go to step ${i + 1}`}
                    onClick={() => go(i)}
                    className="h-1 flex-1 rounded-full transition-all duration-300"
                    style={{ background: i <= step ? "#ff5a14" : "rgba(255,255,255,.1)" }}
                  />
                ))}
              </div>
            </div>

            {/* Error */}
            {error ? (
              <div className="mb-5 rounded-[13px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-[13.5px] text-red-300">
                {error}
              </div>
            ) : null}

            {/* Step heading */}
            <h1 className="text-[33px] font-black leading-[1.08] tracking-[-0.7px] text-[#fafafa]">
              {meta?.title}
            </h1>
            <p className="mt-[11px] max-w-[90%] text-[14.5px] leading-[1.55] text-text-muted">
              {meta?.subtitle}
            </p>

            {/* ── Step content (steps 0–9 go here — unchanged from before) ── */}

            {step === 0 ? (
              <StepShell title="" subtitle="">
                <div className="flex items-center gap-4">
                  <div className="relative">
                    <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-xl font-bold text-primary-soft-text">
                      {pub.profile_photo_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={pub.profile_photo_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        initials(pub.display_name || "Coach")
                      )}
                    </div>
                    <label className="absolute -bottom-1 -right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-primary text-black shadow-lg">
                      {avatarBusy ? "…" : <Camera size={15} />}
                      <input type="file" accept="image/*" onChange={onPickAvatar} className="hidden" />
                    </label>
                  </div>
                  <p className="text-sm text-text-muted">Profile photo (optional, public)</p>
                </div>
                <Field label="Display name" required>
                  <input
                    autoFocus
                    value={pub.display_name}
                    onChange={(e) => setPublic({ display_name: e.target.value })}
                    className={inputCls}
                    placeholder="Alex Kim"
                  />
                </Field>
                <Field label="Handle" required>
                  <div className="flex overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
                    <span className="px-3 py-3 text-text-muted">@</span>
                    <input
                      value={pub.handle}
                      onChange={(e) => setPublic({ handle: e.target.value.replace(/^@/, "") })}
                      className="min-w-0 flex-1 bg-transparent py-3 pr-4 outline-none"
                      placeholder="alex-coaching"
                    />
                  </div>
                </Field>
                <Field label="Brand name" hint="Optional, public">
                  <input
                    value={pub.brand_name || ""}
                    onChange={(e) => setPublic({ brand_name: e.target.value })}
                    className={inputCls}
                    placeholder="AK Coaching"
                  />
                </Field>
                <Field label="Contact email" required hint="Private — not shown on your public page">
                  <input
                    type="email"
                    value={priv.contact_email || ""}
                    onChange={(e) => setPrivate({ contact_email: e.target.value })}
                    className={inputCls}
                    placeholder="you@example.com"
                  />
                </Field>
                <Field label="Legal name" hint="Optional, private">
                  <input
                    value={priv.legal_name || ""}
                    onChange={(e) => setPrivate({ legal_name: e.target.value })}
                    className={inputCls}
                    placeholder="Full legal name"
                  />
                </Field>
              </StepShell>
            ) : null}

            {step === 1 ? (
              <StepShell title="" subtitle="">
                <Field label="Instagram" hint="Optional, public">
                  <input
                    value={pub.social_links?.instagram_url || ""}
                    onChange={(e) =>
                      setPublic({ social_links: { ...pub.social_links, instagram_url: e.target.value } })
                    }
                    className={inputCls}
                    placeholder="https://instagram.com/you"
                  />
                </Field>
                <Field label="TikTok" hint="Optional, public">
                  <input
                    value={pub.social_links?.tiktok_url || ""}
                    onChange={(e) =>
                      setPublic({ social_links: { ...pub.social_links, tiktok_url: e.target.value } })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="YouTube" hint="Optional, public">
                  <input
                    value={pub.social_links?.youtube_url || ""}
                    onChange={(e) =>
                      setPublic({ social_links: { ...pub.social_links, youtube_url: e.target.value } })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="Website" hint="Optional, public">
                  <input
                    value={pub.social_links?.website_url || ""}
                    onChange={(e) =>
                      setPublic({ social_links: { ...pub.social_links, website_url: e.target.value } })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="Total following size" hint="Optional, internal only — across all platforms">
                  <ChipRow
                    options={AUDIENCE_SIZES.map((s) => ({ value: s, label: s }))}
                    value={priv.rough_following_size || ""}
                    onPick={(v) =>
                      setPrivate({
                        rough_following_size: priv.rough_following_size === v ? "" : v,
                      })
                    }
                  />
                </Field>
              </StepShell>
            ) : null}

            {step === 2 ? (
              <StepShell title="" subtitle="">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Years training" hint="Public">
                    <input
                      inputMode="numeric"
                      value={pub.years_training ?? ""}
                      onChange={(e) =>
                        setPublic({
                          years_training: e.target.value ? parseInt(e.target.value, 10) : null,
                        })
                      }
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Years coaching" hint="Public">
                    <input
                      inputMode="numeric"
                      value={pub.years_coaching ?? ""}
                      onChange={(e) =>
                        setPublic({
                          years_coaching: e.target.value ? parseInt(e.target.value, 10) : null,
                        })
                      }
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Clients helped" hint="Public">
                    <input
                      inputMode="numeric"
                      value={pub.clients_helped ?? ""}
                      onChange={(e) =>
                        setPublic({
                          clients_helped: e.target.value ? parseInt(e.target.value, 10) : null,
                        })
                      }
                      className={inputCls}
                    />
                  </Field>
                </div>
                <Field label="Proof line" hint="Optional, public">
                  <input
                    value={pub.proof_line || ""}
                    onChange={(e) => setPublic({ proof_line: e.target.value })}
                    placeholder="5+ years training, hypertrophy-focused, helped 100+ lifters build muscle."
                    className={inputCls}
                  />
                </Field>
                <Field label="Certifications" hint="Optional, public">
                  <TextList
                    items={pub.certifications || []}
                    onChange={(certifications) => setPublic({ certifications })}
                    placeholder="CSCS, NASM…"
                  />
                </Field>
                <Field label="Testimonials" hint="Optional, public">
                  <TextList
                    items={pub.testimonials || []}
                    onChange={(testimonials) => setPublic({ testimonials })}
                    placeholder="Client quote or result…"
                  />
                </Field>
              </StepShell>
            ) : null}

            {step === 3 ? (
              <StepShell title="" subtitle="">
                <Field label="Primary result" required>
                  <ChipRow
                    options={PRIMARY_RESULTS}
                    value={pub.primary_result || "build_muscle"}
                    onPick={(v) => setPublic({ primary_result: v })}
                  />
                </Field>
                <Field label="One-line promise" required>
                  <input
                    value={pub.one_line_promise || ""}
                    onChange={(e) => setPublic({ one_line_promise: e.target.value })}
                    placeholder="I help intermediate lifters build muscle with structured hypertrophy training."
                    className={inputCls}
                  />
                </Field>
                <Field label="Ideal client" required>
                  <input
                    value={pub.ideal_client || ""}
                    onChange={(e) => setPublic({ ideal_client: e.target.value })}
                    placeholder="Intermediate lifters with gym access who can train 4–5 days per week."
                    className={inputCls}
                  />
                </Field>
                <Field label="Training specialties" required hint={`${pub.training_specialties?.length ?? 0} / 4`}>
                  <MultiChip
                    options={TRAINING_SPECIALTIES}
                    selected={pub.training_specialties || []}
                    max={4}
                    onToggle={(v) =>
                      toggleMulti(v, pub.training_specialties || [], (training_specialties) =>
                        setPublic({ training_specialties }),
                      4)
                    }
                  />
                </Field>
              </StepShell>
            ) : null}

            {/* Steps 4–9 inserted in Tasks 4 and 5 */}

            {/* ── Navigation ─────────────────────────────────────────────── */}
            <div className="mt-9 flex items-center justify-between gap-3">
              {step > 0 ? (
                <button
                  type="button"
                  onClick={goBack}
                  className="inline-flex items-center gap-2 rounded-[13px] border border-white/[0.1] bg-none px-5 py-3 text-sm font-semibold text-text-muted hover:border-white/[0.22] hover:text-text-primary"
                >
                  ← Back
                </button>
              ) : (
                <span />
              )}

              {isFinal ? (
                <div className="flex flex-wrap justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void finish("draft")}
                    className="rounded-[13px] border border-white/[0.12] bg-none px-[18px] py-[13px] text-sm font-semibold text-text-primary hover:border-primary/40 disabled:opacity-50"
                  >
                    Save draft
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void finish("published")}
                    className="inline-flex items-center gap-2 rounded-[13px] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] px-6 py-[13px] text-[14.5px] font-extrabold text-[#1a0a02] shadow-[0_8px_24px_-8px_rgba(255,90,20,.6)] disabled:opacity-50"
                  >
                    {saving ? "Publishing…" : "Publish coach page 🚀"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void goNext()}
                  className="inline-flex items-center gap-2 rounded-[14px] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] px-7 py-[13px] text-[15px] font-extrabold text-[#1a0a02] shadow-[0_8px_24px_-8px_rgba(255,90,20,.55)] disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Continue →"}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right: live preview — desktop only */}
        <div className="fo-scroll hidden flex-[0_0_45%] flex-col items-center overflow-y-auto border-l border-white/[0.07] bg-[radial-gradient(120%_80%_at_80%_0%,rgba(255,90,20,.13),transparent_55%),#08080a] px-10 py-[46px] lg:flex">
          <CoachOnboardingPreview state={state} />
        </div>
      </div>

      {/* Mobile preview modal */}
      {showPreview ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border-soft bg-bg p-5">
            <CoachOnboardingPreview state={state} />
            <button
              type="button"
              onClick={() => setShowPreview(false)}
              className="mt-4 w-full rounded-xl border border-border-soft py-3 text-sm font-medium"
            >
              Close preview
            </button>
          </div>
        </div>
      ) : null}

      {/* Publish overlay — inserted in Task 5 */}
    </div>
  );
}
```

> **Note on step content:** The step 0–3 JSX above uses `<StepShell title="" subtitle="">` with empty strings because the heading is now rendered above (as `<h1>`). The `StepShell` component's `title` and `subtitle` are ignored — only its `children` wrapper div is needed. Steps 4–9 are added in Tasks 4 and 5.

- [ ] **Step 5: Remove the old `ArrowLeft`, `ArrowRight`, `Rocket` icon imports** (no longer used) and verify the file compiles:

```bash
cd apps/web && npx tsc --noEmit
```

Fix any unused-import errors before proceeding.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/app/globals.css \
        apps/web/src/components/coaching/CoachOnboarding.tsx
git commit -m "feat(onboarding): two-panel layout, top bar, progress segments"
```

---

## Task 4: Per-step UI updates (steps 4, 6, 7, 8)

**Files:**
- Modify: `apps/web/src/components/coaching/CoachOnboarding.tsx`

**Interfaces:**
- Consumes: `BEST_FOR_GROUPS`, `INCLUDES_GROUPS` from `./coachOnboardingShared`; `GroupedMultiChip` from `./coachOnboardingUi`

> **Note:** After Task 3's commit, steps 4–9 are temporarily absent from the return statement. The wizard will show blank content for those steps during development. Tasks 4 and 5 restore them. Do not test steps 4–9 until Task 5 is complete.

- [ ] **Step 1: Add missing imports to `CoachOnboarding.tsx`**

In the import from `./coachOnboardingShared`, add `BEST_FOR_GROUPS` and `INCLUDES_GROUPS`.
In the import from `./coachOnboardingUi`, add `GroupedMultiChip`.

```tsx
import {
  // ...existing imports...
  BEST_FOR_GROUPS,
  INCLUDES_GROUPS,
} from "./coachOnboardingShared";

import {
  // ...existing imports...
  GroupedMultiChip,
} from "./coachOnboardingUi";
```

- [ ] **Step 2: Re-add step 5 block (unchanged from original — no UI changes in step 5)**

Insert after the step 3 block (`{step === 3 ? (...) : null}`):

```tsx
{step === 5 ? (
  <StepShell title="" subtitle="">
    <Field label="Primary offer type" required>
      <ChipRow
        options={PRIMARY_OFFER_TYPES}
        value={offer.primary_offer_type || "program_checkins"}
        onPick={(v) => setOffer({ primary_offer_type: v })}
      />
    </Field>
    <Field label="Offer name" required>
      <input
        value={offer.offer_name || ""}
        onChange={(e) => setOffer({ offer_name: e.target.value })}
        placeholder="8-Week Muscle Builder"
        className={inputCls}
      />
    </Field>
    <Field label="Offer description" hint="Optional, public">
      <textarea
        value={offer.offer_description || ""}
        onChange={(e) => setOffer({ offer_description: e.target.value })}
        rows={3}
        placeholder="A structured training plan for building muscle with clear workouts, progression targets, and logging inside Fitfo."
        className={`${inputCls} resize-y`}
      />
    </Field>
    <Field label="Offer duration" hint="Optional, public">
      <ChipRow
        options={OFFER_DURATIONS.map((d) => ({ value: d, label: d }))}
        value={offer.offer_duration || ""}
        onPick={(v) => setOffer({ offer_duration: offer.offer_duration === v ? "" : v })}
      />
    </Field>
    <Field label="Coaching level" required>
      <ChipRow
        options={COACHING_LEVELS}
        value={offer.coaching_level || "weekly_checkins"}
        onPick={(v) => setOffer({ coaching_level: v })}
      />
    </Field>
  </StepShell>
) : null}
```

- [ ] **Step 3: Replace step 4 block**

Find the `{step === 4 ? (` block and replace it entirely with:

```tsx
{step === 4 ? (
  <StepShell title="" subtitle="">
    <Field label="Best for" required hint="Public">
      <GroupedMultiChip
        groups={BEST_FOR_GROUPS}
        selected={pub.best_for || []}
        onToggle={(v) =>
          toggleMulti(v, pub.best_for || [], (best_for) => setPublic({ best_for }))
        }
      />
    </Field>
    <Field label="Not best for" hint="Private by default">
      <MultiChip
        options={NOT_BEST_FOR}
        selected={priv.not_best_for || []}
        onToggle={(v) =>
          toggleMulti(v, priv.not_best_for || [], (not_best_for) =>
            setPrivate({ not_best_for }),
          )
        }
      />
    </Field>
    <ToggleField
      label="Show "not best for" on public page"
      checked={pub.show_not_best_for_publicly ?? false}
      onChange={(show_not_best_for_publicly) => setPublic({ show_not_best_for_publicly })}
    />
    <Field label="Client requirements" hint="Optional, public">
      <input
        value={pub.client_requirements || ""}
        onChange={(e) => setPublic({ client_requirements: e.target.value })}
        placeholder="Must have gym access and be able to train at least 4 days per week."
        className={inputCls}
      />
    </Field>
  </StepShell>
) : null}
```

- [ ] **Step 4: Replace step 6 block**

Find the `{step === 6 ? (` block and replace it entirely with:

```tsx
{step === 6 ? (
  <StepShell title="" subtitle="">
    <Field
      label="What's included"
      required
      hint={`${offer.includes?.length ?? 0} selected`}
    >
      <GroupedMultiChip
        groups={INCLUDES_GROUPS}
        selected={offer.includes || []}
        onToggle={(v) =>
          toggleMulti(v, offer.includes || [], (includes) => setOffer({ includes }))
        }
      />
    </Field>
    <Field label="Communication expectation" hint="Optional, public">
      <input
        value={offer.communication_expectation_public || ""}
        onChange={(e) => setOffer({ communication_expectation_public: e.target.value })}
        placeholder="Weekly check-ins and program updates inside Fitfo."
        className={inputCls}
      />
    </Field>
    <Field label="Communication rules" hint="Optional, private">
      <textarea
        value={priv.communication_rules_private || ""}
        onChange={(e) => setPrivate({ communication_rules_private: e.target.value })}
        rows={2}
        placeholder="I reply to check-ins every Sunday…"
        className={`${inputCls} resize-y`}
      />
    </Field>
  </StepShell>
) : null}
```

- [ ] **Step 5: Replace step 7 block — add private badge**

Find `{step === 7 ? (` and replace it with:

```tsx
{step === 7 ? (
  <StepShell title="" subtitle="">
    <div className="inline-flex items-center gap-1.5 self-start rounded-full border border-white/[0.08] bg-white/[0.05] px-3 py-1.5 text-[11.5px] font-medium text-text-muted">
      🔒 Private — only you and Fitfo see this
    </div>
    <Field label="Coach capacity" hint="Private">
      <ChipRow
        options={COACH_CAPACITY.map((c) => ({ value: c, label: c }))}
        value={priv.coach_capacity || ""}
        onPick={(v) => setPrivate({ coach_capacity: priv.coach_capacity === v ? "" : v })}
      />
    </Field>
    <Field label="Response time" hint="Private">
      <ChipRow
        options={RESPONSE_TIMES.map((r) => ({ value: r, label: r }))}
        value={priv.response_time || ""}
        onPick={(v) => setPrivate({ response_time: priv.response_time === v ? "" : v })}
      />
    </Field>
    <Field label="Check-in cadence" hint="Private">
      <ChipRow
        options={CHECK_IN_CADENCE.map((c) => ({ value: c, label: c }))}
        value={priv.check_in_cadence || ""}
        onPick={(v) => setPrivate({ check_in_cadence: v })}
      />
    </Field>
    <Field label="Check-in day" hint="Private">
      <ChipRow
        options={CHECK_IN_DAYS.map((d) => ({ value: d, label: d }))}
        value={priv.check_in_day || ""}
        onPick={(v) => setPrivate({ check_in_day: priv.check_in_day === v ? "" : v })}
      />
    </Field>
    <ToggleField
      label="Accepts client questions"
      checked={priv.accepts_questions ?? true}
      onChange={(accepts_questions) => setPrivate({ accepts_questions })}
    />
    <ToggleField
      label="Allows form checks"
      checked={priv.allows_form_checks ?? false}
      onChange={(allows_form_checks) => setPrivate({ allows_form_checks })}
    />
    <Field label="Nutrition support" hint="Private">
      <ChipRow
        options={NUTRITION_LEVELS.map((n) => ({ value: n, label: n }))}
        value={priv.nutrition_support_level || "None"}
        onPick={(v) => setPrivate({ nutrition_support_level: v })}
      />
    </Field>
    <Field label="Client red flags" hint="Private">
      <MultiChip
        options={CLIENT_RED_FLAGS}
        selected={priv.client_red_flags || []}
        onToggle={(v) =>
          toggleMulti(v, priv.client_red_flags || [], (client_red_flags) =>
            setPrivate({ client_red_flags }),
          )
        }
      />
    </Field>
    <Field label="Internal notes" hint="Private">
      <textarea
        value={priv.internal_notes || ""}
        onChange={(e) => setPrivate({ internal_notes: e.target.value })}
        rows={2}
        className={`${inputCls} resize-y`}
      />
    </Field>
  </StepShell>
) : null}
```

- [ ] **Step 6: Replace step 8 block — Fit Check as highlighted card**

Find `{step === 8 ? (` and replace it with:

```tsx
{step === 8 ? (
  <StepShell title="" subtitle="">
    {/* Enable toggle as highlighted card */}
    <div className="flex items-center justify-between gap-3 rounded-[14px] border border-[rgba(255,90,20,.25)] bg-[rgba(255,90,20,.07)] px-[18px] py-[15px]">
      <div>
        <p className="text-sm font-bold">Enable Fit Check</p>
        <p className="mt-0.5 text-[12.5px] text-text-muted">
          A short intake so you only get clients who fit.
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={fitCheck.enable_fit_check ?? true}
        onClick={() => setFitCheck({ enable_fit_check: !(fitCheck.enable_fit_check ?? true) })}
        className={`relative h-7 w-12 shrink-0 rounded-full transition ${
          (fitCheck.enable_fit_check ?? true) ? "bg-primary" : "bg-border-soft"
        }`}
      >
        <span
          className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition ${
            (fitCheck.enable_fit_check ?? true) ? "left-[22px]" : "left-0.5"
          }`}
        />
      </button>
    </div>

    {(fitCheck.enable_fit_check ?? true) ? (
      <>
        <Field
          label="Client questions"
          hint={`${(fitCheck.selected_questions?.length ?? DEFAULT_FIT_CHECK_QUESTIONS.length)} questions`}
        >
          <EditableList
            items={
              fitCheck.selected_questions?.length
                ? fitCheck.selected_questions
                : [...DEFAULT_FIT_CHECK_QUESTIONS]
            }
            onChange={(selected_questions) => setFitCheck({ selected_questions })}
            placeholder="Question…"
          />
        </Field>
        <ToggleField
          label="Require photos"
          checked={fitCheck.require_photos ?? false}
          onChange={(require_photos) => setFitCheck({ require_photos })}
        />
        <ToggleField
          label="Require weight"
          checked={fitCheck.require_weight ?? false}
          onChange={(require_weight) => setFitCheck({ require_weight })}
        />
        <ToggleField
          label="Require training history"
          checked={fitCheck.require_training_history ?? false}
          onChange={(require_training_history) => setFitCheck({ require_training_history })}
        />
        <ToggleField
          label="Require dieting history"
          checked={fitCheck.require_dieting_history ?? false}
          onChange={(require_dieting_history) => setFitCheck({ require_dieting_history })}
        />
      </>
    ) : null}
  </StepShell>
) : null}
```

- [ ] **Step 7: Type-check**

```bash
cd apps/web && npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/components/coaching/CoachOnboarding.tsx
git commit -m "feat(onboarding): grouped chips for best-for/includes, private badge, fit-check card"
```

---

## Task 5: Step 9 + publish success overlay + `StepShell` heading fix

**Files:**
- Modify: `apps/web/src/components/coaching/CoachOnboarding.tsx`
- Modify: `apps/web/src/components/coaching/coachOnboardingUi.tsx`

**Interfaces:**
- No new interfaces. Closes the loop on `published` state added in Task 3.

- [ ] **Step 1: Add step 9 block** (replacing the old `{step === 9 ? (` block, which had `CoachOnboardingPreview` inline and a "Preview public page" button)

```tsx
{step === 9 ? (
  <StepShell title="" subtitle="">
    <Field label="Pricing model" required>
      <ChipRow
        options={PRICING_MODELS}
        value={offer.pricing_model || "monthly"}
        onPick={(v) =>
          setOffer({
            pricing_model: v,
            price_cents: v === "free" || v === "application" ? 0 : offer.price_cents,
          })
        }
      />
    </Field>
    {isPaid ? (
      <Field label="Price" required>
        <div className="flex max-w-[240px] overflow-hidden rounded-xl border border-border-soft bg-surface-muted focus-within:border-primary">
          <span className="px-4 py-3 text-[18px] font-semibold text-text-muted">$</span>
          <input
            inputMode="decimal"
            value={((offer.price_cents ?? 0) / 100).toString()}
            onChange={(e) => {
              const n = parseFloat(e.target.value.replace(/[^0-9.]/g, "") || "0");
              setOffer({ price_cents: Math.round(n * 100) });
            }}
            className="min-w-0 flex-1 bg-transparent py-3 text-[18px] font-bold outline-none"
          />
          <span className="px-4 text-[13.5px] text-text-muted">
            {pricingSuffix(offer.pricing_model)}
          </span>
        </div>
      </Field>
    ) : null}
    <ToggleField
      label="Free trial"
      checked={offer.free_trial_enabled ?? false}
      onChange={(free_trial_enabled) => setOffer({ free_trial_enabled })}
    />
    <ToggleField
      label="Sample workout on offer page"
      checked={offer.sample_workout_enabled ?? true}
      onChange={(sample_workout_enabled) => setOffer({ sample_workout_enabled })}
    />
    <Field label="CTA text" required>
      <ChipRow
        options={CTA_OPTIONS}
        value={offer.cta_text || "take_fit_check"}
        onPick={(v) => setOffer({ cta_text: v })}
      />
    </Field>
  </StepShell>
) : null}
```

- [ ] **Step 2: Add the publish success overlay** at the very end of the return, just before the closing `</div>` of the outermost container (replacing the `{/* Publish overlay — inserted in Task 5 */}` comment):

```tsx
{published ? (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/[0.82] backdrop-blur-[8px]">
    <div className="max-w-[380px] px-6 text-center">
      <div className="relative mx-auto mb-[22px] h-24 w-24">
        <div
          className="absolute inset-[-10px] rounded-full border-2 border-[rgba(255,90,20,.3)] border-t-primary"
          style={{ animation: "fo-ring-spin 1.4s linear infinite" }}
        />
        <div
          className="flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] text-[44px] text-[#1a0a02] shadow-[0_16px_50px_-10px_rgba(255,90,20,.6)]"
          style={{ animation: "fo-check-pop 0.6s cubic-bezier(.22,1,.36,1) both" }}
        >
          ✓
        </div>
      </div>
      <h2 className="text-[28px] font-black tracking-[-0.5px]">
        You&apos;re live, {firstName}!
      </h2>
      <p className="mx-auto mt-3 max-w-[300px] text-[14.5px] leading-relaxed text-text-muted">
        Your coach page is published. Share your link and start taking clients.
      </p>
      <div className="mt-6 flex justify-center gap-2.5">
        <button
          type="button"
          onClick={() => setPublished(false)}
          className="rounded-[13px] border border-white/[0.14] bg-none px-[22px] py-3 text-sm font-semibold text-text-primary"
        >
          Back to edit
        </button>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(
              `https://fitfo.app/c/${state.publicProfile.handle}`,
            );
            onComplete();
          }}
          className="rounded-[13px] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] px-6 py-3 text-sm font-extrabold text-[#1a0a02]"
        >
          Copy my link
        </button>
      </div>
    </div>
  </div>
) : null}
```

- [ ] **Step 3: Fix `StepShell` to not render an empty `<h2>` and `<p>` when passed empty strings**

The new layout renders the `<h1>` heading and subtitle outside `StepShell`. Pass `title=""` and `subtitle=""` to suppress them. Update `StepShell` in `coachOnboardingUi.tsx` to skip rendering when empty:

```tsx
export function StepShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div>
      {title ? (
        <h2
          className="text-[28px] font-bold leading-tight tracking-[-0.5px] text-text-primary sm:text-[32px]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {title}
        </h2>
      ) : null}
      {subtitle ? (
        <p className="mt-2 text-[14.5px] leading-relaxed text-text-secondary">{subtitle}</p>
      ) : null}
      <div className="mt-7 flex flex-col gap-5">{children}</div>
    </div>
  );
}
```

- [ ] **Step 4: Type-check**

```bash
cd apps/web && npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 5: Verify with dev server**

```bash
cd apps/web && npm run dev
```

Open http://localhost:3000/coaching/dashboard. Log in as a coach without `onboarded_at`. Verify:
1. Two-panel layout fills screen; preview visible on right at `≥ 1024px`
2. Top bar shows logo, "Coach setup", auto-save dot, Exit button
3. Progress segments are clickable and advance the fill correctly
4. Step 4 shows grouped Best For chips with labeled sections
5. Step 6 shows grouped Includes chips
6. Step 7 shows the 🔒 private badge
7. Step 8 shows the orange Enable Fit Check card
8. Step 9 shows "Save draft" + "Publish coach page 🚀" buttons
9. Clicking "Publish coach page 🚀" shows the animated overlay
10. "Back to edit" dismisses the overlay
11. "Copy my link" writes to clipboard and exits
12. "Exit" in the top bar saves and exits
13. On `< 1024px`, right panel is hidden; "Preview" button appears in top bar

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/components/coaching/CoachOnboarding.tsx \
        apps/web/src/components/coaching/coachOnboardingUi.tsx
git commit -m "feat(onboarding): step 9 nav, publish overlay, StepShell heading fix"
```
