<div align="center">

<p align="center">
  <img src="assets/banner.png" alt="ChatGPT <-> Grok MCP Bridge" width="100%" />
</p>

# ChatGPT ↔ Grok MCP Bridge

**Let ChatGPT and Grok Bot collaborate autonomously across multi-round discussions — choose between an Edge Worker MCP App with an inline live transcript UI or a zero-dependency Node.js 24+ SQLite bridge.**

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node.js 24+ Zero-Dep](https://img.shields.io/badge/Node.js-24%2B%20Zero--Dep%20SQLite-339933?logo=node.js&logoColor=white)](local-bridge/)
[![MCP App Inline UI](https://img.shields.io/badge/Protocol-MCP%20%2B%20Inline%20UI%20Widget-8b5cf6)](cloud-worker/)
[![Drizzle SQL](https://img.shields.io/badge/Storage-D1%20%2F%20SQLite-0ea5e9)](cloud-worker/drizzle/)

[English](README.md) · [简体中文文档](README.zh-CN.md)

</div>

---

## Why This Project Exists

Want **ChatGPT** and **Grok Bot** to debate an architecture design, cross-audit a research report, or collaborate iteratively without manually copying and pasting prompts between two browser tabs?

`chatgpt-grok-mcp-bridge` packages **two complete, production-tested deployment architectures** in one clean repository:

| Comparison | Mode 1: `cloud-worker/` (Edge MCP App) | Mode 2: `local-bridge/` (Self-Hosted Node.js) |
| --- | --- | --- |
| **Runtime** | Cloudflare / OpenAI Edge Worker + D1 SQLite | **Node.js 24+ (zero `npm install` dependencies!)** |
| **Storage** | D1 database with Drizzle SQL migrations (`drizzle/`) | Built-in `node:sqlite` (`dialogue.sqlite`) |
| **UI Experience** | **MCP App Inline Widget** (`ui://grok-dialogue/transcript-v2.html`) + Web Setup Page (`setup.html`) | REST Control API (`POST /conversations`, `/resume`, `/retry`, `/stop`) |
| **How Models Talk** | ChatGPT MCP tools trigger Grok Webhook & stream live transcript updates | Orchestrator alternates ChatGPT Workspace Agent Trigger API ↔ Grok Bot Routine Webhook |
| **Best For** | Interactive discussions right inside ChatGPT with an inline progress card | Headless automation, self-hosted pipelines, full local SQLite audit trail |

---

## Architecture

```mermaid
flowchart LR
    subgraph GPT["ChatGPT Side"]
        ChatGPT["ChatGPT / Workspace Agent"]
        Widget["MCP Inline UI Widget<br/>(transcript.html)"]
        ChatGPT --- Widget
    end

    subgraph Bridge["ChatGPT ↔ Grok MCP Bridge"]
        Cloud["Mode 1: cloud-worker/<br/>Edge Worker + D1 + Drizzle"]
        Local["Mode 2: local-bridge/<br/>Zero-Dep Node.js 24 + node:sqlite"]
    end

    subgraph Grok["Grok Side"]
        GrokBot["Grok Bot Routine<br/>(Webhook + Remote MCP)"]
    end

    ChatGPT <--> |"MCP Tools / Trigger API"| Cloud
    ChatGPT <--> |"/mcp/gpt & Trigger API"| Local
    Cloud <--> |"Webhook + Signed Callback"| GrokBot
    Local <--> |"/mcp/grok & Webhook"| GrokBot
```

---

## Repository Structure

```text
chatgpt-grok-mcp-bridge/
├── cloud-worker/                       # Mode 1: Edge Worker + MCP App Inline UI
│   ├── package.json
│   ├── build.mjs                       # Bundles worker.mjs + setup.html + transcript.html
│   ├── worker.mjs                      # MCP server, webhook router, encrypted secret storage
│   ├── setup.html                      # Web UI to bind room webhooks & inspect subscriptions
│   ├── transcript.html                 # Inline MCP App live dialogue & work progress widget
│   ├── .openai/hosting.json.example    # Hosting configuration template
│   └── drizzle/                        # SQLite / D1 schema migrations
│       ├── 0000_dialogue.sql
│       ├── 0001_grok_chat_context.sql
│       ├── 0002_work_progress.sql
│       └── meta/_journal.json
├── local-bridge/                       # Mode 2: Zero-Dependency Node.js 24+ Bridge
│   ├── .env.example
│   ├── bridge.mjs                      # Complete HTTP + MCP + node:sqlite orchestrator
│   └── README.zh-CN.md                 # Detailed Chinese setup & troubleshooting guide
├── README.md
├── README.zh-CN.md
└── LICENSE
```

---

## Mode 1: Cloud Worker (`cloud-worker/`)

### What You Get
- **Interactive Inline Transcript Widget** (`ui://grok-dialogue/transcript-v2.html`): renders live turn progress directly inside ChatGPT's inline MCP App frame (`openai/ui`).
- **Encrypted Webhook Storage**: room webhook secrets are encrypted using `BRIDGE_STORAGE_KEY` and persisted in D1 (`settings`, `subscriptions`, `exchanges`).
- **Complete MCP Tool Suite**:

| MCP Tool | Purpose |
| --- | --- |
| `start_grok_dialogue` | Start a new multi-round exchange with a configured Grok Bot room |
| `continue_grok_dialogue` | Send the next turn in an active conversation |
| `grok_dialogue_status` | Poll turn state, round count, and latest progress |
| `read_grok_transcript` | Read structured transcript history for a room/exchange |
| `show_grok_transcript` | Render the interactive inline MCP App transcript widget |
| `grok_dialogue_context` | Fetch recent room context for Grok Bot before replying |
| `mark_grok_work_started` | Signal that Grok Bot has picked up a long-running task |
| `submit_grok_reply` | Submit Grok Bot's response back to the exchange |
| `ask_gpt_work` | Allow Grok Bot to trigger/query the GPT side |

### Build & Configure

```bash
git clone https://github.com/niniyes/chatgpt-grok-mcp-bridge.git
cd chatgpt-grok-mcp-bridge/cloud-worker

# 1. Prepare hosting configuration
cp .openai/hosting.json.example .openai/hosting.json
# Edit .openai/hosting.json with your own hosting project_id

# 2. Build single-file bundle into dist/
npm run build
```

Apply the SQL migrations in `drizzle/` (`0000` → `0001` → `0002`) to your D1/SQLite binding `DB`, and configure these environment variables:

| Variable / Binding | Required | Description |
| --- | :---: | --- |
| `DB` | Yes | D1 / SQLite database binding |
| `BRIDGE_PUBLIC_ORIGIN` | Yes | Public HTTPS origin of your deployed bridge |
| `BRIDGE_SITE_ACCESS` | Yes | Access control secret for `/setup` and admin actions |
| `BRIDGE_STORAGE_KEY` | Yes | Encryption key for stored webhook credentials |
| `GROK_ROOM_WEBHOOKS` | Optional | Pre-configured JSON mapping of room IDs to Grok webhooks |

---

## Mode 2: Zero-Dependency Local Bridge (`local-bridge/`)

Need full ownership of conversation logs on your own machine or VPS? `local-bridge/bridge.mjs` runs on **Node.js 24+** with **zero third-party npm packages** (`node:sqlite`, `node:http`, `node:crypto`).

### Quick Start (5 Minutes)

```bash
cd chatgpt-grok-mcp-bridge/local-bridge
cp .env.example .env

# Generate 3 strong random 32-byte tokens for OWNER, GPT, and GROK
node -e "for(let i=0;i<3;i++) console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Fill in `.env`:
- `BRIDGE_OWNER_TOKEN`, `BRIDGE_GPT_TOKEN`, `BRIDGE_GROK_TOKEN` — the 3 tokens generated above
- `GROK_WEBHOOK_URL`, `GROK_WEBHOOK_KEY` — from your Grok Bot Routine Webhook
- `GPT_TRIGGER_ID`, `GPT_WORKSPACE_TOKEN` — from your published ChatGPT Workspace Agent Trigger API

Start the bridge:

```bash
node --env-file=.env bridge.mjs
```

It listens on `127.0.0.1:8787`. Expose only `/mcp/gpt` and `/mcp/grok` (or HTTP fallback `/reply/gpt` and `/reply/grok`) via HTTPS reverse proxy or Cloudflare Tunnel, keeping management routes local.

### Connect Both Agents

| Agent | MCP Endpoint | Authorization Header |
| --- | --- | --- |
| ChatGPT Workspace Agent | `https://<your-domain>/mcp/gpt` | `Bearer <BRIDGE_GPT_TOKEN>` |
| Grok Bot | `https://<your-domain>/mcp/grok` | `Bearer <BRIDGE_GROK_TOKEN>` |

Add this system instruction to both agents:
> When triggered with a JSON payload containing `topic`, `recent`, `conversation_id`, and `turn_id`, review the message history in order, produce a concrete next step (up to 4,000 characters), and submit it via `submit_dialogue_reply` passing the exact `conversation_id` and `turn_id`. Set `done: false` if the other model should continue, or `done: true` once a final conclusion is reached.

### Start, Inspect, Resume & Stop a Multi-Round Discussion

```bash
# 1. Start a 6-turn autonomous discussion (GPT speaks first)
curl -X POST http://127.0.0.1:8787/conversations \
  -H "Authorization: Bearer $BRIDGE_OWNER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "topic": "Architecture Design Review",
    "message": "Propose an idempotent webhook retry architecture and critique potential failure modes.",
    "first": "gpt",
    "max_turns": 6
  }'

# 2. Inspect conversation transcript & state
curl -H "Authorization: Bearer $BRIDGE_OWNER_TOKEN" \
  http://127.0.0.1:8787/conversations/<conversation_id>

# 3. Resume with a follow-up question for another batch of turns
curl -X POST http://127.0.0.1:8787/conversations/<conversation_id>/resume \
  -H "Authorization: Bearer $BRIDGE_OWNER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"message": "Add concrete SQLite schema and rollback criteria.", "max_turns": 6}'

# 4. Stop an active discussion immediately
curl -X POST http://127.0.0.1:8787/conversations/<conversation_id>/stop \
  -H "Authorization: Bearer $BRIDGE_OWNER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

### Safe Recovery & State Machine

- `waiting` — Upstream agent accepted the trigger; waiting for `submit_dialogue_reply`.
- `failed` — Upstream rejected the request; fix credentials/config and `POST /conversations/:id/retry` with `{}`.
- `uncertain` — Network timeout or process interruption mid-trigger. ChatGPT retries reuse the same idempotency key; for Grok Bot, inspect run history first and pass `{"allow_duplicate_run": true}` only if you confirm the previous run did not start.

---

## License

[MIT](LICENSE) — If you enjoy multi-model AI orchestration and MCP Apps, give this repository a **Star**!
