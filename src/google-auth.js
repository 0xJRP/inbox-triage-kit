#!/usr/bin/env node
// google-auth.js - connect the kit to your Gmail (one-time OAuth).
//
// This is the SAME Google step as the Secretary kit (Lesson 2). You create a
// Google Cloud OAuth client (Desktop type), paste the client id + secret into
// `npm run setup`, then run `npm run auth` once. A browser opens, you grant
// access, and a refresh token is cached locally in google-token.json (gitignored)
// so future runs do not prompt again.
//
// SCOPES - deliberately minimal. The kit asks for exactly what it needs to
// read mail, apply labels, and write DRAFTS, and nothing more:
//   gmail.readonly  - read threads (NOT send)
//   gmail.labels    - create + apply labels
//   gmail.compose   - create DRAFTS (compose does NOT include send)
// Note: there is intentionally NO gmail.send scope. The kit physically cannot
// send a reply, because it never asks Google for permission to.
import { createServer } from "node:http";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { exec } from "node:child_process";
import { google } from "googleapis";
import { config } from "./config.js";

export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.labels",
  "https://www.googleapis.com/auth/gmail.compose",
];

const redirectUri = () => `http://127.0.0.1:${config.google.redirectPort}/oauth2callback`;

/** Build an OAuth2 client from the configured client id / secret. */
function oauthClient() {
  if (!config.google.clientId || !config.google.clientSecret) {
    throw new Error(
      "Google OAuth client id/secret not set. Run `npm run setup` (or add GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET to .env).",
    );
  }
  return new google.auth.OAuth2(
    config.google.clientId,
    config.google.clientSecret,
    redirectUri(),
  );
}

/** Try to open a URL in the user's default browser (best-effort). */
function openBrowser(url) {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "start"
        : "xdg-open";
  exec(`${cmd} "${url}"`, () => {});
}

/**
 * Run the one-time interactive OAuth flow: open the consent screen, capture the
 * code on a loopback server, exchange it, and cache the refresh token.
 */
export async function runAuthFlow() {
  const client = oauthClient();
  const authUrl = client.generateAuthUrl({
    access_type: "offline", // request a refresh token
    prompt: "consent", // force a refresh token even on re-auth
    scope: SCOPES,
  });

  console.log("\n🐇  inbox-triage-kit - connect Gmail\n");
  console.log("Opening Google's consent screen in your browser.");
  console.log("If it does not open, paste this URL in manually:\n");
  console.log(`  ${authUrl}\n`);

  const code = await waitForCode(authUrl);
  const { tokens } = await client.getToken(code);
  writeFileSync(config.google.tokenPath, JSON.stringify(tokens, null, 2), "utf8");

  console.log(`\n✅ Connected. Token cached at ${config.google.tokenPath} (gitignored).`);
  console.log("   You can now run:  npm run dryrun\n");
  return tokens;
}

/**
 * Spin up a tiny loopback server, open the consent URL once the port is bound,
 * and resolve with the OAuth code Google redirects back with.
 */
function waitForCode(authUrl) {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      if (!req.url.startsWith("/oauth2callback")) {
        res.writeHead(404);
        res.end();
        return;
      }
      const url = new URL(req.url, redirectUri());
      const code = url.searchParams.get("code");
      const err = url.searchParams.get("error");
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        `<html><body style="font-family:system-ui;padding:3rem;text-align:center">
           <h2>${err ? "Authorization failed" : "✅ Connected"}</h2>
           <p>${err ? err : "You can close this tab and return to your terminal."}</p>
         </body></html>`,
      );
      server.close();
      if (err) reject(new Error(`OAuth error: ${err}`));
      else if (code) resolvePromise(code);
      else reject(new Error("No authorization code received."));
    });
    // Open the browser only after the redirect port is actually listening.
    server.listen(config.google.redirectPort, "127.0.0.1", () => {
      openBrowser(authUrl);
    });
    server.on("error", reject);
  });
}

/**
 * Return an authorized Gmail API client using the cached token. Throws a helpful
 * message if the kit has not been connected yet. Used by the (non-interactive)
 * triage pipeline.
 */
export function gmailClient() {
  if (!existsSync(config.google.tokenPath)) {
    throw new Error(
      `Not connected to Gmail yet. Run \`npm run auth\` first (token would be cached at ${config.google.tokenPath}).`,
    );
  }
  const client = oauthClient();
  const tokens = JSON.parse(readFileSync(config.google.tokenPath, "utf8"));
  client.setCredentials(tokens);
  // Persist refreshed tokens so the cached file stays valid.
  client.on("tokens", (t) => {
    const merged = { ...tokens, ...t };
    writeFileSync(config.google.tokenPath, JSON.stringify(merged, null, 2), "utf8");
  });
  return google.gmail({ version: "v1", auth: client });
}

/** True if we have a cached Gmail token (used to keep the dry run non-blocking). */
export function isConnected() {
  return existsSync(config.google.tokenPath);
}

// Allow `npm run auth` / `node src/google-auth.js` to run the flow directly.
if (import.meta.url === `file://${process.argv[1]}`) {
  runAuthFlow().catch((err) => {
    console.error(`\n❌ auth failed: ${err.message}`);
    process.exitCode = 1;
  });
}
