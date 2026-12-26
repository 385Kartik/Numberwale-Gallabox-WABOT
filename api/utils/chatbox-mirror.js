// While a number runs on Gallabox and ChatBox together, replies sent from Gallabox
// (team, Eva, automatic messages, with photos and files) are also shown in the ChatBox chat.
// Files, snoozing and failed messages are handled by zz_chatbox_shared_number.rb in ChatBox.
// ChatBox gets them as "already sent from another app", so it never sends them again.
// Off until CHATBOX_MIRROR_NUMBER (the WhatsApp number, like +9198...) is set.
import axios from 'axios';
import { chatboxConfig, toMarkdown } from './chatbox.js';

const MEDIA = ['image', 'video', 'audio', 'document'];
const plain = (part) => typeof part === 'string' ? part : part?.text || part?.body || '';
const inBrackets = (titles) => titles.filter(Boolean).map(t => `[${t}]`).join(' ');
const paragraphs = (...parts) => parts.filter(Boolean).join('\n\n');

/** The WhatsApp part of a Gallabox message: a text, or a file with its caption. Null when empty. */
export function toMessage(w) {
  const part = w[w.type] || {};
  const file = (type, media, caption) => ({ type, [type]: { link: media.path || media.link, filename: media.filename, caption: caption && toMarkdown(caption) } });
  const text = (body) => body ? { type: 'text', text: { body: toMarkdown(body) } } : null;

  if (w.type === 'text') return text(part.body);
  if (MEDIA.includes(w.type)) return part.path || part.link ? file(w.type, part, part.caption) : text(part.caption);
  if (w.type === 'reaction') return part.emoji ? { ...text(part.emoji), context: { id: part.message_id } } : null;
  if (w.type === 'template') {
    const { header = {}, body, footer, buttons = [] } = part;
    const words = paragraphs(header.type === 'text' && plain(header.text), body, footer, inBrackets(buttons.map(b => b.text)));
    const media = MEDIA.includes(header.type) && header[header.type];
    return media?.path || media?.link ? file(header.type, media, words) : text(words);
  }
  if (w.type === 'interactive') {
    const { buttons = [], parameters, sections = [] } = part.action || {};
    const choices = [...buttons.map(b => b.reply?.title), parameters?.display_text, ...sections.flatMap(s => (s.rows || []).map(r => r.title))];
    return text(paragraphs(plain(part.header), plain(part.body), plain(part.footer), inBrackets(choices)));
  }
  return text(`[${w.type}]`);
}

/** Turns a Gallabox event into the "sent from another app" event of ChatBox, or null to skip it. */
export function toEcho(body, number) {
  const w = body?.whatsapp;
  if (!w?.to || w.from || !w.type || !String(w.id).startsWith('wamid.')) return null;
  const { GALLABOX_CHANNEL_ID } = process.env;
  if (GALLABOX_CHANNEL_ID && body.channelId !== GALLABOX_CHANNEL_ID) return null;
  const message = toMessage(w);
  const to = String(w.to).replace(/\D/g, '');
  if (!message || !to) return null;

  const userId = body.contact?.bsuId;
  const error = [w.errs].flat()[0];
  const echo = {
    from: number.replace(/\D/g, ''), to, id: w.id, ...message,
    timestamp: String(Math.floor((Date.parse(w.time) || Date.now()) / 1000)),
    ...(/^[A-Z]{2}\.\w+$/.test(userId || '') ? { to_user_id: userId } : {}),
    // Offers and missed-call messages: a chat they start stays snoozed until the customer writes
    ...(w.type === 'template' && body.senderType === 'System' ? { automatic: true } : {}),
    ...(w.status === 'failed' ? { failed: (typeof error === 'string' ? error : error?.message || error?.title) || 'Not delivered (Gallabox)' } : {}),
  };
  return { entry: [{ changes: [{ field: 'smb_message_echoes', value: { messaging_product: 'whatsapp', message_echoes: [echo] } }] }] };
}

const queues = new Map(); // one line per customer, so replies keep their order

async function deliver(url, echo) {
  for (let attempt = 1; ; attempt++) {
    try {
      await axios.post(url, echo, { timeout: 8000 });
      return;
    } catch (err) {
      // ChatBox drops a message it already has, so trying again is safe
      const status = err.response?.status;
      if ((status && status < 500 && status !== 429) || attempt === 3) {
        console.error(`[ChatBox] ❌ Gallabox reply not shown: ${status ? `HTTP ${status}` : err.message}`);
        return;
      }
      await new Promise(r => setTimeout(r, 1000 * attempt));
    }
  }
}

export function mirrorToChatBox(body) {
  const number = (process.env.CHATBOX_MIRROR_NUMBER || '').replace(/\D/g, '');
  const echo = number && toEcho(body, number);
  if (!echo) return Promise.resolve(false);
  const to = echo.entry[0].changes[0].value.message_echoes[0].to;
  const job = (queues.get(to) || Promise.resolve()).then(() => deliver(`${chatboxConfig().url}/webhooks/whatsapp/+${number}`, echo));
  queues.set(to, job);
  return job.then(() => { if (queues.get(to) === job) queues.delete(to); return true; });
}

/** Runs before webhook.js and never delays or breaks it. */
export function chatboxMirror(req, _res, next) {
  try {
    mirrorToChatBox(req.body).catch(err => console.error(`[ChatBox] ❌ Gallabox reply not shown: ${err.message}`));
  } catch (err) {
    console.error(`[ChatBox] ❌ Gallabox reply not shown: ${err.message}`);
  }
  next();
}
