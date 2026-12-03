/*
 * Tela de admin do Validador de Campos (barra de navegação do Zendesk).
 *
 * As regras ficam guardadas nas configurações da própria instalação do app
 * (parâmetro oculto "regras"), atualizadas pela API de instalações.
 * O app da barra lateral do ticket lê essas mesmas configurações.
 */
(function () {
  'use strict';

  var client = ZAFClient.init();
  var V = window.Validadores;

  var STATUS = [
    ['new', 'Novo'], ['open', 'Aberto'], ['pending', 'Pendente'], ['hold', 'Em espera'], ['solved', 'Resolvido']
  ];
  var TIPOS_DE_CAMPO = ['text', 'textarea', 'integer', 'decimal', 'regexp'];
  var NOMES_TIPO_CAMPO = { text: 'Texto', textarea: 'Multilinha', integer: 'Numérico', decimal: 'Decimal', regexp: 'Regex' };

  var estado = {
    installationId: null,
    configuracoes: {},
    regrasSalvas: '[]', // texto como está no Zendesk (para detectar edição simultânea)
    regras: [],
    campos: [], // campos de ticket ativos
    camposPorId: {},
    formularios: [],
    formsPorId: {},
    busca: '',
    editando: null // índice da regra em edição, ou -1 para nova
  };

  // ------------------------------------------------------------ util

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toast(msg, erro) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (erro ? ' erro' : '');
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, erro ? 7000 : 4000);
  }

  function caminhoRelativo(url) { return url.replace(/^https?:\/\/[^/]+/, ''); }

  // Busca todas as páginas de um endpoint da API do Zendesk.
  function buscarTodos(url, chave) {
    var itens = [];
    function pagina(u) {
      return client.request({ url: u, type: 'GET' }).then(function (d) {
        itens = itens.concat(d[chave] || []);
        var prox = (d.meta && d.meta.has_more && d.links && d.links.next) || d.next_page;
        return prox ? pagina(caminhoRelativo(prox)) : itens;
      });
    }
    return pagina(url);
  }

  function mensagemErroApi(e) {
    if (e && e.responseJSON) {
      var j = e.responseJSON;
      return j.description || j.error && (j.error.message || j.error) || JSON.stringify(j);
    }
    return (e && (e.statusText || e.message)) || String(e);
  }

  // ------------------------------------------------------------ carga

  function iniciar() {
    return client.get('currentUser').then(function (r) {
      if (!r.currentUser || r.currentUser.role !== 'admin') {
        $('conteudo').innerHTML = '<p class="vazio">Apenas administradores podem editar as regras do Validador de Campos.</p>';
        return;
      }
      return client.metadata().then(function (meta) {
        estado.installationId = meta.installationId;
        return Promise.all([
          carregarInstalacao(),
          buscarTodos('/api/v2/ticket_fields.json', 'ticket_fields'),
          buscarTodos('/api/v2/ticket_forms.json?active=true', 'ticket_forms')
        ]);
      }).then(function (res) {
        estado.campos = res[1]
          .filter(function (c) { return c.active && TIPOS_DE_CAMPO.indexOf(c.type) >= 0; })
          .sort(function (a, b) { return a.title.localeCompare(b.title, 'pt-BR'); });
        res[1].forEach(function (c) { estado.camposPorId[String(c.id)] = c; });
        estado.formularios = res[2].sort(function (a, b) { return a.name.localeCompare(b.name, 'pt-BR'); });
        estado.formularios.forEach(function (f) { estado.formsPorId[String(f.id)] = f; });
        render();
      });
    }).catch(function (e) {
      $('conteudo').innerHTML = '<p class="vazio">Não foi possível carregar: ' + esc(mensagemErroApi(e)) + '</p>';
    });
  }

  function carregarInstalacao() {
    return client.request({ url: '/api/v2/apps/installations/' + estado.installationId + '.json', type: 'GET' })
      .then(function (d) {
        var s = (d.settings) || (d.installation && d.installation.settings) || {};
        estado.configuracoes = s;
        estado.regrasSalvas = s.regras || '[]';
        try {
          estado.regras = V.lerRegras(estado.regrasSalvas, { incluirInativas: true, agrupadas: true });
        } catch (e) {
          estado.regras = [];
          toast('As regras salvas estavam com problema e não puderam ser lidas: ' + e.message, true);
        }
      });
  }

  // Grava regras (e opções gerais) na instalação do app.
  function salvarNoZendesk(novasRegras, novasOpcoes) {
    var url = '/api/v2/apps/installations/' + estado.installationId + '.json';
    var texto = JSON.stringify(novasRegras.map(limparRegra), null, 1);
    return client.request({ url: url, type: 'GET' }).then(function (d) {
      var atual = ((d.settings) || (d.installation && d.installation.settings) || {}).regras || '[]';
      if (atual !== estado.regrasSalvas) {
        throw new Error('Outra pessoa alterou as regras enquanto você editava. Recarregue a página e tente de novo.');
      }
      var settings = Object.assign({}, novasOpcoes || {}, { regras: texto });
      return client.request({
        url: url,
        type: 'PUT',
        contentType: 'application/json',
        data: JSON.stringify({ settings: settings })
      });
    }).then(function () {
      estado.regrasSalvas = texto;
      estado.regras = novasRegras;
      if (novasOpcoes) Object.assign(estado.configuracoes, novasOpcoes);
      render();
    });
  }

  function limparRegra(r) {
    var limpa = {};
    Object.keys(r).forEach(function (k) {
      var v = r[k];
      if (v === '' || v === undefined || v === null) return;
      if (Array.isArray(v) && !v.length) return;
      limpa[k] = v;
    });
    limpa.campos = (limpa.campos || []).map(Number);
    if (limpa.camposNumericos) limpa.camposNumericos = limpa.camposNumericos.map(Number);
    return limpa;
  }

  // ------------------------------------------------------------ lista

  function nomeDoCampo(r, id) {
    var c = estado.camposPorId[String(id)];
    return c ? c.title : ((r.nomes && r.nomes[String(id)]) || 'Campo ' + id);
  }

  function descreverOnde(r) {
    var partes = [];
    if (r.formularios && r.formularios.length) {
      r.formularios.forEach(function (id) {
        var f = estado.formsPorId[String(id)];
        partes.push('<span class="tag">' + esc(f ? f.name : 'Formulário ' + id + ' (inativo?)') + '</span>');
      });
    } else {
      partes.push('<span class="tag">Todos os formulários</span>');
    }
    if (r.status && r.status.length) {
      var nomes = r.status.map(function (s) {
        var st = STATUS.filter(function (x) { return x[0] === s; })[0];
        return st ? st[1] : s;
      });
      partes.push('<div class="dica">Ao salvar como: ' + esc(nomes.join(', ')) + '</div>');
    }
    return partes.join('');
  }

  function render() {
    var termo = estado.busca.trim().toLowerCase();
    var linhas = estado.regras.map(function (r, i) {
      var nomes = r.campos.map(function (id) { return nomeDoCampo(r, id); });
      var faltando = r.campos.filter(function (id) { return !estado.camposPorId[String(id)]; }).length;
      var desc = V.descricoes[r.tipo] || { nome: r.tipo };
      if (termo && (nomes.join(' ') + ' ' + r.campos.join(' ') + ' ' + desc.nome).toLowerCase().indexOf(termo) < 0) return '';
      var alertas = '';
      if (faltando) alertas += '<span class="tag alerta">' + faltando + ' campo(s) não encontrado(s) ou inativo(s)</span>';
      var varios = r.campos.length > 1;
      var listaNomes = nomes.slice(0, 4).map(function (n, k) {
        return '<div>' + esc(n) + (varios ? ' <span class="id">' + esc(r.campos[k]) + '</span>' : '') + '</div>';
      }).join('') +
        (nomes.length > 4 ? '<div class="dica">+ ' + (nomes.length - 4) + ' campo(s)</div>' : '');
      var ids = r.campos.length === 1
        ? esc(r.campos[0]) + (estado.camposPorId[String(r.campos[0])] ? ' · ' + esc(NOMES_TIPO_CAMPO[estado.camposPorId[String(r.campos[0])].type] || '') : '')
        : r.campos.length + ' campos';
      var extras = [];
      if (r.obrigatorio) extras.push('obrigatório');
      if (r.mascara) extras.push('com máscara');
      if (r.prefixos && r.prefixos.length) extras.push('prefixo ' + r.prefixos.join('/'));
      if (r.bloquearEnchimento === false) extras.push('aceita "-"');
      return '<tr class="' + (r.ativo === false ? 'inativa' : '') + '">' +
        '<td><label class="toggle" title="Ativar/desativar"><input type="checkbox" data-acao="ativar" data-i="' + i + '"' +
          (r.ativo === false ? '' : ' checked') + '><span></span></label></td>' +
        '<td>' + listaNomes + '<div class="id">' + ids + '</div>' + alertas + '</td>' +
        '<td><span class="tag azul">' + esc(desc.nome) + '</span>' +
          (extras.length ? '<div class="dica">' + esc(extras.join(' · ')) + '</div>' : '') + '</td>' +
        '<td>' + descreverOnde(r) + '</td>' +
        '<td class="acoes"><button class="btn link" data-acao="editar" data-i="' + i + '">Editar</button>' +
          '<button class="btn link" data-acao="duplicar" data-i="' + i + '">Duplicar</button>' +
          '<button class="btn link perigo" data-acao="excluir" data-i="' + i + '">Excluir</button></td>' +
      '</tr>';
    }).join('');

    var ativas = estado.regras.filter(function (r) { return r.ativo !== false; }).length;
    var tabela = estado.regras.length
      ? '<table><thead><tr><th style="width:48px">Ativa</th><th>Campo</th><th>Validação</th><th>Onde</th><th></th></tr></thead><tbody>' +
          (linhas || '<tr><td colspan="5" class="vazio">Nenhuma regra encontrada para "' + esc(estado.busca) + '".</td></tr>') +
        '</tbody></table>'
      : '<p class="vazio">Nenhuma regra ainda. Clique em <b>+ Nova regra</b> para começar.</p>';

    var somente = estado.configuracoes.somente_alterados !== false && estado.configuracoes.somente_alterados !== 'false';
    var avisar = estado.configuracoes.avisar_ao_digitar !== false && estado.configuracoes.avisar_ao_digitar !== 'false';

    $('conteudo').innerHTML =
      '<div class="barra"><button id="btn-nova" class="btn primario" data-acao="nova">+ Nova regra</button>' +
      '<input type="search" id="busca" placeholder="Buscar regra por campo, ID ou tipo…" value="' + esc(estado.busca) + '">' +
      '<span class="dica">' + ativas + ' ativa(s) de ' + estado.regras.length + '</span></div>' +
      tabela +
      '<section class="config-geral"><h3>Configurações gerais</h3>' +
        '<label class="check"><input type="checkbox" id="opt-somente"' + (somente ? ' checked' : '') + '> ' +
          'Valores antigos fora do padrão (ex.: vindos de integração) só bloqueiam se o agente alterar o campo</label>' +
        '<label class="check"><input type="checkbox" id="opt-avisar"' + (avisar ? ' checked' : '') + '> ' +
          'Avisar o agente enquanto ele digita (além de bloquear ao salvar)</label>' +
      '</section>' +
      '<details class="bloco"><summary>Importar / exportar regras (JSON)</summary>' +
        '<p class="dica">Use para copiar regras entre ambientes (ex.: sandbox → produção) ou fazer backup.</p>' +
        '<textarea id="json-regras" spellcheck="false">' + esc(JSON.stringify(estado.regras.map(limparRegra), null, 2)) + '</textarea>' +
        '<button class="btn" data-acao="importar">Substituir regras por este JSON</button>' +
      '</details>';

    var busca = $('busca');
    busca.addEventListener('input', function () {
      estado.busca = busca.value;
      var pos = busca.selectionStart;
      render();
      var b = $('busca'); b.focus(); b.setSelectionRange(pos, pos);
    });
    $('opt-somente').addEventListener('change', salvarOpcoes);
    $('opt-avisar').addEventListener('change', salvarOpcoes);
  }

  function salvarOpcoes() {
    var opcoes = { somente_alterados: $('opt-somente').checked, avisar_ao_digitar: $('opt-avisar').checked };
    salvarNoZendesk(estado.regras, opcoes)
      .then(function () { toast('Configurações salvas.'); })
      .catch(function (e) { toast('Erro ao salvar: ' + mensagemErroApi(e), true); render(); });
  }

  document.addEventListener('click', function (ev) {
    var alvo = ev.target.closest('[data-acao]');
    if (!alvo) return;
    var acao = alvo.getAttribute('data-acao');
    var i = Number(alvo.getAttribute('data-i'));
    if (acao === 'editar') abrirEditor(i);
    else if (acao === 'duplicar') abrirEditor(-1, Object.assign({}, estado.regras[i], { campos: [], nomes: {} }));
    else if (acao === 'excluir') excluir(i);
    else if (acao === 'fechar') fecharEditor();
    else if (acao === 'importar') importar();
    else if (alvo.id === 'btn-nova') abrirEditor(-1);
  });

  document.addEventListener('change', function (ev) {
    if (ev.target.getAttribute('data-acao') !== 'ativar') return;
    var i = Number(ev.target.getAttribute('data-i'));
    var novas = estado.regras.slice();
    novas[i] = Object.assign({}, novas[i], { ativo: ev.target.checked });
    salvarNoZendesk(novas)
      .then(function () { toast(ev.target.checked ? 'Regra ativada.' : 'Regra desativada.'); })
      .catch(function (e) { toast('Erro ao salvar: ' + mensagemErroApi(e), true); render(); });
  });

  function excluir(i) {
    var r = estado.regras[i];
    var nomes = r.campos.map(function (id) { return nomeDoCampo(r, id); });
    if (!window.confirm('Excluir a regra de ' + (nomes.length > 1 ? nomes.length + ' campos (' + nomes.join(', ') + ')' : 'o campo "' + nomes[0] + '"') + '?\n\nIsso só remove a validação. O campo e os valores dos tickets não são alterados.')) return;
    var novas = estado.regras.slice();
    novas.splice(i, 1);
    salvarNoZendesk(novas)
      .then(function () { toast('Regra excluída.'); })
      .catch(function (e) { toast('Erro ao excluir: ' + mensagemErroApi(e), true); });
  }

  function importar() {
    var texto = $('json-regras').value;
    var regras;
    try {
      regras = V.lerRegras(texto, { incluirInativas: true, agrupadas: true });
    } catch (e) {
      return toast(e.message, true);
    }
    if (!window.confirm('Substituir as ' + estado.regras.length + ' regra(s) atuais por ' + regras.length + ' regra(s) do JSON?')) return;
    salvarNoZendesk(regras)
      .then(function () { toast(regras.length + ' regra(s) importada(s).'); })
      .catch(function (e) { toast('Erro ao importar: ' + mensagemErroApi(e), true); });
  }

  // ------------------------------------------------------------ editor

  var CAMPOS_OPCAO = {
    mascara: { tipo: 'check', rotulo: 'Gravar com máscara (ex.: 01310-100) em vez de só números' },
    permitirNegativo: { tipo: 'check', rotulo: 'Aceitar valores negativos' },
    minimo: { tipo: 'number', rotulo: 'Valor mínimo' },
    maximo: { tipo: 'number', rotulo: 'Valor máximo' },
    prefixos: { tipo: 'lista', rotulo: 'Letras aceitas no início', dica: 'Separe por vírgula. Ex.: R  (deixe vazio para só números)' },
    minDigitos: { tipo: 'number', rotulo: 'Mínimo de dígitos' },
    maxDigitos: { tipo: 'number', rotulo: 'Máximo de dígitos' },
    minCaracteres: { tipo: 'number', rotulo: 'Mínimo de caracteres' },
    maxCaracteres: { tipo: 'number', rotulo: 'Máximo de caracteres' },
    padrao: { tipo: 'text', rotulo: 'Expressão regular', dica: 'Ex.: ^\\d{5}-\\d{3}$' },
    flags: { tipo: 'text', rotulo: 'Flags', dica: 'Ex.: i (ignorar maiúsculas)' }
  };

  function preencherSelectTipo() {
    $('tipo').innerHTML = V.tipos.map(function (t) {
      return '<option value="' + t + '">' + esc((V.descricoes[t] || { nome: t }).nome) + '</option>';
    }).join('');
  }

  function renderOpcoesTipo(regra) {
    var tipo = $('tipo').value;
    var desc = V.descricoes[tipo] || { opcoes: [] };
    $('exemplo-tipo').textContent = 'Exemplo válido: ' + desc.exemplo;
    var checks = '', numeros = '';
    desc.opcoes.forEach(function (k) {
      var o = CAMPOS_OPCAO[k];
      var v = regra[k];
      if (k === 'prefixos' && v === undefined) v = ['R'];
      if (o.tipo === 'check') {
        checks += '<label class="check"><input type="checkbox" data-opcao="' + k + '"' + (v ? ' checked' : '') + '> ' + esc(o.rotulo) + '</label>';
      } else {
        var valor = Array.isArray(v) ? v.join(', ') : (v === undefined ? '' : v);
        numeros += '<div><label class="rotulo">' + esc(o.rotulo) + '</label>' +
          '<input type="' + (o.tipo === 'number' ? 'number' : 'text') + '" data-opcao="' + k + '" data-tipo="' + o.tipo + '" value="' + esc(valor) + '">' +
          (o.dica ? '<p class="dica">' + esc(o.dica) + '</p>' : '') + '</div>';
      }
    });
    $('opcoes-tipo').innerHTML = (numeros ? '<div class="grade">' + numeros + '</div>' : '') + checks;
  }

  function formsSelecionados() {
    return Array.prototype.map.call(document.querySelectorAll('#lista-forms input:checked'), function (c) { return c.value; });
  }

  function renderForms(selecionados) {
    var termo = $('busca-form').value.trim().toLowerCase();
    $('lista-forms').innerHTML = estado.formularios.map(function (f) {
      var marcado = selecionados.indexOf(String(f.id)) >= 0;
      var oculto = termo && !marcado && f.name.toLowerCase().indexOf(termo) < 0;
      return '<label' + (oculto ? ' hidden' : '') + '><input type="checkbox" value="' + f.id + '"' + (marcado ? ' checked' : '') + '> ' + esc(f.name) + '</label>';
    }).join('') || '<p class="dica">Nenhum formulário ativo.</p>';
    $('forms-selecionados').textContent = selecionados.length
      ? selecionados.length + ' formulário(s) selecionado(s). Só aparecem os campos que estão neles.'
      : 'Vale para todos os formulários.';
  }

  function camposSelecionados() {
    return Array.prototype.map.call(document.querySelectorAll('#lista-campos input:checked'), function (c) { return c.value; });
  }

  function linhaCampo(c, marcado) {
    return '<label><input type="checkbox" value="' + c.id + '"' + (marcado ? ' checked' : '') + '> ' +
      esc(c.title) + ' <span class="id">' + esc(NOMES_TIPO_CAMPO[c.type] || c.type) + ' · ' + c.id + '</span></label>';
  }

  function renderCampos(selecionados) {
    var termo = $('busca-campo').value.trim().toLowerCase();
    var forms = formsSelecionados();
    var permitidos = null;
    if (forms.length) {
      permitidos = {};
      forms.forEach(function (id) {
        var f = estado.formsPorId[id];
        (f && f.ticket_field_ids || []).forEach(function (cid) { permitidos[String(cid)] = true; });
      });
    }
    // Marcados ficam sempre no topo; abaixo, os que batem com a busca.
    var marcados = selecionados.map(function (id) {
      return estado.camposPorId[id] || { id: id, title: 'Campo ' + id + ' (não encontrado)', type: '' };
    });
    var outros = estado.campos.filter(function (c) {
      var id = String(c.id);
      if (selecionados.indexOf(id) >= 0) return false;
      if (permitidos && !permitidos[id]) return false;
      return !termo || (c.title + ' ' + id).toLowerCase().indexOf(termo) >= 0;
    });
    $('lista-campos').innerHTML =
      marcados.map(function (c) { return linhaCampo(c, true); }).join('') +
      (marcados.length && outros.length ? '<hr>' : '') +
      outros.map(function (c) { return linhaCampo(c, false); }).join('') ||
      '<p class="dica">Nenhum campo encontrado.</p>';
    avisoCampo();
  }

  function avisoCampo() {
    var sel = camposSelecionados();
    var tipo = $('tipo').value;
    $('campos-selecionados').textContent = sel.length
      ? sel.length + ' campo(s) selecionado(s).'
      : 'Nenhum campo selecionado.';
    var avisos = [];
    var titulo = function (id) { var c = estado.camposPorId[id]; return c ? c.title : id; };
    var numericos = sel.filter(function (id) { var c = estado.camposPorId[id]; return c && c.type === 'integer'; });
    var decimais = sel.filter(function (id) { var c = estado.camposPorId[id]; return c && c.type === 'decimal'; });
    if (numericos.length && ['cep', 'cpf', 'cnpj', 'cpf_cnpj', 'telefone', 'pedido'].indexOf(tipo) >= 0) {
      avisos.push('Atenção: ' + numericos.map(titulo).join(', ') + ' é do tipo Numérico no Zendesk, que remove zeros à esquerda (CEP 01310-100 vira 1310100) e não aceita máscara (o valor será gravado só com números). Prefira campos de Texto.');
    }
    if (decimais.length && tipo === 'moeda') {
      avisos.push('Campos Decimais já recusam letras no Zendesk. A regra ainda é útil para mínimo/máximo e para barrar valores negativos.');
    }
    var repetidos = sel.filter(function (id) {
      return estado.regras.some(function (r, i) {
        return i !== estado.editando && r.ativo !== false && r.campos.map(String).indexOf(id) >= 0;
      });
    });
    if (repetidos.length) avisos.push('Já existe outra regra ativa para ' + repetidos.map(titulo).join(', ') + '; as duas serão aplicadas.');
    var aviso = avisos.join(' ');
    $('aviso-campo').textContent = aviso;
    $('aviso-campo').hidden = !aviso;
  }

  function abrirEditor(i, base) {
    estado.editando = i;
    var regra = base || (i >= 0 ? estado.regras[i] : { tipo: 'cep', formatar: true });
    $('editor-titulo').textContent = i >= 0 ? 'Editar regra' : 'Nova regra';
    $('erro-form').textContent = '';
    $('busca-form').value = '';
    $('busca-campo').value = '';
    preencherSelectTipo();
    $('tipo').value = regra.tipo || 'cep';
    renderForms((regra.formularios || []).map(String));
    renderCampos((regra.campos || []).map(String));
    renderOpcoesTipo(regra);
    $('obrigatorio').checked = !!regra.obrigatorio;
    $('bloquearEnchimento').checked = regra.bloquearEnchimento !== false;
    $('formatar').checked = regra.formatar !== false;
    $('mensagem').value = regra.mensagem || '';
    $('lista-status').innerHTML = STATUS.map(function (s) {
      return '<label><input type="checkbox" value="' + s[0] + '"' + ((regra.status || []).indexOf(s[0]) >= 0 ? ' checked' : '') + '> ' + s[1] + '</label>';
    }).join('');
    $('teste-valor').value = '';
    testar();
    $('editor').hidden = false;
    $('conteudo').hidden = true;
    document.querySelector('.topo').hidden = true;
    window.scrollTo(0, 0);
    $('busca-campo').focus({ preventScroll: true });
  }

  function fecharEditor() {
    $('editor').hidden = true;
    $('conteudo').hidden = false;
    document.querySelector('.topo').hidden = false;
    estado.editando = null;
  }

  function regraDoFormulario() {
    var r = {
      campos: camposSelecionados().map(Number),
      tipo: $('tipo').value,
      obrigatorio: $('obrigatorio').checked || undefined,
      formatar: $('formatar').checked,
      bloquearEnchimento: $('bloquearEnchimento').checked ? undefined : false,
      formularios: formsSelecionados().map(Number),
      status: Array.prototype.map.call(document.querySelectorAll('#lista-status input:checked'), function (c) { return c.value; }),
      mensagem: $('mensagem').value.trim()
    };
    r.nomes = {};
    r.camposNumericos = [];
    r.campos.forEach(function (id) {
      var c = estado.camposPorId[String(id)];
      if (!c) return;
      r.nomes[String(id)] = c.title;
      if (c.type === 'integer' || c.type === 'decimal') r.camposNumericos.push(id);
    });
    var semMascara = r.campos.length > 0 && r.camposNumericos.length === r.campos.length;
    if (estado.editando >= 0 && estado.regras[estado.editando].ativo === false) r.ativo = false;
    Array.prototype.forEach.call(document.querySelectorAll('#opcoes-tipo [data-opcao]'), function (el) {
      var k = el.getAttribute('data-opcao');
      if (el.type === 'checkbox') { if (el.checked && !(k === 'mascara' && semMascara)) r[k] = true; return; }
      var v = el.value.trim();
      if (v === '') { if (k === 'prefixos') r[k] = []; return; }
      if (el.getAttribute('data-tipo') === 'number') r[k] = Number(v.replace(',', '.'));
      else if (el.getAttribute('data-tipo') === 'lista') r[k] = v.split(',').map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean);
      else r[k] = v;
    });
    return r;
  }

  function testar() {
    var saida = $('teste-resultado');
    var valor = $('teste-valor').value;
    if (!valor) { saida.className = 'dica'; saida.textContent = 'O resultado aparece aqui.'; return; }
    try {
      var regra = V.lerRegras(JSON.stringify([Object.assign(regraDoFormulario(), { campos: [1], camposNumericos: [], ativo: true })]))[0];
      var r = V.validar(valor, regra);
      saida.className = r.ok ? 'ok' : 'erro';
      saida.textContent = r.ok
        ? '✓ Aceito' + (regra.formatar && r.valor !== valor ? ' — será gravado como "' + r.valor + '"' : '')
        : '✕ Bloqueado: ' + r.erro;
    } catch (e) {
      saida.className = 'erro';
      saida.textContent = e.message;
    }
  }

  $('busca-form').addEventListener('input', function () { renderForms(formsSelecionados()); });
  $('lista-forms').addEventListener('change', function () { renderForms(formsSelecionados()); renderCampos(camposSelecionados()); });
  $('busca-campo').addEventListener('input', function () { renderCampos(camposSelecionados()); });
  $('lista-campos').addEventListener('change', avisoCampo);
  $('tipo').addEventListener('change', function () { renderOpcoesTipo(regraDoFormulario()); avisoCampo(); testar(); });
  $('form-regra').addEventListener('input', function (ev) { if (ev.target.id !== 'busca-campo' && ev.target.id !== 'busca-form') testar(); });
  $('form-regra').addEventListener('change', testar);
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !$('editor').hidden) fecharEditor(); });

  function erroEditor(msg) {
    $('erro-form').textContent = msg;
    toast(msg, true);
  }

  $('form-regra').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var regra = regraDoFormulario();
    if (!regra.campos.length) { erroEditor('Marque pelo menos um campo.'); return; }
    try {
      V.lerRegras(JSON.stringify([regra]));
    } catch (e) {
      erroEditor(e.message.replace(/^Regra #1:? ?/, ''));
      return;
    }
    var novas = estado.regras.slice();
    if (estado.editando >= 0) novas[estado.editando] = regra; else novas.push(regra);
    var botoes = document.querySelectorAll('#form-regra button[type=submit]');
    Array.prototype.forEach.call(botoes, function (b) { b.disabled = true; });
    salvarNoZendesk(novas).then(function () {
      fecharEditor();
      toast('Regra salva. Os agentes passam a ver a mudança ao recarregar o Zendesk.');
    }).catch(function (e) {
      erroEditor('Erro ao salvar: ' + mensagemErroApi(e));
    }).then(function () { Array.prototype.forEach.call(botoes, function (b) { b.disabled = false; }); });
  });

  iniciar();
})();
