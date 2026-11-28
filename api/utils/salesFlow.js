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
  '- NEVER create false urgency or scarcity ("only today", "last piece", "someone else is buying"), never criticise other sellers, and never invent a discount.',
];

const TEN_DIGITS = /(?:\+?91[\s-]*)?\d(?:[\s-]?\d){9}/g;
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
const PRICE_PUSH = /\b(?:mehe?n?ga|mahanga|mehnga|costly|expensive|overpriced|(?:price|rate)\s+(?:\S+\s+)?(?:zyada|jyada|high|kam)|(?:zyada|jyada)\s+(?:price|rate|hai)|kam\s+(?:karo|kar\s?do|kardo|kijiye|karenge|karoge|kar\s+sakte|ho\s+sakta|hoga)|kuch\s+kam|thoda\s+kam|discount\w*|(?:last|best|final)\s+(?:price|rate)|kuch\s+possible|m(?:e|ein)\s+(?:de\s*do|dedo|doge|milega)|negotiat\w*|offers?|coupon|budget\s+(?:nahi|nhi)|itna\s+(?:budget|nahi|nhi))\b|महंगा|महँगा|डिस्काउंट|कम\s+(?:करो|कीजिए|करें|होगा)|મોંઘ|ડિસ્કાઉન્ટ|ઓછા?\s+કર|महाग|कमी\s+कर/i;
const NOT_A_PRICE_TALK = /\b(?:dikha\w*|dikao|show|similar|alternativ\w*|options?|numbers|ending|starting|upc|port\w*|mnp|activat\w*|deliver\w*|cod|cash\s+on|emi|refund|cancel\w*|invoice|software|chatbot|bot|website|crm|automation)\b|दिखा|બતાવ|दाखव/i;
const ELSEWHERE = /\b(?:(?:dusri|doosri|dusre|kisi\s+aur|another|other)\s+(?:website|site|app|jagah|dealer|shop|company)|kahi\s+aur|kahin\s+aur|elsewhere)\b|दूसरी\s+(?:वेबसाइट|साइट|जगह)|બીજી\s+(?:વેબસાઇટ|જગ્યા)/i;
const THINKING = /\b(?:soch\s*(?:ke|kar)?\s*(?:bata\w*|dekh\w*)|sochta|sochti|sochenge|sochunga|sochungi|let\s+me\s+think|i(?:'ll|\s+will)\s+think|think\s+about\s+it|baad\s+(?:me|mein)\s+(?:bata\w*|dekh\w*|karta|karti|karunga|karungi)|will\s+(?:let\s+you\s+know|get\s+back))\b|सोच\s*(?:कर|के)\s*बता|बाद\s+में\s+बता|विचार\s+करून|વિચારીને/i;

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

/** @returns {{type: 'price'|'elsewhere'|'thinking'|'show_cheaper', kind?: string, amount?: number|null}|null} */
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
    const found = new Set(read(entry.text));
    if (found.size === 1) return [...found][0];
    if (found.size > 1) return null;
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
    fits: a => `Good news, this fits your ${a} budget.`,
    total: (n, t) => `*${n}* comes to ${t} in total, with an official GST invoice, and a full refund if porting fails.`,
    coupon: c => `With code *${c.code}* you also get ${offText(c)} off (on the price before GST).`,
    lowest: 'That is the lowest online price.',
    offerAt: a => `Shall I show you similar numbers within ${a}?`,
    offer: 'Tell me your budget, or shall I show you similar numbers that cost less?',
    offerKnown: 'Shall I show you numbers within your budget?',
    general: list => `${list}Which budget do you have in mind? Tell me, and shall I show you good numbers within it?`,
    slabs: s => `Coupons at checkout (on the price before GST): ${s}. `,
  },
  Hindi: {
    open: { costly: 'समझ सकती हूँ 🙂', ask: 'जी।', counter: '' },
    cannot: a => `${a} में ये नंबर नहीं हो पाएगा।`,
    fits: a => `ये आपके ${a} के बजट में आ रहा है।`,
    total: (n, t) => `*${n}* का कुल ${t} है, पक्के GST बिल के साथ, और पोर्ट न हो पाए तो पूरे पैसे वापस।`,
    coupon: c => `कोड *${c.code}* लगाने पर ${offText(c)} की छूट भी मिलेगी (GST से पहले की कीमत पर)।`,
    lowest: 'ऑनलाइन सबसे कम यही है।',
    offerAt: a => `${a} के अंदर ऐसे ही नंबर दिखा दूँ?`,
    offer: 'अपना बजट बताइए, या इससे सस्ते ऐसे ही नंबर दिखा दूँ?',
    offerKnown: 'आपके बजट के अंदर वाले नंबर दिखा दूँ?',
    general: list => `${list}आपका बजट कितना है? बताइए, उसमें अच्छे नंबर दिखा दूँ?`,
    slabs: s => `चेकआउट पर कूपन (GST से पहले की कीमत पर): ${s}। `,
  },
  Gujarati: {
    open: { costly: 'સમજી શકું છું 🙂', ask: 'જી.', counter: '' },
    cannot: a => `${a} માં આ નંબર નહીં થઈ શકે.`,
    fits: a => `આ તમારા ${a} ના બજેટમાં આવે છે.`,
    total: (n, t) => `*${n}* નું કુલ ${t} છે, GST બિલ સાથે, અને પોર્ટ ન થાય તો પૂરા પૈસા પાછા.`,
    coupon: c => `કોડ *${c.code}* લગાવશો તો ${offText(c)} ની છૂટ પણ મળશે (GST પહેલાંની કિંમત પર).`,
    lowest: 'ઓનલાઈન સૌથી ઓછું આ જ છે.',
    offerAt: a => `${a} ની અંદર આવા જ નંબર બતાવું?`,
    offer: 'તમારું બજેટ કહો, કે આનાથી સસ્તા આવા નંબર બતાવું?',
    offerKnown: 'તમારા બજેટની અંદરના નંબર બતાવું?',
    general: list => `${list}તમારું બજેટ કેટલું છે? કહો, તેમાં સારા નંબર બતાવું?`,
    slabs: s => `ચેકઆઉટ પર કૂપન (GST પહેલાંની કિંમત પર): ${s}. `,
  },
  Marathi: {
    open: { costly: 'समजू शकते 🙂', ask: 'हो.', counter: '' },
    cannot: a => `${a} मध्ये हा नंबर होणार नाही.`,
    fits: a => `हा तुमच्या ${a} च्या बजेटमध्ये बसतो.`,
    total: (n, t) => `*${n}* ची एकूण किंमत ${t} आहे, GST बिलसह, आणि पोर्ट झाला नाही तर पूर्ण पैसे परत.`,
    coupon: c => `कोड *${c.code}* वापरल्यास ${offText(c)} सूट पण मिळेल (GST आधीच्या किंमतीवर).`,
    lowest: 'ऑनलाइन सर्वात कमी हीच आहे.',
    offerAt: a => `${a} च्या आत असेच नंबर दाखवू का?`,
    offer: 'तुमचं बजेट सांगा, की यापेक्षा स्वस्त असेच नंबर दाखवू का?',
    offerKnown: 'तुमच्या बजेटमधले नंबर दाखवू का?',
    general: list => `${list}तुमचं बजेट किती आहे? सांगा, त्यात चांगले नंबर दाखवू का?`,
    slabs: s => `चेकआउटला कूपन (GST आधीच्या किंमतीवर): ${s}. `,
  },
  Hinglish: {
    open: { costly: 'Samajh sakti hoon 🙂', ask: 'Ji.', counter: '' },
    cannot: a => `${a} me ye number nahi ho payega.`,
    fits: a => `Ye aapke ${a} ke budget me aa raha hai.`,
    total: (n, t) => `*${n}* ka total ${t} hai, pakke GST bill ke saath, aur port na ho paya to poore paise wapas.`,
    coupon: c => `Code *${c.code}* lagane par ${offText(c)} ki chhoot bhi milegi (GST se pehle wale price par).`,
    lowest: 'Online sabse kam yahi hai.',
    offerAt: a => `${a} ke andar isi jaise numbers dikha doon?`,
    offer: 'Apna budget bataiye, ya isse saste isi jaise numbers dikha doon?',
    offerKnown: 'Aapke budget ke andar wale numbers dikha doon?',
    general: list => `${list}Aapka budget kitna hai? Bataiye, usme achhe numbers dikha doon?`,
    slabs: s => `Checkout par coupon lagte hain (GST se pehle wale price par): ${s}. `,
  },
};

export function getPriceReply({ lang, target, coupons = [], move, history = [] }) {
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
  const short = move.amount && move.amount < total;
  // Already told them the total and the guarantee in this chat: do not recite it again
  const told = history.some(h => h.role === 'bot' && h.text?.includes(rupees(total)) && /GST\s*(?:bill|invoice|बिल|બિલ)/i.test(h.text));
  const first = [
    t.open[move.kind],
    move.amount ? (short ? t.cannot(rupees(move.amount)) : t.fits(rupees(move.amount))) : '',
    told ? `*${target.formattedNumber || target.number}* (${rupees(total)}):` : t.total(target.formattedNumber || target.number, rupees(total)),
    coupon ? t.coupon(coupon) : '',
    move.kind === 'ask' || (told && !coupon) || (told && move.kind === 'costly') ? t.lowest : '',
  ].filter(Boolean).join(' ');
  if (move.amount && !short) return `${first}\n\nhttps://numberwale.com/cart-add/${target.number}`;
  return `${first}\n\n${short ? t.offerAt(rupees(move.amount)) : t.offer}`;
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
  // A budget the customer states includes GST; the catalogue filters on the price before GST
  const maxPrice = amount ? Math.floor(amount / 1.18) : target ? Number(target.subtotal) - 1 : null;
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

  // 2. Over budget: show what fits (total with GST), and tell them where the wanted pattern starts
  if (budget) {
    const fit = Math.floor(budget / 1.18);
    const shorter = keep.endsWith && String(keep.endsWith).length >= 4 ? { endsWith: String(keep.endsWith).slice(1) } : null;
    const near = (shorter && await run({ ...shorter, ...avoid, maxPrice: fit })) || await run({ ...avoid, maxPrice: fit, sortPrice: 'highToLow' });
    if (near) {
      const kind = describePattern(near.filters, lang);
      return { ...near, note: say({
        English: `${wanted ? `No ${wanted} number fits that budget${from ? ` (they start at ${from} with GST)` : ''}. ` : ''}${kind ? `Closest within your budget, ${kind}` : 'These are good ones within your budget'}:`,
        Hindi: `${wanted ? `इस बजट में ${wanted} नंबर नहीं है${from ? ` (ये GST मिलाकर ${from} से शुरू होते हैं)` : ''}। ` : ''}${kind ? `आपके बजट में सबसे नज़दीकी, ${kind}` : 'आपके बजट में ये अच्छे नंबर हैं'}:`,
        Hinglish: `${wanted ? `Is budget me ${wanted} number nahi hai${from ? ` (ye GST milake ${from} se shuru hote hain)` : ''}. ` : ''}${kind ? `Aapke budget me sabse nazdeeki, ${kind}` : 'Aapke budget me ye achhe numbers hain'}:`,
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
