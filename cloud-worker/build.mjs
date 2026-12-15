import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
mkdirSync("dist/server", { recursive: true });
mkdirSync("dist/.openai", { recursive: true });
cpSync(".openai/hosting.json", "dist/.openai/hosting.json");
cpSync("drizzle", "dist/.openai/drizzle", { recursive: true });
const worker = readFileSync("worker.mjs", "utf8");
const page = readFileSync("setup.html", "utf8");
const transcript = readFileSync("transcript.html", "utf8");
writeFileSync("dist/server/index.js", `const setupPage = ${JSON.stringify(page)};\nconst transcriptPage = ${JSON.stringify(transcript)};\n${worker}`);
