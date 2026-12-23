# 🔥 MenuForge

**Turn any menu — PDF, photo or XML — into clean JSON.**

Every delivery platform, PDV and WhatsApp-commerce system hits the same wall when onboarding a restaurant: the menu exists as a PDF, a photo of a printed page, an XML export from a competitor, or a spreadsheet someone maintains by hand. MenuForge converts all of those into one canonical, versioned JSON — categories, items, descriptions, prices, size variations and addon groups with min/max rules — ready to insert into your database.

```jsonc
{
  "schemaVersion": "1.0",
  "restaurant": { "name": "Pizzaria Forno Alto" },
  "currency": "BRL",
  "categories": [{
    "name": "Pizzas Salgadas",
    "items": [{
      "name": "Pizza Margherita",
      "description": "Molho de tomate, mussarela e manjericão fresco",
      "priceCents": 3990,
      "variations": [
        { "name": "Pequena", "priceCents": 3990 },
        { "name": "Grande", "priceCents": 5990 }
      ]
    }]
  }],
  "warnings": [],
  "meta": { "source": "cardapio.pdf", "provider": "anthropic", "extractedAt": "2026-01-01T00:00:00.000Z" }
}
```

## Philosophy

- **Deterministic first, AI second.** CSV, XML and JSON are parsed locally — free, instant, no API key. AI (with *your* key) is used only where structure is missing: PDF, photos and free text.
- **Never invent a price.** Prices are integer cents (`priceCents`), never floats. Anything unreadable becomes `null` plus a structured `warning` for a human to review before publishing. A wrong price in production costs more than a missing one.
- **Validated, with a repair loop.** Model answers are extracted tolerantly (markdown fences, prose), normalized (PT/EN field aliases, `"R$ 32,90"` → `3290`), validated against the schema, and sent back for repair with the exact validation errors when they don't conform.
- **BYOK.** You bring your own OpenAI / DeepSeek / Anthropic / Gemini key via environment variable. Keys are never logged or included in errors. Zero runtime dependencies — just Node ≥ 18 and `fetch`.

## Install

```bash
npm install menuforge
```

MenuForge is ESM-only (`"type": "module"`): modern Node, bundlers and TypeScript consume it natively, and the canonical schema ships as JSON Schema (`menuforge/schema`) for non-JS stacks. Need it from PHP/Python/Ruby? The HTTP server + Docker image is on the roadmap — the JSON contract already is the API.

## Library usage

```ts
import { forgeMenu } from "menuforge";

// Deterministic formats: no key, no cost
const fromXml = await forgeMenu("cardapio.xml");
const fromCsv = await forgeMenu("https://example.com/menu.csv");

// PDF / photo / free text: your key, from the environment
process.env.ANTHROPIC_API_KEY = "..."; // or set it in your shell
const fromPdf = await forgeMenu("cardapio.pdf", { providerName: "anthropic" });
const fromPhoto = await forgeMenu(buffer, { filename: "foto.jpg", providerName: "openai" });
const fromText = await forgeMenu(pastedMenuText, { format: "text", providerName: "deepseek" });

for (const category of fromPdf.categories) {
  for (const item of category.items) {
    // item.priceCents is integer cents or null; check fromPdf.warnings first
  }
}
```

Measure extraction quality against a human-verified golden menu:

```ts
import { scoreExtraction } from "menuforge";
const score = scoreExtraction(goldenMenu, extractedMenu);
// { precision, recall, f1, priceAccuracy, categoryRecall, missingItems, extraItems }
```

## CLI

```bash
npx menuforge demo                                   # offline demo with fictional data
npx menuforge convert cardapio.xml --out menu.json   # deterministic, no key
npx menuforge convert cardapio.pdf --provider anthropic --out menu.json
npx menuforge convert foto.jpg --provider openai --model gpt-4.1-mini
npx menuforge validate menu.json
npx menuforge schema                                 # print the JSON Schema
```

## Providers

| Provider | Env var | Text | Image | PDF |
|---|---|---|---|---|
| `openai` (and any OpenAI-compatible `baseUrl`) | `OPENAI_API_KEY` | ✅ | ✅ vision models | — |
| `deepseek` | `DEEPSEEK_API_KEY` | ✅ | — | — |
| `anthropic` | `ANTHROPIC_API_KEY` | ✅ | ✅ | ✅ native |
| `gemini` | `GEMINI_API_KEY` | ✅ | ✅ | ✅ native |
| `mock` | — | deterministic canned answers for tests/demos | | |

See [docs/providers.md](docs/providers.md) for models, custom base URLs and writing your own adapter (it's one interface). See [docs/schema.md](docs/schema.md) for the full canonical schema, CSV column mapping and XML tag heuristics.

## Input formats

- **CSV/TSV** — `,`/`;`/tab auto-detected, quoted fields, PT/EN headers (`categoria;produto;descricao;preco`, variations as `Pequena: 39,90 | Grande: 59,90`, addons as `Borda: Catupiry=8,00|Cheddar=9,00`).
- **XML** — heuristic tag mapping for common PT/EN exports (`categoria/item/nome/preco`, `category/product/name/price`, variations and addon groups with min/max).
- **JSON** — already-structured menus are normalized (aliases, string prices) and validated.
- **PDF / image / text** — AI extraction with the strict transcription prompt in `src/prompt.ts`.
- **URL** — any of the above over http(s), with size cap, timeout and an SSRF guard that refuses localhost/private addresses by default. If you expose MenuForge as a service, keep that guard on and add your own allowlist/rate limits.

## Limitations (honest ones)

- Scanned PDFs and blurry photos are only as good as the vision model you pick; always review `warnings` before publishing a menu.
- DeepSeek is text-only; OpenAI-compatible endpoints don't take PDF here — use Anthropic/Gemini for native PDF or render pages to images.
- The XML heuristics cover common tag layouts, not every proprietary export. Unknown layouts fail loudly instead of guessing.
- MenuForge transcribes; it does not decide business rules (delivery fees, opening hours, promotions are out of scope for schema 1.0).

## Roadmap

- HTTP server + Docker image (call it from PHP/Python/anything)
- Local OCR fallback for images
- More deterministic importers (iFood/Anota AI-style exports) — samples welcome
- Diff mode: re-forge a menu and report what changed

## Development

```bash
npm install
npm test     # build + node:test suite (mocked providers, no network, no keys)
npm run demo
```

## 🇧🇷 Em português

MenuForge nasceu de um sistema real de migração de cardápios: o estabelecimento subia PDF, foto ou link XML e o cardápio entrava estruturado no banco — categorias, complementos, produtos e preços. Esta é a recriação aberta e robusta dessa lógica, para qualquer dev plugar no seu sistema de delivery, PDV ou atendimento no WhatsApp. CSV/XML/JSON são convertidos localmente, sem custo; PDF, foto e texto usam a **sua** chave de IA (OpenAI, DeepSeek, Claude ou Gemini). Preço sempre em centavos inteiros, nunca inventado: o que não der para ler vira `null` + aviso para revisar. Rode `npx menuforge demo` para ver funcionando offline.

## License

MIT © Felipe Pereira
