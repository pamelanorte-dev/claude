const test = require('node:test');
const assert = require('node:assert');
const L = require('../app/assets/logic.js');
const F = L.CONFIG.fields;
const mk = (id, o = {}) => ({
  id, status: o.status || 'open', requester_id: o.req || 1, created_at: o.at || '2026-12-10T00:00:00Z',
  via: { channel: o.via || 'whatsapp' }, tags: o.tags || [],
  custom_fields: [{ id: F.pai, value: o.pai }, { id: F.filho, value: o.filho }, { id: F.linked, value: o.linked }]
});
function fake(all, users = [{ id: 1, phone: '+5541999990000' }]) {
  const calls = [];
  const get = async (url) => {
    calls.push(url);
    const u = new URL('http://x' + url); const p = u.pathname; let m;
    if (p.endsWith('/search.json')) {
      const q = u.searchParams.get('query');
      if (q.startsWith('type:user')) return { results: users };
      m = /custom_field_(\d+):"(.+)"/.exec(q);
      const results = all.filter((t) => t.custom_fields.some((c) => c.id === +m[1] && String(c.value).includes(m[2])));
      return { results, count: results.length };
    }
    if (p.endsWith('show_many.json')) return { tickets: all.filter((t) => t.id === +u.searchParams.get('ids')) };
    if ((m = /tickets\/(\d+)\.json/.exec(p))) return { ticket: all.find((t) => t.id === +m[1]) };
    if ((m = /users\/(\d+)\/tickets/.exec(p))) return { tickets: all.filter((t) => t.requester_id === +m[1]) };
    if ((m = /users\/(\d+)\.json/.exec(p))) return { user: users.find((x) => x.id === +m[1]) };
    throw new Error(url);
  };
  return { get, calls };
}
const cx = ['whatsapp_ativo_cx'];

test('ignora pedido inválido', () => {
  for (const v of ['.', '0', '99', '', null, '12345678" status:open']) assert.equal(L.normalizeOrder(v), '');
  assert.equal(L.normalizeOrder(' #z12345678 '), 'Z12345678');
});
test('ticket fora do disparo ativo não busca nada', async () => {
  const f = fake([mk(1, { pai: '12345678' })]);
  assert.equal((await L.findRelated(1, f.get)).state, 'not_return');
  assert.equal(f.calls.length, 1);
});
test('acha pelo pedido, tira disparo e conversa paralela, em andamento primeiro', async () => {
  const pai = '12345678';
  const f = fake([mk(1, { pai, tags: cx, linked: 'child_of:2' }), mk(2, { pai, via: 'api' }),
    mk(3, { pai, via: 'side_conversation' }), mk(4, { pai, via: 'web', tags: ['disparo_ativo_x'] }),
    mk(5, { pai, status: 'closed', at: '2026-12-12T00:00:00Z' }), mk(6, { pai, req: 9 }),
    mk(7, { pai, status: 'solved', tags: [...cx, 'disparo_ativo_x'] }), mk(8, { pai: '123456789' })]);
  const r = await L.findRelated(1, f.get);
  assert.deepEqual(r.tickets.map((t) => t.id), [6, 7, 5]);
  assert.equal(r.active, 1); assert.equal(r.match, 'pedido'); assert.equal(r.tickets[0].otherRequester, true);
});
test('sem pedido usa o do ticket de disparo', async () => {
  const f = fake([mk(1, { pai: '.', tags: cx, linked: 'child_of:2' }), mk(2, { filho: '12345678', via: 'api' }), mk(3, { filho: '12345678', req: 5 })]);
  const r = await L.findRelated(1, f.get);
  assert.equal(r.orderSource, 'disparo'); assert.deepEqual(r.tickets.map((t) => t.id), [3]);
});
test('sem pedido cai no telefone, só telefone igual e 90 dias', async () => {
  const f = fake([mk(1, { tags: cx }), mk(2, { req: 2 }), mk(3, { req: 3 }), mk(4, { at: '2026-01-01T00:00:00Z' })],
    [{ id: 1, phone: '+5541999990000' }, { id: 2, phone: '5541999990000' }, { id: 3, phone: '+554199999000' }]);
  const r = await L.findRelated(1, f.get);
  assert.equal(r.match, 'telefone'); assert.deepEqual(r.tickets.map((t) => t.id), [2]);
});
test('usa pedido digitado e ainda não salvo', async () => {
  const f = fake([mk(1, { tags: cx }), mk(2, { pai: '12345678', req: 2 })]);
  assert.equal((await L.findRelated(1, f.get, { pai: '12345678' })).tickets[0].id, 2);
});
test('falha da API aparece como erro', async () => {
  await assert.rejects(L.findRelated(1, async () => { throw new Error('429'); }));
});

test('nota só com pedido, ticket em andamento e sem tag', async () => {
  const pai = '12345678';
  const go = async (o, other = { pai, req: 2 }) => {
    const r = await L.findRelated(1, fake([mk(1, { pai, tags: cx, ...o }), mk(2, other)]).get);
    return L.shouldNote(r);
  };
  assert.equal(await go({}), true);
  assert.equal(await go({ tags: [...cx, 'cliente_voltou'] }), false);
  assert.equal(await go({ status: 'solved' }), false);
  assert.equal(await go({ pai: '' }, { req: 1 }), false);
});
test('nota é interna, vem depois da tag, e a tag sai se a nota falhar', async () => {
  const r = await L.findRelated(1, fake([mk(1, { pai: '12345678', tags: cx }), mk(2, { pai: '12345678', req: 2 })]).get);
  let calls = [];
  await L.registerNote(r, async (...a) => { calls.push(a); });
  assert.deepEqual(calls.map((c) => c[0] + c[1]), ['PUT/api/v2/tickets/1/tags.json', 'PUT/api/v2/tickets/1.json']);
  assert.deepEqual(Object.keys(calls[1][2].ticket), ['comment']);
  assert.equal(calls[1][2].ticket.comment.public, false);
  assert.match(calls[1][2].ticket.comment.body, /Pedido 12345678 tem 1 outro ticket, 1 em andamento:\n#2 - Aberto/);
  calls = [];
  await assert.rejects(L.registerNote(r, async (...a) => { calls.push(a); if (calls.length === 2) throw new Error('403'); }));
  assert.equal(calls[2][0], 'DELETE');
});

test('cada ambiente usa os próprios campos e outro Zendesk é recusado', () => {
  const [p, s] = Object.values(L.ENVIRONMENTS);
  for (const k of ['pai', 'filho', 'linked', 'dispatch', 'message']) assert.notEqual(p[k], s[k]);
  assert.equal(L.useEnvironment('madeiramadeiracxhelp1751630935'), s);
  assert.throws(() => L.useEnvironment('outro'));
  assert.equal(L.useEnvironment('madeiramadeiracxhelp'), p);
});
