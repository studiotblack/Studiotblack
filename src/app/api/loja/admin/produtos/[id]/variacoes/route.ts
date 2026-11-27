import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, lerJson, respostaErro } from "@/lib/loja/admin-api";
import { adicionarVariacao } from "@/lib/loja/produtos";

export const dynamic = "force-dynamic";

// POST /api/loja/admin/produtos/[id]/variacoes — nova variação (ex.: outro tamanho)
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await ctx.params;
    const body = await lerJson(request);
    const r = await comLoja((sql) => adicionarVariacao(sql, id, body, auth.ator));
    if (!r) return NextResponse.json({ error: "Produto não encontrado" }, { status: 404 });
    return NextResponse.json(r, { status: 201 });
  } catch (e) {
    return respostaErro(e, "POST loja/admin/produtos/[id]/variacoes");
  }
}
