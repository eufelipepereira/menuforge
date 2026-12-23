import type { ValidationError } from "./validate.js";

/**
 * The extraction prompt. Deliberately strict: the model is a transcriber,
 * not an author. Anything it cannot read becomes null + a warning.
 */
export function buildExtractionPrompt(currency = "BRL"): string {
  return `You are MenuForge, a menu transcription engine. Convert the restaurant menu provided into ONE JSON object matching exactly this shape:

{
  "schemaVersion": "1.0",
  "restaurant": { "name": "string (omit if not visible)" },
  "currency": "${currency}",
  "categories": [
    {
      "name": "category name as written",
      "description": "optional",
      "items": [
        {
          "name": "item name as written",
          "description": "ingredients/details as written (omit if absent)",
          "priceCents": 3290,
          "variations": [{ "name": "Grande", "priceCents": 5990 }],
          "addonGroups": [
            { "name": "Borda", "required": false, "min": 0, "max": 1,
              "options": [{ "name": "Catupiry", "priceCents": 800 }] }
          ],
          "tags": ["optional, e.g. vegano, picante, serve 2 pessoas"]
        }
      ]
    }
  ],
  "warnings": [{ "code": "price_unreadable", "message": "what you could not read and where" }]
}

Hard rules:
1. Reply with ONLY the JSON object. No markdown fences, no commentary.
2. Prices are INTEGER CENTS: "R$ 32,90" -> 3290, "32.90" -> 3290, "R$ 8" -> 800. Never a float, never a string.
3. NEVER invent a price, item, ingredient or addon. If a price is unreadable or absent, use null and add a warning. If text is ambiguous, transcribe your best reading and add a warning describing the doubt.
4. Sizes/flavors with different prices are "variations" of ONE item, not separate items. When an item has variations, its own priceCents is the smallest variation price (or null if none is readable).
5. Extras/addons ("adicional", "borda", "molho extra", "escolha até 3") are "addonGroups" with required/min/max inferred from the text ("escolha 1" -> required true, min 1, max 1; "até 3" -> min 0, max 3). Attach the group to the items it applies to; if it applies to a whole category, attach it to every item in that category.
6. Keep names and descriptions in the menu's original language, exactly as written. Do not translate, summarize or "improve" them.
7. Preserve the menu's category order and item order. Skip page numbers, phone numbers, addresses, promotions with no item, and decorative text.
8. Combo/kit items stay as single items with their components in the description.`;
}

export function buildRepairPrompt(previousAnswer: string, errors: ValidationError[]): string {
  const list = errors.map((e) => `- ${e.path}: ${e.message}`).join("\n");
  return `Your previous answer did not validate against the MenuForge schema. Fix ONLY the structural problems below, keeping every item, price and warning you already transcribed. Reply with ONLY the corrected JSON object, no markdown fences.

Validation errors:
${list}

Previous answer:
${previousAnswer}`;
}

/** Tolerantly pull a JSON object out of a model answer (fences, prose, etc.). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], trimmed];
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      /* try next candidate */
    }
  }
  throw new Error("model answer did not contain parseable JSON");
}
