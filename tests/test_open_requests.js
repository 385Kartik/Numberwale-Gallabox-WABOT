// "Any good numbers?", "you choose" and "okay show me" send numbers at once.
import assert from 'node:assert';
import axios from 'axios';
import { runAgent } from '../api/utils/aiAgent.js';
import { isOpenNumberRequest } from '../api/utils/replyGate.js';
import { removeSearchPromises } from '../api/utils/voice.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('  ✓', name); };

const recommended = [{ role: 'bot', text: 'Meri recommendation mirror VIP numbers ki rahegi.' }];
const unrelated = [{ role: 'bot', text: 'Aapka UPC 24 working hours me aayega.' }];

check('open requests are recognised', () => {
  for (const m of [
    'Koi Achhe vip numbers hai?', 'koi acche number hai kya', 'achhe numbers dikhao', 'VIP number chahiye', 'kuch fancy numbers bhejo',
    'best numbers batao', 'Koi bhi number ho', 'Do you have any good numbers?', 'show me some numbers', 'Koi bhi apne hisaab se bata',
    'aap hi batao', 'you suggest', 'Kaunsa pattern achha rehta hai?', 'which number is best', 'कोई अच्छे नंबर हैं?',
  ]) assert.strictEqual(isOpenNumberRequest(m, []), true, m);
  for (const m of ['Okay bata', 'haan dikhao', 'bhejo', 'ok show me'])
    assert.strictEqual(isOpenNumberRequest(m, recommended), true, m);
});

check('other messages are not treated as open requests', () => {
  for (const m of [
    'hi', 'ok', 'customer care number batao', 'aapka number kya hai', 'GST number do', 'mera number kab aayega', 'yeh number chahiye',
    'number nahi mila', 'No need vip', 'mirror numbers dikhao', 'budget 5000 me number dikhao', '9999 wale number hai?',
    'Hello, one question about fancy numbers please, I saw your site', 'i have some numbers to sell', 'koi discount milega number pe',
    'आप कौन हो',
  ]) assert.strictEqual(isOpenNumberRequest(m, recommended), false, m);
  assert.strictEqual(isOpenNumberRequest('Okay bata', unrelated), false);
  assert.strictEqual(isOpenNumberRequest('Okay bata', []), false);
});

check('a search promise without a list is removed', () => {
  assert.strictEqual(removeSearchPromises('Mirror VIP numbers search karti hoon—'), '');
  assert.strictEqual(removeSearchPromises('Ji bilkul. Main abhi dikhati hoon.'), 'Ji bilkul.');
  assert.strictEqual(removeSearchPromises('UPC 24 working hours me aata hai.'), 'UPC 24 working hours me aata hai.');
});

const product = (n, price, name) => ({ productMobileNumber: n, pricing: { nwFinalPrice: price }, category: { name } });
const stock = [product('9876500001', 5000, 'Unique Numbers'), product('9812321890', 90000, 'Mirror Numbers')];
const pages = [];
axios.get = async (url, opts) => {
  if (!url.includes('get-products')) return { data: { coupons: [] } };
  const { category, priceRange, page } = opts.params;
  pages.push(page);
  const max = priceRange ? Number(priceRange.split('-')[1]) : Infinity;
  const found = stock.filter(p => p.pricing.nwFinalPrice <= max && (!category || p.category.name.toLowerCase().replace(/ /g, '-') === category));
  return { data: { products: found, metadata: { totalCount: found.length, totalPages: 1, currentPage: 1 } } };
};
let aiCalls = 0;
globalThis.fetch = async url => {
  if (String(url).includes('chat/completions')) aiCalls++;
  return new Response(JSON.stringify({ choices: [{ message: { content: 'Kaunsa style pasand hai?' } }], data: [] }), { status: 200 });
};
process.env.OPENAI_API_KEY = 'test-key';

const ctx = { language: 'Hinglish', history: [], testOfficeStatus: { isOpen: true, activeHolidays: [] } };
async function say(message) {
  const res = await runAgent({ userMessage: message, customerContext: ctx });
  ctx.history.push({ role: 'user', text: message }, { role: 'bot', text: res.conversationalIntro });
  return res;
}

let res = await say('Koi Achhe vip numbers hai?');
check('first ask: suggests a pattern, says why, and shows it straight away', () => {
  assert.strictEqual(res.model, 'open-list-guard');
  assert.ok(res.reply.startsWith('Mirror numbers achhe rahenge') && res.reply.includes('98123 21890'), res.reply);
  assert.ok(Object.keys(res.searchJSON).length > 0, '"more" needs a saved search');
  assert.strictEqual(aiCalls, 0);
});

ctx.history = recommended.slice();
res = await say('Okay bata');
check('"okay bata" after a mirror suggestion shows mirror numbers', () => {
  assert.strictEqual(res.searchJSON.category, 'mirror-numbers');
  assert.ok(res.reply.includes('98123 21890') && !res.reply.includes('98765 00001'), res.reply);
});

ctx.history = []; ctx.activeFilters = { maxPrice: 8000 };
res = await say('Koi bhi apne hisaab se bata');
check('an earlier budget is respected', () => assert.ok(res.reply.includes('98765 00001') && !res.reply.includes('98123 21890'), res.reply));

ctx.history = []; ctx.activeFilters = { category: 'mirror-numbers' }; ctx.lastPage = 1; pages.length = 0;
await say('Koi bhi apne hisaab se bata');
check('asking again moves to the next page', () => assert.strictEqual(Number(pages[0]), 2));

console.log(`\n${passed} checks passed`);
process.exit(0);
