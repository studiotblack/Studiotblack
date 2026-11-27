import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, lerJson, respostaErro } from "@/lib/loja/admin-api";
import { registrarAjuste, registrarEntrada } from "@/lib/loja/estoque";
import * as v from "@/lib/loja/validacao";

export const dynamic = "force-dynamic";

// POST /api/loja/admin/estoque — { variacaoId, tipo: "entrada"|"ajuste", qtd (entrada) | delta (ajuste), motivo }
// Entrada soma ao estoque; ajuste corrige a contagem (positivo ou negativo) e EXIGE motivo.
export async function POST(request: NextRequest) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await lerJson(request);
    const variacaoId = v.texto(body.variacaoId, "variação", 10, 80);
    const tipo = v.oneOf(body.tipo, "tipo", ["entrada", "ajuste"] as const);
    const r = await comLoja((sql) =>
      tipo === "entrada"
        ? registrarEntrada(sql, { variacaoId, qtd: v.inteiro(body.qtd, "quantidade", 1, 1_000_000), motivo: v.textoOpcional(body.motivo, "motivo", 300) ?? undefined, ...auth.ator })
        : registrarAjuste(sql, { variacaoId, delta: v.inteiro(body.delta, "ajuste", -1_000_000, 1_000_000), motivo: v.texto(body.motivo, "motivo", 3, 300), ...auth.ator }),
    );
    return NextResponse.json({ saldo: r });
  } catch (e) {
    return respostaErro(e, "POST loja/admin/estoque");
  }
}
