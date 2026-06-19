// pipeline.js - the full triage pipeline in one place, reused by the CLI and the
// MCP server. The READ + THINK + RENDER stages never write to Gmail. Applying
// labels and creating drafts is a separate, explicitly-gated stage (`applyPlan`)
// that the CLI only calls after DRY_RUN is off AND the owner confirms.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { config, ROOT } from "./config.js";
import { fetchThreads, ensureLabels, applyLabel, createReplyDraft, fullLabelName } from "./gmail.js";
import { triageBatch } from "./triage-engine.js";
import { planText, writeReport } from "./render.js";

const SAMPLE_MAILBOX = resolve(ROOT, "data/sample-mailbox.json");

/** Load the bundled sample inbox (used by the offline-friendly dry run). */
export function loadSampleThreads() {
  const data = JSON.parse(readFileSync(SAMPLE_MAILBOX, "utf8"));
  return data.threads || [];
}

/**
 * Read + triage + render. WRITES NOTHING to Gmail.
 * @param {{source?: "gmail"|"sample"}} [opts]
 * @returns {Promise<{results:Array, planText:string, reportPath:string}>}
 */
export async function runTriage(opts = {}) {
  const source = opts.source || "gmail";
  const threads = source === "sample" ? loadSampleThreads() : await fetchThreads();
  const results = await triageBatch(threads);
  const text = planText(results);
  const reportPath = writeReport(results, { kind: source === "sample" ? "dryrun" : "triage" });
  return { results, planText: text, reportPath };
}

/**
 * Apply the triage plan to Gmail: ensure labels exist, apply each thread's label,
 * and create a reply DRAFT for every thread that needs one. WRITES to Gmail
 * (labels + drafts only - never sends). The caller must have already cleared
 * both safety locks (DRY_RUN off + confirmation) before invoking this.
 * @returns {Promise<{labeled:number, drafted:number, errors:Array<string>}>}
 */
export async function applyPlan(results) {
  const labelMap = await ensureLabels();
  let labeled = 0;
  let drafted = 0;
  const errors = [];

  for (const { thread, decision } of results) {
    const labelId = labelMap[fullLabelName(decision.label)];
    try {
      if (labelId) {
        await applyLabel(thread.id, labelId);
        labeled++;
      }
    } catch (err) {
      errors.push(`label "${decision.label}" on "${thread.subject}": ${err.message}`);
    }
    if (decision.needs_reply && decision.draft_reply) {
      try {
        await createReplyDraft(thread, decision.draft_reply);
        drafted++;
      } catch (err) {
        errors.push(`draft for "${thread.subject}": ${err.message}`);
      }
    }
  }
  return { labeled, drafted, errors };
}
