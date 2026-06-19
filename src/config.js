// config.js - load .env (no external dotenv dependency) and expose typed config.
//
// We parse .env ourselves with a tiny loader so the kit has one fewer dependency
// to vet. Every value can ALSO come from a real environment variable, which is
// what lets `npm run dryrun` work non-interactively in CI (set the vars, no .env
// file needed).
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(__dirname, "..");

/** Parse a .env file into key/value pairs. Real process.env always wins. */
export function loadEnvFile(envPath = resolve(ROOT, ".env")) {
  if (!existsSync(envPath)) return;
  const text = readFileSync(envPath, "utf8");
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    // Strip matching surrounding quotes.
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    // Real environment variables take precedence over the file (CI-friendly).
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

loadEnvFile();

function bool(v, dflt = false) {
  if (v === undefined || v === "") return dflt;
  return String(v).toLowerCase() === "true" || v === "1";
}

function num(v, dflt) {
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

/** The single source of truth for runtime configuration. */
export const config = {
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || "",
  // Default to the most capable Opus-tier model; overridable for high-volume use.
  model: process.env.ANTHROPIC_MODEL || "claude-opus-4-8",

  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    // Where the OAuth refresh token is cached after `npm run auth`.
    tokenPath: resolve(ROOT, process.env.GOOGLE_TOKEN_PATH || "./google-token.json"),
    // Loopback redirect used by the one-time auth flow.
    redirectPort: num(process.env.GOOGLE_REDIRECT_PORT, 4117),
  },

  // The Gmail search that selects which threads to triage. Default: unread mail
  // in the inbox from the last 7 days. Tune freely (Gmail search syntax).
  triageQuery: process.env.TRIAGE_QUERY || "in:inbox is:unread newer_than:7d",
  // How many threads to look at per run (keeps token spend predictable).
  maxThreads: num(process.env.MAX_THREADS, 15),

  business: {
    // Your name / sign-off, used so drafted replies sound like you.
    name: process.env.OWNER_NAME || "",
    signature: process.env.OWNER_SIGNATURE || "",
  },

  // The four labels Claude is allowed to apply. Edit names here if you prefer
  // a different taxonomy; the kit creates any that are missing in your Gmail.
  labels: (process.env.TRIAGE_LABELS || "Lead,Invoice,FYI,Needs reply")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  // Parent label all of the above are nested under (so they group in Gmail).
  labelParent: process.env.TRIAGE_LABEL_PARENT || "Triage",

  // Global kill switch. true => the kit reads Gmail and PLANS labels + drafts,
  // but writes NOTHING back to your account (no labels applied, no drafts made).
  // Default true so a fresh checkout, a demo, and CI never touch your mailbox.
  dryRun: bool(process.env.DRY_RUN, true),

  // Auto-apply mode. Even when DRY_RUN=false, the kit asks you to confirm before
  // it writes labels + drafts. Set AUTO_APPLY=true to skip the prompt (still
  // only ever labels + drafts - it can NEVER send a reply). Ships OFF.
  autoApply: bool(process.env.AUTO_APPLY, false),
};

export const OUT_DIR = resolve(ROOT, "out");
