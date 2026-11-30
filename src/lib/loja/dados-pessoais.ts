import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// CPF do cliente fica cifrado no banco (AES-256-GCM). Chave: LOJA_DADOS_KEY; sem ela cai no
// SESSION_SECRET / DATABASE_URL (mesmo critério da sessão) e, em produção sem nenhum, falha fechado.
function chave(): Buffer {
  // Em PRODUÇÃO a chave dedicada é obrigatória (falha fechado): derivar da senha do banco faria
  // os CPFs ficarem indecifráveis ao rotacionar a senha.
  const seg = process.env.LOJA_DADOS_KEY || (process.env.NODE_ENV !== "production" ? process.env.SESSION_SECRET || process.env.DATABASE_URL || "dev-loja-dados" : "");
  if (!seg) throw new Error("LOJA_DADOS_KEY não configurada");
  return createHash("sha256").update(`loja-dados-v1|${seg}`).digest();
}

// `aad` amarra o dado cifrado ao registro (id do pedido): um valor copiado para outra linha não decifra.
export function cifrar(texto: string, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave(), iv);
  c.setAAD(Buffer.from(aad));
  const enc = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${enc.toString("base64url")}`;
}

export function decifrar(valor: string, aad: string): string {
  const [v, iv, tag, enc] = valor.split(".");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("Formato inválido");
  const d = createDecipheriv("aes-256-gcm", chave(), Buffer.from(iv, "base64url"));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
