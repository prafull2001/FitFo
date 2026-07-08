/**
 * POST /api/internal/meal-plan
 *
 * Thin, purpose-built recipe generation for fitfo-planner. Deliberately does
 * NOT reuse the full `/api/chat` graph (diagnostic-code search, vector
 * store, Instacart, flavor pairing, etc.) — this is a single constrained LLM
 * call that returns one recipe per requested meal slot as strict JSON.
 *
 * Auth: `X-Internal-API-Key` (server-to-server only, see lib/internal-api-auth.ts).
 *
 * Billing: by default generation is billed to this server's own
 * `OPENAI_API_KEY`. A caller may instead supply `X-Client-OpenAI-Key` to
 * have generations billed to their own OpenAI account (e.g. fitfo-planner
 * forwarding FitFo's key) — see `FITFO_OPENAI_API_KEY` in fitfo-planner.
 *
 * ─── Request body ──────────────────────────────────────────────────────────
 * {
 *   slots: [{ slot, target_calories, target_protein_g, target_carbs_g, target_fat_g }],
 *   restrictions?: string[],   // food restrictions / health conditions, free text
 *   allowlist?: string[]       // DB-resolvable ingredient names to bias generation toward
 * }
 *
 * ─── Response ───────────────────────────────────────────────────────────────
 * {
 *   recipes: [{ slot, name, ingredients: [{item, amount, unit}], instructions: string[], servings, macros_estimate? }]
 * }
 *
 * The caller (fitfo-planner) independently re-scores every ingredient
 * against Layer1 and repairs/regenerates on unresolved ingredients — this
 * route's own JSON validation is a first-pass sanity check, not the
 * authority on nutrition accuracy.
 */

import { NextRequest, NextResponse } from 'next/server';
import OpenAI from 'openai';
import { withInternalAuth } from '@/lib/internal-api-auth';
import { validateRecipeStructure } from '../../recipeValidation/recipeValidation';

interface SlotRequest {
  slot: string;
  target_calories: number;
  target_protein_g: number;
  target_carbs_g: number;
  target_fat_g: number;
}

interface MealPlanRequestBody {
  slots: SlotRequest[];
  restrictions?: string[];
  allowlist?: string[];
}

const DEFAULT_MODEL = process.env.CULIN_INTERNAL_MEAL_PLAN_MODEL || 'gpt-4.1-mini';
const MAX_SLOTS_PER_REQUEST = 12;

function isValidSlot(s: unknown): s is SlotRequest {
  if (!s || typeof s !== 'object') return false;
  const slot = s as Record<string, unknown>;
  return (
    typeof slot.slot === 'string' &&
    slot.slot.trim().length > 0 &&
    typeof slot.target_calories === 'number' &&
    typeof slot.target_protein_g === 'number' &&
    typeof slot.target_carbs_g === 'number' &&
    typeof slot.target_fat_g === 'number'
  );
}

function buildPrompt(body: MealPlanRequestBody): { system: string; user: string } {
  const restrictions = (body.restrictions || []).filter(Boolean);
  const allowlist = (body.allowlist || []).filter(Boolean);

  const system = [
    'You generate practical, tasty recipes for a fitness meal-planning API. Output ONLY valid JSON, no markdown, no commentary.',
    'Return exactly one recipe per requested slot, in the same order as the input, matching this shape:',
    '{"recipes":[{"slot":string,"name":string,"ingredients":[{"item":string,"amount":number,"unit":string}],"instructions":string[],"servings":number,"macros_estimate":{"calories":number,"protein_g":number,"carbs_g":number,"fat_g":number}}]}',
    allowlist.length > 0
      ? `Use ONLY ingredient names from this allowlist for every "item" field (pick the closest matching allowlist entry; do not invent new ingredient names): ${allowlist.join(', ')}.`
      : 'Use common, simple whole-food ingredient names (e.g. "chicken breast", "brown rice") rather than brand names or compound dish names.',
    restrictions.length > 0
      ? `Strictly respect these dietary restrictions / health conditions for every recipe: ${restrictions.join(', ')}.`
      : '',
    'Aim to approximately hit each slot\'s macro targets (within reason) by adjusting ingredient amounts, but prioritize using only allowed ingredient names over exact macro precision.',
    'Each recipe needs at least 3 instructions covering prep, cooking (with a method, time, and temperature where relevant), and finishing.',
  ]
    .filter(Boolean)
    .join('\n');

  const user = JSON.stringify({
    slots: body.slots.map((s) => ({
      slot: s.slot,
      target_calories: s.target_calories,
      target_protein_g: s.target_protein_g,
      target_carbs_g: s.target_carbs_g,
      target_fat_g: s.target_fat_g,
    })),
  });

  return { system, user };
}

function extractRecipes(content: string): any[] {
  let parsed: any;
  try {
    parsed = JSON.parse(content);
  } catch {
    // Defensive fallback: some models wrap JSON in prose despite instructions.
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('LLM response was not valid JSON');
    parsed = JSON.parse(match[0]);
  }
  const recipes = parsed?.recipes;
  if (!Array.isArray(recipes)) {
    throw new Error('LLM response missing "recipes" array');
  }
  return recipes;
}

async function generateRecipes(body: MealPlanRequestBody, apiKey: string): Promise<any[]> {
  const client = new OpenAI({ apiKey });
  const { system, user } = buildPrompt(body);

  const attempt = async () => {
    const completion = await client.chat.completions.create({
      model: DEFAULT_MODEL,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature: 0.7,
      response_format: { type: 'json_object' },
    });
    const content = completion.choices[0]?.message?.content;
    if (!content) throw new Error('LLM returned no content');
    return extractRecipes(content);
  };

  try {
    return await attempt();
  } catch (err) {
    console.warn('[internal/meal-plan] first generation attempt failed, retrying once:', err);
    return await attempt();
  }
}

function validSlotSet(slots: SlotRequest[]): Set<string> {
  return new Set(slots.map((s) => s.slot));
}

async function handler(request: NextRequest): Promise<NextResponse> {
  let body: MealPlanRequestBody;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!Array.isArray(body.slots) || body.slots.length === 0 || !body.slots.every(isValidSlot)) {
    return NextResponse.json(
      { error: '"slots" is required: array of {slot, target_calories, target_protein_g, target_carbs_g, target_fat_g}' },
      { status: 400 }
    );
  }
  if (body.slots.length > MAX_SLOTS_PER_REQUEST) {
    return NextResponse.json({ error: `Too many slots in one request (max ${MAX_SLOTS_PER_REQUEST})` }, { status: 400 });
  }

  // Caller-supplied key takes priority so per-tenant usage (e.g. FitFo) bills
  // to their own OpenAI account instead of ours; falls back to our own key.
  const apiKey = request.headers.get('x-client-openai-key') || process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error('[internal/meal-plan] OPENAI_API_KEY is not configured');
    return NextResponse.json({ error: 'Recipe generation is not configured on this server' }, { status: 503 });
  }

  let rawRecipes: any[];
  try {
    rawRecipes = await generateRecipes(body, apiKey);
  } catch (err) {
    console.error('[internal/meal-plan] generation failed:', err);
    return NextResponse.json({ error: 'Recipe generation failed' }, { status: 502 });
  }

  const requestedSlots = validSlotSet(body.slots);
  const validRecipes = rawRecipes.filter((r) => {
    if (!r || typeof r.slot !== 'string' || !requestedSlots.has(r.slot)) return false;
    return validateRecipeStructure(r);
  });

  if (validRecipes.length === 0) {
    return NextResponse.json({ error: 'No valid recipes could be generated for the requested slots' }, { status: 502 });
  }

  return NextResponse.json({ recipes: validRecipes }, { status: 200 });
}

export const POST = withInternalAuth(handler);
