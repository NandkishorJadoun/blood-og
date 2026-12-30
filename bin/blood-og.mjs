#!/usr/bin/env node
import path from "node:path";
import { pathToFileURL } from "node:url";
import { compileTemplate } from "../src-js/build.js";

const args = process.argv.slice(2);
const cmd = args[0];

if (cmd !== "compile" || !args[1]) {
  console.error("Usage: blood-og compile <config.mjs> [--out <dir>]");
  process.exit(1);
}

const configPath = path.resolve(args[1]);
const outIdx = args.indexOf("--out");
const outDir = path.resolve(outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : "assets/out");

const mod = await import(pathToFileURL(configPath).href);
const spec = typeof mod.default === "function" ? await mod.default() : mod.default;

const compiled = await compileTemplate(spec);
compiled.writeTo(outDir);

console.log(`blood-og: compiled ${spec.slots.length} slots (${spec.width}x${spec.height}) -> ${outDir}`);
console.log(`  template.bin : ${compiled.template.length.toLocaleString()} B`);
console.log(`  palette.bin  : ${compiled.palette.length.toLocaleString()} B`);
console.log(`  atlas.bin    : ${compiled.atlas.length.toLocaleString()} B`);
console.log(`  manifest.bin : ${compiled.manifest.length.toLocaleString()} B`);
