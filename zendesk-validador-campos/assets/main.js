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
    lista.forEach(function (i) { if (i.bloqueia || precisaAjuste(i)) deveMarcar[i.regra.campo] = true; });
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

  // Valor aceito, mas que o app corrige sozinho (ex.: SKU com espaço "123456 - 1" -> "123456-1").
  function precisaAjuste(i) {
    return !!(i.resultado.ok && i.resultado.ajuste && i.valor.trim() && i.resultado.valor !== i.valor);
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
  function ehBloqueio(r) { return r.tipo === 'bloqueio'; }
  function ehBanco(r) { return r.tipo === 'dados_bancarios'; }
  function ehEndereco(r) { return r.tipo === 'endereco_cep'; }

  // ------------------------------------------------------------ endereço pelo CEP
  // Consulta a API de endereço (rota do Kong) e preenche rua, bairro, cidade e estado.
  // Se a API falhar ou demorar, o agente não é travado: só não preenche.
  var cacheCep = {};       // cep -> promessa de { status: 'ok' | 'inexistente' | 'falha', endereco }
  var statusCep = {};      // cep -> status já conhecido (usado na validação, que é síncrona)
  var preenchidoPara = {}; // regra -> último CEP já preenchido (não repete a cada mudança)
  var ROTULO_ENDERECO = { rua: 'Rua', bairro: 'Bairro', cidade: 'Cidade', estado: 'Estado' };

  function soDigitos(v) { return String(v || '').replace(/\D/g, ''); }

  function consultarCep(regra, cep) {
    if (cacheCep[cep]) return cacheCep[cep];
    var req = { url: (regra.urlApi || V.URL_CEP_PADRAO).replace('{cep}', encodeURIComponent(cep)), type: 'GET',
      dataType: 'json', cors: false, timeout: 8000 };
    if (regra.cabecalhoChave) {
      // "apikey" -> apikey: <chave>   ·   "Authorization: Bearer" -> Authorization: Bearer <chave>
      var partes = String(regra.cabecalhoChave).split(':');
      var prefixo = partes.length > 1 ? partes.slice(1).join(':').trim() : '';
      req.secure = true;
      req.headers = {};
      req.headers[partes[0].trim()] = (prefixo ? prefixo + ' ' : '') + '{{setting.chave_api_endereco}}';
    }
    var promessa = client.request(req).then(function (d) {
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { /* resposta sem JSON */ } }
      var end = V.enderecoDaResposta(d);
      return end.encontrado ? { status: 'ok', endereco: end } : { status: 'inexistente' };
    }, function (e) {
      var st = e && e.status;
      if (st === 404 || st === 422) return { status: 'inexistente' };
      console.warn('[Validador de Campos] consulta de CEP falhou', e);
      delete cacheCep[cep]; // tenta de novo na próxima mudança
      var detalhe = st === 401 || st === 403 ? 'erro ' + st + ': confira a chave da API nas configurações do app e o cabeçalho na regra'
        : st ? 'erro ' + st : 'a API não respondeu';
      return { status: 'falha', detalhe: detalhe };
    }).then(function (r) { statusCep[cep] = r.status; return r; });
    cacheCep[cep] = promessa;
    return promessa;
  }

  var escritoPeloApp = {}; // campo -> último valor que o app gravou nele

  // trocar = o CEP mudou: o endereço novo substitui o antigo (o que o app tinha gravado e não veio na resposta é limpo).
  // Sem trocar, só preenche campos vazios.
  function preencherEndereco(regra, end, trocar) {
    var alvos = regra.endereco || {};
    var valores = { rua: end.rua, bairro: end.bairro, cidade: end.cidade, estado: V.valorDoEstado(end.uf, regra.opcoesEstado) };
    var chaves = Object.keys(valores).filter(function (k) { return alvos[k]; });
    if (!chaves.length) return Promise.resolve([]);
    return client.get(chaves.map(function (k) { return pathValor(alvos[k]); })).then(function (res) {
      var ajustes = {}, nomes = [];
      chaves.forEach(function (k) {
        var id = String(alvos[k]);
        var atual = normalizarValor(res[pathValor(id)]).trim();
        var novo = valores[k] || '';
        if (!novo) {
          // A API não trouxe essa parte (ex.: CEP geral da cidade, sem rua): limpa só o que o próprio app tinha gravado.
          if (trocar && atual && escritoPeloApp[id] === atual) { ajustes[pathValor(id)] = ''; delete escritoPeloApp[id]; }
          return;
        }
        if (atual === novo || (atual && !trocar)) return;
        ajustes[pathValor(id)] = novo;
        escritoPeloApp[id] = novo;
        nomes.push(ROTULO_ENDERECO[k]);
      });
      return Object.keys(ajustes).length ? client.set(ajustes).then(function () { return nomes; }) : nomes;
    });
  }

  // Situação da última consulta de CEP, mostrada no rodapé da barra lateral (a falha não trava o agente,
  // mas precisa ficar visível para quem estiver testando).
  var situacaoEndereco = null;
  function marcarEndereco(cep, texto, erro) {
    situacaoEndereco = { texto: 'Endereço pelo CEP ' + cep + ': ' + texto, erro: !!erro };
    atualizarRodapeLog();
  }

  function processarEndereco(item, avisar) {
    var r = item.regra;
    if (!item.resultado.ok || !item.valor.trim()) return Promise.resolve(null);
    var cep = soDigitos(item.valor);
    if (cep.length !== 8) return Promise.resolve(null);
    return consultarCep(r, cep).then(function (res) {
      if (res.status === 'falha') { marcarEndereco(cep, 'não preenchido (' + res.detalhe + ').', true); return res; }
      if (res.status === 'inexistente') { marcarEndereco(cep, 'a API não encontrou este CEP.', true); return res; }
      var chave = r.regraId + '|' + r.campo;
      // Mesmo CEP já preenchido: só completa campos que ficaram vazios (ex.: limpos por outro app).
      // CEP novo digitado pelo agente: troca o endereço (a não ser que a regra peça só para preencher vazios).
      var trocar = preenchidoPara[chave] !== cep && (r.sobrescrever || (item.alterado && !r.soPreencherVazios));
      preenchidoPara[chave] = cep;
      return preencherEndereco(r, res.endereco, trocar).then(function (nomes) {
        if (avisar && nomes.length) client.invoke('notify', 'Endereço preenchido pelo CEP: ' + nomes.join(', ') + '.', 'notice');
        marcarEndereco(cep, nomes.length ? 'preenchido (' + nomes.join(', ') + ').' : 'encontrado; os campos já estavam preenchidos.');
        return res;
      });
    }).catch(function (e) {
      console.warn('[Validador de Campos] não foi possível preencher o endereço', e);
      marcarEndereco(cep, 'não foi possível gravar nos campos de endereço.', true);
      return null;
    });
  }

  // No salvamento: consulta os CEPs ainda não consultados (até 6 s), para preencher e barrar CEP inexistente.
  function prepararEnderecos() {
    if (!regras.some(ehEndereco)) return Promise.resolve();
    return lerTicket().then(function (estado) {
      var itens = avaliar(estado).filter(function (i) { return ehEndereco(i.regra); });
      if (!itens.length) return;
      var trabalho = Promise.all(itens.map(function (i) { return processarEndereco(i, false); }));
      return Promise.race([trabalho, new Promise(function (ok) { setTimeout(ok, 6000); })]);
    }).catch(function () { /* nunca trava o salvamento */ });
  }
  function nomeDaRegra(r) {
    if (ehSolicitante(r)) return 'Solicitante';
    if (ehBloqueio(r)) return r.nomeRegra || 'Regra de negócio';
    return rotulos[r.campo] || r.nome || ('Campo ' + r.campo);
  }
  function usaSolicitanteNaCondicao() {
    return regras.some(function (r) {
      return (r.condicoes || []).some(function (c) { return c.campo === V.CAMPO_SOLICITANTE; });
    });
  }
  function usaCanal() {
    return regras.some(function (r) {
      return (r.condicoes || []).some(function (c) { return c.campo === V.CAMPO_CANAL; });
    });
  }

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
  function lerTicket(lista) {
    lista = Array.isArray(lista) ? lista : regras;
    var paths = ['ticket.form.id', 'ticket.status', 'ticket.assignee.group', 'ticket.id'];
    var usaSolicitante = regras.some(ehSolicitante) || usaSolicitanteNaCondicao();
    if (usaSolicitante) paths.push('ticket.requester', 'currentUser.id');
    var condicao = {};
    var jaLido = {};
    lista.forEach(function (r) {
      if (ehSolicitante(r)) return;
      (r.camposCondicao || []).forEach(function (id) { if (!condicao[id]) { condicao[id] = true; paths.push(pathValor(id), pathVisivel(id)); } });
      if (ehBloqueio(r) || jaLido[r.campo]) return;
      jaLido[r.campo] = true;
      paths.push(pathValor(r.campo), pathVisivel(r.campo), pathRotulo(r.campo));
    });
    // Canal de origem do ticket: lido à parte, porque uma falha nele não pode impedir o resto.
    var lerVia = usaCanal()
      ? client.get('ticket.via').then(function (r) { return r['ticket.via']; }).catch(function () { return null; })
      : Promise.resolve(null);
    return Promise.all([client.get(paths), lerVia]).then(function (duplo) {
      var res = duplo[0];
      res.__via = duplo[1];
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
      var brutos = {};
      var visiveis = {};
      if (usaSolicitante) {
        var s = res['ticket.requester'];
        brutos[V.CAMPO_SOLICITANTE] = s && s.id ? { id: s.id, papel: s.role || '',
          proprio: res['currentUser.id'] !== undefined && String(s.id) === String(res['currentUser.id']) } : null;
      }
      Object.keys(condicao).forEach(function (id) {
        brutos[id] = res[pathValor(id)];
        visiveis[id] = !erros[pathVisivel(id)] && res[pathVisivel(id)] === true;
      });
      lista.forEach(function (r) {
        if (ehSolicitante(r)) return;
        if (ehBloqueio(r)) { campos[r.campo] = { presente: true, valor: '' }; return; }
        brutos[r.campo] = res[pathValor(r.campo)];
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
        brutos: brutos,
        visiveis: visiveis,
        canal: V.canalDoTicket(!res['ticket.id'], res.__via),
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
    // Regra de preenchimento com condições ("só validar quando …").
    if (!ehBloqueio(r) && r.condicoes && r.condicoes.length &&
        !V.condicoesAtendidas(r, estado.brutos, estado.canal, estado.visiveis)) return false;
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
      if (ehBloqueio(r)) {
        // Regra de negócio: a situação descrita acontece -> bloqueia sempre (não depende de o agente ter mexido).
        var acontece = V.condicoesAtendidas(r, estado.brutos, estado.canal, estado.visiveis);
        if (r.acao === 'tag') {
          // Só adiciona tag: não bloqueia; a tag entra no ticket ao salvar (ex.: para acionar um gatilho).
          lista.push({ regra: r, valor: '', resultado: { ok: true, valor: '' }, bloqueia: false, tags: acontece ? r.tags : null });
          return;
        }
        lista.push({ regra: r, valor: '', resultado: acontece ? { ok: false, erro: r.mensagem } : { ok: true, valor: '' }, bloqueia: acontece,
          tags: acontece && r.acao === 'ambos' ? r.tags : null });
        return;
      }
      if (ehBanco(r)) {
        var ids = r.camposBanco;
        var vals = [ids.banco, ids.agencia, ids.conta].map(function (id) { return estado.campos[id] ? estado.campos[id].valor : ''; });
        var algum = vals.some(function (v) { return v.trim(); });
        var rb = (algum || r.obrigatorio) ? V.validarBanco(vals[0], vals[1], vals[2], r) : { ok: true };
        // Válido: agência e conta podem ser padronizadas como o site (ex.: Itaú 4560 -> 00456-0).
        var padronizado = rb.ok && algum && (r.papel === 'agencia' || r.papel === 'conta') ? rb[r.papel] : valor;
        var resBanco = !rb.ok && rb.campo === r.papel ? { ok: false, erro: r.mensagem || rb.erro } : { ok: true, valor: padronizado };
        var mexeu = [ids.banco, ids.agencia, ids.conta].some(function (id) {
          var v = estado.campos[id] ? estado.campos[id].valor : '';
          return !(id in valoresIniciais) || valoresIniciais[id] !== v;
        });
        // Obrigatório com os três vazios bloqueia sempre (vazio não é "valor antigo").
        lista.push({ regra: r, valor: valor, resultado: resBanco, bloqueia: !resBanco.ok && (mexeu || !opcoes.somenteAlterados || (r.obrigatorio && !algum)) });
        return;
      }
      var res = V.validar(valor, r);
      var alterado = !(r.campo in valoresIniciais) || valoresIniciais[r.campo] !== valor;
      if (ehEndereco(r) && res.ok && valor.trim() && !r.permitirCepNaoEncontrado && statusCep[soDigitos(valor)] === 'inexistente') {
        res = { ok: false, erro: r.mensagem || 'CEP não encontrado. Confira o número digitado.' };
      }
      lista.push({
        regra: r,
        valor: valor,
        alterado: alterado,
        resultado: res,
        // Valor antigo inválido (ex.: vindo de integração) só bloqueia se o agente mexer nele.
        // Campo obrigatório vazio bloqueia sempre: vazio não é "valor antigo fora do padrão".
        bloqueia: !res.ok && (alterado || r.validarAntigos || !opcoes.somenteAlterados || ((r.obrigatorio || r.soVazio) && !valor.trim()))
      });
    });
    return lista;
  }

  // ------------------------------------------------------------ UI

  // Rodapé da barra lateral: mostra se o registro de bloqueios está ligado e se a última gravação falhou.
  function faixaPublicacao() {
    return avisoPublicacao
      ? '<div class="faixa-publicacao"><b>Regras atualizadas.</b> Recarregue o Zendesk (F5) para usar a versão nova do Validador.</div>' : '';
  }
  function rodapeLog() {
    var end = situacaoEndereco
      ? '<p class="log-status' + (situacaoEndereco.erro ? ' erro' : '') + '">' + escapar(situacaoEndereco.texto) + '</p>' : '';
    return '<div class="rodape-app">' + end + rodapeRegistro() + '</div>';
  }
  function rodapeRegistro() {
    if (!log.ativo) return '';
    if (log.status === 'erro') {
      return '<p class="log-status erro">Registro de bloqueios: não foi possível gravar (' + escapar(log.erro) + '). ' +
        'Verifique a permissão da sua função no objeto Log do Validador.</p>';
    }
    return '<p class="log-status">● Registro de bloqueios ligado' + (log.status === 'ok' ? ' · último bloqueio gravado' : '') + '</p>';
  }
  function atualizarRodapeLog() {
    var el = document.querySelector('.rodape-app');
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
      el.innerHTML = faixaPublicacao() + '<p class="vazio">Nenhum campo validado neste formulário.</p>' + rodapeLog();
      return resize();
    }
    var bloqueios = lista.filter(function (i) { return i.bloqueia; }).length;
    var avisos = lista.filter(function (i) { return !i.resultado.ok && !i.bloqueia; }).length;
    var soCampos = !lista.some(function (i) { return i.bloqueia && ehBloqueio(i.regra); });
    var resumo = bloqueios
      ? '<div class="resumo erro">✕ ' + bloqueios + (soCampos
        ? (bloqueios > 1 ? ' campos' : ' campo') + ' fora do padrão'
        : (bloqueios > 1 ? ' pendências' : ' pendência') + ' impedem o envio').replace(' pendência impedem', ' pendência impede') + '</div>'
      : avisos
        ? '<div class="resumo aviso">! ' + avisos + ' valor(es) antigo(s) fora do padrão</div>'
        : '<div class="resumo ok">✓ Campos no padrão</div>';

    var itens = lista.map(function (i) {
      var vazio = !i.valor.trim();
      var ajustar = precisaAjuste(i);
      var cls = !i.resultado.ok ? 'erro' : ajustar ? 'aviso' : vazio ? 'vazio' : 'ok';
      var icone = !i.resultado.ok ? '✕' : ajustar ? '⚠' : vazio ? '–' : '✓';
      var msg = !i.resultado.ok
        ? '<div class="msg">' + escapar(i.resultado.erro) + (i.bloqueia ? '' : ' (valor antigo, não bloqueia)') + '</div>'
        : ajustar ? '<div class="msg aviso">' + escapar(i.resultado.ajuste) + '</div>' : '';
      if (i.tags && i.tags.length) {
        msg += '<div class="msg tag">Ao salvar, adiciona a tag ' + escapar(i.tags.join(', ')) + '</div>';
        if (i.resultado.ok) { cls = 'aviso'; icone = '#'; }
      }
      return '<li><span class="icone ' + cls + '">' + icone + '</span><div>' +
        '<div class="nome">' + escapar(nomeDaRegra(i.regra)) + '</div>' + msg + '</div></li>';
    }).join('');

    el.innerHTML = faixaPublicacao() + resumo + '<ul>' + itens + '</ul>' + rodapeLog();
    resize();
  }

  function resize() {
    client.invoke('resize', { width: '100%', height: Math.max(60, document.body.scrollHeight + 8) + 'px' });
  }

  function atualizar() {
    if (erroConfig) return Promise.resolve(render([]));
    return lerTicket().then(function (estado) {
      ultimoEstado = estado;
      var lista = avaliar(estado);
      render(lista);
      marcarCampos(lista);
      return lista;
    });
  }
  var ultimoEstado = null;

  // ------------------------------------------------------------ eventos

  // Aguarda o agente parar de digitar antes de avisar / formatar.
  function aoMudarCampo(regra, idMudou) {
    var chave = regra.campo + '|' + (idMudou || '');
    clearTimeout(timers[chave]);
    timers[chave] = setTimeout(function () {
      atualizar().then(function (lista) {
        var item = lista.filter(function (i) { return i.regra === regra; })[0];
        if (ehBanco(regra)) {
          // Banco, agência e conta são conferidos juntos: o erro pode estar em outro dos três campos.
          item = lista.filter(function (i) { return i.regra.regraId === regra.regraId && !i.resultado.ok; })[0] || item;
        }
        if (!item) return;
        if (item.resultado.ok) delete ultimoAviso[item.regra.campo];
        if (!item.resultado.ok && item.bloqueia) registrarAlerta(item);
        if (!item.resultado.ok) {
          if (opcoes.avisarAoDigitar && item.bloqueia && ultimoAviso[item.regra.campo] !== item.valor) {
            ultimoAviso[item.regra.campo] = item.valor;
            client.invoke('notify', nomeDaRegra(item.regra) + ': ' + item.resultado.erro, 'error');
          }
        } else if (precisaAjuste(item)) {
          // Corrige sozinho e avisa o agente do que mudou.
          client.set(pathValor(item.regra.campo), item.resultado.valor);
          if (opcoes.avisarAoDigitar) client.invoke('notify', nomeDaRegra(item.regra) + ': ' + item.resultado.ajuste, 'notice');
        } else if (regra.formatar && item.valor.trim() && item.resultado.valor !== item.valor) {
          client.set(pathValor(regra.campo), item.resultado.valor);
        }
        if (ehEndereco(regra) && item.resultado.ok) {
          processarEndereco(item, true).then(function (res) {
            if (!res || res.status !== 'inexistente') return;
            // CEP com formato certo, mas que não existe: mostra o erro na hora.
            atualizar().then(function (l) {
              var it = l.filter(function (i) { return i.regra === regra; })[0];
              if (it && !it.resultado.ok && it.bloqueia && opcoes.avisarAoDigitar) {
                ultimoAviso[regra.campo] = it.valor;
                client.invoke('notify', nomeDaRegra(regra) + ': ' + it.resultado.erro, 'error');
              }
            });
          });
        }
      });
    }, 1200);
  }

  function aoSalvar() {
    if (erroConfig || !regras.length) return true;
    return prepararEnderecos().then(function () { return lerTicket(); }).then(function (estado) {
      var lista = avaliar(estado);
      render(lista);
      marcarCampos(lista);
      var bloqueios = lista.filter(function (i) { return i.bloqueia; });
      // Regras de negócio com tag: a tag vai para o ticket (bloqueando ou não). No bloqueio, ela é gravada
      // quando o agente salvar de novo.
      var tags = [];
      lista.forEach(function (i) { (i.tags || []).forEach(function (t) { if (tags.indexOf(t) < 0) tags.push(t); }); });
      var comTags = tags.length
        ? client.invoke('ticket.tags.add', tags).catch(function (e) { console.warn('[Validador de Campos] não foi possível adicionar tags', e); })
        : Promise.resolve();
      if (bloqueios.length) {
        abrirJanelaDeErros(bloqueios);
        registrarBloqueios(bloqueios, estado);
        fecharAlertas(bloqueios);
        var nomes = bloqueios.map(function (i) { return nomeDaRegra(i.regra); });
        var msg = bloqueios.length === 1
          ? (ehBloqueio(bloqueios[0].regra) ? 'Ticket não salvo. ' : 'Ticket não salvo. Corrija o campo ' + nomes[0] + ': ') + bloqueios[0].resultado.erro
          : 'Ticket não salvo. ' + bloqueios.length + (bloqueios.some(function (i) { return ehBloqueio(i.regra); }) ? ' pendências: ' : ' campos fora do padrão: ') +
            nomes.join(', ') + '. Veja os detalhes na janela aberta.';
        return comTags.then(function () { return Promise.reject(msg); });
      }
      lista.forEach(function (i) {
        if (i.tags && i.regra.acao === 'tag' && String(i.regra.mensagem || '').trim()) client.invoke('notify', i.regra.mensagem, 'notice');
      });
      // Grava os valores já normalizados (ex.: CEP só com dígitos).
      var ajustes = {};
      lista.forEach(function (i) {
        // Só normaliza valores válidos; valor antigo inválido fica como está.
        if (precisaAjuste(i) || (i.resultado.ok && i.regra.formatar && i.valor.trim() && i.resultado.valor !== i.valor)) {
          ajustes[pathValor(i.regra.campo)] = i.resultado.valor;
        }
      });
      fecharAlertas([]);
      return comTags.then(function () {
        return Object.keys(ajustes).length ? client.set(ajustes).then(function () { return true; }) : true;
      });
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
  function registrar(itens, discreto) {
    if (!log.ativo || !log.objeto || (falhasLog >= 3 && !discreto)) return Promise.resolve([]);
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
        var nome = (it.evento === 'erro_app' ? 'Erro do app' : (it.evento === 'alerta' ? 'Alerta: ' : it.evento === 'desfecho' ? 'Desfecho do alerta: ' : '') + (it.campo_nome || 'Bloqueio')) +
          (it.ticket_id ? ' · #' + it.ticket_id : ' · ticket novo');
        return client.request({
          url: '/api/v2/custom_objects/' + encodeURIComponent(log.objeto) + '/records',
          type: 'POST',
          contentType: 'application/json',
          data: JSON.stringify({ custom_object_record: { name: nome.slice(0, 120), custom_object_fields: campos } })
        });
      }));
    }).then(function (respostas) {
      log.status = 'ok';
      log.erro = '';
      atualizarRodapeLog();
      return (respostas || []).map(function (d) { return d && d.custom_object_record ? d.custom_object_record.id : null; });
    }).catch(function (e) {
      // Alertas falhando (ex.: campo novo ainda não criado no objeto) não podem desligar o registro de bloqueios.
      if (discreto) { console.warn('[Validador de Campos] não foi possível gravar o alerta', e); return []; }
      falhasLog++;
      log.status = 'erro';
      log.erro = (e && (e.responseJSON && (e.responseJSON.description || e.responseJSON.error) || e.statusText)) || String(e);
      if (e && e.status) log.erro += ' (HTTP ' + e.status + ')';
      atualizarRodapeLog();
      console.warn('[Validador de Campos] não foi possível gravar o log de bloqueios', e);
    });
  }

  // ------------------------------------------------------------ alertas (avisos antes do envio)
  // Um registro por regra/campo por edição do ticket, só nas regras com "Registrar alertas no Painel".
  // O desfecho é gravado depois: "corrigido" (salvou sem esse erro) ou "bloqueado" (o envio foi barrado por ele).
  var alertas = {};
  function chaveAlerta(item) { return String(item.regra.regraId) + '|' + String(item.regra.campo); }
  function registrarAlerta(item) {
    if (!item.regra.registrarAlertas || !log.ativo || !log.objeto || !ultimoEstado) return;
    var k = chaveAlerta(item);
    if (alertas[k]) return;
    var estado = ultimoEstado;
    var sol = item.regra.tipo === 'solicitante_cliente' || ehBloqueio(item.regra);
    var dados = {
      regra_id: item.regra.regraId,
      regra_tipo: item.regra.tipo,
      campo_id: ehBloqueio(item.regra) ? 'regra' : String(item.regra.campo),
      campo_nome: nomeDaRegra(item.regra),
      ticket_id: estado.ticketId,
      formulario_id: estado.formulario,
      grupo_nome: estado.grupoNome
    };
    alertas[k] = { desfecho: '', dados: dados };
    alertas[k].id = registrar([{
      evento: 'alerta',
      regra_id: item.regra.regraId,
      regra_tipo: item.regra.tipo,
      campo_id: ehBloqueio(item.regra) ? 'regra' : String(item.regra.campo),
      campo_nome: nomeDaRegra(item.regra),
      erro: item.resultado.erro,
      formato: sol ? '' : V.formatoDoValor(item.valor),
      ticket_id: estado.ticketId,
      formulario_id: estado.formulario,
      grupo_nome: estado.grupoNome
    }], true).then(function (ids) { return ids && ids[0]; });
  }
  function fecharAlertas(bloqueios) {
    var barrados = {};
    bloqueios.forEach(function (i) { barrados[chaveAlerta(i)] = true; });
    Object.keys(alertas).forEach(function (k) {
      var a = alertas[k];
      if (a.desfecho) return;
      // Envio barrado: só fecha os alertas que ainda estão com erro; os outros esperam o envio que der certo.
      if (bloqueios.length && !barrados[k]) return;
      a.desfecho = bloqueios.length ? 'bloqueado' : 'corrigido';
      // Grava o desfecho como um registro novo ligado ao alerta (campo formato = id do alerta).
      // Assim os agentes só precisam de permissão para criar registros, nunca para editar.
      a.id.then(function (id) {
        if (!id) return;
        return registrar([Object.assign({}, a.dados, { evento: 'desfecho', desfecho: a.desfecho, formato: String(id), erro: '' })], true);
      }).catch(function (e) { console.warn('[Validador de Campos] não foi possível gravar o desfecho do alerta', e); });
    });
  }

  // Solicitante: avisa e registra o alerta assim que o agente escolhe um solicitante que não pode.
  var timerSolicitante = null;
  function ehDoSolicitante(r) {
    return ehSolicitante(r) || (ehBloqueio(r) && (r.condicoes || []).some(function (c) { return c.campo === V.CAMPO_SOLICITANTE; }));
  }
  function aoMudarSolicitante() {
    clearTimeout(timerSolicitante);
    timerSolicitante = setTimeout(function () {
      atualizar().then(function (lista) {
        lista.forEach(function (item) {
          if (!ehDoSolicitante(item.regra) || item.resultado.ok || !item.bloqueia) {
            if (ehDoSolicitante(item.regra)) delete ultimoAviso[item.regra.campo];
            return;
          }
          registrarAlerta(item);
          if (opcoes.avisarAoDigitar && ultimoAviso[item.regra.campo] !== item.valor) {
            ultimoAviso[item.regra.campo] = item.valor;
            client.invoke('notify', nomeDaRegra(item.regra) + ': ' + item.resultado.erro, 'error');
          }
        });
      });
    }, 400);
  }

  function registrarBloqueios(bloqueios, estado) {
    return registrar(bloqueios.map(function (i) {
      var sol = i.regra.tipo === 'solicitante_cliente' || ehBloqueio(i.regra);
      return {
        evento: 'bloqueio',
        regra_id: i.regra.regraId,
        regra_tipo: i.regra.tipo,
        campo_id: ehBloqueio(i.regra) ? 'regra' : String(i.regra.campo),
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
        nome: nomeDaRegra(i.regra), erro: i.resultado.erro,
        valor: String(ehBanco(i.regra) && i.regra.papel === 'banco' ? V.codigoDoBanco(i.valor) : i.valor).slice(0, 80),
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
    // Inclui os campos das regras agendadas: ao trocar na hora marcada, valores antigos continuam sendo "antigos".
    var lista = regras.concat(regrasPendentes || []);
    if (erroConfig || !lista.length) return Promise.resolve();
    return lerTicket(lista).then(function (estado) {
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

  // ------------------------------------------------------------ aviso de nova publicação
  // O admin clica em "Publicar" e grava a versão num registro fixo do Log do Validador. Cada navegador confere
  // no máximo a cada 15 minutos (o resultado é compartilhado entre as abas de ticket). Se a versão publicada for
  // mais nova que a carregada, o agente vê o aviso para recarregar.
  var PUBLICACAO = 'validador_publicacao';
  var INTERVALO_PUBLICACAO = 15 * 60 * 1000;
  var versaoCarregada = 0;
  var regrasPendentes = null; // regras agendadas que ainda vão entrar em vigor
  var avisoPublicacao = false;
  var semLeituraPublicacao = false;
  function lerCache(k) { try { return JSON.parse(window.localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function gravarCache(k, v) { try { window.localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem armazenamento */ } }
  function verificarPublicacao() {
    if (!log.objeto || semLeituraPublicacao) return Promise.resolve();
    var cache = lerCache('validador_publicacao');
    var agora = Date.now();
    var obter = cache && agora - cache.checado < INTERVALO_PUBLICACAO
      ? Promise.resolve(cache.versao)
      : client.request({
          url: '/api/v2/custom_objects/' + encodeURIComponent(log.objeto) + '/records?filter[external_ids]=' + PUBLICACAO,
          type: 'GET'
        }).then(function (d) {
          var rec = (d.custom_object_records || []).filter(function (r) { return r.external_id === PUBLICACAO; })[0];
          var versao = rec ? Number((rec.custom_object_fields || {}).ts) || 0 : 0;
          gravarCache('validador_publicacao', { checado: agora, versao: versao });
          return versao;
        }, function (e) {
          // Sem permissão para ler o objeto: para de conferir nesta página (o resto do app segue normal).
          if (e && (e.status === 403 || e.status === 401)) semLeituraPublicacao = true;
          return 0;
        });
    return obter.then(function (versao) {
      // Publicação agendada para o futuro ainda não vale.
      if (!versao || versao <= versaoCarregada || versao > Date.now() / 1000 || avisoPublicacao) return;
      avisoPublicacao = true;
      atualizar();
      var avisado = lerCache('validador_publicacao_avisado');
      if (avisado !== versao) {
        gravarCache('validador_publicacao_avisado', versao);
        client.invoke('notify', 'O Validador de Campos foi atualizado. Recarregue o Zendesk (F5) para usar as regras novas.', 'alert', { sticky: true });
      }
    });
  }

  // Na hora marcada, troca para as regras agendadas, mas só se a publicação continuar valendo
  // (o admin pode ter cancelado ou aplicado antes; nesse caso o aviso de recarregar cuida do resto).
  function agendarTroca(ag, agendadas) {
    var falta = ag.para * 1000 - Date.now();
    if (falta > 24 * 3600 * 1000) return; // muito longe: quem ficar com a página aberta recebe o aviso para recarregar
    setTimeout(function () {
      if (!log.objeto) return;
      client.request({
        url: '/api/v2/custom_objects/' + encodeURIComponent(log.objeto) + '/records?filter[external_ids]=' + PUBLICACAO, type: 'GET'
      }).then(function (d) {
        var rec = (d.custom_object_records || []).filter(function (r) { return r.external_id === PUBLICACAO; })[0];
        if (!rec || Number((rec.custom_object_fields || {}).ts) !== Number(ag.para)) return;
        regras = agendadas;
        versaoCarregada = Number(ag.para);
        gravarCache('validador_publicacao', { checado: Date.now(), versao: Number(ag.para) });
        client.invoke('notify', 'As regras novas do Validador de Campos entraram em vigor.', 'notice');
        atualizar();
      }).catch(function (e) { console.warn('[Validador de Campos] não foi possível confirmar a publicação agendada', e); });
    }, Math.max(0, falta) + Math.floor(Math.random() * 30000)); // espalha as consultas em até 30 s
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
    versaoCarregada = Number(s.versao_regras) || 0;
    // Publicação agendada: as regras agendadas valem a partir do horário marcado (sem esperar o admin abrir o app).
    var ag = {};
    try { ag = s.agendamento ? JSON.parse(s.agendamento) || {} : {}; } catch (e) { ag = {}; }
    var agendadas = null;
    if (ag.para && s.regras_agendadas) {
      try { agendadas = V.lerRegras(s.regras_agendadas); } catch (e) { agendadas = null; }
    }
    var jaValeAgendada = agendadas && Date.now() / 1000 >= ag.para;
    try {
      regras = jaValeAgendada ? agendadas : V.lerRegras(s.regras);
      if (jaValeAgendada) versaoCarregada = Number(ag.para);
    } catch (e) {
      erroConfig = e.message;
      regras = [];
      registrar([{ evento: 'erro_app', erro: 'Configuração de regras inválida: ' + e.message }]);
    }

    // Eventos de mudança para os campos das regras atuais e das agendadas; cada evento procura as regras em vigor.
    var idsDaRegra = function (r) {
      if (ehSolicitante(r)) return [];
      return (ehBloqueio(r) ? r.camposCondicao : [r.campo].concat(r.camposCondicao || [])).map(String);
    };
    var todasAsListas = regras.concat(agendadas || []);
    var registrados = {};
    todasAsListas.forEach(function (r) {
      idsDaRegra(r).forEach(function (id) {
        if (registrados[id]) return;
        registrados[id] = true;
        client.on('ticket.custom_field_' + id + '.changed', function () {
          regras.forEach(function (rr) { if (idsDaRegra(rr).indexOf(id) >= 0) aoMudarCampo(rr, id); });
        });
      });
    });
    if (agendadas && !jaValeAgendada) { regrasPendentes = agendadas; agendarTroca(ag, agendadas); }
    var usaSol = function (r) { return ehSolicitante(r) || (r.condicoes || []).some(function (c) { return c.campo === V.CAMPO_SOLICITANTE; }); };
    if (todasAsListas.some(usaSol)) {
      client.on('ticket.requester.id.changed', aoMudarSolicitante);
      client.on('ticket.requester.changed', aoMudarSolicitante);
    }
    client.on('ticket.form.id.changed', atualizar);
    client.on('ticket.status.changed', atualizar);
    client.on('ticket.assignee.changed', atualizar);
    client.on('ticket.save', aoSalvar);
    client.on('ticket.submit.done', function () { alertas = {}; guardarValoresIniciais().then(atualizar); });
    verificarPublicacao();
    setInterval(verificarPublicacao, INTERVALO_PUBLICACAO);

    return carregarContexto().then(guardarValoresIniciais).then(atualizar).then(function (lista) {
      // Ticket aberto com CEP já preenchido e endereço vazio: completa os campos vazios (não troca nada preenchido).
      (lista || []).filter(function (i) { return ehEndereco(i.regra); }).forEach(function (i) { processarEndereco(i, false); });
    });
  }).catch(function (e) {
    console.error('[Validador de Campos] erro ao iniciar', e);
    erroConfig = 'Erro ao iniciar o app: ' + (e && e.message ? e.message : e);
    render([]);
  });
})();
