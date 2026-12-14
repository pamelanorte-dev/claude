# Alteração formulário – Acompanhar entrega (CXT-4627)

Task: https://madeiramadeira.atlassian.net/browse/CXT-4627

Implementação das Regras 1, 2 e 3 no formulário **Entrega** (`33401961931675`).
Todos os IDs abaixo foram conferidos na instância `madeiramadeiracxhelp` em 14/12/2026.

## IDs usados

| Item | ID / valor |
|---|---|
| Formulário Entrega | `33401961931675` |
| Motivo - Entrega | `33402016095131` = `ticket_field_categoria_entrega_informacoes_sobre_o_andamento_da_entrega_ocultar` (Acompanhar entrega) |
| Submotivo - Acompanhar Entrega | `33869921002779` = `ticket_field_informacao_sobre_andamento_entrega_meu_link_de_rastreio_está_desatualizado` |
| Ação de resolução CX | `34678250801435` |
| Solução Logística | `33462090627099` |
| Nome do produto | `47175377562139` |
| Link de Rastreamento | `36671382779931` |
| Novo prazo de entrega (data) | `33462082762011` |
| Status Em espera / Resolvido | `30345781242779` / `30345808950683` |
| Tag do ticket filho | `conversa_paralela_ticket_filho` (trigger `33955511693851`, via 69) |
| Comentário interno que já existe | trigger `48163849178267` (posição 28) |

## Regra 1 – Ocultar campos

Feita no app **Condicionais Avançadas** (`condicionais_avancadas_regras.json`, regra `r_ae_ocultar`):
oculta *Ação de resolução CX* e *Solução Logística* quando Motivo = Acompanhar entrega, com `clearOnHide`.

**Atenção – obrigatoriedade nativa:** hoje *Ação de resolução CX* é filho nativo do campo **Tipo**
(incidente/problema) e é **obrigatório em Em espera**. Esconder pelo app não tira essa
obrigatoriedade nativa, então o operador ficaria travado ao enviar Em espera. É preciso:

1. No formulário Entrega › Condições de agente, tirar o "obrigatório em Em espera" de
   *Ação de resolução CX* nas condições Tipo = Incidente e Tipo = Problema.
2. Recriar essa obrigatoriedade no Condicionais Avançadas (`type: required`, `statuses: ["hold"]`)
   para os demais motivos (Alterar endereço / Problemas durante a entrega).

O `clearOnHide` também evita que um valor "Transferir para Logística" já preenchido dispare
a trigger `37972402571675` (escala para N2 Transportadora).

## Regra 2 – Resolução automática da conversa paralela

Três triggers, **nesta ordem**, logo depois da `48163849178267` (posição 28):

| Ordem | Arquivo | O que faz |
|---|---|---|
| 29 | `trigger_regra2a_replicar_comentario.json` | Replica no ticket principal o comentário interno do filho (só quando o filho recebeu o comentário, tag `comentario_interno_link_rastreio`) |
| 30 | `trigger_regra3_email_rastreio_desatualizado.json` | Regra 3 (e-mail) |
| 31 | `trigger_regra2b_resolver_conversa_paralela.json` | Muda o filho de Em espera para Resolvido |

A trigger que resolve precisa ser a última: as outras têm a condição "status = Em espera".

**Como achamos o ticket principal:** o filho de conversa paralela tem
`external_id = zen:side_conversation:<uuid>:ticket:<id_do_pai>` (conferido em 6 tickets recentes).
O webhook novo (`webhook_comentario_ticket_principal.json`) chama
`PUT /api/v2/tickets/update_many.json` e o corpo usa Liquid
`{{ticket.external_id | split: ':' | last}}` para pegar o id do pai. O campo "Ticket conversa
paralela" (`43506166741403`) não está no formulário Entrega e vem vazio, por isso não foi usado.
O webhook precisa ser criado no Admin Center com a mesma credencial do webhook
`[Ticket] Update` (`01JTNG6RPX50MBY1B4BTNTDBYT`); depois troque `<ID_DO_WEBHOOK_NOVO>` na trigger 2a.

## Regra 3 – E-mail ao cliente

| Variável | Placeholder |
|---|---|
| `{{nome_cliente}}` | `{{ticket.requester.first_name}}` |
| `{{nome_produto}}` | `{{ticket.ticket_field_47175377562139}}` |
| `{{previsao_entrega}}` | `{{ticket.ticket_field_33462082762011 \| date: "%d/%m/%Y"}}` |
| `{{link_rastreio}}` | `{{ticket.ticket_field_36671382779931}}` |

Proteções na trigger:
- `requester_role = end_user`: o filho nasce com o operador como solicitante e só passa a ser o
  cliente quando o Nexus vincula o pedido. Sem essa condição o e-mail iria para o operador.
- *Link de Rastreamento* e *Novo prazo de entrega* precisam estar preenchidos
  (critério "todas as variáveis preenchidas"). Hoje esses dois campos estão **vazios em todos**
  os tickets recentes com esse submotivo, por isso a regra `r_ae_rastreio_obrig` do
  Condicionais Avançadas os torna obrigatórios em Em espera.

## Plano de teste (sandbox ou tickets de teste)

| # | Cenário | Esperado |
|---|---|---|
| 1 | Form Entrega, Motivo = Acompanhar entrega | Ação de resolução CX e Solução Logística somem; Em espera salva sem pedir Ação |
| 2 | Motivo = Problemas durante a entrega | Campos aparecem e Ação continua obrigatória em Em espera |
| 3 | Filho, Acompanhar entrega, Submotivo = Quero a nota fiscal, Em espera | Filho → Resolvido; sem comentário replicado; sem e-mail |
| 4 | Filho, Acompanhar entrega, Rastreio desatualizado, campos preenchidos, Em espera | Comentário no filho e no pai; e-mail ao cliente com 4 variáveis; filho → Resolvido |
| 5 | Mesmo do 4 sem link/previsão | App bloqueia o envio em Em espera |
| 6 | Ticket principal (sem tag de filho), Rastreio desatualizado, Em espera | Continua Em espera; só o comentário que já existe; sem e-mail |
| 7 | Filho com solicitante = operador | Resolve e replica, mas não envia e-mail |

Criar as triggers **inativas** (`"active": false` já está nos arquivos), reposicionar e só então ativar.

## Status no Zendesk (14/12/2026)

Triggers criadas **inativas** na categoria "Atribuição | CX", depois da `48163849178267` (posição 28):

| Posição | ID | Trigger |
|---|---|---|
| 35 | `60100958454555` | Replicar comentário interno no ticket principal: **sem a ação de webhook** (falta criar o webhook) |
| 36 | `60100970915227` | Rastreio desatualizado > E-mail ao cliente |
| 37 | `60100980216859` | Em espera vira Resolvido |

As regras do Condicionais Avançadas ficam com a Pamela (`condicionais_avancadas_regras.json` é só sugestão).

## Sandbox (`madeiramadeiracxhelp1751630935`)

Mesmas triggers, **inativas**, na categoria "Atribuição | CX", depois da `48158532048283` (comentário, posição 22):

| Posição | ID | Trigger |
|---|---|---|
| 23 | `60125322149531` | Replicar comentário interno no ticket principal: **sem a ação de webhook** |
| 24 | `60125322249499` | Rastreio desatualizado > E-mail ao cliente |
| 25 | `60125311566491` | Em espera vira Resolvido |

IDs do sandbox: formulário Entrega `38638811361563`, Motivo - Entrega `38638647669659`, Submotivo `38638591100571`,
Ação de resolução CX `38638631412635`, Solução Logística `38638630819995`, Nome do produto `46182353891867`,
Link de Rastreamento `38638632412699`, Novo prazo de entrega `38638602580891`, Em espera `38638572702235`, Resolvido `38638572705307`.
No sandbox, o valor de "Acompanhar entrega" é `ticket_field_categoria_entrega_informacoes_sobre_o_andamento_da_entrega` (sem `_ocultar`).

## Sandbox: ticket principal via campo (versão reaproveitável)

Em vez do `update_many` + `split`, o número do pai fica gravado num campo do filho e um webhook genérico atualiza o pai.

| Peça | ID | Detalhe |
|---|---|---|
| Campo "Ticket principal (conversa paralela)" | `60126025052443` | texto, fora dos formulários |
| Trigger "Gravar número do ticket principal no ticket filho" | `60126081033755` (inativa, posição 7, depois da tag de conversa paralela) | na criação (via 69), chama `[Ticket] Update` (`01KJDW9X5SGXCXYEKHBTDMZ8WK`) com `{{ticket.external_id \| split: ':' \| last}}` |
| Webhook "[Ticket] Update Ticket Pai" | `01M9V9VJ40XZF801TR26FWDVNG` | `PUT /api/v2/tickets/{{ticket.ticket_field_60126025052443}}.json` |
| Trigger de replicar | `60125322149531` (inativa) | condição extra: campo preenchido; ação: webhook acima com `{"ticket":{"comment":...}}` |

Regras para reaproveitar o webhook em outros fluxos: sempre condicionar a "Ticket principal (conversa paralela)" preenchido; para tags usar `additional_tags`/`remove_tags`, nunca `tags`.

### Lições do teste no sandbox (ticket 100180, pai 100179)

- `{{ticket.external_id | split: ':' | last}}` funciona: o webhook enviou `100179`.
- O campo **tem que ser gravado na criação do filho**. Gravando no mesmo envio do Em espera, o webhook chega com o filho já Resolvido e o Zendesk recusa (422: campos obrigatórios para resolver, como "Descrição da reclamação" e "Tipo de venda").
- Comentário sozinho é aceito mesmo em ticket resolvido; mudança de campo não. Vale para o pai também: quem reaproveitar o webhook "[Ticket] Update Ticket Pai" para mudar campos do pai precisa considerar isso.
- A trigger de preencher agora coloca a tag `cp_ticket_principal_solicitado` na primeira tentativa, para nunca repetir a chamada.

## Produção: ticket principal via campo (14/12/2026)

| Peça | ID | Situação |
|---|---|---|
| Campo "Ticket principal (conversa paralela)" | `60128839480219` | criado, fora dos formulários |
| Trigger "Gravar número do ticket principal no ticket filho" | `60128836322715` | **inativa**, posição 5 da categoria, logo depois da `33955511693851`; usa `[Ticket] Update` (`01JTNG6RPX50MBY1B4BTNTDBYT`) |
| Webhook "[Ticket] Update Ticket Pai" | `01M9VD72EBAH3NCZQV2J6WMJYQ` | `PUT /api/v2/tickets/{{ticket.ticket_field_60128839480219}}.json` (endereço corrigido: estava apontando para o sandbox) |
| Trigger de replicar | `60100958454555` | **inativa**; agora com a condição do campo preenchido e a ação do webhook acima |

Credencial do webhook de produção: não foi possível confirmar pela API (o teste de webhook do Zendesk não usa a credencial salva). Conferir no primeiro ticket real: se a replicação falhar com 401, a credencial é a do sandbox.

## Sandbox: disparo pela tag do validador (14/12/2026)

O app Gerenciador de Campos bloqueia Em espera em Acompanhar entrega e coloca a tag
`app_validador_acompanhar_entrega_enviar_em_espera`. As triggers abaixo passaram a disparar com
**Em espera OU essa tag** (bloco "qualquer"), para funcionar com e sem o bloqueio do app:

| Trigger | ID | Mudança |
|---|---|---|
| Comentário interno (existente) | `48158532048283` | status Em espera → Em espera ou tag |
| Replicar no pai | `60125322149531` | idem |
| E-mail ao cliente | `60125322249499` | idem |
| Resolver | `60125311566491` | idem + **remove a tag** (senão, resposta do cliente ao e-mail seria resolvida de novo na hora) |

Produção ainda está na versão só com Em espera.

### Correção após teste no ticket 100183 (pai 100182)

- A trigger de comentário existente (`48158532048283`) voltou ao original (só Em espera). Com "Em espera ou tag", ela também rodava no **pai**, que ficou com a tag do validador: o pai recebeu o comentário duas vezes.
- Nova trigger só para o filho: `60129972501787` "[Inclui Comentário Interno] - Rastreio Desatualizado | Entrega | Conversa paralela (tag validador)", posição 23, exige `conversa_paralela_ticket_filho` + tag do validador. Em produção, isso evita mexer na `48163849178267`.
- O 100183 foi salvo como Aberto com Link, Prazo e Produto **vazios**: os validadores do app só rodam em Em espera. O filho foi resolvido e o e-mail (corretamente) não saiu. Precisa de ajuste no app.
