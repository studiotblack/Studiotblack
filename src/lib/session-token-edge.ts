// Parte do token de sessão que pode rodar no Edge (middleware): só Web Crypto, sem `node:crypto`
// nem `Buffer`. A parte do Node (assinar e verificar de forma síncrona) está em session-token.ts.
//
// Antes o cookie `sessao` era um JSON puro e o middleware só checava se ele EXISTIA: qualquer
// cookie inventado (até um dizendo role ADMIN) passava em todas as rotas — confirmado em
// produção em 27/11/2026. Agora o cookie é assinado (HMAC-SHA256) e tem validade.
//
// Formato: v1.<payload base64url>.<assinatura base64url>. A assinatura cobre "v1.<payload>".

export const COOKIE_SESSAO = "sessao";
export const SESSAO_TTL_SEGUNDOS = 60 * 60 * 24 * 7;

export interface Sessao {
  id: string;
  email: string;
  name?: string;
  role: string;
  exp: number; // epoch em segundos
}

// Segredo: SESSION_SECRET se existir; senão deriva da DATABASE_URL (que já é segredo e existe em
// toda instalação). Sem nenhum dos dois em produção, falha fechado (nenhuma sessão é válida).
export function segredo(): string | null {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (process.env.DATABASE_URL) return `sessao-v1|${process.env.DATABASE_URL}`;
  return process.env.NODE_ENV === "production" ? null : "dev-local-nao-usar-em-producao";
}

function b64uParaBytes(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// Lê o corpo (já com a assinatura conferida) e rejeita sessão vencida ou malformada.
export function lerCorpo(corpoB64: string, agora: number): Sessao | null {
  try {
    const s = JSON.parse(new TextDecoder().decode(b64uParaBytes(corpoB64))) as Sessao;
    if (!s || typeof s.id !== "string" || typeof s.role !== "string" || typeof s.exp !== "number") return null;
    if (s.exp * 1000 < agora) return null; // expirada
    return s;
  } catch {
    return null;
  }
}

// Web Crypto (assíncrono) — usado no middleware.
export async function verificarSessaoEdge(token: string | undefined | null, agora = Date.now()): Promise<Sessao | null> {
  if (!token) return null;
  const chave = segredo();
  if (!chave) return null;
  const partes = token.split(".");
  if (partes.length !== 3 || partes[0] !== "v1") return null;
  try {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(chave), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("HMAC", key, b64uParaBytes(partes[2]) as BufferSource, new TextEncoder().encode(`v1.${partes[1]}`));
    if (!ok) return null;
    return lerCorpo(partes[1], agora);
  } catch {
    return null;
  }
}
