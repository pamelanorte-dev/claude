// Regras de negócio (bloqueio por condição) e dados bancários no app do ticket, com ZAFClient simulado.
// Rode com: node test/negocio.e2e.js [screenshot.png]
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
      return Promise.resolve({});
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


// Ticket antigo: campo obrigatório vazio bloqueia; "só bloquear quando vazio" deixa passar valor preenchido fora do formato.
const CEP = '101', PAI = '102', FILHO = '103';
const regras = [
  { id: 'r1', tipo: 'cep', campos: [Number(CEP)], obrigatorio: true },
  { id: 'r2', tipo: 'pedido', campos: [Number(PAI), Number(FILHO)], soVazio: true, obrigatorio: true, mensagem: 'Preencha o pedido.' }
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 340, height: 560 } });
  await page.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await page.addInitScript(mock);
  await page.addInitScript(({ regras, CEP, PAI, FILHO }) => {
    window.__settings = { regras: JSON.stringify(regras), somente_alterados: true, avisar_ao_digitar: true };
    window.__ticket = { form: '111', status: 'open', grupo: 30, id: 9001, via: { channel: 'web' } };
    [CEP, PAI, FILHO].forEach((id) => { window.__visiveis[id] = true; });
    Object.assign(window.__rotulos, { [CEP]: 'CEP - Endereço', [PAI]: 'Pedido Pai', [FILHO]: 'Pedido Filho' });
    Object.assign(window.__campos, { [CEP]: null, [PAI]: null, [FILHO]: 'Zvfggfb' });
  }, { regras, CEP, PAI, FILHO });
  await page.goto('file://' + path.join(assets, 'iframe.html'));
  await page.waitForSelector('.resumo, .vazio');

  const salvar = () => page.evaluate(async () => {
    try { const r = await window.__handlers['ticket.save'][0](); return { ok: r !== false }; }
    catch (e) { return { ok: false, msg: String(e) }; }
  });
  const mudar = (id, v) => page.evaluate(([id, v]) => {
    window.__campos[id] = v;
    (window.__handlers['ticket.custom_field_' + id + '.changed'] || []).forEach((f) => f());
  }, [id, v]);

  // CEP vazio (obrigatório) e Pedido Pai vazio (só vazio) bloqueiam, mesmo sendo ticket antigo.
  let r = await salvar();
  assert.ok(!r.ok, 'vazio deveria bloquear em ticket antigo');
  assert.match(r.msg, /2 pendências|CEP - Endereço/);
  assert.match(r.msg, /Pedido Pai/);
  assert.ok(!/Pedido Filho/.test(r.msg), 'Pedido Filho preenchido não deveria bloquear: ' + r.msg);
  assert.ok(!(await page.textContent('#app')).includes('valor antigo, não bloqueia'));
  // Preenchendo os dois, salva — mesmo com "Zvfggfb" no Pedido Filho e "abc" no Pedido Pai.
  await mudar(CEP, '01310-100');
  await mudar(PAI, 'abc');
  r = await salvar();
  assert.ok(r.ok, 'preenchido deveria salvar: ' + r.msg);
  assert.strictEqual(await page.evaluate((id) => window.__campos[id], PAI), 'abc', 'não deveria alterar o valor');

  await browser.close();
  console.log('OK - campo vazio bloqueia, preenchido passa');
})().catch((e) => { console.error(e); process.exit(1); });
