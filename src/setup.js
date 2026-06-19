#!/usr/bin/env node
// setup.js - the friendly first-run wizard.
//
// Writes a .env file (Claude API key + Google OAuth client + your name/signature
// + triage preferences). Designed to be run by a non-developer: it explains each
// step in plain English and points you at `npm run auth` to connect Gmail.
//
// It ALSO reads from environment variables, so it can run non-interactively
// (e.g. in CI: `ANTHROPIC_API_KEY=... npm run setup` writes a .env with no
// prompts). Any value already present in the environment is used as the default
// and, when --non-interactive / no TTY, accepted without asking.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { ROOT } from "./config.js";

const ENV_PATH = resolve(ROOT, ".env");

const nonInteractive = !stdin.isTTY || process.argv.includes("--non-interactive");

async function run() {
  console.log("\n🐇  inbox-triage-kit setup\n");
  console.log("This creates your .env. Nothing is sent anywhere, and no mail is touched yet.\n");

  let rl = null;
  if (!nonInteractive) rl = createInterface({ input: stdin, output: stdout });

  /** Ask a question; fall back to env var / default when non-interactive. */
  async function ask(label, envKey, dflt = "") {
    const envVal = process.env[envKey];
    const fallback = envVal !== undefined && envVal !== "" ? envVal : dflt;
    if (nonInteractive) return fallback;
    const suffix = fallback ? ` [${fallback}]` : "";
    const answer = (await rl.question(`${label}${suffix}: `)).trim();
    return answer || fallback;
  }

  // ── Claude brain ────────────────────────────────────────────────────────
  console.log("── Claude (the brain) ───────────────────────────────");
  console.log("Get a key at https://console.anthropic.com/  (looks like sk-ant-...)");
  const apiKey = await ask("Anthropic API key", "ANTHROPIC_API_KEY", "");
  const model = await ask(
    "Model (claude-opus-4-8 default; claude-haiku-4-5 is cheaper/faster)",
    "ANTHROPIC_MODEL",
    "claude-opus-4-8",
  );

  // ── Google / Gmail ────────────────────────────────────────────────────────
  console.log("\n── Gmail (OAuth) ────────────────────────────────────");
  console.log("Same Google step as the Secretary kit. In Google Cloud Console:");
  console.log("  1. Create a project, enable the Gmail API.");
  console.log("  2. Create an OAuth client of type 'Desktop app'.");
  console.log("  3. Paste the client id + secret below.");
  console.log("Then run `npm run auth` once to grant access (read + label + draft only).");
  const googleClientId = await ask("Google OAuth client id", "GOOGLE_CLIENT_ID", "");
  const googleClientSecret = await ask("Google OAuth client secret", "GOOGLE_CLIENT_SECRET", "");

  // ── Your identity (so drafts sound like you) ──────────────────────────────
  console.log("\n── You (so drafted replies sound like you) ──────────");
  const ownerName = await ask("Your name", "OWNER_NAME", "");
  const ownerSignature = await ask(
    "Email sign-off (e.g. 'Thanks, Jamie - Acme Co.')",
    "OWNER_SIGNATURE",
    ownerName ? `Thanks,\n${ownerName}` : "",
  );

  // ── Triage preferences ────────────────────────────────────────────────────
  console.log("\n── Triage preferences ───────────────────────────────");
  const triageQuery = await ask(
    "Gmail search for what to triage",
    "TRIAGE_QUERY",
    "in:inbox is:unread newer_than:7d",
  );
  const maxThreads = await ask("Max threads per run", "MAX_THREADS", "15");
  const labels = await ask("Labels (comma-separated)", "TRIAGE_LABELS", "Lead,Invoice,FYI,Needs reply");
  const labelParent = await ask("Parent label to nest them under", "TRIAGE_LABEL_PARENT", "Triage");

  // ── Safety switch ───────────────────────────────────────────────────────
  // Keep DRY_RUN=true by default. Only an explicit env flag flips it here.
  const dryRun = process.env.DRY_RUN !== undefined ? process.env.DRY_RUN : "true";
  const autoApply = process.env.AUTO_APPLY !== undefined ? process.env.AUTO_APPLY : "false";

  if (rl) await rl.close();

  const env = [
    "# Written by `npm run setup`. Secrets - do NOT commit this file (.gitignored).",
    "",
    `ANTHROPIC_API_KEY=${apiKey}`,
    `ANTHROPIC_MODEL=${model}`,
    "",
    "# Google OAuth client (Desktop app). `npm run auth` exchanges these for a",
    "# cached refresh token. Scopes: read mail + labels + compose drafts. NO send.",
    `GOOGLE_CLIENT_ID=${googleClientId}`,
    `GOOGLE_CLIENT_SECRET=${googleClientSecret}`,
    "GOOGLE_TOKEN_PATH=./google-token.json",
    "GOOGLE_REDIRECT_PORT=4117",
    "",
    `OWNER_NAME=${ownerName}`,
    `OWNER_SIGNATURE=${ownerSignature.replace(/\n/g, "\\n")}`,
    "",
    `TRIAGE_QUERY=${triageQuery}`,
    `MAX_THREADS=${maxThreads}`,
    `TRIAGE_LABELS=${labels}`,
    `TRIAGE_LABEL_PARENT=${labelParent}`,
    "",
    "# Global kill switch. true => the kit reads + plans but writes NOTHING to",
    "# Gmail (no labels, no drafts). Safe default for a fresh checkout / CI / demo.",
    `DRY_RUN=${dryRun}`,
    "",
    "# Skip the confirm prompt when DRY_RUN=false. Still drafts only - NEVER sends.",
    `AUTO_APPLY=${autoApply}`,
    "",
  ].join("\n");

  writeFileSync(ENV_PATH, env, "utf8");

  console.log(`\n✅ Wrote ${rel(ENV_PATH)}`);
  console.log("\nNext:");
  console.log("  1. Run:  npm run dryrun     (triages the sample inbox; writes nothing)");
  console.log("  2. Connect Gmail:  npm run auth     (one-time browser consent)");
  console.log("  3. Triage real mail:  npm run triage     (confirm before labels + drafts)");
  if (!apiKey) {
    console.log("\n⚠️  No API key set - `npm run dryrun` will need ANTHROPIC_API_KEY to call Claude.");
  }
  console.log("\nDRY_RUN is on by default. The kit will never write to your Gmail until you turn it off,");
  console.log("and it can NEVER send a reply - it only reads, labels, and drafts.\n");
}

function rel(p) {
  return p.replace(ROOT + "/", "");
}

run().catch((err) => {
  console.error(`\n❌ setup failed: ${err.message}`);
  process.exitCode = 1;
});
