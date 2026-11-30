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
    if (body.chavePix === undefined && body.whatsapp === undefined) return NextResponse.json({ error: "Nada para atualizar." }, { status: 422 });
    const chave = body.chavePix === undefined ? null : texto(body.chavePix, "chave Pix", 5, 77);
    if (chave && /\s/.test(chave)) return NextResponse.json({ error: "A chave Pix não pode ter espaços." }, { status: 422 });
    const zap = body.whatsapp === undefined ? null : String(body.whatsapp).replace(/\D/g, "");
    if (zap !== null && !/^55\d{10,11}$/.test(zap)) return NextResponse.json({ error: "WhatsApp: use DDI 55 + DDD + número." }, { status: 422 });
    await comLoja(async (sql) => {
      if (chave) await gravarConfig(sql, "chavePix", chave);
      if (zap) await gravarConfig(sql, "whatsapp", zap);
      await auditar(sql, { entidade: "config", acao: chave && zap ? "chavePix+whatsapp" : chave ? "chavePix" : "whatsapp", ator: auth.ator.ator, ip: auth.ator.ip });
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaErro(e, "PUT loja/admin/config");
  }
}
