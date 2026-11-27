import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, respostaErro } from "@/lib/loja/admin-api";
import { conferirLivroRazao, expirarVencidas } from "@/lib/loja/estoque";

export const dynamic = "force-dynamic";

// GET  — confere o saldo de estoque contra o livro-razão (lista divergências; vazio = tudo certo)
// POST — libera as reservas vencidas agora (o cron fará o mesmo a cada poucos minutos)
export async function GET(request: NextRequest) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json({ divergencias: await comLoja((sql) => conferirLivroRazao(sql)) });
  } catch (e) {
    return respostaErro(e, "GET loja/admin/limpeza");
  }
}

export async function POST(request: NextRequest) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json({ liberadas: await comLoja((sql) => expirarVencidas(sql)) });
  } catch (e) {
    return respostaErro(e, "POST loja/admin/limpeza");
  }
}
