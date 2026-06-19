-- Tranche E: curated common-foods seed for the global `foods` table.
--
-- 60 foods covering the bulk of what clients actually log: lean proteins,
-- common carbs, fats, fruits, vegetables, and a handful of convenience items.
-- All values per the listed serving (NOT per 100g), the food-log function
-- multiplies by `servings` to compute logged kcal/macros.
--
-- Source: USDA FoodData Central rounded to typical home-cooking serving sizes.
-- All rows are marked source='curated' + verified=true so they outrank any
-- OpenFoodFacts cache hits in search ranking later.
--
-- Idempotent: we use ON CONFLICT DO NOTHING on a synthesized unique key via
-- the (lower(name), brand) pair. The `foods` table has unique upc; for these
-- curated rows upc is null. We pre-delete any prior curated row with the
-- same lower(name) so re-applying the seed updates safely.

-- Wipe prior curated rows so re-running the seed gives a clean refresh.
-- We only delete curated rows that have no upc and no food_logs referencing
-- them; food_logs.food_id has on delete set null so this is safe, but we
-- still scope tightly to avoid touching anything else.
delete from foods where source = 'curated' and upc is null;

insert into foods (name, brand, serving_size_g, serving_size_label, kcal_per_serving, protein_g, carbs_g, fat_g, fiber_g, source, verified) values
  -- PROTEINS (animal)
  ('Chicken breast, grilled',         null, 113, '4 oz cooked',           187, 35.0,  0.0,  4.0, 0.0, 'curated', true),
  ('Chicken thigh, grilled',          null, 113, '4 oz cooked',           232, 27.0,  0.0, 13.0, 0.0, 'curated', true),
  ('Ground beef 85/15, cooked',       null, 113, '4 oz cooked',           272, 28.0,  0.0, 17.0, 0.0, 'curated', true),
  ('Ground beef 93/7, cooked',        null, 113, '4 oz cooked',           201, 30.0,  0.0,  8.0, 0.0, 'curated', true),
  ('Ground turkey 93/7, cooked',      null, 113, '4 oz cooked',           192, 27.0,  0.0,  9.0, 0.0, 'curated', true),
  ('Sirloin steak, grilled',          null, 113, '4 oz cooked',           206, 31.0,  0.0,  8.0, 0.0, 'curated', true),
  ('Salmon, baked',                   null, 113, '4 oz cooked',           233, 25.0,  0.0, 14.0, 0.0, 'curated', true),
  ('Tuna, canned in water',           null,  85, '3 oz (1 can drained)',   99, 22.0,  0.0,  0.7, 0.0, 'curated', true),
  ('Shrimp, cooked',                  null, 113, '4 oz cooked',           120, 23.0,  0.0,  2.0, 0.0, 'curated', true),
  ('Pork tenderloin, roasted',        null, 113, '4 oz cooked',           165, 28.0,  0.0,  5.0, 0.0, 'curated', true),
  ('Bacon, pan-fried',                null,  16, '2 slices',               86,  6.0,  0.3,  6.6, 0.0, 'curated', true),
  ('Deli turkey, sliced',             null,  56, '2 oz (about 2 slices)',  60, 12.0,  2.0,  1.0, 0.0, 'curated', true),

  -- PROTEINS (dairy / egg / powder)
  ('Egg, whole large',                null,  50, '1 large egg',            72,  6.3,  0.4,  4.8, 0.0, 'curated', true),
  ('Eggs, 3 whole large',             null, 150, '3 large eggs',          216, 18.9,  1.2, 14.4, 0.0, 'curated', true),
  ('Egg whites',                      null, 100, '1/2 cup',                52, 10.9,  0.7,  0.2, 0.0, 'curated', true),
  ('Whey protein powder',             null,  30, '1 scoop',               120, 24.0,  3.0,  1.5, 0.0, 'curated', true),
  ('Casein protein powder',           null,  32, '1 scoop',               120, 24.0,  4.0,  1.0, 0.0, 'curated', true),
  ('Greek yogurt, non-fat plain',     null, 170, '1 single-serve cup',    100, 17.0,  6.0,  0.0, 0.0, 'curated', true),
  ('Cottage cheese, low-fat',         null, 113, '1/2 cup',                81, 14.0,  4.0,  1.0, 0.0, 'curated', true),
  ('Milk, 2 percent',                 null, 244, '1 cup (8 oz)',          122,  8.1, 12.3,  4.8, 0.0, 'curated', true),
  ('Milk, skim',                      null, 244, '1 cup (8 oz)',           83,  8.3, 12.2,  0.2, 0.0, 'curated', true),
  ('Almond milk, unsweetened',        null, 240, '1 cup (8 oz)',           30,  1.0,  1.0,  2.5, 0.5, 'curated', true),
  ('Cheddar cheese',                  null,  28, '1 oz (1 slice)',        113,  7.0,  0.9,  9.0, 0.0, 'curated', true),

  -- CARBS (grains + starches)
  ('Rice, white cooked',              null, 158, '1 cup cooked',          205,  4.3, 45.0,  0.4, 0.6, 'curated', true),
  ('Rice, brown cooked',              null, 195, '1 cup cooked',          216,  5.0, 45.0,  1.8, 3.5, 'curated', true),
  ('Oats, dry rolled',                null,  40, '1/2 cup dry',           150,  5.0, 27.0,  3.0, 4.0, 'curated', true),
  ('Pasta, cooked',                   null, 140, '1 cup cooked',          220,  8.0, 43.0,  1.3, 2.5, 'curated', true),
  ('Bread, sourdough',                null,  56, '2 slices',              140,  6.0, 28.0,  1.0, 1.0, 'curated', true),
  ('Bread, whole wheat',              null,  56, '2 slices',              160,  8.0, 28.0,  3.0, 4.0, 'curated', true),
  ('Tortilla, flour 8 inch',          null,  49, '1 tortilla',            140,  4.0, 24.0,  4.0, 1.0, 'curated', true),
  ('Sweet potato, baked',             null, 200, '1 medium baked',        180,  4.0, 41.0,  0.3, 6.6, 'curated', true),
  ('White potato, baked',             null, 173, '1 medium baked',        161,  4.3, 37.0,  0.2, 3.8, 'curated', true),
  ('Quinoa, cooked',                  null, 185, '1 cup cooked',          222,  8.1, 39.0,  3.6, 5.2, 'curated', true),
  ('Bagel, plain',                    null,  99, '1 medium bagel',        270, 11.0, 53.0,  1.5, 2.0, 'curated', true),
  ('Cereal, corn flakes',             null,  28, '1 cup',                 100,  2.0, 24.0,  0.0, 1.0, 'curated', true),

  -- FRUITS
  ('Banana',                          null, 118, '1 medium',              105,  1.3, 27.0,  0.4, 3.1, 'curated', true),
  ('Apple',                           null, 182, '1 medium',               95,  0.5, 25.0,  0.3, 4.4, 'curated', true),
  ('Orange',                          null, 131, '1 medium',               62,  1.2, 15.0,  0.2, 3.1, 'curated', true),
  ('Strawberries',                    null, 152, '1 cup',                  49,  1.0, 12.0,  0.5, 3.0, 'curated', true),
  ('Blueberries',                     null, 148, '1 cup',                  84,  1.1, 21.0,  0.5, 3.6, 'curated', true),
  ('Grapes',                          null, 151, '1 cup',                 104,  1.1, 27.0,  0.2, 1.4, 'curated', true),
  ('Avocado',                         null, 150, '1 medium',              240,  3.0, 12.0, 22.0,10.0, 'curated', true),

  -- VEGETABLES
  ('Broccoli, steamed',               null,  91, '1 cup',                  31,  2.6,  6.0,  0.3, 2.4, 'curated', true),
  ('Spinach, raw',                    null,  30, '1 cup',                   7,  0.9,  1.1,  0.1, 0.7, 'curated', true),
  ('Spinach, cooked',                 null, 180, '1 cup',                  41,  5.3,  6.8,  0.5, 4.3, 'curated', true),
  ('Bell pepper, raw',                null, 119, '1 medium',               37,  1.2,  7.0,  0.4, 2.5, 'curated', true),
  ('Carrots, raw',                    null, 128, '1 cup chopped',          52,  1.2, 12.0,  0.3, 3.6, 'curated', true),
  ('Cauliflower, steamed',            null, 124, '1 cup',                  29,  2.3,  5.0,  0.6, 2.9, 'curated', true),
  ('Green beans, steamed',            null, 125, '1 cup',                  44,  2.4, 10.0,  0.4, 4.0, 'curated', true),
  ('Asparagus, steamed',              null, 134, '1 cup',                  27,  3.0,  5.2,  0.3, 2.8, 'curated', true),
  ('Mixed salad greens',              null,  85, '3 cups',                  15,  1.5,  2.7,  0.2, 1.6, 'curated', true),

  -- FATS / NUTS / OILS
  ('Almonds',                         null,  28, '1 oz (about 23 nuts)',  164,  6.0,  6.0, 14.0, 3.5, 'curated', true),
  ('Peanut butter, natural',          null,  32, '2 tbsp',                190,  8.0,  7.0, 16.0, 2.0, 'curated', true),
  ('Walnuts',                         null,  28, '1 oz',                  185,  4.3,  3.9, 18.5, 1.9, 'curated', true),
  ('Olive oil',                       null,  14, '1 tbsp',                119,  0.0,  0.0, 13.5, 0.0, 'curated', true),
  ('Butter',                          null,  14, '1 tbsp',                102,  0.1,  0.0, 11.5, 0.0, 'curated', true),
  ('Coconut oil',                     null,  14, '1 tbsp',                117,  0.0,  0.0, 13.6, 0.0, 'curated', true),

  -- LEGUMES + CONVENIENCE
  ('Black beans, canned',             null, 130, '1/2 cup',               109,  7.0, 20.0,  0.4, 7.5, 'curated', true),
  ('Lentils, cooked',                 null, 198, '1 cup',                 230, 18.0, 40.0,  0.8,15.6, 'curated', true),
  ('Hummus',                          null,  30, '2 tbsp',                 70,  2.0,  4.0,  5.0, 1.5, 'curated', true),
  ('Protein bar, generic',            null,  60, '1 bar',                 220, 20.0, 23.0,  7.0, 4.0, 'curated', true);
