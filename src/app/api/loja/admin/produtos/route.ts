import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, lerJson, respostaErro } from "@/lib/loja/admin-api";
import { criarProduto, listarProdutos } from "@/lib/loja/produtos";

export const dynamic = "force-dynamic";

// GET /api/loja/admin/produtos — produtos com variações e saldo de estoque
export async function GET(request: NextRequest) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json({ produtos: await comLoja((sql) => listarProdutos(sql)) });
  } catch (e) {
    return respostaErro(e, "GET loja/admin/produtos");
  }
}

// POST /api/loja/admin/produtos — cria produto + 1ª variação (+ estoque inicial)
export async function POST(request: NextRequest) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await lerJson(request);
    const r = await comLoja((sql) => criarProduto(sql, body as any, auth.ator));
    return NextResponse.json(r, { status: 201 });
  } catch (e) {
    return respostaErro(e, "POST loja/admin/produtos");
  }
}
