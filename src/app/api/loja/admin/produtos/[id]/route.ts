import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, lerJson, respostaErro } from "@/lib/loja/admin-api";
import { atualizarProduto } from "@/lib/loja/produtos";

export const dynamic = "force-dynamic";

// PATCH /api/loja/admin/produtos/[id] — nome, slug, descrição, origem, status, imagens
export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await ctx.params;
    const body = await lerJson(request);
    const r = await comLoja((sql) => atualizarProduto(sql, id, body, auth.ator));
    if (!r) return NextResponse.json({ error: "Produto não encontrado" }, { status: 404 });
    return NextResponse.json({ produto: r });
  } catch (e) {
    return respostaErro(e, "PATCH loja/admin/produtos/[id]");
  }
}
