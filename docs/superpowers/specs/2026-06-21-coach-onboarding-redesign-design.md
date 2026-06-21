# Coach Onboarding Redesign

**Date:** 2026-06-21
**Source design:** `Coach Onboarding.dc.html` (project `fc79d94c-a1ef-4bfe-bea7-e5c17a5d149f`)
**Approach:** Option A — surgical in-place update, no logic changes

---

## Scope

Visual and layout overhaul of the 10-step coach onboarding wizard. All business logic, validation, data model, and API calls stay exactly as-is. Only the presentational layer changes.

**Files touched:**
- `apps/web/src/components/coaching/CoachOnboarding.tsx`
- `apps/web/src/components/coaching/CoachOnboardingPreview.tsx`
- `apps/web/src/components/coaching/coachOnboardingShared.ts`
- `apps/web/src/components/coaching/coachOnboardingUi.tsx`

---

## Section 1 — Layout & Shell

### Outer wrapper

Replace the current narrow-column container (`mx-auto max-w-xl px-5 py-8`) with a full-viewport layout:

```
div (height:100dvh, flex-col, overflow:hidden)
  ├── TopBar (flex-shrink:0, height:58px)
  └── div (flex-1, flex-row, min-height:0)
        ├── LeftPanel  (flex: 0 0 55%, overflow-y:auto)
        └── RightPanel (flex: 0 0 45%, overflow-y:auto, border-left)
```

On viewport widths below `lg` (1024px), the right panel is hidden and a "Preview" toggle button appears in the top bar to open the preview as a modal/sheet.

### Top bar

Sticky, `height:58px`, `border-bottom`, `backdrop-blur`:

- **Left:** Fitfo logo mark (orange square with "F") + "Fitfo" wordmark + `/` divider + "Coach setup" label
- **Right:** Pulsing green auto-save dot + "Saved as you go" text, then "Exit" button

**Exit behavior:** saves current progress (`persist(step)`) then calls `onComplete()`. Does not require validation to pass.

### Progress segments

Replace the single `<div>` progress bar with 10 individual `<button>` elements in a flex row with `gap:5px`. Each segment:
- `height:4px`, `flex:1`, `border-radius:999px`
- Active/completed steps: `bg-primary`; future steps: `bg-surface-muted`
- Clicking a segment calls `go(i)` — same logic as the design's `onClick` handlers
- Located inside the top bar area or directly below it (matches design placement inside left panel)

The "Step N of 10" label and "N% complete" text move to sit above the segments, inside the left panel (not the top bar).

---

## Section 2 — Live Preview (right panel)

`CoachOnboardingPreview.tsx` is rebuilt to match the design's detailed card. The `large` prop is removed — there is now only one preview variant, always shown in the right panel. The step-9 inline preview and the modal are removed from `CoachOnboarding.tsx`.

### Card structure

```
div (rounded-22px, border, bg-gradient 161619→0e0e10, overflow:hidden)
  Hero banner (height:74px, gradient orange)
  Body (padding 0 22px 22px, margin-top:-34px)
    Avatar (64×64, border-radius:18px, initials or photo, orange gradient)
    Display name (font-size:20px, font-weight:800)
    Handle / brand (font-size:13px, muted)
    Promise (font-size:15px, weight:500; muted placeholder color if empty)

    [if yearsCoaching || clientsHelped || yearsTraining]
      Stats row — up to 3 chips, each: big orange number + small label

    [if specialties.length]
      Specialty pills (rounded-full, subtle bg)

    [if certifications with content]
      Cert badges (orange tint, 🏅 icon)

    [if best_for.length]
      "Best for" section: ✓ checkmarks, up to 4 items

    [if client_requirements]
      Requirements note card (📋 icon)

    Offer card (rounded-16px, border):
      Dumbbell icon + offer name + meta (primaryResult · duration)
      [if includes.length] bullet list, first 5, "+ N more" if overflow
      [if fit check enabled] orange-tinted Fit Check badge

    Price row: big price label + CTA button (orange gradient)
```

Caption below card: "This is exactly what clients will see." (muted, centered, 11.5px)

The right panel also shows a `fitfo.app/c/[handle]` URL above the card.

---

## Section 3 — Step-specific UI changes

### Step 4 — Best For (grouped chips)

`BEST_FOR` in `coachOnboardingShared.ts` changes from a flat `readonly string[]` to a grouped structure:

```ts
export const BEST_FOR_GROUPS: readonly { label: string; items: readonly string[] }[] = [
  { label: "Experience level",    items: ["Beginners", "Intermediate lifters", "Advanced lifters"] },
  { label: "Main goal",           items: ["Muscle growth", "Fat loss", "Strength", "Consistency"] },
  { label: "Training setup",      items: ["Full gym access", "Home workouts", "Dumbbells only"] },
  { label: "Weekly commitment",   items: ["3 days/week", "4–5 days/week", "6 days/week"] },
  { label: "Coaching style",      items: ["People who want accountability", "People who want structure"] },
];
```

A new `GroupedMultiChip` component is added to `coachOnboardingUi.tsx`:
```tsx
function GroupedMultiChip({ groups, selected, onToggle, max? })
```
Renders each group as: uppercase section label (11px, tracking-wide, muted) + a `flex flex-wrap gap-2` chip row.

The flat `BEST_FOR` export is kept as an alias (derived from the groups) to avoid breaking any other consumers.

### Step 6 — Includes (grouped chips)

Same pattern. `INCLUDES_OPTIONS` in `coachOnboardingShared.ts` is supplemented with:

```ts
export const INCLUDES_GROUPS: readonly { label: string; items: readonly string[] }[] = [
  { label: "The program",            items: ["Workout plan", "Exercise videos", "Sets and reps", "Rest times", "Progression targets", "Form notes", "Sample workout"] },
  { label: "Tracking & coaching",    items: ["Workout logging", "Weekly check-ins", "Coach messages", "Coach broadcasts", "Form checks", "Program updates"] },
  { label: "Nutrition",              items: ["Nutrition guidance", "Grocery list", "Supplement guidance"] },
  { label: "Community",              items: ["Community access"] },
];
```

`GroupedMultiChip` is reused here. The flat `INCLUDES_OPTIONS` export is kept as an alias.

### Step 7 — Logistics (private badge)

Add a pill badge above the step content:
```
🔒 Private — only you and Fitfo see this
```
Styled as: `inline-flex`, `rounded-full`, `border`, subtle bg, muted text, 11.5px.

### Step 8 — Fit Check (highlighted enable toggle)

The Enable Fit Check `ToggleField` is replaced with an orange-accent card:
```
div (rounded-14px, border: 1px solid rgba(255,90,20,.25), bg: rgba(255,90,20,.07), padding 15px 18px)
  Left: "Enable Fit Check" title (14px, bold) + subtitle "A short intake so you only get clients who fit." (12.5px, muted)
  Right: existing toggle button
```

The rest of the step (questions list, require toggles) remain unchanged.

### Step 9 — Price & Publish nav

The `isFinal` nav button row changes to:
- **"Save draft"** — secondary button (border, no bg), calls `finish("draft")`
- **"Publish coach page 🚀"** — primary gradient button, calls `finish("published")`

The preview is no longer shown inline below the form on step 9 — it's already visible in the right panel at all times.

---

## Section 4 — Publish Success Overlay

After `finish("published")` resolves successfully, instead of immediately calling `onComplete()`, set a `published: boolean` state flag. While `published === true`, render a `position:fixed inset:0 z-50` overlay:

```
backdrop: rgba(0,0,0,.82) + backdrop-blur:8px

Center content (max-w:380px):
  Animated checkmark circle (spinning ring border + orange fill, ✓ inside, scale-pop animation)
  "You're live, [firstName]!" heading (28px, bold)
  Subtitle: "Your coach page is published. Share your link and start taking clients."
  Two buttons row:
    "Back to edit"  → setState({ published: false })
    "Copy my link"  → navigator.clipboard.writeText(`fitfo.app/c/${handle}`) then onComplete()
```

**Animations:**
- Outer ring: `rotate(360deg)` continuous, 1.4s linear
- Inner circle: scale from 0.85 → 1.04 → 1.0 + fade-in, 0.6s ease

Exit button (top bar) is unaffected by this state — it always saves and calls `onComplete()` directly.

---

## What does NOT change

- All step content (fields, inputs, labels, placeholders)
- Validation logic (`validateStep`)
- `persist()`, `goNext()`, `goBack()`, `finish()` functions
- API calls (`fetchCoachOnboarding`, `saveCoachOnboarding`, `updateCoachProfile`, `uploadCoachAvatar`)
- `CoachOnboardingWizardState` type and all hydrate/build payload helpers
- How `CoachDashboard` invokes `<CoachOnboarding>`
- The `draft` save path (no overlay, calls `onComplete()` immediately)
