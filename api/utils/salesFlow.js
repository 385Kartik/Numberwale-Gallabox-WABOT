// How Eva sells and when she hands over to the team.
// - complaints and delayed orders: apologise and send the chat to the team
// - price objections, "I'll think about it", "cheaper elsewhere": fixed, honest replies
// - nothing matches: suggest the nearest numbers and say what changed
// No false urgency, and no discount beyond the live coupon codes.

export const SALES_PROMPT_LINES = [
  '## 🤝 SELLING WELL',
  '- When they ask to see numbers, show numbers first and ask about budget or digits afterwards. Ask a question first only when they have not asked to see anything.',
  '- When they hesitate: acknowledge it, give one true reason (official GST invoice, money back if porting fails, working since 2010), suggest the nearest thing that fits, and ask before listing numbers.',
  '- End with a gentle next step when it helps.',
  '- The system adds your recommended pick under every number list, so do not name a number from a list you have not seen.',
  '- NEVER create false urgency or scarcity ("only today", "last piece", "someone else is buying"), never criticise other sellers, and never invent a discount.',
];

const TEN_DIGITS = /(?:\+?91[\s-]*)?\d(?:[\s-]?\d){9}/g;
import { FEATURED } from './recommend.js';
const pick = (table, lang) => table[lang] || table.Hinglish;
const rupees = n => `₹${Number(n).toLocaleString('en-IN')}`;
export const withGst = subtotal => Number(subtotal) + Math.round(Number(subtotal) * 0.18);
const lastBotText = history => [...(history || [])].reverse().find(h => h.role === 'bot')?.text || '';

// ── Complaints ───────────────────────────────────────────────────────
const HYPOTHETICAL = /\b(?:agar|if|kya\s+hoga)\b|\b(?:to|toh)\s*\?|अगर|જો\s|जर\s/i;
const ORDER_THING = /\b(?:upc|sim|order|payment|paise|paisa|invoice|bill|activation|activate|port\w*|delivery|refund|mera\s+number|my\s+number)\b|यूपीसी|सिम|ऑर्डर|पेमेंट|पैसे|ઓર્ડર|સિમ|पैसे/i;
const STILL_WAITING = /\b(?:abh?i\s+tak|ab\s+tak|still|yet|kab\s+se|since\s+\d+|\d+\s*(?:din|days?|ghante|hours?|hafte|weeks?)\s+(?:ho\s*ga\w*|se|ago|since))\b|अभी\s*तक|अब\s*तक|દિવસ\s+થ|હજુ|હજી|अजून|अद्याप/i;
const NOT_DONE = /\b(?:nahi|nahin|nhi|nai|not|no|haven'?t|didn'?t|hasn'?t|pending)\b|नहीं|नाही|નથી/i;
const MONEY_STUCK = /\b(?:paise|paisa|payment|amount|money)\b.{0,25}\b(?:kat\w*|deduct\w*|debit\w*)\b.{0,60}\b(?:nahi|nhi|not|no)\b/i;
const BAD = 'bekar|bakwas|ghatiya|worst|pathetic|useless|faltu|third\\s+class|kharab|bad|poor|घटिया|बेकार';
const SERVICE = 'service|company|support|response|experience|सर्विस|कंपनी';
const BAD_SERVICE = new RegExp(`(?:${BAD})\\s+(?:\\S+\\s+)?(?:${SERVICE})|(?:${SERVICE})\\s+(?:\\S+\\s+){0,2}?(?:${BAD})`, 'i');
const ACCUSATION = /\b(?:you\s+(?:people\s+)?(?:are\s+)?(?:a\s+)?(?:fraud|cheat\w*|scam\w*)|fraud\s+(?:company|ho\s*gaya|kiya|kar\s*diya)|dhokha\s+(?:diya|hua)|cheat\s+(?:kiya|ho\s*gaya)|scam\s+(?:kiya|hua|ho\s*gaya))\b|धोखा\s+(?:दिया|हुआ)/i;
const SAYS_COMPLAINT = /\b(?:complaint|shikayat)\b|शिकायत|तक्रार|ફરિયાદ/i;

export function isComplaint(message) {
  const text = String(message || '');
  if (BAD_SERVICE.test(text) || SAYS_COMPLAINT.test(text)) return true;
  if (HYPOTHETICAL.test(text)) return false;
  if (ACCUSATION.test(text) || MONEY_STUCK.test(text)) return true;
  return ORDER_THING.test(text) && STILL_WAITING.test(text) && NOT_DONE.test(text);
}

export function getComplaintReply(lang, officeStatus) {
  const closed = officeStatus && officeStatus.isOpen === false;
  const when = `${officeStatus?.nextWorkingDay || 'tomorrow'} ${officeStatus?.nextWorkingTime || '10:00 AM'}`;
  return pick({
    English: `I'm really sorry about this. I've sent your chat to our team as urgent, and they'll check it and reply here.${closed ? ` The office is closed right now, so they'll pick it up on ${when}.` : ''}\n\nPlease share your order ID or number so they can check faster.`,
    Hindi: `आपको ये परेशानी हुई, इसके लिए माफ़ी। मैंने आपकी चैट टीम को अर्जेंट भेज दी है, वो चेक करके यहीं जवाब देंगे।${closed ? ` ऑफिस अभी बंद है, इसलिए टीम ${when} से देखेगी।` : ''}\n\nऑर्डर ID या नंबर भेज दीजिए, तो जल्दी चेक हो जाएगा।`,
    Gujarati: `તમને તકલીફ પડી એ બદલ માફી. મેં તમારી ચેટ ટીમને તાત્કાલિક મોકલી છે, તેઓ ચેક કરીને અહીં જ જવાબ આપશે.${closed ? ` ઓફિસ હમણાં બંધ છે, એટલે ટીમ ${when} થી જોશે.` : ''}\n\nઓર્ડર ID કે નંબર મોકલો, જેથી ઝડપથી ચેક થાય.`,
    Marathi: `तुम्हाला त्रास झाला, त्याबद्दल माफी. मी तुमची चॅट टीमकडे तातडीने पाठवली आहे, ते तपासून इथेच उत्तर देतील.${closed ? ` ऑफिस आत्ता बंद आहे, त्यामुळे टीम ${when} पासून बघेल.` : ''}\n\nऑर्डर ID किंवा नंबर पाठवा, म्हणजे लवकर तपासता येईल.`,
    Hinglish: `Aapko ye pareshani hui, iske liye sorry. Maine aapki chat team ko urgent bhej di hai, wo check karke yahin jawab denge.${closed ? ` Office abhi band hai, isliye team ${when} se dekhegi.` : ''}\n\nOrder ID ya number bhej dijiye, to jaldi check ho jayega.`,
  }, lang);
}

// ── Sales moments ────────────────────────────────────────────────────
const PRICE_PUSH = /\b(?:mehe?n?ga|mahanga|mehnga|costly|expensive|overpriced|(?:price|rate)\s+(?:\S+\s+)?(?:zyada|jyada|high|kam)|(?:zyada|jyada)\s+(?:price|rate|hai)|kam\s+(?:karo|kar\s?do|kardo|kijiye|karenge|karoge|kar\s+sakte|ho\s+sakta|hoga)|kuch\s+kam|thoda\s+kam|sast[aei]\s+(?:kar\w*|kijiye)|discount\w*|(?:last|best|final)\s+(?:price|rate)|kuch\s+possible|m(?:e|ein)\s+(?:de\s*do|dedo|doge|milega)|negotiat\w*|offers?|coupon|budget\s+(?:nahi|nhi)|itna\s+(?:budget|nahi|nhi))\b|महंगा|महँगा|डिस्काउंट|कम\s+(?:करो|कीजिए|करें|होगा)|મોંઘ|ડિસ્કાઉન્ટ|ઓછા?\s+કર|महाग|कमी\s+कर/i;
const NOT_A_PRICE_TALK = /\b(?:dikha\w*|dikao|show|similar|alternativ\w*|options?|numbers|ending|starting|upc|port\w*|mnp|activat\w*|deliver\w*|cod|cash\s+on|emi|refund|cancel\w*|invoice|software|chatbot|bot|website|crm|automation)\b|दिखा|બતાવ|दाखव/i;
const ELSEWHERE = /\b(?:(?:dusri|doosri|dusre|kisi\s+aur|another|other)\s+(?:website|site|app|jagah|dealer|shop|company)|kahi\s+aur|kahin\s+aur|elsewhere)\b|दूसरी\s+(?:वेबसाइट|साइट|जगह)|બીજી\s+(?:વેબસાઇટ|જગ્યા)/i;
const THINKING = /\b(?:soch\s*(?:ke|kar)?\s*(?:bata\w*|dekh\w*)|sochta|sochti|sochenge|sochunga|sochungi|let\s+me\s+think|i(?:'ll|\s+will)\s+think|think\s+about\s+it|baad\s+(?:me|mein)\s+(?:bata\w*|dekh\w*|karta|karti|karunga|karungi)|will\s+(?:let\s+you\s+know|get\s+back))\b|सोच\s*(?:कर|के)\s*बता|बाद\s+में\s+बता|विचार\s+करून|વિચારીને/i;

// "Cheaper ones", "sabse saste": the cheapest of what they are looking at ("sasta nahi" and "sasta karo" are not)
export const ASKS_CHEAPEST = /\b(?:sast[aei]|cheap\w*|lowest|sabse\s+kam|kam\s+(?:price|daam|rate)\s+(?:wale|me|mein)|budget\s+friendly|affordable|isse\s+kam|aur\s+kam)\b(?![^.?!]{0,12}\b(?:nahi|nhi|not|mat|kar\w*|kijiye|chal\w*)\b)|सस्ते|सस्ता|સસ્તા|स्वस्त/i;

// The question that ends a price reply; a "haan" or an amount after it runs the search
const OFFER_MARK = /dikha doon\?|shall i show you|दिखा दूँ\?|બતાવું\?|दाखवू का\?/i;
const STUCK_MARK = /atak price pe|price, the number|अटक कीमत|અટક કિંમત|अडचण किंमत/i;
const YES = /^\W*(?:ok|okay|yes|yeah|ha|haa|haan|han|ji|sure|theek\s+hai|thik\s+hai|dikha\w*|dikhao|dikha\s+do|show|send|bhejo|bhej\s+do|हाँ|हां|जी|दिखाओ|દેખાડો|હા|होय|दाखवा)(?:\s+(?:ji|please|pls|dikhao|dikha\s+do|bhejo|do))*\W*$/i;

export function extractAmount(message) {
  const text = String(message || '').replace(TEN_DIGITS, ' ').replace(/(\d),(?=\d)/g, '$1');
  let m = text.match(/(\d+(?:\.\d+)?)\s*(?:k\b|hazaa?r|thousand|हज़ार|हजार|હજાર)/i);
  if (m) return Math.round(Number(m[1]) * 1000);
  m = text.match(/(\d+(?:\.\d+)?)\s*(?:lakhs?\b|lacs?\b|लाख|લાખ)/i);
  if (m) return Math.round(Number(m[1]) * 100000);
  m = text.match(/(?<!\d)(\d{3,7})(?!\d)(?!\s*(?:ending|wala|digit|se\s+start))/i);
  const n = m ? Number(m[1]) : 0;
  return n >= 500 && n <= 5000000 ? n : null;
}

/** @returns {{type: 'price'|'elsewhere'|'thinking'|'cheaper'|'show_cheaper', kind?: string, amount?: number|null}|null} */
export function detectSalesMove(message, history = []) {
  const text = String(message || '').trim();
  const bare = text.replace(TEN_DIGITS, ' ');
  const lastBot = lastBotText(history);

  if (OFFER_MARK.test(lastBot)) {
    const amountOnly = extractAmount(bare) && bare.split(/\s+/).length <= 5 && !PRICE_PUSH.test(bare);
    if (YES.test(text) || amountOnly) {
      let amount = extractAmount(bare);
      if (!amount) {
        const counter = [...history].reverse().find(h => h.role === 'user' && PRICE_PUSH.test(h.text) && extractAmount(h.text));
        amount = counter ? extractAmount(counter.text) : null;
      }
      return { type: 'show_cheaper', amount };
    }
  }
  if (ELSEWHERE.test(bare)) return { type: 'elsewhere' };
  if (THINKING.test(bare)) return { type: 'thinking' };
  if (ASKS_CHEAPEST.test(bare) && !extractAmount(bare)) return { type: 'cheaper' };

  const answeredStuck = STUCK_MARK.test(lastBot) && /\b(?:price|rate|budget|paisa|paise)\b|कीमत|કિંમત|किंमत/i.test(bare);
  if (answeredStuck || (PRICE_PUSH.test(bare) && !NOT_A_PRICE_TALK.test(bare))) {
    const amount = extractAmount(bare);
    const kind = amount ? 'counter'
      : /\b(?:mehe?n?ga|mahanga|mehnga|costly|expensive|overpriced|zyada|jyada|high|budget|itna)\b|महंगा|महँगा|મોંઘ|महाग/i.test(bare) || answeredStuck ? 'costly'
      : 'ask';
    return { type: 'price', kind, amount };
  }
  return null;
}

/** The number the chat is currently about: in this message, else in the last few messages. */
export function findRecentNumber(message, history = []) {
  const read = t => (String(t || '').match(TEN_DIGITS) || []).map(x => x.replace(/\D/g, '').slice(-10)).filter(n => !/^922222200\d$/.test(n));
  const now = read(message);
  if (now.length) return now[0];
  for (const entry of [...history].slice(-6).reverse()) {
    const found = read(entry.text);
    if (found.length && (entry.role === 'bot' || new Set(found).size === 1)) return found[0];
    if (found.length) return null;
  }
  return null;
}

// Only a coupon whose slab really covers this price
export function eligibleCoupon(coupons, subtotal) {
  return (coupons || [])
    .filter(c => subtotal >= (Number(c.minOrderValue) || 0) && (c.maxOrderValue == null || subtotal <= Number(c.maxOrderValue)))
    .sort((a, b) => (Number(b.minOrderValue) || 0) - (Number(a.minOrderValue) || 0))[0] || null;
}
const offText = c => c.discountType === 'percentage' ? `${c.discountValue}%` : rupees(c.discountValue);
function slabText(c) {
  const min = Number(c.minOrderValue) || 0;
  const range = min ? `${rupees(min)}+` : c.maxOrderValue != null ? `up to ${rupees(c.maxOrderValue)}` : '';
  return `*${c.code}* ${offText(c)} off${range ? ` (${range})` : ''}`;
}

const PRICE_TEXT = {
  English: {
    open: { costly: 'I understand 🙂', ask: 'Sure.', counter: '' },
    cannot: a => `This one won't be possible at ${a}.`,
    fits: (a, after, c) => c ? `That works 🙂 With code *${c.code}* it comes to ${after}, within your ${a}.` : `This fits your ${a} budget 🙂`,
    total: (n, t) => `*${n}* comes to ${t} in total, with an official GST invoice, and a full refund if porting fails.`,
    coupon: (c, after) => `With code *${c.code}* it comes to ${after}.`,
    lowest: 'That is the lowest online price.',
    offerAt: a => `Shall I show you similar numbers within ${a}?`,
    offer: 'Tell me your budget, or shall I show you similar numbers that cost less?',
    offerKnown: 'Shall I show you numbers within your budget?',
    general: list => `${list}Which budget do you have in mind? Tell me, and shall I show you good numbers within it?`,
    slabs: s => `Coupons at checkout (on the price before GST): ${s}. `,
    listAt: a => `Similar ones within ${a}:`,
    listCheaper: 'A few similar ones for a little less:',
    buyLink: n => `To book this one: https://numberwale.com/cart-add/${n}`,
  },
  Hindi: {
    open: { costly: 'समझ सकती हूँ 🙂', ask: 'जी।', counter: '' },
    cannot: a => `${a} में ये नंबर नहीं हो पाएगा।`,
    fits: (a, after, c) => c ? `हो जाएगा 🙂 कोड *${c.code}* लगाने पर ये ${after} में पड़ेगा, आपके ${a} के अंदर।` : `ये आपके ${a} के बजट में आ रहा है 🙂`,
    total: (n, t) => `*${n}* का कुल ${t} है, पक्के GST बिल के साथ, और पोर्ट न हो पाए तो पूरे पैसे वापस।`,
    coupon: (c, after) => `कोड *${c.code}* लगाने पर ये ${after} में पड़ेगा।`,
    lowest: 'ऑनलाइन सबसे कम यही है।',
    offerAt: a => `${a} के अंदर ऐसे ही नंबर दिखा दूँ?`,
    offer: 'अपना बजट बताइए, या इससे सस्ते ऐसे ही नंबर दिखा दूँ?',
    offerKnown: 'आपके बजट के अंदर वाले नंबर दिखा दूँ?',
    general: list => `${list}आपका बजट कितना है? बताइए, उसमें अच्छे नंबर दिखा दूँ?`,
    slabs: s => `चेकआउट पर कूपन (GST से पहले की कीमत पर): ${s}। `,
    listAt: a => `${a} के अंदर ऐसे ही ये रहे:`,
    listCheaper: 'थोड़ा कम में ऐसे ही ये भी देख लीजिए:',
    buyLink: n => `यही लेना हो तो: https://numberwale.com/cart-add/${n}`,
  },
  Gujarati: {
    open: { costly: 'સમજી શકું છું 🙂', ask: 'જી.', counter: '' },
    cannot: a => `${a} માં આ નંબર નહીં થઈ શકે.`,
    fits: (a, after, c) => c ? `થઈ જશે 🙂 કોડ *${c.code}* સાથે આ ${after} માં પડશે, તમારા ${a} ની અંદર.` : `આ તમારા ${a} ના બજેટમાં આવે છે 🙂`,
    total: (n, t) => `*${n}* નું કુલ ${t} છે, GST બિલ સાથે, અને પોર્ટ ન થાય તો પૂરા પૈસા પાછા.`,
    coupon: (c, after) => `કોડ *${c.code}* લગાવશો તો આ ${after} માં પડશે.`,
    lowest: 'ઓનલાઈન સૌથી ઓછું આ જ છે.',
    offerAt: a => `${a} ની અંદર આવા જ નંબર બતાવું?`,
    offer: 'તમારું બજેટ કહો, કે આનાથી સસ્તા આવા નંબર બતાવું?',
    offerKnown: 'તમારા બજેટની અંદરના નંબર બતાવું?',
    general: list => `${list}તમારું બજેટ કેટલું છે? કહો, તેમાં સારા નંબર બતાવું?`,
    slabs: s => `ચેકઆઉટ પર કૂપન (GST પહેલાંની કિંમત પર): ${s}. `,
    listAt: a => `${a} ની અંદર આવા જ આ રહ્યા:`,
    listCheaper: 'થોડા ઓછામાં આવા પણ જુઓ:',
    buyLink: n => `આ જ લેવો હોય તો: https://numberwale.com/cart-add/${n}`,
  },
  Marathi: {
    open: { costly: 'समजू शकते 🙂', ask: 'हो.', counter: '' },
    cannot: a => `${a} मध्ये हा नंबर होणार नाही.`,
    fits: (a, after, c) => c ? `होईल 🙂 कोड *${c.code}* वापरल्यास हा ${after} मध्ये पडेल, तुमच्या ${a} च्या आत.` : `हा तुमच्या ${a} च्या बजेटमध्ये बसतो 🙂`,
    total: (n, t) => `*${n}* ची एकूण किंमत ${t} आहे, GST बिलसह, आणि पोर्ट झाला नाही तर पूर्ण पैसे परत.`,
    coupon: (c, after) => `कोड *${c.code}* वापरल्यास हा ${after} मध्ये पडेल.`,
    lowest: 'ऑनलाइन सर्वात कमी हीच आहे.',
    offerAt: a => `${a} च्या आत असेच नंबर दाखवू का?`,
    offer: 'तुमचं बजेट सांगा, की यापेक्षा स्वस्त असेच नंबर दाखवू का?',
    offerKnown: 'तुमच्या बजेटमधले नंबर दाखवू का?',
    general: list => `${list}तुमचं बजेट किती आहे? सांगा, त्यात चांगले नंबर दाखवू का?`,
    slabs: s => `चेकआउटला कूपन (GST आधीच्या किंमतीवर): ${s}. `,
    listAt: a => `${a} च्या आत असेच हे घ्या:`,
    listCheaper: 'थोड्या कमी किंमतीत असेच हे पण बघा:',
    buyLink: n => `हाच घ्यायचा असेल तर: https://numberwale.com/cart-add/${n}`,
  },
  Hinglish: {
    open: { costly: 'Samajh sakti hoon 🙂', ask: 'Ji.', counter: '' },
    cannot: a => `${a} me ye number nahi ho payega.`,
    fits: (a, after, c) => c ? `Ho jayega 🙂 Code *${c.code}* lagane par ye ${after} me padega, aapke ${a} ke andar.` : `Ye aapke ${a} ke budget me aa raha hai 🙂`,
    total: (n, t) => `*${n}* ka total ${t} hai, pakke GST bill ke saath, aur port na ho paya to poore paise wapas.`,
    coupon: (c, after) => `Code *${c.code}* lagane par ye ${after} me pad jayega.`,
    lowest: 'Online sabse kam yahi hai.',
    offerAt: a => `${a} ke andar isi jaise numbers dikha doon?`,
    offer: 'Apna budget bataiye, ya isse saste isi jaise numbers dikha doon?',
    offerKnown: 'Aapke budget ke andar wale numbers dikha doon?',
    general: list => `${list}Aapka budget kitna hai? Bataiye, usme achhe numbers dikha doon?`,
    slabs: s => `Checkout par coupon lagte hain (GST se pehle wale price par): ${s}. `,
    listAt: a => `${a} ke andar isi jaise ye rahe, dekh lijiye:`,
    listCheaper: 'Thoda kam me isi jaise ye bhi dekh lijiye:',
    buyLink: n => `Isi ko lena ho to: https://numberwale.com/cart-add/${n}`,
  },
};

// What the customer pays after the coupon (coupons apply to the price before GST)
export function priceAfterCoupon(subtotal, coupon) {
  if (!coupon) return withGst(subtotal);
  let off = coupon.discountType === 'percentage' ? subtotal * Number(coupon.discountValue) / 100 : Number(coupon.discountValue);
  if (coupon.maxDiscount) off = Math.min(off, Number(coupon.maxDiscount));
  return withGst(Math.max(0, Math.round(subtotal - off)));
}

export function getPriceReply({ lang, target, coupons = [], move, history = [], listFound = false }) {
  const t = pick(PRICE_TEXT, lang);
  if (!target) {
    const slabs = coupons
      .filter(c => !move.knownBudget || (Number(c.minOrderValue) || 0) <= move.knownBudget)
      .sort((a, b) => (Number(a.minOrderValue) || 0) - (Number(b.minOrderValue) || 0))
      .map(slabText);
    const list = (move.kind === 'ask' || move.knownBudget) && slabs.length ? t.slabs(slabs.join(', ')) : '';
    const question = move.knownBudget ? `${list}${t.offerKnown}` : t.general(list);
    return `${t.open[move.kind] ? `${t.open[move.kind]} ` : ''}${question}`;
  }
  const total = withGst(target.subtotal);
  const coupon = eligibleCoupon(coupons, Number(target.subtotal));
  const best = priceAfterCoupon(Number(target.subtotal), coupon);
  const name = target.formattedNumber || target.number;
  // Their offer covers the price after the coupon: close the sale
  if (move.amount && move.amount >= best) return `${t.fits(rupees(move.amount), rupees(best), coupon)}\n\nhttps://numberwale.com/cart-add/${target.number}`;
  // Already told them the total and the guarantee in this chat: do not recite it again
  const told = history.some(h => h.role === 'bot' && h.text?.includes(rupees(total)) && /GST\s*(?:bill|invoice|बिल|બિલ)/i.test(h.text));
  const first = [
    t.open[move.kind],
    move.amount ? t.cannot(rupees(move.amount)) : '',
    told ? `*${name}* (${rupees(total)}).` : t.total(name, rupees(total)),
    coupon ? t.coupon(coupon, rupees(best)) : '',
    move.kind === 'ask' || told ? t.lowest : '',
  ].filter(Boolean).join(' ');
  if (listFound) return `${first}\n\n${move.amount ? t.listAt(rupees(move.amount)) : t.listCheaper}`;
  if (move.kind === 'ask') return `${first}\n\n${t.buyLink(target.number)}`;
  return `${first}\n\n${move.amount ? t.offerAt(rupees(move.amount)) : t.offer}`;
}

export function getElsewhereReply(lang) {
  return pick({
    English: "That can happen 🙂 When comparing, check whether you get an official GST invoice and a refund if porting fails; with us you get both.\n\nWhich number did you see, and at what price?",
    Hindi: 'हो सकता है 🙂 तुलना करते समय देख लीजिए कि पक्का GST बिल और पोर्ट न होने पर पैसे वापसी मिलती है या नहीं; हमारे यहाँ दोनों मिलते हैं।\n\nकौन सा नंबर, किस कीमत पर दिखा?',
    Gujarati: 'એવું બની શકે 🙂 સરખાવતી વખતે જોજો કે GST બિલ અને પોર્ટ ન થાય તો પૈસા પાછા મળે છે કે નહીં; અમારે ત્યાં બંને મળે છે.\n\nકયો નંબર, કેટલામાં જોયો?',
    Marathi: 'असं होऊ शकतं 🙂 तुलना करताना GST बिल आणि पोर्ट न झाल्यास पैसे परत मिळतात का ते बघा; आमच्याकडे दोन्ही मिळतात.\n\nकोणता नंबर, किती किंमतीत दिसला?',
    Hinglish: 'Ho sakta hai 🙂 Compare karte waqt dekh lijiye ki pakka GST bill aur port na hone par refund milta hai ya nahi; hamare yahan dono milte hain.\n\nKaunsa number aur kitne me dikha?',
  }, lang);
}

export function getThinkingReply(lang, history = []) {
  if (STUCK_MARK.test(lastBotText(history))) {
    return pick({ English: 'Of course. Message me whenever you decide 🙂', Hindi: 'बिल्कुल, जब मन बने बता दीजिए 🙂', Gujarati: 'ચોક્કસ, નક્કી થાય ત્યારે કહેજો 🙂', Marathi: 'नक्की, ठरलं की सांगा 🙂', Hinglish: 'Bilkul, jab man bane bata dijiye 🙂' }, lang);
  }
  return pick({
    English: "Of course, take your time 🙂 Just so I can help: is it the price, the number itself, or the process you're unsure about?",
    Hindi: 'बिल्कुल, आराम से सोचिए 🙂 बस इतना बताइए, अटक कीमत पर है, नंबर पर, या प्रोसेस पर? उसमें मदद कर दूँगी।',
    Gujarati: 'ચોક્કસ, શાંતિથી વિચારો 🙂 બસ એટલું કહો, અટક કિંમત પર છે, નંબર પર, કે પ્રોસેસ પર? તેમાં મદદ કરીશ.',
    Marathi: 'नक्की, निवांत विचार करा 🙂 फक्त सांगा, अडचण किंमतीची आहे, नंबरची, की प्रोसेसची? त्यात मदत करते.',
    Hinglish: 'Bilkul, aaram se sochiye 🙂 Bas itna bata dijiye, atak price pe hai, number pe, ya process pe? Usme help kar dungi.',
  }, lang);
}

// ── Searching: cheaper options and nearest matches ───────────────────
export async function findCheaperOptions({ target, categorySlug, amount, fetchNumbers, validate }) {
  // Budgets are what the customer pays, GST included
  const maxPrice = amount || (target ? withGst(target.subtotal) - 1 : null);
  if (!maxPrice || maxPrice < 1) return null;
  const tries = [categorySlug ? { category: categorySlug, maxPrice } : null, { maxPrice }].filter(Boolean);
  for (const base of tries) {
    const filters = { ...base, sortPrice: 'highToLow' };
    const result = await fetchNumbers(filters, 1);
    const products = validate(result.products, filters).filter(p => p.productMobileNumber !== target?.number);
    if (products.length) return { result: { ...result, products }, filters, sameType: !!base.category };
  }
  return null;
}

export function getCheaperNote(lang, found, amount) {
  const limit = amount ? rupees(amount) : null;
  const same = found.sameType;
  return pick({
    English: `${same ? 'Similar numbers' : 'Nothing similar in that range, but these are good'} ${limit ? `within ${limit} (GST included)` : 'at a lower price'}:`,
    Hindi: `${same ? 'ऐसे ही नंबर' : 'वैसा पैटर्न इस रेंज में नहीं है, पर ये अच्छे हैं'} ${limit ? `${limit} के अंदर (GST मिलाकर)` : 'कम कीमत में'}:`,
    Gujarati: `${same ? 'આવા જ નંબર' : 'આ રેન્જમાં એવી પેટર્ન નથી, પણ આ સારા છે'} ${limit ? `${limit} ની અંદર (GST સાથે)` : 'ઓછી કિંમતે'}:`,
    Marathi: `${same ? 'असेच नंबर' : 'या रेंजमध्ये तसा पॅटर्न नाही, पण हे चांगले आहेत'} ${limit ? `${limit} च्या आत (GST सह)` : 'कमी किंमतीत'}:`,
    Hinglish: `${same ? 'Isi jaise numbers' : 'Is range me waisa pattern nahi hai, par ye achhe hain'} ${limit ? `${limit} ke andar (GST milake)` : 'kam price me'}:`,
  }, lang);
}

export function getCheapestIntro(lang, name, from) {
  return pick({
    English: name ? `The most affordable ${name} start at ${from} 🙂 If your budget is lower, tell me and I'll find the best within it.` : `Here are the most affordable numbers, from ${from} 🙂 Tell me your budget and I'll find the best within it.`,
    Hindi: name ? `${name} में सबसे कम कीमत वाले ये रहे 🙂 ये ${from} से शुरू होते हैं। बजट इससे कम हो तो बताइए, उसमें सबसे अच्छे दिखा दूँगी।` : `सबसे कम कीमत वाले नंबर ये रहे 🙂 ${from} से शुरू। बजट बताइए तो उसमें सबसे अच्छे ढूँढ दूँगी।`,
    Gujarati: name ? `${name} માં સૌથી ઓછી કિંમતના આ રહ્યા 🙂 ${from} થી શરૂ થાય છે. બજેટ ઓછું હોય તો કહો.` : `સૌથી ઓછી કિંમતના નંબર આ રહ્યા 🙂 ${from} થી શરૂ. બજેટ કહો તો તેમાં સારા શોધી આપું.`,
    Marathi: name ? `${name} मध्ये सर्वात कमी किंमतीचे हे घ्या 🙂 हे ${from} पासून सुरू होतात. बजेट कमी असेल तर सांगा.` : `सर्वात कमी किंमतीचे नंबर हे घ्या 🙂 ${from} पासून. बजेट सांगा, त्यात चांगले शोधून देते.`,
    Hinglish: name ? `${name} me sabse kam price wale ye rahe 🙂 Ye ${from} se shuru hote hain. Isse kam budget ho to bataiye, us range ke best numbers dikha doongi.` : `Sabse kam price wale numbers ye rahe 🙂 ${from} se shuru. Budget bataiye to usme best dhoondh doongi.`,
  }, lang);
}

export function describePattern(f, lang) {
  const english = lang === 'English';
  if (f.endsWith) return `${f.endsWith} ending`;
  if (f.startsWith) return english ? `starting ${f.startsWith}` : `${f.startsWith} se shuru`;
  if (f.anywhere) return english ? `with ${f.anywhere}` : `${f.anywhere} wala`;
  if (f.category) return f.category.split('-').map(w => w.length <= 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)).join(' ');
  return null;
}

/**
 * Nothing matched: offer the closest thing and say exactly what changed.
 * Digits the customer wants to avoid are never relaxed.
 */
export async function findNearestOptions({ filters, lang, fetchNumbers, validate }) {
  const keep = {};
  for (const k of ['startsWith', 'endsWith', 'anywhere', 'category']) if (filters[k]) keep[k] = filters[k];
  const avoid = filters.notContain ? { notContain: filters.notContain } : {};
  const budget = filters.maxPrice ? Number(filters.maxPrice) : null;
  const wanted = describePattern(keep, lang);
  const run = async f => {
    const result = await fetchNumbers(f, 1);
    const products = validate(result.products, f);
    return products.length ? { result: { ...result, products }, filters: f } : null;
  };
  const say = table => pick(table, lang);

  // 1. Same pattern and budget, without the extra conditions
  if (wanted && (filters.scoreSum || filters.mustContain || filters.exactDigitPlacement)) {
    const hit = await run({ ...keep, ...avoid, ...(budget ? { maxPrice: budget } : {}) });
    if (hit) return { ...hit, note: say({
      English: `That exact lucky total or digit placement isn't available, but here are ${wanted} numbers${budget ? ' in your budget' : ''}:`,
      Hindi: `वो lucky total या digit वाली शर्त के साथ नहीं मिला, पर ${wanted} के ये नंबर${budget ? ' आपके बजट में' : ''} हैं:`,
      Hinglish: `Lucky total ya digit wali condition ke saath nahi mila, par ${wanted} ke ye numbers${budget ? ' aapke budget me' : ''} hain:`,
    }) };
  }

  const exact = wanted ? await run({ ...keep, ...avoid, sortPrice: 'lowToHigh' }) : null;
  const from = exact ? rupees(Math.min(...exact.result.products.map(p => withGst(p.pricing?.nwFinalPrice || 0)))) : null;

  // 2. Over budget: say where the wanted pattern starts, then the best that fits the budget
  if (budget) {
    const b = rupees(budget);
    const candidates = [];
    if (keep.endsWith && String(keep.endsWith).length >= 4) candidates.push({ endsWith: String(keep.endsWith).slice(1) });
    for (const category of FEATURED) if (category !== keep.category) candidates.push({ category });
    candidates.push({});
    let near = null;
    for (const c of candidates) {
      near = await run({ ...c, ...avoid, maxPrice: budget, sortPrice: 'highToLow' });
      if (near) break;
    }
    if (near) {
      const kind = describePattern(near.filters, lang);
      return { ...near, note: say({
        English: `${wanted ? `${wanted} ${from ? `start at ${from} with GST, so they won't fit ${b}` : `aren't available within ${b}`}. ` : ''}${kind ? `Within ${b}, ${kind} are the best fit:` : `The most premium numbers within ${b}:`}`,
        Hindi: `${wanted ? `${wanted} ${from ? `GST मिलाकर ${from} से शुरू होते हैं, इसलिए ${b} में नहीं मिलेंगे` : `${b} में नहीं हैं`}। ` : ''}${kind ? `${b} में ${kind} अच्छे मिलेंगे:` : `${b} के अंदर के सबसे प्रीमियम नंबर ये रहे:`}`,
        Hinglish: `${wanted ? `${wanted} ${from ? `GST milake ${from} se shuru hote hain, isliye ${b} me nahi milenge` : `${b} me nahi hain`}. ` : ''}${kind ? `${b} me ${kind} achhe milenge:` : `${b} ke andar ke sabse premium numbers ye rahe:`}`,
      }) };
    }
    if (exact) return { ...exact, note: say({
      English: `Nothing fits that budget right now. The most affordable ${wanted} numbers start at ${from} with GST:`,
      Hindi: `इस बजट में अभी कुछ नहीं है। सबसे सस्ते ${wanted} नंबर GST मिलाकर ${from} से शुरू होते हैं:`,
      Hinglish: `Is budget me abhi kuch nahi hai. Sabse saste ${wanted} numbers GST milake ${from} se shuru hote hain:`,
    }) };
  }

  // 3. No budget given: a shorter version of the pattern
  const digits = String(keep.endsWith || keep.anywhere || '');
  if (digits.length >= 4) {
    const hit = await run({ endsWith: digits.slice(1), ...avoid });
    if (hit) return { ...hit, note: say({
      English: `${wanted} isn't available right now. The closest are ${digits.slice(1)} ending:`,
      Hindi: `${wanted} अभी उपलब्ध नहीं है। सबसे नज़दीकी ${digits.slice(1)} ending वाले ये हैं:`,
      Hinglish: `${wanted} abhi available nahi hai. Sabse nazdeeki ${digits.slice(1)} ending wale ye hain:`,
    }) };
  }
  return null;
}
