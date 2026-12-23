(function () {
  const client = ZAFClient.init();
  const logic = window.RetornoLogic;
  const app = document.getElementById('app');
  const STATUS = logic.STATUS;
  const PAGE = 5;
  let overrides = {};
  let run = 0;
  let notified = false;
  let noting = false;

  // textContent em tudo: nome e assunto vêm do cliente.
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(text, onClick, cls) {
    const b = el('button', cls || 'link', text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function show(...nodes) {
    app.replaceChildren(...nodes);
    resize();
  }
  function resize() {
    client.invoke('resize', { width: '100%', height: Math.min(app.scrollHeight + 4, 600) + 'px' });
  }

  function card(t) {
    const c = el('li', 'card');
    const top = el('div', 'row');
    top.append(
      button('#' + t.id, () => client.invoke('routeTo', 'ticket', t.id), 'link strong'),
      el('span', 'status ' + t.status, STATUS[t.status] || t.status)
    );
    c.append(top, el('div', 'subject', t.subject));
    const date = new Date(t.createdAt).toLocaleDateString('pt-BR');
    c.append(el('div', 'meta', [date, t.group || 'Sem grupo', t.assignee || 'Sem responsável'].join(' · ')));
    if (t.otherRequester) {
      c.append(el('div', 'warn', 'Outro cadastro: ' + (t.requester || 'nome não disponível') + '. Confira se é o mesmo cliente.'));
    }
    return c;
  }

  function render(r) {
    if (r.state === 'not_return') {
      return show(el('p', 'muted', 'Este ticket não é retorno de disparo ativo.'));
    }
    const order = r.orders.pai || r.orders.filho;
    const refresh = button('Buscar de novo', load);
    if (r.state === 'none') {
      return show(
        el('p', 'muted', order
          ? 'Nenhum outro ticket encontrado para o pedido ' + order + ' nem para este telefone nos últimos 90 dias.'
          : 'Ticket sem número de pedido, e nenhum outro ticket deste telefone nos últimos 90 dias. Preencha o pedido para buscar.'),
        refresh
      );
    }

    const n = r.tickets.length;
    const byOrder = r.match === 'pedido';
    const count = n + (n === 1 ? ' outro ticket' : ' outros tickets');
    const head = el('div', 'banner ' + (byOrder ? 'sure' : 'maybe'));
    head.append(
      el('strong', null, byOrder ? 'Cliente voltou' : 'Possível relação'),
      el('div', null, byOrder ? count + ' do pedido ' + order : count + ' do mesmo telefone, sem confirmação pelo pedido'),
      el('div', null, r.active ? r.active + ' em andamento' : 'Nenhum em andamento')
    );
    const nodes = [head];
    if (byOrder && r.orderSource === 'disparo') {
      nodes.push(el('p', 'muted', 'Pedido obtido do ticket do disparo; está vazio neste ticket.'));
    }
    const list = el('ul');
    r.tickets.slice(0, PAGE).forEach((t) => list.append(card(t)));
    nodes.push(list);
    if (n > PAGE) {
      const more = button('Ver mais ' + (n - PAGE), () => {
        r.tickets.slice(PAGE).forEach((t) => list.append(card(t)));
        more.remove();
        resize();
      });
      nodes.push(more);
    }
    if (r.truncated) nodes.push(el('p', 'muted', 'Há mais resultados do que o app consegue listar.'));
    nodes.push(refresh);
    show(...nodes);

    if (byOrder && !notified) {
      notified = true;
      client.invoke('notify', 'Cliente voltou: ' + count + ' do pedido ' + order + ', ' + r.active + ' em andamento.', 'notice');
    }
  }

  async function note(r) {
    // Pedido digitado e não salvo pode estar incompleto: só grava depois de salvar.
    if (noting || Object.keys(overrides).length || !logic.shouldNote(r)) return;
    noting = true;
    const send = (type, url, body) =>
      client.request({ url, type, contentType: 'application/json', data: JSON.stringify(body) });
    try {
      await logic.registerNote(r, send);
      app.append(el('p', 'muted', 'Nota interna registrada neste ticket.'));
    } catch (e) {
      console.error('Falha ao registrar nota', e);
      noting = false;
      app.append(el('p', 'error', 'Não foi possível registrar a nota interna.'));
    }
    resize();
  }

  async function load() {
    const current = ++run;
    show(el('p', 'muted', 'Buscando outros tickets…'));
    try {
      const { ticketId } = await client.context();
      if (!ticketId) return show(el('p', 'muted', 'Salve o ticket para buscar.'));
      const get = (url) => client.request({ url, type: 'GET', dataType: 'json' });
      const result = await logic.findRelated(ticketId, get, overrides);
      if (current !== run) return;
      render(result);
      await note(result);
    } catch (e) {
      console.error('Falha na busca', e);
      if (current !== run) return;
      show(el('p', 'error', 'Não foi possível buscar. Isso não quer dizer que não existam outros tickets.'), button('Tentar de novo', load));
    }
  }

  // Quando o agente preenche o pedido, refaz a busca sem esperar salvar.
  let timer;
  ['pai', 'filho'].forEach((k) => {
    client.on('ticket.custom_field_' + logic.CONFIG.fields[k] + '.changed', (value) => {
      overrides[k] = value;
      clearTimeout(timer);
      timer = setTimeout(load, 800);
    });
  });
  client.on('ticket.submit.done', () => {
    clearTimeout(timer);
    overrides = {};
    load();
  });
  load();
})();
