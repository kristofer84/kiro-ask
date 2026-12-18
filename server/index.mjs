#!/usr/bin/env node
// kiro-ask MCP server: newline-delimited JSON-RPC over stdio, Node built-ins only.
// Exposes one tool, ask_user, which collects answers via MCP elicitation/create.
import { createInterface } from 'node:readline';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TOOL_NAME, TOOL_DESCRIPTION, inputSchema, runAsk } from './ask.mjs';

const SERVER_INFO = { name: 'kiro-ask', version: '0.1.0' };
const ELICIT_TIMEOUT_MS = Number(process.env.KIRO_ASK_TIMEOUT_MS) || 30 * 60 * 1000;

export function createServer(write) {
  let clientCaps = {};
  let nextId = 1;
  const pending = new Map();

  const send = (msg) => write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
  const reply = (id, result) => send({ id, result });
  const fail = (id, code, message) => send({ id, error: { code, message } });

  const supportsFormElicitation = () => {
    const e = clientCaps.elicitation;
    // Spec: an empty elicitation object means form-only support.
    return !!e && typeof e === 'object' && (Object.keys(e).length === 0 || 'form' in e);
  };

  function elicit(params) {
    const id = `ask-${nextId++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); resolve({ action: 'cancel' }); }, ELICIT_TIMEOUT_MS);
      timer.unref?.();
      pending.set(id, { resolve, reject, timer });
      send({ id, method: 'elicitation/create', params });
    });
  }

  const toolResult = (payload, isError = false) => ({
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    ...(isError ? { isError: true } : {}),
  });

  async function callTool(id, params) {
    if (params?.name !== TOOL_NAME) return fail(id, -32602, `unknown tool: ${params?.name}`);
    if (!supportsFormElicitation()) {
      return reply(id, toolResult({ status: 'unsupported', answers: [], message: 'This client does not support form elicitation. Ask the questions in plain chat instead.' }));
    }
    try {
      reply(id, toolResult(await runAsk(params.arguments ?? {}, elicit)));
    } catch (err) {
      reply(id, toolResult({ status: 'error', answers: [], message: String(err?.message ?? err) }, true));
    }
  }

  function handle(msg) {
    // Response to one of our elicitation requests.
    if (!msg.method && msg.id !== undefined) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      // A client error (e.g. elicitation not wired up) is treated as a cancel.
      p.resolve(msg.error ? { action: 'cancel', error: msg.error } : msg.result);
      return;
    }
    const { id, method, params } = msg;
    const isRequest = id !== undefined && id !== null;
    switch (method) {
      case 'initialize':
        clientCaps = params?.capabilities ?? {};
        return reply(id, {
          protocolVersion: params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
        });
      case 'ping':
        return reply(id, {});
      case 'tools/list':
        return reply(id, { tools: [{ name: TOOL_NAME, title: 'Ask the user', description: TOOL_DESCRIPTION, inputSchema }] });
      case 'tools/call':
        return void callTool(id, params);
      default:
        if (isRequest) fail(id, -32601, `method not found: ${method}`);
    }
  }

  return {
    handleLine(line) {
      if (!line.trim()) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'parse error' } }); }
      for (const m of Array.isArray(msg) ? msg : [msg]) handle(m);
    },
  };
}

const isMain = (() => {
  try { return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]); } catch { return false; }
})();

if (isMain) {
  const server = createServer((s) => process.stdout.write(s));
  createInterface({ input: process.stdin }).on('line', (l) => server.handleLine(l));
  process.stdin.on('end', () => process.exit(0));
}
