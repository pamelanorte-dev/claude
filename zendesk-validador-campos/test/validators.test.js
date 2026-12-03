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
  falha('sku_quantidade', '-1');
  falha('sku_quantidade', '123456');
  falha('sku_quantidade', '123456-0');
  falha('sku_quantidade', 'ABC123-1');
  falha('sku_quantidade', '123456 - 1 unidade');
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
  assert.ok(validarSolicitante(null, {}, 1).ok, 'sem solicitante o próprio Zendesk cobra');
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
