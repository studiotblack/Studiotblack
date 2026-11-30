import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { comLoja } from "@/lib/loja/admin-api";
import { processarWebhookPix } from "@/lib/loja/pedidos";
import { gatewaySicoob } from "@/lib/loja/pix";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Webhook de Pix do Sicoob. O Sicoob não assina o corpo; a autenticidade vem do segredo na URL
// (?key=) E de a confirmação SEMPRE re-consultar a cobrança no Sicoob (um webhook forjado não paga pedido).
// Sem LOJA_PIX_WEBHOOK_SECRET configurado, recusa tudo (em produção e fora dela).
function chaveConfere(recebida: string | null): boolean {
  const esperada = process.env.LOJA_PIX_WEBHOOK_SECRET;
  if (!esperada || !recebida) return false;
  const a = Buffer.from(recebida);
  const b = Buffer.from(esperada);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  if (!chaveConfere(request.nextUrl.searchParams.get("key"))) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }
  const texto = await request.text();
  if (texto.length > 100_000) return NextResponse.json({ error: "Corpo grande demais" }, { status: 413 });
  let corpo: unknown = null;
  try { corpo = JSON.parse(texto); } catch { /* corpo inválido: responde 200 vazio */ }
  try {
    const r = await comLoja((sql) => processarWebhookPix(sql, gatewaySicoob(sql), corpo));
    return NextResponse.json({ received: true, ...r });
  } catch (e) {
    // 200 mesmo assim para o Sicoob não repetir sem parar; o cron de reconciliação cobre a falha
    console.error("[loja/webhook sicoob]", (e as any)?.code ?? "", (e as Error)?.message ?? "");
    return NextResponse.json({ received: true });
  }
}
