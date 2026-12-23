const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const D = require('../app/assets/dispatch.js');
const L = require('../app/assets/logic.js');
const FID = 999; const F = L.CONFIG.fields;
const now = new Date('2026-12-23T12:00:00Z');
const wait = async () => {};
const tk = (id, o = {}) => ({ id, status: 'open', requester_id: 1, group_id: 7, updated_at: 'T' + id, created_at: '2026-12-22T00:00:00Z', via: { channel: 'whatsapp' }, tags: [], ...o,
  custom_fields: [{ id: FID, value: o.disp }, { id: F.pai, value: o.pai }, { id: F.filho, value: null }, { id: F.linked, value: o.linked }] });
function world(list, { trigger = true, job = 'completed', comments = [], users = { 1: '+5541999990000' } } = {}) {
  const db = Object.fromEntries(list.map((t) => [t.id, t])); const writes = [];
  const get = async (url) => {
    let m;
    if (/show_many/.test(url)) return { tickets: [db[/ids=(\d+)/.exec(url)[1]]].filter(Boolean) };
    if (/comments\.json/.test(url)) return { comments };
    if (/job_statuses/.test(url)) return { job_status: { id: 'j', status: job, message: 'x' } };
    if ((m = /tickets\/(\d+)\.json/.exec(url))) return { ticket: structuredClone(db[m[1]]) };
    if ((m = /users\/(\d+)\.json/.exec(url))) return { user: { id: +m[1], phone: users[m[1]] } };
    if (/requested\.json/.test(url)) return { tickets: [] };
    if (/search/.test(url)) return { results: [], count: 0 };
    throw new Error(url);
  };
  const send = async (method, url, body) => {
    writes.push({ method, url, body });
    if (/merge/.test(url)) return { job_status: { id: 'j', status: 'queued' } };
    const t = db[/tickets\/(\d+)/.exec(url)[1]]; const c = body.ticket;
    if (c.safe_update) assert.equal(c.updated_stamp, t.updated_at);
    (c.custom_fields || []).forEach((f) => { t.custom_fields.find((x) => x.id === f.id).value = f.value; });
    if (c.tags) t.tags = trigger ? c.tags.filter((x) => !/^disparo_1a1_(cliente|transp)/.test(x)) : c.tags;
    return {};
  };
  return { db, get, send, writes };
}
const carrier = { template: 'transp_duvida', phone: '(11) 98888-7777', name: 'Trans "X"|;{{a}}', order: '12345678' };

test('telefones', () => {
  assert.equal(D.normalizePhone('(41) 99999-0000'), '+5541999990000');
  assert.equal(D.normalizePhone('+55 41 9999-0000'), '+554199990000');
  for (const v of ['', '123', '99999-0000', '+1 415 555 01000']) assert.equal(D.normalizePhone(v), '');
  assert.equal(D.phoneKey('+554199990000'), D.phoneKey('41 99999-0000'));
});
test('validação', () => {
  const v = (f) => D.validate({ ...carrier, ...f }, '+5541999990000', L.normalizeOrder);
  assert.equal(v({}).data.name, 'Trans X a');
  assert.match(v({ phone: '41999990000' }).error, /telefone do cliente/);
  assert.match(v({ order: '.' }).error, /pedido/);
  assert.match(v({ name: ' ' }).error, /nome/);
  assert.match(v({ phone: '1' }).error, /telefone/);
  assert.ok(D.validate({ template: 'cliente_retomada', phone: '41999990000' }, '+5541999990000', L.normalizeOrder).data);
});
test('disparo grava dados, tag e nota interna sem perder tags', async () => {
  const w = world([tk(1, { tags: ['a'] })]);
  const d = D.validate(carrier, '', L.normalizeOrder).data;
  const { previous } = await D.request(1, d, FID, w.get, w.send, now);
  const b = w.writes[0].body.ticket;
  assert.deepEqual(b.tags, ['a', 'disparo_1a1_transp_duvida']);
  assert.equal(b.comment.public, false); assert.equal(b.status, undefined);
  assert.equal(await D.confirmSent(1, d.template, previous, FID, w.get, w.send, wait), true);
  assert.equal(D.history(w.db[1], FID)[0].phone, '+5511988887777');
});
test('gatilho ausente: desfaz e avisa', async () => {
  const w = world([tk(1, { tags: ['a'] })], { trigger: false });
  const d = D.validate(carrier, '', L.normalizeOrder).data;
  const { previous } = await D.request(1, d, FID, w.get, w.send, now);
  assert.equal(await D.confirmSent(1, d.template, previous, FID, w.get, w.send, wait), false);
  assert.deepEqual(w.db[1].tags, ['a']); assert.equal(D.history(w.db[1], FID).length, 0);
});
const disp = '+5511988887777|Transp|12345678|transp_duvida|2026-12-23T12:00:00Z;+5541999990000|Ana||cliente_retomada|2026-12-23T11:00:00Z';
const ret = (o = {}) => tk(2, { tags: ['whatsapp_ativo_cx'], linked: 'child_of:1', ...o });
test('retorno: distingue cliente, transportadora e desconhecido', async () => {
  const go = async (phone) => L.findRelated(2, world([tk(1, { disp, requester_id: 3 }), ret()], { users: { 1: phone } }).get, {}, FID);
  const c = await go('+554199990000');
  assert.equal(c.match, 'origem'); assert.equal(c.tickets[0].isOrigin, true); assert.equal(L.shouldNote(c), true);
  assert.match(L.noteText(c), /Resposta a disparo ativo, com 1 outro ticket.*\n#1 - Aberto - origem do disparo/);
  const t = await go('+5511988887777');
  assert.equal(t.kind, 'transportadora'); assert.equal(L.shouldNote(t), false);
  assert.equal((await go('+5521977776666')).kind, 'desconhecido');
});
test('merge: origem entra no retorno, interno, levando o pedido', async () => {
  const w = world([tk(1, { pai: '12345678' }), ret()]);
  assert.equal(await D.merge(1, 2, [F.pai, F.filho], w.get, w.send, wait), true);
  assert.deepEqual(w.writes[0].body.ticket.custom_fields, [{ id: F.pai, value: '12345678' }]);
  const m = w.writes[1];
  assert.match(m.url, /tickets\/2\/merge/); assert.deepEqual(m.body.ids, [1]);
  assert.equal(m.body.target_comment_is_public, false); assert.equal(m.body.source_comment_is_public, false);
});
test('merge recusado: origem resolvida ou job com falha', async () => {
  const w = world([tk(1, { status: 'solved' }), ret()]);
  await assert.rejects(D.merge(1, 2, [], w.get, w.send, wait), /resolvido/); assert.equal(w.writes.length, 0);
  const f = world([tk(1), ret()], { job: 'failed' });
  await assert.rejects(D.merge(1, 2, [], f.get, f.send, wait), /recusou/);
});
test('copia só mensagens novas, como nota interna', async () => {
  const msgs = [{ author: 'A', text: 'um' }, { author: 'B', text: 'dois' }, { author: 'A', text: 'três' }];
  const comments = [{ public: true, body: 'Ref.: #2 até a mensagem 3' }, { public: false, body: 'Ref.: #2 até a mensagem 2' }];
  const w = world([tk(1), ret()], { comments });
  assert.equal(await D.copyReplies(1, 2, msgs, w.get, w.send), 1);
  const c = w.writes[0].body.ticket.comment;
  assert.equal(c.public, false); assert.match(c.body, /A: três\n\nRef\.: #2 até a mensagem 3/); assert.doesNotMatch(c.body, /dois/);
  assert.equal(await D.copyReplies(1, 2, msgs.slice(0, 2), w.get, w.send), 0);
});
test('texto da prévia é igual ao registrado pelos gatilhos', () => {
  for (const k of Object.keys(D.TEMPLATES)) {
    const t = JSON.parse(fs.readFileSync(__dirname + '/../gatilhos/' + k + '.json')).trigger;
    const body = JSON.parse(t.actions[1].value[1].replace(/^\{%.*%\}/, ''));
    assert.equal(body.custom_object_record.custom_object_fields.template_text, D.TEMPLATES[k].text({ name: '{{d[1]}}', order: '{{d[2]}}' }));
    assert.equal(t.conditions.all[1].value, D.TAG + k); assert.equal(t.active, false);
  }
});

function phoneWorld(tickets, users) {
  return async (url) => {
    const q = new URL('http://x' + url).searchParams.get('query'); let m;
    if (/show_many/.test(url)) return { tickets: tickets.filter((t) => t.id === +/ids=(\d+)/.exec(url)[1]) };
    if ((m = /tickets\/(\d+)\.json/.exec(url))) return { ticket: tickets.find((t) => t.id === +m[1]) };
    if ((m = /users\/(\d+)\.json/.exec(url))) return { user: users.find((u) => u.id === +m[1]) };
    if (/requested/.test(url)) return { tickets: [] };
    if ((m = /custom_field_(\d+):"(.+)"/.exec(q))) {
      const r = tickets.filter((t) => t.custom_fields.some((c) => c.id === +m[1] && String(c.value || '').includes(m[2])));
      return { results: r, count: r.length };
    }
    if ((m = /phone:"(.+)"/.exec(q))) return { results: users.filter((u) => u.phone === m[1]) };
    if ((m = /requester:(\d+)/.exec(q))) return { results: tickets.filter((t) => t.requester_id === +m[1] && t.via.channel === 'whatsapp') };
    throw new Error(url);
  };
}
test('sem child_of nem tag, liga pelo telefone ao disparo mais recente', async () => {
  const d = (at, k = 'cliente_retomada') => '+5541999990000|Ana|12345678|' + k + '|' + at;
  const users = [{ id: 1, phone: '+554199990000' }, { id: 9, phone: '+5511900000000' }];
  const reply = tk(5, { created_at: '2026-12-23T12:05:00Z' });
  const old = tk(1, { via: { channel: 'web' }, requester_id: 9, disp: d('2026-12-23T10:00:00Z') });
  const recent = tk(2, { via: { channel: 'web' }, requester_id: 9, disp: d('2026-12-23T12:00:00Z') });
  const later = tk(3, { via: { channel: 'web' }, requester_id: 9, disp: d('2026-12-23T12:06:00Z') });
  const get = phoneWorld([reply, old, recent, later], users);
  const r = await L.findRelated(5, get, {}, FID);
  assert.equal(r.tickets.find((t) => t.isOrigin).id, 2); assert.equal(r.ambiguous, true);
  assert.deepEqual((await D.listReturns(recent, FID, F.linked, get)).map((t) => t.id), [5]);
  assert.deepEqual(await D.listReturns(old, FID, F.linked, get), []);
  assert.deepEqual(await D.listReturns(later, FID, F.linked, get), []);
  const expired = phoneWorld([reply, tk(1, { requester_id: 9, disp: d('2026-12-10T10:00:00Z') })], users);
  assert.equal((await L.findRelated(5, expired, {}, FID)).state, 'not_return');
});
