import { ForgeError } from "../types.js";

export interface ProviderOptions {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

/** POST JSON with a timeout. Errors never include headers or API keys. */
export async function postJson(
  providerName: string,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  options: ProviderOptions,
): Promise<any> {
  const fetchFn = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 60000);
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (e) {
    const timedOut = e instanceof Error && e.name === "AbortError";
    throw new ForgeError(
      timedOut ? "provider_timeout" : "provider_network",
      timedOut
        ? `${providerName} did not answer within ${options.timeoutMs ?? 60000}ms`
        : `${providerName} request failed (network error)`,
    );
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  if (!response.ok) {
    // Status only: provider error bodies can echo request details.
    throw new ForgeError("provider_http", `${providerName} returned HTTP ${response.status}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ForgeError("provider_bad_response", `${providerName} returned a non-JSON response`);
  }
}

export function requireKey(providerName: string, key: string | undefined, envVar: string): string {
  if (!key) {
    throw new ForgeError(
      "missing_api_key",
      `${providerName} needs your own API key: set ${envVar} or pass apiKey. MenuForge is BYOK and never ships a key.`,
    );
  }
  return key;
}
