import { NextResponse } from "next/server";
import { COOKIE_SESSAO } from "@/lib/session-token-edge";

export const dynamic = "force-dynamic";

// Encerra a sessão de verdade: apaga o cookie (antes o "Sair" só navegava para "/" e o cookie
// continuava valendo por 7 dias).
export async function POST() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(COOKIE_SESSAO, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 0, path: "/" });
  return response;
}
