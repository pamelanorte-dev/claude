/*
 * Abas de acompanhamento da tela de admin: Painel, Log e Inconsistências.
 *
 * O log fica num objeto personalizado do Zendesk ("Log do Validador"), criado só quando um
 * admin clica em "Ativar". A barra lateral grava um registro por campo bloqueado.
 * Recebe do admin.js um contexto com client, estado e utilitários (window.MonitorAdmin(ctx)).
 */
(function () {
  'use strict';

  var OBJETO = 'validador_log';
  var CAMPOS_LOG = [
    ['evento', 'Evento', 'text'], ['ts', 'Data (Unix)', 'integer'], ['regra_id', 'ID da regra', 'text'],
    ['regra_tipo', 'Tipo da regra', 'text'], ['campo_id', 'ID do campo', 'text'], ['campo_nome', 'Campo', 'text'],
    ['erro', 'Erro mostrado', 'textarea'], ['formato', 'Formato digitado', 'text'], ['ticket_id', 'Ticket', 'text'],
    ['formulario_id', 'Formulário', 'text'], ['agente_id', 'ID do agente', 'text'], ['agente_nome', 'Agente', 'text'],
    ['grupo_nome', 'Grupo do ticket', 'text'], ['agente_grupos', 'Grupos do agente', 'textarea'],
    ['desfecho', 'Desfecho do alerta', 'text']
  ];
  var PUBLICACAO = 'validador_publicacao';
  var RETENCAO_PADRAO = 180;
  var LIMITE_REGISTROS = 20000;
  var PERIODOS = [7, 30, 90];

  window.MonitorAdmin = function (ctx) {
    var client = ctx.client, estado = ctx.estado, esc = ctx.esc, $ = ctx.$;

    var mon = {
      periodo: 30,
      registros: null, // null = ainda não carregou
      carregadoPeriodo: null,
      carregando: false,
      erro: '',
      truncado: false,
      filtro: { regra: '', agente: '', grupo: '', de: '', ate: '', busca: '' },
      mostrar: 200,
      auditoria: null,
      filtroAud: { acao: '', quem: '', atencao: false, busca: '' }
    };

    // ------------------------------------------------------------ configuração do log

    function configLog() {
      try { return JSON.parse(estado.configuracoes.log || '{}') || {}; } catch (e) { return {}; }
    }

    function ehNaoEncontrado(e) { return e && (e.status === 404 || /not ?found/i.test(ctx.mensagemErroApi(e))); }

    // Cria o objeto e os campos que faltarem. Não altera nada que já exista.
    function prepararObjeto() {
      var base = '/api/v2/custom_objects/' + OBJETO;
      return client.request({ url: base, type: 'GET' }).catch(function (e) {
        if (!ehNaoEncontrado(e)) throw e;
        return client.request({
          url: '/api/v2/custom_objects', type: 'POST', contentType: 'application/json',
          data: JSON.stringify({ custom_object: { key: OBJETO, title: 'Log do Validador', title_pluralized: 'Logs do Validador',
            description: 'Bloqueios registrados pelo app Validador de Campos.' } })
        });
      }).then(function () {
        return client.request({ url: base + '/fields', type: 'GET' });
      }).then(function (d) {
        var existentes = {};
        (d.custom_object_fields || []).forEach(function (f) { existentes[f.key] = true; });
        var faltam = CAMPOS_LOG.filter(function (c) { return !existentes[c[0]]; });
        // Um por vez: a API não aceita criação em lote.
        return faltam.reduce(function (p, c) {
          return p.then(function () {
            return client.request({
              url: base + '/fields', type: 'POST', contentType: 'application/json',
              data: JSON.stringify({ custom_object_field: { key: c[0], title: c[1], type: c[2] } })
            });
          });
        }, Promise.resolve());
      });
    }

    // Grava um registro de teste e lê de volta: mostra se gravar e ler estão funcionando.
    function testarRegistro(botao) {
      var cfg = configLog();
      var base = '/api/v2/custom_objects/' + encodeURIComponent(cfg.objeto) + '/records';
      botao.disabled = true;
      botao.textContent = 'Testando…';
      client.request({
        url: base, type: 'POST', contentType: 'application/json',
        data: JSON.stringify({ custom_object_record: { name: 'Teste do registro', custom_object_fields: {
          evento: 'teste', ts: Math.floor(Date.now() / 1000), erro: 'Registro de teste criado pela tela de admin' } } })
      }).then(function (d) {
        var id = d && d.custom_object_record && d.custom_object_record.id;
        return client.request({ url: base + '?page[size]=100&sort=-id', type: 'GET' }).catch(function () {
          return client.request({ url: base + '?page[size]=100', type: 'GET' });
        }).then(function (l) {
          var achou = (l.custom_object_records || []).some(function (r) { return r.id === id; });
          var total = (l.custom_object_records || []).filter(function (r) { return (r.custom_object_fields || {}).evento !== 'teste'; }).length;
          mon.teste = { ok: true, texto: 'Gravação e leitura funcionando' + (achou ? '' : ' (o registro de teste ainda não apareceu na lista)') +
            '. Bloqueios de agentes encontrados na primeira página: ' + total + '. ' +
            (total ? '' : 'Se você já gerou bloqueios, confira se recarregou o Zendesk (F5) depois de ativar e veja o aviso na barra lateral do ticket.') };
        });
      }).catch(function (e) {
        mon.teste = { ok: false, texto: 'Não foi possível gravar no Log do Validador: ' + ctx.mensagemErroApi(e) +
          (e && e.status ? ' (HTTP ' + e.status + ')' : '') };
      }).then(function () {
        mon.registros = null;
        ctx.render();
      });
    }

    function salvarLog(cfg) {
      return ctx.salvarConfiguracao({ log: JSON.stringify(cfg) });
    }

    // Sem janela de confirmação: o Zendesk pode bloquear window.confirm dentro do app. O texto do cartão já explica.
    function ativar(botao) {
      estado.erroLog = '';
      botao.disabled = true;
      botao.textContent = 'Ativando…';
      prepararObjeto().then(function () {
        return salvarLog({ ativo: true, objeto: OBJETO, desde: new Date().toISOString() });
      }).then(function () {
        ctx.toast('Registro de bloqueios ativado. Os agentes passam a gravar depois de recarregar o Zendesk.');
        gravarAuditoria([{ acao: 'Registro', nome: 'Registro de bloqueios', detalhes: ['Registro de bloqueios e auditoria ativados'] }]);
        lerPublicacao().catch(function () { mon.publicacao = { ts: 0 }; }).then(function () { ctx.render(); });
        mon.registros = null;
        ctx.render();
      }).catch(function (e) {
        botao.disabled = false;
        botao.textContent = 'Ativar registro de bloqueios';
        estado.erroLog = 'Não foi possível ativar o registro: ' + ctx.mensagemErroApi(e) +
          '. Verifique se objetos personalizados estão disponíveis no plano do Zendesk.';
        ctx.toast(estado.erroLog, true);
        ctx.render();
      });
    }

    function pausar(ativo) {
      var cfg = Object.assign(configLog(), { ativo: ativo });
      salvarLog(cfg).then(function () {
        ctx.toast(ativo ? 'Registro retomado.' : 'Registro pausado. Os registros antigos continuam guardados.');
        gravarAuditoria([{ acao: 'Registro', nome: 'Registro de bloqueios', detalhes: [ativo ? 'Registro de bloqueios retomado' : 'Registro de bloqueios pausado'] }]);
        ctx.render();
      }).catch(function (e) { ctx.toast('Erro ao salvar: ' + ctx.mensagemErroApi(e), true); });
    }

    // ------------------------------------------------------------ leitura dos registros

    function lerCampos(rec) {
      var f = rec.custom_object_fields || {};
      return {
        id: rec.id,
        evento: f.evento || 'bloqueio',
        ts: Number(f.ts) || Math.floor(new Date(rec.created_at).getTime() / 1000),
        regra: f.regra_id || '',
        tipo: f.regra_tipo || '',
        campo: f.campo_id || '',
        campoNome: f.campo_nome || '',
        erro: f.erro || '',
        formato: f.formato || '',
        ticket: f.ticket_id || '',
        agente: f.agente_id || '',
        agenteNome: f.agente_nome || (f.agente_id ? 'Agente ' + f.agente_id : '—'),
        grupo: f.grupo_nome || '',
        desfecho: f.desfecho || '',
        agenteGrupos: String(f.agente_grupos || '').split(' | ').filter(Boolean)
      };
    }

    // parar(paginaAtual): true quando já não há registros do período (lista em ordem do mais novo para o mais antigo).
    function buscarPaginas(primeira, proxima, parar) {
      var lista = [];
      function pagina(req) {
        return client.request(req).then(function (d) {
          var recs = d.custom_object_records || [];
          lista = lista.concat(recs);
          var temMais = d.meta && d.meta.has_more && d.meta.after_cursor;
          if (temMais && parar && parar(recs)) temMais = false;
          if (temMais && lista.length < LIMITE_REGISTROS) return pagina(proxima(d.meta.after_cursor));
          mon.truncado = !!temMais;
          return lista;
        });
      }
      return pagina(primeira);
    }

    function carregar() {
      var cfg = configLog();
      if (!cfg.objeto || mon.carregando) return;
      var desde = Math.floor(Date.now() / 1000) - mon.periodo * 86400;
      var base = '/api/v2/custom_objects/' + encodeURIComponent(cfg.objeto) + '/records';
      var corpo = JSON.stringify({ filter: { 'custom_object_fields.ts': { $gte: desde } } });
      mon.carregando = true;
      mon.erro = '';
      ctx.render();
      function busca(cursor) {
        return { url: base + '/search?page[size]=100' + (cursor ? '&page[after]=' + encodeURIComponent(cursor) : ''),
          type: 'POST', contentType: 'application/json', data: corpo };
      }
      function lista(cursor, ordenar) {
        return { url: base + '?page[size]=100' + (ordenar ? '&sort=-id' : '') + (cursor ? '&page[after]=' + encodeURIComponent(cursor) : ''), type: 'GET' };
      }
      // Só para de paginar se a página veio mesmo do mais novo para o mais antigo e já está toda fora do período.
      function antigos(recs) {
        if (recs.length < 2) return false;
        var ts = recs.map(function (r) { return lerCampos(r).ts; });
        var decrescente = ts.every(function (t, k) { return !k || ts[k - 1] >= t; }) && ts[0] > ts[ts.length - 1];
        return decrescente && ts.every(function (t) { return t < desde; });
      }
      // 1) Lista direta, do mais novo para o mais antigo (aparece na hora; a busca depende de um índice que demora).
      // 2) Lista sem ordenação. 3) Busca filtrada.
      buscarPaginas(lista(null, true), function (c) { return lista(c, true); }, antigos).catch(function () {
        return buscarPaginas(lista(), lista);
      }).catch(function () {
        return buscarPaginas(busca(), busca);
      }).then(function (recs) {
        var todos = recs.map(lerCampos).filter(function (r) { return r.ts >= desde && r.evento !== 'teste'; })
          .sort(function (a, b) { return b.ts - a.ts; });
        // Auditoria fica separada: não entra no Painel, no Log nem no ranking de Agentes.
        mon.auditoria = todos.filter(function (r) { return r.evento === 'auditoria'; });
        // Desfecho do alerta: registro à parte (evento "desfecho", formato = id do alerta). Versões antigas editavam o alerta.
        var desfechos = {};
        todos.forEach(function (r) { if (r.evento === 'desfecho' && r.formato) desfechos[r.formato] = r.desfecho; });
        mon.alertas = todos.filter(function (r) { return r.evento === 'alerta'; }).map(function (r) {
          if (!r.desfecho && desfechos[r.id]) r.desfecho = desfechos[r.id];
          return r;
        });
        mon.registros = todos.filter(function (r) { return ['auditoria', 'alerta', 'publicacao', 'desfecho'].indexOf(r.evento) < 0; });
        mon.carregadoPeriodo = mon.periodo;
      }).catch(function (e) {
        mon.erro = ctx.mensagemErroApi(e);
        mon.registros = [];
        mon.alertas = [];
        mon.auditoria = [];
      }).then(function () {
        mon.carregando = false;
        ctx.render();
      });
    }

    function garantirCarga() {
      var cfg = configLog();
      if (!cfg.objeto) return false;
      if (!mon.carregando && (mon.registros === null || mon.carregadoPeriodo !== mon.periodo)) { carregar(); }
      return !mon.carregando && mon.registros !== null;
    }

    // ------------------------------------------------------------ cálculos

    // Liga cada chave do log à regra atual (pelo id ou, nas regras antigas, por tipo + campos).
    function indiceDeRegras() {
      var idx = {};
      estado.regras.forEach(function (r, i) {
        if (r.id) idx[String(r.id)] = i;
        idx[ctx.V.chaveRegra(Object.assign({}, r, { id: undefined }))] = i;
      });
      return idx;
    }

    function contar(lista, chave) {
      var m = {};
      lista.forEach(function (x) {
        var k = chave(x);
        if (k === null || k === undefined || k === '') return;
        m[k] = m[k] || { chave: k, n: 0, tickets: {}, ultimo: 0, exemplo: x };
        m[k].n++;
        if (x.ticket) m[k].tickets[x.ticket] = true;
        if (x.ts > m[k].ultimo) m[k].ultimo = x.ts;
      });
      return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return b.n - a.n; });
    }

    function distintos(lista, chave) {
      var m = {};
      lista.forEach(function (x) { var k = chave(x); if (k) m[k] = true; });
      return Object.keys(m).length;
    }

    function dataHora(ts) {
      var d = new Date(ts * 1000);
      return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    }
    function dataCurta(ts) { return new Date(ts * 1000).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }); }
    function diaDe(ts) { var d = new Date(ts * 1000); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
    function num(n) { return Number(n).toLocaleString('pt-BR'); }

    function descreverRegra(i) {
      var r = estado.regras[i];
      var desc = ctx.V.descricoes[r.tipo] || { nome: r.tipo };
      var nomes = ctx.nomesDaRegra(r);
      return '<span class="pill t-' + esc(r.tipo) + '">' + esc(desc.nome) + '</span> ' +
        '<span class="regra-nomes">' + esc(nomes.length > 3 ? nomes.slice(0, 3).join(', ') + ' +' + (nomes.length - 3) : nomes.join(', ')) + '</span>';
    }

    // ------------------------------------------------------------ peças visuais

    function seletorPeriodo() {
      if (PERIODOS.indexOf(mon.periodo) < 0) {
        return '<div class="segmentado periodo" role="radiogroup" aria-label="Período">' + PERIODOS.map(function (p) {
          return '<label><input type="radio" name="periodo" value="' + p + '"><span>' + p + ' dias</span></label>';
        }).join('') + '<label><input type="radio" name="periodo" value="' + mon.periodo + '" checked><span>' + mon.periodo + ' dias</span></label></div>';
      }
      return '<div class="segmentado periodo" role="radiogroup" aria-label="Período">' + PERIODOS.map(function (p) {
        return '<label><input type="radio" name="periodo" value="' + p + '"' + (mon.periodo === p ? ' checked' : '') + '><span>' + p + ' dias</span></label>';
      }).join('') + '</div>';
    }

    function barraInline(n, max) {
      var pct = max ? Math.max(2, Math.round(n / max * 100)) : 0;
      return '<span class="barra-inline"><span style="width:' + (n ? pct : 0) + '%"></span></span>';
    }

    // Bloqueios por dia: uma série, barras na mesma cor, dica ao passar o mouse.
    function graficoDiario(lista) {
      var dias = [];
      var hoje = new Date(); hoje.setHours(12, 0, 0, 0);
      for (var k = mon.periodo - 1; k >= 0; k--) {
        var d = new Date(hoje.getTime() - k * 86400000);
        dias.push({ chave: d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(), ts: d.getTime() / 1000, n: 0 });
      }
      var porDia = {};
      dias.forEach(function (d) { porDia[d.chave] = d; });
      lista.forEach(function (x) { var d = porDia[diaDe(x.ts)]; if (d) d.n++; });
      var max = Math.max.apply(null, dias.map(function (d) { return d.n; }).concat([1]));
      var topo = Math.max(4, Math.ceil(max / 4) * 4);
      var L = 820, A = 150, esq = 34, base = A - 22, larg = (L - esq) / dias.length, gap = 2;
      var grade = [0, topo / 2, topo].map(function (v) {
        var y = base - v / topo * (base - 8);
        return '<line x1="' + esq + '" x2="' + L + '" y1="' + y + '" y2="' + y + '" class="linha-grade"/>' +
          '<text x="' + (esq - 6) + '" y="' + (y + 4) + '" class="eixo" text-anchor="end">' + num(v) + '</text>';
      }).join('');
      var passo = Math.ceil(dias.length / 8);
      var barras = dias.map(function (d, i) {
        var h = d.n / topo * (base - 8);
        var x = esq + i * larg + gap / 2;
        var w = Math.max(1, larg - gap);
        var r = Math.min(4, w / 2, h);
        var barra = d.n ? '<path class="barra" d="M' + x + ',' + base + 'V' + (base - h + r) + 'q0,-' + r + ' ' + r + ',-' + r +
          'H' + (x + w - r) + 'q' + r + ',0 ' + r + ',' + r + 'V' + base + 'Z"/>' : '';
        var rot = i % passo === 0 ? '<text x="' + (x + w / 2) + '" y="' + (A - 6) + '" class="eixo" text-anchor="middle">' + dataCurta(d.ts) + '</text>' : '';
        return '<g class="dia" data-dica="' + esc(new Date(d.ts * 1000).toLocaleDateString('pt-BR') + ': ' + num(d.n) + (d.n === 1 ? ' erro' : ' erros')) + '">' +
          '<rect x="' + (esq + i * larg) + '" y="0" width="' + larg + '" height="' + base + '" class="alvo"/>' + barra + rot + '</g>';
      }).join('');
      return '<div class="grafico"><svg viewBox="0 0 ' + L + ' ' + A + '" role="img" aria-label="Erros por dia">' + grade +
        '<line x1="' + esq + '" x2="' + L + '" y1="' + base + '" y2="' + base + '" class="base"/>' + barras + '</svg>' +
        '<div class="dica-grafico" hidden></div></div>';
    }

    function tabelaTop(titulo, itens, rotulo, vazio) {
      var max = itens.length ? itens[0].n : 0;
      return '<section class="cartao secao top"><h3>' + esc(titulo) + '</h3>' + (itens.length
        ? '<table class="tabela"><tbody>' + itens.slice(0, 8).map(function (x) {
          return '<tr><td class="nome-top">' + rotulo(x) + '</td><td class="num">' + num(x.n) + '</td><td class="col-barra">' + barraInline(x.n, max) + '</td></tr>';
        }).join('') + '</tbody></table>'
        : '<p class="dica">' + esc(vazio) + '</p>') + '</section>';
    }

    // ------------------------------------------------------------ aba Painel

    function cartaoAtivar() {
      return '<div class="cartao vazio ativar"><div class="icone-grande">' + ctx.icone('status', 28) + '</div>' +
        '<h3>Registro de bloqueios desligado</h3>' +
        '<p>Ative para ver quantos erros cada regra encontra, em quais campos, com quais agentes e o histórico completo.</p>' +
        '<ul class="lista-info">' +
          '<li>Cria no Zendesk o objeto personalizado <b>Log do Validador</b> (só ele; nada existente é alterado).</li>' +
          '<li>Grava um registro por campo bloqueado: data, ticket, agente, regra, campo, erro e o <b>formato</b> digitado ' +
            '(ex.: <code>9AA9A-999</code>), nunca o valor em si.</li>' +
          '<li>Se o Zendesk recusar a gravação, o agente não é afetado: o bloqueio continua normal.</li>' +
        '</ul>' +
        '<button class="btn primario" data-acao="ativar-log">Ativar registro de bloqueios</button>' +
        (estado.erroLog ? '<div class="faixa erro-faixa">' + esc(estado.erroLog) + '</div>' : '') + '</div>';
    }

    function avisoEstado(cfg) {
      if (cfg.ativo === false) {
        return '<div class="faixa aviso-faixa">O registro está <b>pausado</b>: novos bloqueios não são gravados. ' +
          '<button class="btn link" data-acao="retomar-log">Retomar</button></div>';
      }
      return '';
    }

    // Alertas: avisos mostrados ao agente antes do envio, nas regras com "Registrar alertas no Painel".
    function blocoAlertas() {
      var lista = mon.alertas || [];
      var usa = estado.regras.some(function (r) { return r.registrarAlertas && r.ativo !== false; });
      if (!lista.length && !usa) {
        return '<section class="cartao secao"><div class="titulo-secao"><h3>Alertas antes do envio</h3></div>' +
          '<p class="dica">Aqui aparecem os <b>alertas exibidos</b>, quantos foram <b>corrigidos antes de enviar</b> e quantos terminaram em envio barrado. ' +
          'Ainda não há dados porque nenhuma regra está com <b>Registrar alertas no Painel</b> ligado. ' +
          'Para começar, edite a regra (ex.: Solicitante vazio e Solicitante salvo como agente), ligue essa opção na etapa 3 e salve. ' +
          'Os números contam a partir daí, depois que os agentes recarregarem o Zendesk.</p></section>';
      }
      var corrigidos = lista.filter(function (x) { return x.desfecho === 'corrigido'; }).length;
      var bloqueados = lista.filter(function (x) { return x.desfecho === 'bloqueado'; }).length;
      var semDesfecho = lista.length - corrigidos - bloqueados;
      var pct = function (n) { return lista.length ? ' · ' + Math.round(n * 100 / lista.length) + '%' : ''; };
      return '<section class="cartao secao"><div class="titulo-secao"><h3>Alertas antes do envio</h3></div>' +
        '<p class="dica">O app avisou o agente (⚠ no campo, aviso no canto da tela) antes de ele clicar em Enviar. ' +
          'Só nas regras com <b>Registrar alertas no Painel</b>. Cada campo conta uma vez por edição do ticket.</p>' +
        '<div class="resumo quatro">' +
          '<div class="cartao info"><div class="valor">' + num(lista.length) + '</div><div class="legenda">alertas exibidos</div></div>' +
          '<div class="cartao ok"><div class="valor">' + num(corrigidos) + '</div><div class="legenda">corrigidos antes de enviar' + pct(corrigidos) + '</div></div>' +
          '<div class="cartao alerta"><div class="valor">' + num(bloqueados) + '</div><div class="legenda">terminaram em envio barrado' + pct(bloqueados) + '</div></div>' +
          '<div class="cartao neutro" title="O agente saiu sem salvar o ticket"><div class="valor">' + num(semDesfecho) + '</div><div class="legenda">sem envio' + pct(semDesfecho) + '</div></div>' +
        '</div></section>';
    }

    // ------------------------------------------------------------ manutenção: campos novos, limpeza e publicação
    function base() { return '/api/v2/custom_objects/' + encodeURIComponent(configLog().objeto) + '/records'; }

    function lerCache(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
    function gravarCache(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* sem armazenamento */ } }

    function retencaoDias() {
      var d = configLog().retencaoDias;
      return d === undefined || d === null || d === '' ? RETENCAO_PADRAO : Number(d);
    }

    // Apaga registros mais antigos que a retenção (a auditoria e a publicação ficam). Roda no máximo uma vez por dia
    // por navegador, quando um admin abre o app; até 1.000 registros por vez.
    function limparAntigos(forcar) {
      var dias = retencaoDias();
      var hoje = new Date().toISOString().slice(0, 10);
      if (!dias || (!forcar && lerCache('validador_limpeza') === hoje)) return Promise.resolve(0);
      gravarCache('validador_limpeza', hoje);
      var limite = Math.floor(Date.now() / 1000) - dias * 86400;
      var corpo = JSON.stringify({ filter: { 'custom_object_fields.ts': { $lt: limite } } });
      var ids = [];
      function pagina(cursor, n) {
        return client.request({ url: base() + '/search?page[size]=100' + (cursor ? '&page[after]=' + encodeURIComponent(cursor) : ''),
          type: 'POST', contentType: 'application/json', data: corpo }).then(function (d) {
          (d.custom_object_records || []).forEach(function (r) {
            var f = r.custom_object_fields || {};
            if (f.evento === 'auditoria' || r.external_id === PUBLICACAO) return;
            if (Number(f.ts) && Number(f.ts) >= limite) return;
            ids.push(r.id);
          });
          if (d.meta && d.meta.has_more && d.meta.after_cursor && n < 9 && ids.length < 1000) return pagina(d.meta.after_cursor, n + 1);
        });
      }
      function apagar(lote) {
        return client.request({ url: '/api/v2/custom_objects/' + encodeURIComponent(configLog().objeto) + '/jobs', type: 'POST',
          contentType: 'application/json', data: JSON.stringify({ job: { action: 'delete', items: lote } }) }).catch(function () {
          return lote.reduce(function (p, id) {
            return p.then(function () { return client.request({ url: base() + '/' + encodeURIComponent(id), type: 'DELETE' }); });
          }, Promise.resolve());
        });
      }
      return pagina(null, 0).then(function () {
        var lotes = [];
        for (var k = 0; k < ids.length; k += 100) lotes.push(ids.slice(k, k + 100));
        return lotes.reduce(function (p, l) { return p.then(function () { return apagar(l); }); }, Promise.resolve());
      }).then(function () {
        if (ids.length) {
          gravarAuditoria([{ acao: 'Registro', nome: 'Limpeza do log', detalhes: ['Apagados ' + ids.length + ' registros com mais de ' + dias + ' dias (a auditoria é mantida)'] }]);
          mon.registros = null;
        }
        return ids.length;
      });
    }

    // Registro fixo (external_id) com a versão publicada. Os agentes conferem a cada 15 minutos.
    function lerPublicacao() {
      return client.request({ url: base() + '?filter[external_ids]=' + PUBLICACAO, type: 'GET' }).then(function (d) {
        var rec = (d.custom_object_records || []).filter(function (r) { return r.external_id === PUBLICACAO; })[0];
        mon.publicacao = rec ? { id: rec.id, ts: Number((rec.custom_object_fields || {}).ts) || 0, quem: (rec.custom_object_fields || {}).agente_nome || '' } : { ts: 0 };
        return mon.publicacao;
      });
    }

    // Grava no registro fixo a versão que os agentes devem usar (ts = horário em que ela vale).
    function publicarVersao(v) {
      var u = usuarioAtual();
      var campos = { evento: 'publicacao', ts: v, agente_id: String(u.id || ''), agente_nome: u.name || '' };
      var corpo = { custom_object_record: { name: 'Publicação das regras', custom_object_fields: campos } };
      return client.request({ url: base() + '?external_id=' + PUBLICACAO, type: 'PATCH', contentType: 'application/json',
        data: JSON.stringify(corpo) }).catch(function () {
        return lerPublicacao().then(function (p) {
          if (p.id) return client.request({ url: base() + '/' + encodeURIComponent(p.id), type: 'PATCH', contentType: 'application/json', data: JSON.stringify(corpo) });
          corpo.custom_object_record.external_id = PUBLICACAO;
          return client.request({ url: base(), type: 'POST', contentType: 'application/json', data: JSON.stringify(corpo) });
        });
      }).then(function () { mon.publicacao = { ts: v, quem: u.name || '' }; });
    }

    function salvarInstalacao(settings) {
      return client.request({ url: '/api/v2/apps/installations/' + estado.installationId + '.json', type: 'PUT',
        contentType: 'application/json', data: JSON.stringify({ settings: settings }) });
    }

    // Agendar: copia as regras em vigor para um rascunho, que entra em vigor sozinho no horário marcado.
    function agendar(botao) {
      if (!configLog().objeto) { ctx.toast('Ative o registro de bloqueios para poder agendar.', true); return; }
      var campo = $('agendar-para');
      var para = campo && campo.value ? Math.floor(new Date(campo.value).getTime() / 1000) : 0;
      if (!para || isNaN(para)) { ctx.toast('Escolha a data e a hora em que as alterações devem entrar em vigor.', true); return; }
      if (para < Date.now() / 1000 + 5 * 60) { ctx.toast('Escolha um horário pelo menos 5 minutos no futuro.', true); return; }
      var u = usuarioAtual();
      var anterior = (mon.publicacao && mon.publicacao.ts) || 0;
      var ag = { para: para, por: u.name || '', criado: Math.floor(Date.now() / 1000), pubAnterior: anterior };
      botao.disabled = true;
      salvarInstalacao({ regras_agendadas: estado.configuracoes.regras || '[]', agendamento: JSON.stringify(ag) })
        .then(function () { return publicarVersao(para); })
        .then(function () {
          gravarAuditoria([{ acao: 'Agendamento', nome: 'Alterações agendadas', detalhes: ['Agendadas para ' + ctx.dataHora(para)] }]);
          estado.vista = 'agendadas';
          return ctx.recarregar();
        })
        .then(function () { ctx.toast('Pronto. Faça as alterações agora: elas entram em vigor em ' + ctx.dataHora(para) + '.'); })
        .catch(function (e) { botao.disabled = false; ctx.toast('Não foi possível agendar: ' + ctx.mensagemErroApi(e), true); });
    }

    function aplicarAgora(botao) {
      var ag = estado.agendamento;
      if (!ag) return;
      var agora = Math.floor(Date.now() / 1000);
      botao.disabled = true;
      salvarInstalacao({ regras: estado.configuracoes.regras_agendadas || '[]', versao_regras: String(agora), regras_agendadas: '', agendamento: '' })
        .then(function () { return publicarVersao(agora); })
        .then(function () {
          gravarAuditoria([{ acao: 'Agendamento', nome: 'Alterações agendadas', detalhes: ['Aplicadas antes do horário (estavam para ' + ctx.dataHora(ag.para) + ')'] }]);
          estado.vista = 'vigor';
          return ctx.recarregar();
        })
        .then(function () { ctx.toast('Alterações aplicadas e publicadas. Os agentes recebem o aviso para recarregar em até 15 minutos.'); })
        .catch(function (e) { botao.disabled = false; ctx.toast('Não foi possível aplicar: ' + ctx.mensagemErroApi(e), true); });
    }

    function cancelarAgendamento(botao) {
      var ag = estado.agendamento;
      if (!ag) return;
      if (botao.getAttribute('data-confirmar') !== '1') {
        botao.setAttribute('data-confirmar', '1');
        botao.classList.add('perigo');
        botao.textContent = 'Confirmar: descartar as alterações agendadas';
        setTimeout(function () {
          if (!botao.isConnected) return;
          botao.removeAttribute('data-confirmar'); botao.classList.remove('perigo'); botao.textContent = 'Cancelar agendamento';
        }, 6000);
        return;
      }
      botao.disabled = true;
      salvarInstalacao({ regras_agendadas: '', agendamento: '' })
        .then(function () { return publicarVersao(ag.pubAnterior || Number(estado.configuracoes.versao_regras) || 0); })
        .then(function () {
          gravarAuditoria([{ acao: 'Agendamento', nome: 'Alterações agendadas', detalhes: ['Agendamento para ' + ctx.dataHora(ag.para) + ' cancelado; as alterações agendadas foram descartadas'] }]);
          estado.vista = 'vigor';
          return ctx.recarregar();
        })
        .then(function () { ctx.toast('Agendamento cancelado. As regras em vigor não mudaram.'); })
        .catch(function (e) { botao.disabled = false; ctx.toast('Não foi possível cancelar: ' + ctx.mensagemErroApi(e), true); });
    }

    function publicar(botao) {
      var cfg = configLog();
      if (!cfg.objeto) { ctx.toast('Ative o registro de bloqueios para poder publicar.', true); return; }
      botao.disabled = true;
      botao.textContent = 'Publicando…';
      var versao = Number(estado.configuracoes.versao_regras) || 0;
      var garantirVersao = versao ? Promise.resolve(versao) : (function () {
        var v = Math.floor(Date.now() / 1000);
        return ctx.salvarConfiguracao({ versao_regras: String(v) }).then(function () { return v; });
      })();
      var u = usuarioAtual();
      garantirVersao.then(function (v) {
        versao = v;
        return publicarVersao(v);
      }).then(function () {
        gravarAuditoria([{ acao: 'Publicação', nome: 'Publicação das regras', detalhes: ['Regras publicadas: os agentes com a versão antiga recebem o aviso para recarregar o Zendesk'] }]);
        ctx.toast('Publicado. Quem estiver com a versão antiga recebe o aviso para recarregar em até 15 minutos.');
        ctx.render();
      }).catch(function (e) {
        botao.disabled = false;
        botao.textContent = 'Publicar e avisar os agentes';
        ctx.toast('Não foi possível publicar: ' + ctx.mensagemErroApi(e), true);
      });
    }

    function linhaPublicacao() {
      var cfg = configLog();
      if (!cfg.objeto) return '';
      var ag = estado.agendamento;
      if (ag) {
        var naAgendada = estado.vista === 'agendadas';
        return '<div class="linha-publicacao agendada"><div><b>Alterações agendadas para ' + ctx.dataHora(ag.para) + '</b>' +
          (ag.por ? ' (por ' + esc(ag.por) + ')' : '') + '. No horário marcado elas substituem as regras em vigor, e os agentes passam a usá-las sem recarregar.' +
          '<div class="segmentado vista-agendamento">' +
            '<button type="button" class="' + (naAgendada ? '' : 'ativo') + '" data-acao="vista-vigor">Em vigor agora</button>' +
            '<button type="button" class="' + (naAgendada ? 'ativo' : '') + '" data-acao="vista-agendadas">Agendadas para ' + ctx.dataHora(ag.para) + '</button>' +
          '</div>' +
          '<div class="dica">' + (naAgendada
            ? 'Você está editando as alterações agendadas. Nada do que salvar aqui vale antes do horário.'
            : 'Atenção: alterações feitas aqui valem já, e no horário marcado são substituídas pelas agendadas. Para mantê-las, faça a mesma mudança nas agendadas.') + '</div></div>' +
          '<div class="botoes-agendamento"><button class="btn primario" data-acao="aplicar-agendamento">Aplicar agora</button>' +
          '<button class="btn" data-acao="cancelar-agendamento">Cancelar agendamento</button></div></div>';
      }
      var versao = Number(estado.configuracoes.versao_regras) || 0;
      var p = mon.publicacao;
      var quando = function (ts) { return new Date(ts * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
      var texto = !p ? 'Verificando a última publicação…'
        : !p.ts ? 'Ainda não houve publicação. Depois de salvar as regras, publique para avisar os agentes.'
        : versao > p.ts ? '<b>Há alterações salvas que ainda não foram publicadas.</b> Última publicação: ' + quando(p.ts) + '.'
        : 'Tudo publicado. Última publicação: ' + quando(p.ts) + (p.quem ? ' por ' + esc(p.quem) : '') + '.';
      return '<div class="linha-publicacao' + (p && versao > p.ts ? ' pendente' : '') + '"><span>' + texto + '</span>' +
        '<button class="btn' + (p && versao > p.ts ? ' primario' : '') + '" data-acao="publicar">Publicar e avisar os agentes</button></div>' +
        '<details class="agendar"><summary>Agendar alterações para um horário</summary>' +
          '<p class="dica">Prepare as mudanças agora e escolha quando elas entram em vigor (ex.: fora do horário de pico). ' +
          'No horário, os agentes passam a usar as regras novas sem precisar recarregar.</p>' +
          '<div class="linha-agendar"><input type="datetime-local" id="agendar-para">' +
          '<button class="btn" data-acao="agendar">Agendar e começar a editar</button></div></details>';
    }

    // Roda uma vez quando o admin abre o app: cria campos novos do log, faz a limpeza e lê a publicação.
    function manutencao() {
      var cfg = configLog();
      if (!cfg.objeto || estado.leitura) return;
      prepararObjeto().catch(function (e) { console.warn('[Validador de Campos] campos do log', e); }).then(function () {
        return limparAntigos(false).catch(function (e) { console.warn('[Validador de Campos] limpeza do log', e); });
      });
      lerPublicacao().catch(function () { mon.publicacao = { ts: 0 }; }).then(function () { ctx.render(); });
    }
    setTimeout(manutencao, 0);

    function renderPainel(el) {
      var cfg = configLog();
      if (!cfg.objeto) { el.innerHTML = cartaoAtivar(); return; }
      var pronto = garantirCarga();
      var cabecalho = '<div class="ferramentas">' + seletorPeriodo() + '<span class="espaco"></span>' +
        '<button class="btn" data-acao="recarregar-log">Atualizar</button>' +
        '<button class="btn" data-acao="testar-log">Testar registro</button>' +
        (cfg.ativo !== false ? '<button class="btn link" data-acao="pausar-log">Pausar registro</button>' : '') + '</div>' +
        (mon.teste ? '<div class="faixa ' + (mon.teste.ok ? 'ok-faixa' : 'erro-faixa') + '">' + esc(mon.teste.texto) + '</div>' : '');
      if (!pronto) {
        el.innerHTML = avisoEstado(cfg) + cabecalho + '<div class="cartao carregando"><span class="spinner"></span> Carregando registros…</div>';
        return;
      }
      var todos = mon.registros;
      var bloqueios = todos.filter(function (x) { return x.evento === 'bloqueio'; });
      var errosApp = todos.filter(function (x) { return x.evento === 'erro_app'; });
      var idx = indiceDeRegras();

      var porRegra = contar(bloqueios, function (x) { return x.regra; });
      var linhas = {};
      porRegra.forEach(function (g) {
        var i = idx[g.chave];
        var k = i === undefined ? 'x:' + g.chave : 'r:' + i;
        if (!linhas[k]) linhas[k] = { i: i, chave: g.chave, n: 0, tickets: {}, ultimo: 0, exemplo: g.exemplo };
        linhas[k].n += g.n;
        Object.assign(linhas[k].tickets, g.tickets);
        linhas[k].ultimo = Math.max(linhas[k].ultimo, g.ultimo);
      });
      estado.regras.forEach(function (r, i) { if (!linhas['r:' + i]) linhas['r:' + i] = { i: i, n: 0, tickets: {}, ultimo: 0 }; });
      var tabela = Object.keys(linhas).map(function (k) { return linhas[k]; }).sort(function (a, b) { return b.n - a.n; });
      var max = tabela.length ? tabela[0].n : 0;
      var semBloqueio = tabela.filter(function (l) { return l.i !== undefined && !l.n && estado.regras[l.i].ativo !== false; }).length;

      var motivos = {};
      bloqueios.forEach(function (x) {
        var k = x.regra;
        motivos[k] = motivos[k] || {};
        motivos[k][x.erro] = (motivos[k][x.erro] || 0) + 1;
      });
      function motivoPrincipal(chave) {
        var m = motivos[chave] || {};
        var top = Object.keys(m).sort(function (a, b) { return m[b] - m[a]; })[0];
        return top || '';
      }

      var linhasHtml = tabela.map(function (l) {
        var r = l.i !== undefined ? estado.regras[l.i] : null;
        var nome = r ? descreverRegra(l.i) + (r.ativo === false ? ' <span class="extras">· desativada</span>' : '')
          : '<span class="pill t-x">Regra excluída</span> <span class="regra-nomes">' + esc(l.exemplo ? l.exemplo.campoNome : l.chave) + '</span>';
        return '<tr' + (l.n ? '' : ' class="zero"') + '><td>' + nome +
          (l.n ? '<div class="motivo">' + esc(motivoPrincipal(l.chave || (r && (r.id || ''))) || '') + '</div>' : '') + '</td>' +
          '<td class="num">' + num(l.n) + '</td><td class="col-barra">' + barraInline(l.n, max) + '</td>' +
          '<td class="num">' + num(Object.keys(l.tickets).length) + '</td>' +
          '<td class="quando">' + (l.ultimo ? dataHora(l.ultimo) : '—') + '</td>' +
          '<td>' + (l.n ? '<button class="btn link" data-acao="ver-log" data-chave="' + esc(l.i !== undefined ? 'r:' + l.i : 'x:' + l.chave) + '">Ver log</button>' : '') + '</td></tr>';
      }).join('');

      // Um envio barrado = um clique em Enviar impedido. Os erros de um mesmo envio têm o mesmo agente, horário e ticket.
      var envios = (function () {
        var m = {}, novos = 0;
        bloqueios.forEach(function (x) {
          var k = (x.agente || x.agenteNome) + '|' + x.ts + '|' + (x.ticket || 'novo');
          if (m[k]) return;
          m[k] = true;
          if (!x.ticket) novos++;
        });
        return { total: Object.keys(m).length, novos: novos };
      })();
      var porCampo = contar(bloqueios, function (x) { return x.campo; });
      var porAgente = contar(bloqueios, function (x) { return x.agente || x.agenteNome; });
      var porFormato = contar(bloqueios.filter(function (x) { return x.formato; }), function (x) { return x.campoNome + '\u0000' + x.formato; });

      el.innerHTML = avisoEstado(cfg) + cabecalho +
        (mon.erro ? '<div class="faixa erro-faixa">Não foi possível ler os registros: ' + esc(mon.erro) + '</div>' : '') +
        (mon.truncado ? '<div class="faixa aviso-faixa">Mostrando os ' + num(LIMITE_REGISTROS) + ' registros mais recentes. Escolha um período menor para ver tudo.</div>' : '') +
        '<div class="resumo cinco">' +
          '<div class="cartao info" title="Cada vez que o agente clicou em Enviar e o app não deixou salvar"><div class="valor">' + num(envios.total) + '</div><div class="legenda">envios barrados</div>' +
            (envios.novos ? '<div class="detalhe">' + num(envios.novos) + ' em tickets novos</div>' : '') + '</div>' +
          '<div class="cartao info" title="Soma dos campos e regras com erro em todos os envios barrados"><div class="valor">' + num(bloqueios.length) + '</div><div class="legenda">erros encontrados</div>' +
            (envios.total ? '<div class="detalhe">média de ' + (bloqueios.length / envios.total).toFixed(1).replace('.', ',') + ' por envio</div>' : '') + '</div>' +
          '<div class="cartao info" title="Tickets já existentes com pelo menos um envio barrado (tickets novos não têm número)"><div class="valor">' + num(distintos(bloqueios, function (x) { return x.ticket; })) + '</div><div class="legenda">tickets afetados</div></div>' +
          '<div class="cartao info"><div class="valor">' + num(distintos(bloqueios, function (x) { return x.agente || x.agenteNome; })) + '</div><div class="legenda">agentes com erros</div></div>' +
          '<div class="cartao ' + (errosApp.length ? 'alerta' : 'neutro') + '"><div class="valor">' + num(errosApp.length) + '</div><div class="legenda">erros do app</div></div>' +
        '</div>' +
        blocoAlertas() +
        '<section class="cartao secao"><h3>Erros por dia</h3>' + graficoDiario(bloqueios) + '</section>' +
        '<section class="cartao secao"><div class="titulo-secao"><h3>Erros por regra</h3>' +
          (semBloqueio ? '<span class="dica">' + semBloqueio + ' regra(s) ativa(s) sem erro no período</span>' : '') + '</div>' +
          '<div class="rolagem"><table class="tabela por-regra"><thead><tr><th>Regra</th><th class="num">Erros</th><th></th><th class="num">Tickets</th><th>Último</th><th></th></tr></thead>' +
          '<tbody>' + (linhasHtml || '<tr><td colspan="6" class="dica">Nenhuma regra.</td></tr>') + '</tbody></table></div></section>' +
        '<div class="grade-top">' +
          tabelaTop('Campos que geram mais erros', porCampo, function (x) { return esc(x.exemplo.campoNome || x.chave); }, 'Nenhum erro no período.') +
          tabelaTop('Agentes com mais erros', porAgente, function (x) { return esc(x.exemplo.agenteNome); }, 'Nenhum erro no período.') +
          tabelaTop('O que mais digitam errado', porFormato, function (x) {
            return esc(x.exemplo.campoNome) + ' <code>' + esc(x.exemplo.formato) + '</code>';
          }, 'Sem formatos registrados.') +
        '</div>' +
        '<p class="dica rodape-log">Formato: dígitos aparecem como 9 e letras como A (o valor digitado não é guardado). ' +
          'Os registros ficam em Admin Center › Objetos › Objetos personalizados › Log do Validador.</p>';
      ligarDica(el);
    }

    function ligarDica(el) {
      var g = el.querySelector('.grafico');
      if (!g) return;
      var dica = g.querySelector('.dica-grafico');
      g.addEventListener('mousemove', function (ev) {
        var alvo = ev.target.closest('.dia');
        if (!alvo) { dica.hidden = true; return; }
        dica.textContent = alvo.getAttribute('data-dica');
        dica.hidden = false;
        var caixa = g.getBoundingClientRect();
        var x = Math.min(ev.clientX - caixa.left + 12, caixa.width - dica.offsetWidth - 4);
        dica.style.left = x + 'px';
        dica.style.top = (ev.clientY - caixa.top - 36) + 'px';
      });
      g.addEventListener('mouseleave', function () { dica.hidden = true; });
    }

    // ------------------------------------------------------------ aba Log

    function inicioDoDia(iso) {
      var p = iso.split('-').map(Number);
      return new Date(p[0], p[1] - 1, p[2]).getTime() / 1000;
    }

    // Filtros comuns às abas Log e Agentes: grupo, agente, datas e busca.
    function barraFiltros(opts) {
      var agentes = {}, grupos = {};
      mon.registros.forEach(function (x) {
        if (x.agente || x.agenteNome) agentes[x.agente || x.agenteNome] = x.agenteNome;
        x.agenteGrupos.forEach(function (g) { grupos[g] = true; });
        if (x.grupo) grupos[x.grupo] = true;
      });
      function opcoes(mapa, atual) {
        return Object.keys(mapa).sort(function (a, b) { return String(mapa[a] === true ? a : mapa[a]).localeCompare(String(mapa[b] === true ? b : mapa[b]), 'pt-BR'); })
          .map(function (k) { return '<option value="' + esc(k) + '"' + (atual === k ? ' selected' : '') + '>' + esc(mapa[k] === true ? k : mapa[k]) + '</option>'; }).join('');
      }
      var temFiltro = mon.filtro.regra || mon.filtro.agente || mon.filtro.grupo || mon.filtro.de || mon.filtro.ate || mon.filtro.busca;
      return '<div class="ferramentas filtros-log">' +
        (opts.regras || '') +
        '<select id="filtro-grupo" aria-label="Grupo"><option value="">Todos os grupos</option>' + opcoes(grupos, mon.filtro.grupo) + '</select>' +
        (opts.semAgente ? '' : '<select id="filtro-agente" aria-label="Agente"><option value="">Todos os agentes</option>' + opcoes(agentes, mon.filtro.agente) + '</select>') +
        '<label class="data">De <input type="date" id="filtro-de" value="' + esc(mon.filtro.de) + '"></label>' +
        '<label class="data">Até <input type="date" id="filtro-ate" value="' + esc(mon.filtro.ate) + '"></label>' +
        (opts.semBusca ? '' : '<div class="busca">' + ctx.icone('busca', 15) + '<input type="search" id="filtro-busca" placeholder="Ticket, campo, erro…" value="' + esc(mon.filtro.busca) + '"></div>') +
        (temFiltro ? '<button class="btn link" data-acao="limpar-filtros">Limpar filtros</button>' : '') +
        '</div>';
    }

    function ligarFiltros() {
      [['filtro-regra', 'regra'], ['filtro-agente', 'agente'], ['filtro-grupo', 'grupo'], ['filtro-ate', 'ate']].forEach(function (par) {
        var el = $(par[0]);
        if (el) el.addEventListener('change', function () { mon.filtro[par[1]] = el.value; mon.mostrar = 200; ctx.render(); });
      });
      var de = $('filtro-de');
      if (de) de.addEventListener('change', function () {
        mon.filtro.de = de.value;
        mon.mostrar = 200;
        // Data anterior ao período carregado: amplia o período e busca de novo.
        if (de.value) {
          var dias = Math.ceil((Date.now() / 1000 - inicioDoDia(de.value)) / 86400) + 1;
          if (dias > mon.periodo) { mon.periodo = Math.min(dias, 366); }
        }
        ctx.render();
      });
      var busca = $('filtro-busca');
      if (busca) busca.addEventListener('input', function () {
        mon.filtro.busca = busca.value;
        var pos = busca.selectionStart;
        ctx.render();
        var b = $('filtro-busca'); b.focus(); b.setSelectionRange(pos, pos);
      });
    }

    function baixarCsv(linhas, nome) {
      var csv = '\ufeff' + linhas.map(function (l) {
        return l.map(function (c) { var v = String(c === undefined || c === null ? '' : c); return /[";\n,]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(';');
      }).join('\r\n');
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = nome + '-' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }

    function filtrados() {
      var idx = indiceDeRegras();
      var f = mon.filtro;
      var termo = f.busca.trim().toLowerCase().replace(/^#/, '');
      return mon.registros.filter(function (x) {
        if (f.regra) {
          var i = idx[x.regra];
          var k = i === undefined ? 'x:' + x.regra : 'r:' + i;
          if (f.regra === 'erro_app') { if (x.evento !== 'erro_app') return false; } else if (k !== f.regra) return false;
        }
        if (f.agente && (x.agente || x.agenteNome) !== f.agente) return false;
        if (f.grupo && x.agenteGrupos.indexOf(f.grupo) < 0 && x.grupo !== f.grupo) return false;
        if (f.de && x.ts < inicioDoDia(f.de)) return false;
        if (f.ate && x.ts >= inicioDoDia(f.ate) + 86400) return false;
        if (termo && (x.ticket + ' ' + x.campoNome + ' ' + x.erro + ' ' + x.agenteNome).toLowerCase().indexOf(termo) < 0) return false;
        return true;
      });
    }

    function nomeDaChaveRegra(k, x) {
      if (k.indexOf('x:') === 0) return 'Regra excluída: ' + ((x && x.campoNome) || k.slice(2));
      var r = estado.regras[Number(k.slice(2))];
      return (ctx.V.descricoes[r.tipo] || { nome: r.tipo }).nome + ' · ' +
        ctx.nomesDaRegra(r).slice(0, 2).join(', ');
    }

    function topoAba(cfg, pronto, exportar) {
      return avisoEstado(cfg) + '<div class="ferramentas">' + seletorPeriodo() + '<span class="espaco"></span>' +
        '<button class="btn" data-acao="recarregar-log">Atualizar</button>' +
        (pronto ? '<button class="btn primario" data-acao="' + exportar + '">Exportar CSV</button>' : '') + '</div>';
    }

    function renderLog(el) {
      var cfg = configLog();
      if (!cfg.objeto) { el.innerHTML = cartaoAtivar(); return; }
      var pronto = garantirCarga();
      if (!pronto) {
        el.innerHTML = topoAba(cfg, false) + '<div class="cartao carregando"><span class="spinner"></span> Carregando registros…</div>';
        return;
      }
      var idx = indiceDeRegras();
      var chavesRegra = {};
      mon.registros.forEach(function (x) {
        if (x.evento !== 'bloqueio') return;
        var i = idx[x.regra];
        var k = i === undefined ? 'x:' + x.regra : 'r:' + i;
        chavesRegra[k] = nomeDaChaveRegra(k, x);
      });
      var selRegra = '<select id="filtro-regra" aria-label="Regra"><option value="">Todas as regras</option>' +
        Object.keys(chavesRegra).sort(function (a, b) { return chavesRegra[a].localeCompare(chavesRegra[b], 'pt-BR'); }).map(function (k) {
          return '<option value="' + esc(k) + '"' + (mon.filtro.regra === k ? ' selected' : '') + '>' + esc(chavesRegra[k]) + '</option>';
        }).join('') +
        '<option value="erro_app"' + (mon.filtro.regra === 'erro_app' ? ' selected' : '') + '>Erros do app</option></select>';

      var lista = filtrados();
      var linhas = lista.slice(0, mon.mostrar).map(function (x) {
        var app = x.evento === 'erro_app';
        return '<tr' + (app ? ' class="erro-app"' : '') + '><td class="quando">' + dataHora(x.ts) + '</td>' +
          '<td>' + (x.ticket ? '<button class="btn link ticket" data-acao="abrir-ticket" data-ticket="' + esc(x.ticket) + '">#' + esc(x.ticket) + '</button>' : '<span class="dica">novo</span>') + '</td>' +
          '<td><b>' + esc(x.agenteNome) + '</b>' + (x.agenteGrupos.length ? '<div class="dica">' + esc(x.agenteGrupos.join(', ')) + '</div>' : '') + '</td>' +
          '<td>' + (app ? '<span class="pill t-x">Erro do app</span>' : esc(x.campoNome)) + '</td>' +
          '<td>' + esc(x.erro) + '</td>' +
          '<td>' + (x.formato ? '<code>' + esc(x.formato) + '</code>' : '') + '</td></tr>';
      }).join('');

      el.innerHTML = topoAba(cfg, true, 'exportar-log') +
        (mon.erro ? '<div class="faixa erro-faixa">Não foi possível ler os registros: ' + esc(mon.erro) + '</div>' : '') +
        barraFiltros({ regras: selRegra }) +
        '<p class="dica contagem">' + num(lista.length) + ' registro(s), do mais recente para o mais antigo' +
          (lista.length > mon.mostrar ? ' (mostrando ' + num(mon.mostrar) + ')' : '') + '</p>' +
        '<div class="cartao rolagem"><table class="tabela log"><thead><tr><th>Quando</th><th>Ticket</th><th>Agente</th><th>Campo</th><th>Erro</th><th>Formato</th></tr></thead>' +
        '<tbody>' + (linhas || '<tr><td colspan="6" class="dica vazio-tabela">Nenhum registro encontrado.</td></tr>') + '</tbody></table></div>' +
        (lista.length > mon.mostrar ? '<p class="centro"><button class="btn" data-acao="mais-log">Mostrar mais</button></p>' : '');
      ligarFiltros();
    }

    function exportarLog() {
      var linhas = [['data', 'hora', 'ticket', 'agente', 'grupos_do_agente', 'grupo_do_ticket', 'evento', 'campo', 'erro', 'formato', 'tipo_da_regra', 'campo_id', 'regra_id']];
      filtrados().forEach(function (x) {
        var d = new Date(x.ts * 1000);
        linhas.push([d.toLocaleDateString('pt-BR'), d.toLocaleTimeString('pt-BR'), x.ticket, x.agenteNome, x.agenteGrupos.join(', '), x.grupo,
          x.evento, x.campoNome, x.erro, x.formato, x.tipo, x.campo, x.regra]);
      });
      baixarCsv(linhas, 'log-validador');
    }

    // ------------------------------------------------------------ aba Agentes (feedback das coordenadoras)

    function rankingAgentes() {
      var lista = filtrados().filter(function (x) { return x.evento === 'bloqueio'; });
      var m = {};
      lista.forEach(function (x) {
        var k = x.agente || x.agenteNome;
        if (!k) return;
        var a = m[k] = m[k] || { chave: k, nome: x.agenteNome, grupos: x.agenteGrupos, n: 0, tickets: {}, campos: {}, ultimo: 0, recentes: [] };
        a.n++;
        if (x.ticket) a.tickets[x.ticket] = true;
        a.campos[x.campoNome] = (a.campos[x.campoNome] || 0) + 1;
        if (x.ts > a.ultimo) a.ultimo = x.ts;
        if (a.recentes.length < 10) a.recentes.push(x); // a lista já vem do mais recente para o mais antigo
      });
      var ranking = Object.keys(m).map(function (k) {
        var a = m[k];
        a.campoTop = Object.keys(a.campos).sort(function (p, q) { return a.campos[q] - a.campos[p]; })[0] || '';
        a.nTickets = Object.keys(a.tickets).length;
        return a;
      }).sort(function (p, q) { return q.n - p.n || q.ultimo - p.ultimo; });
      return { ranking: ranking, total: lista.length };
    }

    function renderAgentes(el) {
      var cfg = configLog();
      if (!cfg.objeto) { el.innerHTML = cartaoAtivar(); return; }
      var pronto = garantirCarga();
      if (!pronto) {
        el.innerHTML = topoAba(cfg, false) + '<div class="cartao carregando"><span class="spinner"></span> Carregando registros…</div>';
        return;
      }
      var dados = rankingAgentes();
      var max = dados.ranking.length ? dados.ranking[0].n : 0;
      var aberto = mon.agenteAberto;
      var linhas = dados.ranking.map(function (a, k) {
        var detalhes = aberto === a.chave
          ? '<tr class="detalhe"><td colspan="7"><div class="recentes"><h4>Últimos ' + a.recentes.length + ' erros de ' + esc(a.nome) + '</h4>' +
            '<table class="tabela"><tbody>' + a.recentes.map(function (x) {
              return '<tr><td class="quando">' + dataHora(x.ts) + '</td>' +
                '<td>' + (x.ticket ? '<button class="btn link ticket" data-acao="abrir-ticket" data-ticket="' + esc(x.ticket) + '">#' + esc(x.ticket) + '</button>' : '<span class="dica">novo</span>') + '</td>' +
                '<td><b>' + esc(x.campoNome) + '</b></td><td>' + esc(x.erro) + '</td><td>' + (x.formato ? '<code>' + esc(x.formato) + '</code>' : '') + '</td></tr>';
            }).join('') + '</tbody></table>' +
            '<button class="btn link" data-acao="log-do-agente" data-agente="' + esc(a.chave) + '">Ver todos no Log →</button></div></td></tr>'
          : '';
        return '<tr class="linha-agente' + (aberto === a.chave ? ' aberta' : '') + '">' +
          '<td class="num pos">' + (k + 1) + '</td>' +
          '<td><b>' + esc(a.nome) + '</b>' + (a.grupos.length ? '<div class="dica">' + esc(a.grupos.join(', ')) + '</div>' : '') + '</td>' +
          '<td class="num">' + num(a.n) + '</td><td class="col-barra">' + barraInline(a.n, max) + '</td>' +
          '<td class="num">' + num(a.nTickets) + '</td>' +
          '<td>' + esc(a.campoTop) + '</td>' +
          '<td class="quando">' + dataHora(a.ultimo) + '<br><button class="btn link" data-acao="abrir-agente" data-agente="' + esc(a.chave) + '">' +
            (aberto === a.chave ? 'Fechar' : 'Últimos 10 erros') + '</button></td></tr>' + detalhes;
      }).join('');

      el.innerHTML = topoAba(cfg, true, 'exportar-agentes') +
        (mon.erro ? '<div class="faixa erro-faixa">Não foi possível ler os registros: ' + esc(mon.erro) + '</div>' : '') +
        barraFiltros({ semBusca: true }) +
        '<p class="dica contagem">' + num(dados.ranking.length) + ' agente(s) com ' + num(dados.total) + ' erro(s) no filtro, de quem tem mais erros para quem tem menos.</p>' +
        '<div class="cartao rolagem"><table class="tabela agentes"><thead><tr><th class="num">#</th><th>Agente</th><th class="num">Erros</th><th></th><th class="num">Tickets</th><th>Campo mais frequente</th><th>Último erro</th></tr></thead>' +
        '<tbody>' + (linhas || '<tr><td colspan="7" class="dica vazio-tabela">Nenhum erro encontrado.</td></tr>') + '</tbody></table></div>';
      ligarFiltros();
    }

    function exportarAgentes() {
      var dados = rankingAgentes();
      var linhas = [['posicao', 'agente', 'grupos', 'erros', 'tickets', 'campo_mais_frequente', 'ultimo_erro']];
      dados.ranking.forEach(function (a, k) {
        linhas.push([k + 1, a.nome, a.grupos.join(', '), a.n, a.nTickets, a.campoTop, new Date(a.ultimo * 1000).toLocaleString('pt-BR')]);
      });
      baixarCsv(linhas, 'agentes-validador');
    }

    // ------------------------------------------------------------ aba Inconsistências

    function renderSaude(el) {
      var problemas = ctx.problemas();
      var erros = problemas.filter(function (p) { return p.nivel === 'erro'; }).length;
      var avisos = problemas.length - erros;
      var cabecalho = '<div class="resumo">' +
        '<div class="cartao ' + (erros ? 'alerta' : 'ok') + '"><div class="valor">' + erros + '</div><div class="legenda">problemas que impedem a regra de funcionar</div></div>' +
        '<div class="cartao ' + (avisos ? 'atencao' : 'ok') + '"><div class="valor">' + avisos + '</div><div class="legenda">avisos para revisar</div></div>' +
        '<div class="cartao neutro"><div class="valor">' + estado.regras.length + '</div><div class="legenda">regras verificadas</div></div></div>';
      if (!problemas.length) {
        el.innerHTML = cabecalho + '<div class="cartao vazio"><div class="icone-grande ok">' + ctx.icone('regra', 28) + '</div>' +
          '<h3>Tudo certo</h3><p>Todas as regras apontam para campos, formulários, grupos e funções que existem e estão ativos.</p></div>';
        return;
      }
      var porRegra = {};
      problemas.forEach(function (p) { (porRegra[p.regra] = porRegra[p.regra] || []).push(p); });
      var ordem = Object.keys(porRegra).map(Number).sort(function (a, b) {
        var ea = porRegra[a].some(function (p) { return p.nivel === 'erro'; }) ? 0 : 1;
        var eb = porRegra[b].some(function (p) { return p.nivel === 'erro'; }) ? 0 : 1;
        return ea - eb || a - b;
      });
      el.innerHTML = cabecalho + '<p class="dica">Verificado agora, comparando as regras com os campos, formulários, grupos e funções atuais do Zendesk.</p>' +
        ordem.map(function (i) {
          var r = estado.regras[i];
          return '<section class="cartao problema-regra"><div class="titulo-secao"><div>' +
            '<span class="num-regra">#' + (i + 1) + '</span> ' + descreverRegra(i) + (r.ativo === false ? ' <span class="extras">· desativada</span>' : '') +
            '</div><button class="btn" data-acao="editar" data-i="' + i + '">Editar regra</button></div><ul class="problemas">' +
            porRegra[i].map(function (p) {
              return '<li class="nivel-' + p.nivel + '"><span class="selo">' + (p.nivel === 'erro' ? '✕ Erro' : '! Aviso') + '</span>' +
                '<div><b>' + esc(p.titulo) + '</b>' + (p.detalhe ? '<div class="dica">' + esc(p.detalhe) + '</div>' : '') + '</div></li>';
            }).join('') + '</ul></section>';
        }).join('');
    }


    // ------------------------------------------------------------ auditoria (quem alterou as regras)
    //
    // Usa o mesmo objeto do log, com evento "auditoria". Campos aproveitados:
    //   campo_nome = nome da regra · formato = ação · erro = o que mudou · agente_* = quem alterou
    //   agente_grupos = pontos de atenção da regra logo depois da alteração (aba Inconsistências).

    var ROTULOS = {
      campos: 'Campos', tipo: 'Tipo', ativo: 'Ativa', formularios: 'Formulários', grupos: 'Grupos',
      gruposModo: 'Grupos (só para / exceto)', grupoBase: 'Grupo considerado', funcoes: 'Funções',
      funcoesModo: 'Funções (só para / exceto)', status: 'Status', mensagem: 'Mensagem', obrigatorio: 'Obrigatório', soVazio: 'Só bloquear quando vazio',
      formatar: 'Padronizar ao salvar', bloquearEnchimento: 'Recusar "-", "n/a" e parecidos', condicoes: 'Condições', juncao: 'Juntar condições com', acao: 'Ação', tags: 'Tags',
      nomeRegra: 'Nome da regra', somenteProprioAgente: 'Só quando é o próprio agente', soInteira: 'Só quantidade inteira', registrarAlertas: 'Registrar alertas no Painel', validarAntigos: 'Bloquear valor antigo', aceitarSemSolicitante: 'Aceitar ticket sem solicitante', permitirValores: 'Valores sempre aceitos',
      mascara: 'Gravar com máscara', permitirNegativo: 'Aceitar negativos', minimo: 'Valor mínimo', maximo: 'Valor máximo',
      mensagemVazio: 'Mensagem (solicitante vazio)', exigirHttps: 'Exigir https', dominios: 'Sites aceitos', periodo: 'Datas aceitas', maxDias: 'Máximo de dias à frente', prefixos: 'Letras aceitas no início', sufixos: 'Letras aceitas no final', minDigitos: 'Mínimo de dígitos', maxDigitos: 'Máximo de dígitos',
      minCaracteres: 'Mínimo de caracteres', maxCaracteres: 'Máximo de caracteres', regex: 'Expressão regular',
      maxDigitosAgencia: 'Máximo de números na agência', maxDigitosConta: 'Máximo de números na conta',
      endereco: 'Campos do endereço', enderecos: 'CEPs e campos do endereço', sobrescrever: 'Sobrescrever endereço já preenchido', soPreencherVazios: 'Só preencher campos vazios', permitirCepNaoEncontrado: 'Aceitar CEP não encontrado',
      cabecalhoChave: 'Cabeçalho da chave da API', urlApi: 'Endereço da API'
    };
    var IGNORAR = { id: true, nomes: true, opcoesEstado: true };
    var STATUS = { new: 'Novo', open: 'Aberto', pending: 'Pendente', hold: 'Em espera', solved: 'Resolvido', closed: 'Fechado' };

    function nomeDaRegraAud(r) {
      if (!r) return '';
      if (r.nomeRegra) return r.nomeRegra;
      var desc = ctx.V.descricoes[r.tipo] || { nome: r.tipo };
      var nomes = ctx.nomesDaRegra(r);
      return desc.nome + (nomes.length ? ': ' + (nomes.length > 3 ? nomes.slice(0, 3).join(', ') + ' +' + (nomes.length - 3) : nomes.join(', ')) : '');
    }

    function textoDoValor(chave, v, r) {
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return '(vazio)';
      if (typeof v === 'boolean') return v ? 'sim' : 'não';
      if (chave === 'tipo') return (ctx.V.descricoes[v] || { nome: v }).nome;
      if (chave === 'endereco' && typeof v === 'object' && !Array.isArray(v)) {
        return Object.keys(v).map(function (k) { return k + ' → ' + ctx.nomeDoCampo(r, v[k]); }).join(', ');
      }
      if (!Array.isArray(v)) return typeof v === 'object' ? JSON.stringify(v) : String(v);
      return v.map(function (x) {
        if (chave === 'campos') return ctx.nomeDoCampo(r, x);
        if (chave === 'grupos') return (estado.gruposPorId[String(x)] || {}).name || String(x);
        if (chave === 'formularios') return (estado.formsTodos[String(x)] || {}).name || String(x);
        if (chave === 'funcoes') return (estado.funcoesPorId[String(x)] || {}).nome || String(x);
        if (chave === 'status') return STATUS[x] || x;
        return typeof x === 'object' ? JSON.stringify(x) : String(x);
      }).join(', ');
    }

    function diferencas(a, b) {
      var chaves = {};
      Object.keys(a).concat(Object.keys(b)).forEach(function (k) { if (!IGNORAR[k]) chaves[k] = true; });
      var linhas = [];
      Object.keys(chaves).forEach(function (k) {
        if (JSON.stringify(a[k] === undefined ? null : a[k]) === JSON.stringify(b[k] === undefined ? null : b[k])) return;
        var rot = ROTULOS[k] || k;
        if (k === 'condicoes') { linhas.push(rot + ': alteradas (' + (a[k] || []).length + ' → ' + (b[k] || []).length + ')'); return; }
        if (k === 'enderecos') {
          var desc = function (lista, r) {
            return (lista || []).map(function (g) {
              return ctx.nomeDoCampo(r, g.cep) + ' → ' + ['rua', 'bairro', 'cidade', 'estado'].filter(function (p) { return g[p]; })
                .map(function (p) { return ctx.nomeDoCampo(r, g[p]); }).join(', ');
            }).join(' | ');
          };
          linhas.push(rot + ': ' + (desc(a[k], a) || '(vazio)') + ' ⇒ ' + (desc(b[k], b) || '(vazio)'));
          return;
        }
        if (Array.isArray(a[k]) || Array.isArray(b[k])) {
          var antes = (a[k] || []).map(String), depois = (b[k] || []).map(String);
          var add = (b[k] || []).filter(function (x) { return antes.indexOf(String(x)) < 0; });
          var rem = (a[k] || []).filter(function (x) { return depois.indexOf(String(x)) < 0; });
          var partes = [];
          if (add.length) partes.push('+ ' + textoDoValor(k, add, b));
          if (rem.length) partes.push('− ' + textoDoValor(k, rem, a));
          linhas.push(rot + ': ' + (partes.join('; ') || 'ordem alterada'));
          return;
        }
        linhas.push(rot + ': ' + textoDoValor(k, a[k], a) + ' → ' + textoDoValor(k, b[k], b));
      });
      return linhas;
    }

    function resumoDaRegra(r) {
      var l = ['Tipo: ' + textoDoValor('tipo', r.tipo, r)];
      if (r.campos && r.campos.length) l.push('Campos: ' + textoDoValor('campos', r.campos, r));
      ['formularios', 'grupos', 'funcoes', 'status'].forEach(function (k) { if (r[k] && r[k].length) l.push(ROTULOS[k] + ': ' + textoDoValor(k, r[k], r)); });
      if (r.condicoes && r.condicoes.length) l.push(r.condicoes.length + ' condição(ões)');
      if (r.mensagem) l.push('Mensagem: "' + r.mensagem + '"');
      if (r.ativo === false) l.push('Criada desativada');
      return l;
    }

    function usuarioAtual() { return estado.usuario || { id: '', name: '' }; }

    function gravarAuditoria(eventos) {
      var cfg = configLog();
      if (!cfg.objeto || !eventos.length) return Promise.resolve();
      var u = usuarioAtual();
      var ts = Math.floor(Date.now() / 1000);
      var url = '/api/v2/custom_objects/' + encodeURIComponent(cfg.objeto) + '/records';
      return Promise.all(eventos.map(function (e) {
        var campos = {
          evento: 'auditoria', ts: ts, regra_id: e.regraId || '', regra_tipo: e.tipo || '',
          campo_nome: String(e.nome || '').slice(0, 250), formato: e.acao, erro: e.detalhes.join('\n').slice(0, 9000),
          agente_id: String(u.id || ''), agente_nome: u.name || '', agente_grupos: (e.atencao || []).join(' | ').slice(0, 9000)
        };
        return client.request({ url: url, type: 'POST', contentType: 'application/json',
          data: JSON.stringify({ custom_object_record: { name: ('Auditoria: ' + e.acao + ' ' + (e.nome || '')).slice(0, 250), custom_object_fields: campos } })
        }).then(function () {
          if (mon.auditoria) mon.auditoria.unshift(lerCampos({ custom_object_fields: campos }));
        });
      })).catch(function (err) {
        console.error('[Validador de Campos] não foi possível gravar a auditoria', err);
        ctx.toast('Alteração salva, mas não foi possível gravar na auditoria: ' + ctx.mensagemErroApi(err), true);
      });
    }

    // Chamado pelo admin.js depois que as regras foram salvas (estado.regras já é a lista nova).
    function auditarRegras(antes, depois, opcoesAntes, opcoesDepois, origem) {
      var porId = function (lista) { var m = {}; lista.forEach(function (r) { if (r.id) m[r.id] = r; }); return m; };
      var A = porId(antes), D = porId(depois);
      var atencaoPorId = {};
      ctx.problemas().forEach(function (p) {
        var r = depois[p.regra];
        if (r && r.id) (atencaoPorId[r.id] = atencaoPorId[r.id] || []).push((p.nivel === 'erro' ? 'Erro: ' : 'Aviso: ') + p.titulo);
      });
      var nota = origem === 'importar' ? ['(alteração feita pela importação de JSON)'] : [];
      if (estado.vista === 'agendadas' && estado.agendamento) nota.push('(nas alterações agendadas para ' + ctx.dataHora(estado.agendamento.para) + ')');
      var eventos = [];
      depois.forEach(function (r) {
        var a = A[r.id];
        if (!a) {
          eventos.push({ acao: 'Criada', regraId: r.id, tipo: r.tipo, nome: nomeDaRegraAud(r), detalhes: resumoDaRegra(r).concat(nota), atencao: atencaoPorId[r.id] });
          return;
        }
        var dif = diferencas(a, r);
        if (!dif.length) return;
        var soAtivo = dif.length === 1 && (a.ativo !== false) !== (r.ativo !== false);
        eventos.push({ acao: soAtivo ? (r.ativo === false ? 'Desativada' : 'Ativada') : 'Atualizada', regraId: r.id, tipo: r.tipo,
          nome: nomeDaRegraAud(r), detalhes: soAtivo ? nota : dif.concat(nota), atencao: atencaoPorId[r.id] });
      });
      antes.forEach(function (r) {
        if (r.id && !D[r.id]) eventos.push({ acao: 'Excluída', regraId: r.id, tipo: r.tipo, nome: nomeDaRegraAud(r), detalhes: resumoDaRegra(r).concat(nota) });
      });
      if (opcoesDepois) {
        var mudou = [];
        [['somente_alterados', 'Valores antigos só bloqueiam se o agente alterar'], ['avisar_ao_digitar', 'Avisar o agente enquanto ele digita']].forEach(function (par) {
          var x = (opcoesAntes || {})[par[0]], y = opcoesDepois[par[0]];
          if (y !== undefined && String(x) !== String(y)) mudou.push(par[1] + ': ' + (String(x) === 'false' || x === false ? 'não' : 'sim') + ' → ' + (y ? 'sim' : 'não'));
        });
        if (mudou.length) eventos.push({ acao: 'Configuração', nome: 'Configurações gerais', detalhes: mudou });
      }
      return gravarAuditoria(eventos);
    }

    function filtradosAud() {
      var f = mon.filtroAud;
      var termo = f.busca.trim().toLowerCase();
      return (mon.auditoria || []).filter(function (x) {
        if (f.acao && x.formato !== f.acao) return false;
        if (f.quem && (x.agente || x.agenteNome) !== f.quem) return false;
        if (f.atencao && !x.agenteGrupos.length) return false;
        if (termo && (x.campoNome + ' ' + x.erro + ' ' + x.agenteNome).toLowerCase().indexOf(termo) < 0) return false;
        return true;
      });
    }

    var CLASSE_ACAO = { 'Criada': 't-ok', 'Atualizada': 't-info', 'Excluída': 't-x', 'Ativada': 't-ok', 'Desativada': 't-neutro', 'Configuração': 't-info', 'Registro': 't-neutro' };

    function renderAuditoria(el) {
      var cfg = configLog();
      if (!cfg.objeto) {
        el.innerHTML = '<div class="faixa info-faixa">A auditoria usa o mesmo registro do Log. Ative o registro para começar a guardar quem cria, altera ou exclui regras.</div>' + cartaoAtivar();
        return;
      }
      var pronto = garantirCarga();
      if (!pronto) {
        el.innerHTML = topoAba(cfg, false) + '<div class="cartao carregando"><span class="spinner"></span> Carregando auditoria…</div>';
        return;
      }
      var acoes = {}, quem = {};
      mon.auditoria.forEach(function (x) { acoes[x.formato] = true; if (x.agente || x.agenteNome) quem[x.agente || x.agenteNome] = x.agenteNome; });
      var f = mon.filtroAud;
      function opts(mapa, atual) {
        return Object.keys(mapa).sort().map(function (k) { return '<option value="' + esc(k) + '"' + (atual === k ? ' selected' : '') + '>' + esc(mapa[k] === true ? k : mapa[k]) + '</option>'; }).join('');
      }
      var lista = filtradosAud();
      var linhas = lista.map(function (x) {
        return '<tr' + (x.agenteGrupos.length ? ' class="com-atencao"' : '') + '><td class="quando">' + dataHora(x.ts) + '</td>' +
          '<td><b>' + esc(x.agenteNome) + '</b></td>' +
          '<td><span class="pill ' + (CLASSE_ACAO[x.formato] || 't-neutro') + '">' + esc(x.formato) + '</span></td>' +
          '<td>' + esc(x.campoNome) + '</td>' +
          '<td class="mudancas">' + (x.erro ? esc(x.erro).replace(/\n/g, '<br>') : '<span class="dica">—</span>') + '</td>' +
          '<td>' + (x.agenteGrupos.length ? '<div class="atencao">⚠ ' + x.agenteGrupos.map(esc).join('<br>⚠ ') + '</div>' : '<span class="dica">—</span>') + '</td></tr>';
      }).join('');
      var comAtencao = mon.auditoria.filter(function (x) { return x.agenteGrupos.length; }).length;
      el.innerHTML = topoAba(cfg, true, 'exportar-auditoria') +
        (mon.erro ? '<div class="faixa erro-faixa">Não foi possível ler os registros: ' + esc(mon.erro) + '</div>' : '') +
        '<div class="ferramentas filtros-log">' +
          '<select id="aud-acao" aria-label="Ação"><option value="">Todas as ações</option>' + opts(acoes, f.acao) + '</select>' +
          '<select id="aud-quem" aria-label="Quem alterou"><option value="">Todas as pessoas</option>' + opts(quem, f.quem) + '</select>' +
          '<label class="check-inline"><input type="checkbox" id="aud-atencao"' + (f.atencao ? ' checked' : '') + '> Só com atenção (' + comAtencao + ')</label>' +
          '<input type="search" id="aud-busca" placeholder="Buscar regra, campo ou texto" value="' + esc(f.busca) + '">' +
        '</div>' +
        '<p class="dica contagem">' + num(lista.length) + ' alteração(ões) no período, da mais recente para a mais antiga. ' +
          '"Atenção" mostra o que a aba Inconsistências apontava na regra logo depois da alteração.</p>' +
        '<div class="cartao rolagem"><table class="tabela log auditoria"><thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Regra</th><th>O que mudou</th><th>Atenção</th></tr></thead>' +
        '<tbody>' + (linhas || '<tr><td colspan="6" class="dica vazio-tabela">Nenhuma alteração registrada no período. As alterações passam a ser gravadas a partir desta versão.</td></tr>') + '</tbody></table></div>';
      [['aud-acao', 'acao'], ['aud-quem', 'quem']].forEach(function (par) {
        $(par[0]).addEventListener('change', function () { f[par[1]] = $(par[0]).value; ctx.render(); });
      });
      $('aud-atencao').addEventListener('change', function () { f.atencao = $('aud-atencao').checked; ctx.render(); });
      var busca = $('aud-busca');
      busca.addEventListener('input', function () {
        f.busca = busca.value;
        clearTimeout(mon.timerAud);
        mon.timerAud = setTimeout(function () { ctx.render(); var b = $('aud-busca'); if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } }, 300);
      });
    }

    function exportarAuditoria() {
      var linhas = [['data', 'hora', 'quem', 'acao', 'regra', 'o_que_mudou', 'atencao', 'tipo_da_regra', 'regra_id']];
      filtradosAud().forEach(function (x) {
        var d = new Date(x.ts * 1000);
        linhas.push([d.toLocaleDateString('pt-BR'), d.toLocaleTimeString('pt-BR'), x.agenteNome, x.formato, x.campoNome,
          x.erro.replace(/\n/g, ' | '), x.agenteGrupos.join(' | '), x.tipo, x.regra]);
      });
      baixarCsv(linhas, 'auditoria-validador');
    }

    // ------------------------------------------------------------ eventos

    document.addEventListener('change', function (ev) {
      if (ev.target.name === 'periodo') { mon.periodo = Number(ev.target.value); mon.mostrar = 200; ctx.render(); }
    });
    document.addEventListener('click', function (ev) {
      var alvo = ev.target.closest('[data-acao]');
      if (!alvo) return;
      var acao = alvo.getAttribute('data-acao');
      if (acao === 'ativar-log') ativar(alvo);
      else if (acao === 'pausar-log') pausar(false);
      else if (acao === 'retomar-log') pausar(true);
      else if (acao === 'recarregar-log') { mon.registros = null; ctx.render(); }
      else if (acao === 'exportar-log') exportarLog();
      else if (acao === 'exportar-auditoria') exportarAuditoria();
      else if (acao === 'testar-log') testarRegistro(alvo);
      else if (acao === 'publicar') publicar(alvo);
      else if (acao === 'agendar') agendar(alvo);
      else if (acao === 'aplicar-agendamento') aplicarAgora(alvo);
      else if (acao === 'cancelar-agendamento') cancelarAgendamento(alvo);
      else if (acao === 'vista-vigor' || acao === 'vista-agendadas') {
        estado.vista = acao === 'vista-agendadas' ? 'agendadas' : 'vigor';
        estado.editando = null;
        ctx.recarregar();
      }
      else if (acao === 'exportar-agentes') exportarAgentes();
      else if (acao === 'limpar-filtros') { mon.filtro = { regra: '', agente: '', grupo: '', de: '', ate: '', busca: '' }; ctx.render(); }
      else if (acao === 'abrir-agente') {
        var ag = alvo.getAttribute('data-agente');
        mon.agenteAberto = mon.agenteAberto === ag ? null : ag;
        ctx.render();
      }
      else if (acao === 'log-do-agente') {
        mon.filtro.agente = alvo.getAttribute('data-agente');
        mon.mostrar = 200;
        ctx.irPara('log');
      }
      else if (acao === 'mais-log') { mon.mostrar += 500; ctx.render(); }
      else if (acao === 'abrir-ticket') client.invoke('routeTo', 'ticket', alvo.getAttribute('data-ticket'));
      else if (acao === 'ver-log') {
        mon.filtro = { regra: alvo.getAttribute('data-chave'), agente: '', grupo: '', de: '', ate: '', busca: '' };
        mon.mostrar = 200;
        ctx.irPara('log');
      }
    });

    return { painel: renderPainel, log: renderLog, agentes: renderAgentes, saude: renderSaude, auditoria: renderAuditoria,
      auditarRegras: auditarRegras, gravarAuditoria: gravarAuditoria, linhaPublicacao: linhaPublicacao, retencaoDias: retencaoDias };
  };
})();
