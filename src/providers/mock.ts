import type { ExtractInput, Provider } from "../types.js";

const DEFAULT_ANSWER = JSON.stringify({
  schemaVersion: "1.0",
  restaurant: { name: "Pizzaria Exemplo (mock)" },
  currency: "BRL",
  categories: [
    {
      name: "Pizzas",
      items: [
        { name: "Pizza Margherita", description: "Molho de tomate, mussarela e manjericão", priceCents: 4590 },
        { name: "Pizza Calabresa", description: "Calabresa, cebola e mussarela", priceCents: 4990 },
      ],
    },
  ],
  warnings: [{ code: "mock_provider", message: "Resposta do provedor mock — nenhum dado real foi lido." }],
});

/**
 * Deterministic provider for tests and demos. Pass an array of canned
 * answers to simulate repair loops (wrong first, right second...).
 */
export class MockProvider implements Provider {
  name = "mock";
  model = "mock-1";
  calls: ExtractInput[] = [];
  private answers: string[];

  constructor(answers?: string[]) {
    this.answers = answers?.length ? [...answers] : [DEFAULT_ANSWER];
  }

  async extract(input: ExtractInput): Promise<string> {
    this.calls.push(input);
    return this.answers[Math.min(this.calls.length - 1, this.answers.length - 1)];
  }
}
