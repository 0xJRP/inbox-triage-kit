#!/usr/bin/env node
// mcp-server.js - expose inbox triage as MCP tools.
//
// This is the official Model Context Protocol server (@modelcontextprotocol/sdk)
// that fronts the triage brain. Any MCP-aware client (Claude Desktop, an agent)
// can call these tools to triage a pasted email or run the dry-run plan.
//
// Tools (all READ-ONLY - this server reads and plans; it never writes to Gmail):
//   triage_message   classify + summarize a single pasted email, draft a reply
//   triage_dryrun    run the bundled sample inbox and return the plan as text
//
// Run standalone:  npm run mcp     (speaks MCP over stdio)
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { triageThread } from "./triage-engine.js";
import { runTriage } from "./pipeline.js";

function ok(text) {
  return { content: [{ type: "text", text }] };
}

async function main() {
  const server = new McpServer({
    name: "inbox-triage",
    version: "1.0.0",
  });

  server.registerTool(
    "triage_message",
    {
      title: "Triage one email",
      description:
        "Classify a single email (label + one-line summary), decide whether it needs a reply, and draft one if so. Read-only - writes nothing to any mailbox.",
      inputSchema: {
        subject: z.string().describe("The email subject line."),
        from: z.string().optional().describe("Sender, e.g. 'Dana <dana@example.com>'."),
        body: z.string().describe("The email body text."),
      },
    },
    async ({ subject, from, body }) => {
      const thread = {
        subject: subject || "(no subject)",
        from: from || "",
        to: "",
        date: new Date().toUTCString(),
        body: body || "",
        snippet: (body || "").slice(0, 120),
        messageCount: 1,
      };
      const d = await triageThread(thread);
      const lines = [
        `Label: ${d.label}`,
        `Summary: ${d.summary}`,
        `Why: ${d.reason}`,
        `Needs reply: ${d.needs_reply ? "yes" : "no"}`,
      ];
      if (d.needs_reply && d.draft_reply) lines.push("", "Drafted reply:", d.draft_reply);
      return ok(lines.join("\n"));
    },
  );

  server.registerTool(
    "triage_dryrun",
    {
      title: "Dry-run the sample inbox",
      description:
        "Run the bundled sample inbox through the triage brain and return the full plan as text. Read-only; writes nothing.",
      inputSchema: {},
    },
    async () => {
      const { planText } = await runTriage({ source: "sample" });
      return ok(planText);
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Note to stderr so stdout stays a clean MCP channel.
  console.error("inbox-triage MCP server ready. 2 read-only tools (triage_message, triage_dryrun).");
}

main().catch((err) => {
  console.error(`MCP server failed: ${err.message}`);
  process.exit(1);
});
