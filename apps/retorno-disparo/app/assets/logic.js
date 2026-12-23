// Regras de busca, sem tela. `get(url)` recebe um caminho da API e devolve o JSON.
// findRelated só lê; registerNote grava a tag e a nota interna.
(function (root) {
  const Dispatch = typeof module !== 'undefined' && module.exports ? require('./dispatch.js') : root.DispatchLogic;
  // IDs dos campos por ambiente (subdomínio do Zendesk).
  const ENVIRONMENTS = {
    madeiramadeiracxhelp: { pai: 33462945946907, filho: 33669974881435, linked: 36678792110747, dispatch: 60568051020699, message: 60582161320219 },
    madeiramadeiracxhelp1751630935: { pai: 38638618716699, filho: 38638591006363, linked: 38638620483355, dispatch: 60567989296027, message: 60582148387739 }
  };
  const CONFIG = {
    // Tags que identificam o retorno de um disparo ativo.
    returnTags: ['whatsapp_ativo_cx', 'whatsapp_ativo_tdv'],
    fields: ENVIRONMENTS.madeiramadeiracxhelp,
    // Tickets criados só para fazer o disparo (nunca são a conversa com o cliente).
    dispatchTag: /^(disparo_ativo|ticket_enviado_disparo|criado_via_app_disparo)/,
    noteTag: 'cliente_voltou',
    noteMax: 5,
    phoneDays: 90,
    maxPhoneUsers: 5
  };
  const STATUS = { new: 'Novo', open: 'Aberto', pending: 'Pendente', hold: 'Em espera', solved: 'Resolvido', closed: 'Fechado' };
  const RANK = { new: 0, open: 0, pending: 0, hold: 0, solved: 1, closed: 2 };

  function useEnvironment(subdomain) {
    if (!ENVIRONMENTS[subdomain]) throw new Error('App não configurado para este Zendesk (' + subdomain + ').');
    CONFIG.fields = ENVIRONMENTS[subdomain];
    return CONFIG.fields;
  }

  const field = (ticket, id) => {
    const f = (ticket.custom_fields || []).find((c) => c.id === id);
    return f && f.value != null ? String(f.value) : '';
  };

  // Descarta preenchimentos como ".", "0" e "99".
  function normalizeOrder(value) {
    const v = String(value == null ? '' : value).replace(/[\s#]/g, '').toUpperCase();
    return /^[A-Z]{0,3}\d{6,}$/.test(v) ? v : '';
  }

  const ordersOf = (ticket) => ({
    pai: normalizeOrder(field(ticket, CONFIG.fields.pai)),
    filho: normalizeOrder(field(ticket, CONFIG.fields.filho))
  });

  function parentId(ticket) {
    const m = /^child_of:(\d+)$/.exec(field(ticket, CONFIG.fields.linked).trim());
    return m ? Number(m[1]) : null;
  }

  const isReturn = (ticket) => (ticket.tags || []).some((t) => CONFIG.returnTags.includes(t));

  function isAuxiliary(ticket) {
    const channel = ticket.via && ticket.via.channel;
    if (channel === 'side_conversation') return true;
    // Um retorno anterior por WhatsApp é conversa real, mesmo com tag de disparo.
    if (channel === 'whatsapp' || channel === 'native_messaging') return false;
    return (ticket.tags || []).some((t) => CONFIG.dispatchTag.test(t));
  }

  const searchUrl = (query) =>
    '/api/v2/search.json?per_page=100&sort_by=created_at&sort_order=desc' +
    '&include=' + encodeURIComponent('tickets(users,groups)') +
    '&query=' + encodeURIComponent(query);

  async function findRelated(ticketId, get, overrides, dispatchFieldId) {
    const ticket = (await get('/api/v2/tickets/' + ticketId + '.json')).ticket;
    const whatsapp = ticket.via && ticket.via.channel === 'whatsapp';
    if (!isReturn(ticket) && !(whatsapp && dispatchFieldId)) return { state: 'not_return' };

    const names = { users: {}, groups: {} };
    const collect = (data) => {
      (data.users || []).forEach((u) => { names.users[u.id] = u.name; });
      (data.groups || []).forEach((g) => { names.groups[g.id] = g.name; });
    };

    // Valores ainda não salvos na tela valem mais que os da API.
    const orders = ordersOf(ticket);
    Object.keys(overrides || {}).forEach((k) => { orders[k] = normalizeOrder(overrides[k]); });
    let orderSource = 'ticket';
    let parent = parentId(ticket);
    let ambiguous = false;
    let requester = null;
    const getRequester = async () => requester ||
      (requester = (await get('/api/v2/users/' + ticket.requester_id + '.json')).user);
    let origin = null;
    if (!parent && whatsapp && dispatchFieldId) {
      const byPhone = await Dispatch.findOrigin(ticket, (await getRequester()).phone, dispatchFieldId, get);
      if (byPhone) { parent = byPhone.ticket.id; ambiguous = byPhone.ambiguous; }
    }
    if (!isReturn(ticket) && !parent) return { state: 'not_return' };
    if (parent && (dispatchFieldId || (!orders.pai && !orders.filho))) {
      const data = await get('/api/v2/tickets/show_many.json?ids=' + parent + '&include=users,groups');
      collect(data);
      const p = data.tickets && data.tickets[0];
      if (p && dispatchFieldId && Dispatch.history(p, dispatchFieldId).length) {
        // Disparo 1:1: o "pai" é o atendimento original, não um ticket auxiliar.
        origin = Object.assign({ ticket: p }, Dispatch.matchReturn(p, (await getRequester()).phone, dispatchFieldId));
        if (origin.kind !== 'cliente') {
          return { state: 'other_party', kind: origin.kind, ambiguous, ticketId: ticket.id, entry: origin.entry,
            origin: { id: p.id, status: p.status, groupId: p.group_id } };
        }
      }
      if (!isReturn(ticket) && !origin) return { state: 'not_return' };
      if (p && !orders.pai && !orders.filho) {
        Object.assign(orders, ordersOf(p));
        orderSource = origin ? 'origem' : 'disparo';
      }
    }

    const found = new Map();
    const add = (t) => {
      if (t.id !== ticket.id && t.id !== parent && !isAuxiliary(t)) found.set(t.id, t);
    };
    let truncated = false;

    await Promise.all(['pai', 'filho'].filter((k) => orders[k]).map(async (k) => {
      const id = CONFIG.fields[k];
      const data = await get(searchUrl('type:ticket custom_field_' + id + ':"' + orders[k] + '"'));
      collect(data);
      truncated = truncated || data.count > data.results.length;
      data.results.filter((t) => normalizeOrder(field(t, id)) === orders[k]).forEach(add);
    }));

    let match = 'pedido';
    if (origin) {
      if (!found.size) match = 'origem';
      found.set(origin.ticket.id, origin.ticket);
    }
    if (!found.size) {
      match = 'telefone';
      const user = await getRequester();
      const userIds = new Set([ticket.requester_id]);
      const digits = String(user.phone || '').replace(/\D/g, '');
      if (digits.length >= 10) {
        const data = await get('/api/v2/search.json?query=' +
          encodeURIComponent('type:user phone:"+' + digits + '"'));
        data.results
          .filter((u) => String(u.phone || '').replace(/\D/g, '') === digits)
          .slice(0, CONFIG.maxPhoneUsers).forEach((u) => userIds.add(u.id));
      }
      const since = Date.parse(ticket.created_at) - CONFIG.phoneDays * 864e5;
      await Promise.all([...userIds].map(async (id) => {
        const data = await get('/api/v2/users/' + id +
          '/tickets/requested.json?per_page=100&sort_by=created_at&sort_order=desc&include=users,groups');
        collect(data);
        data.tickets.filter((t) => Date.parse(t.created_at) >= since).forEach(add);
      }));
    }

    const tickets = [...found.values()]
      .sort((a, b) => RANK[a.status] - RANK[b.status] || Date.parse(b.created_at) - Date.parse(a.created_at))
      .map((t) => ({
        id: t.id,
        isOrigin: !!origin && t.id === origin.ticket.id,
        subject: t.subject || '(sem assunto)',
        status: t.status,
        createdAt: t.created_at,
        channel: t.via && t.via.channel,
        group: names.groups[t.group_id] || '',
        assignee: names.users[t.assignee_id] || '',
        requester: names.users[t.requester_id] || '',
        otherRequester: t.requester_id !== ticket.requester_id
      }));

    return {
      state: tickets.length ? 'found' : 'none',
      ticketId: ticket.id,
      noted: (ticket.tags || []).includes(CONFIG.noteTag),
      inProgress: RANK[ticket.status] === 0,
      match, ambiguous, orders, orderSource, truncated, tickets,
      active: tickets.filter((t) => RANK[t.status] === 0).length
    };
  }

  // Só com pedido confirmado, em ticket em andamento e ainda sem nota.
  const shouldNote = (r) => r.state === 'found' && r.match !== 'telefone' && r.inProgress && !r.noted;

  function noteText(r) {
    const n = r.tickets.length;
    const lines = r.tickets.slice(0, CONFIG.noteMax).map((t) =>
      '#' + t.id + ' - ' + (STATUS[t.status] || t.status) + (t.isOrigin ? ' - origem do disparo' : '') + ' - ' + (t.group || 'Sem grupo') +
      ' - ' + (t.assignee || 'Sem responsável') + (t.otherRequester ? ' (outro cadastro, confira se é o mesmo cliente)' : ''));
    if (n > CONFIG.noteMax) lines.push('e mais ' + (n - CONFIG.noteMax) + ' no app');
    const about = r.match === 'pedido' ? 'Pedido ' + (r.orders.pai || r.orders.filho) + ' tem ' : 'Resposta a disparo ativo, com ';
    return '🔁 Cliente voltou. ' + about + n +
      (n === 1 ? ' outro ticket' : ' outros tickets') + ', ' + r.active + ' em andamento:\n' + lines.join('\n');
  }

  // `send(method, url, body)`. A tag vem antes para que outra abertura não repita a nota;
  // se a nota falhar, a tag sai e a próxima abertura tenta de novo.
  async function registerNote(r, send) {
    const base = '/api/v2/tickets/' + r.ticketId;
    const tags = { tags: [CONFIG.noteTag] };
    await send('PUT', base + '/tags.json', tags);
    try {
      await send('PUT', base + '.json', { ticket: { comment: { body: noteText(r), public: false } } });
    } catch (e) {
      await send('DELETE', base + '/tags.json', tags).catch(() => {});
      throw e;
    }
  }

  const api = { ENVIRONMENTS, useEnvironment, STATUS, shouldNote, noteText, registerNote, CONFIG, normalizeOrder, parentId, isAuxiliary, isReturn, findRelated };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RetornoLogic = api;
})(this);
