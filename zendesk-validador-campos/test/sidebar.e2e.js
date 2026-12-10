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
  // Campo com erro ganha ⚠ no nome; o nome lido continua limpo.
  assert.strictEqual(await page.evaluate((id) => window.__rotulos[id], CEP), '⚠ CEP de entrega');
  const notificacoes = await page.evaluate(() => window.__notificacoes.length);
  assert.ok(notificacoes >= 4, 'deveria avisar ao digitar');
  r = await salvar();
  assert.ok(!r.ok, 'deveria bloquear');
  for (const t of ['CEP de entrega', 'Valor Item', 'Pedido Filho', 'SKU']) assert.ok(r.msg.includes(t), 'mensagem deveria citar ' + t);
  assert.match(r.msg, /^Ticket não salvo\. 4 campos fora do padrão: .*Veja os detalhes na janela aberta\.$/);
  // Janela com um campo por linha, usando o nome do campo como aparece no formulário.
  const janela = await page.evaluate(() => window.__janelas[window.__janelas.length - 1]);
  assert.strictEqual(janela.location, 'modal');
  const itens = JSON.parse(decodeURIComponent(janela.url.split('#')[1]));
  assert.deepStrictEqual(itens.map((i) => i.nome), ['CEP de entrega', 'Valor Item (R$)', 'Pedido Filho', 'SKU - Item e Quantidade']);
  assert.strictEqual(itens[0].valor, '8OO1O-000');
  if (process.argv[2]) await page.screenshot({ path: process.argv[2], fullPage: true });

  // A própria janela renderiza os itens.
  const modal = await browser.newPage({ viewport: { width: 480, height: parseInt(janela.size.height, 10) }, deviceScaleFactor: 2 });
  await modal.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await modal.goto('file://' + path.join(assets, janela.url.replace(/^assets\//, '')));
  assert.strictEqual(await modal.locator('li').count(), 4);
  assert.match(await modal.textContent('h1'), /4 campos precisam de correção/);
  assert.match(await modal.textContent('li:first-child'), /CEP de entrega.*CEP deve conter apenas números.*Valor digitado: 8OO1O-000/);
  // Letras destacadas onde não podem estar (O no lugar de zero; X no pedido).
  assert.deepStrictEqual(await modal.$$eval('li:nth-child(1) mark', (m) => m.map((x) => x.textContent)), ['OO', 'O']);
  assert.deepStrictEqual(await modal.$$eval('li:nth-child(3) mark', (m) => m.map((x) => x.textContent)), ['X']);
  if (process.argv[3]) await modal.screenshot({ path: process.argv[3] });
  await modal.close();

  // Só um campo errado: aviso do Zendesk já traz o detalhe.
  await page.evaluate(([v, p, s]) => { window.__campos[v] = '10'; window.__campos[p] = 'R1'; window.__campos[s] = '1-1'; }, [VALOR, PEDIDO, SKU]);
  r = await salvar();
  assert.match(r.msg, /^Ticket não salvo\. Corrija o campo CEP de entrega: CEP deve conter apenas números/);

  // 3) Agente corrige -> salva e normaliza.
  await mudar(CEP, '80010-000');
  await mudar(VALOR, 'R$ 1.299,9');
  await mudar(PEDIDO, 'r12345678');
  await mudar(SKU, '123456-2, 987654321-1');
  await page.waitForTimeout(1500);
  r = await salvar();
  assert.ok(r.ok, 'deveria salvar: ' + r.msg);
  assert.strictEqual(await page.evaluate((id) => window.__rotulos[id], CEP), 'CEP de entrega', '⚠ sai quando corrige');
  const campos = await page.evaluate(() => window.__campos);
  assert.strictEqual(campos[CEP], '80010000');
  assert.strictEqual(campos[VALOR], '1299.90');
  assert.strictEqual(campos[PEDIDO], 'R12345678');
  assert.strictEqual(campos[SKU], '123456-2,987654321-1');
  assert.strictEqual(campos[PAI], 'meli_1234567890123456');

  // 3b) SKU com espaço: ⚠ na hora e correção automática logo depois, com aviso ao agente.
  await page.evaluate(([id, v]) => { window.__campos[id] = v; }, [SKU, '654321 - 3']);
  await page.evaluate(() => window.__handlers['app.activated'] && window.__handlers['app.activated'].forEach((f) => f()));
  await mudar(SKU, '654321 - 3');
  await page.waitForTimeout(1500);
  assert.strictEqual(await page.evaluate((id) => window.__campos[id], SKU), '654321-3', 'SKU corrigido sozinho');
  assert.ok((await page.evaluate(() => window.__notificacoes)).some((n) => /Corrigido para 654321-3/.test(n)), 'avisa a correção');
  assert.ok(!/^⚠/.test(await page.evaluate((id) => window.__rotulos[id] || '', SKU)), '⚠ sai depois de corrigido');
  // Também corrige ao salvar, se o agente salvar antes do aviso.
  await page.evaluate(([id]) => { window.__campos[id] = '111111 -1'; }, [SKU]);
  r = await salvar();
  assert.ok(r.ok, 'espaço no SKU não bloqueia: ' + r.msg);
  assert.strictEqual(await page.evaluate((id) => window.__campos[id], SKU), '111111-1');

  // 4) Campo escondido (ex.: pelo app de campos condicionais) não é validado.
  await page.evaluate((id) => { window.__visiveis[id] = false; window.__campos[id] = 'abc'; }, CEP);
  r = await salvar();
  assert.ok(r.ok, 'campo escondido não deveria bloquear');

  // 6) Grupos e funções: CEP inválido só bloqueia para quem a regra vale.
  async function salvarCom(regra, agente, rotuloBloqueado) {
    const pg = await browser.newPage();
    if (rotuloBloqueado) await pg.addInitScript(() => { window.__rotuloBloqueado = true; });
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
  assert.strictEqual(await salvarCom({}, n1, true), 'bloqueou', 'se o Zendesk recusar o ⚠, o bloqueio continua');
  assert.strictEqual(await salvarCom({ grupos: [10], gruposModo: 'exceto' }, supervisor), 'salvou', 'grupo liberado');
  assert.strictEqual(await salvarCom({ grupos: [10], gruposModo: 'exceto' }, n1), 'bloqueou');
  assert.strictEqual(await salvarCom({ grupos: [20] }, supervisor), 'salvou', 'regra só para outro grupo');
  assert.strictEqual(await salvarCom({ funcoes: ['cr:7'], funcoesModo: 'exceto' }, n1), 'salvou', 'função liberada');
  assert.strictEqual(await salvarCom({ funcoes: ['admin'] }, n1), 'salvou', 'regra só para admins');
  assert.strictEqual(await salvarCom({ grupos: [30], grupoBase: 'ticket' }, n1), 'bloqueou', 'grupo do ticket');
  assert.strictEqual(await salvarCom({ grupos: [30], grupoBase: 'ticket', gruposModo: 'exceto' }, n1), 'salvou');

  // 7) Solicitante precisa ser o cliente.
  async function salvarSolicitante(regra, solicitante, usuarios) {
    const pg = await browser.newPage();
    await pg.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
    await pg.addInitScript(mock);
    await pg.addInitScript(({ regras, solicitante, usuarios }) => {
      window.__settings = { regras };
      window.__solicitante = solicitante;
      window.__usuarios = usuarios;
    }, { regras: JSON.stringify([Object.assign({ tipo: 'solicitante_cliente' }, regra)]), solicitante, usuarios: usuarios || {} });
    await pg.goto('file://' + path.join(assets, 'iframe.html'));
    await pg.waitForFunction(() => !/Carregando/.test(document.getElementById('app').textContent));
    const r = await pg.evaluate(async () => {
      try { await window.__handlers['ticket.save'][0](); return { ok: true, janelas: window.__janelas }; }
      catch (e) { return { ok: false, msg: String(e), janelas: window.__janelas }; }
    });
    r.texto = await pg.textContent('#app');
    await pg.close();
    return r;
  }
  const eu = { id: 500, name: 'Ana Agente', email: 'ana@empresa.com', role: 'agent' };
  const colega = { id: 501, name: 'Bruno Admin', email: 'bruno@empresa.com', role: 'admin' };
  const cliente = { id: 900, name: 'Maria Cliente', email: 'maria@gmail.com', role: 'end-user' };
  r = await salvarSolicitante({}, eu);
  assert.ok(!r.ok, 'agente como solicitante deveria bloquear');
  assert.match(r.msg, /Corrija o campo Solicitante: O solicitante está como você \(Ana Agente\)/);
  const itemSol = JSON.parse(decodeURIComponent(r.janelas[0].url.split('#')[1]))[0];
  assert.strictEqual(itemSol.nome, 'Solicitante');
  assert.strictEqual(itemSol.valor, 'Ana Agente (ana@empresa.com)');
  assert.match(r.texto, /Solicitante/);
  assert.ok(!(await salvarSolicitante({}, colega)).ok, 'outro agente/admin também bloqueia');
  assert.ok((await salvarSolicitante({}, cliente)).ok, 'cliente salva');
  assert.ok((await salvarSolicitante({ somenteProprioAgente: true }, colega)).ok, 'opção: só o próprio agente');
  assert.ok(!(await salvarSolicitante({ somenteProprioAgente: true }, eu)).ok);
  // Sem a função no ticket, o app consulta o usuário.
  assert.ok(!(await salvarSolicitante({}, { id: 501, name: 'Bruno' }, { 501: colega })).ok, 'busca função pela API');
  assert.ok((await salvarSolicitante({}, { id: 900, name: 'Maria' }, { 900: cliente })).ok);
  assert.ok((await salvarSolicitante({ funcoes: ['admin'] }, eu)).ok, 'condição de função vale para a regra do solicitante');
  r = await salvarSolicitante({ mensagem: 'Coloque o cliente como solicitante!' }, eu);
  assert.match(r.msg, /Coloque o cliente como solicitante!/);
  // Solicitante vazio: o Zendesk criaria o ticket no nome do agente -> bloqueia.
  r = await salvarSolicitante({}, null);
  assert.ok(!r.ok && /Preencha o solicitante com o cliente/.test(r.msg), r.msg);
  assert.ok(!(await salvarSolicitante({ somenteProprioAgente: true }, null)).ok, 'vazio bloqueia também com "só o próprio agente"');
  assert.ok((await salvarSolicitante({ aceitarSemSolicitante: true }, null)).ok, 'opção: aceitar sem solicitante');

  // 8) Log de bloqueios: grava um registro por campo bloqueado, sem o conteúdo digitado.
  let textoRodape = '';
  async function salvarComLog(extra) {
    const pg = await browser.newPage();
    await pg.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
    await pg.addInitScript(mock);
    await pg.addInitScript(({ CEP, extra }) => {
      window.__settings = { regras: JSON.stringify([{ id: 'r-cep', campos: [Number(CEP)], tipo: 'cep' }]), log: extra.log };
      window.__visiveis[CEP] = true;
      if (extra.falha) window.__logFalha = true;
    }, { CEP, extra });
    await pg.goto('file://' + path.join(assets, 'iframe.html'));
    await pg.waitForFunction(() => !/Carregando/.test(document.getElementById('app').textContent));
    const r = await pg.evaluate(async (id) => {
      window.__campos[id] = '8OO1O-000';
      try { await window.__handlers['ticket.save'][0](); } catch (e) { /* bloqueado */ }
      await new Promise((ok) => setTimeout(ok, 100));
      return window.__logs || [];
    }, CEP);
    textoRodape = await pg.textContent('#app');
    await pg.close();
    return r;
  }
  let logs = await salvarComLog({ log: JSON.stringify({ ativo: true, objeto: 'validador_log' }) });
  assert.match(textoRodape, /Registro de bloqueios ligado · último bloqueio gravado/);
  assert.strictEqual(logs.length, 1);
  assert.strictEqual(logs[0].url, '/api/v2/custom_objects/validador_log/records');
  const reg = logs[0].body.custom_object_record;
  assert.strictEqual(reg.name, 'CEP de entrega · #4321');
  const f = reg.custom_object_fields;
  assert.deepStrictEqual([f.evento, f.regra_id, f.regra_tipo, f.campo_id, f.ticket_id, f.agente_id, f.agente_nome, f.grupo_nome, f.formato],
    ['bloqueio', 'r-cep', 'cep', CEP, '4321', '500', 'Ana Agente', 'Grupo 30', '9AA9A-999']);
  assert.ok(typeof f.ts === 'number' && f.ts > 1700000000);
  assert.ok(!JSON.stringify(reg).includes('8OO1O'), 'o valor digitado não vai para o log');
  assert.strictEqual((await salvarComLog({})).length, 0, 'log desligado não grava');
  // Falha ao gravar não impede o bloqueio nem gera erro.
  assert.strictEqual((await salvarComLog({ log: JSON.stringify({ ativo: true, objeto: 'validador_log' }), falha: true })).length, 0);
  assert.match(textoRodape, /não foi possível gravar \(Forbidden \(HTTP 403\)\)/, 'falha aparece na barra lateral');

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
