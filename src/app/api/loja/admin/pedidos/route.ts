import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, respostaErro } from "@/lib/loja/admin-api";
import { listarPedidos } from "@/lib/loja/pedidos";

export const dynamic = "force-dynamic";

// GET /api/loja/admin/pedidos?status=pago|aguardando_pagamento|...|todos
export async function GET(request: NextRequest) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const status = request.nextUrl.searchParams.get("status");
    return NextResponse.json({ pedidos: await comLoja((sql) => listarPedidos(sql, { status })) });
  } catch (e) {
    return respostaErro(e, "GET loja/admin/pedidos");
  }
}
