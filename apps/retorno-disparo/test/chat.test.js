const test = require('node:test');
const assert = require('node:assert');
const C = require('../app/assets/chat.js');
const msg = (id, at, type, text) => ({ id, type: 'Messaging::ConversationMessage', created_at: at, author: { type, display_name: 'x' }, content: { type: 'text', text } });
const contact = { key: '1188887777', phone: '+5511988887777', name: 'Transp', order: '12345678' };

test('lê todas as páginas, só WhatsApp e só depois do disparo', async () => {
  const get = async (u) => u.includes('after') ? { events: [msg('c', '2026-12-23T12:02:00Z', 'system', 'ok')], meta: { has_more: false } }
    : { events: [msg('a', '2026-12-23T11:00:00Z', 'end-user', 'antigo'), { id: 'n', type: 'Comment', created_at: '2026-12-23T12:01:00Z', content: {} }, msg('b', '2026-12-23T12:01:00Z', 'end-user', 'chego já')],
      meta: { has_more: true }, links: { next: 'https://x.zendesk.com/api/v2/y?after' } };
  const m = await C.readMessages([5], '2026-12-23T12:00:00Z', get);
  assert.deepEqual(m.map((x) => [x.id, x.mine]), [['b', false], ['c', true]]);
  assert.equal(C.windowOpen(m, Date.parse('2026-12-24T12:00:00Z')), true);
  assert.equal(C.windowOpen(m, Date.parse('2026-12-24T12:02:00Z')), false);
  assert.equal(C.windowOpen([m[1]], Date.parse('2026-12-23T12:02:00Z')), false);
});
test('texto sobrevive ao JSON do gatilho', () => {
  for (const s of ['Olá "João"\nrua A\\B | 50% {{x}} <b> & 😀 ção', "d'água / #1"]) {
    const e = C.escapeText(s);
    assert.doesNotMatch(e, /["|{}<>&\n]/); assert.equal(JSON.parse('"' + e + '"'), s);
  }
});
function world({ trigger = true, conflicts = 0, status = 'open' } = {}) {
  const ticket = { id: 1, status, tags: ['a'], updated_at: 'u' }; const writes = [];
  return { ticket, writes, get: async () => ({ ticket: structuredClone(ticket) }), send: async (m, u, b) => {
    if (conflicts-- > 0) throw { status: 409 };
    writes.push(b.ticket); ticket.tags = trigger ? b.ticket.tags.filter((t) => t !== C.TAG) : b.ticket.tags;
  } };
}
const wait = async () => {};
test('envio: grava campo e tag, sem comentário, e repete se houver conflito', async () => {
  const w = world({ conflicts: 2 });
  await C.sendText(1, contact.phone, ' oi | tudo? ', 7, w.get, w.send, wait);
  assert.equal(w.writes.length, 1); assert.equal(w.writes[0].comment, undefined);
  assert.match(w.writes[0].custom_fields[0].value, /^\+5511988887777\|oi \\u007c tudo\?\|2.*Z$/); assert.deepEqual(w.ticket.tags, ['a']);
});
test('envio: desfaz se o gatilho não roda e recusa vazio ou fechado', async () => {
  const w = world({ trigger: false });
  await assert.rejects(C.sendText(1, contact.phone, 'oi', 7, w.get, w.send, wait), /NÃO foi enviada/);
  assert.deepEqual(w.ticket.tags, ['a']); assert.equal(w.writes[1].custom_fields[0].value, '');
  await assert.rejects(C.sendText(1, contact.phone, ' ', 7, w.get, w.send, wait), /Escreva/);
  const f = world({ status: 'closed' });
  await assert.rejects(C.sendText(1, contact.phone, 'oi', 7, f.get, f.send, wait), /fechado/);
});
test('anexar: nota interna só com o que é novo', async () => {
  const messages = [{ at: '2026-12-23T12:01:00Z', mine: false, text: 'um' }, { at: '2026-12-23T12:02:00Z', mine: true, text: 'dois' }];
  let comments = []; const writes = [];
  const get = async (u) => /comments/.test(u) ? { comments } : { ticket: { status: 'open' } };
  const send = async (m, u, b) => { writes.push(b.ticket.comment); comments = [b.ticket.comment, { public: true, body: 'Ref.: conversa 1188887777 até 2030-01-01T00:00:00Z' }]; };
  assert.equal(await C.attach(1, contact, messages, get, send), 2);
  assert.equal(writes[0].public, false); assert.match(writes[0].body, /09:01\] Transp: um\n.*MadeiraMadeira: dois/);
  assert.equal(await C.attach(1, contact, messages, get, send), 0);
  assert.equal(await C.attach(1, contact, messages.concat({ at: '2026-12-23T12:03:00Z', mine: false, text: 'três' }), get, send), 1);
  assert.doesNotMatch(writes[1].body, /dois/);
});

test('nota no ticket da transportadora: uma vez, interna, com a origem', async () => {
  const t = { id: 2, status: 'new', tags: ['a'], updated_at: 'u' }; const writes = [];
  const get = async () => ({ ticket: structuredClone(t) });
  const send = async (m, u, b) => { writes.push(b.ticket); t.tags = b.ticket.tags; };
  assert.equal(await C.noteReturn(2, 1, contact, get, send), true);
  assert.equal(await C.noteReturn(2, 1, contact, get, send), false);
  assert.equal(writes.length, 1); assert.equal(writes[0].comment.public, false);
  assert.match(writes[0].comment.body, /ticket #1, pedido 12345678/); assert.deepEqual(t.tags, ['a', C.RETURN_TAG]);
});

test('enviadas: vêm do histórico, sem as desfeitas, de outro contato ou repetidas', async () => {
  const a = (id, at, value, tags) => ({ id, created_at: at, events: [{ type: 'Change', field_name: 'tags', value: ['a', C.TAG] }, { type: 'Change', field_name: '7', value }, { type: 'Change', field_name: 'tags', value: tags }] });
  const get = async () => ({ audits: [a(1, '2026-12-23T12:01:00Z', '+5511988887777|oi \\u007c tudo|x', ['a']), a(2, '2026-12-23T12:02:00Z', '+5511988887777|falhou', ['a', C.TAG]),
    a(3, '2026-12-23T12:03:00Z', '+5521977776666|outro', ['a']), a(4, '2026-12-23T11:00:00Z', '+5511988887777|antiga', ['a'])], meta: { has_more: false } });
  const sent = await C.readSent(1, Object.assign({ since: '2026-12-23T12:00:00Z' }, contact), 7, get);
  assert.deepEqual(sent.map((m) => m.text), ['oi | tudo']);
  assert.equal(C.mergeSent([{ id: 'z', at: '2026-12-23T12:01:05Z', mine: true, text: 'oi | tudo' }], sent).length, 1);
  assert.equal(C.mergeSent([], sent).length, 1);
});
