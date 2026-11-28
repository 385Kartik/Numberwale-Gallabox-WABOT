// Sales moments, nearest options on no match, and complaints going to the team.
import assert from 'node:assert';
import axios from 'axios';
import { runAgent } from '../api/utils/aiAgent.js';
import { detectLanguage } from '../api/utils/agentEngine.js';
import { isComplaint, detectSalesMove, extractAmount, eligibleCoupon } from '../api/utils/salesFlow.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('  ✓', name); };

check('complaints and delayed orders are recognised', () => {
  for (const m of [
    '3 din ho gaye, UPC abhi tak nahi aaya. bekar service hai', 'UPC abhi tak nahi aaya', 'still not received my sim',
    'mera order 5 din se pending hai, nahi aaya', 'paise kat gaye lekin order nahi hua', 'very bad service',
    'aapki service bahut kharab hai', 'you are a fraud company', 'mujhe complaint karni hai', 'अभी तक UPC नहीं आया',
  ]) assert.strictEqual(isComplaint(m), true, m);
});

check('ordinary questions are not complaints', () => {
  for (const m of [
    'UPC kab tak aayega', 'paise le ke number nahi diya to? fraud to nahi hai na', 'agar UPC abhi tak nahi aaya to kya hoga',
    '9999 number nahi mila', 'ye bekar number hai dusra dikhao', 'abhi tak soch raha hu', 'mujhe ye pasand nahi aaya',
    'payment kaise karu', 'activate hone me kitna time lagta hai', 'no cod?', 'bahut mehenga hai',
  ]) assert.strictEqual(isComplaint(m), false, m);
});

check('price pushes, doubts and comparisons are recognised', () => {
  const type = m => detectSalesMove(m, [])?.type || null;
  for (const m of ['bahut mehenga hai', '10000 me de do', 'last price bolo', 'koi discount milega', 'kuch kam karo', 'itna budget nahi hai yaar, kuch karo', 'any offers?', 'महंगा है'])
    assert.strictEqual(type(m), 'price', m);
  for (const m of ['theek hai soch ke batata hu', 'let me think about it', 'baad me batata hu']) assert.strictEqual(type(m), 'thinking', m);
  for (const m of ['dusri website pe sasta mil raha hai', 'kahi aur kam me mil raha hai']) assert.strictEqual(type(m), 'elsewhere', m);
  for (const m of ['sasta number dikhao', 'budget 15000 hai', '15000 se kam me numbers dikhao', 'delivery possible hai?', 'emi possible hai', 'mirror numbers', 'hi', 'haan'])
    assert.strictEqual(type(m), null, m);
});

check('amounts are read correctly', () => {
  assert.strictEqual(extractAmount('10000 me de do'), 10000);
  assert.strictEqual(extractAmount('10k final'), 10000);
  assert.strictEqual(extractAmount('1.5 lakh'), 150000);
  assert.strictEqual(extractAmount('₹12,500 me'), 12500);
  assert.strictEqual(extractAmount('9876543210 pe discount'), null);
  assert.strictEqual(extractAmount('9999 ending chahiye'), null);
});

const coupons = [
  { code: 'SPECIAL75', discountType: 'flat', discountValue: 75, minOrderValue: 0, maxOrderValue: 2000 },
  { code: 'SPECIAL300', discountType: 'flat', discountValue: 300, minOrderValue: 15000 },
];
check('only a coupon that covers the price is offered', () => {
  assert.strictEqual(eligibleCoupon(coupons, 22100).code, 'SPECIAL300');
  assert.strictEqual(eligibleCoupon(coupons, 5000), null);
});

check('Hinglish stays Hinglish', () => {
  assert.strictEqual(detectLanguage('last price bolo', 'Hinglish'), 'Hinglish');
  assert.strictEqual(detectLanguage('discount?', 'Hinglish'), 'Hinglish');
  assert.strictEqual(detectLanguage('What is the process after payment?', 'Hinglish'), 'English');
});

// ── Whole agent with a fake catalogue and a fake AI ──
const product = (n, price, category = 'AB AB AB Numbers') => ({ productMobileNumber: n, pricing: { nwFinalPrice: price, nwBasePrice: { inr: price } }, category: { name: category } });
const stock = [product('9797973420', 22100), product('9100242424', 7000), product('9000575757', 4000), product('7976769999', 62400, 'Tetra Numbers'), product('9100100999', 2000, 'Triple Numbers')];
const searched = [];
axios.get = async (url, opts) => {
  if (url.includes('bot-active')) return { data: { coupons } };
  if (!url.includes('get-products')) return { data: {} };
  const { search = {}, priceRange, category, sortPrice } = opts.params;
  const a = search.advanced || {};
  searched.push({ ...a, priceRange, category });
  const max = priceRange ? Number(priceRange.split('-')[1]) : Infinity;
  const slug = p => p.category.name.toLowerCase().replace(/ /g, '-');
  const found = stock.filter(p => p.pricing.nwFinalPrice <= max
    && (!a.anywhere || p.productMobileNumber.includes(a.anywhere))
    && (!a.endsWith || p.productMobileNumber.endsWith(a.endsWith))
    && (!category || slug(p) === category)
    && !a.scoreSum)
    .sort((x, y) => (sortPrice === 'highToLow' ? -1 : 1) * (x.pricing.nwFinalPrice - y.pricing.nwFinalPrice));
  return { data: { products: found, metadata: { totalCount: found.length, totalPages: 1, currentPage: 1 } } };
};
let aiText = '';
let aiCalls = 0;
globalThis.fetch = async url => {
  if (String(url).includes('chat/completions')) aiCalls++;
  return new Response(JSON.stringify({ choices: [{ message: { content: aiText } }], data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
};
process.env.OPENAI_API_KEY = 'test-key';
for (const k of ['GROQ_API_KEY', 'GROQ_API_KEY_2', 'GROQ_API_KEY_3', 'GROQ_API_KEY_4']) delete process.env[k];

const ctx = { language: 'Hinglish', history: [], testOfficeStatus: { isOpen: true, activeHolidays: [] } };
async function say(message) {
  const res = await runAgent({ userMessage: message, customerContext: ctx });
  ctx.history.push({ role: 'user', text: message }, { role: 'bot', text: res.conversationalIntro });
  if (res.searchJSON) ctx.activeFilters = res.searchJSON;
  return res;
}

await say('9797973420');
let res = await say('bahut mehenga hai');
check('costly: acknowledges, gives total, real coupon, and asks about budget without a list', () => {
  assert.strictEqual(res.model, 'sales-guard');
  for (const part of ['Samajh sakti hoon', '₹26,078', 'SPECIAL300', 'budget']) assert.ok(res.reply.includes(part), part + ' | ' + res.reply);
  assert.ok(!res.reply.includes('Lucky Sum') && res.searchJSON === null);
});

res = await say('last price bolo');
check('last price: Hinglish, lowest online price, no English', () => {
  assert.ok(res.reply.includes('Online sabse kam yahi hai') && res.reply.includes('SPECIAL300'), res.reply);
  assert.ok(!res.reply.includes('pakke GST bill'), 'does not recite the same lines again: ' + res.reply);
});

res = await say('10000 me de do');
check('counter offer: honest no, then asks before showing', () => {
  assert.ok(res.reply.includes('₹10,000 me ye number nahi ho payega') && res.reply.includes('dikha doon?'), res.reply);
  assert.ok(!res.reply.includes('pakke GST bill'), res.reply);
  assert.strictEqual(res.searchJSON, null);
});

res = await say('haan dikhao');
check('yes: shows similar numbers whose total fits the budget', () => {
  assert.strictEqual(res.searchJSON.maxPrice, Math.floor(10000 / 1.18));
  assert.strictEqual(res.searchJSON.category, 'ab-ab-ab-numbers');
  assert.ok(res.reply.includes('91002 42424') && !res.reply.includes('97979 73420'), res.reply);
});

res = await say('theek hai soch ke batata hu');
check('thinking: one gentle question, no pressure', () => {
  assert.ok(res.reply.includes('atak price pe hai') && !/jaldi|aaj hi|last piece/i.test(res.reply), res.reply);
  assert.strictEqual((res.reply.match(/\?/g) || []).length, 1);
});
res = await say('price');
check('answering "price" gets a price reply, not the same question again', () => assert.ok(res.model === 'sales-guard' && /budget/i.test(res.reply) && !res.reply.includes('atak'), res.reply));

res = await say('dusri website pe sasta mil raha hai');
check('elsewhere: asks which number, mentions GST bill and refund, no list', () => {
  assert.ok(res.reply.includes('GST bill') && res.reply.includes('Kaunsa number') && !res.reply.includes('Lucky Sum'), res.reply);
});

res = await say('UPC abhi tak nahi aaya, bekar service hai');
check('complaint: apology and handover to the team', () => {
  assert.strictEqual(res.escalate, true);
  assert.ok(res.reply.includes('sorry') && res.reply.includes('team'), res.reply);
});

ctx.history = []; ctx.activeFilters = undefined; aiCalls = 0;
aiText = 'Dekhti hoon. SEARCH_JSON:{"endsWith":"9999","maxPrice":3000}';
res = await say('3000 tak me 9999 ending chahiye');
check('no match: says where 9999 starts and shows the closest in budget', () => {
  assert.ok(res.reply.includes('9999 ending number nahi hai') && res.reply.includes('₹73,632'), res.reply);
  assert.ok(res.reply.includes('91001 00999'), res.reply);
  assert.strictEqual(res.searchJSON.maxPrice, Math.floor(3000 / 1.18));
  for (const total of res.reply.split('sabse nazdeeki')[1].match(/\*₹[\d,]+\*/g)) assert.ok(Number(total.replace(/\D/g, '')) <= 3000, 'over budget: ' + total);
});

ctx.activeFilters = { endsWith: '9999', maxPrice: 1000 };
res = await say('itna budget nahi hai yaar, kuch karo');
check('no number in the chat: uses the budget already given', () => assert.ok(res.reply.includes('Aapke budget ke andar wale numbers dikha doon?') && !res.reply.includes('Aapka budget kitna'), res.reply));

console.log(`\n${passed} checks passed`);
process.exit(0);
