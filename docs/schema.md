# Canonical schema (version 1.0)

Machine-readable version: [`schema/menu.schema.json`](../schema/menu.schema.json) — also `npx menuforge schema`.
TypeScript types: `src/types.ts`. Runtime validator with error paths: `validateMenu()` in `src/validate.ts`.

## Shape

| Field | Type | Notes |
|---|---|---|
| `schemaVersion` | `"1.0"` | Bump = breaking change. Pin your importer to a version. |
| `restaurant.name` | string? | Omitted when not visible in the source. |
| `currency` | string | ISO 4217, default `BRL`. |
| `categories[]` | array | Menu order preserved. |
| `categories[].items[]` | array | |
| `items[].priceCents` | integer \| null | **Integer cents, never a float.** `null` = unreadable; see `warnings`. With variations, this is the smallest variation price. |
| `items[].variations[]` | `{name, priceCents}` | Sizes/flavors of the same item. |
| `items[].addonGroups[]` | `{name, required, min, max, options[]}` | "Escolha 1 borda" → `required: true, min: 1, max: 1`. "Até 3 adicionais" → `min: 0, max: 3`. |
| `items[].tags[]` | string[] | e.g. `vegano`, `picante`, `serve 2 pessoas`. |
| `warnings[]` | `{code, message, path?}` | Everything a human should review before publishing. |
| `meta` | `{source, provider?, model?, extractedAt}` | Provenance of the extraction. |

## Normalization

`normalizeMenu()` coerces loose input into the canonical shape:

- PT/EN aliases: `categorias/itens/nome/preco/descricao/complementos` ≡ `categories/items/name/price/description/addonGroups`.
- Prices: `"R$ 32,90"`, `"32.90"`, `"1.234,56"`, `32.9` → `3290`. Unreadable → `null` + `price_missing` warning.
- Strings trimmed; exact duplicate items (same category + name + price) removed; same-name categories merged.

## CSV mapping

Delimiter auto-detected (`,` `;` tab); quoted fields supported. Headers matched in PT or EN:

| Canonical | Accepted headers |
|---|---|
| category | `categoria`, `category`, `secao`, `section`, `grupo` |
| name | `produto`, `nome`, `item`, `name`, `product`, `prato`, `titulo` |
| description | `descricao`, `description`, `ingredientes` |
| price | `preco`, `price`, `valor` |
| variations | `variacoes`, `tamanhos`, `sizes` — cell format `Pequena: 39,90 \| Grande: 59,90` |
| addons | `complementos`, `addons`, `extras` — cell format `Borda: Catupiry=8,00\|Cheddar=9,00` (one group, min 0, max 1) |
| tags | `tags` — `vegano\|picante` |

No recognizable header row? Columns are assumed `category;name;description;price`.

## XML heuristics

Tags matched case-insensitively, PT or EN:

- Categories: `categoria`, `category`, `secao`, `section`, `grupo`
- Items: `item`, `produto`, `product`, `prato`, `dish`, `pizza`, `lanche`, `bebida`
- Fields: `nome/name`, `descricao/description`, `preco/price/valor` (element text or attribute)
- Variations: `variacoes > variacao`, `tamanhos > tamanho`
- Addon groups: `complementos` (attrs `nome`, `min`, `max`, `obrigatorio`) `> complemento`
- Restaurant: `restaurante/restaurant/estabelecimento > nome`

Unknown layouts throw instead of guessing. Send a sample of your export in an issue and we'll add the mapping.
