// Endereço pelo CEP: consulta a API (simulada) e preenche rua, bairro, cidade e estado.
// Rode com: node test/endereco.e2e.js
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
    if (o.url.indexOf('https://apis.redekasa.com/') === 0) {
      window.__apiCep = (window.__apiCep || []).concat([o]);
      var cep = o.url.split('/').pop();
      var r = window.__respostasCep[cep];
      if (r === 'erro') return Promise.reject({ status: 503, statusText: 'Service Unavailable' });
      if (r === '404') return Promise.reject({ status: 404, statusText: 'Not Found' });
      return new Promise(function (ok) { setTimeout(function () { ok(JSON.parse(JSON.stringify(r || { data: null, errors: [{ message: 'not found' }] }))); }, 50); });
    }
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


const CEP = '56148796469019', RUA = '55081121505947', BAIRRO = '55080608953115', CIDADE = '55080530568859', UF = '40102188842651', UF_TEXTO = '55080634077595';
const NATAL = { data: { id: null, identify: null, address: 'Rua Umuarama', number: null, complement: null, neighborhood: 'Potengi', city: 'Natal', state: 'RN', zipcode: '59124480', phone1: null, phone2: null, reference: null, incomplete: true }, errors: [] };

const regras = [{
  id: 'rend', tipo: 'endereco_cep', campos: [Number(CEP)], cabecalhoChave: 'apikey',
  endereco: { rua: Number(RUA), bairro: Number(BAIRRO), cidade: Number(CIDADE), estado: Number(UF) },
  opcoesEstado: { RN: 'ticket_field_rio_grande_do_norte_rn', SP: 'ticket_field_sao_paulo_sp' }
}];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 340, height: 560 } });
  await page.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await page.addInitScript(mock);
  await page.addInitScript(({ regras, NATAL, ids }) => {
    window.__settings = { regras: JSON.stringify(regras), somente_alterados: true, avisar_ao_digitar: true };
    window.__respostasCep = { '59124480': NATAL, '01310100': { data: { address: 'Avenida Paulista', neighborhood: 'Bela Vista', city: 'São Paulo', state: 'SP' }, errors: [] }, '13000000': { data: { address: null, neighborhood: null, city: 'Campinas', state: 'SP' }, errors: [] }, '99999999': '404', '88888888': 'erro' };
    ids.forEach((id) => { window.__visiveis[id] = true; });
    window.__rotulos[ids[0]] = 'CEP';
  }, { regras, NATAL, ids: [CEP, RUA, BAIRRO, CIDADE, UF] });
  const erros = [];
  page.on('pageerror', (e) => erros.push(e));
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
  const campos = () => page.evaluate(() => window.__campos);

  // 1) CEP válido: consulta a API com a chave segura e preenche os campos vazios.
  await mudar(CEP, '59124-480');
  await page.waitForTimeout(1800);
  let c = await campos();
  assert.strictEqual(c[RUA], 'Rua Umuarama');
  assert.strictEqual(c[BAIRRO], 'Potengi');
  assert.strictEqual(c[CIDADE], 'Natal');
  assert.strictEqual(c[UF], 'ticket_field_rio_grande_do_norte_rn', 'estado em lista suspensa recebe a opção da UF');
  assert.strictEqual(c[CEP], '59124480', 'CEP padronizado');
  const chamada = (await page.evaluate(() => window.__apiCep))[0];
  assert.strictEqual(chamada.url, 'https://apis.redekasa.com/support/user/v1/mm/address/by-zipcode/59124480');
  assert.strictEqual(chamada.secure, true);
  assert.deepStrictEqual(chamada.headers, { apikey: '{{setting.chave_api_endereco}}' });
  assert.ok((await page.evaluate(() => window.__notificacoes)).some((n) => /Endereço preenchido pelo CEP: Rua, Bairro, Cidade, Estado/.test(n)));
  assert.strictEqual((await page.evaluate(() => window.__apiCep)).length, 1, 'não consulta de novo o mesmo CEP');
  assert.match(await page.textContent('.rodape-app'), /Endereço pelo CEP 59124480: preenchido \(Rua, Bairro, Cidade, Estado\)/);
  assert.ok((await salvar()).ok);
  // 1b) Outro app limpou a rua (ex.: campo escondido e mostrado de novo): com o mesmo CEP, a rua volta.
  await page.evaluate((id) => { window.__campos[id] = ''; }, RUA);
  await mudar(CEP, '59124480');
  await page.waitForTimeout(1800);
  assert.strictEqual((await campos())[RUA], 'Rua Umuarama', 'campo vazio é completado de novo');

  // 2) Agente troca o CEP: o endereço é trocado também.
  await mudar(CEP, '01310-100');
  await page.waitForTimeout(1800);
  c = await campos();
  assert.strictEqual(c[RUA], 'Avenida Paulista', 'rua trocada pelo novo CEP');
  assert.strictEqual(c[BAIRRO], 'Bela Vista');
  assert.strictEqual(c[CIDADE], 'São Paulo');
  assert.strictEqual(c[UF], 'ticket_field_sao_paulo_sp');
  // 2b) CEP geral da cidade (sem rua): a rua que o app tinha gravado é limpa, para não ficar a do CEP anterior.
  await mudar(CEP, '13000-000');
  await page.waitForTimeout(1800);
  c = await campos();
  assert.strictEqual(c[RUA], '', 'rua do CEP anterior foi limpa');
  assert.strictEqual(c[CIDADE], 'Campinas');

  // 3) CEP que a API não encontra: erro no painel e bloqueio ao salvar.
  await mudar(CEP, '99999-999');
  await page.waitForTimeout(1800);
  assert.match(await page.textContent('#app'), /CEP não encontrado/);
  let r = await salvar();
  assert.ok(!r.ok && /CEP não encontrado/.test(r.msg), r.msg + ' | ' + await page.textContent('#app'));

  // 4) API fora do ar: não trava o agente.
  await mudar(CEP, '88888-888');
  await page.waitForTimeout(1800);
  r = await salvar();
  assert.ok(r.ok, 'falha da API não bloqueia: ' + r.msg);
  assert.match(await page.textContent('.rodape-app'), /Endereço pelo CEP 88888888: não preenchido \(erro 503\)/);

  // 5) Formato errado continua bloqueando como a regra de CEP.
  await mudar(CEP, '8OO1O-000');
  await page.waitForTimeout(1500);
  r = await salvar();
  assert.ok(!r.ok && /apenas números/.test(r.msg), r.msg);

  // 6) Agente salva rápido (antes da consulta ao digitar): a consulta acontece no salvamento e preenche.
  await page.evaluate((ids) => { ids.forEach((id) => { window.__campos[id] = ''; }); }, [RUA, BAIRRO, CIDADE, UF]);
  await page.evaluate((id) => { window.__campos[id] = '59124480'; }, CEP);
  await page.evaluate(() => { window.__respostasCep['59124480'] = window.__respostasCep['59124480']; });
  r = await salvar();
  assert.ok(r.ok, r.msg);
  c = await campos();
  assert.strictEqual(c[CIDADE], 'Natal', 'preenche no salvamento quando o CEP mudou');

  // 7) Regra aceitando CEP não encontrado e Estado em campo de texto (recebe a UF).
  const p2 = await browser.newPage({ viewport: { width: 340, height: 560 } });
  await p2.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await p2.addInitScript(mock);
  await p2.addInitScript(({ regras, NATAL, ids }) => {
    window.__settings = { regras: JSON.stringify(regras), somente_alterados: true, avisar_ao_digitar: true };
    window.__respostasCep = { '59124480': NATAL, '99999999': '404' };
    ids.forEach((id) => { window.__visiveis[id] = true; });
  }, { regras: [{ id: 'r2', tipo: 'endereco_cep', campos: [Number(CEP)], permitirCepNaoEncontrado: true, soPreencherVazios: true, endereco: { estado: Number(UF_TEXTO) } }], NATAL, ids: [CEP, UF_TEXTO] });
  await p2.goto('file://' + path.join(assets, 'iframe.html'));
  await p2.waitForSelector('.resumo, .vazio');
  await p2.evaluate(([id, v]) => { window.__campos[id] = v; window.__handlers['ticket.custom_field_' + id + '.changed'].forEach((f) => f()); }, [CEP, '59124480']);
  await p2.waitForTimeout(1800);
  assert.strictEqual(await p2.evaluate((id) => window.__campos[id], UF_TEXTO), 'RN');
  // "Só preencher campos vazios": trocar o CEP não troca o Estado já preenchido.
  await p2.evaluate(() => { window.__respostasCep['01310100'] = { data: { city: 'São Paulo', state: 'SP' }, errors: [] }; });
  await p2.evaluate(([id, v]) => { window.__campos[id] = v; window.__handlers['ticket.custom_field_' + id + '.changed'].forEach((f) => f()); }, [CEP, '01310100']);
  await p2.waitForTimeout(1800);
  assert.strictEqual(await p2.evaluate((id) => window.__campos[id], UF_TEXTO), 'RN', 'com a opção, não troca');
  const sem = await p2.evaluate(() => window.__apiCep[0]);
  assert.ok(!sem.secure && !sem.headers, 'sem cabeçalho configurado, não usa chave');
  await p2.evaluate(([id, v]) => { window.__campos[id] = v; window.__handlers['ticket.custom_field_' + id + '.changed'].forEach((f) => f()); }, [CEP, '99999999']);
  await p2.waitForTimeout(1800);
  const r2 = await p2.evaluate(async () => { try { await window.__handlers['ticket.save'][0](); return true; } catch (e) { return String(e); } });
  assert.strictEqual(r2, true, 'com "aceitar CEP não encontrado" salva');

  // 8) Dois CEPs na mesma regra: cada um preenche os seus próprios campos.
  const CEP2 = '40101977451035', RUA2 = '40101989024155', CIDADE2 = '40101980440859';
  const p3 = await browser.newPage({ viewport: { width: 340, height: 560 } });
  await p3.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await p3.addInitScript(mock);
  await p3.addInitScript(({ regras, NATAL, ids }) => {
    window.__settings = { regras: JSON.stringify(regras), somente_alterados: true, avisar_ao_digitar: true };
    window.__respostasCep = { '59124480': NATAL, '01310100': { data: { address: 'Avenida Paulista', neighborhood: 'Bela Vista', city: 'São Paulo', state: 'SP' }, errors: [] } };
    ids.forEach((id) => { window.__visiveis[id] = true; });
  }, { regras: [{ id: 'r3', tipo: 'endereco_cep', enderecos: [
    { cep: Number(CEP), rua: Number(RUA), cidade: Number(CIDADE) },
    { cep: Number(CEP2), rua: Number(RUA2), cidade: Number(CIDADE2) }] }], NATAL, ids: [CEP, RUA, CIDADE, CEP2, RUA2, CIDADE2] });
  await p3.goto('file://' + path.join(assets, 'iframe.html'));
  await p3.waitForSelector('.resumo, .vazio');
  const mudar3 = (id, v) => p3.evaluate(([id, v]) => { window.__campos[id] = v; window.__handlers['ticket.custom_field_' + id + '.changed'].forEach((f) => f()); }, [id, v]);
  await mudar3(CEP, '59124480');
  await mudar3(CEP2, '01310100');
  await p3.waitForTimeout(1800);
  const c3 = await p3.evaluate(() => window.__campos);
  assert.strictEqual(c3[RUA], 'Rua Umuarama');
  assert.strictEqual(c3[CIDADE], 'Natal');
  assert.strictEqual(c3[RUA2], 'Avenida Paulista');
  assert.strictEqual(c3[CIDADE2], 'São Paulo');

  // 9) Ticket aberto com CEP já preenchido e endereço vazio: completa ao abrir; o que está preenchido não muda.
  const p4 = await browser.newPage({ viewport: { width: 340, height: 560 } });
  await p4.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await p4.addInitScript(mock);
  await p4.addInitScript(({ regras, NATAL, ids }) => {
    window.__settings = { regras: JSON.stringify(regras), somente_alterados: true, avisar_ao_digitar: true };
    window.__respostasCep = { '59124480': NATAL };
    ids.forEach((id) => { window.__visiveis[id] = true; });
    window.__campos[ids[0]] = '59124480';
    window.__campos[ids[2]] = 'Bairro digitado';
  }, { regras, NATAL, ids: [CEP, RUA, BAIRRO, CIDADE, UF] });
  await p4.goto('file://' + path.join(assets, 'iframe.html'));
  await p4.waitForSelector('.resumo, .vazio');
  await p4.waitForTimeout(800);
  const c4 = await p4.evaluate(() => window.__campos);
  assert.strictEqual(c4[RUA], 'Rua Umuarama', 'rua vazia completada ao abrir');
  assert.strictEqual(c4[BAIRRO], 'Bairro digitado', 'campo preenchido não é trocado ao abrir');

  assert.deepStrictEqual(erros, []);
  await browser.close();
  console.log('OK - endereço pelo CEP passou');
})().catch((e) => { console.error(e); process.exit(1); });
