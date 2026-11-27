import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/lib/financeiro-db";
import { ensureLojaTables } from "@/lib/loja/loja-db";
import { expirarVencidas } from "@/lib/loja/estoque";

// Cron: devolve ao estoque as reservas vencidas (o disponível já ignora as vencidas; isto mantém o
// saldo em cache e o livro-razão em dia). Autentica por CRON_SECRET (comparação em tempo constante).
export const maxDuration = 60;

function segredoConfere(auth: string | null): boolean {
  const s = process.env.CRON_SECRET;
  if (!s || !auth) return false;
  const a = Buffer.from(auth);
  const b = Buffer.from(`Bearer ${s}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  if (!segredoConfere(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  const sql = getDb();
  try {
    await ensureLojaTables(sql);
    const liberadas = await expirarVencidas(sql);
    return NextResponse.json({ liberadas });
  } catch (e) {
    console.error("[loja/cron/expirar-reservas]", (e as any)?.code ?? "", (e as Error)?.message ?? "");
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  } finally {
    await sql.end();
  }
}
