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

const MOTIVO = '33402016095131';
const SUBMOTIVO = '33402390694939';
const CANAL = '33462478650011';
const BANCO = '35050138234907';
const AGENCIA = '34955599429659';
const CONTA = '34957059245083';
const FORM_ENTREGA = '111';

const regras = [
  {
    id: 'rneg1', tipo: 'bloqueio', nomeRegra: 'Entrega atrasada não vai para Em espera',
    formularios: [Number(FORM_ENTREGA)], status: ['hold'],
    condicoes: [
      { campo: Number(MOTIVO), op: 'igual', valores: ['ticket_field_categoria_entrega_problemas_com_a_entrega'] },
      { campo: Number(SUBMOTIVO), op: 'igual', valores: ['ticket_field_problemas_com_entrega_minha_entrega_esta_atrasada'] }
    ],
    mensagem: 'Entrega atrasada não pode ficar Em espera. Abra a tratativa com a transportadora.'
  },
  {
    id: 'rneg2', tipo: 'bloqueio', nomeRegra: 'Ticket manual precisa de canal de atendimento',
    condicoes: [{ campo: 'canal', op: 'igual', valores: ['novo'] }, { campo: Number(CANAL), op: 'vazio' }],
    mensagem: 'Preencha o Canal de atendimento antes de abrir o ticket.'
  },
  { id: 'rbanco', tipo: 'dados_bancarios', campos: [Number(BANCO), Number(AGENCIA), Number(CONTA)] }
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 340, height: 560 }, deviceScaleFactor: 2 });
  await page.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await page.addInitScript(mock);
  await page.addInitScript((regras) => {
    window.__settings = { regras: JSON.stringify(regras), somente_alterados: true, avisar_ao_digitar: true, log: JSON.stringify({ ativo: true, objeto: 'validador_log' }) };
  }, regras);
  await page.addInitScript((ids) => {
    window.__ticket = { form: ids.FORM_ENTREGA, status: 'open', grupo: 30, id: 9001, via: { channel: 'email' } };
    ids.todos.forEach((id) => { window.__visiveis[id] = true; });
    Object.assign(window.__rotulos, { [ids.BANCO]: 'Banco', [ids.AGENCIA]: 'Agência / Dígito', [ids.CONTA]: 'Conta Corrente / Dígito' });
    window.__campos[ids.CANAL] = 'ticket_field_canais_atendimento_email';
  }, { FORM_ENTREGA, BANCO, AGENCIA, CONTA, CANAL, todos: [MOTIVO, SUBMOTIVO, CANAL, BANCO, AGENCIA, CONTA] });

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
  const status = (s) => page.evaluate((s) => { window.__ticket.status = s; window.__handlers['ticket.status.changed'].forEach((f) => f()); }, s);
  const ultimaJanela = () => page.evaluate(() => {
    const j = window.__janelas[window.__janelas.length - 1];
    return { titulo: j && j.url, itens: j ? JSON.parse(decodeURIComponent(j.url.split('#')[1])) : [] };
  });

  // 1) Entrega atrasada: salvar como Aberto passa; como Em espera bloqueia com a mensagem da regra.
  await mudar(MOTIVO, 'ticket_field_categoria_entrega_problemas_com_a_entrega');
  await mudar(SUBMOTIVO, 'ticket_field_problemas_com_entrega_minha_entrega_esta_atrasada');
  let r = await salvar();
  assert.ok(r.ok, 'salvar como Aberto não deveria bloquear: ' + r.msg);
  await status('hold');
  r = await salvar();
  assert.ok(!r.ok, 'Em espera com entrega atrasada deveria bloquear');
  assert.strictEqual(r.msg, 'Ticket não salvo. Entrega atrasada não pode ficar Em espera. Abra a tratativa com a transportadora.');
  let j = await ultimaJanela();
  assert.deepStrictEqual(j.itens.map((i) => [i.nome, i.tipo, i.valor]), [['Entrega atrasada não vai para Em espera', 'bloqueio', '']]);
  assert.match(await page.textContent('#app'), /Entrega atrasada não vai para Em espera/);
  // Registro no log: campo "regra", sem formato de valor.
  await page.waitForFunction(() => (window.__logs || []).length >= 1);
  const log = await page.evaluate(() => window.__logs[0].body.custom_object_record.custom_object_fields);
  assert.strictEqual(log.regra_id, 'rneg1');
  assert.strictEqual(log.campo_id, 'regra');
  assert.strictEqual(log.campo_nome, 'Entrega atrasada não vai para Em espera');
  assert.ok(!('formato' in log));

  // Outro submotivo: passa, mesmo em Em espera.
  await mudar(SUBMOTIVO, 'ticket_field_problemas_com_entrega_outro');
  r = await salvar();
  assert.ok(r.ok, 'outro submotivo não deveria bloquear');

  // Formulário diferente: a regra não vale.
  await mudar(SUBMOTIVO, 'ticket_field_problemas_com_entrega_minha_entrega_esta_atrasada');
  await page.evaluate(() => { window.__ticket.form = '222'; });
  r = await salvar();
  assert.ok(r.ok, 'em outro formulário não deveria bloquear');
  await page.evaluate((f) => { window.__ticket.form = f; window.__ticket.status = 'open'; }, FORM_ENTREGA);

  // 2) Dados bancários: Itaú com dígito errado bloqueia no campo da conta; corrigido passa.
  await mudar(BANCO, 'ticket_field_banco_341');
  await mudar(AGENCIA, '1234');
  await mudar(CONTA, '12345-7');
  await page.waitForTimeout(1500);
  const avisos = await page.evaluate(() => window.__notificacoes.slice());
  assert.ok(avisos.some((a) => a === 'Conta Corrente / Dígito: Dígito da conta não corresponde ao número da conta/agência preenchido'),
    'deveria avisar ao digitar: ' + JSON.stringify(avisos));
  assert.strictEqual(await page.evaluate((id) => window.__rotulos[id], CONTA), '⚠ Conta Corrente / Dígito');
  r = await salvar();
  assert.ok(!r.ok);
  assert.strictEqual(r.msg, 'Ticket não salvo. Corrija o campo Conta Corrente / Dígito: Dígito da conta não corresponde ao número da conta/agência preenchido');
  j = await ultimaJanela();
  assert.deepStrictEqual(j.itens.map((i) => i.nome), ['Conta Corrente / Dígito']);
  await mudar(CONTA, '12345-1');
  r = await salvar();
  assert.ok(r.ok, 'Itaú com dígito certo deveria passar: ' + r.msg);
  assert.strictEqual(await page.evaluate((id) => window.__campos[id], CONTA), '123451', 'traço removido');
  // Padroniza como o site: zeros à esquerda e dígito colado; agência e banco ficam como estão.
  await mudar(CONTA, '4560');
  r = await salvar();
  assert.ok(r.ok);
  assert.strictEqual(await page.evaluate((id) => window.__campos[id], CONTA), '004560');
  assert.strictEqual(await page.evaluate((id) => window.__campos[id], AGENCIA), '1234');
  assert.strictEqual(await page.evaluate((id) => window.__campos[id], BANCO), 'ticket_field_banco_341');

  // Banco do Brasil com agência sem dígito: erro na agência; janela mostra o código do banco, não a tag.
  await mudar(BANCO, 'ticket_field_banco_001');
  await mudar(AGENCIA, '1234');
  await mudar(CONTA, '123455');
  r = await salvar();
  assert.ok(!r.ok);
  assert.match(r.msg, /Agência \/ Dígito: O dígito da agência deve conter 1 dígito$/);
  // Banco vazio com agência/conta preenchidas: "Campo obrigatório" no banco.
  await mudar(BANCO, null);
  await mudar(AGENCIA, '12343');
  r = await salvar();
  assert.ok(!r.ok);
  assert.match(r.msg, /Corrija o campo Banco: Campo obrigatório$/);
  // Os três vazios: não bloqueia (a regra não é obrigatória).
  await mudar(AGENCIA, '');
  await mudar(CONTA, '');
  r = await salvar();
  assert.ok(r.ok, 'dados bancários vazios não deveriam bloquear');

  // 3) Ticket manual (novo) sem Canal de atendimento bloqueia; ticket de e-mail não.
  await mudar(CANAL, null);
  r = await salvar();
  assert.ok(r.ok, 'ticket de e-mail sem canal não deveria bloquear');
  await page.evaluate(() => { window.__ticket.id = null; window.__ticket.via = null; });
  r = await salvar();
  assert.ok(!r.ok, 'ticket novo sem canal deveria bloquear');
  assert.strictEqual(r.msg, 'Ticket não salvo. Preencha o Canal de atendimento antes de abrir o ticket.');
  // Canal de atendimento escondido (formulário/motivo sem o campo): o agente não tem como preencher, não bloqueia.
  await page.evaluate((id) => { window.__visiveis[id] = false; }, CANAL);
  r = await salvar();
  assert.ok(r.ok, 'campo da condição escondido não deveria bloquear: ' + r.msg);
  await page.evaluate((id) => { window.__visiveis[id] = true; }, CANAL);
  await mudar(CANAL, 'ticket_field_canais_atendimento_voz');
  r = await salvar();
  assert.ok(r.ok, 'ticket novo com canal deveria passar');

  // 4) Duas regras de negócio ao mesmo tempo: a janela lista as duas.
  await mudar(CANAL, null);
  await page.evaluate(() => { window.__ticket.status = 'hold'; });
  r = await salvar();
  assert.ok(!r.ok);
  j = await ultimaJanela();
  assert.deepStrictEqual(j.itens.map((i) => i.nome).sort(), ['Entrega atrasada não vai para Em espera', 'Ticket manual precisa de canal de atendimento']);
  assert.match(r.msg, /^Ticket não salvo\. 2 pendências: /);
  assert.match(await page.textContent('.resumo'), /2 pendências impedem o envio/);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2], fullPage: true });

  // 5) Janela (modal) da regra de negócio: título próprio e sem "Valor digitado".
  const modal = await browser.newPage({ viewport: { width: 480, height: 360 }, deviceScaleFactor: 2 });
  await modal.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await modal.goto('file://' + path.join(assets, 'modal.html') + '#' + encodeURIComponent(JSON.stringify(j.itens.slice(0, 1))));
  assert.strictEqual(await modal.textContent('#titulo'), 'Ticket não salvo');
  assert.strictEqual(await modal.textContent('#sub'), 'Resolva o que está abaixo e salve de novo.');
  assert.ok(!(await modal.textContent('#lista')).includes('Valor digitado'));
  if (process.argv[3]) await modal.screenshot({ path: process.argv[3] });

  await browser.close();
  console.log('OK - regras de negócio e dados bancários passaram');
})().catch((e) => { console.error(e); process.exit(1); });
