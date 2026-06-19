#!/usr/bin/env node
// cli.js - command-line entry point.
//
//   inbox-triage dryrun     Run the full pipeline on the bundled SAMPLE inbox,
//                           print the label + draft plan, write a report - and
//                           write NOTHING to Gmail. CI-safe; needs no Gmail auth.
//   inbox-triage triage     Run on your REAL Gmail (via `npm run auth`). Reads,
//                           triages, shows the plan, then asks for an explicit
//                           "yes" before it applies labels + creates drafts.
//                           It can NEVER send a reply - drafts only.
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { config } from "./config.js";
import { runTriage, applyPlan } from "./pipeline.js";

function banner(line) {
  console.log("\n" + "─".repeat(64));
  console.log(line);
  console.log("─".repeat(64));
}

function printPlan(text, reportPath) {
  console.log("\n" + text);
  console.log(`\n📄 Saved report: ${reportPath}`);
}

async function cmdDryrun() {
  banner("DRY RUN - triages the SAMPLE inbox and writes NOTHING to Gmail");
  console.log("\n(Uses bundled fake threads in data/sample-mailbox.json - no Gmail needed.)");

  const { results, planText, reportPath } = await runTriage({ source: "sample" });
  printPlan(planText, reportPath);

  banner("WHAT WOULD HAPPEN (nothing happens in a dry run)");
  const drafts = results.filter((r) => r.decision.needs_reply && r.decision.draft_reply).length;
  console.log(`  Labels would be applied to ${results.length} thread(s).`);
  console.log(`  ${drafts} reply DRAFT(s) would be created in your Drafts folder.`);
  console.log(`  0 emails sent. The kit has no send permission and never will.`);
  console.log(`\n  DRY_RUN=${config.dryRun}  → no labels written, no drafts created, nothing sent.`);

  banner("✅ Dry run complete. Plan created. Touched no mailbox.");
}

async function cmdTriage() {
  banner("TRIAGE - reads your real Gmail, then asks before writing labels + drafts");

  const { results, planText, reportPath } = await runTriage({ source: "gmail" });
  printPlan(planText, reportPath);

  if (!results.length) {
    banner("✅ Nothing to triage. Done.");
    return;
  }

  // Lock 1: global kill switch. In dry-run, plan only - write nothing.
  if (config.dryRun) {
    banner("DRY_RUN is on (default) - this is a hard kill switch");
    console.log("  Labels and drafts were PLANNED but NOT written to your Gmail.");
    console.log("  To let the kit apply labels + create drafts, set DRY_RUN=false in .env");
    console.log("  on a machine where you mean it. (It still only ever drafts - never sends.)");
    banner("✅ Plan ready. Wrote nothing to Gmail.");
    return;
  }

  // Lock 2: explicit confirmation, unless AUTO_APPLY is deliberately turned on.
  if (!config.autoApply) {
    const rl = createInterface({ input: stdin, output: stdout });
    const answer = (
      await rl.question('\nApply these labels and create these DRAFTS in Gmail? Type "yes": ')
    ).trim();
    await rl.close();
    if (answer.toLowerCase() !== "yes") {
      banner("✋ Not confirmed. Wrote nothing to Gmail.");
      return;
    }
  } else {
    console.log("\n(AUTO_APPLY=true - applying without a prompt. Still drafts only, never sends.)");
  }

  const { labeled, drafted, errors } = await applyPlan(results);
  banner(`✅ Applied ${labeled} label(s), created ${drafted} draft(s). Sent 0 emails.`);
  console.log("   Open Gmail, review the labels and Drafts, edit, and hit send yourself.");
  if (errors.length) {
    console.log(`\n⚠️  ${errors.length} item(s) had problems:`);
    for (const e of errors) console.log(`   - ${e}`);
  }
}

async function main() {
  const [cmd] = process.argv.slice(2);
  try {
    switch (cmd) {
      case "dryrun":
        await cmdDryrun();
        break;
      case "triage":
        await cmdTriage();
        break;
      default:
        console.log(
          [
            "inbox-triage-kit - label, summarize, and draft replies with Claude.\n",
            "Usage:",
            "  npm run setup     Create your .env (Claude key + Gmail OAuth + preferences)",
            "  npm run auth      Connect your Gmail once (read + label + draft scopes only)",
            "  npm run dryrun    Triage the SAMPLE inbox; write nothing (CI-safe, no Gmail)",
            "  npm run triage    Triage your real Gmail; confirm before labels + drafts",
            "",
            "The kit reads mail, applies labels, and writes DRAFTS. It never sends.",
          ].join("\n"),
        );
    }
  } catch (err) {
    console.error(`\n❌ ${err.message}`);
    process.exitCode = 1;
  }
}

main();
