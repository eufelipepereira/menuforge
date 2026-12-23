import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";
import {
  ForgeError,
  type ForgeOptions,
  type Menu,
  type MenuFormat,
  type Provider,
} from "./types.js";
import { normalizeMenu, validateMenu } from "./validate.js";
import { parseCsvMenu } from "./parsers/csv.js";
import { parseXmlMenu } from "./parsers/xml.js";
import { parseJsonMenu } from "./parsers/json.js";
import { assertTextNeedsProvider } from "./parsers/text.js";
import { buildExtractionPrompt, buildRepairPrompt, extractJson } from "./prompt.js";
import { OpenAICompatibleProvider } from "./providers/openai-compatible.js";
import { AnthropicProvider } from "./providers/anthropic.js";
import { GeminiProvider } from "./providers/gemini.js";
import { MockProvider } from "./providers/mock.js";

const DEFAULT_MAX_BYTES = 15 * 1024 * 1024;

export function createProvider(name: NonNullable<ForgeOptions["providerName"]>, options: ForgeOptions = {}): Provider {
  const providerOptions = {
    apiKey: options.apiKey,
    model: options.model,
    baseUrl: options.baseUrl,
    timeoutMs: options.timeoutMs,
    fetchFn: options.fetchFn,
  };
  switch (name) {
    case "openai": return new OpenAICompatibleProvider("openai", providerOptions);
    case "deepseek": return new OpenAICompatibleProvider("deepseek", providerOptions);
    case "anthropic": return new AnthropicProvider(providerOptions);
    case "gemini": return new GeminiProvider(providerOptions);
    case "mock": return new MockProvider();
  }
}

const EXT_FORMAT: Record<string, MenuFormat> = {
  ".csv": "csv", ".tsv": "csv", ".xml": "xml", ".json": "json",
  ".txt": "text", ".md": "text", ".pdf": "pdf",
  ".jpg": "image", ".jpeg": "image", ".png": "image", ".webp": "image", ".gif": "image",
};

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
  ".webp": "image/webp", ".gif": "image/gif", ".pdf": "application/pdf",
};

export function detectFormat(filename: string | undefined, head: Buffer): MenuFormat {
  const ext = filename ? extname(filename).toLowerCase() : "";
  if (EXT_FORMAT[ext]) return EXT_FORMAT[ext];
  if (head.subarray(0, 4).toString("latin1") === "%PDF") return "pdf";
  if (head[0] === 0xff && head[1] === 0xd8) return "image";
  if (head[0] === 0x89 && head[1] === 0x50) return "image";
  const text = head.toString("utf8").trimStart();
  if (text.startsWith("{") || text.startsWith("[")) return "json";
  if (text.startsWith("<")) return "xml";
  return "text";
}

function assertPublicUrl(url: URL, allowPrivate: boolean): void {
  if (allowPrivate) return;
  const host = url.hostname.toLowerCase();
  const privateHost =
    host === "localhost" || host.endsWith(".local") || host === "::1" ||
    /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^169\.254\./.test(host) || host === "0.0.0.0";
  if (privateHost) {
    throw new ForgeError(
      "private_url_blocked",
      "Refusing to download from a private/localhost address (SSRF guard). Pass allowPrivateUrls: true only for trusted inputs.",
    );
  }
}

async function download(urlText: string, options: ForgeOptions): Promise<{ buffer: Buffer; filename: string }> {
  const url = new URL(urlText);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ForgeError("bad_url", "Only http(s) URLs are supported");
  }
  assertPublicUrl(url, Boolean(options.allowPrivateUrls));
  const fetchFn = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 60000);
  try {
    const response = await fetchFn(url, { signal: controller.signal, redirect: "follow" });
    if (!response.ok) throw new ForgeError("download_failed", `Download failed with HTTP ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    const filename = decodeURIComponent(url.pathname.split("/").pop() ?? "menu");
    return { buffer, filename };
  } catch (e) {
    if (e instanceof ForgeError) throw e;
    throw new ForgeError("download_failed", "Could not download the menu URL");
  } finally {
    clearTimeout(timer);
  }
}

async function resolveInput(
  input: string | Buffer,
  options: ForgeOptions,
): Promise<{ buffer: Buffer; filename?: string; source: string }> {
  if (Buffer.isBuffer(input)) {
    return { buffer: input, filename: options.filename, source: options.filename ?? "buffer" };
  }
  if (/^https?:\/\//i.test(input)) {
    const { buffer, filename } = await download(input, options);
    return { buffer, filename: options.filename ?? filename, source: input };
  }
  try {
    const info = await stat(input);
    if (info.isFile()) {
      return { buffer: await readFile(input), filename: options.filename ?? input, source: input };
    }
  } catch {
    /* not a file: treat the string itself as menu text */
  }
  return { buffer: Buffer.from(input, "utf8"), filename: options.filename, source: "text" };
}

/**
 * Convert any menu into the canonical MenuForge JSON.
 *
 * Deterministic formats (CSV/XML/JSON) are parsed locally for free.
 * PDF, photos and free text go to the AI provider you supply (BYOK),
 * with schema validation and an automatic repair loop.
 */
export async function forgeMenu(input: string | Buffer, options: ForgeOptions = {}): Promise<Menu> {
  const { buffer, filename, source } = await resolveInput(input, options);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (buffer.length > maxBytes) {
    throw new ForgeError("input_too_large", `Input is ${buffer.length} bytes; limit is ${maxBytes}. Raise maxBytes if this menu is really that big.`);
  }
  const format = options.format ?? detectFormat(filename, buffer.subarray(0, 512));
  const meta = { source, currency: options.currency };

  let menu: Menu;
  if (format === "csv") menu = parseCsvMenu(buffer.toString("utf8"), meta);
  else if (format === "xml") menu = parseXmlMenu(buffer.toString("utf8"), meta);
  else if (format === "json") menu = parseJsonMenu(buffer.toString("utf8"), meta);
  else menu = await forgeWithProvider(buffer, format, filename, source, options);

  const { valid, errors } = validateMenu(menu);
  if (!valid) {
    throw new ForgeError(
      "invalid_menu",
      `Extracted menu did not validate: ${errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`,
    );
  }
  return menu;
}

async function forgeWithProvider(
  buffer: Buffer,
  format: MenuFormat,
  filename: string | undefined,
  source: string,
  options: ForgeOptions,
): Promise<Menu> {
  const provider = options.provider ?? (options.providerName ? createProvider(options.providerName, options) : undefined);
  if (!provider) {
    if (format === "text") assertTextNeedsProvider();
    throw new ForgeError(
      "provider_required",
      `${format === "pdf" ? "PDF" : "Image"} menus need an AI provider with vision. Pass provider/providerName with your own API key ` +
        "(OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY; DeepSeek is text-only).",
    );
  }

  const ext = filename ? extname(filename).toLowerCase() : "";
  const kind = format === "pdf" ? "pdf" : format === "image" ? "image" : "text";
  const basePrompt = buildExtractionPrompt(options.currency ?? "BRL");
  const payload = {
    kind,
    text: kind === "text" ? buffer.toString("utf8") : undefined,
    dataBase64: kind === "text" ? undefined : buffer.toString("base64"),
    mimeType: MIME_BY_EXT[ext] ?? (kind === "pdf" ? "application/pdf" : "image/jpeg"),
  } as const;

  const maxRepairs = options.maxRepairAttempts ?? 2;
  let answer = await provider.extract({ ...payload, prompt: basePrompt });

  for (let attempt = 0; ; attempt++) {
    let parsed: unknown;
    let errors: { path: string; message: string }[] = [];
    try {
      parsed = extractJson(answer);
    } catch {
      errors = [{ path: "$", message: "answer was not parseable JSON" }];
    }
    if (parsed !== undefined) {
      const menu = normalizeMenu(parsed, {
        source,
        provider: provider.name,
        model: provider.model,
        currency: options.currency,
      });
      const result = validateMenu(menu);
      if (result.valid) return menu;
      errors = result.errors;
    }
    if (attempt >= maxRepairs) {
      throw new ForgeError(
        "invalid_menu",
        `Model answer still invalid after ${attempt} repair attempt(s): ${errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`,
      );
    }
    answer = await provider.extract({ ...payload, prompt: buildRepairPrompt(answer, errors) });
  }
}
