// Teste do app inteiro num navegador, com um ZAFClient simulado.
// Rode com: node test/sidebar.e2e.js [caminho-do-screenshot.png]
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const assets = path.join(__dirname, '..', 'assets');
const fs = require('fs');
const regrasPadrao = fs.readFileSync(path.join(__dirname, '..', 'regras-exemplo.json'), 'utf8');

// ZAFClient falso: guarda campos em memória e expõe os handlers registrados.
const mock = `
window.__campos = {};
window.__visiveis = {};
window.__handlers = {};
window.__notificacoes = [];
window.__ticket = { form: '1', status: 'open', grupo: 30 };
window.__agente = window.__agente || { user: { role: 'agent', custom_role_id: 7 }, grupos: [{ id: 10 }, { id: 20 }] };
window.ZAFClient = { init: function () { return {
  metadata: function () { return Promise.resolve({ settings: window.__settings }); },
  on: function (ev, fn) { (window.__handlers[ev] = window.__handlers[ev] || []).push(fn); },
  invoke: function (acao, a, b) { if (acao === 'notify') window.__notificacoes.push(a); return Promise.resolve(); },
  set: function (k, v) {
    var obj = typeof k === 'string' ? { [k]: v } : k;
    Object.keys(obj).forEach(function (p) { window.__campos[p.split('custom_field_')[1]] = obj[p]; });
    return Promise.resolve({});
  },
  request: function (o) {
    if (o.url === '/api/v2/users/me.json') return Promise.resolve({ user: window.__agente.user });
    return Promise.reject({ statusText: 'inesperado' });
  },
  get: function (paths) {
    if (typeof paths === 'string') paths = [paths];
    var res = { errors: {} };
    paths.forEach(function (p) {
      if (p === 'currentUser.groups') res[p] = window.__agente.grupos;
      else if (p === 'ticket.assignee.group') res[p] = window.__ticket.grupo ? { id: window.__ticket.grupo } : null;
      else if (p === 'ticket.form.id') res[p] = window.__ticket.form;
      else if (p === 'ticket.status') res[p] = window.__ticket.status;
      else {
        var id = p.match(/custom_field_(\\d+)/)[1];
        if (!(id in window.__visiveis)) { res.errors[p] = { message: 'not found' }; return; }
        if (p.indexOf('isVisible') >= 0) res[p] = window.__visiveis[id];
        else res[p] = window.__campos[id] === undefined ? null : window.__campos[id];
      }
    });
    return Promise.resolve(res);
  }
}; } };
`;

const CEP = '56148796469019';
const VALOR = '54008927644443';
const PEDIDO = '33669974881435';
const SKU = '33670027501339';
const PAI = '33462945946907';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 340, height: 520 }, deviceScaleFactor: 2 });
  await page.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await page.addInitScript(mock);
  await page.addInitScript((regras) => {
    window.__settings = { regras, somente_alterados: true, avisar_ao_digitar: true };
  }, regrasPadrao);
  await page.addInitScript(({ CEP, VALOR, PEDIDO, SKU, PAI }) => {
    // Ticket aberto com um valor antigo inválido vindo de integração (Pedido Pai).
    Object.assign(window.__visiveis, { [CEP]: true, [VALOR]: true, [PEDIDO]: true, [SKU]: true, [PAI]: true });
    Object.assign(window.__campos, { [PAI]: 'meli_1234567890123456' });
  }, { CEP, VALOR, PEDIDO, SKU, PAI });

  await page.goto('file://' + path.join(assets, 'iframe.html'));
  await page.waitForSelector('.resumo');

  const salvar = () => page.evaluate(async () => {
    try { const r = await window.__handlers['ticket.save'][0](); return { ok: r !== false }; }
    catch (e) { return { ok: false, msg: String(e) }; }
  });
  const mudar = (id, v) => page.evaluate(([id, v]) => {
    window.__campos[id] = v;
    (window.__handlers['ticket.custom_field_' + id + '.changed'] || []).forEach((f) => f());
  }, [id, v]);

  // 1) Valor antigo inválido não bloqueia.
  let r = await salvar();
  assert.ok(r.ok, 'valor antigo de integração não deveria bloquear');
  assert.match(await page.textContent('#app'), /valor antigo/);
  assert.strictEqual(await page.evaluate((id) => window.__campos[id], PAI), 'meli_1234567890123456',
    'valor antigo não pode ser alterado nem apagado');

  // 2) Agente digita valores errados -> bloqueia com mensagem.
  await mudar(CEP, '8OO1O-000');
  await mudar(VALOR, 'cem reais');
  await mudar(PEDIDO, 'X1234');
  await mudar(SKU, '123456 - 2 un');
  await page.waitForTimeout(1500);
  const notificacoes = await page.evaluate(() => window.__notificacoes.length);
  assert.ok(notificacoes >= 4, 'deveria avisar ao digitar');
  r = await salvar();
  assert.ok(!r.ok, 'deveria bloquear');
  for (const t of ['CEP', 'Valor Item', 'Pedido Filho', 'SKU']) assert.ok(r.msg.includes(t), 'mensagem deveria citar ' + t);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2], fullPage: true });

  // 3) Agente corrige -> salva e normaliza.
  await mudar(CEP, '80010-000');
  await mudar(VALOR, 'R$ 1.299,9');
  await mudar(PEDIDO, 'r12345678');
  await mudar(SKU, '123456-2, 987654321-1');
  await page.waitForTimeout(1500);
  r = await salvar();
  assert.ok(r.ok, 'deveria salvar: ' + r.msg);
  const campos = await page.evaluate(() => window.__campos);
  assert.strictEqual(campos[CEP], '80010000');
  assert.strictEqual(campos[VALOR], '1299.90');
  assert.strictEqual(campos[PEDIDO], 'R12345678');
  assert.strictEqual(campos[SKU], '123456-2,987654321-1');
  assert.strictEqual(campos[PAI], 'meli_1234567890123456');

  // 4) Campo escondido (ex.: pelo app de campos condicionais) não é validado.
  await page.evaluate((id) => { window.__visiveis[id] = false; window.__campos[id] = 'abc'; }, CEP);
  r = await salvar();
  assert.ok(r.ok, 'campo escondido não deveria bloquear');

  // 6) Grupos e funções: CEP inválido só bloqueia para quem a regra vale.
  async function salvarCom(regra, agente) {
    const pg = await browser.newPage();
    await pg.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
    await pg.addInitScript((a) => { window.__agente = a; }, agente);
    await pg.addInitScript(mock);
    await pg.addInitScript(({ regras, CEP }) => {
      window.__settings = { regras };
      window.__visiveis[CEP] = true;
    }, { regras: JSON.stringify([Object.assign({ campos: [Number(CEP)], tipo: 'cep' }, regra)]), CEP });
    await pg.goto('file://' + path.join(assets, 'iframe.html'));
    await pg.waitForFunction(() => !/Carregando/.test(document.getElementById('app').textContent));
    const r = await pg.evaluate(async (id) => {
      window.__campos[id] = '-';
      try { await window.__handlers['ticket.save'][0](); return 'salvou'; } catch (e) { return 'bloqueou'; }
    }, CEP);
    await pg.close();
    return r;
  }
  const n1 = { user: { role: 'agent', custom_role_id: 7 }, grupos: [{ id: 20 }] };
  const supervisor = { user: { role: 'agent' }, grupos: [{ id: 10 }] };
  assert.strictEqual(await salvarCom({}, n1), 'bloqueou', 'sem condição bloqueia todo mundo');
  assert.strictEqual(await salvarCom({ grupos: [10], gruposModo: 'exceto' }, supervisor), 'salvou', 'grupo liberado');
  assert.strictEqual(await salvarCom({ grupos: [10], gruposModo: 'exceto' }, n1), 'bloqueou');
  assert.strictEqual(await salvarCom({ grupos: [20] }, supervisor), 'salvou', 'regra só para outro grupo');
  assert.strictEqual(await salvarCom({ funcoes: ['cr:7'], funcoesModo: 'exceto' }, n1), 'salvou', 'função liberada');
  assert.strictEqual(await salvarCom({ funcoes: ['admin'] }, n1), 'salvou', 'regra só para admins');
  assert.strictEqual(await salvarCom({ grupos: [30], grupoBase: 'ticket' }, n1), 'bloqueou', 'grupo do ticket');
  assert.strictEqual(await salvarCom({ grupos: [30], grupoBase: 'ticket', gruposModo: 'exceto' }, n1), 'salvou');

  // 5) Configuração quebrada não trava o agente.
  const p2 = await browser.newPage();
  await p2.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await p2.addInitScript(mock);
  await p2.addInitScript(() => { window.__settings = { regras: '[{ quebrado' }; });
  await p2.goto('file://' + path.join(assets, 'iframe.html'));
  await p2.waitForSelector('.config');
  const r2 = await p2.evaluate(() => window.__handlers['ticket.save'][0]());
  assert.strictEqual(r2, true);

  await browser.close();
  console.log('OK - todos os cenários passaram');
})().catch((e) => { console.error(e); process.exit(1); });
