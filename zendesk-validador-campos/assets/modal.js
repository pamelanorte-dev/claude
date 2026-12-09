/*
 * Janela (modal) que lista os campos fora do padrão quando o salvamento é bloqueado.
 * Os dados chegam pelo hash da URL: #<JSON [{ nome, erro, valor }]>.
 */
(function () {
  'use strict';

  var client = window.ZAFClient ? ZAFClient.init() : null;

  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function lerItens() {
    try {
      var itens = JSON.parse(decodeURIComponent(location.hash.slice(1)));
      return Array.isArray(itens) ? itens : [];
    } catch (e) {
      return [];
    }
  }

  // Tipos que não aceitam letras: as letras digitadas aparecem destacadas (ex.: "O" no lugar de zero).
  var SEM_LETRAS = ['cep', 'moeda', 'percentual', 'cpf', 'cnpj', 'cpf_cnpj', 'telefone', 'numero', 'sku_quantidade', 'pedido'];

  function destacar(valor, item) {
    if (SEM_LETRAS.indexOf(item.tipo) < 0) return esc(valor);
    var inicio = '';
    if (item.tipo === 'pedido') {
      (item.prefixos || ['R']).some(function (p) {
        if (p && valor.toUpperCase().indexOf(String(p).toUpperCase()) === 0) { inicio = valor.slice(0, p.length); return true; }
        return false;
      });
    }
    if (item.tipo === 'moeda') {
      var simbolo = /^\s*R\$\s*/i.exec(valor); // "R$" no início é aceito
      if (simbolo) inicio = simbolo[0];
    }
    return esc(inicio) + esc(valor.slice(inicio.length)).replace(/[A-Za-zÀ-ú]+/g, function (m) {
      return '<mark>' + m + '</mark>';
    });
  }

  function render(itens) {
    var regrasNegocio = itens.filter(function (i) { return i.tipo === 'bloqueio'; }).length;
    document.getElementById('titulo').textContent = regrasNegocio === itens.length
      ? (itens.length === 1 ? 'Ticket não salvo' : 'Ticket não salvo: ' + itens.length + ' regras impedem o envio')
      : regrasNegocio
        ? 'Ticket não salvo: ' + itens.length + ' pendências para resolver'
        : itens.length === 1
          ? 'Ticket não salvo: 1 campo precisa de correção'
          : 'Ticket não salvo: ' + itens.length + ' campos precisam de correção';
    if (regrasNegocio === itens.length) document.getElementById('sub').textContent = 'Resolva o que está abaixo e salve de novo.';
    else if (regrasNegocio) document.getElementById('sub').textContent = 'Corrija os campos e resolva as regras abaixo, depois salve de novo.';
    document.getElementById('lista').innerHTML = itens.map(function (i, k) {
      var valor = String(i.valor || '').trim();
      if (valor.length > 60) valor = valor.slice(0, 60) + '…';
      return '<li>' +
        '<div class="campo"><span class="num">' + (k + 1) + '.</span><span>' + esc(i.nome) + '</span></div>' +
        '<p class="erro">' + esc(i.erro) + '</p>' +
        (valor ? '<p class="valor">' + (i.tipo === 'solicitante_cliente' ? 'Solicitante atual' : 'Valor digitado') + ': <code>' + destacar(valor, i) + '</code></p>' +
          (destacar(valor, i).indexOf('<mark>') >= 0 ? '<p class="legenda-letras">Em vermelho: letras que não podem estar neste campo.</p>' : '') : '') +
      '</li>';
    }).join('');
  }

  function fechar() {
    if (client) client.invoke('destroy');
  }

  render(lerItens());
  document.getElementById('ok').addEventListener('click', fechar);
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' || ev.key === 'Enter') fechar(); });
  document.getElementById('ok').focus();
})();
