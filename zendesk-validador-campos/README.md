# Validador de Campos (app Zendesk)

App privado para o Agent Workspace que **impede o agente de salvar o ticket** com campos fora do padrão (letras em CEP, valor, pedido, `-` no lugar de informação etc.). As regras são criadas por admins numa tela própria, sem mexer em código.

## Como funciona

| Onde | O quê |
|---|---|
| **Ícone na barra de navegação** (só admins) | Tela para criar, editar, testar, ativar/desativar e excluir regras |
| **Barra lateral do ticket** (novo e existente) | Mostra quais campos estão fora do padrão, avisa enquanto o agente digita, marca **⚠** no nome do campo com erro e **bloqueia o salvamento** abrindo uma janela com um campo por linha (letras proibidas destacadas em vermelho) |

Cada regra define:
- **Um ou mais campos** com a mesma validação (ex.: todos os CEPs numa regra só) e, se quiser, **formulários** onde vale (vazio = todos)
- **Tipo**: CEP, Valor (R$), Percentual, CPF, CNPJ, CPF ou CNPJ, Telefone, Número do pedido (com letras opcionais no início, ex.: `R`, e no final, ex.: `A`; os dígitos são contados sem as letras), SKU e quantidade (`123456-1,987654321-2`; quantidade fracionada também é aceita, ex.: `123456-22.8` ou `123456-22,8`, que vira `22.8`; a opção *Só aceitar quantidade inteira* volta ao comportamento antigo) — espaço é corrigido sozinho: `123456 - 1` vira `123456-1`, com ⚠ e aviso ao agente, sem bloquear, Somente números, E-mail, Texto, Expressão regular
- **Solicitante deve ser o cliente**: tipo especial que bloqueia o salvamento quando o solicitante está **vazio** (o Zendesk criaria o ticket no nome de quem abriu) ou é um agente ou administrador (ex.: o agente deixou o próprio nome). Mensagem própria para o solicitante vazio (a *Mensagem para o agente* vale para quando é um agente). Opção para aceitar ticket sem solicitante. Opção para bloquear só quando é o próprio agente que está salvando. Vale também para tickets antigos, e aceita as mesmas condições de formulário, grupo, função e status
- **Dados bancários (banco, agência e conta)**: confere os três campos juntos com a mesma regra da Carteira do site (reembolso): separação do dígito, zeros à esquerda, tamanho da agência e da conta de cada banco e cálculo do dígito verificador para Banco do Brasil (com a segunda tentativa trocando 0 por X), Bradesco (P aceito como 0), Itaú e Banrisul; Santander, Citibank e HSBC conferem só o tamanho; os demais bancos, só o formato. Mesmas mensagens do site. O banco pode ser a lista suspensa (`ticket_field_banco_001`) ou um texto; o agente digita o dígito colado no fim (traço e espaço são ignorados). Se os três estiverem vazios, não bloqueia (a não ser que a regra seja obrigatória). A regra tem um limite geral de números (agência até 5 e conta até 13, como no site), configurável na tela; o tamanho exato de cada banco já está no código. Com **Padronizar ao salvar** ligado (padrão), agência e conta válidas são gravadas no mesmo formato que o site aceita: só números, dígito colado no fim e zeros à esquerda (BB 8, Bradesco 7, Itaú 5 dígitos de conta). Ex.: Itaú conta `456-0` → `004560`. O dígito é gravado como digitado (o `0` do X/P não é trocado)
- **Obrigatório** (campo vazio bloqueia sempre, inclusive em ticket antigo), **Só bloquear quando estiver vazio** (preenchido passa sem conferir o formato; "-", "n/a"… contam como vazio), **status** em que vale (ex.: só ao Resolver), **mensagem personalizada**
- **Quem é validado**: por **grupo** (do agente ou do ticket) e por **função** (Administrador, Agente ou funções personalizadas), no modo "só para estes" ou "todos, exceto estes". Ex.: liberar a Supervisão de uma regra
- **Bloquear enchimento**: `-`, `--`, `.`, `n/a`, `x`, `false`, `null`, `sem`, `nenhum`… são recusados (ligado por padrão). Sem a informação, o agente deixa o campo vazio
- **Padronizar ao salvar**: ex.: `R$ 1.500,50` → `1500.50`, `01310-100` → `01310100`, `r123` → `R123` (mesmo formato que já existe nos tickets)

### Link, Data e condições nas regras de preenchimento

- **Link (URL):** precisa de domínio com ponto (ex.: `rastreio.com.br`) e não pode ter espaço. Sem `http(s)://`, o app completa com `https://`. Opções: exigir `https://` e aceitar só alguns domínios.
- **Data:** aceita campo de data do Zendesk ou texto `DD/MM/AAAA`. Opção **Datas aceitas**: só futuras (depois de hoje), hoje ou futuras, só passadas, hoje ou passadas; e um limite de dias à frente.
- **Só validar quando (condições):** qualquer regra de preenchimento pode ter condições, como na regra de negócio (ex.: Motivo = Acompanhar entrega **e** Submotivo = Link de rastreio desatualizado). Sem condição, vale sempre.
- **Bloquear também valor antigo:** por padrão, valor antigo fora do padrão só bloqueia se o agente mexer no campo. Com esta opção, bloqueia mesmo sem mexer (ex.: uma data que já passou).

### Regras de negócio

Além de validar o preenchimento, uma regra pode **bloquear o envio numa situação**. Na tela de admin, em **Nova regra**, escolha **Regra de negócio** e monte:
- **Nome da regra** (aparece para o agente e no Painel) e **formulários** onde vale
- **Condições**, juntadas com **E** (todas precisam acontecer) ou com **OU** (basta uma acontecer), à escolha em cada regra: qualquer campo do ticket (lista suspensa, múltipla escolha, caixa de seleção, texto, número, data) com *é um destes*, *não é nenhum destes*, *está vazio*, *está preenchido*, *contém*; o **Canal do ticket** (ticket novo aberto pelo agente, e-mail, web, chat, mensageria/WhatsApp, telefone, API, outro); e o **Solicitante** (*está vazio*, *é um agente ou admin*, *é o próprio agente que está salvando*, *é um cliente*, *está preenchido*)
- **Bloquear quando o ticket for salvo como** (ex.: Em espera), **quem é validado** e a **mensagem** que aparece na janela

Exemplos:
- Formulário Entrega + *Motivo - Entrega* é "Problemas durante a entrega" + *Submotivo* é "Minha entrega está atrasada" + salvar como **Em espera** → bloqueia
- *Canal do ticket* é "Ticket novo" + *Canal de atendimento* está vazio → bloqueia (ticket manual sem canal)
- **Ação** de cada regra de negócio: *Bloquear o envio*, *Só adicionar tag* (o ticket salva normalmente e recebe as tags, por exemplo para acionar um gatilho; não conta como erro no Painel) ou *Bloquear e adicionar tag* (a tag é gravada quando o agente salvar de novo). As tags são normalizadas como no Zendesk: minúsculas, sem acento, espaço vira `_`
- *Solicitante* está vazio → uma regra com a mensagem do vazio; *Solicitante* é um agente ou admin → outra regra com outra mensagem

Uma condição sobre um campo que está **escondido** no ticket (fora do formulário ou escondido por condição/app) não conta: o agente não tem como preencher, então a regra não bloqueia. A regra de negócio bloqueia sempre que a situação acontece (não depende de o agente ter mexido no campo) e entra no Log, no Painel e no ranking de Agentes como as outras. A aba Inconsistências avisa quando um campo ou uma opção usada numa condição deixa de existir.

Comportamentos de segurança:
- O app **nunca apaga nem altera valores antigos**. Um valor antigo fora do padrão (ex.: `meli_...` vindo de integração) aparece como aviso e só bloqueia se o agente mexer no campo (configurável).
- Campos escondidos (ex.: pelo app de campos condicionais) ou fora do formulário não são validados.
- Se a configuração estiver quebrada ou o app der erro, **ele não trava o agente**.
- A tela de admin detecta se outra pessoa alterou as regras ao mesmo tempo e não sobrescreve.

## Endereço pelo CEP

Tipo de regra **Endereço pelo CEP**: quando o agente digita um CEP válido, o app consulta a API de endereço do Kong (`https://apis.redekasa.com/support/user/v1/mm/address/by-zipcode/{cep}`) e preenche **Rua, Bairro, Cidade e Estado** nos campos escolhidos na regra.

- **Vários CEPs na mesma regra:** botão **+ Adicionar outro CEP**; cada CEP tem os seus próprios campos de Rua, Bairro, Cidade e Estado (um mesmo campo não pode ser usado por dois CEPs).
- Quando o agente **troca o CEP**, o endereço é **trocado** também (o que o app tinha preenchido e a API não trouxe, ex.: rua de CEP geral, é limpo). Quando o CEP não mudou, só preenche campos vazios. Opção *Só preencher campos vazios* para nunca trocar o que já está preenchido. Estado em lista suspensa recebe a opção da UF (ex.: "Rio Grande do Norte - RN"); em campo de texto recebe a UF.
- CEP que a API **não encontra** bloqueia o envio (opção *Aceitar CEP que a API não encontra* para não bloquear). O formato do CEP é conferido como na regra de CEP.
- Se a API **falhar ou demorar**, o agente não é travado: só não preenche. No salvamento, o app espera no máximo 6 segundos pela consulta.
- **Chave:** se a rota pedir chave, informe o nome do cabeçalho na regra (ex.: `apikey` ou `Authorization: Bearer`) e cole a chave em Admin Center › Apps e integrações › Apps do Zendesk Support › Validador de Campos › **Configurações** › *Chave da API de endereço*. Ela é uma configuração segura: não aparece para agentes nem na tela do app, e o Zendesk a injeta na chamada.
- As chamadas saem dos **servidores do Zendesk** (proxy do app), não do computador do agente. Os domínios `apis.redekasa.com` (sandbox, padrão) e `apis.madeiramadeira.com.br` (produção) estão liberados no `manifest.json`. Em produção, preencha **Endereço da API** na regra com `https://apis.madeiramadeira.com.br/support/user/v1/mm/address/by-zipcode/{cep}`.
- O botão **Consultar este CEP na API** (etapa 4 do editor) faz a consulta de verdade, para conferir acesso e resposta.

## Acompanhamento (abas da tela de admin)

| Aba | O que mostra |
|---|---|
| **Painel** | Erros no período (7, 30 ou 90 dias), tickets afetados, agentes com erros, erros do próprio app, gráfico de erros por dia, **erros por regra** (inclusive regras sem nenhum erro e regras já excluídas), campos que geram mais erros, agentes com mais erros e os formatos mais digitados errado |
| **Agentes** | Ranking dos agentes com mais erros (para feedback), com os **10 erros mais recentes** de cada agente, filtros por **grupo do agente**, agente e **datas**, e **Exportar CSV** |
| **Log** | Todos os bloqueios, do mais recente para o mais antigo, com filtros por regra, grupo, agente, datas e busca por ticket/campo/erro, link para abrir o ticket e **Exportar CSV** |
| **Inconsistências** | Verificação na hora: campo **excluído**, desativado, que mudou de tipo ou que não está em nenhum formulário; formulário, grupo ou função que não existe mais; regra que nunca é aplicada; mínimo maior que máximo; regras repetidas ou com validações diferentes no mesmo campo. A aba mostra um contador e cada regra com problema ganha um selo |
| **Auditoria** | Quem **criou, atualizou, ativou, desativou ou excluiu** cada regra, quando e **o que mudou** (ex.: `Mensagem: (vazio) → …`, `Campos: + CEP; − Rua`), alterações das configurações gerais e do registro, e a coluna **Atenção** com o que a aba Inconsistências apontava na regra logo depois da alteração. Filtros por ação, pessoa e "só com atenção", busca e **Exportar CSV**. Fica no mesmo objeto do log (evento `auditoria`) e só grava com o registro ativado |

**Sobre o log**
- No **Painel**: **envios barrados** (cada clique em Enviar que o app impediu, separando os de ticket novo), **erros encontrados** (soma dos campos e regras com erro, com a média por envio), **tickets afetados**, **agentes com erros** e **erros do app**.
- **Alertas antes do envio** (opção *Registrar alertas no Painel* em cada regra): quando o app avisa o agente (⚠ no campo, aviso no canto da tela, ou solicitante agente escolhido), grava um registro `alerta`, uma vez por regra/campo por edição do ticket. Ao salvar, o app grava um registro `desfecho` ligado ao alerta (campo formato = id do alerta): `corrigido` (salvou sem o erro) ou `bloqueado` (o envio foi barrado por ele). O Painel mostra alertas exibidos, corrigidos antes de enviar, terminaram em envio barrado e sem envio. Os agentes só precisam de **Visualizar + Criar** no Log do Validador (o Zendesk exige Visualizar junto com Criar); nunca de Editar.
- **Limpeza automática**: registros com mais de 180 dias (configurável em Configurações gerais: 90, 180, 365 dias ou nunca) são apagados quando um admin abre o app, no máximo uma vez por dia e até 1.000 por vez. A auditoria nunca é apagada.
- **Publicar e avisar os agentes** (aba Regras): grava a versão das regras num registro fixo do Log (`external_id` `validador_publicacao`). Cada navegador de agente confere no máximo a cada 15 minutos; se a versão publicada for mais nova que a carregada, mostra uma faixa no app e um aviso para recarregar o Zendesk. Exige permissão de **ver** registros do Log do Validador.
- **Agendar alterações** (aba Regras, abaixo de Publicar): escolha data e hora; o app copia as regras em vigor para um rascunho (`regras_agendadas`) e você edita esse rascunho (botões "Em vigor agora" / "Agendadas para …"). No horário marcado, os agentes com o Zendesk aberto trocam sozinhos para as regras agendadas (conferindo antes, no registro de publicação, se o agendamento não foi cancelado), e quem abrir o Zendesk depois já carrega as novas. Na próxima vez que um admin abrir o app, as agendadas passam a ser as regras em vigor. "Aplicar agora" antecipa; "Cancelar agendamento" (2 cliques) descarta o rascunho. Tudo entra na Auditoria. Mudanças feitas em "Em vigor agora" durante o agendamento valem já, mas são substituídas no horário. Agendamentos a mais de 24 h: quem estiver com o Zendesk aberto desde antes recebe o aviso para recarregar.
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
- **Conversa paralela**: o envio de uma conversa paralela não passa pelo salvamento do ticket, então o app não consegue barrá-lo.
- **Canal do ticket** vem do campo `via` do Zendesk; confira na sandbox se os tickets de cada canal aparecem como esperado.
- Campos **Numéricos** do Zendesk removem zero à esquerda (CEP `01310-100` vira `1310100`). A tela avisa; para CEP/CPF/telefone prefira campos de **Texto**.

## Testes

```bash
node --test test/*.test.js        # regras de validação
node test/sidebar.e2e.js          # barra lateral (Zendesk simulado, requer Playwright)
node test/admin.e2e.js            # tela de admin (Zendesk simulado, requer Playwright)
node test/monitor.e2e.js          # painel, agentes, log e inconsistências (Zendesk simulado)
node test/entrega.e2e.js          # acompanhar entrega: condições, link e data
node test/alertas.e2e.js          # alertas antes do envio e aviso de publicação
node test/negocio.e2e.js          # regras de negócio e dados bancários no ticket (Zendesk simulado)
```

## Liberações por função (1.16.0)

Na aba **Regras**, no fim da página, **Liberações por função** define quais abas cada função (que não seja administrador) pode **ver**: Regras (só ver), Painel, Agentes, Log, Inconsistências e Auditoria.

- Administradores sempre veem e alteram tudo.
- Quem não é administrador nunca cria, edita, exclui ou ativa regras, nem muda configurações (o Zendesk só deixa administradores alterarem o app).
- Função sem nenhuma aba marcada vê "Acesso restrito".
- Vale depois que a pessoa recarregar o Zendesk.
- Para Painel, Agentes, Log e Auditoria funcionarem, a função precisa de **Visualizar** no objeto Log do Validador.
