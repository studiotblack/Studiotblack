import { NextRequest, NextResponse } from "next/server";
import { comLoja, respostaErro } from "@/lib/loja/admin-api";
import { obterPedidoPublico } from "@/lib/loja/pedidos";
import { gatewaySicoob } from "@/lib/loja/pix";

export const dynamic = "force-dynamic";

// GET /api/loja/publico/pedido/[numero]  (cabeçalho x-pedido-token) — status do pedido para o cliente.
// Sem token válido: 404 igual ao de pedido inexistente (não revela quais números existem).
export async function GET(request: NextRequest, ctx: { params: Promise<{ numero: string }> }) {
  try {
    const { numero } = await ctx.params;
    const token = request.headers.get("x-pedido-token");
    const r = await comLoja((sql) => obterPedidoPublico(sql, gatewaySicoob(sql), numero, token));
    if (!r) return NextResponse.json({ error: "Pedido não encontrado" }, { status: 404 });
    return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return respostaErro(e, "GET loja/publico/pedido");
  }
}
