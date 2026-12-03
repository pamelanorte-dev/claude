/*
 * Validador de Campos — app de barra lateral do ticket (Zendesk Agent Workspace).
 *
 * - Lê as regras (JSON) das configurações do app.
 * - Valida os campos enquanto o agente preenche e mostra o resultado na barra lateral.
 * - No salvamento (ticket.save) bloqueia o envio se algum campo estiver fora do padrão.
 * - Opcionalmente normaliza o valor (ex.: "R$ 1.500,50" -> "1500.50").
 */
(function () {
  'use strict';

  var client = ZAFClient.init();
  var V = window.Validadores;

  var regras = [];
  var erroConfig = null;
  var opcoes = { somenteAlterados: true, avisarAoDigitar: true };
  var valoresIniciais = {}; // campo -> valor quando o ticket foi aberto/salvo
  var ultimoAviso = {}; // campo -> último valor que gerou aviso (evita repetir toast)
  var timers = {};
  var contexto = null; // { grupos, funcoes } do agente logado; null = desconhecido (aplica todas)
  var log = { ativo: false, objeto: '' }; // registro de bloqueios num objeto personalizado do Zendesk

  // ------------------------------------------------------------ util

  function pathValor(id) { return 'ticket.customField:custom_field_' + id; }
  function pathVisivel(id) { return 'ticketFields:custom_field_' + id + '.isVisible'; }
  function pathRotulo(id) { return 'ticketFields:custom_field_' + id + '.label'; }
  var rotulos = {}; // campo -> nome como aparece no formulário

  // Marca "⚠" no nome dos campos com erro. O Zendesk não deixa apps mudarem a cor dos campos;
  // se ele também não aceitar mudar o nome, a marcação é desligada sem afetar o resto.
  var MARCA = '⚠ ';
  var MARCA_RE = /^⚠\s*/;
  var marcados = {}; // campo -> nome original
  var marcarSuportado = true;

  function marcarCampos(lista) {
    if (!marcarSuportado) return;
    var deveMarcar = {};
    lista.forEach(function (i) { if (i.bloqueia) deveMarcar[i.regra.campo] = true; });
    var ajustes = {};
    Object.keys(deveMarcar).forEach(function (id) {
      if (!(id in marcados) && rotulos[id]) {
        marcados[id] = rotulos[id];
        ajustes[pathRotulo(id)] = MARCA + rotulos[id];
      }
    });
    Object.keys(marcados).forEach(function (id) {
      if (!deveMarcar[id]) {
        ajustes[pathRotulo(id)] = marcados[id];
        delete marcados[id];
      }
    });
    if (!Object.keys(ajustes).length) return;
    client.set(ajustes).then(function (res) {
      if (res && res.errors && Object.keys(res.errors).length) marcarSuportado = false;
    }).catch(function () { marcarSuportado = false; });
  }

  function normalizarValor(v) {
    if (v === null || v === undefined) return '';
    return String(v);
  }

  function escapar(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function ehSolicitante(r) { return r.tipo === 'solicitante_cliente'; }
  function nomeDaRegra(r) { return ehSolicitante(r) ? 'Solicitante' : rotulos[r.campo] || r.nome || ('Campo ' + r.campo); }

  // Função (end-user / agent / admin) de cada usuário, para quando o Zendesk não informa no ticket.
  var papeis = {};
  function completarSolicitante(sol) {
    if (!sol || !sol.id || sol.role) return Promise.resolve(sol);
    var id = String(sol.id);
    if (!papeis[id]) {
      papeis[id] = client.request({ url: '/api/v2/users/' + encodeURIComponent(id) + '.json', type: 'GET' })
        .then(function (d) { return d && d.user ? d.user.role : ''; })
        .catch(function () { delete papeis[id]; return ''; });
    }
    return papeis[id].then(function (role) { return Object.assign({}, sol, { role: role }); });
  }

  // Lê valor, visibilidade, formulário e status de uma só vez.
  function lerTicket() {
    var paths = ['ticket.form.id', 'ticket.status', 'ticket.assignee.group', 'ticket.id'];
    var usaSolicitante = regras.some(ehSolicitante);
    if (usaSolicitante) paths.push('ticket.requester', 'currentUser.id');
    regras.forEach(function (r) {
      if (ehSolicitante(r)) return;
      paths.push(pathValor(r.campo), pathVisivel(r.campo), pathRotulo(r.campo));
    });
    return client.get(paths).then(function (res) {
      if (!usaSolicitante) return res;
      return completarSolicitante(res['ticket.requester']).then(function (sol) {
        res['ticket.requester'] = sol;
        return res;
      });
    }).then(function (res) {
      var erros = res.errors || {};
      var campos = {};
      if (usaSolicitante) {
        var sol = res['ticket.requester'];
        campos[V.CAMPO_SOLICITANTE] = {
          presente: true,
          valor: sol && sol.id ? (sol.name || '') + (sol.email ? ' (' + sol.email + ')' : '') : '',
          solicitante: sol
        };
      }
      regras.forEach(function (r) {
        if (ehSolicitante(r)) return;
        var visivel = !erros[pathVisivel(r.campo)] && res[pathVisivel(r.campo)] === true;
        if (res[pathRotulo(r.campo)]) {
          rotulos[r.campo] = String(res[pathRotulo(r.campo)]).replace(MARCA_RE, '').replace(/\*$/, '').trim();
        }
        campos[r.campo] = {
          presente: visivel,
          valor: normalizarValor(res[pathValor(r.campo)])
        };
      });
      var grupo = res['ticket.assignee.group'];
      return {
        grupoTicket: grupo && grupo.id ? String(grupo.id) : '',
        grupoNome: grupo && grupo.name ? String(grupo.name) : '',
        ticketId: res['ticket.id'] ? String(res['ticket.id']) : '',
        formulario: res['ticket.form.id'] ? String(res['ticket.form.id']) : '',
        status: res['ticket.status'] || '',
        campos: campos,
        agenteId: res['currentUser.id']
      };
    });
  }

  // A regra vale para este formulário / status e o campo está visível?
  function regraSeAplica(r, estado) {
    if (!estado.campos[r.campo] || !estado.campos[r.campo].presente) return false;
    if (r.formularios && r.formularios.length &&
        r.formularios.map(String).indexOf(estado.formulario) < 0) return false;
    if (r.status && r.status.length && r.status.indexOf(estado.status) < 0) return false;
    var ctx = contexto ? { grupos: contexto.grupos, funcoes: contexto.funcoes, grupoTicket: estado.grupoTicket } : null;
    if (!V.aplicaAoContexto(r, ctx)) return false;
    return true;
  }

  function avaliar(estado) {
    var lista = [];
    regras.forEach(function (r) {
      if (!regraSeAplica(r, estado)) return;
      var valor = estado.campos[r.campo].valor;
      if (ehSolicitante(r)) {
        // Solicitante errado sempre bloqueia, mesmo em ticket antigo: o ticket tem que ficar no nome do cliente.
        var rs = V.validarSolicitante(estado.campos[r.campo].solicitante, r, estado.agenteId);
        lista.push({ regra: r, valor: valor, resultado: rs, bloqueia: !rs.ok });
        return;
      }
      var res = V.validar(valor, r);
      var alterado = !(r.campo in valoresIniciais) || valoresIniciais[r.campo] !== valor;
      lista.push({
        regra: r,
        valor: valor,
        resultado: res,
        // Valor antigo inválido (ex.: vindo de integração) só bloqueia se o agente mexer nele.
        bloqueia: !res.ok && (alterado || !opcoes.somenteAlterados)
      });
    });
    return lista;
  }

  // ------------------------------------------------------------ UI

  // Rodapé da barra lateral: mostra se o registro de bloqueios está ligado e se a última gravação falhou.
  function rodapeLog() {
    if (!log.ativo) return '';
    if (log.status === 'erro') {
      return '<p class="log-status erro">Registro de bloqueios: não foi possível gravar (' + escapar(log.erro) + '). ' +
        'Verifique a permissão da sua função no objeto Log do Validador.</p>';
    }
    return '<p class="log-status">● Registro de bloqueios ligado' + (log.status === 'ok' ? ' · último bloqueio gravado' : '') + '</p>';
  }
  function atualizarRodapeLog() {
    var el = document.querySelector('.log-status');
    if (el) el.outerHTML = rodapeLog();
    else document.getElementById('app').insertAdjacentHTML('beforeend', rodapeLog());
    resize();
  }

  function render(lista) {
    var el = document.getElementById('app');
    if (erroConfig) {
      el.innerHTML = '<div class="resumo erro">Configuração inválida</div>' +
        '<p class="config">' + escapar(erroConfig) + '</p>' +
        '<p class="vazio">Nenhum campo está sendo bloqueado até a configuração ser corrigida.</p>';
      return resize();
    }
    if (!lista.length) {
      el.innerHTML = '<p class="vazio">Nenhum campo validado neste formulário.</p>' + rodapeLog();
      return resize();
    }
    var bloqueios = lista.filter(function (i) { return i.bloqueia; }).length;
    var avisos = lista.filter(function (i) { return !i.resultado.ok && !i.bloqueia; }).length;
    var resumo = bloqueios
      ? '<div class="resumo erro">✕ ' + bloqueios + (bloqueios > 1 ? ' campos' : ' campo') + ' fora do padrão</div>'
      : avisos
        ? '<div class="resumo aviso">! ' + avisos + ' valor(es) antigo(s) fora do padrão</div>'
        : '<div class="resumo ok">✓ Campos no padrão</div>';

    var itens = lista.map(function (i) {
      var vazio = !i.valor.trim();
      var cls = !i.resultado.ok ? 'erro' : vazio ? 'vazio' : 'ok';
      var icone = !i.resultado.ok ? '✕' : vazio ? '–' : '✓';
      var msg = !i.resultado.ok
        ? '<div class="msg">' + escapar(i.resultado.erro) + (i.bloqueia ? '' : ' (valor antigo, não bloqueia)') + '</div>'
        : '';
      return '<li><span class="icone ' + cls + '">' + icone + '</span><div>' +
        '<div class="nome">' + escapar(nomeDaRegra(i.regra)) + '</div>' + msg + '</div></li>';
    }).join('');

    el.innerHTML = resumo + '<ul>' + itens + '</ul>' + rodapeLog();
    resize();
  }

  function resize() {
    client.invoke('resize', { width: '100%', height: Math.max(60, document.body.scrollHeight + 8) + 'px' });
  }

  function atualizar() {
    if (erroConfig) return Promise.resolve(render([]));
    return lerTicket().then(function (estado) {
      var lista = avaliar(estado);
      render(lista);
      marcarCampos(lista);
      return lista;
    });
  }

  // ------------------------------------------------------------ eventos

  // Aguarda o agente parar de digitar antes de avisar / formatar.
  function aoMudarCampo(regra) {
    clearTimeout(timers[regra.campo]);
    timers[regra.campo] = setTimeout(function () {
      atualizar().then(function (lista) {
        var item = lista.filter(function (i) { return i.regra === regra; })[0];
        if (!item) return;
        if (!item.resultado.ok) {
          if (opcoes.avisarAoDigitar && item.bloqueia && ultimoAviso[regra.campo] !== item.valor) {
            ultimoAviso[regra.campo] = item.valor;
            client.invoke('notify', nomeDaRegra(regra) + ': ' + item.resultado.erro, 'error');
          }
        } else if (regra.formatar && item.valor.trim() && item.resultado.valor !== item.valor) {
          client.set(pathValor(regra.campo), item.resultado.valor);
        }
      });
    }, 1200);
  }

  function aoSalvar() {
    if (erroConfig || !regras.length) return true;
    return lerTicket().then(function (estado) {
      var lista = avaliar(estado);
      render(lista);
      marcarCampos(lista);
      var bloqueios = lista.filter(function (i) { return i.bloqueia; });
      if (bloqueios.length) {
        abrirJanelaDeErros(bloqueios);
        registrarBloqueios(bloqueios, estado);
        var nomes = bloqueios.map(function (i) { return nomeDaRegra(i.regra); });
        var msg = bloqueios.length === 1
          ? 'Ticket não salvo. Corrija o campo ' + nomes[0] + ': ' + bloqueios[0].resultado.erro
          : 'Ticket não salvo. ' + bloqueios.length + ' campos fora do padrão: ' + nomes.join(', ') + '. Veja os detalhes na janela aberta.';
        return Promise.reject(msg);
      }
      // Grava os valores já normalizados (ex.: CEP só com dígitos).
      var ajustes = {};
      lista.forEach(function (i) {
        // Só normaliza valores válidos; valor antigo inválido fica como está.
        if (i.resultado.ok && i.regra.formatar && i.valor.trim() && i.resultado.valor !== i.valor) {
          ajustes[pathValor(i.regra.campo)] = i.resultado.valor;
        }
      });
      return Object.keys(ajustes).length ? client.set(ajustes).then(function () { return true; }) : true;
    }, function (e) {
      // Falha ao ler o ticket: não trava o agente por erro do próprio app.
      console.error('[Validador de Campos] erro ao validar no salvamento', e);
      registrar([{ evento: 'erro_app', erro: 'Erro ao validar no salvamento: ' + (e && e.message ? e.message : String(e)) }]);
      return true;
    });
  }

  // ------------------------------------------------------------ log de bloqueios

  // Grava no objeto personalizado. Nunca atrasa nem trava o agente: falhas só vão para o console.
  var agenteLog = null;
  var falhasLog = 0;
  function registrar(itens) {
    if (!log.ativo || !log.objeto || falhasLog >= 3) return Promise.resolve();
    var agora = Math.floor(Date.now() / 1000);
    var pegarAgente = agenteLog ? Promise.resolve(agenteLog)
      : client.get(['currentUser.id', 'currentUser.name', 'currentUser.groups']).then(function (r) {
        agenteLog = {
          id: String(r['currentUser.id'] || ''),
          nome: String(r['currentUser.name'] || ''),
          grupos: (r['currentUser.groups'] || []).map(function (g) { return g.name; }).filter(Boolean).join(' | ')
        };
        return agenteLog;
      }).catch(function () { return { id: '', nome: '' }; });
    return pegarAgente.then(function (ag) {
      return Promise.all(itens.map(function (it) {
        var campos = Object.assign({ ts: agora, agente_id: ag.id, agente_nome: ag.nome, agente_grupos: ag.grupos }, it);
        Object.keys(campos).forEach(function (k) {
          if (campos[k] === undefined || campos[k] === null || campos[k] === '') delete campos[k];
          else if (typeof campos[k] === 'string') campos[k] = campos[k].slice(0, k === 'agente_grupos' || k === 'erro' ? 1000 : 250);
        });
        var nome = (it.evento === 'erro_app' ? 'Erro do app' : (it.campo_nome || 'Bloqueio')) +
          (it.ticket_id ? ' · #' + it.ticket_id : ' · ticket novo');
        return client.request({
          url: '/api/v2/custom_objects/' + encodeURIComponent(log.objeto) + '/records',
          type: 'POST',
          contentType: 'application/json',
          data: JSON.stringify({ custom_object_record: { name: nome.slice(0, 120), custom_object_fields: campos } })
        });
      }));
    }).then(function () {
      log.status = 'ok';
      log.erro = '';
      atualizarRodapeLog();
    }).catch(function (e) {
      falhasLog++;
      log.status = 'erro';
      log.erro = (e && (e.responseJSON && (e.responseJSON.description || e.responseJSON.error) || e.statusText)) || String(e);
      if (e && e.status) log.erro += ' (HTTP ' + e.status + ')';
      atualizarRodapeLog();
      console.warn('[Validador de Campos] não foi possível gravar o log de bloqueios', e);
    });
  }

  function registrarBloqueios(bloqueios, estado) {
    return registrar(bloqueios.map(function (i) {
      var sol = i.regra.tipo === 'solicitante_cliente';
      return {
        evento: 'bloqueio',
        regra_id: i.regra.regraId,
        regra_tipo: i.regra.tipo,
        campo_id: String(i.regra.campo),
        campo_nome: nomeDaRegra(i.regra),
        erro: i.resultado.erro,
        formato: sol ? '' : V.formatoDoValor(i.valor),
        ticket_id: estado.ticketId,
        formulario_id: estado.formulario,
        grupo_nome: estado.grupoNome
      };
    }));
  }

  // Janela própria com um campo por linha (o aviso do Zendesk não aceita formatação).
  var janelaAberta = null;
  function abrirJanelaDeErros(bloqueios) {
    var itens = bloqueios.map(function (i) {
      return {
        nome: nomeDaRegra(i.regra), erro: i.resultado.erro, valor: String(i.valor).slice(0, 80),
        tipo: i.regra.tipo, prefixos: i.regra.prefixos
      };
    });
    var altura = Math.min(600, 170 + itens.length * 112);
    try {
      if (janelaAberta) client.instance(janelaAberta).invoke('destroy');
    } catch (e) { /* janela anterior já fechada */ }
    client.invoke('instances.create', {
      location: 'modal',
      url: 'assets/modal.html#' + encodeURIComponent(JSON.stringify(itens)),
      size: { width: '480px', height: altura + 'px' }
    }).then(function (ctx) {
      janelaAberta = ctx['instances.create'][0].instanceGuid;
    }).catch(function (e) {
      // Se a janela não abrir, o aviso do Zendesk e a barra lateral continuam mostrando os erros.
      console.error('[Validador de Campos] não foi possível abrir a janela de erros', e);
      janelaAberta = null;
    });
  }

  function guardarValoresIniciais() {
    if (erroConfig || !regras.length) return Promise.resolve();
    return lerTicket().then(function (estado) {
      valoresIniciais = {};
      Object.keys(estado.campos).forEach(function (id) {
        valoresIniciais[id] = estado.campos[id].valor;
      });
      ultimoAviso = {};
    });
  }

  // Grupos e função do agente logado (só busca se alguma regra usa essas condições).
  function carregarContexto() {
    var precisa = regras.some(function (r) {
      return (r.grupos && r.grupos.length) || (r.funcoes && r.funcoes.length);
    });
    if (!precisa) return Promise.resolve();
    return Promise.all([
      client.request({ url: '/api/v2/users/me.json', type: 'GET' }),
      client.get('currentUser.groups')
    ]).then(function (res) {
      var u = (res[0] && res[0].user) || {};
      var funcoes = [];
      if (u.role) funcoes.push(u.role);
      if (u.custom_role_id) funcoes.push('cr:' + u.custom_role_id);
      contexto = {
        grupos: (res[1]['currentUser.groups'] || []).map(function (g) { return String(g.id); }),
        funcoes: funcoes
      };
    }).catch(function (e) {
      // Sem saber quem é o agente, todas as regras continuam valendo.
      console.error('[Validador de Campos] não foi possível ler grupos/função do agente', e);
      contexto = null;
    });
  }

  // ------------------------------------------------------------ início

  client.metadata().then(function (meta) {
    var s = meta.settings || {};
    opcoes.somenteAlterados = s.somente_alterados !== false && s.somente_alterados !== 'false';
    opcoes.avisarAoDigitar = s.avisar_ao_digitar !== false && s.avisar_ao_digitar !== 'false';
    try {
      var cfgLog = s.log ? JSON.parse(s.log) : {};
      log.ativo = cfgLog.ativo === true;
      log.objeto = cfgLog.objeto || '';
    } catch (e) { log.ativo = false; }
    try {
      regras = V.lerRegras(s.regras);
    } catch (e) {
      erroConfig = e.message;
      regras = [];
      registrar([{ evento: 'erro_app', erro: 'Configuração de regras inválida: ' + e.message }]);
    }

    regras.forEach(function (r) {
      if (ehSolicitante(r)) return;
      client.on('ticket.custom_field_' + r.campo + '.changed', function () { aoMudarCampo(r); });
    });
    if (regras.some(ehSolicitante)) {
      client.on('ticket.requester.id.changed', atualizar);
      client.on('ticket.requester.changed', atualizar);
    }
    client.on('ticket.form.id.changed', atualizar);
    client.on('ticket.status.changed', atualizar);
    client.on('ticket.assignee.changed', atualizar);
    client.on('ticket.save', aoSalvar);
    client.on('ticket.submit.done', function () { guardarValoresIniciais().then(atualizar); });

    return carregarContexto().then(guardarValoresIniciais).then(atualizar);
  }).catch(function (e) {
    console.error('[Validador de Campos] erro ao iniciar', e);
    erroConfig = 'Erro ao iniciar o app: ' + (e && e.message ? e.message : e);
    render([]);
  });
})();
