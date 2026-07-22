import type { Metadata } from "next";

import { MealPlanOffer } from "./MealPlanOffer";

/**
 * The meal plan add-on offer.
 *
 * Reachable only from the Upgrade button inside the member app's nutrition
 * screen. Nothing on the marketing side links here, and it stays out of the
 * index so it never turns up on its own.
 */
export const metadata: Metadata = {
  title: "Meal plan · Jacob & Nuno",
  description:
    "A written week of meals, built to the targets you already have.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <MealPlanOffer />;
}
