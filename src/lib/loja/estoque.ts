import type { Sql } from "@/lib/financeiro-db";
import { auditar } from "@/lib/loja/loja-db";

// Estoque da loja: livro-razão (LojaEstoqueMov, só INSERT) + saldo em cache (LojaEstoqueSaldo)
// atualizado na MESMA transação, com RESERVA de validade curta (LojaReserva).
//
// Ordem de travas, SEMPRE a mesma (evita deadlock): 1º o saldo da variação (FOR UPDATE),
// 2º a(s) reserva(s). Toda função que mexe em estoque é idempotente por estado: reservar uma
// reserva já liberada, por exemplo, não faz nada de novo.
export type CodigoErroEstoque =
  | "ESTOQUE_INSUFICIENTE"
  | "VARIACAO_INEXISTENTE"
  | "RESERVA_INEXISTENTE"
  | "QTD_INVALIDA"
  | "MOTIVO_OBRIGATORIO"
  | "AJUSTE_INVALIDO"
  | "VARIACAO_INDISPONIVEL"
  | "PEDIDO_DIVERGENTE"
  | "DEVOLUCAO_EXCEDE_VENDA";

export class EstoqueError extends Error {
  constructor(public code: CodigoErroEstoque, message: string) {
    super(message);
    this.name = "EstoqueError";
  }
}

export interface Ator {
  ator?: string | null;
  ip?: string | null;
}

const inteiroPositivo = (n: unknown) => Number.isInteger(n) && (n as number) > 0 && (n as number) <= 1_000_000;

async function travarSaldo(tx: Sql, variacaoId: string) {
  const [s] = await tx`SELECT fisico, reservado FROM "LojaEstoqueSaldo" WHERE "variacaoId" = ${variacaoId} FOR UPDATE`;
  if (!s) throw new EstoqueError("VARIACAO_INEXISTENTE", "Variação não encontrada.");
  return { fisico: Number(s.fisico), reservado: Number(s.reservado) };
}

async function mover(
  tx: Sql,
  m: { variacaoId: string; tipo: string; deltaFisico?: number; deltaReservado?: number; reservaId?: string | null; pedidoId?: string | null; motivo?: string | null } & Ator,
) {
  const df = m.deltaFisico ?? 0;
  const dr = m.deltaReservado ?? 0;
  await tx`
    INSERT INTO "LojaEstoqueMov" ("variacaoId", tipo, "deltaFisico", "deltaReservado", "reservaId", "pedidoId", motivo, ator)
    VALUES (${m.variacaoId}, ${m.tipo}, ${df}, ${dr}, ${m.reservaId ?? null}, ${m.pedidoId ?? null}, ${m.motivo ?? null}, ${m.ator ?? null})
  `;
  await tx`
    UPDATE "LojaEstoqueSaldo"
    SET fisico = fisico + ${df}, reservado = reservado + ${dr}, "updatedAt" = NOW()
    WHERE "variacaoId" = ${m.variacaoId}
  `;
}

// Libera uma reserva ativa (a trava do saldo já deve estar de posse da transação).
async function liberarInterno(tx: Sql, r: { id: string; variacaoId: string; qtd: number; pedidoId: string | null }, status: "liberada" | "expirada", motivo: string, a: Ator) {
  await tx`UPDATE "LojaReserva" SET status = ${status}, "atualizadoEm" = NOW() WHERE id = ${r.id}`;
  await mover(tx, { variacaoId: r.variacaoId, tipo: "liberacao", deltaReservado: -r.qtd, reservaId: r.id, pedidoId: r.pedidoId, motivo, ator: a.ator });
}

// Libera as reservas vencidas de UMA variação (saldo já travado) e devolve o reservado atualizado.
async function expirarDaVariacao(tx: Sql, variacaoId: string, reservadoAtual: number, a: Ator, conta?: { n: number }): Promise<number> {
  const vencidas = await tx`
    SELECT id, "variacaoId", qtd, "pedidoId" FROM "LojaReserva"
    WHERE "variacaoId" = ${variacaoId} AND status = 'ativa' AND "expiraEm" <= NOW()
    FOR UPDATE SKIP LOCKED
  `;
  let reservado = reservadoAtual;
  for (const v of vencidas) {
    await liberarInterno(tx, { id: v.id, variacaoId: v.variacaoId, qtd: Number(v.qtd), pedidoId: v.pedidoId }, "expirada", "Reserva vencida", a);
    reservado -= Number(v.qtd);
    if (conta) conta.n++;
  }
  return reservado;
}

// ── Entrada e ajuste (admin) ────────────────────────────────────────────────

export async function registrarEntrada(sql: Sql, p: { variacaoId: string; qtd: number; motivo?: string } & Ator) {
  if (!inteiroPositivo(p.qtd)) throw new EstoqueError("QTD_INVALIDA", "Quantidade inválida.");
  return sql.begin(async (tx: any) => {
    const antes = await travarSaldo(tx, p.variacaoId);
    await mover(tx, { variacaoId: p.variacaoId, tipo: "entrada", deltaFisico: p.qtd, motivo: p.motivo ?? "Entrada de estoque", ator: p.ator });
    await auditar(tx, { entidade: "estoque", entidadeId: p.variacaoId, acao: "entrada", antes, depois: { fisico: antes.fisico + p.qtd, reservado: antes.reservado }, ator: p.ator, ip: p.ip });
    return { fisico: antes.fisico + p.qtd, reservado: antes.reservado };
  });
}

// Correção de contagem (positiva ou negativa). Motivo é obrigatório: é o que explica a divergência.
export async function registrarAjuste(sql: Sql, p: { variacaoId: string; delta: number; motivo: string } & Ator) {
  if (!Number.isInteger(p.delta) || p.delta === 0 || Math.abs(p.delta) > 1_000_000) throw new EstoqueError("QTD_INVALIDA", "Informe um ajuste diferente de zero.");
  if (!p.motivo || p.motivo.trim().length < 3) throw new EstoqueError("MOTIVO_OBRIGATORIO", "Explique o motivo do ajuste.");
  return sql.begin(async (tx: any) => {
    const saldo = await travarSaldo(tx, p.variacaoId);
    // reservas vencidas não seguram estoque: libera antes de comparar (não depende do cron)
    const antes = { fisico: saldo.fisico, reservado: await expirarDaVariacao(tx, p.variacaoId, saldo.reservado, p) };
    const novoFisico = antes.fisico + p.delta;
    if (novoFisico < antes.reservado) {
      throw new EstoqueError("AJUSTE_INVALIDO", `O estoque não pode ficar abaixo do que está reservado (${antes.reservado}).`);
    }
    await mover(tx, { variacaoId: p.variacaoId, tipo: "ajuste", deltaFisico: p.delta, motivo: p.motivo.trim(), ator: p.ator });
    await auditar(tx, { entidade: "estoque", entidadeId: p.variacaoId, acao: "ajuste", antes, depois: { fisico: novoFisico, reservado: antes.reservado }, ator: p.ator, ip: p.ip });
    return { fisico: novoFisico, reservado: antes.reservado };
  });
}

// ── Reserva ─────────────────────────────────────────────────────────────────

// Reserva `qtd` unidades por `ttlMinutos`. Antes de checar, libera as reservas VENCIDAS desta
// variação (liberação preguiçosa: mesmo sem cron não existe "reserva fantasma").
export async function reservar(sql: Sql, p: { variacaoId: string; qtd: number; ttlMinutos: number; pedidoId?: string | null } & Ator) {
  if (!inteiroPositivo(p.qtd)) throw new EstoqueError("QTD_INVALIDA", "Quantidade inválida.");
  if (!Number.isInteger(p.ttlMinutos) || p.ttlMinutos < 1 || p.ttlMinutos > 1440) throw new EstoqueError("QTD_INVALIDA", "Validade da reserva inválida.");
  return sql.begin(async (tx: any) => {
    const saldo = await travarSaldo(tx, p.variacaoId);

    // Só vende variação ativa de produto publicado.
    const [disp] = await tx`
      SELECT va.ativo AS "vAtivo", pr.status FROM "LojaVariacao" va JOIN "LojaProduto" pr ON pr.id = va."produtoId"
      WHERE va.id = ${p.variacaoId}
    `;
    if (!disp || !disp.vAtivo || disp.status !== "ativo") {
      throw new EstoqueError("VARIACAO_INDISPONIVEL", "Produto indisponível para venda.");
    }

    // Idempotência: repetir o pedido (duplo clique/retry) devolve a reserva ativa já existente.
    if (p.pedidoId) {
      const [ja] = await tx`
        SELECT id, "expiraEm", qtd FROM "LojaReserva"
        WHERE "pedidoId" = ${p.pedidoId} AND "variacaoId" = ${p.variacaoId} AND status = 'ativa' AND "expiraEm" > NOW()
      `;
      if (ja) return { reservaId: ja.id as string, expiraEm: ja.expiraEm as Date };
    }

    const reservado = await expirarDaVariacao(tx, p.variacaoId, saldo.reservado, p);

    if (saldo.fisico - reservado < p.qtd) {
      throw new EstoqueError("ESTOQUE_INSUFICIENTE", `Estoque insuficiente (disponível: ${Math.max(saldo.fisico - reservado, 0)}).`);
    }

    const [r] = await tx`
      INSERT INTO "LojaReserva" ("variacaoId", "pedidoId", qtd, "expiraEm")
      VALUES (${p.variacaoId}, ${p.pedidoId ?? null}, ${p.qtd}, NOW() + make_interval(mins => ${p.ttlMinutos}))
      RETURNING id, "expiraEm"
    `;
    await mover(tx, { variacaoId: p.variacaoId, tipo: "reserva", deltaReservado: p.qtd, reservaId: r.id, pedidoId: p.pedidoId, motivo: "Reserva para pedido", ator: p.ator });
    return { reservaId: r.id as string, expiraEm: r.expiraEm as Date };
  });
}

// Devolve a reserva ao estoque (pedido cancelado/expirado). Idempotente: se já não está ativa, não faz nada.
export async function liberarReserva(sql: Sql, reservaId: string, p: { motivo?: string; expirada?: boolean } & Ator = {}) {
  const [pre] = await sql`SELECT "variacaoId" FROM "LojaReserva" WHERE id = ${reservaId}`;
  if (!pre) throw new EstoqueError("RESERVA_INEXISTENTE", "Reserva não encontrada.");
  return sql.begin(async (tx: any) => {
    await travarSaldo(tx, pre.variacaoId);
    const [r] = await tx`SELECT id, "variacaoId", qtd, "pedidoId", status FROM "LojaReserva" WHERE id = ${reservaId} FOR UPDATE`;
    if (r.status !== "ativa") return { liberada: false as const, status: r.status as string };
    await liberarInterno(tx, { id: r.id, variacaoId: r.variacaoId, qtd: Number(r.qtd), pedidoId: r.pedidoId }, p.expirada ? "expirada" : "liberada", p.motivo ?? "Reserva liberada", p);
    return { liberada: true as const, status: p.expirada ? "expirada" : "liberada" };
  });
}

// Pagamento confirmado: a reserva vira venda (baixa o reservado e o físico). Idempotente por estado:
// só consome uma reserva ATIVA; se já foi consumida, devolve consumida:false sem mexer no estoque.
export async function consumirReserva(sql: Sql, reservaId: string, p: { pedidoId?: string | null } & Ator = {}) {
  const [pre] = await sql`SELECT "variacaoId" FROM "LojaReserva" WHERE id = ${reservaId}`;
  if (!pre) throw new EstoqueError("RESERVA_INEXISTENTE", "Reserva não encontrada.");
  return sql.begin(async (tx: any) => {
    await travarSaldo(tx, pre.variacaoId);
    const [r] = await tx`SELECT id, "variacaoId", qtd, "pedidoId", status FROM "LojaReserva" WHERE id = ${reservaId} FOR UPDATE`;
    if (p.pedidoId && r.pedidoId && p.pedidoId !== r.pedidoId) {
      throw new EstoqueError("PEDIDO_DIVERGENTE", "A reserva pertence a outro pedido.");
    }
    // Reserva que não está mais ativa: NÃO baixa estoque. Quem chamou (pagamento) precisa tratar
    // isto como "pagou sem estoque reservado" (reservar de novo ou estornar) — nunca ignorar.
    if (r.status !== "ativa") {
      const semEstoque = r.status === "expirada" || r.status === "liberada";
      if (semEstoque) await auditar(tx, { entidade: "estoque", entidadeId: r.variacaoId, acao: "consumo_recusado", depois: { reservaId: r.id, status: r.status, pedidoId: p.pedidoId ?? r.pedidoId }, ator: p.ator, ip: p.ip });
      return { consumida: false as const, status: r.status as string, semEstoque };
    }
    const qtd = Number(r.qtd);
    await tx`UPDATE "LojaReserva" SET status = 'consumida', "atualizadoEm" = NOW() WHERE id = ${r.id}`;
    await mover(tx, { variacaoId: r.variacaoId, tipo: "venda", deltaFisico: -qtd, deltaReservado: -qtd, reservaId: r.id, pedidoId: p.pedidoId ?? r.pedidoId, motivo: "Venda confirmada", ator: p.ator });
    return { consumida: true as const, status: "consumida", semEstoque: false };
  });
}

// Devolução de produto vendido: volta ao estoque físico.
export async function registrarDevolucao(sql: Sql, p: { variacaoId: string; qtd: number; pedidoId?: string | null; motivo?: string } & Ator) {
  if (!inteiroPositivo(p.qtd)) throw new EstoqueError("QTD_INVALIDA", "Quantidade inválida.");
  return sql.begin(async (tx: any) => {
    const antes = await travarSaldo(tx, p.variacaoId);
    if (p.pedidoId) {
      // não devolve mais do que o pedido vendeu (descontando devoluções anteriores)
      const [x] = await tx`
        SELECT COALESCE(SUM(CASE WHEN tipo = 'venda' THEN -"deltaFisico" ELSE 0 END), 0)::int AS vendido,
               COALESCE(SUM(CASE WHEN tipo = 'devolucao' THEN "deltaFisico" ELSE 0 END), 0)::int AS devolvido
        FROM "LojaEstoqueMov" WHERE "variacaoId" = ${p.variacaoId} AND "pedidoId" = ${p.pedidoId}
      `;
      if (p.qtd > x.vendido - x.devolvido) throw new EstoqueError("DEVOLUCAO_EXCEDE_VENDA", "Devolução maior do que o vendido neste pedido.");
    }
    await mover(tx, { variacaoId: p.variacaoId, tipo: "devolucao", deltaFisico: p.qtd, pedidoId: p.pedidoId, motivo: p.motivo ?? "Devolução", ator: p.ator });
    await auditar(tx, { entidade: "estoque", entidadeId: p.variacaoId, acao: "devolucao", antes, depois: { fisico: antes.fisico + p.qtd, reservado: antes.reservado }, ator: p.ator, ip: p.ip });
  });
}

// Libera reservas vencidas de TODAS as variações (cron e botão do admin). Em lotes pequenos para
// caber no limite de 60s da função. `SKIP LOCKED` evita brigar com um pedido sendo criado agora.
export async function expirarVencidas(sql: Sql, limite = 100): Promise<number> {
  const candidatas = await sql`
    SELECT DISTINCT "variacaoId" FROM "LojaReserva"
    WHERE status = 'ativa' AND "expiraEm" <= NOW()
    LIMIT ${limite}
  `;
  let total = 0;
  for (const c of candidatas) {
    try {
      total += await sql.begin(async (tx: any) => {
        const saldo = await travarSaldo(tx, c.variacaoId);
        const conta = { n: 0 };
        await expirarDaVariacao(tx, c.variacaoId, saldo.reservado, {}, conta);
        return conta.n;
      });
    } catch (e) {
      console.error("[loja] expirarVencidas falhou numa variação:", (e as any)?.code ?? (e as Error)?.message);
    }
  }
  return total;
}

// ── Consulta ────────────────────────────────────────────────────────────────

// Disponível para venda = físico − reservas AINDA válidas (as vencidas já não seguram estoque,
// mesmo antes de o cron liberá-las).
export async function consultarSaldo(sql: Sql, variacaoId: string) {
  const [s] = await sql`
    SELECT s.fisico,
      COALESCE((SELECT SUM(r.qtd) FROM "LojaReserva" r WHERE r."variacaoId" = s."variacaoId" AND r.status = 'ativa' AND r."expiraEm" > NOW()), 0)::int AS reservado
    FROM "LojaEstoqueSaldo" s WHERE s."variacaoId" = ${variacaoId}
  `;
  if (!s) return null;
  const fisico = Number(s.fisico);
  const reservado = Number(s.reservado);
  return { fisico, reservado, disponivel: Math.max(fisico - reservado, 0) };
}

// Confere o saldo em cache contra a soma do livro-razão (e o reservado contra as reservas ativas).
// Qualquer linha devolvida é uma divergência que precisa de investigação.
export async function conferirLivroRazao(sql: Sql, variacaoId?: string | null) {
  return sql`
    SELECT s."variacaoId", s.fisico, s.reservado,
      COALESCE(m.df, 0)::int AS "livroFisico", COALESCE(m.dr, 0)::int AS "livroReservado",
      COALESCE(r.q, 0)::int AS "reservasAtivas"
    FROM "LojaEstoqueSaldo" s
    LEFT JOIN (SELECT "variacaoId", SUM("deltaFisico") df, SUM("deltaReservado") dr FROM "LojaEstoqueMov" GROUP BY 1) m ON m."variacaoId" = s."variacaoId"
    LEFT JOIN (SELECT "variacaoId", SUM(qtd) q FROM "LojaReserva" WHERE status = 'ativa' GROUP BY 1) r ON r."variacaoId" = s."variacaoId"
    WHERE (${variacaoId ?? null}::text IS NULL OR s."variacaoId" = ${variacaoId ?? null})
      AND (s.fisico <> COALESCE(m.df, 0) OR s.reservado <> COALESCE(m.dr, 0) OR s.reservado <> COALESCE(r.q, 0))
  `;
}
