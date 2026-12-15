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

  // ------------------------------------------------- Endereço pelo CEP
  // O CEP é conferido como na regra de CEP; a consulta à API e o preenchimento ficam no app do ticket.
  var URL_CEP_PADRAO = 'https://apis.redekasa.com/support/user/v1/mm/address/by-zipcode/{cep}';
  var UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
    'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

  // Lê a resposta da API de endereço: { data: { address, neighborhood, city, state, zipcode }, errors: [] }.
  function enderecoDaResposta(resp) {
    var d = resp && typeof resp === 'object' ? (resp.data !== undefined ? resp.data : resp) : null;
    if (Array.isArray(d)) d = d[0];
    if (!d || typeof d !== 'object') return { encontrado: false };
    var limpo = function (x) { return x === null || x === undefined ? '' : String(x).trim(); };
    var end = {
      encontrado: false,
      rua: limpo(d.address || d.street || d.logradouro),
      bairro: limpo(d.neighborhood || d.bairro),
      cidade: limpo(d.city || d.cidade || d.localidade),
      uf: limpo(d.state || d.uf).toUpperCase(),
      cep: limpo(d.zipcode || d.cep).replace(/\D/g, '')
    };
    end.encontrado = !!(end.cidade || end.rua || end.uf);
    return end;
  }

  // Valor do campo Estado: lista suspensa usa a opção da UF (ex.: "Rio Grande do Norte - RN"); texto recebe a UF.
  function valorDoEstado(uf, opcoesEstado) {
    if (!uf) return '';
    if (opcoesEstado && typeof opcoesEstado === 'object') return opcoesEstado[uf] || '';
    return uf;
  }

  // Liga cada UF à opção de uma lista suspensa de estados, pelo nome ("Acre - AC") ou pela tag ("..._ac").
  function opcoesDeEstado(opcoes) {
    var mapa = {};
    (opcoes || []).forEach(function (o) {
      var nome = String(o.name || ''), valor = String(o.value || '');
      var m = /(?:^|[\s\-(\/])([A-Za-z]{2})\)?\s*$/.exec(nome) || /_([a-z]{2})$/i.exec(valor) || /^([A-Za-z]{2})$/.exec(nome);
      var uf = m ? m[1].toUpperCase() : '';
      if (UFS.indexOf(uf) >= 0 && !mapa[uf]) mapa[uf] = valor;
    });
    return mapa;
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
  // Só dígitos, com prefixo opcional de letra (padrão: "R") e sufixo opcional (padrão: nenhum).
  // Os dígitos são contados sem as letras do início e do fim.
  function pedido(v, regra) {
    var s = v.trim().toUpperCase();
    var prefixos = regra.prefixos || ['R'];
    var prefixo = '';
    for (var i = 0; i < prefixos.length; i++) {
      var p = String(prefixos[i]).toUpperCase();
      if (p && s.indexOf(p) === 0) { prefixo = p; s = s.slice(p.length); break; }
    }
    var sufixos = (regra.sufixos || []).map(function (x) { return String(x).toUpperCase(); }).filter(Boolean)
      .sort(function (a, b) { return b.length - a.length; });
    var sufixo = '';
    for (var j = 0; j < sufixos.length; j++) {
      var q = sufixos[j];
      if (s.length > q.length && s.slice(-q.length) === q) { sufixo = q; s = s.slice(0, -q.length); break; }
    }
    if (!/^\d+$/.test(s)) {
      var onde = [];
      if (prefixos.length) onde.push('no início: ' + prefixos.join(', '));
      if (sufixos.length) onde.push('no fim: ' + (regra.sufixos || []).join(', '));
      var permitido = onde.length ? ' (letra permitida só ' + onde.join('; ') + ')' : '';
      return erro('Número do pedido deve conter apenas números' + permitido + '.');
    }
    if (regra.minDigitos && s.length < regra.minDigitos) return erro('Número do pedido deve ter pelo menos ' + regra.minDigitos + ' dígitos.');
    if (regra.maxDigitos && s.length > regra.maxDigitos) return erro('Número do pedido deve ter no máximo ' + regra.maxDigitos + ' dígitos.');
    return ok(prefixo + s + sufixo);
  }

  // --------------------------------------------- SKU e quantidade
  // Formato SKU-QTD, vários itens separados por vírgula: "123456-1,987654321-2".
  // Quantidade pode ser fracionada (ex.: 22.8 un., peso ou metragem): 123456-22.8 ou 123456-22,8 (vira 22.8).
  // Com regra.soInteira, só aceita quantidade inteira. Itens separados por ";" ou quebra de linha;
  // "," separa itens quando não é a vírgula decimal de uma quantidade (123456-1,654321-2).
  function skuQuantidade(v, regra) {
    regra = regra || {};
    var texto = regra.soInteira ? v : v.replace(/(-\s*\d+),(\d{1,3})(?=\s*($|[;\n]|,\s*\d+\s*-))/g, '$1.$2');
    var originais = texto.split(/[,;\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (!originais.length) return erro('Informe SKU-quantidade (ex.: 123456-1).');
    var itens = [];
    for (var i = 0; i < originais.length; i++) {
      var item = originais[i].replace(/\s/g, '');
      var m = (regra.soInteira ? /^(\d+)-(\d+)$/ : /^(\d+)-(\d+(?:\.\d{1,3})?)$/).exec(item);
      if (!m) {
        if (regra.soInteira && /^\d+-\d+[.,]\d+$/.test(item)) return erro('Quantidade do item "' + originais[i] + '" deve ser um número inteiro (ex.: 123456-2).');
        return erro('Item "' + originais[i] + '" fora do padrão SKU-quantidade (ex.: 123456-1 ou 123456-22.8). Separe vários itens com vírgula.');
      }
      if (!(Number(m[2]) > 0)) return erro('Quantidade do item "' + originais[i] + '" deve ser maior que zero.');
      itens.push(m[1] + '-' + m[2]);
    }
    var r = ok(itens.join(','));
    // Espaços não são aceitos (ex.: "123456 - 1"): o app corrige sozinho para "123456-1", mesmo sem "Padronizar ao salvar".
    if (/\s/.test(v.trim())) r.ajuste = 'Tinha espaço. Corrigido para ' + r.valor + '.';
    else if (texto !== v) r.ajuste = 'Vírgula decimal trocada por ponto: ' + r.valor + '.';
    return r;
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

  // Link (URL): http(s)://dominio.tld/… ; "www.…" ou "dominio.com/…" ganham https:// ao padronizar.
  function url(v, regra) {
    var s = v.trim();
    if (/\s/.test(s)) return erro('O link não pode ter espaços. Cole o link completo do rastreio.');
    var comProtocolo = /^https?:\/\//i.test(s) ? s : 'https://' + s.replace(/^\/+/, '');
    var m = comProtocolo.match(/^(https?):\/\/([^\/?#:]+)(:\d+)?([\/?#].*)?$/i);
    var host = m ? m[2].toLowerCase() : '';
    var hostOk = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host);
    if (!m || !hostOk) return erro('Link inválido. Cole o link completo (ex.: https://rastreio.transportadora.com.br/...).');
    if (regra.exigirHttps && m[1].toLowerCase() !== 'https') return erro('O link precisa começar com https://.');
    if (regra.dominios && regra.dominios.length) {
      var aceito = regra.dominios.some(function (d) {
        d = String(d).toLowerCase().replace(/^\*?\.?/, '');
        return host === d || host.slice(-(d.length + 1)) === '.' + d;
      });
      if (!aceito) return erro('Link de um site não aceito. Sites aceitos: ' + regra.dominios.join(', ') + '.');
    }
    return ok(comProtocolo);
  }

  // Data: aceita AAAA-MM-DD (campo de data do Zendesk) ou DD/MM/AAAA (campo de texto).
  //   regra.periodo: 'futura' (depois de hoje), 'hojeOuFutura', 'passada' (antes de hoje), 'hojeOuPassada' ou vazio (qualquer).
  //   regra.maxDias: no máximo N dias a partir de hoje (para datas futuras).  regra.hoje: só para testes.
  var NOMES_PERIODO = { futura: 'depois de hoje', hojeOuFutura: 'hoje ou uma data futura', passada: 'antes de hoje', hojeOuPassada: 'hoje ou uma data passada' };
  function data(v, regra) {
    var s = v.trim(), a, m, d, iso = false;
    var x = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (x) { a = +x[1]; m = +x[2]; d = +x[3]; iso = true; }
    else if ((x = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/))) { d = +x[1]; m = +x[2]; a = +x[3]; }
    else return erro('Data inválida. Use o formato DD/MM/AAAA.');
    var dt = new Date(a, m - 1, d);
    if (dt.getFullYear() !== a || dt.getMonth() !== m - 1 || dt.getDate() !== d) return erro('Data inválida: esse dia não existe.');
    var h = regra.hoje ? new Date(regra.hoje + 'T00:00:00') : new Date();
    var hoje = new Date(h.getFullYear(), h.getMonth(), h.getDate());
    var dias = Math.round((dt - hoje) / 86400000);
    var p = regra.periodo;
    var dentro = !p || (p === 'futura' && dias > 0) || (p === 'hojeOuFutura' && dias >= 0) ||
      (p === 'passada' && dias < 0) || (p === 'hojeOuPassada' && dias <= 0);
    if (!dentro) {
      return erro(p === 'futura' || p === 'hojeOuFutura'
        ? 'A data precisa ser ' + NOMES_PERIODO[p] + '. Data no passado não serve como nova data.'
        : 'A data precisa ser ' + NOMES_PERIODO[p] + '.');
    }
    if (regra.maxDias && dias > Number(regra.maxDias)) return erro('A data está longe demais: no máximo ' + regra.maxDias + ' dias a partir de hoje.');
    var dd = ('0' + d).slice(-2), mm = ('0' + m).slice(-2);
    return ok(iso ? s : dd + '/' + mm + '/' + a);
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
    endereco_cep: cep,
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
    url: url,
    data: data,
    texto: texto,
    regex: regex,
    // Não valida texto: o app do ticket usa validarSolicitante() com os dados do solicitante.
    solicitante_cliente: function (v) { return ok(v); },
    // Validados em conjunto pelo app do ticket: validarBanco() e condicoesAtendidas().
    dados_bancarios: function (v) { return ok(v); },
    bloqueio: function (v) { return ok(v); }
  };

  // ------------------------------------------------------------ dados bancários
  // Mesma regra da Carteira do site (reembolso): separação de número e dígito, zeros à esquerda,
  // regra própria de 7 bancos e cálculo do dígito verificador (BB, Bradesco, Itaú e Banrisul).

  var BANCOS = {
    '001': { nome: 'Banco do Brasil', conta: 8, digAg: 'obrigatorio', dv: 'bb' },
    '237': { nome: 'Bradesco', conta: 7, digAg: 'opcional', dv: 'bradesco' },
    '341': { nome: 'Itaú', conta: 5, digAg: 'zero', dv: 'itau' },
    '041': { nome: 'Banrisul', conta: 9, digAg: 'proibido', dv: 'banrisul' },
    '033': { nome: 'Santander', conta: 8, digAg: 'proibido' },
    '745': { nome: 'Citibank', conta: 7, digAg: 'proibido' },
    '399': { nome: 'HSBC', conta: 6, digAg: 'proibido', semDigConta: true }
  };
  var PADDING = { '001': 8, '237': 7, '341': 5 };

  var MSG_BANCO = {
    obrigatorio: 'Campo obrigatório',
    banco: 'Banco inválido',
    agencia: 'A agência deve conter 4 números. Complete com zeros a esquerda se necessário.',
    agenciaGen: 'Agência inválida',
    digAgUm: 'O dígito da agência deve conter 1 dígito',
    digAgProibido: 'Não insira dígito da agência',
    digAgGen: 'Dígito da agência inválido',
    contaGen: 'Conta corrente inválida',
    digConta: 'Dígito da conta corrente inválido',
    digAgConfere: 'Dígito da agência não corresponde ao número da agência preenchido',
    digContaConfere: 'Dígito da conta não corresponde ao número da conta/agência preenchido'
  };
  function msgConta(n) { return 'A conta corrente deve conter ' + n + ' números. Complete com zeros a esquerda se necessário.'; }

  // "ticket_field_banco_001", "001 - BCO DO BRASIL" ou "1" -> "001".
  function codigoDoBanco(valor) {
    var v = String(valor === null || valor === undefined ? '' : valor).trim();
    if (!v) return '';
    var m = /(\d{1,5})\D*$/.exec(v) || /(\d{1,5})/.exec(v);
    if (!m) return v;
    return m[1].length < 3 ? ('000' + m[1]).slice(-3) : m[1];
  }

  // Tira espaços, pontos, traços e barras. O dígito "X" (BB) ou "P" (Bradesco) só é aceito no fim.
  function limparNumeroBancario(v) {
    var s = String(v === null || v === undefined ? '' : v).replace(/[\s.\-\/]/g, '').toUpperCase();
    return { valor: s, valido: /^\d*[XP]?$/.test(s) };
  }

  function somaPesos(digitos, pesos) {
    var t = 0;
    for (var i = 0; i < digitos.length; i++) t += Number(digitos[i]) * pesos[i];
    return t;
  }
  function dvMod11(digitos, pesos, letra10) {
    var dv = 11 - (somaPesos(digitos, pesos) % 11);
    return dv === 10 ? letra10 : dv === 11 ? '0' : String(dv);
  }
  var CALCULO = {
    bb: {
      agencia: function (ag) { return dvMod11(ag, [5, 4, 3, 2], 'X'); },
      conta: function (ag, c) { return dvMod11(c, [9, 8, 7, 6, 5, 4, 3, 2], 'X'); }
    },
    bradesco: {
      agencia: function (ag) { return dvMod11(ag, [5, 4, 3, 2], 'P'); },
      conta: function (ag, c) {
        var resto = somaPesos(c, [2, 7, 6, 5, 4, 3, 2]) % 11;
        return resto === 0 ? '0' : resto === 1 ? 'P' : String(11 - resto);
      }
    },
    itau: {
      conta: function (ag, c) {
        var d = ag + c, t = 0;
        for (var i = 0; i < d.length; i++) {
          var p = Number(d[i]) * (i % 2 === 0 ? 2 : 1);
          t += p > 9 ? Math.floor(p / 10) + (p % 10) : p;
        }
        var m = t % 10;
        return m === 0 ? '0' : String(10 - m);
      }
    },
    banrisul: {
      conta: function (ag, c) {
        var resto = somaPesos(c, [3, 2, 4, 7, 6, 5, 4, 3, 2]) % 11;
        return resto === 0 ? '0' : resto === 1 ? '6' : String(11 - resto);
      }
    }
  };
  function dvConfere(informado, calculado, tipoDv) {
    var a = String(informado).toUpperCase(), b = String(calculado).toUpperCase();
    if (a === b) return true;
    return tipoDv === 'bradesco' && a === '0' && b === 'P'; // "P" digitado como 0
  }
  function soZeros(s) { return /^0*$/.test(s); }

  // Lista de erros na ordem da biblioteca br-bank-account-validator.
  function errosBancarios(banco, ag, digAg, conta, digConta) {
    var cfg = BANCOS[banco];
    var erros = [];
    function e(campo, msg) { erros.push({ campo: campo, erro: msg }); }
    if (!/^[0-9A-Z]{3,5}$/i.test(banco)) e('banco', MSG_BANCO.banco);
    var agOk, digAgOk, contaOk, digContaOk;
    if (cfg) {
      agOk = /^\d{4}$/.test(ag) && ag !== '0000';
      if (!agOk) e('agencia', MSG_BANCO.agencia);
      if (cfg.digAg === 'obrigatorio') digAgOk = /^[0-9X]$/.test(digAg);
      else if (cfg.digAg === 'opcional') digAgOk = digAg === '' || /^[0-9P]$/.test(digAg);
      else if (cfg.digAg === 'zero') digAgOk = digAg === '' || digAg === '0';
      else digAgOk = digAg === '';
      if (!digAgOk) e('agencia', cfg.digAg === 'obrigatorio' || cfg.digAg === 'opcional' ? MSG_BANCO.digAgUm : MSG_BANCO.digAgProibido);
      contaOk = new RegExp('^\\d{' + cfg.conta + '}$').test(conta) && (['001', '237', '341'].indexOf(banco) < 0 || !soZeros(conta));
      if (!contaOk) e('conta', msgConta(cfg.conta));
      digContaOk = cfg.semDigConta ? true : (cfg.dv === 'bb' ? /^[0-9X]$/ : cfg.dv === 'bradesco' ? /^[0-9P]$/ : /^\d$/).test(digConta);
      if (!digContaOk) e('conta', MSG_BANCO.digConta);
      var calc = cfg.dv && CALCULO[cfg.dv];
      if (calc && calc.agencia && agOk && digAgOk && digAg !== '' && !dvConfere(digAg, calc.agencia(ag), cfg.dv)) e('agencia', MSG_BANCO.digAgConfere);
      if (calc && calc.conta && contaOk && digContaOk && !dvConfere(digConta, calc.conta(ag, conta), cfg.dv)) e('conta', MSG_BANCO.digContaConfere);
    } else {
      if (!(/^\d{1,4}$/.test(ag) && !soZeros(ag))) e('agencia', MSG_BANCO.agenciaGen);
      if (!/^.?$/.test(digAg)) e('agencia', MSG_BANCO.digAgGen);
      if (!(/^\d{1,12}$/.test(conta) && !soZeros(conta))) e('conta', MSG_BANCO.contaGen);
      if (!/^.$/.test(digConta)) e('conta', MSG_BANCO.digConta);
    }
    return erros;
  }

  /**
   * Valida banco + agência + conta como o site.
   * Agência e conta vêm como o agente digita (dígito colado no fim; traço e espaço são ignorados).
   * Devolve { ok: true } ou { ok: false, campo: 'banco'|'agencia'|'conta', erro }.
   */
  // Limites do formulário do site: agência até 5 números (4 + dígito), conta até 13 (conta + dígito).
  var MAX_AGENCIA = 5, MAX_CONTA = 13;

  function validarBanco(valorBanco, valorAgencia, valorConta, opcoes) {
    var op = opcoes || {};
    var maxAg = Number(op.maxDigitosAgencia) || MAX_AGENCIA;
    var maxConta = Number(op.maxDigitosConta) || MAX_CONTA;
    var banco = codigoDoBanco(valorBanco);
    var agL = limparNumeroBancario(valorAgencia);
    var contaL = limparNumeroBancario(valorConta);
    if (!banco) return { ok: false, campo: 'banco', erro: MSG_BANCO.obrigatorio };
    if (!agL.valor) return { ok: false, campo: 'agencia', erro: MSG_BANCO.obrigatorio };
    if (!contaL.valor) return { ok: false, campo: 'conta', erro: MSG_BANCO.obrigatorio };
    if (!agL.valido) return { ok: false, campo: 'agencia', erro: 'Use só números na agência, com o dígito colado no fim (ex.: 12345).' };
    if (!contaL.valido) return { ok: false, campo: 'conta', erro: 'Use só números na conta, com o dígito colado no fim (ex.: 123455).' };
    if (agL.valor.length > maxAg) {
      return { ok: false, campo: 'agencia', erro: 'A agência tem no máximo ' + maxAg + ' números (agência + dígito). Confira se não digitou a conta no lugar da agência.' };
    }
    if (contaL.valor.length > maxConta) {
      return { ok: false, campo: 'conta', erro: 'A conta tem no máximo ' + maxConta + ' números (conta + dígito).' };
    }
    var a = agL.valor, c = contaL.valor;
    var bb = banco === '001';
    var ag = bb ? (a.length > 4 ? a.slice(0, -1) : a) : a.slice(0, 4);
    var digAg = a.length > 4 ? a.slice(-1) : '';
    var conta = c.slice(0, -1);
    var digConta = c.slice(-1);
    if (PADDING[banco] && conta.length < PADDING[banco]) conta = (new Array(PADDING[banco] + 1).join('0') + conta).slice(-PADDING[banco]);
    // Formato gravado quando "padronizar" está ligado: o mesmo que o formulário do site aceita (só números,
    // dígito colado no fim), com os zeros à esquerda que o site completa (BB 8, Bradesco 7, Itaú 5).
    // Separar de novo esse valor dá o mesmo resultado, então a integração lê igual ao site.
    var aceito = { ok: true, agencia: ag + digAg, conta: conta + digConta };
    var erros = errosBancarios(banco, ag, digAg, conta, digConta);
    if (!erros.length) return aceito;
    if (!bb) return { ok: false, campo: erros[erros.length - 1].campo, erro: erros[erros.length - 1].erro };
    // Banco do Brasil: o "X" é digitado como 0. Segunda tentativa trocando todo dígito 0 por X.
    if (digAg === '0' || digConta === '0') {
      var segunda = errosBancarios(banco, ag, digAg === '0' ? 'X' : digAg, conta, digConta === '0' ? 'X' : digConta);
      if (!segunda.length) return aceito;
    }
    return { ok: false, campo: erros[0].campo, erro: erros[0].erro };
  }

  // ------------------------------------------------------------ regras de negócio (bloqueio por condição)

  var CAMPO_CANAL = 'canal';
  var CANAIS = [
    ['novo', 'Ticket novo (aberto pelo agente)'],
    ['email', 'E-mail'],
    ['web', 'Web (formulário ou interface do agente)'],
    ['chat', 'Chat'],
    ['mensageria', 'Mensageria / WhatsApp'],
    ['voz', 'Telefone'],
    ['api', 'API / integração'],
    ['outro', 'Outro canal']
  ];
  // agente / proprio / cliente: só para a condição sobre o Solicitante.
  var OPERADORES = ['igual', 'diferente', 'vazio', 'preenchido', 'contem', 'agente', 'proprio', 'cliente'];

  // Canal do ticket a partir de ticket.via do Zendesk.
  function canalDoTicket(ehNovo, via) {
    if (ehNovo) return 'novo';
    var ch = String((via && (via.channel !== undefined ? via.channel : via)) || '').toLowerCase();
    var mapa = { email: 'email', mail: 'email', '4': 'email', web: 'web', web_form: 'web', web_service: 'api', api: 'api', '0': 'web', '5': 'api',
      chat: 'chat', '29': 'chat', native_messaging: 'mensageria', messaging: 'mensageria', whatsapp: 'mensageria', sunshine_conversations: 'mensageria',
      voice: 'voz', phone: 'voz', '44': 'voz', '45': 'voz', '46': 'voz' };
    return mapa[ch] || (ch ? 'outro' : 'web');
  }

  function textoDoValor(v) {
    if (v === null || v === undefined) return '';
    if (Array.isArray(v)) return v.join(',');
    return String(v);
  }
  function listaDoValor(v) {
    if (Array.isArray(v)) return v.map(String);
    var s = textoDoValor(v).trim();
    return s ? [s] : [];
  }

  /**
   * A situação descrita pela regra está acontecendo?  (todas as condições valem: "E")
   *   condicao = { campo: id | 'canal', op: 'igual'|'diferente'|'vazio'|'preenchido'|'contem', valores: [..] }
   *   valores = { idCampo: valor bruto do Zendesk }, canal = canalDoTicket(...)
   * Caixa de seleção: valores ["true"] ou ["false"].
   * visiveis (opcional) = { idCampo: true|false }: condição sobre campo escondido ou fora do formulário
   * não conta (o agente não tem como preencher nem ver esse campo), então a regra não bloqueia.
   */
  function condicaoAtendida(c, valores, canal, visiveis) {
    if (c.campo === CAMPO_SOLICITANTE) return condicaoSolicitante(c.op, valores[CAMPO_SOLICITANTE]);
    if (c.campo !== CAMPO_CANAL && visiveis && visiveis[String(c.campo)] === false) return false;
    var atual = c.campo === CAMPO_CANAL ? [canal] : listaDoValor(valores[String(c.campo)]);
    if (c.campo !== CAMPO_CANAL && typeof valores[String(c.campo)] === 'boolean') atual = [String(valores[String(c.campo)])];
    var alvo = (c.valores || []).map(String);
    var vazio = !atual.length || (atual.length === 1 && (atual[0] === '' || atual[0] === 'false' && typeof valores[String(c.campo)] === 'boolean'));
    switch (c.op) {
      case 'vazio': return vazio;
      case 'preenchido': return !vazio;
      case 'igual': return atual.some(function (v) { return alvo.indexOf(v) >= 0; });
      case 'diferente': return !atual.some(function (v) { return alvo.indexOf(v) >= 0; });
      case 'contem':
        var texto = atual.join(' ').toLowerCase();
        return alvo.some(function (a) { return a && texto.indexOf(a.toLowerCase()) >= 0; });
      default: return false;
    }
  }
  // juncao 'ou': basta uma condição acontecer; padrão 'e': todas precisam acontecer.
  function condicoesAtendidas(regra, valores, canal, visiveis) {
    var lista = regra.condicoes || [];
    var vale = function (c) { return condicaoAtendida(c, valores || {}, canal, visiveis); };
    if (regra.juncao === 'ou' && lista.length) return lista.some(vale);
    return lista.every(vale);
  }

  var CAMPO_SOLICITANTE = 'solicitante';

  /**
   * Condição sobre o Solicitante (regra de negócio).
   *   sol = { id, papel: 'end-user'|'agent'|'admin'|..., proprio: true se é o agente que está salvando }
   *   vazio: sem solicitante  ·  preenchido: tem solicitante  ·  agente: agente ou admin (inclui o próprio)
   *   proprio: é o agente que está salvando  ·  cliente: usuário final
   */
  function condicaoSolicitante(op, sol) {
    var tem = !!(sol && sol.id);
    var papel = tem ? String(sol.papel || '').toLowerCase().replace('_', '-') : '';
    var proprio = tem && !!sol.proprio;
    var agente = tem && (proprio || (papel !== '' && papel !== 'end-user'));
    switch (op) {
      case 'vazio': return !tem;
      case 'preenchido': return tem;
      case 'agente': return agente;
      case 'proprio': return proprio;
      case 'cliente': return tem && !agente;
      default: return false;
    }
  }

  /**
   * O solicitante do ticket precisa ser o cliente (usuário final), não um agente.
   *   solicitante = { id, name, email, role }  (role: 'end-user', 'agent', 'admin'…)
   *   regra.somenteProprioAgente: só bloqueia quando o solicitante é o agente logado
   *   agenteId: id do agente logado
   */
  function validarSolicitante(solicitante, regra, agenteId) {
    if (!solicitante || !solicitante.id) {
      // Sem solicitante, o Zendesk cria o ticket no nome de quem está abrindo (o agente).
      if (regra.aceitarSemSolicitante) return ok('');
      return erro(String(regra.mensagemVazio || '').trim() ||
        'Preencha o solicitante com o cliente (usuário final). Sem ele, o ticket fica no nome de quem está abrindo.');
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
    endereco_cep: { nome: 'Endereço pelo CEP (preenche rua, bairro, cidade e estado)', exemplo: '59124-480',
      opcoes: ['mascara', 'soPreencherVazios', 'permitirCepNaoEncontrado', 'cabecalhoChave', 'urlApi'] },
    moeda: { nome: 'Valor (R$)', exemplo: '1.500,90', opcoes: ['mascara', 'minimo', 'maximo', 'permitirNegativo'] },
    percentual: { nome: 'Percentual', exemplo: '12,5', opcoes: ['maximo'] },
    cpf: { nome: 'CPF', exemplo: '529.982.247-25', opcoes: ['mascara'] },
    cnpj: { nome: 'CNPJ', exemplo: '11.222.333/0001-81', opcoes: ['mascara'] },
    cpf_cnpj: { nome: 'CPF ou CNPJ', exemplo: '52998224725', opcoes: ['mascara'] },
    telefone: { nome: 'Telefone', exemplo: '(11) 91234-5678', opcoes: ['mascara'] },
    pedido: { nome: 'Número do pedido', exemplo: 'R12345678', opcoes: ['prefixos', 'sufixos', 'minDigitos', 'maxDigitos'] },
    sku_quantidade: { nome: 'SKU e quantidade', exemplo: '123456-1,987654321-22.8', opcoes: ['soInteira'] },
    numero: { nome: 'Somente números', exemplo: '123456', opcoes: ['minDigitos', 'maxDigitos'] },
    email: { nome: 'E-mail', exemplo: 'cliente@email.com', opcoes: [] },
    url: { nome: 'Link (URL)', exemplo: 'https://rastreio.transportadora.com.br/123', opcoes: ['exigirHttps', 'dominios'] },
    data: { nome: 'Data', exemplo: '25/12/2026', opcoes: ['periodo', 'maxDias'] },
    texto: { nome: 'Texto (só bloqueia "-", "n/a"…)', exemplo: 'Qualquer texto', opcoes: ['minCaracteres', 'maxCaracteres'] },
    regex: { nome: 'Expressão regular (avançado)', exemplo: '^[A-Z]{2}\\d{6}$', opcoes: ['padrao', 'flags'] },
    solicitante_cliente: { nome: 'Solicitante deve ser o cliente', exemplo: 'o solicitante está preenchido e é um usuário final, não um agente', opcoes: ['somenteProprioAgente', 'aceitarSemSolicitante', 'mensagemVazio'] },
    dados_bancarios: { nome: 'Dados bancários (banco, agência e conta)', exemplo: 'Banco 001, agência 12343, conta 123455', opcoes: ['maxDigitosAgencia', 'maxDigitosConta'] },
    bloqueio: { nome: 'Regra de negócio', exemplo: 'bloqueia o envio quando as condições acontecem', opcoes: [] }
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
      return regra.obrigatorio || regra.soVazio ? erro(regra.soVazio && regra.mensagem ? regra.mensagem : 'Campo obrigatório.') : ok(v);
    }
    if (regra.bloquearEnchimento !== false && ehEnchimento(v)) {
      return erro('"' + v.trim() + '" não é aceito. ' +
        (regra.obrigatorio ? 'Preencha com a informação correta.' : 'Se não tiver a informação, deixe o campo vazio.'));
    }
    // "Só bloquear quando estiver vazio": preenchido passa como está, sem conferir o formato
    // ("-", "n/a"… contam como vazio, se "Bloquear '-'…" estiver ligado).
    if (regra.soVazio) return ok(v);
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
      if (r.tipo === 'endereco_cep' && Array.isArray(r.enderecos)) {
        r.campos = r.enderecos.map(function (g) { return g && g.cep; }).filter(Boolean);
      }
      if (r.tipo !== 'bloqueio') {
        // Regras de preenchimento também podem ter condições ("só validar quando …").
        if (Array.isArray(r.condicoes) && r.condicoes.length) {
          r.condicoes = r.condicoes.filter(function (c) { return c && c.campo !== undefined && c.campo !== null && c.campo !== ''; });
          r.condicoes.forEach(function (c, k) {
            if (OPERADORES.indexOf(c.op) < 0) throw new Error('Regra #' + (i + 1) + ': condição ' + (k + 1) + ' com operador desconhecido.');
            c.campo = String(c.campo);
            var soDoSol = ['agente', 'proprio', 'cliente'].indexOf(c.op) >= 0;
            var serveSol = soDoSol || c.op === 'vazio' || c.op === 'preenchido';
            if (c.campo === CAMPO_SOLICITANTE ? !serveSol : soDoSol) throw new Error('Regra #' + (i + 1) + ': condição ' + (k + 1) + ' com operador que não serve para esse campo.');
            c.valores = (c.valores || []).map(String);
            if ((c.op === 'igual' || c.op === 'diferente' || c.op === 'contem') && !c.valores.length) {
              throw new Error('Regra #' + (i + 1) + ': escolha o valor da condição ' + (k + 1) + '.');
            }
          });
        }
        if (!Array.isArray(r.condicoes) || !r.condicoes.length) { delete r.condicoes; delete r.juncao; }
        else if (r.juncao !== 'ou') delete r.juncao;
        if (!r.validarAntigos) delete r.validarAntigos;
      }
      if (r.tipo === 'bloqueio') {
        if (!Array.isArray(r.condicoes)) r.condicoes = [];
        r.condicoes.forEach(function (c, k) {
          if (!c || c.campo === undefined || c.campo === null || c.campo === '') throw new Error('Regra #' + (i + 1) + ': condição ' + (k + 1) + ' sem campo.');
          if (OPERADORES.indexOf(c.op) < 0) throw new Error('Regra #' + (i + 1) + ': condição ' + (k + 1) + ' com operador desconhecido.');
          c.campo = String(c.campo);
          var soDoSolicitante = ['agente', 'proprio', 'cliente'].indexOf(c.op) >= 0;
          var serveAoSolicitante = soDoSolicitante || c.op === 'vazio' || c.op === 'preenchido';
          if (c.campo === CAMPO_SOLICITANTE ? !serveAoSolicitante : soDoSolicitante) {
            throw new Error('Regra #' + (i + 1) + ': condição ' + (k + 1) + ' com operador que não serve para esse campo.');
          }
          c.valores = (c.valores || []).map(String);
          if ((c.op === 'igual' || c.op === 'diferente' || c.op === 'contem') && !c.valores.length) {
            throw new Error('Regra #' + (i + 1) + ': escolha o valor da condição ' + (k + 1) + '.');
          }
        });
        if (!r.condicoes.length && !(r.status && r.status.length)) {
          throw new Error('Regra #' + (i + 1) + ': adicione pelo menos uma condição.');
        }
        // acao: 'bloquear' (padrão) · 'tag' (só adiciona as tags e deixa salvar) · 'ambos' (bloqueia e adiciona as tags).
        if (r.acao !== 'tag' && r.acao !== 'ambos') delete r.acao;
        r.tags = normalizarTags(r.tags);
        if (!r.tags.length) delete r.tags;
        if ((r.acao === 'tag' || r.acao === 'ambos') && !r.tags) throw new Error('Regra #' + (i + 1) + ': informe a tag que será adicionada ao ticket.');
        if (r.acao !== 'tag' && !String(r.mensagem || '').trim()) throw new Error('Regra #' + (i + 1) + ': escreva a mensagem que o agente vai ver.');
        var vistos = {};
        r.campos = r.condicoes.map(function (c) { return c.campo; }).filter(function (id) {
          if (id === CAMPO_CANAL || id === CAMPO_SOLICITANTE || vistos[id]) return false;
          vistos[id] = true;
          return true;
        });
        r.formatar = false;
        if (r.juncao !== 'ou') delete r.juncao;
        delete r.camposNumericos;
      } else if (!Array.isArray(r.campos) || !r.campos.length) throw new Error('Regra #' + (i + 1) + ' sem campos.');
      if (r.tipo === 'endereco_cep') {
        // Formato antigo (um CEP): { campos: [cep], endereco: {...}, opcoesEstado } -> enderecos: [{ cep, ... }].
        if (!Array.isArray(r.enderecos)) {
          r.enderecos = [Object.assign({ cep: (r.campos || [])[0] }, r.endereco || {}, r.opcoesEstado ? { opcoesEstado: r.opcoesEstado } : {})];
        }
        delete r.endereco;
        delete r.opcoesEstado;
        var vistosCep = {};
        r.enderecos.forEach(function (g, k) {
          var onde = r.enderecos.length > 1 ? ' (CEP ' + (k + 1) + ')' : '';
          if (!g || !g.cep) throw new Error('Regra #' + (i + 1) + ': escolha o campo do CEP' + onde + '.');
          if (vistosCep[String(g.cep)]) throw new Error('Regra #' + (i + 1) + ': o mesmo campo de CEP aparece duas vezes.');
          vistosCep[String(g.cep)] = true;
          if (!PAPEIS_ENDERECO.some(function (p) { return g[p]; })) {
            throw new Error('Regra #' + (i + 1) + ': escolha pelo menos um campo para preencher (rua, bairro, cidade ou estado)' + onde + '.');
          }
        });
        r.campos = r.enderecos.map(function (g) { return g.cep; });
        if (r.urlApi && String(r.urlApi).indexOf('{cep}') < 0) throw new Error('Regra #' + (i + 1) + ': o endereço da API precisa ter {cep} no lugar do CEP.');
      }
      if (r.tipo === 'dados_bancarios') {
        if (r.campos.length !== 3) throw new Error('Regra #' + (i + 1) + ': escolha os campos de banco, agência e conta.');
        delete r.camposNumericos;
      }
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

  var PAPEIS_BANCO = ['banco', 'agencia', 'conta'];
  var PAPEIS_ENDERECO = ['rua', 'bairro', 'cidade', 'estado'];

  // Uma regra por campo. Campos Numéricos/Decimais do Zendesk nunca recebem máscara.
  // Regra de negócio vira uma só (campo "regra:<id>"); dados bancários guardam os três campos juntos.
  function expandir(lista) {
    var saida = [];
    lista.forEach(function (r) {
      if (r.tipo === 'bloqueio') {
        var unica = {};
        Object.keys(r).forEach(function (k) { if (k !== 'campos' && k !== 'nomes') unica[k] = r[k]; });
        unica.regraId = chaveRegra(r);
        unica.campo = 'regra:' + unica.regraId;
        unica.camposCondicao = r.campos.slice();
        saida.push(unica);
        return;
      }
      r.campos.forEach(function (id, posicao) {
        var copia = {};
        Object.keys(r).forEach(function (k) {
          if (k !== 'campos' && k !== 'nomes' && k !== 'camposNumericos') copia[k] = r[k];
        });
        copia.campo = id;
        copia.regraId = chaveRegra(r);
        if (r.condicoes) {
          var vistosC = {};
          copia.camposCondicao = r.condicoes.map(function (c) { return c.campo; }).filter(function (cid) {
            if (cid === CAMPO_CANAL || cid === CAMPO_SOLICITANTE || vistosC[cid]) return false;
            vistosC[cid] = true;
            return true;
          });
        }
        copia.nome = (r.nomes && r.nomes[id]) || undefined;
        if (r.camposNumericos && r.camposNumericos.map(String).indexOf(id) >= 0) copia.mascara = false;
        if (r.tipo === 'endereco_cep') {
          // Cada CEP preenche os seus próprios campos de endereço.
          var g = (r.enderecos || []).filter(function (x) { return String(x.cep) === String(id); })[0] || {};
          copia.endereco = {};
          PAPEIS_ENDERECO.forEach(function (p) { if (g[p]) copia.endereco[p] = String(g[p]); });
          copia.opcoesEstado = g.opcoesEstado;
          delete copia.enderecos;
        }
        if (r.tipo === 'dados_bancarios') {
          copia.papel = PAPEIS_BANCO[posicao];
          copia.camposBanco = { banco: r.campos[0], agencia: r.campos[1], conta: r.campos[2] };
        }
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

  // Tags do Zendesk: minúsculas, sem espaço (espaço vira _), sem acento e sem caracteres especiais.
  function normalizarTags(v) {
    var lista = Array.isArray(v) ? v : String(v || '').split(/[,;]+/);
    var vistas = {};
    return lista.map(function (t) {
      return String(t || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, '_').replace(/[^a-z0-9_\-:\/.]/g, '');
    }).filter(function (t) { if (!t || vistas[t]) return false; vistas[t] = true; return true; });
  }

  // Exemplo válido que respeita a configuração da regra (letras do pedido, mínimo de dígitos…).
  function exemploDaRegra(regra) {
    var tipo = regra.tipo;
    var base = (descricoes[tipo] || {}).exemplo || '';
    var digitos = function (n) { var s = ''; for (var i = 0; i < n; i++) s += String((i + 1) % 10); return s; };
    var lista = [];
    if (tipo === 'pedido') {
      var n = Math.max(Number(regra.minDigitos) || Math.min(Number(regra.maxDigitos) || 8, 8), 1);
      var corpo = digitos(n);
      var pre = regra.prefixos === undefined ? ['R'] : regra.prefixos;
      var suf = regra.sufixos || [];
      lista.push((pre[0] || '') + corpo);
      if (suf.length) lista.push((pre[0] || '') + corpo + suf[0]);
      if (pre.length) lista.push(corpo);
    } else if (tipo === 'numero') {
      lista.push(digitos(Math.max(Number(regra.minDigitos) || Math.min(Number(regra.maxDigitos) || 6, 6), 1)));
    } else if (tipo === 'texto') {
      var t = 'Cliente informou o problema';
      var min = Number(regra.minCaracteres) || 0;
      while (t.length < min) t += ' e mais detalhes';
      if (regra.maxCaracteres && t.length > regra.maxCaracteres) t = t.slice(0, Math.max(Number(regra.maxCaracteres), min));
      lista.push(t);
    } else if (tipo === 'moeda') {
      var v = 1500.9;
      if (regra.minimo !== undefined && regra.minimo !== '' && v < Number(regra.minimo)) v = Number(regra.minimo);
      if (regra.maximo !== undefined && regra.maximo !== '' && v > Number(regra.maximo)) v = Number(regra.maximo);
      lista.push(v.toFixed(2).replace('.', ','));
    } else if (tipo === 'data') {
      var h = regra.hoje ? new Date(regra.hoje + 'T00:00:00') : new Date();
      var desloc = regra.periodo === 'passada' || regra.periodo === 'hojeOuPassada' ? -7 : 7;
      if (regra.maxDias && desloc > Number(regra.maxDias)) desloc = Number(regra.maxDias);
      var alvo = new Date(h.getFullYear(), h.getMonth(), h.getDate() + (regra.periodo ? desloc : 0));
      lista.push(('0' + alvo.getDate()).slice(-2) + '/' + ('0' + (alvo.getMonth() + 1)).slice(-2) + '/' + alvo.getFullYear());
    } else if (tipo === 'url') {
      lista.push(regra.dominios && regra.dominios.length ? 'https://' + String(regra.dominios[0]).replace(/^\*?\.?/, '') + '/rastreio/123' : base);
    } else if (tipo === 'percentual') {
      var p = 12.5;
      if (regra.maximo && p > Number(regra.maximo)) p = Number(regra.maximo);
      lista.push(String(p).replace('.', ','));
    } else {
      lista.push(base);
    }
    var cfg = Object.assign({}, regra, { mensagem: '' });
    var validos = lista.filter(function (x) {
      try { return x !== '' && tipos[tipo] && tipos[tipo](x, cfg).ok; } catch (e) { return false; }
    });
    return validos.length ? validos : (base ? [base] : []);
  }

  // Mensagem padrão de erro de cada tipo (para mostrar como exemplo na tela de admin).
  function mensagemPadrao(tipo) {
    var exemplos = { cep: 'abc', endereco_cep: 'abc', moeda: 'abc', percentual: 'abc', cpf: 'abc', cnpj: 'abc', cpf_cnpj: 'abc',
      telefone: 'abc', pedido: 'abc', sku_quantidade: 'abc', numero: 'abc', email: 'abc', texto: '', regex: '' };
    if (!tipos[tipo] || !exemplos[tipo]) return '';
    var r = tipos[tipo](exemplos[tipo], { prefixos: ['R'] });
    return r.ok ? '' : r.erro;
  }

  return {
    validar: validar,
    validarSolicitante: validarSolicitante,
    validarBanco: validarBanco,
    codigoDoBanco: codigoDoBanco,
    BANCOS: BANCOS,
    URL_CEP_PADRAO: URL_CEP_PADRAO,
    enderecoDaResposta: enderecoDaResposta,
    valorDoEstado: valorDoEstado,
    opcoesDeEstado: opcoesDeEstado,
    condicoesAtendidas: condicoesAtendidas,
    canalDoTicket: canalDoTicket,
    CANAIS: CANAIS,
    CAMPO_CANAL: CAMPO_CANAL,
    textoDoValor: textoDoValor,
    chaveRegra: chaveRegra,
    formatoDoValor: formatoDoValor,
    CAMPO_SOLICITANTE: CAMPO_SOLICITANTE,
    lerRegras: lerRegras,
    aplicaAoContexto: aplicaAoContexto,
    mensagemPadrao: mensagemPadrao,
    exemploDaRegra: exemploDaRegra,
    normalizarTags: normalizarTags,
    ehEnchimento: ehEnchimento,
    descricoes: descricoes,
    tipos: Object.keys(tipos),
    _interno: { cpfValido: cpfValido, cnpjValido: cnpjValido, interpretarNumero: interpretarNumero }
  };
});
