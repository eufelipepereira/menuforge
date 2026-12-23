import { ForgeError, type ExtractInput, type Provider } from "../types.js";
import { postJson, requireKey, type ProviderOptions } from "./http.js";

/** Google Gemini. Native image and PDF (inline base64) support. */
export class GeminiProvider implements Provider {
  name = "gemini";
  model: string;
  private options: ProviderOptions;

  constructor(options: ProviderOptions = {}) {
    this.options = options;
    this.model = options.model ?? "gemini-2.5-flash";
  }

  async extract(input: ExtractInput): Promise<string> {
    const apiKey = requireKey(this.name, this.options.apiKey ?? process.env.GEMINI_API_KEY, "GEMINI_API_KEY");
    const parts: unknown[] = [];
    if ((input.kind === "image" || input.kind === "pdf") && input.dataBase64) {
      parts.push({
        inline_data: {
          mime_type: input.kind === "pdf" ? "application/pdf" : input.mimeType ?? "image/jpeg",
          data: input.dataBase64,
        },
      });
    }
    parts.push({ text: input.kind === "text" && input.text ? `${input.prompt}\n\nMENU:\n${input.text}` : input.prompt });

    const base = (this.options.baseUrl ?? "https://generativelanguage.googleapis.com").replace(/\/$/, "");
    const data = await postJson(
      this.name,
      `${base}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      { "x-goog-api-key": apiKey },
      { contents: [{ parts }], generationConfig: { temperature: 0 } },
      this.options,
    );
    const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text ?? "").join("") ?? "";
    if (!text.trim()) throw new ForgeError("provider_empty", "gemini returned an empty answer");
    return text;
  }
}
