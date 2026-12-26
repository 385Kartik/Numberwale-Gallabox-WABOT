// Runs the ChatBox connection against stand-in servers on this computer: no database, AI or real customer.
import assert from 'assert';
import express from 'express';
import { createHmac } from 'crypto';

const calls = [];
let labels = ['vip'];
let failNext = 0;
const stub = express();
stub.use(express.raw({ type: () => true, limit: '5mb' }));
stub.get('/file.pdf', (req, res) => res.type('application/pdf').send(Buffer.from('%PDF-test')));
stub.use((req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString() : '';
  const isJson = (req.headers['content-type'] || '').includes('json');
  const call = { method: req.method, path: req.path, token: req.headers.api_access_token, body: isJson && raw ? JSON.parse(raw) : raw };
  calls.push(call);
  if (req.path.endsWith('/messages') && failNext > 0) { failNext--; return res.status(500).json({}); }
  if (req.path.endsWith('/labels')) {
    if (req.method === 'POST') labels = call.body.labels;
    return setTimeout(() => res.json({ payload: labels }), 20);
  }
  res.json({ success: true });
});
const listen = app => new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const stubServer = await listen(stub);
const stubUrl = `http://127.0.0.1:${stubServer.address().port}`;

Object.assign(process.env, {
  CHATBOX_URL: stubUrl, CHATBOX_ACCOUNT_ID: '10', CHATBOX_BOT_TOKEN: 'test-token', CHATBOX_WEBHOOK_SECRET: 'test-secret',
  MAIN_API_URL: stubUrl, ADMIN_API_URL: stubUrl, GALLABOX_API_KEY: 'k', GALLABOX_API_SECRET: 's', GALLABOX_ACCOUNT_ID: 'a', GALLABOX_CHANNEL_ID: 'c',
});
delete process.env.MONGODB_URI;
delete process.env.ALLOWED_PHONES;

const { chatboxWebhook, toGallabox } = await import('../api/chatbox-webhook.js');
const { toMarkdown, currentChat, runInChat } = await import('../api/utils/chatbox.js');
const gallabox = await import('../api/utils/gallabox.js');

const keepBytes = express.json({ verify: (req, _res, bytes) => { req.rawBody = bytes; } });
const handled = [];
let crash = false;
const app = express();
app.use(keepBytes);
app.post('/real', chatboxWebhook());
app.post('/fake', chatboxWebhook(async req => {
  handled.push({ body: req.body, chat: currentChat()?.conversationId });
  if (crash) throw new Error('test crash');
}));
const server = await listen(app);

const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(check, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (check()) return true;
  return false;
}
let nextId = 1;
const event = (over = {}) => ({
  event: 'message_created', id: nextId++, message_type: 'incoming', private: false, content: 'Hi',
  account: { id: 10 }, conversation: { id: 55, status: 'pending', meta: { sender: { name: 'Test Customer', phone_number: '+910000000001' } } },
  sender: { type: 'contact' }, ...over,
});
async function post(path, payload, { secret = 'test-secret', age = 0, tamper = false } = {}) {
  const raw = JSON.stringify(payload);
  const stamp = String(Math.floor(Date.now() / 1000) - age);
  const signature = 'sha256=' + createHmac('sha256', secret).update(`${stamp}.${raw}`).digest('hex');
  const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: 'POST', body: tamper ? raw.replace('Hi', 'Yo') : raw,
    headers: { 'Content-Type': 'application/json', 'X-ChatBox-Timestamp': stamp, 'X-ChatBox-Signature': signature },
  });
  return { status: res.status, body: await res.json() };
}
const messages = () => calls.filter(c => c.path === '/api/v1/accounts/10/conversations/55/messages');
const opened = () => calls.some(c => c.path.endsWith('/toggle_status') && c.body.status === 'open');
const reset = () => { calls.length = 0; handled.length = 0; };

const tests = {
  async 'only a correctly signed, fresh event of our account is accepted'() {
    assert.equal((await post('/fake', event(), { secret: 'wrong' })).status, 401);
    assert.equal((await post('/fake', event(), { age: 600 })).status, 401);
    assert.equal((await post('/fake', event(), { tamper: true })).status, 401);
    assert.equal((await post('/fake', event({ account: { id: 11 } }))).status, 403);
    process.env.CHATBOX_WEBHOOK_SECRET = '';
    assert.equal((await post('/fake', event(), { secret: '' })).status, 503);
    process.env.CHATBOX_WEBHOOK_SECRET = 'test-secret';
    assert.equal(handled.length, 0);
  },
  async 'a customer message is passed on once, tied to its chat'() {
    const e = event();
    assert.equal((await post('/fake', e)).status, 200);
    assert.equal((await post('/fake', e)).body.skipped, 'already handled');
    assert.equal(handled.length, 1);
    assert.equal(handled[0].chat, 55);
    assert.equal(handled[0].body.whatsapp.from, '910000000001');
    assert.equal(handled[0].body.whatsapp.text.body, 'Hi');
  },
  async 'notes, bot, automation, template and other events are skipped'() {
    const out = { message_type: 'outgoing', sender: { type: 'user' } };
    for (const e of [
      event({ event: 'message_updated' }), event({ event: 'conversation_opened' }), event({ ...out, private: true }),
      event({ ...out, sender: { type: 'agent_bot' } }), event({ ...out, sender: null }),
      event({ ...out, content_attributes: { automation_rule_id: 1 } }), event({ ...out, additional_attributes: { template_params: {} } }),
      event({ message_type: 'template' }), event({ conversation: { id: 55, meta: { sender: {} } } }),
    ]) assert.ok(toGallabox(e).skip, JSON.stringify(e));
  },
  async 'a crash hands the chat to the team'() {
    crash = true;
    await post('/fake', event());
    crash = false;
    assert.ok(await until(opened));
  },
  async 'bold stays bold and other text is untouched'() {
    assert.equal(toMarkdown('नमस्ते *Rahul*! 1. *98765 43210* – 2*3*4'), 'नमस्ते **Rahul**! 1. **98765 43210** – 2*3*4');
    assert.equal(toMarkdown('**done** * item _x_'), '**done** * item _x_');
  },
  async 'a photo gets Eva\'s real photo reply in ChatBox'() {
    await post('/real', event({ content: null, attachments: [{ file_type: 'image' }] }));
    assert.ok(await until(() => messages().length));
    assert.match(messages()[0].body.content, /photos directly/);
    assert.match(messages()[0].body.content, /\*\*\+91 9222 222 007\*\*/);
    assert.equal(messages()[0].token, 'test-token');
  },
  async 'asking for a person labels and opens the chat, keeping old labels'() {
    labels = ['vip', 'bot_active'];
    await post('/real', event({ content: 'agent' }));
    assert.ok(await until(() => opened() && labels.includes('require_agent') && !labels.includes('bot_active')));
    assert.ok(labels.includes('vip'));
  },
  async 'a team member\'s reply pauses Eva and opens the chat'() {
    const who = { id: 55, status: 'pending', meta: { sender: { name: 'T', phone_number: '+910000000002' } } };
    await post('/real', event({ conversation: who, message_type: 'outgoing', sender: { type: 'user' }, content: 'Main dekh raha hu' }));
    assert.ok(await until(opened));
    await wait(300);
    calls.length = 0;
    await post('/real', event({ conversation: who, content: 'ok thanks' }));
    await wait(1500);
    assert.equal(messages().length, 0);
  },
  async 'a reply is retried after a server error'() {
    failNext = 1;
    await runInChat({ conversationId: 55 }, () => gallabox.sendToGallabox('910000000001', 'test'));
    assert.equal(messages().length, 2);
  },
  async 'a PDF goes out as a file'() {
    await runInChat({ conversationId: 55 }, () => gallabox.sendGallaboxDocument('910000000001', `${stubUrl}/file.pdf`, 'Invoice/1.pdf', '*Bill*'));
    assert.match(messages()[0].body, /filename="Invoice-1\.pdf"[\s\S]*%PDF-test/);
  },
  async 'outside a ChatBox chat nothing goes to ChatBox'() {
    const axios = (await import('axios')).default;
    const sent = [];
    const id = axios.interceptors.request.use(c => { sent.push(c.url); c.adapter = async () => ({ data: {}, status: 200, headers: {}, config: c }); return c; });
    await gallabox.sendToGallabox('910000000001', '*hello*');
    axios.interceptors.request.eject(id);
    assert.deepEqual(sent, ['https://server.gallabox.com/devapi/messages/whatsapp']);
    assert.equal(messages().length, 0);
  },
};

let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  reset();
  try { await run(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}
console.log(`${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed`);
process.exit(failed ? 1 : 0);
