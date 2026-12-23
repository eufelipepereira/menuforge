import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const cli = new URL("../dist/cli.js", import.meta.url).pathname;
const examples = new URL("../examples/", import.meta.url).pathname;

test("CLI demo runs offline and reports the golden score", async () => {
  const { stdout } = await run("node", [cli, "demo"]);
  assert.match(stdout, /3 categorias, 5 itens/);
  assert.match(stdout, /precisão 100% · recall 100% · preços certos 100%/);
});

test("CLI convert CSV to file, then validate it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "menuforge-"));
  const out = join(dir, "menu.json");
  const { stderr } = await run("node", [cli, "convert", join(examples, "cardapio.csv"), "--out", out]);
  assert.match(stderr, /JSON salvo/);
  const menu = JSON.parse(await readFile(out, "utf8"));
  assert.equal(menu.schemaVersion, "1.0");
  const { stdout } = await run("node", [cli, "validate", out]);
  assert.match(stdout, /válido/);
});

test("CLI convert XML to stdout", async () => {
  const { stdout } = await run("node", [cli, "convert", join(examples, "cardapio.xml")]);
  const menu = JSON.parse(stdout);
  assert.equal(menu.restaurant.name, "Pizzaria Forno Alto");
});

test("CLI schema prints the JSON Schema", async () => {
  const { stdout } = await run("node", [cli, "schema"]);
  const schema = JSON.parse(stdout);
  assert.equal(schema.title, "MenuForge canonical menu");
});

test("CLI validate rejects a broken menu with exit code 1", async () => {
  const dir = await mkdtemp(join(tmpdir(), "menuforge-"));
  const bad = join(dir, "bad.json");
  await import("node:fs/promises").then((fs) => fs.writeFile(bad, JSON.stringify({ schemaVersion: "9.9" })));
  await assert.rejects(
    () => run("node", [cli, "validate", bad]),
    (e) => e.code === 1 && /NÃO valida/.test(e.stderr),
  );
});
