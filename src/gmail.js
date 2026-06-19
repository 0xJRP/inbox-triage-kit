// gmail.js - thin Gmail helpers: fetch threads, ensure labels, apply labels,
// create drafts. Every write here is gated by the caller (pipeline + cli) behind
// DRY_RUN + confirmation; this module just does the Google API calls.
//
// IMPORTANT: there is no "send" function in this file, on purpose. The kit holds
// only read / labels / compose scopes (see google-auth.js), so the only thing it
// can write to your account is a label or a DRAFT. A draft sits in your Drafts
// folder until YOU open Gmail and press send.
import { gmailClient } from "./google-auth.js";
import { config } from "./config.js";

/** Decode a Gmail base64url body part to a UTF-8 string. */
function decodeBody(data) {
  if (!data) return "";
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

/** Walk a MIME payload and pull out the best-effort plain-text body. */
function extractText(payload) {
  if (!payload) return "";
  if (payload.mimeType === "text/plain" && payload.body?.data) {
    return decodeBody(payload.body.data);
  }
  if (payload.parts) {
    // Prefer text/plain; fall back to the first part with a body.
    const plain = payload.parts.find((p) => p.mimeType === "text/plain" && p.body?.data);
    if (plain) return decodeBody(plain.body.data);
    for (const part of payload.parts) {
      const t = extractText(part);
      if (t) return t;
    }
  }
  if (payload.body?.data) return decodeBody(payload.body.data);
  return "";
}

function header(headers, name) {
  const h = (headers || []).find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : "";
}

/**
 * Fetch the threads matching the configured triage query, reduced to the fields
 * the brain needs. Returns an array of plain thread objects.
 * @returns {Promise<Array<{id:string, snippet:string, subject:string, from:string, to:string, date:string, body:string, messageCount:number, lastMessageId:string}>>}
 */
export async function fetchThreads() {
  const gmail = gmailClient();
  const list = await gmail.users.threads.list({
    userId: "me",
    q: config.triageQuery,
    maxResults: config.maxThreads,
  });
  const threadStubs = list.data.threads || [];

  const threads = [];
  for (const stub of threadStubs) {
    const full = await gmail.users.threads.get({ userId: "me", id: stub.id, format: "full" });
    const messages = full.data.messages || [];
    if (!messages.length) continue;
    const first = messages[0];
    const last = messages[messages.length - 1];
    const h = first.payload?.headers || [];
    threads.push({
      id: full.data.id,
      snippet: full.data.snippet || "",
      subject: header(h, "Subject") || "(no subject)",
      from: header(h, "From"),
      to: header(h, "To"),
      date: header(h, "Date"),
      // Trim the body so we never blow up the token budget on one giant thread.
      body: extractText(last.payload).slice(0, 4000),
      messageCount: messages.length,
      lastMessageId: last.id,
      lastMessageHeaders: last.payload?.headers || [],
    });
  }
  return threads;
}

/**
 * Make sure every configured label exists (nested under the parent), creating
 * any that are missing. Returns a map of label-name -> labelId. WRITES to Gmail.
 */
export async function ensureLabels() {
  const gmail = gmailClient();
  const existing = (await gmail.users.labels.list({ userId: "me" })).data.labels || [];
  const byName = new Map(existing.map((l) => [l.name, l.id]));
  const map = {};

  const wanted = config.labels.map((name) =>
    config.labelParent ? `${config.labelParent}/${name}` : name,
  );

  // Ensure the parent label itself exists so the children nest cleanly.
  if (config.labelParent && !byName.has(config.labelParent)) {
    const created = await gmail.users.labels.create({
      userId: "me",
      requestBody: { name: config.labelParent },
    });
    byName.set(config.labelParent, created.data.id);
  }

  for (const full of wanted) {
    if (byName.has(full)) {
      map[full] = byName.get(full);
      continue;
    }
    const created = await gmail.users.labels.create({
      userId: "me",
      requestBody: {
        name: full,
        labelListVisibility: "labelShow",
        messageListVisibility: "show",
      },
    });
    map[full] = created.data.id;
    byName.set(full, created.data.id);
  }
  return map;
}

/** Resolve a bare label name (e.g. "Lead") to its fully-qualified form. */
export function fullLabelName(name) {
  return config.labelParent ? `${config.labelParent}/${name}` : name;
}

/** Apply one label to one thread. WRITES to Gmail. */
export async function applyLabel(threadId, labelId) {
  const gmail = gmailClient();
  await gmail.users.threads.modify({
    userId: "me",
    id: threadId,
    requestBody: { addLabelIds: [labelId] },
  });
}

/**
 * Create a reply DRAFT in Gmail's Drafts folder (does NOT send). The draft is a
 * proper RFC 2822 message threaded onto the original via In-Reply-To/References,
 * so Gmail shows it inline on the conversation. WRITES to Gmail (draft only).
 * @returns {Promise<{id:string}>} the created draft id
 */
export async function createReplyDraft(thread, replyText) {
  const gmail = gmailClient();
  const h = thread.lastMessageHeaders || [];
  const toAddr = headerFrom(h);
  const subject = ensureRe(getHeader(h, "Subject"));
  const inReplyTo = getHeader(h, "Message-ID") || getHeader(h, "Message-Id");
  const references = [getHeader(h, "References"), inReplyTo].filter(Boolean).join(" ");

  const raw = buildRawMessage({
    to: toAddr,
    subject,
    inReplyTo,
    references,
    body: replyText,
  });

  const res = await gmail.users.drafts.create({
    userId: "me",
    requestBody: {
      message: { threadId: thread.id, raw },
    },
  });
  return { id: res.data.id };
}

function getHeader(headers, name) {
  const found = (headers || []).find((x) => x.name.toLowerCase() === name.toLowerCase());
  return found ? found.value : "";
}

// Reply goes back to whoever sent the last message (the From: of that message).
function headerFrom(headers) {
  return getHeader(headers, "From");
}

function ensureRe(subject) {
  const s = subject || "(no subject)";
  return /^re:/i.test(s) ? s : `Re: ${s}`;
}

/** Build a base64url-encoded RFC 2822 message. */
function buildRawMessage({ to, subject, inReplyTo, references, body }) {
  const lines = [
    `To: ${to}`,
    `Subject: ${subject}`,
    "Content-Type: text/plain; charset=UTF-8",
  ];
  if (inReplyTo) lines.push(`In-Reply-To: ${inReplyTo}`);
  if (references) lines.push(`References: ${references}`);
  lines.push("", body);
  const message = lines.join("\r\n");
  return Buffer.from(message, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
