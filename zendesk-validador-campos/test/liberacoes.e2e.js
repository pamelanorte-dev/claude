// Liberações por função: admin libera abas; quem não é admin vê só as abas liberadas, sem poder alterar.
// Rode com: node test/liberacoes.e2e.js [screenshot.png]
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const assets = path.join(__dirname, '..', 'assets');
const REGRAS = [{ id: 'r-ped', campos: [1001], tipo: 'pedido', prefixos: ['R'] }];

const mock = (usuario, acessos) => `
window.__instalacao = { settings: { regras: ${JSON.stringify(JSON.stringify(REGRAS))}, somente_alterados: true, avisar_ao_digitar: true,
  log: JSON.stringify({ ativo: true, objeto: 'validador_log' }), acessos: ${JSON.stringify(acessos)} } };
window.__puts = [];
function json(o) { return Promise.resolve(JSON.parse(JSON.stringify(o))); }
window.ZAFClient = { init: function () { return {
  get: function () { return Promise.resolve({ currentUser: ${JSON.stringify(usuario)} }); },
  metadata: function () { return Promise.resolve({ installationId: 42, settings: window.__instalacao.settings }); },
  invoke: function () { return Promise.resolve(); },
  request: function (o) {
    if (o.url.indexOf('/ticket_fields') >= 0) return json({ ticket_fields: [{ id: 1001, title: 'Pedido Filho', type: 'text', active: true }] });
    if (o.url.indexOf('/ticket_forms') >= 0) return json({ ticket_forms: [{ id: 9, name: 'Troca', active: true, ticket_field_ids: [1001] }] });
    if (o.url.indexOf('/groups') >= 0) return json({ groups: [] });
    if (o.url.indexOf('/custom_roles') >= 0) {
      if (${JSON.stringify(usuario.role)} !== 'admin') return Promise.reject({ status: 403 });
      return json({ custom_roles: [{ id: 77, name: 'Team Leader' }, { id: 88, name: 'Agente light' }] });
    }
    if (o.url === '/api/v2/users/me.json') return json({ user: { id: 5, role: ${JSON.stringify(usuario.role)}, custom_role_id: ${JSON.stringify(usuario.custom_role_id || null)} } });
    if (o.url === '/api/v2/apps/installations/42.json') {
      if (${JSON.stringify(usuario.role)} !== 'admin') return Promise.reject({ status: 403, statusText: 'Forbidden' });
      if (o.type === 'PUT') { window.__puts.push(JSON.parse(o.data).settings); Object.assign(window.__instalacao.settings, JSON.parse(o.data).settings); }
      return json(window.__instalacao);
    }
    if (o.url.indexOf('/api/v2/custom_objects/validador_log') === 0) {
      if (o.type === 'POST' && !/search/.test(o.url)) return json({ custom_object_record: { id: 'x' } });
      if (/fields/.test(o.url)) return json({ custom_object_fields: [] });
      if (/records/.test(o.url)) return json({ custom_object_records: [], meta: { has_more: false } });
      return json({ custom_object: { key: 'validador_log' } });
    }
    return Promise.reject({ statusText: 'URL inesperada ' + o.url });
  }
}; } };
`;

async function abrir(browser, usuario, acessos) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await page.addInitScript(mock(usuario, acessos));
  const erros = [];
  page.on('pageerror', (e) => erros.push(e));
  await page.goto('file://' + path.join(assets, 'admin.html'));
  return { page, erros };
}

(async () => {
  const browser = await chromium.launch();

  // ---- Admin: libera Painel e Agentes para Team Leader.
  let { page, erros } = await abrir(browser, { role: 'admin', id: 1, name: 'Pamela Admin' }, '');
  await page.waitForSelector('.regra');
  await page.click('details.liberacoes summary');
  await page.check('[data-lib="cr:77|painel"]');
  await page.waitForFunction(() => window.__puts.length === 1);
  await page.check('[data-lib="cr:77|agentes"]');
  await page.waitForFunction(() => window.__puts.length === 2);
  const acessos = JSON.parse(await page.evaluate(() => window.__instalacao.settings.acessos));
  assert.deepStrictEqual(acessos, { 'cr:77': ['painel', 'agentes'] });
  assert.ok(await page.isVisible('details.liberacoes[open]'), 'continua aberto depois de salvar');
  assert.ok(!(await page.textContent('table.liberacoes')).includes('Administrador'), 'admin não aparece na tabela');
  if (process.argv[2]) await page.screenshot({ path: process.argv[2], fullPage: true });
  assert.deepStrictEqual(erros, []);

  // ---- Team Leader (função liberada): vê só Painel e Agentes, sem botões de alterar.
  ({ page, erros } = await abrir(browser, { role: 'agent', id: 5, name: 'Lia Líder', custom_role_id: 77 }, JSON.stringify(acessos)));
  await page.waitForSelector('#abas:not([hidden])');
  const visiveis = await page.$$eval('#abas [data-aba]', (bs) => bs.filter((b) => !b.hidden).map((b) => b.getAttribute('data-aba')));
  assert.deepStrictEqual(visiveis, ['painel', 'agentes']);
  assert.match(await page.textContent('#abas .ativa'), /Painel/);
  await page.waitForFunction(() => !/Carregando/.test(document.getElementById('conteudo').innerText));
  assert.ok(!(await page.isVisible('[data-acao="pausar-log"]')), 'não pode pausar o log');
  await page.click('#abas [data-aba="agentes"]');
  assert.match(await page.textContent('#abas .ativa'), /Agentes/);
  assert.strictEqual(await page.evaluate(() => window.__puts.length), 0, 'nada foi gravado');
  assert.deepStrictEqual(erros, []);

  // ---- Função sem liberação: acesso restrito.
  ({ page, erros } = await abrir(browser, { role: 'agent', id: 6, name: 'Ana Agente', custom_role_id: 88 }, JSON.stringify(acessos)));
  await page.waitForSelector('text=Acesso restrito');
  assert.ok(await page.isHidden('#abas'));

  // ---- Liberado "Regras (só ver)": lista aparece sem editar, excluir, ativar ou configurações.
  ({ page, erros } = await abrir(browser, { role: 'agent', id: 7, name: 'Rui', custom_role_id: 88 }, JSON.stringify({ 'cr:88': ['regras'] })));
  await page.waitForSelector('.regra');
  assert.match(await page.textContent('#conteudo'), /modo leitura/);
  for (const sel of ['[data-acao="editar"]', '[data-acao="excluir"]', '#btn-nova', '.regra label.toggle']) {
    assert.ok(!(await page.isVisible(sel)), sel + ' escondido');
  }
  assert.ok(!(await page.textContent('#conteudo')).includes('Configurações gerais'));
  assert.ok(!(await page.textContent('#conteudo')).includes('Liberações por função'));
  assert.deepStrictEqual(erros, []);

  await browser.close();
  console.log('OK - liberações por função passaram');
})().catch((e) => { console.error(e); process.exit(1); });
