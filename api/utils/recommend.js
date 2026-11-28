// Eva's picks: which pattern to suggest when the customer leaves it to her,
// and which number in a list she recommends, with a true reason.
import { classifyEngine } from './numberClassifier.js';

// Suggested in this order when the customer asks for "good numbers" without saying which kind
export const FEATURED = ['mirror-numbers', 'ab-ab-ab-numbers', 'tetra-numbers', 'abc-abc-numbers'];

const rupees = n => `₹${Number(n).toLocaleString('en-IN')}`;
const withGst = p => Number(p) + Math.round(Number(p) * 0.18);
const pick = (table, lang) => table[lang] || table.Hinglish;

const WHY = {
  'mirror-numbers': {
    name: { English: 'Mirror numbers', Hindi: 'मिरर नंबर', Gujarati: 'મિરર નંબર', Marathi: 'मिरर नंबर', Hinglish: 'Mirror numbers' },
    English: 'both halves are the same, so people remember them after hearing once, and they look the most premium',
    Hindi: 'दोनों हिस्से एक जैसे होते हैं, एक बार सुनकर याद हो जाते हैं और सबसे प्रीमियम लगते हैं',
    Hinglish: 'dono half same hote hain, ek baar sunke yaad ho jaate hain aur sabse premium lagte hain',
  },
  'ab-ab-ab-numbers': {
    name: { English: 'AB AB AB numbers', Hindi: 'AB AB AB नंबर', Gujarati: 'AB AB AB નંબર', Marathi: 'AB AB AB नंबर', Hinglish: 'AB AB AB numbers' },
    English: 'the same pair repeats three times, so they are stylish and easy to say',
    Hindi: 'एक ही जोड़ी तीन बार आती है, बोलने में भी स्टाइलिश लगते हैं',
    Hinglish: 'ek hi jodi teen baar aati hai, bolne me bhi stylish lagte hain',
  },
  'tetra-numbers': {
    name: { English: 'Tetra numbers', Hindi: 'टेट्रा नंबर', Gujarati: 'ટેટ્રા નંબર', Marathi: 'टेट्रा नंबर', Hinglish: 'Tetra numbers' },
    English: 'four same digits in a row catch the eye at once',
    Hindi: 'चार एक जैसे अंक एक साथ, तुरंत ध्यान खींचते हैं',
    Hinglish: 'chaar same digits ek saath, turant dhyan kheenchte hain',
  },
  'abc-abc-numbers': {
    name: { English: 'ABC ABC numbers', Hindi: 'ABC ABC नंबर', Gujarati: 'ABC ABC નંબર', Marathi: 'ABC ABC नंबर', Hinglish: 'ABC ABC numbers' },
    English: 'a three-digit set comes twice, which makes them easy to remember',
    Hindi: 'तीन अंकों का सेट दो बार आता है, याद रखना आसान',
    Hinglish: 'teen digits ka set do baar aata hai, yaad rakhna aasaan',
  },
};

export function getFeaturedIntro(lang, slug, budget) {
  const w = WHY[slug];
  if (!w) return null;
  const name = pick(w.name, lang);
  const why = w[lang];
  const b = budget ? rupees(budget) : null;
  return pick({
    English: `I'd go with ${name} 🙂 ${why}. ${b ? `Here are some within ${b}:` : 'Here are some:'}`,
    Hindi: `${name} अच्छे रहेंगे 🙂 ${why}। ${b ? `${b} के अंदर ये रहे:` : 'ये रही लिस्ट:'}`,
    Gujarati: `${name} સારા રહેશે 🙂 ${b ? `${b} ની અંદર આ રહ્યા:` : 'આ રહી યાદી:'}`,
    Marathi: `${name} चांगले राहतील 🙂 ${b ? `${b} च्या आत हे घ्या:` : 'ही घ्या यादी:'}`,
    Hinglish: `${name} achhe rahenge 🙂 ${why}. ${b ? `${b} ke andar ye rahe:` : 'Ye rahi list:'}`,
  }, lang);
}

// How strong a number's pattern is: covered by repeating blocks, and few different digits
export function numberStrength(raw) {
  const d = String(raw || '').replace(/\D/g, '').slice(-10);
  if (d.length !== 10) return 0;
  const { matches = [] } = classifyEngine(d);
  const covered = matches.reduce((sum, [a, b]) => sum + (b - a), 0);
  return covered * 3 + (10 - new Set(d).size);
}

const discountOf = p => Number(p.pricing?.nwMyDiscount || p.vendor?.vendorDiscount || 0);
const priceOf = p => Number(p.pricing?.nwFinalPrice || 0);

/** The number Eva recommends from a list, and why. */
export function pickBest(products, { luckySum } = {}) {
  const list = (products || []).filter(p => priceOf(p) > 0);
  if (list.length < 2) return null;
  const lucky = luckySum ? list.filter(p => Number(p.score) === Number(luckySum)) : [];
  const pool = lucky.length ? lucky : list;
  // Among the numbers whose pattern is about as strong as the best one, the best value wins
  const top = Math.max(...pool.map(p => numberStrength(p.productMobileNumber)));
  const strong = pool.filter(p => numberStrength(p.productMobileNumber) >= top - 3);
  const best = [...strong].sort((a, b) => priceOf(a) - priceOf(b) || discountOf(b) - discountOf(a))[0];
  if (lucky.length && lucky.length < list.length) return { product: best, reason: 'lucky', value: luckySum };
  if (discountOf(best) > 0 && discountOf(best) >= Math.max(...list.map(discountOf))) return { product: best, reason: 'discount', value: discountOf(best) };
  const cheaperThanStrongest = numberStrength(best.productMobileNumber) < top || strong.length > 1;
  return { product: best, reason: cheaperThanStrongest ? 'value' : 'pattern' };
}

const REASON = {
  English: { lucky: v => `it matches your lucky total ${v}`, discount: v => `it has ${v}% off right now`, pattern: () => 'its pattern is the strongest here and easy to remember', value: () => 'the pattern is strong and it is the best value for the price' },
  Hindi: { lucky: v => `ये आपके लकी टोटल ${v} वाला है`, discount: v => `इस पर अभी ${v}% छूट है`, pattern: () => 'इसका पैटर्न इनमें सबसे दमदार है और याद रखना आसान', value: () => 'पैटर्न दमदार है और कीमत के हिसाब से सबसे बढ़िया सौदा है' },
  Gujarati: { lucky: v => `આ તમારા લકી ટોટલ ${v} વાળો છે`, discount: v => `આના પર હમણાં ${v}% છૂટ છે`, pattern: () => 'આની પેટર્ન આમાં સૌથી મજબૂત છે અને યાદ રાખવી સરળ', value: () => 'પેટર્ન મજબૂત છે અને કિંમતના હિસાબે સૌથી સારો સોદો છે' },
  Marathi: { lucky: v => `हा तुमच्या लकी टोटल ${v} चा आहे`, discount: v => `यावर आत्ता ${v}% सूट आहे`, pattern: () => 'याचा पॅटर्न यात सगळ्यात दमदार आहे आणि लक्षात ठेवायला सोपा', value: () => 'पॅटर्न दमदार आहे आणि किंमतीच्या मानाने सगळ्यात चांगला सौदा आहे' },
  Hinglish: { lucky: v => `ye aapke lucky total ${v} wala hai`, discount: v => `isme abhi ${v}% off chal raha hai`, pattern: () => 'iska pattern inme sabse strong hai aur yaad rakhna aasaan', value: () => 'pattern strong hai aur price ke hisaab se sabse value-for-money hai' },
};
const PICK_LINE = {
  English: (n, t, r) => `⭐ My pick: *${n}* (${t}), because ${r}.`,
  Hindi: (n, t, r) => `⭐ मेरी पसंद: *${n}* (${t}), क्योंकि ${r}।`,
  Gujarati: (n, t, r) => `⭐ મારી પસંદ: *${n}* (${t}), કારણ કે ${r}.`,
  Marathi: (n, t, r) => `⭐ माझी निवड: *${n}* (${t}), कारण ${r}.`,
  Hinglish: (n, t, r) => `⭐ Meri pick: *${n}* (${t}), kyunki ${r}.`,
};

export function getPickLine(lang, choice, formatted) {
  if (!choice) return '';
  const reason = pick(REASON, lang)[choice.reason](choice.value);
  return pick(PICK_LINE, lang)(formatted, rupees(withGst(priceOf(choice.product))), reason);
}

// Finds the pick inside a reply, so the saved chat remembers which number Eva recommended
export const PICK_IN_REPLY = /⭐[^*\n]*\*(\d[\d ]{9,18}\d)\*/;
