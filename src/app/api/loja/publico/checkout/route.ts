import { NextRequest, NextResponse } from "next/server";
import { comLoja, respostaErro, lerJson } from "@/lib/loja/admin-api";
import { criarPedido } from "@/lib/loja/pedidos";
import { gatewaySicoob } from "@/lib/loja/pix";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /api/loja/publico/checkout — SEM login (cliente da loja).
// Entrada: { itens: [{ variacaoId, qtd }], cliente: { nome, cpf, email, telefone, observacao? } }
// O preço nunca é lido do corpo: vem do banco. Devolve o Pix e o token do pedido (só aparece aqui).
export async function POST(request: NextRequest) {
  try {
    const body = await lerJson(request);
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    const r = await comLoja((sql) => criarPedido(sql, gatewaySicoob(sql), body, { ip }));
    return NextResponse.json(r, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return respostaErro(e, "POST loja/publico/checkout");
  }
}
