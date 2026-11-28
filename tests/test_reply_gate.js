// Number lists go out only when asked; one specific number gets only price + payment link.
import assert from 'node:assert';
import axios from 'axios';
import { wantsNumberList, shouldSendSingleNumber, getSingleNumberReply } from '../api/utils/replyGate.js';
import { isShowMoreIntent } from '../api/utils/sessionStore.js';
import { runAgent } from '../api/utils/aiAgent.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('  ✓', name); };

const offered = [{ role: 'bot', text: 'Kya main aapko mirror numbers dikhau?' }];
const chatted = [{ role: 'bot', text: 'Aapka order confirm hai.' }];

check('normal chat gets no number list', () => {
  for (const m of [
    'kuch possible hai?', 'kuch kam ho sakta hai', 'Rate high hai', 'Price', '?', 'Any update', 'Chsrg',
    'discount milega is number pe', 'Agent.', 'Yahi', 'tell', 'No need vip', 'mujhe yeh number chahiye',
    'Hello, one question about fancy numbers please, I saw your site',
    'once i buy the number can you send it abroad ?',
    'i will pay whatever charges apply', 'i have some numbers to sell',
    'मैंने पहले ही कहा था कि वो नंबर अभी चालू नहीं है', '5000 me de do', 'next step kya hai',
  ]) assert.strictEqual(wantsNumberList(m, chatted), false, m);
});

check('real number requests still get a list', () => {
  for (const m of [
    '2k enough', '5 or 6', '5or8', '4 डिजिट 7 चाहिए', '6digit same', '9 digits', 'Abab nmbr', 'Budget : 2.5 Lakhs',
    'Dikhao', 'sirf 7 wale chalenge', 'list of AAABBB please', 'Koi bhi number ho',
    'MIRROR', 'Mirror/symmetry numbers', 'Nahi only 9', 'Or dikao', 'Or down chaiye', 'or aise number bta',
    'Score: 5', 'Sum total 5', 'टोटल 7 वाले नंबर और दिखाएं', '9999 ending', 'Price of 0018', 'sasta number dikhao',
    'VIP number chahiye', '248 nahi chahiye', 'Any other no', 'give any fency number', 'What you have then?', 'isme aur dekhao', 'choice number lena hai', "Can't I get some more", 'aur options', '786 wale number', 'mera lucky number batao',
  ]) assert.strictEqual(wantsNumberList(m, chatted), true, m);
});

check('"haan" counts only after Eva offered numbers', () => {
  assert.strictEqual(wantsNumberList('haan', offered), true);
  assert.strictEqual(wantsNumberList('Ok', offered), true);
  assert.strictEqual(wantsNumberList('Send', offered), true);
  assert.strictEqual(wantsNumberList('haan', chatted), false);
  assert.strictEqual(wantsNumberList('Ok', []), false);
});

check('show more needs the whole message to ask for more', () => {
  for (const m of ['more', 'More', 'aur dikhao', 'More options', 'show more numbers', 'next', 'aur bataiye', 'more please', 'page 2'])
    assert.strictEqual(isShowMoreIntent(m), true, m);
  for (const m of ['aur kuch possible hai?', 'aur batao kaise pay kare', 'next step kya hai', 'aage kya karna hai', 'More under 2000', 'or', 'more than 5000?'])
    assert.strictEqual(isShowMoreIntent(m), false, m);
});

const target = { number: '9876543210', subtotal: 8399, basePrice: 8399, category: 'Unique Numbers', formattedNumber: '98765 43210' };
const typed = { inMessage: true };

check('specific number request is answered directly', () => {
  for (const m of [
    'mujhe yeh number chahiye 9876543210', '9876543210', '98765 43210', '9876543210 available hai?', '9876543210 price?',
    'Hello Numberwale, I want to enquire about VIP Number: 9876543210 (Price: ₹39) | Category: Without 248 Numbers. Please share more details.',
  ]) assert.strictEqual(shouldSendSingleNumber(m, target, typed), true, m);
  assert.strictEqual(shouldSendSingleNumber('payment link bhejo', target, { fromUserHistory: true }), true);
  assert.strictEqual(shouldSendSingleNumber('yeh number chahiye', target, { fromUserHistory: true }), true);
});

check('other questions about a number go to the AI', () => {
  for (const m of [
    '9876543210 pe kuch discount possible hai?', '9876543210 jaise aur number dikhao', '9876543210 ka upc kab aayega',
    'is 9876543210 lucky for me?', '9876543210 aur 9123456780 dono chahiye',
  ]) assert.strictEqual(shouldSendSingleNumber(m, target, typed), false, m);
  assert.strictEqual(shouldSendSingleNumber('haan', target, { fromUserHistory: true }), false);
  assert.strictEqual(shouldSendSingleNumber('payment link bhejo', target, {}), false);
  assert.strictEqual(shouldSendSingleNumber('9876543210', { ...target, notFound: true }, typed), false);
  assert.strictEqual(shouldSendSingleNumber('9876543210', { ...target, isPurchasedByCustomer: true }, typed), false);
});

check('reply has the number, correct total and link, and no other number', () => {
  for (const lang of ['English', 'Hindi', 'Gujarati', 'Marathi', 'Hinglish']) {
    const reply = getSingleNumberReply(target, lang);
    assert.ok(reply.includes('98765 43210') && reply.includes('₹9,911'), reply);
    assert.ok(reply.includes('https://numberwale.com/cart-add/9876543210'));
    assert.strictEqual((reply.match(/cart-add/g) || []).length, 1);
  }
});

// ── Whole agent, with the website API and the AI replaced by fakes ──
const products = [{ productMobileNumber: '9876543210', pricing: { nwFinalPrice: 8399, nwBasePrice: { inr: 8399 } }, category: { name: 'Unique Numbers' } }];
let searches = 0;
axios.get = async (url, opts) => {
  if (url.includes('bot-active')) return { data: { coupons: [] } };
  if (url.includes('get-products')) {
    if (!opts?.params?.search?.advanced?.anywhere || opts.params.limit !== 1) searches++;
    return { data: { products, metadata: { totalCount: 1, totalPages: 1, currentPage: 1 } } };
  }
  return { data: {} };
};
let aiText = '';
axios.post = async () => ({ data: { choices: [{ message: { content: aiText } }] } });
globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: aiText } }], data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
process.env.OPENAI_API_KEY = 'test-key';
for (const k of ['GROQ_API_KEY', 'GROQ_API_KEY_2', 'GROQ_API_KEY_3', 'GROQ_API_KEY_4']) delete process.env[k];

const officeStatus = { isOpen: true, activeHolidays: [] };
const context = extra => ({ language: 'Hinglish', history: [], testOfficeStatus: officeStatus, ...extra });
const run = (userMessage, extra) => runAgent({ userMessage, customerContext: context(extra) });

const direct = await run('mujhe yeh number chahiye 9876543210', { activeFilters: { category: 'mirror-numbers' } });
check('agent: wanted number → only that number', () => {
  assert.strictEqual(direct.model, 'single-number-guard');
  assert.strictEqual(direct.searchJSON, null);
  assert.ok(direct.reply.includes('₹9,911') && !direct.reply.includes('numbers found'), direct.reply);
  assert.strictEqual(searches, 0);
});

aiText = 'Ji haan, isme possible hai! SEARCH_JSON: {"category":"mirror-numbers"}';
const chat = await run('kuch possible hai?', {
  activeFilters: { category: 'mirror-numbers' },
  history: [{ role: 'user', text: 'mirror numbers' }, { role: 'bot', text: 'Yeh rahe options. Kaunsa pasand aaya?' }],
});
check('agent: chat answer carries no list even if the AI asks for a search', () => {
  assert.strictEqual(chat.model !== 'fallback', true, 'fake AI was not used');
  assert.strictEqual(chat.searchJSON, null);
  assert.strictEqual(searches, 0, 'catalogue was searched');
  assert.ok(!/SEARCH_JSON|numbers (found|mile)/i.test(chat.reply), chat.reply);
});

aiText = '[OFF_TOPIC]';
for (const m of ['Kya', 'Free sim', '666666', 'Nhi kam me', 'i have some numbers to sell']) {
  const res = await run(m);
  check(`agent: "${m}" is not refused`, () => {
    assert.notStrictEqual(res.model, 'off-topic-guard');
    assert.ok(res.reply && !res.reply.includes('OFF_TOPIC') && !res.reply.includes('main sirf Numberwale'), res.reply);
  });
}
const letter = await run('draft me a letter');
check('agent: clear off-topic request is still refused', () => assert.strictEqual(letter.model, 'off-topic-guard'));

aiText = 'Ji zaroor! Thodi der mein milte hain! Ye dekhiye.';
const listed = await run('mirror numbers dikhao');
check('agent: asking for numbers still searches', () => {
  assert.ok(searches > 0);
  assert.ok(listed.searchJSON && listed.reply.includes('98765'), listed.reply);
  assert.ok(!/thodi der/i.test(listed.reply) && listed.reply.includes('Ji zaroor!'), listed.reply);
});

aiText = 'Software ke liye hamari team madad karegi.';
const software = await run('mujhe apne business ke liye whatsapp chatbot banwana hai, 24 ghante chale');
check('agent: custom software chat no longer crashes or lists numbers', () => assert.strictEqual(software.searchJSON, null));

aiText = 'UPC milne ke baad kisi bhi store par port karwa lijiye.';
const upcTalk = await run('activate hone me kitna time lagta hai');
check('agent: ordinary words after "UPC" are left alone', () => assert.ok(upcTalk.reply.includes('UPC milne ke baad') && !upcTalk.reply.includes('coordinate karegi'), upcTalk.reply));

for (const leak of ['Aapka UPC code hai AB123456.', 'UPC code: MH7K2P9Q', 'Your UPC is *DL445566*']) {
  aiText = leak;
  const res = await run('activate hone me kitna time lagta hai');
  check(`agent: "${leak}" never shows the code`, () => assert.ok(!/AB123456|MH7K2P9Q|DL445566/.test(res.reply), res.reply));
}

aiText = 'Sorry, Numberwale sirf numbers sell karta hai, khareedta nahi.';
const selling = await run('I want to sell my number');
check('agent: selling a number is not treated as "my orders"', () => assert.notStrictEqual(selling.model, 'crm-orders-guard'));

console.log(`\n${passed} checks passed`);
process.exit(0);
