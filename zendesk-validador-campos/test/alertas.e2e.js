// Alertas antes do envio (com desfecho) e aviso de publicação, no app do ticket simulado.
// Rode com: node test/alertas.e2e.js [screenshot.png]
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const assets = path.join(__dirname, '..', 'assets');

const mock = `
window.__campos = {};
window.__visiveis = {};
window.__handlers = {};
window.__notificacoes = [];
window.__janelas = [];
window.__rotulos = { '56148796469019': 'CEP de entrega' };
window.__ticket = { form: '1', status: 'open', grupo: 30, id: 4321 };
window.__agente = window.__agente || { user: { role: 'agent', custom_role_id: 7 }, grupos: [{ id: 10 }, { id: 20 }] };
window.ZAFClient = { init: function () { return {
  metadata: function () { return Promise.resolve({ settings: window.__settings }); },
  on: function (ev, fn) { (window.__handlers[ev] = window.__handlers[ev] || []).push(fn); },
  invoke: function (acao, a, b) {
    if (acao === 'notify') window.__notificacoes.push(a);
    if (acao === 'instances.create') {
      window.__janelas.push(a);
      return Promise.resolve({ 'instances.create': [{ instanceGuid: 'janela-' + window.__janelas.length }] });
    }
    return Promise.resolve();
  },
  instance: function () { return { invoke: function () { return Promise.resolve(); } }; },
  set: function (k, v) {
    var obj = typeof k === 'string' ? { [k]: v } : k;
    var res = {};
    Object.keys(obj).forEach(function (p) {
      var id = p.match(/custom_field_(\\d+)/)[1];
      if (p.indexOf('.label') >= 0) {
        if (window.__rotuloBloqueado) { res.errors = res.errors || {}; res.errors[p] = { message: 'not settable' }; return; }
        window.__rotulos[id] = obj[p];
      } else window.__campos[id] = obj[p];
    });
    return Promise.resolve(res);
  },
  request: function (o) {
    if (o.url.indexOf('/api/v2/custom_objects/') === 0 && o.type === 'POST') {
      if (window.__logFalha) return Promise.reject({ status: 403, statusText: 'Forbidden' });
      (window.__logs = window.__logs || []).push({ url: o.url, body: JSON.parse(o.data) });
      return Promise.resolve({ custom_object_record: { id: 'rec' + window.__logs.length } });
    }
    if (o.url.indexOf('/api/v2/custom_objects/') === 0 && o.type === 'PATCH') {
      (window.__patches = window.__patches || []).push({ url: o.url, body: JSON.parse(o.data) });
      return Promise.resolve({});
    }
    if (o.url.indexOf('filter[external_ids]=validador_publicacao') > 0) {
      window.__leiturasPub = (window.__leiturasPub || 0) + 1;
      return Promise.resolve({ custom_object_records: window.__publicacao ? [{ id: 'p1', external_id: 'validador_publicacao', custom_object_fields: { ts: window.__publicacao } }] : [] });
    }
    if (o.url === '/api/v2/users/me.json') return Promise.resolve({ user: window.__agente.user });
    var u = o.url.match(/users\\/(\\d+)\\.json$/);
    if (u && window.__usuarios && window.__usuarios[u[1]]) return Promise.resolve({ user: window.__usuarios[u[1]] });
    return Promise.reject({ statusText: 'inesperado' });
  },
  get: function (paths) {
    if (typeof paths === 'string') paths = [paths];
    var res = { errors: {} };
    paths.forEach(function (p) {
      if (p === 'currentUser.groups') res[p] = window.__agente.grupos;
      else if (p === 'ticket.assignee.group') res[p] = window.__ticket.grupo ? { id: window.__ticket.grupo, name: 'Grupo ' + window.__ticket.grupo } : null;
      else if (p === 'ticket.form.id') res[p] = window.__ticket.form;
      else if (p === 'ticket.status') res[p] = window.__ticket.status;
      else if (p === 'ticket.requester') res[p] = window.__solicitante || null;
      else if (p === 'currentUser.id') res[p] = 500;
      else if (p === 'currentUser.name') res[p] = 'Ana Agente';
      else if (p === 'ticket.id') res[p] = window.__ticket.id || null;
      else if (p === 'ticket.via') res[p] = window.__ticket.via || null;
      else {
        var id = p.match(/custom_field_(\\d+)/)[1];
        if (!(id in window.__visiveis)) { res.errors[p] = { message: 'not found' }; return; }
        if (p.indexOf('isVisible') >= 0) res[p] = window.__visiveis[id];
        else if (p.indexOf('.label') >= 0) res[p] = window.__rotulos[id] || null;
        else res[p] = window.__campos[id] === undefined ? null : window.__campos[id];
      }
    });
    return Promise.resolve(res);
  }
}; } };
`;



const regras = [
  { id: 'rsa', tipo: 'bloqueio', nomeRegra: 'Solicitante é agente', registrarAlertas: true,
    condicoes: [{ campo: 'solicitante', op: 'agente' }], mensagem: 'O solicitante não pode ser um agente.' },
  { id: 'rsku', tipo: 'sku_quantidade', campos: [301], registrarAlertas: true },
  { id: 'rped', tipo: 'pedido', campos: [302] } // sem registrarAlertas
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 340, height: 560 } });
  await page.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await page.addInitScript(mock);
  await page.addInitScript((regras) => {
    window.__settings = { regras: JSON.stringify(regras), somente_alterados: true, avisar_ao_digitar: true,
      log: JSON.stringify({ ativo: true, objeto: 'validador_log' }), versao_regras: '1000' };
    window.__publicacao = 2000; // publicado depois da versão carregada
    window.__ticket = { form: '111', status: 'open', grupo: 30, id: 555, via: { channel: 'web' } };
    window.__visiveis = { 301: true, 302: true };
    window.__campos = { 301: '123456-1', 302: '12345678' };
    window.__solicitante = { id: 88, name: 'Carlos Cliente', role: 'end-user' };
    try { localStorage.clear(); } catch (e) {}
  }, regras);
  await page.goto('file://' + path.join(assets, 'iframe.html'));
  await page.waitForSelector('.resumo, .vazio');

  // Aviso de publicação: faixa no app e notificação (uma vez).
  await page.waitForSelector('.faixa-publicacao');
  assert.ok((await page.evaluate(() => window.__notificacoes)).some((n) => /foi atualizado/.test(n)));
  assert.strictEqual(await page.evaluate(() => window.__leiturasPub), 1);

  const salvar = () => page.evaluate(async () => {
    try { const r = await window.__handlers['ticket.save'][0](); return { ok: r !== false }; }
    catch (e) { return { ok: false, msg: String(e) }; }
  });
  const solicitante = (s) => page.evaluate((s) => {
    window.__solicitante = s;
    (window.__handlers['ticket.requester.id.changed'] || []).forEach((f) => f());
    (window.__handlers['ticket.requester.changed'] || []).forEach((f) => f());
  }, s);
  const mudar = (id, v) => page.evaluate(([id, v]) => {
    window.__campos[id] = v;
    (window.__handlers['ticket.custom_field_' + id + '.changed'] || []).forEach((f) => f());
  }, [id, v]);
  const alertas = () => page.evaluate(() => (window.__logs || []).filter((l) => l.body.custom_object_record.custom_object_fields.evento === 'alerta')
    .map((l) => l.body.custom_object_record.custom_object_fields));
  const espera = (ms) => page.waitForTimeout(ms);

  // Agente vira solicitante: aviso na hora + um alerta (dois eventos de mudança contam uma vez).
  await solicitante({ id: 500, name: 'Ana Agente', role: 'agent' });
  await espera(700);
  let a = await alertas();
  assert.strictEqual(a.length, 1);
  assert.strictEqual(a[0].campo_nome, 'Solicitante é agente');
  assert.strictEqual(a[0].ticket_id, '555');
  assert.ok((await page.evaluate(() => window.__notificacoes)).some((n) => /não pode ser um agente/.test(n)));
  // SKU errado com alerta; pedido errado sem alerta (regra sem a opção).
  await mudar(301, '123456');
  await mudar(302, 'abc');
  await espera(1600);
  a = await alertas();
  assert.strictEqual(a.length, 2, JSON.stringify(a));
  assert.strictEqual(a[1].campo_id, '301');
  assert.strictEqual(a[1].formato, '999999');
  // Corrige o solicitante e o pedido, mas não o SKU: envio barrado -> SKU "bloqueado"; solicitante continua pendente.
  await solicitante({ id: 88, name: 'Carlos Cliente', role: 'end-user' });
  await mudar(302, '12345678');
  await espera(1600);
  let r = await salvar();
  assert.ok(!r.ok);
  await espera(100);
  let p = await page.evaluate(() => window.__patches || []);
  assert.strictEqual(p.length, 1);
  assert.match(p[0].url, /records\/rec2$/, 'SKU bloqueado');
  assert.strictEqual(p[0].body.custom_object_record.custom_object_fields.desfecho, 'bloqueado');
  // Corrige o SKU e salva: o solicitante vira "corrigido"; o SKU já tinha desfecho.
  await mudar(301, '123456-22.8');
  await espera(1600);
  r = await salvar();
  assert.ok(r.ok, r.msg);
  await espera(100);
  p = await page.evaluate(() => window.__patches || []);
  assert.strictEqual(p.length, 2);
  assert.strictEqual(p[1].body.custom_object_record.custom_object_fields.desfecho, 'corrigido');
  assert.match(p[1].url, /records\/rec1$/, 'solicitante corrigido');
  assert.strictEqual((await alertas()).length, 2, 'nenhum alerta novo');

  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
  await browser.close();
  console.log('OK - alertas antes do envio e aviso de publicação passaram');
})().catch((e) => { console.error(e); process.exit(1); });
