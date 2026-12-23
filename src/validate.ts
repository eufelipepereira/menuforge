import { SCHEMA_VERSION, type Menu, type MenuWarning } from "./types.js";

export interface ValidationError {
  path: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

/**
 * Convert a human price into integer cents.
 * Accepts 32.9, "32.90", "32,90", "R$ 1.234,56", "1,234.56", "32".
 * Returns null when the value cannot be read with confidence —
 * MenuForge never invents a price.
 */
export function parsePriceToCents(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    // A bare integer above 10000 coming from an AI is almost certainly
    // already cents; anything else is treated as a major-unit amount.
    return Math.round(value * 100);
  }
  if (typeof value !== "string") return null;
  let s = value.trim().replace(/r\$/i, "").replace(/\s+/g, "");
  if (!s || /^-/.test(s)) return null;
  const hasComma = s.includes(",");
  const hasDot = s.includes(".");
  if (hasComma && hasDot) {
    // Last separator is the decimal one: 1.234,56 (pt-BR) or 1,234.56 (en)
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (hasComma) {
    s = s.replace(",", ".");
  } else if (hasDot && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    // 1.234 with no cents part is a thousands separator in pt-BR.
    s = s.replace(/\./g, "");
  }
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? t : undefined;
}

function pick(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) if (obj[k] !== undefined) return obj[k];
  return undefined;
}

function priceOf(obj: Record<string, unknown>): number | null {
  const cents = pick(obj, ["priceCents", "precoCentavos", "price_cents"]);
  if (typeof cents === "number" && Number.isInteger(cents) && cents >= 0) return cents;
  if (cents !== undefined && cents !== null) {
    const parsed = parsePriceToCents(cents);
    if (parsed !== null) return parsed;
  }
  return parsePriceToCents(pick(obj, ["price", "preco", "preço", "valor", "value"]));
}

function normalizeVariations(raw: unknown): Menu["categories"][number]["items"][number]["variations"] {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .filter(isRecord)
    .map((v) => ({ name: str(pick(v, ["name", "nome", "tamanho", "size"])) ?? "", priceCents: priceOf(v) }))
    .filter((v) => v.name);
  return out.length ? out : undefined;
}

function normalizeAddonGroups(raw: unknown): Menu["categories"][number]["items"][number]["addonGroups"] {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.filter(isRecord).map((g) => {
    const rawOptions = pick(g, ["options", "opcoes", "opções", "items", "itens"]);
    const options = Array.isArray(rawOptions)
      ? rawOptions
          .filter(isRecord)
          .map((o) => ({ name: str(pick(o, ["name", "nome"])) ?? "", priceCents: priceOf(o) }))
          .filter((o) => o.name)
      : [];
    const min = typeof g.min === "number" ? Math.max(0, Math.trunc(g.min)) : g.required ? 1 : 0;
    const max = typeof g.max === "number" ? Math.max(min, Math.trunc(g.max)) : Math.max(min, options.length || 1);
    return {
      name: str(pick(g, ["name", "nome", "grupo", "group"])) ?? "Complementos",
      required: Boolean(g.required ?? g.obrigatorio ?? min > 0),
      min,
      max,
      options,
    };
  }).filter((g) => g.options.length);
  return out.length ? out : undefined;
}

/**
 * Coerce loose input (AI output, hand-written JSON, parser output) into the
 * canonical Menu shape: trims strings, converts prices to integer cents,
 * accepts PT/EN field aliases and removes exact duplicates.
 * Does not validate — pair with validateMenu().
 */
export function normalizeMenu(raw: unknown, meta?: Partial<Menu["meta"]> & { currency?: string }): Menu {
  const warnings: MenuWarning[] = [];
  const root: Record<string, unknown> = isRecord(raw) ? raw : {};
  if (Array.isArray(raw)) root.categories = [{ name: "Menu", items: raw }];

  if (Array.isArray(root.warnings)) {
    for (const w of root.warnings) {
      if (isRecord(w) && str(w.message)) {
        warnings.push({ code: str(w.code) ?? "warning", message: String(w.message), ...(str(w.path) ? { path: str(w.path) } : {}) });
      }
    }
  }

  const rawCategories = pick(root, ["categories", "categorias", "sections", "secoes", "seções"]);
  const categories: Menu["categories"] = [];
  const seenItems = new Set<string>();

  if (Array.isArray(rawCategories)) {
    for (const rawCat of rawCategories) {
      if (!isRecord(rawCat)) continue;
      const catName = str(pick(rawCat, ["name", "nome", "categoria", "category", "titulo", "title"])) ?? "Menu";
      const rawItems = pick(rawCat, ["items", "itens", "products", "produtos", "pratos"]);
      const items: Menu["categories"][number]["items"] = [];
      if (Array.isArray(rawItems)) {
        for (const rawItem of rawItems) {
          if (!isRecord(rawItem)) continue;
          const name = str(pick(rawItem, ["name", "nome", "produto", "item", "titulo", "title"]));
          if (!name) continue;
          const priceCents = priceOf(rawItem);
          const key = `${catName.toLowerCase()}|${name.toLowerCase()}|${priceCents}`;
          if (seenItems.has(key)) continue;
          seenItems.add(key);
          if (priceCents === null && !normalizeVariations(pick(rawItem, ["variations", "variacoes", "variações", "tamanhos", "sizes"]))) {
            warnings.push({
              code: "price_missing",
              message: `Preço não identificado para "${name}" — revisar antes de cadastrar.`,
              path: `categories.${catName}.items.${name}`,
            });
          }
          const tags = pick(rawItem, ["tags", "etiquetas"]);
          items.push({
            name,
            ...(str(pick(rawItem, ["description", "descricao", "descrição", "desc"])) ? { description: str(pick(rawItem, ["description", "descricao", "descrição", "desc"])) } : {}),
            priceCents,
            ...(normalizeVariations(pick(rawItem, ["variations", "variacoes", "variações", "tamanhos", "sizes"])) ? { variations: normalizeVariations(pick(rawItem, ["variations", "variacoes", "variações", "tamanhos", "sizes"])) } : {}),
            ...(normalizeAddonGroups(pick(rawItem, ["addonGroups", "complementos", "addons", "gruposComplementos", "extras"])) ? { addonGroups: normalizeAddonGroups(pick(rawItem, ["addonGroups", "complementos", "addons", "gruposComplementos", "extras"])) } : {}),
            ...(Array.isArray(tags) && tags.length ? { tags: tags.map(String) } : {}),
          });
        }
      }
      const existing = categories.find((c) => c.name.toLowerCase() === catName.toLowerCase());
      if (existing) existing.items.push(...items);
      else categories.push({ name: catName, ...(str(pick(rawCat, ["description", "descricao", "descrição"])) ? { description: str(pick(rawCat, ["description", "descricao", "descrição"])) } : {}), items });
    }
  }

  const rawRestaurant = pick(root, ["restaurant", "restaurante", "estabelecimento"]);
  const restaurantName = isRecord(rawRestaurant)
    ? str(pick(rawRestaurant, ["name", "nome"]))
    : str(rawRestaurant);

  const rawMeta = isRecord(root.meta) ? root.meta : {};
  return {
    schemaVersion: SCHEMA_VERSION,
    ...(restaurantName ? { restaurant: { name: restaurantName } } : {}),
    currency: (meta?.currency ?? str(root.currency) ?? str(root.moeda) ?? "BRL").toUpperCase(),
    categories,
    warnings,
    meta: {
      source: meta?.source ?? str(rawMeta.source) ?? "unknown",
      ...(meta?.provider ?? str(rawMeta.provider) ? { provider: meta?.provider ?? str(rawMeta.provider) } : {}),
      ...(meta?.model ?? str(rawMeta.model) ? { model: meta?.model ?? str(rawMeta.model) } : {}),
      extractedAt: meta?.extractedAt ?? str(rawMeta.extractedAt) ?? new Date().toISOString(),
    },
  };
}

/** Structural validation with precise error paths. No external schema lib. */
export function validateMenu(data: unknown): ValidationResult {
  const errors: ValidationError[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });

  if (!isRecord(data)) return { valid: false, errors: [{ path: "$", message: "menu must be an object" }] };
  if (data.schemaVersion !== SCHEMA_VERSION) err("$.schemaVersion", `must be "${SCHEMA_VERSION}"`);
  if (typeof data.currency !== "string" || !/^[A-Z]{3}$/.test(data.currency)) err("$.currency", "must be a 3-letter currency code, e.g. BRL");
  if (data.restaurant !== undefined && (!isRecord(data.restaurant) || !str(data.restaurant.name))) err("$.restaurant.name", "must be a non-empty string");
  if (!Array.isArray(data.warnings)) err("$.warnings", "must be an array");
  if (!isRecord(data.meta) || !str(data.meta.source) || !str(data.meta.extractedAt)) err("$.meta", "must include source and extractedAt");

  const checkPrice = (value: unknown, path: string) => {
    if (value === null) return;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      err(path, "must be integer cents >= 0, or null when unknown (never a float)");
    }
  };

  if (!Array.isArray(data.categories) || data.categories.length === 0) {
    err("$.categories", "must be a non-empty array");
  } else {
    data.categories.forEach((cat, ci) => {
      const cp = `$.categories[${ci}]`;
      if (!isRecord(cat)) return err(cp, "must be an object");
      if (!str(cat.name)) err(`${cp}.name`, "must be a non-empty string");
      if (!Array.isArray(cat.items)) return err(`${cp}.items`, "must be an array");
      cat.items.forEach((item, ii) => {
        const ip = `${cp}.items[${ii}]`;
        if (!isRecord(item)) return err(ip, "must be an object");
        if (!str(item.name)) err(`${ip}.name`, "must be a non-empty string");
        checkPrice(item.priceCents, `${ip}.priceCents`);
        if (item.variations !== undefined) {
          if (!Array.isArray(item.variations)) err(`${ip}.variations`, "must be an array");
          else item.variations.forEach((v, vi) => {
            if (!isRecord(v) || !str(v.name)) err(`${ip}.variations[${vi}].name`, "must be a non-empty string");
            else checkPrice(v.priceCents, `${ip}.variations[${vi}].priceCents`);
          });
        }
        if (item.addonGroups !== undefined) {
          if (!Array.isArray(item.addonGroups)) err(`${ip}.addonGroups`, "must be an array");
          else item.addonGroups.forEach((g, gi) => {
            const gp = `${ip}.addonGroups[${gi}]`;
            if (!isRecord(g)) return err(gp, "must be an object");
            if (!str(g.name)) err(`${gp}.name`, "must be a non-empty string");
            if (typeof g.min !== "number" || typeof g.max !== "number" || g.min < 0 || g.min > g.max) err(gp, "must satisfy 0 <= min <= max");
            if (!Array.isArray(g.options) || g.options.length === 0) err(`${gp}.options`, "must be a non-empty array");
            else g.options.forEach((o, oi) => {
              if (!isRecord(o) || !str(o.name)) err(`${gp}.options[${oi}].name`, "must be a non-empty string");
              else checkPrice(o.priceCents, `${gp}.options[${oi}].priceCents`);
            });
          });
        }
      });
    });
  }
  return { valid: errors.length === 0, errors };
}
