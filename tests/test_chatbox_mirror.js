// Checks that replies sent from Gallabox reach ChatBox once, in order, and never disturb Eva.
import assert from 'assert';
import express from 'express';

const got = [];
let failNext = 0;
const stub = express();
stub.use(express.json());
stub.post('*', (req, res) => {
  if (failNext > 0) { failNext--; return res.status(500).end(); }
  got.push({ path: req.path, echo: req.body.entry[0].changes[0] });
  res.end();
});
const server = await new Promise(r => { const s = stub.listen(0, '127.0.0.1', () => r(s)); });
Object.assign(process.env, { CHATBOX_URL: `http://127.0.0.1:${server.address().port}`, GALLABOX_CHANNEL_ID: 'c' });
delete process.env.CHATBOX_MIRROR_NUMBER;
const { mirrorToChatBox, chatboxMirror, toEcho } = await import('../api/utils/chatbox-mirror.js');

let n = 0;
const reply = (whatsapp, over = {}) => ({ channelId: 'c', senderType: 'User', contact: { name: 'Test', bsuId: 'IN.1234567890' }, ...over, whatsapp: { id: `wamid.T${++n}`, to: '910000000001', time: '2026-12-26T10:00:00.000Z', status: 'queued', ...whatsapp } });
const text = (body, over) => reply({ type: 'text', text: { body } }, over);
const shown = async (body) => { got.length = 0; await mirrorToChatBox(body); return got[0]?.echo.value.message_echoes[0].text.body; };

await mirrorToChatBox(text('off'));
assert.equal(got.length, 0, 'nothing is sent until the number is set');
process.env.CHATBOX_MIRROR_NUMBER = '+91 92222 22007';

assert.equal(await shown(text('Hello *ji*')), 'Hello **ji**');
assert.equal(got[0].path, '/webhooks/whatsapp/+919222222007');
assert.equal(got[0].echo.field, 'smb_message_echoes');
const e = got[0].echo.value.message_echoes[0];
assert.deepEqual([e.from, e.to, e.to_user_id, e.type, e.timestamp], ['919222222007', '910000000001', 'IN.1234567890', 'text', '1798279200']);
const echoOf = async (body) => { got.length = 0; await mirrorToChatBox(body); return got[0]?.echo.value.message_echoes[0]; };
const png = 'https://files.gallabox.com/a.png';
let m = await echoOf(reply({ type: 'image', image: { caption: 'New *list*', path: png, filename: 'a.png' } }));
assert.deepEqual([m.type, m.image], ['image', { link: png, filename: 'a.png', caption: 'New **list**' }]);
m = await echoOf(reply({ type: 'document', document: { filename: 'bill.pdf', path: 'https://files.gallabox.com/b.pdf' } }));
assert.deepEqual([m.type, m.document], ['document', { link: 'https://files.gallabox.com/b.pdf', filename: 'bill.pdf' }]);

const template = (header, over) => reply({ type: 'template', template: { header, body: 'Offer', footer: 'Team', buttons: [{ text: 'Buy' }] } }, over);
assert.equal(await shown(template()), 'Offer\n\nTeam\n\n[Buy]');
assert.equal(await shown(template({ type: 'text', text: 'Hello' })), 'Hello\n\nOffer\n\nTeam\n\n[Buy]');
assert.equal((await echoOf(template())).automatic, undefined, 'a template sent by a person is a normal reply');
m = await echoOf(template({ type: 'image', image: { path: png } }, { senderType: 'System' }));
assert.deepEqual([m.type, m.image.link, m.image.caption, m.automatic], ['image', png, 'Offer\n\nTeam\n\n[Buy]', true]);

assert.equal(await shown(reply({ type: 'interactive', interactive: { type: 'button', body: { text: 'Pick' }, action: { buttons: [{ reply: { title: 'Yes' } }, { reply: { title: 'No' } }] } } })), 'Pick\n\n[Yes] [No]');
assert.equal(await shown(reply({ type: 'interactive', interactive: { type: 'list', body: { text: 'Pick' }, action: { button: 'Open', sections: [{ rows: [{ title: 'A' }] }] } } })), 'Pick\n\n[A]');
m = await echoOf(reply({ type: 'reaction', reaction: { emoji: '👍', message_id: 'wamid.OLD' } }));
assert.deepEqual([m.type, m.text.body, m.context.id], ['text', '👍', 'wamid.OLD']);
assert.equal(await shown(reply({ type: 'sticker', sticker: {} })), '[sticker]', 'an unknown kind is still visible');
assert.equal((await echoOf(reply({ type: 'text', text: { body: 'x' }, status: 'failed', errs: [{ code: 1, title: 'Not on WhatsApp' }] }))).failed, 'Not on WhatsApp');
assert.equal((await echoOf(reply({ type: 'text', text: { body: 'x' }, status: 'failed' }))).failed, 'Not delivered (Gallabox)');

const skipped = {
  'customer message': { channelId: 'c', whatsapp: { id: 'wamid.X', from: '910000000001', type: 'text', text: { body: 'hi' } } },
  'removed reaction': reply({ type: 'reaction', reaction: { emoji: '' } }),
  'other number': text('x', { channelId: 'other' }),
  'no WhatsApp id': reply({ id: undefined, type: 'text', text: { body: 'x' } }),
};
for (const [name, body] of Object.entries(skipped)) assert.equal(await echoOf(body), undefined, name);
for (const odd of [undefined, null, {}, 'text', { whatsapp: null }, { whatsapp: { to: '1', id: 'wamid.1' } }]) assert.equal(toEcho(odd, '91'), null);

got.length = 0; failNext = 1; // the first try fails, order must stay
await Promise.all(['1', '2', '3'].map(t => mirrorToChatBox(text(t))));
assert.deepEqual(got.map(g => g.echo.value.message_echoes[0].text.body), ['1', '2', '3']);

let passed = 0;
const log = console.error; const errors = [];
console.error = m => errors.push(m);
process.env.CHATBOX_URL = 'http://127.0.0.1:1'; // ChatBox is down
chatboxMirror({ body: text('x') }, {}, () => passed++);
chatboxMirror({ body: undefined }, {}, () => passed++);
assert.equal(passed, 2, 'Eva continues at once even when ChatBox is down');
await new Promise(r => setTimeout(r, 3600));
console.error = log;
assert.equal(errors.length, 1);
server.close();
console.log('✅ Gallabox replies in ChatBox: all checks passed');
