/*
 * Diagnóstico das regras: compara as regras salvas com a configuração atual do Zendesk
 * (campos, formulários, grupos, funções) e aponta o que está inconsistente.
 *
 * diagnosticar(regras, ambiente) -> [{ nivel, regra, campo, titulo, detalhe }]
 *   regras: lista agrupada (como a tela de admin guarda), com ou sem inativas
 *   ambiente: {
 *     campos: { id: { title, type, active } }          todos os campos do Zendesk (excluídos não aparecem)
 *     formularios: { id: { name, active, ticket_field_ids } }  todos os formulários
 *     grupos: { id: { name } }                          grupos existentes
 *     funcoes: { chave: { nome } }                      'admin', 'agent', 'cr:<id>'
 *   }
 *   nivel: 'erro' (a regra não funciona como esperado) | 'aviso' (vale revisar)
 *
 * Funciona no navegador (window.SaudeRegras) e no Node (testes).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SaudeRegras = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TIPOS_DE_CAMPO_ACEITOS = ['text', 'textarea', 'integer', 'decimal', 'regexp', 'date'];
  var NOMES_TIPO = { tagger: 'Lista suspensa', multiselect: 'Múltipla escolha', checkbox: 'Caixa de seleção',
    date: 'Data', lookup: 'Relacionamento', partialcreditcard: 'Cartão de crédito' };
  var PERDEM_ZERO = ['cep', 'endereco_cep', 'cpf', 'cnpj', 'cpf_cnpj', 'telefone', 'pedido', 'dados_bancarios'];
  var CAMPO_SOLICITANTE = 'solicitante';

  function s(v) { return String(v); }

  // Assinatura das condições: duas regras iguais nisso valem nas mesmas situações.
  function assinatura(r) {
    function ord(l) { return (l || []).map(s).sort().join(','); }
    return [r.tipo, ord(r.formularios), ord(r.grupos), r.gruposModo || 'somente', r.grupoBase || 'agente',
      ord(r.funcoes), r.funcoesModo || 'somente', ord(r.status)].join('|');
  }

  function diagnosticar(regras, amb) {
    amb = amb || {};
    var campos = amb.campos || {};
    var forms = amb.formularios || {};
    var grupos = amb.grupos || {};
    var funcoes = amb.funcoes || {};
    var problemas = [];

    function add(nivel, i, campo, titulo, detalhe) {
      problemas.push({ nivel: nivel, regra: i, campo: campo === undefined ? null : s(campo), titulo: titulo, detalhe: detalhe || '' });
    }
    function nomeCampo(r, id) {
      var c = campos[s(id)];
      return c ? c.title : ((r.nomes && r.nomes[s(id)]) || 'Campo ' + id);
    }

    var formsAtivos = Object.keys(forms).filter(function (id) { return forms[id].active !== false; });
    var camposEmForms = {};
    formsAtivos.forEach(function (id) {
      (forms[id].ticket_field_ids || []).forEach(function (cid) { camposEmForms[s(cid)] = true; });
    });

    regras.forEach(function (r, i) {
      var ativa = r.ativo !== false;
      var ids = (r.campos || []).map(s);
      var solicitante = r.tipo === 'solicitante_cliente';
      var negocio = r.tipo === 'bloqueio';

      // ---- regra de negócio: campos e opções usados nas condições
      if (negocio || (r.condicoes || []).length) {
        (r.condicoes || []).forEach(function (cond, k) {
          if (String(cond.campo) === 'canal' || String(cond.campo) === 'solicitante') return;
          var c = campos[s(cond.campo)];
          var nome = nomeCampo(r, cond.campo);
          if (!c) {
            add('erro', i, cond.campo, 'Condição com campo excluído: ' + nome + ' (' + cond.campo + ')',
              'A condição ' + (k + 1) + ' usa um campo que não existe mais. Sem ele a regra não funciona como esperado.');
            return;
          }
          if (c.active === false) add('aviso', i, cond.campo, 'Condição com campo desativado: ' + nome, 'Enquanto estiver desativado, o campo fica vazio nos tickets.');
          var opcoes = c.custom_field_options;
          if (opcoes && (cond.op === 'igual' || cond.op === 'diferente')) {
            var existentes = opcoes.map(function (o) { return s(o.value); });
            (cond.valores || []).forEach(function (v) {
              if (existentes.indexOf(s(v)) < 0) {
                add('aviso', i, cond.campo, 'Opção que não existe mais em ' + nome,
                  'A condição ' + (k + 1) + ' usa a opção "' + v + '", que foi removida ou renomeada no campo.');
              }
            });
          }
        });
      }

      // ---- campos
      var camposOk = 0;
      if (!solicitante && !negocio) {
        ids.forEach(function (id) {
          var c = campos[id];
          var nome = nomeCampo(r, id);
          if (!c) {
            add('erro', i, id, 'Campo excluído: ' + nome + ' (' + id + ')',
              'O campo não existe mais no Zendesk. Tire-o da regra.');
            return;
          }
          var aceitos = r.tipo === 'dados_bancarios' && ids.indexOf(id) === 0 ? TIPOS_DE_CAMPO_ACEITOS.concat(['tagger']) : TIPOS_DE_CAMPO_ACEITOS;
          if (r.tipo !== 'data') aceitos = aceitos.filter(function (t) { return t !== 'date'; });
          if (aceitos.indexOf(c.type) < 0) {
            add('erro', i, id, 'Tipo de campo incompatível: ' + nome,
              'O campo agora é "' + (NOMES_TIPO[c.type] || c.type) + '", que o validador não consegue verificar.');
            return;
          }
          if (c.active === false) {
            add('aviso', i, id, 'Campo desativado: ' + nome, 'Enquanto estiver desativado, ele não aparece nos tickets e não é validado.');
            return;
          }
          camposOk++;
          if (formsAtivos.length && !camposEmForms[id]) {
            add('aviso', i, id, 'Campo fora dos formulários: ' + nome, 'Ele não está em nenhum formulário ativo, então nunca é validado.');
          }
          if (c.type === 'integer' && PERDEM_ZERO.indexOf(r.tipo) >= 0) {
            add('aviso', i, id, 'Campo Numérico com zeros à esquerda: ' + nome,
              'Campos Numéricos do Zendesk apagam zeros à esquerda' + (r.tipo === 'pedido' ? ' e não aceitam a letra R' : '') + '. Prefira um campo de Texto.');
          }
        });
        // Endereço pelo CEP: os campos que recebem rua, bairro, cidade e estado também precisam existir.
        if (r.tipo === 'endereco_cep') (r.enderecos || [Object.assign({}, r.endereco || {}, { opcoesEstado: r.opcoesEstado })]).forEach(function (g) {
          var ROT = { rua: 'Rua', bairro: 'Bairro', cidade: 'Cidade', estado: 'Estado' };
          Object.keys(ROT).forEach(function (k) {
            var alvo = g[k] ? s(g[k]) : '';
            if (!alvo) return;
            var ca = campos[alvo];
            if (!ca) add('erro', i, alvo, 'Campo de ' + ROT[k] + ' excluído (' + alvo + ')', 'O endereço não é mais preenchido nesse campo. Escolha outro na regra.');
            else if (ca.active === false) add('aviso', i, alvo, 'Campo de ' + ROT[k] + ' desativado: ' + ca.title, '');
            else if (k === 'estado' && ca.type === 'tagger' && !(g.opcoesEstado && Object.keys(g.opcoesEstado).length)) {
              add('aviso', i, alvo, 'Estado sem opções ligadas às UFs', 'Abra a regra e salve de novo para o app reconhecer as opções da lista de estados.');
            }
          });
        });
        if (ativa && ids.length && !camposOk) {
          add('erro', i, null, 'A regra não valida nenhum campo', 'Todos os campos dela foram excluídos, desativados ou mudaram de tipo.');
        }
      }

      // ---- formulários
      var formsDaRegra = (r.formularios || []).map(s);
      if (formsDaRegra.length) {
        var validos = [];
        formsDaRegra.forEach(function (id) {
          var f = forms[id];
          if (!f) add('aviso', i, null, 'Formulário excluído (' + id + ')', 'Tire-o da regra.');
          else if (f.active === false) add('aviso', i, null, 'Formulário desativado: ' + f.name, '');
          else validos.push(id);
        });
        if (!validos.length) {
          add('erro', i, null, 'A regra nunca é aplicada', 'Todos os formulários escolhidos foram excluídos ou desativados.');
        } else if (!solicitante && !negocio) {
          ids.forEach(function (id) {
            if (!campos[id]) return;
            var esta = validos.some(function (fid) { return (forms[fid].ticket_field_ids || []).map(s).indexOf(id) >= 0; });
            if (!esta) {
              add('aviso', i, id, 'Campo fora dos formulários da regra: ' + nomeCampo(r, id),
                'A regra só vale em ' + validos.map(function (fid) { return forms[fid].name; }).join(', ') + ', e o campo não está nele(s).');
            }
          });
        }
      }

      // ---- grupos e funções
      function verificarLista(lista, modo, existe, rotulo, nome) {
        var l = (lista || []).map(s);
        if (!l.length) return;
        var restantes = l.filter(function (id) {
          if (existe(id)) return true;
          add('aviso', i, null, rotulo + ' não existe mais (' + nome(id) + ')', 'Tire-o da regra.');
          return false;
        });
        if (!restantes.length && modo !== 'exceto') {
          add('erro', i, null, 'A regra nunca é aplicada', 'Ela vale só para ' + rotulo.toLowerCase() + 's que não existem mais.');
        }
      }
      verificarLista(r.grupos, r.gruposModo, function (id) { return !!grupos[id]; }, 'Grupo', function (id) { return id; });
      verificarLista(r.funcoes, r.funcoesModo, function (id) { return !!funcoes[id]; }, 'Função', function (id) { return id.replace('cr:', 'função personalizada '); });

      // ---- opções contraditórias
      if (r.minimo !== undefined && r.maximo !== undefined && Number(r.minimo) > Number(r.maximo)) {
        add('erro', i, null, 'Mínimo maior que o máximo', 'Nenhum valor consegue passar (mínimo ' + r.minimo + ', máximo ' + r.maximo + ').');
      }
      if (r.minDigitos !== undefined && r.maxDigitos !== undefined && Number(r.minDigitos) > Number(r.maxDigitos)) {
        add('erro', i, null, 'Mínimo de dígitos maior que o máximo', 'Nenhum valor consegue passar.');
      }
      if (r.minCaracteres !== undefined && r.maxCaracteres !== undefined && Number(r.minCaracteres) > Number(r.maxCaracteres)) {
        add('erro', i, null, 'Mínimo de caracteres maior que o máximo', 'Nenhum valor consegue passar.');
      }
      if (r.tipo === 'regex') {
        try { new RegExp(r.padrao, r.flags || ''); } catch (e) {
          add('erro', i, null, 'Expressão regular inválida', String(e.message || e));
        }
      }
    });

    // ---- conflitos entre regras ativas
    var porCampo = {};
    regras.forEach(function (r, i) {
      if (r.ativo === false || r.tipo === 'bloqueio') return;
      (r.campos || []).map(s).forEach(function (id) { (porCampo[id] = porCampo[id] || []).push(i); });
    });
    Object.keys(porCampo).forEach(function (id) {
      var idx = porCampo[id];
      if (idx.length < 2) return;
      var nome = id === CAMPO_SOLICITANTE ? 'Solicitante' : nomeCampo(regras[idx[0]], id);
      var tipos = {};
      idx.forEach(function (i) { tipos[regras[i].tipo] = true; });
      var assin = {};
      idx.forEach(function (i) {
        var a = assinatura(regras[i]);
        if (assin[a] !== undefined) {
          add('aviso', i, id, 'Regra repetida para ' + nome, 'Igual à regra #' + (assin[a] + 1) + '. Uma das duas pode ser excluída.');
        } else assin[a] = i;
      });
      if (Object.keys(tipos).length > 1) {
        idx.forEach(function (i) {
          add('aviso', i, id, 'Validações diferentes no mesmo campo: ' + nome,
            'O campo está em ' + idx.length + ' regras ativas (' + idx.map(function (k) { return '#' + (k + 1); }).join(', ') +
            ') com tipos diferentes. O agente precisa atender a todas, o que pode ser impossível.');
        });
      }
    });

    return problemas;
  }

  return { diagnosticar: diagnosticar };
});
