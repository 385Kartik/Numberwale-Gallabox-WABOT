import assert from 'assert';
import { isObviousOffTopicQuery, getOffTopicReply } from '../api/utils/offTopicGuard.js';
import { buildSystemPrompt, runAgent } from '../api/utils/aiAgent.js';

const offTopic = [
  'draft me a letter',
  'where am i',
  'Where am I?',
  'main kahan hu',
  'write an essay on pollution',
  'ek application likh do',
  'tell me a joke',
  'aaj weather kaisa hai',
  'paneer recipe batao',
  'write python program to reverse a string',
  'who is the prime minister',
  'please write a leave application for my school',
  'can you tell me a joke',
  'ek joke sunao na',
  'what is the capital of France?',
];

// Real customer messages that must reach the normal flow
const inScope = [
  'hi',
  'ok',
  '786 number chahiye',
  'where is your office',
  'mera order kahan hai',
  'write me an email with my invoice',
  'UPC code bhejo',
  'mujhe 9999 ending wala dikhao',
  'numerology 15/08/1990',
  'website development karte ho kya',
  'discount milega kya',
  'main kahan se SIM lu',
  // Contain a trigger word but mean something else: the AI decides with context
  'joke kar rahe ho kya, itna mehenga?',
  'ye koi joke hai kya',
  'shayari wala 143 chahiye',
  'mera area ka weather kharab hai kal aaunga',
  'meri beti ka naam Shayari hai',
  'application likh ke bhej diya hai maine',
  'itna mehenga? joke sunao mat',
];

for (const msg of offTopic) assert.strictEqual(isObviousOffTopicQuery(msg), true, `should block: "${msg}"`);
for (const msg of inScope) assert.strictEqual(isObviousOffTopicQuery(msg), false, `should allow: "${msg}"`);

const prompt = buildSystemPrompt({ name: 'Asha', language: 'Hinglish', history: [] });
assert.ok(prompt.includes('## 🚧 SCOPE') && prompt.includes('NEVER refuse short or unclear messages'));
assert.ok(!prompt.includes('[OFF_TOPIC]'), 'the AI must not be able to trigger a canned refusal');
assert.ok(prompt.includes('WHEN TO SHOW NUMBER LISTS'));

// Obvious cases are answered without any AI call
for (const msg of ['draft me a letter', 'where am i']) {
  const res = await runAgent({ userMessage: msg, customerContext: { phone: '910000000000', history: [] } });
  assert.strictEqual(res.model, 'off-topic-guard', msg);
  assert.strictEqual(res.reply, getOffTopicReply('English'), msg);
  assert.strictEqual(res.escalate, false);
}

console.log('✅ Off-topic guard tests passed');
process.exit(0);
