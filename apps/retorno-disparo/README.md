# Cliente voltou - Retorno de Disparo Ativo

App lateral do Zendesk. Quando o ticket tem a tag `whatsapp_ativo_cx` ou `whatsapp_ativo_tdv`,
mostra os outros tickets do mesmo pedido, com status, grupo e responsável.

**Versão 0.2.0.** Ao encontrar outro ticket do mesmo pedido, grava uma vez por ticket a tag
`cliente_voltou` e uma nota interna, em nome de quem abriu o ticket. Não junta tickets, não muda
status e não envia nada ao cliente. Não grava quando a relação é só pelo telefone, quando o ticket
está resolvido ou fechado, ou enquanto o pedido digitado não foi salvo.

## Como busca
1. Pedido Pai e Pedido Filho do ticket (ignora valores como `.`, `0` e `99`).
2. Se vazios, usa o pedido do ticket de disparo (campo Linked Data, `child_of:<id>`).
3. Se nada for encontrado, busca pelo telefone nos últimos 90 dias e mostra "Possível relação".

Ficam fora da lista os tickets criados só para o disparo e as conversas paralelas.

## Instalar
Central de Administração > Aplicativos e integrações > Aplicativos de suporte > Carregar app privado,
com o arquivo `dist/retorno-disparo-0.2.0.zip`. Restrinja aos grupos do piloto.

## Gatilho de lembrete
Cobre quem está com o painel de apps fechado. Criar em Objetos e regras > Gatilhos de ticket.

- Nome: `[Retorno Disparo Ativo] Lembrete - conferir app Cliente voltou`
- Atender a TODAS as condições:
  - Tags | Contém pelo menos um dos seguintes | `whatsapp_ativo_cx`
  - Tags | Não contém nenhum dos seguintes | `lembrete_cliente_voltou`
  - Status | Menor que | Resolvido
  - No piloto: Grupo | É | (grupo do piloto)
- Ações:
  - Adicionar tags | `lembrete_cliente_voltou`
  - Notificar webhook ativo | `[Ticket] Update`, com o corpo:

```json
{
  "ticket": {
    "comment": {
      "body": "🔁 Retorno de disparo ativo. Confira no app Cliente voltou se há outro ticket deste pedido.",
      "public": false
    }
  }
}
```

## Limites
- O aviso só aparece com o painel de apps do ticket carregado.
- O agente só vê os tickets que a permissão dele alcança.
- Tickets recém-criados podem levar alguns minutos para aparecer na busca do Zendesk.

## Testar
`node --test test/*.test.js`

Tags e IDs dos campos ficam em `CONFIG`, em `app/assets/logic.js`.
