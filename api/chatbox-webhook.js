// POST /api/webhook/chatbox: events of the "Eva" bot in ChatBox.
// Checks the signature, then passes the message to the same webhook.js that serves Gallabox.
import { createHmac, timingSafeEqual } from 'crypto';
import webhookHandler from './webhook.js';
import { chatboxConfig, openChat, runInChat } from './utils/chatbox.js';

const MAX_AGE_SECONDS = 5 * 60;
const seen = new Set();

export function isSigned(req, secret) {
  const stamp = String(req.headers['x-chatbox-timestamp'] || '');
  const given = Buffer.from(String(req.headers['x-chatbox-signature'] || ''));
  if (!secret || !req.rawBody || !(Math.abs(Date.now() / 1000 - Number(stamp)) < MAX_AGE_SECONDS)) return false;
  const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(`${stamp}.`).update(req.rawBody).digest('hex'));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Turns a ChatBox event into the Gallabox shape webhook.js reads, or says why it is skipped. */
export function toGallabox(event) {
  if (event?.event !== 'message_created') return { skip: 'not a new message' };
  if (event.private) return { skip: 'private note' };
  const contact = event.conversation?.meta?.sender || {};
  const phone = String(contact.phone_number || '').replace(/\D/g, '');
  const conversationId = event.conversation?.id;
  if (!phone || !conversationId) return { skip: 'no phone number' };

  const text = { type: 'text', text: { body: event.content || '' } };
  if (event.message_type === 'incoming') {
    const file = event.attachments?.[0]?.file_type;
    const type = file === 'file' ? 'document' : file;
    const media = ['image', 'audio', 'video', 'document'].includes(type);
    return { conversationId, body: { event: 'Message.received', channelId: 'chatbox', contact: { name: contact.name, phone }, whatsapp: { from: phone, ...(media ? { type } : text) } } };
  }
  if (event.message_type !== 'outgoing') return { skip: 'not a chat message' };
  // Only a person's own message may pause Eva
  const automatic = event.sender?.type !== 'user' || event.content_attributes?.automation_rule_id ||
    event.additional_attributes?.campaign_id || event.additional_attributes?.template_params;
  if (automatic) return { skip: 'automatic message' };
  return { conversationId, byTeam: true, body: { direction: 'OUTBOUND', channelId: 'chatbox', localMessageId: `chatbox-${event.id}`, whatsapp: { to: phone, ...text } } };
}

export const chatboxWebhook = (answer = webhookHandler) => async (req, res) => {
  const { accountId, token, secret } = chatboxConfig();
  if (!accountId || !token || !secret) return res.status(503).json({ error: 'ChatBox is not set up yet' });
  if (!isSigned(req, secret)) return res.status(401).json({ error: 'Invalid signature' });

  const event = req.body;
  if (String(event?.account?.id) !== String(accountId)) return res.status(403).json({ error: 'Other account' });
  const { skip, conversationId, body, byTeam } = toGallabox(event);
  if (skip) return res.status(200).json({ success: true, skipped: skip });

  // ChatBox sends an event again when it got no answer
  if (seen.has(event.id)) return res.status(200).json({ success: true, skipped: 'already handled' });
  seen.add(event.id);
  if (seen.size > 5000) seen.delete(seen.values().next().value);

  // ChatBox waits only 5 seconds, which is less than an AI answer can take
  res.status(200).json({ success: true });

  const chat = { conversationId };
  await runInChat(chat, async () => {
    try {
      if (byTeam && event.conversation.status === 'pending') openChat(chat);
      const result = { status: () => result, json: () => result, setHeader: () => result };
      await answer({ method: 'POST', headers: {}, body }, result);
    } catch (err) {
      console.error(`[ChatBox] ❌ Chat ${conversationId}: ${err.message}`);
      await openChat(chat);
    }
  });
};

/**
 * Whether Eva answers this customer from the team's ChatBox account instead of Gallabox.
 * CHATBOX_EVA_NUMBERS is empty (nobody), "all", or a comma-separated list for a trial.
 */
export function answersInChatBox(phone) {
  const { CHATBOX_EVA_NUMBERS: list = '', CHATBOX_TEAM_ACCOUNT_ID: team } = process.env;
  const { accountId, token } = chatboxConfig();
  // Without a token of the team account Eva could not reply there, so Gallabox keeps the chat
  if (!team || String(accountId) !== String(team) || !token) return false;
  const numbers = list.split(',').map(n => n.trim().toLowerCase());
  return numbers.includes('all') || numbers.some(n => n && n.replace(/\D/g, '') === String(phone).replace(/\D/g, ''));
}

/** Runs before webhook.js: a customer Eva answers in ChatBox must not get a second reply through Gallabox. */
export function leaveToChatBox(req, res, next) {
  const { channelId, whatsapp } = req.body || {};
  const { GALLABOX_CHANNEL_ID: shared } = process.env;
  const fromCustomer = whatsapp?.from && (!shared || channelId === shared);
  if (fromCustomer && answersInChatBox(whatsapp.from)) return res.status(200).json({ success: true, skipped: 'answered in ChatBox' });
  next();
}

// POST /api/webhook/chatbox/team: the team's own ChatBox account, while its number is shared with Gallabox.
// Eva answers most of these customers through Gallabox, which never hears of replies sent from ChatBox,
// so such a reply only pauses her. For CHATBOX_EVA_NUMBERS she also reads and answers in ChatBox.
export const chatboxTeamWebhook = (answer = webhookHandler) => async (req, res) => {
  const { CHATBOX_TEAM_ACCOUNT_ID: accountId, CHATBOX_TEAM_WEBHOOK_SECRET: secret, CHATBOX_EVA_INBOX_ID: inboxId } = process.env;
  if (!accountId || !secret) return res.status(503).json({ error: 'ChatBox team account is not set up yet' });
  if (!isSigned(req, secret)) return res.status(401).json({ error: 'Invalid signature' });

  const event = req.body;
  if (String(event?.account?.id) !== String(accountId)) return res.status(403).json({ error: 'Other account' });
  const { skip, conversationId, body, byTeam } = toGallabox(event);
  if (skip) return res.status(200).json({ success: true, skipped: skip });

  const inChatBox = answersInChatBox(body.whatsapp.from || body.whatsapp.to);
  // Other inboxes of the account (like imported old chats) are never answered
  const wrongInbox = inboxId && String(event.inbox?.id) !== String(inboxId);
  if (!byTeam && (!inChatBox || wrongInbox)) return res.status(200).json({ success: true, skipped: 'customer message' });

  if (seen.has(event.id)) return res.status(200).json({ success: true, skipped: 'already handled' });
  seen.add(event.id);
  if (seen.size > 5000) seen.delete(seen.values().next().value);

  res.status(200).json({ success: true });
  const result = { status: () => result, json: () => result, setHeader: () => result };
  const chat = { conversationId };
  try {
    if (inChatBox) {
      await runInChat(chat, () => answer({ method: 'POST', headers: {}, body }, result));
    } else {
      const { channelId, ...message } = body; // Eva's own channel is used if she has to answer "#bot on"
      await answer({ method: 'POST', headers: {}, body: message }, result);
    }
  } catch (err) {
    console.error(`[ChatBox] ❌ Chat ${conversationId}: ${err.message}`);
    if (inChatBox && !byTeam) await openChat(chat);
  }
};
