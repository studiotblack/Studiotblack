import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, lerJson, respostaErro } from "@/lib/loja/admin-api";
import { cancelarPedido, confirmarPagamentoPorTxid, marcarReembolsado, reprocessarPedido } from "@/lib/loja/pedidos";
import { gatewaySicoob } from "@/lib/loja/pix";
import { oneOf } from "@/lib/loja/validacao";

export const dynamic = "force-dynamic";

// POST /api/loja/admin/pedidos/[id]  { acao: "conferir" | "cancelar" | "reembolsado", motivo? }
//  conferir    — consulta o Sicoob agora e confirma o pagamento, se já caiu
//  cancelar    — só pedido aguardando pagamento; devolve a reserva ao estoque
//  reembolsado — registra que o dinheiro foi devolvido (a devolução em si é feita no app do banco)
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await ctx.params;
    const body = await lerJson(request);
    const acao = oneOf(body.acao, "ação", ["conferir", "cancelar", "reprocessar", "reembolsado"] as const);
    const r = await comLoja(async (sql) => {
      const [p] = await sql`SELECT id FROM "LojaPedido" WHERE id = ${id}`;
      if (!p) return { status: 404, corpo: { error: "Pedido não encontrado" } };
      if (acao === "conferir") {
        const [g] = await sql`SELECT txid FROM "LojaPagamento" WHERE "pedidoId" = ${id} ORDER BY "criadoEm" DESC LIMIT 1`;
        if (!g) return { status: 404, corpo: { error: "Pedido sem pagamento" } };
        return { status: 200, corpo: await confirmarPagamentoPorTxid(sql, gatewaySicoob(sql), g.txid) };
      }
      if (acao === "cancelar") {
        const ok = await cancelarPedido(sql, id, "Cancelado pelo administrador", auth.ator);
        return ok ? { status: 200, corpo: { ok: true } } : { status: 409, corpo: { error: "Só dá para cancelar pedido aguardando pagamento." } };
      }
      if (acao === "reprocessar") {
        const novo = await reprocessarPedido(sql, id, auth.ator);
        return novo ? { status: 200, corpo: { ok: true, status: novo } } : { status: 409, corpo: { error: "Só dá para reprocessar pedido pago sem estoque." } };
      }
      const ok = await marcarReembolsado(sql, id, body.motivo, body.devolverEstoque, auth.ator);
      return ok ? { status: 200, corpo: { ok: true } } : { status: 409, corpo: { error: "Só dá para reembolsar pedido pago." } };
    });
    return NextResponse.json(r.corpo, { status: r.status });
  } catch (e) {
    return respostaErro(e, "POST loja/admin/pedidos/[id]");
  }
}
