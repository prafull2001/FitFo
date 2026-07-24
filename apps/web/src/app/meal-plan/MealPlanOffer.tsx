"use client";

import { Check, UtensilsCrossed } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { readDemoSession, writeDemoSession } from "@/components/demo/demoSession";
import { COLORS, COACH_GRADIENT } from "@/components/demo/demoTheme";
import { MEAL_PLAN_PRICE } from "@/lib/demoProgram";

/**
 * The meal plan add-on, on its own surface.
 *
 * Only the Upgrade button in the nutrition screen leads here. Taking it asks
 * the food rules, because this is the only part of the product that hands a
 * member food, and then hands back to the app with the add-on switched on.
 * Declining hands back with nothing changed.
 */

const WHAT_YOU_GET = [
  "Breakfast, lunch, dinner and a snack, written around the targets you already have",
  "Built to the food rules you give us on the next screen",
  "One-tap swaps on any meal, with the macros following the swap",
  "Every ingredient editable, so a portion change updates the numbers",
  "Recipes on the meals that need them",
] as const;

/** The food rules. Asked here, because only the written plan uses them. */
const FOOD_PATTERNS = [
  "No restrictions",
  "Vegetarian",
  "Vegan",
  "Pescatarian",
  "Halal",
  "Kosher",
  "Gluten-free",
  "Dairy-free",
];
const ALLERGENS = ["None", "Peanuts", "Tree nuts", "Shellfish", "Fish", "Eggs", "Dairy", "Soy"];
const DISLIKES = [
  "Fish",
  "Eggs",
  "Mushrooms",
  "Cottage cheese",
  "Greek yogurt",
  "Red meat",
  "Tofu",
  "Protein shakes",
  "Beans",
  "Nothing really",
];

export function MealPlanOffer() {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [patterns, setPatterns] = useState<string[]>(["No restrictions"]);
  const [allergens, setAllergens] = useState<string[]>(["None"]);
  const [dislikes, setDislikes] = useState<string[]>([]);

  const takeIt = useCallback(() => setAsking(true), []);
  const notNow = useCallback(() => router.push("/join"), [router]);

  /**
   * A 2:1 Coaching member already has the written nutrition in their
   * membership. Nothing on this page applies to them, so a direct visit
   * bounces straight back into the app instead of offering to sell them
   * something they own.
   */
  useEffect(() => {
    const session = readDemoSession();
    if (session?.offer === "coaching-3mo" || session?.offer === "coaching-monthly") {
      router.replace("/join");
    }
  }, [router]);

  /**
   * The rules go onto the member's own session, so the food they get back is
   * filtered by what they just said. Anyone without a session still lands in
   * the app: the rules are simply empty and nothing is filtered out.
   */
  const handOff = useCallback(() => {
    const session = readDemoSession();
    if (session) {
      writeDemoSession({
        ...session,
        config: { ...session.config, dietary: { patterns, allergens, dislikes } },
      });
    }
    router.push("/join?mealplan=on");
  }, [allergens, dislikes, patterns, router]);

  /** Multi-select where an "everything is fine" option clears the rest. */
  const toggle = (
    list: string[],
    setList: (v: string[]) => void,
    value: string,
    exclusive?: string,
  ) => {
    if (exclusive && value === exclusive) {
      setList([exclusive]);
      return;
    }
    const without = list.filter((v) => v !== exclusive);
    setList(without.includes(value) ? without.filter((v) => v !== value) : [...without, value]);
  };

  return (
    <main
      className="flex min-h-screen flex-col items-center px-4 py-10"
      style={{ background: COLORS.background }}
    >
      <div className="w-full max-w-[430px]">
        <div
          className="overflow-hidden rounded-[28px]"
          style={{ background: COLORS.surface, border: `1px solid ${COLORS.borderSoft}` }}
        >
          <div className="px-6 py-7" style={{ background: COACH_GRADIENT }}>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/25 px-3 py-1 text-[11px] font-black uppercase tracking-[0.14em] text-white">
              <UtensilsCrossed size={13} />
              Add-on
            </span>
            <h1 className="mt-3 text-[27px] font-black leading-[1.1] tracking-[-0.8px] text-white">
              A written week of meals, built to your targets.
            </h1>
            <p className="mt-2 text-[13.5px] font-medium leading-[19px] text-white/85">
              Your calories and macros are already set. This is the week of food that hits
              them, so you stop deciding.
            </p>
          </div>

          {asking ? (
            <div className="flex flex-col gap-5 px-6 py-6">
              <div>
                <p
                  className="text-[11px] font-bold uppercase tracking-[1.3px]"
                  style={{ color: COLORS.primary }}
                >
                  Your food rules
                </p>
                <h2
                  className="mt-1 text-[20px] font-black leading-[26px] tracking-[-0.5px]"
                  style={{ color: COLORS.textPrimary }}
                >
                  What should stay off your plate?
                </h2>
                <p className="mt-1 text-[12.5px] font-medium" style={{ color: COLORS.textMuted }}>
                  Jacob and Nuno write the week around these.
                </p>
              </div>

              <Field label="Anything you do not eat?">
                <MultiChips
                  options={FOOD_PATTERNS}
                  values={patterns}
                  onToggle={(v) => toggle(patterns, setPatterns, v, "No restrictions")}
                />
              </Field>
              <Field label="Allergies. Stuff that will actually mess you up.">
                <MultiChips
                  options={ALLERGENS}
                  values={allergens}
                  onToggle={(v) => toggle(allergens, setAllergens, v, "None")}
                />
              </Field>
              <Field label="Not eating it, no matter how good the macros are">
                <MultiChips
                  options={DISLIKES}
                  values={dislikes}
                  onToggle={(v) => toggle(dislikes, setDislikes, v, "Nothing really")}
                />
              </Field>

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={handOff}
                  className="flex h-12 w-full items-center justify-center rounded-full text-[15px] font-black transition-opacity active:opacity-90"
                  style={{ background: COLORS.primary, color: "#1A0A02" }}
                >
                  Add it · {MEAL_PLAN_PRICE}
                </button>
                <button
                  type="button"
                  onClick={notNow}
                  className="flex h-11 w-full items-center justify-center rounded-full text-[14px] font-bold"
                  style={{ color: COLORS.textMuted }}
                >
                  Not now
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-5 px-6 py-6">
              <div className="flex items-baseline gap-2">
                <span
                  className="text-[34px] font-black tracking-[-1px]"
                  style={{ color: COLORS.textPrimary }}
                >
                  {MEAL_PLAN_PRICE}
                </span>
                <span className="text-[13px] font-semibold" style={{ color: COLORS.textMuted }}>
                  on top of your membership, included for the rest of the month
                </span>
              </div>

              <ul className="flex flex-col gap-3">
                {WHAT_YOU_GET.map((line) => (
                  <li key={line} className="flex gap-2.5">
                    <span
                      className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full"
                      style={{ background: COLORS.primary }}
                    >
                      <Check size={12} strokeWidth={3} color="#fff" />
                    </span>
                    <span
                      className="text-[13.5px] font-medium leading-[19px]"
                      style={{ color: COLORS.textSecondary }}
                    >
                      {line}
                    </span>
                  </li>
                ))}
              </ul>

              <p
                className="rounded-2xl px-4 py-3 text-[12.5px] font-medium leading-[18px]"
                style={{
                  background: COLORS.surfaceMuted,
                  color: COLORS.textMuted,
                  border: `1px solid ${COLORS.borderSoft}`,
                }}
              >
                Your targets, the food log and every way of adding to it come with your
                membership either way. This is the written week of food on top of them.
              </p>

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={takeIt}
                  className="flex h-12 w-full items-center justify-center rounded-full text-[15px] font-black transition-opacity active:opacity-90"
                  style={{ background: COLORS.primary, color: "#1A0A02" }}
                >
                  Add it · {MEAL_PLAN_PRICE}
                </button>
                <button
                  type="button"
                  onClick={notNow}
                  className="flex h-11 w-full items-center justify-center rounded-full text-[14px] font-bold"
                  style={{ color: COLORS.textMuted }}
                >
                  Not now
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[13px] font-bold" style={{ color: COLORS.textPrimary }}>
        {label}
      </span>
      {children}
    </div>
  );
}

/** Wrapping multi-select, sized for long food labels. */
function MultiChips({
  options,
  values,
  onToggle,
}: {
  options: string[];
  values: string[];
  onToggle: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => {
        const active = values.includes(option);
        return (
          <button
            key={option}
            type="button"
            onClick={() => onToggle(option)}
            className="rounded-xl px-3 py-2 text-[12px] font-bold transition-colors"
            style={{
              background: active ? "rgba(255,111,34,0.16)" : COLORS.surfaceMuted,
              border: `1px solid ${active ? "rgba(255,111,34,0.5)" : COLORS.borderSoft}`,
              color: active ? COLORS.primaryBright : COLORS.textSecondary,
            }}
          >
            {option}
          </button>
        );
      })}
    </div>
  );
}
