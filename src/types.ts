export const SCHEMA_VERSION = "1.0" as const;

export interface MenuWarning {
  code: string;
  message: string;
  path?: string;
}

export interface MenuVariation {
  name: string;
  priceCents: number | null;
}

export interface AddonOption {
  name: string;
  priceCents: number | null;
}

export interface AddonGroup {
  name: string;
  required: boolean;
  min: number;
  max: number;
  options: AddonOption[];
}

export interface MenuItem {
  name: string;
  description?: string;
  /** Integer cents. Never a float. null = unreadable/unknown, see warnings. */
  priceCents: number | null;
  variations?: MenuVariation[];
  addonGroups?: AddonGroup[];
  tags?: string[];
}

export interface MenuCategory {
  name: string;
  description?: string;
  items: MenuItem[];
}

export interface MenuMeta {
  source: string;
  provider?: string;
  model?: string;
  extractedAt: string;
}

export interface Menu {
  schemaVersion: typeof SCHEMA_VERSION;
  restaurant?: { name: string };
  currency: string;
  categories: MenuCategory[];
  warnings: MenuWarning[];
  meta: MenuMeta;
}

export type InputKind = "text" | "image" | "pdf";

export interface ExtractInput {
  kind: InputKind;
  /** Full instruction prompt built by MenuForge (src/prompt.ts). */
  prompt: string;
  /** Raw menu text, when kind === "text". */
  text?: string;
  /** Base64 payload, when kind is "image" or "pdf". */
  dataBase64?: string;
  mimeType?: string;
}

/**
 * An AI provider adapter. Implementations receive a ready prompt plus the
 * payload and must return the model's raw text answer. API keys live inside
 * the adapter and must never be logged or included in errors.
 */
export interface Provider {
  name: string;
  model?: string;
  extract(input: ExtractInput): Promise<string>;
}

export type MenuFormat = "csv" | "xml" | "json" | "text" | "image" | "pdf";

export interface ForgeOptions {
  /** File name hint, used for format detection when input is a Buffer. */
  filename?: string;
  /** Force a format instead of detecting it. */
  format?: MenuFormat;
  /** AI provider instance (bring your own key inside it). */
  provider?: Provider;
  /** Convenience: build a built-in provider by name. */
  providerName?: "openai" | "deepseek" | "anthropic" | "gemini" | "mock";
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  currency?: string;
  /** Repair attempts when the model returns invalid JSON. Default 2. */
  maxRepairAttempts?: number;
  /** Hard cap for input size in bytes. Default 15 MB. */
  maxBytes?: number;
  /** Timeout for URL downloads and provider calls, ms. Default 60000. */
  timeoutMs?: number;
  /** Allow downloading from localhost/private hosts. Default false (SSRF guard). */
  allowPrivateUrls?: boolean;
  fetchFn?: typeof fetch;
}

export class ForgeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ForgeError";
    this.code = code;
  }
}
