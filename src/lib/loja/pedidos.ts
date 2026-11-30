import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Sql } from "@/lib/financeiro-db";
import { auditar } from "@/lib/loja/loja-db";
import { consumirReserva, EstoqueError, liberarReserva, registrarDevolucao, reservar } from "@/lib/loja/estoque";
import type { Ator } from "@/lib/loja/estoque";
import { lerConfig } from "@/lib/loja/pix";
import type { GatewayPix } from "@/lib/loja/pix";
import { cifrar, sha256 } from "@/lib/loja/dados-pessoais";
import * as v from "@/lib/loja/validacao";
import { ErroHttp } from "@/lib/loja/validacao";
import { SicoobPixClient } from "@/lib/bank/sicoob-pix-client";

// Pedido da loja + pagamento Pix. Regras:
//  • o preço NUNCA vem do navegador: é lido da variação no servidor e copiado (snapshot) para o item;
//  • o estoque é RESERVADO antes de gerar o Pix (reserva 20 min; o Pix vale 15);
//  • pagamento só é dado como pago depois de CONSULTAR o Sicoob (o webhook sozinho não basta);
//  • tudo aqui é idempotente: webhook repetido, polling e cron podem rodar ao mesmo tempo.
export const PEDIDO_MINUTOS = 15;
const RESERVA_MINUTOS = 20;
const TOLERANCIA_EXPIRAR_MIN = 5; // espera o webhook atrasado antes de dar o pedido como expirado
const MAX_ITENS = 5;
const MAX_QTD_POR_ITEM = 10;
const MAX_PEDIDOS_POR_IP_10MIN = 5;
const MAX_ABERTOS_GLOBAL = 200;

export type StatusPedido = "aguardando_pagamento" | "pago" | "expirado" | "cancelado" | "pago_sem_estoque" | "reembolsado";

// ── Criação ────────────────────────────────────────────────────────────────

export async function criarPedido(sql: Sql, gw: GatewayPix, body: Record<string, unknown>, ctx: { ip?: string | null } = {}) {
  // validação (tudo hostil)
  const brutos = body.itens;
  if (!Array.isArray(brutos) || brutos.length < 1 || brutos.length > MAX_ITENS) throw new v.ErroValidacao("itens", `itens: informe de 1 a ${MAX_ITENS} produtos.`);
  const pedidos = brutos.map((i: any) => ({ variacaoId: v.texto(i?.variacaoId, "variacaoId", 1, 64), qtd: v.inteiro(i?.qtd, "quantidade", 1, MAX_QTD_POR_ITEM) }));
  if (new Set(pedidos.map((p) => p.variacaoId)).size !== pedidos.length) throw new v.ErroValidacao("itens", "itens: produto repetido.");
  const c: any = body.cliente ?? {};
  const cliente = {
    nome: v.texto(c.nome, "nome", 5, 120),
    cpf: v.cpf(c.cpf),
    email: v.email(c.email),
    telefone: v.telefone(c.telefone),
    observacao: v.textoOpcional(c.observacao, "observação", 300),
  };
  if (!cliente.nome.includes(" ")) throw new v.ErroValidacao("nome", "Informe nome e sobrenome.");

  await gw.verificarConfiguracao?.(); // sem Pix configurado: falha ANTES de gravar/reservar qualquer coisa
  // IP só vale se tiver cara de IP; sem ele, todos caem no mesmo balde (nunca fica sem limite)
  const ip = ctx.ip && /^[0-9a-fA-F:.]{3,45}$/.test(ctx.ip) ? ctx.ip : null;
  const ipHash = sha256(`ip|${ip ?? "desconhecido"}`);

  // preço e disponibilidade lidos do banco
  const ids = pedidos.map((p) => p.variacaoId);
  const vars = await sql`
    SELECT va.id, va.sku, va.rotulo, va."precoCentavos", va.ativo, pr.nome, pr.status
    FROM "LojaVariacao" va JOIN "LojaProduto" pr ON pr.id = va."produtoId" WHERE va.id = ANY(${ids})
  `;
  const porId = new Map<string, any>(vars.map((x: any) => [x.id, x]));
  const itens = pedidos
    .map((p) => {
      const x = porId.get(p.variacaoId);
      if (!x || !x.ativo || x.status !== "ativo") throw new ErroHttp(409, "Um dos produtos não está mais disponível.");
      return { variacaoId: p.variacaoId, qtd: p.qtd, sku: x.sku as string, nome: x.nome as string, rotulo: x.rotulo as string, precoCentavos: Number(x.precoCentavos) };
    })
    .sort((a, b) => (a.variacaoId < b.variacaoId ? -1 : 1)); // ordem fixa de trava
  const total = itens.reduce((s, i) => s + i.precoCentavos * i.qtd, 0);
  if (total <= 0 || total > 100_000_000) throw new v.ErroValidacao("itens", "Total inválido.");

  // 1) grava o pedido (limites conferidos DENTRO da mesma transação, sob trava: sem corrida entre requisições)
  const pedidoId = randomUUID();
  const token = randomBytes(24).toString("base64url");
  const txid = SicoobPixClient.gerarTxid();
  const numero: number = await sql.begin(async (tx: any) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('loja-checkout'))`;
    const [r] = await tx`SELECT COUNT(*)::int AS n FROM "LojaPedido" WHERE "ipHash" = ${ipHash} AND "criadoEm" > NOW() - interval '10 minutes'`;
    if (r.n >= MAX_PEDIDOS_POR_IP_10MIN) throw new ErroHttp(429, "Muitas tentativas. Aguarde alguns minutos e tente de novo.");
    // só conta pedido ainda dentro do prazo (abandonado vencido não trava a loja)
    const [abertos] = await tx`SELECT COUNT(*)::int AS n FROM "LojaPedido" WHERE status = 'aguardando_pagamento' AND "expiraEm" > NOW()`;
    if (abertos.n >= MAX_ABERTOS_GLOBAL) throw new ErroHttp(429, "Loja com muitos pedidos em andamento. Tente em alguns minutos.");
    const [p] = await tx`
      INSERT INTO "LojaPedido" (id, "tokenHash", "clienteNome", "clienteEmail", "clienteTelefone", "clienteCpfCifrado", "clienteCpfFinal", observacao,
                                "subtotalCentavos", "totalCentavos", "ipHash", "expiraEm")
      VALUES (${pedidoId}, ${sha256(token)}, ${cliente.nome}, ${cliente.email}, ${cliente.telefone}, ${cifrar(cliente.cpf, pedidoId)}, ${cliente.cpf.slice(-2)}, ${cliente.observacao},
              ${total}, ${total}, ${ipHash}, NOW() + make_interval(mins => ${PEDIDO_MINUTOS}))
      RETURNING numero
    `;
    for (const i of itens) {
      await tx`
        INSERT INTO "LojaPedidoItem" ("pedidoId", "variacaoId", sku, nome, rotulo, "precoCentavos", qtd)
        VALUES (${pedidoId}, ${i.variacaoId}, ${i.sku}, ${i.nome}, ${i.rotulo}, ${i.precoCentavos}, ${i.qtd})
      `;
    }
    // o pagamento nasce ANTES de falar com o Sicoob: se a resposta se perder, o txid já está registrado
    await tx`INSERT INTO "LojaPagamento" ("pedidoId", txid, status, "valorCentavos") VALUES (${pedidoId}, ${txid}, 'criando', ${total})`;
    await auditar(tx, { entidade: "pedido", entidadeId: pedidoId, acao: "criar", depois: { totalCentavos: total, itens: itens.length }, ator: "cliente", ip });
    return Number(p.numero);
  });

  // 2) reserva o estoque (ordem fixa); se faltar em algum item, cancela o pedido e devolve o que já reservou
  try {
    for (const i of itens) {
      const r = await reservar(sql, { variacaoId: i.variacaoId, qtd: i.qtd, ttlMinutos: RESERVA_MINUTOS, pedidoId });
      await sql`UPDATE "LojaPedidoItem" SET "reservaId" = ${r.reservaId} WHERE "pedidoId" = ${pedidoId} AND "variacaoId" = ${i.variacaoId}`;
    }
  } catch (e) {
    await cancelarInterno(sql, pedidoId, "Estoque indisponível", { ator: "sistema" }, "falhou");
    if (e instanceof EstoqueError && (e.code === "ESTOQUE_INSUFICIENTE" || e.code === "VARIACAO_INDISPONIVEL")) throw new ErroHttp(409, "Estoque insuficiente para este pedido.");
    throw e;
  }

  try {
    const cob = await gw.criarCobranca(txid, {
      valorCentavos: total,
      nome: cliente.nome,
      cpf: cliente.cpf,
      descricao: `Studio T'Black - pedido ${numero}`,
      expiracaoSegundos: PEDIDO_MINUTOS * 60,
    });
    await sql`UPDATE "LojaPagamento" SET status = 'pendente', "pixCopiaECola" = ${cob.pixCopiaECola}, "locId" = ${cob.locId ?? null} WHERE txid = ${txid}`;
    const [ped] = await sql`SELECT "expiraEm" FROM "LojaPedido" WHERE id = ${pedidoId}`;
    return { numero, token, total, pix: { copiaECola: cob.pixCopiaECola, expiraEm: ped.expiraEm as Date } };
  } catch (e) {
    console.error("[loja] falha ao gerar Pix:", (e as any)?.code ?? "", (e as Error)?.message ?? "");
    await cancelarInterno(sql, pedidoId, "Falha ao gerar o Pix", { ator: "sistema" }, "falhou");
    if (e instanceof ErroHttp) throw e;
    throw new ErroHttp(502, "Não foi possível gerar o Pix agora. Tente de novo em instantes.");
  }
}

// ── Cancelamento e expiração ───────────────────────────────────────────────

async function cancelarInterno(sql: Sql, pedidoId: string, motivo: string, a: Ator, statusPagamento: "falhou" | "cancelado" | "expirado", statusPedido: "cancelado" | "expirado" = "cancelado") {
  const itens = await sql`SELECT "reservaId" FROM "LojaPedidoItem" WHERE "pedidoId" = ${pedidoId} ORDER BY "variacaoId"`;
  const r = await sql.begin(async (tx: any) => {
    const [p] = await tx`UPDATE "LojaPedido" SET status = ${statusPedido}, "atualizadoEm" = NOW() WHERE id = ${pedidoId} AND status = 'aguardando_pagamento' RETURNING id`;
    if (!p) return false; // já pago/cancelado: não mexe
    await tx`UPDATE "LojaPagamento" SET status = ${statusPagamento} WHERE "pedidoId" = ${pedidoId} AND status IN ('criando','pendente')`;
    await auditar(tx, { entidade: "pedido", entidadeId: pedidoId, acao: statusPedido, depois: { motivo }, ator: a.ator, ip: a.ip });
    return true;
  });
  if (r) for (const i of itens) if (i.reservaId) await liberarReserva(sql, i.reservaId, { motivo }).catch(() => {});
  return r;
}

export async function cancelarPedido(sql: Sql, pedidoId: string, motivo: string, a: Ator) {
  return cancelarInterno(sql, pedidoId, motivo, a, "cancelado");
}

// ── Confirmação de pagamento ───────────────────────────────────────────────

// Consulta o Sicoob e, se a cobrança está CONCLUÍDA com valor suficiente, confirma o pedido.
// Pode ser chamada de qualquer lugar, quantas vezes for: só o primeiro efeito conta.
export async function confirmarPagamentoPorTxid(sql: Sql, gw: GatewayPix, txid: string): Promise<{ ok: boolean; motivo?: string }> {
  const [pg] = await sql`SELECT id, "pedidoId", status, "valorCentavos" FROM "LojaPagamento" WHERE txid = ${txid}`;
  if (!pg) return { ok: false, motivo: "txid_desconhecido" };
  if (pg.status === "pago") {
    await finalizarPedidoPago(sql, pg.pedidoId); // garante que um processamento interrompido seja completado
    return { ok: true, motivo: "ja_confirmado" };
  }
  await sql`UPDATE "LojaPagamento" SET "ultimaConsultaEm" = NOW() WHERE id = ${pg.id}`; // antes da chamada: segura consultas concorrentes
  const cob = await gw.consultarCobranca(txid);
  if (cob.status !== "CONCLUIDA" || cob.pagamentos.length === 0) return { ok: false, motivo: "nao_concluida" };
  const pago = cob.pagamentos.reduce((s, p) => s + p.valorCentavos, 0);
  if (!Number.isFinite(pago) || pago < Number(pg.valorCentavos)) {
    await auditar(sql, { entidade: "pagamento", entidadeId: pg.id, acao: "valor_insuficiente", depois: { esperado: pg.valorCentavos, recebido: pago }, ator: "sistema" });
    return { ok: false, motivo: "valor_insuficiente" };
  }
  const e2e = cob.pagamentos[0].endToEndId;
  const marcado = await sql`
    UPDATE "LojaPagamento" SET status = 'pago', "endToEndId" = ${e2e}, "valorPagoCentavos" = ${pago}, "pagoEm" = NOW()
    WHERE id = ${pg.id} AND status <> 'pago' RETURNING id
  `;
  if (marcado.length > 0) {
    await auditar(sql, { entidade: "pagamento", entidadeId: pg.id, acao: "pago", depois: { endToEndId: e2e, valorPagoCentavos: pago, pedidoId: pg.pedidoId }, ator: "sicoob" });
  }
  await finalizarPedidoPago(sql, pg.pedidoId);
  return { ok: true };
}

// Baixa o estoque do pedido pago. Se a reserva já venceu, tenta reservar de novo; se não houver
// estoque, o pedido vira `pago_sem_estoque` (precisa de ação humana: entregar depois ou reembolsar).
export async function finalizarPedidoPago(sql: Sql, pedidoId: string) {
  const itens = await sql`SELECT id, "variacaoId", "reservaId", qtd FROM "LojaPedidoItem" WHERE "pedidoId" = ${pedidoId} ORDER BY "variacaoId"`;
  let falta = false;
  for (const i of itens) {
    try {
      let r = await consumirReserva(sql, i.reservaId, { pedidoId, ator: "pix" });
      if (!r.consumida && r.semEstoque) {
        try {
          const nova = await reservar(sql, { variacaoId: i.variacaoId, qtd: Number(i.qtd), ttlMinutos: 5, pedidoId });
          await sql`UPDATE "LojaPedidoItem" SET "reservaId" = ${nova.reservaId} WHERE id = ${i.id}`;
          r = await consumirReserva(sql, nova.reservaId, { pedidoId, ator: "pix" });
        } catch {
          falta = true;
        }
        if (!r.consumida && r.status !== "consumida") falta = true;
      }
    } catch (e) {
      // item com problema (reserva inexistente etc.) não pode deixar o pedido pago "pela metade" sem registro
      falta = true;
      console.error("[loja] finalizar item:", (e as any)?.code ?? "", (e as Error)?.message ?? "");
    }
  }
  const novoStatus: StatusPedido = falta ? "pago_sem_estoque" : "pago";
  const [u] = await sql`
    UPDATE "LojaPedido" SET status = ${novoStatus}, "pagoEm" = COALESCE("pagoEm", NOW()), "atualizadoEm" = NOW()
    WHERE id = ${pedidoId} AND status IN ('aguardando_pagamento','expirado','cancelado','pago_sem_estoque') RETURNING id
  `;
  if (u) await auditar(sql, { entidade: "pedido", entidadeId: pedidoId, acao: novoStatus, ator: "sistema" });
  if (!u && falta) console.error("[loja] pedido pago com item sem estoque e já finalizado:", pedidoId);
  return novoStatus;
}

// ── Webhook ────────────────────────────────────────────────────────────────

// O evento bruto é gravado ANTES de qualquer processamento e a confirmação sempre re-consulta o Sicoob:
// um webhook forjado ou duplicado não consegue dar pedido como pago.
export async function processarWebhookPix(sql: Sql, gw: GatewayPix, corpo: unknown): Promise<{ recebidos: number }> {
  const lista: any[] = Array.isArray((corpo as any)?.pix) ? (corpo as any).pix : [];
  let recebidos = 0;
  for (const n of lista.slice(0, 50)) {
    const txid = typeof n?.txid === "string" ? n.txid : "";
    if (!/^[A-Za-z0-9]{26,35}$/.test(txid)) continue;
    recebidos++;
    const chave = `${txid}:${typeof n?.endToEndId === "string" ? n.endToEndId : ""}`;
    const [ev] = await sql`
      INSERT INTO "LojaWebhookEvento" (provedor, "chaveEvento", corpo) VALUES ('sicoob', ${chave}, ${sql.json(n)})
      ON CONFLICT (provedor, "chaveEvento") DO NOTHING RETURNING id
    `;
    const id = ev?.id ?? (await sql`SELECT id, processado FROM "LojaWebhookEvento" WHERE provedor = 'sicoob' AND "chaveEvento" = ${chave}`).find((x: any) => !x.processado)?.id;
    if (!id) continue; // já processado antes
    try {
      const r = await confirmarPagamentoPorTxid(sql, gw, txid);
      await sql`UPDATE "LojaWebhookEvento" SET processado = ${r.ok || r.motivo === "txid_desconhecido"}, resultado = ${r.ok ? "confirmado" : r.motivo ?? "ignorado"}, "processadoEm" = NOW() WHERE id = ${id}`;
    } catch (e) {
      await sql`UPDATE "LojaWebhookEvento" SET resultado = ${"erro: " + String((e as Error)?.message ?? "").slice(0, 200)} WHERE id = ${id}`;
    }
  }
  return { recebidos };
}

// ── Rotina (cron/botão): confirma Pix pagos que o webhook perdeu e expira o que venceu ──

export async function reconciliarPedidos(sql: Sql, gw: GatewayPix): Promise<{ confirmados: number; expirados: number; erros: number }> {
  let confirmados = 0, expirados = 0, erros = 0;
  const abertos = await sql`
    SELECT p.id, p."expiraEm", g.txid FROM "LojaPedido" p JOIN "LojaPagamento" g ON g."pedidoId" = p.id
    WHERE p.status = 'aguardando_pagamento' AND g.status IN ('criando','pendente')
    ORDER BY p."criadoEm" LIMIT 100
  `;
  for (const p of abertos) {
    let pago = false;
    try {
      pago = (await confirmarPagamentoPorTxid(sql, gw, p.txid)).ok;
    } catch (e) {
      // o Sicoob pode responder erro (ex.: 404 de cobrança que nunca chegou a ser criada): isso NÃO pode
      // deixar o pedido preso — se já venceu, expira mesmo assim (o passo D7 abaixo recupera pagamento tardio).
      erros++;
      console.error("[loja] reconciliar:", (e as any)?.code ?? "", (e as Error)?.message ?? "");
    }
    if (pago) { confirmados++; continue; }
    try {
      const vencido = new Date(p.expiraEm).getTime() + TOLERANCIA_EXPIRAR_MIN * 60_000 < Date.now();
      if (vencido && (await cancelarInterno(sql, p.id, "Pix não pago no prazo", { ator: "sistema" }, "expirado", "expirado"))) expirados++;
    } catch (e) {
      erros++;
      console.error("[loja] expirar:", (e as any)?.code ?? "", (e as Error)?.message ?? "");
    }
  }

  // Pix pago DEPOIS de o pedido ser cancelado/expirado (webhook perdido): reconfere as últimas 24 h
  const tardios = await sql`
    SELECT g.txid FROM "LojaPagamento" g JOIN "LojaPedido" p ON p.id = g."pedidoId"
    WHERE g.status IN ('expirado','cancelado') AND p.status IN ('expirado','cancelado')
      AND g."criadoEm" > NOW() - interval '24 hours'
      AND (g."ultimaConsultaEm" IS NULL OR g."ultimaConsultaEm" < NOW() - interval '1 hour')
    ORDER BY g."criadoEm" LIMIT 30
  `;
  for (const g of tardios) {
    try { if ((await confirmarPagamentoPorTxid(sql, gw, g.txid)).ok) confirmados++; }
    catch (e) { erros++; console.error("[loja] reconferir tardio:", (e as Error)?.message ?? ""); }
  }

  // pagamentos já marcados como pagos cujo pedido ficou pela metade (processo interrompido)
  const meio = await sql`
    SELECT g."pedidoId" FROM "LojaPagamento" g JOIN "LojaPedido" p ON p.id = g."pedidoId"
    WHERE g.status = 'pago' AND p.status IN ('aguardando_pagamento','expirado','cancelado') ORDER BY g."criadoEm" LIMIT 50
  `;
  for (const m of meio) {
    try { await finalizarPedidoPago(sql, m.pedidoId); confirmados++; }
    catch (e) { erros++; console.error("[loja] finalizar meio:", (e as Error)?.message ?? ""); } // um pedido ruim não derruba os outros
  }
  return { confirmados, expirados, erros };
}

// ── Consultas ──────────────────────────────────────────────────────────────

// Página pública de status: exige o token entregue ao cliente. Ao abrir, confere o Sicoob (no máx. 1x a cada 5s).
export async function obterPedidoPublico(sql: Sql, gw: GatewayPix, numero: unknown, token: unknown) {
  const n = typeof numero === "string" && /^\d{1,12}$/.test(numero) ? Number(numero) : NaN;
  if (!Number.isSafeInteger(n) || typeof token !== "string" || token.length < 20 || token.length > 80) return null;
  const [p] = await sql`SELECT * FROM "LojaPedido" WHERE numero = ${n}`;
  const a = Buffer.from(sha256(token));
  const b = Buffer.from(p?.tokenHash ?? "0".repeat(64));
  if (!p || a.length !== b.length || !timingSafeEqual(a, b)) return null;

  if (p.status === "aguardando_pagamento") {
    const [g] = await sql`SELECT txid, status, "ultimaConsultaEm" FROM "LojaPagamento" WHERE "pedidoId" = ${p.id} ORDER BY "criadoEm" DESC LIMIT 1`;
    if (g && (g.status === "pendente" || g.status === "criando") && (!g.ultimaConsultaEm || Date.now() - new Date(g.ultimaConsultaEm).getTime() > 5000)) {
      await confirmarPagamentoPorTxid(sql, gw, g.txid).catch(() => {});
    }
    // pedido vencido (+tolerância) e ainda não pago: expira aqui mesmo, sem esperar o cron diário
    if (new Date(p.expiraEm).getTime() + TOLERANCIA_EXPIRAR_MIN * 60_000 < Date.now()) {
      await cancelarInterno(sql, p.id, "Pix não pago no prazo", { ator: "sistema" }, "expirado", "expirado").catch(() => {});
    }
  }
  const [atual] = await sql`SELECT status, "pagoEm", "expiraEm" FROM "LojaPedido" WHERE id = ${p.id}`;
  const itens = await sql`SELECT nome, rotulo, qtd, "precoCentavos" FROM "LojaPedidoItem" WHERE "pedidoId" = ${p.id} ORDER BY "variacaoId"`;
  const [g2] = await sql`SELECT "pixCopiaECola" FROM "LojaPagamento" WHERE "pedidoId" = ${p.id} ORDER BY "criadoEm" DESC LIMIT 1`;
  return {
    numero: Number(p.numero),
    status: atual.status as StatusPedido,
    totalCentavos: Number(p.totalCentavos),
    itens: itens.map((i: any) => ({ nome: i.nome, rotulo: i.rotulo, qtd: Number(i.qtd), precoCentavos: Number(i.precoCentavos) })),
    pagoEm: atual.pagoEm as Date | null,
    expiraEm: atual.expiraEm as Date,
    pixCopiaECola: atual.status === "aguardando_pagamento" ? (g2?.pixCopiaECola ?? null) : null,
    whatsapp: await lerConfig(sql, "whatsapp"), // contato da loja (editável sem novo deploy)
  };
}

export async function listarPedidos(sql: Sql, filtro: { status?: string | null; limite?: number } = {}) {
  const limite = Math.min(Math.max(filtro.limite ?? 100, 1), 300);
  const status = filtro.status && filtro.status !== "todos" ? filtro.status : null;
  const pedidos = await sql`
    SELECT p.id, p.numero, p.status, p."clienteNome", p."clienteEmail", p."clienteTelefone", p."clienteCpfFinal", p.observacao,
           p."totalCentavos", p."descontoCentavos", p."cupomCodigo", p."criadoEm", p."pagoEm", p."expiraEm",
           g.status AS "pagamentoStatus", g.txid, g."endToEndId", g."valorPagoCentavos"
    FROM "LojaPedido" p
    LEFT JOIN LATERAL (SELECT * FROM "LojaPagamento" WHERE "pedidoId" = p.id ORDER BY "criadoEm" DESC LIMIT 1) g ON true
    WHERE (${status}::text IS NULL OR p.status = ${status})
    ORDER BY p."criadoEm" DESC LIMIT ${limite}
  `;
  if (pedidos.length === 0) return [];
  const ids = pedidos.map((p: any) => p.id);
  const itens = await sql`SELECT "pedidoId", sku, nome, rotulo, qtd, "precoCentavos" FROM "LojaPedidoItem" WHERE "pedidoId" = ANY(${ids}) ORDER BY "variacaoId"`;
  const porPedido = new Map<string, any[]>();
  for (const i of itens) (porPedido.get(i.pedidoId) ?? porPedido.set(i.pedidoId, []).get(i.pedidoId)!).push(i);
  return pedidos.map((p: any) => ({ ...p, numero: Number(p.numero), itens: porPedido.get(p.id) ?? [] }));
}

// Ação manual: o dono marca que reembolsou (o reembolso em si é feito no app do banco).
// `devolverEstoque`: decisão EXPLÍCITA do dono (o produto voltou para a prateleira?). Se sim, devolve ao
// estoque exatamente o que o livro-razão mostra como vendido e ainda não devolvido para este pedido.
export async function marcarReembolsado(sql: Sql, pedidoId: string, motivo: unknown, devolverEstoque: unknown, a: Ator) {
  const m = v.texto(motivo, "motivo", 3, 300);
  if (typeof devolverEstoque !== "boolean") throw new v.ErroValidacao("devolverEstoque", "Informe se o produto voltou para o estoque (sim ou não).");
  const [p] = await sql`SELECT status FROM "LojaPedido" WHERE id = ${pedidoId}`;
  if (!p || !["pago", "pago_sem_estoque"].includes(p.status)) return false;
  if (devolverEstoque) {
    const vendidos = await sql`
      SELECT "variacaoId",
             COALESCE(SUM(CASE WHEN tipo = 'venda' THEN -"deltaFisico" ELSE 0 END), 0)
           - COALESCE(SUM(CASE WHEN tipo = 'devolucao' THEN "deltaFisico" ELSE 0 END), 0) AS qtd
      FROM "LojaEstoqueMov" WHERE "pedidoId" = ${pedidoId} GROUP BY "variacaoId" ORDER BY "variacaoId"
    `;
    for (const x of vendidos) {
      if (Number(x.qtd) > 0) await registrarDevolucao(sql, { variacaoId: x.variacaoId, qtd: Number(x.qtd), pedidoId, motivo: "Reembolso do pedido", ator: a.ator, ip: a.ip });
    }
  }
  const [r] = await sql`
    UPDATE "LojaPedido" SET status = 'reembolsado', "atualizadoEm" = NOW()
    WHERE id = ${pedidoId} AND status IN ('pago_sem_estoque','pago') RETURNING id
  `;
  if (!r) return false;
  await auditar(sql, { entidade: "pedido", entidadeId: pedidoId, acao: "reembolsado", depois: { motivo: m, devolverEstoque }, ator: a.ator, ip: a.ip });
  return true;
}

// Pedido pago sem estoque: depois de repor o estoque, tenta de novo (itens já baixados são mantidos).
export async function reprocessarPedido(sql: Sql, pedidoId: string, a: Ator) {
  const [p] = await sql`SELECT status FROM "LojaPedido" WHERE id = ${pedidoId}`;
  if (!p || p.status !== "pago_sem_estoque") return null;
  const novo = await finalizarPedidoPago(sql, pedidoId);
  await auditar(sql, { entidade: "pedido", entidadeId: pedidoId, acao: "reprocessar", depois: { resultado: novo }, ator: a.ator, ip: a.ip });
  return novo;
}
