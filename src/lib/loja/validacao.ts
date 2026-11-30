// Validação de entrada da loja. Tudo que vem do navegador é tratado como hostil: tipos, tamanhos
// e formatos conferidos aqui, no servidor. Preço sempre em centavos inteiros.
export class ErroValidacao extends Error {
  constructor(public campo: string, message: string) {
    super(message);
    this.name = "ErroValidacao";
  }
}

// Erro com status HTTP próprio (429 limite, 502 provedor, 503 loja não configurada...).
export class ErroHttp extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "ErroHttp";
  }
}

export function cpf(v: unknown): string {
  const d = typeof v === "string" ? v.replace(/\D/g, "") : "";
  const digito = (base: string, peso: number) => {
    let s = 0;
    for (const c of base) s += Number(c) * peso--;
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d) || digito(d.slice(0, 9), 10) !== Number(d[9]) || digito(d.slice(0, 10), 11) !== Number(d[10])) {
    throw new ErroValidacao("cpf", "CPF inválido.");
  }
  return d;
}

export function email(v: unknown): string {
  const e = texto(v, "e-mail", 5, 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw new ErroValidacao("email", "E-mail inválido.");
  return e;
}

export function telefone(v: unknown): string {
  const d = typeof v === "string" ? v.replace(/\D/g, "") : "";
  const local = d.startsWith("55") && d.length >= 12 ? d.slice(2) : d;
  if (local.length < 10 || local.length > 11) throw new ErroValidacao("telefone", "Telefone inválido (use DDD + número).");
  return local;
}

const SLUG =/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SKU = /^[A-Za-z0-9._-]{2,40}$/;

// Postgres recusa NUL e surrogate solto (vira 500). Barramos aqui para responder 422.
function limpo(v: string, campo: string): string {
  if (v.includes("\u0000") || !v.isWellFormed()) throw new ErroValidacao(campo, `${campo}: contém caracteres inválidos.`);
  return v;
}

export function texto(v: unknown, campo: string, min: number, max: number): string {
  if (typeof v !== "string") throw new ErroValidacao(campo, `${campo}: texto inválido.`);
  const t = limpo(v, campo).trim();
  if (t.length < min || t.length > max) throw new ErroValidacao(campo, `${campo}: use de ${min} a ${max} caracteres.`);
  return t;
}

export function textoOpcional(v: unknown, campo: string, max: number): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || v.length > max) throw new ErroValidacao(campo, `${campo}: máximo de ${max} caracteres.`);
  return limpo(v, campo).trim() || null;
}

export function slug(v: unknown): string {
  const s = texto(v, "slug", 3, 80).toLowerCase();
  if (!SLUG.test(s)) throw new ErroValidacao("slug", "slug: use letras minúsculas, números e hífens (ex.: ativador-de-cachos).");
  if (s === "pedido" || s === "pedidos") throw new ErroValidacao("slug", "slug: este nome é reservado.");
  return s;
}

export function sku(v: unknown): string {
  const s = texto(v, "sku", 2, 40);
  if (!SKU.test(s)) throw new ErroValidacao("sku", "sku: use letras, números, ponto, hífen ou sublinhado.");
  return s;
}

export function inteiro(v: unknown, campo: string, min: number, max: number): number {
  // Texto só vale se for inteiro decimal puro ("1e2", "0x10" e "1.0" não passam).
  const n = typeof v === "string" && /^-?\d{1,12}$/.test(v.trim()) ? Number(v.trim()) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) throw new ErroValidacao(campo, `${campo}: informe um número inteiro entre ${min} e ${max}.`);
  return n;
}

export function inteiroOpcional(v: unknown, campo: string, min: number, max: number): number | null {
  if (v === undefined || v === null || v === "") return null;
  return inteiro(v, campo, min, max);
}

export const precoCentavos = (v: unknown) => inteiro(v, "preço", 1, 100_000_000);

export function oneOf<T extends string>(v: unknown, campo: string, opcoes: readonly T[]): T {
  if (typeof v !== "string" || !(opcoes as readonly string[]).includes(v)) throw new ErroValidacao(campo, `${campo}: valor inválido.`);
  return v as T;
}

// Imagens: só https:// ou caminho do próprio site (/...). Nada de javascript:, data: etc.
export function imagens(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 10) throw new ErroValidacao("imagens", "imagens: no máximo 10.");
  return v.map((u) => {
    if (typeof u !== "string" || u.length > 500 || u.includes("\\") || u.includes("\u0000") || !u.isWellFormed() || !(u.startsWith("https://") || (u.startsWith("/") && !u.startsWith("//")))) {
      throw new ErroValidacao("imagens", "imagens: use endereços https:// ou caminhos do site.");
    }
    return u.trim();
  });
}
