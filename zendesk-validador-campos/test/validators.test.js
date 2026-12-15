// Rode com: node --test test/
const test = require('node:test');
const assert = require('node:assert');
const { validar, lerRegras, aplicaAoContexto, mensagemPadrao } = require('../assets/validators.js');

function passa(tipo, valor, esperado, extra) {
  const r = validar(valor, Object.assign({ tipo }, extra));
  assert.ok(r.ok, `${tipo} deveria aceitar "${valor}" (erro: ${r.erro})`);
  if (esperado !== undefined) assert.strictEqual(r.valor, esperado);
}
function falha(tipo, valor, extra) {
  const r = validar(valor, Object.assign({ tipo }, extra));
  assert.ok(!r.ok, `${tipo} deveria recusar "${valor}" (normalizou para "${r.valor}")`);
}

test('cep', () => {
  passa('cep', '01310-100', '01310100');
  passa('cep', '01310100', '01310100');
  passa('cep', '01.310-100', '01310100');
  passa('cep', '01310100', '01310-100', { mascara: true });
  falha('cep', '1310100');
  falha('cep', '0131O-100'); // letra O no lugar de zero
  falha('cep', 'abc');
  falha('cep', '00000-000');
});

test('cpf / cnpj', () => {
  passa('cpf', '529.982.247-25', '52998224725');
  passa('cpf', '52998224725', '529.982.247-25', { mascara: true });
  falha('cpf', '529.982.247-24');
  falha('cpf', '111.111.111-11');
  falha('cpf', '5299822472a');
  passa('cnpj', '11.222.333/0001-81', '11222333000181');
  falha('cnpj', '11.222.333/0001-80');
  passa('cpf_cnpj', '52998224725');
  passa('cpf_cnpj', '11222333000181');
  falha('cpf_cnpj', '123456789');
});

test('telefone', () => {
  passa('telefone', '(11) 91234-5678', '11912345678');
  passa('telefone', '+5511912345678', '+5511912345678');
  passa('telefone', '1132345678', '1132345678');
  passa('telefone', '11912345678', '(11) 91234-5678', { mascara: true });
  falha('telefone', '11812345678'); // 11 dígitos sem 9
  falha('telefone', '912345678'); // sem DDD
  falha('telefone', '11 9123A-5678');
  falha('telefone', '01912345678'); // DDD começando com 0
});

test('moeda', () => {
  passa('moeda', '1500', '1500.00');
  passa('moeda', '1500,5', '1500.50');
  passa('moeda', '1.500,50', '1500.50');
  passa('moeda', '1500.50', '1500.50');
  passa('moeda', '1,500.50', '1500.50');
  passa('moeda', 'R$ 1.500,50', '1500.50');
  passa('moeda', '1.500', '1500.00');
  passa('moeda', '99.9', '99.90');
  passa('moeda', '1.500.000', '1500000.00');
  passa('moeda', '1500,5', '1.500,50', { mascara: true });
  falha('moeda', '15OO');
  falha('moeda', 'cem reais');
  falha('moeda', '10,999');
  falha('moeda', '-10');
  falha('moeda', '1,2,3');
  falha('moeda', '12.34.56');
  falha('moeda', '10', { minimo: 20 });
});

test('percentual', () => {
  passa('percentual', '15', '15');
  passa('percentual', '12,5%', '12.5');
  falha('percentual', '150');
  falha('percentual', 'dez');
});

test('pedido', () => {
  passa('pedido', '12345678', '12345678');
  passa('pedido', 'R12345678', 'R12345678');
  passa('pedido', 'r12345678', 'R12345678');
  falha('pedido', '12345678R');
  falha('pedido', 'Z12345678');
  falha('pedido', 'meli_123');
  falha('pedido', '1234 5678');
  passa('pedido', 'Z123', 'Z123', { prefixos: ['R', 'Z'] });
  falha('pedido', '123', { minDigitos: 6 });
});

test('sku_quantidade', () => {
  passa('sku_quantidade', '123456-1', '123456-1');
  passa('sku_quantidade', '123456789-2, 123456-1', '123456789-2,123456-1');
  passa('sku_quantidade', '123456-1\n654321-3', '123456-1,654321-3');
  // Espaço não é aceito como está: o app corrige sozinho e avisa (ajuste).
  const r = validar('123456 - 1', { tipo: 'sku_quantidade' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.valor, '123456-1');
  assert.match(r.ajuste, /Corrigido para 123456-1/);
  assert.strictEqual(validar('123456-1', { tipo: 'sku_quantidade' }).ajuste, undefined);
  assert.strictEqual(validar('123456-1, 654321-2', { tipo: 'sku_quantidade' }).ajuste, 'Tinha espaço. Corrigido para 123456-1,654321-2.');
  falha('sku_quantidade', '-1');
  falha('sku_quantidade', '123456');
  falha('sku_quantidade', '123456-0');
  falha('sku_quantidade', 'ABC123-1');
  falha('sku_quantidade', '123456 - 1 unidade');
  // Quantidade fracionada (ex.: 22.8 un.): ponto ou vírgula decimal, até 3 casas.
  passa('sku_quantidade', '989114765-22.8', '989114765-22.8');
  passa('sku_quantidade', '989114765-22,8', '989114765-22.8');
  passa('sku_quantidade', '123456-22.8,654321-1', '123456-22.8,654321-1');
  passa('sku_quantidade', '123456-1,654321-2', '123456-1,654321-2');
  falha('sku_quantidade', '123456-0.0');
  falha('sku_quantidade', '123456-1.2345');
  assert.match(validar('123456-22.8', { tipo: 'sku_quantidade', soInteira: true }).erro, /inteiro/);
  assert.strictEqual(validar('123456-2', { tipo: 'sku_quantidade', soInteira: true }).ok, true);
});

test('vazio e obrigatório', () => {
  passa('cep', '');
  falha('cep', '   ', { obrigatorio: true });
  passa('pedido', '-', '-', { permitirValores: ['-'] });
});

test('valores de enchimento ("-", n/a...) são bloqueados em qualquer tipo', () => {
  for (const tipo of ['cep', 'moeda', 'pedido', 'sku_quantidade', 'texto', 'telefone', 'cpf', 'regex']) {
    for (const v of ['-', ' - ', '--', '.', '/', 'n/a', 'NA', 'x', 'false', 'Não tem', 'sem']) {
      const r = validar(v, { tipo, padrao: '.*' });
      assert.ok(!r.ok, `${tipo} deveria recusar "${v}"`);
      assert.match(r.erro, /não é aceito/);
    }
  }
  passa('texto', 'Entregar na portaria');
  passa('moeda', '0', '0.00');
  // Dá pra desligar por regra, se algum campo precisar.
  passa('texto', '-', undefined, { bloquearEnchimento: false });
});

test('regra inativa é ignorada', () => {
  const r = lerRegras('[{"campo":1,"tipo":"cep","ativo":false},{"campo":2,"tipo":"cep"}]');
  assert.deepStrictEqual(r.map((x) => x.campo), ['2']);
  assert.strictEqual(lerRegras('[{"campo":1,"tipo":"cep","ativo":false}]', { incluirInativas: true }).length, 1);
});

test('mensagem customizada', () => {
  const r = validar('abc', { tipo: 'cep', mensagem: 'CEP errado!' });
  assert.strictEqual(r.erro, 'CEP errado!');
});

test('lerRegras', () => {
  const r = lerRegras('[{"campo": 123, "tipo": "cep"}]');
  assert.strictEqual(r[0].campo, '123');
  assert.strictEqual(r[0].formatar, true);
  assert.throws(() => lerRegras('[{"campo": 1, "tipo": "xpto"}]'), /tipo desconhecido/);
  assert.throws(() => lerRegras('{'), /JSON de regras inválido/);
  assert.throws(() => lerRegras('[{"tipo": "cep"}]'), /sem campos/);
  assert.throws(() => lerRegras('[{"campos": [], "tipo": "cep"}]'), /sem campos/);
});

test('regra com vários campos vira uma regra por campo', () => {
  const texto = JSON.stringify([{
    campos: [111, 222, 333], nomes: { 111: 'CEP Entrega', 222: 'CEP Fiscal' },
    tipo: 'cep', mascara: true, camposNumericos: [333], formularios: [9]
  }]);
  const r = lerRegras(texto);
  assert.deepStrictEqual(r.map((x) => x.campo), ['111', '222', '333']);
  assert.strictEqual(r[0].nome, 'CEP Entrega');
  assert.strictEqual(r[2].nome, undefined);
  assert.deepStrictEqual(r[1].formularios, [9]);
  assert.strictEqual(r[0].mascara, true);
  assert.strictEqual(r[2].mascara, false, 'campo Numérico não recebe máscara');
  // Agrupadas (tela de admin) mantém uma regra só.
  const g = lerRegras(texto, { agrupadas: true });
  assert.strictEqual(g.length, 1);
  assert.deepStrictEqual(g[0].campos, ['111', '222', '333']);
});

test('formato antigo (campo único) continua aceito', () => {
  const g = lerRegras('[{"campo": 5, "nome": "CEP", "tipo": "cep"}]', { agrupadas: true });
  assert.deepStrictEqual(g[0].campos, ['5']);
  assert.deepStrictEqual(g[0].nomes, { 5: 'CEP' });
  assert.strictEqual(g[0].campo, undefined);
});

test('regras de exemplo são válidas', () => {
  const regras = lerRegras(require('fs').readFileSync(require('path').join(__dirname, '..', 'regras-exemplo.json'), 'utf8'));
  assert.ok(regras.length > 10);
});

test('condições por grupo e função', () => {
  const agente = { grupos: ['10', '20'], funcoes: ['agent', 'cr:7'], grupoTicket: '30' };
  assert.ok(aplicaAoContexto({}, agente), 'sem condição vale para todos');
  assert.ok(aplicaAoContexto({ grupos: [20] }, agente));
  assert.ok(!aplicaAoContexto({ grupos: [99] }, agente));
  assert.ok(!aplicaAoContexto({ grupos: [10], gruposModo: 'exceto' }, agente), 'grupo liberado');
  assert.ok(aplicaAoContexto({ grupos: [99], gruposModo: 'exceto' }, agente));
  assert.ok(aplicaAoContexto({ grupos: [30], grupoBase: 'ticket' }, agente), 'grupo do ticket');
  assert.ok(!aplicaAoContexto({ grupos: [10], grupoBase: 'ticket' }, agente));
  assert.ok(!aplicaAoContexto({ grupos: [30], grupoBase: 'ticket' }, { grupos: [], funcoes: [] }), 'ticket sem grupo');
  assert.ok(aplicaAoContexto({ funcoes: ['cr:7'] }, agente));
  assert.ok(!aplicaAoContexto({ funcoes: ['admin'] }, agente));
  assert.ok(!aplicaAoContexto({ funcoes: ['cr:7'], funcoesModo: 'exceto' }, agente), 'função liberada');
  // Grupo E função precisam bater.
  assert.ok(!aplicaAoContexto({ grupos: [10], funcoes: ['admin'] }, agente));
  // Sem saber quem é o agente, a regra vale (não libera ninguém por engano).
  assert.ok(aplicaAoContexto({ grupos: [99] }, null));
  // Condições passam para cada campo da regra.
  const r = lerRegras(JSON.stringify([{ campos: [1, 2], tipo: 'cep', grupos: [10], gruposModo: 'exceto' }]));
  assert.deepStrictEqual(r[1].grupos, [10]);
  assert.strictEqual(r[1].gruposModo, 'exceto');
});

test('mensagem padrão por tipo', () => {
  assert.match(mensagemPadrao('cep'), /CEP/);
  assert.match(mensagemPadrao('pedido'), /pedido/);
  assert.strictEqual(mensagemPadrao('xpto'), '');
});

test('solicitante deve ser o cliente', () => {
  const { validarSolicitante } = require('../assets/validators.js');
  assert.ok(validarSolicitante({ id: 9, name: 'Maria', role: 'end-user' }, {}, 1).ok);
  assert.ok(!validarSolicitante({ id: 2, name: 'Bruno', role: 'agent' }, {}, 1).ok);
  assert.ok(!validarSolicitante({ id: 3, name: 'Chefe', role: 'admin' }, {}, 1).ok);
  assert.match(validarSolicitante({ id: 1, name: 'Ana', role: 'agent' }, {}, 1).erro, /como você \(Ana\)/);
  assert.ok(validarSolicitante({ id: 2, role: 'agent' }, { somenteProprioAgente: true }, 1).ok);
  assert.ok(!validarSolicitante({ id: 1, role: 'agent' }, { somenteProprioAgente: true }, 1).ok);
  // Sem solicitante o Zendesk põe o ticket no nome de quem abriu: bloqueia, a não ser que a regra aceite.
  assert.match(validarSolicitante(null, {}, 1).erro, /Preencha o solicitante com o cliente/);
  assert.match(validarSolicitante({}, { somenteProprioAgente: true }, 1).erro, /Preencha o solicitante/);
  assert.ok(validarSolicitante(null, { aceitarSemSolicitante: true }, 1).ok);
  assert.strictEqual(validarSolicitante({ id: 2, role: 'agent' }, { mensagem: 'X' }, 1).erro, 'X');
  // Regra salva sem campos vira o campo especial "solicitante" e nunca é padronizada.
  const r = lerRegras(JSON.stringify([{ tipo: 'solicitante_cliente' }]));
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].campo, 'solicitante');
  assert.strictEqual(r[0].formatar, false);
});

test('diagnóstico de inconsistências das regras', () => {
  const { diagnosticar } = require('../assets/saude.js');
  const amb = {
    campos: {
      1: { title: 'CEP', type: 'text', active: true },
      2: { title: 'CPF', type: 'integer', active: true },
      3: { title: 'Antigo', type: 'text', active: false },
      4: { title: 'Motivo', type: 'tagger', active: true },
      5: { title: 'Solto', type: 'text', active: true }
    },
    formularios: {
      900: { name: 'Troca', active: true, ticket_field_ids: [1, 2, 3, 4] },
      901: { name: 'Velho', active: false, ticket_field_ids: [5] }
    },
    grupos: { 10: { name: 'N1' } },
    funcoes: { admin: {}, agent: {} }
  };
  const regras = [
    { id: 'a', campos: [1, 99], nomes: { 99: 'CEP velho' }, tipo: 'cep' },   // 99 excluído
    { id: 'b', campos: [2], tipo: 'cpf' },                                   // numérico perde zero
    { id: 'c', campos: [3, 4], tipo: 'texto' },                              // desativado + tipo errado -> não valida nada
    { id: 'd', campos: [5], tipo: 'numero' },                                // fora dos formulários ativos
    { id: 'e', campos: [1], tipo: 'cep', formularios: [901] },               // só formulário desativado
    { id: 'f', campos: [1], tipo: 'cep', grupos: [77] },                     // grupo que não existe -> nunca aplica
    { id: 'g', campos: [1], tipo: 'moeda', minimo: 10, maximo: 5 },          // min > max + tipos diferentes no campo 1
    { id: 'h', campos: [1], tipo: 'cep', funcoes: ['cr:5'], funcoesModo: 'exceto' }, // função apagada (exceto: só aviso)
    { id: 'i', campos: [1], tipo: 'cep', ativo: false, grupos: [10] }        // inativa não entra em conflito
  ];
  const p = diagnosticar(regras, amb);
  const de = (i) => p.filter((x) => x.regra === i).map((x) => x.nivel + ':' + x.titulo);
  assert.ok(de(0).includes('erro:Campo excluído: CEP velho (99)'));
  assert.ok(de(1).some((t) => /^aviso:Campo Numérico/.test(t)));
  assert.ok(de(2).includes('aviso:Campo desativado: Antigo'));
  assert.ok(de(2).includes('erro:Tipo de campo incompatível: Motivo'));
  assert.ok(de(2).includes('erro:A regra não valida nenhum campo'));
  assert.ok(de(3).includes('aviso:Campo fora dos formulários: Solto'));
  assert.ok(de(4).includes('erro:A regra nunca é aplicada'));
  assert.ok(de(5).includes('erro:A regra nunca é aplicada'));
  assert.ok(de(6).includes('erro:Mínimo maior que o máximo'));
  assert.ok(de(6).some((t) => /Validações diferentes no mesmo campo: CEP/.test(t)));
  assert.ok(de(7).some((t) => /^aviso:Função não existe mais/.test(t)));
  assert.ok(!de(7).includes('erro:A regra nunca é aplicada'));
  // Regras repetidas (mesmo tipo e condições) são apontadas.
  assert.ok(de(5).every((t) => !/repetida/.test(t)));
  const rep = diagnosticar([{ campos: [1], tipo: 'cep' }, { campos: [1], tipo: 'cep' }], amb);
  assert.ok(rep.some((x) => x.regra === 1 && /Regra repetida/.test(x.titulo)));
  // Tudo certo: nenhuma inconsistência.
  assert.deepStrictEqual(diagnosticar([{ campos: [1], tipo: 'cep' }, { tipo: 'solicitante_cliente', campos: ['solicitante'] }], amb), []);
});

test('formato do valor não expõe o conteúdo', () => {
  const { formatoDoValor, chaveRegra } = require('../assets/validators.js');
  assert.strictEqual(formatoDoValor('8OO1O-000'), '9AA9A-999');
  assert.strictEqual(formatoDoValor('João 123'), 'AAAA 999');
  assert.strictEqual(chaveRegra({ id: 'r1', tipo: 'cep', campos: [1] }), 'r1');
  assert.strictEqual(chaveRegra({ tipo: 'cep', campos: [1, 2] }), 'cep:1,2');
});

// Os 28 casos do documento "Regra de validação de dados bancários — Carteira (reembolso)".
test('dados bancários: casos de teste do site', () => {
  const V = require('../assets/validators.js');
  const MSG = {
    digAgUm: 'O dígito da agência deve conter 1 dígito',
    proibido: 'Não insira dígito da agência',
    agConfere: 'Dígito da agência não corresponde ao número da agência preenchido',
    contaConfere: 'Dígito da conta não corresponde ao número da conta/agência preenchido',
    conta8: 'A conta corrente deve conter 8 números. Complete com zeros a esquerda se necessário.'
  };
  const casos = [
    [1, '001', '12343', '123455'], [2, '001', '1234', '123455', 'agencia', MSG.digAgUm],
    [3, '001', '12343', '123480'], [4, '001', '00060', '123455'], [5, '001', '00060', '123480'],
    [6, '001', '00140', '123480', 'conta', MSG.contaConfere], [7, '001', '12340', '123456', 'agencia', MSG.agConfere],
    [8, '001', '12343', '1234567890', 'conta', MSG.conta8],
    [9, '341', '1234', '123451'], [10, '341', '1234', '4560'], [11, '341', '12340', '123451'],
    [12, '341', '12345', '123451', 'agencia', MSG.proibido], [13, '341', '1234', '123457', 'conta', MSG.contaConfere],
    [14, '341', '00005', '123451', 'conta', MSG.contaConfere],
    [15, '237', '12343', '1234560'], [16, '237', '1234', '1234560'], [17, '237', '1234', '1234030'],
    [18, '237', '12340', '1234560', 'agencia', MSG.agConfere],
    [19, '041', '1234', '1234567896'], [20, '041', '1234', '1234567890', 'conta', MSG.contaConfere],
    [21, '033', '1234', '123456789'], [22, '033', '12345', '123456789', 'agencia', MSG.proibido],
    [23, '033', '1234', '12345678', 'conta', MSG.conta8],
    [24, '745', '1234', '12345678'], [25, '399', '1234', '1234567'], [26, '260', '12345', '12345678'],
    [27, '260', '0000', '12345678', 'agencia', 'Agência inválida'], [28, '260', '1234', '0', 'conta', 'Conta corrente inválida']
  ];
  for (const [n, banco, ag, conta, campo, erro] of casos) {
    // O banco vem da lista suspensa do Zendesk (tag "ticket_field_banco_001").
    const r = V.validarBanco('ticket_field_banco_' + banco, ag, conta);
    if (!campo) assert.ok(r.ok, `caso ${n} deveria passar: ${r.campo} ${r.erro}`);
    else assert.deepStrictEqual([r.ok, r.campo, r.erro], [false, campo, erro], `caso ${n}`);
  }
  // O agente pode digitar com traço, espaço e o "X" do BB ou "P" do Bradesco.
  assert.ok(V.validarBanco('001', '1234-3', '12345-5').ok);
  assert.ok(V.validarBanco('001', '1234 3', '1234-8X').ok);
  assert.ok(V.validarBanco('237', '1234', '123403-P').ok);
  assert.strictEqual(V.validarBanco('001', '12A43', '123455').campo, 'agencia');
  assert.deepStrictEqual(V.validarBanco('', '1234', '1').campo, 'banco');
  assert.deepStrictEqual(V.validarBanco('341', '', '1').erro, 'Campo obrigatório');
  assert.strictEqual(V.codigoDoBanco('ticket_field_banco_001'), '001');
  // Limites do site: agência até 5 números, conta até 13 (configuráveis na regra).
  assert.deepStrictEqual(V.validarBanco('237', '123456-0', '123456-0'),
    { ok: false, campo: 'agencia', erro: 'A agência tem no máximo 5 números (agência + dígito). Confira se não digitou a conta no lugar da agência.' });
  assert.strictEqual(V.validarBanco('260', '1234', '12345678901234').erro, 'A conta tem no máximo 13 números (conta + dígito).');
  assert.strictEqual(V.validarBanco('260', '1234', '1234567890123').ok, true);
  assert.strictEqual(V.validarBanco('260', '1234', '12345678', { maxDigitosConta: 6 }).erro, 'A conta tem no máximo 6 números (conta + dígito).');
  // Formato padronizado: só números, dígito colado no fim, zeros à esquerda como o site.
  const p = (b, a, c) => { const r = V.validarBanco(b, a, c); return [r.agencia, r.conta]; };
  assert.deepStrictEqual(p('341', '1234', '4560'), ['1234', '004560']);
  assert.deepStrictEqual(p('001', '1234-3', '12348-0'), ['12343', '000123480']);
  assert.deepStrictEqual(p('237', '12343', '1234560'), ['12343', '01234560']);
  assert.deepStrictEqual(p('033', '1234', '12345678-9'), ['1234', '123456789']);
  assert.deepStrictEqual(p('260', '12345', '12345678'), ['12345', '12345678']);
  // Padronizar de novo não muda nada (a integração separa igual ao site).
  assert.deepStrictEqual(p('341', '1234', '004560'), ['1234', '004560']);
  assert.deepStrictEqual(p('001', '12343', '000123480'), ['12343', '000123480']);
  assert.strictEqual(V.codigoDoBanco('1'), '001');
  assert.strictEqual(V.codigoDoBanco('237 - BCO BRADESCO S.A.'), '237');
});

test('regra de negócio: condições e leitura', () => {
  const V = require('../assets/validators.js');
  const regra = { condicoes: [
    { campo: '1', op: 'igual', valores: ['atrasada', 'extraviada'] },
    { campo: '2', op: 'vazio' },
    { campo: 'canal', op: 'igual', valores: ['novo'] }
  ] };
  assert.ok(V.condicoesAtendidas(regra, { 1: 'atrasada', 2: null }, 'novo'));
  assert.ok(!V.condicoesAtendidas(regra, { 1: 'atrasada', 2: 'email' }, 'novo'));
  assert.ok(!V.condicoesAtendidas(regra, { 1: 'outra', 2: '' }, 'novo'));
  assert.ok(!V.condicoesAtendidas(regra, { 1: 'atrasada', 2: '' }, 'email'));
  // Campo escondido ou fora do formulário: a condição não conta e a regra não bloqueia.
  assert.ok(!V.condicoesAtendidas(regra, { 1: 'atrasada', 2: null }, 'novo', { 1: true, 2: false }));
  assert.ok(V.condicoesAtendidas(regra, { 1: 'atrasada', 2: null }, 'novo', { 1: true, 2: true }));
  // Múltipla escolha (lista), caixa de seleção (booleano), "não é" e "contém".
  assert.ok(V.condicoesAtendidas({ condicoes: [{ campo: '3', op: 'igual', valores: ['b'] }] }, { 3: ['a', 'b'] }, 'web'));
  assert.ok(V.condicoesAtendidas({ condicoes: [{ campo: '4', op: 'vazio' }] }, { 4: false }, 'web'));
  assert.ok(V.condicoesAtendidas({ condicoes: [{ campo: '4', op: 'preenchido' }] }, { 4: true }, 'web'));
  assert.ok(V.condicoesAtendidas({ condicoes: [{ campo: '5', op: 'diferente', valores: ['x'] }] }, { 5: 'y' }, 'web'));
  assert.ok(V.condicoesAtendidas({ condicoes: [{ campo: '6', op: 'contem', valores: ['ATRAS'] }] }, { 6: 'Entrega atrasada' }, 'web'));
  // Canal do ticket.
  assert.strictEqual(V.canalDoTicket(true, null), 'novo');
  assert.strictEqual(V.canalDoTicket(false, { channel: 'email' }), 'email');
  assert.strictEqual(V.canalDoTicket(false, { channel: 'native_messaging' }), 'mensageria');
  assert.strictEqual(V.canalDoTicket(false, { channel: 'facebook' }), 'outro');

  // Leitura: vira uma regra só no app do ticket, com os campos das condições.
  const lidas = V.lerRegras(JSON.stringify([{ id: 'n1', tipo: 'bloqueio', nomeRegra: 'X', mensagem: 'Não pode',
    condicoes: [{ campo: 10, op: 'igual', valores: ['a'] }, { campo: 'canal', op: 'igual', valores: ['novo'] }, { campo: 10, op: 'preenchido' }] }]));
  assert.strictEqual(lidas.length, 1);
  assert.strictEqual(lidas[0].campo, 'regra:n1');
  assert.deepStrictEqual(lidas[0].camposCondicao, ['10']);
  assert.throws(() => V.lerRegras(JSON.stringify([{ tipo: 'bloqueio', condicoes: [{ campo: 1, op: 'vazio' }] }])), /mensagem/);
  assert.throws(() => V.lerRegras(JSON.stringify([{ tipo: 'bloqueio', mensagem: 'm', condicoes: [] }])), /pelo menos uma condição/);
  assert.throws(() => V.lerRegras(JSON.stringify([{ tipo: 'bloqueio', mensagem: 'm', condicoes: [{ campo: 1, op: 'igual' }] }])), /valor da condição 1/);
  // Só o status também vale (ex.: nunca deixar ir para Em espera neste formulário).
  assert.strictEqual(V.lerRegras(JSON.stringify([{ tipo: 'bloqueio', mensagem: 'm', status: ['hold'] }])).length, 1);
  // Dados bancários: três campos, com o papel de cada um.
  const banco = V.lerRegras(JSON.stringify([{ id: 'b', tipo: 'dados_bancarios', campos: [1, 2, 3] }]));
  assert.deepStrictEqual(banco.map((r) => r.papel), ['banco', 'agencia', 'conta']);
  assert.strictEqual(banco[0].formatar, true);
  assert.throws(() => V.lerRegras(JSON.stringify([{ tipo: 'dados_bancarios', campos: [1, 2] }])), /banco, agência e conta/);
});

test('inconsistências em regras de negócio e dados bancários', () => {
  const { diagnosticar } = require('../assets/saude.js');
  const campos = {
    10: { title: 'Motivo', type: 'tagger', active: true, custom_field_options: [{ name: 'Atrasada', value: 'atrasada' }] },
    20: { title: 'Banco', type: 'tagger', active: true },
    21: { title: 'Agência', type: 'text', active: true },
    22: { title: 'Conta', type: 'integer', active: true }
  };
  const p = diagnosticar([
    { tipo: 'bloqueio', mensagem: 'm', campos: [10, 99], condicoes: [
      { campo: 10, op: 'igual', valores: ['atrasada', 'sumiu'] }, { campo: 99, op: 'vazio' }, { campo: 'canal', op: 'igual', valores: ['novo'] }] },
    { tipo: 'dados_bancarios', campos: [20, 21, 22] }
  ], { campos });
  const titulos = p.map((x) => x.regra + ':' + x.titulo);
  assert.ok(titulos.includes('0:Opção que não existe mais em Motivo'), titulos);
  assert.ok(titulos.includes('0:Condição com campo excluído: Campo 99 (99)'), titulos);
  assert.ok(!titulos.some((t) => t.startsWith('0:Tipo de campo incompatível')), 'lista suspensa vale em condição');
  assert.ok(!titulos.some((t) => t.startsWith('1:Tipo de campo incompatível')), 'banco pode ser lista suspensa');
  assert.ok(titulos.includes('1:Campo Numérico com zeros à esquerda: Conta'), titulos);
});

test('pedido: letras aceitas no final', () => {
  const r = { tipo: 'pedido', prefixos: ['R'], sufixos: ['A', 'B'], minDigitos: 8, maxDigitos: 8 };
  assert.deepStrictEqual(validar('R12345678A', r), { ok: true, valor: 'R12345678A' });
  assert.deepStrictEqual(validar('12345678b', r), { ok: true, valor: '12345678B' });
  assert.ok(!validar('R12345678C', r).ok);
  assert.match(validar('R1234567A', r).erro, /pelo menos 8/);
  assert.ok(!validar('R12345678A', { tipo: 'pedido', prefixos: ['R'] }).ok, 'sem sufixos configurados, letra no fim é erro');
});

test('solicitante: condição de regra de negócio e mensagem do vazio', () => {
  const V = require('../assets/validators.js');
  const cond = (op, sol) => V.condicoesAtendidas({ condicoes: [{ campo: 'solicitante', op }] }, { solicitante: sol }, 'web', {});
  assert.ok(cond('vazio', null));
  assert.ok(!cond('vazio', { id: 1, papel: 'end-user' }));
  assert.ok(cond('agente', { id: 2, papel: 'agent' }));
  assert.ok(cond('agente', { id: 3, papel: 'end-user', proprio: true }));
  assert.ok(!cond('agente', { id: 4, papel: 'end-user' }));
  assert.ok(cond('proprio', { id: 5, papel: 'admin', proprio: true }));
  assert.ok(!cond('proprio', { id: 6, papel: 'admin' }));
  assert.ok(cond('cliente', { id: 7, papel: 'end-user' }));
  assert.ok(!cond('cliente', null));
  assert.strictEqual(V.validarSolicitante(null, { mensagemVazio: 'Escolha o cliente.' }, 1).erro, 'Escolha o cliente.');
  assert.throws(() => V.lerRegras(JSON.stringify([{ tipo: 'bloqueio', condicoes: [{ campo: 123, op: 'agente' }], mensagem: 'x' }])), /operador/);
  assert.throws(() => V.lerRegras(JSON.stringify([{ tipo: 'bloqueio', condicoes: [{ campo: 'solicitante', op: 'igual', valores: ['a'] }], mensagem: 'x' }])), /operador/);
});

test('regra de negócio: E e OU', () => {
  const V = require('../assets/validators.js');
  const conds = [{ campo: '1', op: 'vazio' }, { campo: '2', op: 'vazio' }];
  const vals = { 1: '', 2: 'x' };
  assert.ok(!V.condicoesAtendidas({ condicoes: conds }, vals, 'web', {}));
  assert.ok(V.condicoesAtendidas({ condicoes: conds, juncao: 'ou' }, vals, 'web', {}));
  assert.ok(!V.condicoesAtendidas({ condicoes: conds, juncao: 'ou' }, { 1: 'a', 2: 'b' }, 'web', {}));
  const lida = V.lerRegras(JSON.stringify([{ tipo: 'bloqueio', juncao: 'ou', condicoes: conds, mensagem: 'm' }]))[0];
  assert.strictEqual(lida.juncao, 'ou');
});

test('exemplo da regra segue a configuração', () => {
  const V = require('../assets/validators.js');
  assert.deepStrictEqual(V.exemploDaRegra({ tipo: 'pedido', prefixos: ['R'], sufixos: ['A'], minDigitos: 6 }), ['R123456', 'R123456A', '123456']);
  assert.deepStrictEqual(V.exemploDaRegra({ tipo: 'pedido', prefixos: [] }), ['12345678']);
  assert.deepStrictEqual(V.exemploDaRegra({ tipo: 'numero', minDigitos: 3 }), ['123']);
  assert.deepStrictEqual(V.exemploDaRegra({ tipo: 'moeda', maximo: 100 }), ['100,00']);
  assert.deepStrictEqual(V.exemploDaRegra({ tipo: 'cep' }), ['01310-100']);
});

test('só bloquear quando estiver vazio', () => {
  const r = { tipo: 'pedido', prefixos: ['R'], soVazio: true, mensagem: 'Preencha o pedido.' };
  assert.deepStrictEqual(validar('', r), { ok: false, erro: 'Preencha o pedido.' });
  assert.deepStrictEqual(validar('Zvfggfb', r), { ok: true, valor: 'Zvfggfb' });
  assert.ok(!validar('-', r).ok, '"-" conta como vazio');
  assert.strictEqual(validar('', { tipo: 'pedido', obrigatorio: true, mensagem: 'Sem letras.' }).erro, 'Campo obrigatório.');
});

test('tags da regra de negócio', () => {
  const V = require('../assets/validators.js');
  assert.deepStrictEqual(V.normalizarTags('Entrega Atrasada, ação-PJ; ação-PJ'), ['entrega_atrasada', 'acao-pj']);
  assert.deepStrictEqual(V.normalizarTags(['Entrega Atrasada', 'X']), ['entrega_atrasada', 'x']);
  const base = { tipo: 'bloqueio', condicoes: [{ campo: '1', op: 'vazio' }] };
  assert.strictEqual(V.lerRegras(JSON.stringify([Object.assign({ acao: 'tag', tags: ['a'] }, base)]))[0].acao, 'tag', 'só tag não exige mensagem');
  assert.throws(() => V.lerRegras(JSON.stringify([Object.assign({ acao: 'tag' }, base)])), /tag/);
  assert.throws(() => V.lerRegras(JSON.stringify([Object.assign({ acao: 'ambos', tags: ['a'] }, base)])), /mensagem/);
});

test('link (URL)', () => {
  const r = { tipo: 'url' };
  assert.deepStrictEqual(validar('https://rastreio.jadlog.com.br/abc?x=1', r), { ok: true, valor: 'https://rastreio.jadlog.com.br/abc?x=1' });
  assert.deepStrictEqual(validar('www.correios.com.br/rastreio', r), { ok: true, valor: 'https://www.correios.com.br/rastreio' });
  assert.ok(!validar('ver no sistema', r).ok);
  assert.ok(!validar('AB123456789BR', r).ok, 'código de rastreio sem link não é link');
  assert.ok(!validar('http://localhost/x', r).ok);
  assert.match(validar('http://site.com.br', { tipo: 'url', exigirHttps: true }).erro, /https/);
  const dom = { tipo: 'url', dominios: ['correios.com.br'] };
  assert.ok(validar('https://rastreamento.correios.com.br/x', dom).ok);
  assert.match(validar('https://bit.ly/x', dom).erro, /Sites aceitos: correios.com.br/);
});

test('data futura', () => {
  const r = { tipo: 'data', periodo: 'futura', hoje: '2026-12-14' };
  assert.deepStrictEqual(validar('2026-12-20', r), { ok: true, valor: '2026-12-20' }, 'campo de data do Zendesk fica igual');
  assert.deepStrictEqual(validar('5/1/2027', r), { ok: true, valor: '05/01/2027' });
  assert.match(validar('2026-12-14', r).erro, /depois de hoje/);
  assert.match(validar('10/12/2026', r).erro, /passado não serve/);
  assert.ok(validar('2026-12-14', Object.assign({}, r, { periodo: 'hojeOuFutura' })).ok);
  assert.match(validar('31/02/2027', r).erro, /não existe/);
  assert.match(validar('amanhã', r).erro, /DD\/MM\/AAAA/);
  assert.match(validar('2027-12-20', Object.assign({}, r, { maxDias: 90 })).erro, /90 dias/);
  assert.ok(validar('2020-01-01', { tipo: 'data' }).ok, 'sem período aceita qualquer data');
  const V = require('../assets/validators.js');
  assert.deepStrictEqual(V.exemploDaRegra(r), ['21/12/2026']);
});
