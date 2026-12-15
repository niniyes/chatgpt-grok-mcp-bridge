import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const env = process.env;
const roles = {
  owner: env.BRIDGE_OWNER_TOKEN,
  gpt: env.BRIDGE_GPT_TOKEN,
  grok: env.BRIDGE_GROK_TOKEN,
};
const dispatch = {
  grok: { url: env.GROK_WEBHOOK_URL, token: env.GROK_WEBHOOK_KEY, accepted: 200 },
  gpt: {
    url: `https://api.chatgpt.com/v1/workspace_agents/${env.GPT_TRIGGER_ID}/trigger`,
    token: env.GPT_WORKSPACE_TOKEN,
    accepted: 202,
  },
};
if (env.BRIDGE_TEST_MODE === '1') dispatch.gpt.url = env.BRIDGE_TEST_GPT_URL;
if (Object.values(roles).some(token => !token || token.length < 32) ||
    new Set(Object.values(roles)).size !== 3) {
  throw new Error('Set three distinct BRIDGE_*_TOKEN values of at least 32 characters.');
}
if (!/^agtch_[\w-]+$/.test(env.GPT_TRIGGER_ID ?? '')) {
  throw new Error('Set GPT_TRIGGER_ID to the published agent API trigger ID.');
}
for (const target of Object.values(dispatch)) {
  const url = new URL(target.url);
  const validDestination = env.BRIDGE_TEST_MODE === '1'
    ? url.hostname === '127.0.0.1' && url.protocol === 'http:'
    : url.protocol === 'https:';
  if (!target.token || !validDestination || url.username || url.password) {
    throw new Error('Configure authenticated HTTPS endpoints for both agents.');
  }
}
const origins = (env.BRIDGE_MCP_ORIGINS ?? '').split(',').map(value => value.trim());
const port = Number(env.BRIDGE_PORT ?? 8787);
const db = new DatabaseSync(env.BRIDGE_DB ?? 'dialogue.sqlite');
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY, topic TEXT NOT NULL, remaining INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS turns (
    id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id),
    side TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL,
    detail TEXT
  );
  CREATE INDEX IF NOT EXISTS turns_dispatch ON turns (status, created);
  CREATE INDEX IF NOT EXISTS turns_history ON turns (conversation_id);
  CREATE TABLE IF NOT EXISTS messages (
    seq INTEGER PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id),
    side TEXT NOT NULL, text TEXT NOT NULL, created TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_history ON messages (conversation_id, seq);
  UPDATE turns SET status = 'uncertain', detail = 'Service restarted during dispatch'
    WHERE status = 'sending';
`);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function transaction(action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function requireText(value, field, max = 4000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new RequestError(400, `${field} must be a nonempty string up to ${max} characters`);
  }
  return value.trim();
}

function requireRounds(value) {
  if (!Number.isInteger(value) || value < 1 || value > 20) {
    throw new RequestError(400, 'max_turns must be an integer from 1 to 20');
  }
  return value;
}

function getConversation(id) {
  const row = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  if (!row) throw new RequestError(404, 'Conversation not found');
  return row;
}

function lastTurn(id) {
  return db.prepare(`
    SELECT id, side, status, created, detail FROM turns
    WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 1
  `).get(id);
}

function addMessage(id, side, message) {
  db.prepare('INSERT INTO messages (conversation_id, side, text, created) VALUES (?, ?, ?, ?)')
    .run(id, side, message, new Date().toISOString());
}

function queueTurn(id, side) {
  const turnId = randomUUID();
  db.prepare('INSERT INTO turns VALUES (?, ?, ?, ?, ?, NULL)')
    .run(turnId, id, side, 'queued', new Date().toISOString());
  return turnId;
}

function start(data) {
  const topic = requireText(data.topic, 'topic', 1000);
  const message = requireText(data.message, 'message');
  const rounds = requireRounds(data.max_turns ?? 6);
  const side = data.first ?? 'grok';
  if (side !== 'gpt' && side !== 'grok') throw new RequestError(400, 'Invalid first speaker');
  return transaction(() => {
    const id = randomUUID();
    db.prepare('INSERT INTO conversations VALUES (?, ?, ?)').run(id, topic, rounds);
    addMessage(id, 'owner', message);
    return { conversation_id: id, turn_id: queueTurn(id, side) };
  });
}

function resume(id, data) {
  const message = requireText(data.message, 'message');
  const rounds = requireRounds(data.max_turns ?? 6);
  return transaction(() => {
    getConversation(id);
    const previous = lastTurn(id);
    if (!['replied', 'stopped'].includes(previous.status)) {
      throw new RequestError(409, 'Stop the pending turn before starting a new batch');
    }
    const side = data.first ?? (previous.side === 'gpt' ? 'grok' : 'gpt');
    if (side !== 'gpt' && side !== 'grok') throw new RequestError(400, 'Invalid first speaker');
    db.prepare('UPDATE conversations SET remaining = ? WHERE id = ?').run(rounds, id);
    addMessage(id, 'owner', message);
    return { conversation_id: id, turn_id: queueTurn(id, side) };
  });
}

function reply(side, data) {
  const id = requireText(data.conversation_id, 'conversation_id', 64);
  const turnId = requireText(data.turn_id, 'turn_id', 64);
  const message = requireText(data.message, 'message');
  if (data.done !== undefined && typeof data.done !== 'boolean') {
    throw new RequestError(400, 'done must be a boolean');
  }
  return transaction(() => {
    const conversation = getConversation(id);
    const turn = db.prepare('SELECT * FROM turns WHERE id = ? AND conversation_id = ? AND side = ?')
      .get(turnId, id, side);
    if (!turn) throw new RequestError(404, 'Turn not found for this participant');
    if (turn.status === 'replied') return { accepted: true, duplicate: true };
    if (!['sending', 'waiting', 'uncertain'].includes(turn.status)) {
      throw new RequestError(409, 'Turn is no longer accepting replies');
    }
    db.prepare("UPDATE turns SET status = 'replied', detail = NULL WHERE id = ?").run(turnId);
    addMessage(id, side, message);
    const remaining = data.done ? 0 : conversation.remaining - 1;
    db.prepare('UPDATE conversations SET remaining = ? WHERE id = ?').run(remaining, id);
    const next = remaining > 0 ? queueTurn(id, side === 'gpt' ? 'grok' : 'gpt') : null;
    return { accepted: true, next_turn_id: next, remaining };
  });
}

function status(id, after) {
  const conversation = getConversation(id);
  const messages = db.prepare(`
    SELECT seq, side, text, created FROM messages
    WHERE conversation_id = ? AND seq > ? ORDER BY seq LIMIT 101
  `).all(id, after);
  const hasMore = messages.length === 101;
  if (hasMore) messages.pop();
  return {
    ...conversation, last_turn: lastTurn(id), messages,
    next_after: hasMore ? messages.at(-1).seq : null,
  };
}

function control(id, action, data) {
  return transaction(() => {
    getConversation(id);
    const turn = lastTurn(id);
    if (action === 'stop') {
      db.prepare("UPDATE turns SET status = 'stopped' WHERE id = ? AND status != 'replied'").run(turn.id);
      db.prepare('UPDATE conversations SET remaining = 0 WHERE id = ?').run(id);
    } else {
      if (!['failed', 'uncertain', 'waiting'].includes(turn.status)) {
        throw new RequestError(409, 'This turn cannot be retried');
      }
      if (turn.side === 'grok' && turn.status !== 'failed' && data.allow_duplicate_run !== true) {
        throw new RequestError(409, 'Grok may have started already. Set allow_duplicate_run to true to retry.');
      }
      if (turn.side === 'gpt' && turn.status === 'waiting') {
        throw new RequestError(409, 'ChatGPT accepted this turn. Stop and resume to start a new run.');
      }
      db.prepare("UPDATE turns SET status = 'queued', detail = NULL WHERE id = ?").run(turn.id);
    }
    return { conversation_id: id, last_turn: lastTurn(id) };
  });
}

let workerActive = false;
async function work() {
  if (workerActive) return;
  const turn = db.prepare("SELECT * FROM turns WHERE status = 'queued' ORDER BY created, rowid LIMIT 1").get();
  if (!turn) return;
  workerActive = true;
  db.prepare("UPDATE turns SET status = 'sending' WHERE id = ?").run(turn.id);
  let outcome = 'uncertain';
  let detail = 'Delivery outcome unknown';
  try {
    const id = turn.conversation_id;
    const { topic } = getConversation(id);
    const recent = db.prepare(`
      SELECT side, text FROM messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT 16
    `).all(id).reverse();
    const payload = { conversation_id: id, turn_id: turn.id, topic, recent };
    const target = dispatch[turn.side];
    const headers = { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json' };
    const isGpt = turn.side === 'gpt';
    if (isGpt) headers['Idempotency-Key'] = turn.id;
    const response = await fetch(target.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(isGpt ? { conversation_key: id, input: JSON.stringify(payload) } : payload),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === target.accepted) {
      outcome = 'waiting';
      detail = null;
      if (isGpt) {
        try {
          const body = await response.json();
          const url = new URL(body.conversation_url);
          if (url.origin === 'https://chatgpt.com') detail = url.href;
        } catch {
          // The accepted status still controls delivery even if the link is unavailable.
        }
      }
    } else {
      outcome = response.status >= 400 && response.status < 500 ? 'failed' : 'uncertain';
      detail = `Upstream HTTP ${response.status}`;
    }
    if (!response.bodyUsed) await response.body?.cancel();
  } catch {
    // A timeout or disconnect can happen after the provider accepted the request.
  } finally {
    db.prepare("UPDATE turns SET status = ?, detail = ? WHERE id = ? AND status = 'sending'")
      .run(outcome, detail, turn.id);
    workerActive = false;
  }
}

const replyTool = {
  name: 'submit_dialogue_reply',
  description: 'Submit your reply for the exact conversation_id and turn_id received from the bridge.',
  inputSchema: {
    type: 'object',
    properties: {
      conversation_id: { type: 'string' },
      turn_id: { type: 'string' },
      message: { type: 'string', maxLength: 4000 },
      done: { type: 'boolean', description: 'True only when the topic is resolved and you want to end this batch.' },
    },
    required: ['conversation_id', 'turn_id', 'message'],
    additionalProperties: false,
  },
};
const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];

function send(res, code, value) {
  res.writeHead(code, value === undefined ? {} : {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(value === undefined ? undefined : JSON.stringify(value));
}

function mcp(req, res, side, data) {
  const version = req.headers['mcp-protocol-version'];
  if (version && !versions.includes(version)) throw new RequestError(400, 'Unsupported MCP protocol version');
  if (data.jsonrpc !== '2.0') throw new RequestError(400, 'Expected JSON-RPC 2.0');
  if (!Object.hasOwn(data, 'id')) return send(res, 202);
  const respond = result => send(res, 200, { jsonrpc: '2.0', id: data.id, result });
  switch (data.method) {
    case 'initialize': {
      const requested = data.params?.protocolVersion;
      return respond({
        protocolVersion: versions.includes(requested) ? requested : versions[0],
        serverInfo: { name: 'gptwork-grok-dialogue', version: '1.0.0' },
        capabilities: { tools: {} },
      });
    }
    case 'ping':
      return respond({});
    case 'tools/list':
      return respond({ tools: [replyTool] });
    case 'tools/call': {
      if (data.params?.name !== replyTool.name) break;
      try {
        const result = reply(side, data.params.arguments ?? {});
        return respond({ content: [{ type: 'text', text: JSON.stringify(result) }] });
      } catch (error) {
        if (!(error instanceof RequestError)) throw error;
        return respond({ isError: true, content: [{ type: 'text', text: error.message }] });
      }
    }
  }
  return send(res, 200, { jsonrpc: '2.0', id: data.id, error: { code: -32601, message: 'Method not found' } });
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 128 * 1024) {
      // Drain the remaining body without retaining it so the client can receive 413.
      chunks.length = 0;
    } else {
      chunks.push(chunk);
    }
  }
  if (size > 128 * 1024) throw new RequestError(413, 'Body too large');
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error();
    return value;
  } catch {
    throw new RequestError(400, 'Expected a JSON object');
  }
}

function authenticate(req, role) {
  const expected = Buffer.from(`Bearer ${roles[role]}`);
  const actual = Buffer.from(req.headers.authorization ?? '');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new RequestError(401, 'Invalid bearer token');
  }
}

const server = createServer({ requestTimeout: 30_000 }, async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const participant = /^\/(mcp|reply)\/(gpt|grok)$/.exec(url.pathname);
    if (participant) {
      const [, transport, side] = participant;
      if (transport === 'mcp' && req.headers.origin && !origins.includes(req.headers.origin)) {
        throw new RequestError(403, 'Origin is not allowed');
      }
      authenticate(req, side);
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return send(res, 405, { error: 'Use POST' });
      }
      const data = await readJson(req);
      return transport === 'mcp' ? mcp(req, res, side, data) : send(res, 200, reply(side, data));
    }
    authenticate(req, 'owner');
    if (req.method === 'POST' && url.pathname === '/conversations') {
      return send(res, 202, start(await readJson(req)));
    }
    const match = /^\/conversations\/([\w-]+)(?:\/(resume|retry|stop))?$/.exec(url.pathname);
    if (match) {
      const [, id, action] = match;
      if (req.method === 'GET' && !action) {
        const after = Number(url.searchParams.get('after') ?? 0);
        if (!Number.isSafeInteger(after) || after < 0) throw new RequestError(400, 'Invalid after cursor');
        return send(res, 200, status(id, after));
      }
      if (req.method === 'POST' && action) {
        const data = await readJson(req);
        const result = action === 'resume' ? resume(id, data) : control(id, action, data);
        return send(res, action === 'resume' ? 202 : 200, result);
      }
    }
    return send(res, 404, { error: 'Route not found' });
  } catch (error) {
    if (error instanceof RequestError) return send(res, error.status, { error: error.message });
    console.error('Unexpected request failure:', error.code ?? error.name);
    return send(res, 500, { error: 'Internal server error' });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Bridge listening on http://127.0.0.1:${server.address().port}`);
});
setInterval(() => work().catch(error => console.error('Worker failure:', error.code ?? error.name)), 250);
