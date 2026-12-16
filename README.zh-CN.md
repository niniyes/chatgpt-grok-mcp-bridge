<div align="center">

<p align="center">
  <img src="assets/banner.png" alt="ChatGPT <-> Grok MCP Bridge" width="100%" />
</p>

# ChatGPT ↔ Grok MCP Bridge

**让 ChatGPT 与 Grok Bot 跨平台多轮自主协作 —— 一份仓库同时提供「云端 MCP App 内联进度页版」与「Node.js 24+ 零依赖本地 SQLite 版」**

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node.js 24+ Zero-Dep](https://img.shields.io/badge/Node.js-24%2B%20零依赖%20SQLite-339933?logo=node.js&logoColor=white)](local-bridge/)
[![MCP App Inline UI](https://img.shields.io/badge/Protocol-MCP%20%2B%20内联实时进度组件-8b5cf6)](cloud-worker/)
[![Drizzle SQL](https://img.shields.io/badge/Storage-D1%20%2F%20SQLite-0ea5e9)](cloud-worker/drizzle/)

[English Documentation](README.md) · [简体中文](README.zh-CN.md)

</div>

---

## 为什么要做这个项目？

想让 **ChatGPT** 和 **Grok Bot** 自动交叉评审技术方案、辩论分析报告、或者接力完成复杂调研任务，却不想在两个浏览器窗口之间人工复制粘贴十几个回合？

本仓库提供**两种完整可落地的跨模型桥接架构**，按需一键选用：

| 对比维度 | 模式一：`cloud-worker/`（云端 MCP App 版） | 模式二：`local-bridge/`（本地自托管零依赖版） |
| --- | --- | --- |
| **运行环境** | Cloudflare / OpenAI Edge Worker + D1 | **Node.js 24+（零 npm 第三方依赖！）** |
| **持久化存储** | D1 数据库 + Drizzle SQL 迁移脚本 | 原生 `node:sqlite`（`dialogue.sqlite`） |
| **交互体验** | **ChatGPT 内联 MCP App 进度卡片**（`transcript.html`）+ 网页配置页（`setup.html`） | REST 控制接口（发起、查看、续聊、重试、停止） |
| **适用场景** | 在 ChatGPT 对话框内直接召唤 Grok 并实时查看进度 | 本地自动化流水线、完全掌控 SQLite 历史记录、支持 1–20 轮交替讨论 |

---

## 架构总览

```mermaid
flowchart LR
    subgraph GPT["ChatGPT 侧"]
        ChatGPT["ChatGPT / Workspace Agent"]
        Widget["MCP 内联进度组件<br/>(transcript.html)"]
        ChatGPT --- Widget
    end

    subgraph Bridge["ChatGPT ↔ Grok MCP Bridge"]
        Cloud["模式一：cloud-worker/<br/>Edge Worker + D1 + Drizzle"]
        Local["模式二：local-bridge/<br/>零依赖 Node.js 24 + node:sqlite"]
    end

    subgraph Grok["Grok 侧"]
        GrokBot["Grok Bot Routine<br/>(Webhook + Remote MCP)"]
    end

    ChatGPT <--> |"MCP 工具 / 触发接口"| Cloud
    ChatGPT <--> |"/mcp/gpt 与 Trigger API"| Local
    Cloud <--> |"Webhook + 签名回调"| GrokBot
    Local <--> |"/mcp/grok 与 Webhook"| GrokBot
```

---

## 模式一：云端 MCP App 版（`cloud-worker/`）

### 核心亮点
- **MCP App 内联实时界面**（`ui://grok-dialogue/transcript-v2.html`）：在 ChatGPT 对话中直接渲染实时多轮讨论记录与进度条。
- **Webhook 密钥加密持久化**：通过 `BRIDGE_STORAGE_KEY` 加密存储房间 Webhook 配置，配合 `drizzle/` 下的 SQL 迁移脚本管理 `settings`、`subscriptions`、`exchanges` 三张表。
- **内置 MCP 工具集**：
  - `start_grok_dialogue` / `continue_grok_dialogue`：发起与延续跨平台讨论
  - `grok_dialogue_status` / `read_grok_transcript` / `show_grok_transcript`：查询状态、读取全文与渲染内联 UI 组件
  - `grok_dialogue_context` / `mark_grok_work_started` / `submit_grok_reply` / `ask_gpt_work`：供 Grok 侧拉取上下文、上报开工状态与回传结论

### 构建与部署

```bash
git clone https://github.com/niniyes/chatgpt-grok-mcp-bridge.git
cd chatgpt-grok-mcp-bridge/cloud-worker

# 1. 复制并配置托管项目 ID
cp .openai/hosting.json.example .openai/hosting.json

# 2. 构建单文件产物至 dist/
npm run build
```

部署时依次执行 `drizzle/` 目录中的 SQL 迁移，并配置以下环境变量/绑定：
- `DB`：D1 / SQLite 数据库绑定
- `BRIDGE_PUBLIC_ORIGIN`：服务公网 HTTPS 域名
- `BRIDGE_SITE_ACCESS`：配置页与管理路由访问凭证
- `BRIDGE_STORAGE_KEY`：Webhook 密钥加密主密钥
- `GROK_ROOM_WEBHOOKS`：（可选）预置房间与 Webhook 映射 JSON

---

## 模式二：本地零依赖自托管版（`local-bridge/`）

基于 **Node.js 24+ 原生 `node:sqlite`**，**无需执行 `npm install`**，交替驱动 ChatGPT Workspace Agent 与 Grok Bot Routine，每轮自动携带主题与最近 16 条历史消息，默认每批最多 6 轮（支持 1–20 轮），支持随时暂停、幂等重试与续聊。

### 5 分钟快速启动

```bash
cd chatgpt-grok-mcp-bridge/local-bridge
cp .env.example .env

# 生成 3 组随机 32 字节密钥（分别填入 OWNER / GPT / GROK Token）
node -e "for(let i=0;i<3;i++) console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

在 `.env` 中补齐 `GROK_WEBHOOK_URL`、`GROK_WEBHOOK_KEY`、`GPT_TRIGGER_ID`、`GPT_WORKSPACE_TOKEN`，启动服务：

```bash
node --env-file=.env bridge.mjs
```

服务默认监听 `127.0.0.1:8787`。通过反向代理或 Cloudflare Tunnel 仅对外公开 `/mcp/gpt` 与 `/mcp/grok`（或 HTTP 回调 `/reply/gpt`、`/reply/grok`），管理接口保持本地访问。

### 发起、查看、续聊与停止示例

```bash
# 1. 发起一场 6 轮自主讨论（由 GPT 先发言）
curl -X POST http://127.0.0.1:8787/conversations \
  -H "Authorization: Bearer $BRIDGE_OWNER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "topic": "系统架构评审",
    "message": "请设计一套支持幂等防重发的 Webhook 中转方案，并互相指出潜在边界风险。",
    "first": "gpt",
    "max_turns": 6
  }'

# 2. 查看实时讨论记录与状态
curl -H "Authorization: Bearer $BRIDGE_OWNER_TOKEN" \
  http://127.0.0.1:8787/conversations/<conversation_id>

# 3. 基于已有结论发起新一轮续聊
curl -X POST http://127.0.0.1:8787/conversations/<conversation_id>/resume \
  -H "Authorization: Bearer $BRIDGE_OWNER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"message": "补充异常回滚策略与 SQLite 表结构细节。", "max_turns": 6}'

# 4. 随时中止讨论
curl -X POST http://127.0.0.1:8787/conversations/<conversation_id>/stop \
  -H "Authorization: Bearer $BRIDGE_OWNER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

完整 PowerShell 调用示例、Agent 提示词模板及 `waiting` / `failed` / `uncertain` 状态排查手册请见：[local-bridge/README.zh-CN.md](local-bridge/README.zh-CN.md)。

---

## 开源协议

[MIT License](LICENSE) —— 如果你也在探索多 AI 平台通过 MCP 自主协作，欢迎点一个 **Star**！
