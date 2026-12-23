# Cliente voltou - Retorno de Disparo Ativo

App lateral do Zendesk. Quando o ticket tem a tag `whatsapp_ativo_cx` ou `whatsapp_ativo_tdv`,
mostra os outros tickets do mesmo pedido, com status, grupo e responsável.

**Versão 0.1.0: somente leitura.** Não junta, não altera e não comenta em tickets.

## Como busca
1. Pedido Pai e Pedido Filho do ticket (ignora valores como `.`, `0` e `99`).
2. Se vazios, usa o pedido do ticket de disparo (campo Linked Data, `child_of:<id>`).
3. Se nada for encontrado, busca pelo telefone nos últimos 90 dias e mostra "Possível relação".

Ficam fora da lista os tickets criados só para o disparo e as conversas paralelas.

## Instalar
Central de Administração > Aplicativos e integrações > Aplicativos de suporte > Carregar app privado,
com o arquivo `dist/retorno-disparo-0.1.0.zip`. Restrinja aos grupos do piloto.

## Limites
- O aviso só aparece com o painel de apps do ticket carregado.
- O agente só vê os tickets que a permissão dele alcança.
- Tickets recém-criados podem levar alguns minutos para aparecer na busca do Zendesk.

## Testar
`node --test test/*.test.js`

Tags e IDs dos campos ficam em `CONFIG`, em `app/assets/logic.js`.
