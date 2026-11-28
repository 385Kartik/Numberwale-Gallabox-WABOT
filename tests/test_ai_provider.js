// OpenAI answers first with the right request settings; backup model and Groq take over only on failure.
import assert from 'node:assert';
import axios from 'axios';
import { runAgent } from '../api/utils/aiAgent.js';
import { wantsNumberList } from '../api/utils/replyGate.js';

axios.get = async () => ({ data: { coupons: [] } });
axios.post = async () => ({ data: {} });

let calls = [];
let failing = [];
globalThis.fetch = async (url, opts = {}) => {
  const provider = String(url).includes('api.openai.com') ? 'openai' : String(url).includes('api.groq.com') ? 'groq' : 'other';
  const body = opts.body ? JSON.parse(opts.body) : null;
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  if (provider === 'groq' && !body) return json({ data: [{ id: 'llama-3.3-70b-versatile' }] });
  if (provider === 'other') return json({});
  calls.push({ provider, body });
  const id = provider === 'groq' ? 'groq' : body.model;
  if (failing.includes(id)) return json({ error: { message: `${id} is down` } }, 500);
  return json({ choices: [{ message: { content: 'Porting me 5 business days lagte hain.' } }] });
};

const keys = ['OPENAI_API_KEY', 'OPENAI', 'GROQ_API_KEY', 'GROQ_API_KEY_2', 'GROQ_API_KEY_3', 'GROQ_API_KEY_4'];
async function ask(env, down = []) {
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, env);
  calls = [];
  failing = down;
  return runAgent({
    userMessage: 'activate hone me kitna time lagta hai',
    customerContext: { language: 'Hinglish', history: [], testOfficeStatus: { isOpen: true, activeHolidays: [] } },
  });
}
const both = { OPENAI_API_KEY: 'test-openai', GROQ_API_KEY: 'test-groq' };
const order = () => calls.map(c => c.provider === 'groq' ? 'groq' : c.body.model);

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('  ✓', name); };

let res = await ask(both);
check('main model answers and Groq is not called', () => {
  assert.deepStrictEqual(order(), ['gpt-6-luna']);
  assert.strictEqual(res.model, 'gpt-6-luna');
});
check('request uses the settings the new model accepts', () => {
  const b = calls[0].body;
  assert.strictEqual(b.max_completion_tokens, 900);
  assert.strictEqual(b.reasoning_effort, 'none');
  assert.ok(!('max_tokens' in b));
});

res = await ask(both, ['gpt-6-luna']);
check('backup model takes over', () => {
  assert.deepStrictEqual(order(), ['gpt-6-luna', 'gpt-5.6-luna']);
  assert.strictEqual(res.model, 'gpt-5.6-luna');
});

res = await ask(both, ['gpt-6-luna', 'gpt-5.6-luna']);
check('Groq answers when OpenAI is down', () => {
  assert.deepStrictEqual(order(), ['gpt-6-luna', 'gpt-5.6-luna', 'groq']);
  assert.ok(res.model.startsWith('groq/'), res.model);
});

res = await ask({ GROQ_API_KEY: 'test-groq' });
check('without an OpenAI key Groq still answers', () => assert.deepStrictEqual(order(), ['groq']));

res = await ask({ OPENAI_API_KEY: 'test-openai' }, ['gpt-6-luna', 'gpt-5.6-luna']);
check('everything down gives the polite fallback reply', () => {
  assert.strictEqual(res.model, 'fallback');
  assert.ok(res.reply.includes('9222 222 007'));
});

check('homework and sums get no number list', () => {
  for (const m of ['mere bete ka maths homework kar do: 25 x 48', 'solve 25+48', '12 * 4 = ?', 'calculate 45 / 9'])
    assert.strictEqual(wantsNumberList(m, []), false, m);
  for (const m of ['9999', '5 or 6', 'calculate my lucky number 15/08/1990'])
    assert.strictEqual(wantsNumberList(m, []), true, m);
});

console.log(`\n${passed} checks passed`);
process.exit(0);
