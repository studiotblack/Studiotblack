import { NextRequest, NextResponse } from "next/server";
import { comLoja, exigirAdmin, lerJson, respostaErro } from "@/lib/loja/admin-api";
import { gravarConfig, sicoobConfigurado } from "@/lib/loja/pix";
import { auditar } from "@/lib/loja/loja-db";
import { texto } from "@/lib/loja/validacao";

export const dynamic = "force-dynamic";

// GET — situação da configuração do Pix (nunca devolve credenciais)
// PUT — grava a chave Pix do studio usada nas cobranças { chavePix }
export async function GET(request: NextRequest) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const r = await comLoja((sql) => sicoobConfigurado(sql));
    return NextResponse.json({ ...r, webhookSecretConfigurado: !!process.env.LOJA_PIX_WEBHOOK_SECRET });
  } catch (e) {
    return respostaErro(e, "GET loja/admin/config");
  }
}

export async function PUT(request: NextRequest) {
  const auth = exigirAdmin(request);
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await lerJson(request);
    const chave = texto(body.chavePix, "chave Pix", 5, 77);
    if (/\s/.test(chave)) return NextResponse.json({ error: "A chave Pix não pode ter espaços." }, { status: 422 });
    await comLoja(async (sql) => {
      await gravarConfig(sql, "chavePix", chave);
      await auditar(sql, { entidade: "config", acao: "chavePix", ator: auth.ator.ator, ip: auth.ator.ip });
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaErro(e, "PUT loja/admin/config");
  }
}
