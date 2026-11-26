import assert from 'assert';
import { detectGenderFromText, resolveCustomerGender } from '../api/utils/genderDetector.js';
import { buildSystemPrompt } from '../api/utils/aiAgent.js';

const cases = {
  female: [
    'abhi activate karna zaruri hai ya me thoda time le sakati hu',
    'main ye number lena chahti hoon',
    'kal payment karungi',
    'me soch rahi hu',
    'क्या मैं थोड़ा समय ले सकती हूँ',
    'मैं कल पेमेंट करूंगी',
    'मी हा नंबर घेऊ शकते का',
  ],
  male: [
    'main thoda time le sakta hu kya',
    'mai kal le lunga',
    'me dekh raha hu',
    'क्या मैं थोड़ा समय ले सकता हूँ',
    'मैं कल पेमेंट करूँगा',
    'मी उद्या पेमेंट करतो',
  ],
  // No first-person evidence: must stay unknown
  unknown: [
    'aap kar sakti ho kya',
    'meri wife bol rahi hai',
    'mera bhai le sakta hai',
    'mujhe 786 number chahiye',
    'main Bharati hu',
    'main unka pati hu',
    'I want a VIP number',
    'મારે નંબર જોઈએ છે',
    '',
  ],
};

for (const [expected, messages] of Object.entries(cases)) {
  for (const message of messages) {
    assert.strictEqual(detectGenderFromText(message), expected === 'unknown' ? null : expected, `"${message}"`);
  }
}

const history = [
  { role: 'user', text: 'main le sakti hu' },
  { role: 'bot', text: 'main madad kar sakta hu' },
];
assert.strictEqual(resolveCustomerGender('ok', history, null), 'female', 'uses earlier customer message');
assert.strictEqual(resolveCustomerGender('ok', history, 'male'), 'male', 'saved value beats history');
assert.strictEqual(resolveCustomerGender('main karungi', [], 'male'), 'female', 'current message wins');
assert.strictEqual(resolveCustomerGender('ok', [], null), null);

const ruleFor = (gender) => buildSystemPrompt({ name: 'Asha', language: 'Hinglish', gender, history: [] });
assert.ok(ruleFor('female').includes('CUSTOMER IS FEMALE'));
assert.ok(ruleFor('male').includes('CUSTOMER IS MALE'));
assert.ok(ruleFor(null).includes('CUSTOMER GENDER IS UNKNOWN'));

console.log('✅ Gender detection tests passed');
