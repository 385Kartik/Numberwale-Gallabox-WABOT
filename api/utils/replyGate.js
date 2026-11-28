// Decides when Eva attaches a list of numbers, and builds the short reply used when
// a customer asks for one specific number.
// 1. wantsNumberList(): a list goes out only when the customer is actually asking for numbers.
// 2. shouldSendSingleNumber(): "I want 98765 43210" gets that number, its price and
//    payment link, with no other options.

export const NUMBER_LIST_PROMPT_LINES = [
  '## 📋 WHEN TO SHOW NUMBER LISTS',
  '- Output SEARCH_JSON ONLY when the customer is asking to see or search numbers (a digit pattern, category, budget, lucky total, "show more options", asking whether you have good numbers, or leaving the choice to you).',
  '- When they ask for good numbers or leave the choice to you, show numbers in that same reply. Do not first ask which style they like, and never write that you are searching without the SEARCH_JSON.',
  '- For normal conversation, negotiation ("kuch possible hai?", "kam karo"), payment, delivery, SIM or other questions, answer in words only: no SEARCH_JSON, and never say that options or numbers are listed below.',
  '- When the customer wants one specific number, talk only about that number, its price and its payment link. Do not suggest other numbers unless they ask.',
];

const DECLINE = /\b(?:no\s+need|not\s+interested|mat\s+bhej\w*|don'?t\s+send)\b/i;

// The customer is asking to see numbers.
const ASKS_TO_SEE = /\b(?:dikha\w*|dikao|dekha\w*|show|options?|similar|alternativ\w*|suggest\w*|recommend\w*|list|dusr[aei]|another|other\s+(?:numbers?|no)|some\s+more|get\s+more|what\s+(?:do\s+)?you\s+have|(?:lowest|minimum)\b[^?]*\bnumbers?|more\s+(?:numbers?|options?))\b|\b(?:aur|or)\s+(?:\S+\s+){0,2}?(?:numbers?|nambar|namber|nmbr|bhej\w*|bta\w*|bata\w*)\b|दिखा|और\s+(?:भी\s+)?(?:नंबर|ऑप्शन)|બતાવ|दाखव/i;

// A pattern, category or budget the catalogue can be searched with.
const SEARCH_CRITERIA = /\b(?:mirror|doubling|triple|triplet|tetra|penta|hexa|septa|octa|abab\w*|ab\s*ab|abc\w*|aaa\w*|counting|sequential|series|symmetry|unique|repeat\w*|same\s+digits?|lucky|numerology|moolank|bhagyank|dob|date\s+of\s+birth|birth\s*date|sum\s+total|total\s+\d|budget|under|below|upto|andar|lakhs?|lacs?|sast[aei]|cheap\w*|affordable|(?:not\s+(?:very\s+)?costly)|kam\s+(?:price|budget|rate|daam)|low(?:er)?\s+(?:price|budget|rate)|(?:aur|or)\s+down|ending|starting|ends?\s+with|starts?\s+with)\b|\d+\s*digits?\b|बजट|लास्ट|लाख|सस्ता|मिरर|टोटल|डिजिट|બજેટ|સસ્તા/i;

// Haggling about price: answered in words.
const NEGOTIATION = /\b(?:possible|discount\w*|kuch\s+kam|thoda\s+kam|kam\s+(?:kar\w*|ho\w*|kij\w*)|best\s+(?:price|rate)|last\s+(?:price|rate)|final|negotiat\w*|offers?|coupon|adjust\w*|ho\s+(?:sakta|sakti|jayega|jaega|payega)|de\s+sakte|m(?:e|ein)\s+d(?:e\s*)?do|rate\s+high|mehe?nga|mahanga|costly|expensive|reduce)\b|महंगा|महँगा|डिस्काउंट|कम\s+(?:करो|कीजिए|करें|होगा)|ડિસ્કાઉન્ટ|ઓછ/i;

// Questions about orders, payment, SIM and other services: answered in words.
const SERVICE_TOPIC = /\b(?:upc|port|porting|mnp|activat\w*|deliver\w*|courier|payment|paid|pay|refund|cancel\w*|invoice|bill|receipt|gst|kyc|aadhaa?r|top\s?up|recharge|status|ship\w*|send\s+(?:it|the\s+sim|sim)|abroad|office|address|location|call|agent|executive|complaint|sell|sale|selling|bech\w*)\b/i;

// Homework and sums contain digits but are not a number pattern
const UNRELATED_TASK = /\b(?:home\s?work|maths?|solve|calculate|equation|assignment)\b|\d\s*[×÷=]|\d\s+[x*+\/]\s+\d/i;

const NUMBER_NOUN =/\b(?:numbers?|nambar|namber|nmbr|vip|fancy)\b|नंबर|નંબર/i;
const WANT_VERB = /\b(?:chahiye|chaiye|chahie|chiye|want|need|looking|search|find|give|lena|send|bhej\w*|batao|bataiye|bata\s+do|bta\w*|milega|available|req|do|dedo)\b|चाहिए|भेज|बताएं|बताओ|જોઈએ|મોકલ|पाहिजे|हवा|हवे/i;

// "this number", "yeh wala number": about one number already being discussed
const THIS_ONE = /\b(?:this|that|ye|yeh|yahi|is|isi|iss|wo|woh)\s+(?:wala\s+|vala\s+)?(?:numbers?|nambar|namber|no)\b/i;

const AFFIRMATION = /^\W*(?:ok|okay|yes|yeah|yep|ha|haa|haan|han|ji|sure|fine|theek\s+hai|thik\s+hai|please|pls|plz|send|bhejo|bheje|bhej\s+do|हाँ|हां|जी|ठीक\s+है|હા|होय)(?:\s+(?:ji|please|pls|plz|bhejo|send))*\W*$/i;
const BOT_OFFERED_NUMBERS = /dikha|bhej|show|send|options|numbers|search|explore|dekhna|dekhen|दिखा|भेज|देखना|नंबर|બતાવ|જોવા|दाखव|पाहायचे/i;

const TEN_DIGITS = /(?:\+?91[\s-]*)?\d(?:[\s-]?\d){9}/g;

// "Koi achhe VIP numbers hai?", "apne hisaab se bata", "okay bata": show numbers straight away
const GOOD = 'ach+h?[aei]|ac+h?he|accha|acche|acchi|best|good|nice|badhiya|mast|premium|latest|top|vip|fancy';
const ASKS_FOR_GOOD_NUMBERS = new RegExp(
  `\\b(?:${GOOD}|koi|kuch|any|some)\\b[^?.!]{0,30}?\\b(?:numbers?|nambar|namber|nmbr)\\b[^.!]{0,25}?(?:\\b(?:hai|hain|h|he|milega|milenge|milta|bata\\w*|dikha\\w*|bhej\\w*|chahiye|chaiye|chahie|available|do)\\b|\\?|$)` +
  `|\\b(?:do\\s+you\\s+have|show\\s+me|send\\s+me|i\\s+want|i\\s+need|looking\\s+for)\\b[^.!]{0,30}?\\bnumbers?\\b` +
  `|कोई\\s+(?:अच्छे?\\s+)?(?:VIP\\s+)?नंबर|अच्छे\\s+(?:VIP\\s+)?नंबर\\s+(?:है|हैं|दिखा|बता|भेज)`, 'i');
const LEAVES_IT_TO_EVA = /\b(?:(?:apne|aapke|aapne|tumhare|tere)\s+(?:hisaa?b|according)|koi\s+(?:sa\s+)?bhi\s+(?:bata|dikha|bhej|de|chalega)\w*|kuch\s+bhi\s+(?:bata|dikha|bhej)\w*|(?:aap|tum)\s+(?:hi\s+)?(?:bata\s+do|batao|bataiye|suggest|choose)|you\s+(?:suggest|choose|pick|recommend)|suggest\s+(?:karo|kar|me|some|kijiye)|kaun\s?sa\s+(?:pattern|number)\s+(?:sabse\s+)?(?:ach+h?a|acha|best|sahi)|which\s+(?:pattern|number)\s+is\s+(?:good|best))\b|अपने\s+हिसाब\s+से/i;
const JUST_SHOW = /^\W*(?:(?:ok|okay|yes|ha|haa|haan|han|ji|theek\s+hai|thik\s+hai|acha|achha|sure|please|pls|plz)\W+)*(?:bata|batao|bataiye|bata\s+do|bta|btao|dikha|dikhao|dikhaiye|dikha\s+do|bhej|bhejo|bhej\s+do|send|show|show\s+me)(?:\s+(?:do|na|ji|please|pls|plz))*\W*$/i;
const ABOUT_SOMETHING_ELSE = /\b(?:helpline|care|contact|customer|whatsapp|phone|office|gst|account|bank|upi|pin\s?code|pincode|order|invoice|aapka\s+number|your\s+number|mera|meri|my|question|nahi|nhi|not)\b/i;
const MENTIONS_NUMBERS = /\b(?:numbers?|mirror|pattern|vip|series|ending|doubling|triple|tetra|786|options?)\b|नंबर|નંબર/i;

/** True when the customer wants to see numbers but has not said which kind. */
export function isOpenNumberRequest(message, history = []) {
  const text = String(message || '').trim();
  if (!text || (text.match(TEN_DIGITS) || []).length || /\d/.test(text)) return false;
  if (DECLINE.test(text) || NEGOTIATION.test(text) || SERVICE_TOPIC.test(text) || UNRELATED_TASK.test(text) || THIS_ONE.test(text)) return false;
  if (ABOUT_SOMETHING_ELSE.test(text)) return false;

  const lastBot = [...history].reverse().find(h => h.role === 'bot')?.text || '';
  // "okay bata" only means numbers when Eva was just talking about numbers
  if (JUST_SHOW.test(text)) return MENTIONS_NUMBERS.test(lastBot);
  if (LEAVES_IT_TO_EVA.test(text)) return true;
  // A named pattern or budget goes through the normal search instead
  return ASKS_FOR_GOOD_NUMBERS.test(text) && !SEARCH_CRITERIA.test(text.replace(/\b(?:vip|fancy)\b/gi, ''));
}

export function wantsNumberList(message, history = []) {
  if (!message || typeof message !== 'string') return false;
  const text = message.trim();
  if (DECLINE.test(text)) return false;
  if (isOpenNumberRequest(text, history)) return true;

  const withoutMobile = text.replace(TEN_DIGITS, ' ');
  if (ASKS_TO_SEE.test(withoutMobile) || SEARCH_CRITERIA.test(withoutMobile)) return true;
  if (UNRELATED_TASK.test(withoutMobile)) return false;
  if (NEGOTIATION.test(withoutMobile) || SERVICE_TOPIC.test(withoutMobile)) return false;
  if (THIS_ONE.test(withoutMobile)) return false;
  // Digits typed as a pattern ("9999", "5 or 6", "2k", "007 chahiye")
  if (/[0-9०-९૦-૯]/.test(withoutMobile)) return true;

  const words = text.split(/\s+/).length;
  if (NUMBER_NOUN.test(text) && (words <= 4 || WANT_VERB.test(text))) return true;

  // "haan" counts only when Eva's last message offered to show numbers
  if (AFFIRMATION.test(text)) {
    const lastBot = [...history].reverse().find(h => h.role === 'bot');
    const said = lastBot?.text || '';
    return said.includes('?') && BOT_OFFERED_NUMBERS.test(said);
  }
  return false;
}

// Anything here means the customer wants more than "this number, price, link"
const WANTS_OTHERS = /\b(?:similar|alternativ\w*|options?|aur|dusr[aei]|another|other|more\s+numbers?|list|jaise|jaisa|aisa|aise|like\s+this)\b|और|બીજા|दुसर/i;
const NEEDS_A_REAL_ANSWER = /\b(?:upc|port|porting|mnp|activat\w*|deliver\w*|courier|invoice|bill|receipt|refund|cancel\w*|status|kyc|aadhaa?r|pin\s?code|when|kab|numerology|lucky|meaning|sell|sale|selling|bech\w*|mera\s+number|my\s+number|paid|already|call)\b/i;
const ASKS_FOR_LINK = /\b(?:payment\s*link|pay\s*link|checkout\s*link|booking\s*link|link\s*(?:do|bhejo|dijiye|send|bhej))\b/i;
const TAKE_THIS = /\b(?:this|ye|yeh|yahi|isko|ise)\b.*\b(?:chahiye|chaiye|chahie|lena|book|buy|want)\b|\b(?:book|buy)\s+(?:this|it|kar\s?do)\b/i;

export function countMobileNumbers(message) {
  const found = (String(message || '').match(TEN_DIGITS) || []).map(m => m.replace(/\D/g, '').slice(-10));
  return new Set(found).size;
}

/**
 * @param {string} message          current customer message
 * @param {object} target           customerContext.targetProduct
 * @param {object} source           { inMessage, fromUserHistory }: where the number came from
 */
export function shouldSendSingleNumber(message, target, source = {}) {
  if (!target || !target.number || !(target.subtotal > 0)) return false;
  if (target.notFound || target.isPurchasedByCustomer || target.isPendingPayment) return false;
  const text = String(message || '').replace(TEN_DIGITS, ' ');
  if (NEGOTIATION.test(text) || NEEDS_A_REAL_ANSWER.test(text) || WANTS_OTHERS.test(text)) return false;
  if (source.inMessage) return countMobileNumbers(message) === 1;
  return !!source.fromUserHistory && (ASKS_FOR_LINK.test(text) || TAKE_THIS.test(text));
}

const LABELS = {
  English: { intro: 'Sure, here are the details 🙂', price: 'Price', total: 'Total', link: 'Payment link' },
  Hindi: { intro: 'जी, ये रही पूरी जानकारी 🙂', price: 'कीमत', total: 'कुल राशि', link: 'पेमेंट लिंक' },
  Gujarati: { intro: 'જી, આ રહી વિગત 🙂', price: 'કિંમત', total: 'કુલ રકમ', link: 'પેમેન્ટ લિંક' },
  Marathi: { intro: 'हो, ही घ्या माहिती 🙂', price: 'किंमत', total: 'एकूण रक्कम', link: 'पेमेंट लिंक' },
  Hinglish: { intro: 'Ji, ye rahi details 🙂', price: 'Price', total: 'Total', link: 'Payment link' },
};

export function getSingleNumberReply(target, lang) {
  const t = LABELS[lang] || LABELS.Hinglish;
  const subtotal = Number(target.subtotal);
  const gst = Math.round(subtotal * 0.18);
  const rupees = n => `₹${Number(n).toLocaleString('en-IN')}`;
  const was = Number(target.basePrice) > subtotal ? `~${rupees(target.basePrice)}~ ` : '';
  const shown = target.formattedNumber || target.number;

  return `${t.intro}\n\n` +
    `📱 *${shown}*\n` +
    (target.category ? `📁 ${target.category}\n` : '') +
    `💰 ${t.price}: ${was}${rupees(subtotal)}\n` +
    `🏛️ GST (18%): ${rupees(gst)}\n` +
    `✅ *${t.total}: ${rupees(subtotal + gst)}*\n\n` +
    `🔒 *${t.link}:*\nhttps://numberwale.com/cart-add/${target.number}`;
}

export function getClarifyingReply(lang) {
  if (lang === 'English') return 'Sure 😊 Could you tell me a little more about what you need?';
  if (lang === 'Hindi') return 'जी 😊 आप क्या जानना चाहते हैं, थोड़ा और बताइए?';
  if (lang === 'Gujarati') return 'જી 😊 તમને શું જોઈએ છે, થોડું વધારે જણાવશો?';
  if (lang === 'Marathi') return 'हो 😊 तुम्हाला नक्की काय हवं आहे, थोडं अजून सांगाल का?';
  return 'Ji 😊 Aapko kya jaanna hai, thoda aur batayenge?';
}
