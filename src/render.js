// render.js - turn triage results into a human-readable plan + a saved report.
//
// Local only. This writes a Markdown report to out/ and produces the plain-text
// plan the CLI prints. It sends nothing and touches no Gmail.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { OUT_DIR } from "./config.js";
import { fullLabelName } from "./gmail.js";

/** A short plain-text plan of what triage would do, for the terminal. */
export function planText(results) {
  if (!results.length) return "No threads matched your triage query. Inbox looks clear.";
  const lines = [];
  for (const { thread, decision } of results) {
    lines.push(`• [${decision.label}] ${thread.subject}`);
    lines.push(`    from: ${thread.from}`);
    lines.push(`    summary: ${decision.summary}`);
    lines.push(`    why: ${decision.reason}`);
    if (decision.needs_reply && decision.draft_reply) {
      const preview = decision.draft_reply.split("\n")[0].slice(0, 80);
      lines.push(`    ✍️  draft reply: "${preview}${preview.length >= 80 ? "…" : ""}"`);
    } else {
      lines.push(`    (no reply needed)`);
    }
    lines.push("");
  }
  const counts = countByLabel(results);
  lines.push("Plan:");
  for (const [label, n] of Object.entries(counts)) {
    lines.push(`  ${fullLabelName(label)}: ${n} thread${n === 1 ? "" : "s"}`);
  }
  const drafts = results.filter((r) => r.decision.needs_reply && r.decision.draft_reply).length;
  lines.push(`  Drafts to create: ${drafts}`);
  return lines.join("\n");
}

function countByLabel(results) {
  const counts = {};
  for (const { decision } of results) {
    counts[decision.label] = (counts[decision.label] || 0) + 1;
  }
  return counts;
}

/** Write a Markdown report of the run to out/ and return its path. */
export function writeReport(results, { kind = "triage" } = {}) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const path = resolve(OUT_DIR, `${kind}-${stamp}.md`);
  const md = [`# Inbox triage report - ${new Date().toISOString().slice(0, 10)}`, ""];
  if (!results.length) {
    md.push("_No threads matched the triage query._");
  }
  for (const { thread, decision } of results) {
    md.push(`## ${decision.label}: ${thread.subject}`);
    md.push(`- **From:** ${thread.from}`);
    md.push(`- **Summary:** ${decision.summary}`);
    md.push(`- **Why:** ${decision.reason}`);
    md.push(`- **Needs reply:** ${decision.needs_reply ? "yes" : "no"}`);
    if (decision.needs_reply && decision.draft_reply) {
      md.push("", "**Drafted reply:**", "", "```", decision.draft_reply, "```");
    }
    md.push("");
  }
  writeFileSync(path, md.join("\n"), "utf8");
  return path;
}
