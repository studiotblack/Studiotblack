import { NextRequest, NextResponse } from "next/server";
import { getSessao } from "@/lib/session";
import { getDb } from "@/lib/financeiro-db";
import { ensureLojaTables } from "@/lib/loja/loja-db";
import { EstoqueError } from "@/lib/loja/estoque";
import { ErroHttp, ErroValidacao } from "@/lib/loja/validacao";
import { ErroConflito } from "@/lib/loja/produtos";
import type { Ator } from "@/lib/loja/estoque";
import type { Sql } from "@/lib/financeiro-db";

// Base das rotas /api/loja/admin/*: só ADMIN, resposta de erro padronizada (nunca vaza detalhe
// interno), ator + IP para a auditoria. O middleware já exige sessão assinada; aqui conferimos
// o papel (a loja mexe em dinheiro e estoque).
export function exigirAdmin(request: NextRequest): { ator: Ator } | NextResponse {
  const s = getSessao(request);
  if (!s) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (s.role !== "ADMIN") return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  return { ator: { ator: s.email, ip } };
}

export function respostaErro(e: unknown, contexto: string): NextResponse {
  if (e instanceof ErroValidacao) return NextResponse.json({ error: e.message, campo: e.campo }, { status: 422 });
  if (e instanceof ErroHttp) return NextResponse.json({ error: e.message }, { status: e.status });
  if (e instanceof ErroConflito) return NextResponse.json({ error: e.message }, { status: 409 });
  if (e instanceof EstoqueError) {
    const status = e.code === "VARIACAO_INEXISTENTE" || e.code === "RESERVA_INEXISTENTE" ? 404
      : ["ESTOQUE_INSUFICIENTE", "AJUSTE_INVALIDO", "VARIACAO_INDISPONIVEL", "PEDIDO_DIVERGENTE", "DEVOLUCAO_EXCEDE_VENDA"].includes(e.code) ? 409 : 422;
    return NextResponse.json({ error: e.message, codigo: e.code }, { status });
  }
  // loga só código/mensagem: o objeto de erro do postgres.js pode carregar a query e os parâmetros
  console.error(`[${contexto}]`, (e as any)?.code ?? "", (e as Error)?.message ?? "");
  return NextResponse.json({ error: "Erro interno. Tente de novo." }, { status: 500 });
}

export async function comLoja<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
  const sql = getDb();
  try {
    await ensureLojaTables(sql);
    return await fn(sql);
  } finally {
    await sql.end();
  }
}

export async function lerJson(request: NextRequest): Promise<Record<string, unknown>> {
  // Só JSON de verdade (um <form> de outro site não consegue enviar application/json sem preflight).
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    throw new ErroValidacao("corpo", "Content-Type deve ser application/json.");
  }
  const texto = await request.text();
  if (texto.length > 20_000) throw new ErroHttp(413, "Corpo da requisição grande demais.");
  try {
    const b = JSON.parse(texto);
    if (b && typeof b === "object" && !Array.isArray(b)) return b as Record<string, unknown>;
  } catch {
    /* corpo vazio ou inválido */
  }
  throw new ErroValidacao("corpo", "Corpo da requisição inválido.");
}
