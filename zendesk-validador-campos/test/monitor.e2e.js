// Teste das abas Painel, Agentes, Log e Inconsistências da tela de admin (Zendesk simulado).
// Rode com: node test/monitor.e2e.js [pasta-para-screenshots]
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { chromium } = require('playwright');

const assets = path.join(__dirname, '..', 'assets');
const pastaPrints = process.argv[2];

const agora = Math.floor(Date.now() / 1000);
const H = 3600, D = 86400;
// Registros do log: Bruno erra mais (CEP), Carla erra no pedido, um da regra já excluída, um erro do app.
function reg(id, ts, f) { return { id: String(id), name: 'x', created_at: new Date(ts * 1000).toISOString(), custom_object_fields: Object.assign({ ts, evento: 'bloqueio' }, f) }; }
const bruno = { agente_id: '501', agente_nome: 'Bruno Lima', agente_grupos: 'Atendimento N1 | Pós-venda' };
const carla = { agente_id: '502', agente_nome: 'Carla Souza', agente_grupos: 'Financeiro' };
const cep = { regra_id: 'r-cep', regra_tipo: 'cep', campo_id: '56148796469019', campo_nome: 'CEP de entrega', erro: 'CEP deve conter apenas números (ex.: 01310-100).' };
const ped = { regra_id: 'r-ped', regra_tipo: 'pedido', campo_id: '33669974881435', campo_nome: 'Pedido Filho', erro: 'Número do pedido deve conter apenas números.' };
const REGISTROS = [];
for (let k = 0; k < 12; k++) REGISTROS.push(reg(100 + k, agora - k * 5 * H, Object.assign({ ticket_id: String(5000 + k), formato: '9AA9A-999', grupo_nome: 'Atendimento N1' }, cep, bruno)));
for (let k = 0; k < 3; k++) REGISTROS.push(reg(200 + k, agora - (k + 1) * D - 3 * H, Object.assign({ ticket_id: String(6000 + k), formato: 'A9999' }, ped, carla)));
REGISTROS.push(reg(300, agora - 2 * D, Object.assign({ ticket_id: '7000', regra_id: 'r-velha', regra_tipo: 'cpf', campo_id: '1', campo_nome: 'CPF antigo', erro: 'CPF inválido.' }, carla)));
REGISTROS.push(reg(301, agora - 40 * D, Object.assign({ ticket_id: '7001', formato: '99' }, cep, carla))); // fora dos 30 dias
// Alertas antes do envio: um corrigido, um que terminou em bloqueio e um sem desfecho. Não contam como erro.
REGISTROS.push(reg(500, agora - 2 * H, Object.assign({ evento: 'alerta', ticket_id: '8000', desfecho: 'corrigido' }, cep, bruno)));
REGISTROS.push(reg(501, agora - 2 * H, Object.assign({ evento: 'alerta', ticket_id: '8001' }, cep, bruno)));
// Desfecho gravado como registro novo (versão atual): não conta como erro nem aparece no Log.
REGISTROS.push(reg(503, agora - 2 * H, Object.assign({ evento: 'desfecho', ticket_id: '8001', desfecho: 'bloqueado', formato: '501' }, cep, bruno)));
REGISTROS.push(reg(502, agora - 2 * H, Object.assign({ evento: 'alerta', ticket_id: '8002' }, ped, carla)));
REGISTROS.push(reg(400, agora - 3 * H, { evento: 'erro_app', erro: 'Erro ao validar no salvamento: timeout', agente_id: '501', agente_nome: 'Bruno Lima' }));

const REGRAS = [
  { id: 'r-cep', campos: [56148796469019], tipo: 'cep' },
  { id: 'r-ped', campos: [33669974881435], tipo: 'pedido', prefixos: ['R'] },
  { id: 'r-sem', campos: [54008927644443, 98765], nomes: { 98765: 'Valor antigo' }, tipo: 'moeda' }, // 98765 foi excluído
  { id: 'r-grupo', campos: [33670027501339], tipo: 'sku_quantidade', grupos: [77] } // grupo que não existe mais
];

const mock = `
window.__instalacao = { settings: { regras: ${JSON.stringify(JSON.stringify(REGRAS))}, somente_alterados: true, avisar_ao_digitar: true } };
window.__registros = ${JSON.stringify(REGISTROS)};
window.__chamadas = [];
window.__rotas = [];
window.__objetoExiste = false;
window.__camposObjeto = [];
var CAMPOS = [
  { id: 56148796469019, title: 'CEP de entrega', type: 'text', active: true },
  { id: 54008927644443, title: 'Valor Item', type: 'text', active: true },
  { id: 33669974881435, title: 'Pedido Filho', type: 'text', active: true },
  { id: 33670027501339, title: 'SKU - Item e Quantidade', type: 'textarea', active: true }
];
var FORMS = [{ id: 900, name: 'Troca', active: true, ticket_field_ids: [56148796469019, 54008927644443, 33669974881435, 33670027501339] }];
function json(o) { return Promise.resolve(JSON.parse(JSON.stringify(o))); }
window.ZAFClient = { init: function () { return {
  get: function () { return Promise.resolve({ currentUser: { role: 'admin', id: 9001, name: 'Pamela Admin' } }); },
  metadata: function () { return Promise.resolve({ installationId: 42, settings: {} }); },
  invoke: function (acao, a, b) { if (acao === 'routeTo') window.__rotas.push([a, b]); return Promise.resolve(); },
  request: function (o) {
    window.__chamadas.push(o.type + ' ' + o.url);
    if (o.url.indexOf('/ticket_fields') >= 0) return json({ ticket_fields: CAMPOS });
    if (o.url.indexOf('/ticket_forms') >= 0) return json({ ticket_forms: FORMS });
    if (o.url.indexOf('/groups') >= 0) return json({ groups: [{ id: 10, name: 'Atendimento N1' }] });
    if (o.url.indexOf('/custom_roles') >= 0) return json({ custom_roles: [] });
    if (o.url === '/api/v2/apps/installations/42.json') {
      if (o.type === 'PUT') { Object.assign(window.__instalacao.settings, JSON.parse(o.data).settings); }
      return json(window.__instalacao);
    }
    if (o.url === '/api/v2/custom_objects/validador_log' && o.type === 'GET') {
      return window.__objetoExiste ? json({ custom_object: { key: 'validador_log' } }) : Promise.reject({ status: 404, statusText: 'Not Found' });
    }
    if (o.url === '/api/v2/custom_objects' && o.type === 'POST') { window.__objetoExiste = true; return json(JSON.parse(o.data)); }
    if (o.url === '/api/v2/custom_objects/validador_log/fields') {
      if (o.type === 'POST') { window.__camposObjeto.push(JSON.parse(o.data).custom_object_field); return json({}); }
      return json({ custom_object_fields: window.__camposObjeto.concat([{ key: 'ts' }]) });
    }
    if (o.url === '/api/v2/custom_objects/validador_log/records' && o.type === 'POST') {
      var novo = JSON.parse(o.data).custom_object_record;
      novo.id = 'teste-' + window.__registros.length;
      novo.created_at = new Date().toISOString();
      window.__registros.push(novo);
      return json({ custom_object_record: novo });
    }
    if (o.url.indexOf('/api/v2/custom_objects/validador_log/records?external_id=') === 0 && o.type === 'PATCH') {
      // Upsert pelo external_id, como na API do Zendesk.
      var ext = o.url.split('external_id=')[1];
      var dados = JSON.parse(o.data).custom_object_record;
      var achado = window.__registros.filter(function (r) { return r.external_id === ext; })[0];
      if (!achado) { achado = { id: 'ext-' + ext, external_id: ext, created_at: new Date().toISOString(), custom_object_fields: {} }; window.__registros.push(achado); }
      achado.name = dados.name;
      Object.assign(achado.custom_object_fields, dados.custom_object_fields);
      return json({ custom_object_record: achado });
    }
    if (o.url.indexOf('/api/v2/custom_objects/validador_log/records?filter[external_ids]=') === 0) {
      var e2 = o.url.split('filter[external_ids]=')[1];
      return json({ custom_object_records: window.__registros.filter(function (r) { return r.external_id === e2; }) });
    }
    if (o.url.indexOf('/api/v2/custom_objects/validador_log/records?') === 0) {
      // Lista direta (sem índice), do mais novo para o mais antigo quando pedir sort=-id.
      window.__listou = (window.__listou || 0) + 1;
      var todos = window.__registros.slice().sort(function (a, b) { return b.custom_object_fields.ts - a.custom_object_fields.ts; });
      var dep = /page\\[after\\]=([^&]+)/.exec(o.url);
      var i0 = dep ? Number(dep[1]) : 0;
      var mais2 = i0 + 10 < todos.length;
      return json({ custom_object_records: todos.slice(i0, i0 + 10), meta: { has_more: mais2, after_cursor: mais2 ? String(i0 + 10) : null } });
    }
    if (o.url.indexOf('/api/v2/custom_objects/validador_log/records/search') === 0) {
      window.__buscou = true;
      var desde = JSON.parse(o.data).filter['custom_object_fields.ts'].$gte;
      var lista = window.__registros.filter(function (r) { return r.custom_object_fields.ts >= desde; });
      // Duas páginas, para testar a paginação.
      var depois = /page\\[after\\]=([^&]+)/.exec(o.url);
      var ini = depois ? Number(depois[1]) : 0;
      var pag = lista.slice(ini, ini + 10);
      var mais = ini + 10 < lista.length;
      return json({ custom_object_records: pag, meta: { has_more: mais, after_cursor: mais ? String(ini + 10) : null } });
    }
    return Promise.reject({ statusText: 'URL inesperada ' + o.url });
  }
}; } };
`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2, acceptDownloads: true });
  await page.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await page.addInitScript(mock);
  page.on('dialog', (d) => { d.dismiss(); throw new Error('O app abriu uma janela do navegador (' + d.type() + '), que o Zendesk bloqueia.'); });
  const errosPagina = [];
  page.on('pageerror', (e) => errosPagina.push(e));
  await page.goto('file://' + path.join(assets, 'admin.html'));
  await page.waitForSelector('.regra');
  const shot = (nome) => pastaPrints && page.screenshot({ path: path.join(pastaPrints, nome), fullPage: true });

  // ---- O botão de ativar também fica na aba Regras, em Configurações gerais.
  assert.match(await page.textContent('.linha-log'), /Registro de bloqueios: desligado/);
  assert.ok(await page.isVisible('.linha-log [data-acao="ativar-log"]'));

  // ---- Inconsistências: contador na aba, selo na regra e detalhes.
  assert.strictEqual(await page.textContent('#contador-saude'), '3');
  assert.match(await page.textContent('.regra:nth-child(3)'), /1 inconsistência/);
  await page.click('.regra:nth-child(3) .selo-problema');
  await page.waitForSelector('.problema-regra');
  const saude = await page.textContent('#conteudo');
  assert.match(saude, /Campo excluído: Valor antigo \(98765\)/);
  assert.match(saude, /Grupo não existe mais \(77\)/);
  assert.match(saude, /A regra nunca é aplicada/);
  await shot('monitor-saude.png');
  // "Editar regra" abre o editor da regra certa.
  await page.click('.problema-regra:has-text("Grupo não existe") [data-acao="editar"]');
  assert.strictEqual(await page.inputValue('#tipo'), 'sku_quantidade');
  await page.click('footer [data-acao="fechar"]');
  assert.ok(await page.isVisible('.problema-regra'), 'volta para a aba em que estava');

  // ---- Painel: ativar o log cria o objeto e os campos que faltam.
  await page.click('#abas [data-aba="painel"]');
  await page.waitForSelector('text=Registro de bloqueios desligado');
  await page.click('[data-acao="ativar-log"]');
  await page.waitForSelector('.grafico');
  const chamadas = await page.evaluate(() => window.__chamadas);
  assert.ok(chamadas.includes('POST /api/v2/custom_objects'));
  const camposCriados = await page.evaluate(() => window.__camposObjeto.map((c) => c.key));
  assert.ok(!camposCriados.includes('ts'), 'campo que já existe não é recriado');
  assert.ok(camposCriados.includes('agente_grupos') && camposCriados.includes('regra_id'));
  const log = JSON.parse(await page.evaluate(() => window.__instalacao.settings.log));
  assert.deepStrictEqual([log.ativo, log.objeto], [true, 'validador_log']);
  // Nada de PUT/DELETE em campos de ticket.
  assert.ok(!chamadas.some((c) => /ticket_fields/.test(c) && !/^GET/.test(c)));

  const painel = await page.textContent('#conteudo');
  const cartoes = await page.$$eval('.resumo .cartao .valor', (v) => v.map((x) => x.textContent));
  assert.deepStrictEqual(cartoes, ['16', '16', '16', '2', '1', '3', '1', '1', '1'], 'envios, erros, tickets, agentes, erros do app e alertas em 30 dias');
  assert.match(painel, /alertas exibidos[\s\S]*corrigidos antes de enviar · 33%/);
  assert.ok(camposCriados.includes('desfecho'), 'campo novo do alerta é criado');
  assert.match(painel, /envios barrados[\s\S]*erros encontrados[\s\S]*média de 1,0 por envio/);
  const linhasRegra = await page.$$eval('.por-regra tbody tr', (tr) => tr.map((t) => t.textContent));
  assert.match(linhasRegra[0], /CEP de entrega.*12/);
  assert.match(linhasRegra[1], /Pedido Filho.*3/);
  assert.ok(linhasRegra.some((t) => /Regra excluída.*CPF antigo/.test(t)));
  assert.match(painel, /2 regra\(s\) ativa\(s\) sem erro/);
  assert.match(painel, /9AA9A-999/);
  await shot('monitor-painel.png');
  // Período maior inclui o registro antigo.
  await page.click('label:has(input[name=periodo][value="90"])');
  await page.waitForFunction(() => document.querySelector('.resumo .valor') && document.querySelector('.resumo .valor').textContent === '17');

  // ---- Agentes: ranking, últimos 10, filtro por grupo e CSV.
  await page.click('label:has(input[name=periodo][value="30"])');
  await page.click('#abas [data-aba="agentes"]');
  await page.waitForSelector('.tabela.agentes');
  const ranking = await page.$$eval('.linha-agente', (tr) => tr.map((t) => t.querySelector('td:nth-child(2) b').textContent + ':' + t.querySelector('td:nth-child(3)').textContent));
  assert.deepStrictEqual(ranking, ['Bruno Lima:12', 'Carla Souza:4']);
  await page.click('.linha-agente:first-child [data-acao="abrir-agente"]');
  const recentes = await page.$$eval('.recentes tbody tr', (tr) => tr.length);
  assert.strictEqual(recentes, 10, 'mostra os 10 erros mais recentes');
  assert.match(await page.textContent('.recentes tbody tr:first-child'), /#5000/);
  await shot('monitor-agentes.png');
  await page.selectOption('#filtro-grupo', 'Financeiro');
  assert.deepStrictEqual(await page.$$eval('.linha-agente b', (b) => b.map((x) => x.textContent)), ['Carla Souza']);
  const [csvAgentes] = await Promise.all([page.waitForEvent('download'), page.click('[data-acao="exportar-agentes"]')]);
  const textoAgentes = fs.readFileSync(await csvAgentes.path(), 'utf8');
  assert.match(textoAgentes, /^﻿posicao;agente;grupos;erros/);
  assert.match(textoAgentes, /1;Carla Souza;Financeiro;4;4;/);
  await page.click('[data-acao="limpar-filtros"]');

  // ---- Log: filtros por agente e data, link do ticket, CSV.
  // A lista do Bruno continua aberta depois de limpar os filtros.
  await page.click('[data-acao="log-do-agente"]');
  await page.waitForSelector('.tabela.log');
  assert.strictEqual(await page.inputValue('#filtro-agente'), '501');
  assert.match(await page.textContent('.contagem'), /^13 registro/, '12 bloqueios + 1 erro do app do Bruno');
  await page.click('[data-acao="limpar-filtros"]');
  assert.match(await page.textContent('.contagem'), /^17 registro/);
  const hoje = new Date(); const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  await page.fill('#filtro-ate', iso(new Date(hoje.getTime() - 86400000 * 1.5)));
  await page.dispatchEvent('#filtro-ate', 'change');
  const ateOntem = await page.$$eval('.tabela.log tbody tr', (tr) => tr.length);
  assert.ok(ateOntem > 0 && ateOntem < 17, 'filtro de data reduz a lista: ' + ateOntem);
  await page.click('[data-acao="limpar-filtros"]');
  await page.fill('#filtro-busca', '5003');
  assert.strictEqual(await page.$$eval('.tabela.log tbody tr', (tr) => tr.length), 1);
  await page.click('.tabela.log [data-acao="abrir-ticket"]');
  assert.deepStrictEqual(await page.evaluate(() => window.__rotas), [['ticket', '5003']]);
  await page.click('[data-acao="limpar-filtros"]');
  await shot('monitor-log.png');
  const [csvLog] = await Promise.all([page.waitForEvent('download'), page.click('[data-acao="exportar-log"]')]);
  const textoLog = fs.readFileSync(await csvLog.path(), 'utf8');
  assert.strictEqual(textoLog.trim().split('\r\n').length, 18, 'cabeçalho + 17 registros');
  assert.ok(!/8OO1O/.test(textoLog));

  // ---- Leitura pela lista direta (sem depender do índice de busca).
  assert.ok(await page.evaluate(() => window.__listou > 0 && !window.__buscou), 'usa a lista direta');
  // ---- Testar registro: grava e lê de volta; o registro de teste não entra nas contagens.
  await page.click('#abas [data-aba="painel"]');
  await page.waitForSelector('[data-acao="testar-log"]');
  await page.click('[data-acao="testar-log"]');
  await page.waitForSelector('.ok-faixa');
  assert.match(await page.textContent('.ok-faixa'), /Gravação e leitura funcionando/);
  await page.waitForSelector('.resumo .valor');
  assert.strictEqual(await page.textContent('.resumo .valor'), '16', 'teste não conta como bloqueio');

  // ---- Na aba Regras, o estado aparece como ligado.
  await page.click('#abas [data-aba="regras"]');
  assert.match(await page.textContent('.linha-log'), /ligado/);

  // ---- Publicar: grava a versão nas configurações e no registro fixo que os agentes leem.
  await page.waitForSelector('.linha-publicacao');
  assert.match(await page.textContent('.linha-publicacao'), /Ainda não houve publicação/);
  await page.click('[data-acao="publicar"]');
  await page.waitForSelector('text=Tudo publicado');
  const versao = Number(await page.evaluate(() => window.__instalacao.settings.versao_regras));
  assert.ok(versao > 0);
  const pub = await page.evaluate(() => window.__registros.filter((r) => r.external_id === 'validador_publicacao'));
  assert.strictEqual(pub.length, 1);
  assert.strictEqual(pub[0].custom_object_fields.ts, versao);
  assert.match(await page.textContent('.linha-publicacao'), /Pamela Admin/);
  await shot('monitor-publicar.png');

  // ---- Limpeza automática: retenção configurável (padrão 180 dias).
  assert.strictEqual(await page.inputValue('#opt-retencao'), '180');
  await page.selectOption('#opt-retencao', '90');
  await page.waitForSelector('text=Registros com mais de 90 dias serão apagados.');
  assert.strictEqual(JSON.parse(await page.evaluate(() => window.__instalacao.settings.log)).retencaoDias, 90);

  // ---- Auditoria: quem criou, alterou, ativou/desativou ou excluiu regras.
  await page.click('#abas [data-aba="regras"]');
  await page.click('.regra:nth-child(1) label.toggle');                 // desativa a regra de CEP
  await page.waitForSelector('text=Regra desativada.');
  await page.click('.regra:nth-child(2) [data-acao="editar"]');          // muda a mensagem do pedido
  await page.fill('#mensagem', 'Pedido só com números e R no início');
  await page.click('#btn-salvar-regra');
  await page.waitForSelector('text=Regra salva');
  await page.click('.regra:nth-child(3) [data-acao="excluir"]');         // exclui a regra com campo excluído
  await page.click('.regra:nth-child(3) [data-acao="excluir"]');         // 2º clique confirma
  await page.waitForSelector('text=Regra excluída.');
  await page.click('#abas [data-aba="auditoria"]');
  await page.waitForSelector('.tabela.auditoria');
  await page.waitForFunction(() => document.querySelectorAll('.tabela.auditoria tbody tr').length >= 4);
  const aud = await page.$$eval('.tabela.auditoria tbody tr', (tr) => tr.map((x) => x.innerText.replace(/\s+/g, ' ')));
  assert.ok(aud.some((t) => /Pamela Admin Excluída/.test(t)), aud.join('\n'));
  assert.ok(aud.some((t) => /Pamela Admin Atualizada .*Pedido Filho.*Mensagem: \(vazio\) → Pedido só com números/.test(t)), aud.join('\n'));
  assert.ok(aud.some((t) => /Pamela Admin Desativada .*CEP de entrega/.test(t)), aud.join('\n'));
  assert.ok(aud.some((t) => /Registro de bloqueios e auditoria ativados/.test(t)), aud.join('\n'));
  // A regra com grupo inexistente não foi alterada; nenhuma alteração nova traz atenção falsa.
  assert.ok(!aud.some((t) => /Atualizada .*Pedido Filho.*⚠/.test(t)), 'pedido não tem inconsistência');
  // Gravado no objeto com evento "auditoria" e sem aparecer no Log.
  const gravados = await page.evaluate(() => window.__registros.filter((r) => r.custom_object_fields.evento === 'auditoria').map((r) => r.custom_object_fields));
  assert.ok(gravados.every((f) => f.agente_nome === 'Pamela Admin' && f.agente_id === '9001'));
  await shot('monitor-auditoria.png');
  await page.selectOption('#aud-acao', 'Excluída');
  assert.strictEqual(await page.$$eval('.tabela.auditoria tbody tr', (tr) => tr.length), 1);
  assert.match(await page.textContent('.tabela.auditoria tbody'), /Campos: Valor Item, Valor antigo/);
  const [csvAud] = await Promise.all([page.waitForEvent('download'), page.click('[data-acao="exportar-auditoria"]')]);
  assert.match(fs.readFileSync(await csvAud.path(), 'utf8'), /^﻿data;hora;quem;acao;regra;o_que_mudou;atencao/);
  await page.click('#abas [data-aba="log"]');
  await page.waitForSelector('.tabela.log');
  assert.ok(!/Pamela Admin/.test(await page.textContent('.tabela.log')), 'auditoria não entra no Log');

  // ---- Agendar alterações: rascunho separado, que entra em vigor no horário marcado.
  await page.click('#abas [data-aba="regras"]');
  const regrasEmVigor = await page.evaluate(() => window.__instalacao.settings.regras);
  const versaoAntes = await page.evaluate(() => window.__instalacao.settings.versao_regras);
  const pubAntes = await page.evaluate(() => window.__registros.filter((r) => r.external_id === 'validador_publicacao')[0].custom_object_fields.ts);
  await page.click('details.agendar summary');
  const daqui2h = new Date(Date.now() + 2 * 3600 * 1000);
  const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  await page.fill('#agendar-para', local(daqui2h));
  await page.click('[data-acao="agendar"]');
  await page.waitForSelector('.linha-publicacao.agendada');
  let s = await page.evaluate(() => window.__instalacao.settings);
  assert.strictEqual(s.regras_agendadas, regrasEmVigor, 'começa como cópia das regras em vigor');
  const ag = JSON.parse(s.agendamento);
  assert.strictEqual(ag.por, 'Pamela Admin');
  assert.ok(Math.abs(ag.para - daqui2h.getTime() / 1000) < 61);
  assert.strictEqual(await page.evaluate(() => window.__registros.filter((r) => r.external_id === 'validador_publicacao')[0].custom_object_fields.ts), ag.para);
  assert.match(await page.textContent('.vista-agendamento .ativo'), /Agendadas/);
  // Editar nas agendadas não mexe nas regras em vigor.
  await page.click('.regra:nth-child(2) [data-acao="editar"]');
  await page.fill('#mensagem', 'Mensagem nova agendada');
  await page.click('#btn-salvar-regra');
  await page.waitForSelector('text=Regra salva');
  s = await page.evaluate(() => window.__instalacao.settings);
  assert.strictEqual(s.regras, regrasEmVigor);
  assert.strictEqual(s.versao_regras, versaoAntes);
  assert.match(s.regras_agendadas, /Mensagem nova agendada/);
  await shot('monitor-agendamento.png');
  // Trocar de vista mostra as regras em vigor.
  await page.click('[data-acao="vista-vigor"]');
  await page.waitForFunction(() => /Em vigor/.test(document.querySelector('.vista-agendamento .ativo').textContent));
  await page.click('.regra:nth-child(2) [data-acao="editar"]');
  assert.notStrictEqual(await page.inputValue('#mensagem'), 'Mensagem nova agendada');
  await page.keyboard.press('Escape');
  // Cancelar (2 cliques) descarta o rascunho e devolve a publicação anterior.
  await page.click('[data-acao="cancelar-agendamento"]');
  await page.click('[data-acao="cancelar-agendamento"]');
  await page.waitForSelector('text=Agendamento cancelado');
  s = await page.evaluate(() => window.__instalacao.settings);
  assert.strictEqual(s.regras_agendadas, '');
  assert.strictEqual(s.agendamento, '');
  assert.strictEqual(s.regras, regrasEmVigor);
  assert.strictEqual(await page.evaluate(() => window.__registros.filter((r) => r.external_id === 'validador_publicacao')[0].custom_object_fields.ts), pubAntes);
  // Agendar de novo e aplicar agora.
  await page.click('details.agendar summary');
  await page.fill('#agendar-para', local(daqui2h));
  await page.click('[data-acao="agendar"]');
  await page.waitForSelector('.linha-publicacao.agendada');
  await page.click('.regra:nth-child(2) [data-acao="editar"]');
  await page.fill('#mensagem', 'Aplicada antes da hora');
  await page.click('#btn-salvar-regra');
  await page.waitForSelector('text=Regra salva');
  await page.click('[data-acao="aplicar-agendamento"]');
  await page.waitForSelector('text=Alterações aplicadas');
  s = await page.evaluate(() => window.__instalacao.settings);
  assert.match(s.regras, /Aplicada antes da hora/);
  assert.strictEqual(s.agendamento, '');
  assert.strictEqual(await page.evaluate(() => window.__registros.filter((r) => r.external_id === 'validador_publicacao')[0].custom_object_fields.ts), Number(s.versao_regras));
  await page.click('#abas [data-aba="auditoria"]');
  await page.selectOption('#aud-acao', '');
  await page.waitForFunction(() => /Aplicadas antes do horário/.test(document.body.innerText));
  assert.match(await page.textContent('.tabela.auditoria'), /nas alterações agendadas/);

  // ---- Pausar não apaga nada.
  await page.click('#abas [data-aba="painel"]');
  await page.click('[data-acao="pausar-log"]');
  await page.waitForSelector('text=pausado');
  assert.strictEqual(JSON.parse(await page.evaluate(() => window.__instalacao.settings.log)).ativo, false);
  assert.ok(!(await page.evaluate(() => window.__chamadas)).some((c) => /^DELETE/.test(c)));

  assert.deepStrictEqual(errosPagina, []);

  // ---- Horário do agendamento passou: ao abrir a tela, as agendadas viram as regras em vigor.
  const p2 = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await p2.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await p2.addInitScript(mock);
  await p2.addInitScript(() => {
    window.__objetoExiste = true;
    window.__instalacao.settings.log = JSON.stringify({ ativo: true, objeto: 'validador_log' });
    window.__instalacao.settings.regras_agendadas = '[{"id":"z1","tipo":"pedido","campos":[33669974881435],"mensagem":"Vinda do agendamento"}]';
    window.__instalacao.settings.agendamento = JSON.stringify({ para: 1700000000, por: 'Pamela Admin' });
  });
  await p2.goto('file://' + path.join(assets, 'admin.html'));
  await p2.waitForSelector('.regra');
  s = await p2.evaluate(() => window.__instalacao.settings);
  assert.match(s.regras, /Vinda do agendamento/);
  assert.strictEqual(s.versao_regras, '1700000000');
  assert.strictEqual(s.agendamento, '');
  assert.strictEqual(await p2.$('.linha-publicacao.agendada'), null);
  await browser.close();
  console.log('OK - painel, agentes, log e inconsistências passaram');
})().catch((e) => { console.error(e); process.exit(1); });
