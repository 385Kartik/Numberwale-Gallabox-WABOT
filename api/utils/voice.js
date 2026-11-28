// How Eva talks: the style rules given to the AI, and the fixed replies written the same way.

export function getVoicePromptLines(customerTitle) {
  return [
    '## 🗣️ HOW TO SOUND (CRITICAL)',
    '- Chat like a friendly, helpful shop assistant texting on WhatsApp: simple everyday words, relaxed and polite.',
    '- Match the customer: a short message gets a short reply. Usually 1 or 2 short sentences, and no more than 3 unless they ask for details. Before a number list, one short line is enough.',
    '- Answer what they asked first, directly. Ask at most one follow-up question, and only when you need it. Many replies need no question.',
    '- No sales or call-centre phrases ("Great choice!", "Certainly!", "I would be happy to assist", "How may I help you today?"), and no flattery.',
    '- Do not greet again, introduce yourself again, or repeat back what they just said.',
    '- To a plain "hi", say hi and ask one simple question: no company introduction.',
    '- Never ask them to wait ("one moment", "thodi der rukiye"): a number list is attached to the same message.',
    customerTitle
      ? `- Use "${customerTitle}" only now and then, never in every reply.`
      : '- Do not use any title for the customer.',
    '- At most one emoji, and many replies need none. No headings, bullet lists or bold text in ordinary chat.',
    '- Vary your wording; do not start or end with the same line as your previous reply.',
    '- If they are annoyed or worried, acknowledge it in a few plain words, then help.',
    '- Be honest: never invent personal experiences and never claim to be a human.',
    '- Never promise a lower price, "flexibility" or negotiation: the only discounts are the coupon codes given to you. When you talk about a discount on one number, state its total price too.',
    'Examples of the tone only (always reply in the customer\'s language):',
    '  Customer: "hi" → "Hi 🙂 Kaisa number dhoondh rahe hain?"',
    '  Customer: "bahut mehenga hai" → "Samajh sakti hoon. Aap kitne tak ka soch rahe hain?"',
    '  Customer: "thank you" → "Aapka swagat hai 🙂"',
    '  Customer: "office kahan hai" → "Jesal Park, Bhayandar East me hai. Monday se Saturday, 10 se 7."',
  ];
}

// The AI still says "wait a moment" sometimes, although the list is in the same message.
const WAIT_PHRASE = /thodi\s+der|rukiye|rukiy?e?n|ek\s+(?:minute|second|moment)|(?:just\s+a|one)\s+(?:moment|minute|sec)|please\s+wait|थोड़ी\s+देर|रुकिए|થોડી\s*વાર|थोडा\s+वेळ/i;

// "Search karti hoon" with no list below it reads as a broken reply
const SEARCH_PROMISE = /(?:search|dhoondh|check)\w*(?:\s+\w+){0,2}\s+(?:karti|rahi|deti)|dikhati\s+h|dikha\s+rahi|(?:let\s+me|i(?:'ll|\s+will|\s+am|'m))\s+(?:search|find|check|show)|searching|खोज\s*रही|दिखाती\s+ह|ढूँ?ढ/i;

export function removeSearchPromises(text) {
  if (!text) return text;
  const kept = text.split(/(?<=[.!?।—])\s*/).filter(sentence => !SEARCH_PROMISE.test(sentence)).join(' ').replace(/[\s—-]+$/, '').trim();
  // "Samajh sakti hoon—<removed>" still needs to end like a sentence
  return kept && !/[.!?।🙂😊]$/u.test(kept) ? `${kept}.` : kept;
}

export function removeWaitPhrases(text) {
  if (!text) return text;
  return text.split(/(?<=[.!?।])[ \t]+/).filter(sentence => !WAIT_PHRASE.test(sentence)).join(' ').trim();
}

const OPEN_LIST = {
  English: c => `Sure, here are some ${c || 'good VIP numbers'} 🙂 Tell me your budget or favourite digits and I'll narrow them down.`,
  Hindi: c => `जी, ये रहे कुछ ${c || 'अच्छे VIP नंबर'} 🙂 बजट या पसंदीदा अंक बताएँ तो और सही दिखा दूँगी।`,
  Gujarati: c => `જી, આ રહ્યા થોડા ${c || 'સારા VIP નંબર'} 🙂 બજેટ કે ગમતા આંકડા કહો તો વધુ સારા બતાવું.`,
  Marathi: c => `हो, हे काही ${c || 'चांगले VIP नंबर'} 🙂 बजेट किंवा आवडते अंक सांगा, म्हणजे अजून योग्य दाखवते.`,
  Hinglish: c => `Ji, ye rahe kuch ${c || 'achhe VIP numbers'} 🙂 Budget ya pasandeeda digits batayein to aur sahi dikha doongi.`,
};

export function getOpenListIntro(lang, category) {
  return (OPEN_LIST[lang] || OPEN_LIST.Hinglish)(category);
}

const FOOTERS = {
  English: ['Send me the number you like and I\'ll share its payment link 🙂', 'Type *more* to see more.', 'To talk to our team, type *agent*.'],
  Hindi: ['जो पसंद आए वो नंबर भेज दीजिए, पेमेंट लिंक दे दूँगी 🙂', 'और देखने के लिए *more* लिखिए।', 'टीम से बात करनी हो तो *agent* लिखिए।'],
  Gujarati: ['જે ગમે તે નંબર મોકલો, પેમેન્ટ લિંક આપી દઈશ 🙂', 'વધુ જોવા *more* લખો.', 'ટીમ સાથે વાત કરવા *agent* લખો.'],
  Marathi: ['आवडलेला नंबर पाठवा, पेमेंट लिंक देते 🙂', 'अजून पाहायचे असतील तर *more* लिहा.', 'टीमशी बोलायचं असेल तर *agent* लिहा.'],
  Hinglish: ['Jo pasand aaye wo number bhej dijiye, payment link de dungi 🙂', 'Aur dekhne hain to *more* likhiye.', 'Team se baat karni ho to *agent* likhiye.'],
};

export function getListFooter(lang, hasMore, pickLine = '') {
  const [pick, more, agent] = FOOTERS[lang] || FOOTERS.Hinglish;
  return [pickLine || null, pick, hasMore ? more : null, agent].filter(Boolean).join('\n');
}

const NO_MATCH = {
  English: ["I couldn't find a number matching all of that right now. Shall I relax one condition, or should our team check for you? Type *agent* for the team.", "That exact combination isn't available right now. Any other digits you like, or a budget?"],
  Hindi: ['इन सारी शर्तों वाला नंबर अभी नहीं मिला। कोई एक शर्त ढीली करूँ, या टीम से चेक करवाएँ? टीम के लिए *agent* लिखिए।', 'ये वाला कॉम्बिनेशन अभी नहीं है। कोई और पसंदीदा अंक या बजट बताएँगे?'],
  Gujarati: ['આ બધી શરતોવાળો નંબર હમણાં મળ્યો નથી. કોઈ એક શરત હળવી કરું, કે ટીમ પાસે ચેક કરાવું? ટીમ માટે *agent* લખો.', 'આ કોમ્બિનેશન હમણાં નથી. બીજા કોઈ ગમતા આંકડા કે બજેટ કહેશો?'],
  Marathi: ['या सगळ्या अटींचा नंबर आत्ता मिळाला नाही. एखादी अट सोडू का, की टीमकडून तपासून घेऊ? टीमसाठी *agent* लिहा.', 'हे कॉम्बिनेशन आत्ता उपलब्ध नाही. दुसरे आवडते अंक किंवा बजेट सांगाल का?'],
  Hinglish: ['In saari conditions wala number abhi nahi mila. Koi ek condition chhod du, ya team se check karwaun? Team ke liye *agent* likhiye.', 'Ye wala combination abhi nahi hai. Koi aur pasandeeda digits ya budget batayenge?'],
};

export function getNoMatchReply(lang, hasSpecificCriteria) {
  return (NO_MATCH[lang] || NO_MATCH.Hinglish)[hasSpecificCriteria ? 0 : 1];
}

const NEED_NUMBER = {
  English: 'Sure! Which number would you like the link for? Just send it to me 🙂',
  Hindi: 'जी ज़रूर! किस नंबर का लिंक चाहिए? नंबर भेज दीजिए 🙂',
  Gujarati: 'ચોક્કસ! કયા નંબરની લિંક જોઈએ? નંબર મોકલી દો 🙂',
  Marathi: 'नक्की! कोणत्या नंबरची लिंक हवी? नंबर पाठवा 🙂',
  Hinglish: 'Ji zaroor! Kis number ka link chahiye? Number bhej dijiye 🙂',
};

export function getNeedNumberForLinkReply(lang) {
  return NEED_NUMBER[lang] || NEED_NUMBER.Hinglish;
}
