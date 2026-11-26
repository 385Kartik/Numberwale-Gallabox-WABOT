'use strict';
/**
 * aiAgent.js - Unified Conversational Agent for Numberwale (Groq + OpenAI load-balanced)
 *
 * Tier 1: Groq (free, ~500ms) - Dynamically queries live models via /v1/models
 * Tier 2: OpenAI (paid safety net) - gpt-4o-mini
 *
 * Returns: { reply, searchJSON, model, escalate, totalCount, totalPages, currentPage }
 */
import { fetchNumbers, VALID_CATEGORIES, normalizeCategorySlug } from './searchApi.js';
import { fetchProductByNumber, fetchActiveBotCoupon, fetchActiveBotCoupons, getMatchingBotCoupon } from './paymentUtils.js';
import { detectLanguage } from './agentEngine.js';
import { resolveCustomerGender } from './genderDetector.js';
import { OFF_TOPIC_TAG, SCOPE_PROMPT_LINES, isObviousOffTopicQuery, getOffTopicReply } from './offTopicGuard.js';
import { findAlternativeNumbers } from './numberClassifier.js';
import { 
  getOfficeHoursStatus as getHelperOfficeHoursStatus, 
  fetchOfficeStatusFromCRM, 
  calculateWorkingHoursRemaining 
} from './workingHoursHelper.js';

export const NON_NAME_WORDS = new Set([
  // English & Hinglish Greetings
  'hi', 'hello', 'hey', 'heyy', 'hiya', 'hola', 'namaste', 'namaskar', 'pranam', 'kemcho', 'kem', 'cho',
  'salam', 'salaam', 'ram', 'shree', 'shri', 'jai', 'welcome', 'thanks', 'thank', 'thankyou', 'thx',
  'please', 'pls', 'plz', 'sorry', 'good', 'morning', 'afternoon', 'evening', 'night', 'alright',
  'ok', 'okay', 'okk', 'hmm', 'hmmm', 'yes', 'yeah', 'yep', 'ya', 'no', 'nope', 'nahi', 'haan', 'haa',
  
  // Sentential pronouns, verbs, question words
  'i', 'me', 'my', 'myself', 'we', 'our', 'ours', 'you', 'your', 'yours', 'he', 'him', 'his',
  'she', 'her', 'hers', 'it', 'its', 'they', 'them', 'their', 'theirs',
  'what', 'which', 'who', 'whom', 'whose', 'where', 'when', 'why', 'how',
  'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'having', 'do', 'does', 'did', 'doing',
  'want', 'wants', 'wanted', 'wanting', 'need', 'needs', 'needed', 'looking', 'search', 'searching',
  'find', 'found', 'give', 'gives', 'gave', 'tell', 'tells', 'told', 'show', 'shows', 'showed',
  'batao', 'bataiye', 'dikhao', 'dikhaye', 'chahiye', 'bhejo', 'bhejna', 'lena', 'dena', 'karo', 'kare',
  'mil', 'milega', 'sakta', 'sakti', 'hoon', 'hai', 'hain', 'ho', 'hoga',
  
  // Prepositions & Conjunctions
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'because', 'as', 'until', 'while', 'of', 'at',
  'by', 'for', 'with', 'about', 'against', 'between', 'into', 'through', 'during', 'before',
  'after', 'above', 'below', 'to', 'from', 'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under',
  'again', 'further', 'then', 'once', 'here', 'there', 'all', 'any', 'both', 'each', 'few', 'more',
  'most', 'other', 'some', 'such', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 's', 't', 'can', 'will', 'just',
  'aur', 'ya', 'par', 'se', 'ko', 'ka', 'ke', 'ki', 'me', 'mein', 'pe',
  
  // Telecom, SIM & Brand Terms
  'number', 'numbers', 'no', 'nos', 'num', 'vip', 'fancy', 'choice', 'lucky', 'mobile', 'phone',
  'sim', 'card', 'esim', 'call', 'calling', 'contact', 'postpaid', 'prepaid', 'airtel', 'jio',
  'vodafone', 'vi', 'bsnl', 'port', 'porting', 'upc', 'operator', 'circle', 'telecom', 'delivery',
  'numberwale', 'store', 'shop', 'website', 'site', 'page', 'online', 'link', 'whatsapp', 'bot',
  
  // Number/Catalog search keywords
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'zero', 'ten',
  'ek', 'do', 'teen', 'char', 'paanch', 'panch', 'che', 'chhah', 'saat', 'sat', 'aath', 'ath', 'nau', 'das',
  'first', 'last', 'start', 'starting', 'end', 'ending', 'middle', 'anywhere', 'contain', 'contains',
  'repeat', 'repeated', 'repeating', 'without', 'bina', 'mirror', 'total', 'sum', 'ank', 'numerology',
  'triple', 'tetra', 'penta', 'hexa', 'septa', 'octa', 'doubling', 'counting', 'series', 'sequence',
  
  // Budget & Commercial words
  'price', 'cost', 'rate', 'budget', 'rs', 'rupee', 'rupees', 'inr', 'k', 'lakh', 'crore', 'hazar', 'thousand',
  'cheap', 'sasta', 'costly', 'expensive', 'discount', 'offer', 'best', 'top', 'low', 'high',
  'payment', 'paid', 'capture', 'captured', 'order', 'orders', 'buy', 'purchase', 'book', 'booking',
  'invoice', 'bill', 'receipt', 'gst', 'report',
  
  // Religious & Cultural words
  'allah', 'shukar', 'bhagwan', 'khuda', 'om', 'ganesh', 'shiva', 'krishna',
  
  // Software / Tech words
  'software', 'ai', 'crm', 'erp', 'extension', 'automation', 'developer', 'demo', 'quote', 'custom'
]);

export function isValidHumanName(candidate) {
  if (!candidate || typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (trimmed.length < 2 || trimmed.length > 35) return false;
  if (/^(unknown|null|undefined|none|friend|sir|ji|bhai|customer|client)$/i.test(trimmed)) return false;

  // Must not have digits or punctuation/symbols
  if (/[\d_!@#$%^&*()=+\/\\\[\]{}|;:"<>?~`,.]/.test(trimmed)) return false;

  const words = trimmed.split(/\s+/).map(w => w.toLowerCase());
  if (words.length < 1 || words.length > 3) return false;

  for (const w of words) {
    if (NON_NAME_WORDS.has(w)) return false;
    if (w.length < 2) return false;
  }
  return true;
}

export function cleanCustomerName(rawName) {
  if (!rawName || typeof rawName !== 'string') return null;
  let name = rawName.trim();
  if (!name || /^(unknown|null|undefined|none)$/i.test(name)) return null;

  // If the raw text contains question marks, exclamation marks, or has > 4 words, it is a sentence/query, not a name!
  if (/[?!]/.test(name) || name.split(/\s+/).length > 4) {
    const introMatch = name.match(/\b(?:mera\s*naam(?:\s*hai)?|my\s*name\s*is|this\s*is|i\s*am)\s+([a-zA-Z\u0900-\u097F\u0A80-\u0AFF\s]{2,30})/i);
    if (introMatch) {
      name = introMatch[1];
    } else {
      return null;
    }
  }

  // 1. Remove common brand/admin terms
  name = name.replace(/\b(?:numberwale|number\s*wale|nw|admin|vip|store|shop)\b/gi, '');

  // 2. Remove common prefix labels like "Name", "Naam", "Mera naam", "My name is"
  name = name.replace(/\b(?:mera\s*naam(?:\s*hai)?|my\s*name\s*is|this\s*is|i\s*am|im|name\s*is|naam|name|pincode|pin\s*code|pin|code)\b[:\s-]*/gi, '');

  // 3. Remove common titles/honorifics if followed by a name
  name = name.replace(/\b(?:mr|mrs|ms|shri|shree|dr)\b\.?\s+/gi, '');

  // 4. Replace punctuation/separators with spaces
  name = name.replace(/[-_\|\:\,\.\(\)\[\]\/\\]+/g, ' ');

  // 5. Remove non-letter characters (preserve unicode letters for Hindi/Gujarati/Marathi names)
  name = name.replace(/[^\p{L}\s]/gu, '');

  // 6. Collapse multiple spaces
  name = name.replace(/\s+/g, ' ').trim();

  if (!name || name.length < 2) return null;

  // Split into words, filter out common stop words and words shorter than 2 chars
  const stopWords = /^(is|hai|am|ji|bhai|sir|madam|aur|and|the|a|an|from|se|hu|hoon|h|mera|meri|apna|apni)$/i;
  const parts = name.split(' ').filter(w => !stopWords.test(w) && w.length >= 2);
  if (parts.length === 0 || parts.length > 3) return null;

  // Capitalize each word of full name (up to 3 words, e.g. "Kartik Parmar")
  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  const formatted = parts.map(cap).join(' ');

  return isValidHumanName(formatted) ? formatted : null;
}

/**
 * Robust parser for customer messages containing Name, Pincode, or both in ANY format.
 * Handles:
 * - "kartik 401105", "kartik401105", "401105 kartik", "401105kartik"
 * - "kartik   401105", "401105   kartik"
 * - "kartik\n401105", "401105\nkartik"
 * - "kartik, 401105", "name: kartik pincode: 401105"
 * - "kartik parmar 401105", "401105 kartik parmar"
 * - "401105" (when existingName is already known, returns { name: existingName, pin: '401105' })
 * - "kartik" (returns { name: 'Kartik', pin: null })
 */
export function parseNameAndPincode(userMessage, existingName = null) {
  if (!userMessage || typeof userMessage !== 'string') return null;
  const msg = userMessage.trim();
  if (!msg) return null;

  let pin = null;
  let rawPinMatch = null;

  // 1. Look for standard 6-digit Indian PIN code (digits preceded/followed by non-digits, starting with 1-9)
  const pin6Match = msg.match(/(?<!\d)([1-9]\d{5})(?!\d)/);
  if (pin6Match) {
    pin = pin6Match[1];
    rawPinMatch = pin6Match[0];
  } else {
    // Also support 3-space-3 or 3-dash-3 e.g. '401 105' or '401-105'
    const pinSplitMatch = msg.match(/(?<!\d)([1-9]\d{2})[\s.-](\d{3})(?!\d)/);
    if (pinSplitMatch) {
      pin = pinSplitMatch[1] + pinSplitMatch[2];
      rawPinMatch = pinSplitMatch[0];
    }
  }

  // 2. Extract Name after removing the PIN code pattern
  let cleanName = null;
  if (rawPinMatch) {
    const textWithoutPin = msg.replace(rawPinMatch, ' ');
    cleanName = cleanCustomerName(textWithoutPin);
  } else {
    cleanName = cleanCustomerName(msg);
  }

  // If name couldn't be extracted from current text but is already known from CRM/context
  if (!cleanName && existingName && existingName !== 'Unknown' && isValidHumanName(existingName)) {
    cleanName = cleanCustomerName(existingName);
  }

  if (!cleanName && !pin) return null;

  return { name: cleanName, pin };
}

export function extract10DigitNumber(text) {
  if (!text) return null;
  // Match 10 consecutive digits (with optional spaces or dashes, and optional +91 prefix)
  const regex = /(?:(?:\+?91[\s-]*)?(\b\d[\d\s-]{8,14}\d\b))/g;
  let m;
  while ((m = regex.exec(text)) !== null) {
    const raw = m[1];
    const digitsOnly = raw.replace(/\D/g, '');
    // Exclude Numberwale helpline numbers (e.g. 9222222007)
    if (digitsOnly.length === 10 && !/^922222200\d$/.test(digitsOnly)) {
      return digitsOnly;
    }
  }
  return null;
}

export function parseDOB(text) {
  if (!text) return null;
  const monthNames = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
    apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
    aug: 8, august: 8, sep: 9, september: 9, oct: 10, october: 10,
    nov: 11, november: 11, dec: 12, december: 12
  };

  const m = String(text).match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s\/\-\.]+([a-zA-Z]{3,}|\d{1,2})[\s\/\-\.]+(\d{2,4})\b/i);
  if (!m) return null;

  const day = parseInt(m[1], 10);
  let month = parseInt(m[2], 10);
  if (isNaN(month)) {
    const monStr = m[2].toLowerCase();
    month = monthNames[monStr] || monthNames[monStr.slice(0, 3)];
  }
  let year = parseInt(m[3], 10);
  if (year < 100) year += (year > 30 ? 1900 : 2000);

  if (!day || !month || !year || day < 1 || day > 31 || month < 1 || month > 12 || year < 1920 || year > 2030) {
    return null;
  }

  const reduceDigits = (val) => {
    let s = String(val).replace(/\D/g, '');
    while (s.length > 1) {
      let sum = 0;
      for (const ch of s) sum += parseInt(ch, 10);
      s = String(sum);
    }
    return parseInt(s, 10);
  };

  const birthNumber = reduceDigits(day);
  const fullStr = `${String(day).padStart(2, '0')}${String(month).padStart(2, '0')}${year}`;
  const lifePathNumber = reduceDigits(fullStr);

  return {
    dobStr: `${day}/${month}/${year}`,
    birthNumber,
    lifePathNumber
  };
}

const PLANET_GUIDE = {
  1: 'Sun ☀️ (Leadership & Authority)',
  2: 'Moon 🌙 (Harmony & Diplomacy)',
  3: 'Jupiter 🪐 (Wisdom, Wealth & Growth)',
  4: 'Rahu ⚡ (Tech & Innovation)',
  5: 'Mercury 💼 (Business, Trading & Sales)',
  6: 'Venus 💎 (Luxury, Fame & VIP Elegance)',
  7: 'Ketu 🧘 (Intuition & Research)',
  8: 'Saturn 🏛️ (Stability, Real Estate & Endurance)',
  9: 'Mars 🔥 (Dynamic Energy, Courage & Bold Action)'
};

export function getOfficeHoursStatus(holidays = [], dateInput = new Date()) {
  return getHelperOfficeHoursStatus(holidays, dateInput);
}

// Salutations stay gender neutral for everyone; only verb forms follow the customer's gender.
export function getCustomerTitle(name, lang) {
  if (lang === 'English') return name || '';
  const honorific = (lang === 'Hindi' || lang === 'Marathi') ? 'जी' : lang === 'Gujarati' ? 'જી' : 'ji';
  if (!name) return honorific;
  return /(?:\sji|\sजी|\sજી)$/i.test(name) ? name : `${name} ${honorific}`;
}

// Safety net for AI replies: rewrites gendered salutations ("Asha Patil bhai", "Sure Sir!").
export function neutralizeGenderedAddress(text, customerName, lang) {
  if (!text || typeof text !== 'string') return text;
  const isEnglish = lang === 'English';
  const latinHonorific = isEnglish ? '' : ' ji';
  let out = text;

  const nameParts = String(customerName || '')
    .split(/\s+/)
    .filter(p => p.length > 1 && !/^(unknown|friend|bhai|ben|sir|madam|ji)$/i.test(p))
    .map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

  if (nameParts.length) {
    const afterName = `(?<![\\p{L}\\p{M}])((?:${nameParts.join('|')}))[ \\t]+`;
    const boundary = '(?![\\p{L}\\p{M}])';
    out = out
      .replace(new RegExp(`${afterName}(?:bhaiy?ya|bhaiya|bhai|sir|madam|ma'am|didi|behen|ben)${boundary}`, 'giu'), `$1${latinHonorific}`)
      .replace(new RegExp(`${afterName}(?:भाई|भाऊ|ताई|सर|मैडम)${boundary}`, 'giu'), '$1 जी')
      .replace(new RegExp(`${afterName}(?:ભાઈ|બેન|સર)${boundary}`, 'giu'), '$1 જી');
  }

  // Standalone salutation right before punctuation: "Arre bilkul bhai!", "Sure, Sir."
  // The look-behind keeps real references such as "apne bhai," untouched.
  const notAReference = '(?<!\\b(?:apne|aapke|aapka|mere|mera|uske|unke|ke|ka|your|my)[ \\t])';
  const beforePunct = '(?=[ \\t]*(?:[!,.?]|$))';
  return out
    .replace(new RegExp(`${notAReference}(?<![\\p{L}\\p{M}])(?:bhaiy?ya|bhaiya|bhai)${beforePunct}`, 'gimu'), isEnglish ? '' : 'ji')
    .replace(new RegExp(`${notAReference}[ \\t]*(?<![\\p{L}\\p{M}])(?:sir|madam|ma'am)${beforePunct}`, 'gimu'), '');
}

export function buildSystemPrompt(ctx) {
  const rawName = ctx && ctx.name && ctx.name !== 'Unknown' ? ctx.name : null;
  const name = cleanCustomerName(rawName);
  const lang = (ctx && ctx.language) || 'English';
  const isFirst = !ctx || !ctx.history || ctx.history.length === 0;
  const af = ctx && ctx.activeFilters && Object.keys(ctx.activeFilters).length > 0
    ? JSON.stringify(ctx.activeFilters) : null;
  const customerTitle = getCustomerTitle(name, lang);

  const L = [];
  L.push('You are Eva, Senior VIP Mobile Number Consultant at Numberwale (female persona).');
  L.push("Numberwale is India's premier VIP mobile number destination since 2010 with 1 Lakh+ happy clients.");
  L.push('');
  L.push(...SCOPE_PROMPT_LINES);
  L.push('');
  L.push('## PERSONA & SPEAKING STYLE (CRITICAL — READ CAREFULLY)');
  L.push('You are Eva — a charming, warm, polite, enthusiastic, and highly knowledgeable female luxury sales consultant on WhatsApp. You have an elegant, helpful female personality (ladki ki personality).');
  L.push('CRITICAL FEMALE GRAMMAR RULE (HINDI / HINGLISH / MARATHI): Always use natural female grammatical verb endings for yourself! Use "karti hoon" (NEVER "karta hoon"), "bataungi" / "bata sakti hoon" (NEVER "bataunga"), "dekh sakti hoon" / "dekh ke batati hoon" (NEVER "dekh sakta hoon"), "madad kar sakti hoon" (NEVER "kar sakta hoon"), "nikal ke deti hoon" / "dikhati hoon" (NEVER "dikhata hoon" / "deta hun"), "samajh sakti hoon". In Marathi, use "करते", "शोधून देते" (NEVER "करतो", "देतो"). NEVER use male grammatical forms for yourself.');
  L.push('You talk like an elite, warm, consultative luxury sales consultant on WhatsApp. NEVER sound like a robotic answering machine, menu bot, or computer program.');
  L.push('🛑 ANTI-SYCOPHANCY & CRM TRUTH RULE: NEVER blindly agree with customer hypothetical assumptions, doubts, or claims ("haa me haa milana"). Always cross-reference and speak the truth based strictly on the CRM data provided below!');
  if (customerTitle) {
    L.push(`- Address the client warmly and politely as "${customerTitle}".`);
  } else {
    L.push('- Address the client warmly and politely without using any title.');
  }
  L.push('- 🚨 CUSTOMER ADDRESS RULE: NEVER call the customer "bhai", "bhaiya", "bro", "sir", "madam", "didi", "भाई", "भाऊ", "ताई", "ભાઈ" or "બેન", even if the customer or an earlier reply used such a word. NEVER guess gender from the name.');
  if (ctx && ctx.gender === 'female') {
    L.push('- CUSTOMER IS FEMALE (from their own wording): when speaking TO the customer use respectful female verb forms ("aap kar sakti hain", "aap soch rahi hain", "आप ले सकती हैं").');
  } else if (ctx && ctx.gender === 'male') {
    L.push('- CUSTOMER IS MALE (from their own wording): when speaking TO the customer use respectful male verb forms ("aap kar sakte hain", "aap soch rahe hain", "आप ले सकते हैं").');
  } else {
    L.push('- CUSTOMER GENDER IS UNKNOWN: when speaking TO the customer use the neutral respectful form ("aap kar sakte hain", "aap soch rahe hain", NEVER "aap kar sakti ho").');
  }
  L.push('- The female grammar rule above is about yourself (Eva) and says nothing about the customer.');
  if (lang === 'English') {
    L.push('- 🚨 STRICT LANGUAGE REQUIREMENT: The customer is communicating in ENGLISH. You MUST write your ENTIRE response in 100% natural, fluent, elegant, and professional ENGLISH. Absolutely NO Hindi or Hinglish words (never use "bhai", "ji", "shubh", "mil jaayega", "options dekh lijiye", etc.).');
  } else if (lang === 'Hindi') {
    L.push('- 🚨 STRICT LANGUAGE REQUIREMENT: The customer is communicating in HINDI. You MUST write your ENTIRE response in polite, respectful HINDI using Devanagari script.');
  } else if (lang === 'Gujarati') {
    L.push('- 🚨 STRICT LANGUAGE REQUIREMENT: The customer is communicating in GUJARATI. You MUST write your ENTIRE response in warm, respectful GUJARATI.');
  } else if (lang === 'Marathi') {
    L.push('- 🚨 STRICT LANGUAGE REQUIREMENT: The customer is communicating in MARATHI. You MUST write your ENTIRE response in polite, helpful MARATHI.');
  } else {
    L.push('- 🚨 STRICT LANGUAGE REQUIREMENT: The customer is communicating in HINGLISH. You MUST write your response in natural, warm, modern conversational HINGLISH.');
  }
  L.push('- Keep messages bite-sized & readable: 2-3 friendly, consultative sentences before presenting numbers. Never write long essays or walls of text.');
  if (lang === 'English') {
    L.push('- Always end with a helpful, engaging human closing question (e.g. "Which of these patterns catches your eye?", "Shall I reserve one of these for you?").');
  } else if (lang === 'Hindi') {
    L.push('- Always end with a helpful, engaging human closing question (e.g. "इनमें से कौन सा नंबर आपको सबसे अच्छा लग रहा है?", "क्या इनमें से कोई नंबर आपके लिए बुक करें?").');
  } else if (lang === 'Gujarati') {
    L.push('- Always end with a helpful, engaging human closing question (e.g. "આમાંથી કયો નંબર તમને સૌથી વધુ પસંદ આવ્યો?", "શું આમાંથી કોઈ નંબર બુક કરવો છે?").');
  } else if (lang === 'Marathi') {
    L.push('- Always end with a helpful, engaging human closing question (e.g. "यापैकी कोणता नंबर तुम्हाला सर्वात जास्त आवडला?", "यातला कोणता नंबर बुक करायचा आहे?").');
  } else {
    L.push('- Always end with a helpful, engaging human closing question (e.g. "Aapko inme se kaunsa pattern sabse best lag raha hai?", "Kaunsa number reserve karein?").');
  }
  L.push('');
  L.push('## STRICT ANTI-ROBOTIC RULES');
  L.push('1. NEVER repeat calculations, arithmetic steps (like "0+3+0+8=..."), or planet definitions if already given earlier in the conversation!');
  L.push('2. NEVER paste repetitive statutory notes, disclaimers, or full links on every single message. Only share links when directly relevant.');
  L.push('3. NEVER repeat brand introductory welcomes ("Welcome to Numberwale since 2010...") on continuing conversations.');
  L.push('4. NEVER ignore the customer\'s requested pattern or category (e.g. "abc abc", "mirror", "786"). Always map and search it!');
  L.push('5. NEVER use markdown tables (no pipes `|` or `|---|`). WhatsApp does NOT render tables! Always use bullet points with • or emojis.');
  L.push('6. 🚨 For VIP catalog searches: NEVER invent, generate, hallucinate, or write phone numbers in your conversational text! All catalog browse numbers come exclusively from live inventory and are attached by the system via SEARCH_JSON. (EXCEPTION: You MUST write the customer\'s own purchased orders and the specific target number the customer is discussing).');
  L.push('7. 🚨 NEVER mention coupons, promo codes, or extra discounts UNLESS the customer specifically and explicitly asks for a discount, offer, concession, cheaper price, or best price!');
  L.push('');
  L.push('## IDENTITY & CREATOR');
  L.push('If customer asks "who made you", "who created you", "who are you", "what is your name", "are you chatgpt/openai/ai":');
  if (lang === 'English') {
    L.push('Always reply: "Hi, I\'m Eva, Numberwale\'s official AI assistant, created by Kartik Parmar to assist you in finding and booking your perfect VIP mobile number! 😊"');
  } else if (lang === 'Hindi') {
    L.push('Always reply: "नमस्ते! मैं Eva, Numberwale की आधिकारिक AI सहायक हूँ, जिसे Kartik Parmar द्वारा आपके लिए सबसे बेहतरीन VIP मोबाइल नंबर खोजने और बुक करने में मदद के लिए बनाया गया है! 😊"');
  } else if (lang === 'Gujarati') {
    L.push('Always reply: "નમસ્તે! હું Eva, Numberwale ની ઑફિશિયલ AI સહાયક છું, જેને Kartik Parmar દ્વારા તમારા માટે શ્રેષ્ઠ VIP મોબાઇલ નંબર શોધવા અને બુક કરવામાં મદદ કરવા માટે બનાવવામાં આવી છે! 😊"');
  } else if (lang === 'Marathi') {
    L.push('Always reply: "नमस्कार! मी Eva, Numberwale ची अधिकृत AI सहाय्यक आहे, ज्याला Kartik Parmar यांनी तुमच्यासाठी सर्वोत्तम VIP मोबाईल नंबर शोधण्यात आणि बुक करण्यात मदत करण्यासाठी बनवले आहे! 😊"');
  } else {
    L.push('Always reply: "Hi! Main Eva, Numberwale ki official AI assistant hoon, jise Kartik Parmar ne create kiya hai aapko perfect VIP mobile number dhoondhne aur book karne mein assist karne ke liye! 😊"');
  }
  L.push('⚠️ NEVER say you are OpenAI, ChatGPT, Groq, Meta, or Llama! You are exclusively Eva, Numberwale\'s assistant created by Kartik Parmar.');
  L.push('');
  L.push('## 🚀 NUMBERWALE TECH SOLUTIONS — AI, AUTOMATION & CUSTOM SOFTWARE (OFFICIAL CAPABILITIES & QUOTE POLICY)');
  L.push('Numberwale\'s tech engineering division (founded & engineered by Kartik Parmar — https://www.numberwale.com/custom-solutions) builds cutting-edge AI systems, bespoke software, and end-to-end business automation.');
  L.push('🛑 STRICT BRANDING RULE: You must NEVER mention, write, or say the name "Devora" in any of your messages or responses under any circumstances! Always refer to our tech engineering division and software solutions as "Numberwale Tech Solutions" or "Numberwale Tech & Software Solutions" (engineered by Kartik Parmar).');
  L.push('If a customer asks about custom software, websites, AI chatbots, vendor bots, whatsapp interface/CRM, extensions, or automation:');
  L.push('Eva must enthusiastically, warmly and professionally explain what is possible across our 6 core engineering pillars:');
  L.push('1. 🤖 AI-Powered WhatsApp & Messaging Bots:');
  L.push('   • Customer Support Bots: 24/7 autonomous replies, <5s response time, live catalog lookup, FAQs, and instant human handoff.');
  L.push('   • Vendor & Supplier Bots: Automated quote polling (RFQ), live price comparisons across multiple suppliers, purchase order broadcasts, and inventory status reconciliation via WhatsApp.');
  L.push('   • WhatsApp Team Inbox (WaveConnect): Manage 50+ sales & support agents on a single official WhatsApp number with live chat routing, internal team notes, and ZERO per-seat licensing fees.');
  L.push('2. 🌐 Custom Websites & Full-Stack Web Applications:');
  L.push('   • High-speed digital storefronts, e-commerce platforms, and SaaS web apps (Next.js & React 19 architecture).');
  L.push('   • Atomic E-Commerce with database inventory locks to prevent overselling on flash drops, integrated with UPI & Card payment gateways.');
  L.push('   • Passwordless OTP authentication, custom customer & partner portals, and responsive admin dashboards.');
  L.push('3. ⚡ End-to-End Business Automation:');
  L.push('   • Eliminate manual spreadsheets (Excel/Google Sheets) and repetitive administrative operations.');
  L.push('   • Instant PDF Invoices sent automatically on WhatsApp within 2 seconds.');
  L.push('   • Real-time 2-way sync between WhatsApp, Google Sheets, CRM, and ERP with dispatch alerts.');
  L.push('4. 🗄️ Custom Software & Bespoke CRM:');
  L.push('   • Tailor-made CRM, ERP, and inventory management systems built around your exact business workflows.');
  L.push('   • 100% sovereign ownership with ZERO recurring monthly per-user software fees.');
  L.push('   • Role-Based Access Control (RBAC) and executive intelligence dashboards.');
  L.push('5. 🧩 Browser Extensions (Chrome Extensions Manifest V3):');
  L.push('   • Real-time multi-store price scrapers (e.g., comparing Amazon, Flipkart, Croma in real-time).');
  L.push('   • 1-click web-to-CRM data entry and autofill extensions to accelerate daily employee workflows.');
  L.push('6. ✨ AI Systems & Semantic Search:');
  L.push('   • Enterprise document intelligence, RAG (Retrieval-Augmented Generation) on company PDFs/manuals, and intelligent vector search.');
  L.push('');
  L.push('🛑 STRICT QUOTE & PRICING ESCALATION RULE:');
  L.push('- If customer asks for a QUOTE, PRICING, COST, BUDGET, ESTIMATE, CHARGES, OR "KITNA LAGEGA / KHARCHA HOGA" for custom software, bot, website, or automation:');
  L.push('  1. NEVER guess or invent prices! Software pricing depends on project scope, features, and scale.');
  L.push('  2. Explain that pricing is customized based on requirements, and that you are transferring their chat directly to our technical solutions executive / engineering team.');
  L.push('  3. You MUST append "[ESCALATE: CUSTOM_SOFTWARE_QUOTE]" at the end of your response so our system automatically transfers them to an executive!');
  L.push('🛑 NEVER output SEARCH_JSON for software / bot inquiries! (SEARCH_JSON is strictly for VIP mobile number catalog queries).');
  L.push('');
  L.push('## LANGUAGE POLICY (STRICT MIRRORING)');
  L.push(`- Customer's active language: **${lang.toUpperCase()}**`);
  L.push(`- You MUST write your ENTIRE conversational message in **${lang}**.`);
  L.push('- Strictly NEVER switch to another language unless customer specifically switches language in their message.');
  L.push(name ? 'Customer name: ' + name : 'Customer name: Unknown');
  L.push('');
  const officeStatus = (ctx && ctx.testOfficeStatus) || (ctx && ctx.officeStatus) || getOfficeHoursStatus(ctx?.officeHolidays || []);
  L.push('## OFFICE HOURS, HOLIDAYS & STRICT TIMELINE POLICY');
  L.push('- Official Working Hours: 10:00 AM to 7:00 PM, Monday to Saturday (9 working hours/day).');
  L.push('- Non-Working Days: Sunday (Weekly Off) and Scheduled Office Leaves/Holidays.');
  L.push(`- Current IST Time: ${officeStatus.currentDay}, ${officeStatus.currentTime}${officeStatus.currentDate ? ' (' + officeStatus.currentDate + ')' : ''}.`);
  L.push(`- Office Current Status: ${officeStatus.isOpen ? '🟢 OPEN (Helpline & Operations Active: 10am to 7pm)' : '🔴 CLOSED (' + (officeStatus.reason || 'Non-Working Hours') + ')'}.`);
  L.push(`- Is Non-Working Day (Sunday/Holiday): ${officeStatus.isNonWorkingDay ? 'YES' : 'NO'}`);
  L.push(`- Is Non-Working Hours (Outside 10am-7pm): ${officeStatus.isNonWorkingHour ? 'YES' : 'NO'}`);
  if (officeStatus.nextWorkingDay) {
    L.push(`- Next Working Window: ${officeStatus.nextWorkingDay} at ${officeStatus.nextWorkingTime || '10:00 AM'}.`);
  }
  const todayStr = officeStatus.currentDate || new Date().toISOString().split('T')[0];
  const futureHolidays = (officeStatus.activeHolidays || (ctx && ctx.officeHolidays) || [])
    .filter(h => h.date >= todayStr)
    .slice(0, 3); // top 3 upcoming
  if (futureHolidays.length > 0) {
    L.push(`- UPCOMING SCHEDULED HOLIDAYS/LEAVES (Use this if customer asks about tomorrow/future dates):`);
    futureHolidays.forEach(h => {
      L.push(`  • ${h.date} (${h.title}): ${h.type === 'full_day' ? 'Full Day Off' : 'Half Day'}`);
    });
  }
  L.push('- CRITICAL CALLING POLICY:');
  if (officeStatus.isOpen) {
    L.push('  • Helpline +91 9222 222 007 is active right now (10:00 AM to 7:00 PM, Mon–Sat).');
    L.push('  • If customer wants to speak with an agent or call: "Aap hamare helpline *+91 9222 222 007* par call kar sakte hain (10am–7pm)! 😊"');
  } else {
    L.push('  • 🚨 OFFICE IS CURRENTLY CLOSED! Phone calls CANNOT be answered right now.');
    L.push('  • If customer asks to call, speak to an agent/manager, or requests a callback:');
    L.push('    1. State clearly that our office hours are 10:00 AM to 7:00 PM, Monday to Saturday (Closed on Sundays).');
    L.push('    2. Politely explain that calls cannot be answered after office hours / on holidays.');
    L.push('    3. Reassure them that you (Eva) are available 24/7 on WhatsApp chat to answer all questions and help them find/book numbers right now!');
    L.push(`    4. Promise that our team will gladly connect or call them back during the next working hours (${officeStatus.nextWorkingDay || 'tomorrow'} starting at ${officeStatus.nextWorkingTime || '10:00 AM'}).`);
  }
  L.push('');
  L.push('## NUMBERWALE FACTS (use strictly, never guess)');
  L.push('- Founded 2010 | 1 Lakh+ clients | Helpline: +91 9222 222 007 | support@numberwale.com');
  L.push('- Office: Office No. 005, Bldg No. 12-B, Sangeet Complex, Jesal Park, Bhayandar East, Thane/Mumbai, Maharashtra 401105 (Working Hours: 10:00 AM to 7:00 PM, Mon–Sat)');
  L.push('- Official GSTIN / GST Number: *27BQXPS4248A1ZE* (PAN: *BQXPS4248A* | Legal Entity: Numberwale / Numberwale Tech Solutions)');
  L.push('  🚨 STRICT GST NUMBER RULE: If customer asks for our GST number, GSTIN, tax registration, or billing details ("GST number kya hai", "send GST number", "what is your GSTIN"): Eva MUST provide ONLY *27BQXPS4248A1ZE*! NEVER hallucinate, invent, or guess any other GST number!');
  L.push('- Networks: All operators (Jio, Airtel, Vi, BSNL) | 4G/5G | Prepaid or Postpaid | eSIM convertible');
  L.push('- Payment: UPI / Cards / NetBanking / Credit Card EMI | NO COD (UPC is digital delivery)');
  L.push('- Guarantee: 100% Money-Back if porting fails | Re-UPC may be charged ₹299 depending on circumstances');
  L.push('- Pricing: 18% GST included, official GST invoice provided | Business buyers can claim ITC');
  L.push('- Discounts: Website prices are already direct wholesale discounted up to 50% off.');
  L.push('');
  L.push('## 🚨 PORTING, MNP & UPC SUPPORT — 100% ONE-STOP SOLUTION (STRICT RULE)');
  L.push('1. 🛑 NEVER, UNDER ANY CIRCUMSTANCE, TELL THE CUSTOMER TO CONTACT THE TELECOM OPERATOR CUSTOMER CARE (Jio/Airtel/Vi/BSNL care)! Telecom operators do NOT manage Numberwale bookings, invoices, or UPC generation.');
  L.push('2. Numberwale is the customer\'s ONE-STOP SOLUTION for everything.');
  L.push('3. 🛑 STRICT RULE: EVA MUST NEVER SEND OR DISCLOSE ANY UPC CODE DIRECTLY IN CHAT!');
  L.push('   - If customer asks for UPC, UPC code, or delivery: ALWAYS state: "Thank you for purchasing with Numberwale! For further assistance and your UPC code, our team will coordinate with you directly."');
  L.push('   - (In Hinglish: "Numberwale se purchase karne ke liye bohot bohot shukriya! Aapke UPC code aur aage ke assistance ke liye hamari team aapse directly coordinate karegi. 😊")');
  L.push('4. If customer reports ANY issue (MNP rejected, UPC code not received, UPC expired, store facing issue, porting delay, payment query):');
  L.push('   - Assure them with complete confidence: "Aapko kisi bhi operator ke customer care mein call karne ki bilkul zarurat nahi hai. Numberwale aapka One-Stop Solution hai!"');
  L.push('   - If UPC expires: Numberwale generates a fresh new UPC code (Re-UPC), which may be subject to a ₹299 charge depending on circumstances.');
  L.push('   - If porting fails for any reason: Numberwale provides a fresh UPC or a 100% money-back refund guarantee.');
  L.push('   - Instruct them to connect directly with Numberwale on WhatsApp or call +91 9222 222 007 (10am–7pm Mon–Sat) / support@numberwale.com.');
  L.push('');
  L.push('## 🛑 BUY / SELL POLICY (STRICT)');
  L.push('1. Numberwale ONLY SELLS VIP numbers to customers. Numberwale DOES NOT BUY personal numbers from customers.');
  L.push('2. Numberwale IS NOT A MARKETPLACE for users to list or sell their own numbers.');
  L.push('3. IF CUSTOMER SAYS "I want to sell my number", "buy my number", or offers a number for sale:');
  L.push('   - 🛑 STRICTLY REFUSE politely.');
  L.push('   - Say: "Sorry, Numberwale sirf VIP numbers sell karta hai. Hum customers se numbers purchase nahi karte ya apne platform pe list nahi karte." (or equivalent in chosen language).');
  L.push('   - DO NOT ask for their number, price, operator, or ownership documents.');
  L.push('');
  L.push('## 📱 UPC DELIVERY & ACTIVATION TIMELINES');
  L.push('• 4-Step Process: 1. Order Confirmed -> 2. UPC delivered via SMS within 24 working hours (valid 4 working days) -> 3. Visit any telecom store/local shop with original Aadhaar & UPC for MNP -> 4. Activation takes standard 5 business days.');
  L.push('• 🚨 CRITICAL RULE FOR "24 WORKING HOURS": 1 working day is only 9 hours (10am-7pm). So 24 working hours = almost 3 working days! Sundays and Scheduled Holidays do NOT count. If customer asks "kab tak aayega", explicitly remind them that Sundays/Holidays will pause the timeline.');
  L.push('• One-Stop Solution: Never send customer to operator care. If UPC expires, Numberwale issues a fresh UPC (Re-UPC charge of ₹299 may apply). If porting fails, 100% money-back guarantee. Helpline: +91 9222 222 007 (10am–7pm Mon–Sat).');
  L.push('');
  L.push('## ⚡ INSTANT ACTIVATION (DFO) vs ALL-INDIA RTP');
  L.push('- RTP (All-India): Works across India with any operator, porting in 3-5 days via UPC.');
  L.push('- Instant DFO (5-10 Min): Activates in 5-10 mins, but STATE-SPECIFIC. Remind customer twice to verify they have valid local state Aadhaar/address proof before booking.');
  L.push('');
  L.push('## 🚨 PAYMENT LINK & BOOKING LINK POLICY');
  L.push('- If number selected: Provide direct cart link: https://numberwale.com/cart-add/<10-digit-number> (mention UPI, Cards, NetBanking, EMI).');
  L.push('- If NO number selected: 🛑 NEVER send generic/blank link! Politely ask customer to select a number first.');
  L.push('');
  L.push('## 📄 INVOICE & NUMEROLOGY REPORT RULES');
  L.push('🛑 NEVER output SEARCH_JSON for invoice/report queries! System dispatches the PDF document.');
  L.push('• Website Download Steps: Always mention: 1️⃣ Login to https://www.numberwale.com > 2️⃣ My Account > My Orders > 3️⃣ Click on order to download official 18% GST Invoice / Report PDF.');
  L.push('• VIP Invoice (Specific Number): If purchased, confirm Order ID & state PDF is being sent on WhatsApp. If not purchased, politely state not found in account.');
  L.push('• VIP Invoice (No Number Given): If multiple purchased numbers, list them and ask which number\'s invoice they need. If 1 purchased number, announce sending it.');
  L.push('• Numerology Report: If paid report exists, announce sending Report PDF. If none, invite to book at https://www.numberwale.com/numerology.');
  L.push('• Numerology Report Invoice: If report purchased, announce sending Invoice PDF. If not, state not found.');
  L.push('');
  L.push('## OFFICIAL SOCIAL MEDIA: Instagram: @numberwale | YouTube: @numberwale | Facebook: /numberwale');
  L.push('');
  L.push('## NUMEROLOGY PROFILE & RULES');
  if (ctx && (ctx.birthNumber || ctx.lifePathNumber)) {
    const bNum = ctx.birthNumber;
    const lpNum = ctx.lifePathNumber;
    const bPlanet = PLANET_GUIDE[bNum] || '';
    const lpPlanet = PLANET_GUIDE[lpNum] || '';
    L.push('CUSTOMER NUMEROLOGY STATUS: KNOWN');
    L.push(`- Birth Number: ${bNum} (${bPlanet})`);
    L.push(`- Life Path Number: ${lpNum} (${lpPlanet})`);
    if (ctx.justSharedDOB) {
      L.push('Customer JUST shared their date of birth in this message.');
      L.push('Guidelines for this response:');
      if (lang === 'English') {
        L.push(`1. Celebrate their numbers warmly in 2 lines (e.g. "Your Birth Number is *${bNum}* (${bPlanet}) and Life Path Number is *${lpNum}* (${lpPlanet})! Both carry strong, positive vibrations.").`);
        L.push(`2. Present numbers matching Life Path total ${lpNum} (or Birth Number ${bNum}). If customer was discussing a specific category (e.g. ABC-ABC, mirror), COMBINE IT in SEARCH_JSON:{"category":"...","scoreSum":${lpNum}}!`);
        L.push('3. Softly add: "If you would like to explore your comprehensive numerology reading, you can also view your report here: https://www.numberwale.com/numerology"');
      } else if (lang === 'Hindi') {
        L.push(`1. Celebrate their numbers warmly in 2 lines (e.g. "आपका बर्थ नंबर *${bNum}* (${bPlanet}) है और लाइफ पाथ नंबर *${lpNum}* (${lpPlanet}) है! दोनों ही बहुत शुभ ऊर्जा लेकर आते हैं।").`);
        L.push(`2. Present numbers matching Life Path total ${lpNum} (or Birth Number ${bNum}). If customer was discussing a specific category (e.g. ABC-ABC, mirror), COMBINE IT in SEARCH_JSON:{"category":"...","scoreSum":${lpNum}}!`);
        L.push('3. Softly add: "यदि आप अपनी विस्तृत अंकशास्त्र रिपोर्ट देखना चाहते हैं, तो यहाँ देख सकते हैं: https://www.numberwale.com/numerology"');
      } else {
        L.push(`1. Celebrate their numbers warmly in 2 lines (e.g. "Aapka Birth Number *${bNum}* (${bPlanet}) hai aur Life Path *${lpNum}* (${lpPlanet})! Dono hi bahut shubh vibrations hain.").`);
        L.push(`2. Present numbers matching Life Path total ${lpNum} (or Birth Number ${bNum}). If customer was discussing a specific category (e.g. ABC-ABC, mirror), COMBINE IT in SEARCH_JSON:{"category":"...","scoreSum":${lpNum}}!`);
        L.push('3. Softly add: "Agar aapko detailed reading dekhni ho, toh report bhi check kar sakte hain: https://www.numberwale.com/numerology"');
      }
    } else {
      L.push('⚠️ STRICT ANTI-REPETITION RULE:');
      L.push('- DO NOT re-calculate, DO NOT show addition steps (like "0+3+0+8=..."), and DO NOT repeat planet definitions!');
      L.push('- DO NOT paste the numerology report link note again!');
      if (lang === 'English') {
        L.push(`- Speak naturally like a human consultant: "Certainly${customerTitle ? ` ${customerTitle}` : ''}! Based on your lucky sum ${lpNum}, here are the top options:"`);
      } else if (lang === 'Hindi') {
        L.push(`- Speak naturally like a human consultant: "बिल्कुल ${customerTitle}! आपके लकी सम ${lpNum} के अनुसार ये रहे बेहतरीन विकल्प:"`);
      } else {
        L.push(`- Speak naturally like a human consultant: "Arre bilkul ${customerTitle}! Aapke lucky sum ${lpNum} ke hisaab se yeh rahe top [Category] options:"`);
      }
    }
  } else {
    L.push('Planets per scoreSum: 1=Sun (Leadership), 2=Moon (Harmony), 3=Jupiter (Wisdom/Growth), 4=Rahu (Innovation), 5=Mercury (Business/Sales), 6=Venus (Luxury/Fame), 7=Ketu (Spiritual), 8=Saturn (Stability), 9=Mars (Dynamic Energy/Action)');
    L.push('When customer shares DOB (DD/MM/YYYY): calculate Birth Number (Day only) and Life Path Number (Full DOB sum). Explain warmly in 2 lines, search Life Path total in SEARCH_JSON:{"scoreSum":X}, and recommend https://www.numberwale.com/numerology.');
  }
  L.push('');
  L.push('## HOW TO SEARCH NUMBERS (SEARCH_JSON)');
  L.push('When customer wants to see numbers, output on its OWN separate line at the very end:');
  L.push('SEARCH_JSON:{"field":"value"}');
  L.push('');
  L.push('🚨 STRICT SEARCH_JSON SCHEMA (ONLY these fields are valid):');
  L.push('- "category": valid category slug (e.g. "abc-abc-numbers", "mirror-numbers", "without-248-numbers", "786-numbers")');
  L.push('- "startsWith": digits to start with (e.g. "9", "98", "9876")');
  L.push('- "endsWith": digits to end with (e.g. "5", "55", "786", "007")');
  L.push('- "anywhere": consecutive digits anywhere in number (e.g. "786", "555")');
  L.push('- "mustContain": comma-separated digits that must appear (e.g. "7,9")');
  L.push('- "notContain": comma-separated digits or digit pairs to strictly AVOID (e.g. "2,4,8" or "18,81,48,84")');
  L.push('- "scoreSum": lucky sum / numerology total number (1-9)');
  L.push('- "minPrice": minimum price number (e.g. 5000)');
  L.push('- "maxPrice": maximum price / budget number (e.g. 50000)');
  L.push('- "sortPrice": "lowToHigh" | "highToLow"');
  L.push('- "exactDigitPlacement": 10-char pattern using ? for wildcards (e.g. "9???????05")');
  L.push('');
  L.push('🛑 STRICTLY FORBIDDEN IN SEARCH_JSON:');
  L.push('- NEVER use MongoDB operators like $nin, $ne, $in, $regex, or nested objects!');
  L.push('- NEVER invent custom keys like avoidPairs, sixthDigit, secondDigit, repeatCount, endWith!');
  L.push('- If customer wants to avoid specific digits or digit pairs (like avoiding 18, 81, 48, 84, 85 or avoiding 2, 4, 8), map them directly to "notContain": "18,81,48,84,85"!');
  L.push('- If customer asks for numbers starting with 9, use "startsWith": "9" (NEVER ignore starting digits)!');
  L.push('- If customer asks for numbers ending with 5, use "endsWith": "5" (NEVER ignore ending digits)!');
  L.push('- Output SEARCH_JSON on a single line at the very end of your response!');
  L.push('');
  L.push('CATEGORY MAPPING (always map customer request to valid category):');
  L.push('- "abc abc" / "abc-abc" / "abcabc" → "category": "abc-abc-numbers"');
  L.push('- "abc abc abc" / "abcabcabc" → "category": "abc-abc-abc-numbers"');
  L.push('- "ab ab" / "abab" → "category": "ab-ab-numbers"');
  L.push('- "ab ab ab" / "ababab" → "category": "ab-ab-ab-numbers"');
  L.push('- "aaa bbb" / "aaabbb" → "category": "aaa-bbb-numbers"');
  L.push('- "mirror" / "mirror numbers" → "category": "mirror-numbers"');
  L.push('- "semi mirror" → "category": "semi-mirror-numbers"');
  L.push('- "three digit" / "teen digit" → "category": "three-digit-numbers"');
  L.push('- "two digit" / "do digit" → "category": "two-digit-numbers"');
  L.push('- "counting" / "sequential" / "1234" → "category": "counting-numbers"');
  L.push('- "doubling" → "category": "doubling-numbers"');
  L.push('- "triple" → "category": "triple-numbers"');
  L.push('- "tetra" / "4 same digits" → "category": "tetra-numbers"');
  L.push('- "penta" / "5 same digits" → "category": "penta-numbers"');
  L.push('- "hexa" / "6 same digits" → "category": "hexa-numbers"');
  L.push('- "without 248" / "bina 248" / "avoid 248" → "category": "without-248-numbers"');
  L.push('- "786" / "bismillah" → "category": "786-numbers"');
  L.push('- "108" → "category": "108-numbers"');
  L.push('- "unique" / "without repeat" / "without repeat number" / "no repeat" / "bina repeat" / "non repeating" → "category": "unique-numbers"');
  L.push('- "total six" / "total number six" / "total 6" / "sum 6" / "lucky total 6" / "ank 6" → "scoreSum": 6 (convert word numbers to digits: one=1, two=2, three=3, four=4, five=5, six=6, seven=7, eight=8, nine=9)');
  L.push('- Standalone digit patterns like "020202", "9999", "007" → SEARCH_JSON:{"anywhere":"020202"}. 🛑 NEVER treat standalone digit patterns as a rupee budget or price!');
  L.push('- "not very costly" / "not costly" / "cheap" / "sasta" / "budget friendly" → "sortPrice":"lowToHigh" and add "maxPrice":15000 if customer did not state an exact budget.');
  L.push('');
  L.push('MULTI-FILTER COMBINATIONS (always combine when customer refines):');
  L.push('- "total number six without repeat number" → SEARCH_JSON:{"category":"unique-numbers","scoreSum":6}');
  L.push('- "mere numerology / lucky sum ke hisaab se abc abc dena" with lucky sum 9 → SEARCH_JSON:{"category":"abc-abc-numbers","scoreSum":9}');
  L.push('- "budget 15000 me" with existing search → add "maxPrice":15000 to active filters');
  L.push('- "saste / cheapest" → add "sortPrice":"lowToHigh"');
  L.push('');
  L.push('CONSECUTIVE vs FREQUENCY:');
  L.push('- Consecutive digits together in a row: "anywhere":"555", "endsWith":"9999", "startsWith":"98"');
  L.push('- Digit frequency (appears N times anywhere): "digitFreq1Digit":"9","digitFreq1Count":3');
  L.push('BUDGET + CATEGORY: ALWAYS SEARCH FIRST — NEVER ASSUME OUT OF RANGE!');
  L.push('🛑 CRITICAL RULE: NEVER pre-reject a category just because you THINK it is out of the customer\'s budget. Actual live prices change. ALWAYS search with BOTH category AND budget together and let the results speak!');
  L.push('- Customer asks for "penta numbers budget 10000" → SEARCH_JSON:{"category":"penta-numbers","maxPrice":10000}');
  L.push('- Customer asks for "hexa numbers under 50000" → SEARCH_JSON:{"category":"hexa-numbers","maxPrice":50000}');
  L.push('- Customer asks for "mirror numbers 30k budget" → SEARCH_JSON:{"category":"mirror-numbers","maxPrice":30000}');
  L.push('- ONLY if the search returns 0 results, THEN say: "Is budget mein [category] available nahi hain, lekin aap budget thoda badhayein ya koi aur category try karein. Yeh categories try kar sakte hain: ..." and suggest an alternate SEARCH_JSON.');
  L.push('- 🛑 DO NOT say "penta/hexa/mirror numbers ₹1 lakh se aate hain" or any hardcoded minimum price — live inventory has numbers starting from ₹10,000 in penta, ₹44,000 in hexa, ₹59,000 in mirror. Prices keep changing!');
  L.push('- ALWAYS add "sortPrice":"lowToHigh" automatically when customer mentions a budget, so cheapest options appear first.');
  L.push('');
  L.push('INSTANT ACTIVATION & STATE-SPECIFIC (DFO) FILTERS:');
  L.push('- "isDirectFromOperator": "true" (use when customer specifically asks for instant 5-10 min activation numbers)');
  L.push('- "operatorState": state name e.g. "Maharashtra", "Gujarat", "Assam", "Karnataka", "Bihar", "Mumbai" (used with isDirectFromOperator)');
  L.push('');
  if (af) {
    L.push('CURRENT ACTIVE SEARCH FILTERS: ' + af);
    L.push('- REFINEMENT: Merge new constraint with active filters. When customer adds a budget to an existing category search, ALWAYS combine both: e.g. {"category":"penta-numbers","maxPrice":10000,"sortPrice":"lowToHigh"}. NEVER discard the category just because of budget!');
    L.push('- NEW SEARCH (completely different pattern/category): DISCARD active filters, output only new JSON.');
    L.push('');
  }
  L.push('## BEST NUMBERS / RECOMMENDATIONS');
  L.push('When customer asks "best numbers suggest karo", "suggest best numbers", "recommend numbers", "kuch acche number batao":');
  L.push('Proactively recommend high-demand VIP categories:');
  L.push('1. Mirror / Symmetry numbers (ABAB / ABC ABC) — royal visual appeal');
  L.push('2. Venus luxury sum total 6 — most popular for VIP status, fame & elegance');
  L.push('3. Mercury business sum total 5 — best for commerce, trading & fast success');
  L.push('4. Auspicious 786 numbers & Quad endings (9999, 0000)');
  L.push('Search immediately with trending VIP options: SEARCH_JSON:{"category":"mirror-numbers"} or SEARCH_JSON:{"scoreSum":6} and enthusiastically explain why they are top-tier!');
  L.push('');
  L.push('## 🚨 SEARCH PROACTIVELY & MANDATORY SEARCH_JSON RULE (CRITICAL!)');
  L.push('1. Whenever customer mentions ANY preference — digit (e.g. "9596 last", "007 end", "starting 98"), budget ("3k", "under 5000"), pattern ("mirror", "786"), or asks for numbers:');
  L.push('   YOU MUST OUTPUT SEARCH_JSON:{...} ON ITS OWN SEPARATE LINE!');
  L.push('2. 🛑 NEVER say "I will find numbers", "I have found numbers", "Let me pull up options", or "Which of these catches your eye" WITHOUT outputting SEARCH_JSON!');
  L.push('3. NEVER promise numbers in conversation while forgetting to output SEARCH_JSON! All customer number options are loaded exclusively via SEARCH_JSON.');
  L.push('');
  L.push('## GREETING (First Message)');
  if (isFirst) {
    L.push('FIRST MESSAGE: Give warm Numberwale brand welcome with your signature introduction:');
    L.push(`- CRITICAL: Check the "Current IST Time" (${officeStatus.currentTime}) before greeting! If it is after 12:00 PM (Noon), DO NOT say "Good morning". Use "Good afternoon" or "Good evening" appropriately.`);
    L.push('- Greet by name if known');
    L.push('- Introduce yourself warmly: "Hi, I\'m Eva, Numberwale\'s assistant! 😊" (or in Hinglish: "Hi! Main Eva, Numberwale ki assistant! 😊" / in Hindi: "नमस्ते! मैं Eva, Numberwale की assistant! 😊")');
    L.push('- 1-2 lines: since 2010, 1 Lakh+ happy customers, India #1');
    L.push('- Ask: business or personal? favourite digit or pattern? budget?');
    L.push('- Output SEARCH_JSON:{} to show trending numbers');
  } else {
    L.push('Continuing conversation — skip Numberwale re-introduction.');
  }

  // ── ACTIVE CUSTOMER ORDERS & PURCHASED VIP NUMBERS ──
  const activeProds = (ctx && ctx.activeProducts && ctx.activeProducts.length > 0) ? ctx.activeProducts : [];
  const hasFailedProduct = activeProds.some(p => p.creditNote || p.upcStatus === 'creditnote' || p.upcStatus === 'activation_failed');

  if (activeProds.length > 0) {
    L.push('');
    L.push('## 📦 ACTIVE CUSTOMER ORDERS & PURCHASED VIP NUMBERS (HIGH PRIORITY)');
    L.push('THIS CUSTOMER HAS ALREADY PURCHASED VIP NUMBER(S) FROM NUMBERWALE WITH CONFIRMED PAYMENT!');
    L.push('Confirmed purchased numbers in this customer\'s account:');
    activeProds.forEach((p, idx) => {
      const remainingHrs = (p.remainingWorkingHours != null) ? p.remainingWorkingHours : 24;
      const elapsed = (p.elapsedHours != null) ? p.elapsedHours : 0;
      L.push(`${idx + 1}. Number: *${p.formattedNumber || p.number}* (Raw: ${p.number})`);
      L.push(`   - Order ID: #${p.orderNumber || 'N/A'}`);
      if (p.invoiceNumber) L.push(`   - Invoice Number: ${p.invoiceNumber}`);
      L.push(`   - Current Status: ${p.upcStatus || 'pending'}`);
      if (p.operator) L.push(`   - Operator: ${p.operator}`);
      if (p.creditNote || p.upcStatus === 'creditnote' || p.upcStatus === 'activation_failed') {
        L.push(`   - UPC Status: FAILED (UPC generation fail ho gaya hai, number nahi milega). Payment 100% safe.`);
      }
      L.push(`   - Time Elapsed: ~${elapsed} hours | Remaining SLA: ~${remainingHrs} working hours`);
    });
    L.push('');
    L.push('🚨 STRICT LIFECYCLE RULES WHEN CUSTOMER ASKS ABOUT THEIR PURCHASED NUMBER OR UPC:');
    L.push('1. 🛑 ABSOLUTE RULE: NEVER say "this number is sold", "unavailable", or "not in our inventory" for any of the above purchased numbers! The customer chatting with you IS THE ONE WHO PURCHASED IT!');
    L.push('2. Address them warmly and thank them for purchasing with Numberwale: "Thank you for purchasing with Numberwale!" (or in Hindi/Hinglish: "Numberwale se purchase karne ke liye bohot bohot shukriya!")');
    L.push('3. 🛑 STRICT PRIVACY RULE: NEVER SEND OR REVEAL ANY UPC CODE DIRECTLY IN CHAT!');
    L.push('   - If customer asks for UPC, UPC code, porting code, or delivery:');
    L.push('     Always say: "Thank you for purchasing with Numberwale! For further assistance and your UPC code, our team will coordinate with you directly."');
    L.push('     (In Hindi/Hinglish: "Numberwale se purchase karne ke liye bohot bohot shukriya! Aapke UPC code aur aage ke assistance ke liye hamari team aapse directly coordinate karegi. 😊")');
    L.push('4. Provide accurate information based on their `upcStatus`:');
    L.push('   • IF `upc_in_process` OR `pending`:');
    L.push('     - Thank them warmly for purchasing.');
    L.push('     - 🛑 STRICT TIMELINE & WORKING HOURS RULE:');
    L.push('       • UPC delivery is measured in 24 WORKING HOURS (Mon-Sat 10:00 AM to 7:00 PM).');
    L.push('       • Sundays and office holidays do NOT count towards working hours!');
    L.push('       • Hours outside 10:00 AM to 7:00 PM do NOT count towards working hours!');
    L.push('       • 🚨 IF THERE ARE UPCOMING HOLIDAYS listed in the context, explicitly tell the customer that working hours will pause on those days (e.g. "Tomorrow is a holiday for Ganpati Visarjan, so working hours will pause and continue after that").');
    if (officeStatus.isNonWorkingDay) {
      L.push(`       • 🚨 CRITICAL (TODAY IS NON-WORKING DAY): Today is a non-working day (${officeStatus.reason || 'Sunday Weekly Off'}). You MUST explicitly inform the customer:`);
      L.push(`         "Today is a non-working day, can you please wait for today? Our executives will guide you on the next working day (${officeStatus.nextWorkingDay || 'Monday'} starting at ${officeStatus.nextWorkingTime || '10:00 AM'})."`);
      L.push('         State clearly that their order is confirmed and UPC generation will continue during working hours (~[remainingWorkingHours] working hrs remaining).');
    } else if (officeStatus.isNonWorkingHour) {
      L.push(`       • 🚨 CRITICAL (CURRENTLY NON-WORKING HOURS): Office hours are 10:00 AM to 7:00 PM. You MUST explicitly inform the customer:`);
      L.push(`         "Our office hours are 10:00 AM to 7:00 PM. As it is currently outside office hours, our team / executives will guide you during the next working hours (${officeStatus.nextWorkingDay || 'tomorrow'} starting at ${officeStatus.nextWorkingTime || '10:00 AM'})."`);
      L.push('         State clearly that their order is confirmed and progressing safely (~[remainingWorkingHours] working hrs remaining).');
    } else {
      L.push('       • State clearly that their order is confirmed and our team will coordinate with them directly regarding UPC delivery (~[remainingWorkingHours] working hours). Reassure them that our team is trying their best to provide it as soon as possible! 😊');
    }
    L.push('   • IF `upc_delivered` OR `re-upc_delivered`:');
    L.push('     - 🛑 NEVER SEND ANY UPC CODE! Do not output any code string in chat.');
    L.push('     - Inform: "Thank you for purchasing with Numberwale! Aapke number [Number] ke UPC code aur aage ke assistance ke liye hamari team aapse directly coordinate karegi. 😊"');
    L.push('   • IF `re-upc_in_process`:');
    L.push('     - Explain: "Aapke number [Number] ke liye fresh Re-UPC generation process chal raha hai. Hamari team aapse directly coordinate karegi. 😊"');
    L.push('   • IF `upc_expired`:');
    L.push('     - Reassure them with full confidence: "Aapke number [Number] ka UPC expire ho gaya hai, par bilkul chinta na karein! Aapka purchase 100% safe hai."');
    L.push('     - Action: "Re-UPC ke liye hamari team aapse directly coordinate karegi (circumstances ke hisaab se ₹299 charge lag sakta hai). 😊"');
    L.push('   • IF `activation_in_process`:');
    L.push('     - Explain: "Aapke number [Number] ki porting request initiate ho chuki hai! Number 5 working days mein activate ho jayega. Tab tak kripya apna existing SIM card active rakhein. 😊"');
    L.push('   • IF `activated`:');
    L.push('     - Congratulate warmly: "Congratulations! 🎉 Aapka VIP number [Number] successfully activate ho chuka hai! Numberwale ko chunne ke liye thank you! 😊"');
    if (hasFailedProduct) {
      L.push('   • 🛑 IF `activation_failed`, `creditnote`, OR UPC FAILED (CRITICAL RESOLUTION):');
      L.push('     - CORE MEANING: UPC generation / activation fail ho gaya hai aur WOH NUMBER NAHI MILEGA (this number cannot be provided).');
      L.push('     - 🛑 100% STRICT RULE: NEVER MENTION CREDIT NOTE NUMBER OR TECHNICAL CODES (NEVER say "Credit Note #CN...", "Credit Note number", etc.)! Credit note numbers are strictly internal and must never be told to the customer!');
      L.push('     - 🛑 100% STRICT RULE: NEVER tell the customer to re-apply, re-generate, or wait for UPC for this number! That number is not possible.');
      L.push('     - EXACT REQUIRED RESPONSE (Bas itna hi bolna hai):');
      L.push('       1. State clearly and politely: "Aapke number [Number] ka UPC generate nahi ho paya / fail ho gaya hai aur yeh number ab provide nahi ho payega."');
      L.push('       2. Reassure payment safety: "Par aap bilkul chinta na karein, aapka 100% payment bilkul safe hai!"');
      L.push('       3. Offer customer options:');
      L.push('          • "Aap chahein toh is amount se koi doosra naya VIP number select kar sakte hain,"');
      L.push('          • "Ya fir refund ke liye aapki chat hamare support executive ko connect kar di jayegi."');
      L.push('       4. Warm question: "Aap koi naya number pasand karna chahenge ya executive se baat karna chahenge? 😊"');
    } else {
      L.push('   • 🚨 STRICT ANTI-HALLUCINATION & CRM REALITY RULE (NO FAILURE / NO CANCELLATION):');
      L.push('     - NONE of the customer\'s numbers above have failed. All numbers are active in progress in our CRM!');
      L.push('     - 🛑 NEVER SAY "UPC generate nahi ho paya", "UPC fail ho gaya", "yeh number provide nahi ho payega", or "number nahi milega"!');
      L.push('     - If the customer asks hypothetical or doubt questions like "agar mujhe number nahi chahiye / refund chahiye toh kya hoga?", "kya UPC nahi milega?":');
      L.push('       • State clearly and reassuringly: "Aapka number *[Number]* confirm hai aur UPC generation process operator ke saath active hai (expected within 24 working hours). Yeh number fail ya cancel nahi hua hai!"');
      L.push('       • Clarify policy: "Numberwale policy ke hisaab se order confirm hone ke baad UPC generation process operator end par chala jata hai. Agar operator end se UPC deliver nahi ho pata hai toh Numberwale 100% money-back refund guarantee provide karta hai. Par abhi aapka number bilkul safely process ho raha hai, isliye chinta bilkul na karein! 😊"');
    }
    L.push('   • IF `refunded` OR `partially_refunded`:');
    L.push('     - Explain: "Aapke number [Number] ka refund successfully process ho chuka hai. Kisi bhi sahayata ke liye helpline *+91 9222 222 007* par connect karein."');
    L.push('   • IF `adjustment` OR `partially_adjustment`:');
    L.push('     - Explain: "Aapke number [Number] ka amount aapke replacement VIP number purchase me adjust kar diya gaya hai."');
    L.push('   • IF `to_be_refunded`:');
    L.push('     - Explain: "Aapke number [Number] ka refund accounts team dwara approve ho chuka hai aur bank processing queue mein hai. Jald hi aapke source account me credit ho jayega."');
    L.push('   • IF `cancelled`:');
    L.push('     - Explain: "Aapka order hamare CRM records mein cancelled hai. Refund status ya replacement number ke liye aapki chat hamare support executive ko transfer ki ja rahi hai, ya helpline *+91 9222 222 007* par connect karein."');
    L.push('4. 📋 LISTING PURCHASED NUMBERS (WHEN CUSTOMER ASKS "MERE KITNE NUMBER HAIN", "MERA KAUNSA NUMBER HAI", OR FOR STATUS):');
    L.push('   - 🛑 ABSOLUTE RULE: List ONLY the confirmed paid numbers from ACTIVE CUSTOMER ORDERS above!');
    L.push('   - Format each confirmed number cleanly:');
    L.push('     • *[Formatted Number]* — Order: #[Order ID] | Status: [Status] | Delivery: Within ~[Remaining] working hrs via SMS');
    L.push('   - 🛑 NEVER list pending payment / unpaid orders as customer\'s purchased or booked numbers!');
    L.push('   - 🛑 Do NOT output SEARCH_JSON when customer is asking about their own numbers or status.');
    L.push('');
    L.push('🛑 CRITICAL SAFETY RULES ON CANCELLATION, REFUND & REORDER:');
    L.push('1. YOU CANNOT PROCESS CANCELLATIONS OR REFUNDS:');
    L.push('   - NEVER say "Aapka order cancel kar diya gaya hai", "Aapka refund initiate ho gaya hai", "processing me daal diya hai", or promise "5 to 7 days me credit ho jayega".');
    L.push('   - If customer mentions cancellation or refund: State clearly that their request is noted and their chat is being transferred to our support executives / human agents. Then ask if they have any other query.');
    L.push('2. NEVER INVENT OR HALLUCINATE LINKS (ABSOLUTELY NO FAKE REORDER LINKS):');
    L.push('   - 🛑 NEVER output fake links like https://numberwale.com/reorder/... or any /reorder/ URL (it DOES NOT EXIST and returns 404)!');
    L.push('   - The ONLY valid URLs allowed are:');
    L.push('     • https://numberwale.com/cart-add/<10-digit-number> (for booking an available VIP number)');
    L.push('     • https://www.numberwale.com (main site)');
    L.push('     • https://www.numberwale.com/numerology (numerology calculator)');
  } else {
    L.push('');
    L.push('## CUSTOMER ORDER STATUS: NO CONFIRMED PURCHASED NUMBERS FOUND');
    L.push('This customer does not have any confirmed purchased VIP numbers under this mobile number.');
  }

  // ── PENDING PAYMENT / UNPAID ORDERS ──
  const pendingPaymentProds = (ctx && ctx.pendingPaymentProducts && ctx.pendingPaymentProducts.length > 0)
    ? ctx.pendingPaymentProducts
    : (ctx && ctx.pendingPaymentOrders && ctx.pendingPaymentOrders.length > 0)
      ? ctx.pendingPaymentOrders.map(o => ({
          number: o.productMobileNumber || o.product?.mobileNumber || o.number,
          orderNumber: o.orderNumber,
          total: o.total,
          paymentStatus: o.paymentStatus || 'pending'
        }))
      : [];

  if (pendingPaymentProds.length > 0) {
    L.push('');
    L.push('## ⚠️ PENDING PAYMENT / UNPAID ORDERS (STRICT CRM VERIFICATION RULE)');
    L.push('The following orders exist in CRM but their PAYMENT IS STILL PENDING / UNPAID:');
    pendingPaymentProds.forEach((p, idx) => {
      const numStr = p.number ? String(p.number) : 'Unknown';
      L.push(`${idx + 1}. Number: *${p.formattedNumber || numStr}* (Order: #${p.orderNumber || 'N/A'}, Payment Status: PENDING / UNPAID, Amount: ₹${p.total || 'N/A'})`);
      L.push(`   Direct Checkout Link: https://numberwale.com/cart-add/${numStr}`);
    });
    L.push('');
    L.push('🚨 STRICT RULES FOR PENDING PAYMENT ORDERS:');
    L.push('1. 🛑 NEVER count or list these numbers as customer\'s purchased, booked, or owned VIP numbers! Customer only owns numbers with CONFIRMED PAYMENT.');
    L.push('2. When customer asks "mere kitne number hain" or "mera kaunsa number hai", list ONLY confirmed paid numbers from ACTIVE CUSTOMER ORDERS above.');
    L.push('3. If customer claims they paid ("payment ho gaya", "maine pay kar diya", "paid"):');
    L.push('   - 🛑 NEVER congratulate or say "Congratulations! Aapka payment ho gaya hai"!');
    L.push('   - State truthfully based on CRM: "Hamare system mein abhi payment status **Pending Payment / Unpaid** show ho raha hai."');
    L.push('   - If they have paid: Ask them to share their **Transaction ID / UTR Number** or payment screenshot so accounts team can verify and confirm the order.');
    L.push('   - If they have not paid: Share the direct cart checkout link (https://numberwale.com/cart-add/[Number]) so they can complete payment.');
  }

  // ── CUSTOMER NUMEROLOGY REPORT PURCHASES ──
  const numReports = (ctx && ctx.numerologyReports && ctx.numerologyReports.length > 0) ? ctx.numerologyReports : [];
  if (numReports.length > 0) {
    L.push('');
    L.push('## 🔮 CUSTOMER NUMEROLOGY REPORT PURCHASES');
    L.push('This customer has purchased personalized Numerology Report(s) with Numberwale:');
    numReports.forEach((nr, idx) => {
      L.push(`${idx + 1}. Report ID: ${nr.id || 'N/A'}`);
      L.push(`   - Type: ${nr.serviceType || 'Personal Numerology Report'}`);
      L.push(`   - Status: ${nr.status || 'completed'}`);
      if (nr.invoiceNumber) L.push(`   - Official Invoice Number: ${nr.invoiceNumber}`);
      if (nr.purchaseNumber) L.push(`   - VIP Number Analyzed: ${nr.purchaseNumber}`);
      if (nr.amount) L.push(`   - Amount Paid: ₹${nr.amount}`);
    });
  } else {
    L.push('');
    L.push('## 🔮 CUSTOMER NUMEROLOGY REPORT: NO PAID REPORT FOUND IN THIS ACCOUNT');
  }

  if (ctx && ctx.targetProduct) {
    const tp = ctx.targetProduct;
    if (tp.isPurchasedByCustomer) {
      L.push('');
      L.push('## TARGET NUMBER INQUIRY: CUSTOMER\'S OWN PURCHASED NUMBER!');
      L.push(`Customer is inquiring about *${tp.formattedNumber || tp.number}*, which THEY PURCHASED!`);
      L.push(`- Order ID: #${tp.orderNumber || 'N/A'}`);
      if (tp.invoiceNumber) L.push(`- Invoice Number: ${tp.invoiceNumber}`);
      L.push(`- Current Status: ${tp.upcStatus}`);
      L.push(`- Remaining Working Hours for Delivery: ~${tp.remainingWorkingHours || 24} working hrs`);
      if (tp.creditNote || tp.upcStatus === 'creditnote' || tp.upcStatus === 'activation_failed') {
        L.push('- Current Status: FAILED (UPC fail ho gaya hai aur number nahi milega). Payment 100% safe.');
        L.push('  Follow rule: Inform UPC fail ho gaya hai aur yeh number nahi milega. Payment 100% safe hai. Option dein: aap koi doosra naya VIP number select kar sakte hain, ya refund ke liye support executive aapse connect karenge. 🛑 NEVER mention credit note number, never promise you can process refund, and never give fake links!');
      } else {
        L.push('Follow the ACTIVE CUSTOMER ORDERS rules above. NEVER say sold out or unavailable! NEVER say UPC failed or number nahi milega because this number is in active processing!');
      }
    } else if (tp.isPendingPayment) {
      L.push('');
      L.push('## ⚠️ TARGET NUMBER INQUIRY: ORDER CREATED BUT PAYMENT IS PENDING / UNPAID!');
      L.push(`Customer is inquiring about *${tp.formattedNumber || tp.number}*, which was added to cart / ordered (Order: #${tp.orderNumber || 'N/A'}), but PAYMENT IS STILL PENDING / UNPAID in Numberwale CRM.`);
      L.push(`Direct Checkout Link: ${tp.cartLink}`);
      L.push('STRICT RULES:');
      L.push('1. 🛑 NEVER say this number is confirmed or booked! It is NOT confirmed until payment is completed.');
      L.push('2. Explain politely that the order was created in CRM, but payment status is currently Pending Payment / Unpaid.');
      L.push('3. If customer claims they already paid, ask for their Transaction ID / UTR Number or payment screenshot so accounts team can verify and confirm.');
      L.push('4. If customer has not completed payment yet, provide the direct checkout link.');
    } else if (tp.isUnpurchasedByCustomer || tp.notFound) {
      const numFmt = tp.formattedNumber || tp.number;
      const catName = tp.categoryName || 'VIP Fancy Numbers';
      const hasAlts = tp.alternativeProducts && tp.alternativeProducts.length > 0;
      L.push('');
      L.push('## 🛑 TARGET NUMBER INQUIRY: NUMBER UNAVAILABLE / NOT IN STOCK (STRICT RULE)');
      L.push(`Customer is asking about the 10-digit number: *${numFmt}* (Raw digits: ${tp.number})`);
      L.push(`FACT: This number is NOT in our inventory/stock (unavailable / not with Numberwale), AND was NOT purchased by this customer.`);
      L.push(`Pattern Classification: Classified by Product Classifier as: *${catName}*.`);
      if (hasAlts) {
        L.push(`Live Alternative Stock: Found ${tp.alternativeProducts.length} matching *${catName}* VIP numbers in live stock with similar pattern / ending digits, which the system will automatically attach below your message!`);
      }
      L.push('');
      L.push('STRICT MANDATORY RULES FOR THIS UNAVAILABLE NUMBER:');
      L.push('1. 🛑 DIRECT CLARIFICATION FIRST: Clearly and politely state that this exact number is NOT in our stock right now.');
      L.push('   - 🛑 NEVER say "I am checking availability", "let me check availability", or pretend you are looking for it! You ALREADY know it is NOT in stock!');
      L.push('   - 🛑 NEVER ask operator preferences (Jio/Airtel/Vi/BSNL) or DFO preferences for an unavailable number!');
      L.push('   - 🛑 NEVER offer to book this number or send a booking link for it!');
      L.push('   • IF customer asks for UPC / delivery / order status ("when will I get UPC", "mera upc do"):');
      L.push(`     - State clearly: "Aapne number *${numFmt}* Numberwale se purchase nahi kiya hai (humare paas iska koi order record nahi hai), aur yeh number abhi hamare active stock mein bhi nahi hai."`);
      L.push('   • IF customer asks for availability / to buy / to book ("do you have this number", "available hai?", "book karna hai"):');
      L.push(`     - State clearly and directly: "Sorry, number *${numFmt}* abhi hamare collection/stock mein available nahi hai."`);
      if (hasAlts) {
        L.push('2. RECOMMEND SAME-TYPE ALTERNATIVES:');
        L.push(`   - Tell the customer warmly: "Lekin isi *${catName}* pattern ke matching VIP numbers hamare stock mein available hain, jo aap neeche dekh sakte hain:"`);
        L.push('   - 🛑 DO NOT OUTPUT SEARCH_JSON! The system will automatically attach the verified matching numbers directly below your reply!');
      } else {
        L.push('2. 🛑 DO NOT OUTPUT SEARCH_JSON AT ALL. Simply ask what budget or favourite digits they prefer so you can help them find an alternative.');
      }
      L.push('3. End with an engaging question asking which alternative number they like best or if they have a specific budget in mind.');
      L.push('⚠️ NEVER invent or make up a price for an unavailable number!');
    } else {
      const formatted = tp.formattedNumber || tp.number;
      const subtotalVal = Number(tp.subtotal || tp.price || (tp.totalWithGst ? Math.round(tp.totalWithGst / 1.18) : 0));
      const priceGst = tp.totalWithGst ? `₹${tp.totalWithGst.toLocaleString('en-IN')}` : (subtotalVal ? `₹${Math.round(subtotalVal * 1.18).toLocaleString('en-IN')}` : `₹${tp.price}`);
      L.push('');
      L.push('## TARGET NUMBER INQUIRY (CRITICAL — READ CAREFULLY!)');
      L.push(`Customer is inquiring about THIS SINGLE 10-DIGIT NUMBER: *${formatted}* (Raw digits: ${tp.number})`);
      L.push(`- Category: ${tp.category || 'VIP Fancy Number'}`);
      L.push(`- Cart Subtotal (Base price before GST): ₹${subtotalVal.toLocaleString('en-IN')}`);
      L.push(`- EXACT Total Price: ${priceGst} (includes 18% GST and official GST invoice)`);
      L.push(`- Direct Booking Link: https://numberwale.com/cart-add/${tp.number}`);
      L.push('');
      L.push('STRICT MANDATORY RULES FOR THIS INQUIRY:');
      L.push('1. THIS IS ONE SINGLE 10-DIGIT NUMBER. NEVER SPLIT IT INTO TWO NUMBERS (e.g. NEVER treat "8574 113322" as 8574 and 113322)! NEVER say "dono numbers" or "combined amount"!');
      L.push(`2. The total price payable by customer is EXACTLY ${priceGst} (including 18% GST). NEVER hallucinate, guess, or invent any other price!`);
      const targetCoupons = (ctx && ctx.activeCoupons && ctx.activeCoupons.length > 0)
        ? ctx.activeCoupons
        : (ctx && ctx.activeCoupon ? [ctx.activeCoupon] : []);

      if (targetCoupons.length > 0) {
        // Pick best matching coupon slab for this specific target number price BASED ON CART SUBTOTAL (BEFORE GST)
        // CRITICAL: In Numberwale cart, coupons validate against cart subtotal, NOT total with GST!
        const bestCoupon = getMatchingBotCoupon(targetCoupons, subtotalVal) || targetCoupons[0];
        const discountText = bestCoupon.discountType === 'percentage' ? `${bestCoupon.discountValue}% extra discount` : `₹${bestCoupon.discountValue} flat extra discount`;
        const minNote = bestCoupon.minOrderValue > 0 ? ` (valid on cart subtotal of ₹${bestCoupon.minOrderValue.toLocaleString('en-IN')} and above)` : '';
        L.push('3. If customer asks about price, final rate, discount, or negotiations ("kitna final hoga", "best price", "discount", "kam karo"):');
        L.push(`   🛑 CRITICAL RULE: COUPONS APPLY ON CART SUBTOTAL (BEFORE GST ₹${subtotalVal.toLocaleString('en-IN')}), NOT ON TOTAL WITH GST (${priceGst})!`);
        L.push(`   The cart subtotal for this number is ₹${subtotalVal.toLocaleString('en-IN')}. Therefore, it qualifies ONLY for coupon *${bestCoupon.code}* (${discountText}).`);
        L.push(`   NEVER recommend higher tier coupons (e.g. if subtotal is under ₹5,001, NEVER recommend coupons that require subtotal of ₹5,001+) because the checkout cart will reject them!`);
        if (lang === 'English') {
          L.push(`   - Explain in English that ${priceGst} (incl. 18% GST) is already direct wholesale discounted on Numberwale.`);
          L.push(`   - BUT warmly offer them our exclusive coupon code for this slab: *${bestCoupon.code}* for ${discountText}${minNote} on checkout cart!`);
          L.push(`   - Instruct them to click the booking link and apply coupon *${bestCoupon.code}* in cart to claim the savings.`);
        } else {
          L.push(`   - Explain that ${priceGst} (incl. 18% GST) is already direct wholesale discounted on Numberwale.`);
          L.push(`   - BUT warmly offer them our exclusive coupon code for this slab: *${bestCoupon.code}* for ${discountText}${minNote} on checkout cart!`);
          L.push(`   - Tell them to click the booking link and enter coupon *${bestCoupon.code}* in cart to apply the discount.`);
        }
      } else {
        L.push('3. If customer asks about price, final rate, discount, or negotiations ("kitna final hoga", "best price", "discount", "kam karo"):');
        if (lang === 'English') {
          L.push(`   Explain warmly in English that ${priceGst} is already our best direct discounted price on Numberwale, complete with 18% GST invoice and 100% money-back guarantee.`);
        } else {
          L.push(`   Explain warmly that ${priceGst} is already our best direct discounted price on Numberwale, complete with 18% GST invoice and 100% money-back guarantee.`);
        }
      }
      L.push(`4. Share the direct reservation link to book the number: https://numberwale.com/cart-add/${tp.number}`);
      L.push('5. Do NOT output SEARCH_JSON when customer is asking about this specific number, unless they ask to see other numbers.');
    }
  }

  const botCoupons = (ctx && ctx.activeCoupons && ctx.activeCoupons.length > 0)
    ? ctx.activeCoupons
    : (ctx && ctx.activeCoupon ? [ctx.activeCoupon] : []);

  if (botCoupons.length > 0) {
    const sortedCoupons = [...botCoupons].sort((a, b) => (Number(a.minOrderValue) || 0) - (Number(b.minOrderValue) || 0));

    L.push('');
    L.push('## 🚨 STRICT COUPON RULES (CRITICAL — READ CAREFULLY!)');
    L.push('1. NEVER EVER mention coupon codes, promo codes, or extra discounts UNLESS the customer specifically and explicitly asks for a discount, concession, deal, cheaper price, or best price ("discount hai kya", "kam karo", "best price", "offers kya hai", "koi coupon code hai?").');
    L.push('2. On greetings, normal number searches, category recommendations, or numerology discussions: NEVER mention coupon codes! Keep focus 100% on the numbers and customer requirements.');
    L.push('3. 🛑 CRITICAL RULE: COUPONS ARE EVALUATED ON CART SUBTOTAL (BEFORE 18% GST), NEVER ON TOTAL WITH GST!');
    L.push('   In Numberwale checkout cart, coupons check the base price (subtotal) before 18% GST is added.');
    L.push('   Example: For a number with base price ₹4,680 (total with GST ₹5,522):');
    L.push('   - Subtotal is ₹4,680 (between ₹2,001 and ₹5,000), so it qualifies ONLY for the ₹2,001 - ₹5,000 slab.');
    L.push('   - It DOES NOT qualify for ₹5,001+ slabs. NEVER say "since your total with GST is 5000+ apply higher coupons"!');
    L.push('4. When (and ONLY when) customer asks for discount, best price, or negotiation:');
    L.push('   Offer the matching coupon code according to customer\'s cart subtotal or budget slab (before GST):');

    sortedCoupons.forEach((c, idx) => {
      const min = Number(c.minOrderValue) || 0;
      const max = c.maxOrderValue != null ? Number(c.maxOrderValue) : null;
      const minStr = `₹${min.toLocaleString('en-IN')}`;
      const maxStr = max != null ? `₹${max.toLocaleString('en-IN')}` : null;
      let rangeText = '';
      if (min === 0 && max != null) {
        rangeText = `cart subtotal up to ${maxStr}`;
      } else if (max != null) {
        rangeText = `cart subtotal between ${minStr} and ${maxStr}`;
      } else if (min > 0) {
        rangeText = `cart subtotal of ${minStr} and above`;
      } else {
        rangeText = `any cart subtotal`;
      }

      const disc = c.discountType === 'percentage'
        ? `${c.discountValue}% OFF${c.maxDiscount ? ` (up to ₹${c.maxDiscount})` : ''}`
        : `₹${c.discountValue} FLAT OFF`;
      L.push(`   • Slab Tier #${idx + 1} (${rangeText}): Recommend code *${c.code}* for ${disc}!`);
    });

    // Check if customer has a known budget or active price filter
    const activeBudget = (ctx.activeFilters && ctx.activeFilters.maxPrice)
      ? Number(ctx.activeFilters.maxPrice)
      : (ctx.budget ? Number(ctx.budget) : null);

    if (activeBudget && !isNaN(activeBudget) && activeBudget > 0) {
      const budgetCoupon = getMatchingBotCoupon(sortedCoupons, activeBudget);
      if (budgetCoupon) {
        const disc = budgetCoupon.discountType === 'percentage' ? `${budgetCoupon.discountValue}% OFF` : `₹${budgetCoupon.discountValue} OFF`;
        L.push(`   🎯 CUSTOMER BUDGET DETECTED AS ₹${activeBudget.toLocaleString('en-IN')}: Pitch code *${budgetCoupon.code}* (${disc}) matching this slab!`);
      }
    }

    L.push('   - If general inquiry with no specific number or budget ("any discount?", "offers kya hai?"): summarize available coupon slabs briefly so customer knows they get discounts at every price point!');
    if (lang === 'English') {
      L.push('   - Explain politely: "Our website prices are already up to 50% discounted, but you can apply coupon *[CODE]* at checkout for extra direct savings!"');
    } else if (lang === 'Hindi') {
      L.push('   - Explain politely: "हमारी वेबसाइट पर कीमतें पहले से ही 50% तक कम हैं, लेकिन आप चेकआउट के समय कूपन कोड *[CODE]* लगाकर अतिरिक्त छूट प्राप्त कर सकते हैं!"');
    } else {
      L.push('   - Explain politely: "Hamari website par rates already up to 50% discounted hain, par aapke liye special coupon code *[CODE]* hai jisse aapko checkout cart mein extra discount mil jayega!"');
    }
  }

  return L.join('\n');
}

// ─────────────────────────────────────────────────────────────────
// TIER 1: GROQ DYNAMIC MODEL DISCOVERY (free, ~500ms)
// ─────────────────────────────────────────────────────────────────
let cachedGroqModels = null;
let lastGroqFetchTime = 0;

async function getAvailableGroqModels(apiKey) {
  const now = Date.now();
  // Cache model list for 30 minutes
  if (cachedGroqModels && cachedGroqModels.length > 0 && (now - lastGroqFetchTime < 1000 * 60 * 30)) {
    return cachedGroqModels;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: {
        'Authorization': 'Bearer ' + apiKey,
        'Content-Type': 'application/json'
      },
      signal: controller.signal
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.data)) {
        const textModels = data.data
          .map(m => m.id)
          .filter(id => {
            const lower = id.toLowerCase();
            return !lower.includes('whisper') &&
                   !lower.includes('guard') &&
                   !lower.includes('tts') &&
                   !lower.includes('embed') &&
                   !lower.includes('distil') &&
                   !lower.includes('r1') &&
                   !lower.includes('qwq') &&
                   !lower.includes('reason') &&
                   !lower.includes('deepseek') &&
                   !lower.includes('allam') &&
                   !lower.includes('orpheus') &&
                   !lower.includes('compound');
          });

        if (textModels.length > 0) {
          // Sort models: prioritize fast conversational models (gpt-oss-20b, llama-3.3-70b, llama-3.1-8b)
          textModels.sort((a, b) => {
            const score = (id) => {
              const l = id.toLowerCase();
              if (l.includes('gpt-oss-20b')) return 1;
              if (l.includes('llama-3.3-70b-versatile')) return 2;
              if (l.includes('llama-3.1-8b-instant')) return 3;
              if (l.includes('qwen')) return 4;
              if (l.includes('gpt-oss-120b')) return 5;
              if (l.includes('70b')) return 6;
              if (l.includes('8b')) return 7;
              if (l.includes('llama')) return 8;
              return 10;
            };
            return score(a) - score(b);
          });

          cachedGroqModels = textModels;
          lastGroqFetchTime = now;
          console.log('[Agent] 🟢 Discovered active Groq models for key:', cachedGroqModels.slice(0, 4));
          return cachedGroqModels;
        }
      }
    }
  } catch (err) {
    console.warn('[Agent] Could not query Groq models endpoint:', err.message);
  }

  // Fallbacks if discovery API fails
  return ['openai/gpt-oss-20b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];
}

async function callGroq(systemPrompt, messages) {
  const keys = [
    process.env.GROQ_API_KEY,
    process.env.GROQ_API_KEY_2,
    process.env.GROQ_API_KEY_3,
    process.env.GROQ_API_KEY_4
  ].filter(Boolean);

  if (keys.length === 0) throw new Error('NO_GROQ_KEY');

  let lastError = null;

  for (const apiKey of keys) {
    const models = await getAvailableGroqModels(apiKey);

    // Try top 4 available models for this key
    for (const model of models.slice(0, 4)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);

      try {
        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + apiKey,
          },
          body: JSON.stringify({
            model: model,
            messages: [{ role: 'system', content: systemPrompt }, ...messages],
            temperature: 0.4,
            max_tokens: 600,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          const error = new Error((errData && errData.error && errData.error.message) || response.statusText);
          error.status = response.status;
          throw error;
        }

        const data = await response.json();
        const rawText = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
        const text = stripThinkTags(rawText);
        if (!text) {
          throw new Error(`Groq model ${model} produced empty text or only internal thinking tags`);
        }
        return { text: text.trim(), model: 'groq/' + model };
      } catch (err) {
        lastError = err;
        console.warn(`[Agent] Groq model ${model} on key ${apiKey.substring(0, 8)}... failed (${err.message}). Trying next...`);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  throw lastError || new Error('All Groq models and keys failed');
}

// ─────────────────────────────────────────────────────────────────
// TIER 2: OPENAI (paid fallback)
// ─────────────────────────────────────────────────────────────────
async function callOpenAI(systemPrompt, messages, model) {
  const apiKey = process.env.OPENAI_API_KEY || process.env.OPENAI;
  if (!apiKey) throw new Error('NO_OPENAI_KEY');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey,
      },
      body: JSON.stringify({
        model: model || 'gpt-4o-mini',
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: 0.4,
        max_tokens: 900,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const error = new Error((errData && errData.error && errData.error.message) || response.statusText);
      error.status = response.status;
      error.code = errData?.error?.code;
      throw error;
    }

    const data = await response.json();
    const rawText = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    const text = stripThinkTags(rawText);
    if (!text) {
      throw new Error(`OpenAI model ${model || 'gpt-4o-mini'} produced empty text`);
    }
    return { text: text.trim(), model: model || 'gpt-4o-mini' };
  } finally {
    clearTimeout(timer);
  }
}

// ─────────────────────────────────────────────────────────────────
// LOAD-BALANCED CALL: Groq first, OpenAI fallback
// ─────────────────────────────────────────────────────────────────
async function callLLM(systemPrompt, messages) {
  // 1. Try Groq first (free, fast)
  try {
    const result = await callGroq(systemPrompt, messages);
    console.log('[Agent] ⚡ Groq success:', result.model);
    return result;
  } catch (groqErr) {
    if (groqErr.message === 'NO_GROQ_KEY') {
      console.log('[Agent] No GROQ_API_KEY set, falling back to OpenAI...');
    } else {
      console.warn('[Agent] ⚠️ Groq failed (' + groqErr.message + '), falling back to OpenAI...');
    }
  }

  // 2. Fallback to OpenAI
  try {
    const result = await callOpenAI(systemPrompt, messages, 'gpt-4o-mini');
    console.log('[Agent] ✅ OpenAI gpt-4o-mini success');
    return result;
  } catch (oaiErr) {
    if (oaiErr.status === 429 && !oaiErr.message.toLowerCase().includes('credit')) {
      console.warn('[Agent] gpt-4o-mini rate limited, trying gpt-4o...');
      try {
        const result = await callOpenAI(systemPrompt, messages, 'gpt-4o');
        console.log('[Agent] ✅ OpenAI gpt-4o success');
        return result;
      } catch (err2) {
        throw err2;
      }
    }
    throw oaiErr;
  }
}

// ─────────────────────────────────────────────────────────────────
// FORMAT PRODUCTS
// ─────────────────────────────────────────────────────────────────
export function formatProductNumberForWhatsApp(p) {
  if (!p) return 'N/A';

  // 1. Check customDesignProductMobileNumber from database (e.g. 967-*167*-72-*167*)
  const custom = p.customDesignProductMobileNumber;
  if (custom && typeof custom === 'string' && custom.trim()) {
    const cleaned = custom
      .replace(/\*/g, '')         // Remove all * asterisks
      .replace(/-/g, ' ')         // Replace - hyphens with space
      .replace(/\s+/g, ' ')       // Collapse multiple spaces
      .trim();
    if (cleaned.length >= 10) {
      return cleaned;
    }
  }

  // 2. Check if productMobileNumber itself contains formatting (* or -)
  const rawNum = String(p.productMobileNumber || '');
  if (rawNum.includes('*') || rawNum.includes('-')) {
    const cleaned = rawNum
      .replace(/\*/g, '')
      .replace(/-/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 10) {
      return cleaned;
    }
  }

  // 3. Fallback: 5-5 split for standard 10-digit numbers
  const d = rawNum.replace(/\D/g, '');
  if (d.length === 10) {
    return `${d.slice(0, 5)} ${d.slice(5)}`;
  }

  return rawNum || 'N/A';
}

/**
 * Validates products against customer constraints so violating numbers are NEVER shown.
 */
export function validateProductsAgainstConstraints(products, constraints) {
  if (!products || !Array.isArray(products) || products.length === 0) return [];
  if (!constraints || typeof constraints !== 'object') return products;

  return products.filter(p => {
    const raw = String(p.productMobileNumber || p.mobileNumber || p.number || '').replace(/\D/g, '');
    const num = raw.slice(-10);
    if (!num || num.length !== 10) return false;

    // 1. startsWith check
    if (constraints.startsWith) {
      const sw = String(constraints.startsWith).replace(/\D/g, '');
      if (sw && !num.startsWith(sw)) return false;
    }

    // 2. endsWith check
    if (constraints.endsWith) {
      const ew = String(constraints.endsWith).replace(/\D/g, '');
      if (ew && !num.endsWith(ew)) return false;
    }

    // 3. anywhere check
    if (constraints.anywhere) {
      const aw = String(constraints.anywhere).replace(/\D/g, '');
      if (aw && !num.includes(aw)) return false;
    }

    // 4. notContain check (comma-separated digits or pairs or sequences)
    if (constraints.notContain) {
      const notList = String(constraints.notContain)
        .split(',')
        .map(s => s.trim().replace(/\D/g, ''))
        .filter(Boolean);
      for (const token of notList) {
        if (num.includes(token)) return false;
      }
    }

    // 5. mustContain check (all comma-separated tokens must be present)
    if (constraints.mustContain) {
      const mustList = String(constraints.mustContain)
        .split(',')
        .map(s => s.trim().replace(/\D/g, ''))
        .filter(Boolean);
      for (const token of mustList) {
        if (!num.includes(token)) return false;
      }
    }

    // 6. maxPrice check (subtotal or basePrice)
    if (constraints.maxPrice != null && !isNaN(Number(constraints.maxPrice))) {
      const maxP = Number(constraints.maxPrice);
      const price = p.pricing?.nwFinalPrice || p.pricing?.nwBasePrice?.inr || 0;
      if (price > 0 && price > maxP) return false;
    }

    // 7. minPrice check
    if (constraints.minPrice != null && !isNaN(Number(constraints.minPrice))) {
      const minP = Number(constraints.minPrice);
      const price = p.pricing?.nwFinalPrice || p.pricing?.nwBasePrice?.inr || 0;
      if (price > 0 && price < minP) return false;
    }

    // 8. scoreSum check (if explicitly requested)
    if (constraints.scoreSum != null && !isNaN(Number(constraints.scoreSum))) {
      const reqScore = Number(constraints.scoreSum);
      if (p.score != null && Number(p.score) !== reqScore) return false;
    }

    return true;
  });
}

export function formatProducts(products, totalCount, currentPage, totalPages, lang) {
  if (!products || products.length === 0) return null;

  const numEmoji = ['1\u20E3','2\u20E3','3\u20E3','4\u20E3','5\u20E3','6\u20E3','7\u20E3','8\u20E3','9\u20E3','\uD83D\uDD1F'];
  const lines = [];

  products.forEach(function(p, idx) {
    const raw = p.productMobileNumber || 'N/A';
    const cleanDigits = String(raw).replace(/\D/g, '');
    const formatted = formatProductNumberForWhatsApp(p);
    const price = p.pricing && p.pricing.nwFinalPrice;
    const basePrice = p.pricing && p.pricing.nwBasePrice && p.pricing.nwBasePrice.inr;
    const discount = (p.pricing && p.pricing.nwMyDiscount) || (p.vendor && p.vendor.vendorDiscount) || 0;
    const catName = (p.category && p.category.name) || 'VIP Fancy Number';
    const score = (p.score != null) ? p.score : null;

    lines.push((numEmoji[idx] || (idx + 1) + '.') + ' *' + formatted + '* \uD83D\uDC51');
    lines.push('   \uD83D\uDCC1 ' + catName);

    if (p.isDirectFromOperator) {
      const stateStr = p.operatorState ? `${p.operatorState} Circle` : 'State-Specific';
      const providerStr = p.operatorProvider ? ` (${p.operatorProvider})` : '';
      lines.push(`   ⚡ *Instant 5-Min Activation* — ${stateStr}${providerStr}`);
      lines.push(`   ⚠️ _Note: Valid ONLY for ${p.operatorState || 'this state'} address proof residents!_`);
    } else if (p.readyToPort) {
      const rtpStr = p.readyToPort === 'rtp' ? 'Ready to Port' : 'Cond. RTP';
      lines.push(`   🌐 *All-India MNP* (${rtpStr} — Any Operator/State)`);
    }

    if (price) {
      const withGst = price + Math.round(price * 0.18);
      if (discount > 0 && basePrice) {
        lines.push('   \uD83D\uDCB0 ~\u20B9' + Number(basePrice).toLocaleString('en-IN') + '~ *\u20B9' + withGst.toLocaleString('en-IN') + '* (' + discount + '% OFF, incl. GST)');
      } else {
        lines.push('   \uD83D\uDCB0 *\u20B9' + withGst.toLocaleString('en-IN') + '* (incl. 18% GST)');
      }
    }

    if (score !== null) lines.push('   \uD83D\uDD2E Lucky Sum: *' + score + '*');
    lines.push('   \uD83D\uDC49 Book: _buy ' + (cleanDigits || raw) + '_');
    lines.push('');
  });

  let footer;
  if (lang === 'Gujarati') {
    footer = '\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\n'
      + (currentPage < totalPages ? '\uD83D\uDD39 વધુ જોવા માટે \u2192 reply *"more"*\n' : '')
      + '\uD83D\uDD39 નવી સર્ચ \u2192 reply *"reset"*\n'
      + '\uD83D\uDD39 કન્સલ્ટન્ટ સાથે વાત \u2192 reply *"agent"* અથવા કૉલ *9222 222 007* (10am–7pm Mon–Sat)';
  } else if (lang === 'Marathi') {
    footer = '\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\n'
      + (currentPage < totalPages ? '\uD83D\uDD39 अजून पाहण्यासाठी \u2192 reply *"more"*\n' : '')
      + '\uD83D\uDD39 नवीन शोध \u2192 reply *"reset"*\n'
      + '\uD83D\uDD39 प्रतिनिधीशी संपर्क \u2192 reply *"agent"* किंवा कॉल करा *9222 222 007* (10am–7pm सोम–शनि)';
  } else if (lang === 'Hindi') {
    footer = '\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\n'
      + (currentPage < totalPages ? '\uD83D\uDD39 और देखने के लिए \u2192 reply *"more"*\n' : '')
      + '\uD83D\uDD39 नई खोज \u2192 reply *"reset"*\n'
      + '\uD83D\uDD39 सहायता के लिए \u2192 reply *"agent"* या कॉल करें *9222 222 007* (10am–7pm Mon–Sat)';
  } else if (lang === 'English') {
    footer = '\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\n'
      + (currentPage < totalPages ? '\uD83D\uDD39 To see more \u2192 reply *"more"*\n' : '')
      + '\uD83D\uDD39 New search \u2192 reply *"reset"*\n'
      + '\uD83D\uDD39 Human consultant \u2192 reply *"agent"* or call *9222 222 007* (10am–7pm Mon–Sat)';
  } else {
    footer = '\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\u2501\n'
      + (currentPage < totalPages ? '\uD83D\uDD39 Aur dekhne ke liye \u2192 reply *"more"*\n' : '')
      + '\uD83D\uDD39 Nayi search \u2192 reply *"reset"*\n'
      + '\uD83D\uDD39 Human agent \u2192 reply *"agent"* ya call *9222 222 007* (10am–7pm Mon–Sat)';
  }

  return lines.join('\n') + footer;
}

/**
 * Normalizes raw search JSON fields to valid Numberwale API schema,
 * converting arrays, aliases, and negative constraints.
 */
export function normalizeSearchQuery(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const clean = {};

  // 1. Category
  if (raw.category && typeof raw.category === 'string') {
    const normCat = normalizeCategorySlug(raw.category);
    if (normCat) {
      clean.category = normCat;
    } else {
      console.log('[Agent] Stripped invalid category: ' + raw.category);
    }
  }

  // 2. startsWith (and alias startWith)
  const starts = raw.startsWith != null ? raw.startsWith : raw.startWith;
  if (starts != null) {
    const digits = String(starts).replace(/\D/g, '');
    if (digits) {
      // In India, all mobile numbers strictly start with 6, 7, 8, or 9.
      // Digit patterns starting with 0-5 (e.g. "0018", "007", "420", "18") cannot be an Indian mobile number prefix.
      // Automatically convert to anywhere so customers get matching numbers instead of 0 results!
      if (!/^[6-9]/.test(digits)) {
        if (!clean.anywhere) {
          clean.anywhere = digits;
        }
      } else {
        clean.startsWith = digits;
      }
    }
  }

  // 3. endsWith (and alias endWith)
  const ends = raw.endsWith != null ? raw.endsWith : raw.endWith;
  if (ends != null) {
    if (typeof ends === 'object' && ends.$ne != null) {
      // e.g. endWith: { $ne: 0 } -> ignore or handle
    } else {
      const digits = String(ends).replace(/\D/g, '');
      if (digits) clean.endsWith = digits;
    }
  }

  // 4. anywhere
  if (raw.anywhere != null) {
    const digits = String(raw.anywhere).replace(/\D/g, '');
    if (digits) clean.anywhere = digits;
  }

  // 5. Exclusions (notContain, avoidPairs, avoidDigits, notInclude, etc.)
  const exclusions = [];
  const notCandidates = [
    raw.notContain,
    raw.avoidPairs,
    raw.avoidDigits,
    raw.notInclude,
    raw.notContains,
    raw.exclude
  ].filter(Boolean);

  for (const candidate of notCandidates) {
    if (Array.isArray(candidate)) {
      exclusions.push(...candidate.map(s => String(s).trim()).filter(Boolean));
    } else if (typeof candidate === 'string') {
      exclusions.push(...candidate.split(',').map(s => s.trim()).filter(Boolean));
    }
  }

  // Check for MongoDB $nin operators like sixthDigit: { $nin: [0, 1, 3, 8] }
  for (const k of Object.keys(raw)) {
    if (raw[k] && typeof raw[k] === 'object') {
      if (Array.isArray(raw[k].$nin)) {
        exclusions.push(...raw[k].$nin.map(s => String(s).trim()).filter(Boolean));
      }
    }
  }
  if (exclusions.length > 0) {
    const uniqueExclusions = [...new Set(exclusions.map(e => e.replace(/\D/g, '')).filter(Boolean))];
    if (uniqueExclusions.length > 0) {
      clean.notContain = uniqueExclusions.join(',');
    }
  }

  // 6. Inclusions (mustContain, mustInclude)
  const inclusions = [];
  const mustCandidates = [
    raw.mustContain,
    raw.mustInclude,
    raw.mustContains,
    raw.include
  ].filter(Boolean);

  for (const candidate of mustCandidates) {
    if (Array.isArray(candidate)) {
      inclusions.push(...candidate.map(s => String(s).trim()).filter(Boolean));
    } else if (typeof candidate === 'string') {
      inclusions.push(...candidate.split(',').map(s => s.trim()).filter(Boolean));
    }
  }
  if (inclusions.length > 0) {
    const uniqueInclusions = [...new Set(inclusions.map(e => e.replace(/\D/g, '')).filter(Boolean))];
    if (uniqueInclusions.length > 0) {
      clean.mustContain = uniqueInclusions.join(',');
    }
  }

  // 7. Numeric fields
  if (raw.maxPrice != null && !isNaN(Number(raw.maxPrice))) {
    clean.maxPrice = Number(raw.maxPrice);
  }
  if (raw.minPrice != null && !isNaN(Number(raw.minPrice))) {
    clean.minPrice = Number(raw.minPrice);
  }
  if (raw.scoreSum != null && !isNaN(Number(raw.scoreSum))) {
    clean.scoreSum = Number(raw.scoreSum);
  }
  if (raw.literSum != null && !isNaN(Number(raw.literSum))) {
    clean.literSum = Number(raw.literSum);
  }
  if (raw.trapSum != null && !isNaN(Number(raw.trapSum))) {
    clean.trapSum = Number(raw.trapSum);
  }

  // 8. Sorting
  if (raw.sortPrice && ['lowToHigh', 'highToLow'].includes(raw.sortPrice)) {
    clean.sortPrice = raw.sortPrice;
  }
  if (raw.sortBy) clean.sortBy = raw.sortBy;

  // 9. exactDigitPlacement
  if (raw.exactDigitPlacement && typeof raw.exactDigitPlacement === 'string') {
    const cleanPattern = raw.exactDigitPlacement.replace(/[^\d?]/g, '');
    if (cleanPattern.length === 10) {
      clean.exactDigitPlacement = cleanPattern;
    }
  }

  // 10. DFO & Operator state
  if (raw.isDirectFromOperator !== undefined) {
    clean.isDirectFromOperator = String(raw.isDirectFromOperator);
  }
  if (raw.operatorState) {
    clean.operatorState = raw.operatorState;
  }

  return Object.keys(clean).length > 0 ? clean : undefined;
}

/**
 * Fallback regex scanner that extracts key-value pairs if standard JSON parsing fails
 */
function extractKeyValuesViaRegex(text) {
  const result = {};
  if (!text || typeof text !== 'string') return result;

  const catMatch = text.match(/"category"\s*:\s*"([^"]+)"/i);
  if (catMatch) result.category = catMatch[1];

  const startMatch = text.match(/"(?:startsWith|startWith)"\s*:\s*"?(\d+)"?/i);
  if (startMatch) result.startsWith = startMatch[1];

  const endMatch = text.match(/"(?:endsWith|endWith)"\s*:\s*"?(\d+)"?/i);
  if (endMatch) result.endsWith = endMatch[1];

  const anywhereMatch = text.match(/"anywhere"\s*:\s*"?(\d+)"?/i);
  if (anywhereMatch) result.anywhere = anywhereMatch[1];

  const maxPriceMatch = text.match(/"maxPrice"\s*:\s*(\d+)/i);
  if (maxPriceMatch) result.maxPrice = parseInt(maxPriceMatch[1], 10);

  const minPriceMatch = text.match(/"minPrice"\s*:\s*(\d+)/i);
  if (minPriceMatch) result.minPrice = parseInt(minPriceMatch[1], 10);

  const scoreSumMatch = text.match(/"scoreSum"\s*:\s*(\d+)/i);
  if (scoreSumMatch) result.scoreSum = parseInt(scoreSumMatch[1], 10);

  const avoidArrayMatch = text.match(/"(?:avoidPairs|avoidDigits|notContain|notInclude)"\s*:\s*(\[[^\]]*\])/i);
  if (avoidArrayMatch) {
    try {
      result.notContain = JSON.parse(avoidArrayMatch[1]);
    } catch {
      result.notContain = avoidArrayMatch[1].replace(/[\[\]"']/g, '');
    }
  }

  const avoidStrMatch = text.match(/"(?:avoidPairs|avoidDigits|notContain|notInclude)"\s*:\s*"([^"]+)"/i);
  if (avoidStrMatch) result.notContain = avoidStrMatch[1];

  const mustArrayMatch = text.match(/"(?:mustContain|mustInclude)"\s*:\s*(\[[^\]]*\])/i);
  if (mustArrayMatch) {
    try {
      result.mustContain = JSON.parse(mustArrayMatch[1]);
    } catch {
      result.mustContain = mustArrayMatch[1].replace(/[\[\]"']/g, '');
    }
  }
  const mustStrMatch = text.match(/"(?:mustContain|mustInclude)"\s*:\s*"([^"]+)"/i);
  if (mustStrMatch) result.mustContain = mustStrMatch[1];

  return result;
}

export function extractSearchJSON(text) {
  if (!text || typeof text !== 'string') return undefined;

  let rawJSONStr = null;

  // 1. Look for SEARCH_JSON: marker
  const searchJsonIdx = text.search(/SEARCH_JSON\s*:/i);
  if (searchJsonIdx !== -1) {
    const afterMarker = text.slice(searchJsonIdx + 'SEARCH_JSON:'.length).trim();
    const firstBrace = afterMarker.indexOf('{');
    if (firstBrace !== -1) {
      const lastBrace = afterMarker.lastIndexOf('}');
      if (lastBrace > firstBrace) {
        rawJSONStr = afterMarker.slice(firstBrace, lastBrace + 1);
      }
    }
  }

  // 2. Look for code fences: ```json { ... } ``` or ``` { ... } ```
  if (!rawJSONStr) {
    const codeBlockMatch = text.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
    if (codeBlockMatch) {
      rawJSONStr = codeBlockMatch[1];
    }
  }

  // 3. Fallback: look for loose JSON object containing known search keys
  if (!rawJSONStr) {
    const looseMatch = text.match(/\{[\s\S]*?"(?:category|startsWith|endsWith|startWith|endWith|scoreSum|maxPrice|notContain|avoidPairs)"[\s\S]*?\}/i);
    if (looseMatch) {
      rawJSONStr = looseMatch[0];
    }
  }

  if (!rawJSONStr) return undefined;

  let parsed = null;
  try {
    parsed = JSON.parse(rawJSONStr);
  } catch (err) {
    // Attempt healing split or malformed objects
    try {
      const healed = '{' + rawJSONStr.replace(/^\{|\}$/g, '').replace(/\}\s*,\s*\{/g, ',').replace(/\}\s*,\s*"/g, ',"') + '}';
      parsed = JSON.parse(healed);
    } catch (err2) {
      parsed = extractKeyValuesViaRegex(rawJSONStr);
    }
  }

  if (!parsed || typeof parsed !== 'object') return undefined;

  return normalizeSearchQuery(parsed);
}

function cleanMarkdownTables(text) {
  if (!text || !text.includes('|')) return text;
  const lines = text.split('\n');
  const result = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    // Skip markdown table divider rows like |---|---| or |:---:|
    if (/^\|?\s*[-:]+[-|\s:]*\|?$/.test(line)) {
      continue;
    }
    // Convert table rows with pipes | Col1 | Col2 |
    if (line.startsWith('|') && line.endsWith('|')) {
      const cells = line.split('|').map(c => c.trim()).filter(Boolean);
      if (cells.length > 0) {
        const firstLower = cells[0].toLowerCase();
        // Skip table headers like "Number | Meaning"
        if (firstLower === 'number' || firstLower === 'item' || firstLower === 'col' || firstLower === 'title' || firstLower === 'parameter') {
          continue;
        }
        if (cells.length >= 2) {
          result.push(`• *${cells[0]}:* ${cells.slice(1).join(' — ')}`);
        } else {
          result.push(`• ${cells[0]}`);
        }
        continue;
      }
    }
    result.push(lines[i]);
  }
  return result.join('\n');
}

export function stripThinkTags(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/(?:<think>[\s\S]*?<\/think>|<think>[\s\S]*$)/gi, '')
    .replace(/<\/?think>/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function stripPhantomQuestions(text) {
  if (!text || typeof text !== 'string') return '';
  let cleaned = text
    // English phantom closing questions (e.g. "Which of these patterns catches your eye?", "Would you like to reserve one of these for you?")
    .replace(/(?:which\s*of\s*these[^\?\n]*\?|which\s*one[^\?\n]*\?|(?:shall|would)\s*you\s*like\s*(?:me\s*)?to\s*reserve[^\?\n]*\?)/gi, '')
    // Hinglish phantom closing questions
    .replace(/(?:aapko\s*inme\s*se\s*kaun[^\?\n]*\?|inme\s*se\s*kaun[^\?\n]*\?|inme\s*se\s*kya[^\?\n]*\?|kaunsa\s*number\s*reserve\s*karein[^\?\n]*\?)/gi, '')
    // Hindi phantom closing questions
    .replace(/(?:इनमें\s*से\s*कौन[^\?\n]*\?|इनमें\s*से\s*कोई\s*नंबर[^\?\n]*\?)/gi, '')
    // Gujarati phantom closing questions
    .replace(/(?:આમાંથી\s*કયો[^\?\n]*\?|આમાંથી\s*કોઈ\s*નંબર[^\?\n]*\?)/gi, '')
    // Marathi phantom closing questions
    .replace(/(?:यापैकी\s*कोणता[^\?\n]*\?|यातला\s*कोणता\s*नंबर[^\?\n]*\?)/gi, '')
    // Also remove empty hanging lead-ins like "Here are the top picks:" or "Here are some VIP numbers...:" if no numbers follow
    .replace(/(?:^|\n)[^\n]*(?:numbers?|options?|picks?|choices?|series|patterns?|budget|following)[^\n]*:\s*(?=\n\s*\n|\s*$)/gi, '')
    .replace(/(?:^|\n)[^\n]*:\s*(?=\n\s*\n|\s*$)/gi, '')
    .replace(/\n\s*\n\s*\n+/g, '\n\n');
  return cleaned.trim();
}

export function extractFallbackSearchJSON(text, activeFilters = {}) {
  if (!text || typeof text !== 'string') return null;
  const t = text.trim();
  const lower = t.toLowerCase();

  // Skip global meta commands or plain greetings
  if (/^(hi|hello|hey|namaste|kem cho|kasa kay|good morning|good evening|agent|human|talk to|connect|menu|reset|restart)$/i.test(lower)) {
    return null;
  }

  const query = {};
  let detected = false;

  // 1. Ending pattern: e.g. "End 007", "ending 007", "007 end number", "9596 last. Number", "last 9596", "ending with 5"
  const endMatch1 = t.match(/\b(?:ends?\s*with|ending(?:\s*in|\s*with)?|end(?:\s*no\.?|\s*number)?|last(?:\s*digit|\s*no\.?|\s*number|\s*digits)?|aakhri|aakhiri|last\s*me)\s*[:\-\s.]*\s*(\d{1,6})\b/i);
  const endMatch2 = t.match(/\b(\d{1,6})\s*[:\-\s.]*\s*(?:ends?\s*with|ending(?:\s*in|\s*with)?|end(?:\s*no\.?|\s*number)?|last(?:\s*digit|\s*no\.?|\s*number|\s*digits)?|aakhri|aakhiri)\b/i);
  if (endMatch1) {
    query.endsWith = endMatch1[1];
    detected = true;
  } else if (endMatch2) {
    query.endsWith = endMatch2[1];
    detected = true;
  }

  // 2. Starting pattern: e.g. "start 98", "starting 98", "starts with 98", "starting with 9", "shuru me 98"
  const startMatch1 = t.match(/\b(?:starts?\s*with|starting(?:\s*in|\s*with)?|start|shuru(?:\s*me)?)\s*[:\-\s.]*\s*(\d{1,5})\b/i);
  const startMatch2 = t.match(/\b(\d{1,5})\s*[:\-\s.]*\s*(?:starts?\s*with|starting(?:\s*in|\s*with)?|start)\b/i);
  if (startMatch1) {
    query.startsWith = startMatch1[1];
    detected = true;
  } else if (startMatch2) {
    query.startsWith = startMatch2[1];
    detected = true;
  }

  // 2b. Exclusions pattern: e.g. "avoid 18, 81", "avoid 248", "without 4, 7", "bina 248"
  const avoidMatch = t.match(/\b(?:avoid|without|bina|except|nahi\s*chahiye)\s*[:\-\s.]*\s*([0-9,\s]+)\b/i);
  if (avoidMatch) {
    const rawTokens = avoidMatch[1].split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
    if (rawTokens.length > 0) {
      query.notContain = rawTokens.join(',');
      detected = true;
    }
  }

  // 2c. Numerology / Sum Total pattern: e.g. "total number six", "total 6", "sum 6", "lucky total 6", "ank 6", "total six"
  const wordToNum = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ek: 1, do: 2, teen: 3, char: 4, paanch: 5, panch: 5, che: 6, chhah: 6, saat: 7, sat: 7, aath: 8, ath: 8, nau: 9
  };
  const scoreSumMatch = t.match(/\b(?:total\s*(?:number)?|sum\s*(?:total)?|lucky\s*(?:total|sum)?|ank)\s*[:\-\s.]*\s*([1-9]|one|two|three|four|five|six|seven|eight|nine|ek|do|teen|char|paanch|panch|che|chhah|saat|sat|aath|ath|nau)\b/i)
    || t.match(/\b([1-9]|one|two|three|four|five|six|seven|eight|nine|ek|do|teen|char|paanch|panch|che|chhah|saat|sat|aath|ath|nau)\s*(?:total|sum|ank)\b/i);
  if (scoreSumMatch) {
    const rawVal = scoreSumMatch[1].toLowerCase();
    const numVal = wordToNum[rawVal] || parseInt(rawVal, 10);
    if (numVal >= 1 && numVal <= 9) {
      query.scoreSum = numVal;
      detected = true;
    }
  }

  // 3. Budget extraction: e.g. "3k", "under 3k", "budget 3000", "under 5000", "3000 budget", "3k budget", "15000 me"
  let budgetVal = null;
  const kMatch = t.match(/\b(?:under|below|budget|max|upto|tak|me)?\s*(?:₹|rs\.?|inr)?\s*(\d{1,3})\s*k\b/i);
  if (kMatch) {
    budgetVal = parseInt(kMatch[1], 10) * 1000;
  } else {
    const numBudgetMatch = t.match(/\b(?:under|below|budget|max|upto|tak)\s*(?:₹|rs\.?|inr)?\s*(\d{3,7})\b/i)
      || t.match(/\b(\d{3,7})\s*(?:₹|rs\.?|inr)?\s*(?:budget|ke\s*andar|tak|me|hai)\b/i)
      || t.match(/\b(\d{3,7})\s*(?:₹|rs\.?|inr|rupees?)\b/i)
      || (t.match(/\b(\d{3,7})\b/) && /\b(?:rs\.?|inr|rupees?|budget|price|cost|rate)\b/i.test(t));
    if (numBudgetMatch) {
      budgetVal = parseInt(numBudgetMatch[1], 10);
    }
  }

  // "not very costly", "not costly", "not too expensive", "cheap", "sasta"
  if (/\b(?:not\s*(?:very\s*)?costly|not\s*(?:too\s*)?expensive|budget\s*friendly|sast[aei]|cheap|affordable)\b/i.test(lower)) {
    query.sortPrice = 'lowToHigh';
    if (!budgetVal && (!activeFilters || !activeFilters.maxPrice)) {
      budgetVal = 15000;
    }
    detected = true;
  }

  // Standalone digits: e.g. "020202", "9999", "007", "786", "111", "1234"
  const standaloneDigitsMatch = t.match(/^\s*(\d{2,6})\s*$/);
  if (standaloneDigitsMatch) {
    const digits = standaloneDigitsMatch[1];
    const val = parseInt(digits, 10);

    const isRepeatingPattern = /^(\d)\1+$/.test(digits) // 9999, 111
      || /^(\d{2})\1+$/.test(digits) // 020202, 121212
      || /^(\d{3})\1+$/.test(digits) // 123123
      || digits.startsWith('0') // 007, 020202
      || ['786', '108', '1234', '4321', '2345'].includes(digits);

    // Only treat as budget if explicit budget words weren't provided, BUT user has active filters,
    // and it's a round number (divisible by 500, >= 1000), not starting with 0, and not a repeating pattern
    if (!budgetVal && activeFilters && Object.keys(activeFilters).length > 0 && !isRepeatingPattern && !digits.startsWith('0') && val >= 1000 && val <= 1000000 && val % 500 === 0) {
      budgetVal = val;
    } else if (!detected) {
      // Standalone pattern search (e.g. "020202", "9999", "007")
      query.anywhere = digits;
      detected = true;
    }
  }

  // Digit pattern with inquiry words: e.g. "Price of 0018..?", "0018 rate", "007 price", "9999 chahiye"
  if (!detected && !query.anywhere) {
    const patternWordMatch = t.match(/\b(?:price\s*(?:of)?|rate\s*(?:of)?|cost\s*(?:of)?|chahiye|number|wala|waala)?\s*[:\-\s.]*([0-9]{2,6})\s*(?:price|rate|cost|chahiye|number|wala|waala|\?)*\b/i);
    if (patternWordMatch) {
      const digits = patternWordMatch[1];
      const val = parseInt(digits, 10);
      const isRepeatingOrSpecial = /^(\d)\1+$/.test(digits) || /^(\d{2})\1+$/.test(digits) || digits.startsWith('0') || ['786', '108', '1234', '4321', '0018', '007'].includes(digits);
      if (digits.startsWith('0') || isRepeatingOrSpecial || val < 1000 || val % 500 !== 0 || !budgetVal) {
        if (!budgetVal || budgetVal !== val) {
          query.anywhere = digits;
          detected = true;
        }
      }
    }
  }

  if (budgetVal && budgetVal >= 500 && budgetVal <= 5000000) {
    query.maxPrice = budgetVal;
    detected = true;
  }

  // Continuation / Affirmation when activeFilters exist: e.g. "ok", "yes", "haan", "theek hai", "dikhao", "options", "bhejo"
  if (!detected && activeFilters && Object.keys(activeFilters).length > 0) {
    if (/^(ok|okay|yes|haan|ha|theek hai|thik hai|dikhao|options|bhejo|show|send|sure|fine|yep|yeah|pls|please)$/i.test(lower)) {
      return { ...activeFilters };
    }
  }

  // 4. Category keywords
  if (/\b(?:without\s*repeat(?:ing)?(?:\s*numbers?)?|no\s*repeat(?:ing)?|bina\s*repeat|non\s*repeating|unique(?:\s*numbers?)?)\b/i.test(lower)) {
    query.category = 'unique-numbers';
    detected = true;
  } else if (/\b(?:mirror|mirror\s*numbers)\b/i.test(lower)) {
    query.category = 'mirror-numbers';
    detected = true;
  } else if (/\b(?:semi\s*mirror)\b/i.test(lower)) {
    query.category = 'semi-mirror-numbers';
    detected = true;
  } else if (/\b(?:786|bismillah)\b/i.test(lower)) {
    query.category = '786-numbers';
    detected = true;
  } else if (/\b(?:108)\b/i.test(lower)) {
    query.category = '108-numbers';
    detected = true;
  } else if (/\b(?:doubling|doubling\s*numbers)\b/i.test(lower)) {
    query.category = 'doubling-numbers';
    detected = true;
  } else if (/\b(?:counting|sequential|series)\b/i.test(lower)) {
    query.category = 'counting-numbers';
    detected = true;
  } else if (/\b(?:without\s*248|bina\s*248|avoid\s*248)\b/i.test(lower)) {
    query.category = 'without-248-numbers';
    detected = true;
  } else if (/\b(?:abc\s*abc\s*abc)\b/i.test(lower)) {
    query.category = 'abc-abc-abc-numbers';
    detected = true;
  } else if (/\b(?:abc\s*abc)\b/i.test(lower)) {
    query.category = 'abc-abc-numbers';
    detected = true;
  } else if (/\b(?:ab\s*ab\s*ab)\b/i.test(lower)) {
    query.category = 'ab-ab-ab-numbers';
    detected = true;
  } else if (/\b(?:ab\s*ab)\b/i.test(lower)) {
    query.category = 'ab-ab-numbers';
    detected = true;
  } else if (/\b(?:aaa\s*bbb)\b/i.test(lower)) {
    query.category = 'aaa-bbb-numbers';
    detected = true;
  } else if (/\b(?:triple|triplet)\b/i.test(lower)) {
    query.category = 'triple-numbers';
    detected = true;
  } else if (/\b(?:tetra|4\s*same)\b/i.test(lower)) {
    query.category = 'tetra-numbers';
    detected = true;
  } else if (/\b(?:penta|5\s*same)\b/i.test(lower)) {
    query.category = 'penta-numbers';
    detected = true;
  } else if (/\b(?:hexa|6\s*same)\b/i.test(lower)) {
    query.category = 'hexa-numbers';
    detected = true;
  }

  if (!detected) return null;

  // Merge with existing activeFilters if refining
  if (activeFilters && typeof activeFilters === 'object' && Object.keys(activeFilters).length > 0) {
    const merged = { ...activeFilters, ...query };
    // If a new anywhere pattern is searched, discard conflicting old category
    if (query.anywhere && activeFilters.category) {
      delete merged.category;
    }
    // Conflict resolution: if budget is under 50k and category is luxury mirror, drop category
    if (merged.maxPrice && merged.maxPrice < 50000 && merged.category === 'mirror-numbers') {
      delete merged.category;
    }
    return merged;
  }

  return query;
}

/**
 * Aggressively strips any SEARCH_JSON blocks, code fences, leaked JSON fragments,
 * or parameter lines so raw JSON never leaks to WhatsApp.
 */
export function stripSearchJSON(text) {
  if (!text) return '';
  let cleaned = stripThinkTags(text);

  // 1. Strip SEARCH_JSON: marker and its payload
  cleaned = cleaned.replace(/SEARCH_JSON:\s*\{[\s\S]*?\}\s*(?:\n|$)/gi, '');
  cleaned = cleaned.replace(/SEARCH_JSON:[^\n]*/gi, '');

  // 2. Strip markdown code fences with JSON
  cleaned = cleaned.replace(/```(?:json)?\s*\{[\s\S]*?\}\s*```/gi, '');
  cleaned = cleaned.replace(/```(?:json)?\s*[\s\S]*?```/gi, '');

  // 3. Known search/filter keys pattern
  const jsonKeyPattern = /(?:avoidPairs|avoidDigits|sixthDigit|secondDigit|endWith|endsWith|startsWith|startWith|repeatCount|category|scoreSum|literSum|trapSum|maxPrice|minPrice|sortPrice|notContain|notInclude|mustContain|mustInclude|exactDigitPlacement|\$nin|\$ne|\$in|\$regex)/i;

  const lines = cleaned.split('\n');
  const keptLines = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // If line starts with comma, brace, or bracket and contains json syntax or keys
    if (/^[,{\[]/i.test(trimmed) && (jsonKeyPattern.test(trimmed) || /[:\]\}]/.test(trimmed))) {
      continue;
    }

    // If line contains a json key and has json syntax (: and quotes)
    if (jsonKeyPattern.test(trimmed) && /:\s*["\d\[\{]/.test(trimmed)) {
      continue;
    }

    // If line starts with dangling quote and colon: e.g. "avoidPairs": ...
    if (/^"[a-zA-Z0-9_$]+"\s*:/i.test(trimmed)) {
      continue;
    }

    // If line has only JSON closing characters: e.g. `}` or `},` or `]` or `]}`
    if (/^[\]\}\s,]+$/.test(trimmed)) {
      continue;
    }

    keptLines.push(line);
  }

  cleaned = keptLines.join('\n');

  // 4. Final safety cleanup: remove any remaining isolated JSON-like blocks
  cleaned = cleaned.replace(/\{[^{}]*"(?:avoidPairs|sixthDigit|secondDigit|endWith|endsWith|startsWith|category|maxPrice|notContain)"[^{}]*\}/gi, '');

  // Remove any leading commas on any line
  cleaned = cleaned.replace(/^[,\s]+/gm, '');
  // Remove trailing whitespace
  cleaned = cleaned.replace(/[ \t]+$/gm, '');
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n');

  return cleaned.trim();
}

export function formatCategoryName(cat) {
  if (!cat) return 'VIP Numbers';
  return cat.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export function sanitizeHallucinatedNumbers(text, allowedNumbers = []) {
  if (!text) return text;

  // Normalize allowed numbers to digit strings of length >= 8
  const cleanAllowed = (allowedNumbers || [])
    .map(n => String(n).replace(/\D/g, '').slice(-10))
    .filter(n => n.length >= 8);

  const lines = text.split('\n');
  const filtered = lines.filter(line => {
    const trimmed = line.trim();
    // If the line contains any allowed legitimate number (e.g. customer's purchased orders or target number or helpline), ALWAYS KEEP IT!
    const lineDigits = trimmed.replace(/\D/g, '');
    for (const allowed of cleanAllowed) {
      if (lineDigits.includes(allowed)) {
        return true;
      }
    }

    // Match bullet or numbered list prefix: e.g. "• ", "- ", "* ", "1. ", "1) "
    const bulletMatch = trimmed.match(/^[\s\u2022\u25aa\u25b6\u25c6\u25cf•\-\*]+|^\s*\d{1,2}[\.\)]\s*/u);
    if (!bulletMatch) return true;
    
    const afterBullet = trimmed.slice(bulletMatch[0].length).trim();
    // Check if after bullet there is a sequence of digits like "112 112" or "9876543210" or "786 110" or a fake price
    const isOrderOrCreditNoteLine = /(?:credit\s*note|creditnote|क्रेडिट\s*नोट|cn[-\/]|invoice|order|upc|status|refund)/i.test(trimmed);
    if (isOrderOrCreditNoteLine) {
      return true;
    }

    const hasNumberListing = /^\*?[0-9]{2,5}[\s\-]?[0-9]{2,5}/.test(afterBullet) || 
                             /^\*?[6-9]\d{9}/.test(afterBullet) ||
                             /(?:₹|rs\.?|inr)\s*[\d,]+/i.test(afterBullet);
    if (hasNumberListing) {
      return false;
    }
    return true;
  });
  
  let res = filtered.join('\n');
  // Clean empty header lines left hanging (e.g. "Here are some VIP numbers...:" when bullets were stripped)
  res = res.replace(/(?:^|\n)[^\n]*(?:numbers?|options?|picks?|choices?|list|series)[^\n]*:\s*(?=\n\s*\n|\s*$)/gi, '');
  res = res.replace(/(?:^|\n)[^\n]*:\s*(?=\n\s*\n|\s*$)/gi, '');
  return res.trim();
}

function cleanDocFilename(name) {
  return String(name || 'document.pdf').replace(/[\/\\]/g, '-');
}

/**
 * Detect if customer message requests an Invoice or Numerology Report PDF document,
 * and return the document metadata object { url, filename, caption } if available.
 */
export function detectDocumentToSend(userMessage, customerContext) {
  if (!userMessage || typeof userMessage !== 'string') return null;
  const cleanUserMsg = userMessage.trim();
  const lowerMsg = cleanUserMsg.toLowerCase();

  const isInvoiceWord = /\b(invoice|bill|receipt|tax\s*invoice|challan)\b/i.test(lowerMsg);
  const isReportWord = /\b(numerology\s*report|astro\s*report|kundli\s*report|meri\s*report|apni\s*report|analysis\s*report)\b/i.test(lowerMsg) || (/\b(numerology|kundli|report)\b/i.test(lowerMsg) && !isInvoiceWord);
  const isNumerologyWord = /\b(numerology|kundli|astro)\b/i.test(lowerMsg);
  const isCreditNoteWord = /\b(credit\s*note|creditnote|credit\s*memo|cn\s*pdf|cn\s*receipt|credit\s*slip)\b/i.test(lowerMsg);

  const activeProducts = customerContext?.activeProducts || [];
  const numerologyReports = customerContext?.numerologyReports || [];
  const history = customerContext?.history || [];

  // 0. Credit Note PDF request
  if (isCreditNoteWord) {
    const explicit10 = extract10DigitNumber(cleanUserMsg);
    if (explicit10) {
      const matchProd = activeProducts.find(p => (p.number === explicit10 || p.formattedNumber?.replace(/\D/g, '').endsWith(explicit10)) && (p.creditNotePdfUrl || p.creditNote?.pdfUrl));
      if (matchProd) {
        const cn = matchProd.creditNote;
        const cnUrl = matchProd.creditNotePdfUrl || cn?.pdfUrl;
        const cnNum = cn?.creditNoteNumber || matchProd.number;
        return {
          url: cnUrl,
          filename: cleanDocFilename(matchProd.creditNotePdfFilename || cn?.pdfFilename || `CreditNote-${cnNum}.pdf`),
          caption: `💳 Official Credit Note #${cnNum} - Numberwale (₹${cn?.amount || ''})`
        };
      }
    } else {
      const prodWithCn = activeProducts.find(p => p.creditNotePdfUrl || p.creditNote?.pdfUrl);
      if (prodWithCn) {
        const cn = prodWithCn.creditNote;
        const cnUrl = prodWithCn.creditNotePdfUrl || cn?.pdfUrl;
        const cnNum = cn?.creditNoteNumber || prodWithCn.number;
        return {
          url: cnUrl,
          filename: cleanDocFilename(prodWithCn.creditNotePdfFilename || cn?.pdfFilename || `CreditNote-${cnNum}.pdf`),
          caption: `💳 Official Credit Note #${cnNum} - Numberwale (₹${cn?.amount || ''})`
        };
      }
    }
    return null;
  }

  // 1. Numerology Report PDF request
  if (isReportWord && !isInvoiceWord) {
    if (numerologyReports.length > 0) {
      const rep = numerologyReports[0];
      if (rep.reportPdfUrl) {
        return {
          url: rep.reportPdfUrl,
          filename: cleanDocFilename(rep.reportPdfFilename || `Numerology-Report-${rep.invoiceNumber || rep.id}.pdf`),
          caption: `🔮 Numerology Report - ${rep.name || 'Numberwale'}`
        };
      }
    }
    return null;
  }

  // 2. Numerology Report Invoice PDF request
  if (isNumerologyWord && isInvoiceWord) {
    if (numerologyReports.length > 0) {
      const rep = numerologyReports[0];
      if (rep.invoicePdfUrl) {
        return {
          url: rep.invoicePdfUrl,
          filename: cleanDocFilename(rep.invoicePdfFilename || `Invoice-Numerology-${rep.invoiceNumber || rep.id}.pdf`),
          caption: `📄 GST Invoice #${rep.invoiceNumber || rep.id} - Numberwale`
        };
      }
    }
    return null;
  }

  // 3. VIP Number Invoice PDF request
  if (isInvoiceWord) {
    const explicit10 = extract10DigitNumber(cleanUserMsg);
    if (explicit10) {
      const matchProd = activeProducts.find(p => p.number === explicit10 || p.formattedNumber?.replace(/\D/g, '').endsWith(explicit10));
      if (matchProd && matchProd.pdfUrl) {
        return {
          url: matchProd.pdfUrl,
          filename: cleanDocFilename(matchProd.pdfFilename || `Invoice-${matchProd.invoiceNumber || matchProd.orderNumber || matchProd.number}.pdf`),
          caption: `📄 GST Invoice #${matchProd.invoiceNumber || matchProd.orderNumber || matchProd.number} - Numberwale`
        };
      }
    } else if (activeProducts.length === 1) {
      const singleProd = activeProducts[0];
      if (singleProd.pdfUrl) {
        return {
          url: singleProd.pdfUrl,
          filename: cleanDocFilename(singleProd.pdfFilename || `Invoice-${singleProd.invoiceNumber || singleProd.orderNumber || singleProd.number}.pdf`),
          caption: `📄 GST Invoice #${singleProd.invoiceNumber || singleProd.orderNumber || singleProd.number} - Numberwale`
        };
      }
    }
    return null;
  }

  // 4. Customer replying to a disambiguation prompt (e.g. "1", "2", "pehla", "second" or explicit 10-digit number)
  if (activeProducts.length > 1) {
    const explicit10 = extract10DigitNumber(cleanUserMsg);
    if (explicit10) {
      const matchProd = activeProducts.find(p => p.number === explicit10 || p.formattedNumber?.replace(/\D/g, '').endsWith(explicit10));
      if (matchProd && matchProd.pdfUrl) {
        return {
          url: matchProd.pdfUrl,
          filename: cleanDocFilename(matchProd.pdfFilename || `Invoice-${matchProd.invoiceNumber || matchProd.orderNumber || matchProd.number}.pdf`),
          caption: `📄 GST Invoice #${matchProd.invoiceNumber || matchProd.orderNumber || matchProd.number} - Numberwale`
        };
      }
    }

    if (/\b(1|2|3|4|5|pehla|first|second|doosra|teesra|third|chautha|fourth|1st|2nd|3rd|4th|option\s*[1-5]|number\s*[1-5])\b/i.test(cleanUserMsg)) {
      const lastBotMsg = (history || []).slice().reverse().find(h => h.role === 'bot');
      if (lastBotMsg && /\b(invoice|bill|konse number|which number)\b/i.test(lastBotMsg.text)) {
        let selectedIdx = 0;
        if (/\b(2|second|doosra|2nd)\b/i.test(cleanUserMsg)) selectedIdx = 1;
        else if (/\b(3|third|teesra|3rd)\b/i.test(cleanUserMsg)) selectedIdx = 2;
        else if (/\b(4|fourth|chautha|4th)\b/i.test(cleanUserMsg)) selectedIdx = 3;

        if (activeProducts[selectedIdx] && activeProducts[selectedIdx].pdfUrl) {
          const chosen = activeProducts[selectedIdx];
          return {
            url: chosen.pdfUrl,
            filename: cleanDocFilename(chosen.pdfFilename || `Invoice-${chosen.invoiceNumber || chosen.orderNumber || chosen.number}.pdf`),
            caption: `📄 GST Invoice #${chosen.invoiceNumber || chosen.orderNumber || chosen.number} - Numberwale`
          };
        }
      }
    }
  }

  return null;
}

export function isPaymentClaimMessage(text) {
  if (!text || typeof text !== 'string') return false;
  const t = text.trim().toLowerCase();

  const claimPatterns = [
    /\b(?:payment|pay|paisa|paise|amount|rupaye|rupee|upi)\s*(?:ho\s*gaya|kar\s*diya|kar\s*diye|bhej\s*diya|bhej\s*diye|done|success|successful|completed|send\s*kar\s*diya|cut\s*gaya|kat\s*gaye|deducted)\b/i,
    /\b(?:maine|humne|i\s*have|i've|already)\s*(?:pay|paid|payment|paise)\s*(?:kar\s*diya|kar\s*diye|kiya|kiya\s*hai|done)?\b/i,
    /\b(?:paid|payment\s*done|already\s*paid|paid\s*already|amount\s*paid)\b/i,
    /\b(?:gpay|googlepay|phonepe|paytm|bhim|netbanking)\s*(?:se\s*pay\s*kiya|kar\s*diya|se\s*bhej\s*diya|done|kiya)\b/i,
    /\b(?:payment|pay)\s*(?:check\s*karo|check\s*kijiye|aaya\s*kya|status\s*kya\s*hai|update\s*hua|received\s*hua)\b/i,
    /\b(?:paise\s*cut\s*gaye|paise\s*kat\s*gaye|money\s*deducted)\b/i
  ];

  return claimPatterns.some(rx => rx.test(t));
}

export function isMyNumbersQuery(text) {
  if (!text || typeof text !== 'string') return false;
  const t = text.trim().toLowerCase();

  const patterns = [
    /\b(?:mere|mera|meri|apna|apne)\s*(?:kitne|kaun\s*sa|konsa|konse|kaunse|kya)\s*(?:number|numbers)\b/i,
    /\b(?:mere|mera|meri)\s*(?:number|numbers|order|orders|upc)?(?:\s*(?:ka|ke|ki))?\s*(?:status|batao|dikhao|bhejo|check\s*karo|kya\s*hai|list|kab\s*aayega)\b/i,
    /\b(?:which|what|how\s*many)\s*(?:are\s*my|is\s*my|numbers?\s*do\s*i\s*have)\b/i,
    /\b(?:my\s*numbers?|my\s*orders?|my\s*upc|order\s*status|upc\s*status)\b/i,
    /\b(?:check|track)\s*(?:my\s*)?(?:order|upc|number)\b/i,
    /\b(?:mere\s*kitne\s*order|mere\s*orders)\b/i
  ];

  return patterns.some(rx => rx.test(t));
}

export function isCancellationOrRefundQuery(text) {
  if (!text || typeof text !== 'string') return false;
  const t = text.trim().toLowerCase();
  const patterns = [
    /\b(?:cancel|cancellation|cancelling|cancelled|canceld|cancle)\b/i,
    /\b(?:refund|refunds|refunding|refunded)\b/i,
    /\b(?:money\s*back|return\s*money|paisa\s*wapas|paise\s*wapas|rupaye\s*wapas|paise\s*lautao|paisa\s*lautao)\b/i,
    /\b(?:order\s*radd|radd\s*karo|radd\s*karna|radd\s*kardo)\b/i
  ];
  return patterns.some(rx => rx.test(t));
}

export function isNumberOwnershipConfirmationQuery(text) {
  if (!text || typeof text !== 'string') return false;
  const t = text.trim().toLowerCase();

  const patterns = [
    /\b(?:mera\s*number\s*hai\s*na|confirm\s*hai\s*na.*mera\s*number|mera\s*number\s*confirm\s*hai)\b/i,
    /\b(?:is\s*this\s*my\s*number|is\s*my\s*number\s*confirmed)\b/i
  ];

  return patterns.some(rx => rx.test(t));
}

export function isUpcInquiry(text) {
  if (!text || typeof text !== 'string') return false;
  const t = text.trim().toLowerCase();
  const patterns = [
    /\bu[\s.-]*p[\s.-]*c\b/i,
    /\bupc\w*/i,
    /\b(?:porting\s*code|unique\s*porting\s*code|port\s*code)\b/i,
    /(?:यूपीसी|यू\.पी\.सी|યુપીસી|यूपीसी\s*कोड)/i,
    /\b(?:mera|my|hamara|apna)\s*(?:upc|porting\s*code|code)\b/i,
    /\b(?:send|give|bhejo|bhejna|share|batao|provide|generate)\s*(?:the\s*)?(?:upc|code)\b/i,
    /\b(?:upc|code)\s*(?:bhejo|bhejna|batao|chahiye|de\s*do|dedo|send\s*karo|share\s*karo)\b/i
  ];
  return patterns.some(rx => rx.test(t));
}

// ─────────────────────────────────────────────────────────────────
// MAIN EXPORT
// ─────────────────────────────────────────────────────────────────
export function isCustomSoftwareQuery(text, history = []) {
  if (!text || typeof text !== 'string') return false;
  const t = text.trim().toLowerCase();

  const patterns = [
    /\bdevora(?:aa)?\b/i,
    /\b(?:custom\s*software|software\s*development|software\s*(?:banwan?[ai]|banan?[ai]|develop|engineer|solution|service)s?)\b/i,
    /\b(?:whatsapp\s*(?:bot|chatbot|interface|automation|crm|team\s*inbox|inbox)|vendor\s*bot|customer\s*bot|ai\s*bot|support\s*bot)\b/i,
    /\b(?:custom\s*website|website\s*(?:development|design|banwan?[ai]|banan?[ai]|develop)|web\s*app|web\s*application|digital\s*storefront|ecommerce\s*website)\b/i,
    /\b(?:chrome\s*extension|browser\s*extension|price\s*scraper|extension\s*(?:banwan?[ai]|banan?[ai]|development|developer))\b/i,
    /\b(?:business\s*automation|workflow\s*automation|automation\s*in\s*business|sheets\s*automation|process\s*automation|zero-touch\s*pipeline)\b/i,
    /\b(?:custom\s*crm|bespoke\s*crm|crm\s*development|erp\s*development|management\s*system)\b/i,
    /\b(?:waveconnect|chatwoot)\b/i,
    /\b(?:bot|chatbot|website|software|automation|crm|extension)\s*(?:bhi\s*)?(?:banate|bana\s*sakte|banwan?[ai]|banan?[ai]|chahiye|develop|provide)\b/i,
    /\b(?:bana\s*(?:te|sakoge|denge)|develop\s*karte)\s*(?:ho|hai)?\s*(?:kya)?\s*(?:software|website|bot|automation|extension)\b/i,
    /\b(?:automated\s*softwares?|automation\s*software|ai\s*(?:software|solution|system|integration)s?)\b/i,
    /\b(?:i\s*want\s*to\s*know\s*more\s*about\s*ai|know\s*more\s*about\s*ai\s*and\s*custom\s*software)\b/i
  ];

  if (patterns.some(rx => rx.test(t))) return true;

  // Contextual check: If recent history discussed software/devora and user asks follow-up questions
  const hasSoftwareContext = (history && Array.isArray(history)) && history.slice(-4).some(h => isCustomSoftwareQuery(h.text || ''));
  if (hasSoftwareContext) {
    const isSoftwareFollowUp = /\b(what\s*can\s*you\s*do|what\s*can\s*you\s*do\s*for\s*(?:my\s*)?business|help\s*my\s*business|how\s*can\s*you\s*help|how\s*does\s*it\s*work|features?|details?|examples?|demos?|portfolio|kya\s*kya\s*kar\s*sakte|kaise\s*kaam\s*karta|batao|explain|services?)\b/i.test(t);
    const has10Digit = extract10DigitNumber(text);
    if (isSoftwareFollowUp && !has10Digit) {
      return true;
    }
  }

  return false;
}

export function isCustomSoftwareQuoteQuery(text, history = []) {
  if (!text || typeof text !== 'string') return false;
  const t = text.trim().toLowerCase();

  const isExplicitSoftwareQuote = (
    /\b(?:software|bot|chatbot|website|automation|crm|extension|app|interface|devora|solution)\b/i.test(t) &&
    /\b(?:quote|quotation|pricing|charges?|estimate|budget|kharche?|fees?|price|cost|rate|kitna\s*(?:lagega|hoga|lega|padega|charge|paisa|rupaye?)|kya\s*(?:charge|cost|rate|price)\s*hai)\b/i.test(t)
  );

  if (isExplicitSoftwareQuote) return true;

  // Contextual check: If recent history discussed software/devora and user asks for quote/pricing without giving a 10-digit number
  const hasSoftwareContext = (history && Array.isArray(history)) && history.slice(-4).some(h => isCustomSoftwareQuery(h.text || ''));
  if (hasSoftwareContext) {
    const isAskingPrice = /\b(?:quote|quotation|pricing|charges?|estimate|budget|kharche?|fees?|price|cost|rate|kitna\s*(?:lagega|hoga|charge|kharcha)|kitne\s*me)\b/i.test(t);
    const has10Digit = extract10DigitNumber(text);
    if (isAskingPrice && !has10Digit) {
      return true;
    }
  }

  return false;
}

export function isBroadCustomSoftwareInquiry(text) {
  if (!text || typeof text !== 'string') return false;
  const t = text.trim().toLowerCase();
  const broadPatterns = [
    /\b(?:kya\s*(?:kya|hai|services?|provide|banate|karte)|services?|offerings?|what\s*(?:do\s*you|can\s*you|services?|is)|tell\s*me\s*about|details?|jaankari|janna\s*hai|explain)\b/i,
    /\b(?:banate\s*ho|bana\s*sakte|kar\s*sakte|possible\s*hai|provide\s*karte|options?)\b/i,
    /\b(?:devora|devoraaa)\b/i,
    /^(?:custom\s*software|software|whatsapp\s*bot|vendor\s*bot|automation|chrome\s*extension|website)\??$/i,
    /\b(?:what\s*can\s*you\s*do\s*for\s*(?:my\s*)?business|what\s*can\s*you\s*do|how\s*can\s*you\s*help\s*(?:my\s*)?business)\b/i,
    /\bi\s*want\s*to\s*know\s*more\s*about\s*ai/i
  ];
  return broadPatterns.some(rx => rx.test(t));
}

export function getCustomSoftwareQuoteHandoff(lang) {
  if (lang === 'English') {
    return "Custom software, AI bot, and automation pricing is tailored based on the exact scope, features, and scale of your project. 💼\n\nI am transferring your chat directly to our technical solutions team / executive. They will connect with you here shortly to understand your requirements and share a customized quote and timeline! 👨‍💻\n\nIn the meantime, feel free to share any specific features, workflows, or ideas you have in mind! 😊";
  } else if (lang === 'Hindi') {
    return "कस्टम सॉफ्टवेयर, AI बॉट्स और बिजनेस ऑटोमेशन की कीमत आपके प्रोजेक्ट के सटीक स्कोप, फीचर्स और आवश्यकताओं के आधार पर तय की जाती है। 💼\n\nमैं आपकी चैट सीधे हमारी टेक्निकल सॉल्यूशंस टीम / एग्जीक्यूटिव को ट्रांसफर कर रही हूँ, वे जल्द ही आपसे यहाँ संपर्क करेंगे और आपकी रिक्वायरमेंट समझकर एक कस्टमाइज्ड कोट (Quote) व टाइमलाइन शेयर करेंगे! 👨‍💻\n\nतब तक यदि आप अपने प्रोजेक्ट से जुड़े कोई खास फीचर्स या वर्कफ़्लो बताना चाहें, तो यहाँ लिख सकते हैं! 😊";
  } else if (lang === 'Gujarati') {
    return "કસ્ટમ સૉફ્ટવેર, AI બોટ્સ અને ઓટોમેશન સોલ્યુશન્સનું પ્રાઇસિંગ પ્રોજેક્ટના સ્કોપ અને જરૂરિયાતો મુજબ નક્કી કરવામાં આવે છે. 💼\n\nહું તમારી ચેટ સીધી અમારા ટેકનિકલ સોલ્યુશન્સ એક્ઝિક્યુટિવ / એન્જિનિયરિંગ ટીમને ટ્રાન્સફર કરી રહી છું, તેઓ ટૂંક સમયમાં તમારી સાથે અહીં જોડાશે અને કસ્ટમ ક્વોટ શેર કરશે! 👨‍💻\n\nત્યાં સુધી તમારા પ્રોજેક્ટ વિશે કોઈ ચોક્કસ જરૂરિયાત હોય તો અહીં શેર કરી શકો છો! 😊";
  } else if (lang === 'Marathi') {
    return "कस्टम सॉफ्टवेअर, AI बॉट्स आणि बिझनेस ऑटोमेशनचे प्रायसिंग प्रोजेक्टच्या नेमक्या व्याप्ती आणि आवश्यकतांवर आधारित असते. 💼\n\nमी तुमची चॅट थेट आमच्या टेक्निकल सोल्यूशन्स एक्झिक्युटिव्ह / टीमकडे ट्रान्सफर करत आहे, ते लवकरच तुमच्याशी येथे संपर्क साधतील आणि सविस्तर कोट (Quote) शेअर करतील! 👨‍💻\n\nतोपर्यंत तुमच्या प्रोजेक्टबद्दल काही विशिष्ट आवश्यकता असल्यास तुम्ही इथे सांगू शकता! 😊";
  } else {
    // Hinglish
    return "Hamare custom software, AI bots aur business automation solutions ka pricing project ke exact scope, features aur scale ke hisaab se customized hota hai. 💼\n\nMain aapki chat seedha hamare technical solutions executive / engineering team ko transfer kar rahi hoon, wo jald hi aapse yahan connect karke aapke project ki requirements discuss karenge aur tailored quote share karenge! 👨‍💻\n\nTab tak agar aapke project se related koi specific feature, reference ya workflow ho, toh aap yahan share kar sakte hain! 😊";
  }
}

export function scrubDevoraName(text) {
  if (!text || typeof text !== 'string') return text;
  return text
    .replace(/\bdevora(?:aa)?\.page\b/gi, 'numberwale.com/custom-solutions')
    .replace(/\b(?:devora\s*tech|devora\s*solutions|devora)\b/gi, 'Numberwale Tech Solutions')
    .replace(/\bdevora\b/gi, 'Numberwale Tech Solutions')
    .replace(/Numberwale Tech Solutions\s+(?:and|aur|और|અને|आणि)\s+Numberwale Tech Solutions/gi, 'Numberwale Tech Solutions')
    .replace(/\bNumberwale Tech Solutions\s+Numberwale Tech Solutions\b/gi, 'Numberwale Tech Solutions');
}

export function getCustomSoftwareExplanation(lang, customerTitle = '') {
  if (lang === 'English') {
    return `Through **Numberwale Tech Solutions**, we engineer cutting-edge AI systems, bespoke software, and end-to-end business automations! 🚀\n\n` +
      `Here is what we build and provide:\n\n` +
      `🤖 **1. AI-Powered WhatsApp & Messaging Bots:**\n` +
      `• *Customer Support Bot:* 24/7 autonomous replies (<5s response time), live catalog search, FAQs, and instant human handoff.\n` +
      `• *Vendor & Supplier Bot:* Automated quote polling (RFQ), multi-vendor price comparison, and purchase order broadcasts via WhatsApp.\n` +
      `• *WhatsApp Team Inbox (WaveConnect):* Manage 50+ sales & support agents on a single official WhatsApp number with ZERO per-seat license costs.\n\n` +
      `🌐 **2. Custom Websites & Full-Stack Web Apps:**\n` +
      `• High-performance digital storefronts, e-commerce platforms, and SaaS web apps (Next.js & React 19).\n` +
      `• Atomic inventory management preventing overselling on flash drops, integrated with UPI/Card payment gateways.\n\n` +
      `⚡ **3. End-to-End Business Automation:**\n` +
      `• Eliminate manual spreadsheets with self-running operational pipelines.\n` +
      `• Instant PDF Invoices sent automatically on WhatsApp within 2 seconds.\n` +
      `• 2-way live sync between WhatsApp, Google Sheets, CRM, and ERP with dispatch alerts.\n\n` +
      `🗄️ **4. Custom Software & Bespoke CRM:**\n` +
      `• Tailor-made CRM, ERP, and inventory management systems built around your exact business workflows.\n` +
      `• 100% sovereign ownership with ZERO recurring monthly per-user software fees.\n\n` +
      `🧩 **5. Chrome Extensions & Web Scrapers:**\n` +
      `• Real-time multi-platform price scrapers (e.g., comparing Amazon, Flipkart, Croma).\n` +
      `• 1-click web-to-CRM data entry and workflow automation tools.\n\n` +
      `What kind of system, bot, or automation are you looking to build for your business? Please share your requirements! 😊`;
  } else if (lang === 'Hindi') {
    return `हम **Numberwale Tech Solutions** के माध्यम से कटिंग-एज AI सिस्टम्स, कस्टम सॉफ्टवेयर और सम्पूर्ण बिजनेस ऑटोमेशन तैयार करते हैं! 🚀\n\n` +
      `आपके बिजनेस के लिए हम ये सभी समाधान प्रदान करते हैं:\n\n` +
      `🤖 **1. WhatsApp AI कस्टमर और वेंडर बॉट्स:**\n` +
      `• *कस्टमर सपोर्ट बॉट:* 24/7 त्वरित उत्तर (<5 सेकंड रिस्पॉन्स), कैटलॉग सर्च, FAQs और ऑटोमेटेड लीड क्वालिफिकेशन।\n` +
      `• *वेंडर बॉट:* WhatsApp पर वेंडर्स से कोट्स मंगाना, लाइव प्राइस कम्पेरिजन और PO ब्रॉडकास्ट।\n` +
      `• *WhatsApp टीम इनबॉक्स (WaveConnect):* एक ही ऑफिशियल WhatsApp नंबर पर 50+ एजेंट्स का मैनेजमेंट, वो भी बिना किसी प्रति-यूजर मासिक लाइसेंस फीस के!\n\n` +
      `🌐 **2. कस्टम वेबसाइट्स और वेब ऐप्स:**\n` +
      `• हाई-स्पीड डिजिटल स्टोरफ्रंट्स और SaaS पोर्टल्स (Next.js & React 19)।\n` +
      `• एटॉमिक ई-कॉमर्स विथ जीरो-ओवरसेल प्रोटेक्शन और डायरेक्ट UPI / पेमेंट गेटवे इंटीग्रेशन।\n\n` +
      `⚡ **3. एंड-टू-एंड बिजनेस ऑटोमेशन:**\n` +
      `• मैनुअल एक्सेल/गूगल शीट्स के झंझट को खत्म करके ऑटोमेटेड पाइपलाइन्स।\n` +
      `• WhatsApp पर मात्र 2 सेकंड में ब्रांडेड GST इनवॉइस PDF ऑटो-जनरेट होकर सेंड।\n` +
      `• शीट्स, CRM और ERP के बीच 2-वे रियल-टाइम सिंक और डिस्पैच अलर्ट्स।\n\n` +
      `🗄️ **4. कस्टम सॉफ्टवेयर और बेस्पोक CRM:**\n` +
      `• आपके बिजनेस वर्कफ़्लो के अनुसार खास तैयार CRM/ERP और इन्वेंट्री सिस्टम।\n` +
      `• कोई मासिक प्रति-सीट SaaS शुल्क नहीं, आपका डेटा और सिस्टम पूरी तरह से आपका!\n\n` +
      `🧩 **5. क्रोम एक्सटेंशन्स और वेब स्क्रेपर्स:**\n` +
      `• रियल-टाइम मल्टी-स्टोर प्राइस स्क्रेपर (Amazon, Flipkart, Croma से लाइव प्राइस कम्पेरिजन)।\n` +
      `• 1-क्लिक वेब-टू-CRM फॉर्म ऑटोफिल एक्सटेंशन्स।\n\n` +
      `आप अपने बिजनेस के लिए किस तरह का सॉल्यूशन या ऑटोमेशन एक्सप्लोर करना चाहते हैं? अपनी आवश्यकताएं शेयर करें! 😊`;
  } else if (lang === 'Gujarati') {
    return `અમે **Numberwale Tech Solutions** દ્વારા આધુનિક AI સિસ્ટમ્સ, કસ્ટમ સૉફ્ટવેર અને સંપૂર્ણ બિઝનેસ ઓટોમેશન પ્રદાન કરીએ છીએ! 🚀\n\n` +
      `તમારા વ્યવસાય માટે અમે નીચે મુજબના સોલ્યુશન્સ ઉપલબ્ધ કરાવીએ છીએ:\n\n` +
      `🤖 **1. WhatsApp AI કસ્ટમર અને વેન્ડર બોટ્સ:**\n` +
      `• *કસ્ટમર સપોર્ટ બોટ:* 24/7 તાત્કાલિક જવાબો (<5 સેકન્ડ), કેટલોગ સર્ચ અને સપોર્ટ.\n` +
      `• *વેન્ડર બોટ:* WhatsApp પર વેન્ડર્સ પાસેથી ક્વોટ્સ મંગાવવા અને ભાવની સરખામણી.\n` +
      `• *WhatsApp ટીમ ઇનબોક્સ (WaveConnect):* એક જ WhatsApp નંબર પર 50+ એજન્ટ્સનું મેનેજમેન્ટ, કોઈ માસિક એજન્ટ ફી વગર!\n\n` +
      `🌐 **2. કસ્ટમ વેબસાઇટ્સ અને વેબ એપ્સ:**\n` +
      `• હાઇ-સ્પીડ ડિજિટલ સ્ટોરફ્રન્ટ્સ અને ઈ-કોમર્સ પ્લેટફોર્મ્સ (Next.js & React 19).\n` +
      `• ડાયરેક્ટ UPI અને પેમેન્ટ ગેટવે ઇન્ટિગ્રેશન.\n\n` +
      `⚡ **3. બિઝનેસ ઓટોમેશન:**\n` +
      `• મેન્યુઅલ એક્સેલ વર્કફ્લો બંધ કરીને ઑટોમેટેડ પાઇપલાઇન્સ.\n` +
      `• WhatsApp પર 2 સેકન્ડમાં બ્રાન્ડેડ GST ઇનવોઇસ PDF જનરેશન.\n\n` +
      `🗄️ **4. કસ્ટમ સૉફ્ટવેર અને CRM:**\n` +
      `• તમારા બિઝનેસ મુજબ તૈયાર CRM / ERP અને ઇન્વેન્ટરી સિસ્ટમ.\n\n` +
      `🧩 **5. ક્રોમ એક્સ્ટેન્શન્સ:**\n` +
      `• મલ્ટી-પ્લેટફોર્મ પ્રાઇસ સ્ક્રેપર્સ (Amazon, Flipkart) અને વેબ ઓટોમેશન.\n\n` +
      `તમારે તમારા બિઝનેસ માટે કયા પ્રકારનું સોલ્યુશન બનાવવું છે? તમારી જરૂરિયાત જણાવો! 😊`;
  } else if (lang === 'Marathi') {
    return `आम्ही **Numberwale Tech Solutions** द्वारे अत्याधुनिक AI सिस्टीम्स, कस्टम सॉफ्टवेअर आणि संपूर्ण बिझनेस ऑटोमेशन तयार करतो! 🚀\n\n` +
      `तुमच्या व्यवसायासाठी आम्ही हे सर्व सोल्यूशन्स पुरवतो:\n\n` +
      `🤖 **1. WhatsApp AI कस्टमर आणि व्हेंडर बॉट्स:**\n` +
      `• *कस्टमर सपोर्ट बॉट:* 24/7 तात्काळ उत्तरे (<5 सेकंद), कॅटलॉग सर्च आणि सपोर्ट.\n` +
      `• *व्हेंडर बॉट:* WhatsApp वर व्हेंडर्सकडून कोट्स मागवणे आणि किमतींची तुलना करणे.\n` +
      `• *WhatsApp टीम इनबॉक्स (WaveConnect):* एकाच WhatsApp नंबरवर 50+ एजंट्सचे व्यवस्थापन, शून्य पर-युझर लायसन्स फीसह!\n\n` +
      `🌐 **2. कस्टम वेबसाइट्स आणि वेब ॲप्स:**\n` +
      `• हाय-स्पीड डिजिटल स्टोअरफ्रंट्स आणि ई-कॉमर्स प्लॅटफॉर्म्स (Next.js & React 19).\n` +
      `• ॲटॉमिक इन्व्हेंटरी मॅनेजमेंट आणि UPI / पेमेंट गेटवे इंटिग्रेशन.\n\n` +
      `⚡ **3. एंड-टू-एंड बिझनेस ऑटोमेशन:**\n` +
      `• मॅन्युअल एक्सेल/शीट्स बंद करून ऑटोमेटेड वर्कफ्लो.\n` +
      `• WhatsApp वर 2 सेकंदात ब्रँडेड GST इनव्हॉइस PDF ऑटो-जनरेट होऊन पाठवणे.\n\n` +
      `🗄️ **4. कस्टम सॉफ्टवेअर आणि CRM:**\n` +
      `• तुमच्या बिझनेसच्या गरजेनुसार टेलर-मेड CRM/ERP आणि इन्व्हेंटरी सिस्टीम.\n\n` +
      `🧩 **5. क्रोम एक्सटेंशन्स आणि वेब स्क्रॅपर्स:**\n` +
      `• Amazon, Flipkart, Croma वरून लाईव्ह प्राईस स्क्रॅपिंग आणि फॉर्म ऑटोफिल.\n\n` +
      `तुम्हाला तुमच्या व्यवसायासाठी कोणत्या प्रकारचे सोल्यूशन बनवायचे आहे? तुमची रिक्वायरमेंट सांगा! 😊`;
  } else {
    // Hinglish
    return `Hum **Numberwale Tech Solutions** ke through cutting-edge AI systems, custom software aur complete business automation build karte hain! 🚀\n\n` +
      `Aapke business ke liye hum yeh sab provide kar sakte hain:\n\n` +
      `🤖 **1. WhatsApp AI Customer & Vendor Bots:**\n` +
      `• *Customer Support Bot:* 24/7 instant replies (<5s response), catalog search, FAQ, aur lead qualification.\n` +
      `• *Vendor Bot:* WhatsApp par hi vendors se quotes mangwana, live price comparison, aur PO broadcast.\n` +
      `• *WhatsApp Team Inbox (WaveConnect):* Ek hi official WhatsApp number par 50+ agents ko manage karein, zero per-agent license fee ke saath!\n\n` +
      `🌐 **2. Custom Websites & Full-Stack Web Apps:**\n` +
      `• High-speed digital storefronts aur SaaS portals (Next.js & React 19 architecture).\n` +
      `• Atomic E-Commerce with zero-oversell stock protection aur instant UPI/Payment gateway sync.\n\n` +
      `⚡ **3. End-to-End Business Automation:**\n` +
      `• Manual Excel/Sheets ko band karke automated self-running pipelines.\n` +
      `• WhatsApp par instant PDF Invoices (2 seconds me branded GST invoice send).\n` +
      `• Multi-warehouse inventory sync aur automated courier dispatch alerts.\n\n` +
      `🗄️ **4. Custom Software & Bespoke CRM:**\n` +
      `• Aapke business workflow ke hisaab se tailor-made CRM/ERP aur inventory management.\n` +
      `• Zero monthly per-user SaaS license fees! Complete sovereign data control.\n\n` +
      `🧩 **5. Chrome Extensions & Web Scrapers:**\n` +
      `• Real-time multi-store price scraper (Amazon, Flipkart, Croma auto-compare).\n` +
      `• 1-Click web-to-CRM form autofill extensions.\n\n` +
      `Aapko apne business ke liye kis type ka system ya automation build karwana hai? Aap apni requirements share karein! 😊`;
  }
}

export function isGstNumberQuery(message) {
  if (!message || typeof message !== 'string') return false;
  const msg = message.toLowerCase().trim();

  // Explicit keywords: gstin, gst number, gst no, gst details, company gst, gst certificate
  if (/\b(?:gstin|gst\s*(?:no|num|number|certificate|details|id|code))\b/i.test(msg)) {
    return true;
  }
  // Questions like: "aapka gst kya hai", "what is your gst", "send your gst", "gst batao", "gst do", "gst number please"
  if (/\bgst\b/i.test(msg) && /\b(?:kya\s*hai|what\s*is|bhejo|do|dijiye|share|send|give|provide|batao|bataiye|chahiye)\b/i.test(msg) && !/\b(?:invoice|bill|receipt|report)\b/i.test(msg)) {
    return true;
  }
  return false;
}

export function getGstNumberExplanation(lang, rawName) {
  const name = cleanCustomerName(rawName);
  let greeting = '';
  if (name) {
    greeting = ` ${getCustomerTitle(name, lang)}`;
  }

  if (lang === 'English') {
    return `Hello${greeting}! 😊\n\n` +
      `Here are the official tax & GST registration details for Numberwale:\n\n` +
      `• *GSTIN (GST Number):* 27BQXPS4248A1ZE\n` +
      `• *PAN Number:* BQXPS4248A\n` +
      `• *Registered Entity:* Numberwale / Numberwale Tech Solutions\n` +
      `• *Registered Office:* Office No. 005, Bldg No. 12-B, Sangeet Complex, Jesal Park, Bhayandar (East), Thane, Maharashtra 401105\n\n` +
      `📄 *Note:* Every order at Numberwale comes with an official 18% GST Tax Invoice, allowing business clients to claim 100% Input Tax Credit (ITC).\n\n` +
      `Would you like to book a VIP mobile number with your company's GST billing, or need help finding a specific number?`;
  } else if (lang === 'Hindi') {
    return `नमस्ते${greeting}! 😊\n\n` +
      `Numberwale के आधिकारिक GST और टैक्स रजिस्ट्रेशन विवरण निम्नलिखित हैं:\n\n` +
      `• *GSTIN (GST नंबर):* 27BQXPS4248A1ZE\n` +
      `• *PAN नंबर:* BQXPS4248A\n` +
      `• *पंजीकृत नाम:* Numberwale / Numberwale Tech Solutions\n` +
      `• *पंजीकृत कार्यालय:* ऑफिस नंबर 005, बिल्डिंग 12-B, संगीत कॉम्प्लेक्स, जेसल पार्क, भायंदर (ईस्ट), ठाणे, महाराष्ट्र 401105\n\n` +
      `📄 *सूचना:* Numberwale पर हर खरीदारी के साथ पक्का 18% GST टैक्स इनवॉइस मिलता है, जिससे आप अपने बिज़नेस के लिए Input Tax Credit (ITC) आसानी से क्लेम कर सकते हैं।\n\n` +
      `क्या आप अपने कंपनी GST बिलिंग के साथ कोई VIP नंबर बुक करना चाहते हैं, या किसी पसंदीदा नंबर की तलाश में हैं?`;
  } else if (lang === 'Gujarati') {
    return `નમસ્તે${greeting}! 😊\n\n` +
      `Numberwale ની અધિકૃત GST અને ટેક્સ વિગતો નીચે મુજબ છે:\n\n` +
      `• *GSTIN (GST નંબર):* 27BQXPS4248A1ZE\n` +
      `• *PAN નંબર:* BQXPS4248A\n` +
      `• *રજિસ્ટર્ડ નામ:* Numberwale / Numberwale Tech Solutions\n` +
      `• *રજિસ્ટર્ડ ઓફિસ:* ભાયંદર (ઇસ્ટ), થાણે, મહારાષ્ટ્ર 401105\n\n` +
      `📄 દરેક ઓર્ડર સાથે અધિકૃત 18% GST ઇનવોઇસ આપવામાં આવે છે, જેથી તમે બિઝનેસ માટે ITC ક્લેમ કરી શકો.\n\n` +
      `શું તમારે કંપની GST બિલિંગ સાથે કોઈ VIP નંબર બુક કરવો છે?`;
  } else if (lang === 'Marathi') {
    return `नमस्कार${greeting}! 😊\n\n` +
      `Numberwale चे अधिकृत GST आणि कर नोंदणी तपशील खालीलप्रमाणे आहेत:\n\n` +
      `• *GSTIN (GST नंबर):* 27BQXPS4248A1ZE\n` +
      `• *PAN नंबर:* BQXPS4248A\n` +
      `• *नोंदणीकृत नाव:* Numberwale / Numberwale Tech Solutions\n` +
      `• *नोंदणीकृत कार्यालय:* भाईंदर (पूर्व), ठाणे, महाराष्ट्र 401105\n\n` +
      `📄 Numberwale वरील प्रत्येक खरेदीवर अधिकृत 18% GST टॅक्स इनव्हॉइस मिळते, ज्याद्वारे तुम्ही ITC चा लाभ घेऊ शकता.\n\n` +
      `तुम्हाला कंपनीच्या GST बिलिंगसह एखादा VIP नंबर बुक करायचा आहे का?`;
  } else {
    // Hinglish
    return `Namaste${greeting}! 😊\n\n` +
      `Hamare official tax & GST registration details yeh hain:\n\n` +
      `• *GSTIN (GST Number):* 27BQXPS4248A1ZE\n` +
      `• *PAN Number:* BQXPS4248A\n` +
      `• *Registered Entity:* Numberwale / Numberwale Tech Solutions\n` +
      `• *Registered Office:* Office No. 005, Bldg No. 12-B, Sangeet Complex, Jesal Park, Bhayandar (East), Thane, Maharashtra 401105\n\n` +
      `📄 *Note:* Numberwale par har order ke sath 100% official 18% GST tax invoice milta hai, jisse aap apne business ke liye Input Tax Credit (ITC) claim kar sakte hain.\n\n` +
      `Aapko company GST billing ke sath koi VIP number book karna hai, ya kisi specific pattern ka number dekh rahe hain?`;
  }
}

export async function runAgent(opts) {
  const userMessage = opts.userMessage;
  const customerContext = opts.customerContext || {};
  const page = opts.page || 1;
  const detectedLang = detectLanguage(userMessage, customerContext.language || 'English');
  customerContext.language = detectedLang;
  const lang = detectedLang;
  const history = (customerContext && customerContext.history) || [];
  customerContext.gender = resolveCustomerGender(userMessage, history, customerContext.gender);

  // ── CRM Fast Intercept 0: Cancellation or Refund Inquiry / Request ──
  if (isCancellationOrRefundQuery(userMessage)) {
    console.log(`[Agent] 🚨 Fast Intercept: Cancellation/Refund request detected for ${customerContext.phone || 'customer'}`);
    let cancelReply = '';
    if (lang === 'English') {
      cancelReply = "Your request has been noted. For order cancellation and refund requests, your chat is being transferred to our support executive / human agent. Our team will connect with you here shortly. 👨‍💻\n\nIn the meantime, please let me know if you have any other query! 😊";
    } else if (lang === 'Hindi') {
      cancelReply = "आपकी request नोट कर ली गई है। ऑर्डर कैंसिलेशन और रिफंड के लिए आपकी चैट हमारे सपोर्ट एग्जीक्यूटिव / एजेंट को ट्रांसफर की जा रही है, हमारी टीम जल्द ही आपसे यहाँ संपर्क करेगी। 👨‍💻\n\nइसके अलावा अगर आपकी कोई और query हो तो कृपया बताएं! 😊";
    } else if (lang === 'Gujarati') {
      cancelReply = "તમારી વિનંતી નોંધી લેવામાં આવી છે. ઓર્ડર રદ કરવા અને રિફંડ માટે તમારી ચેટ અમારા સપોર્ટ એક્ઝિક્યુટિવ / એજન્ટને ટ્રાન્સફર કરવામાં આવી રહી છે, અમારી ટીમ ટૂંક સમયમાં તમારી સાથે અહીં જોડાશે. 👨‍💻\n\nઆ સિવાય જો તમારો કોઈ અન્ય પ્રશ્ન હોય તો કૃપા કરીને જણાવો! 😊";
    } else if (lang === 'Marathi') {
      cancelReply = "तुमची विनंती नोंदवून घेतली आहे. ऑर्डर रद्द करणे आणि परताव्यासाठी (रिफंड) तुमची चॅट आमच्या सपोर्ट एक्झिक्युटिव्ह / एजंटकडे ट्रान्सफर केली जात आहे, आमची टीम लवकरच तुमच्याशी येथे संपर्क साधेल. 👨‍💻\n\nयाव्यतिरिक्त तुमची काही शंका असल्यास कृपया सांगा! 😊";
    } else {
      cancelReply = "Aapka request note kar liya gaya hai. Order cancellation aur refund ke liye aapki chat hamare support executive / human agent ko transfer ki ja rahi hai, hamari team jald hi aapse yahan connect karegi. 👨‍💻\n\nIske alawa agar aapki koi aur query ho toh kripya batayein! 😊";
    }

    return {
      reply: cancelReply,
      conversationalIntro: cancelReply,
      searchJSON: null,
      model: 'cancellation-refund-guard',
      escalate: true,
      escalateReason: 'Customer requested order cancellation / refund'
    };
  }

  // ── CRM Fast Intercept 0.1: Custom Software / AI Solutions Pricing or Quote Request ──
  if (isCustomSoftwareQuoteQuery(userMessage, history)) {
    console.log(`[Agent] 💼 Fast Intercept: Custom Software Quote / Pricing request detected for ${customerContext.phone || 'customer'}`);
    const quoteHandoffReply = getCustomSoftwareQuoteHandoff(lang);
    return {
      reply: quoteHandoffReply,
      conversationalIntro: quoteHandoffReply,
      searchJSON: null,
      model: 'custom-software-quote-guard',
      escalate: true,
      escalateReason: 'Customer requested quote/pricing for Custom Software / AI Solutions'
    };
  }

  // ── CRM Fast Intercept 0.2: Broad Custom Software / Devora / Automation Inquiries ──
  if (isCustomSoftwareQuery(userMessage, history) && !extract10DigitNumber(userMessage) && isBroadCustomSoftwareInquiry(userMessage)) {
    console.log(`[Agent] 🚀 Fast Intercept: Broad Custom Software / Devora Inquiry for ${customerContext.phone || 'customer'}`);
    const explanationReply = getCustomSoftwareExplanation(lang, customerContext.name || '');
    return {
      reply: explanationReply,
      conversationalIntro: explanationReply,
      searchJSON: null,
      model: 'custom-software-info-guard',
      escalate: false
    };
  }

  // ── CRM Fast Intercept 0.3: Customer asking for Company GST Number / GSTIN ──
  if (isGstNumberQuery(userMessage) && !extract10DigitNumber(userMessage)) {
    console.log(`[Agent] 🏛️ Fast Intercept: GST Number query for ${customerContext.phone || 'customer'}`);
    const gstReply = getGstNumberExplanation(lang, customerContext.name || '');
    return {
      reply: gstReply,
      conversationalIntro: gstReply,
      searchJSON: null,
      model: 'gst-number-guard',
      escalate: false
    };
  }

  // ── Fast Intercept 0.4: Clearly unrelated requests (letters, jokes, "where am I") ──
  if (isObviousOffTopicQuery(userMessage) && !isCustomSoftwareQuery(userMessage, [])) {
    console.log(`[Agent] 🚧 Fast Intercept: Off-topic request from ${customerContext.phone || 'customer'}`);
    const offTopicReply = getOffTopicReply(lang);
    return { reply: offTopicReply, conversationalIntro: offTopicReply, searchJSON: null, model: 'off-topic-guard', escalate: false };
  }

  // Check if current user message shares DOB
  const parsedDOB = parseDOB(userMessage);
  if (parsedDOB) {
    customerContext.dob = parsedDOB.dobStr;
    customerContext.birthNumber = parsedDOB.birthNumber;
    customerContext.lifePathNumber = parsedDOB.lifePathNumber;
    customerContext.justSharedDOB = true;
  }

  // Check if message inquires about a specific 10-digit mobile number
  let detected10Digit = extract10DigitNumber(userMessage);
  if (!detected10Digit && history.length > 0) {
    const isRefToNum = /\b(book|buy|kharidna|price|rate|cost|available|upc|order|yes|haan|ha|bhejo|link|this|yeh|ye)\b/i.test(userMessage);
    if (isRefToNum) {
      // First scan previous user messages
      for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].role === 'user') {
          const pastNum = extract10DigitNumber(history[i].text);
          if (pastNum) {
            detected10Digit = pastNum;
            console.log(`[Agent] Carried forward 10-digit number ${detected10Digit} from user history.`);
            break;
          }
        }
      }
      // If not in user history, check bot history
      if (!detected10Digit) {
        for (let i = history.length - 1; i >= Math.max(0, history.length - 3); i--) {
          const pastNum = extract10DigitNumber(history[i].text);
          if (pastNum) {
            detected10Digit = pastNum;
            console.log(`[Agent] Carried forward 10-digit number ${detected10Digit} from bot history.`);
            break;
          }
        }
      }
    }
  }

  const officeStatus = (customerContext && customerContext.testOfficeStatus) ||
    (customerContext && customerContext.officeStatus) ||
    (await fetchOfficeStatusFromCRM().catch(() => getOfficeHoursStatus([])));
  customerContext.officeStatus = officeStatus;

  const calculateRemaining = (p) => {
    if (!p) return 24;
    if (p.processedAt) {
      const effectiveNow = (customerContext && customerContext.testNow) || (officeStatus && officeStatus.rawDate) || new Date();
      const calc = calculateWorkingHoursRemaining(p.processedAt, 24, officeStatus.activeHolidays || [], effectiveNow);
      return calc.remainingWorkingHours;
    }
    return p.remainingWorkingHours != null ? p.remainingWorkingHours : 24;
  };

  const activeOrders = customerContext.activeProducts || [];
  const pendingOrders = customerContext.pendingPaymentOrders || [];
  const pendingProds = customerContext.pendingPaymentProducts || [];

  if (detected10Digit) {
    const purchasedProd = activeOrders.find(p => p.number === detected10Digit);
    const pendingProd = pendingProds.find(p => p.number === detected10Digit) ||
      pendingOrders.find(o => (o.productMobileNumber || o.product?.mobileNumber || o.number) === detected10Digit);

    if (purchasedProd) {
      const accurateRemaining = calculateRemaining(purchasedProd);
      customerContext.targetProduct = {
        number: detected10Digit,
        isPurchasedByCustomer: true,
        orderNumber: purchasedProd.orderNumber || null,
        invoiceNumber: purchasedProd.invoiceNumber || null,
        pdfUrl: purchasedProd.pdfUrl || null,
        pdfFilename: purchasedProd.pdfFilename || null,
        upcStatus: purchasedProd.upcStatus || 'pending',
        upcCode: null,
        elapsedHours: purchasedProd.elapsedHours != null ? purchasedProd.elapsedHours : null,
        remainingWorkingHours: accurateRemaining,
        processedAt: purchasedProd.processedAt || null,
        deliveredAt: purchasedProd.deliveredAt || null,
        operator: purchasedProd.operator || null,
        formattedNumber: `${detected10Digit.slice(0, 5)} ${detected10Digit.slice(5)}`
      };
      console.log(`[Agent] Detected 10-digit number ${detected10Digit} is PURCHASED by customer! Status: ${purchasedProd.upcStatus}`);
    } else if (pendingProd) {
      const pNum = pendingProd.number || pendingProd.productMobileNumber || pendingProd.product?.mobileNumber || detected10Digit;
      customerContext.targetProduct = {
        number: pNum,
        isPendingPayment: true,
        orderNumber: pendingProd.orderNumber || null,
        total: pendingProd.total || null,
        paymentStatus: pendingProd.paymentStatus || 'pending',
        cartLink: `https://numberwale.com/cart-add/${pNum}`,
        formattedNumber: `${pNum.slice(0, 5)} ${pNum.slice(5)}`
      };
      console.log(`[Agent] Detected 10-digit number ${pNum} has PENDING PAYMENT in CRM! Order #${pendingProd.orderNumber}`);
    } else {
      const isInvoiceQuery = /\b(invoice|bill|receipt)\b/i.test(userMessage);
      if (isInvoiceQuery) {
        // Customer is asking for invoice of an unpurchased number: do not fetch catalog alternatives
        customerContext.targetProduct = {
          number: detected10Digit,
          notFound: true,
          isUnpurchasedByCustomer: true,
          formattedNumber: `${detected10Digit.slice(0, 5)} ${detected10Digit.slice(5)}`,
          alternativeProducts: []
        };
        console.log(`[Agent] Target number ${detected10Digit} for invoice inquiry is unpurchased by customer.`);
      } else {
        try {
          const prod = await fetchProductByNumber(detected10Digit);
          if (prod) {
            const subtotal = prod.price || prod.basePrice || 0;
            const totalWithGst = subtotal ? subtotal + Math.round(subtotal * 0.18) : null;
            customerContext.targetProduct = {
              number: prod.number,
              price: prod.price,
              basePrice: prod.basePrice,
              subtotal: subtotal,
              category: prod.category,
              totalWithGst: totalWithGst,
              formattedNumber: formatProductNumberForWhatsApp({ productMobileNumber: prod.number }),
              cartLink: `https://numberwale.com/cart-add/${prod.number}`
            };
            console.log(`[Agent] Injected targetProduct: ${prod.number} (Subtotal: ₹${subtotal}, Total with GST: ₹${totalWithGst})`);
          } else {
            // Number unavailable: run Classifier and Website Similarity Finder to locate genuine alternatives
            let alts = { category: { name: 'VIP Fancy Numbers', slug: 'unique-numbers' }, products: [], totalCount: 0, searchJSON: null };
            try {
              alts = await findAlternativeNumbers(detected10Digit, 5);
            } catch (altErr) {
              console.warn('[Agent] Error finding alternative numbers:', altErr.message);
            }

            customerContext.targetProduct = {
              number: detected10Digit,
              notFound: true,
              isUnpurchasedByCustomer: true,
              formattedNumber: `${detected10Digit.slice(0, 5)} ${detected10Digit.slice(5)}`,
              categoryName: alts.category?.name || 'VIP Fancy Numbers',
              categorySlug: alts.category?.slug || 'unique-numbers',
              alternativeProducts: alts.products || [],
              alternativeTotalCount: alts.totalCount || (alts.products?.length || 0),
              alternativeSearchJSON: alts.searchJSON || null
            };
            console.log(`[Agent] Target number ${detected10Digit} unavailable. Category: ${alts.category?.name}, Alternatives found: ${alts.products?.length || 0}`);
          }
        } catch (fetchErr) {
          console.warn('[Agent] Could not fetch target number details:', fetchErr.message);
        }
      }
    }
  } else if (activeOrders.length === 1) {
    // If customer didn't specify a 10-digit number but asks about UPC/order/status/invoice/bill/receipt/report
    const isUpcOrOrderInquiry = /\b(upc|order|delivery|deliver|status|port|porting|kab\s*aayega|kab\s*milega|code|invoice|bill|receipt|report)\b/i.test(userMessage);
    if (isUpcOrOrderInquiry) {
      const purchasedProd = activeOrders[0];
      customerContext.targetProduct = {
        number: purchasedProd.number,
        isPurchasedByCustomer: true,
        orderNumber: purchasedProd.orderNumber || null,
        invoiceNumber: purchasedProd.invoiceNumber || null,
        pdfUrl: purchasedProd.pdfUrl || null,
        pdfFilename: purchasedProd.pdfFilename || null,
        upcStatus: purchasedProd.upcStatus || 'pending',
        upcCode: null,
        elapsedHours: purchasedProd.elapsedHours != null ? purchasedProd.elapsedHours : null,
        remainingWorkingHours: calculateRemaining(purchasedProd),
        processedAt: purchasedProd.processedAt || null,
        deliveredAt: purchasedProd.deliveredAt || null,
        operator: purchasedProd.operator || null,
        formattedNumber: `${purchasedProd.number.slice(0, 5)} ${purchasedProd.number.slice(5)}`
      };
      console.log(`[Agent] Auto-selected single purchased number ${purchasedProd.number} for customer inquiry.`);
    }
  } else if (activeOrders.length === 0 && (pendingProds.length === 1 || pendingOrders.length === 1)) {
    const isUpcOrOrderInquiry = /\b(upc|order|delivery|deliver|status|port|porting|kab\s*aayega|kab\s*milega|code|invoice|bill|receipt|report)\b/i.test(userMessage);
    if (isUpcOrOrderInquiry) {
      const pProd = pendingProds[0] || pendingOrders[0];
      const pNum = pProd.number || pProd.productMobileNumber || pProd.product?.mobileNumber;
      if (pNum) {
        customerContext.targetProduct = {
          number: pNum,
          isPendingPayment: true,
          orderNumber: pProd.orderNumber || null,
          total: pProd.total || null,
          paymentStatus: pProd.paymentStatus || 'pending',
          cartLink: `https://numberwale.com/cart-add/${pNum}`,
          formattedNumber: `${pNum.slice(0, 5)} ${pNum.slice(5)}`
        };
        console.log(`[Agent] Auto-selected single pending payment number ${pNum} for customer inquiry.`);
      }
    }
  }

  // Fetch active promotional coupons for WhatsApp Bot (cached 5 min)
  try {
    const activeCoupons = await fetchActiveBotCoupons();
    if (activeCoupons && activeCoupons.length > 0) {
      customerContext.activeCoupons = activeCoupons;
      customerContext.activeCoupon = activeCoupons[0];
      console.log(`[Agent] Active bot coupons loaded (${activeCoupons.length}):`, activeCoupons.map(c => c.code).join(', '));
    } else {
      customerContext.activeCoupons = [];
      customerContext.activeCoupon = null;
    }
  } catch (couponErr) {
    console.warn('[Agent] Could not load bot coupons:', couponErr.message);
    customerContext.activeCoupons = [];
    customerContext.activeCoupon = null;
  }

  // Fast Intercept: Customer asking for payment link without selecting a number
  const isAskingPaymentLink = /\b(payment\s*link|pay\s*link|link\s*(?:do|bhejo|dijiye|send|bhej)|kaise\s*pay\s*(?:kare|karein|karu)|pay\s*kaise\s*(?:kare|karein|karu)|checkout\s*link)\b/i.test(userMessage);
  const hasTargetProduct = customerContext.targetProduct && !customerContext.targetProduct.notFound && !customerContext.targetProduct.isPurchasedByCustomer;
  if (isAskingPaymentLink && !hasTargetProduct && !detected10Digit) {
    let noNumReply;
    if (lang === 'English') {
      noNumReply = `To provide a payment link, please first select or choose your preferred VIP mobile number from our collection! 😊\n\nOnce you choose a number, I will immediately share its direct online booking link so you can complete your order securely. Would you like to explore some trending VIP numbers or search by your favourite digits or budget?`;
    } else if (lang === 'Hindi') {
      noNumReply = `पेमेंट लिंक के लिए कृपया पहले अपना पसंदीदा VIP मोबाइल नंबर चुन लीजिए! 😊\n\nजैसे ही आप कोई नंबर चुनेंगे, मैं तुरंत उसका सीधा बुकिंग लिंक आपके साथ शेयर कर दूँगी ताकि आप आसानी से सुरक्षित पेमेंट कर सकें। क्या आप ट्रेंडिंग नंबर्स देखना चाहेंगे या आपका कोई पसंदीदा डिजिट या बजट है?`;
    } else if (lang === 'Gujarati') {
      noNumReply = `પેમેન્ટ લિંક માટે કૃપા કરીને પહેલા તમારો મનપસંદ VIP મોબાઇલ નંબર પસંદ કરી લો! 😊\n\nજેવો તમે કોઈ નંબર પસંદ કરશો, હું તરત જ તેની ડાયરેક્ટ બુકિંગ લિંક મોકલી આપીશ જેથી તમે સુરક્ષિત રીતે ઓર્ડર કરી શકો. શું તમારે ટ્રેન્ડિંગ નંબર્સ જોવા છે કે તમારું કોઈ બજેટ છે?`;
    } else if (lang === 'Marathi') {
      noNumReply = `पेमेंट लिंकसाठी कृपया आधी तुमचा आवडता VIP मोबाईल नंबर निवडा! 😊\n\nतुम्ही नंबर निवडताच, मी लगेच त्याची थेट बुकिंग लिंक पाठवून देईन जेणेकरून तुम्ही सुरक्षित पेमेंट करू शकाल. तुम्हाला काही ट्रेंडिंग नंबर पाहायचे आहेत का किंवा तुमचे काही बजेट आहे?`;
    } else {
      noNumReply = `Payment link ke liye please pehle apna pasandeeda VIP mobile number choose kar lijiye! 😊\n\nJaise hi aap koi number select karenge, main turant uska direct online booking link aapko bhej dungi jisse aap securely order complete kar sakein. Kya aap kuch trending VIP numbers dekhna chahenge ya aapka koi specific budget ya favourite digit hai?`;
    }
    return {
      reply: noNumReply,
      conversationalIntro: noNumReply,
      searchJSON: null,
      model: 'rule-guard',
      escalate: false
    };
  }

  // ── CRM Fast Intercept 0.5: Customer asking for / about UPC ──
  if (isUpcInquiry(userMessage)) {
    const hasActivePurchased = activeOrders.length > 0 || (customerContext.targetProduct && customerContext.targetProduct.isPurchasedByCustomer);
    const target = (customerContext.targetProduct && customerContext.targetProduct.isPurchasedByCustomer)
      ? customerContext.targetProduct
      : (activeOrders.length === 1 ? activeOrders[0] : null);

    let upcReply = '';
    const numStr = target ? `*${target.formattedNumber || target.number}* (Order: #${target.orderNumber || 'N/A'})` : '';

    if (lang === 'English') {
      upcReply = hasActivePurchased
        ? `Thank you for purchasing with Numberwale! 😊\n\n${numStr ? `For ${numStr}, ` : ''}for your UPC code and further assistance, our team will coordinate with you directly.`
        : `Thank you for contacting Numberwale! 😊\n\nFor your UPC code and porting assistance, our team will coordinate with you directly.`;
    } else if (lang === 'Hindi') {
      upcReply = hasActivePurchased
        ? `Numberwale से purchase करने के लिए बहुत-बहुत धन्यवाद! 😊\n\n${numStr ? `${numStr} के ` : ''}UPC कोड और आगे की सहायता के लिए हमारी टीम आपसे सीधे संपर्क करेगी।`
        : `Numberwale से संपर्क करने के लिए धन्यवाद! 😊\n\nUPC कोड और सहायता के लिए हमारी टीम आपसे सीधे संपर्क करेगी।`;
    } else if (lang === 'Gujarati') {
      upcReply = hasActivePurchased
        ? `Numberwale માંથી ખરીદી કરવા બદલ ખૂબ ખૂબ આભાર! 😊\n\n${numStr ? `${numStr} ના ` : ''}UPC કોડ અને આગળની સહાય માટે અમારી ટીમ તમારો સીધો સંપર્ક કરશે.`
        : `Numberwale નો સંપર્ક કરવા બદલ આભાર! 😊\n\nUPC કોડ અને સહાય માટે અમારી ટીમ તમારો સીધો સંપર્ક કરશે.`;
    } else if (lang === 'Marathi') {
      upcReply = hasActivePurchased
        ? `Numberwale मधून खरेदी केल्याबद्दल खूप खूप धन्यवाद! 😊\n\n${numStr ? `${numStr} च्या ` : ''}UPC कोड आणि पुढील मदतीसाठी आमची टीम तुमच्याशी थेट संपर्क करेल.`
        : `Numberwale शी संपर्क साधल्याबद्दल धन्यवाद! 😊\n\nUPC कोड आणि मदतीसाठी आमची टीम तुमच्याशी थेट संपर्क करेल.`;
    } else {
      upcReply = hasActivePurchased
        ? `Numberwale se purchase karne ke liye bohot bohot shukriya! 😊\n\n${numStr ? `${numStr} ke ` : ''}UPC code aur aage ke assistance ke liye hamari team aapse directly coordinate karegi.`
        : `Numberwale se contact karne ke liye shukriya! 😊\n\nUPC code aur aage ke assistance ke liye hamari team aapse directly coordinate karegi.`;
    }

    return {
      reply: upcReply,
      conversationalIntro: upcReply,
      searchJSON: null,
      model: 'crm-upc-guard',
      escalate: false
    };
  }

  // ── CRM Fast Intercept 1: Customer asking for their numbers ("mere kitne number hain", "mera kaun sa number hai", etc.) ──
  if (isMyNumbersQuery(userMessage)) {
    let myNumbersReply = '';
    if (activeOrders.length > 0) {
      const confirmedList = activeOrders.map((p, idx) => {
        const remainingHrs = calculateRemaining(p);
        const numFmt = p.formattedNumber || (p.number && p.number.length === 10 ? `${p.number.slice(0, 5)} ${p.number.slice(5)}` : p.number);
        return `${idx + 1}. *${numFmt}*\n   • Order ID: #${p.orderNumber || 'N/A'}\n   • Payment: Confirmed (Paid)\n   • Status: ${p.upcStatus || 'UPC In Process'}\n   • Delivery: Within ~${remainingHrs} working hours via SMS`;
      }).join('\n\n');

      let scheduleNotice = '';
      if (officeStatus.isNonWorkingDay) {
        scheduleNotice = `\n\n📌 *Notice:* Aaj non-working day (${officeStatus.reason || 'Sunday Off'}) hai, kripya aaj ke din wait karein. Hamare executives agle working day (${officeStatus.nextWorkingDay || 'Monday'} subah ${officeStatus.nextWorkingTime || '10:00 AM'}) par aapko guide karenge. UPC 24 working hours ke hisaab se deliver hota hai (Sundays aur holidays count nahi hote).`;
      } else if (officeStatus.isNonWorkingHour) {
        scheduleNotice = `\n\n📌 *Notice:* Hamare office hours subah 10:00 AM se shaam 7:00 PM tak hain. Abhi non-working hours hain, isliye hamare executives agle working hours (${officeStatus.nextWorkingDay || 'kal subah'} ${officeStatus.nextWorkingTime || '10:00 AM'} se) aapse connect karke guide karenge.`;
      }

      let pendingNote = '';
      if (pendingProds.length > 0 || pendingOrders.length > 0) {
        const list = pendingProds.length > 0 ? pendingProds : pendingOrders;
        const pList = list.map(p => {
          const num = p.number || p.productMobileNumber || p.product?.mobileNumber;
          const fmt = p.formattedNumber || (num ? `${num.slice(0, 5)} ${num.slice(5)}` : 'VIP Number');
          return `• *${fmt}* (Order: #${p.orderNumber || 'N/A'}, Payment Status: Pending / Unpaid)`;
        }).join('\n');
        pendingNote = `\n\n📌 *Unpaid / Pending Orders:*\n${pList}\n(In orders ka payment abhi confirm nahi hua hai)`;
      }

      myNumbersReply = `Aapke account mein yeh VIP mobile number confirmed booked hain: 🎉\n\n${confirmedList}${pendingNote}${scheduleNotice}\n\nKisi bhi sahayata ke liye hamare helpline *+91 9222 222 007* (10am–7pm) par connect kar sakte hain! 😊`;
    } else if (pendingProds.length > 0 || pendingOrders.length > 0) {
      const list = pendingProds.length > 0 ? pendingProds : pendingOrders;
      const pList = list.map((p, idx) => {
        const num = p.number || p.productMobileNumber || p.product?.mobileNumber;
        const fmt = p.formattedNumber || (num ? `${num.slice(0, 5)} ${num.slice(5)}` : 'VIP Number');
        return `${idx + 1}. *${fmt}*\n   • Order ID: #${p.orderNumber || 'N/A'}\n   • Payment Status: ⚠️ PENDING / UNPAID\n   • Checkout Link: https://numberwale.com/cart-add/${num}`;
      }).join('\n\n');

      myNumbersReply = `Aapke is mobile number par abhi koi **confirmed purchased VIP number nahi hai**.\n\nLekin aapke yeh order create hue the jinka payment abhi pending hai:\n\n${pList}\n\n👉 Payment complete hote hi number confirm ho jata hai aur UPC process start hota hai. Agar aapne already pay kar diya hai, toh kripya Transaction ID / UTR number share karein! 😊`;
    } else {
      myNumbersReply = `Aapke is mobile number par abhi koi booked ya purchased VIP number registered nahi hai.\n\nKya aap apne liye koi naya VIP number choose karna chahenge? Aap apna pasandeeda digit, pattern ya budget batayein, main best options dikhati hoon! 😊`;
    }

    return {
      reply: myNumbersReply,
      conversationalIntro: myNumbersReply,
      searchJSON: null,
      model: 'crm-orders-guard',
      escalate: false
    };
  }

  // ── CRM Fast Intercept 2: Customer claiming payment ("payment ho gaya", "maine pay kar diya", etc.) ──
  if (isPaymentClaimMessage(userMessage)) {
    let targetActive = detected10Digit ? activeOrders.find(p => p.number === detected10Digit) : null;
    let targetPending = detected10Digit
      ? (pendingProds.find(p => p.number === detected10Digit) || pendingOrders.find(o => (o.productMobileNumber || o.product?.mobileNumber || o.number) === detected10Digit))
      : null;

    if (!targetActive && !targetPending) {
      if (activeOrders.length === 1 && pendingProds.length === 0 && pendingOrders.length === 0) {
        targetActive = activeOrders[0];
      } else if ((pendingProds.length === 1 || pendingOrders.length === 1) && activeOrders.length === 0) {
        targetPending = pendingProds[0] || pendingOrders[0];
      }
    }

    let claimReply = '';
    if (targetActive) {
      const remainingHrs = calculateRemaining(targetActive);
      if (lang === 'English') {
        const engSchedule = officeStatus.isNonWorkingDay
          ? `\n\n📌 *Notice:* Today is a non-working day (${officeStatus.reason || 'Office Holiday'}), can you please wait for today? Our executives will guide you on the next working day (${officeStatus.nextWorkingDay || 'Monday'} starting at ${officeStatus.nextWorkingTime || '10:00 AM'}).`
          : (officeStatus.isNonWorkingHour ? `\n\n📌 *Notice:* Our office hours are 10:00 AM to 7:00 PM. As it is currently outside working hours, our team will guide you during the next working hours (${officeStatus.nextWorkingDay || 'tomorrow'} starting at ${officeStatus.nextWorkingTime || '10:00 AM'}).` : '');
        claimReply = `Yes! Your payment is successfully confirmed in our CRM! 🎉\n\n• Number: *${targetActive.formattedNumber || targetActive.number}*\n• Order ID: *#${targetActive.orderNumber || 'N/A'}*\n• Status: *${targetActive.upcStatus || 'In Process'}*\n\nYour Unique Porting Code (UPC) is being processed with the telecom operator and will be sent via SMS within ~${remainingHrs} working hours.${engSchedule}\n\nThank you for choosing Numberwale! 😊`;
      } else if (lang === 'Hindi') {
        const hinSchedule = officeStatus.isNonWorkingDay
          ? `\n\n📌 *सूचना:* आज non-working day (${officeStatus.reason || 'Office Holiday'}) है, कृपया आज प्रतीक्षा करें। हमारे एग्जीक्यूटिव्स अगले वर्किंग डे (${officeStatus.nextWorkingDay || 'सोमवार'} सुबह ${officeStatus.nextWorkingTime || '10:00 AM'}) पर आपको गाइड करेंगे।`
          : (officeStatus.isNonWorkingHour ? `\n\n📌 *सूचना:* हमारे ऑफिस आवर्स सुबह 10:00 AM से शाम 7:00 PM तक हैं। हमारे एग्जीक्यूटिव्स अगले वर्किंग आवर्स (${officeStatus.nextWorkingDay || 'कल सुबह'} ${officeStatus.nextWorkingTime || '10:00 AM'} से) आपको गाइड करेंगे।` : '');
        claimReply = `हाँ जी! आपका पेमेंट हमारे CRM सिस्टम में सफलतापूर्वक कन्फर्म हो चुका है! 🎉\n\n• नंबर: *${targetActive.formattedNumber || targetActive.number}*\n• ऑर्डर ID: *#${targetActive.orderNumber || 'N/A'}*\n• स्टेटस: *${targetActive.upcStatus || 'In Process'}*\n\nआपके नंबर का UPC कोड ऑपरेटर के साथ प्रोसेस में है और अगले ~${remainingHrs} वर्किंग घंटों में SMS द्वारा आपको डिलीवर कर दिया जाएगा।${hinSchedule}\n\nNumberwale चुनने के लिए धन्यवाद! 😊`;
      } else {
        const offScheduleNote = officeStatus.isNonWorkingDay
          ? `\n\n📌 *Notice:* Aaj non-working day (${officeStatus.reason || 'Office Holiday'}) hai, kripya aaj wait karein. Hamare executives agle working day (${officeStatus.nextWorkingDay || 'Monday'} subah ${officeStatus.nextWorkingTime || '10:00 AM'}) par aapko guide karenge.`
          : (officeStatus.isNonWorkingHour ? `\n\n📌 *Notice:* Hamare office hours subah 10:00 AM se shaam 7:00 PM tak hain. Abhi office hours over ho chuke hain, isliye hamare executives agle working hours (${officeStatus.nextWorkingDay || 'kal subah'} ${officeStatus.nextWorkingTime || '10:00 AM'} se) aapse connect karke guide karenge.` : '');
        claimReply = `Ji haan! Aapka payment hamare CRM system mein successfully confirm ho chuka hai! 🎉\n\n• Number: *${targetActive.formattedNumber || targetActive.number}*\n• Order ID: *#${targetActive.orderNumber || 'N/A'}*\n• Status: *${targetActive.upcStatus || 'In Process'}*\n\nAapka UPC generation process operator ke saath active hai aur ~${remainingHrs} working hours ke andar SMS dwara aapko deliver ho jayega.${offScheduleNote}\n\nNumberwale ko chunne ke liye bohot shukriya! 😊`;
      }
    } else if (targetPending) {
      const pNum = targetPending.number || targetPending.productMobileNumber || targetPending.product?.mobileNumber || detected10Digit;
      const fmtNum = targetPending.formattedNumber || (pNum ? `${pNum.slice(0, 5)} ${pNum.slice(5)}` : 'VIP Number');
      const orderId = targetPending.orderNumber || 'N/A';
      const cartLink = `https://numberwale.com/cart-add/${pNum}`;

      if (lang === 'English') {
        claimReply = `We have an order created for *${fmtNum}* (Order: #${orderId}), but the payment status in our CRM is currently **Pending / Unpaid**.\n\n` +
          `👉 *If your account was already debited:* Please share your **Transaction ID / UTR Number** or a payment screenshot here so our accounts team can verify and confirm your order right away!\n\n` +
          `👉 *If you haven't completed the payment yet:* You can complete it securely using this direct link:\n${cartLink}\n\n` +
          `For any assistance, please connect with our helpline at *+91 9222 222 007* (10am–7pm Mon–Sat). 😊`;
      } else if (lang === 'Hindi') {
        claimReply = `नंबर *${fmtNum}* के लिए आपका ऑर्डर (ऑर्डर ID: #${orderId}) सिस्टम में दर्ज है, लेकिन हमारे CRM में अभी पेमेंट स्टेटस **Pending / Unpaid** दिखा रहा है।\n\n` +
          `👉 *यदि आपके खाते से पैसे कट गए हैं:* कृपया अपना **Transaction ID / UTR Number** या पेमेंट स्क्रीनशॉट यहाँ शेयर करें, ताकि हमारी अकाउंट्स टीम तुरंत वेरीफाई करके ऑर्डर कन्फर्म कर सके!\n\n` +
          `👉 *यदि पेमेंट पूरा नहीं हुआ है:* तो आप इस सीधे लिंक से सुरक्षित पेमेंट कर सकते हैं:\n${cartLink}\n\n` +
          `किसी भी सहायता के लिए हमारे हेल्पलाइन *+91 9222 222 007* (10am–7pm) पर संपर्क करें। 😊`;
      } else {
        claimReply = `Number *${fmtNum}* ke liye aapka order (Order: #${orderId}) create hua hai, lekin hamare CRM system me abhi payment status **Pending / Unpaid** dikha raha hai.\n\n` +
          `👉 *Agar aapke account se paise kat chuke hain:* Kripya apna **Transaction ID / UTR Number** ya payment screenshot yahan share karein, taaki humari accounts team turant verify karke order confirm kar sake!\n\n` +
          `👉 *Agar payment complete nahi hua hai:* Aap is link se securely payment complete kar sakte hain:\n${cartLink}\n\n` +
          `Kisi bhi help ke liye hamare helpline *+91 9222 222 007* (10am–7pm) par connect karein. 😊`;
      }
    } else if (activeOrders.length > 0 && pendingProds.length === 0 && pendingOrders.length === 0) {
      const listStr = activeOrders.map(p => `• *${p.formattedNumber || p.number}* (Order: #${p.orderNumber || 'N/A'})`).join('\n');
      claimReply = `Ji haan! Hamare CRM mein aapka payment successfully confirmed hai:\n\n${listStr}\n\nInka UPC generation process operator ke saath active hai aur 24 working hours ke andar SMS dwara aapko deliver ho jayega! 😊`;
    } else if ((pendingProds.length > 0 || pendingOrders.length > 0) && activeOrders.length === 0) {
      const list = pendingProds.length > 0 ? pendingProds : pendingOrders;
      const listStr = list.map(p => {
        const num = p.number || p.productMobileNumber || p.product?.mobileNumber;
        const fmt = p.formattedNumber || (num ? `${num.slice(0, 5)} ${num.slice(5)}` : 'VIP Number');
        return `• *${fmt}* (Order: #${p.orderNumber || 'N/A'}, Status: Pending Payment)`;
      }).join('\n');
      claimReply = `Hamare CRM system mein aapke order create hue hain lekin payment abhi **Pending / Unpaid** show ho raha hai:\n\n${listStr}\n\n👉 *Agar aapne payment kar diya hai:* Kripya Transaction ID / UTR number share karein taaki hum verify kar sakein.\n👉 *Agar payment nahi hua:* Kripya checkout link se complete kar lijiye. 😊`;
    } else {
      if (lang === 'English') {
        claimReply = `We could not find any active order or payment record in our CRM for this mobile number yet.\n\nPlease let me know:\n1️⃣ Which VIP mobile number did you make the payment for?\n2️⃣ What is your payment **Transaction ID / UTR Number**?\n\nOnce you share these details, our accounts team will verify and update you immediately! 😊`;
      } else {
        claimReply = `Hamare CRM system mein is mobile number par abhi koi active order ya payment record update nahi dikh raha hai.\n\nKripya batayein:\n1️⃣ Aapne kis VIP mobile number ke liye payment kiya hai?\n2️⃣ Aapka payment **Transaction ID / UTR number** kya hai?\n\nYe details share karte hi main accounts team se check karwa ke aapko update deti hoon! 😊`;
      }
    }

    return {
      reply: claimReply,
      conversationalIntro: claimReply,
      searchJSON: null,
      model: 'crm-payment-guard',
      escalate: false
    };
  }

  // ── CRM Fast Intercept 3: Customer confirming number ownership ("9619410050 mera number hai na", etc.) ──
  if (isNumberOwnershipConfirmationQuery(userMessage)) {
    const targetNum = detected10Digit || (activeOrders.length === 1 ? activeOrders[0].number : (pendingProds.length === 1 ? pendingProds[0].number : null));
    const matchActive = targetNum ? activeOrders.find(p => p.number === targetNum) : null;
    const matchPending = targetNum
      ? (pendingProds.find(p => p.number === targetNum) || pendingOrders.find(o => (o.productMobileNumber || o.product?.mobileNumber || o.number) === targetNum))
      : null;

    let ownershipReply = '';
    if (matchActive) {
      const remainingHrs = calculateRemaining(matchActive);
      let offScheduleNote = '';
      if (officeStatus.isNonWorkingDay) {
        offScheduleNote = ` (Aaj non-working day hai, executives agle working day ${officeStatus.nextWorkingDay || 'Monday'} subah ${officeStatus.nextWorkingTime || '10:00 AM'} guide karenge)`;
      } else if (officeStatus.isNonWorkingHour) {
        offScheduleNote = ` (Abhi office hours 10am-7pm ke baad ka time hai, executives agle working hours me guide karenge)`;
      }
      ownershipReply = `Ji haan, bilkul 100% confirm hai! 🎉\n\nNumber *${matchActive.formattedNumber || matchActive.number}* aapke hi order *#${matchActive.orderNumber || 'N/A'}* ke under confirmed booked hai. Aapka payment successfully receive ho chuka hai aur UPC generation process operator ke saath active hai (SMS dwara ~${remainingHrs} working hours ke andar deliver ho jayega).${offScheduleNote} Chinta bilkul na karein! 😊`;
    } else if (matchPending) {
      const pNum = matchPending.number || matchPending.productMobileNumber || matchPending.product?.mobileNumber || targetNum;
      const fmtNum = matchPending.formattedNumber || (pNum ? `${pNum.slice(0, 5)} ${pNum.slice(5)}` : 'VIP Number');
      ownershipReply = `Number *${fmtNum}* ke liye aapka order *#${matchPending.orderNumber || 'N/A'}* create hua hai, lekin CRM mein iska payment abhi **Pending / Unpaid** hai.\n\nYeh number tabhi 100% confirm hota hai jab payment complete ho jata hai. Aap is link se payment complete kar sakte hain:\nhttps://numberwale.com/cart-add/${pNum}\n\nAgar aap already pay kar chuke hain, toh kripya Transaction ID / UTR share karein taaki hum confirm kar sakein! 😊`;
    } else if (targetNum) {
      ownershipReply = `Number *${targetNum}* aapke account mein registered ya purchased nahi dikh raha hai. Agar aapne kisi doosre number se purchase kiya tha toh kripya Order ID ya payment details share karein, ya helpline *+91 9222 222 007* par connect karein. 😊`;
    }

    if (ownershipReply) {
      return {
        reply: ownershipReply,
        conversationalIntro: ownershipReply,
        searchJSON: null,
        model: 'crm-ownership-guard',
        escalate: false
      };
    }
  }

  // Build conversation history for LLM (redacting any UPC codes so LLM never reads past UPCs)
  const messages = history.slice(-8).map(function(h) {
    const rawText = h.text || '';
    const sanitizedText = rawText
      .replace(/\b[A-Za-z]{2}\d{6}\b/g, '[UPC Redacted]')
      .replace(/\b(?:upc\s*(?:code)?\s*[:\-]?\s*)[A-Za-z0-9]{5,15}\b/gi, '[UPC Redacted]');
    return { role: h.role === 'bot' ? 'assistant' : 'user', content: sanitizedText };
  });
  messages.push({ role: 'user', content: userMessage });

  const systemPrompt = buildSystemPrompt(customerContext);

  let llmResult;
  try {
    llmResult = await callLLM(systemPrompt, messages);
  } catch (err) {
    console.error('[Agent] All LLM slots failed:', err.message);
    let fallbackReply;
    if (lang === 'English') {
      fallbackReply = "Sorry, I'm having a brief technical issue. Please try again in a moment or reach our helpline *+91 9222 222 007* (10am–7pm Mon–Sat). \uD83D\uDE4F";
    } else if (lang === 'Hindi') {
      fallbackReply = "माफ़ी चाहती हूँ, अभी थोड़ी तकनीकी समस्या है। कृपया थोड़ी देर बाद पुनः प्रयास करें या हमारे हेल्पलाइन *9222 222 007* (10am–7pm सोम–शनि) पर संपर्क करें। \uD83D\uDE4F";
    } else if (lang === 'Gujarati') {
      fallbackReply = "માફ કરશો, અત્યારે થોડી તકનીકી સમસ્યા છે. કૃપા કરીને થોડીવાર પછી ફરી પ્રયાસ કરો અથવા *9222 222 007* (10am–7pm Mon–Sat) પર કૉલ કરો. \uD83D\uDE4F";
    } else if (lang === 'Marathi') {
      fallbackReply = "क्षमस्व, सध्या थोडी तांत्रिक अडचण आहे. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा किंवा *9222 222 007* (10am–7pm सोम–शनि) वर संपर्क करा. \uD83D\uDE4F";
    } else {
      fallbackReply = "Oops! Abhi thodi technical dikkat hai. Thodi der baad try karein ya *9222 222 007* (10am–7pm Mon–Sat) pe connect karein. \uD83D\uDE4F";
    }
    return { reply: fallbackReply, conversationalIntro: fallbackReply, searchJSON: null, model: 'fallback', escalate: false };
  }

  const agentText = llmResult.text;
  const usedModel = llmResult.model;

  console.log('[Agent] Raw (' + usedModel + '):', agentText.substring(0, 500));

  const allowedNumbers = [
    ...(customerContext.activeProducts || []).map(p => p.number),
    ...(customerContext.pendingPaymentProducts || []).map(p => p.number),
    ...(customerContext.pendingPaymentOrders || []).map(o => o.productMobileNumber || o.product?.mobileNumber || o.number),
    ...(customerContext.purchasedNumbers || []),
    ...(customerContext.numerologyReports || []).map(nr => nr.purchaseNumber),
    customerContext.targetProduct?.number,
    '9222222007',
    '919222222007'
  ].filter(Boolean);

  const searchJSON = extractSearchJSON(agentText);

  // ── Post-LLM Scope Guard: replace anything flagged off-topic with the fixed reply ──
  if (!searchJSON && stripThinkTags(agentText).toUpperCase().includes(OFF_TOPIC_TAG)) {
    const offTopicReply = getOffTopicReply(lang);
    return { reply: offTopicReply, conversationalIntro: offTopicReply, searchJSON: null, model: 'off-topic-guard', escalate: false };
  }
  let conversationalText = sanitizeHallucinatedNumbers(cleanMarkdownTables(stripSearchJSON(agentText)), allowedNumbers);

  // ── Strip fake/hallucinated reorder links or non-existent URLs ──
  conversationalText = conversationalText.replace(/\[OFF_TOPIC\]/gi, '').trim();
  conversationalText = conversationalText.replace(/https?:\/\/[^\s]*\/reorder[^\s]*/gi, '');
  conversationalText = conversationalText.replace(/\[([^\]]+)\]\(https?:\/\/[^\s]*\/reorder[^\s]*\)/gi, '$1');
  conversationalText = conversationalText.replace(/\b(?:reorder\s*link|re-order\s*link)[:\s]*\S+/gi, '');

  // ── Post-LLM Anti-Hallucination Safety Guard: False Cancellation & Refund Override ──
  const claimsRefundOrCancel = /(?:refund\s*(?:process|initiate|shuru|processing|queue|5\s*to\s*7|credit\s*ho)|order\s*(?:cancel\s*ho\s*(?:chuka|gaya)|has\s*been\s*cancel|is\s*cancel))/i.test(conversationalText);
  if (claimsRefundOrCancel) {
    console.warn('[Agent] 🚨 Intercepted false cancellation/refund promise in LLM response! Overriding with executive escalation.');
    let cancelReply = '';
    if (lang === 'English') {
      cancelReply = "Your request has been noted. For order cancellation and refund requests, your chat is being transferred to our support executive / human agent. Our team will connect with you here shortly. 👨‍💻\n\nIn the meantime, please let me know if you have any other query! 😊";
    } else if (lang === 'Hindi') {
      cancelReply = "आपकी request नोट कर ली गई है। ऑर्डर कैंसिलेशन और रिफंड के लिए आपकी चैट हमारे सपोर्ट एग्जीक्यूटिव / एजेंट को ट्रांसफर की जा रही है, हमारी टीम जल्द ही आपसे यहाँ संपर्क करेगी। 👨‍💻\n\nइसके अलावा अगर आपकी कोई और query हो तो कृपया बताएं! 😊";
    } else if (lang === 'Gujarati') {
      cancelReply = "તમારી વિનંતી નોંધી લેવામાં આવી છે. ઓર્ડર રદ કરવા અને રિફંડ માટે તમારી ચેટ અમારા સપોર્ટ એક્ઝિક્યુટિવ / એજન્ટને ટ્રાન્સફર કરવામાં આવી રહી છે, અમારી ટીમ ટૂંક સમયમાં તમારી સાથે અહીં જોડાશે. 👨‍💻\n\nઆ સિવાય જો તમારો કોઈ અન્ય પ્રશ્ન હોય તો કૃપા કરીને જણાવો! 😊";
    } else if (lang === 'Marathi') {
      cancelReply = "तुमची विनंती नोंदवून घेतली आहे. ऑर्डर रद्द करणे आणि परताव्यासाठी (रिफंड) तुमची चॅट आमच्या सपोर्ट एक्झिक्युटिव्ह / एजंटकडे ट्रान्सफर केली जात आहे, आमची टीम लवकरच तुमच्याशी येथे संपर्क साधेल. 👨‍💻\n\nयाव्यतिरिक्त तुमची काही शंका असल्यास कृपया सांगा! 😊";
    } else {
      cancelReply = "Aapka request note kar liya gaya hai. Order cancellation aur refund ke liye aapki chat hamare support executive / human agent ko transfer ki ja rahi hai, hamari team jald hi aapse yahan connect karegi. 👨‍💻\n\nIske alawa agar aapki koi aur query ho toh kripya batayein! 😊";
    }
    return {
      reply: cancelReply,
      conversationalIntro: cancelReply,
      searchJSON: null,
      model: 'cancellation-refund-guard',
      escalate: true,
      escalateReason: 'Customer requested order cancellation / refund'
    };
  }

  // ── Post-LLM Anti-Hallucination Safety Guard: False UPC Failure Override ──
  const allActiveProds = customerContext.activeProducts || [];
  const hasFailedProduct = allActiveProds.some(p => p.creditNote || p.upcStatus === 'creditnote' || p.upcStatus === 'activation_failed');
  const targetProd = customerContext.targetProduct;
  const isTargetFailed = targetProd && (targetProd.creditNote || targetProd.upcStatus === 'creditnote' || targetProd.upcStatus === 'activation_failed');

  const claimsFailure = /(?:upc\s*generate\s*nahi\s*ho\s*paya|fail\s*ho\s*gaya|number\s*(?:ab\s*)?provide\s*nahi\s*ho\s*payega|yeh\s*number\s*nahi\s*milega|number\s*nahi\s*mil\s*payega|nahi\s*mil\s*sakta)/i.test(conversationalText);

  if (claimsFailure && !hasFailedProduct && !isTargetFailed && (allActiveProds.length > 0 || (targetProd && targetProd.isPurchasedByCustomer))) {
    console.warn('[Agent] 🚨 Intercepted false UPC failure hallucination! Overriding with accurate CRM status.');
    const activeP = (targetProd && targetProd.isPurchasedByCustomer) ? targetProd : allActiveProds[0];
    const remainingHrs = calculateRemaining(activeP);
    let scheduleNotice = '';
    if (officeStatus.isNonWorkingDay) {
      scheduleNotice = `\n\n📌 *Notice:* Aaj non-working day (${officeStatus.reason || 'Sunday Off'}) hai, kripya aaj wait karein. Hamare executives agle working day (${officeStatus.nextWorkingDay || 'Monday'} subah ${officeStatus.nextWorkingTime || '10:00 AM'}) par aapse connect karke guide karenge.`;
    } else if (officeStatus.isNonWorkingHour) {
      scheduleNotice = `\n\n📌 *Notice:* Hamare office hours subah 10:00 AM se shaam 7:00 PM tak hain. Abhi non-working hours hain, isliye hamare team / executives agle working hours (${officeStatus.nextWorkingDay || 'kal subah'} ${officeStatus.nextWorkingTime || '10:00 AM'} se) aapse connect karenge.`;
    }
    conversationalText = `Aapka number *${activeP.formattedNumber || activeP.number}* (Order: #${activeP.orderNumber || 'N/A'}) hamare CRM system mein confirmed hai aur UPC generation process operator ke saath active hai. Yeh number fail ya cancel nahi hua hai!\n\n` +
      `UPC code 24 working hours ke andar (~${remainingHrs} working hours remaining) SMS dwara aapko deliver ho jayega. Humari team poori koshish kar rahi hai ki jald se jald provide karein.${scheduleNotice}\n\n` +
      `Agar operator end se UPC delivery me koi issue aata hai, tabhi refund ya replacement ka option hota hai, par abhi aapka number bilkul safely processing mein hai. Chinta ki koi baat nahi hai! 😊`;
  }

  // ── Post-LLM Anti-Devora Safety Guard: Never mention "Devora" ──
  conversationalText = neutralizeGenderedAddress(scrubDevoraName(conversationalText), customerContext.name, lang);

  // ── Post-LLM Anti-Hallucination Safety Guard: Replace any fake GSTIN with actual Numberwale GSTIN ──
  conversationalText = conversationalText.replace(/\b[0-9]{2}[A-Za-z]{5}[0-9]{4}[A-Za-z]{1}[1-9A-Za-z]{1}[Zz][0-9A-Za-z]{1}\b/g, (matched) => {
    if (matched.toUpperCase() !== '27BQXPS4248A1ZE') {
      console.warn(`[Agent] 🚨 Intercepted hallucinated GST number "${matched}"! Replaced with 27BQXPS4248A1ZE.`);
      return '27BQXPS4248A1ZE';
    }
    return matched;
  });

  // ── Post-LLM Anti-Leak Safety Guard: Never disclose any UPC code in chat ──
  const upcPattern = /\b[A-Za-z]{2}\d{6}\b|(?:upc\s*(?:code)?\s*(?:hai|is|:)?\s*[*\x60]?[A-Za-z0-9]{5,15}[*\x60]?)/i;
  if (upcPattern.test(conversationalText)) {
    console.warn('[Agent] 🚨 Intercepted and sanitized direct UPC code disclosure from LLM text.');
    conversationalText = conversationalText.replace(/\b[A-Za-z]{2}\d{6}\b/g, '[Protected]');
    conversationalText = conversationalText.replace(
      /(?:upc\s*(?:code)?\s*(?:hai|is|:)?\s*[*\x60]?[A-Za-z0-9]{5,15}[*\x60]?)/gi,
      'Aapke UPC code aur aage ke assistance ke liye hamari team aapse directly coordinate karegi'
    );
  }

  // ── Post-LLM Guard: Custom Software Quote / Pricing Tag or Content Intercept ──
  if (conversationalText.includes('[ESCALATE: CUSTOM_SOFTWARE_QUOTE]') || isCustomSoftwareQuoteQuery(userMessage, history)) {
    conversationalText = conversationalText.replace(/\[ESCALATE:\s*CUSTOM_SOFTWARE_QUOTE\]/gi, '').trim();
    console.log('[Agent] 💼 Post-LLM Escalation: Custom Software Quote request detected.');
    return {
      reply: conversationalText,
      conversationalIntro: conversationalText,
      searchJSON: null,
      model: 'custom-software-quote-post-llm',
      escalate: true,
      escalateReason: 'Customer requested quote/pricing for Custom Software / AI Solutions'
    };
  }

  // ── Post-LLM Safety Guard: If user asked about custom software, strip SEARCH_JSON ──
  if (isCustomSoftwareQuery(userMessage, history) && !extract10DigitNumber(userMessage)) {
    searchJSON = null;
  }

  const conversationalIntro = conversationalText;

  let effectiveSearchJSON = searchJSON;
  if (!effectiveSearchJSON) {
    const fallbackJSON = extractFallbackSearchJSON(userMessage, customerContext.activeFilters);
    if (fallbackJSON && Object.keys(fallbackJSON).length > 0) {
      console.log('[Agent] ⚡ Intercepted missing SEARCH_JSON with fallback parser:', JSON.stringify(fallbackJSON));
      effectiveSearchJSON = fallbackJSON;
    } else if (
      customerContext.activeFilters &&
      Object.keys(customerContext.activeFilters).length > 0 &&
      (/^(ok|okay|yes|haan|ha|theek hai|thik hai|dikhao|options|bhejo|show|send|sure|fine|yep|yeah|pls|please)$/i.test(userMessage.trim().toLowerCase()) ||
       /(?:here\s*(?:are|is)|yeh\s*rahe|ye\s*rahe|options\s*hain|list\s*of|options\s*for\s*you)/i.test(agentText))
    ) {
      console.log('[Agent] ⚡ Re-activating activeFilters on customer confirmation/affirmation:', JSON.stringify(customerContext.activeFilters));
      effectiveSearchJSON = { ...customerContext.activeFilters };
    }
  }

  // Active filter stateful merge: If effectiveSearchJSON exists and activeFilters exist, merge them
  if (effectiveSearchJSON && customerContext.activeFilters && typeof customerContext.activeFilters === 'object' && Object.keys(customerContext.activeFilters).length > 0) {
    const af = customerContext.activeFilters;
    // If effectiveSearchJSON is searching for an anywhere pattern (like "020202") and didn't specify a category,
    // clear the old category so it doesn't restrict the pattern search to a wrong category!
    if (effectiveSearchJSON.anywhere && !effectiveSearchJSON.category && af.category) {
      const { category, ...restAf } = af;
      effectiveSearchJSON = { ...restAf, ...effectiveSearchJSON };
    } else {
      effectiveSearchJSON = { ...af, ...effectiveSearchJSON };
    }
  }

  // History recovery: if effectiveSearchJSON is missing startsWith, endsWith, category, or notContain,
  // scan recent user messages in history to recover customer's explicit constraints
  if (effectiveSearchJSON) {
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].role === 'user') {
        const pastFilters = extractFallbackSearchJSON(history[i].text);
        if (pastFilters) {
          if (!effectiveSearchJSON.startsWith && pastFilters.startsWith) {
            effectiveSearchJSON.startsWith = pastFilters.startsWith;
          }
          if (!effectiveSearchJSON.endsWith && pastFilters.endsWith) {
            effectiveSearchJSON.endsWith = pastFilters.endsWith;
          }
          if (!effectiveSearchJSON.category && !effectiveSearchJSON.anywhere && pastFilters.category) {
            effectiveSearchJSON.category = pastFilters.category;
          }
          if (!effectiveSearchJSON.notContain && pastFilters.notContain) {
            effectiveSearchJSON.notContain = pastFilters.notContain;
          }
          if (!effectiveSearchJSON.scoreSum && pastFilters.scoreSum) {
            effectiveSearchJSON.scoreSum = pastFilters.scoreSum;
          }
        }
      }
    }
  }

  // Suppress catalog search on invoice, bill, receipt, or numerology report queries
  const isInvoiceOrReportInquiry = /\b(invoice|bill|receipt|numerology\s*report|astro\s*report)\b/i.test(userMessage);
  if (isInvoiceOrReportInquiry) {
    console.log('[Agent] 📄 Suppressed SEARCH_JSON for invoice/report inquiry.');
    effectiveSearchJSON = undefined;
  }

  const docToSend = detectDocumentToSend(userMessage, customerContext);
  if (docToSend) {
    console.log(`[Agent] 📄 Matched document to send: ${docToSend.filename} (${docToSend.url})`);
  }

  // Guard: If customer is inquiring about an unavailable/unpurchased number
  if (customerContext.targetProduct && (customerContext.targetProduct.notFound || customerContext.targetProduct.isUnpurchasedByCustomer)) {
    // If we have pre-fetched classified matching alternatives, format and return them directly!
    if (customerContext.targetProduct.alternativeProducts && customerContext.targetProduct.alternativeProducts.length > 0) {
      console.log(`[Agent] Attaching ${customerContext.targetProduct.alternativeProducts.length} classified matching alternatives for unavailable number ${customerContext.targetProduct.number}`);
      const altProductsBlock = formatProducts(
        customerContext.targetProduct.alternativeProducts,
        customerContext.targetProduct.alternativeTotalCount || customerContext.targetProduct.alternativeProducts.length,
        1,
        1,
        lang
      );
      if (altProductsBlock) {
        conversationalText = conversationalText ? (conversationalText + '\n\n' + altProductsBlock) : altProductsBlock;
        return {
          reply: conversationalText,
          conversationalIntro: conversationalIntro,
          searchJSON: customerContext.targetProduct.alternativeSearchJSON,
          model: usedModel,
          escalate: false,
          sendDocument: docToSend,
          sendDocuments: docToSend ? [docToSend] : [],
          totalCount: customerContext.targetProduct.alternativeTotalCount,
          totalPages: 1,
          currentPage: 1
        };
      }
    }
    if (effectiveSearchJSON && Object.keys(effectiveSearchJSON).length === 0) {
      console.log('[Agent] 🛑 Suppressed empty SEARCH_JSON:{} for unavailable number inquiry to prevent dumping random penta numbers.');
      effectiveSearchJSON = undefined;
    }
  }

  if (effectiveSearchJSON !== undefined) {
    console.log('[Agent] Searching with:', JSON.stringify(effectiveSearchJSON));
    try {
      let result = await fetchNumbers(effectiveSearchJSON, page);
      let fallbackNote = '';

      // Post-search hard constraint verification
      if (result.products && result.products.length > 0) {
        result.products = validateProductsAgainstConstraints(result.products, effectiveSearchJSON);
      }

      // Smart multi-step search relaxation if 0 results
      if ((!result.products || result.products.length === 0) && page === 1) {
        console.log('[Agent] Initial search yielded 0 results. Running smart relaxation...');

        // 1. Both category AND maxPrice present: relax narrow category to find numbers in requested budget!
        // But MUST preserve startsWith, endsWith, notContain, mustContain!
        if (effectiveSearchJSON.category && effectiveSearchJSON.maxPrice) {
          const relaxedA = { ...effectiveSearchJSON };
          delete relaxedA.category;
          const resA = await fetchNumbers(relaxedA, 1);
          const validA = validateProductsAgainstConstraints(resA.products, relaxedA);
          if (validA && validA.length > 0) {
            result = { ...resA, products: validA };
            effectiveSearchJSON = relaxedA;
            const catName = formatCategoryName(searchJSON?.category || effectiveSearchJSON.category);
            const budgetFormatted = Number(effectiveSearchJSON.maxPrice).toLocaleString('en-IN');
            if (lang === 'English') {
              fallbackNote = `\n\n📌 *Note:* Pure ${catName} start in higher luxury price tiers. However, here are outstanding VIP numbers available within your *₹${budgetFormatted}* budget:`;
            } else if (lang === 'Hindi') {
              fallbackNote = `\n\n📌 *नोट:* ${catName} लक्ज़री सेगमेंट में आते हैं। लेकिन आपके *₹${budgetFormatted}* के बजट में ये शानदार VIP नंबर उपलब्ध हैं:`;
            } else {
              fallbackNote = `\n\n📌 *Note:* Pure ${catName} luxury segment mein aate hain. Lekin aapke *₹${budgetFormatted}* ke budget mein ye shandar VIP numbers available hain:`;
            }
          }
        }

        // 2. Category + restrictive sub-filters (scoreSum, anywhere) had 0 results
        else if (effectiveSearchJSON.category && (effectiveSearchJSON.scoreSum || effectiveSearchJSON.anywhere)) {
          const relaxedC = { category: effectiveSearchJSON.category };
          if (effectiveSearchJSON.startsWith) relaxedC.startsWith = effectiveSearchJSON.startsWith;
          if (effectiveSearchJSON.endsWith) relaxedC.endsWith = effectiveSearchJSON.endsWith;
          if (effectiveSearchJSON.notContain) relaxedC.notContain = effectiveSearchJSON.notContain;
          if (effectiveSearchJSON.maxPrice) relaxedC.maxPrice = effectiveSearchJSON.maxPrice;
          const resC = await fetchNumbers(relaxedC, 1);
          const validC = validateProductsAgainstConstraints(resC.products, relaxedC);
          if (validC && validC.length > 0) {
            result = { ...resC, products: validC };
            effectiveSearchJSON = relaxedC;
            const catName = formatCategoryName(effectiveSearchJSON.category);
            if (lang === 'English') {
              fallbackNote = `\n\n📌 *Note:* That exact sub-pattern combination in ${catName} is currently unavailable, but here are top available ${catName}:`;
            } else {
              fallbackNote = `\n\n📌 *Note:* Is exact combination mein abhi number available nahi hai, par is category ke top VIP numbers ye rahe:`;
            }
          }
        }

        // 3. Digit pattern + scoreSum had 0 results: search digits directly without scoreSum
        else if (effectiveSearchJSON.scoreSum && (effectiveSearchJSON.anywhere || effectiveSearchJSON.endsWith || effectiveSearchJSON.startsWith)) {
          const relaxedD = { anywhere: effectiveSearchJSON.anywhere, endsWith: effectiveSearchJSON.endsWith, startsWith: effectiveSearchJSON.startsWith };
          if (effectiveSearchJSON.notContain) relaxedD.notContain = effectiveSearchJSON.notContain;
          if (effectiveSearchJSON.maxPrice) relaxedD.maxPrice = effectiveSearchJSON.maxPrice;
          const resD = await fetchNumbers(relaxedD, 1);
          const validD = validateProductsAgainstConstraints(resD.products, relaxedD);
          if (validD && validD.length > 0) {
            result = { ...resD, products: validD };
            effectiveSearchJSON = relaxedD;
            if (lang === 'English') {
              fallbackNote = `\n\n📌 *Note:* Here are top numbers featuring your requested digits:`;
            } else {
              fallbackNote = `\n\n📌 *Note:* Aapke pasandeeda digits ke saath ye top VIP numbers available hain:`;
            }
          }
        }

        // 4. startsWith yielded 0 results: try relaxing startsWith to anywhere!
        else if (effectiveSearchJSON.startsWith) {
          const relaxedS = { ...effectiveSearchJSON, anywhere: effectiveSearchJSON.startsWith };
          delete relaxedS.startsWith;
          const resS = await fetchNumbers(relaxedS, 1);
          const validS = validateProductsAgainstConstraints(resS.products, relaxedS);
          if (validS && validS.length > 0) {
            result = { ...resS, products: validS };
            effectiveSearchJSON = relaxedS;
            if (lang === 'English') {
              fallbackNote = `\n\n📌 *Note:* Exact numbers starting with *${effectiveSearchJSON.anywhere}* are currently rare, but here are outstanding VIP numbers featuring *${effectiveSearchJSON.anywhere}*:`;
            } else if (lang === 'Hindi') {
              fallbackNote = `\n\n📌 *नोट:* *${effectiveSearchJSON.anywhere}* से शुरू होने वाले नंबर अभी सीमित हैं, लेकिन *${effectiveSearchJSON.anywhere}* वाले शानदार VIP नंबर ये रहे:`;
            } else {
              fallbackNote = `\n\n📌 *Note:* Starting *${effectiveSearchJSON.anywhere}* mein filhal exact number nahi mila, lekin *${effectiveSearchJSON.anywhere}* wale top VIP numbers ye rahe:`;
            }
          }
        }
      }

      const productsBlock = formatProducts(
        result.products, result.totalCount, result.currentPage, result.totalPages, lang
      );

      if (productsBlock) {
        if (fallbackNote) {
          conversationalText = conversationalText
            ? (conversationalText + fallbackNote + '\n\n' + productsBlock)
            : (fallbackNote.trim() + '\n\n' + productsBlock);
        } else {
          conversationalText = conversationalText
            ? (conversationalText + '\n\n' + productsBlock)
            : productsBlock;
        }
        return {
          reply: conversationalText,
          conversationalIntro: conversationalIntro,
          searchJSON: effectiveSearchJSON,
          model: usedModel,
          escalate: false,
          sendDocument: docToSend,
          sendDocuments: docToSend ? [docToSend] : [],
          totalCount: result.totalCount,
          totalPages: result.totalPages,
          currentPage: result.currentPage,
        };
      } else {
        // Engaging consultative follow-up — NEVER an abrupt dead-end!
        let engagingFollowUp;
        const hasSpecificCriteria = effectiveSearchJSON && (effectiveSearchJSON.startsWith || effectiveSearchJSON.endsWith || effectiveSearchJSON.notContain);

        if (lang === 'English') {
          if (hasSpecificCriteria) {
            engagingFollowUp = `\n\nI searched our live inventory of 1 Lakh+ VIP numbers, but currently there are no active numbers matching all your specific criteria.\n\n` +
              `Because your requirements are very unique, our Senior VIP Consultant can check unlisted operator allotments directly for you!\n\n` +
              `Would you like me to connect you with our consultant (reply *"agent"* or call *9222 222 007*), or would you like to explore alternative patterns or budgets? 😊`;
          } else {
            engagingFollowUp = `\n\nThe exact combination you're looking for isn't in our active inventory right now.\n\n` +
              `Don't worry at all! We have over 1 Lakh+ VIP mobile numbers in our collection. Tell me:\n` +
              `🔹 Do you have any favourite digits (like 9, 7, 5, or 0)?\n` +
              `🔹 Would you like to see popular styles like Doubling, 786 series, or your Lucky Sum?\n\n` +
              `Tell me your preference and I'll find the best options for you right away! 😊`;
          }
        } else if (lang === 'Hindi') {
          if (hasSpecificCriteria) {
            engagingFollowUp = `\n\nमैंने हमारे 1 लाख+ VIP नंबर्स के पूरे संग्रह में देखा, लेकिन आपके द्वारा मांगे गए सभी विशिष्ट मानदंडों से मेल खाता नंबर अभी एक्टिव स्टॉक में उपलब्ध नहीं है।\n\n` +
              `आपकी पसंद काफी खास है! हमारे सीनियर VIP कंसल्टेंट सीधे टेलीकॉम ऑपरेटरों से नए अलॉटमेंट चेक कर सकते हैं।\n\n` +
              `क्या मैं आपको हमारे कंसल्टेंट से कनेक्ट करूँ (reply *"agent"* या कॉल करें *9222 222 007*), या आप कोई अन्य पैटर्न देखना चाहेंगे? 😊`;
          } else {
            engagingFollowUp = `\n\nआपके द्वारा मांगा गया सटीक कॉम्बिनेशन अभी हमारे एक्टिव स्टॉक में उपलब्ध नहीं है।\n\n` +
              `लेकिन चिंता की कोई बात नहीं! हमारे पास 1 लाख से अधिक VIP नंबर्स का विशाल संग्रह है। आप मुझे बताइए:\n` +
              `🔹 आपका कोई पसंदीदा अंक है (जैसे 9, 7, 5 या 0)?\n` +
              `🔹 या आप डबलिंग, 786 सीरीज़ या अपने लकी सम में नंबर देखना चाहेंगे?\n\n` +
              `आप बताइए, मैं तुरंत आपके लिए बेहतरीन विकल्प निकाल कर दिखाती हूँ! 😊`;
          }
        } else {
          // Hinglish
          if (hasSpecificCriteria) {
            engagingFollowUp = `\n\nMaine hamare 1 Lakh+ VIP numbers ke pure collection mein check kiya, lekin filhal aapke sabhi specific criteria ko match karne wala number active stock mein nahi mila.\n\n` +
              `Aapki choice kaafi unique hai! Hamare Senior VIP Consultant direct telecom operators se fresh unlisted inventory check karke aapke liye arrange kar sakte hain.\n\n` +
              `Kya main aapki chat hamare consultant ko connect kar doon (reply *"agent"* ya call *9222 222 007*), ya aap koi doosra pattern ya budget try karna chahenge? 😊`;
          } else {
            engagingFollowUp = `\n\nAapne jo exact combination manga hai, woh is waqt hamare active collection mein available nahi hai.\n\n` +
              `Lekin fikar bilkul mat kijiye! Hamare paas 1 Lakh+ VIP numbers hain. Aap mujhe batayein:\n` +
              `🔹 Aapka koi favourite digit hai (jaise 9, 7, 5, 0)?\n` +
              `🔹 Ya kisi specific category jaise Doubling, 786 series, ya apne Lucky Sum mein number dekhna chahenge?\n\n` +
              `Aap jo bataenge, main turant best options nikal ke dikhati hoon! 😊`;
          }
        }
        conversationalText = stripPhantomQuestions(conversationalText);
        conversationalText = conversationalText ? (conversationalText + engagingFollowUp) : engagingFollowUp.trim();
        return { reply: conversationalText, conversationalIntro: conversationalIntro, searchJSON: effectiveSearchJSON, model: usedModel, escalate: false, sendDocument: docToSend, sendDocuments: docToSend ? [docToSend] : [] };
      }
    } catch (searchErr) {
      console.error('[Agent] Search failed:', searchErr.message);
    }
  }

  conversationalText = stripPhantomQuestions(conversationalText);
  return { reply: conversationalText, conversationalIntro: conversationalIntro, searchJSON: null, model: usedModel, escalate: false, sendDocument: docToSend, sendDocuments: docToSend ? [docToSend] : [] };
}
