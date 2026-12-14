// Acompanhar entrega (CXT-4627): condições em regra de preenchimento, Link e Data, no app do ticket simulado.
// Rode com: node test/entrega.e2e.js [screenshot.png]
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


// CXT-4627 Acompanhar entrega: regras de preenchimento com condições (Motivo + Submotivo) e status Em espera.
const MOTIVO = '201', SUB = '202', PRODUTO = '203', LINK = '204', PRAZO = '205';
const V_MOTIVO = 'ticket_field_categoria_entrega_informacoes_sobre_o_andamento_da_entrega';
const V_SUB = 'ticket_field_informacao_sobre_andamento_entrega_meu_link_de_rastreio_está_desatualizado';
const conds = [
  { campo: Number(MOTIVO), op: 'igual', valores: [V_MOTIVO] },
  { campo: Number(SUB), op: 'igual', valores: [V_SUB] }
];
const base = { formularios: [111], status: ['hold'], condicoes: conds, validarAntigos: true };
const regras = [
  Object.assign({ id: 'p', tipo: 'texto', campos: [Number(PRODUTO)], soVazio: true, obrigatorio: true,
    mensagem: 'Preencha o Nome do produto: ele vai no e-mail enviado ao cliente.' }, base),
  Object.assign({ id: 'l', tipo: 'url', campos: [Number(LINK)], obrigatorio: true, formatar: false,
    mensagem: 'Informe um link de rastreio válido, começando com https://.' }, base),
  Object.assign({ id: 'd', tipo: 'data', campos: [Number(PRAZO)], obrigatorio: true, periodo: 'futura', formatar: false,
    mensagem: 'A nova data de entrega precisa ser futura.' }, base)
];
const iso = (dias) => { const d = new Date(); d.setDate(d.getDate() + dias); return d.toISOString().slice(0, 10); };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 340, height: 560 } });
  await page.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await page.addInitScript(mock);
  await page.addInitScript(({ regras, ids, V_MOTIVO, V_SUB, ontem }) => {
    window.__settings = { regras: JSON.stringify(regras), somente_alterados: true, avisar_ao_digitar: true };
    window.__ticket = { form: '111', status: 'hold', grupo: 30, id: 9001, via: { channel: 'web' } };
    ids.forEach((id) => { window.__visiveis[id] = true; });
    Object.assign(window.__rotulos, { [ids[2]]: 'Nome do produto', [ids[3]]: 'Link de Rastreamento', [ids[4]]: 'Novo prazo de entrega' });
    Object.assign(window.__campos, { [ids[0]]: V_MOTIVO, [ids[1]]: V_SUB, [ids[2]]: null, [ids[3]]: 'rastreio quebrado', [ids[4]]: ontem });
  }, { regras, ids: [MOTIVO, SUB, PRODUTO, LINK, PRAZO], V_MOTIVO, V_SUB, ontem: iso(-1) });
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
  const status = (s) => page.evaluate((s) => { window.__ticket.status = s; (window.__handlers['ticket.status.changed'] || []).forEach((f) => f()); }, s);

  // Ticket antigo, Em espera, situação certa: os três bloqueiam (valor antigo também, por causa de validarAntigos).
  let r = await salvar();
  assert.ok(!r.ok);
  assert.match(r.msg, /Nome do produto/);
  assert.match(r.msg, /Link de Rastreamento/);
  assert.match(r.msg, /Novo prazo de entrega/);
  const texto = await page.textContent('#app');
  assert.match(texto, /ele vai no e-mail enviado ao cliente/);
  assert.match(texto, /link de rastreio válido/);
  assert.match(texto, /data de entrega precisa ser futura/);

  // Outro status: não valida.
  await status('open');
  r = await salvar();
  assert.ok(r.ok, 'Aberto não deveria validar: ' + r.msg);
  await status('hold');

  // Outro submotivo: não valida.
  await mudar(SUB, 'outro_submotivo');
  r = await salvar();
  assert.ok(r.ok, 'outro submotivo não deveria validar: ' + r.msg);
  await mudar(SUB, V_SUB);

  // Hoje ainda bloqueia; link sem domínio bloqueia.
  await mudar(PRODUTO, 'Sofá 3 lugares');
  await mudar(LINK, 'https://rastreio');
  await mudar(PRAZO, iso(0));
  r = await salvar();
  assert.ok(!r.ok);
  assert.ok(!/Nome do produto/.test(r.msg));
  assert.match(r.msg, /Link de Rastreamento/);
  assert.match(r.msg, /Novo prazo de entrega/);

  // Tudo certo: salva.
  await mudar(LINK, 'https://rastreio.transportadora.com.br/ABC123');
  await mudar(PRAZO, iso(3));
  r = await salvar();
  assert.ok(r.ok, 'deveria salvar: ' + r.msg);
  assert.strictEqual(await page.evaluate((id) => window.__campos[id], PRAZO), iso(3));

  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
  await browser.close();
  console.log('OK - acompanhar entrega (condições, link e data) passou');
})().catch((e) => { console.error(e); process.exit(1); });
