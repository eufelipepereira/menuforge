#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { forgeMenu } from "./forge.js";
import { validateMenu } from "./validate.js";
import { scoreExtraction } from "./eval.js";
import { ForgeError, type ForgeOptions, type Menu } from "./types.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const HELP = `MenuForge — turn any menu (PDF, photo, XML, CSV, text) into clean JSON.

Usage:
  menuforge convert <file|url> [--provider openai|deepseek|anthropic|gemini|mock]
                               [--model X] [--currency BRL] [--out menu.json]
  menuforge validate <menu.json>
  menuforge schema
  menuforge demo

API keys come from your environment (BYOK):
  OPENAI_API_KEY, DEEPSEEK_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY
CSV/XML/JSON menus are parsed locally and need no key.`;

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string> } {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--")) flags[arg.slice(2)] = args[++i] ?? "";
    else positional.push(arg);
  }
  return { positional, flags };
}

function summarize(menu: Menu): string {
  const items = menu.categories.reduce((n, c) => n + c.items.length, 0);
  const lines = [
    `${menu.restaurant?.name ?? "(sem nome)"} — ${menu.categories.length} categorias, ${items} itens, moeda ${menu.currency}`,
  ];
  for (const cat of menu.categories) {
    lines.push(`  ${cat.name}: ${cat.items.map((i) => i.name).join(", ")}`);
  }
  if (menu.warnings.length) {
    lines.push(`  ⚠ ${menu.warnings.length} aviso(s) para revisar:`);
    for (const w of menu.warnings) lines.push(`    - [${w.code}] ${w.message}`);
  }
  return lines.join("\n");
}

async function demo(): Promise<void> {
  console.log("MenuForge demo (offline, dados fictícios)\n");
  const csv = await forgeMenu(join(packageRoot, "examples", "cardapio.csv"));
  console.log("[CSV determinístico]\n" + summarize(csv) + "\n");
  const xml = await forgeMenu(join(packageRoot, "examples", "cardapio.xml"));
  console.log("[XML determinístico]\n" + summarize(xml) + "\n");
  const expected = JSON.parse(await readFile(join(packageRoot, "examples", "menu-esperado.json"), "utf8")) as Menu;
  const score = scoreExtraction(expected, xml);
  console.log(
    `[Avaliação vs gabarito] precisão ${(score.precision * 100).toFixed(0)}% · recall ${(score.recall * 100).toFixed(0)}% · ` +
      `preços certos ${(score.priceAccuracy * 100).toFixed(0)}% (${score.matchedItems}/${score.expectedItems} itens)`,
  );
  const text = await forgeMenu(join(packageRoot, "examples", "cardapio.txt"), { providerName: "mock" });
  console.log("\n[Texto + provedor mock]\n" + summarize(text));
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  const { positional, flags } = parseFlags(rest);

  switch (command) {
    case "convert": {
      const target = positional[0];
      if (!target) { console.error(HELP); return 2; }
      const options: ForgeOptions = {
        providerName: flags.provider as ForgeOptions["providerName"],
        model: flags.model,
        currency: flags.currency,
      };
      const menu = await forgeMenu(target, options);
      const json = JSON.stringify(menu, null, 2);
      if (flags.out) {
        await writeFile(flags.out, json + "\n", "utf8");
        console.error(summarize(menu));
        console.error(`\nJSON salvo em ${flags.out}`);
      } else {
        console.log(json);
      }
      return 0;
    }
    case "validate": {
      const target = positional[0];
      if (!target) { console.error(HELP); return 2; }
      const data = JSON.parse(await readFile(target, "utf8"));
      const { valid, errors } = validateMenu(data);
      if (valid) {
        console.log(`✓ ${target} é um menu MenuForge válido (schema 1.0)`);
        return 0;
      }
      console.error(`✗ ${target} NÃO valida:`);
      for (const e of errors) console.error(`  ${e.path}: ${e.message}`);
      return 1;
    }
    case "schema": {
      console.log(await readFile(join(packageRoot, "schema", "menu.schema.json"), "utf8"));
      return 0;
    }
    case "demo":
      await demo();
      return 0;
    default:
      console.log(HELP);
      return command ? 2 : 0;
  }
}

main()
  .then((code) => { process.exitCode = code; })
  .catch((e) => {
    console.error(e instanceof ForgeError ? `Erro [${e.code}]: ${e.message}` : `Erro: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  });
