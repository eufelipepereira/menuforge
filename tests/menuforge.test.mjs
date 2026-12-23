import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  forgeMenu, parsePriceToCents, validateMenu, normalizeMenu, scoreExtraction,
  extractJson, MockProvider, OpenAICompatibleProvider, AnthropicProvider, GeminiProvider,
} from "../dist/index.js";

const examples = new URL("../examples/", import.meta.url);

test("parsePriceToCents handles pt-BR and en formats, never floats out", () => {
  assert.equal(parsePriceToCents("R$ 32,90"), 3290);
  assert.equal(parsePriceToCents("32.90"), 3290);
  assert.equal(parsePriceToCents("R$ 1.234,56"), 123456);
  assert.equal(parsePriceToCents("1,234.56"), 123456);
  assert.equal(parsePriceToCents("8"), 800);
  assert.equal(parsePriceToCents(12.5), 1250);
  assert.equal(parsePriceToCents("consulte"), null);
  assert.equal(parsePriceToCents(""), null);
  assert.equal(parsePriceToCents(null), null);
});

test("CSV example: semicolons, quoted fields, variations and addons", async () => {
  const menu = await forgeMenu(new URL("cardapio.csv", examples).pathname);
  assert.equal(menu.categories.length, 3);
  const items = menu.categories.flatMap((c) => c.items);
  assert.equal(items.length, 5);
  const margherita = items.find((i) => i.name === "Pizza Margherita");
  assert.equal(margherita.description, "Molho de tomate, mussarela; manjericão fresco");
  assert.deepEqual(margherita.variations, [
    { name: "Pequena", priceCents: 3990 },
    { name: "Grande", priceCents: 5990 },
  ]);
  assert.equal(margherita.priceCents, 3990);
  const calabresa = items.find((i) => i.name === "Pizza Calabresa");
  assert.equal(calabresa.addonGroups[0].name, "Borda");
  assert.deepEqual(calabresa.addonGroups[0].options.map((o) => o.priceCents), [800, 900]);
  assert.equal(validateMenu(menu).valid, true);
});

test("XML example matches the golden menu exactly on items and prices", async () => {
  const menu = await forgeMenu(new URL("cardapio.xml", examples).pathname);
  const expected = JSON.parse(await readFile(new URL("menu-esperado.json", examples), "utf8"));
  assert.equal(menu.restaurant.name, "Pizzaria Forno Alto");
  const score = scoreExtraction(expected, menu);
  assert.equal(score.precision, 1);
  assert.equal(score.recall, 1);
  assert.equal(score.priceAccuracy, 1);
  assert.equal(score.categoryRecall, 1);
  assert.deepEqual(score.missingItems, []);
});

test("JSON input is normalized from PT aliases and string prices", async () => {
  const menu = await forgeMenu(JSON.stringify({
    restaurante: "Bar do Zé",
    categorias: [{ nome: "Petiscos", itens: [{ nome: "Batata Frita", preco: "R$ 25,00" }] }],
  }), { filename: "menu.json" });
  assert.equal(menu.restaurant.name, "Bar do Zé");
  assert.equal(menu.categories[0].items[0].priceCents, 2500);
});

test("missing price becomes null + warning, never invented", () => {
  const menu = normalizeMenu({ categories: [{ name: "X", items: [{ name: "Item Misterioso" }] }] });
  assert.equal(menu.categories[0].items[0].priceCents, null);
  assert.equal(menu.warnings[0].code, "price_missing");
});

test("validator reports precise paths", () => {
  const bad = {
    schemaVersion: "1.0", currency: "BRL", warnings: [], meta: { source: "t", extractedAt: "now" },
    categories: [{ name: "A", items: [{ name: "B", priceCents: 10.5, addonGroups: [{ name: "G", required: false, min: 3, max: 1, options: [{ name: "O", priceCents: -1 }] }] }] }],
  };
  const { valid, errors } = validateMenu(bad);
  assert.equal(valid, false);
  const paths = errors.map((e) => e.path);
  assert.ok(paths.includes("$.categories[0].items[0].priceCents"));
  assert.ok(paths.includes("$.categories[0].items[0].addonGroups[0]"));
  assert.ok(paths.includes("$.categories[0].items[0].addonGroups[0].options[0].priceCents"));
});

test("extractJson tolerates markdown fences and prose", () => {
  assert.deepEqual(extractJson("```json\n{\"a\":1}\n```"), { a: 1 });
  assert.deepEqual(extractJson("Aqui está: {\"a\":2} espero que ajude"), { a: 2 });
  assert.throws(() => extractJson("sem json aqui"));
});

test("repair loop: invalid first answer is sent back and fixed", async () => {
  const good = JSON.stringify({
    schemaVersion: "1.0", currency: "BRL", warnings: [],
    categories: [{ name: "Pizzas", items: [{ name: "Margherita", priceCents: 4590 }] }],
  });
  const provider = new MockProvider(['{"schemaVersion":"1.0","categories":[]}', "```json\n" + good + "\n```"]);
  const menu = await forgeMenu("Pizza Margherita R$ 45,90", { format: "text", provider });
  assert.equal(provider.calls.length, 2);
  assert.match(provider.calls[1].prompt, /did not validate/);
  assert.equal(menu.categories[0].items[0].priceCents, 4590);
  assert.equal(menu.meta.provider, "mock");
});

test("text without provider fails loudly with guidance", async () => {
  await assert.rejects(
    () => forgeMenu("Pizza R$ 10", { format: "text" }),
    (e) => e.code === "provider_required" && /OPENAI_API_KEY/.test(e.message),
  );
});

test("image without provider fails loudly", async () => {
  await assert.rejects(
    () => forgeMenu(Buffer.from([0xff, 0xd8, 0xff]), { filename: "cardapio.jpg" }),
    (e) => e.code === "provider_required",
  );
});

test("private URLs are blocked by default (SSRF guard)", async () => {
  await assert.rejects(
    () => forgeMenu("http://127.0.0.1:8080/menu.xml"),
    (e) => e.code === "private_url_blocked",
  );
});

test("oversized input is rejected", async () => {
  await assert.rejects(
    () => forgeMenu(Buffer.alloc(2048), { filename: "menu.csv", maxBytes: 1024 }),
    (e) => e.code === "input_too_large",
  );
});

function fakeFetch(capture, body, status = 200) {
  return async (url, init) => {
    capture.url = String(url);
    capture.headers = init.headers;
    capture.body = JSON.parse(init.body);
    return { ok: status < 300, status, text: async () => JSON.stringify(body) };
  };
}

test("openai-compatible adapter sends image data URL and parses answer", async () => {
  const capture = {};
  const provider = new OpenAICompatibleProvider("openai", {
    apiKey: "sk-test-secret",
    fetchFn: fakeFetch(capture, { choices: [{ message: { content: "{\"ok\":true}" } }] }),
  });
  const answer = await provider.extract({ kind: "image", prompt: "p", dataBase64: "AAAA", mimeType: "image/png" });
  assert.equal(answer, "{\"ok\":true}");
  assert.match(capture.url, /api\.openai\.com\/v1\/chat\/completions/);
  assert.equal(capture.headers.authorization, "Bearer sk-test-secret");
  const imagePart = capture.body.messages[0].content.find((c) => c.type === "image_url");
  assert.match(imagePart.image_url.url, /^data:image\/png;base64,AAAA$/);
});

test("deepseek uses its own base URL and env var name in errors", async () => {
  const capture = {};
  const provider = new OpenAICompatibleProvider("deepseek", {
    apiKey: "sk-test",
    fetchFn: fakeFetch(capture, { choices: [{ message: { content: "{}" } }] }),
  });
  await provider.extract({ kind: "text", prompt: "p", text: "menu" });
  assert.match(capture.url, /api\.deepseek\.com\/chat\/completions/);
  assert.equal(capture.body.model, "deepseek-chat");

  const noKey = new OpenAICompatibleProvider("deepseek", {});
  delete process.env.DEEPSEEK_API_KEY;
  await assert.rejects(() => noKey.extract({ kind: "text", prompt: "p", text: "x" }), /DEEPSEEK_API_KEY/);
});

test("provider HTTP errors never leak the API key", async () => {
  const provider = new OpenAICompatibleProvider("openai", {
    apiKey: "sk-super-secret-value",
    fetchFn: fakeFetch({}, { error: "nope" }, 401),
  });
  await assert.rejects(
    () => provider.extract({ kind: "text", prompt: "p", text: "x" }),
    (e) => e.code === "provider_http" && !e.message.includes("sk-super-secret-value"),
  );
});

test("anthropic adapter sends PDF as document block", async () => {
  const capture = {};
  const provider = new AnthropicProvider({
    apiKey: "sk-ant-test",
    fetchFn: fakeFetch(capture, { content: [{ type: "text", text: "{\"ok\":1}" }] }),
  });
  const answer = await provider.extract({ kind: "pdf", prompt: "p", dataBase64: "JVBERi0=" });
  assert.equal(answer, "{\"ok\":1}");
  assert.equal(capture.headers["x-api-key"], "sk-ant-test");
  assert.equal(capture.body.messages[0].content[0].type, "document");
});

test("gemini adapter sends inline PDF and reads candidate text", async () => {
  const capture = {};
  const provider = new GeminiProvider({
    apiKey: "gemini-test",
    fetchFn: fakeFetch(capture, { candidates: [{ content: { parts: [{ text: "{\"ok\":2}" }] } }] }),
  });
  const answer = await provider.extract({ kind: "pdf", prompt: "p", dataBase64: "JVBERi0=" });
  assert.equal(answer, "{\"ok\":2}");
  assert.equal(capture.headers["x-goog-api-key"], "gemini-test");
  assert.equal(capture.body.contents[0].parts[0].inline_data.mime_type, "application/pdf");
});

test("eval score penalizes missing and extra items", () => {
  const base = (items) => normalizeMenu({ categories: [{ name: "A", items }] });
  const expected = base([{ name: "Um", priceCents: 100 }, { name: "Dois", priceCents: 200 }]);
  const actual = base([{ name: "Um", priceCents: 150 }, { name: "Três", priceCents: 300 }]);
  const score = scoreExtraction(expected, actual);
  assert.equal(score.precision, 0.5);
  assert.equal(score.recall, 0.5);
  assert.equal(score.priceAccuracy, 0);
  assert.deepEqual(score.missingItems, ["Dois"]);
  assert.deepEqual(score.extraItems, ["Três"]);
});
