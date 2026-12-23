# Providers (BYOK)

MenuForge never ships an API key. You bring your own, via environment variable or the `apiKey` option. Keys are only sent to the provider's own endpoint and never appear in logs or error messages.

| Provider | Env var | Default model | Text | Image | PDF |
|---|---|---|---|---|---|
| `openai` | `OPENAI_API_KEY` | `gpt-4.1-mini` | ✅ | ✅ | — |
| `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-chat` | ✅ | — | — |
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-sonnet-4-5` | ✅ | ✅ | ✅ |
| `gemini` | `GEMINI_API_KEY` | `gemini-2.5-flash` | ✅ | ✅ | ✅ |
| `mock` | — | `mock-1` | deterministic canned answers | | |

Override the model with `--model` / `model:` — defaults are starting points, not endorsements. For photos, pick a vision-capable model; for long menus, prefer models with large output limits.

## OpenAI-compatible endpoints

Anything speaking the OpenAI chat-completions API works through `baseUrl`:

```ts
import { forgeMenu } from "menuforge";

const menu = await forgeMenu("cardapio.txt", {
  providerName: "openai",
  baseUrl: "https://openrouter.ai/api/v1",
  model: "your-model",
  apiKey: process.env.OPENROUTER_API_KEY,
});
```

## Writing your own adapter

One interface — MenuForge builds the prompt, you return the model's raw text:

```ts
import type { Provider, ExtractInput } from "menuforge";

class MyProvider implements Provider {
  name = "mine";
  model = "my-model";
  async extract(input: ExtractInput): Promise<string> {
    // input.kind: "text" | "image" | "pdf"
    // input.prompt: strict transcription prompt (already built)
    // input.text / input.dataBase64 + input.mimeType: the payload
    return callMyModel(input);
  }
}

const menu = await forgeMenu("cardapio.pdf", { provider: new MyProvider() });
```

Validation, normalization and the repair loop happen outside the adapter, so custom providers get them for free.

## Cost notes

- CSV/XML/JSON: zero — parsed locally.
- Text menus are cheap on any provider; photos/PDFs cost vision tokens. Downscale huge photos before sending.
- The repair loop only fires when the answer doesn't validate (max 2 extra calls by default; tune with `maxRepairAttempts`).
