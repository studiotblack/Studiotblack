import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, lerJson, respostaErro } from "@/lib/loja/admin-api";
import { atualizarVariacao } from "@/lib/loja/produtos";

export const dynamic = "force-dynamic";

// PATCH /api/loja/admin/variacoes/[id] — preço, custo, SKU, rótulo, estoque mínimo, ativo
export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await ctx.params;
    const body = await lerJson(request);
    const r = await comLoja((sql) => atualizarVariacao(sql, id, body, auth.ator));
    if (!r) return NextResponse.json({ error: "Variação não encontrada" }, { status: 404 });
    return NextResponse.json({ variacao: r });
  } catch (e) {
    return respostaErro(e, "PATCH loja/admin/variacoes/[id]");
  }
}
