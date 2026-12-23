import { normalizeMenu } from "../validate.js";
import type { Menu } from "../types.js";

/** JSON that is already structured: normalize aliases/prices and validate later. */
export function parseJsonMenu(text: string, meta?: Partial<Menu["meta"]> & { currency?: string }): Menu {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("input is not valid JSON");
  }
  return normalizeMenu(data, { source: "json", ...meta });
}
