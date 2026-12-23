import { normalizeMenu, parsePriceToCents } from "../validate.js";
import type { Menu } from "../types.js";

/** Split CSV text into rows of fields. Handles quotes, escaped quotes ("") and CRLF. */
export function splitCsv(text: string, delimiter?: string): string[][] {
  const delim = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field); field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

export function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const semis = (firstLine.match(/;/g) ?? []).length;
  const commas = (firstLine.match(/,/g) ?? []).length;
  const tabs = (firstLine.match(/\t/g) ?? []).length;
  if (tabs > semis && tabs > commas) return "\t";
  return semis >= commas ? ";" : ",";
}

function foldHeader(h: string): string {
  return h.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
}

const HEADER_ALIASES: Record<string, string[]> = {
  category: ["categoria", "category", "secao", "section", "grupo"],
  name: ["produto", "nome", "item", "name", "product", "prato", "titulo", "title"],
  description: ["descricao", "description", "desc", "ingredientes", "detalhes"],
  price: ["preco", "price", "valor", "value", "precovenda"],
  variations: ["variacoes", "variations", "tamanhos", "sizes", "opcoesdetamanho"],
  addons: ["complementos", "addons", "extras", "adicionais"],
  tags: ["tags", "etiquetas"],
};

/** "Pequena: 39,90 | Grande: 59,90" -> variations. Prices may use , or . */
export function parseVariationsCell(cell: string): { name: string; priceCents: number | null }[] {
  return cell
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const idx = part.lastIndexOf(":");
      if (idx < 0) return { name: part, priceCents: null };
      return { name: part.slice(0, idx).trim(), priceCents: parsePriceToCents(part.slice(idx + 1)) };
    })
    .filter((v) => v.name);
}

/** "Borda: Catupiry=8,00|Cheddar=9,00" -> one addon group (min 0, max 1). */
export function parseAddonsCell(cell: string) {
  const idx = cell.indexOf(":");
  if (idx < 0) return undefined;
  const name = cell.slice(0, idx).trim() || "Complementos";
  const options = cell
    .slice(idx + 1)
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const eq = part.lastIndexOf("=");
      if (eq < 0) return { name: part, priceCents: null };
      return { name: part.slice(0, eq).trim(), priceCents: parsePriceToCents(part.slice(eq + 1)) };
    })
    .filter((o) => o.name);
  if (!options.length) return undefined;
  return [{ name, required: false, min: 0, max: 1, options }];
}

/**
 * Deterministic CSV menu parser — no AI, no cost.
 * Headers are matched in PT or EN (categoria/produto/preco/descricao...).
 * Without a recognizable header row, columns are assumed to be
 * category;name;description;price.
 */
export function parseCsvMenu(text: string, meta?: Partial<Menu["meta"]> & { currency?: string }): Menu {
  const rows = splitCsv(text);
  if (!rows.length) throw new Error("CSV is empty");
  const header = rows[0].map(foldHeader);
  const colIndex: Record<string, number> = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = header.findIndex((h) => aliases.includes(h));
    if (idx >= 0) colIndex[field] = idx;
  }
  const hasHeader = colIndex.name !== undefined;
  const dataRows = hasHeader ? rows.slice(1) : rows;
  if (!hasHeader) Object.assign(colIndex, { category: 0, name: 1, description: 2, price: 3 });

  const categories = new Map<string, { name: string; items: unknown[] }>();
  for (const row of dataRows) {
    const get = (field: string) => (colIndex[field] !== undefined ? (row[colIndex[field]] ?? "").trim() : "");
    const name = get("name");
    if (!name) continue;
    const categoryName = get("category") || "Menu";
    if (!categories.has(categoryName)) categories.set(categoryName, { name: categoryName, items: [] });
    const variations = get("variations") ? parseVariationsCell(get("variations")) : undefined;
    const priceCents = parsePriceToCents(get("price")) ??
      (variations?.length ? Math.min(...variations.map((v) => v.priceCents ?? Infinity).filter(Number.isFinite), Infinity) : null);
    categories.get(categoryName)!.items.push({
      name,
      description: get("description") || undefined,
      priceCents: priceCents === Infinity ? null : priceCents,
      variations,
      addonGroups: get("addons") ? parseAddonsCell(get("addons")) : undefined,
      tags: get("tags") ? get("tags").split("|").map((t) => t.trim()).filter(Boolean) : undefined,
    });
  }
  return normalizeMenu({ categories: [...categories.values()] }, { source: "csv", ...meta });
}
