/**
 * Local food list for the member app's food search.
 *
 * The phone app searches a live branded-food index; the web member app runs
 * fully client side, so it filters this list instead. Values are per the
 * serving shown and rounded the same way the app rounds them.
 */

export type DemoFood = {
  id: string;
  nm: string;
  brand?: string;
  serving: string;
  kcal: number;
  p: number;
  c: number;
  f: number;
};

export const FOOD_DB: DemoFood[] = [
  { id: "f1", nm: "Chicken breast, grilled", serving: "6 oz", kcal: 280, p: 53, c: 0, f: 6 },
  { id: "f2", nm: "Ground turkey, 93% lean", serving: "6 oz", kcal: 300, p: 45, c: 0, f: 13 },
  { id: "f3", nm: "Ground beef, 90% lean", serving: "6 oz", kcal: 340, p: 46, c: 0, f: 17 },
  { id: "f4", nm: "Sirloin steak", serving: "6 oz", kcal: 340, p: 50, c: 0, f: 15 },
  { id: "f5", nm: "Salmon fillet", serving: "6 oz", kcal: 350, p: 39, c: 0, f: 21 },
  { id: "f6", nm: "Tuna, canned in water", serving: "1 can", kcal: 120, p: 27, c: 0, f: 1 },
  { id: "f7", nm: "Shrimp, cooked", serving: "6 oz", kcal: 170, p: 36, c: 2, f: 2 },
  { id: "f8", nm: "Whole eggs", serving: "2 large", kcal: 143, p: 13, c: 1, f: 10 },
  { id: "f9", nm: "Egg whites", serving: "1 cup", kcal: 125, p: 26, c: 2, f: 0 },
  { id: "f10", nm: "Greek yogurt, nonfat", serving: "1 cup", kcal: 130, p: 22, c: 9, f: 0 },
  { id: "f11", nm: "Cottage cheese, lowfat", serving: "1 cup", kcal: 180, p: 24, c: 9, f: 5 },
  { id: "f12", nm: "Whey protein", brand: "Optimum Nutrition", serving: "1 scoop", kcal: 120, p: 24, c: 3, f: 1 },
  { id: "f13", nm: "Whole milk", serving: "1 cup", kcal: 150, p: 8, c: 12, f: 8 },
  { id: "f14", nm: "Almond milk, unsweetened", serving: "1 cup", kcal: 30, p: 1, c: 1, f: 3 },
  { id: "f15", nm: "Cheddar cheese", serving: "1 oz", kcal: 115, p: 7, c: 1, f: 9 },
  { id: "f16", nm: "White rice, cooked", serving: "1 cup", kcal: 205, p: 4, c: 45, f: 0 },
  { id: "f17", nm: "Brown rice, cooked", serving: "1 cup", kcal: 215, p: 5, c: 45, f: 2 },
  { id: "f18", nm: "Quinoa, cooked", serving: "1 cup", kcal: 220, p: 8, c: 39, f: 4 },
  { id: "f19", nm: "Rolled oats, dry", serving: "1/2 cup", kcal: 150, p: 5, c: 27, f: 3 },
  { id: "f20", nm: "Sweet potato, baked", serving: "1 medium", kcal: 160, p: 4, c: 37, f: 0 },
  { id: "f21", nm: "Potato, baked", serving: "1 medium", kcal: 160, p: 4, c: 37, f: 0 },
  { id: "f22", nm: "Whole wheat bread", serving: "2 slices", kcal: 160, p: 8, c: 28, f: 2 },
  { id: "f23", nm: "Bagel, plain", serving: "1 bagel", kcal: 280, p: 11, c: 55, f: 2 },
  { id: "f24", nm: "Pasta, cooked", serving: "1 cup", kcal: 220, p: 8, c: 43, f: 1 },
  { id: "f25", nm: "Black beans", serving: "1 cup", kcal: 220, p: 15, c: 40, f: 1 },
  { id: "f26", nm: "Banana", serving: "1 medium", kcal: 105, p: 1, c: 27, f: 0 },
  { id: "f27", nm: "Apple", serving: "1 medium", kcal: 95, p: 0, c: 25, f: 0 },
  { id: "f28", nm: "Blueberries", serving: "1 cup", kcal: 85, p: 1, c: 21, f: 0 },
  { id: "f29", nm: "Avocado", serving: "1/2 medium", kcal: 160, p: 2, c: 9, f: 15 },
  { id: "f30", nm: "Broccoli, steamed", serving: "1 cup", kcal: 55, p: 4, c: 11, f: 1 },
  { id: "f31", nm: "Mixed greens salad", serving: "2 cups", kcal: 20, p: 2, c: 4, f: 0 },
  { id: "f32", nm: "Peanut butter", serving: "2 tbsp", kcal: 190, p: 8, c: 7, f: 16 },
  { id: "f33", nm: "Almonds", serving: "1 oz", kcal: 165, p: 6, c: 6, f: 14 },
  { id: "f34", nm: "Olive oil", serving: "1 tbsp", kcal: 120, p: 0, c: 0, f: 14 },
  { id: "f35", nm: "Tofu, firm", serving: "8 oz", kcal: 180, p: 20, c: 5, f: 10 },
  { id: "f36", nm: "Protein bar", brand: "Quest", serving: "1 bar", kcal: 200, p: 21, c: 21, f: 8 },
  { id: "f37", nm: "Burrito bowl, chicken", brand: "Chipotle", serving: "1 bowl", kcal: 630, p: 45, c: 60, f: 21 },
  { id: "f38", nm: "Coffee, black", serving: "12 oz", kcal: 5, p: 0, c: 1, f: 0 },
];

/** Case-insensitive match on the food name and brand. */
export function searchFoods(query: string, limit = 12): DemoFood[] {
  const q = query.trim().toLowerCase();
  if (!q) return FOOD_DB.slice(0, limit);
  return FOOD_DB.filter((food) =>
    `${food.nm} ${food.brand ?? ""}`.toLowerCase().includes(q),
  ).slice(0, limit);
}
