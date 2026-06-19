# inbox-triage-kit

**Point Claude at your Gmail. Wake up to a sorted inbox. You hit send.**

Claude reads your new mail, applies labels (Lead / Invoice / FYI / Needs reply), writes a one-line summary per thread, and **drafts replies straight into Gmail's Drafts folder**. Then it stops. Nothing sends. You open Gmail, glance at the labels and summaries, edit the drafts that need it, and press send yourself.

> "Spent the first hour of every morning sorting and re-reading the same forty emails."

…becomes a labeled inbox with a draft already waiting on the three that actually need a reply.

This is a real, runnable, MIT-licensed kit. No paywall, no neutered features. Run it on your own machine, against your own Google account.

---

## Quickstart

```bash
git clone https://github.com/0xJRP/inbox-triage-kit.git
cd inbox-triage-kit
npm install
npm run setup     # friendly wizard: Claude API key + Google OAuth + your name
npm run dryrun    # triages a SAMPLE inbox and writes NOTHING (no Gmail needed)
```

`npm run dryrun` calls Claude, triages a bundled sample inbox, prints the exact labels and reply drafts it *would* create, and saves a report into `out/` - then writes nothing to any mailbox. It is the safest way to see the whole pipeline end to end, and it does not even need Gmail connected. (It needs `ANTHROPIC_API_KEY` set, since it actually calls Claude.)

When you are ready to triage your real inbox:

```bash
npm run auth      # one-time: opens a browser, you grant Gmail access
npm run triage    # reads your mail, shows the plan, asks before labels + drafts
```

`npm run triage` reads your real Gmail, shows you the plan, and only writes labels + drafts after you confirm (and after you have turned `DRY_RUN` off). It can **never** send a reply - see the safety model below.

---

## What it does

```
   Your Gmail               Claude brain              Back to Gmail
  ┌──────────┐   ───▶   ┌────────────────┐   ───▶   ┌──────────────────┐
  │ new mail │          │ label + 1-line │          │ labels applied   │
  │ threads  │          │ summary + does │          │ summaries logged │
  │          │          │ it need reply? │          │ DRAFTS in Drafts │
  └──────────┘          └────────────────┘          └──────────────────┘
   read-only fetch        drafts a reply             nothing sends -
   (no send scope)        in YOUR voice              YOU review & send
```

1. **Connect Gmail.** A one-time OAuth step (`npm run auth`) - the **same Google step as the Secretary kit** (Lesson 2). Reuse that flow: a Google Cloud "Desktop app" OAuth client, paste id + secret, grant access in the browser. The kit caches a refresh token locally and never prompts again.
2. **A brain.** Claude reads each new thread and returns a structured decision: one label from your allowed set, a one-line summary, whether it is actually waiting on a reply, and - if so - a short reply drafted in your voice. Structured outputs (`messages.parse` + `zodOutputFormat`) keep the label constrained to your exact set, so it can't invent a category.
3. **Back into Gmail.** The kit creates any missing labels (nested under a `Triage/` parent), applies the chosen label to each thread, and drops each drafted reply into your **Drafts** folder, threaded onto the original conversation.
4. **Your review.** You open Gmail. The labels and summaries tell you what is what at a glance; the drafts are already written on the threads that need a reply. Edit, then send - by hand.

### Triage as an MCP tool

The brain is also exposed as an [MCP](https://modelcontextprotocol.io) server (`npm run mcp`, built on the official `@modelcontextprotocol/sdk`). It offers two **read-only** tools - `triage_message` (classify + summarize + draft a single pasted email) and `triage_dryrun` (run the sample inbox plan) - so any MCP-aware client (Claude Desktop, an agent) can triage without ever being able to write to your mailbox.

---

## The safety model - read, label, draft. Never send.

This kit is **draft-first by design**, and the strongest lock is structural: the kit never asks Google for permission to send.

- **No send scope, ever.** The OAuth flow requests exactly three Gmail scopes: `gmail.readonly` (read threads), `gmail.labels` (create + apply labels), and `gmail.compose` (create drafts). There is intentionally **no `gmail.send` scope**. Even if every other guard failed, Google would refuse a send - the kit was never granted that power.
- **Two locks guard every write to Gmail.** Labels and drafts are written only when (1) `DRY_RUN=false` in your `.env` **and** (2) you type `yes` at the confirmation prompt. `DRY_RUN` defaults to `true` on a fresh checkout - a hard kill switch that makes every write path a no-op until you deliberately turn it off.
- **Confirm-before-write on the real-mail path.** `npm run triage` always shows you the full plan first and waits for an explicit typed `yes` before touching your account.
- **Auto-apply ships OFF.** There is an `AUTO_APPLY` switch to skip the confirmation prompt for unattended runs. It is `false` by default and documented as such. Even with it on, the kit still only applies labels and creates drafts - it cannot send.
- **Your data stays in your Google account.** Drafts and labels live in your mailbox. The kit reads threads to triage them, sends the text to Claude for the decision, and writes the result back as drafts/labels. Nothing is stored on a third-party server by the kit.

| Path | What guards it |
|---|---|
| Fetch + triage threads (Claude call) | Read-only Gmail scope; writes nothing back |
| Render plan + save report to `out/` | Local file write only |
| **Apply labels in Gmail** | `DRY_RUN=false` **and** typed `yes` (or `AUTO_APPLY=true`) |
| **Create reply drafts in Gmail** | Same two locks; drafts only, never sent |
| Send a reply | **Impossible - no send scope is requested** |

CI / demos stay safe automatically: with `DRY_RUN=true` (the default), `npm run dryrun` runs the whole pipeline against the bundled sample inbox and provably writes nothing.

---

## Configuration

Run `npm run setup`, or copy `.env.example` to `.env` and fill it in. Every value can also be supplied as a real environment variable, so `npm run dryrun` works non-interactively in CI:

```bash
ANTHROPIC_API_KEY=sk-ant-... npm run dryrun
```

Key settings (see `.env.example` for all of them, with comments):

| Variable | What it's for |
|---|---|
| `ANTHROPIC_API_KEY` | Your Claude API key (from console.anthropic.com) |
| `ANTHROPIC_MODEL` | Defaults to `claude-opus-4-8`. For high-volume use, `claude-haiku-4-5` is cheaper and faster |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Your Google OAuth "Desktop app" client (reuse the Secretary kit's Google step) |
| `OWNER_NAME` / `OWNER_SIGNATURE` | Your name and sign-off, so drafted replies sound like you |
| `TRIAGE_QUERY` | Gmail search picking which threads to triage (e.g. `in:inbox is:unread newer_than:7d`) |
| `TRIAGE_LABELS` | The labels Claude may apply (default `Lead,Invoice,FYI,Needs reply`) |
| `DRY_RUN` | Global kill switch. `true` (default) = nothing is written to Gmail |
| `AUTO_APPLY` | Skip the confirm prompt when `DRY_RUN=false`. Ships OFF. Still drafts only |

### Reuse the Secretary kit's Google step

The Gmail connection here is the **same OAuth flow as the Secretary kit (Lesson 2)**: a Google Cloud "Desktop app" OAuth client, the client id + secret in your `.env`, and a one-time browser consent (`npm run auth`). If you already did that lesson, you can reuse the same Google Cloud project - just add the Gmail API and create a fresh OAuth client for this kit. The scopes differ on purpose: this kit asks only for read + labels + compose, never send.

### Which model?

The default is `claude-opus-4-8` - the most capable Opus-tier model, great while you are dialing in your labels and the voice of your drafts. Once triage is reliable and you are running it on a schedule over high volume, set `ANTHROPIC_MODEL=claude-haiku-4-5` for a cheaper, faster option. Labeling and short-reply drafting are clean structured tasks, so Haiku handles them well.

---

## How it's built

- **Runtime:** Node.js, ES modules.
- **Brain:** the official Anthropic SDK (`@anthropic-ai/sdk`) with structured outputs (`messages.parse` + `zodOutputFormat`) so each triage decision comes back as a typed object, with the label constrained to your allowed set. Model defaults to `claude-opus-4-8`.
- **Gmail:** the official `googleapis` client for read / labels / compose. OAuth via a one-time loopback consent flow.
- **Tools:** the official MCP SDK (`@modelcontextprotocol/sdk`) exposes triage as read-only tools.
- **Email plumbing:** `nodemailer` is included for building well-formed reply drafts; the kit has no send path of its own.

```
src/
  config.js         # loads .env (and real env vars) into typed config
  google-auth.js    # one-time Gmail OAuth (read + labels + compose scopes only)
  gmail.js          # fetch threads, ensure/apply labels, create reply DRAFTS
  triage-engine.js  # the Claude brain - label + summary + needs-reply + draft
  render.js         # triage results → terminal plan + a saved Markdown report
  pipeline.js       # fetch → triage → render (writes nothing); applyPlan (gated)
  cli.js            # dryrun / triage commands (confirm-before-write)
  setup.js          # the first-run wizard (writes .env)
  mcp-server.js     # MCP server exposing triage as read-only tools
data/
  sample-mailbox.json   # fake inbox the dry run uses (no Gmail needed)
out/
  (saved triage reports land here)
```

---

## DIY, or have us run it

You just got a complete, working inbox-triage bot for free. Run it yourself - that's the whole idea.

When you're ready for the production version, that's where we come in. **Rabbithole wires this to your real stack and runs it for your team:** scheduled triage on a server, your CRM and ticketing system, smarter routing rules, team inboxes and shared labels, draft-quality tuned to your business, and guardrails matched to how your shop actually handles mail.

**You can run this yourself - or we'll build the production version for your whole team. → [rabbithole.consulting](https://rabbithole.consulting)**

---

## License

MIT © 2026 Rabbithole Consulting. See [LICENSE](./LICENSE). Use it, fork it, ship it.
