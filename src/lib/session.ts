import { NextRequest } from "next/server";
import { COOKIE_SESSAO, verificarSessao, type Sessao } from "@/lib/session-token";

// A sessão só vale se a assinatura do cookie conferir (ver session-token.ts). Cookie inventado,
// alterado ou vencido devolve null.
export function getSessao(request: NextRequest): Sessao | null {
  return verificarSessao(request.cookies.get(COOKIE_SESSAO)?.value);
}

export function isAdminRequest(request: NextRequest): boolean {
  return getSessao(request)?.role === "ADMIN";
}
