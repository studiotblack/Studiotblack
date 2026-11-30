import { getDb } from "@/lib/financeiro-db";
import { ensureLojaTables } from "@/lib/loja/loja-db";

// Leitura PÚBLICA da vitrine: só produtos publicados e variações ativas. Nunca expõe custo, SKU, estoque
// físico/reservado nem ids internos além do necessário para comprar.
export interface VariacaoPublica { id: string; rotulo: string; precoCentavos: number; disponivel: boolean; poucas: boolean; maxQtd: number }
export interface ProdutoPublico { slug: string; nome: string; descricao: string | null; imagens: string[]; origem: string; variacoes: VariacaoPublica[] }

async function comBanco<T>(fn: (sql: ReturnType<typeof getDb>) => Promise<T>): Promise<T> {
  const sql = getDb();
  try {
    await ensureLojaTables(sql);
    return await fn(sql);
  } finally {
    await sql.end();
  }
}

async function montar(sql: ReturnType<typeof getDb>, produtos: any[]): Promise<ProdutoPublico[]> {
  if (produtos.length === 0) return [];
  const ids = produtos.map((p) => p.id);
  const vars = await sql`
    SELECT va.id, va."produtoId", va.rotulo, va."precoCentavos", COALESCE(s.fisico, 0)::int AS fisico,
           COALESCE((SELECT SUM(r.qtd) FROM "LojaReserva" r WHERE r."variacaoId" = va.id AND r.status = 'ativa' AND r."expiraEm" > NOW()), 0)::int AS reservado
    FROM "LojaVariacao" va LEFT JOIN "LojaEstoqueSaldo" s ON s."variacaoId" = va.id
    WHERE va.ativo = true AND va."produtoId" = ANY(${ids}) ORDER BY va.ordem, va."createdAt"
  `;
  return produtos
    .map((p) => ({
      slug: p.slug as string,
      nome: p.nome as string,
      descricao: (p.descricao as string | null) ?? null,
      imagens: Array.isArray(p.imagens) ? (p.imagens as string[]) : [],
      origem: p.origem as string,
      variacoes: vars
        .filter((v: any) => v.produtoId === p.id)
        .map((v: any) => {
          const livre = Math.max(Number(v.fisico) - Number(v.reservado), 0);
          return { id: v.id as string, rotulo: v.rotulo as string, precoCentavos: Number(v.precoCentavos), disponivel: livre > 0, poucas: livre > 0 && livre <= 3, maxQtd: Math.min(livre, 10) };
        }),
    }))
    .filter((p) => p.variacoes.length > 0);
}

export async function listarVitrine(): Promise<ProdutoPublico[]> {
  return comBanco(async (sql) => montar(sql, await sql`SELECT id, slug, nome, descricao, imagens, origem FROM "LojaProduto" WHERE status = 'ativo' ORDER BY "createdAt"`));
}

export async function obterProdutoPublico(slug: string): Promise<ProdutoPublico | null> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) return null;
  return comBanco(async (sql) => (await montar(sql, await sql`SELECT id, slug, nome, descricao, imagens, origem FROM "LojaProduto" WHERE status = 'ativo' AND slug = ${slug}`))[0] ?? null);
}
