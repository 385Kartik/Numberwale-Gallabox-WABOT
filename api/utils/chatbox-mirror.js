// While a number runs on Gallabox and ChatBox together, replies sent from Gallabox
// (team, Eva, automatic answers) are also shown in the ChatBox chat.
// ChatBox gets them as "already sent from another app", so it never sends them again.
// Off until CHATBOX_MIRROR_NUMBER (the WhatsApp number, like +9198...) is set.
import axios from 'axios';
import { chatboxConfig, toMarkdown } from './chatbox.js';

const MEDIA = { image: '📷 Photo', video: '🎬 Video', audio: '🎤 Audio', document: '📄 Document' };

/** The text to show for one Gallabox message, or '' when there is nothing to show. */
export function shownText(w) {
  const part = w[w.type] || {};
  if (w.type === 'text') return part.body || '';
  if (w.type === 'template') {
    const buttons = (part.buttons || []).map(b => b.text).filter(Boolean).map(t => `[${t}]`).join(' ');
    return [part.header?.text, part.body, part.footer, buttons].filter(Boolean).join('\n\n');
  }
  if (w.type === 'interactive') {
    const { buttons = [], parameters, sections = [] } = part.action || {};
    const choices = [...buttons.map(b => b.reply?.title), parameters?.display_text, ...sections.flatMap(s => (s.rows || []).map(r => r.title))];
    return [part.header?.text, part.body?.text, part.footer?.text, choices.filter(Boolean).map(t => `[${t}]`).join(' ')].filter(Boolean).join('\n\n');
  }
  if (MEDIA[w.type]) return [MEDIA[w.type] + (w.type === 'document' && part.filename ? `: ${part.filename}` : ''), part.caption, part.path || part.link].filter(Boolean).join('\n');
  return '';
}

/** Turns a Gallabox event into the "sent from another app" event of ChatBox, or null to skip it. */
export function toEcho(body, number) {
  const w = body?.whatsapp;
  if (!w?.to || w.from || w.status === 'failed' || !String(w.id).startsWith('wamid.')) return null;
  // Broadcasts and missed-call templates mostly go to people who never wrote; each would open a new chat
  if (w.type === 'template' && body.senderType === 'System') return null;
  const { GALLABOX_CHANNEL_ID } = process.env;
  if (GALLABOX_CHANNEL_ID && body.channelId !== GALLABOX_CHANNEL_ID) return null;
  const text = shownText(w);
  const to = String(w.to).replace(/\D/g, '');
  if (!text || !to) return null;

  const userId = body.contact?.bsuId;
  const echo = {
    from: number.replace(/\D/g, ''), to, id: w.id, type: 'text', text: { body: toMarkdown(text) },
    timestamp: String(Math.floor((Date.parse(w.time) || Date.now()) / 1000)),
    ...(/^[A-Z]{2}\.\w+$/.test(userId || '') ? { to_user_id: userId } : {}),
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
