import assert from 'assert';
import { buildSystemPrompt, getCustomerTitle, neutralizeGenderedAddress, getGstNumberExplanation } from '../api/utils/aiAgent.js';

const langs = ['English', 'Hindi', 'Hinglish', 'Gujarati', 'Marathi'];
const gendered = /bhai|sir\b|ભાઈ|भाऊ|भाई/i;

for (const lang of langs) {
  for (const name of ['Asha Patil', null]) {
    assert.ok(!gendered.test(getCustomerTitle(name, lang)), `gendered title for ${lang}/${name}`);
    const prompt = buildSystemPrompt({ name, language: lang, history: [] });
    const addressLine = prompt.split('\n').find(l => l.startsWith('- Address the client'));
    assert.ok(!gendered.test(addressLine), `gendered prompt for ${lang}/${name}: ${addressLine}`);
    assert.ok(prompt.includes('CUSTOMER GENDER IS UNKNOWN'));
  }
  assert.ok(!gendered.test(getGstNumberExplanation(lang, 'Asha Patil').split('\n')[0]), `gendered GST greeting ${lang}`);
}
assert.strictEqual(getCustomerTitle('Sharma Ji', 'Hinglish'), 'Sharma Ji');

const cases = [
  ['Option hai, Asha Patil bhai! Aap order kar sakte hain.', 'Asha Patil', 'Hinglish', 'Option hai, Asha Patil ji! Aap order kar sakte hain.'],
  ['Ji haan Asha bhai, bilkul.', 'Asha Patil', 'Hinglish', 'Ji haan Asha ji, bilkul.'],
  ['Arre bilkul bhai! Yeh rahe options.', null, 'Hinglish', 'Arre bilkul ji! Yeh rahe options.'],
  ['Sure Sir! Here are the options.', null, 'English', 'Sure! Here are the options.'],
  ['Hello Asha Madam, welcome.', 'Asha', 'English', 'Hello Asha, welcome.'],
  ['નમસ્તે Asha ભાઈ!', 'Asha', 'Gujarati', 'નમસ્તે Asha જી!'],
  ['नमस्कार Asha भाऊ!', 'Asha', 'Marathi', 'नमस्कार Asha जी!'],
  // Must stay untouched: real references, addresses and ordinary words
  ['Yeh number apne bhai, ya dost ko gift karein.', 'Asha', 'Hinglish', null],
  ['Bhai Dooj offer abhi chal raha hai.', null, 'Hinglish', null],
  ['कार्यालय: भाईंदर पूर्व, ठाणे', 'Asha', 'Hindi', null],
  ['Asha ji, aapka budget kya hai?', 'Asha', 'Hinglish', null],
];
for (const [input, name, lang, expected] of cases) {
  assert.strictEqual(neutralizeGenderedAddress(input, name, lang), expected ?? input, input);
}
console.log('✅ Gender-neutral addressing tests passed');
