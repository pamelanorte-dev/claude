# Validador de Campos (app Zendesk)

App privado para o Agent Workspace que **impede o agente de salvar o ticket** com campos fora do padrão (letras em CEP, valor, pedido, `-` no lugar de informação etc.). As regras são criadas por admins numa tela própria, sem mexer em código.

## Como funciona

| Onde | O quê |
|---|---|
| **Ícone na barra de navegação** (só admins) | Tela para criar, editar, testar, ativar/desativar e excluir regras |
| **Barra lateral do ticket** (novo e existente) | Mostra quais campos estão fora do padrão, avisa enquanto o agente digita, marca **⚠** no nome do campo com erro e **bloqueia o salvamento** abrindo uma janela com um campo por linha (letras proibidas destacadas em vermelho) |

Cada regra define:
- **Um ou mais campos** com a mesma validação (ex.: todos os CEPs numa regra só) e, se quiser, **formulários** onde vale (vazio = todos)
- **Tipo**: CEP, Valor (R$), Percentual, CPF, CNPJ, CPF ou CNPJ, Telefone, Número do pedido (com letra opcional no início, ex.: `R`), SKU e quantidade (`123456-1,987654321-2`), Somente números, E-mail, Texto, Expressão regular
- **Solicitante deve ser o cliente**: tipo especial que bloqueia o salvamento quando o solicitante do ticket é um agente ou administrador (ex.: o agente deixou o próprio nome). Opção para bloquear só quando é o próprio agente que está salvando. Vale também para tickets antigos, e aceita as mesmas condições de formulário, grupo, função e status
- **Obrigatório**, **status** em que vale (ex.: só ao Resolver), **mensagem personalizada**
- **Quem é validado**: por **grupo** (do agente ou do ticket) e por **função** (Administrador, Agente ou funções personalizadas), no modo "só para estes" ou "todos, exceto estes". Ex.: liberar a Supervisão de uma regra
- **Bloquear enchimento**: `-`, `--`, `.`, `n/a`, `x`, `false`, `null`, `sem`, `nenhum`… são recusados (ligado por padrão). Sem a informação, o agente deixa o campo vazio
- **Padronizar ao salvar**: ex.: `R$ 1.500,50` → `1500.50`, `01310-100` → `01310100`, `r123` → `R123` (mesmo formato que já existe nos tickets)

Comportamentos de segurança:
- O app **nunca apaga nem altera valores antigos**. Um valor antigo fora do padrão (ex.: `meli_...` vindo de integração) aparece como aviso e só bloqueia se o agente mexer no campo (configurável).
- Campos escondidos (ex.: pelo app de campos condicionais) ou fora do formulário não são validados.
- Se a configuração estiver quebrada ou o app der erro, **ele não trava o agente**.
- A tela de admin detecta se outra pessoa alterou as regras ao mesmo tempo e não sobrescreve.

## Acompanhamento (abas da tela de admin)

| Aba | O que mostra |
|---|---|
| **Painel** | Bloqueios no período (7, 30 ou 90 dias), tickets e agentes afetados, erros do próprio app, gráfico por dia, **bloqueios por regra** (inclusive regras sem nenhum bloqueio e regras já excluídas), campos que mais bloqueiam, agentes com mais bloqueios e os formatos mais digitados errado |
| **Agentes** | Ranking de quem mais toma bloqueios (para feedback), com os **10 erros mais recentes** de cada agente, filtros por **grupo do agente**, agente e **datas**, e **Exportar CSV** |
| **Log** | Todos os bloqueios, do mais recente para o mais antigo, com filtros por regra, grupo, agente, datas e busca por ticket/campo/erro, link para abrir o ticket e **Exportar CSV** |
| **Inconsistências** | Verificação na hora: campo **excluído**, desativado, que mudou de tipo ou que não está em nenhum formulário; formulário, grupo ou função que não existe mais; regra que nunca é aplicada; mínimo maior que máximo; regras repetidas ou com validações diferentes no mesmo campo. A aba mostra um contador e cada regra com problema ganha um selo |

**Sobre o log**
- Fica desligado até um admin clicar em **Ativar registro de bloqueios** (aba Painel). Nesse momento o app cria no Zendesk o objeto personalizado **Log do Validador** (`validador_log`) e os campos dele. Nada que já existe é alterado.
- Cada campo bloqueado vira um registro com data, ticket, agente, grupos do agente, grupo do ticket, regra, campo, erro e o **formato** digitado (dígitos viram `9` e letras viram `A`, ex.: `9AA9A-999`). O valor digitado **não é guardado** (LGPD).
- Os agentes precisam ter permissão para **criar registros** nesse objeto. Em contas com funções personalizadas: Admin Center › Pessoas › Funções › (função) › Objetos personalizados › Log do Validador. Se o Zendesk recusar a gravação, o agente não é afetado: o bloqueio continua normal.
- **Pausar registro** para de gravar sem apagar nada. Os registros ficam em Admin Center › Objetos personalizados › Log do Validador.
- Objetos personalizados têm limite de registros conforme o plano do Zendesk.

## Instalação

1. Gere o pacote: `python3 empacotar.py` → `dist/validador-de-campos.zip`
2. Admin Center → **Apps e integrações → Apps → Apps do Zendesk Support → Fazer upload de app privado** → envie o .zip
3. Instale (recomendado: primeiro na **sandbox**)
4. Abra o ícone **Validador de Campos** na barra de navegação e crie as regras
   - Atalho: em *Importar / exportar regras (JSON)* cole o conteúdo de [`regras-exemplo.json`](regras-exemplo.json), que tem as regras sugeridas para CEP, valor, CPF/CNPJ, telefone, pedido e SKU com os IDs dos campos atuais

> Mudanças nas regras valem para o agente depois que ele **recarregar o Zendesk** (F5).

## Limitações

- Valida só o que o **agente faz na interface**. API, integrações, gatilhos, macros e formulário da Central de Ajuda não passam pelo app.
- Campos **Numéricos** do Zendesk removem zero à esquerda (CEP `01310-100` vira `1310100`). A tela avisa; para CEP/CPF/telefone prefira campos de **Texto**.

## Testes

```bash
node --test test/*.test.js        # regras de validação
node test/sidebar.e2e.js          # barra lateral (Zendesk simulado, requer Playwright)
node test/admin.e2e.js            # tela de admin (Zendesk simulado, requer Playwright)
node test/monitor.e2e.js          # painel, agentes, log e inconsistências (Zendesk simulado)
```
