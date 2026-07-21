# Meal swapping logic

Ethan's meal plan + meal swapping code, extracted from his coaching app prototype and shared here for the FitFo team to reuse. Everything lives in one self-contained file: [`meal-swapping.jsx`](./meal-swapping.jsx) (React, no build step assumed — it was written for an in-browser Babel setup, so it ports to the Expo app or web with minimal changes).

## The model

**Meal database.** `MEAL_DB` holds a pool of meals per slot (breakfast, lunch, dinner, snack). Every meal carries `kcal` + `p/c/f` macros, an editable ingredient list (`ings`), a one-line `recipe`, and display `tags`. The plan shows exactly one meal per slot per day.

**Three swap paths per slot** (in `MealSlot`):
1. **Swap recipe** — cycles to the next meal in that slot's pool (`(idx + 1) % list.length`).
2. **Choose my own** — expands every alternate in the pool with its macros; the client picks one directly.
3. **Ingredient editing** — quantities and items are editable inline (add/remove rows) without changing the planned meal.

**Logging.** Each slot is logged explicitly ("Log this meal"). Consumed kcal/macros are the sum of logged slots plus any custom-logged foods (`CustomFood`, name + rough macros). Macro rings and the "kcal left" header render from that sum against the plan targets.

## Behaviors that matter (learned the hard way)

- **Swapping un-logs the slot.** `setMeal` calls `onLogged(false)`, so a client who swaps after logging must explicitly re-log the new meal — totals never silently count the wrong meal.
- **Analytics dedupe.** `meal_logged` fires once per slot per day regardless of how many swap/re-log cycles happen (`trackMealOnce` + a `tracked` map in storage).
- **Functional state updates.** A swap fires `onIdx()` then `onLogged(false)` back to back; both must use `setSlots(prev => ...)` or the second update clobbers the first. That was a real "swap does nothing" bug.
- **Per-day persistence.** All state (slot indices, logged flags, custom foods, check-in) persists under a `"meals-" + YYYY-MM-DD` key, so tab switches and reloads keep today's log and each new day starts clean with no reset job.
- **Coach-adjustable calorie target.** `getKcalTarget()` reads an override (set by the weekly-adjust flow or the coach) before falling back to the static plan target, so adjustments show up without a new plan push.

## Integrating

- Replace the `track()` stub with the real analytics client.
- Swap the `localStorage` `LS` helper for AsyncStorage / backend persistence as needed — the per-day-key shape (`{ slots, custom, tracked, checkin }`) carries over as-is.
- Styling is plain classNames (`card`, `slot`, `btn`, `ring`, ...) — restyle to the FitFo design system; no CSS is bundled here on purpose.
- `MEAL_DB` is seed data. The real version should come from the meal library / plan generator, filtered by the client's dietary preferences from intake (the prototype's intake quiz feeds a multi-select of restrictions for exactly this).
