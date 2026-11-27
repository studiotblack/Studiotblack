import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, respostaErro } from "@/lib/loja/admin-api";

export const dynamic = "force-dynamic";

// GET /api/loja/admin/movimentos?variacaoId=&limite= — livro-razão do estoque (mais recentes primeiro)
export async function GET(request: NextRequest) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const { searchParams } = new URL(request.url);
    const variacaoId = searchParams.get("variacaoId");
    const limite = Math.min(Math.max(parseInt(searchParams.get("limite") ?? "100", 10) || 100, 1), 500);
    const movimentos = await comLoja((sql) => sql`
      SELECT m.id, m."variacaoId", m.tipo, m."deltaFisico", m."deltaReservado", m."pedidoId", m.motivo, m.ator, m."criadoEm",
             va.sku, va.rotulo, p.nome AS "produtoNome"
      FROM "LojaEstoqueMov" m
      JOIN "LojaVariacao" va ON va.id = m."variacaoId"
      JOIN "LojaProduto" p ON p.id = va."produtoId"
      WHERE (${variacaoId}::text IS NULL OR m."variacaoId" = ${variacaoId})
      ORDER BY m."criadoEm" DESC LIMIT ${limite}
    `);
    return NextResponse.json({ movimentos });
  } catch (e) {
    return respostaErro(e, "GET loja/admin/movimentos");
  }
}
