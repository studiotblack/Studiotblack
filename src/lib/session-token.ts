// Parte Node do token de sessão assinado (rotas de API: assinar no login e verificar de forma
// síncrona em getSessao/isAdminRequest). NÃO importar no middleware (Edge não tem `node:crypto`):
// lá se usa session-token-edge.ts. As duas fazem a MESMA conta (HMAC-SHA256) e aceitam o mesmo token.
import { createHmac, timingSafeEqual } from "node:crypto";
import { COOKIE_SESSAO, SESSAO_TTL_SEGUNDOS, lerCorpo, segredo, verificarSessaoEdge, type Sessao } from "@/lib/session-token-edge";

export { COOKIE_SESSAO, SESSAO_TTL_SEGUNDOS, verificarSessaoEdge };
export type { Sessao };

const b64u = (buf: Buffer) => buf.toString("base64url");

export function assinarSessao(dados: Omit<Sessao, "exp">, agora = Date.now()): string {
  const chave = segredo();
  if (!chave) throw new Error("Sem segredo para assinar a sessão (configure SESSION_SECRET).");
  const sessao: Sessao = { ...dados, exp: Math.floor(agora / 1000) + SESSAO_TTL_SEGUNDOS };
  const corpo = `v1.${b64u(Buffer.from(JSON.stringify(sessao), "utf8"))}`;
  const assinatura = b64u(createHmac("sha256", chave).update(corpo).digest());
  return `${corpo}.${assinatura}`;
}

// Node (síncrono) — usado em rotas de API.
export function verificarSessao(token: string | undefined | null, agora = Date.now()): Sessao | null {
  if (!token) return null;
  const chave = segredo();
  if (!chave) return null;
  const partes = token.split(".");
  if (partes.length !== 3 || partes[0] !== "v1") return null;
  const esperado = createHmac("sha256", chave).update(`v1.${partes[1]}`).digest();
  let recebido: Buffer;
  try {
    recebido = Buffer.from(partes[2], "base64url");
  } catch {
    return null;
  }
  if (recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado)) return null;
  return lerCorpo(partes[1], agora);
}
