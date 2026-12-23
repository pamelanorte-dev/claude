(function () {
  const client = ZAFClient.init();
  const logic = window.RetornoLogic;
  const dispatch = window.DispatchLogic;
  const chat = window.ChatLogic;
  const rootEl = document.getElementById('root');
  const app = document.getElementById('app');
  const panel = document.getElementById('dispatch');
  const chatsEl = document.getElementById('chats');
  let F = null;
  const PAGE = 5;
  const AMBIGUOUS = 'Outro ticket também disparou para este número. Confira se a origem é esta.';
  const REPLY_POLL_MS = 60000;
  const CHAT_POLL_MS = 15000;
  const FAST_POLL_MS = 20000;
  let overrides = {};
  let run = 0;
  let notified = false;
  let noting = false;
  let fieldId = '';
  let ticketId = null;
  let seenReturns = null;

  const get = (url) => client.request({ url, type: 'GET', dataType: 'json' });
  const send = (type, url, body) =>
    client.request({ url, type, contentType: 'application/json', data: JSON.stringify(body) });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function errorText(e, fallback) {
    if (e instanceof Error) return e.message;
    if (e && e.status === 409) return 'O ticket foi alterado agora há pouco. Tente de novo.';
    if (e && e.status === 403) return 'Você não tem permissão para esta ação.';
    return fallback;
  }
  // textContent em tudo: nome, assunto e mensagens vêm de fora.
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
  // O aviso do Zendesk aceita HTML, e o texto vem de fora.
  const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  function resize() {
    client.invoke('resize', { width: '100%', height: Math.min(rootEl.scrollHeight + 4, 780) + 'px' });
  }
  function show(...nodes) {
    app.replaceChildren(...nodes);
    resize();
  }
  const openTicket = (id) => client.invoke('routeTo', 'ticket', id);

  // Botão com confirmação na própria tela e proteção contra clique duplo.
  function confirmAction(label, question, action, doneText, repeat) {
    const box = el('div', 'action');
    const start = () => box.replaceChildren(button(label, ask, 'btn'));
    const ask = () => {
      const yes = button('Confirmar', async () => {
        box.replaceChildren(el('p', 'muted', 'Processando…'));
        resize();
        try {
          const text = await action();
          box.replaceChildren(el('p', 'ok', text || doneText));
          if (repeat) setTimeout(() => { start(); resize(); }, 4000);
        } catch (e) {
          console.error(label, e);
          box.replaceChildren(el('p', 'error', errorText(e, 'Não foi possível concluir. Confira o ticket antes de repetir.')), button('Voltar', start));
        }
        resize();
      }, 'btn');
      box.replaceChildren(el('p', null, question), yes, button('Cancelar', () => { start(); resize(); }, 'link gap'));
      resize();
    };
    start();
    return box;
  }

  function card(t, r) {
    const c = el('li', 'card');
    const top = el('div', 'row');
    top.append(button('#' + t.id, () => openTicket(t.id), 'link strong'), el('span', 'status ' + t.status, logic.STATUS[t.status] || t.status));
    c.append(top, el('div', 'subject', t.subject));
    const date = new Date(t.createdAt).toLocaleDateString('pt-BR');
    c.append(el('div', 'meta', [date, t.group || 'Sem grupo', t.assignee || 'Sem responsável'].join(' · ')));
    if (t.otherRequester) {
      c.append(el('div', 'warn', 'Outro cadastro: ' + (t.requester || 'nome não disponível') + '. Confira se é o mesmo cliente.'));
    }
    if (t.isOrigin) {
      c.append(el('div', 'meta', 'Origem do disparo'));
      if (r.ambiguous) c.append(el('div', 'warn', AMBIGUOUS));
      if (!r.inProgress) return c;
      if (dispatch.IN_PROGRESS.includes(t.status)) {
        c.append(confirmAction('Juntar neste ticket',
          'O #' + t.id + (t.assignee ? ' (' + t.assignee + ')' : '') + ' será fechado e a conversa segue aqui. Não dá para desfazer.',
          async () => (await dispatch.merge(t.id, r.ticketId, [F.pai, F.filho], get, send, wait))
            ? 'Pronto: #' + t.id + ' juntado neste ticket.'
            : 'O Zendesk ainda está processando o merge. Confira em instantes.'));
      } else {
        c.append(el('div', 'meta', 'Já resolvido ou fechado: não dá para juntar.'));
      }
    }
    return c;
  }

  function renderOtherParty(r) {
    const carrier = r.kind === 'transportadora';
    const head = el('div', 'banner ' + (carrier ? 'sure' : 'maybe'));
    head.append(
      el('strong', null, carrier ? 'Resposta da transportadora' : 'Resposta a um disparo'),
      el('div', null, carrier
        ? r.entry.name + (r.entry.order ? ', pedido ' + r.entry.order : '')
        : 'O telefone não bate com os disparos do ticket de origem. Confira quem respondeu.')
    );
    if (r.ambiguous) head.append(el('div', 'warn', AMBIGUOUS));
    const nodes = [head, button('Abrir o ticket de origem #' + r.origin.id, () => openTicket(r.origin.id))];
    if (carrier) nodes.push(el('p', 'muted', 'Converse e anexe pelo ticket de origem. Não junte este ticket ao do cliente.'));
    nodes.push(button('Atualizar', load));
    show(...nodes);
    if (carrier) noteReturn(r.ticketId, r.origin.id, r.entry);
  }

  function render(r) {
    if (r.state === 'not_return') return show();
    if (r.state === 'other_party') return renderOtherParty(r);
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
    const sure = r.match !== 'telefone';
    const count = n + (n === 1 ? ' outro ticket' : ' outros tickets');
    const about = r.match === 'pedido' ? count + ' do pedido ' + order
      : r.match === 'origem' ? 'Resposta a um disparo ativo' : count + ' do mesmo telefone, sem confirmação pelo pedido';
    const head = el('div', 'banner ' + (sure ? 'sure' : 'maybe'));
    head.append(
      el('strong', null, sure ? 'Cliente voltou' : 'Possível relação'),
      el('div', null, about),
      el('div', null, r.active ? r.active + ' em andamento' : 'Nenhum em andamento')
    );
    const nodes = [head];
    if (r.match === 'pedido' && r.orderSource !== 'ticket') {
      nodes.push(el('p', 'muted', 'Pedido obtido do ticket ' + (r.orderSource === 'origem' ? 'de origem' : 'do disparo') + '; está vazio neste ticket.'));
    }
    // A origem do disparo vem primeiro: é nela que o agente age.
    const tickets = r.tickets.slice().sort((a, b) => b.isOrigin - a.isOrigin);
    const list = el('ul');
    tickets.slice(0, PAGE).forEach((t) => list.append(card(t, r)));
    nodes.push(list);
    if (n > PAGE) {
      const more = button('Ver mais ' + (n - PAGE), () => {
        tickets.slice(PAGE).forEach((t) => list.append(card(t, r)));
        more.remove();
        resize();
      });
      nodes.push(more);
    }
    if (r.truncated) nodes.push(el('p', 'muted', 'Há mais resultados do que o app consegue listar.'));
    nodes.push(refresh);
    show(...nodes);

    if (sure && !notified) {
      notified = true;
      client.invoke('notify', 'Cliente voltou: ' + about + ', ' + r.active + ' em andamento.', 'notice');
    }
  }

  async function note(r) {
    // Pedido digitado e não salvo pode estar incompleto: só grava depois de salvar.
    if (noting || Object.keys(overrides).length || !logic.shouldNote(r)) return;
    noting = true;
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
      const result = await logic.findRelated(ticketId, get, overrides, fieldId);
      if (current !== run) return;
      render(result);
      await note(result);
    } catch (e) {
      console.error('Falha na busca', e);
      if (current !== run) return;
      show(el('p', 'error', 'Não foi possível buscar. Isso não quer dizer que não existam outros tickets.'), button('Tentar de novo', load));
    }
  }

  // ---- Disparo 1:1 ----
  function labeled(text, input) {
    const l = el('label', 'field', text);
    l.append(input);
    return l;
  }
  function input(value, placeholder) {
    const i = el('input');
    i.value = value || '';
    i.placeholder = placeholder || '';
    return i;
  }

  async function openForm() {
    panel.replaceChildren(el('p', 'muted', 'Carregando…'));
    let ticket; let user;
    try {
      ticket = (await get('/api/v2/tickets/' + ticketId + '.json')).ticket;
      user = (await get('/api/v2/users/' + ticket.requester_id + '.json')).user;
    } catch (e) {
      panel.replaceChildren(el('p', 'error', errorText(e, 'Não foi possível abrir o disparo.')), button('Voltar', renderDispatch));
      return resize();
    }
    const orderOf = (id) => logic.normalizeOrder(((ticket.custom_fields || []).find((c) => c.id === id) || {}).value);
    const state = { kind: 'cliente' };
    const body = el('div');
    const kinds = el('div', 'kinds');
    [['cliente', 'Cliente'], ['transportadora', 'Transportadora']].forEach(([k, text]) => {
      const radio = el('input');
      radio.type = 'radio'; radio.name = 'kind'; radio.checked = k === state.kind;
      radio.addEventListener('change', () => { state.kind = k; fields(); });
      const l = el('label', null);
      l.append(radio, ' ' + text);
      kinds.append(l);
    });

    function fields() {
      const carrier = state.kind === 'transportadora';
      const select = el('select');
      Object.entries(dispatch.TEMPLATES).filter(([, t]) => t.kind === state.kind).forEach(([k, t]) => {
        const o = el('option', null, t.label);
        o.value = k;
        select.append(o);
      });
      const phone = input(carrier ? '' : dispatch.normalizePhone(user.phone), '(41) 99999-0000');
      phone.type = 'tel';
      const name = input('', 'Nome que aparece na mensagem');
      const order = input(orderOf(F.filho) || orderOf(F.pai));
      const msg = el('p', 'error');
      const preview = el('div', 'preview');
      const slot = el('div');
      const form = () => ({ template: select.value, phone: phone.value, name: carrier ? name.value : user.name, order: order.value });
      const refresh = () => {
        const f = form();
        preview.textContent = dispatch.TEMPLATES[f.template].text({ name: dispatch.cleanName(f.name) || '(nome)', order: logic.normalizeOrder(f.order) || '(pedido)' });
        msg.textContent = '';
        review();
        resize();
      };
      const review = () => slot.replaceChildren(button('Revisar disparo', () => {
        const v = dispatch.validate(form(), user.phone, logic.normalizeOrder);
        if (v.error) { msg.textContent = v.error; return resize(); }
        slot.replaceChildren(
          el('p', 'strong', 'Enviar agora para ' + (carrier ? v.data.name + ' ' : 'o cliente ') + v.data.phone + '?'),
          button('Disparar', () => fire(v.data), 'btn'),
          button('Cancelar', refresh, 'link gap'));
        resize();
      }, 'btn'));
      [select, phone, name, order].forEach((i) => i.addEventListener('input', refresh));
      const nodes = [labeled('Template', select), labeled('Telefone', phone)];
      if (carrier) nodes.push(labeled('Nome da transportadora', name), labeled('Pedido', order));
      if (ticket.status === 'solved') nodes.push(el('p', 'warn', 'Este ticket está resolvido e fecha em cerca de 1h. Se fechar antes da resposta, não será possível juntar.'));
      body.replaceChildren(...nodes, el('div', 'muted', 'Prévia'), preview, msg, slot);
      refresh();
    }
    panel.replaceChildren(el('h2', null, 'Disparar ativo'), kinds, body, button('Fechar', renderDispatch));
    fields();
  }

  async function fire(data) {
    const status = el('p', 'muted', 'Enviando…');
    panel.replaceChildren(status);
    resize();
    try {
      const { previous } = await dispatch.request(ticketId, data, fieldId, get, send, new Date());
      const sent = await dispatch.confirmSent(ticketId, data.template, previous, fieldId, get, send, wait);
      if (!sent) throw new Error('O disparo NÃO foi enviado: o gatilho de envio não rodou. Avise a administração do Zendesk.');
      await renderDispatch(el('p', 'ok', 'Disparo encaminhado para ' + data.phone + '. A resposta aparece aqui.'));
    } catch (e) {
      console.error('Falha no disparo', e);
      panel.replaceChildren(el('p', 'error', errorText(e, 'Não foi possível confirmar o disparo. Confira as notas do ticket antes de repetir.')), button('Voltar', () => renderDispatch()));
      resize();
    }
  }

  async function takeOver(returnId, box, stay) {
    try {
      const me = (await client.get('currentUser'))['currentUser'];
      const origin = (await get('/api/v2/tickets/' + ticketId + '.json')).ticket;
      const change = { assignee_id: me.id };
      if (origin.group_id) change.group_id = origin.group_id;
      await send('PUT', '/api/v2/tickets/' + returnId + '.json', { ticket: change });
      if (!stay) openTicket(returnId);
      box.replaceWith(el('span', 'ok', 'Assumido por você'));
    } catch (e) {
      console.error('Falha ao assumir', e);
      box.replaceWith(el('span', 'error', errorText(e, 'Não foi possível assumir.')));
    }
    resize();
  }

  // ---- Conversa com a transportadora ----
  const chats = new Map();
  const notedReturns = new Set();

  // Falha aqui não atrapalha a conversa: a próxima checagem tenta de novo.
  async function noteReturn(returnId, originId, contact) {
    if (notedReturns.has(returnId)) return;
    notedReturns.add(returnId);
    try {
      await chat.noteReturn(returnId, originId, contact, get, send);
    } catch (e) {
      console.warn('Nota de retorno não gravada', returnId, e);
      notedReturns.delete(returnId);
    }
  }

  function updateChats(contacts, returns) {
    contacts.forEach((c) => {
      let box = chats.get(c.key);
      if (!box) {
        box = createChat(c);
        chats.set(c.key, box);
        chatsEl.append(box.node);
      }
      box.contact = c;
      const mine = returns.filter((t) => t.phoneKey === c.key);
      box.setReturns(mine);
      mine.filter((t) => dispatch.IN_PROGRESS.includes(t.status)).forEach((t) => noteReturn(t.id, ticketId, c));
    });
  }

  function createChat(contact) {
    const node = el('div', 'chat');
    const head = el('div', 'row');
    const links = el('div', 'meta');
    const list = el('div', 'messages');
    const status = el('p', 'muted');
    const text = el('textarea');
    const sendBtn = button('Enviar', submit, 'btn');
    const pending = [];
    const box = { node, contact, setReturns };
    let returns = [];
    let messages = [];
    let known = null;
    let timer;
    text.rows = 2;
    text.placeholder = 'Mensagem para ' + contact.name;
    text.setAttribute('aria-label', text.placeholder);
    // Enter envia, Shift+Enter quebra a linha, como na conversa do Zendesk.
    text.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    });
    head.append(el('strong', null, '🚚 ' + contact.name), el('span', 'meta', contact.phone));
    const actions = el('div', 'row');
    actions.append(sendBtn, confirmAction('Anexar conversa', 'A conversa vai como nota interna para este ticket.', async () => {
      await refresh();
      const n = await chat.attach(ticketId, box.contact, messages, get, send);
      return n ? n + (n === 1 ? ' mensagem anexada.' : ' mensagens anexadas.') : 'Nada novo para anexar.';
    }, null, true));
    node.append(head, links, list, status, text, actions);
    paint();

    function setReturns(next) {
      const changed = next.map((t) => t.id + t.status + t.assignee_id).join() !== returns.map((t) => t.id + t.status + t.assignee_id).join();
      returns = next;
      if (changed) paintLinks();
      if (!timer) loop();
    }
    function paintLinks() {
      links.replaceChildren(...returns.slice(0, 1).flatMap((t) => {
        const out = [button('Ticket da conversa #' + t.id, () => openTicket(t.id))];
        if (dispatch.IN_PROGRESS.includes(t.status) && !t.assignee_id) {
          const b = button('Assumir', () => { b.disabled = true; takeOver(t.id, b, true); }, 'link gap');
          out.push(b);
        }
        return out;
      }));
    }
    function paint(error) {
      const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
      const bubble = (m, cls) => {
        const b = el('div', 'bubble ' + (m.mine ? 'mine' : 'theirs') + (cls || ''));
        b.append(el('div', null, m.text), el('div', 'time', cls ? (m.late ? 'Sem confirmação de envio' : 'Enviando…')
          : new Date(m.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + (m.sent ? ' · Enviada' : '')));
        return b;
      };
      list.replaceChildren(...messages.map((m) => bubble(m)), ...pending.map((m) => bubble(m, ' pending')));
      if (atEnd) list.scrollTop = list.scrollHeight;
      const open = chat.windowOpen(messages, Date.now());
      text.disabled = !open;
      sendBtn.disabled = !open || box.sending;
      status.className = error ? 'error' : 'muted';
      status.textContent = error || (open ? '' : messages.some((m) => !m.mine)
        ? 'Passaram 24h da última resposta. Faça um novo disparo para continuar.'
        : 'Aguardando a primeira resposta para liberar a conversa.');
      resize();
    }
    async function refresh() {
      if (returns.length) {
        const [log, sent] = await Promise.all([
          chat.readMessages(returns.map((t) => t.id), box.contact.since, get),
          chat.readSent(ticketId, box.contact, F.message, get)
        ]);
        messages = chat.mergeSent(log, sent);
      }
      const now = Date.now();
      // Tira da fila o que já apareceu na conversa.
      const used = new Set();
      for (let i = 0; i < pending.length; i++) {
        const hit = messages.find((m) => m.mine && !used.has(m.id) && m.text.trim() === pending[i].text && Date.parse(m.at) >= pending[i].sentAt - 60000);
        if (hit) { used.add(hit.id); pending.splice(i--, 1); } else if (now - pending[i].sentAt > 60000) pending[i].late = true;
      }
      const theirs = messages.filter((m) => !m.mine);
      const fresh = known ? theirs.filter((m) => !known.has(m.id)) : [];
      if (fresh.length) {
        client.invoke('notify', '🚚 ' + box.contact.name + ' respondeu (ticket #' + ticketId + '): ' + escapeHtml(fresh[fresh.length - 1].text.slice(0, 120)), 'notice', 10000);
      }
      known = new Set(theirs.map((m) => m.id));
      paint();
    }
    async function loop() {
      clearTimeout(timer);
      try { await refresh(); } catch (e) {
        console.error('Falha ao ler a conversa', e);
        paint('Não foi possível atualizar a conversa. Tentando de novo.');
      }
      const last = messages.length ? messages[messages.length - 1].at : box.contact.last;
      const idle = Date.now() - Date.parse(last) > 864e5;
      timer = setTimeout(loop, idle ? 600000 : document.hidden || !returns.length ? REPLY_POLL_MS : CHAT_POLL_MS);
    }
    async function submit() {
      const value = text.value.trim();
      if (!value || box.sending || text.disabled) return;
      box.sending = true;
      const item = { mine: true, text: value, sentAt: Date.now() };
      pending.push(item);
      text.value = '';
      paint();
      let error;
      try {
        await chat.sendText(ticketId, box.contact.phone, value, F.message, get, send, wait);
      } catch (e) {
        console.error('Falha ao enviar', e);
        pending.splice(pending.indexOf(item), 1);
        if (!text.value) text.value = value;
        error = errorText(e, 'Não foi possível confirmar o envio. Confira a conversa antes de repetir.');
      }
      box.sending = false;
      paint(error);
      if (!error) loop();
    }
    return box;
  }

  // Mostra o botão, o último disparo e as respostas recebidas.
  async function renderDispatch(message) {
    const nodes = message instanceof Node ? [message] : [];
    nodes.push(button('Disparar ativo', openForm, 'btn'));
    let again = false;
    let delay = REPLY_POLL_MS;
    try {
      const ticket = (await get('/api/v2/tickets/' + ticketId + '.json')).ticket;
      if (ticket.status === 'closed') return panel.replaceChildren();
      const last = dispatch.history(ticket, fieldId)[0];
      if (last) {
        nodes.push(el('p', 'muted', 'Último disparo: ' + new Date(last.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) +
          ' para ' + (last.kind === 'cliente' ? 'o cliente' : last.name) + ' ' + last.phone));
        const all = await dispatch.listReturns(ticket, fieldId, F.linked, get);
        const carriers = chat.contacts(ticket, fieldId);
        updateChats(carriers, all);
        const returns = all.filter((t) => !carriers.some((c) => c.key === t.phoneKey));
        const list = el('ul');
        returns.forEach((t) => {
          const row = el('li', 'card row');
          row.append(button('Resposta no #' + t.id, () => openTicket(t.id), 'link strong'));
          if (dispatch.IN_PROGRESS.includes(t.status)) {
            const b = button('Assumir', () => { b.disabled = true; takeOver(t.id, b); });
            row.append(b);
          } else row.append(el('span', 'status ' + t.status, logic.STATUS[t.status]));
          list.append(row);
        });
        if (returns.length) nodes.push(list);
        else if (last.kind === 'cliente') nodes.push(el('p', 'muted', 'Nenhuma resposta ainda.'));
        if (seenReturns && returns.some((t) => !seenReturns.has(t.id))) {
          client.invoke('notify', 'Responderam ao disparo ativo deste ticket: #' + returns[0].id, 'notice');
        }
        seenReturns = new Set(returns.map((t) => t.id));
        again = Date.now() - Date.parse(last.at) < 864e5;
        // Logo após o disparo, procura a resposta mais vezes.
        if (!all.some((t) => t.phoneKey === dispatch.phoneKey(last.phone)) && Date.now() - Date.parse(last.at) < 15 * 60000) delay = FAST_POLL_MS;
      }
    } catch (e) {
      console.error('Falha ao ver respostas', e);
      nodes.push(el('p', 'error', 'Não foi possível verificar as respostas.'));
      again = true;
    }
    panel.replaceChildren(...nodes);
    resize();
    clearTimeout(renderDispatch.timer);
    if (again) renderDispatch.timer = setTimeout(poll, delay);
  }
  function poll() {
    // Não mexe na tela com o formulário aberto nem consulta com a aba escondida.
    if (document.hidden || panel.querySelector('input, select')) renderDispatch.timer = setTimeout(poll, REPLY_POLL_MS);
    else renderDispatch();
  }

  let timer;
  client.on('ticket.submit.done', () => {
    clearTimeout(timer);
    overrides = {};
    load();
  });

  // Quando o agente preenche o pedido, refaz a busca sem esperar salvar.
  function watchOrder() {
    ['pai', 'filho'].forEach((k) => {
      client.on('ticket.custom_field_' + F[k] + '.changed', (value) => {
        overrides[k] = value;
        clearTimeout(timer);
        timer = setTimeout(load, 800);
      });
    });
  }

  (async () => {
    try {
      const context = await client.context();
      ticketId = context.ticketId;
      F = logic.useEnvironment(context.account.subdomain);
      fieldId = F.dispatch;
    } catch (e) {
      console.error('Falha ao iniciar', e);
      return show(el('p', 'error', errorText(e, 'Não foi possível iniciar o app. Recarregue a página.')));
    }
    if (!ticketId) return show(el('p', 'muted', 'Salve o ticket para usar o app.'));
    watchOrder();
    load();
    renderDispatch();
  })();
})();
