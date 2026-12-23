# Cliente voltou - Retorno de Disparo Ativo

App lateral do Zendesk. Quando o ticket tem a tag `whatsapp_ativo_cx` ou `whatsapp_ativo_tdv`,
mostra os outros tickets do mesmo pedido, com status, grupo e responsável.

**Versão 0.8.0.** Também dispara WhatsApp 1:1 a partir de qualquer ticket.

O que o app grava:
- **Cliente voltou:** uma vez por ticket, a tag `cliente_voltou` e uma nota interna. Não grava quando a relação é só
  pelo telefone, quando o ticket está resolvido ou fechado, ou com pedido digitado e não salvo.
- **Disparar ativo:** nota interna, campo de dados e tag que aciona o gatilho de envio. Se o gatilho não rodar, desfaz e avisa.
- **Juntar:** o ticket de origem entra no retorno do cliente. Comentários internos, com confirmação.
- **Conversa com a transportadora:** no ticket do cliente, lê e responde o WhatsApp do motorista, com alerta. **Anexar conversa** grava a nota interna. O ticket da transportadora recebe a tag `retorno_transportadora` e uma nota apontando a origem. O envio usa o campo `Disparo 1:1 - Mensagem` e o gatilho de `gatilhos/mensagem.json`.
- **Assumir:** atribui a resposta ao agente e ao grupo do ticket de origem.

## Disparo 1:1 no Zendesk
O mesmo pacote serve para produção e sandbox: o app reconhece o ambiente pelo subdomínio (`ENVIRONMENTS` em `logic.js`).
Campo `Disparo 1:1 - Dados` e gatilhos `[Disparo 1:1] Envio - ...` já criados, com os gatilhos **desativados em produção** e ativos no sandbox:

| | Produção | Sandbox |
|---|---|---|
| Campo | 60568051020699 | 60567989296027 |
| cliente_retomada | 60567988726683 | 60568019255195 |
| transp_duvida | 60568006110747 | 60568023662619 |
| transp_rastreio | 60568006213787 | 60568039856155 |
| Campo de mensagem | 60582161320219 | 60582148387739 |
| Gatilho de mensagem | 60582148216731 | 60582161578267 |

No sandbox, usar só os webhooks `[STG]`: os demais apontam para a produção. O `[STG] Create Custom Object Record Whats`
está inativo e precisa ser ativado para a resposta se ligar ao ticket de origem.
`gatilhos/` guarda o modelo de produção, com `CAMPO_ID` no lugar do ID do campo.

O telefone é livre por enquanto; a regra será definida com o time de negócio.

## Como busca
1. Pedido Pai e Pedido Filho do ticket (ignora valores como `.`, `0` e `99`).
2. Se vazios, usa o pedido do ticket de disparo (campo Linked Data, `child_of:<id>`).
3. Se nada for encontrado, busca pelo telefone nos últimos 90 dias e mostra "Possível relação".

Ficam fora da lista os tickets criados só para o disparo e as conversas paralelas.

## Instalar
Central de Administração > Aplicativos e integrações > Aplicativos de suporte > Carregar app privado,
com o arquivo `dist/retorno-disparo-0.8.0.zip`. Restrinja aos grupos do piloto.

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

- As respostas à transportadora são roteadas pelos gatilhos atuais para o grupo do fluxo de fornecedor.
- "Encaminhado" quer dizer que o gatilho rodou, não que o WhatsApp entregou.
- A resposta é ligada à origem por `child_of` ou, se faltar, pelo telefone do disparo mais recente (até 7 dias).
- Se já houver conversa aberta com o mesmo número, a resposta cai nela e não é reconhecida como retorno.

- Em tickets ainda com o robô ("Agente de IA") o Zendesk não mostra apps: a nota de retorno é gravada a partir do ticket de origem.

- Mensagens enviadas pela janela não entram na conversa do ticket da transportadora: o app as lê do histórico do ticket de origem. "Enviada" quer dizer que o gatilho rodou, não que foi entregue.

## Testar
`node --test test/*.test.js`

Tags e IDs dos campos ficam em `CONFIG`, em `app/assets/logic.js`.
