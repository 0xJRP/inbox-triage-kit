// triage-engine.js - the Claude brain.
//
// Turns one email thread into a STRUCTURED triage decision: which of the allowed
// labels applies, a one-line summary, whether it needs a reply, and (if so) a
// drafted reply written in the owner's voice. We use the official Anthropic SDK
// with structured outputs (client.messages.parse + zodOutputFormat) so Claude
// returns a typed object we can trust.
//
// Model: defaults to claude-opus-4-8 (overridable via ANTHROPIC_MODEL).
// We deliberately do NOT pass temperature / top_p / top_k / thinking.budget_tokens
// - those are removed on claude-opus-4-8 and return HTTP 400.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { config } from "./config.js";

/** Build the triage schema, constraining `label` to the configured set. */
function makeTriageSchema() {
  const labelEnum = z.enum(
    config.labels.length ? config.labels : ["Lead", "Invoice", "FYI", "Needs reply"],
  );
  return z.object({
    label: labelEnum.describe(
      "The single best label for this thread, chosen ONLY from the allowed set.",
    ),
    summary: z
      .string()
      .describe("A one-line plain-English summary of the thread (under 120 characters)."),
    needs_reply: z
      .boolean()
      .describe("True if this thread is waiting on a reply from the owner."),
    draft_reply: z
      .string()
      .describe(
        "If needs_reply is true, a short reply written in the owner's voice, ready to edit and send. If needs_reply is false, an empty string. Never includes a signature block; the kit appends the owner's signature.",
      ),
    reason: z
      .string()
      .describe("One short clause explaining the label choice (for the owner's audit)."),
  });
}

/** @typedef {z.infer<ReturnType<typeof makeTriageSchema>>} TriageDecision */

function buildSystemPrompt() {
  const owner = config.business.name || "the owner";
  return [
    `You are an inbox-triage assistant for ${owner}. For each email thread you receive,`,
    "you make ONE structured decision: a label, a one-line summary, whether it needs a reply,",
    "and (only if it does) a short drafted reply.",
    "",
    "ALLOWED LABELS (choose exactly one, by these meanings):",
    `  - Lead:        a potential customer, sales inquiry, or new-business opportunity.`,
    `  - Invoice:     a bill, receipt, payment request, or anything money-owed related.`,
    `  - FYI:         informational, no action needed (newsletters, notifications, CCs).`,
    `  - Needs reply: a real person is waiting on a response from ${owner}.`,
    "(If your configured labels differ from these, use the meanings implied by their names.)",
    "",
    "RULES:",
    "1. Pick the SINGLE best label. When a thread is both (e.g. a lead asking a question),",
    "   prefer 'Needs reply' if a timely response is the most important action, else 'Lead'.",
    "2. Summaries are one line, specific, and under 120 characters. No fluff.",
    "3. Only set needs_reply=true when a human is genuinely awaiting a response. Newsletters,",
    "   automated notifications, and pure FYIs do NOT need a reply.",
    "4. When you draft a reply, keep it short, warm, and professional, in the first person as",
    `   ${owner}. Answer the actual question or move the thread forward by one concrete step.`,
    "   Do NOT invent facts, prices, dates, or commitments you cannot support from the thread.",
    "   Leave specifics the owner must fill in as clearly-bracketed placeholders like [date].",
    "5. Do NOT include a sign-off or signature - the kit appends the owner's signature.",
    "6. You are drafting only. Nothing you write is sent automatically; the owner reviews",
    "   every label and every draft in Gmail before anything goes out.",
  ].join("\n");
}

function buildUserPrompt(thread) {
  return [
    `Subject: ${thread.subject}`,
    `From: ${thread.from}`,
    `To: ${thread.to}`,
    `Date: ${thread.date}`,
    `Messages in thread: ${thread.messageCount}`,
    "",
    "Latest message body:",
    thread.body || thread.snippet || "(empty)",
  ].join("\n");
}

/**
 * Ask Claude to triage one thread. Returns the structured decision.
 * @param {object} thread
 * @returns {Promise<TriageDecision>}
 */
export async function triageThread(thread) {
  if (!config.anthropicApiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Run `npm run setup` or add it to .env / your environment.",
    );
  }
  const client = new Anthropic({ apiKey: config.anthropicApiKey });
  const TriageSchema = makeTriageSchema();

  const response = await client.messages.parse({
    model: config.model,
    max_tokens: 1500,
    system: buildSystemPrompt(),
    messages: [{ role: "user", content: buildUserPrompt(thread) }],
    output_config: { format: zodOutputFormat(TriageSchema, "triage") },
  });

  if (response.stop_reason === "refusal") {
    throw new Error("The model declined this request (stop_reason: refusal).");
  }
  const parsed = response.parsed_output;
  if (!parsed) {
    throw new Error("Could not parse a structured triage decision from the model response.");
  }

  // Append the owner's signature to any non-empty draft so it reads like them.
  if (parsed.needs_reply && parsed.draft_reply && config.business.signature) {
    parsed.draft_reply = `${parsed.draft_reply.trim()}\n\n${config.business.signature}`;
  }
  return parsed;
}

/** Triage a whole batch of threads, returning [{thread, decision}] entries. */
export async function triageBatch(threads) {
  const results = [];
  for (const thread of threads) {
    const decision = await triageThread(thread);
    results.push({ thread, decision });
  }
  return results;
}
