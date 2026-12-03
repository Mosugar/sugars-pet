import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, workflowInputs } from '../worker/index.js';

const keys = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('hex');
const env = { DISCORD_PUBLIC_KEY: publicKey, GITHUB_TOKEN: 'gh', GITHUB_REPO: 'Mosugar/sugars-pet' };

async function signed(body, { tamper = false } = {}) {
  const timestamp = '1764745000';
  const text = JSON.stringify(body);
  const sig = await crypto.subtle.sign('Ed25519', keys.privateKey, new TextEncoder().encode(timestamp + text));
  return new Request('https://worker.example/', {
    method: 'POST',
    headers: { 'x-signature-ed25519': Buffer.from(sig).toString('hex'), 'x-signature-timestamp': timestamp },
    body: tamper ? text.replace('now', 'week') : text,
  });
}

const command = (sub, options) => ({ type: 2, data: { name: 'brief', options: [{ name: sub, ...(options && { options }) }] } });

test('worker answers Discord pings and rejects bad signatures', async () => {
  assert.deepEqual(await (await handle(await signed({ type: 1 }), env)).json(), { type: 1 });
  assert.equal((await handle(await signed(command('now'), { tamper: true }), env)).status, 401);
  const unsigned = new Request('https://worker.example/', { method: 'POST', body: '{"type":1}' });
  assert.equal((await handle(unsigned, env)).status, 401);
});

test('worker starts the GitHub workflow with the right inputs and replies privately', async (t) => {
  t.mock.method(console, 'error', () => {});
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, auth: init.headers.authorization, body: JSON.parse(init.body) });
    return { ok: true, status: 204 };
  };
  const res = await (await handle(await signed(command('topic', [{ name: 'query', value: '  rust  ' }])), env, fakeFetch)).json();
  assert.equal(res.type, 4);
  assert.equal(res.data.flags, 64);
  assert.match(res.data.content, /a brief about \*\*rust\*\*/);
  assert.deepEqual(calls[0], {
    url: 'https://api.github.com/repos/Mosugar/sugars-pet/actions/workflows/daily-brief.yml/dispatches',
    auth: 'Bearer gh',
    body: { ref: 'main', inputs: { mode: 'daily', topic: 'rust' } },
  });

  const failing = async () => ({ ok: false, status: 403 });
  const err = await (await handle(await signed(command('week')), env, failing)).json();
  assert.match(err.data.content, /couldn't start/);
});

test('slash command options become workflow inputs', () => {
  assert.deepEqual(workflowInputs(command('now')), { mode: 'daily' });
  assert.deepEqual(workflowInputs(command('week')), { mode: 'weekly' });
  assert.deepEqual(workflowInputs(command('topic', [{ name: 'query', value: 'x'.repeat(80) }])).topic.length, 50);
  assert.equal(workflowInputs(command('topic', [{ name: 'query', value: '   ' }])), null);
  assert.equal(workflowInputs(command('dance')), null);
});
