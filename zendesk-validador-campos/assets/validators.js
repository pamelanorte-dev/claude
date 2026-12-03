/*
 * Validadores de formato para campos de ticket.
 *
 * Cada validador recebe o valor digitado (string) e a regra, e devolve:
 *   { ok: true,  valor: <valor normalizado> }
 *   { ok: false, erro: <mensagem para o agente> }
 *
 * O arquivo funciona no navegador (window.Validadores) e no Node (testes).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Validadores = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function ok(valor) { return { ok: true, valor: valor }; }
  function erro(msg) { return { ok: false, erro: msg }; }

  function soDigitos(s) { return s.replace(/\D/g, ''); }

  // Aceita apenas dígitos e os separadores informados; qualquer letra reprova.
  function contemApenas(s, separadores) {
    var re = new RegExp('^[0-9' + separadores + ']*$');
    return re.test(s);
  }

  function todosIguais(d) { return /^(\d)\1*$/.test(d); }

  // ---------------------------------------------------------------- CEP
  function cep(v, regra) {
    if (!contemApenas(v, '\\s.\\-')) return erro('CEP deve conter apenas números (ex.: 01310-100).');
    var d = soDigitos(v);
    if (d.length !== 8) return erro('CEP deve ter 8 dígitos (ex.: 01310-100).');
    if (d === '00000000') return erro('CEP inválido.');
    return ok(regra.mascara ? d.slice(0, 5) + '-' + d.slice(5) : d);
  }

  // ------------------------------------------------------ CPF / CNPJ
  function cpfValido(d) {
    if (d.length !== 11 || todosIguais(d)) return false;
    for (var t = 9; t < 11; t++) {
      var soma = 0;
      for (var i = 0; i < t; i++) soma += Number(d[i]) * (t + 1 - i);
      var dv = (soma * 10) % 11 % 10;
      if (dv !== Number(d[t])) return false;
    }
    return true;
  }

  function cnpjValido(d) {
    if (d.length !== 14 || todosIguais(d)) return false;
    var pesos = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    for (var t = 12; t < 14; t++) {
      var soma = 0;
      var p = pesos.slice(13 - t);
      for (var i = 0; i < t; i++) soma += Number(d[i]) * p[i];
      var resto = soma % 11;
      var dv = resto < 2 ? 0 : 11 - resto;
      if (dv !== Number(d[t])) return false;
    }
    return true;
  }

  function mascaraCpf(d) { return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'); }
  function mascaraCnpj(d) { return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5'); }

  function cpf(v, regra) {
    if (!contemApenas(v, '\\s.\\-')) return erro('CPF deve conter apenas números.');
    var d = soDigitos(v);
    if (d.length !== 11) return erro('CPF deve ter 11 dígitos.');
    if (!cpfValido(d)) return erro('CPF inválido (dígito verificador não confere).');
    return ok(regra.mascara ? mascaraCpf(d) : d);
  }

  function cnpj(v, regra) {
    if (!contemApenas(v, '\\s.\\-/')) return erro('CNPJ deve conter apenas números.');
    var d = soDigitos(v);
    if (d.length !== 14) return erro('CNPJ deve ter 14 dígitos.');
    if (!cnpjValido(d)) return erro('CNPJ inválido (dígito verificador não confere).');
    return ok(regra.mascara ? mascaraCnpj(d) : d);
  }

  function cpfCnpj(v, regra) {
    if (!contemApenas(v, '\\s.\\-/')) return erro('CPF/CNPJ deve conter apenas números.');
    var d = soDigitos(v);
    if (d.length === 11) return cpf(v, regra);
    if (d.length === 14) return cnpj(v, regra);
    return erro('CPF/CNPJ deve ter 11 (CPF) ou 14 (CNPJ) dígitos.');
  }

  // ---------------------------------------------------------- Telefone
  function telefone(v, regra) {
    if (!contemApenas(v, '\\s()+.\\-')) return erro('Telefone deve conter apenas números (ex.: 11 91234-5678).');
    var d = soDigitos(v);
    var ddi = '';
    if ((d.length === 12 || d.length === 13) && d.indexOf('55') === 0) {
      ddi = '55';
      d = d.slice(2);
    }
    if (d.length !== 10 && d.length !== 11) return erro('Telefone deve ter DDD + número (10 ou 11 dígitos).');
    if (!/^[1-9][1-9]/.test(d)) return erro('DDD inválido.');
    if (d.length === 11 && d[2] !== '9') return erro('Celular com 11 dígitos deve começar com 9 após o DDD.');
    if (regra.mascara) {
      var corpo = d.length === 11
        ? '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7)
        : '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
      return ok(ddi ? '+55 ' + corpo : corpo);
    }
    return ok(ddi ? '+' + ddi + d : d);
  }

  // ---------------------------------------------------- Valor (moeda)
  // Aceita "1500", "1500,5", "1.500,50", "1500.50", "R$ 1.500,50".
  // Devolve no formato usado hoje nos tickets: ponto decimal, sem milhar ("1500.50").
  function interpretarNumero(v) {
    var s = v.replace(/^\s*R\$\s*/i, '').replace(/\s/g, '');
    var negativo = false;
    if (s[0] === '-') { negativo = true; s = s.slice(1); }
    if (!/^[0-9.,]+$/.test(s) || !/\d/.test(s)) return null;

    var ultVirg = s.lastIndexOf(',');
    var ultPonto = s.lastIndexOf('.');
    var inteiro, decimal;

    if (ultVirg >= 0 && ultPonto >= 0) {
      // Os dois aparecem: o último é o decimal, o outro é milhar.
      var sepDec = ultVirg > ultPonto ? ',' : '.';
      var sepMil = sepDec === ',' ? '.' : ',';
      var partes = s.split(sepDec);
      if (partes.length !== 2) return null;
      if (!new RegExp('^\\d{1,3}(\\' + sepMil + '\\d{3})*$').test(partes[0])) return null;
      inteiro = partes[0].split(sepMil).join('');
      decimal = partes[1];
    } else if (ultVirg >= 0 || ultPonto >= 0) {
      var sep = ultVirg >= 0 ? ',' : '.';
      var ps = s.split(sep);
      if (ps.length > 2) {
        // "1.500.000" -> só milhar
        if (!new RegExp('^\\d{1,3}(\\' + sep + '\\d{3})+$').test(s)) return null;
        inteiro = ps.join('');
        decimal = '';
      } else if (sep === '.' && /^\d{1,3}\.\d{3}$/.test(s)) {
        // "1.500" no padrão brasileiro é mil e quinhentos
        inteiro = ps.join('');
        decimal = '';
      } else {
        inteiro = ps[0] || '0';
        decimal = ps[1];
      }
    } else {
      inteiro = s;
      decimal = '';
    }
    if (!/^\d*$/.test(decimal)) return null;
    inteiro = inteiro.replace(/^0+(?=\d)/, '');
    return { negativo: negativo, inteiro: inteiro, decimal: decimal };
  }

  function moeda(v, regra) {
    var n = interpretarNumero(v);
    if (!n) return erro('Valor deve conter apenas números (ex.: 1500,90).');
    if (n.decimal.length > 2) return erro('Valor aceita no máximo 2 casas decimais.');
    if (n.negativo && !regra.permitirNegativo) return erro('Valor não pode ser negativo.');
    var dec = (n.decimal + '00').slice(0, 2);
    var num = Number(n.inteiro + '.' + dec);
    if (regra.minimo !== undefined && num < regra.minimo) return erro('Valor mínimo: ' + regra.minimo + '.');
    if (regra.maximo !== undefined && num > regra.maximo) return erro('Valor máximo: ' + regra.maximo + '.');
    if (regra.mascara) {
      var milhar = n.inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
      return ok((n.negativo ? '-' : '') + milhar + ',' + dec);
    }
    return ok((n.negativo ? '-' : '') + n.inteiro + '.' + dec);
  }

  // -------------------------------------------------------- Percentual
  function percentual(v, regra) {
    var s = v.replace(/%\s*$/, '');
    var n = interpretarNumero(s);
    if (!n || n.negativo) return erro('Percentual deve ser um número entre 0 e 100 (ex.: 15 ou 12,5).');
    if (n.decimal.length > 2) return erro('Percentual aceita no máximo 2 casas decimais.');
    var num = Number(n.inteiro + '.' + (n.decimal || '0'));
    var max = regra.maximo !== undefined ? regra.maximo : 100;
    if (num > max) return erro('Percentual não pode passar de ' + max + '%.');
    return ok(n.decimal ? n.inteiro + '.' + n.decimal : n.inteiro);
  }

  // ------------------------------------------------- Número do pedido
  // Só dígitos, com prefixo opcional de letra (padrão: "R").
  function pedido(v, regra) {
    var s = v.trim().toUpperCase();
    var prefixos = regra.prefixos || ['R'];
    var prefixo = '';
    for (var i = 0; i < prefixos.length; i++) {
      var p = String(prefixos[i]).toUpperCase();
      if (p && s.indexOf(p) === 0) { prefixo = p; s = s.slice(p.length); break; }
    }
    if (!/^\d+$/.test(s)) {
      var permitido = prefixos.length ? ' (letra permitida só no início: ' + prefixos.join(', ') + ')' : '';
      return erro('Número do pedido deve conter apenas números' + permitido + '.');
    }
    if (regra.minDigitos && s.length < regra.minDigitos) return erro('Número do pedido deve ter pelo menos ' + regra.minDigitos + ' dígitos.');
    if (regra.maxDigitos && s.length > regra.maxDigitos) return erro('Número do pedido deve ter no máximo ' + regra.maxDigitos + ' dígitos.');
    return ok(prefixo + s);
  }

  // --------------------------------------------- SKU e quantidade
  // Formato SKU-QTD, vários itens separados por vírgula: "123456-1,987654321-2".
  function skuQuantidade(v) {
    var originais = v.split(/[,;\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (!originais.length) return erro('Informe SKU-quantidade (ex.: 123456-1).');
    var itens = [];
    for (var i = 0; i < originais.length; i++) {
      var item = originais[i].replace(/\s/g, '');
      var m = /^(\d+)-(\d+)$/.exec(item);
      if (!m) return erro('Item "' + originais[i] + '" fora do padrão SKU-quantidade (ex.: 123456-1). Separe vários itens com vírgula.');
      if (Number(m[2]) < 1) return erro('Quantidade do item "' + originais[i] + '" deve ser maior que zero.');
      itens.push(item);
    }
    return ok(itens.join(','));
  }

  // ------------------------------------------------------ Genéricos
  function numero(v, regra) {
    var s = v.trim();
    if (!/^\d+$/.test(s)) return erro('Campo aceita apenas números.');
    if (regra.minDigitos && s.length < regra.minDigitos) return erro('Mínimo de ' + regra.minDigitos + ' dígitos.');
    if (regra.maxDigitos && s.length > regra.maxDigitos) return erro('Máximo de ' + regra.maxDigitos + ' dígitos.');
    return ok(s);
  }

  function email(v) {
    var s = v.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return erro('E-mail inválido.');
    return ok(s.toLowerCase());
  }

  // Texto livre: só barra valores de enchimento (tratado em validar) e tamanho.
  function texto(v, regra) {
    var s = v.trim();
    if (regra.minCaracteres && s.length < regra.minCaracteres) return erro('Mínimo de ' + regra.minCaracteres + ' caracteres.');
    if (regra.maxCaracteres && s.length > regra.maxCaracteres) return erro('Máximo de ' + regra.maxCaracteres + ' caracteres.');
    return ok(s);
  }

  function regex(v, regra) {
    if (!regra.padrao) return erro('Regra sem "padrao" configurado.');
    var re = new RegExp(regra.padrao, regra.flags || '');
    if (!re.test(v.trim())) return erro('Formato inválido.');
    return ok(v.trim());
  }

  var tipos = {
    cep: cep,
    cpf: cpf,
    cnpj: cnpj,
    cpf_cnpj: cpfCnpj,
    telefone: telefone,
    moeda: moeda,
    percentual: percentual,
    pedido: pedido,
    sku_quantidade: skuQuantidade,
    numero: numero,
    email: email,
    texto: texto,
    regex: regex,
    // Não valida texto: o app do ticket usa validarSolicitante() com os dados do solicitante.
    solicitante_cliente: function (v) { return ok(v); }
  };

  var CAMPO_SOLICITANTE = 'solicitante';

  /**
   * O solicitante do ticket precisa ser o cliente (usuário final), não um agente.
   *   solicitante = { id, name, email, role }  (role: 'end-user', 'agent', 'admin'…)
   *   regra.somenteProprioAgente: só bloqueia quando o solicitante é o agente logado
   *   agenteId: id do agente logado
   */
  function validarSolicitante(solicitante, regra, agenteId) {
    if (!solicitante || !solicitante.id) {
      return regra.obrigatorio ? erro(regra.mensagem || 'Informe o solicitante (o cliente).') : ok('');
    }
    var nome = solicitante.name || solicitante.email || ('Usuário ' + solicitante.id);
    var papel = String(solicitante.role || '').toLowerCase().replace('_', '-');
    var proprio = agenteId !== undefined && agenteId !== null && String(solicitante.id) === String(agenteId);
    var bloqueia = regra.somenteProprioAgente ? proprio : (proprio || (papel !== '' && papel !== 'end-user'));
    if (!bloqueia) return ok(nome);
    if (regra.mensagem) return erro(regra.mensagem);
    return erro(proprio
      ? 'O solicitante está como você (' + nome + '). Troque pelo cliente (usuário final).'
      : 'O solicitante (' + nome + ') é um agente. Troque pelo cliente (usuário final).');
  }

  // Descrição de cada tipo, usada na tela de admin.
  var descricoes = {
    cep: { nome: 'CEP', exemplo: '01310-100', opcoes: ['mascara'] },
    moeda: { nome: 'Valor (R$)', exemplo: '1.500,90', opcoes: ['mascara', 'minimo', 'maximo', 'permitirNegativo'] },
    percentual: { nome: 'Percentual', exemplo: '12,5', opcoes: ['maximo'] },
    cpf: { nome: 'CPF', exemplo: '529.982.247-25', opcoes: ['mascara'] },
    cnpj: { nome: 'CNPJ', exemplo: '11.222.333/0001-81', opcoes: ['mascara'] },
    cpf_cnpj: { nome: 'CPF ou CNPJ', exemplo: '52998224725', opcoes: ['mascara'] },
    telefone: { nome: 'Telefone', exemplo: '(11) 91234-5678', opcoes: ['mascara'] },
    pedido: { nome: 'Número do pedido', exemplo: 'R12345678', opcoes: ['prefixos', 'minDigitos', 'maxDigitos'] },
    sku_quantidade: { nome: 'SKU e quantidade', exemplo: '123456-1,987654321-2', opcoes: [] },
    numero: { nome: 'Somente números', exemplo: '123456', opcoes: ['minDigitos', 'maxDigitos'] },
    email: { nome: 'E-mail', exemplo: 'cliente@email.com', opcoes: [] },
    texto: { nome: 'Texto (só bloqueia "-", "n/a"…)', exemplo: 'Qualquer texto', opcoes: ['minCaracteres', 'maxCaracteres'] },
    regex: { nome: 'Expressão regular (avançado)', exemplo: '^[A-Z]{2}\\d{6}$', opcoes: ['padrao', 'flags'] },
    solicitante_cliente: { nome: 'Solicitante deve ser o cliente', exemplo: 'o solicitante é um usuário final, não um agente', opcoes: ['somenteProprioAgente'] }
  };

  // Valores que agentes usam para "preencher por preencher".
  var ENCHIMENTO = ['na', 'n/a', 'n.a', 'nao', 'não', 'nao tem', 'não tem', 'nao possui', 'não possui',
    'sem', 'nenhum', 'nenhuma', 'x', 'xx', 'xxx', 'null', 'nulo', 'undefined', 'false', 'none', 'teste'];

  function ehEnchimento(v) {
    var s = v.trim().toLowerCase();
    if (/^[^0-9a-zà-ú]+$/i.test(s)) return true; // só pontuação: "-", "--", ".", "/", "***"
    return ENCHIMENTO.indexOf(s) >= 0;
  }

  /**
   * Valida um valor contra uma regra.
   * Valor vazio só reprova quando a regra é obrigatória.
   */
  function validar(valor, regra) {
    var v = valor === null || valor === undefined ? '' : String(valor);
    if (regra.permitirValores && regra.permitirValores.indexOf(v.trim()) >= 0) return ok(v);
    if (!v.trim()) {
      return regra.obrigatorio ? erro('Campo obrigatório.') : ok(v);
    }
    if (regra.bloquearEnchimento !== false && ehEnchimento(v)) {
      return erro('"' + v.trim() + '" não é aceito. ' +
        (regra.obrigatorio ? 'Preencha com a informação correta.' : 'Se não tiver a informação, deixe o campo vazio.'));
    }
    var fn = tipos[regra.tipo];
    if (!fn) return erro('Tipo de validação desconhecido: ' + regra.tipo);
    var r = fn(v, regra);
    if (!r.ok && regra.mensagem) r.erro = regra.mensagem;
    return r;
  }

  /**
   * Lê o JSON de regras da configuração do app e aponta erros de configuração.
   */
  /**
   * Lê o JSON de regras e aponta erros de configuração.
   *
   * Uma regra pode valer para vários campos: { "campos": [id1, id2], "nomes": { "id1": "CEP" }, ... }
   * (o formato antigo { "campo": id, "nome": "..." } continua aceito).
   *
   * Por padrão devolve uma regra por campo (como o app do ticket usa), só com as ativas.
   * Opções: { agrupadas: true } mantém uma regra por item da lista (tela de admin);
   *         { incluirInativas: true } mantém as desativadas.
   */
  function lerRegras(texto, opcoesLeitura) {
    var op = opcoesLeitura || {};
    var lista;
    try {
      lista = JSON.parse(texto || '[]');
    } catch (e) {
      throw new Error('JSON de regras inválido: ' + e.message);
    }
    if (!Array.isArray(lista)) throw new Error('As regras devem ser uma lista ([ ... ]).');
    lista.forEach(function (r, i) {
      if (!r || typeof r !== 'object') throw new Error('Regra #' + (i + 1) + ' inválida.');
      if (!r.campos && r.campo) {
        r.campos = [r.campo];
        if (r.nome) { r.nomes = {}; r.nomes[String(r.campo)] = r.nome; }
      }
      delete r.campo;
      delete r.nome;
      if (r.tipo === 'solicitante_cliente') r.campos = [CAMPO_SOLICITANTE];
      if (!Array.isArray(r.campos) || !r.campos.length) throw new Error('Regra #' + (i + 1) + ' sem campos.');
      r.campos = r.campos.map(String);
      if (!tipos[r.tipo]) throw new Error('Regra #' + (i + 1) + ' com tipo desconhecido: "' + r.tipo + '". Tipos: ' + Object.keys(tipos).join(', '));
      if (r.tipo === 'regex') {
        try { new RegExp(r.padrao, r.flags || ''); } catch (e) { throw new Error('Regra #' + (i + 1) + ': regex inválida.'); }
      }
      if (r.tipo === 'solicitante_cliente') {
        // Regra do solicitante: não é um campo personalizado e não há valor para padronizar.
        r.campos = [CAMPO_SOLICITANTE];
        r.formatar = false;
        delete r.nomes;
        delete r.camposNumericos;
      }
      if (r.formatar === undefined) r.formatar = true;
    });
    if (!op.incluirInativas) lista = lista.filter(function (r) { return r.ativo !== false; });
    if (op.agrupadas) return lista;
    return expandir(lista);
  }

  // Identificador da regra usado no log. Regras antigas (sem id) usam tipo + campos.
  function chaveRegra(r) {
    return r.id ? String(r.id) : r.tipo + ':' + (r.campos || []).map(String).join(',');
  }

  // Formato do valor sem expor o conteúdo (LGPD): dígitos viram 9 e letras viram A. Ex.: "8OO1O-000" -> "9AA9A-999".
  function formatoDoValor(v) {
    return String(v === null || v === undefined ? '' : v).trim().slice(0, 40)
      .replace(/[0-9]/g, '9').replace(/[A-Za-zÀ-ÿ]/g, 'A');
  }

  // Uma regra por campo. Campos Numéricos/Decimais do Zendesk nunca recebem máscara.
  function expandir(lista) {
    var saida = [];
    lista.forEach(function (r) {
      r.campos.forEach(function (id) {
        var copia = {};
        Object.keys(r).forEach(function (k) {
          if (k !== 'campos' && k !== 'nomes' && k !== 'camposNumericos') copia[k] = r[k];
        });
        copia.campo = id;
        copia.regraId = chaveRegra(r);
        copia.nome = (r.nomes && r.nomes[id]) || undefined;
        if (r.camposNumericos && r.camposNumericos.map(String).indexOf(id) >= 0) copia.mascara = false;
        saida.push(copia);
      });
    });
    return saida;
  }

  /**
   * A regra vale para este agente/ticket?
   *   regra.grupos + regra.gruposModo ('somente' | 'exceto')
   *   regra.grupoBase: 'agente' (grupos do agente logado, padrão) ou 'ticket' (grupo atribuído ao ticket)
   *   regra.funcoes + regra.funcoesModo: 'admin', 'agent' ou 'cr:<id da função personalizada>'
   * contexto = { grupos: [ids], funcoes: [chaves], grupoTicket: id } ou null (desconhecido: aplica a regra).
   */
  function condicaoOk(ids, modo, valores) {
    if (!ids || !ids.length) return true;
    var alvo = ids.map(String);
    var tem = valores.some(function (v) { return alvo.indexOf(String(v)) >= 0; });
    return modo === 'exceto' ? !tem : tem;
  }

  function aplicaAoContexto(regra, contexto) {
    if (!contexto) return true;
    var grupos = regra.grupoBase === 'ticket'
      ? (contexto.grupoTicket ? [contexto.grupoTicket] : [])
      : (contexto.grupos || []);
    return condicaoOk(regra.grupos, regra.gruposModo, grupos) &&
      condicaoOk(regra.funcoes, regra.funcoesModo, contexto.funcoes || []);
  }

  // Mensagem padrão de erro de cada tipo (para mostrar como exemplo na tela de admin).
  function mensagemPadrao(tipo) {
    var exemplos = { cep: 'abc', moeda: 'abc', percentual: 'abc', cpf: 'abc', cnpj: 'abc', cpf_cnpj: 'abc',
      telefone: 'abc', pedido: 'abc', sku_quantidade: 'abc', numero: 'abc', email: 'abc', texto: '', regex: '' };
    if (!tipos[tipo] || !exemplos[tipo]) return '';
    var r = tipos[tipo](exemplos[tipo], { prefixos: ['R'] });
    return r.ok ? '' : r.erro;
  }

  return {
    validar: validar,
    validarSolicitante: validarSolicitante,
    chaveRegra: chaveRegra,
    formatoDoValor: formatoDoValor,
    CAMPO_SOLICITANTE: CAMPO_SOLICITANTE,
    lerRegras: lerRegras,
    aplicaAoContexto: aplicaAoContexto,
    mensagemPadrao: mensagemPadrao,
    ehEnchimento: ehEnchimento,
    descricoes: descricoes,
    tipos: Object.keys(tipos),
    _interno: { cpfValido: cpfValido, cnpjValido: cnpjValido, interpretarNumero: interpretarNumero }
  };
});
