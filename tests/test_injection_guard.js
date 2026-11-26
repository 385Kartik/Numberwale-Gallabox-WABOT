// Starts a throwaway Express app on a random local port; no database or bot code.
import assert from 'assert';
import express from 'express';
import { sanitizeInput } from '../api/utils/sanitizeInput.js';
import { isBotMessageId } from '../api/utils/analytics.js';

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(sanitizeInput);
app.all('/echo', (req, res) => res.json({ body: req.body, query: req.query }));

const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/echo`;
const send = async (url, options) => (await fetch(url, options)).json();
const json = (payload) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload });

try {
  let r = await send(base, json('{"mobile":{"$ne":null},"list":[{"a":{"$regex":".*"}}],"__proto__":{"admin":true},"name":"$100 offer"}'));
  assert.deepStrictEqual(r.body, { mobile: {}, list: [{ a: {} }], name: '$100 offer' });

  r = await send(`${base}?email[$ne]=x&price[gte]=100&page=2`);
  assert.deepStrictEqual(r.query, { email: {}, price: { gte: '100' }, page: '2' });

  r = await send(base, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'phone[$gt]=&text=hi' });
  assert.deepStrictEqual(r.body, { phone: {}, text: 'hi' });

  // A normal Gallabox payload passes through unchanged
  const payload = { event: 'Message.received', whatsapp: { from: '910000000000', text: { body: 'price $ 500?' } } };
  r = await send(base, json(JSON.stringify(payload)));
  assert.deepStrictEqual(r.body, payload);

  assert.strictEqual(await isBotMessageId('910000000000', { $ne: null }), false);
  console.log('✅ Injection guard tests passed');
} finally {
  server.close();
}
process.exit(0);
