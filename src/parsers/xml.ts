import { normalizeMenu, parsePriceToCents } from "../validate.js";
import type { Menu } from "../types.js";

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

/** Minimal XML parser: elements, attributes, text, CDATA, comments, self-closing tags. */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { tag: "#root", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  const tokenRe = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(xml)) !== null) {
    const [full, cdata, closeTag, openTag, attrText, selfClose, text] = m;
    const top = stack[stack.length - 1];
    if (cdata !== undefined) top.text += cdata;
    else if (closeTag) {
      // Pop until the matching tag (tolerant of minor malformation).
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === closeTag.toLowerCase()) { stack.length = i; break; }
      }
    } else if (openTag) {
      const attrs: Record<string, string> = {};
      const attrRe = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a: RegExpExecArray | null;
      while ((a = attrRe.exec(attrText ?? "")) !== null) {
        attrs[a[1].toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? "");
      }
      const node: XmlNode = { tag: openTag.toLowerCase(), attrs, children: [], text: "" };
      top.children.push(node);
      if (!selfClose) stack.push(node);
    } else if (text !== undefined) {
      top.text += decodeEntities(text);
    } else if (full.startsWith("<!--") || full.startsWith("<?") || full.startsWith("<!DOCTYPE")) {
      /* skipped */
    }
  }
  return root;
}

const CATEGORY_TAGS = new Set(["categoria", "category", "secao", "seção", "section", "grupo", "group"]);
const ITEM_TAGS = new Set(["item", "produto", "product", "prato", "dish", "pizza", "lanche", "bebida"]);
const NAME_TAGS = ["nome", "name", "titulo", "title"];
const DESC_TAGS = ["descricao", "descrição", "description", "desc", "ingredientes"];
const PRICE_TAGS = ["preco", "preço", "price", "valor", "value"];
const VARIATION_TAGS = new Set(["variacao", "variação", "variation", "tamanho", "size", "opcao", "opção", "option"]);
const ADDON_GROUP_TAGS = new Set(["complementos", "addons", "extras", "adicionais", "grupocomplemento", "addongroup"]);

function childText(node: XmlNode, tags: string[]): string | undefined {
  for (const child of node.children) {
    if (tags.includes(child.tag) && child.text.trim()) return child.text.trim();
  }
  for (const tag of tags) if (node.attrs[tag]) return node.attrs[tag];
  return undefined;
}

function findAll(node: XmlNode, tags: Set<string>, out: XmlNode[] = []): XmlNode[] {
  for (const child of node.children) {
    if (tags.has(child.tag)) out.push(child);
    else findAll(child, tags, out);
  }
  return out;
}

function itemFromNode(node: XmlNode): Record<string, unknown> | null {
  const name = childText(node, NAME_TAGS) ?? (node.text.trim() && !node.children.length ? node.text.trim() : undefined);
  if (!name) return null;

  const variations: { name: string; priceCents: number | null }[] = [];
  const addonGroups: unknown[] = [];
  for (const child of node.children) {
    if (VARIATION_TAGS.has(child.tag) || child.tag === "variacoes" || child.tag === "variações" || child.tag === "tamanhos") {
      const nodes = VARIATION_TAGS.has(child.tag) ? [child] : child.children;
      for (const v of nodes) {
        const vName = childText(v, NAME_TAGS) ?? v.attrs.tamanho ?? v.text.trim();
        if (vName) variations.push({ name: vName, priceCents: parsePriceToCents(childText(v, PRICE_TAGS)) });
      }
    }
    if (ADDON_GROUP_TAGS.has(child.tag)) {
      const options = child.children
        .filter((o) => VARIATION_TAGS.has(o.tag) || o.tag === "complemento" || o.tag === "addon" || o.tag === "extra")
        .map((o) => ({ name: childText(o, NAME_TAGS) ?? o.text.trim(), priceCents: parsePriceToCents(childText(o, PRICE_TAGS)) }))
        .filter((o) => o.name);
      if (options.length) {
        const min = Number(child.attrs.min ?? child.attrs.minimo ?? 0) || 0;
        const max = Number(child.attrs.max ?? child.attrs.maximo ?? 1) || 1;
        addonGroups.push({
          name: child.attrs.nome ?? child.attrs.name ?? childText(child, NAME_TAGS) ?? "Complementos",
          required: child.attrs.obrigatorio === "true" || child.attrs.required === "true" || min > 0,
          min,
          max: Math.max(min, max),
          options,
        });
      }
    }
  }

  const ownPrice = parsePriceToCents(childText(node, PRICE_TAGS));
  const variationPrices = variations.map((v) => v.priceCents).filter((p): p is number => p !== null);
  return {
    name,
    description: childText(node, DESC_TAGS),
    priceCents: ownPrice ?? (variationPrices.length ? Math.min(...variationPrices) : null),
    variations: variations.length ? variations : undefined,
    addonGroups: addonGroups.length ? addonGroups : undefined,
  };
}

/**
 * Deterministic XML menu parser — no AI, no cost. Heuristic tag mapping for
 * common PT/EN menu exports (categoria/item/nome/preco, category/product/...).
 * If your XML uses different tags, convert it to text and let a provider read
 * it, or open an issue with a sample.
 */
export function parseXmlMenu(xml: string, meta?: Partial<Menu["meta"]> & { currency?: string }): Menu {
  const root = parseXml(xml);
  const restaurantNode = findAll(root, new Set(["restaurante", "restaurant", "estabelecimento", "loja"]))[0];
  const restaurantName = restaurantNode ? childText(restaurantNode, NAME_TAGS) : undefined;

  const categoryNodes = findAll(root, CATEGORY_TAGS);
  let categories: { name: string; items: unknown[] }[];
  if (categoryNodes.length) {
    categories = categoryNodes.map((cat) => ({
      name: childText(cat, NAME_TAGS) ?? cat.attrs.nome ?? cat.attrs.name ?? "Menu",
      items: findAll(cat, ITEM_TAGS).map(itemFromNode).filter(Boolean),
    })).filter((c) => c.items.length);
  } else {
    const items = findAll(root, ITEM_TAGS).map(itemFromNode).filter(Boolean);
    categories = items.length ? [{ name: "Menu", items }] : [];
  }
  if (!categories.length) throw new Error("no menu items found in XML (unknown tag layout?)");
  return normalizeMenu(
    { ...(restaurantName ? { restaurant: { name: restaurantName } } : {}), categories },
    { source: "xml", ...meta },
  );
}
