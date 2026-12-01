@AGENTS.md

# Black Gestão — Studio T'Black

Sistema de gestão (financeiro, agenda, performance) do Studio T'Black, uma
barbearia/salão. Next.js 16 (Turbopack) + Postgres (Supabase, pooler
`aws-0-us-east-2.pooler.supabase.com:6543`). O módulo financeiro usa SQL puro
via `postgres` (npm), NÃO Prisma Client em runtime — schema gerenciado à mão em
`src/lib/financeiro-db.ts`.

## Regras que já doeram pra descobrir — não repetir

**`ensureFinanceiroTables` (financeiro-db.ts) tem que rodar sequencial, NUNCA
em transação.** Já tentei empilhar as ~37 instruções de DDL num único
`sql.begin()` + `Promise.all()` pra ganhar velocidade — deu deadlock real
(Postgres `40P01`) toda vez que duas requisições concorrentes batiam na
função ao mesmo tempo (comum: a tela dispara vários fetches em paralelo ao
abrir, e cada um chama essa função). Uma transação segurando
`AccessExclusiveLock` em ~15 tabelas por vários segundos é receita pra
deadlock. Sequencial (`await sql\`...\`;` um de cada vez, sem transação)
mantém cada lock preso só por milissegundos — mais lento (~1-2s) mas seguro
sob concorrência. Não vale o risco de derrubar a tela inteira com 500.

**Toda lógica de "achar o registro correspondente" (matching/reconciliação)
tem que limitar por valor E por data — nunca só valor.** Já vazou um bug real
onde uma conta de setembro/2026 casava com uma transação bancária de
novembro/2025 só por coincidência de valor. Isso é ainda mais perigoso em
código que age sozinho (dá baixa automática sem confirmação) do que em
sugestões pra confirmação manual — o sistema tem várias contas recorrentes
com valor idêntico todo mês (aluguel, salários, comissões), então "só valor"
tem chance real de casar com o mês errado. Convenção atual: tolerância de
valor pequena (poucos centavos a poucos reais, dependendo do contexto) +
tolerância de data (15 dias pra ações automáticas, 45 dias pra sugestões com
confirmação manual — o "Match" do Contas a Pagar e o `agendamentosCompativeis`
da Conciliação Bancária).

**Mesma regra vale pra "regra aprendida" (`RegraConciliacaoBancaria`) — nunca
casar por rótulo genérico do banco.** Descrições como "déb.tit.compe
efetivado", "pix emitido outra if" são rótulos de TIPO de transação que o
próprio Sicoob usa pra qualquer liquidação/pix, não identificam nenhuma
contraparte específica. Uma regra aprendida uma vez em cima de um rótulo
desses recategoriza (e concilia sozinho, sem confirmação) toda transação
futura do mesmo tipo — já aconteceu de verdade (uma compra de lixeira
elétrica "roubou" a transação de uma lavagem de toalhas completamente sem
relação). Denylist desses rótulos em `src/lib/regra-conciliacao.ts`,
aplicado tanto na hora de aprender a regra (POST /regras-conciliacao) quanto
em toda leitura (sync automático do Sicoob, "aplicar regras" manual,
vínculo do WhatsApp).

**WhatsApp (Baileys) só entrega cada mensagem UMA vez** — não tem como "pedir
de novo" depois (testado: `fetchMessageHistory` sob demanda não respondeu).
Se a função for morta pelo timeout da Vercel (60s) antes de guardar a
mensagem, ela some pra sempre. Em 08/10/2026, ao reparear, o WhatsApp
despejou 377 mensagens de histórico de uma vez, o tempo acabou antes de baixar
as fotos e ~21 comprovantes ficaram só com a legenda (fotos irrecuperáveis).
Arquitetura atual, **"persistir primeiro, baixar depois"** (`sincronizar/route.ts`
+ `src/lib/whatsapp/coletar-mensagens.ts`):
1. O coletor dispara o download de cada foto NO INSTANTE em que a mensagem
   chega (paralelo, via CDN — continua depois do socket fechar).
2. A rota grava as mensagens novas EM LOTE (40 por INSERT) já com
   `mensagemRaw` (proto da mensagem via `BufferJSON.replacer`), antes de
   qualquer download/OCR. `idsConhecidos` evita rebaixar o que já existe.
3. Fila de recuperação (2b-bis): comprovantes sem `imagemBuffer` e com
   `mensagemRaw` são baixados em lotes de 5, até 20 por execução,
   `tentativasMidia < 5`. Se sobrar, o próximo "Sincronizar" continua.
4. OCR (OCR.space, `reconhecerTextoOcrSpace`) lê o valor; ao resolver, limpa
   `imagemBuffer` e `mensagemRaw`.
O valor só existe na foto (legenda raramente traz) — por isso baixar é
obrigatório. Ideal futuro: processo sempre ligado (VPS/PC da loja) segurando a
conexão, sem depender do clique. Nunca usar `fetchMessageHistory`/reparear só
pra "testar": reparear dispara histórico grande.

**Sessão do WhatsApp caiu (401 / logged out)?** Reparear com
`npx tsx scripts/whatsapp-pair.ts <DDI+número>` (gera CÓDIGO de 8 caracteres
em vez de QR, que expira em ~20s). Passos que funcionaram: (1) apagar
`WhatsappAuthState` (sessão morta, sem perda); (2) rodar o script; (3) no
celular: Aparelhos conectados → Conectar um aparelho → **Conectar com número
de telefone**; digitar o código logo. O aparelho virtual precisa se identificar
como `Browsers.ubuntu("Chrome")` no pareamento por código (com "Desktop" dá
"Erro ao conectar"). O código só vale enquanto a conexão de pareamento está
aberta (poucos minutos); ao expirar, limpar `WhatsappAuthState` e rodar de
novo (reconectar com credenciais parciais só dá 401). Número do aparelho:
5512981005830. Grupo alvo: "Gastos Studio T'Black"
(`5512996375825-1592779053@g.us`).

**Debugar produção sem acesso fácil ao dashboard da Vercel:** existe uma
tabela `SyncDiagnostico` (via `src/lib/diagnostico.ts`) que grava checkpoints
de tempo direto no Postgres durante a sincronização — sobrevive mesmo se o
processo for morto no meio da execução, ao contrário de `console.log`
bufferizado que pode não chegar a tempo no agregador de logs.

**`tesseract.js` sem `langPath` explícito baixa o modelo de idioma (~8MB) de
um CDN externo (jsdelivr) TODA VEZ que cria o worker** — nenhuma função
serverless (sem disco persistente) se beneficia do cache do pacote. Era a
causa real de vários "504" na sincronização do WhatsApp: o download sozinho
consumia 30-40s do orçamento de 60s da função, sem nenhuma relação com o
tamanho da imagem ou a qualidade do OCR. Confirmado batendo a tabela
`SyncDiagnostico` (o log parava sempre logo depois de "gravar os novos",
nunca chegava em "depois do OCR") contra o pacote `@tesseract.js-data/por`
instalado localmente — `createWorker` caiu de 30-40s pra ~500ms apontando
`langPath` pro pacote local. Como esse caminho só existe como string (nunca
é `require`/`import`), precisa do `outputFileTracingIncludes` em
`next.config.ts` também — senão o rastreamento de arquivos da Vercel não
inclui o pacote no deploy e o `langPath` aponta pro vazio em produção.

**Regra aprendida nunca pode ter o CNPJ do próprio studio nem rótulo de
transferência.** Em 01/09/2026 uma regra com padrão `27.972.578 0001-66` (CNPJ
do Studio T'Black, que aparece como PAGADOR no texto de TODA transferência Pix
Sicoob) mandou todas as transferências para "Porto Seguro Consórcios"
(R$ 6k lançados errado, corrigido). Agora `regra-conciliacao.ts` bloqueia esse
CNPJ (em qualquer formatação) e `"transf.realizada pix sicoob"`.

**Conta recorrente quitada por QUALQUER caminho gera a próxima ocorrência.**
Antes só a baixa manual (`agendamentos/[id]/baixas`) criava o próximo
lembrete; pela Conciliação Bancária ou pelo sync do Sicoob a conta quitava e o
lembrete do mês seguinte sumia (aconteceu com comissões). Agora a lógica está
em `src/lib/financeiro-quitacao.ts` (`gerarProximaOcorrencia`, com guarda
contra duplicar) e é chamada pelos 3 caminhos. Qualquer novo código que
atualize `valorPago` deve chamá-la dentro da transação.

**Sicoob: `sincronizar-sicoob` sem mês explícito (cron) puxa também o mês
anterior nos primeiros 7 dias do mês** — antes olhava só o mês corrente e 29 e
30/09 nunca foram importados.

## DRE e receita — regras de negócio confirmadas (Out/2026)

O DRE (`/api/financeiro/dre-sistema`) soma por `dataCompetencia`, usando as
categorias do lançamento (`LancamentoFinanceiroCategoria`). **Lançamento sem
categoria, ou com categoria sem código (`codigo IS NULL`), NÃO aparece no DRE**
— sempre conferir isso no fechamento. Itens de folha/comissão entram pela DATA
DO PAGAMENTO (comissão de agosto paga em setembro cai em setembro; salário
da recepção chegou a ter 2 meses em setembro) — explicar isso ao comparar meses.
- **É um COMPARATIVO, não só uma soma.** O AppBarber é a verdade da venda e TUDO
  passa pelo Sicoob, exceto produto, dinheiro e o que a maquininha retém (taxa
  + custo de antecipação; o dinheiro antecipado em si chega ao banco como
  "CR ANTECIPAÇÃO"). A conta de conferência, por mês, vista do lado do banco:
  `Sicoob (vendas)  =  AppBarber total  −  produto (outra conta)  −  dinheiro  −  taxa de maquininha/antecipação  ±  defasagem de fim de mês`.
  Passos: (1) tirar do AppBarber produto e dinheiro; (2) o que sobra é o serviço
  que deveria cair no Sicoob; (3) a diferença contra o banco tem que ser
  explicada por taxa de cartão (~5-6%) + timing + PIX/entradas avulsas; "bate"
  quando o resíduo é pequeno e explicado.
  Exemplo set/2026 (catálogo já corrigido): AppBarber 64.027 − produto 6.065 −
  dinheiro 1.705 = 56.257 esperado; Sicoob recebeu 53.984 (−4,0%): cartão
  −2.675 (−5,8%, taxa + antecipação), PIX +188, outras entradas 214.
  A tela **Faturamento** (`ConciliacaoFaturamentoPanel.tsx`, `PonteCard`) mostra
  essa ponte no topo — a API (`conciliacao-faturamento/route.ts`) devolve o
  objeto `ponte` (bruto, produtos, dinheiro, esperado, recebido, resíduo e a
  quebra cartão × PIX × outras entradas). Meses sem forma de pagamento no
  AppBarber (antes de set/2026) devolvem `cartao`/`pix` = null e a tela avisa
  pra reimportar — nunca mostrar o banco inteiro como "diferença".
- **Na hora de montar a RECEITA do DRE**, as mesmas fontes são somadas, sem
  sobreposição (`src/lib/receita-appbarber.ts`) — Sicoob (serviço) + AppBarber
  fora do banco:
  - Serviço recebido no Sicoob → "Venda de Serviços" (regra automática de entrada).
  - **PRODUTO nunca passa pelo Sicoob** (liquidado em outra conta; confirmado
    pelo dono). Soma como "Vendas Produtos" (1.1.1.01.002) a partir do
    AppBarber, qualquer forma de pagamento. NÃO "mover" de dentro de Serviços
    (era o desenho antigo, subestimava a receita).
  - **DINHEIRO de serviço nunca passa pelo banco**: soma em "Venda de
    Serviços" a partir do AppBarber (`pagamento = 'Dinheiro'`). Validado: a
    comissão por forma de pagamento bate com o resumo do app (R$ 0,00 de
    diferença em crédito/PIX/dinheiro). Se depositarem dinheiro no Sicoob,
    categorizar como transferência, NUNCA Venda de Serviços (dupla contagem).
  - Linhas do AppBarber de antes de setembro têm `pagamento` NULO (parser só
    passou a ler a coluna em set/2026) → dinheiro de jan-ago não é conhecido,
    até reimportar. Arquivo com jul/ago/set já exportado (`Downloads\AppBarber
    Comissões.xlsx`, ainda NÃO importado): dinheiro jul R$ 1.909,97
    (serviço 1.480), ago R$ 3.008,50 (serviço 2.462,50), set R$ 1.880,00.
    **Nunca importar esse arquivo para setembro**: ele termina em 29/09 e o
    importador apaga o mês inteiro (perderia o dia 30).
- `isProduto()` (`performance-data.ts`) trata como produto tudo que não está em
  `catalogoServicos` e não tem "corte" no nome. **Serviço novo/combo no AppBarber
  tem que entrar em `catalogoServicos`**, senão vira "produto" e a venda é
  contada em dobro (aconteceu com "Sobrancelha + Manutenção" e
  "Avaliaçõa/Coloração retoque de raiz", ambos já cadastrados). Tira-teima: a
  comissão de serviço tem que bater com o "Serviço bruto" do resumo do app
  (set/2026: R$ 21.408,97 — bate).
- **Retirada do dono (Tiago) = categoria Prolabore (1.1.2.03.030, operacional),
  não Distribuição de Lucros.** Vale também para comprovantes com legenda "pro
  labore" (compras pessoais pagas pela empresa). Tiago NÃO tem comissão
  (é o dono). A regra aprendida "transferência pix" aponta para Prolabore.
- "Gestão do Studio" (R$ 1.500/mês) → categoria Consultoria/Assessoria
  (1.1.2.02.030). A categoria antiga "Gestão do Studio" não tem código e some
  do DRE — não usar.
- Aportes ("Entrada de Recursos a Alocar", ex: R$ 20.500 do Tiago em 16/09
  "para investir") e RDC (aplicação) são financiamento/investimento, não venda.
  Pedido do dono: tratar o RDC à parte nas análises.
- Há dezenas de regras aprendidas que mandam compras variadas (farmácia, posto,
  lanchonete) para Distribuição de Lucros — é a convenção do dono (despesa
  pessoal paga pela empresa, herdada do Nibo). NÃO mexer sem pedir.
- Banco × AppBarber (serviço sem dinheiro): cartão do banco fica ~5-6%
  abaixo do AppBarber (taxas + antecipação, DRE mostra receita LÍQUIDA de taxa
  de cartão, sem linha de despesa); PIX bate quase 1:1; cartão de fim de mês
  entra no mês seguinte. Comparar em janelas de 2 meses.

## Comissões e lembretes do Contas a Pagar

- Pagamento das comissões: 5º dia útil do mês seguinte. O valor FINAL é o da
  tela Performance. O Contas a Pagar tem um lembrete mensal por profissional
  ("Comissão — X (valor final = Performance)", categoria Comissões, contato
  oficial de `PROFISSIONAL_CONTATO_MAP`): Gi, Vanessa, Henrique, Bruna, Wallace,
  Otávio (Tiago NÃO). Ao pagar, baixar o LEMBRETE (ajustando o valor) — não criar
  lançamento novo. Também: Bia (Beatriz Marques de Mello) R$ 560 no 5º dia útil
  + R$ 560 no dia 20, mensais.
- Recepção: salários R$ 800 + VT R$ 340 cada (Ana Clara e Clara), lembretes
  mensais dia 30. O VT de setembro estava em duplicidade (baixa manual sem
  dinheiro saindo) e foi removido.
- Wallace e Wallacy são a MESMA pessoa (`normalizeProfName` → "Wallacy").
- Quando o limite de Pix da conta do studio estoura, o dono paga via conta da
  Maria Justa (ex.: R$ 3.982 em 06/10 = salários 800+800 da recepção, já
  lançados nas contas delas, + R$ 2.382 comissão do Wallace). Lançar assim.
- Divergências a conferir sempre: comissão paga × valor da Performance
  (set/2026: Wallace pago 2.382 × 2.529,20; Vanessa 5.118,88 × 5.211,91;
  Otávio 1.777,68 × 1.771,68).

## Convenções de UI já estabelecidas

- **Nunca usar `confirm()`/`alert()` nativos do navegador** — fora do padrão
  visual do resto do sistema. Usar o modal temático (`.modal-overlay` /
  `.modal-box`, ver `BaixaModal.tsx` como referência).
- Cards de KPI usam a classe `.kpi-card`; cards genéricos, `.card`.
- Cuidado com `overflow: hidden` em cards que contêm dropdowns/comboboxes
  absolutamente posicionados (`CategoriaCombobox`) — já cortou um dropdown
  inteiro porque o card usava `overflow: hidden` só pra encaixar o cantinho
  de um selo decorativo. Preferir dar `border-radius` direto no elemento
  decorativo em vez de clipar o card inteiro.
- Padrão de tela com muitos itens: agrupar por urgência/bucket (ver
  `bucketAgendamento` em `financeiro-data.ts` e `AgendamentosTable.tsx`) em
  vez de tabela plana; ações em lote via checkbox + barra flutuante,
  reaproveitando os endpoints de item único em vez de criar endpoints de lote
  novos.
- A ordem das abas do módulo Financeiro é controlada pelo array `tabs` em
  `src/app/(sistema)/financeiro/page.tsx`.
- Gráficos com um item por profissional (são ~11) usam **barras horizontais**
  com o nome sempre visível e rótulo no fim da barra (`brlCompacto`, "R$ 142,8
  mil"); barras verticais com rótulos em cima se sobrepunham. Profissional sem
  dado (RECEPÇÃO sem ocupação, valor zero) fica fora do gráfico.

## Fluxo de trabalho

- Scripts temporários de investigação/dados vão em `scripts/_tmp-*.ts`
  (rodar com `npx tsx`) e devem ser apagados depois de usar — nunca ficam no
  repo.
- `git push` trava intermitentemente no Windows (parece ser o Git Credential
  Manager) — se travar, tentar de novo com timeout maior; às vezes precisa
  checar se abriu um popup de autenticação escondido.
- Sempre subir (`git push`) logo depois de cada commit, sem precisar
  perguntar.
- Commits terminam com `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- **Correções de dados em produção** (apagar regra, reclassificar lançamentos,
  refazer baixa) só depois do "pode aplicar" do dono — o sistema de permissões
  já bloqueou um lote sem aprovação explícita. Fazer em transação, com
  pré-condições no WHERE (descrição/valor) para ser idempotente, e conferir
  depois pelas mesmas consultas da tela (o DRE pode ser calculado chamando
  `GET` de `dre-sistema/route.ts` num script `tsx`; as rotas de sincronização
  também rodam local com `NextRequest`/`getDb`, carregando o `.env` à mão).
- Auditoria de fechamento (rodar antes de fechar o mês): lançamentos sem
  categoria ou com categoria sem código; transações bancárias `pendente`/
  `ignorado`; `valorPago` × soma das `Baixa`; transação conciliada sem
  lançamento; comprovantes `vinculado` sem transação; comissão paga × Performance.

## Ambiente (máquina atual: Windows, usuário `USER`)

- Projeto em `C:\Users\USER\.gemini\antigravity\scratch\Black` (a máquina
  antiga era `C:\Users\Administrador\...`; o `scripts/scheduled-import.ps1` e o
  `Atualizar Performance.bat` antigos ainda apontam pra lá e não funcionam).
- No shell do Claude `node`/`npx`/`git` podem não estar no PATH. PowerShell:
  `$env:PATH = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`.
  Bash: `export PATH="$PATH:/c/Program Files/nodejs"`. Usar `node_modules/.bin/tsx`.
- Git: identidade configurada (João Henrique); push pelo GitHub exige a conta
  **tblack** (popup do Credential Manager só abre no terminal do próprio usuário,
  não no shell do Claude). Repo: github.com/studiotblack/Studiotblack.
- Importador do AppBarber: `scripts/importar-appbarber.bat` (cópia na Área de
  Trabalho — existem DUAS áreas: `Desktop` e `OneDrive\Área de Trabalho`).
  Comissões soltas em `Downloads\AppBarber\`; ocupação em
  `Downloads\AppBarber\Taxa de Ocupação\<Nome>\` (ou `Ocupacao`). O importador
  valida colunas e recusa planilha com valores zerados (mantém o arquivo);
  filtro ignora linhas de rodapé (resumo "Serviço Bruto/Saldo/Formas de
  pagamento"). Importar substitui o mês inteiro por profissional.
- Importação por `id` = profissional-item-data-cliente: linhas idênticas se
  fundem (11 em set/2026 → R$ 1,50 de comissão). Conhecido, de baixo impacto.

## Segurança

- Alerta do Supabase (03/10/2026): 7 tabelas sem RLS (`WhatsappAuthState`,
  `MetaFinanceira`, `RegraConciliacaoBancaria`, `CompraCartaoCredito`,
  `LancamentoSerie`, `MetaProfissional`, `SyncDiagnostico`). O sistema NÃO usa a
  API pública (conexão direta com o usuário `postgres`, que ignora RLS), então
  ligar RLS + `REVOKE ALL ... FROM anon, authenticated` (inclusive
  `ALTER DEFAULT PRIVILEGES`, pois o sistema cria tabelas sozinho) não afeta o
  app. O dono roda o SQL no SQL Editor do Supabase; conferir depois com a
  consulta de `pg_class.relrowsecurity` e `has_table_privilege('anon', ...)`.
  Dado sensível guardado no banco: sessão do WhatsApp, chave privada e
  certificado do Sicoob (`ContaBancaria`), hash de senha (`User`).
- **Sessão ASSINADA (desde 27/11/2026).** Até então o cookie `sessao` era um JSON puro e o
  `middleware.ts` só checava se ele EXISTIA: qualquer `Cookie: sessao=x` (ou um JSON com
  `role: ADMIN`) recebia 200 de toda a API financeira em produção. Agora o cookie é
  `v1.<payload>.<HMAC-SHA256>` com validade de 7 dias (`src/lib/session-token-edge.ts` +
  `session-token.ts`); cookie inventado, alterado ou vencido = 401 (API) / redirect (página).
  Segredo: `SESSION_SECRET` se existir, senão derivado da `DATABASE_URL`; sem nenhum dos dois
  em produção, falha fechado. **O middleware roda no Edge: não pode importar `node:crypto`/
  `Buffer`** — a parte Edge usa só Web Crypto; as rotas de API usam a parte Node (mesma conta).
  Testar sempre com `next build` + `curl` com cookie inventado antes de subir mudança de auth.
  "Sair" agora chama `POST /api/auth/logout` (apaga o cookie). Pendentes de segurança: limite
  de tentativas no login, papéis além de ADMIN nas rotas e `SESSION_SECRET` dedicado na Vercel.

## Módulo Compras (checklist semanal da recepção) — criado em 15/10/2026

- Menu **Compras** (`/compras`, `src/app/(sistema)/compras/page.tsx`): abas Pedidos /
  Itens / Link da recepção. Tabelas `CompraItem`, `CompraChecklist`,
  `CompraPedidoItem`, `CompraConfig` em `src/lib/compras-db.ts` (próprio
  `ensureComprasTables`, sequencial, RLS já ligado; semeia a lista do dono na
  1ª vez — marcas WS, Mirra, Raise, Burb, Soulta, Studio + Copa).
- **Formulário público sem login:** `/compras/lista/<token>` (celular). O token
  (`CompraConfig`, 24 bytes) é a única chave; trocável na aba Link. Rotas
  públicas liberadas no `middleware.ts` só por prefixo
  (`/compras/lista/`, `/api/compras/publico/`). Nunca expõe dado financeiro.
- Item mostra "último pedido" e "N× em 90 dias" (giro) — NÃO tem estoque, de
  propósito (a recepção não conta). Item já pedido e ainda pendente aparece
  "aguardando compra" (dá pra "pedir de novo"). "Outro item" cria `CompraItem`
  com `aprovado=false` (entra no pedido; o dono aprova em Itens).
- **O aviso NÃO sai mais pela sessão do WhatsApp do sistema** (desde 20/11/2026). A lista de
  18/11 (Ana, 24 itens) foi salva mas o aviso nunca chegou: a sessão tinha caído e a falha só ia
  pro `console.error`, sem registro nem aviso. Agora o POST devolve `texto` (`src/lib/compras-aviso.ts`)
  e a tela da recepção mostra o botão **"Enviar no WhatsApp"** (`https://wa.me/?text=…`, sem número:
  quem está com o celular escolhe o contato). A tela Compras tem o mesmo botão em cada "Envio
  recente" pra reenviar. A lista continua gravada ANTES de qualquer aviso (`CompraChecklist`).
  `CompraConfig.whatsappDestino` e `/api/compras/config` ficaram sem uso.
- **Vincular ao Contas a Pagar é decisão do dono** (botão geral + modal
  Sim/Não, `POST /api/compras/vincular`): vira UM lançamento `pagar` rateado por
  tipo — revenda → 1.1.2.01.001, consumo → 1.1.2.02.011 — com `FOR UPDATE` pra
  não vincular duas vezes. Nada vira lançamento sozinho.

## Módulo Loja — fase 1 (27/11/2026; pedidos/pagamentos/cupons ainda NÃO existem)

- Admin em `/loja-admin` (`src/app/(sistema)/loja-admin/page.tsx`; item "Loja" do menu), API `/api/loja/admin/*` (só ADMIN), código em
  `src/lib/loja/` (`loja-db.ts` DDL, `estoque.ts`, `produtos.ts`, `validacao.ts`, `admin-api.ts`).
- **Estoque = livro-razão append-only (`LojaEstoqueMov`) + saldo em cache (`LojaEstoqueSaldo`) na MESMA
  transação**, com reserva de validade curta. Ordem de trava: saldo (`FOR UPDATE`) primeiro, reserva depois;
  pedido com várias variações deve travar em ordem de `variacaoId`. `LojaEstoqueMov`/`LojaAuditoria` bloqueiam
  UPDATE/DELETE/TRUNCATE por trigger. Dinheiro em centavos inteiros.
- `reservar` só aceita variação ativa de produto `ativo`, é idempotente por `pedidoId`+variação e libera as
  reservas vencidas da variação antes de checar. `consumirReserva` recusa `pedidoId` divergente e, se a reserva
  já expirou/foi liberada, devolve `semEstoque: true` — **a fase 2 DEVE tratar isso (pagou sem estoque: reservar
  de novo ou estornar), nunca ignorar**. Devolução limitada ao vendido do pedido.
- Cron diário `/api/loja/cron/expirar-reservas` (CRON_SECRET) em `vercel.json`.
- `ensureLojaTables` só aplica trigger/RLS/REVOKE se ainda não estiverem aplicados (evita trava a cada cold start).
- Fase 2 precisa gravar **snapshot de preço e SKU** no item do pedido (preço/SKU da variação mudam).
- Bug de segurança achado na revisão e corrigido: o middleware liberava QUALQUER `/api/...` terminado em
  `.js/.css/.png` sem sessão — a exceção de arquivo estático agora vale só fora de `/api/`.
- Pendentes de segurança (não feitos): reconferir `User.ativo/role` no banco nas escritas da Loja (sessão de
  7 dias sem revogação), limite de tentativas no login, remover o login de dev com senha fixa em produção,
  `SESSION_SECRET` dedicado, checagem de `Origin` nas escritas, limite de reservas por IP na loja pública.

## Módulo Loja — fase 2: pedido + Pix Sicoob (30/11/2026; checkout AINDA NÃO ligado ao público)

- Vitrine pública em **`/loja`** (painel de gestão em `/loja-admin`; `/comprar/*` redireciona para `/loja/*`). Aba "Vendas no site" no admin.
- Fluxo (`src/lib/loja/pedidos.ts`): checkout valida → grava pedido+itens+pagamento `criando` numa transação
  (limites por IP e teto de abertos conferidos ali dentro, sob `pg_advisory_xact_lock`) → reserva estoque (20 min)
  → cria a cobrança Pix (15 min) → `pendente`. Falha em qualquer passo cancela o pedido e devolve a reserva.
  Preço SEMPRE do banco; item guarda snapshot de nome/SKU/preço. CPF cifrado (AES-GCM, AAD = id do pedido).
- **Pagamento só é confirmado re-consultando o Sicoob** (`confirmarPagamentoPorTxid`): webhook forjado/duplicado não
  paga pedido. Webhook: `/api/loja/webhooks/sicoob-pix?key=LOJA_PIX_WEBHOOK_SECRET` (sem a variável, recusa tudo).
  Evento bruto gravado antes de processar (`LojaWebhookEvento`, chave única). O polling da página de status e o
  cron também confirmam/expiram — o webhook não é a única via.
- Pagamento tardio (pedido expirado/cancelado): reserva de novo e baixa; sem estoque → `pago_sem_estoque` (aparece em
  destaque no admin; ação "reprocessar" após repor estoque, ou "reembolsado"). Reembolso EXIGE decidir se devolve ao
  estoque (devolve só o vendido do pedido, pelo livro-razão). O reembolso do Pix em si é feito no app do banco.
- Rotas públicas liberadas no middleware por lista EXATA (`/loja`, `/loja/*`, `/api/loja/publico/checkout`,
  `/api/loja/publico/pedido/<n>`, `/api/loja/webhooks/sicoob-pix`); o resto de `/api/loja/**` exige sessão/CRON_SECRET.
- **Falta configurar na Vercel antes de ligar:** `LOJA_PIX_WEBHOOK_SECRET`, `LOJA_DADOS_KEY` (obrigatória em
  produção: sem ela o checkout falha fechado), `CRON_SECRET` (já existe). Chave Pix: campo na aba "Vendas no site".
  Registrar o webhook no Sicoob (PUT /pix/api/v2/webhook/{chave}) só com ok do dono. Fazer 1 compra real de baixo
  valor + reembolso antes de abrir ao público.
- Pendências conhecidas: cron é diário (Vercel Hobby) — pedido vencido é expirado também na abertura da página de
  status; devoluções de Pix (`devolucoes[]`) não são lidas; pedido cancelado pelo admin e pago depois volta a `pago`;
  CAPTCHA no checkout; mensagens de erro públicas ainda genéricas só em parte; fase 6 = integrar ao financeiro
  (receita "Vendas Produtos – Loja Online", NÃO cair na regra de "Venda de Serviços"; taxa MP é despesa à parte).
- Cliente Pix: `src/lib/bank/sicoob-pix-client.ts` (valida o certificado do servidor, ao contrário do cliente de extrato
  que usa `rejectUnauthorized:false`; token em cache em memória).

## Módulo Loja — fase 3: vitrine pública `/loja` (30/11/2026)

- Páginas: `/loja` (home da loja), `/loja/[slug]` (produto + checkout, `ProdutoView.tsx`), `/loja/pedidos` (Meus pedidos),
  `/loja/pedido/[numero]` (QR Pix + copia e cola, contador, consulta a cada 4 s só enquanto aguarda). O token do
  pedido vai em `#t=` (fragmento, não chega ao servidor), é guardado em `localStorage` e removido da barra de endereço.
- Leitura pública em `src/lib/loja/vitrine.ts`: só produto `ativo`/variação ativa; NUNCA expõe custo, SKU nem estoque
  exato (só disponível, "poucas" e máximo 10 por compra). Estilo editorial escuro escopado em `.lp` (`comprar.css`).
- `noindex` ligado no layout enquanto a loja não é divulgada — TROCAR ao lançar. Slugs `pedido` e `pedidos` são reservados. Imagens/arquivos estáticos da loja ficam em `public/loja/img/`.
- **Endereço final = `studiotblack.com.br/loja`** (decisão de 01/12/2026): o SITE (Nuxt, repositório `SiteTblack`) repassa por rewrite no `vercel.json` dele `/loja`, `/loja/:path*`, `/api/loja/:path*` e `/_next/:path*` para `https://studiotblack.vercel.app`. A loja não usa cookies; o painel (`/loja-admin`) continua só em `studiotblack.vercel.app`. VERIFICAR após o rewrite: o IP real do cliente chega em `x-forwarded-for` (o limite de pedidos por IP depende disso; se todos caírem no mesmo IP, o limite de 5 pedidos/10 min vira global).
- `NEXT_PUBLIC_LOJA_WHATSAPP` (opcional, só dígitos com DDI) liga o botão "Falar no WhatsApp"; sem ela o botão some.
- **Cuidado ao testar localmente:** o `.env` local aponta para o banco de PRODUÇÃO. Produto `ativo` criado para teste
  aparece na loja real; use gateway simulado (nunca o Sicoob) e apague tudo depois (o livro-razão exige desligar o trigger).
- Falta: produto real (nome, preço, fotos), 1 compra real de baixo valor + reembolso, tirar o `noindex`, link no site.

## Site do studio e apresentação (outros entregáveis)

- **Site NO AR (desde 13/10/2026):** `https://www.studiotblack.com.br`. O trabalho
  no site é tocado pelo dono em OUTRA conversa/sessão do Claude; aqui só vale
  como contexto (ex.: o agendamento do site aponta para o AppBarber).
- **Site (repositório separado, do Yoji):** `github.com/yoji-kojio/studio-tblack`,
  privado, landing page Nuxt 4 + Nuxt UI + Tailwind 4, publicada na Vercel
  (`studio-tblack.vercel.app`, agora também no domínio acima). Clone local em
  `C:\Users\USER\.gemini\antigravity\scratch\studio-tblack` (a `main` publica o
  site: trabalhar em BRANCH + PR, nunca direto na `main`, e só mesclar com o ok
  do dono). Tem `CLAUDE.md` próprio com regras de SEO e design (tema escuro
  permanente, cores só por token, NAP só em `app/data/business.ts`) — LER ANTES
  de mexer. O acesso usa o mesmo login do GitHub da conta do studio.
- **Apresentação gerencial de setembro/2026** (Artifact "Slides", privado):
  `https://claude.ai/artifact/7cTJ61cHkvJdaPiaGQTrh1`, 16 slides, estilo do site
  (bronze `#edbd9a` sobre `#131312`, Bodoni Moda + Hanken Grotesk). Números reais
  do sistema; compara agosto × setembro. A meta de R$ 100 mil de dezembro do
  relatório anterior (Jan–Jul, Nibo) usava outra base de medição (julho = R$ 46,7
  mil contra R$ 66,6 mil no sistema atual) — não comparar direto, recalibrar.
- **Login do sistema:** `admin@admin.com.br`. A senha foi redefinida em 01/10 pelo
  dono (hash bcrypt `$2a$10$…` via `extensions.crypt(..., gen_salt('bf',10))` no
  SQL Editor). NÃO guardar senha em arquivo; para redefinir, rodar o `UPDATE
  "User"` com `crypt` no Supabase (o dono escolhe a senha).

## Aprendizados da conciliação de 03–06/11/2026

- **O botão "Sincronizar" da tela puxa só o mês corrente** (a trava de "mês anterior nos
  primeiros 7 dias" só vale pro cron, sem `mes` no body). Em 03/11 ficaram de fora 23–31/10
  (76 transações, inclusive R$ 3.034,68 e o aluguel). Antes de fechar um mês, rodar também o
  mês anterior (`POST sincronizar-sicoob` com `{mes, ano}`; roda local com `NextRequest`).
- **Pagamento de comissão/VT/aluguel que o sync não casa com o lembrete vira lançamento NOVO**
  (valor fora da tolerância ou data > 15 dias) e o lembrete fica aberto = despesa em dobro no
  DRE. Conferir sempre depois do sync: lembretes "Comissão — X" em aberto com lançamento novo
  do mesmo contato no mesmo dia. Correção: mover `Baixa` e `TransacaoBancariaImportada` pro
  lembrete, ajustar `valor`/`valorPago`, apagar o duplicado e chamar `gerarProximaOcorrencia`
  (passar o valor-base do lembrete) — assim nasce o lembrete do mês seguinte.
- **Comissão é paga no 5º dia útil do mês seguinte** e o lembrete de "novembro" (venc. ~09/11)
  É o pagamento do trabalho de outubro. Salário da recepção (Clara, Ana Clara) também vence no
  5º dia útil; VT segue dia 30. Salário é sempre R$ 800; qualquer outro Pix pra elas é VT
  (categoria Benefício para Funcionários) e baixa o lembrete de VT (valor ajustado à soma).
- **Dois Pix de mesmo valor pra pessoas diferentes (ex.: 800 pra Clara e 800 pra Ana Clara)
  podem ser conciliados trocados.** O `textoOcr` do comprovante do WhatsApp (nome do
  recebedor + hora) é a verdade pra desfazer a troca.
- **Linha "agendada" do Sicoob duplica o pagamento:** a linha futura (id próprio) é importada
  dias antes e a executada chega depois com id novo (faxina R$ 150 de 28/10). Marcar a antiga
  como `ignorado` (não apagar a linha — o id voltaria no próximo sync) e apagar o lançamento dela.
- **Devolução de Pix ("CRÉDITO DEVOLUÇÃO PIX") e entrada do próprio dono** (CPF do Tiago) não
  são venda: o sync agora manda a devolução pra Estorno de Despesas (1.1.2.02.039) e deixa a
  entrada do Tiago pendente. Dinheiro do dono que volta = estorno da despesa que ele pagou.
- **Aluguel:** boleto de R$ 7.002,50 (DÉB.TIT.COMPE, ~dia 26 todo mês), categoria Alugueis
  Imoveis; não tem lembrete automático confiável — conferir se o do mês existe.
- WhatsApp ficou fora do ar de 22/10 a 04/11: comprovantes desse período não existem e não
  dá pra recuperar. Pix sem comprovante só se identifica perguntando ao dono (app do Sicoob
  mostra o nome completo do favorecido).
- Convenções do dono (Nov/2026): curso/treinamento do Tiago e hotel → Treinamentos (favorecido
  "G4"); Google Ads → contato "Meta Ads / Google Ads", Patrocínios; lembrancinhas/canecas →
  Brindes; tapete (parcelado) → Compras de Ativo Imobilizado; auxiliar de cabelo (Maria) e
  maquiadora → Prestadores de Serviço; lavagem de toalhas → Prestadores de Serviço.

## Estado e pendências (13/10/2026)

- **DRE de setembro/2026 (com as regras atuais):** receita R$ 61.704 (serviços
  55.689 + produtos 6.065), margem de contribuição 68,6%, resultado operacional
  R$ 2.039 (3,3%, já depois de R$ 5.128 de pró-labore; R$ 7,2 mil antes dele).
  Ponto de equilíbrio ≈ R$ 58,7 mil (folga de 4,8%). Caixa depois de dívidas e
  obras (sem RDC e aporte): −R$ 5,9 mil; amortização de empréstimo R$ 6,6 mil/mês
  (R$ 18,2 mil no 3º trimestre). Marketing R$ 3.042 (4,9%), CAC ≈ R$ 19.
- Julho está INCOMPLETO no sistema (comissões R$ 7 mil e pró-labore R$ 529
  destoam; faltam 10 linhas do AppBarber, R$ 1.145) — não usar como referência.
  Comparação confiável de lucro: agosto × setembro.
- **Fila zerada em 13/10:** WhatsApp 0 pendentes (os 14 comprovantes só com
  legenda foram resolvidos/ignorados por decisão do dono: tudo Alimentação,
  exceto Caio = Marketing; padaria R$ 28 → Alimentação); banco 2026 só com 2
  pendentes — R$ 122,57 boleto de 13/10 (quitado, beneficiário desconhecido;
  conferir no app do Sicoob, pode ser pagamento em duplicidade do "Pagamento
  imposto" de 08/10) e R$ 2.563,59 AGENDADO para 22/10 (fatura do cartão;
  não conciliar antes de acontecer). R$ 250 (08/09), R$ 2,50 (25/09) e
  R$ 1.385,94 (06/01) foram IGNORADOS por decisão do dono.
- Categorizados na auditoria de 13/10: "Fornecedor Fernando" R$ 250 → Uso e
  Consumo; "Pagamento imposto" R$ 122,57 → Simples Nacional (palpites, conferir).
  Lançamentos 2026 sem categoria: 0.
- **Aguardando o dono:** autorização para importar jul/ago do arquivo de
  comissões (traz dinheiro e a quebra cartão × PIX desses meses; NÃO importar
  setembro dele); lista de compras do cartão de setembro e outubro (acumulado:
  set R$ 1.007,14, out/nov R$ 702,69 por mês; fatura de 22/09 R$ 661,58 já como
  Cartão de Crédito); origem dos R$ 468,35 de 30/09 (possível transferência da
  Maria Justa de R$ 468 em 01/10, "só veio no crédito"); o que são as entradas de
  agosto da Adriana Francisca (R$ 1.500 e R$ 830) e do próprio CNPJ (R$ 1.078),
  que podem inflar a receita de agosto em até R$ 3,4 mil; rodar o SQL de RLS no
  Supabase (alerta de segurança de 03/10; conferir depois); decidir se as 4
  compras da Padaria Pão de Queijo de jul–set (R$ 432, em Benefício) passam a
  Alimentação.
- Dados de 2025 (≈260 saídas bancárias pendentes, R$ 94,5 mil) são IGNORADOS por
  decisão do dono: o foco é 2026.
- Pós-mortem de antes de 06/10 está em `CONTEXTO-ANTERIOR.md` (arquivo do dono,
  fora do git) e nas memórias do Claude.
