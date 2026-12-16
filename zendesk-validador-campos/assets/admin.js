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
  var NOMES_TIPO_CAMPO = { text: 'Texto', textarea: 'Multilinha', integer: 'Numérico', decimal: 'Decimal', regexp: 'Regex', date: 'Data' };
  // Campos que podem entrar nas condições de uma regra de negócio.
  var TIPOS_CONDICAO = ['tagger', 'multiselect', 'checkbox', 'text', 'textarea', 'integer', 'decimal', 'regexp', 'date'];
  var NOMES_TIPO_CONDICAO = { tagger: 'Lista suspensa', multiselect: 'Múltipla escolha', checkbox: 'Caixa de seleção', date: 'Data' };
  var FUNCOES_PADRAO = [{ id: 'admin', nome: 'Administrador' }, { id: 'agent', nome: 'Agente' }];

  var ICONES = {
    busca: '<path d="M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm10 2-4.3-4.3"/>',
    form: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    grupo: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 4.5a3.2 3.2 0 0 1 0 6.2M21 20c0-2.6-1.6-4.8-3.9-5.6"/>',
    funcao: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/>',
    status: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    msg: '<path d="M4 5h16v11H8l-4 4z"/>',
    regra: '<rect x="3" y="4" width="18" height="7" rx="1.5"/><path d="M8 17.5l2.6 2.5L16.5 14"/>'
  };
  function icone(nome, tam) {
    tam = tam || 13;
    return '<svg viewBox="0 0 24 24" width="' + tam + '" height="' + tam + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONES[nome] + '</svg>';
  }

  var estado = {
    installationId: null,
    configuracoes: {},
    vista: 'vigor', // 'agendadas' = editando as alterações agendadas
    leitura: false, // pessoa sem perfil de administrador, com abas liberadas pela função (só ver)
    abasLiberadas: null,
    agendamento: null,
    regrasSalvas: '[]', // texto como está no Zendesk (para detectar edição simultânea)
    regras: [],
    campos: [], camposPorId: {},
    formularios: [], formsPorId: {},
    grupos: [], gruposPorId: {},
    funcoes: FUNCOES_PADRAO.slice(), funcoesPorId: {},
    busca: '',
    aba: 'regras',
    formsTodos: {},
    editando: null, // índice da regra em edição, ou -1 para nova
    tipoAnterior: null,
    condicoes: [] // condições da regra de negócio em edição: [{ campo, op, valores, busca }]
  };

  // ------------------------------------------------------------ util

  function $(id) { return document.getElementById(id); }
  function todos(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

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

  function porNome(a, b) { return (a.nome || a.name || a.title).localeCompare(b.nome || b.name || b.title, 'pt-BR'); }
  function valorRadio(nome) { var el = document.querySelector('input[name="' + nome + '"]:checked'); return el ? el.value : ''; }
  function marcarRadio(nome, valor) {
    todos('input[name="' + nome + '"]').forEach(function (el) { el.checked = el.value === valor; });
  }

  // ------------------------------------------------------------ carga

  function iniciar() {
    return client.get('currentUser').then(function (r) {
      if (r.currentUser) estado.usuario = { id: r.currentUser.id, name: r.currentUser.name };
      var restrito = function () {
        $('conteudo').innerHTML = '<div class="cartao vazio"><div class="icone-grande">' + icone('funcao', 26) + '</div>' +
          '<h3>Acesso restrito</h3><p>Sua função não tem acesso ao Validador de Campos. Se precisar ver o Painel ou a página de Agentes, ' +
          'peça a um administrador para liberar em Regras › Liberações por função.</p></div>';
      };
      if (!r.currentUser) return restrito();
      var ehAdmin = r.currentUser.role === 'admin';
      return client.metadata().then(function (meta) {
        estado.installationId = meta.installationId;
        if (ehAdmin) return carregarInstalacao();
        // Sem perfil de administrador: vale o que estiver liberado para a função da pessoa (só leitura).
        var s = meta.settings || {};
        return client.request({ url: '/api/v2/users/me.json', type: 'GET' }).catch(function () { return {}; }).then(function (d) {
          var u = d.user || {};
          var chave = u.custom_role_id ? 'cr:' + u.custom_role_id : 'agent';
          var abas = (lerAcessos(s)[chave] || []).filter(function (a) { return ABAS.indexOf(a) >= 0; });
          if (!abas.length) throw { restrito: true };
          estado.leitura = true;
          estado.abasLiberadas = abas;
          estado.aba = abas[0];
          estado.configuracoes = s;
          estado.regrasSalvas = s.regras || '[]';
          try { estado.regras = V.lerRegras(estado.regrasSalvas, { incluirInativas: true, agrupadas: true }); } catch (e) { estado.regras = []; }
        });
      }).then(function () {
        return Promise.all([
          null,
          buscarTodos('/api/v2/ticket_fields.json', 'ticket_fields'),
          buscarTodos('/api/v2/ticket_forms.json', 'ticket_forms'),
          buscarTodos('/api/v2/groups.json', 'groups').catch(function () { return []; }),
          // Funções personalizadas só existem em alguns planos; sem elas, ficam Administrador e Agente.
          buscarTodos('/api/v2/custom_roles.json', 'custom_roles').catch(function () { return []; })
        ]);
      }).then(function (res) {
        estado.campos = res[1].filter(function (c) { return c.active && TIPOS_DE_CAMPO.concat(['date']).indexOf(c.type) >= 0; }).sort(porNome);
        res[1].forEach(function (c) { estado.camposPorId[String(c.id)] = c; });
        res[2].forEach(function (f) { estado.formsTodos[String(f.id)] = f; });
        estado.formularios = res[2].filter(function (f) { return f.active !== false; }).sort(porNome);
        estado.formularios.forEach(function (f) { estado.formsPorId[String(f.id)] = f; });
        estado.grupos = res[3].filter(function (g) { return !g.deleted; }).sort(porNome);
        estado.grupos.forEach(function (g) { estado.gruposPorId[String(g.id)] = g; });
        estado.funcoes = FUNCOES_PADRAO.concat(res[4].map(function (cr) { return { id: 'cr:' + cr.id, nome: cr.name }; }).sort(porNome));
        estado.funcoes.forEach(function (f) { estado.funcoesPorId[f.id] = f; });
        $('abas').hidden = false;
        if (estado.leitura) {
          document.body.classList.add('leitura');
          todos('#abas [data-aba]').forEach(function (b) { b.hidden = estado.abasLiberadas.indexOf(b.getAttribute('data-aba')) < 0; });
          monitor = window.MonitorAdmin(ctx);
          return render();
        }
        monitor = window.MonitorAdmin(ctx);
        return promoverSeVenceu().catch(function (e) {
          toast('O horário das alterações agendadas já passou, mas não foi possível aplicá-las: ' + mensagemErroApi(e), true);
        }).then(render);
      });
    }).catch(function (e) {
      if (e && e.restrito) {
        $('conteudo').innerHTML = '<div class="cartao vazio"><div class="icone-grande">' + icone('funcao', 26) + '</div>' +
          '<h3>Acesso restrito</h3><p>Sua função não tem acesso ao Validador de Campos. Se precisar ver o Painel ou a página de Agentes, ' +
          'peça a um administrador para liberar em Regras › Liberações por função.</p></div>';
        return;
      }
      $('conteudo').innerHTML = '<div class="cartao vazio"><h3>Não foi possível carregar</h3><p>' + esc(mensagemErroApi(e)) + '</p></div>';
    });
  }

  function novoId() { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  var ABAS = ['regras', 'painel', 'agentes', 'log', 'saude', 'auditoria'];
  var NOMES_ABAS = { regras: 'Regras (só ver)', painel: 'Painel', agentes: 'Agentes', log: 'Log', saude: 'Inconsistências', auditoria: 'Auditoria' };
  function lerAcessos(s) {
    try { var a = JSON.parse(s.acessos || '{}'); return a && typeof a === 'object' ? a : {}; } catch (e) { return {}; }
  }

  function lerAgendamento(s) {
    if (!s.agendamento || !s.regras_agendadas) return null;
    try { var a = JSON.parse(s.agendamento); return a && a.para ? a : null; } catch (e) { return null; }
  }

  // Passou do horário marcado: as regras agendadas viram as regras em vigor (os agentes já as usam desde o horário).
  function promoverSeVenceu() {
    var ag = estado.agendamento;
    if (!ag || ag.para > Date.now() / 1000) return Promise.resolve();
    var regrasNovas = estado.configuracoes.regras_agendadas;
    return client.request({ url: '/api/v2/apps/installations/' + estado.installationId + '.json', type: 'PUT', contentType: 'application/json',
      data: JSON.stringify({ settings: { regras: regrasNovas, versao_regras: String(ag.para), regras_agendadas: '', agendamento: '' } }) })
      .then(function () {
        estado.vista = 'vigor';
        if (monitor) monitor.gravarAuditoria([{ acao: 'Agendamento', nome: 'Alterações agendadas',
          detalhes: ['Entraram em vigor no horário marcado (' + dataHora(ag.para) + ')' + (ag.por ? ', agendadas por ' + ag.por : '')] }]);
        return carregarInstalacao();
      });
  }

  function dataHora(ts) {
    return new Date(ts * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function lerSettings(d) { return (d.settings) || (d.installation && d.installation.settings) || {}; }

  function carregarInstalacao() {
    return client.request({ url: '/api/v2/apps/installations/' + estado.installationId + '.json', type: 'GET' })
      .then(function (d) {
        var s = lerSettings(d);
        estado.configuracoes = s;
        estado.agendamento = lerAgendamento(s);
        if (!estado.agendamento) estado.vista = 'vigor';
        estado.regrasSalvas = (estado.vista === 'agendadas' ? s.regras_agendadas : s.regras) || '[]';
        try {
          estado.regras = V.lerRegras(estado.regrasSalvas, { incluirInativas: true, agrupadas: true });
          // Regras antigas ganham um id (gravado no próximo salvamento); o log usa esse id.
          estado.regras.forEach(function (r) { if (!r.id) r.id = novoId(); });
        } catch (e) {
          estado.regras = [];
          toast('As regras salvas estavam com problema e não puderam ser lidas: ' + e.message, true);
        }
      });
  }

  // Grava regras (e opções gerais) na instalação do app.
  function salvarNoZendesk(novasRegras, novasOpcoes, origem) {
    if (estado.leitura) return Promise.reject(new Error('Somente administradores podem alterar as regras.'));
    var url = '/api/v2/apps/installations/' + estado.installationId + '.json';
    var regrasAntes = estado.regras.slice();
    var opcoesAntes = { somente_alterados: estado.configuracoes.somente_alterados, avisar_ao_digitar: estado.configuracoes.avisar_ao_digitar };
    var texto = JSON.stringify(novasRegras.map(limparRegra), null, 1);
    var chave = estado.vista === 'agendadas' ? 'regras_agendadas' : 'regras';
    return client.request({ url: url, type: 'GET' }).then(function (d) {
      var lidas = lerSettings(d);
      var atual = lidas[chave] || '[]';
      if (atual !== estado.regrasSalvas || (chave === 'regras_agendadas' && !lerAgendamento(lidas))) {
        throw new Error('Outra pessoa alterou as regras enquanto você editava. Recarregue a página e tente de novo.');
      }
      var settings = Object.assign({}, novasOpcoes || {});
      settings[chave] = texto;
      estado.configuracoes[chave] = texto;
      if (chave === 'regras') {
        var versao = String(Math.floor(Date.now() / 1000));
        settings.versao_regras = versao;
        estado.configuracoes.versao_regras = versao;
      }
      return client.request({ url: url, type: 'PUT', contentType: 'application/json', data: JSON.stringify({ settings: settings }) });
    }).then(function () {
      estado.regrasSalvas = texto;
      estado.regras = novasRegras;
      if (novasOpcoes) Object.assign(estado.configuracoes, novasOpcoes);
      render();
      // Auditoria: não atrasa nem desfaz o salvamento se falhar.
      if (monitor) monitor.auditarRegras(normalizarParaAuditoria(regrasAntes), normalizarParaAuditoria(novasRegras), opcoesAntes, novasOpcoes, origem);
    });
  }

  // Lê as regras do mesmo jeito dos dois lados (antes e depois), para a auditoria só mostrar o que mudou de verdade.
  function normalizarParaAuditoria(lista) {
    try {
      var lidas = V.lerRegras(JSON.stringify(lista.map(limparRegra)), { incluirInativas: true, agrupadas: true });
      return lidas.map(function (r, i) { return Object.assign(limparRegra(r), { id: lista[i].id }); });
    } catch (e) { return lista.map(limparRegra); }
  }

  // Grava outras configurações (ex.: log) sem mexer nas regras.
  function salvarConfiguracao(obj) {
    if (estado.leitura) return Promise.reject(new Error('Somente administradores podem alterar as configurações.'));
    var url = '/api/v2/apps/installations/' + estado.installationId + '.json';
    return client.request({ url: url, type: 'PUT', contentType: 'application/json', data: JSON.stringify({ settings: obj }) })
      .then(function () { Object.assign(estado.configuracoes, obj); render(); });
  }

  function limparRegra(r) {
    var limpa = {};
    Object.keys(r).forEach(function (k) {
      var v = r[k];
      if (v === '' || v === undefined || v === null) return;
      if (Array.isArray(v) && !v.length) return;
      if (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length) return;
      limpa[k] = v;
    });
    limpa.campos = (limpa.campos || []).map(function (id) { return id === V.CAMPO_SOLICITANTE ? id : Number(id); });
    if (limpa.camposNumericos) limpa.camposNumericos = limpa.camposNumericos.map(Number);
    if (limpa.grupos) limpa.grupos = limpa.grupos.map(Number);
    else { delete limpa.gruposModo; delete limpa.grupoBase; }
    if (!limpa.funcoes) delete limpa.funcoesModo;
    if (limpa.gruposModo === 'somente') delete limpa.gruposModo;
    if (limpa.funcoesModo === 'somente') delete limpa.funcoesModo;
    if (limpa.grupoBase === 'agente') delete limpa.grupoBase;
    return limpa;
  }

  // ------------------------------------------------------------ lista de regras

  function nomeDoCampo(r, id) {
    if (id === V.CAMPO_SOLICITANTE) return 'Solicitante do ticket';
    var c = estado.camposPorId[String(id)];
    return c ? c.title : ((r.nomes && r.nomes[String(id)]) || 'Campo ' + id);
  }
  // Como a regra aparece em listas e no Painel.
  function nomesDaRegra(r) {
    if (r.tipo === 'bloqueio') return [r.nomeRegra || 'Regra de negócio'];
    return (r.campos || []).map(function (id) { return nomeDoCampo(r, id); });
  }

  // ---- texto das condições de uma regra de negócio
  var NOMES_OP = { igual: 'é', diferente: 'não é', vazio: 'está vazio', preenchido: 'está preenchido', contem: 'contém',
    agente: 'é um agente ou admin', proprio: 'é o próprio agente que está salvando', cliente: 'é um cliente (usuário final)' };
  function nomeDoCanal(v) { var c = V.CANAIS.filter(function (x) { return x[0] === v; })[0]; return c ? c[1] : v; }
  function nomeDaOpcao(campoId, valor) {
    if (String(campoId) === V.CAMPO_CANAL) return nomeDoCanal(valor);
    var c = estado.camposPorId[String(campoId)];
    var o = c && (c.custom_field_options || []).filter(function (x) { return String(x.value) === String(valor); })[0];
    return o ? o.name : valor;
  }
  function descreverCondicao(c, html) {
    var e = html ? esc : function (x) { return x; };
    var nome = String(c.campo) === V.CAMPO_CANAL ? 'Canal do ticket' : String(c.campo) === V.CAMPO_SOLICITANTE ? 'Solicitante' : nomeDoCampo({}, c.campo);
    var campo = estado.camposPorId[String(c.campo)];
    var op = NOMES_OP[c.op] || c.op;
    if (campo && campo.type === 'checkbox') op = c.op === 'vazio' ? 'está desmarcado' : c.op === 'preenchido' ? 'está marcado' : op;
    var valores = (c.valores || []).map(function (v) { return nomeDaOpcao(c.campo, v); });
    var txt = (html ? '<b>' + e(nome) + '</b> ' : nome + ' ') + op;
    if (valores.length) txt += ' ' + (html ? '<b>' : '"') + e(resumirNomes(valores, 3).replace(/, /g, ' ou ')) + (html ? '</b>' : '"');
    return txt;
  }

  function nomeDoGrupo(id) { var g = estado.gruposPorId[String(id)]; return g ? g.name : 'Grupo ' + id; }
  function nomeDaFuncao(id) { var f = estado.funcoesPorId[String(id)]; return f ? f.nome : String(id); }
  function nomeDoForm(id) { var f = estado.formsPorId[String(id)]; return f ? f.name : 'Formulário ' + id; }

  function resumirNomes(nomes, max) {
    return nomes.length <= max ? nomes.join(', ') : nomes.slice(0, max).join(', ') + ' +' + (nomes.length - max);
  }

  function condicoesDaRegra(r) {
    var c = [];
    c.push('<span class="cond">' + icone('form') + (r.formularios && r.formularios.length
      ? '<b>' + esc(resumirNomes(r.formularios.map(nomeDoForm), 2)) + '</b>'
      : 'Todos os formulários') + '</span>');
    if (r.grupos && r.grupos.length) {
      var exG = r.gruposModo === 'exceto';
      c.push('<span class="cond' + (exG ? ' exceto' : '') + '">' + icone('grupo') +
        (exG ? 'Exceto ' : 'Só ') + (r.grupoBase === 'ticket' ? 'tickets do grupo ' : 'grupo ') +
        '<b>' + esc(resumirNomes(r.grupos.map(nomeDoGrupo), 2)) + '</b></span>');
    }
    if (r.funcoes && r.funcoes.length) {
      var exF = r.funcoesModo === 'exceto';
      c.push('<span class="cond' + (exF ? ' exceto' : '') + '">' + icone('funcao') +
        (exF ? 'Exceto ' : 'Só ') + '<b>' + esc(resumirNomes(r.funcoes.map(nomeDaFuncao), 2)) + '</b></span>');
    }
    if (r.status && r.status.length) {
      var nomes = r.status.map(function (s) { var st = STATUS.filter(function (x) { return x[0] === s; })[0]; return st ? st[1] : s; });
      c.push('<span class="cond">' + icone('status') + 'Ao salvar como <b>' + esc(nomes.join(', ')) + '</b></span>');
    }
    if (r.mensagem) c.push('<span class="cond">' + icone('msg') + '"' + esc(r.mensagem) + '"</span>');
    return c.join('');
  }

  // ------------------------------------------------------------ abas

  var monitor = null;
  function problemas() {
    var campos = {};
    Object.keys(estado.camposPorId).forEach(function (id) { campos[id] = estado.camposPorId[id]; });
    return window.SaudeRegras.diagnosticar(estado.regras, {
      campos: campos, formularios: estado.formsTodos, grupos: estado.gruposPorId, funcoes: estado.funcoesPorId
    });
  }

  function irPara(aba) {
    if (estado.leitura && estado.abasLiberadas.indexOf(aba) < 0) return;
    estado.aba = aba;
    window.scrollTo(0, 0);
    render();
  }

  function render() {
    var lista = problemas();
    var cont = $('contador-saude');
    var erros = lista.filter(function (p) { return p.nivel === 'erro'; }).length;
    cont.hidden = !lista.length;
    cont.textContent = lista.length;
    cont.className = 'contador' + (erros ? ' erro' : '');
    todos('#abas [data-aba]').forEach(function (b) {
      var ativa = b.getAttribute('data-aba') === estado.aba;
      b.classList.toggle('ativa', ativa);
      b.setAttribute('aria-selected', ativa ? 'true' : 'false');
    });
    if (estado.aba !== 'regras') {
      if (!monitor) monitor = window.MonitorAdmin(ctx);
      return monitor[estado.aba]($('conteudo'));
    }
    renderRegras(lista);
  }

  function renderRegras(listaProblemas) {
    var probPorRegra = {};
    listaProblemas.forEach(function (p) {
      var x = probPorRegra[p.regra] = probPorRegra[p.regra] || { erro: 0, aviso: 0 };
      x[p.nivel]++;
    });
    var termo = estado.busca.trim().toLowerCase();
    var ativas = estado.regras.filter(function (r) { return r.ativo !== false; });
    var camposProtegidos = {};
    ativas.forEach(function (r) {
      if (r.tipo === 'bloqueio') return;
      r.campos.forEach(function (id) { camposProtegidos[id] = true; });
    });

    var itens = estado.regras.map(function (r, i) {
      var negocio = r.tipo === 'bloqueio';
      var banco = r.tipo === 'dados_bancarios';
      var nomes = r.campos.map(function (id) { return nomeDoCampo(r, id); });
      var desc = V.descricoes[r.tipo] || { nome: r.tipo };
      var textoBusca = nomes.join(' ') + ' ' + r.campos.join(' ') + ' ' + desc.nome + ' ' + (r.mensagem || '') + ' ' +
        (negocio ? (r.nomeRegra || '') + ' ' + (r.condicoes || []).map(function (c) { return descreverCondicao(c, false); }).join(' ') : '');
      if (termo && textoBusca.toLowerCase().indexOf(termo) < 0) return '';
      var faltando = r.campos.filter(function (id) { return id !== V.CAMPO_SOLICITANTE && !estado.camposPorId[String(id)]; });
      var extras = [];
      if (r.soVazio) extras.push('só bloqueia vazio');
      else if (r.obrigatorio) extras.push('obrigatório');
      if (r.mascara) extras.push('com máscara');
      if (r.prefixos && r.prefixos.length) extras.push('aceita ' + r.prefixos.join('/') + ' no início');
      if (r.sufixos && r.sufixos.length) extras.push('aceita ' + r.sufixos.join('/') + ' no final');
      if (r.tipo === 'endereco_cep' && r.enderecos) {
        var rot = { rua: 'rua', bairro: 'bairro', cidade: 'cidade', estado: 'estado' };
        extras.push('preenche ' + Object.keys(rot).filter(function (k) { return r.enderecos.some(function (g) { return g[k]; }); }).map(function (k) { return rot[k]; }).join(', '));
      }
      if (r.minDigitos || r.maxDigitos) extras.push(r.minDigitos === r.maxDigitos ? r.minDigitos + ' dígitos' : (r.minDigitos || 0) + '–' + (r.maxDigitos || '∞') + ' dígitos');
      if (r.bloquearEnchimento === false && r.tipo !== 'solicitante_cliente') extras.push('aceita "-"');
      if (r.somenteProprioAgente) extras.push('só quando é o próprio agente');
      if (r.validarAntigos) extras.push('bloqueia valor antigo');
      if (r.registrarAlertas) extras.push('registra alertas');
      if (r.tipo === 'data' && r.periodo) extras.push({ futura: 'só data futura', hojeOuFutura: 'hoje ou futura', passada: 'só data passada', hojeOuPassada: 'hoje ou passada' }[r.periodo] || '');
      var PAPEIS = ['Banco: ', 'Agência: ', 'Conta: '];
      var chipsCampos = negocio
        ? '<div class="nome-negocio">' + esc(r.nomeRegra || 'Regra de negócio') + '</div>' +
          '<div class="resumo-condicoes">' + (r.acao === 'tag' ? 'Adiciona a tag ' + esc((r.tags || []).join(', ')) + ' quando '
            : r.acao === 'ambos' ? 'Bloqueia e adiciona a tag ' + esc((r.tags || []).join(', ')) + ' quando ' : 'Bloqueia quando ') + ((r.condicoes || []).length
            ? (r.condicoes || []).map(function (c) { return descreverCondicao(c, true); }).join(' <span class="e">' + (r.juncao === 'ou' ? 'ou' : 'e') + '</span> ')
            : 'o ticket é salvo no status escolhido') + '</div>'
        : r.campos.slice(0, 8).map(function (id, k) {
          var alerta = faltando.indexOf(id) >= 0;
          return '<span class="chip' + (alerta ? ' alerta' : '') + '" title="' + (alerta ? 'Campo não encontrado ou inativo' : '') + '">' +
            (banco ? PAPEIS[k] || '' : '') + esc(nomes[k]) + (id === V.CAMPO_SOLICITANTE ? '' : ' <span class="id">' + esc(id) + '</span>') + '</span>';
        }).join('') + (r.campos.length > 8 ? '<span class="chip">+ ' + (r.campos.length - 8) + ' campos</span>' : '') +
        ((r.condicoes || []).length ? '<div class="resumo-condicoes">Só valida quando ' +
          r.condicoes.map(function (c) { return descreverCondicao(c, true); }).join(' <span class="e">' + (r.juncao === 'ou' ? 'ou' : 'e') + '</span> ') + '</div>' : '');

      return '<div class="regra' + (r.ativo === false ? ' inativa' : '') + '">' +
        '<label class="toggle" title="' + (r.ativo === false ? 'Ativar' : 'Desativar') + ' regra"><input type="checkbox" data-acao="ativar" data-i="' + i + '"' +
          (r.ativo === false ? '' : ' checked') + '><span></span></label>' +
        '<div class="regra-corpo">' +
          '<div class="regra-topo"><span class="pill t-' + esc(r.tipo) + '">' + esc(desc.nome) + '</span>' +
            (r.campos.length > 1 && !negocio && !banco ? '<span class="extras">' + r.campos.length + ' campos</span>' : '') +
            (extras.length ? '<span class="extras">· ' + esc(extras.join(' · ')) + '</span>' : '') +
            (r.ativo === false ? '<span class="extras">· desativada</span>' : '') +
            (probPorRegra[i] ? '<button type="button" class="selo-problema' + (probPorRegra[i].erro ? ' erro' : '') + '" data-acao="ir-saude">' +
              (probPorRegra[i].erro ? '✕ ' : '! ') + (probPorRegra[i].erro + probPorRegra[i].aviso) +
              ((probPorRegra[i].erro + probPorRegra[i].aviso) > 1 ? ' inconsistências' : ' inconsistência') + '</button>' : '') + '</div>' +
          '<div class="regra-campos">' + chipsCampos + '</div>' +
          '<div class="regra-cond">' + condicoesDaRegra(r) + '</div>' +
        '</div>' +
        '<div class="regra-acoes">' +
          '<button class="btn link" data-acao="editar" data-i="' + i + '">Editar</button>' +
          '<button class="btn link" data-acao="duplicar" data-i="' + i + '">Duplicar</button>' +
          '<button class="btn link perigo" data-acao="excluir" data-i="' + i + '">Excluir</button>' +
        '</div>' +
      '</div>';
    }).join('');

    var lista;
    if (!estado.regras.length) {
      lista = '<div class="cartao vazio"><div class="icone-grande">' + icone('regra', 28) + '</div>' +
        '<h3>Nenhuma regra ainda</h3><p>Crie a primeira regra para começar a validar os campos dos tickets.</p>' +
        '<button class="btn primario" data-acao="nova">+ Nova regra</button></div>';
    } else if (!itens) {
      lista = '<div class="cartao vazio"><p>Nenhuma regra encontrada para "' + esc(estado.busca) + '".</p></div>';
    } else {
      lista = '<div class="cartao regras">' + itens + '</div>';
    }

    var somente = estado.configuracoes.somente_alterados !== false && estado.configuracoes.somente_alterados !== 'false';
    var avisar = estado.configuracoes.avisar_ao_digitar !== false && estado.configuracoes.avisar_ao_digitar !== 'false';

    $('conteudo').innerHTML =
      '<div class="resumo quatro">' +
        '<div class="cartao ok"><div class="valor">' + ativas.length + '</div><div class="legenda">regras ativas</div></div>' +
        '<div class="cartao info"><div class="valor">' + Object.keys(camposProtegidos).length + '</div><div class="legenda">campos validados</div></div>' +
        '<div class="cartao neutro"><div class="valor">' + (estado.regras.length - ativas.length) + '</div><div class="legenda">regras desativadas</div></div>' +
        '<button type="button" class="cartao ' + (listaProblemas.some(function (p) { return p.nivel === 'erro'; }) ? 'alerta' : listaProblemas.length ? 'atencao' : 'ok') + ' clicavel" data-acao="ir-saude"><div class="valor">' + listaProblemas.length + '</div>' +
          '<div class="legenda">inconsistências' + (listaProblemas.length ? ' · ver' : '') + '</div></button>' +
      '</div>' +
      (estado.leitura ? '<div class="faixa info-faixa">Você está vendo as regras em modo leitura. Só administradores podem criar ou alterar regras.</div>' : '') +
      '<div class="ferramentas">' +
        '<button id="btn-nova" class="btn primario so-admin" data-acao="nova">+ Nova regra</button>' +
        '<div class="busca">' + icone('busca', 15) + '<input type="search" id="busca" placeholder="Buscar por campo, ID, tipo ou mensagem…" value="' + esc(estado.busca) + '"></div>' +
      '</div>' +
      (monitor && !estado.leitura ? monitor.linhaPublicacao() : '') +
      lista +
      (estado.leitura ? '' :
      '<section class="cartao secao"><h3>Configurações gerais</h3><div class="interruptores">' +
        '<label class="interruptor"><input type="checkbox" id="opt-somente"' + (somente ? ' checked' : '') + '><span class="trilho"></span>' +
          'Valores antigos fora do padrão (ex.: vindos de integração) só bloqueiam se o agente alterar o campo</label>' +
        '<label class="interruptor"><input type="checkbox" id="opt-avisar"' + (avisar ? ' checked' : '') + '><span class="trilho"></span>' +
          'Avisar o agente enquanto ele digita (além de bloquear ao salvar)</label>' +
      '</div>' + blocoLog() + '</section>' +
      '<details class="cartao secao"><summary>Importar / exportar regras (JSON)</summary>' +
        '<p class="dica">Use para copiar regras entre ambientes (ex.: sandbox → produção) ou fazer backup.</p>' +
        '<textarea id="json-regras" spellcheck="false">' + esc(JSON.stringify(estado.regras.map(limparRegra), null, 2)) + '</textarea>' +
        '<button class="btn" data-acao="importar">Substituir regras por este JSON</button>' +
      '</details>' + blocoLiberacoes());

    var busca = $('busca');
    busca.addEventListener('input', function () {
      estado.busca = busca.value;
      var pos = busca.selectionStart;
      render();
      var b = $('busca'); b.focus(); b.setSelectionRange(pos, pos);
    });
    if (estado.leitura) return;
    $('opt-somente').addEventListener('change', salvarOpcoes);
    $('opt-avisar').addEventListener('change', salvarOpcoes);
    if ($('opt-retencao')) $('opt-retencao').addEventListener('change', function () {
      var cfg = {};
      try { cfg = JSON.parse(estado.configuracoes.log || '{}') || {}; } catch (e) { cfg = {}; }
      cfg.retencaoDias = Number($('opt-retencao').value);
      salvarConfiguracao({ log: JSON.stringify(cfg) }).then(function () {
        toast(cfg.retencaoDias ? 'Registros com mais de ' + cfg.retencaoDias + ' dias serão apagados.' : 'Os registros não serão apagados.');
        if (monitor) monitor.gravarAuditoria([{ acao: 'Configuração', nome: 'Limpeza do log', detalhes: ['Retenção: ' + (cfg.retencaoDias ? cfg.retencaoDias + ' dias' : 'nunca apagar')] }]);
      }).catch(function (e) { toast('Erro ao salvar: ' + mensagemErroApi(e), true); });
    });
  }

  // Estado do registro de bloqueios, sempre visível em Configurações gerais.
  function blocoLog() {
    var cfg = {};
    try { cfg = JSON.parse(estado.configuracoes.log || '{}') || {}; } catch (e) { cfg = {}; }
    var texto, botao;
    if (!cfg.objeto) {
      texto = '<b>Registro de bloqueios: desligado.</b> Ative para ver o Painel, o ranking de Agentes e o Log.';
      botao = '<button class="btn primario" data-acao="ativar-log">Ativar registro de bloqueios</button>';
    } else if (cfg.ativo === false) {
      texto = '<b>Registro de bloqueios: pausado.</b> Novos bloqueios não estão sendo gravados.';
      botao = '<button class="btn" data-acao="retomar-log">Retomar</button>';
    } else {
      texto = '<b>Registro de bloqueios: ligado.</b> Cada bloqueio fica no Log (os agentes precisam recarregar o Zendesk após ativar).';
      botao = '<button class="btn link" data-acao="pausar-log">Pausar</button>';
    }
    var ret = monitor ? monitor.retencaoDias() : 180;
    var retencao = cfg.objeto ? '<div class="linha-log"><span><b>Limpeza automática do log:</b> apagar registros com mais de ' +
      '<select id="opt-retencao">' + [[90, '90 dias'], [180, '180 dias'], [365, '1 ano'], [0, 'nunca apagar']].map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === ret ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select>. Roda quando um admin abre o app (uma vez por dia). A auditoria nunca é apagada.</span></div>' : '';
    return '<div class="linha-log"><span>' + texto + '</span>' + botao + '</div>' + retencao +
      (estado.erroLog ? '<div class="faixa erro-faixa">' + esc(estado.erroLog) + '</div>' : '');
  }

  // Liberações por função: quem não é administrador pode ver (nunca alterar) as abas marcadas.
  function blocoLiberacoes() {
    var acessos = lerAcessos(estado.configuracoes);
    var funcoes = estado.funcoes.filter(function (f) { return f.id !== 'admin'; });
    var abas = ABAS;
    var linhas = funcoes.map(function (f) {
      var lib = acessos[f.id] || [];
      return '<tr><td>' + esc(f.id === 'agent' ? 'Agente (sem função personalizada)' : f.nome) + '</td>' + abas.map(function (a) {
        return '<td><input type="checkbox" aria-label="' + esc(NOMES_ABAS[a] + ' para ' + f.nome) + '" data-lib="' + esc(f.id + '|' + a) + '"' +
          (lib.indexOf(a) >= 0 ? ' checked' : '') + '></td>';
      }).join('') + '</tr>';
    }).join('');
    var total = Object.keys(acessos).filter(function (k) { return (acessos[k] || []).length; }).length;
    return '<details class="cartao secao liberacoes"' + (estado.libAberto ? ' open' : '') + '><summary>Liberações por função' +
      (total ? ' · ' + total + ' função(ões) com acesso' : '') + '</summary>' +
      '<p class="dica">Administradores sempre veem e alteram tudo. Marque o que outras funções (ex.: coordenadoras, Team Leaders) podem <b>ver</b> no app. ' +
      'Ninguém além de administradores consegue criar, editar, excluir ou ativar regras, nem mudar configurações: o próprio Zendesk só deixa administradores alterarem o app. ' +
      'As páginas Painel, Agentes, Log e Auditoria mostram nomes de agentes e números de tickets.</p>' +
      '<div class="scroll"><table class="tabela liberacoes"><thead><tr><th>Função</th>' +
      abas.map(function (a) { return '<th>' + esc(NOMES_ABAS[a]) + '</th>'; }).join('') + '</tr></thead><tbody>' + linhas + '</tbody></table></div>' +
      '<p class="dica">Vale depois que a pessoa recarregar o Zendesk.</p></details>';
  }

  function mudarLiberacao(el) {
    if (estado.leitura) return;
    estado.libAberto = true;
    var partes = el.getAttribute('data-lib').split('|');
    var acessos = lerAcessos(estado.configuracoes);
    var lista = (acessos[partes[0]] || []).filter(function (a) { return a !== partes[1]; });
    if (el.checked) lista.push(partes[1]);
    lista.sort(function (x, y) { return ABAS.indexOf(x) - ABAS.indexOf(y); });
    if (lista.length) acessos[partes[0]] = lista; else delete acessos[partes[0]];
    var funcao = (estado.funcoesPorId[partes[0]] || {}).nome || partes[0];
    salvarConfiguracao({ acessos: JSON.stringify(acessos) }).then(function () {
      toast((el.checked ? 'Liberado: ' : 'Retirado: ') + NOMES_ABAS[partes[1]] + ' para ' + funcao + '.');
      if (monitor) monitor.gravarAuditoria([{ acao: 'Configuração', nome: 'Liberações por função',
        detalhes: [funcao + ': ' + (lista.length ? lista.map(function (a) { return NOMES_ABAS[a]; }).join(', ') : 'sem acesso')] }]);
    }).catch(function (e) { toast('Erro ao salvar: ' + mensagemErroApi(e), true); render(); });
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
    if (estado.leitura && ['nova', 'editar', 'duplicar', 'excluir', 'importar'].indexOf(acao) >= 0) return;
    if (acao === 'nova') abrirEditor(-1);
    else if (acao === 'editar') abrirEditor(i);
    else if (acao === 'duplicar') abrirEditor(-1, Object.assign({}, estado.regras[i], { id: undefined, campos: [], nomes: {} }));
    else if (acao === 'excluir') excluir(i, alvo);
    else if (acao === 'fechar') fecharEditor();
    else if (acao === 'importar') importar(alvo);
    else if (acao === 'testar-api-cep') testarApiCep();
    else if (acao === 'add-endereco') {
      lerGruposEndereco();
      estado.gruposEndereco.push({ cep: '', rua: '', bairro: '', cidade: '', estado: '' });
      renderGruposEndereco();
      var novo = $('end-cep-' + (estado.gruposEndereco.length - 1));
      if (novo) novo.focus();
    } else if (acao === 'rem-endereco') {
      lerGruposEndereco();
      estado.gruposEndereco.splice(Number(alvo.getAttribute('data-k')), 1);
      renderGruposEndereco();
    }
    else if (acao === 'ir-saude') irPara('saude');
    else if (acao === 'add-condicao') {
      estado.condicoes.push({ campo: '', op: 'igual', valores: [], busca: '' });
      renderCondicoes();
      var sels = todos('#condicoes select[data-c=campo]');
      if (sels.length) sels[sels.length - 1].focus();
    } else if (acao === 'rem-condicao') {
      estado.condicoes.splice(Number(alvo.getAttribute('data-k')), 1);
      renderCondicoes();
    }
    else if (acao === 'usar-solicitante') {
      $('busca-campo').value = '';
      $('tipo').value = 'solicitante_cliente';
      aoTrocarTipo();
      renderCampos(selecionados('lista-campos'));
      $('info-solicitante').scrollIntoView({ block: 'center' });
    }
  });

  document.addEventListener('change', function (ev) {
    if (ev.target.getAttribute('data-lib')) return mudarLiberacao(ev.target);
    if (ev.target.getAttribute('data-acao') !== 'ativar' || estado.leitura) return;
    var i = Number(ev.target.getAttribute('data-i'));
    var novas = estado.regras.slice();
    novas[i] = Object.assign({}, novas[i], { ativo: ev.target.checked });
    salvarNoZendesk(novas)
      .then(function () { toast(ev.target.checked ? 'Regra ativada.' : 'Regra desativada.'); })
      .catch(function (e) { toast('Erro ao salvar: ' + mensagemErroApi(e), true); render(); });
  });

  // O Zendesk bloqueia a janela de confirmação do navegador (window.confirm) dentro do app:
  // a confirmação é feita no próprio botão (1º clique arma, 2º clique confirma).
  function confirmarNoBotao(botao, texto, aviso) {
    if (botao && botao.getAttribute('data-armado') === '1') return true;
    if (!botao) return true;
    var original = botao.textContent;
    botao.setAttribute('data-armado', '1');
    botao.classList.add('armado');
    botao.textContent = texto;
    if (aviso) toast(aviso);
    setTimeout(function () {
      if (!document.body.contains(botao)) return;
      botao.removeAttribute('data-armado');
      botao.classList.remove('armado');
      botao.textContent = original;
    }, 6000);
    return false;
  }

  function excluir(i, botao) {
    var r = estado.regras[i];
    if (!r) return;
    if (!confirmarNoBotao(botao, 'Confirmar exclusão',
      'Clique em "Confirmar exclusão" para excluir a regra. Só a validação é removida: campos e tickets não mudam.')) return;
    var novas = estado.regras.slice();
    novas.splice(i, 1);
    salvarNoZendesk(novas)
      .then(function () { toast('Regra excluída.'); })
      .catch(function (e) { toast('Erro ao excluir: ' + mensagemErroApi(e), true); });
  }

  function importar(botao) {
    var regras;
    try {
      regras = V.lerRegras($('json-regras').value, { incluirInativas: true, agrupadas: true });
      regras.forEach(function (r) { if (!r.id) r.id = novoId(); });
    } catch (e) {
      return toast(e.message, true);
    }
    if (!confirmarNoBotao(botao, 'Confirmar: substituir ' + estado.regras.length + ' regra(s) por ' + regras.length,
      'As regras atuais serão substituídas pelas do JSON. Clique de novo para confirmar.')) return;
    salvarNoZendesk(regras, null, 'importar')
      .then(function () { toast(regras.length + ' regra(s) importada(s).'); })
      .catch(function (e) { toast('Erro ao importar: ' + mensagemErroApi(e), true); });
  }

  // ------------------------------------------------------------ editor: listas com caixas de seleção

  // Marcados ficam sempre no topo; abaixo, os que batem com a busca.
  function renderLista(idLista, itens, selecionados, termo, filtro) {
    var marcados = selecionados.map(function (id) {
      return itens.filter(function (x) { return String(x.id) === id; })[0] || { id: id, nome: id + ' (não encontrado)', extra: '' };
    });
    var outros = itens.filter(function (x) {
      var id = String(x.id);
      if (selecionados.indexOf(id) >= 0) return false;
      if (filtro && !filtro(x)) return false;
      return !termo || (x.nome + ' ' + id).toLowerCase().indexOf(termo) >= 0;
    });
    function linha(x, marcado) {
      return '<label><input type="checkbox" value="' + esc(x.id) + '"' + (marcado ? ' checked' : '') + '> <span>' + esc(x.nome) + '</span>' +
        (x.extra ? '<span class="id">' + esc(x.extra) + '</span>' : '') + '</label>';
    }
    $(idLista).innerHTML =
      marcados.map(function (x) { return linha(x, true); }).join('') +
      (marcados.length && outros.length ? '<hr>' : '') +
      outros.map(function (x) { return linha(x, false); }).join('') ||
      '<p class="nada">Nada encontrado.</p>';
  }

  function selecionados(idLista) {
    return todos('#' + idLista + ' input:checked').map(function (c) { return c.value; });
  }

  var ITENS = {
    forms: function () { return estado.formularios.map(function (f) { return { id: String(f.id), nome: f.name }; }); },
    campos: function () {
      return estado.campos.map(function (c) { return { id: String(c.id), nome: c.title, extra: (NOMES_TIPO_CAMPO[c.type] || c.type) + ' · ' + c.id }; });
    },
    grupos: function () { return estado.grupos.map(function (g) { return { id: String(g.id), nome: g.name }; }); },
    funcoes: function () { return estado.funcoes.map(function (f) { return { id: f.id, nome: f.nome }; }); }
  };

  function renderForms(sel) {
    renderLista('lista-forms', ITENS.forms(), sel, $('busca-form').value.trim().toLowerCase());
    contadorForms();
  }
  function contadorForms() {
    var n = selecionados('lista-forms').length;
    $('forms-selecionados').textContent = n ? n + ' formulário(s) selecionado(s). Só aparecem os campos que estão neles.' : 'Vale para todos os formulários.';
  }

  function renderCampos(sel) {
    var forms = selecionados('lista-forms');
    var permitidos = null;
    if (forms.length) {
      permitidos = {};
      forms.forEach(function (id) {
        var f = estado.formsPorId[id];
        (f && f.ticket_field_ids || []).forEach(function (cid) { permitidos[String(cid)] = true; });
      });
    }
    var termo = $('busca-campo').value.trim().toLowerCase();
    renderLista('lista-campos', ITENS.campos(), sel, termo,
      permitidos ? function (x) { return permitidos[x.id]; } : null);
    // O Solicitante não é campo personalizado: quem procura por ele aqui ganha um atalho para o tipo certo.
    if (termo.length >= 3 && /^(solic|requer|reque)/.test(termo)) {
      $('lista-campos').insertAdjacentHTML('afterbegin',
        '<div class="atalho-solicitante"><span><b>Solicitante</b> não é um campo personalizado; ele tem um tipo de regra próprio.</span>' +
        '<button type="button" class="btn primario" data-acao="usar-solicitante">Usar regra "Solicitante deve ser o cliente"</button></div>');
    }
    avisoCampo();
  }

  function renderGrupos(sel) {
    renderLista('lista-grupos', ITENS.grupos(), sel, $('busca-grupo').value.trim().toLowerCase());
    contadorQuem();
  }
  function renderFuncoes(sel) {
    renderLista('lista-funcoes', ITENS.funcoes(), sel, '');
    contadorQuem();
  }

  function contadorQuem() {
    var g = selecionados('lista-grupos').length;
    var f = selecionados('lista-funcoes').length;
    var base = valorRadio('grupoBase') === 'ticket' ? 'do ticket' : 'do agente';
    $('grupos-selecionados').textContent = !g ? 'Todos os grupos.'
      : valorRadio('gruposModo') === 'exceto'
        ? 'A regra NÃO vale quando o grupo ' + base + ' for um dos ' + g + ' marcado(s).'
        : 'A regra só vale quando o grupo ' + base + ' for um dos ' + g + ' marcado(s).';
    $('funcoes-selecionadas').textContent = !f ? 'Todas as funções.'
      : valorRadio('funcoesModo') === 'exceto'
        ? 'Agentes com as ' + f + ' função(ões) marcada(s) ficam livres desta regra.'
        : 'A regra só vale para agentes com as ' + f + ' função(ões) marcada(s).';
  }

  function avisoCampo() {
    var sel = selecionados('lista-campos');
    var tipo = $('tipo').value;
    $('campos-selecionados').textContent = sel.length ? sel.length + ' campo(s) selecionado(s).' : 'Nenhum campo selecionado.';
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
    $('aviso-campo').textContent = avisos.join(' ');
    $('aviso-campo').hidden = !avisos.length;
  }

  // ------------------------------------------------------------ editor: tipo e opções

  var CAMPOS_OPCAO = {
    exigirHttps: { tipo: 'check', rotulo: 'Exigir https:// (link seguro)' },
    dominios: { tipo: 'listaMinuscula', rotulo: 'Sites aceitos', dica: 'Separe por vírgula. Ex.: correios.com.br, jadlog.com.br  (vazio = qualquer site)' },
    periodo: { tipo: 'select', rotulo: 'Datas aceitas', opcoes: [['', 'Qualquer data'], ['futura', 'Só datas futuras (depois de hoje)'],
      ['hojeOuFutura', 'Hoje ou datas futuras'], ['passada', 'Só datas passadas (antes de hoje)'], ['hojeOuPassada', 'Hoje ou datas passadas']] },
    maxDias: { tipo: 'number', rotulo: 'No máximo quantos dias à frente', dica: 'Vazio = sem limite. Ex.: 90' },
    mascara: { tipo: 'check', rotulo: 'Gravar com máscara (ex.: 01310-100) em vez de só números' },
    permitirNegativo: { tipo: 'check', rotulo: 'Aceitar valores negativos' },
    minimo: { tipo: 'number', rotulo: 'Valor mínimo' },
    maximo: { tipo: 'number', rotulo: 'Valor máximo' },
    prefixos: { tipo: 'lista', rotulo: 'Letras aceitas no início', dica: 'Separe por vírgula. Ex.: R  (vazio = só números)' },
    sufixos: { tipo: 'lista', rotulo: 'Letras aceitas no final', dica: 'Separe por vírgula. Ex.: A, B  (vazio = nenhuma letra no final)' },
    minDigitos: { tipo: 'number', rotulo: 'Mínimo de dígitos' },
    maxDigitos: { tipo: 'number', rotulo: 'Máximo de dígitos' },
    minCaracteres: { tipo: 'number', rotulo: 'Mínimo de caracteres' },
    maxCaracteres: { tipo: 'number', rotulo: 'Máximo de caracteres' },
    padrao: { tipo: 'text', rotulo: 'Expressão regular', dica: 'Ex.: ^\\d{5}-\\d{3}$' },
    flags: { tipo: 'text', rotulo: 'Flags', dica: 'Ex.: i (ignorar maiúsculas)' },
    soPreencherVazios: { tipo: 'check', rotulo: 'Só preencher campos vazios (desligado: quando o agente troca o CEP, o endereço é trocado também)' },
    permitirCepNaoEncontrado: { tipo: 'check', rotulo: 'Aceitar CEP que a API não encontra (desligado: bloqueia o envio)' },
    cabecalhoChave: { tipo: 'text', rotulo: 'Cabeçalho da chave da API', placeholder: 'Ex.: apikey',
      dica: 'Nome do cabeçalho em que o Kong espera a chave. Para "Authorization: Bearer <chave>", escreva: Authorization: Bearer. Vazio = sem chave. A chave em si fica em Admin Center › Apps › Validador de Campos › Configurações.' },
    urlApi: { tipo: 'text', rotulo: 'Endereço da API', placeholder: '',
      dica: 'Use {cep} no lugar do CEP. Vazio = sandbox (apis.redekasa.com). Em produção use https://apis.madeiramadeira.com.br/support/user/v1/mm/address/by-zipcode/{cep}. Só esses dois domínios são liberados no app.' },
    maxDigitosAgencia: { tipo: 'number', rotulo: 'Máximo de números na agência', dica: 'Agência + dígito. Vazio = 5, como no site.' },
    maxDigitosConta: { tipo: 'number', rotulo: 'Máximo de números na conta', dica: 'Conta + dígito. Vazio = 13, como no site.' },
    mensagemVazio: { tipo: 'text', rotulo: 'Mensagem quando o solicitante estiver vazio', placeholder: 'Ex.: Preencha o solicitante com o cliente antes de salvar.' },
    aceitarSemSolicitante: { tipo: 'check', rotulo: 'Aceitar ticket sem solicitante (desligado: bloqueia, porque o Zendesk põe o ticket no nome de quem abriu)' },
    soInteira: { tipo: 'check', rotulo: 'Só aceitar quantidade inteira (desligado: aceita fracionada, ex.: 123456-22.8)' },
    somenteProprioAgente: { tipo: 'check', rotulo: 'Só bloquear quando o solicitante for o próprio agente que está salvando (outros agentes como solicitante são aceitos)' }
  };

  function ehNegocio() { return valorRadio('modoRegra') === 'negocio'; }

  // Mostra só as partes do editor que valem para o tipo escolhido.
  // Solicitante: sem lista de campos. Dados bancários: três campos fixos. Regra de negócio: condições + mensagem.
  function ajustarParaTipo() {
    var negocio = ehNegocio();
    var tipo = $('tipo').value;
    var sol = !negocio && tipo === 'solicitante_cliente';
    var banco = !negocio && tipo === 'dados_bancarios';
    var endereco = !negocio && tipo === 'endereco_cep';
    $('bloco-campos').hidden = sol || banco || negocio || endereco;
    $('bloco-endereco').hidden = !endereco;
    $('teste-api-linha').hidden = !endereco;
    $('info-solicitante').hidden = !sol;
    $('bloco-banco').hidden = !banco;
    $('bloco-negocio').hidden = !negocio;
    $('bloco-acao').hidden = !negocio;
    // Condições: na regra de negócio ficam na etapa 1; na de preenchimento, na etapa 3 ("Só validar quando…").
    var bc = $('bloco-condicoes');
    var destino = negocio ? $('bloco-negocio') : $('lugar-condicoes');
    if (bc.parentNode !== destino) destino.appendChild(bc);
    $('lugar-condicoes').hidden = negocio || sol;
    $('rotulo-condicoes').textContent = negocio ? 'Quando bloquear' : 'Só validar quando (condições)';
    $('dica-condicoes').hidden = negocio;
    atualizarDicaJuncao();
    $('validarAntigos').closest('label').hidden = banco || endereco;
    $('dica-alertas').hidden = !negocio;
    atualizarAcao();
    $('bloco-tipo').hidden = negocio;
    $('interruptores-campo').hidden = sol || negocio;
    $('bloquearEnchimento').closest('label').hidden = banco;
    $('soVazio').closest('label').hidden = banco || endereco;
    $('rotulo-formatar').textContent = banco
      ? 'Padronizar como o site ao salvar: só números, dígito colado no fim e zeros à esquerda (ex.: Itaú conta 4560 → 004560)'
      : 'Padronizar o valor ao salvar (ex.: tirar pontos e traços)';
    $('etapa-teste').hidden = sol || negocio;
    $('teste-valor').hidden = banco;
    $('teste-banco').hidden = !banco;
    $('etapa1-titulo').textContent = negocio ? 'Situação' : 'Campos';
    $('etapa1-sub').textContent = negocio ? 'Em quais formulários e em qual situação o envio é bloqueado'
      : banco ? 'Onde ficam banco, agência e conta' : endereco ? 'O campo do CEP e onde gravar o endereço' : 'Quais campos recebem esta validação';
    $('etapa3-titulo').textContent = negocio ? 'Bloqueio' : 'Validação';
    $('etapa3-sub').textContent = negocio ? 'Quando bloquear e o que o agente vê' : 'O formato aceito e quando validar';
    $('rotulo-status').textContent = negocio ? 'Bloquear quando o ticket for salvo como' : 'Só validar quando o ticket for salvo como';
    $('dica-mensagem').textContent = negocio
      ? (acaoAtual() === 'tag' ? 'opcional — se preenchida, aparece como aviso ao salvar' : 'obrigatória — aparece na janela de erro')
      : 'opcional — vazio usa a mensagem padrão abaixo';
  }

  function acaoAtual() {
    var el = document.querySelector('input[name=acao]:checked');
    return el ? el.value : 'bloquear';
  }
  var DICAS_ACAO = {
    bloquear: 'O ticket não é salvo e o agente vê a mensagem.',
    tag: 'O ticket é salvo normalmente e recebe as tags (dá para usar num gatilho). Não conta como erro no Painel.',
    ambos: 'O ticket não é salvo e já recebe as tags; elas são gravadas quando o agente salvar de novo.'
  };
  function atualizarAcao() {
    var a = acaoAtual();
    $('dica-acao').textContent = DICAS_ACAO[a];
    $('linha-tags').hidden = a === 'bloquear';
    var tags = V.normalizarTags($('tags').value);
    $('tags-previa').textContent = tags.length ? 'Será adicionado: ' + tags.join(', ') : '';
    if (ehNegocio()) {
      $('dica-mensagem').textContent = a === 'tag' ? 'opcional — se preenchida, aparece como aviso ao salvar' : 'obrigatória — aparece na janela de erro';
      $('etapa3-titulo').textContent = a === 'tag' ? 'Ação' : 'Bloqueio';
      $('etapa3-sub').textContent = a === 'tag' ? 'O que acontece com o ticket e o que o agente vê' : 'Quando bloquear e o que o agente vê';
      $('rotulo-status').textContent = a === 'tag' ? 'Só quando o ticket for salvo como' : 'Bloquear quando o ticket for salvo como';
    }
  }
  todos('input[name=acao]').forEach(function (el) { el.addEventListener('change', atualizarAcao); });
  $('tags').addEventListener('input', atualizarAcao);

  function aoTrocarModo() {
    if (ehNegocio() && !estado.condicoes.length) estado.condicoes.push({ campo: '', op: 'igual', valores: [], busca: '' });
    ajustarParaTipo();
    renderCondicoes();
    atualizarPlaceholderMensagem();
    testar();
  }

  // ------------------------------------------------------------ editor: dados bancários

  function preencherSelectsBanco(campos) {
    var ativos = estado.campos.concat(Object.keys(estado.camposPorId).map(function (id) { return estado.camposPorId[id]; })
      .filter(function (c) { return c.active && c.type === 'tagger'; })).sort(porNome);
    function opcoes(tipos, selecionado, padrao) {
      var lista = ativos.filter(function (c) { return tipos.indexOf(c.type) >= 0; });
      var escolhido = selecionado ? String(selecionado) : '';
      if (!escolhido && padrao) {
        var achado = lista.filter(function (c) { return padrao.test(c.title); })[0];
        if (achado) escolhido = String(achado.id);
      }
      return '<option value="">Escolha o campo…</option>' + lista.map(function (c) {
        return '<option value="' + c.id + '"' + (String(c.id) === escolhido ? ' selected' : '') + '>' + esc(c.title) + ' · ' + c.id + '</option>';
      }).join('');
    }
    var c = campos || [];
    $('banco-campo').innerHTML = opcoes(['tagger', 'text', 'integer'], c[0], /^banco$/i);
    $('agencia-campo').innerHTML = opcoes(TIPOS_DE_CAMPO, c[1], /ag[eê]ncia/i);
    $('conta-campo').innerHTML = opcoes(TIPOS_DE_CAMPO, c[2], /^conta( corrente)?\b/i);
  }

  // ------------------------------------------------------------ editor: endereço pelo CEP

  var PAPEIS_END = [['cep', 'Campo do CEP'], ['rua', 'Rua'], ['bairro', 'Bairro'], ['cidade', 'Cidade'], ['estado', 'Estado']];

  // Grupos "CEP + campos de endereço" da regra. Cada CEP preenche os seus próprios campos.
  function preencherSelectsEndereco(regra) {
    var grupos = regra && regra.enderecos ? regra.enderecos
      : regra && regra.campos && regra.campos.length ? [Object.assign({ cep: regra.campos[0] }, regra.endereco || {})] : null;
    estado.gruposEndereco = (grupos || [sugestaoEndereco()]).map(function (g) {
      var o = {};
      PAPEIS_END.forEach(function (p) { o[p[0]] = g[p[0]] ? String(g[p[0]]) : ''; });
      return o;
    });
    renderGruposEndereco();
  }

  function camposAtivos() {
    return Object.keys(estado.camposPorId).map(function (id) { return estado.camposPorId[id]; })
      .filter(function (c) { return c.active; }).sort(porNome);
  }

  // Regra nova: sugere os campos pelo nome (CEP, Rua, Bairro, Cidade, Estado).
  function sugestaoEndereco() {
    var ativos = camposAtivos();
    function achar(tipos, padrao) {
      var c = ativos.filter(function (x) { return tipos.indexOf(x.type) >= 0 && padrao.test(x.title); })[0];
      return c ? String(c.id) : '';
    }
    var TEXTO = ['text', 'textarea'];
    return { cep: achar(TIPOS_DE_CAMPO, /^cep$/i), rua: achar(TEXTO, /^(rua|logradouro)$/i), bairro: achar(TEXTO, /^bairro$/i),
      cidade: achar(TEXTO, /^cidade$/i), estado: achar(TEXTO.concat(['tagger']), /^estado( \(uf\))?$|^uf$/i) };
  }

  function lerGruposEndereco() {
    todos('#grupos-endereco select[data-g]').forEach(function (sel) {
      var g = estado.gruposEndereco[Number(sel.getAttribute('data-g'))];
      if (g) g[sel.getAttribute('data-p')] = sel.value;
    });
  }

  function renderGruposEndereco() {
    var ativos = camposAtivos();
    var TEXTO = ['text', 'textarea'];
    var tiposPorPapel = { cep: TIPOS_DE_CAMPO, rua: TEXTO, bairro: TEXTO, cidade: TEXTO, estado: TEXTO.concat(['tagger']) };
    var varios = estado.gruposEndereco.length > 1;
    $('grupos-endereco').innerHTML = estado.gruposEndereco.map(function (g, k) {
      var selects = PAPEIS_END.map(function (p) {
        var lista = ativos.filter(function (c) { return tiposPorPapel[p[0]].indexOf(c.type) >= 0; });
        var id = 'end-' + p[0] + (k ? '-' + k : '');
        return '<div><label class="rotulo" for="' + id + '">' + p[1] + '</label><select id="' + id + '" data-g="' + k + '" data-p="' + p[0] + '">' +
          '<option value="">' + (p[0] === 'cep' ? 'Escolha o campo…' : 'Não preencher') + '</option>' +
          lista.map(function (c) {
            return '<option value="' + c.id + '"' + (String(c.id) === g[p[0]] ? ' selected' : '') + '>' + esc(c.title) + ' · ' + c.id + '</option>';
          }).join('') + '</select></div>';
      }).join('');
      return '<div class="grupo-endereco">' +
        (varios ? '<div class="grupo-topo"><b>CEP ' + (k + 1) + '</b><button type="button" class="btn link" data-acao="rem-endereco" data-k="' + k + '">Remover</button></div>' : '') +
        '<div class="grade tres">' + selects + '</div></div>';
    }).join('');
  }

  function testarApiCep() {
    var saida = $('teste-resultado');
    var regra = regraDoFormulario();
    var cep = $('teste-valor').value.replace(/\D/g, '');
    if (cep.length !== 8) { saida.className = 'resultado erro'; saida.textContent = 'Digite um CEP com 8 números acima.'; return; }
    var req = { url: (regra.urlApi || V.URL_CEP_PADRAO).replace('{cep}', cep), type: 'GET', dataType: 'json', cors: false, timeout: 10000 };
    if (regra.cabecalhoChave) {
      var partes = String(regra.cabecalhoChave).split(':');
      var prefixo = partes.length > 1 ? partes.slice(1).join(':').trim() : '';
      req.secure = true;
      req.headers = {};
      req.headers[partes[0].trim()] = (prefixo ? prefixo + ' ' : '') + '{{setting.chave_api_endereco}}';
    }
    saida.className = 'resultado';
    saida.textContent = 'Consultando…';
    client.request(req).then(function (d) {
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { /* sem JSON */ } }
      var end = V.enderecoDaResposta(d);
      if (!end.encontrado) { saida.className = 'resultado erro'; saida.textContent = '✕ A API respondeu, mas não encontrou esse CEP. O envio seria bloqueado.'; return; }
      var g0 = (regra.enderecos || [])[0] || {};
      var estadoVal = V.valorDoEstado(end.uf, g0.opcoesEstado);
      saida.className = 'resultado ok';
      saida.textContent = '✓ Encontrado — Rua: ' + (end.rua || '(vazio)') + ' · Bairro: ' + (end.bairro || '(vazio)') +
        ' · Cidade: ' + (end.cidade || '(vazio)') + ' · Estado: ' + (end.uf || '(vazio)') +
        (g0.estado && g0.opcoesEstado ? (estadoVal ? ' (opção da lista: ' + estadoVal + ')' : ' (nenhuma opção da lista de estados para ' + end.uf + ')') : '');
    }, function (e) {
      var st = e && e.status;
      saida.className = 'resultado erro';
      saida.textContent = st === 404 || st === 422
        ? '✕ A API não encontrou esse CEP (' + st + '). O envio seria bloqueado.'
        : '✕ Não foi possível consultar a API' + (st ? ' (erro ' + st + ')' : '') + ': ' + mensagemErroApi(e) +
          (st === 401 || st === 403 ? '. Confira o cabeçalho e a chave, e se o Kong já liberou o Zendesk.' : '. Nos tickets, o agente não seria travado.');
    });
  }

  // ------------------------------------------------------------ editor: condições da regra de negócio

  function precisaValor(op) { return op === 'igual' || op === 'diferente' || op === 'contem'; }

  function opsPara(campoId) {
    if (campoId === V.CAMPO_CANAL) return [['igual', 'é'], ['diferente', 'não é']];
    if (campoId === V.CAMPO_SOLICITANTE) {
      return [['vazio', 'está vazio'], ['agente', 'é um agente ou admin'], ['proprio', 'é o próprio agente que está salvando'],
        ['cliente', 'é um cliente (usuário final)'], ['preenchido', 'está preenchido']];
    }
    var c = estado.camposPorId[String(campoId)];
    var t = c ? c.type : 'text';
    if (t === 'checkbox') return [['preenchido', 'está marcado'], ['vazio', 'está desmarcado']];
    if (t === 'tagger' || t === 'multiselect') {
      return [['igual', 'é um destes'], ['diferente', 'não é nenhum destes'], ['vazio', 'está vazio'], ['preenchido', 'está preenchido']];
    }
    return [['vazio', 'está vazio'], ['preenchido', 'está preenchido'], ['contem', 'contém'], ['igual', 'é igual a'], ['diferente', 'é diferente de']];
  }

  var cacheCamposCondicao = null;
  function camposParaCondicao() {
    if (!cacheCamposCondicao) {
      cacheCamposCondicao = Object.keys(estado.camposPorId).map(function (id) { return estado.camposPorId[id]; })
        .filter(function (c) { return c.active && TIPOS_CONDICAO.indexOf(c.type) >= 0; }).sort(porNome);
    }
    return cacheCamposCondicao;
  }

  function opcoesDaCondicao(c) {
    if (c.campo === V.CAMPO_CANAL) return V.CANAIS.map(function (x) { return { value: x[0], name: x[1] }; });
    var campo = estado.camposPorId[String(c.campo)];
    return (campo && campo.custom_field_options) || [];
  }

  function htmlValoresCondicao(c, k) {
    if (!c.campo || !precisaValor(c.op)) return '';
    var campo = estado.camposPorId[String(c.campo)];
    var lista = c.campo === V.CAMPO_CANAL || (campo && (campo.type === 'tagger' || campo.type === 'multiselect'));
    if (!lista) {
      return '<input type="text" data-c="texto" data-k="' + k + '" value="' + esc((c.valores || []).join('; ')) + '" placeholder="' +
        (c.op === 'contem' ? 'Ex.: atrasad' : 'Valor') + ' — separe vários com ;">';
    }
    var opcoes = opcoesDaCondicao(c);
    var termo = (c.busca || '').trim().toLowerCase();
    var marcados = opcoes.filter(function (o) { return c.valores.indexOf(String(o.value)) >= 0; });
    var outros = opcoes.filter(function (o) {
      return c.valores.indexOf(String(o.value)) < 0 && (!termo || o.name.toLowerCase().indexOf(termo) >= 0);
    });
    var perdidos = c.valores.filter(function (v) { return !opcoes.some(function (o) { return String(o.value) === v; }); });
    function linha(nome, valor, marcado) {
      return '<label><input type="checkbox" data-c="valor" data-k="' + k + '" value="' + esc(valor) + '"' + (marcado ? ' checked' : '') + '><span>' + esc(nome) + '</span></label>';
    }
    return '<div class="seletor">' +
      (opcoes.length > 8 ? '<input type="search" data-c="busca" data-k="' + k + '" placeholder="Buscar opção…" value="' + esc(c.busca || '') + '">' : '') +
      '<div class="opcoes" data-c="lista" data-k="' + k + '">' +
        perdidos.map(function (v) { return linha(v + ' (opção não existe mais)', v, true); }).join('') +
        marcados.map(function (o) { return linha(o.name, String(o.value), true); }).join('') +
        outros.slice(0, 200).map(function (o) { return linha(o.name, String(o.value), false); }).join('') +
        (outros.length > 200 ? '<p class="dica">Mostrando 200 de ' + outros.length + '. Use a busca.</p>' : '') +
      '</div></div>' +
      '<p class="cond-escolhidas" data-c="escolhidas" data-k="' + k + '">' + escolhidasTexto(c) + '</p>';
  }
  function escolhidasTexto(c) {
    if (!c.valores.length) return 'Marque uma ou mais opções.';
    return c.valores.length === 1 ? '1 opção marcada' : c.valores.length + ' opções marcadas (vale qualquer uma delas)';
  }

  function juncaoAtual() {
    var el = document.querySelector('input[name=juncao]:checked');
    return el && el.value === 'ou' ? 'ou' : 'e';
  }
  function atualizarDicaJuncao() {
    var verbo = ehNegocio() ? 'Bloqueia' : 'Valida';
    $('dica-juncao').textContent = juncaoAtual() === 'ou'
      ? verbo + ' quando pelo menos uma das condições acontecer.'
      : verbo + ' quando todas as condições acontecem ao mesmo tempo.';
    var poucas = !ehNegocio() && estado.condicoes.length < 2;
    $('dica-juncao').hidden = poucas;
    document.querySelector('#bloco-condicoes .segmentado').hidden = poucas;
  }
  todos('input[name=juncao]').forEach(function (el) {
    el.addEventListener('change', function () { atualizarDicaJuncao(); renderCondicoes(); });
  });

  function renderCondicoes() {
    atualizarDicaJuncao();
    var campos = camposParaCondicao();
    $('condicoes').innerHTML = estado.condicoes.map(function (c, k) {
      var ops = c.campo ? opsPara(c.campo) : [];
      return '<div class="condicao" data-k="' + k + '">' +
        '<div class="cond-linha">' +
          '<span class="cond-e">' + (k ? juncaoAtual() : 'se') + '</span>' +
          '<select data-c="campo" data-k="' + k + '" aria-label="Campo da condição ' + (k + 1) + '">' +
            '<option value="">Escolha o campo…</option>' +
            '<option value="' + V.CAMPO_CANAL + '"' + (c.campo === V.CAMPO_CANAL ? ' selected' : '') + '>Canal do ticket (por onde chegou)</option>' +
            '<option value="' + V.CAMPO_SOLICITANTE + '"' + (c.campo === V.CAMPO_SOLICITANTE ? ' selected' : '') + '>Solicitante</option>' +
            '<optgroup label="Campos do ticket">' + campos.map(function (f) {
              return '<option value="' + f.id + '"' + (String(f.id) === String(c.campo) ? ' selected' : '') + '>' +
                esc(f.title) + ' · ' + esc(NOMES_TIPO_CONDICAO[f.type] || NOMES_TIPO_CAMPO[f.type] || f.type) + '</option>';
            }).join('') + '</optgroup>' +
          '</select>' +
          '<select data-c="op" data-k="' + k + '" aria-label="Operador da condição ' + (k + 1) + '"' + (c.campo ? '' : ' disabled') + '>' +
            ops.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === c.op ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
          '</select>' +
          '<button type="button" class="btn link perigo" data-acao="rem-condicao" data-k="' + k + '">Remover</button>' +
        '</div>' +
        '<div class="cond-valores" data-c="valores" data-k="' + k + '">' + htmlValoresCondicao(c, k) + '</div>' +
      '</div>';
    }).join('');
  }

  function renderListaValores(k) {
    var c = estado.condicoes[k];
    var alvo = document.querySelector('#condicoes [data-c=lista][data-k="' + k + '"]');
    if (!alvo) return;
    var temp = document.createElement('div');
    temp.innerHTML = htmlValoresCondicao(c, k);
    alvo.innerHTML = temp.querySelector('[data-c=lista]').innerHTML;
  }

  $('condicoes').addEventListener('change', function (ev) {
    var el = ev.target;
    var k = Number(el.getAttribute('data-k'));
    var c = estado.condicoes[k];
    if (!c) return;
    var tipo = el.getAttribute('data-c');
    if (tipo === 'campo') {
      c.campo = el.value;
      c.op = c.campo ? opsPara(c.campo)[0][0] : 'igual';
      c.valores = [];
      c.busca = '';
      renderCondicoes();
    } else if (tipo === 'op') {
      c.op = el.value;
      if (!precisaValor(c.op)) c.valores = [];
      document.querySelector('#condicoes [data-c=valores][data-k="' + k + '"]').innerHTML = htmlValoresCondicao(c, k);
    } else if (tipo === 'valor') {
      var i = c.valores.indexOf(el.value);
      if (el.checked && i < 0) c.valores.push(el.value);
      if (!el.checked && i >= 0) c.valores.splice(i, 1);
      var t = document.querySelector('#condicoes [data-c=escolhidas][data-k="' + k + '"]');
      if (t) t.textContent = escolhidasTexto(c);
    }
  });
  $('condicoes').addEventListener('input', function (ev) {
    var el = ev.target;
    var k = Number(el.getAttribute('data-k'));
    var c = estado.condicoes[k];
    if (!c) return;
    if (el.getAttribute('data-c') === 'busca') { c.busca = el.value; renderListaValores(k); }
    if (el.getAttribute('data-c') === 'texto') {
      c.valores = el.value.split(';').map(function (x) { return x.trim(); }).filter(Boolean);
    }
  });

  function preencherSelectTipo() {
    $('tipo').innerHTML = V.tipos.filter(function (t) { return t !== 'bloqueio'; }).map(function (t) {
      return '<option value="' + t + '">' + esc((V.descricoes[t] || { nome: t }).nome) + '</option>';
    }).join('');
  }

  function renderOpcoesTipo(regra) {
    var tipo = $('tipo').value;
    var desc = V.descricoes[tipo] || { opcoes: [] };
    var checks = '', campos = '';
    desc.opcoes.forEach(function (k) {
      var o = CAMPOS_OPCAO[k];
      var v = regra[k];
      if (k === 'prefixos' && v === undefined) v = ['R'];
      if (o.tipo === 'check') {
        checks += '<label class="interruptor"><input type="checkbox" data-opcao="' + k + '"' + (v ? ' checked' : '') + '><span class="trilho"></span> ' + esc(o.rotulo) + '</label>';
      } else if (o.tipo === 'select') {
        // Data nova vem com "só datas futuras" marcado.
        if (v === undefined && k === 'periodo' && estado.editando < 0) v = 'futura';
        campos += '<div><label class="rotulo">' + esc(o.rotulo) + '</label><select data-opcao="' + k + '" data-tipo="select">' +
          o.opcoes.map(function (op) { return '<option value="' + esc(op[0]) + '"' + ((v || '') === op[0] ? ' selected' : '') + '>' + esc(op[1]) + '</option>'; }).join('') +
          '</select>' + (o.dica ? '<p class="dica">' + esc(o.dica) + '</p>' : '') + '</div>';
      } else {
        var valor = Array.isArray(v) ? v.join(', ') : (v === undefined ? '' : v);
        campos += '<div><label class="rotulo">' + esc(o.rotulo) + '</label>' +
          '<input type="' + (o.tipo === 'number' ? 'number' : 'text') + '" data-opcao="' + k + '" data-tipo="' + o.tipo + '" value="' + esc(valor) + '"' +
            (k === 'urlApi' ? ' placeholder="' + esc(V.URL_CEP_PADRAO) + '"' : o.placeholder ? ' placeholder="' + esc(o.placeholder) + '"' : '') + '>' +
          (o.dica ? '<p class="dica">' + esc(o.dica) + '</p>' : '') + '</div>';
      }
    });
    $('opcoes-tipo').innerHTML = (campos ? '<div class="grade">' + campos + '</div>' : '') + checks;
    atualizarPlaceholderMensagem();
    atualizarExemplos();
  }

  // Exemplos da tela de acordo com o que está configurado agora (letras do pedido, dígitos, mensagem…).
  function atualizarExemplos() {
    if (ehNegocio()) return;
    var tipo = $('tipo').value;
    if (tipo === 'solicitante_cliente') {
      $('exemplo-tipo').textContent = 'Bloqueia quando o solicitante estiver vazio ou for um agente ou administrador.';
      return;
    }
    if (tipo === 'dados_bancarios') { $('exemplo-tipo').textContent = 'Exemplo válido: Itaú (341), agência 1234, conta 12345-1'; return; }
    var ex = [];
    try { ex = V.exemploDaRegra(regraDoFormulario()); } catch (e) { ex = [(V.descricoes[tipo] || {}).exemplo || '']; }
    $('exemplo-tipo').textContent = ex.length ? 'Exemplo' + (ex.length > 1 ? 's válidos: ' : ' válido: ') + ex.join(' · ') : '';
    $('teste-valor').placeholder = ex.length ? 'Ex.: ' + ex[0] : '';
  }

  // Mensagem padrão com a configuração atual (ex.: letras aceitas do pedido).
  function mensagemPadraoDaRegra() {
    try {
      var r = Object.assign(regraDoFormulario(), { mensagem: '' });
      var res = V.validar('abc', Object.assign({}, r, { campos: [1] }));
      if (!res.ok && res.erro) return res.erro;
    } catch (e) { /* usa o padrão do tipo */ }
    return V.mensagemPadrao($('tipo').value);
  }

  function atualizarPlaceholderMensagem() {
    if (ehNegocio()) {
      $('mensagem').placeholder = 'Ex.: Entrega atrasada não pode ficar Em espera. Abra a tratativa com a transportadora.';
      return;
    }
    if ($('tipo').value === 'dados_bancarios') {
      $('mensagem').placeholder = 'Padrão: a mesma mensagem do site (ex.: Dígito da conta corrente inválido)';
      return;
    }
    var padrao = $('tipo').value === 'solicitante_cliente'
      ? 'O solicitante (Nome) é um agente. Troque pelo cliente (usuário final).'
      : mensagemPadraoDaRegra();
    $('mensagem').placeholder = padrao ? 'Padrão: ' + padrao : 'Ex.: Informe o valor no formato correto.';
  }

  // A mensagem personalizada é específica do tipo: ao trocar o tipo, ela é limpa.
  function aoTrocarTipo() {
    if (estado.tipoAnterior && estado.tipoAnterior !== $('tipo').value && $('mensagem').value.trim()) {
      $('mensagem').value = '';
      toast('A mensagem personalizada foi limpa porque o tipo mudou.');
    }
    estado.tipoAnterior = $('tipo').value;
    ajustarParaTipo();
    renderOpcoesTipo(regraDoFormulario());
    avisoCampo();
    testar();
  }

  // ------------------------------------------------------------ editor: abrir / fechar / ler

  function abrirEditor(i, base) {
    estado.editando = i;
    var regra = base || (i >= 0 ? estado.regras[i] : { tipo: 'cep', formatar: true });
    $('editor-titulo').textContent = i >= 0 ? 'Editar regra' : (base ? 'Duplicar regra' : 'Nova regra');
    $('erro-form').textContent = '';
    ['busca-form', 'busca-campo', 'busca-grupo', 'teste-valor'].forEach(function (id) { $(id).value = ''; });
    preencherSelectTipo();
    var negocio = regra.tipo === 'bloqueio';
    marcarRadio('modoRegra', negocio ? 'negocio' : 'preenchimento');
    $('nome-regra').value = regra.nomeRegra || '';
    marcarRadio('juncao', regra.juncao === 'ou' ? 'ou' : 'e');
    marcarRadio('acao', regra.acao === 'tag' || regra.acao === 'ambos' ? regra.acao : 'bloquear');
    $('tags').value = (regra.tags || []).join(', ');
    atualizarAcao();
    estado.condicoes = (regra.condicoes || []).map(function (c) {
      return { campo: String(c.campo), op: c.op, valores: (c.valores || []).map(String), busca: '' };
    });
    if (negocio && !estado.condicoes.length) estado.condicoes.push({ campo: '', op: 'igual', valores: [], busca: '' });
    renderCondicoes();
    preencherSelectsBanco(regra.tipo === 'dados_bancarios' ? regra.campos : null);
    preencherSelectsEndereco(regra.tipo === 'endereco_cep' ? regra : null);
    ['teste-banco-codigo', 'teste-agencia', 'teste-conta'].forEach(function (id) { $(id).value = ''; });
    $('tipo').value = negocio ? 'cep' : (regra.tipo || 'cep');
    estado.tipoAnterior = $('tipo').value;
    renderForms((regra.formularios || []).map(String));
    renderCampos((regra.campos || []).map(String).filter(function (id) { return id !== V.CAMPO_SOLICITANTE; }));
    marcarRadio('gruposModo', regra.gruposModo || 'somente');
    marcarRadio('grupoBase', regra.grupoBase || 'agente');
    marcarRadio('funcoesModo', regra.funcoesModo || 'somente');
    renderGrupos((regra.grupos || []).map(String));
    renderFuncoes((regra.funcoes || []).map(String));
    $('obrigatorio').checked = !!regra.obrigatorio;
    $('soVazio').checked = !!regra.soVazio;
    $('validarAntigos').checked = !!regra.validarAntigos;
    $('registrarAlertas').checked = !!regra.registrarAlertas;
    $('bloquearEnchimento').checked = regra.bloquearEnchimento !== false;
    $('formatar').checked = regra.formatar !== false;
    $('mensagem').value = regra.mensagem || '';
    ajustarParaTipo();
    renderOpcoesTipo(regra);
    $('lista-status').innerHTML = STATUS.map(function (s) {
      return '<label><input type="checkbox" value="' + s[0] + '"' + ((regra.status || []).indexOf(s[0]) >= 0 ? ' checked' : '') + '><span>' + s[1] + '</span></label>';
    }).join('');
    testar();
    $('editor').hidden = false;
    $('conteudo').hidden = true;
    document.querySelector('.topo').hidden = true;
    $('abas').hidden = true;
    window.scrollTo(0, 0);
    $('busca-campo').focus({ preventScroll: true });
  }

  function fecharEditor() {
    $('editor').hidden = true;
    $('conteudo').hidden = false;
    document.querySelector('.topo').hidden = false;
    $('abas').hidden = false;
    estado.editando = null;
    render();
  }

  function soVazioLigado() { return $('soVazio').checked && !$('soVazio').closest('label').hidden; }

  function condicoesDoEditor() {
    return estado.condicoes.filter(function (c) { return c.campo; }).map(function (c) {
      var especial = c.campo === V.CAMPO_CANAL || c.campo === V.CAMPO_SOLICITANTE;
      var o = { campo: especial ? c.campo : Number(c.campo), op: c.op };
      if (precisaValor(c.op)) o.valores = c.valores.slice();
      return o;
    });
  }

  function regraDoFormulario() {
    var r = {
      campos: selecionados('lista-campos').map(Number),
      tipo: $('tipo').value,
      obrigatorio: $('obrigatorio').checked || soVazioLigado() || undefined,
      soVazio: soVazioLigado() || undefined,
      formatar: $('formatar').checked,
      bloquearEnchimento: $('bloquearEnchimento').checked ? undefined : false,
      formularios: selecionados('lista-forms').map(Number),
      grupos: selecionados('lista-grupos').map(Number),
      gruposModo: valorRadio('gruposModo'),
      grupoBase: valorRadio('grupoBase'),
      funcoes: selecionados('lista-funcoes'),
      funcoesModo: valorRadio('funcoesModo'),
      status: todos('#lista-status input:checked').map(function (c) { return c.value; }),
      mensagem: $('mensagem').value.trim()
    };
    if ($('validarAntigos').checked && !$('validarAntigos').closest('label').hidden) r.validarAntigos = true;
    if ($('registrarAlertas').checked) r.registrarAlertas = true;
    r.nomes = {};
    r.camposNumericos = [];
    r.campos.forEach(function (id) {
      var c = estado.camposPorId[String(id)];
      if (!c) return;
      r.nomes[String(id)] = c.title;
      if (c.type === 'integer' || c.type === 'decimal') r.camposNumericos.push(id);
    });
    if (ehNegocio()) {
      r.tipo = 'bloqueio';
      r.nomeRegra = $('nome-regra').value.trim();
      if (juncaoAtual() === 'ou') r.juncao = 'ou';
      if (acaoAtual() !== 'bloquear') { r.acao = acaoAtual(); r.tags = V.normalizarTags($('tags').value); }
      r.condicoes = condicoesDoEditor();
      r.campos = [];
      r.nomes = {};
      r.condicoes.forEach(function (c) {
        if (c.campo === V.CAMPO_CANAL || c.campo === V.CAMPO_SOLICITANTE || r.campos.indexOf(c.campo) >= 0) return;
        r.campos.push(c.campo);
        var f = estado.camposPorId[String(c.campo)];
        if (f) r.nomes[String(c.campo)] = f.title;
      });
      r.camposNumericos = [];
      r.formatar = false;
      r.obrigatorio = undefined;
      r.soVazio = undefined;
      r.bloquearEnchimento = undefined;
      r.validarAntigos = undefined;
      if (estado.editando >= 0 && estado.regras[estado.editando].ativo === false) r.ativo = false;
      return r;
    }
    // Preenchimento: condições opcionais ("só validar quando …").
    var conds = $('lugar-condicoes').hidden ? [] : condicoesDoEditor();
    if (conds.length) {
      r.condicoes = conds;
      if (juncaoAtual() === 'ou' && conds.length > 1) r.juncao = 'ou';
      conds.forEach(function (c) {
        var f = estado.camposPorId[String(c.campo)];
        if (f) r.nomes[String(c.campo)] = r.nomes[String(c.campo)] || f.title;
      });
    }
    if (r.tipo === 'endereco_cep') {
      lerGruposEndereco();
      r.nomes = {};
      r.camposNumericos = [];
      r.enderecos = estado.gruposEndereco.map(function (g) {
        var o = {};
        PAPEIS_END.forEach(function (p) {
          if (!g[p[0]]) return;
          o[p[0]] = Number(g[p[0]]);
          var f = estado.camposPorId[g[p[0]]];
          if (f) r.nomes[g[p[0]]] = f.title;
        });
        var fe = o.estado && estado.camposPorId[String(o.estado)];
        if (fe && fe.type === 'tagger') o.opcoesEstado = V.opcoesDeEstado(fe.custom_field_options);
        return o;
      });
      r.campos = r.enderecos.map(function (g) { return g.cep; }).filter(Boolean);
      r.campos.forEach(function (id) {
        var fc = estado.camposPorId[String(id)];
        if (fc && (fc.type === 'integer' || fc.type === 'decimal')) r.camposNumericos.push(id);
      });
      r.bloquearEnchimento = undefined;
    }
    if (r.tipo === 'dados_bancarios') {
      r.campos = [$('banco-campo').value, $('agencia-campo').value, $('conta-campo').value].filter(Boolean).map(Number);
      r.nomes = {};
      r.campos.forEach(function (id) { var f = estado.camposPorId[String(id)]; if (f) r.nomes[String(id)] = f.title; });
      r.camposNumericos = [];
      r.bloquearEnchimento = undefined;
    }
    if (r.tipo === 'solicitante_cliente') {
      r.campos = [V.CAMPO_SOLICITANTE];
      r.nomes = {};
      r.camposNumericos = [];
      r.formatar = false;
      r.obrigatorio = undefined;
      r.soVazio = undefined;
      r.bloquearEnchimento = undefined;
    }
    var semMascara = r.campos.length > 0 && r.camposNumericos.length === r.campos.length;
    if (estado.editando >= 0 && estado.regras[estado.editando].ativo === false) r.ativo = false;
    todos('#opcoes-tipo [data-opcao]').forEach(function (el) {
      var k = el.getAttribute('data-opcao');
      if (el.type === 'checkbox') { if (el.checked && !(k === 'mascara' && semMascara)) r[k] = true; return; }
      var v = el.value.trim();
      if (v === '') { if (k === 'prefixos') r[k] = []; return; }
      if (el.getAttribute('data-tipo') === 'number') r[k] = Number(v.replace(',', '.'));
      else if (el.getAttribute('data-tipo') === 'lista') r[k] = v.split(',').map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean);
      else if (el.getAttribute('data-tipo') === 'listaMinuscula') r[k] = v.split(',').map(function (x) { return x.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''); }).filter(Boolean);
      else r[k] = v;
    });
    return r;
  }

  function testar() {
    var saida = $('teste-resultado');
    if (!ehNegocio() && $('tipo').value === 'dados_bancarios') {
      var b = $('teste-banco-codigo').value, a = $('teste-agencia').value, c = $('teste-conta').value;
      if (!b && !a && !c) { saida.className = 'resultado'; saida.textContent = 'O resultado aparece aqui.'; return; }
      var rb = V.validarBanco(b, a, c, regraDoFormulario());
      var nomes = { banco: 'Banco', agencia: 'Agência', conta: 'Conta' };
      var cfg = V.BANCOS[V.codigoDoBanco(b)];
      saida.className = 'resultado ' + (rb.ok ? 'ok' : 'erro');
      saida.textContent = rb.ok
        ? '✓ Aceito' + (cfg ? ' (' + cfg.nome + ')' : ' (banco sem regra própria: só confere o formato)') +
          ($('formatar').checked && (rb.agencia !== a || rb.conta !== c) ? ' — será gravado como agência "' + rb.agencia + '" e conta "' + rb.conta + '"' : '')
        : '✕ Bloqueado — ' + nomes[rb.campo] + ': ' + ($('mensagem').value.trim() || rb.erro);
      return;
    }
    var valor = $('teste-valor').value;
    if (!valor) { saida.className = 'resultado'; saida.textContent = 'O resultado aparece aqui.'; return; }
    try {
      var base = Object.assign(regraDoFormulario(), { campos: [1], camposNumericos: [], ativo: true });
      var regra = V.lerRegras(JSON.stringify([base]))[0];
      var r = V.validar(valor, regra);
      saida.className = 'resultado ' + (r.ok ? 'ok' : 'erro');
      saida.textContent = r.ok
        ? '✓ Aceito' + (regra.formatar && r.valor !== valor ? ' — será gravado como "' + r.valor + '"' : '')
        : '✕ Bloqueado: ' + r.erro;
    } catch (e) {
      saida.className = 'resultado erro';
      saida.textContent = e.message;
    }
  }

  $('busca-form').addEventListener('input', function () { renderForms(selecionados('lista-forms')); });
  $('lista-forms').addEventListener('change', function () { contadorForms(); renderCampos(selecionados('lista-campos')); });
  $('busca-campo').addEventListener('input', function () { renderCampos(selecionados('lista-campos')); });
  $('lista-campos').addEventListener('change', avisoCampo);
  $('busca-grupo').addEventListener('input', function () { renderGrupos(selecionados('lista-grupos')); });
  $('lista-grupos').addEventListener('change', contadorQuem);
  $('lista-funcoes').addEventListener('change', contadorQuem);
  todos('input[name=gruposModo], input[name=grupoBase], input[name=funcoesModo]').forEach(function (el) {
    el.addEventListener('change', contadorQuem);
  });
  $('tipo').addEventListener('change', aoTrocarTipo);
  todos('input[name=modoRegra]').forEach(function (el) { el.addEventListener('change', aoTrocarModo); });
  $('form-regra').addEventListener('input', function (ev) {
    if (['busca-campo', 'busca-form', 'busca-grupo'].indexOf(ev.target.id) < 0) testar();
  });
  $('form-regra').addEventListener('change', testar);
  $('opcoes-tipo').addEventListener('input', function () { atualizarExemplos(); atualizarPlaceholderMensagem(); });
  $('opcoes-tipo').addEventListener('change', function () { atualizarExemplos(); atualizarPlaceholderMensagem(); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && !$('editor').hidden) fecharEditor(); });

  function erroEditor(msg) {
    msg = msg.charAt(0).toUpperCase() + msg.slice(1);
    $('erro-form').textContent = msg;
    toast(msg, true);
  }

  $('form-regra').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var regra = regraDoFormulario();
    if (regra.tipo === 'bloqueio') {
      if (!regra.nomeRegra) { erroEditor('Dê um nome para a regra.'); $('nome-regra').focus(); return; }
      if (estado.condicoes.some(function (c) { return !c.campo; })) { erroEditor('Escolha o campo de todas as condições (ou remova as vazias).'); return; }
    } else if (regra.tipo === 'endereco_cep') {
      var nomeGrupo = function (k) { return regra.enderecos.length > 1 ? ' (CEP ' + (k + 1) + ')' : ''; };
      for (var k = 0; k < regra.enderecos.length; k++) {
        var g = regra.enderecos[k];
        if (!g.cep) { erroEditor('Escolha o campo do CEP' + nomeGrupo(k) + '.'); return; }
        if (!['rua', 'bairro', 'cidade', 'estado'].some(function (p) { return g[p]; })) { erroEditor('Escolha pelo menos um campo para preencher' + nomeGrupo(k) + '.'); return; }
        if (['rua', 'bairro', 'cidade', 'estado'].some(function (p) { return g[p] === g.cep; })) { erroEditor('O campo do CEP não pode receber o endereço' + nomeGrupo(k) + '.'); return; }
      }
      var usados = {};
      var repetido = null;
      regra.enderecos.forEach(function (gr) {
        ['cep', 'rua', 'bairro', 'cidade', 'estado'].forEach(function (p) {
          if (!gr[p]) return;
          if (usados[gr[p]]) repetido = estado.camposPorId[String(gr[p])];
          usados[gr[p]] = true;
        });
      });
      if (repetido) { erroEditor('O campo "' + repetido.title + '" foi escolhido em mais de um lugar. Cada CEP precisa dos seus próprios campos.'); return; }
    } else if (regra.tipo === 'dados_bancarios') {
      var distintos = regra.campos.filter(function (id, k) { return regra.campos.indexOf(id) === k; });
      if (regra.campos.length !== 3 || distintos.length !== 3) { erroEditor('Escolha três campos diferentes para banco, agência e conta.'); return; }
    } else if (!regra.campos.length) { erroEditor('Marque pelo menos um campo.'); return; }
    // Campo de data do Zendesk só guarda datas: só combina com o tipo Data.
    var camposData = regra.campos.filter(function (id) { var c = estado.camposPorId[String(id)]; return c && c.type === 'date'; });
    if (camposData.length && regra.tipo !== 'data' && regra.tipo !== 'dados_bancarios' && regra.tipo !== 'endereco_cep') {
      erroEditor('O campo "' + estado.camposPorId[String(camposData[0])].title + '" é um campo de data. Use o tipo "Data" para ele.'); return;
    }
    try {
      V.lerRegras(JSON.stringify([regra]));
    } catch (e) {
      erroEditor(e.message.replace(/^Regra #1:? ?/, ''));
      return;
    }
    var novas = estado.regras.slice();
    regra.id = (estado.editando >= 0 && estado.regras[estado.editando].id) || novoId();
    if (estado.editando >= 0) novas[estado.editando] = regra; else novas.push(regra);
    var botoes = todos('#form-regra button[type=submit]');
    botoes.forEach(function (b) { b.disabled = true; });
    salvarNoZendesk(novas).then(function () {
      fecharEditor();
      toast(estado.vista === 'agendadas' ? 'Regra salva nas alterações agendadas. Ela entra em vigor no horário marcado.' : 'Regra salva. Os agentes passam a ver a mudança ao recarregar o Zendesk.');
    }).catch(function (e) {
      erroEditor('Erro ao salvar: ' + mensagemErroApi(e));
    }).then(function () { botoes.forEach(function (b) { b.disabled = false; }); });
  });

  var ctx = {
    client: client, estado: estado, V: V, $: $, esc: esc, toast: toast, icone: icone,
    mensagemErroApi: mensagemErroApi, nomeDoCampo: nomeDoCampo, nomesDaRegra: nomesDaRegra,
    render: function () { render(); }, irPara: irPara, problemas: problemas, salvarConfiguracao: salvarConfiguracao,
    dataHora: dataHora, recarregar: function () { return carregarInstalacao().then(render); }
  };
  $('abas').addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-aba]');
    if (b) irPara(b.getAttribute('data-aba'));
  });
  $('abas').hidden = true; // aparece depois de carregar (e só para admins)

  iniciar();
})();
