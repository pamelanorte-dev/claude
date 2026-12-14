// Teste da tela de admin num navegador, com ZAFClient e API simulados.
// Rode com: node test/admin.e2e.js [pasta-para-screenshots]
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const assets = path.join(__dirname, '..', 'assets');
const pastaPrints = process.argv[2];

const mock = `
window.__instalacao = { settings: { regras: '[]', somente_alterados: true, avisar_ao_digitar: true } };
window.__puts = [];
window.__papel = window.__papel || 'admin';
var CAMPOS = [
  { id: 56148796469019, title: 'CEP', type: 'text', active: true },
  { id: 40101977451035, title: 'CEP', type: 'integer', active: true },
  { id: 54008927644443, title: 'Valor Item (R$): Valor total do(s) produto(s)', type: 'text', active: true },
  { id: 33669974881435, title: 'Pedido Filho', type: 'text', active: true },
  { id: 33670027501339, title: 'SKU - Item e Quantidade', type: 'textarea', active: true },
  { id: 11111, title: 'Motivo (lista)', type: 'tagger', active: true },
  { id: 22222, title: 'Campo antigo', type: 'text', active: false }
].concat(window.__camposExtras || []);
var FORMS = [
  { id: 900, name: 'Troca e Devolução', active: true, ticket_field_ids: [56148796469019, 33669974881435, 33670027501339] },
  { id: 901, name: 'Financeiro', active: true, ticket_field_ids: [54008927644443] }
];
window.ZAFClient = { init: function () { return {
  get: function () { return Promise.resolve({ currentUser: { role: window.__papel } }); },
  metadata: function () { return Promise.resolve({ installationId: 42, settings: {} }); },
  request: function (o) {
    if (o.url.indexOf('/ticket_fields') >= 0) return Promise.resolve({ ticket_fields: CAMPOS, next_page: null });
    if (o.url.indexOf('/ticket_forms') >= 0) return Promise.resolve({ ticket_forms: FORMS, next_page: null });
    if (o.url.indexOf('/groups') >= 0) return Promise.resolve({ groups: [
      { id: 10, name: 'Supervisão' }, { id: 20, name: 'Atendimento N1' }, { id: 30, name: 'Financeiro' }], next_page: null });
    if (o.url.indexOf('/custom_roles') >= 0) return Promise.resolve({ custom_roles: [{ id: 7, name: 'Líder de equipe' }], next_page: null });
    if (o.url === '/api/v2/apps/installations/42.json') {
      if (o.type === 'PUT') {
        var body = JSON.parse(o.data);
        window.__puts.push(body);
        Object.assign(window.__instalacao.settings, body.settings);
        return Promise.resolve(window.__instalacao);
      }
      return Promise.resolve(JSON.parse(JSON.stringify(window.__instalacao)));
    }
    if (o.url.indexOf('https://apis.redekasa.com/') === 0) {
      (window.__apiChamadas = window.__apiChamadas || []).push(o);
      return window.__apiResposta ? Promise.resolve(window.__apiResposta) : Promise.reject({ status: 401, statusText: 'Unauthorized' });
    }
    return Promise.reject({ statusText: 'URL inesperada ' + o.url });
  }
}; } };
`;

// Regras gravadas, sem o id gerado (que é conferido aqui).
async function lerSalvo(page) {
  const regras = JSON.parse(await page.evaluate(() => window.__instalacao.settings.regras));
  regras.forEach((r) => { assert.match(String(r.id), /^r[0-9a-z]+$/); delete r.id; });
  return regras;
}

async function abrir(browser, antes) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, deviceScaleFactor: 2 });
  await page.route('**/zaf_sdk.min.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  if (antes) await page.addInitScript(antes);
  await page.addInitScript(mock);
  page.on('dialog', (d) => { d.dismiss(); throw new Error('O app abriu uma janela do navegador (' + d.type() + '), que o Zendesk bloqueia.'); });
  page.on('pageerror', (e) => { throw e; });
  await page.goto('file://' + path.join(assets, 'admin.html'));
  return page;
}

(async () => {
  const browser = await chromium.launch();

  // Não-admin não vê a tela.
  const agente = await abrir(browser, 'window.__papel = "agent";');
  await agente.waitForSelector('text=Apenas administradores');
  await agente.close();

  const page = await abrir(browser);
  await page.waitForSelector('text=Nenhuma regra ainda');
  if (pastaPrints) await page.screenshot({ path: path.join(pastaPrints, 'admin-vazio.png') });

  const ids = () => page.$$eval('#lista-campos input', (os) => os.map((o) => o.value));
  const marcar = (id) => page.check('#lista-campos input[value="' + id + '"]');

  // Cria regra de CEP limitada ao formulário "Troca e Devolução".
  await page.click('#btn-nova');
  await page.check('#lista-forms input[value="900"]');
  assert.deepStrictEqual((await ids()).sort(), ['33669974881435', '33670027501339', '56148796469019'], 'só campos do formulário, sem listas nem inativos');
  await page.fill('#busca-campo', 'cep');
  assert.deepStrictEqual(await ids(), ['56148796469019']);
  await marcar('56148796469019');
  await page.selectOption('#tipo', 'cep');
  await page.click('#lista-status label:has(input[value="solved"])');
  await page.fill('#teste-valor', '-');
  assert.match(await page.textContent('#teste-resultado'), /Bloqueado/);
  await page.fill('#teste-valor', '01310-100');
  assert.match(await page.textContent('#teste-resultado'), /Aceito.*01310100/);
  if (pastaPrints) await page.screenshot({ path: path.join(pastaPrints, 'admin-editor.png') });
  // Botão "Salvar" do topo fica visível sem rolar a página.
  await page.evaluate(() => window.scrollTo(0, 0));
  const topo = page.locator('.painel > header button[type=submit]');
  assert.ok(await topo.isVisible());
  const caixa = await topo.boundingBox();
  assert.ok(caixa.y < 200, 'botão salvar deveria estar no topo, y=' + caixa.y);
  await topo.click();
  await page.waitForSelector('#editor', { state: 'hidden' });

  let salvo = await lerSalvo(page);
  assert.deepStrictEqual(salvo[0], {
    campos: [56148796469019], nomes: { 56148796469019: 'CEP' },
    tipo: 'cep', formatar: true, formularios: [900], status: ['solved']
  });

  // Uma regra para VÁRIOS campos: os dois CEPs + valor, com busca no meio.
  await page.click('#btn-nova');
  await page.fill('#busca-campo', 'cep');
  await marcar('56148796469019');
  await marcar('40101977451035');
  await page.fill('#busca-campo', 'pedido');
  // Os marcados continuam visíveis (no topo) mesmo buscando outra coisa.
  assert.deepStrictEqual(await ids(), ['56148796469019', '40101977451035', '33669974881435']);
  assert.match(await page.textContent('#campos-selecionados'), /2 campo/);
  await page.selectOption('#tipo', 'cep');
  await page.click('label:has([data-opcao="mascara"])');
  assert.match(await page.textContent('#aviso-campo'), /zeros à esquerda/);
  assert.match(await page.textContent('#aviso-campo'), /Já existe outra regra ativa para CEP/);
  if (pastaPrints) await page.screenshot({ path: path.join(pastaPrints, 'admin-multi.png') });
  await page.click('#btn-salvar-regra');
  await page.waitForSelector('#editor', { state: 'hidden' });
  salvo = await lerSalvo(page);
  assert.deepStrictEqual(salvo[1].campos, [56148796469019, 40101977451035]);
  assert.deepStrictEqual(salvo[1].camposNumericos, [40101977451035]);
  // No ticket: campo Texto recebe máscara, campo Numérico não.
  const { lerRegras } = require('../assets/validators.js');
  const porCampo = lerRegras(JSON.stringify([salvo[1]]));
  assert.deepStrictEqual(porCampo.map((r) => [r.campo, r.mascara]), [['56148796469019', true], ['40101977451035', false]]);
  assert.match(await page.textContent('.regra:nth-child(2)'), /2 campos/);

  // Editar mantém os campos marcados.
  await page.click('.regra:nth-child(2) [data-acao="editar"]');
  assert.deepStrictEqual(await page.$$eval('#lista-campos input:checked', (os) => os.map((o) => o.value)), ['56148796469019', '40101977451035']);
  await page.click('footer [data-acao="fechar"]');

  // Salvar sem campo marcado mostra erro.
  await page.click('#btn-nova');
  await page.click('#btn-salvar-regra');
  assert.match(await page.textContent('#erro-form'), /pelo menos um campo/);
  await page.click('footer [data-acao="fechar"]');

  // Regra de pedido aceitando prefixo R.
  await page.click('#btn-nova');
  await page.fill('#busca-campo', 'pedido');
  await marcar('33669974881435');
  await page.selectOption('#tipo', 'pedido');
  assert.strictEqual(await page.inputValue('[data-opcao="prefixos"]'), 'R');
  await page.fill('#teste-valor', 'R123');
  assert.match(await page.textContent('#teste-resultado'), /Aceito/);
  await page.fill('#teste-valor', 'Z123');
  assert.match(await page.textContent('#teste-resultado'), /Bloqueado/);
  // Exemplos e mensagem padrão seguem a configuração da regra.
  assert.strictEqual(await page.textContent('#exemplo-tipo'), 'Exemplos válidos: R12345678 · 12345678');
  await page.fill('[data-opcao="minDigitos"]', '6');
  await page.fill('[data-opcao="sufixos"]', 'A, B');
  assert.strictEqual(await page.textContent('#exemplo-tipo'), 'Exemplos válidos: R123456 · R123456A · 123456');
  assert.strictEqual(await page.getAttribute('#teste-valor', 'placeholder'), 'Ex.: R123456');
  assert.match(await page.getAttribute('#mensagem', 'placeholder'), /no fim: A, B/);
  await page.fill('#teste-valor', 'R123456B');
  assert.match(await page.textContent('#teste-resultado'), /Aceito/);
  await page.fill('#mensagem', 'Pedido: R + 6 números, com A ou B no fim.');
  await page.fill('#teste-valor', 'R123456C');
  assert.strictEqual(await page.textContent('#teste-resultado'), '✕ Bloqueado: Pedido: R + 6 números, com A ou B no fim.');
  await page.fill('#mensagem', '');
  await page.fill('[data-opcao="minDigitos"]', '');
  await page.fill('[data-opcao="sufixos"]', '');
  // Grupos e funções: vale para todos, exceto Supervisão e Líder de equipe; olhando o grupo do ticket.
  await page.click('label:has(input[name=gruposModo][value=exceto])');
  await page.click('label:has(input[name=grupoBase][value=ticket])');
  await page.fill('#busca-grupo', 'super');
  await page.check('#lista-grupos input[value="10"]');
  await page.click('label:has(input[name=funcoesModo][value=exceto])');
  await page.check('#lista-funcoes input[value="cr:7"]');
  assert.match(await page.textContent('#grupos-selecionados'), /NÃO vale quando o grupo do ticket/);
  assert.match(await page.textContent('#funcoes-selecionadas'), /ficam livres/);
  // Mensagem personalizada é limpa ao trocar o tipo.
  await page.fill('#mensagem', 'Informe o CEP sem letras');
  await page.selectOption('#tipo', 'cep');
  assert.strictEqual(await page.inputValue('#mensagem'), '');
  assert.match(await page.getAttribute('#mensagem', 'placeholder'), /Padrão: CEP/);
  await page.selectOption('#tipo', 'pedido');
  await page.fill('#mensagem', 'Pedido só com números');
  if (pastaPrints) await page.screenshot({ path: path.join(pastaPrints, 'admin-quem.png'), fullPage: true });
  await page.click('#btn-salvar-regra');
  await page.waitForSelector('#editor', { state: 'hidden' });
  salvo = await lerSalvo(page);
  const pedido = salvo[2];
  assert.deepStrictEqual([pedido.grupos, pedido.gruposModo, pedido.grupoBase, pedido.funcoes, pedido.funcoesModo, pedido.mensagem],
    [[10], 'exceto', 'ticket', ['cr:7'], 'exceto', 'Pedido só com números']);
  assert.match(await page.textContent('.regra:nth-child(3)'), /Exceto tickets do grupo Supervisão/);
  assert.match(await page.textContent('.regra:nth-child(3)'), /Exceto Líder de equipe/);
  // Regra sem grupos/funções não grava campos vazios.
  assert.strictEqual(salvo[0].gruposModo, undefined);
  assert.strictEqual(salvo[0].funcoes, undefined);

  // Regra do solicitante: sem lista de campos nem teste; vale "exceto Administrador".
  await page.click('#btn-nova');
  // Quem procura "solicitante" na lista de campos ganha o atalho para o tipo certo.
  await page.fill('#busca-campo', 'solici');
  await page.click('[data-acao="usar-solicitante"]');
  assert.strictEqual(await page.inputValue('#tipo'), 'solicitante_cliente');
  assert.ok(await page.isHidden('#bloco-campos'), 'lista de campos some');
  assert.ok(await page.isVisible('#info-solicitante'));
  assert.ok(await page.isHidden('#etapa-teste'));
  await page.click('label:has(input[name=funcoesModo][value=exceto])');
  await page.check('#lista-funcoes input[value="admin"]');
  if (pastaPrints) await page.screenshot({ path: path.join(pastaPrints, 'admin-solicitante.png'), fullPage: true });
  await page.click('#btn-salvar-regra');
  await page.waitForSelector('#editor', { state: 'hidden' });
  salvo = await lerSalvo(page);
  assert.deepStrictEqual(salvo[3], { campos: ['solicitante'], tipo: 'solicitante_cliente', formatar: false, funcoes: ['admin'], funcoesModo: 'exceto' });
  assert.match(await page.textContent('.regra:nth-child(4)'), /Solicitante deve ser o cliente.*Solicitante do ticket/);
  // Editar de novo continua sem campos e trocar para CEP não deixa "solicitante" marcado.
  await page.click('.regra:nth-child(4) [data-acao="editar"]');
  assert.ok(await page.isHidden('#bloco-campos'));
  await page.selectOption('#tipo', 'cep');
  assert.ok(await page.isVisible('#bloco-campos'));
  assert.deepStrictEqual(await page.$$eval('#lista-campos input:checked', (os) => os.length), 0);
  await page.click('footer [data-acao="fechar"]');

  // Desativa a primeira regra.
  await page.click('.regra:first-child .toggle span');
  await page.waitForFunction(() => JSON.parse(window.__instalacao.settings.regras)[0].ativo === false);
  if (pastaPrints) await page.screenshot({ path: path.join(pastaPrints, 'admin-lista.png'), fullPage: true });

  // Edição simultânea por outra pessoa é detectada.
  await page.evaluate(() => { window.__instalacao.settings.regras = '[]'; });
  await page.click('.regra:first-child [data-acao="excluir"]');
  assert.strictEqual(await page.textContent('.regra:first-child [data-acao="excluir"]'), 'Confirmar exclusão');
  await page.click('.regra:first-child [data-acao="excluir"]');
  await page.waitForSelector('.toast.erro');
  assert.match(await page.textContent('.toast'), /Outra pessoa alterou/);

  // As regras salvas pela tela são lidas pelo app do ticket (uma por campo).
  assert.strictEqual(lerRegras(JSON.stringify(salvo)).length, 5);

  // ---- Regra de negócio e dados bancários (campos reais de exemplo).
  const neg = await abrir(browser, `window.__camposExtras = [
    { id: 33402016095131, title: 'Motivo - Entrega', type: 'tagger', active: true, custom_field_options: [
      { name: 'Acompanhar entrega', value: 'ticket_field_categoria_entrega_acompanhar' },
      { name: 'Problemas durante a entrega', value: 'ticket_field_categoria_entrega_problemas_com_a_entrega' }] },
    { id: 33402390694939, title: 'Submotivo - Problemas durante a entrega', type: 'tagger', active: true, custom_field_options: [
      { name: 'Minha entrega está atrasada', value: 'ticket_field_problemas_com_entrega_minha_entrega_esta_atrasada' },
      { name: 'Produto avariado', value: 'ticket_field_problemas_com_entrega_avariado' }] },
    { id: 33462478650011, title: 'Canal de atendimento', type: 'tagger', active: true, custom_field_options: [{ name: 'Voz', value: 'voz' }] },
    { id: 35050138234907, title: 'Banco', type: 'tagger', active: true, custom_field_options: [{ name: '001 - BCO DO BRASIL S.A.', value: 'ticket_field_banco_001' }] },
    { id: 34955599429659, title: 'Agência / Dígito', type: 'text', active: true },
    { id: 34957059245083, title: 'Conta Corrente / Dígito', type: 'text', active: true }
  ];`);
  await neg.waitForSelector('#btn-nova');
  await neg.click('#btn-nova');
  await neg.click('label:has(input[value=negocio]) span');
  assert.ok(await neg.isVisible('#bloco-negocio'));
  assert.ok(await neg.isHidden('#bloco-campos'));
  assert.ok(await neg.isHidden('#bloco-tipo'));
  assert.ok(await neg.isHidden('#etapa-teste'));
  assert.strictEqual(await neg.textContent('#rotulo-status'), 'Bloquear quando o ticket for salvo como');
  // Sem nome e sem mensagem: não salva.
  await neg.click('#btn-salvar-regra');
  assert.match(await neg.textContent('#erro-form'), /nome/);
  await neg.fill('#nome-regra', 'Entrega atrasada não vai para Em espera');
  await neg.check('#lista-forms input[value="900"]', { force: true });
  // Condição 1: Motivo - Entrega é "Problemas durante a entrega".
  await neg.selectOption('#condicoes select[data-c=campo][data-k="0"]', '33402016095131');
  assert.deepStrictEqual(await neg.$$eval('#condicoes select[data-c=op][data-k="0"] option', (os) => os.map((o) => o.textContent)),
    ['é um destes', 'não é nenhum destes', 'está vazio', 'está preenchido']);
  await neg.check('#condicoes input[data-c=valor][data-k="0"][value="ticket_field_categoria_entrega_problemas_com_a_entrega"]', { force: true });
  // Condição 2: Submotivo é "Minha entrega está atrasada".
  await neg.click('[data-acao="add-condicao"]');
  await neg.selectOption('#condicoes select[data-c=campo][data-k="1"]', '33402390694939');
  await neg.check('#condicoes input[data-c=valor][data-k="1"][value="ticket_field_problemas_com_entrega_minha_entrega_esta_atrasada"]', { force: true });
  assert.match(await neg.textContent('#condicoes [data-c=escolhidas][data-k="1"]'), /1 opção marcada/);
  // Condição 3 (removida depois): Canal do ticket.
  await neg.click('[data-acao="add-condicao"]');
  await neg.selectOption('#condicoes select[data-c=campo][data-k="2"]', 'canal');
  assert.ok(await neg.isVisible('#condicoes input[data-c=valor][data-k="2"][value="novo"]'));
  await neg.click('#condicoes [data-acao="rem-condicao"][data-k="2"]');
  await neg.click('#lista-status label:has(input[value="hold"]) span');
  await neg.click('#btn-salvar-regra');
  assert.match(await neg.textContent('#erro-form'), /mensagem/);
  await neg.fill('#mensagem', 'Entrega atrasada não pode ficar Em espera.');
  if (pastaPrints) await neg.screenshot({ path: path.join(pastaPrints, 'admin-negocio.png'), fullPage: true });
  await neg.click('#btn-salvar-regra');
  await neg.waitForSelector('#editor', { state: 'hidden' });
  let salvoNeg = await lerSalvo(neg);
  assert.deepStrictEqual(salvoNeg[0], {
    tipo: 'bloqueio', nomeRegra: 'Entrega atrasada não vai para Em espera',
    condicoes: [
      { campo: 33402016095131, op: 'igual', valores: ['ticket_field_categoria_entrega_problemas_com_a_entrega'] },
      { campo: 33402390694939, op: 'igual', valores: ['ticket_field_problemas_com_entrega_minha_entrega_esta_atrasada'] }
    ],
    campos: [33402016095131, 33402390694939],
    nomes: { 33402016095131: 'Motivo - Entrega', 33402390694939: 'Submotivo - Problemas durante a entrega' },
    formatar: false, formularios: [900], status: ['hold'], mensagem: 'Entrega atrasada não pode ficar Em espera.'
  });
  const textoNeg = await neg.textContent('.regra:nth-child(1)');
  assert.match(textoNeg, /Regra de negócio.*Entrega atrasada não vai para Em espera/);
  assert.match(textoNeg, /Bloqueia quando Motivo - Entrega é Problemas durante a entrega e Submotivo - Problemas durante a entrega é Minha entrega está atrasada/);
  assert.match(textoNeg, /Ao salvar como Em espera/);

  // Editar de novo mantém o modo e as condições.
  await neg.click('.regra:nth-child(1) [data-acao="editar"]');
  assert.ok(await neg.isChecked('input[name=modoRegra][value=negocio]'));
  assert.strictEqual(await neg.$$eval('#condicoes .condicao', (cs) => cs.length), 2);
  await neg.click('footer [data-acao="fechar"]');

  // Ticket manual sem canal de atendimento.
  await neg.click('#btn-nova');
  await neg.click('label:has(input[value=negocio]) span');
  await neg.fill('#nome-regra', 'Ticket manual precisa de canal');
  await neg.selectOption('#condicoes select[data-c=campo][data-k="0"]', 'canal');
  await neg.check('#condicoes input[data-c=valor][data-k="0"][value="novo"]', { force: true });
  await neg.click('[data-acao="add-condicao"]');
  await neg.selectOption('#condicoes select[data-c=campo][data-k="1"]', '33462478650011');
  await neg.selectOption('#condicoes select[data-c=op][data-k="1"]', 'vazio');
  await neg.fill('#mensagem', 'Preencha o Canal de atendimento.');
  await neg.click('#btn-salvar-regra');
  await neg.waitForSelector('#editor', { state: 'hidden' });
  salvoNeg = await lerSalvo(neg);
  assert.deepStrictEqual(salvoNeg[1].condicoes, [{ campo: 'canal', op: 'igual', valores: ['novo'] }, { campo: 33462478650011, op: 'vazio' }]);
  assert.deepStrictEqual(salvoNeg[1].campos, [33462478650011]);
  assert.match(await neg.textContent('.regra:nth-child(2)'), /Canal do ticket é Ticket novo \(aberto pelo agente\) e Canal de atendimento está vazio/);

  // Dados bancários: os três campos são encontrados pelo nome; o teste usa a mesma regra do site.
  await neg.click('#btn-nova');
  await neg.selectOption('#tipo', 'dados_bancarios');
  assert.ok(await neg.isVisible('#bloco-banco'));
  assert.ok(await neg.isHidden('#bloco-campos'));
  assert.ok(await neg.isHidden('#bloquearEnchimento'));
  assert.deepStrictEqual(await Promise.all(['#banco-campo', '#agencia-campo', '#conta-campo'].map((s) => neg.inputValue(s))),
    ['35050138234907', '34955599429659', '34957059245083']);
  await neg.fill('#teste-banco-codigo', '341');
  await neg.fill('#teste-agencia', '1234');
  await neg.fill('#teste-conta', '123457');
  assert.strictEqual(await neg.textContent('#teste-resultado'), '✕ Bloqueado — Conta: Dígito da conta não corresponde ao número da conta/agência preenchido');
  await neg.fill('#teste-conta', '123451');
  assert.strictEqual(await neg.textContent('#teste-resultado'), '✓ Aceito (Itaú)');
  await neg.fill('#teste-conta', '4560');
  assert.strictEqual(await neg.textContent('#teste-resultado'), '✓ Aceito (Itaú) — será gravado como agência "1234" e conta "004560"');
  assert.match(await neg.textContent('#rotulo-formatar'), /Padronizar como o site/);
  // Limite de números da agência (padrão 5, como no site).
  await neg.fill('#teste-banco-codigo', '237');
  await neg.fill('#teste-agencia', '123456-0');
  await neg.fill('#teste-conta', '123456-0');
  assert.match(await neg.textContent('#teste-resultado'), /^✕ Bloqueado — Agência: A agência tem no máximo 5 números/);
  await neg.fill('#opcoes-tipo [data-opcao=maxDigitosAgencia]', '7');
  assert.match(await neg.textContent('#teste-resultado'), /Dígito da agência não corresponde/);
  await neg.fill('#opcoes-tipo [data-opcao=maxDigitosAgencia]', '');
  await neg.fill('#teste-banco-codigo', '341');
  await neg.fill('#teste-agencia', '1234');
  await neg.fill('#teste-conta', '4560');
  if (pastaPrints) await neg.screenshot({ path: path.join(pastaPrints, 'admin-banco.png'), fullPage: true });
  await neg.click('#btn-salvar-regra');
  await neg.waitForSelector('#editor', { state: 'hidden' });
  salvoNeg = await lerSalvo(neg);
  assert.deepStrictEqual(salvoNeg[2], {
    campos: [35050138234907, 34955599429659, 34957059245083], tipo: 'dados_bancarios', formatar: true,
    nomes: { 35050138234907: 'Banco', 34955599429659: 'Agência / Dígito', 34957059245083: 'Conta Corrente / Dígito' }
  });
  assert.match(await neg.textContent('.regra:nth-child(3)'), /Banco: Banco.*Agência: Agência \/ Dígito.*Conta: Conta Corrente \/ Dígito/);
  // O app do ticket lê as três regras: 1 + 1 + 3 (um item por campo bancário).
  assert.strictEqual(lerRegras(JSON.stringify(salvoNeg)).length, 5);
  if (pastaPrints) await neg.screenshot({ path: path.join(pastaPrints, 'admin-lista-negocio.png'), fullPage: true });

  // Solicitante como condição da regra de negócio (sem valores, sem campo personalizado).
  await neg.click('#btn-nova');
  await neg.click('label:has(input[value=negocio]) span');
  await neg.fill('#nome-regra', 'Solicitante é agente');
  await neg.selectOption('#condicoes select[data-c=campo][data-k="0"]', 'solicitante');
  assert.deepStrictEqual(await neg.$$eval('#condicoes select[data-c=op][data-k="0"] option', (os) => os.map((o) => o.value)),
    ['vazio', 'agente', 'proprio', 'cliente', 'preenchido']);
  await neg.selectOption('#condicoes select[data-c=op][data-k="0"]', 'agente');
  // OU: vazio ou agente, com a mesma mensagem.
  await neg.click('label:has(input[name=juncao][value=ou])');
  await neg.click('[data-acao="add-condicao"]');
  await neg.selectOption('#condicoes select[data-c=campo][data-k="1"]', 'solicitante');
  await neg.selectOption('#condicoes select[data-c=op][data-k="1"]', 'vazio');
  assert.strictEqual(await neg.textContent('#condicoes .condicao[data-k="1"] .cond-e'), 'ou');
  assert.match(await neg.textContent('#dica-juncao'), /pelo menos uma/);
  await neg.fill('#mensagem', 'O solicitante não pode ser um agente.');
  if (pastaPrints) await neg.screenshot({ path: path.join(pastaPrints, 'admin-solicitante-negocio.png'), fullPage: true });
  await neg.click('#btn-salvar-regra');
  await neg.waitForSelector('#editor', { state: 'hidden' });
  salvoNeg = await lerSalvo(neg);
  assert.deepStrictEqual(salvoNeg[3].condicoes, [{ campo: 'solicitante', op: 'agente' }, { campo: 'solicitante', op: 'vazio' }]);
  assert.strictEqual(salvoNeg[3].juncao, 'ou');
  assert.deepStrictEqual(salvoNeg[3].campos, []);
  assert.match(await neg.textContent('.regra:nth-child(4)'), /Solicitante é um agente ou admin ou Solicitante está vazio/);
  // Ao editar, a escolha OU volta marcada.
  await neg.click('.regra:nth-child(4) [data-acao="editar"]');
  assert.ok(await neg.isChecked('input[name=juncao][value=ou]'));
  await neg.keyboard.press('Escape');

  // Regra de negócio que só adiciona tag (deixa salvar), sem mensagem obrigatória.
  await neg.click('#btn-nova');
  await neg.click('label:has(input[value=negocio]) span');
  await neg.fill('#nome-regra', 'Marca entrega atrasada');
  await neg.selectOption('#condicoes select[data-c=campo][data-k="0"]', '33402016095131');
  await neg.check('#condicoes input[data-c=valor][data-k="0"][value="ticket_field_categoria_entrega_problemas_com_a_entrega"]', { force: true });
  assert.ok(await neg.isHidden('#linha-tags'));
  await neg.click('label:has(input[name=acao][value=tag])');
  assert.ok(await neg.isVisible('#linha-tags'));
  await neg.fill('#tags', 'Entrega Atrasada, validador');
  assert.strictEqual(await neg.textContent('#tags-previa'), 'Será adicionado: entrega_atrasada, validador');
  assert.match(await neg.textContent('#dica-mensagem'), /opcional/);
  if (pastaPrints) await neg.screenshot({ path: path.join(pastaPrints, 'admin-tag.png'), fullPage: true });
  await neg.click('#btn-salvar-regra');
  await neg.waitForSelector('#editor', { state: 'hidden' });
  salvoNeg = await lerSalvo(neg);
  assert.strictEqual(salvoNeg[4].acao, 'tag');
  assert.deepStrictEqual(salvoNeg[4].tags, ['entrega_atrasada', 'validador']);
  assert.match(await neg.textContent('.regra:nth-child(5)'), /Adiciona a tag entrega_atrasada, validador quando/);
  await neg.click('.regra:nth-child(5) [data-acao="editar"]');
  assert.ok(await neg.isChecked('input[name=acao][value=tag]'));
  assert.strictEqual(await neg.inputValue('#tags'), 'entrega_atrasada, validador');
  await neg.keyboard.press('Escape');
  await neg.close();

  // ---- Endereço pelo CEP: campos encontrados pelo nome, opções do Estado ligadas às UFs e consulta de teste.
  const end = await abrir(browser, `window.__camposExtras = [
    { id: 55081121505947, title: 'Rua', type: 'textarea', active: true },
    { id: 55080608953115, title: 'Bairro', type: 'text', active: true },
    { id: 55080530568859, title: 'Cidade', type: 'text', active: true },
    { id: 40102188842651, title: 'Estado', type: 'tagger', active: true, custom_field_options: [
      { name: 'Acre - AC', value: 'ticket_field_acre_ac' }, { name: 'Rio Grande do Norte - RN', value: 'ticket_field_rio_grande_do_norte_rn' }] },
    { id: 40101989024155, title: 'Rua', type: 'text', active: true },
    { id: 40101980440859, title: 'Cidade', type: 'text', active: true },
    { id: 55080634077595, title: 'Estado (UF)', type: 'text', active: true }
  ];`);
  await end.waitForSelector('#btn-nova');
  await end.click('#btn-nova');
  await end.selectOption('#tipo', 'endereco_cep');
  assert.ok(await end.isVisible('#bloco-endereco'));
  assert.ok(await end.isHidden('#bloco-campos'));
  assert.ok(await end.isVisible('#teste-api-linha'));
  assert.strictEqual(await end.inputValue('#end-cep'), '56148796469019');
  assert.strictEqual(await end.inputValue('#end-rua'), '55081121505947');
  assert.strictEqual(await end.inputValue('#end-estado'), '40102188842651');
  await end.fill('#opcoes-tipo [data-opcao=cabecalhoChave]', 'apikey');
  // Consulta de teste: sem acesso liberado no Kong mostra o erro e o que conferir.
  await end.fill('#teste-valor', '59124-480');
  await end.click('[data-acao="testar-api-cep"]');
  await end.waitForSelector('#teste-resultado.erro');
  assert.match(await end.textContent('#teste-resultado'), /erro 401.*Kong já liberou o Zendesk/);
  await end.evaluate(() => { window.__apiResposta = { data: { address: 'Rua Umuarama', neighborhood: 'Potengi', city: 'Natal', state: 'RN', zipcode: '59124480' }, errors: [] }; });
  await end.click('[data-acao="testar-api-cep"]');
  await end.waitForSelector('#teste-resultado.ok');
  assert.match(await end.textContent('#teste-resultado'), /Rua: Rua Umuarama · Bairro: Potengi · Cidade: Natal · Estado: RN \(opção da lista: ticket_field_rio_grande_do_norte_rn\)/);
  const ch = await end.evaluate(() => window.__apiChamadas[1]);
  assert.strictEqual(ch.url, 'https://apis.redekasa.com/support/user/v1/mm/address/by-zipcode/59124480');
  assert.deepStrictEqual(ch.headers, { apikey: '{{setting.chave_api_endereco}}' });
  // Segundo CEP, com os seus próprios campos.
  await end.click('[data-acao="add-endereco"]');
  assert.strictEqual(await end.$$eval('.grupo-endereco', (g) => g.length), 2);
  await end.selectOption('#end-cep-1', '40101977451035');
  await end.selectOption('#end-rua-1', '40101989024155');
  // Campo repetido em dois CEPs não é aceito.
  await end.selectOption('#end-cidade-1', '55080530568859');
  await end.click('#btn-salvar-regra');
  assert.match(await end.textContent('#erro-form'), /"Cidade" foi escolhido em mais de um lugar/);
  await end.selectOption('#end-cidade-1', '40101980440859');
  await end.selectOption('#end-estado-1', '55080634077595');
  // Remover e adicionar de novo mantém o que já foi escolhido no 1º CEP.
  await end.click('[data-acao="add-endereco"]');
  await end.click('[data-acao="rem-endereco"][data-k="2"]');
  assert.strictEqual(await end.inputValue('#end-rua'), '55081121505947');
  assert.strictEqual(await end.inputValue('#end-rua-1'), '40101989024155');
  if (pastaPrints) await end.screenshot({ path: path.join(pastaPrints, 'admin-endereco.png'), fullPage: true });
  await end.click('#btn-salvar-regra');
  await end.waitForSelector('#editor', { state: 'hidden' });
  const salvoEnd = await lerSalvo(end);
  assert.strictEqual(salvoEnd[0].tipo, 'endereco_cep');
  assert.deepStrictEqual(salvoEnd[0].campos, [56148796469019, 40101977451035]);
  assert.deepStrictEqual(salvoEnd[0].enderecos, [
    { cep: 56148796469019, rua: 55081121505947, bairro: 55080608953115, cidade: 55080530568859, estado: 40102188842651,
      opcoesEstado: { AC: 'ticket_field_acre_ac', RN: 'ticket_field_rio_grande_do_norte_rn' } },
    { cep: 40101977451035, rua: 40101989024155, cidade: 40101980440859, estado: 55080634077595 }
  ]);
  assert.deepStrictEqual(salvoEnd[0].camposNumericos, [40101977451035], 'CEP Numérico nunca recebe máscara');
  assert.strictEqual(salvoEnd[0].cabecalhoChave, 'apikey');
  assert.match(await end.textContent('.regra'), /preenche rua, bairro, cidade, estado/);
  const expandidas = lerRegras(JSON.stringify(salvoEnd));
  assert.strictEqual(expandidas.length, 2);
  assert.deepStrictEqual(expandidas[1].endereco, { rua: '40101989024155', cidade: '40101980440859', estado: '55080634077595' });
  // Ao editar, os dois CEPs voltam como foram salvos.
  await end.click('.regra [data-acao="editar"]');
  assert.strictEqual(await end.$$eval('.grupo-endereco', (g) => g.length), 2);
  assert.strictEqual(await end.inputValue('#end-estado-1'), '55080634077595');
  // Abrir e salvar sem mudar nada não pode alterar a regra.
  await end.click('#btn-salvar-regra');
  await end.waitForSelector('#editor', { state: 'hidden' });
  const resalvo = await lerSalvo(end);
  const semId = (x) => { const c = Object.assign({}, x); delete c.id; return c; };
  assert.deepStrictEqual(semId(resalvo[0]), semId(salvoEnd[0]), 'salvar de novo mudou a regra de endereço');
  await end.click('.regra [data-acao="editar"]');
  await end.click('footer [data-acao="fechar"]');
  await end.close();

  // ---- Preenchimento com condições (Acompanhar entrega): Data futura só quando Motivo = Acompanhar entrega.
  const ent = await abrir(browser, `window.__camposExtras = [
    { id: 33402016095131, title: 'Motivo - Entrega', type: 'tagger', active: true, custom_field_options: [
      { name: 'Acompanhar entrega', value: 'ticket_field_categoria_entrega_acompanhar' },
      { name: 'Problemas durante a entrega', value: 'ticket_field_categoria_entrega_problemas_com_a_entrega' }] },
    { id: 33462082762011, title: 'Novo prazo de entrega', type: 'date', active: true },
    { id: 36671382779931, title: 'Link de Rastreamento', type: 'text', active: true }
  ];`);
  await ent.waitForSelector('#btn-nova');
  await ent.click('#btn-nova');
  await ent.selectOption('#tipo', 'data');
  await ent.check('#lista-campos input[value="33462082762011"]', { force: true });
  assert.strictEqual(await ent.inputValue('#opcoes-tipo [data-opcao=periodo]'), 'futura');
  assert.ok(await ent.isVisible('#bloco-condicoes'));
  assert.match(await ent.textContent('#rotulo-condicoes'), /Só validar quando/);
  await ent.click('[data-acao="add-condicao"]');
  await ent.selectOption('#condicoes select[data-c=campo][data-k="0"]', '33402016095131');
  await ent.check('#condicoes input[data-c=valor][data-k="0"][value="ticket_field_categoria_entrega_acompanhar"]', { force: true });
  await ent.click('#lista-status label:has(input[value="hold"]) span');
  await ent.click('label:has(#validarAntigos) .trilho');
  await ent.fill('#mensagem', 'A nova data de entrega precisa ser futura.');
  if (pastaPrints) await ent.screenshot({ path: path.join(pastaPrints, 'admin-entrega.png'), fullPage: true });
  await ent.click('#btn-salvar-regra');
  await ent.waitForSelector('#editor', { state: 'hidden' });
  const salvoEnt = await lerSalvo(ent);
  assert.strictEqual(salvoEnt[0].tipo, 'data');
  assert.strictEqual(salvoEnt[0].periodo, 'futura');
  assert.strictEqual(salvoEnt[0].validarAntigos, true);
  assert.deepStrictEqual(salvoEnt[0].status, ['hold']);
  assert.deepStrictEqual(salvoEnt[0].condicoes, [{ campo: 33402016095131, op: 'igual', valores: ['ticket_field_categoria_entrega_acompanhar'] }]);
  assert.match(await ent.textContent('.regra'), /Só valida quando/);
  // O app do ticket aceita a regra.
  assert.strictEqual(lerRegras(JSON.stringify(salvoEnt)).length, 1);
  // Reabrir mostra a condição.
  await ent.click('.regra [data-acao="editar"]');
  assert.strictEqual(await ent.inputValue('#condicoes select[data-c=campo][data-k="0"]'), '33402016095131');
  await ent.click('#btn-salvar-regra');
  await ent.waitForSelector('#editor', { state: 'hidden' });
  assert.deepStrictEqual((await lerSalvo(ent))[0], salvoEnt[0], 'salvar de novo mudou a regra com condição');
  await ent.close();

  await browser.close();
  console.log('OK - tela de admin passou em todos os cenários');
})().catch((e) => { console.error(e); process.exit(1); });
