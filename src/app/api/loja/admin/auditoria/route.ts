import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, respostaErro } from "@/lib/loja/admin-api";

export const dynamic = "force-dynamic";

// GET /api/loja/admin/auditoria?entidade=&limite= — trilha de quem fez o quê (só leitura)
export async function GET(request: NextRequest) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const { searchParams } = new URL(request.url);
    const entidade = searchParams.get("entidade");
    const limite = Math.min(Math.max(parseInt(searchParams.get("limite") ?? "100", 10) || 100, 1), 500);
    const eventos = await comLoja((sql) => sql`
      SELECT id, entidade, "entidadeId", acao, antes, depois, ator, "criadoEm"
      FROM "LojaAuditoria"
      WHERE (${entidade}::text IS NULL OR entidade = ${entidade})
      ORDER BY "criadoEm" DESC LIMIT ${limite}
    `);
    return NextResponse.json({ eventos });
  } catch (e) {
    return respostaErro(e, "GET loja/admin/auditoria");
  }
}
