// Disparo 1:1 a partir de um ticket existente. Regras sem tela.
// O app não fala com o WhatsApp: grava dados + tag no ticket e um gatilho faz o envio.
(function (root) {
  const TEMPLATES = {
    cliente_retomada: {
      kind: 'cliente', label: 'Retomada de atendimento', needsOrder: false,
      text: () => 'Olá! Tudo bem? Aqui é da MadeiraMadeira.\n\nComeçamos a conversar, mas não conseguimos finalizar o nosso papo. Estou passando para informar que estou à disposição para retomar nossa conversa.\n\nPosso te ajudar com algo hoje?'
    },
    transp_duvida: {
      kind: 'transportadora', label: 'Dúvida sobre o pedido', needsOrder: true,
      text: (d) => 'Olá, ' + d.name + '. Aqui é a equipe de assistência da MadeiraMadeira.\n\nEstamos com o chamado do pedido ' + d.order + ' em andamento e precisamos sanar algumas dúvidas técnicas para dar continuidade à tratativa.\n\nVocê consegue nos ajudar respondendo por aqui?'
    },
    transp_rastreio: {
      kind: 'transportadora', label: 'Pedir dados e rastreio', needsOrder: true,
      text: (d) => 'Olá, ' + d.name + '. Aqui é a equipe de assistência da MadeiraMadeira.\n\nEstamos acompanhando a solicitação em aberto para o pedido ' + d.order + ' e precisamos do seu apoio para seguir com o atendimento.\n\nPor favor, nos envie os dados e o link de rastreio referentes a este envio. Se preferir, pode enviar os dados respondendo a esta mensagem.'
    }
  };
  const TAG = 'disparo_1a1_';
  const KEEP = 10;
  const REPLY_WINDOW = 7 * 864e5;
  const IN_PROGRESS = ['new', 'open', 'pending', 'hold'];

  // Brasil: aceita com ou sem 55. Devolve +55DDDNUMERO ou ''.
  function normalizePhone(value) {
    let d = String(value == null ? '' : value).replace(/\D/g, '').replace(/^0+/, '');
    if (d.length === 10 || d.length === 11) d = '55' + d;
    return /^55[1-9][1-9]\d{8,9}$/.test(d) ? '+' + d : '';
  }
  // O WhatsApp às vezes omite o nono dígito: compara DDD + 8 últimos.
  function phoneKey(value) {
    const p = normalizePhone(value);
    return p ? p.slice(3, 5) + p.slice(-8) : '';
  }
  const cleanName = (v) => String(v == null ? '' : v).replace(/["\\|;{}%<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

  const fieldValue = (ticket, id) => {
    const f = (ticket.custom_fields || []).find((c) => c.id === Number(id));
    return f && f.value ? String(f.value) : '';
  };
  // Campo: "telefone|nome|pedido|template|data;..." com o mais recente primeiro.
  const history = (ticket, id) => fieldValue(ticket, id).split(';').map((e) => {
    const [phone, name, order, template, at] = e.split('|');
    return TEMPLATES[template] ? { phone, name, order, template, at, kind: TEMPLATES[template].kind } : null;
  }).filter(Boolean);

  function validate(form, clientPhone, normalizeOrder) {
    const t = TEMPLATES[form.template];
    if (!t) return { error: 'Escolha o template.' };
    const data = { template: form.template, phone: normalizePhone(form.phone), name: cleanName(form.name), order: normalizeOrder(form.order) };
    if (!data.phone) return { error: 'Informe um telefone válido com DDD.' };
    if (t.kind === 'transportadora') {
      if (phoneKey(data.phone) === phoneKey(clientPhone)) return { error: 'Este é o telefone do cliente. Use a opção Cliente.' };
      if (!data.name) return { error: 'Informe o nome da transportadora.' };
      if (!data.order) return { error: 'Informe um número de pedido válido.' };
    }
    return { data: Object.assign(data, { preview: t.text(data) }) };
  }

  // safe_update: se alguém alterou o ticket nesse meio tempo, a API recusa em vez de sobrescrever tags.
  const safe = (ticket, change) => ({ ticket: Object.assign({ safe_update: true, updated_stamp: ticket.updated_at }, change) });
  const isRequestTag = (t) => Object.keys(TEMPLATES).some((k) => t === TAG + k);

  async function request(ticketId, data, fieldId, get, send, now) {
    const url = '/api/v2/tickets/' + ticketId + '.json';
    const ticket = (await get(url)).ticket;
    if (ticket.status === 'closed') throw new Error('Ticket fechado não permite disparo.');
    const t = TEMPLATES[data.template];
    const entry = [data.phone, data.name, data.order, data.template, now.toISOString()].join('|');
    const old = fieldValue(ticket, fieldId);
    const value = [entry].concat(old ? old.split(';') : []).slice(0, KEEP).join(';');
    await send('PUT', url, safe(ticket, {
      custom_fields: [{ id: Number(fieldId), value }],
      tags: ticket.tags.filter((x) => !isRequestTag(x)).concat(TAG + data.template),
      comment: {
        public: false,
        body: '📤 Disparo ativo solicitado para ' + (t.kind === 'cliente' ? 'o cliente' : data.name) + ' (' + data.phone + ') - ' + t.label + ':\n\n' + data.preview
      }
    }));
    return { previous: old };
  }

  // O gatilho remove a tag ao enviar. Se ela continuar no ticket, o pedido é desfeito
  // para não sair um disparo atrasado quando alguém editar o ticket depois.
  async function confirmSent(ticketId, template, previous, fieldId, get, send, wait) {
    const url = '/api/v2/tickets/' + ticketId + '.json';
    let ticket;
    for (let i = 0; i < 4; i++) {
      await wait(2500);
      ticket = (await get(url)).ticket;
      if (!ticket.tags.includes(TAG + template)) return true;
    }
    await send('PUT', url, safe(ticket, {
      custom_fields: [{ id: Number(fieldId), value: previous }],
      tags: ticket.tags.filter((x) => !isRequestTag(x)),
      comment: { public: false, body: '⚠️ O disparo ativo acima NÃO foi enviado: o gatilho de envio não rodou.' }
    }));
    return false;
  }

  // Quem respondeu? Compara o telefone do retorno com os disparos feitos na origem.
  function matchReturn(parent, phone, fieldId) {
    const list = history(parent, fieldId);
    if (!list.length) return null;
    const key = phoneKey(phone);
    const entry = key && list.find((e) => phoneKey(e.phone) === key);
    return { kind: entry ? entry.kind : 'desconhecido', entry: entry || null };
  }

  // Mesmo número com e sem o nono dígito.
  function phoneVariants(value) {
    const p = normalizePhone(value);
    if (!p) return [];
    const ddd = p.slice(0, 5); const rest = p.slice(5);
    if (rest.length === 8) return [p, ddd + '9' + rest];
    return rest[0] === '9' ? [p, ddd + rest.slice(1)] : [p];
  }
  const search = async (query, get) => (await get('/api/v2/search.json?per_page=100&sort_by=created_at&sort_order=desc&query=' +
    encodeURIComponent(query))).results;

  // Disparo mais recente para este telefone antes de a resposta chegar.
  // Usado quando o fluxo do WhatsApp não marca o ticket de origem.
  async function findOrigin(reply, phone, fieldId, get) {
    const key = phoneKey(phone);
    if (!key) return null;
    const found = await Promise.all(phoneVariants(phone).map((p) =>
      search('type:ticket custom_field_' + fieldId + ':"' + p + '"', get)));
    const created = Date.parse(reply.created_at);
    const hits = new Map();
    found.flat().filter((t) => t.id !== reply.id).forEach((t) => {
      const at = Math.max(...history(t, fieldId).filter((e) => phoneKey(e.phone) === key)
        .map((e) => Date.parse(e.at)).filter((x) => x <= created && created - x <= REPLY_WINDOW));
      if (at > 0) hits.set(t.id, { ticket: t, at });
    });
    const list = [...hits.values()].sort((a, b) => b.at - a.at);
    return list.length ? { ticket: list[0].ticket, ambiguous: list.length > 1 } : null;
  }

  async function listReturns(ticket, fieldId, linkedFieldId, get) {
    const mine = 'child_of:' + ticket.id;
    const linked = (await search('type:ticket custom_field_' + linkedFieldId + ':"' + mine + '"', get))
      .filter((t) => fieldValue(t, linkedFieldId).trim() === mine);
    const out = new Map(linked.map((t) => [t.id, t]));
    const phones = new Map(history(ticket, fieldId).map((e) => [phoneKey(e.phone), e]));
    for (const [key, entry] of phones) {
      const users = (await Promise.all(phoneVariants(entry.phone).map((p) => search('type:user phone:"' + p + '"', get))))
        .flat().filter((u) => phoneKey(u.phone) === key);
      const ids = [...new Set(users.map((u) => u.id))].slice(0, 5);
      const oldest = history(ticket, fieldId).filter((e) => phoneKey(e.phone) === key).pop().at;
      for (const id of ids) {
        const tickets = await search('type:ticket via:whatsapp requester:' + id + ' created>' + oldest.slice(0, 19) + 'Z', get);
        for (const t of tickets) {
          if (out.has(t.id) || t.id === ticket.id || /^child_of:\d+$/.test(fieldValue(t, linkedFieldId).trim())) continue;
          const origin = await findOrigin(t, entry.phone, fieldId, get);
          if (origin && origin.ticket.id === ticket.id) out.set(t.id, t);
        }
      }
    }
    return [...out.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  // Origem entra no retorno, que é onde está a conversa ativa. Comentários sempre internos.
  async function merge(originId, returnId, orderFields, get, send, wait) {
    const origin = (await get('/api/v2/tickets/' + originId + '.json')).ticket;
    if (!IN_PROGRESS.includes(origin.status)) throw new Error('O ticket #' + originId + ' já foi resolvido ou fechado e não pode ser juntado.');
    const target = (await get('/api/v2/tickets/' + returnId + '.json')).ticket;
    if (!IN_PROGRESS.includes(target.status)) throw new Error('Este ticket já foi resolvido ou fechado.');
    const copy = orderFields.filter((id) => fieldValue(origin, id) && !fieldValue(target, id))
      .map((id) => ({ id, value: fieldValue(origin, id) }));
    if (copy.length) await send('PUT', '/api/v2/tickets/' + returnId + '.json', { ticket: { custom_fields: copy } });
    let job = (await send('POST', '/api/v2/tickets/' + returnId + '/merge.json', {
      ids: [originId],
      target_comment: 'Ticket #' + originId + ' juntado aqui. O histórico completo está nele.',
      source_comment: 'Juntado ao ticket #' + returnId + ', onde a conversa com o cliente continua.',
      target_comment_is_public: false,
      source_comment_is_public: false
    })).job_status;
    for (let i = 0; i < 10 && !['completed', 'failed', 'killed'].includes(job.status); i++) {
      await wait(1500);
      job = (await get('/api/v2/job_statuses/' + job.id + '.json')).job_status;
    }
    const results = [].concat(job.results || []);
    if (['failed', 'killed'].includes(job.status) || results.some((r) => r.success === false || r.error)) {
      throw new Error('O Zendesk recusou o merge' + (job.message ? ': ' + job.message : '.'));
    }
    return job.status === 'completed';
  }

  const marker = (returnId) => new RegExp('Ref\\.: #' + returnId + ' até a mensagem (\\d+)');
  // messages: [{author, text}] da conversa inteira. Copia só o que ainda não foi copiado.
  async function copyReplies(originId, returnId, messages, get, send) {
    const origin = (await get('/api/v2/tickets/' + originId + '.json')).ticket;
    if (origin.status === 'closed') throw new Error('O ticket #' + originId + ' já está fechado e não aceita notas.');
    const data = await get('/api/v2/tickets/' + originId + '/comments.json?sort_order=desc&per_page=100');
    const done = data.comments.filter((c) => c.public === false)
      .map((c) => marker(returnId).exec(c.body || '')).filter(Boolean)
      .reduce((max, m) => Math.max(max, Number(m[1])), 0);
    const fresh = messages.slice(done).filter((m) => m.text);
    if (!fresh.length) return 0;
    await send('PUT', '/api/v2/tickets/' + originId + '.json', { ticket: { comment: {
      public: false,
      body: '🚚 Conversa com a transportadora (#' + returnId + '):\n\n' +
        fresh.map((m) => m.author + ': ' + m.text).join('\n') +
        '\n\nRef.: #' + returnId + ' até a mensagem ' + messages.length
    } } });
    return fresh.length;
  }

  const api = { TEMPLATES, TAG, IN_PROGRESS, normalizePhone, phoneKey, cleanName, history, validate, request, confirmSent, matchReturn, phoneVariants, findOrigin, listReturns, merge, copyReplies };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DispatchLogic = api;
})(this);
