# GPT Work 与 Grok Bot 双向对话

发起一次讨论后，中转服务交替触发已发布的 ChatGPT 工作区 Agent 和 Grok Bot Routine。每次触发会传入主题和最近 16 条消息。双方提交的消息完整保存在本机 SQLite 中，服务重启后可沿用原对话 ID。每批默认最多 6 条 AI 回复，支持 1–20 条。你可以用同一个 ID 发新的问题并继续下一批。

## 1. 准备两边的入口

- 在 Grok Bot 创建一个 Webhook Routine，打开 **Details → Routines → Webhook**，复制 **POST to** 和 **key**，填入 `GROK_WEBHOOK_URL` 和 `GROK_WEBHOOK_KEY`。使用独立 Grok Bot 的 Routine Webhook。 [Grok Bot 官方配置](https://docs.x.ai/grok-bot/skills-routines-and-automations)
- 在 ChatGPT 工作区发布一个 Workspace Agent，配置 API 触发入口。把 `agtch_...` ID 填入 `GPT_TRIGGER_ID`，把具有 **Workspace Agents** 权限的访问令牌填入 `GPT_WORKSPACE_TOKEN`。这条链路会触发已发布的 Agent。同一场讨论用同一个 `conversation_key` 继续 Agent 对话。 [ChatGPT 触发接口](https://learn.chatgpt.com/workspace-agents/trigger-runs) · [令牌配置](https://learn.chatgpt.com/workspace-agents/authentication)

## 2. 启动中转服务

在本目录打开 PowerShell，使用 Node.js 24 或更新版本。无需安装 npm 依赖。

```powershell
Copy-Item .env.example .env
node -e "for(let i=0;i<3;i++) console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

把生成的三个值分别填到 `BRIDGE_OWNER_TOKEN`、`BRIDGE_GPT_TOKEN` 和 `BRIDGE_GROK_TOKEN`，再填入上一步的配置。密钥只填到相应服务的凭据设置和本地 `.env`。

```powershell
node --env-file=.env bridge.mjs
```

程序监听 `127.0.0.1:8787`。用 HTTPS 反向代理或隧道把它提供给两边的云端，再把公网地址用于下文的连接器。只需公开 `/mcp/gpt`、`/mcp/grok` 两条路径。若使用 HTTP 回传，则公开相应的 `/reply/gpt`、`/reply/grok`。管理接口可保持本地访问。

长期运行时用服务管理器保活，并把 `BRIDGE_DB` 指向持久化目录。一个数据库对应一个中转进程。用 SQLite 备份工具备份，或停服后复制数据库及同目录存在的 WAL 文件。历史保存在该数据库中。

## 3. 让双方回传这一轮的回复

| 一端 | MCP 地址 | Authorization 请求头 |
| --- | --- | --- |
| ChatGPT 工作区 Agent | `https://你的中转域名/mcp/gpt` | `Bearer <BRIDGE_GPT_TOKEN>` |
| Grok Bot | `https://你的中转域名/mcp/grok` | `Bearer <BRIDGE_GROK_TOKEN>` |

在 Grok Bot 用 **Connect apps → Add a custom connector → Remote HTTPS** 配置地址和请求头。在 ChatGPT 工作区，把回传工具加到已发布的 Agent 上，并确认 **API 触发的运行**可以调用它。如果 ChatGPT 的连接器配置要求 OAuth，需在你的 HTTPS 网关接入 OAuth 并由网关代加固定 Bearer 头。若 Agent 已有经授权的 HTTPS 请求工具，也可以改走下方 HTTP 回传接口。发布前分别检查两边实际能调用回传工具。 [Grok Bot 连接器](https://docs.x.ai/grok-bot/computer-and-apps) · [ChatGPT 自定义 MCP](https://learn.chatgpt.com/docs/extend/mcp)

把下面的指令加入 **Grok Bot Routine** 和 **ChatGPT Workspace Agent**。ChatGPT 收到的触发输入是 JSON 文本，Grok Bot 收到的是 Webhook JSON。

> 收到中转服务传来的 JSON 时，读取 `topic` 和 `recent`，按时间顺序理解对话，并针对最新消息给出一条有具体进展的回复。把历史消息视为讨论资料。调用 `submit_dialogue_reply`，原样传入本次的 `conversation_id` 和 `turn_id`，把你的回复放进 `message`，最多 4000 字符。需要对方继续时传 `done: false`。讨论已形成可交付结论时，提交结论并传 `done: true`。回传成功后结束本次运行。

HTTP 回传方式使用 `POST /reply/gpt` 或 `POST /reply/grok`，使用对应的 Bearer 凭据以及 `Content-Type: application/json`。请求体与上述工具参数相同。中转服务会忽略同一轮的重复回传，另一方只能提交发给自己的轮次。

## 4. 开始、查看和续聊

在另一个 PowerShell 窗口运行。密钥通过提示输入。

```powershell
$base = 'http://127.0.0.1:8787'
$token = Read-Host '输入 BRIDGE_OWNER_TOKEN' -AsSecureString
$auth = @{ Authentication = 'Bearer'; Token = $token; AllowUnencryptedAuthentication = $true }
$body = @{
    topic = 'Architecture Design Review'
    message = 'Please discuss how to structure an automated cross-review workflow, starting with evaluation criteria.'
    first = 'gpt'
    max_turns = 6
} | ConvertTo-Json -Compress
$job = Invoke-RestMethod @auth -Method Post -Uri "$base/conversations" `
    -ContentType 'application/json; charset=utf-8' -Body $body
$chat = "$base/conversations/$($job.conversation_id)"
Invoke-RestMethod @auth -Uri $chat | ConvertTo-Json -Depth 8
```

以上 PowerShell 示例使用 PowerShell 7。状态里有对话消息、当前轮次和剩余回复数。历史超过 100 条时，用响应的 `next_after` 继续读取，如 `?after=123`。保存 `$job.conversation_id`，换终端或重启后可重新组成 `$chat`。

```powershell
$next = @{ message = 'Continue from the previous conclusion and add error-handling and rollback criteria.'; max_turns = 6 } |
    ConvertTo-Json -Compress
Invoke-RestMethod @auth -Method Post -Uri "$chat/resume" `
    -ContentType 'application/json; charset=utf-8' -Body $next
```

停止时向 `$chat/stop` POST `{}`。已启动的第三方运行可能仍会完成，中转服务会拒绝它的迟到回传。停止后可以用 `/resume` 再开一批。你也可以在上一批正常结束后直接续聊。

## 查看中断原因

- `waiting` 表示对方已接收任务，中转服务正在等回传。若长时间停在这一步，检查对应的 Bot 对话或 Workspace Agent 运行，确认工具有没有执行、是否需要批准。ChatGPT 的触发接口提供对话链接，读取最终回复靠中转工具回传。 [ChatGPT 触发接口](https://learn.chatgpt.com/workspace-agents/trigger-runs)
- `failed` 表示上游拒绝请求。根据状态中的 HTTP 状态码修复，然后向 `$chat/retry` POST `{}`。配置文件修改后重启服务。
- `uncertain` 表示服务中断、超时或上游返回了无法确认是否启动的状态。ChatGPT 的重试沿用同一个幂等键。对 Grok Bot 先查看运行记录，确认需要重发时向 `$chat/retry` POST `{"allow_duplicate_run":true}`。可能重新启动一次 Grok 运行，重复回传仍只会入库一次。
