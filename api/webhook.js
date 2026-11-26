import { fetchNumbers } from './utils/searchApi.js';
import { detectLanguage } from './utils/agentEngine.js';
import { isShowMoreIntent, isBotPaused, pauseBot, resumeBot } from './utils/sessionStore.js';
import { 
  getCustomerContext, 
  logInteraction, 
  updateCustomerInfo, 
  resetActiveFilters, 
  storeBotMessageId, 
  isBotMessageId, 
  saveConversationId, 
  touchInteraction, 
  stopDrip,
  getGlobalBotConfig
} from './utils/analytics.js';
import { createRazorpayPaymentLink, fetchProductByNumber, fetchCustomerOrders } from './utils/paymentUtils.js';
import { sendToGallabox, sendGallaboxDocument, unassignConversation, addGallaboxTag, removeGallaboxTag, postGallaboxNote } from './utils/gallabox.js';
import { formatProducts, cleanCustomerName, isValidHumanName, parseNameAndPincode, extract10DigitNumber, stripThinkTags, isCustomSoftwareQuery, isCustomSoftwareQuoteQuery, scrubDevoraName, neutralizeGenderedAddress } from './utils/aiAgent.js';
import { validateIndianPincode } from './utils/pincodeValidator.js';
import { resolveCustomerGender } from './utils/genderDetector.js';
import { fetchOfficeStatusFromCRM, getOfficeHoursStatus } from './utils/workingHoursHelper.js';

function extractNameAndPincode(userMessage, existingName = null) {
  return parseNameAndPincode(userMessage, existingName);
}

// ── Intent Detectors ────────────────────────────────────────────────────────
function extractBuyNumber(text) {
  if (!text) return null;
  const num = extract10DigitNumber(text);
  if (!num) return null;

  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  // If user mentions UPC, porting, activation, or order status, do NOT treat as buy intent
  const isOrderOrUpcQuery = /\b(upc|port|porting|mnp|status|track|tracking|deliver|delivery|activation|activate|expire|expired)\b/i.test(lower);
  if (isOrderOrUpcQuery) return null;

  // Direct buy command: e.g. "buy 8574113322", "book 8574 113322", "b 8574113322"
  if (/^\s*(?:buy|book|b)\s+/i.test(trimmed)) return num;

  // Words that indicate intent to buy / book / reserve / take
  const buyKeywords = [
    'buy', 'purchase', 'kharidna', 'kharidne', 'kharid', 'kharidi', 'lenahai', 'lena', 'lene', 'le',
    'chahiye', 'chahie', 'chahiye tha', 'chahiye mujhe', 'hawa', 'havo', 'joye', 'joye che',
    'book', 'booking', 'reserve', 'lock', 'order', 'finalize', 'confirm', 'pay', 'payment', 'cart',
    'खरीदना', 'खरीदें', 'खरीद', 'बाय', 'लेना', 'चाहिए', 'बुक', 'બુક', 'ખરીદવા', 'ખરીદો', 'બાય', 'લેવો', 'લેવોછે', 'જોઈએ', 'જોઈએ છે', 'ખરેદી', 'खरेदी', 'घ्यायचा', 'घ्यायचे', 'हवा'
  ];

  // If user asks a pricing/negotiation inquiry (e.g. "iska kitna final hoga", "rate kya hai", "discount milega")
  // let it pass to AI agent to answer consultative questions, unless they explicitly wrote a buy/book prefix command
  const isQuestion = /(?:kitna|kitne|rate|price|cost|discount|kam|available|milega|hoga)\b/i.test(lower);
  const hasBuyKeyword = buyKeywords.some(kw => {
    const re = new RegExp('(?:^|\\b|\\s)' + kw + '(?:\\b|\\s|$)', 'i');
    return re.test(lower) || lower.includes(kw);
  });

  if (hasBuyKeyword && (!isQuestion || /^\s*(?:buy|book)\b/i.test(trimmed))) {
    return num;
  }

  return null;
}

// ── 30-Minute Agent Inactivity Timer ─────────────────────────────────────────
const agentInactivityTimers = new Map();

function scheduleAgentInactivityTimer(customerPhone, channelID) {
  const allowedPhones = process.env.ALLOWED_PHONES;
  if (allowedPhones && customerPhone) {
    const cleanPhone = String(customerPhone).replace(/\D/g, '');
    const whitelist = allowedPhones.split(',').map(p => p.trim().replace(/\D/g, ''));
    if (!whitelist.includes(cleanPhone)) {
      return;
    }
  }

  if (agentInactivityTimers.has(customerPhone)) {
    clearTimeout(agentInactivityTimers.get(customerPhone));
  }

  const timer = setTimeout(async () => {
    try {
      const allowedPhonesNow = process.env.ALLOWED_PHONES;
      if (allowedPhonesNow && customerPhone) {
        const cleanPhone = String(customerPhone).replace(/\D/g, '');
        const whitelist = allowedPhonesNow.split(',').map(p => p.trim().replace(/\D/g, ''));
        if (!whitelist.includes(cleanPhone)) return;
      }

      const ctx = await getCustomerContext(customerPhone);
      if (ctx.botState === 'PAUSED' && ctx.agentReplied && ctx.lastAgentReplyAt) {
        const timeSince = Date.now() - new Date(ctx.lastAgentReplyAt).getTime();
        if (timeSince >= 29 * 60 * 1000) {
          console.log(`[Timer] ⏰ 30-min agent inactivity reached for ${customerPhone}. Silently reactivating bot (agentReplied: false, no proactive follow-up).`);
          resumeBot(customerPhone);
          await updateCustomerInfo(customerPhone, { botState: 'ACTIVE', agentReplied: false });
          addGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});
          removeGallaboxTag(customerPhone, "REQUIRE_AGENT").catch(() => {});
        }
      }
    } catch (err) {
      console.error('[Timer] Agent inactivity timer error:', err.message);
    } finally {
      agentInactivityTimers.delete(customerPhone);
    }
  }, 30 * 60 * 1000);

  agentInactivityTimers.set(customerPhone, timer);
}

// Vercel Serverless Function entry point
export default async function handler(req, res) {
  const reqStartTime = Date.now();
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed. Use POST.' });
  }

  try {
    const payload = req.body;
    const body = typeof payload === 'string' ? JSON.parse(payload) : payload;

    console.log('[Webhook] Raw payload received:', JSON.stringify(body, null, 2));

    const eventType = (
      req.headers['x-event-name'] ||
      body?.event ||
      body?.type ||
      body?.event_type ||
      ''
    ).toString();
    const eventLower = eventType.toLowerCase();

    // ── Detect outbound events FIRST ──
    const isOutbound =
      body?.direction === 'OUTBOUND' ||
      body?.message?.direction === 'outbound' ||
      body?.message?.type === 'sent' ||
      eventLower.includes('sent') ||
      eventLower.includes('send') ||
      (body?.whatsapp?.to && !body?.whatsapp?.from) ||
      (body?.request?.data?.whatsapp?.to && !body?.request?.data?.whatsapp?.from) ||
      (body?.sender && body?.contactId && body.sender !== body.contactId);

    // ── Customer Phone Normalization ──
    // On Outbound: customer is recipient ('to'). On Inbound: customer is sender ('from').
    let rawCustomerPhone = isOutbound
      ? (body?.whatsapp?.to ||
         body?.request?.data?.whatsapp?.to ||
         body?.recipient?.phone ||
         body?.contact?.phone ||
         body?.phone ||
         body?.data?.contact?.phone ||
         body?.payload?.contact?.phone)
      : (body?.whatsapp?.from ||
         body?.request?.data?.whatsapp?.from ||
         body?.contact?.phone ||
         body?.phone ||
         body?.data?.contact?.phone ||
         body?.payload?.contact?.phone);

    const customerPhone = rawCustomerPhone ? String(rawCustomerPhone).replace(/\D/g, '') : null;

    // ── Global Master Bot Switch (Admin CRM Emergency Kill-Switch) ──
    const globalConfig = await getGlobalBotConfig().catch(() => null);
    if (globalConfig && (!globalConfig.isGlobalEnabled || globalConfig.botMode === 'OFF')) {
      console.log(`[Webhook] 🔴 Bot is GLOBALLY PAUSED via Admin CRM (${globalConfig.disabledReason || 'Manual Pause'}). Skipping all events.`);
      return res.status(200).json({ success: true, reason: 'bot_globally_disabled' });
    }

    // ── Whitelist Guard (Enforce on ALL events: Inbound, Outbound, Status, Media) ──
    let isWhitelistActive = false;
    let allowedList = [];

    if (process.env.ALLOWED_PHONES) {
      isWhitelistActive = true;
      allowedList.push(...process.env.ALLOWED_PHONES.split(',').map(p => p.trim().replace(/\D/g, '')));
    }

    if (globalConfig?.isWhitelistOnly && Array.isArray(globalConfig?.whitelistPhones) && globalConfig.whitelistPhones.length > 0) {
      isWhitelistActive = true;
      allowedList.push(...globalConfig.whitelistPhones.map(p => p.trim().replace(/\D/g, '')));
    }

    if (isWhitelistActive && customerPhone) {
      const cleanPhone = String(customerPhone).replace(/\D/g, '');
      if (!allowedList.includes(cleanPhone)) {
        console.log(`[Webhook] ${customerPhone} not in whitelist. Skipping silently.`);
        return res.status(200).json({ success: true, reason: 'not_whitelisted' });
      }
    }

    let rawMsg = body?.whatsapp?.text?.body ||
                 body?.request?.data?.whatsapp?.text?.body ||
                 body?.data?.whatsapp?.text?.body ||
                 body?.message?.text?.body ||
                 body?.message?.text || 
                 body?.text || 
                 body?.payload?.text || 
                 body?.data?.message?.text || 
                 body?.payload?.message?.text ||
                 body?.message?.payload?.text;
                 
    const userMessage = (typeof rawMsg === 'object' ? rawMsg?.body : rawMsg) || '';

    const channelID = body?.channelId || body?.request?.data?.channelId || body?.data?.channelId;

    // ── Filter out genuine status events (delivery receipts, read receipts, typing) ──
    const isStatusEvent =
      eventLower.includes('delivered') ||
      eventLower.includes('read') ||
      eventLower.includes('failed') ||
      eventLower.includes('deleted') ||
      eventLower.includes('typing') ||
      (body?.event && ['delivered', 'read', 'delivery_receipt', 'read_receipt'].includes(body.event.toLowerCase()));

    if (isStatusEvent) {
      return res.status(200).json({ success: true, reason: 'status_event' });
    }

    // ── Handle Outbound Messages ──
    if (isOutbound) {
      // 1. Detect Drip Campaign / Broadcast / Marketing Template Messages
      const requestData = body.request?.data || body.data || body;
      const whatsappData = requestData.whatsapp || body.whatsapp || {};
      const templateData = whatsappData.template || body.template || {};
      const templateId = templateData.templateId || templateData.id || whatsappData.templateId || body.request?.data?.whatsapp?.template?.templateId;
      const isTemplate = whatsappData.type === 'template' || body.type === 'template' || !!templateId || !!whatsappData.template;

      if (isTemplate) {
        console.log(`[Webhook] Outbound message to ${customerPhone} is an automated template (${templateId || 'drip'}). Bot stays ACTIVE.`);
        return res.status(200).json({ success: true, reason: 'template_ignored' });
      }

      // 2. Detect if this echo is from the Bot itself
      const incomingLocalMsgId = body?.localMessageId ||
                                 body?.data?.localMessageId ||
                                 body?.message?.localMessageId ||
                                 body?.request?.data?.localMessageId;
      const isBotEcho = await isBotMessageId(customerPhone, incomingLocalMsgId);

      if (isBotEcho) {
        console.log(`[Webhook] Ignoring bot echo: ${incomingLocalMsgId}`);
        return res.status(200).json({ success: true, reason: 'bot_echo_ignored' });
      }

      // 3. #bot on command from Executive in Gallabox inbox
      if (userMessage && /^\s*#?bot[\s_]*on\b/i.test(userMessage.trim())) {
        console.log(`[Webhook] Employee resumed bot for ${customerPhone}.`);
        resumeBot(customerPhone);
        await updateCustomerInfo(customerPhone, { botState: 'ACTIVE', agentReplied: false });
        addGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});
        removeGallaboxTag(customerPhone, "REQUIRE_AGENT").catch(() => {});
        
        const customerContext = await getCustomerContext(customerPhone);
        const lang = customerContext.language || 'English';
        let resumeMsg = "👋 Hi! I'm Eva, Numberwale's assistant, back online. 😊\n\nWhat kind of VIP mobile numbers are you looking for?";
        
        if (lang === 'English') {
          resumeMsg = "👋 Hi! I'm Eva, Numberwale's assistant, back online. 😊\n\nWhat kind of VIP mobile numbers are you looking for?";
        } else if (lang === 'Hindi') {
          resumeMsg = "👋 नमस्ते! मैं Eva, Numberwale की assistant, वापस ऑनलाइन आ गई हूँ। 😊\n\nआपको कैसा VIP मोबाइल नंबर चाहिए?";
        } else if (lang === 'Gujarati') {
          resumeMsg = "👋 નમસ્તે! હું Eva, Numberwale ની assistant, પાછી ઓનલાઈન આવી ગઈ છું. 😊\n\nતમારે કેવા VIP મોબાઈલ નંબર જોઈએ છે?";
        } else if (lang === 'Marathi') {
          resumeMsg = "👋 नमस्कार! मी Eva, Numberwale ची assistant, परत ऑनलाइन आले आहे. 😊\n\nतुम्हाला कसा VIP मोबाईल नंबर हवा आहे?";
        } else if (lang === 'Hinglish') {
          resumeMsg = "👋 Hi! Main Eva, Numberwale ki assistant, wapas online aa gayi hoon. 😊\n\nAapko kis tarah ke VIP mobile numbers dekhne hain?";
        }
        
        await sendToGallabox(customerPhone, resumeMsg, channelID);
        return res.status(200).json({ success: true, reason: 'bot_resumed_by_agent' });
      }

      // 4. Real human executive manual message (anything other than template, echo, #bot on)
      const ctxForAgent = await getCustomerContext(customerPhone);
      pauseBot(customerPhone);
      const agentNow = new Date();

      // Check if employee mentioned payment captured / payment received
      const isPaymentCapturedMsg = /\b(payment\s*captured|payment\s*mil\s*(?:gaya|gayi)|payment\s*(?:receive|received|done|confirm|confirmed|success)|paise\s*mil\s*gaye|payment\s*aa\s*(?:gaya|gayi)|received\s*payment|amount\s*received)\b/i.test(userMessage);

      const agentUpdate = {
        agentReplied: true,
        lastAgentReplyAt: agentNow
      };
      if (ctxForAgent.botState !== 'PAUSED') {
        agentUpdate.botState = 'PAUSED';
      }

      if (isPaymentCapturedMsg) {
        console.log(`[Webhook] 💰 Employee confirmed payment captured in outbound message for ${customerPhone}.`);
        agentUpdate.paymentCaptured = true;
        // Fetch customer profile from User management in background
        fetchCustomerOrders(customerPhone).then(async (custData) => {
          const uName = custData?.customerName;
          const uPin = custData?.customerPinCode;
          if (uName || uPin) {
            await updateCustomerInfo(customerPhone, {
              name: uName && uName !== 'Unknown' ? uName : ctxForAgent.name,
              pinCode: uPin || ctxForAgent.pinCode,
              selfProvidedName: !!uName,
              paymentCaptured: true
            });
            console.log(`[Webhook] ✅ Auto-populated User Management profile for ${customerPhone}: Name: "${uName}", Pin: "${uPin}"`);
          }
        }).catch(err => console.warn(`[Webhook] Warning fetching user management profile on payment captured:`, err.message));
      }

      if (ctxForAgent.botState !== 'PAUSED') {
        console.log(`[Webhook] Real agent manual message received for ${customerPhone}. Pausing bot.`);
      } else {
        console.log(`[Webhook] Real agent manual message received for ${customerPhone}. Setting agentReplied = true.`);
      }
      await updateCustomerInfo(customerPhone, agentUpdate);
      removeGallaboxTag(customerPhone, "REQUIRE_AGENT").catch(() => {});
      removeGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});
      scheduleAgentInactivityTimer(customerPhone, channelID);
      return res.status(200).json({ success: true, reason: 'outbound_agent_message' });
    }

    // ── Handle Photo / Media Uploads ──
    const incomingType = (body?.whatsapp?.type || body?.message?.type || body?.type || '').toLowerCase();
    const isImageOrMedia =
      incomingType === 'image' ||
      incomingType === 'document' ||
      incomingType === 'video' ||
      incomingType === 'audio' ||
      incomingType === 'sticker' ||
      !!body?.whatsapp?.image ||
      !!body?.message?.image ||
      !!body?.request?.data?.whatsapp?.image ||
      !!body?.data?.whatsapp?.image ||
      !!body?.whatsapp?.document;

    if (isImageOrMedia) {
      console.log(`[Webhook] 📷 Photo/Media received from ${customerPhone}.`);
      if (customerPhone) touchInteraction(customerPhone).catch(() => {});
      const photoReply = "Sorry, I can't understand or view photos directly! 📷\n\nCould you please describe what is in this image, or type the number/pattern you are looking for? 😊\n\nAlternatively, you can:\n📞 Contact our helpline: *+91 9222 222 007*\n👤 Or reply with *\"agent\"* to forward your chat to our executives!";
      await sendToGallabox(customerPhone, photoReply, channelID);
      return res.status(200).json({ success: true, reason: 'photo_handled' });
    }

    if (!userMessage) {
      console.log('[Webhook] No message text found. Ignoring.');
      return res.status(200).json({ success: true, reason: 'no_message' });
    }

    console.log(`[Webhook] From ${customerPhone || 'Unknown'}: "${userMessage}"`);

    // Track last interaction time (used by drip cron to skip active users)
    if (customerPhone) touchInteraction(customerPhone).catch(() => {});

    const lowerMsg = userMessage.toLowerCase().trim();

    // Fetch state from MongoDB early alongside active customer orders
    const rawCustomerName = body?.contact?.name || 'Unknown';
    const validRawContactName = isValidHumanName(rawCustomerName) ? cleanCustomerName(rawCustomerName) : null;
    const customerName = validRawContactName || 'Unknown';
    const t0Context = Date.now();
    const [customerContext, customerOrdersData] = await Promise.all([
      getCustomerContext(customerPhone, customerName),
      customerPhone ? fetchCustomerOrders(customerPhone).catch(err => {
        console.warn('[Webhook] Error fetching customer orders:', err.message);
        return { hasOrders: false, orders: [], purchasedNumbers: [], activeProducts: [], pendingPaymentOrders: [], pendingPaymentNumbers: [], pendingPaymentProducts: [] };
      }) : Promise.resolve({ hasOrders: false, orders: [], purchasedNumbers: [], activeProducts: [], pendingPaymentOrders: [], pendingPaymentNumbers: [], pendingPaymentProducts: [] })
    ]);
    const tContext = Date.now() - t0Context;

    customerContext.phone = customerPhone;

    // Gender comes only from the customer's own wording; remember it for later turns
    const gender = resolveCustomerGender(userMessage, customerContext.history, customerContext.gender);
    if (gender !== (customerContext.gender || null)) {
      customerContext.gender = gender;
      updateCustomerInfo(customerPhone, { gender }).catch(() => {});
    }
    customerContext.orders = customerOrdersData?.orders || [];
    customerContext.purchasedNumbers = customerOrdersData?.purchasedNumbers || [];
    customerContext.activeProducts = customerOrdersData?.activeProducts || [];
    customerContext.pendingPaymentOrders = customerOrdersData?.pendingPaymentOrders || [];
    customerContext.pendingPaymentNumbers = customerOrdersData?.pendingPaymentNumbers || [];
    customerContext.pendingPaymentProducts = customerOrdersData?.pendingPaymentProducts || [];
    customerContext.numerologyReports = customerOrdersData?.numerologyReports || [];
    if (customerOrdersData?.customerName && (!customerContext.name || customerContext.name === 'Unknown' || !isValidHumanName(customerContext.name))) {
      const orderName = cleanCustomerName(customerOrdersData.customerName);
      if (orderName && isValidHumanName(orderName)) {
        customerContext.name = orderName;
      }
    }
    if (customerOrdersData?.customerPinCode && !customerContext.pinCode) {
      customerContext.pinCode = customerOrdersData.customerPinCode;
    }
    if (customerOrdersData?.hasCapturedPayment) {
      customerContext.paymentCaptured = true;
    }

    // 🧹 Purge poisoned/corrupted names stored in MongoDB (e.g. "Hi Found Your", "Total Number Six")
    if (customerContext.name && !isValidHumanName(customerContext.name)) {
      console.log(`[Webhook] 🧹 Purged invalid stored name: "${customerContext.name}" for ${customerPhone}`);
      customerContext.name = null;
      customerContext.selfProvidedName = false;
      updateCustomerInfo(customerPhone, { name: null, selfProvidedName: false }).catch(() => {});
    }

    // Self-provided valid name takes precedence over Gallabox contact name!
    const effectiveCustomerName = (customerContext.name && customerContext.name !== 'Unknown' && isValidHumanName(customerContext.name))
      ? customerContext.name
      : (customerName !== 'Unknown' ? customerName : 'Unknown');
    customerContext.name = effectiveCustomerName;
    let currentState = customerContext.botState;

    if (currentState === 'PAUSED') {
      // 30-Minute Inactivity Check: If executive replied >30 mins ago, automatically reactivate bot silently
      if (customerContext.agentReplied && customerContext.lastAgentReplyAt) {
        const timeSinceAgent = Date.now() - new Date(customerContext.lastAgentReplyAt).getTime();
        const THIRTY_MINUTES = 30 * 60 * 1000;
        if (timeSinceAgent >= THIRTY_MINUTES) {
          console.log(`[Webhook] Agent inactive for >30 mins (${Math.round(timeSinceAgent / 60000)}m) for ${customerPhone}. Silently reactivating bot (agentReplied: false).`);
          resumeBot(customerPhone);
          await updateCustomerInfo(customerPhone, { botState: 'ACTIVE', agentReplied: false });
          addGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});
          removeGallaboxTag(customerPhone, "REQUIRE_AGENT").catch(() => {});
          currentState = 'ACTIVE';
          customerContext.botState = 'ACTIVE';
          customerContext.agentReplied = false;
        }
      }

      if (currentState === 'PAUSED') {
        // Auto-unpause if customer is sending a software inquiry and no human agent has replied yet
        const isSoftware = isCustomSoftwareQuery(userMessage, customerContext.history || []);
        if (!customerContext.agentReplied && isSoftware && !isCustomSoftwareQuoteQuery(userMessage, customerContext.history || [])) {
          console.log(`[Webhook] 🔄 Auto-unpausing bot for software inquiry from ${customerPhone} (no agent reply yet).`);
          resumeBot(customerPhone);
          await updateCustomerInfo(customerPhone, { botState: 'ACTIVE', agentReplied: false });
          addGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});
          removeGallaboxTag(customerPhone, "REQUIRE_AGENT").catch(() => {});
          currentState = 'ACTIVE';
          customerContext.botState = 'ACTIVE';
        }
      }

      if (currentState === 'PAUSED') {
        const isMoreOrBuy = lowerMsg === 'more' || lowerMsg.startsWith('buy');
        
        // If agent has already replied, bot MUST stay completely silent
        if (!isMoreOrBuy || customerContext.agentReplied) {
          console.log(`[Webhook] Bot is PAUSED for ${customerPhone} (Agent replied: ${!!customerContext.agentReplied}). Skipping.`);
          return res.status(200).json({ success: true, reason: 'bot_paused' });
        } else {
          console.log(`[Webhook] Customer used '${lowerMsg}' while PAUSED (Agent not replied yet). Allowing request.`);
        }
      }
    }

    // ── Global Commands ───────────────────────────────────────────────────
    const cancellationRefundRegex = /\b(cancel|cancellation|cancelling|cancelled|canceld|cancle|refund|refunds|refunding|refunded|money\s*back|return\s*money|paisa\s*wapas|paise\s*wapas|rupaye\s*wapas|paise\s*lautao|paisa\s*lautao|radd|radd\s*karo|radd\s*karna)\b/i;
    const agentRegex = /\b(talk\s*to\s*(?:an?\s*)?(?:agent|human|executive)|connect\s*(?:to|me)?\s*(?:an?\s*)?(?:agent|human|executive)|agent\s*se\s*baat|executive\s*se\s*baat|customer\s*care|call\s*me|call\s*back)\b|^(agent|human|executive|help|madad|सहायता)$/i;
    const resetRegex = /^(menu|restart|reset|clear|start|शुरू|वापस)\b/i;
    const languageRegex = /^(language|change language|bhasha|bhasa|select language|ભાષા|भाषा)\b/i;

    // ── Inbound Software Lead Sync (Non-blocking background notification to CRM) ──
    const isDirectWebsiteSoftwareCTA =
      lowerMsg.includes('i want to know more about ai and custom software') ||
      lowerMsg.includes('i want to discuss a custom solution') ||
      lowerMsg.includes('i want to discuss custom engineering');

    if (isDirectWebsiteSoftwareCTA || isCustomSoftwareQuery(userMessage, customerContext.history || [])) {
      const convId = body?.conversationId || body?.data?.conversationId || body?.request?.data?.conversationId || '';
      if (convId) {
        saveConversationId(customerPhone, convId).catch(() => {});
      }

      // Non-blocking sync to Software Leads in CRM (Completely isolated from VIP leads)
      const ADMIN_API = process.env.ADMIN_API_URL || process.env.MAIN_API_URL || 'https://api.numberwale.com';
      const ADMIN_SECRET = process.env.ADMIN_BOT_SECRET || process.env.ADMIN_SECRET || '';
      fetch(`${ADMIN_API}/api/v1/software-leads/from-gallabox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-bot-secret': ADMIN_SECRET },
        body: JSON.stringify({
          phone: customerPhone,
          name: effectiveCustomerName !== 'Unknown' ? effectiveCustomerName : 'WhatsApp Visitor',
          message: userMessage,
          source: isDirectWebsiteSoftwareCTA ? 'WhatsApp Inbound (AI & Software Page)' : 'WhatsApp Inbound (Custom Software Inquiry)',
          conversationId: convId,
        }),
      }).then(r => {
        console.log(`[Webhook] Software lead synced with status: ${r.status}`);
      }).catch(err => {
        console.error('[Webhook] Failed to sync software lead to CRM:', err.message);
      });
      // Note: Bot is NOT paused here. Eva will dynamically explain software capabilities and answer follow-ups!
    }

    if (cancellationRefundRegex.test(lowerMsg)) {
      console.log(`[Webhook] 🚨 Cancellation/Refund request received from ${customerPhone}: "${userMessage}". Transferring to human executive.`);
      pauseBot(customerPhone);
      await updateCustomerInfo(customerPhone, { botState: 'PAUSED', agentReplied: false });

      const convId = body?.conversationId || body?.data?.conversationId || body?.request?.data?.conversationId || '';
      if (convId) {
        saveConversationId(customerPhone, convId).catch(() => {});
      }

      // 1. Tag in Gallabox → REQUIRE_AGENT
      await addGallaboxTag(customerPhone, "REQUIRE_AGENT");
      removeGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});
      stopDrip(customerPhone).catch(() => {});

      // 2. Notify Admin CRM Panel
      const ADMIN_API = process.env.ADMIN_API_URL || process.env.MAIN_API_URL || 'https://api.numberwale.com';
      const ADMIN_SECRET = process.env.ADMIN_BOT_SECRET || process.env.ADMIN_SECRET || '';
      fetch(`${ADMIN_API}/api/v1/gallabox-bot/request-agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-bot-secret': ADMIN_SECRET },
        body: JSON.stringify({
          phone: customerPhone,
          name: customerContext.name || '',
          pincode: customerContext.pinCode || '',
          pinCode: customerContext.pinCode || '',
          language: customerContext.language || 'English',
          activeFilters: customerContext.activeFilters || {},
          conversationId: convId,
          isUrgent: true,
          reason: 'Customer requested order cancellation / refund'
        })
      }).then(r => console.log(`[Webhook] Admin notified for cancellation/refund agent request: ${r.status}`))
        .catch(e => console.error(`[Webhook] Admin notification for cancellation/refund failed:`, e.message));

      // 3. Fallback timeout logic (2 mins)
      setTimeout(async () => {
        try {
          const ctx = await getCustomerContext(customerPhone);
          if (!ctx.agentReplied) {
            console.log(`[Webhook] Agent timeout (2 min) after cancellation/refund request for ${customerPhone}. Reactivating bot.`);
            resumeBot(customerPhone);
            await updateCustomerInfo(customerPhone, { botState: 'ACTIVE', agentReplied: false });
            addGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});
            removeGallaboxTag(customerPhone, "REQUIRE_AGENT").catch(() => {});

            const lang = ctx.language || 'English';
            let timeoutMsg = '';
            if (lang === 'English') {
              timeoutMsg = `Our executives are currently busy assisting other clients. 👨‍💻\n\nThey have been notified of your cancellation/refund request and will connect with you here shortly! In the meantime, please let me know if you have any other query. 😊`;
            } else if (lang === 'Hindi') {
              timeoutMsg = `हमारे सभी executives अभी व्यस्त हैं। 👨‍💻\n\nउन्हें आपकी कैंसिलेशन/रिफंड की request मिल चुकी है और वो जल्द ही यहाँ connect करेंगे! तब तक अगर आपकी कोई और query हो तो कृपया बताएं। 😊`;
            } else if (lang === 'Gujarati') {
              timeoutMsg = `અમારા તમામ એક્ઝિક્યુટિવ્સ અત્યારે વ્યસ્ત છે. 👨‍💻\n\nતેમને તમારી કેન્સલેશન/રિફંડ વિનંતી મળી ગઈ છે અને તેઓ ટૂંક સમયમાં તમારી સાથે અહીં જોડાશે! ત્યાં સુધી જો તમારો કોઈ અન્ય પ્રશ્ન હોય તો જણાવો. 😊`;
            } else if (lang === 'Marathi') {
              timeoutMsg = `आमचे सर्व एक्झिक्युटिव्ह सध्या व्यस्त आहेत. 👨‍💻\n\nत्यांना तुमची कॅन्सलेशन/रिफंड विनंती मिळाली असून ते लवकरच तुमच्याशी येथे कनेक्ट होतील! तोपर्यंत आपली काही इतर शंका असल्यास कृपया सांगा. 😊`;
            } else {
              timeoutMsg = `Hamare sabhi executives abhi busy hain. 👨‍💻\n\nUnhe aapki cancellation/refund request mil chuki hai aur woh aapse jald hi yaha connect karenge! Tab tak agar aapki koi aur query ho toh kripya batayein. 😊`;
            }
            await sendToGallabox(customerPhone, timeoutMsg, channelID);
          }
        } catch (err) {
          console.error('[Webhook] VPS timeout error after cancellation/refund:', err.message);
        }
      }, 2 * 60 * 1000);

      // Reply to customer
      const lang = customerContext.language || 'English';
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

      await sendToGallabox(customerPhone, cancelReply, channelID);
      await logInteraction({
        phone: customerPhone,
        name: effectiveCustomerName,
        userText: userMessage,
        botText: cancelReply,
        isFail: false,
        model: 'cancellation-refund-escalation',
        tokensUsed: 0,
        jsonQuery: null,
        page: 1,
      }).catch(() => {});

      return res.status(200).json({ success: true, reason: 'cancellation_refund_escalated' });
    }

    if (agentRegex.test(lowerMsg)) {
      // Office calendar check: if the office is closed (Sunday / leave / holiday / outside hours),
      // don't promise "2 minutes". Log the request for executives and tell the customer when they'll connect.
      const officeStatus = await fetchOfficeStatusFromCRM().catch(() => getOfficeHoursStatus([]));
      if (!officeStatus.isOpen) {
        const convIdClosed = body?.conversationId || body?.data?.conversationId || body?.request?.data?.conversationId || '';
        if (convIdClosed) {
          saveConversationId(customerPhone, convIdClosed).catch(() => {});
        }
        const ADMIN_API_CLOSED = process.env.ADMIN_API_URL || process.env.MAIN_API_URL || 'https://api.numberwale.com';
        const ADMIN_SECRET_CLOSED = process.env.ADMIN_BOT_SECRET || process.env.ADMIN_SECRET || '';
        fetch(`${ADMIN_API_CLOSED}/api/v1/gallabox-bot/request-agent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-bot-secret': ADMIN_SECRET_CLOSED },
          body: JSON.stringify({
            phone: customerPhone,
            name: customerContext.name || '',
            pincode: customerContext.pinCode || '',
            pinCode: customerContext.pinCode || '',
            language: customerContext.language || 'English',
            activeFilters: customerContext.activeFilters || {},
            conversationId: convIdClosed,
            isUrgent: false,
            reason: `Customer requested human executive (office closed: ${officeStatus.reason || 'non-working hours'})`
          })
        }).then(r => console.log(`[Webhook] Admin notified for agent request (office closed): ${r.status}`))
          .catch(e => console.error(`[Webhook] Admin notification failed:`, e.message));

        const when = `${officeStatus.nextWorkingDay || 'tomorrow'} ${officeStatus.nextWorkingTime || '10:00 AM'}`;
        const why = officeStatus.isNonWorkingDay ? (officeStatus.reason || 'office holiday') : 'outside office hours';
        const closedLang = customerContext.language || 'English';
        let closedReply;
        if (closedLang === 'English') {
          closedReply = `Your request has been noted. 👨‍💻 Our office is currently closed (${why}), so our executives will connect with you on ${when}.\n\nIn the meantime, feel free to ask me anything or search numbers!`;
        } else if (closedLang === 'Hindi') {
          closedReply = `आपकी request नोट कर ली गई है। 👨‍💻 हमारा ऑफिस अभी बंद है (${why}), इसलिए हमारे executives आपसे ${when} को connect करेंगे।\n\nतब तक आप मुझसे कुछ भी पूछ सकते हैं या नंबर सर्च कर सकते हैं!`;
        } else {
          closedReply = `Aapki request note kar li gayi hai. 👨‍💻 Hamara office abhi band hai (${why}), isliye hamare executives aapse ${when} ko connect karenge.\n\nTab tak aap mujhse kuch bhi pooch sakte hain ya numbers search kar sakte hain!`;
        }
        await sendToGallabox(customerPhone, closedReply, channelID);
        return res.status(200).json({ success: true, reason: 'agent_requested_office_closed' });
      }

      pauseBot(customerPhone);
      await updateCustomerInfo(customerPhone, { botState: 'PAUSED', agentReplied: false });

      const convId = body?.conversationId || body?.data?.conversationId || body?.request?.data?.conversationId || '';
      // Save conversationId so agentTimeout can unassign later
      if (convId) {
        saveConversationId(customerPhone, convId).catch(() => {});
      }

      // 1. Tag in Gallabox → triggers 3-min Workflow timer & highlights in Gallabox inbox
      await addGallaboxTag(customerPhone, "REQUIRE_AGENT");
      removeGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});

      // 2. Notify Admin Panel in background → triggers round-robin assignment & logs urgent internal note
      const ADMIN_API = process.env.ADMIN_API_URL || process.env.MAIN_API_URL || 'https://api.numberwale.com';
      const ADMIN_SECRET = process.env.ADMIN_BOT_SECRET || process.env.ADMIN_SECRET || '';
      fetch(`${ADMIN_API}/api/v1/gallabox-bot/request-agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-bot-secret': ADMIN_SECRET },
        body: JSON.stringify({
          phone: customerPhone,
          name: customerContext.name || '',
          pincode: customerContext.pinCode || '',
          pinCode: customerContext.pinCode || '',
          language: customerContext.language || 'English',
          activeFilters: customerContext.activeFilters || {},
          conversationId: convId,
          isUrgent: true,
          reason: 'Customer requested human executive'
        })
      }).then(r => console.log(`[Webhook] Admin notified for agent request: ${r.status}`))
        .catch(e => console.error(`[Webhook] Admin notification failed:`, e.message));

      // 3. VPS Timeout Logic: Auto-reply if agent doesn't respond in 2 minutes
      setTimeout(async () => {
        try {
          const ctx = await getCustomerContext(customerPhone);
          if (!ctx.agentReplied) {
            console.log(`[Webhook] Agent timeout (2 min) for ${customerPhone}. Reactivating bot (keeping assigned in Gallabox).`);
            // CRITICAL: DO NOT UNASSIGN in Gallabox! Prevents infinite 2-min loop & keeps executive ownership.
            resumeBot(customerPhone);
            await updateCustomerInfo(customerPhone, { botState: 'ACTIVE', agentReplied: false });
            addGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});
            removeGallaboxTag(customerPhone, "REQUIRE_AGENT").catch(() => {});
            
            const lang = ctx.language || 'English';
            let timeoutMsg = '';
            
            if (lang === 'English') {
              timeoutMsg = `Our executives are currently busy assisting other clients. 👨‍💻\n\nThey will connect with you here shortly! In the meantime, you can chat with me if you have any questions, want to search VIP numbers, or need any help. 😊`;
            } else if (lang === 'Hindi') {
              timeoutMsg = `हमारे सभी executives अभी व्यस्त हैं। 👨‍💻\n\nवो आपसे जल्द ही यहाँ connect करेंगे! तब तक अगर आपकी कोई query हो या कोई VIP नंबर देखना हो, तो आप मुझसे बात कर सकते हैं। 😊`;
            } else if (lang === 'Gujarati') {
              timeoutMsg = `અમારા તમામ એક્ઝિક્યુટિવ્સ અત્યારે વ્યસ્ત છે. 👨‍💻\n\nતેઓ ટૂંક સમયમાં અહીં તમારી સાથે જોડાશે! ત્યાં સુધી જો તમને કોઈ પ્રશ્ન હોય અથવા કોઈ VIP નંબર જોવો હોય, તો તમે મારી સાથે વાત કરી શકો છો. 😊`;
            } else if (lang === 'Marathi') {
              timeoutMsg = `आमचे सर्व एक्झिक्युटिव्ह सध्या व्यस्त आहेत. 👨‍💻\n\nते लवकरच तुमच्याशी येथे कनेक्ट होतील! तोपर्यंत जर तुमची काही शंका असेल किंवा कोणताही VIP नंबर शोधायचा असेल, तर तुम्ही माझ्याशी बोलू शकता. 😊`;
            } else {
              timeoutMsg = `Hamare sabhi executives abhi busy hain. 👨‍💻\n\nWoh aapse jald hi yaha connect karenge! Tab tak agar aapko koi query ho ya koi VIP number dekhna ho, toh aap mujhse baat kar sakte hain. 😊`;
            }
            await sendToGallabox(customerPhone, timeoutMsg, channelID);
          }
        } catch (err) {
          console.error('[Webhook] VPS timeout error:', err.message);
        }
      }, 2 * 60 * 1000);

      const lang = customerContext.language || 'English';
      let errReply = "Your request has been sent to our executive. They'll connect within 2 minutes. 👨‍💻\n\nIn the meantime, feel free to ask me anything or search numbers!";
      
      if (lang === 'English') {
        errReply = "Your request has been sent to our executive. They'll connect within 2 minutes. 👨‍💻\n\nIn the meantime, feel free to ask me anything or search numbers!";
      } else if (lang === 'Hindi') {
        errReply = "आपकी request हमारे executive को भेज दी गई है। वो 2 मिनट में connect होंगे। 👨‍💻\n\nतब तक आप मुझसे कुछ भी पूछ सकते हैं या नंबर सर्च कर सकते हैं!";
      } else if (lang === 'Gujarati') {
        errReply = "તમારી request અમારા executive ને મોકલી દેવામાં આવી છે. તેઓ 2 મિનિટમાં connect થશે. 👨‍💻\n\nત્યાં સુધી તમે મને કંઈપણ પૂછી શકો છો અથવા નંબર શોધી શકો છો!";
      } else if (lang === 'Marathi') {
        errReply = "तुमची request आमच्या executive ला पाठवली आहे. ते 2 मिनिटांत connect होतील. 👨‍💻\n\nतोपर्यंत तुम्ही मला काहीही विचारू शकता किंवा नंबर शोधू शकता!";
      } else {
        errReply = "Aapki request hamare executive ko bhej di gayi hai. Woh 2 minute mein connect honge. 👨‍💻\n\nTab tak aap mujhse kuch bhi pooch sakte hain ya numbers search kar sakte hain!";
      }

      await sendToGallabox(customerPhone, errReply, channelID);
      return res.status(200).json({ success: true, reason: 'agent_requested' });
    }

    if (resetRegex.test(lowerMsg) && currentState === 'ACTIVE') {
      await resetActiveFilters(customerPhone);
      const errReply = "✅ Aapka pichla search reset kar diya gaya hai.\n\nAap naya number kaisa chahte hain? (e.g., 'need mirror numbers')";
      await sendToGallabox(customerPhone, errReply, channelID);
        return res.status(200).json({ success: true });
    }

    const incomingConvId = body?.conversationId || body?.data?.conversationId || body?.request?.data?.conversationId || '';
    if (incomingConvId) {
      saveConversationId(customerPhone, incomingConvId).catch(() => {});
    }

    if (currentState === 'NEW' || !customerContext.leadSynced) {
      // 1. Tag in Gallabox → BOT_ACTIVE (Visible to executives)
      addGallaboxTag(customerPhone, "BOT_ACTIVE").catch(e => console.error('[Webhook] Failed to add BOT_ACTIVE tag:', e.message));

      // 2. Auto-assign lead to Executive via Round-Robin in CRM (Ensures NO unassigned leads in Gallabox)
      try {
        const ADMIN_API = process.env.ADMIN_API_URL || process.env.MAIN_API_URL || 'https://api.numberwale.com';
        const ADMIN_SECRET = process.env.ADMIN_BOT_SECRET || process.env.ADMIN_SECRET || '';
        fetch(`${ADMIN_API}/api/v1/gallabox-bot/sync-lead`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-bot-secret': ADMIN_SECRET },
          body: JSON.stringify({
            phone: customerPhone,
            name: (customerContext.name && customerContext.name !== 'Unknown') ? customerContext.name : '',
            conversationId: incomingConvId,
            autoAssign: true,
            language: customerContext.language || 'English'
          })
        }).then(r => {
          console.log(`[Webhook] Auto-assign sync-lead status: ${r.status}`);
          if (r.ok) {
            updateCustomerInfo(customerPhone, { leadSynced: true }).catch(() => {});
          }
        }).catch(e => console.error(`[Webhook] Auto-assign sync-lead failed:`, e.message));
      } catch (err) {
        console.error(`[Webhook] Error initiating lead auto-assignment:`, err.message);
      }
    }

    // ── Global Language Command (For changing language anytime) ──
    if (languageRegex.test(lowerMsg.trim())) {
      await updateCustomerInfo(customerPhone, { botState: 'AWAITING_LANGUAGE', language: null });
      const langReply = "👋 Hello! How can I help you? / नमस्ते! मैं आपकी कैसे मदद कर सकता हूँ?\n\nPlease select your preferred language / कृपया अपनी भाषा चुनें:\n1. English\n2. हिंदी (Hindi)\n3. ગુજરાતી (Gujarati)\n4. मराठी (Marathi)\n5. Hinglish\n\n_Reply with 1, 2, 3, 4, or 5_";
      await sendToGallabox(customerPhone, langReply, channelID);
      return res.status(200).json({ success: true, reason: 'language_menu_sent' });
    }

    // ── Bypass Onboarding for Customers with Captured Payment or User Management Profile ──
    const hasCapturedPayment = customerContext.paymentCaptured || customerOrdersData?.hasCapturedPayment;
    const hasProfileInUserMgmt = customerOrdersData?.hasOrders || (customerOrdersData?.customerName && (customerOrdersData?.customerPinCode || customerContext.pinCode));
    const alreadyHasNameAndPin = customerContext.name && customerContext.name !== 'Unknown' && customerContext.pinCode;

    const isSoftwareInquiry = isCustomSoftwareQuery(userMessage, customerContext.history || []);

    if (hasCapturedPayment || hasProfileInUserMgmt || alreadyHasNameAndPin || isSoftwareInquiry) {
      if (currentState === 'NEW' || currentState === 'AWAITING_INFO' || currentState === 'AWAITING_LANGUAGE') {
        console.log(`[Webhook] ⚡ Auto-bypassing Name & Pincode onboarding for ${customerPhone} (Payment captured: ${!!hasCapturedPayment}, Name: "${customerContext.name}", Pin: "${customerContext.pinCode}")`);
        currentState = 'ACTIVE';
        customerContext.botState = 'ACTIVE';
        customerContext.language = customerContext.language || 'English';
        await updateCustomerInfo(customerPhone, {
          botState: 'ACTIVE',
          name: customerContext.name,
          pinCode: customerContext.pinCode,
          paymentCaptured: !!hasCapturedPayment,
          selfProvidedName: true
        });
      }
    }

    // ── State Machine: Onboarding (Direct to Name & Pincode in English -> Active Sales Flow) ──
    if (currentState === 'NEW') {
      const knownName = (customerContext.name && customerContext.name !== 'Unknown' && isValidHumanName(customerContext.name)) ? customerContext.name : null;
      const parsed = parseNameAndPincode(userMessage, knownName);
      const validParsedName = (parsed && parsed.name && isValidHumanName(parsed.name)) ? parsed.name : null;

      if (parsed && parsed.pin) {
        // Validate with India Post API
        const pinCheck = await validateIndianPincode(parsed.pin);
        if (pinCheck.isValid) {
          const extractedPin = pinCheck.pinCode;
          const extractedName = validParsedName || knownName || 'Friend';
          const defaultLang = 'English';
          const locationDisplay = pinCheck.locationDisplay || pinCheck.city || extractedPin;

          await updateCustomerInfo(customerPhone, { 
            botState: 'ACTIVE', 
            language: defaultLang,
            pinCode: extractedPin, 
            name: extractedName,
            city: pinCheck.city || null,
            state: pinCheck.state || null,
            selfProvidedName: !!(validParsedName && validParsedName !== knownName) || customerContext.selfProvidedName
          });
          customerContext.pinCode = extractedPin;
          customerContext.name = extractedName;
          customerContext.city = pinCheck.city || null;
          customerContext.state = pinCheck.state || null;
          customerContext.selfProvidedName = true;
          customerContext.language = defaultLang;
          customerContext.botState = 'ACTIVE';

          // Background sync to CRM
          const ADMIN_API = process.env.ADMIN_API_URL || process.env.MAIN_API_URL || 'https://api.numberwale.com';
          const ADMIN_SECRET = process.env.ADMIN_BOT_SECRET || process.env.ADMIN_SECRET || '';
          const convId = body?.conversationId || body?.data?.conversationId || body?.request?.data?.conversationId || '';
          fetch(`${ADMIN_API}/api/v1/gallabox-bot/sync-lead`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-bot-secret': ADMIN_SECRET },
            body: JSON.stringify({
              phone: customerPhone,
              name: extractedName,
              pincode: extractedPin,
              pinCode: extractedPin,
              city: pinCheck.city || '',
              state: pinCheck.state || '',
              location: locationDisplay,
              language: defaultLang,
              conversationId: convId,
              autoAssign: true
            })
          }).then(r => {
            if (r.ok) updateCustomerInfo(customerPhone, { leadSynced: true }).catch(() => {});
          }).catch(e => console.error(`[Webhook] Failed to sync lead to CRM:`, e.message));

          const welcomeMsg = `Awesome, ${extractedName}! 🎉 Your Pincode ${extractedPin} (${locationDisplay}) has been saved.\n\nHi, I'm Eva, Numberwale's assistant! What kind of VIP mobile number are you looking for? (e.g. _9999 ending_, _mirror numbers_, _lucky total 5 or 6_, or share your budget) 😊`;
          await sendToGallabox(customerPhone, welcomeMsg, channelID);
          return res.status(200).json({ success: true, reason: 'onboarded_direct' });
        } else {
          // Pincode is invalid from India Post
          if (validParsedName && (!knownName || knownName === 'Unknown')) {
            await updateCustomerInfo(customerPhone, { name: validParsedName, selfProvidedName: true, botState: 'AWAITING_INFO', language: 'English' });
            customerContext.name = validParsedName;
          } else {
            await updateCustomerInfo(customerPhone, { botState: 'AWAITING_INFO', language: 'English' });
          }
          customerContext.botState = 'AWAITING_INFO';
          customerContext.language = 'English';

          const greetName = (validParsedName || knownName) ? `Hi ${validParsedName || knownName}! ` : '';
          const invalidReply = `${greetName}Welcome to Numberwale! 😊\n\nThe pincode *${parsed.pin}* is not valid.\n\nPlease share your *Name* and a valid *6-digit Indian Pincode* to check VIP numbers available in your area.\n\nExample: _Rahul 400001_`;
          await sendToGallabox(customerPhone, invalidReply, channelID);
          return res.status(200).json({ success: true, reason: 'invalid_pincode_in_new' });
        }
      }

      if (validParsedName && !parsed?.pin) {
        await updateCustomerInfo(customerPhone, { name: validParsedName, selfProvidedName: true, botState: 'AWAITING_INFO', language: 'English' });
        customerContext.name = validParsedName;
        customerContext.botState = 'AWAITING_INFO';
        customerContext.language = 'English';

        const nameOnlyReply = `Welcome to Numberwale, ${validParsedName}! 🎉\n\nHi, I'm Eva, Numberwale's assistant! 😊\n\nTo check the best available VIP numbers and telecom circle availability for your area, please share your *6-digit Pincode*.\n\nExample: _400001_`;
        await sendToGallabox(customerPhone, nameOnlyReply, channelID);
        return res.status(200).json({ success: true, reason: 'awaiting_pincode' });
      }

      // Default language to English and ask for Name & Pincode (store initial inquiry in pendingQuery)
      await updateCustomerInfo(customerPhone, { botState: 'AWAITING_INFO', language: 'English', pendingQuery: userMessage });
      customerContext.language = 'English';
      customerContext.botState = 'AWAITING_INFO';
      const welcomeReply = "Welcome to Numberwale! 🎉\n\nHi, I'm Eva, Numberwale's assistant! 😊\n\nTo check the best available VIP numbers and telecom circle availability for your area, please type your *Name* and *6-digit Pincode*.\n\nExample: _Rahul 400001_";
      await sendToGallabox(customerPhone, welcomeReply, channelID);
      return res.status(200).json({ success: true, reason: 'awaiting_info' });
    }

    if (currentState === 'AWAITING_LANGUAGE') {
      await updateCustomerInfo(customerPhone, { botState: 'AWAITING_INFO', language: 'English' });
      customerContext.language = 'English';
      customerContext.botState = 'AWAITING_INFO';

      const welcomeReply = "Welcome to Numberwale! 🎉\n\nHi, I'm Eva, Numberwale's assistant! 😊\n\nTo check the best available VIP numbers and telecom circle availability for your area, please type your *Name* and *6-digit Pincode*.\n\nExample: _Rahul 400001_";
      await sendToGallabox(customerPhone, welcomeReply, channelID);
      return res.status(200).json({ success: true, reason: 'awaiting_info' });
    }

    if (currentState === 'AWAITING_INFO') {
      const knownName = (customerContext.name && customerContext.name !== 'Unknown' && isValidHumanName(customerContext.name)) ? customerContext.name : null;
      const parsed = parseNameAndPincode(userMessage, knownName);
      const validParsedName = (parsed && parsed.name && isValidHumanName(parsed.name)) ? parsed.name : null;

      if (parsed && parsed.pin) {
        // Validate with India Post
        const pinCheck = await validateIndianPincode(parsed.pin);
        if (pinCheck.isValid) {
          const extractedPin = pinCheck.pinCode;
          const extractedName = validParsedName || knownName || 'Friend';
          const locationDisplay = pinCheck.locationDisplay || pinCheck.city || extractedPin;

          await updateCustomerInfo(customerPhone, { 
            botState: 'ACTIVE', 
            pinCode: extractedPin, 
            name: extractedName,
            city: pinCheck.city || null,
            state: pinCheck.state || null,
            selfProvidedName: !!(validParsedName && validParsedName !== knownName) || customerContext.selfProvidedName
          });
          customerContext.pinCode = extractedPin;
          customerContext.name = extractedName;
          customerContext.city = pinCheck.city || null;
          customerContext.state = pinCheck.state || null;
          customerContext.selfProvidedName = true;
          customerContext.botState = 'ACTIVE';

          // Background sync to CRM
          const ADMIN_API = process.env.ADMIN_API_URL || process.env.MAIN_API_URL || 'https://api.numberwale.com';
          const ADMIN_SECRET = process.env.ADMIN_BOT_SECRET || process.env.ADMIN_SECRET || '';
          const convId = body?.conversationId || body?.data?.conversationId || body?.request?.data?.conversationId || '';
          fetch(`${ADMIN_API}/api/v1/gallabox-bot/sync-lead`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-bot-secret': ADMIN_SECRET },
            body: JSON.stringify({
              phone: customerPhone,
              name: extractedName,
              pincode: extractedPin,
              pinCode: extractedPin,
              city: pinCheck.city || '',
              state: pinCheck.state || '',
              location: locationDisplay,
              language: customerContext.language || 'Hinglish',
              conversationId: convId,
              autoAssign: true
            })
          }).then(r => {
            if (r.ok) updateCustomerInfo(customerPhone, { leadSynced: true }).catch(() => {});
          }).catch(e => console.error(`[Webhook] Failed to sync lead to CRM:`, e.message));

          const lang = customerContext.language || 'English';
          let instructions = `Awesome, ${extractedName}! 🎉 Your Pincode ${extractedPin} (${locationDisplay}) has been saved.\n\nWhat kind of VIP mobile number are you looking for? You can tell me:\n\n` +
            `👑 _"9999 ending numbers"_\n` +
            `👑 _"Mirror / Symmetry numbers"_\n` +
            `👑 _"Sum total 5 or 6 lucky number"_\n` +
            `👑 _"Budget under 25000"_\n\n` +
            `Type your query and I will fetch the numbers! 😊`;

          if (lang === 'Hindi') {
            instructions = `बढ़िया, ${extractedName}! 🎉 आपका पिनकोड ${extractedPin} (${locationDisplay}) सेव हो गया है।\n\nआप कैसा VIP मोबाइल नंबर ढूंढ रहे हैं? आप मुझे बता सकते हैं:\n\n` +
              `👑 _"9999 ending numbers"_\n` +
              `👑 _"Mirror / Symmetry numbers"_\n` +
              `👑 _"Sum total 5 या 6 lucky number"_\n` +
              `👑 _"Budget under 25000"_\n\n` +
              `टाइप कीजिए और हम आपके लिए नंबर्स खोजेंगे! 😊`;
          } else if (lang === 'Gujarati') {
            instructions = `સરસ, ${extractedName}! 🎉 તમારો પિનકોડ ${extractedPin} (${locationDisplay}) સેવ થઈ ગયો છે.\n\nતમે કેવો VIP મોબાઈલ નંબર શોધી રહ્યા છો? તમે મને કહી શકો છો:\n\n` +
              `👑 _"9999 ending numbers"_\n` +
              `👑 _"Mirror / Symmetry numbers"_\n` +
              `👑 _"Sum total 5 અથવા 6 lucky number"_\n` +
              `👑 _"Budget under 25000"_\n\n` +
              `ટાઈપ કરો અને અમે તમારા માટે નંબર્સ શોધીશું! 😊`;
          } else if (lang === 'Marathi') {
            instructions = `उत्तम, ${extractedName}! 🎉 तुमचा पिनकोड ${extractedPin} (${locationDisplay}) सेव्ह झाला आहे.\n\nतुम्ही कसा VIP मोबाईल नंबर शोधत आहात? तुम्ही मला सांगू शकता:\n\n` +
              `👑 _"9999 ending numbers"_\n` +
              `👑 _"Mirror / Symmetry numbers"_\n` +
              `👑 _"Sum total 5 किंवा 6 lucky number"_\n` +
              `👑 _"Budget under 25000"_\n\n` +
              `टाईप करा आणि आम्ही तुमच्यासाठी नंबर शोधू! 😊`;
          }

          await sendToGallabox(customerPhone, instructions, channelID);
          return res.status(200).json({ success: true, reason: 'onboarding_complete' });
        } else {
          // Pincode is invalid from India Post
          if (validParsedName && (!knownName || knownName === 'Unknown')) {
            await updateCustomerInfo(customerPhone, { name: validParsedName, selfProvidedName: true });
            customerContext.name = validParsedName;
          }
          const greetName = (validParsedName || knownName) ? `Hi ${validParsedName || knownName}! ` : '';
          const lang = customerContext.language || 'English';
          let errInvalid = `${greetName}The pincode *${parsed.pin}* is not valid. 😊\n\nPlease share a valid 6-digit PIN code to proceed.\n\nExample: _400001_`;

          if (lang === 'Hindi') {
            errInvalid = `${greetName}यह पिनकोड *${parsed.pin}* valid नहीं है। 😊\n\nकृपया अपना सही 6-अंकों का पिनकोड भेजें।\n\nउदाहरण: _400001_`;
          } else if (lang === 'Gujarati') {
            errInvalid = `${greetName}આ પિનકોડ *${parsed.pin}* valid નથી. 😊\n\nકૃપા કરીને તમારો સાચો 6-આંકડાનો પિનકોડ મોકલો.\n\nઉદાહરણ: _400001_`;
          } else if (lang === 'Marathi') {
            errInvalid = `${greetName}हा पिनकोड *${parsed.pin}* valid नाही. 😊\n\nकृपया तुमचा योग्य ६-अंकी पिनकोड पाठवा.\n\nउदाहरण: _400001_`;
          }

          await sendToGallabox(customerPhone, errInvalid, channelID);
          return res.status(200).json({ success: true, reason: 'invalid_pincode' });
        }
      }

      // If user only provided a Name
      if (validParsedName && !parsed?.pin) {
        await updateCustomerInfo(customerPhone, { name: validParsedName, selfProvidedName: true });
        customerContext.name = validParsedName;
        const lang = customerContext.language || 'English';
        let askPin = `Hello ${validParsedName}! 😊 To check the best available VIP numbers and telecom circle delivery for your area, please share your *6-digit Pincode*.\n\nExample: _400001_`;
        if (lang === 'Hindi') {
          askPin = `नमस्ते ${validParsedName}! 😊 आपके एरिया में उपलब्ध बेस्ट VIP नंबर और डिलीवरी चेक करने के लिए कृपया अपना *6-अंकों का पिनकोड* भेजें।\n\nउदाहरण: _400001_`;
        } else if (lang === 'Gujarati') {
          askPin = `નમસ્તે ${validParsedName}! 😊 તમારા વિસ્તાર માટે શ્રેષ્ઠ VIP નંબર્સ ચકાસવા માટે કૃપા કરીને તમારો *6-આંકડાનો પિનકોડ* મોકલો.\n\nઉદાહરણ: _400001_`;
        } else if (lang === 'Marathi') {
          askPin = `नमस्ते ${validParsedName}! 😊 तुमच्या भागासाठी सर्वोत्तम VIP नंबर तपासण्यासाठी कृपया तुमचा *६-अंकी पिनकोड* पाठवा.\n\nउदाहरण: _400001_`;
        }
        await sendToGallabox(customerPhone, askPin, channelID);
        return res.status(200).json({ success: true, reason: 'awaiting_pincode_only' });
      }

      // Neither name nor pincode could be extracted
      const lang = customerContext.language || 'English';
      let errReply = "To check the best available VIP numbers and telecom circle availability, please provide your *Name* and *6-digit Pincode* together. 😊\n\nExample: _Rahul 400001_";

      if (lang === 'Hindi') {
        errReply = "आपके टेलीकॉम सर्कल में उपलब्ध बेस्ट VIP नंबर और डिलीवरी चेक करने के लिए, कृपया अपना *नाम* और *6-अंकों का पिनकोड* एक साथ लिखकर भेजें। 😊\n\nउदाहरण: _Rahul 400001_";
      } else if (lang === 'Gujarati') {
        errReply = "તમારા ટેલિકોમ સર્કલમાં શ્રેષ્ઠ VIP નંબર અને ડિલિવરી ચકાસવા માટે, કૃપા કરીને તમારું *નામ* અને *6-આંકડાનો પિનકોડ* એકસાથે લખીને મોકલો. 😊\n\nઉદાહરણ: _Rahul 400001_";
      } else if (lang === 'Marathi') {
        errReply = "तुमच्या टेलिकॉम सर्कलमध्ये उपलब्ध असलेले सर्वोत्तम VIP नंबर आणि डिलिव्हरी तपासण्यासाठी, कृपया तुमचे *नाव* आणि *६-अंकी पिनकोड* एकत्र लिहून पाठवा. 😊\n\nउदाहरण: _Rahul 400001_";
      }

      await sendToGallabox(customerPhone, errReply, channelID);
      return res.status(200).json({ success: true, reason: 'invalid_info_format' });
    }

    // Detect language dynamically for active users per turn
    const detectedLang = detectLanguage(userMessage, customerContext.language || 'English');
    customerContext.language = detectedLang;
    updateCustomerInfo(customerPhone, { language: detectedLang }).catch(() => {});

    // If state is ACTIVE, proceed normally (ensure BOT_ACTIVE tag is on Gallabox)
    addGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});
    removeGallaboxTag(customerPhone, "REQUIRE_AGENT").catch(() => {});

    let jsonQuery;
    let page = 1;
    let parsedTokens = 0;
    let parsedModel = null;
    let tAi = 0;

    // ── "Show More" handling ──────────────────────────────────────────────
    if (isShowMoreIntent(userMessage)) {
      const activeFilters = customerContext.activeFilters;
      const lang = customerContext.language || 'English';

      if (!activeFilters || Object.keys(activeFilters).length === 0) {
        let replyText = "Please make a search first, then type *'more'*! 😊\nExample: _req 99 two times_";
        if (lang === 'Hindi') {
          replyText = "पहले कोई खोज करें, फिर *'more'* लिखें! 😊\nउदाहरण: _req 99 two times_";
        } else if (lang === 'Gujarati') {
          replyText = "પહેલા કોઈ શોધ કરો, પછી *'more'* લખો! 😊\nઉદાહરણ: _req 99 two times_";
        }
        
        console.log('[Webhook] Show more requested but no active filters found.');
        await sendToGallabox(customerPhone, replyText, channelID);
        return res.status(200).json({ success: true, reason: 'no_active_filters' });
      }

      const nextPage = (customerContext.lastPage || 1) + 1;
      console.log(`[Webhook] Show more: fetching page ${nextPage} for query`, activeFilters);

      try {
        const result = await fetchNumbers(activeFilters, nextPage);

        if (result.products && result.products.length > 0) {
          const replyText = formatProducts(
            result.products,
            result.totalCount,
            result.currentPage,
            result.totalPages,
            lang
          );
          await sendToGallabox(customerPhone, replyText, channelID);
          await updateCustomerInfo(customerPhone, { lastPage: result.currentPage });
          await logInteraction({
            phone: customerPhone,
            name: customerName,
            userText: userMessage,
            botText: `✨ Show more page ${result.currentPage}/${result.totalPages}`,
            isFail: false,
            model: 'pagination',
            tokensUsed: 0,
            jsonQuery: activeFilters,
            page: result.currentPage,
          }).catch(() => {});
          console.log(`[Webhook] Show more sent: page ${result.currentPage}/${result.totalPages} to ${customerPhone}`);
          return res.status(200).json({ success: true, reason: 'show_more_sent' });
        } else {
          const noMoreMsg = lang === 'English'
            ? "You've reached the end of the available numbers for this search! 🏁\n\nType *\"reset\"* to search with new requirements, or tell me your budget or preferred pattern! 😊"
            : "Aap is search ke aakhiri page par pahunch gaye hain! 🏁\n\nNayi search ke liye *\"reset\"* type karein ya batayein aur kaisa number chahiye! 😊";
          await sendToGallabox(customerPhone, noMoreMsg, channelID);
          return res.status(200).json({ success: true, reason: 'no_more_results' });
        }
      } catch (err) {
        console.error('[Webhook] Show more error:', err.message);
        const errMsg = "Could not load more numbers right now. Please try again in a moment! 🙏";
        await sendToGallabox(customerPhone, errMsg, channelID);
        return res.status(200).json({ success: true, reason: 'show_more_error' });
      }

    // ── "Buy" intent: buy <10-digit-number> ───────────────────────────────
    } else if (extractBuyNumber(userMessage)) {
      const buyNumber = extractBuyNumber(userMessage);
      console.log(`[Webhook] Buy intent for number: ${buyNumber}`);

      try {
        const product = await fetchProductByNumber(buyNumber);
        const lang = customerContext.language || 'English';

        if (!product || !product.price) {
          let errMsg = `❌ *${buyNumber}* nahi mila ya already sold out ho gaya hai.\n\nDobara search karo: _req ${buyNumber.slice(-4)}_`;
          if (lang === 'English') {
            errMsg = `❌ *${buyNumber}* was not found or is already sold out.\n\nPlease search again: _req ${buyNumber.slice(-4)}_`;
          } else if (lang === 'Hindi') {
            errMsg = `❌ *${buyNumber}* नहीं मिला या पहले ही बिक चुका है।\n\nकृपया दोबारा खोजें: _req ${buyNumber.slice(-4)}_`;
          } else if (lang === 'Gujarati') {
            errMsg = `❌ *${buyNumber}* મળ્યો નથી અથવા પહેલેથી જ વેચાઈ ગયો છે.\n\nકૃપા કરીને ફરીથી શોધો: _req ${buyNumber.slice(-4)}_`;
          } else if (lang === 'Marathi') {
            errMsg = `❌ *${buyNumber}* आढळला नाही किंवा आधीच विकला गेला आहे.\n\nकृपया पुन्हा शोधा: _req ${buyNumber.slice(-4)}_`;
          }
          await sendToGallabox(customerPhone, errMsg, channelID);
          return res.status(200).json({ success: true });
        }

        // Calculate GST and Total Amount (product.price is the subtotal)
        const subtotal = product.price;
        const gstPercentage = 18; // Fixed 18% GST as per backend
        const gstAmount = Math.round(subtotal * (gstPercentage / 100));
        const totalAmount = subtotal + gstAmount;

        // Hardcoded to always redirect to main website
        const checkoutLink = `https://numberwale.com/cart-add/${buyNumber}`;

        let labelBreakdown = 'Price Breakdown';
        let labelBase = 'Base Price';
        let labelDiscount = 'Discount';
        let labelSubtotal = 'Subtotal';
        let labelGst = 'GST (18%)';
        let labelTotal = 'Total Amount';

        if (lang === 'Hindi') {
          labelBreakdown = 'कीमत का विवरण';
          labelBase = 'मूल कीमत (Base Price)';
          labelDiscount = 'छूट (Discount)';
          labelSubtotal = 'उप-योग (Subtotal)';
          labelGst = 'जीएसटी / GST (18%)';
          labelTotal = 'कुल राशि (Total Amount)';
        } else if (lang === 'Gujarati') {
          labelBreakdown = 'કિંમતનું વિગતવાર પત્રક';
          labelBase = 'મૂળ કિંમત (Base Price)';
          labelDiscount = 'ડિસ્કાઉન્ટ (Discount)';
          labelSubtotal = 'પેટા સરવાળો (Subtotal)';
          labelGst = 'જીએસટી / GST (18%)';
          labelTotal = 'કુલ રકમ (Total Amount)';
        } else if (lang === 'Marathi') {
          labelBreakdown = 'किंमतीचा तपशील';
          labelBase = 'मूळ किंमत (Base Price)';
          labelDiscount = 'सूट (Discount)';
          labelSubtotal = 'उप-एकूण (Subtotal)';
          labelGst = 'जीएसटी / GST (18%)';
          labelTotal = 'एकूण रक्कम (Total Amount)';
        }

        let priceBreakdown = ``;
        const effDiscount = product.myDiscount !== 0 && product.myDiscount ? product.myDiscount : product.vendorDiscount;
        
        if (effDiscount && product.basePrice) {
          const discountAmt = Math.round(product.basePrice * (effDiscount / 100));
          priceBreakdown += `*${labelBreakdown}:*\n` +
            `💰 ${labelBase}: ₹${product.basePrice.toLocaleString('en-IN')}\n` +
            `🏷️ ${labelDiscount}: ${effDiscount}% (-₹${discountAmt.toLocaleString('en-IN')})\n` +
            `🧾 ${labelSubtotal}: ₹${subtotal.toLocaleString('en-IN')}\n` +
            `🏛️ ${labelGst}: ₹${gstAmount.toLocaleString('en-IN')}\n` +
            `━━━━━━━━━━━━━━━━━\n` +
            `✅ *${labelTotal}: ₹${totalAmount.toLocaleString('en-IN')}*\n\n`;
        } else {
          priceBreakdown += `*${labelBreakdown}:*\n` +
            `🧾 ${labelSubtotal}: ₹${subtotal.toLocaleString('en-IN')}\n` +
            `🏛️ ${labelGst}: ₹${gstAmount.toLocaleString('en-IN')}\n` +
            `━━━━━━━━━━━━━━━━━\n` +
            `✅ *${labelTotal}: ₹${totalAmount.toLocaleString('en-IN')}*\n\n`;
        }

        const cleanName = cleanCustomerName(customerContext.name);
        const custName = cleanName ? `${cleanName} ji` : '';
        let caption = '';
        if (lang === 'Hindi') {
          caption = `🎉 *शानदार चुनाव ${custName}!* यह VIP नंबर आपकी व्यक्तिगत और व्यापारिक पहचान को नई ऊँचाइयों पर ले जाएगा। ✨\n\n` +
            `📱 नंबर: *${buyNumber}*\n\n` +
            priceBreakdown +
            `🛡️ *नंबरवाले का वादा:*\n` +
            `1️⃣ 100% कानूनी MNP प्रक्रिया (TRAI अनुमोदित)\n` +
            `2️⃣ 24 घंटे में WhatsApp पर UPC कोड और पक्का GST बिल\n` +
            `3️⃣ किसी भी नजदीकी ऑपरेटर स्टोर (Jio/Airtel/Vi/BSNL) पर आधार से बायोमेट्रिक e-KYC\n` +
            `4️⃣ 100% Money-Back Guarantee!\n\n` +
            `🔒 *सुरक्षित ऑनलाइन भुगतान करने के लिए यहाँ क्लिक करें:*\n` +
            `${checkoutLink}\n\n` +
            `भुगतान के तुरंत बाद हमारी टीम आपसे संपर्क करेगी! 😊`;
        } else if (lang === 'Gujarati') {
          caption = `🎉 *શ્રેષ્ઠ પસંદગી ${custName}!* આ VIP નંબર તમારા બિઝનેસ અને પર્સનાલિટીને નવી ઓળખ આપશે. ✨\n\n` +
            `📱 નંબર: *${buyNumber}*\n\n` +
            priceBreakdown +
            `🛡️ *નંબરવાલે ગેરંટી:*\n` +
            `1️⃣ 100% કાનૂની MNP પ્રક્રિયા\n` +
            `2️⃣ 24 કલાકમાં WhatsApp પર UPC કોડ અને GST બિલ\n` +
            `3️⃣ કોઈપણ નજીકના સ્ટોર પર આધાર દ્વારા e-KYC\n` +
            `4️⃣ 100% Money-Back Guarantee!\n\n` +
            `🔒 *સુરક્ષિત પેમેન્ટ કરવા માટે અહીં ક્લિક કરો:*\n` +
            `${checkoutLink}\n\n` +
            `કોઈપણ પ્રશ્ન હોય તો જણાવો! 😊`;
        } else if (lang === 'Marathi') {
          caption = `🎉 *उत्कृष्ट निवड ${custName}!* हा VIP नंबर तुमच्या व्यवसायाला आणि व्यक्तिमत्त्वाला नवी प्रतिष्ठा मिळवून देईल. ✨\n\n` +
            `📱 नंबर: *${buyNumber}*\n\n` +
            priceBreakdown +
            `🛡️ *नंबरवाले ची खात्री:*\n` +
            `1️⃣ 100% कायदेशीर MNP प्रक्रिया\n` +
            `2️⃣ 24 तासांत WhatsApp वर UPC कोड आणि GST बिल\n` +
            `3️⃣ कोणत्याही जवळच्या ऑपरेटर स्टोअरमध्ये आधारने e-KYC\n` +
            `4️⃣ 100% Money-Back Guarantee!\n\n` +
            `🔒 *सुरक्षित पेमेंट करण्यासाठी खालील लिंकवर क्लिक करा:*\n` +
            `${checkoutLink}\n\n` +
            `पेमेंटनंतर लगेच प्रक्रिया सुरू होईल! 😊`;
        } else if (lang === 'English') {
          caption = `🎉 *Congratulations ${custName}! Excellent Choice!* This VIP number will elevate your personal and professional identity. ✨\n\n` +
            `📱 Number: *${buyNumber}*\n\n` +
            priceBreakdown +
            `🛡️ *The Numberwale Assurance:*\n` +
            `1️⃣ 100% Legal MNP process compliant with TRAI regulations\n` +
            `2️⃣ Digital delivery of Unique Porting Code (UPC) & GST invoice within 24 hours\n` +
            `3️⃣ Biometric e-KYC with Aadhar at any local Jio, Airtel, Vi, or BSNL store\n` +
            `4️⃣ 100% Money-Back Guarantee if porting fails\n\n` +
            `🔒 *Click below to complete secure payment:*\n` +
            `${checkoutLink}\n\n` +
            `Our support executive will guide you right after booking! 😊`;
        } else {
          // Hinglish
          caption = `🎉 *Congratulations ${custName}! Zabardast Choice!* Yeh VIP number aapki personal aur business identity dono ko royal bana dega. ✨\n\n` +
            `📱 Number: *${buyNumber}*\n\n` +
            priceBreakdown +
            `🛡️ *Numberwale Promise:*\n` +
            `1️⃣ 100% Legal MNP process (TRAI approved)\n` +
            `2️⃣ 24 hours ke andar WhatsApp par Unique Porting Code (UPC) + Official GST invoice\n` +
            `3️⃣ Nearest Jio/Airtel/Vi/BSNL store jakar Aadhar se biometric e-KYC\n` +
            `4️⃣ 100% Money-Back Guarantee!\n\n` +
            `🔒 *Secure online payment karne ke liye neeche click karein:*\n` +
            `${checkoutLink}\n\n` +
            `Payment complete hone ke baad hamari team aapse turant connect karegi! 😊`;
        }

        await sendToGallabox(customerPhone, caption, channelID);

        // User is buying → stop cart drip campaign
        stopDrip(customerPhone).catch(() => {});

        console.log(`[Webhook] Buy reply sent for ${buyNumber}`);
      } catch (buyErr) {
        console.error('[Webhook] Buy intent error:', buyErr.message);
        const lang = customerContext.language || 'English';
        let errMsg = `❌ Payment link generate nahi hua. Thodi der baad try karo.`;
        if (lang === 'English') {
          errMsg = `❌ Could not generate payment link. Please try again in a while.`;
        } else if (lang === 'Hindi') {
          errMsg = `❌ पेमेंट लिंक जनरेट नहीं हो सका। कृपया कुछ समय बाद दोबारा प्रयास करें।`;
        } else if (lang === 'Gujarati') {
          errMsg = `❌ પેમેન્ટ લિંક જનરેટ થઈ શકી નથી. કૃપા કરીને થોડીવાર પછી ફરી પ્રયાસ કરો.`;
        } else if (lang === 'Marathi') {
          errMsg = `❌ पेमेंट लिंक जनरेट होऊ शकली नाही. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा.`;
        }
        await sendToGallabox(customerPhone, errMsg, channelID);
        return res.status(200).json({ success: true });
      }
      return res.status(200).json({ success: true });

    // ── Unified AI Agent (ChatGPT-style conversational handler) ─────────────
    } else {
      // Language is already dynamically updated per turn above; ensure context consistency
      if (!customerContext.language) {
        customerContext.language = 'English';
      }

      const t0Ai = Date.now();
      let agentResult;

      try {
        const { runAgent } = await import('./utils/aiAgent.js');
        agentResult = await runAgent({
          userMessage,
          customerContext,
          page,
        });
      } catch (agentErr) {
        console.error('[Webhook] Agent error:', agentErr.message);
        const lang = customerContext.language || 'Hinglish';
        const errMsg = lang === 'English'
          ? `I'm having a brief technical issue. Please try again in a moment or call *+91 9222 222 007*. 🙏`
          : lang === 'Hindi'
          ? `तकनीकी समस्या आ गई है। कृपया थोड़ी देर बाद try करें या *9222 222 007* पर call करें। 🙏`
          : `Abhi thodi technical problem hai. Thodi der baad try karo ya *9222 222 007* pe call karo. 🙏`;
        await sendToGallabox(customerPhone, errMsg, channelID);
        return res.status(200).json({ success: true, reason: 'agent_error_fallback' });
      }

      const tAi = Date.now() - t0Ai;
      let replyText = stripThinkTags(agentResult.reply || '');
      replyText = scrubDevoraName(replyText);
      replyText = neutralizeGenderedAddress(replyText, customerContext.name, customerContext.language);
      const searchJSON = agentResult.searchJSON;

      if (!replyText || replyText.trim().length === 0) {
        replyText = "Hi! How can I assist you with your VIP mobile number search today? 😊";
      }

      // Send reply
      const t0Send = Date.now();
      await sendToGallabox(customerPhone, replyText, channelID);
      const tSend = Date.now() - t0Send;

      // Dispatch document if requested (Invoice PDF / Numerology Report PDF)
      const documentsToSend = [];
      if (agentResult.sendDocuments && Array.isArray(agentResult.sendDocuments)) {
        documentsToSend.push(...agentResult.sendDocuments);
      } else if (agentResult.sendDocument && agentResult.sendDocument.url) {
        documentsToSend.push(agentResult.sendDocument);
      }

      for (const doc of documentsToSend) {
        if (doc && doc.url) {
          console.log(`[Webhook] 📄 Sending document to ${customerPhone}: ${doc.filename} (${doc.url})`);
          await sendGallaboxDocument(
            customerPhone,
            doc.url,
            doc.filename,
            doc.caption || '',
            channelID
          ).catch(docErr => {
            console.error('[Webhook] ❌ Failed to send document:', docErr.message);
          });
        }
      }

      console.log(`⚡ [PERF] Agent response in ${Date.now() - reqStartTime}ms (AI [${agentResult.model}]: ${tAi}ms | Gallabox: ${tSend}ms)`);

      // ── Escalation: pause bot + tag contact ─────────────────────────────
      if (agentResult.escalate) {
        pauseBot(customerPhone);
        await updateCustomerInfo(customerPhone, { botState: 'PAUSED', agentReplied: false });
        await addGallaboxTag(customerPhone, "REQUIRE_AGENT");
        removeGallaboxTag(customerPhone, "BOT_ACTIVE").catch(() => {});
        stopDrip(customerPhone).catch(() => {});

        const ADMIN_API = process.env.ADMIN_API_URL || process.env.MAIN_API_URL || 'https://api.numberwale.com';
        const ADMIN_SECRET = process.env.ADMIN_BOT_SECRET || process.env.ADMIN_SECRET || '';
        const convId = body?.conversationId || body?.data?.conversationId || body?.request?.data?.conversationId || '';
        fetch(`${ADMIN_API}/api/v1/gallabox-bot/request-agent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-bot-secret': ADMIN_SECRET },
          body: JSON.stringify({
            phone: customerPhone,
            name: customerContext.name || '',
            pincode: customerContext.pinCode || '',
            pinCode: customerContext.pinCode || '',
            language: customerContext.language || 'English',
            activeFilters: customerContext.activeFilters || {},
            conversationId: convId,
            isUrgent: true,
            reason: agentResult.escalateReason || 'Agent escalated to human executive'
          })
        }).then(r => console.log(`[Webhook] Admin notified for AI agent escalation: ${r.status}`))
          .catch(e => console.error(`[Webhook] Admin notification for AI agent escalation failed:`, e.message));

        // If it's a software lead escalation, also sync to /api/v1/software-leads/from-gallabox
        if (agentResult.escalateReason && agentResult.escalateReason.includes('Custom Software')) {
          fetch(`${ADMIN_API}/api/v1/software-leads/from-gallabox`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-bot-secret': ADMIN_SECRET },
            body: JSON.stringify({
              phone: customerPhone,
              name: effectiveCustomerName !== 'Unknown' ? effectiveCustomerName : 'WhatsApp Visitor',
              message: userMessage,
              source: 'WhatsApp Inbound (Software / AI Quote Inquiry)',
              conversationId: convId,
            }),
          }).catch(e => console.error('[Webhook] Failed to sync software lead on quote escalation:', e.message));
        }

        console.log(`[Webhook] 🔴 Bot PAUSED for ${customerPhone} — escalated to human agent (${agentResult.escalateReason || 'general'})`);
        await logInteraction({
          phone: customerPhone,
          name: effectiveCustomerName,
          userText: userMessage,
          botText: replyText || '🔴 ESCALATED to human agent',
          isFail: false,
          model: agentResult.model || 'escalation',
          tokensUsed: 0,
          jsonQuery: null,
          page: 1,
        }).catch(() => {});
        return res.status(200).json({ success: true, reason: 'escalated_to_human' });
      }

      // Save genuine bot text into history so LLM knows what it said in previous turns
      const conversationalLog = neutralizeGenderedAddress(
        stripThinkTags((agentResult.conversationalIntro || agentResult.reply || '').substring(0, 500)),
        customerContext.name,
        customerContext.language
      );

      // Log interaction and save active filters + numerology profile
      await logInteraction({
        phone: customerPhone,
        name: effectiveCustomerName,
        userText: userMessage,
        botText: conversationalLog,
        isFail: false,
        model: agentResult.model || 'groq/llama-3.3-70b-versatile',
        tokensUsed: 0,
        jsonQuery: searchJSON || null,
        page: agentResult.currentPage || page,
        dob: customerContext.dob || null,
        birthNumber: customerContext.birthNumber != null ? customerContext.birthNumber : null,
        lifePathNumber: customerContext.lifePathNumber != null ? customerContext.lifePathNumber : null,
      }).catch(() => {});

      return res.status(200).json({ success: true });

    } // end else (AI agent)

  } catch (error) {
    console.error('[Webhook] Fatal Error:', error);
    return res.status(500).json({ error: 'Internal Server Error', details: error.message });
  }
}

// sendToGallabox and addGallaboxTag are now in api/utils/gallabox.js
