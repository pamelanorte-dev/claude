// Conversa com a transportadora dentro do ticket do cliente. Regras sem tela.
(function (root) {
  const Dispatch = typeof module !== 'undefined' && module.exports ? require('./dispatch.js') : root.DispatchLogic;
  const TAG = Dispatch.TAG + 'msg';
  const RETURN_TAG = 'retorno_transportadora';
  const DAY = 864e5;
  const MAX_TEXT = 1000;

  // Um contato por telefone de transportadora, com a data do primeiro disparo feito por este ticket.
  function contacts(ticket, fieldId) {
    const map = new Map();
    Dispatch.history(ticket, fieldId).filter((e) => e.kind === 'transportadora').forEach((e) => {
      const key = Dispatch.phoneKey(e.phone);
      const c = map.get(key);
      if (c) c.since = e.at;
      else map.set(key, { key, phone: e.phone, name: e.name, order: e.order, since: e.at, last: e.at });
    });
    return [...map.values()];
  }

  async function readMessages(returnIds, since, get) {
    const start = Date.parse(since);
    const seen = new Map();
    for (const id of returnIds) {
      let url = '/api/v2/tickets/' + id + '/conversation_log.json?page%5Bsize%5D=100';
      for (let page = 0; url && page < 10; page++) {
        const data = await get(url);
        (data.events || []).forEach((e) => {
          // Só mensagens do WhatsApp, e só depois do disparo: o número pode ter falado de outro pedido antes.
          if (e.type !== 'Messaging::ConversationMessage' || Date.parse(e.created_at) < start) return;
          const files = (e.attachments || []).map((a) => a.filename || a.file_name || 'arquivo');
          const c = e.content || {};
          if (c.media_url || c.mediaUrl) files.push(c.alt_text || c.altText || c.type || 'arquivo');
          const text = [c.text || ''].concat(files.map((f) => '[anexo: ' + f + ']')).filter(Boolean).join(' ');
          if (!text) return;
          seen.set(e.id, { id: e.id, at: e.created_at, mine: !e.author || e.author.type !== 'end-user', author: (e.author && e.author.display_name) || '', text });
        });
        const next = data.meta && data.meta.has_more && data.links && data.links.next;
        url = next ? next.replace(/^https?:\/\/[^/]+/, '') : null;
      }
    }
    return [...seen.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  // O envio não aparece na conversa do Zendesk. O que saiu fica no histórico do ticket de origem:
  // cada mensagem é uma mudança do campo, e só vale se o gatilho rodou (tirou a tag na mesma atualização).
  async function readSent(ticketId, contact, messageFieldId, get) {
    const out = [];
    let url = '/api/v2/tickets/' + ticketId + '/audits.json?page%5Bsize%5D=100';
    for (let page = 0; url && page < 10; page++) {
      const data = await get(url);
      (data.audits || []).forEach((a) => {
        const changes = (a.events || []).filter((e) => e.type === 'Change' || e.type === 'Create');
        const field = changes.find((e) => String(e.field_name) === String(messageFieldId) && e.value);
        const tags = changes.filter((e) => e.field_name === 'tags').pop();
        if (!field || !tags || [].concat(tags.value).join(' ').includes(TAG)) return;
        if (Date.parse(a.created_at) < Date.parse(contact.since)) return;
        const [phone, raw] = String(field.value).split('|');
        if (Dispatch.phoneKey(phone) !== contact.key || !raw) return;
        let text = raw;
        try { text = JSON.parse('"' + raw + '"'); } catch (e) { /* mantém como está */ }
        out.push({ id: 'envio-' + a.id, at: a.created_at, mine: true, sent: true, author: '', text });
      });
      const next = data.meta && data.meta.has_more && data.links && data.links.next;
      url = next ? next.replace(/^https?:\/\/[^/]+/, '') : null;
    }
    return out;
  }

  // Junta as duas fontes sem repetir, caso o envio também apareça na conversa.
  function mergeSent(messages, sent) {
    const extra = sent.filter((s) => !messages.some((m) => m.mine && m.text.trim() === s.text.trim() &&
      Math.abs(Date.parse(m.at) - Date.parse(s.at)) < 60000));
    return messages.concat(extra).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  // O WhatsApp só aceita texto livre até 24h depois da última mensagem recebida.
  function windowOpen(messages, now) {
    const last = messages.filter((m) => !m.mine).pop();
    return !!last && now - Date.parse(last.at) < DAY;
  }

  // O gatilho cola este texto dentro de um JSON: tudo que não é simples vira \uXXXX.
  const escapeText = (text) => String(text).replace(/\r\n?/g, '\n').replace(/[^A-Za-z0-9 .,!?()À-ÖØ-öø-ÿ-]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

  async function sendText(ticketId, phone, text, messageFieldId, get, send, wait) {
    if (!messageFieldId) throw new Error('O envio de mensagens ainda não foi configurado neste Zendesk.');
    const value = String(text || '').trim();
    if (!value) throw new Error('Escreva a mensagem.');
    if (value.length > MAX_TEXT) throw new Error('A mensagem passou de ' + MAX_TEXT + ' caracteres.');
    const url = '/api/v2/tickets/' + ticketId + '.json';
    const update = async (change) => {
      for (let i = 0; ; i++) {
        const ticket = (await get(url)).ticket;
        const body = change(ticket);
        if (!body) return;
        try {
          return await send('PUT', url, { ticket: Object.assign({ safe_update: true, updated_stamp: ticket.updated_at }, body) });
        } catch (e) {
          // O cliente pode ter escrito no mesmo instante: relê e tenta de novo.
          if (!e || e.status !== 409 || i >= 2) throw e;
        }
      }
    };
    await update((ticket) => {
      if (ticket.status === 'closed') throw new Error('Este ticket está fechado.');
      if (ticket.tags.includes(TAG)) throw new Error('Há outra mensagem sendo enviada. Espere alguns segundos.');
      return { custom_fields: [{ id: Number(messageFieldId), value: phone + '|' + escapeText(value) + '|' + new Date().toISOString() }], tags: ticket.tags.concat(TAG) };
    });
    for (let i = 0; i < 5; i++) {
      await wait(1500);
      if (!(await get(url)).ticket.tags.includes(TAG)) return;
    }
    await update((ticket) => ticket.tags.includes(TAG) && {
      custom_fields: [{ id: Number(messageFieldId), value: '' }], tags: ticket.tags.filter((t) => t !== TAG)
    });
    throw new Error('A mensagem NÃO foi enviada: o gatilho de envio não rodou. Avise a administração do Zendesk.');
  }

  // Avisa, no ticket da transportadora, de qual ticket de cliente saiu o disparo.
  // Nota e tag vão juntas: ou entram as duas, ou nenhuma, e a próxima checagem tenta de novo.
  async function noteReturn(returnId, originId, contact, get, send) {
    const url = '/api/v2/tickets/' + returnId + '.json';
    const ticket = (await get(url)).ticket;
    if (ticket.tags.includes(RETURN_TAG) || !Dispatch.IN_PROGRESS.includes(ticket.status)) return false;
    await send('PUT', url, { ticket: {
      safe_update: true, updated_stamp: ticket.updated_at,
      tags: ticket.tags.concat(RETURN_TAG),
      comment: { public: false, body: '🚚 Retorno de disparo ativo. ' + contact.name + ' está respondendo ao disparo feito no ticket #' + originId +
        (contact.order ? ', pedido ' + contact.order : '') + '.\nAcompanhe e responda pelo ticket #' + originId + '. Não junte este ticket ao do cliente.' }
    } });
    return true;
  }

  // Anexa como nota interna só o que ainda não foi anexado.
  async function attach(ticketId, contact, messages, get, send) {
    const ticket = (await get('/api/v2/tickets/' + ticketId + '.json')).ticket;
    if (ticket.status === 'closed') throw new Error('O ticket #' + ticketId + ' está fechado e não aceita notas.');
    const ref = 'Ref.: conversa ' + contact.key + ' até ';
    const data = await get('/api/v2/tickets/' + ticketId + '/comments.json?sort_order=desc&per_page=100');
    const done = data.comments.filter((c) => c.public === false && (c.body || '').includes(ref))
      .map((c) => Date.parse(c.body.split(ref)[1].trim().split(/\s/)[0]) || 0).reduce((a, b) => Math.max(a, b), 0);
    const fresh = messages.filter((m) => Date.parse(m.at) > done);
    if (!fresh.length) return 0;
    const time = (at) => new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    await send('PUT', '/api/v2/tickets/' + ticketId + '.json', { ticket: { comment: {
      public: false,
      body: '🚚 Conversa com ' + contact.name + ' (' + contact.phone + ')' + (contact.order ? ', pedido ' + contact.order : '') + ':\n\n' +
        fresh.map((m) => '[' + time(m.at) + '] ' + (m.mine ? 'MadeiraMadeira' : contact.name) + ': ' + m.text).join('\n') +
        '\n\n' + ref + fresh[fresh.length - 1].at
    } } });
    return fresh.length;
  }

  const api = { TAG, contacts, readMessages, readSent, mergeSent, windowOpen, escapeText, sendText, noteReturn, RETURN_TAG, attach };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ChatLogic = api;
})(this);
