// Which AI answers, and what happens when it fails (functions/api/_ai.js).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// The quota is replaced by a counter: these tests are about the providers.
const quota = `
export const consumeQuota = async (db, user, resource, n) => { globalThis.spent += n; return { ok: true, remaining: 10, limit: 50 }; };
export const refundQuota = async (db, user, resource, n) => { globalThis.spent -= n; };`;
const { outputFiles } = await build({
  stdin: { contents: "export * from './functions/api/_ai.js'", resolveDir: fileURLToPath(new URL('../../', import.meta.url)) },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{
    name: 'quota', setup(b) {
      b.onResolve({ filter: /\/_quota$/ }, () => ({ path: 'quota', namespace: 'test' }));
      b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: quota }));
    },
  }],
});
const { runAI } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);

const claude = (extra = {}) => Response.json({
  id: 'msg', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: 'From Claude' }],
  usage: { input_tokens: 10, output_tokens: 5 }, ...extra,
});
const gemini = (finish_reason = 'stop') => Response.json({ model: 'gemini-2.5-flash', choices: [{ finish_reason, message: { content: 'From Gemini' } }], usage: {} });

let calls, answerClaude, answerGemini;
beforeEach(() => {
  calls = [];
  globalThis.spent = 0;
  answerClaude = () => claude();
  answerGemini = () => gemini();
  globalThis.fetch = async (url, init) => {
    const isClaude = String(url).includes('api.anthropic.com');
    calls.push({ to: isClaude ? 'claude' : 'gemini', body: JSON.parse(init.body) });
    return isClaude ? answerClaude() : answerGemini();
  };
});

const BOTH = { AI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a' };
const schema = { type: 'object', properties: {}, additionalProperties: false };
const ask = (env, feature = 'brain.turn', extra = {}) => runAI({}, env, {
  userId: 'u', feature, messages: [{ role: 'system', content: 'You are a booker' }, { role: 'user', content: 'Hi' }], ...extra,
});

test('Brain is answered by Claude Haiku', async () => {
  const answer = await ask(BOTH);
  assert.equal(answer.content, 'From Claude');
  assert.equal(answer.usage.total_tokens, 15);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.model, 'claude-haiku-5-5');
  assert.equal(calls[0].body.system, 'You are a booker');
  assert.deepEqual(calls[0].body.messages, [{ role: 'user', content: 'Hi' }]);
  assert.equal(globalThis.spent, 1);
});

test('a schema is enforced by Claude, and only described to the other provider', async () => {
  const responseFormat = { type: 'json_schema', json_schema: { schema } };
  await ask(BOTH, 'brain.summary', { responseFormat });
  assert.deepEqual(calls[0].body.output_config.format, { type: 'json_schema', schema });
  await ask({ AI_API_KEY: 'g' }, 'brain.summary', { responseFormat });
  assert.deepEqual(calls[1].body.response_format, { type: 'json_object' });
});

test('without an Anthropic key, and for the other tools, nothing changes', async () => {
  assert.equal((await ask({ AI_API_KEY: 'g' })).content, 'From Gemini');
  assert.equal((await ask(BOTH, 'quote.chat')).content, 'From Gemini');
  assert.deepEqual(calls.map((c) => c.to), ['gemini', 'gemini']);
});

test('Claude down, refusing or cut short: the other provider answers, charged once', async () => {
  for (const bad of [
    () => Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'no' } }, { status: 400 }),
    () => claude({ stop_reason: 'refusal', content: [] }),
    () => claude({ stop_reason: 'max_tokens' }),
  ]) {
    globalThis.spent = 0;
    answerClaude = bad;
    assert.equal((await ask(BOTH)).content, 'From Gemini');
    assert.equal(globalThis.spent, 1);
  }
});

test('nobody answers: the credits come back', async () => {
  answerClaude = () => claude({ stop_reason: 'refusal', content: [] });
  const answer = await ask({ ANTHROPIC_API_KEY: 'a' });
  assert.equal(answer.status, 503);
  assert.equal(globalThis.spent, 0);
});

test('the other provider cut short: Brain gets its credits back, the other tools stay as they were', async () => {
  answerGemini = () => gemini('length');
  assert.equal((await ask({ AI_API_KEY: 'g' })).status, 503);
  assert.equal(globalThis.spent, 0);
  assert.equal((await ask({ AI_API_KEY: 'g' }, 'quote.chat')).content, 'From Gemini');
});

const found = (url, title) => ({ type: 'web_search_tool_result', tool_use_id: 't', content: [{ type: 'web_search_result', url, title, encrypted_content: 'x' }] });

test('a web feature searches, goes on after a pause, and gives the answer with its pages', async () => {
  const paused = [{ type: 'text', text: 'I will look it up.' }, found('https://a.test/', 'A')];
  let turn = 0;
  answerClaude = () => (++turn === 1
    ? claude({ stop_reason: 'pause_turn', content: paused, usage: { input_tokens: 10, output_tokens: 5, server_tool_use: { web_search_requests: 1 } } })
    : claude({ content: [found('https://b.test/', 'B'), found('https://a.test/', 'A'), { type: 'text', text: '{"f1":' }, { type: 'text', text: '"x"}' }] }));
  const answer = await ask(BOTH, 'run.search_form', { responseFormat: { type: 'json_schema', json_schema: { schema } } });
  assert.equal(answer.content, '{"f1":"x"}');
  assert.deepEqual(answer.sources, [{ url: 'https://a.test/', title: 'A' }, { url: 'https://b.test/', title: 'B' }]);
  assert.equal(answer.usage.total_tokens, 30);
  assert.deepEqual(calls[0].body.tools.map((tool) => [tool.name, tool.max_uses]), [['web_search', 3], ['web_fetch', 4]]);
  assert.equal(calls[0].body.output_config.format, undefined);
  assert.deepEqual(calls[1].body.messages.at(-1), { role: 'assistant', content: paused });
  assert.equal(globalThis.spent, 10);
});

test('nobody stands in for a web search: the credits come back', async () => {
  answerClaude = () => Response.json({ type: 'error', error: { type: 'overloaded_error', message: 'busy' } }, { status: 529 });
  assert.equal((await ask(BOTH, 'run.search_form')).status, 503);
  assert.deepEqual(calls.map((c) => c.to), ['claude']);
  assert.equal((await ask({ AI_API_KEY: 'g' }, 'run.search_form')).status, 503);
  answerClaude = () => claude({ stop_reason: 'pause_turn' });
  assert.equal((await ask(BOTH, 'run.search_form')).status, 503);
  assert.equal(calls.length, 4);
  assert.equal(globalThis.spent, 0);
});

test('the tools of a feature without web stay out', async () => {
  const answer = await ask(BOTH);
  assert.equal(calls[0].body.tools, undefined);
  assert.equal('sources' in answer, false);
});
