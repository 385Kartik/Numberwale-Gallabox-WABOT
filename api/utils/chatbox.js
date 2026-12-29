// Sends Eva's replies, documents and labels to ChatBox instead of Gallabox.
// The chat being answered is carried in an AsyncLocalStorage, so webhook.js and its
// timers need no change: gallabox.js asks currentChat() and hands the work over.
import { AsyncLocalStorage } from 'async_hooks';
import axios from 'axios';

const LABELS = { BOT_ACTIVE: 'bot_active', REQUIRE_AGENT: 'require_agent' };
const store = new AsyncLocalStorage();

export const runInChat = (chat, fn) => store.run(chat, fn);
export const currentChat = () => store.getStore();

export function chatboxConfig() {
  return {
    url: (process.env.CHATBOX_URL || 'https://chatbox.techwale.in').replace(/\/+$/, ''),
    accountId: process.env.CHATBOX_ACCOUNT_ID,
    token: process.env.CHATBOX_BOT_TOKEN,
    secret: process.env.CHATBOX_WEBHOOK_SECRET,
  };
}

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

/** ChatBox reads Markdown, where Eva's WhatsApp-style *bold* would come out as italics. */
export function toMarkdown(text) {
  return String(text).replace(/(?<![*\w])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![*\w])/g, '**$1**');
}

function api(chat, method, path, data, timeout = 8000) {
  const { url, accountId, token } = chatboxConfig();
  return axios({
    method,
    url: `${url}/api/v1/accounts/${accountId}/conversations/${chat.conversationId}${path}`,
    data,
    timeout,
    headers: { api_access_token: token },
  });
}

const reason = (err) => err.response ? `HTTP ${err.response.status}` : err.message;

export async function sendChatBoxText(chat, text) {
  for (let attempt = 1; ; attempt++) {
    try {
      await api(chat, 'post', '/messages', { content: toMarkdown(text), message_type: 'outgoing', private: false });
      console.log(`[ChatBox] ✉️ Reply sent in chat ${chat.conversationId}`);
      return;
    } catch (err) {
      // After a timeout the message may already be out, so trying again could send it twice
      const status = err.response?.status;
      const canRetry = status ? status === 429 || status >= 500 : err.code === 'ECONNREFUSED';
      if (!canRetry || attempt === 3) {
        console.error(`[ChatBox] ❌ Reply failed in chat ${chat.conversationId}: ${reason(err)}`);
        return;
      }
      await new Promise(r => setTimeout(r, 600 * attempt));
    }
  }
}

export async function sendChatBoxDocument(chat, documentUrl, filename, caption) {
  try {
    const file = await axios.get(documentUrl, { responseType: 'arraybuffer', timeout: 15000, maxContentLength: 25 * 1024 * 1024 });
    const form = new FormData();
    if (caption) form.append('content', toMarkdown(caption));
    form.append('message_type', 'outgoing');
    form.append('private', 'false');
    form.append('attachments[]', new Blob([file.data], { type: file.headers['content-type'] || 'application/pdf' }), filename);
    await api(chat, 'post', '/messages', form, 20000);
    console.log(`[ChatBox] 📄 Document sent in chat ${chat.conversationId}`);
  } catch (err) {
    console.error(`[ChatBox] ❌ Document failed in chat ${chat.conversationId}: ${reason(err)}`);
  }
}

// ChatBox replaces the whole label list on every save, and webhook.js often adds one tag
// and removes another at the same moment, so changes to one chat run one after the other.
const queues = new Map();

function inOrder(key, job) {
  const next = (queues.get(key) || Promise.resolve()).then(job).catch(err =>
    console.error(`[ChatBox] ❌ Label or status change failed in chat ${key}: ${reason(err)}`));
  queues.set(key, next);
  next.then(() => { if (queues.get(key) === next) queues.delete(key); });
  return next;
}

export function setChatBoxLabel(chat, tagName, on) {
  const label = LABELS[tagName];
  if (!label) return Promise.resolve();
  return inOrder(chat.conversationId, async () => {
    const { data } = await api(chat, 'get', '/labels');
    const old = data.payload || [];
    if (old.includes(label) !== on) {
      await api(chat, 'post', '/labels', { labels: on ? [...old, label] : old.filter(l => l !== label) });
    }
    if (on && tagName === 'REQUIRE_AGENT') await openStatus(chat);
  });
}

// "pending" = the bot is answering, "open" = the team has to look at it
const openStatus = (chat) => api(chat, 'post', '/toggle_status', { status: 'open' });
export const openChat = (chat) => inOrder(chat.conversationId, () => openStatus(chat));
