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
  CHATBOX_TEAM_ACCOUNT_ID: '7', CHATBOX_TEAM_WEBHOOK_SECRET: 'team-secret',
  MAIN_API_URL: stubUrl, ADMIN_API_URL: stubUrl, GALLABOX_API_KEY: 'k', GALLABOX_API_SECRET: 's', GALLABOX_ACCOUNT_ID: 'a', GALLABOX_CHANNEL_ID: 'c',
});
delete process.env.MONGODB_URI;
delete process.env.ALLOWED_PHONES;

const { answersInChatBox, chatboxTeamWebhook, chatboxWebhook, leaveToChatBox, toGallabox } = await import('../api/chatbox-webhook.js');
const { toMarkdown, currentChat, runInChat } = await import('../api/utils/chatbox.js');
const gallabox = await import('../api/utils/gallabox.js');
const { default: webhookHandler } = await import('../api/webhook.js');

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
app.post('/team', chatboxTeamWebhook());
app.post('/team-fake', chatboxTeamWebhook(async req => { handled.push({ body: req.body, chat: currentChat()?.conversationId }); }));
app.post('/gallabox', webhookHandler);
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

const inTeam = (over) => event({ account: { id: 7 }, inbox: { id: 13 }, ...over });
const teamPost = (e) => post('/team-fake', e, { secret: 'team-secret' });
async function asEva(numbers, run) {
  Object.assign(process.env, { CHATBOX_EVA_NUMBERS: numbers, CHATBOX_ACCOUNT_ID: '7', CHATBOX_EVA_INBOX_ID: '13' });
  try { await run(); } finally {
    Object.assign(process.env, { CHATBOX_EVA_NUMBERS: '', CHATBOX_ACCOUNT_ID: '10', CHATBOX_EVA_INBOX_ID: '' });
  }
}
function fromGallabox(whatsapp, channelId = 'c') {
  let passed = false;
  leaveToChatBox({ body: { channelId, whatsapp } }, { status: () => ({ json: () => {} }) }, () => { passed = true; });
  return passed;
}

const tests = {
  async 'Eva stays on Gallabox until numbers and a team token are set'() {
    assert.equal(answersInChatBox('910000000001'), false);
    process.env.CHATBOX_EVA_NUMBERS = 'all'; // token still belongs to the other account
    assert.equal(answersInChatBox('910000000001'), false);
    assert.equal(fromGallabox({ from: '910000000001' }), true);
    process.env.CHATBOX_EVA_NUMBERS = '';
  },
  async 'a trial number is answered in ChatBox and left alone on Gallabox'() {
    await asEva('+91 0000000001', async () => {
      reset();
      await teamPost(inTeam());
      assert.ok(await until(() => handled.length === 1));
      assert.equal(handled[0].chat, 55);
      assert.equal(handled[0].body.channelId, 'chatbox');
      assert.equal(fromGallabox({ from: '910000000001' }), false);
      assert.equal(fromGallabox({ from: '910000000002' }), true);
      assert.equal(fromGallabox({ from: '910000000001' }, 'another number'), true);
      assert.equal(fromGallabox({ to: '910000000001' }), true);
      reset();
      await gallabox.sendToGallabox('910000000001', 'Hi', 'c'); // e.g. "#bot on" typed in Gallabox
      assert.equal(calls.length, 0);
    });
  },
  async 'other customers and other inboxes are not answered in ChatBox'() {
    await asEva('910000000002', async () => {
      reset();
      assert.equal((await teamPost(inTeam())).body.skipped, 'customer message');
    });
    await asEva('all', async () => {
      assert.equal((await teamPost(inTeam({ inbox: { id: 14 } }))).body.skipped, 'customer message');
      assert.equal(handled.length, 0);
    });
  },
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
  async 'team account: only a staff reply counts, and only when signed for that account'() {
    const team = { account: { id: 7 } }, staff = { ...team, message_type: 'outgoing', sender: { type: 'user' } };
    const key = { secret: 'team-secret' };
    assert.equal((await post('/team-fake', event(staff))).status, 401);
    assert.equal((await post('/team-fake', event({ ...staff, account: { id: 10 } }), key)).status, 403);
    for (const e of [event(team), event({ ...staff, sender: null }), event({ ...staff, private: true }), event({ ...staff, additional_attributes: { template_params: {} } })])
      assert.ok((await post('/team-fake', e, key)).body.skipped);
    assert.equal(handled.length, 0);
    await post('/team-fake', event(staff), key);
    assert.equal(handled.length, 1);
    assert.equal(handled[0].chat, undefined);
    assert.equal(handled[0].body.whatsapp.to, '910000000001');
    assert.equal(handled[0].body.channelId, undefined);
  },
  async 'team account: a staff reply in ChatBox keeps Eva silent on Gallabox'() {
    const axios = (await import('axios')).default;
    const sent = [];
    const id = axios.interceptors.request.use(c => {
      if (!c.url.includes('gallabox.com')) return c;
      if (c.url.endsWith('/messages/whatsapp')) sent.push(JSON.stringify(c.data));
      c.adapter = async () => ({ data: [], status: 200, headers: {}, config: c }); return c;
    });
    const ask = phone => post('/gallabox', { event: 'Message.received', whatsapp: { from: phone, type: 'text', text: { body: 'agent' } } });
    await ask('910000000004');
    assert.ok(await until(() => sent.length), 'Eva answers when no one replied');
    sent.length = 0;
    const who = { id: 56, status: 'open', meta: { sender: { name: 'T', phone_number: '+910000000003' } } };
    await post('/team', event({ account: { id: 7 }, conversation: who, message_type: 'outgoing', sender: { type: 'user' }, content: 'Main dekh raha hu' }), { secret: 'team-secret' });
    await wait(300);
    assert.equal((await ask('910000000003')).body.reason, 'bot_paused');
    await wait(500);
    axios.interceptors.request.eject(id);
    assert.equal(sent.length, 0);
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
