import type { Sql } from "@/lib/financeiro-db";
import { auditar } from "@/lib/loja/loja-db";
import type { Ator } from "@/lib/loja/estoque";
import * as v from "@/lib/loja/validacao";

// Cadastro de produtos e variações. Produto simples = 1 variação ("Único"). Toda mudança entra na
// auditoria (antes/depois) na mesma transação.
const STATUS = ["rascunho", "ativo", "arquivado"] as const;
const ORIGENS = ["proprio", "revenda"] as const;

export class ErroConflito extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErroConflito";
  }
}

// Só traduz o erro de duplicidade do Postgres (unique) em mensagem clara.
function traduzDuplicidade(e: any, campo: string): never {
  if (e?.code === "23505") {
    const c = String(e.constraint_name ?? "");
    const qual = /slug/i.test(c) ? "endereço (slug)" : /sku/i.test(c) ? "SKU" : campo;
    throw new ErroConflito(`Já existe um registro com este ${qual}.`);
  }
  throw e;
}

export async function listarProdutos(sql: Sql) {
  const produtos = await sql`SELECT * FROM "LojaProduto" ORDER BY "createdAt" DESC`;
  const variacoes = await sql`
    SELECT va.*, s.fisico,
      COALESCE((SELECT SUM(r.qtd) FROM "LojaReserva" r WHERE r."variacaoId" = va.id AND r.status = 'ativa' AND r."expiraEm" > NOW()), 0)::int AS reservado
    FROM "LojaVariacao" va
    LEFT JOIN "LojaEstoqueSaldo" s ON s."variacaoId" = va.id
    ORDER BY va.ordem, va."createdAt"
  `;
  const porProduto = new Map<string, any[]>();
  for (const x of variacoes) (porProduto.get(x.produtoId) ?? porProduto.set(x.produtoId, []).get(x.produtoId)!).push(x);
  return produtos.map((p: any) => ({
    ...p,
    variacoes: (porProduto.get(p.id) ?? [])
      .map((x: any) => {
        const fisico = Number(x.fisico ?? 0);
        const reservado = Number(x.reservado ?? 0);
        return { ...x, fisico, reservado, disponivel: Math.max(fisico - reservado, 0), abaixoDoMinimo: fisico - reservado <= Number(x.estoqueMinimo) };
      }),
  }));
}

export interface NovoProduto {
  nome: unknown; slug: unknown; descricao?: unknown; origem?: unknown; status?: unknown; imagens?: unknown;
  sku: unknown; rotulo?: unknown; precoCentavos: unknown; custoCentavos?: unknown; estoqueMinimo?: unknown; estoqueInicial?: unknown;
}

export async function criarProduto(sql: Sql, body: NovoProduto, a: Ator) {
  const prod = {
    nome: v.texto(body.nome, "nome", 2, 120),
    slug: v.slug(body.slug),
    descricao: v.textoOpcional(body.descricao, "descrição", 5000),
    origem: body.origem === undefined ? "proprio" : v.oneOf(body.origem, "origem", ORIGENS),
    status: body.status === undefined ? "rascunho" : v.oneOf(body.status, "status", STATUS),
    imagens: v.imagens(body.imagens),
  };
  const va = {
    sku: v.sku(body.sku),
    rotulo: body.rotulo === undefined || body.rotulo === "" ? "Único" : v.texto(body.rotulo, "rótulo", 1, 60),
    precoCentavos: v.precoCentavos(body.precoCentavos),
    custoCentavos: v.inteiroOpcional(body.custoCentavos, "custo", 0, 100_000_000),
    estoqueMinimo: body.estoqueMinimo === undefined || body.estoqueMinimo === "" ? 0 : v.inteiro(body.estoqueMinimo, "estoque mínimo", 0, 1_000_000),
  };
  const estoqueInicial = body.estoqueInicial === undefined || body.estoqueInicial === "" ? 0 : v.inteiro(body.estoqueInicial, "estoque inicial", 0, 1_000_000);

  try {
    return await sql.begin(async (tx: any) => {
      const [p] = await tx`
        INSERT INTO "LojaProduto" (slug, nome, descricao, origem, status, imagens)
        VALUES (${prod.slug}, ${prod.nome}, ${prod.descricao}, ${prod.origem}, ${prod.status}, ${tx.json(prod.imagens)})
        RETURNING id
      `;
      const [x] = await tx`
        INSERT INTO "LojaVariacao" ("produtoId", sku, rotulo, "precoCentavos", "custoCentavos", "estoqueMinimo")
        VALUES (${p.id}, ${va.sku}, ${va.rotulo}, ${va.precoCentavos}, ${va.custoCentavos}, ${va.estoqueMinimo})
        RETURNING id
      `;
      await tx`INSERT INTO "LojaEstoqueSaldo" ("variacaoId") VALUES (${x.id})`;
      if (estoqueInicial > 0) {
        await tx`
          INSERT INTO "LojaEstoqueMov" ("variacaoId", tipo, "deltaFisico", motivo, ator)
          VALUES (${x.id}, 'entrada', ${estoqueInicial}, 'Estoque inicial', ${a.ator ?? null})
        `;
        await tx`UPDATE "LojaEstoqueSaldo" SET fisico = ${estoqueInicial}, "updatedAt" = NOW() WHERE "variacaoId" = ${x.id}`;
      }
      await auditar(tx, { entidade: "produto", entidadeId: p.id, acao: "criar", depois: { ...prod, variacao: { ...va, id: x.id }, estoqueInicial }, ator: a.ator, ip: a.ip });
      return { produtoId: p.id as string, variacaoId: x.id as string };
    });
  } catch (e) {
    return traduzDuplicidade(e, "endereço (slug) ou SKU");
  }
}

export async function atualizarProduto(sql: Sql, id: string, body: Record<string, unknown>, a: Ator) {
  const campos: Record<string, unknown> = {};
  if (body.nome !== undefined) campos.nome = v.texto(body.nome, "nome", 2, 120);
  if (body.slug !== undefined) campos.slug = v.slug(body.slug);
  if (body.descricao !== undefined) campos.descricao = v.textoOpcional(body.descricao, "descrição", 5000);
  if (body.origem !== undefined) campos.origem = v.oneOf(body.origem, "origem", ORIGENS);
  if (body.status !== undefined) campos.status = v.oneOf(body.status, "status", STATUS);
  if (body.imagens !== undefined) campos.imagens = v.imagens(body.imagens);
  if (Object.keys(campos).length === 0) throw new v.ErroValidacao("corpo", "Nada para atualizar.");

  try {
    return await sql.begin(async (tx: any) => {
      const [antes] = await tx`SELECT * FROM "LojaProduto" WHERE id = ${id} FOR UPDATE`;
      if (!antes) return null;
      // Só publica (status ativo) se existir ao menos uma variação ativa com preço — evita vitrine vazia.
      if (campos.status === "ativo") {
        const [n] = await tx`SELECT COUNT(*)::int AS n FROM "LojaVariacao" WHERE "produtoId" = ${id} AND ativo = true`;
        if (n.n === 0) throw new v.ErroValidacao("status", "Para publicar, o produto precisa de ao menos uma variação ativa.");
      }
      if (campos.status === "arquivado" && antes.status !== "arquivado") {
        const [res] = await tx`
          SELECT COUNT(*)::int AS n FROM "LojaReserva" r JOIN "LojaVariacao" va ON va.id = r."variacaoId"
          WHERE va."produtoId" = ${id} AND r.status = 'ativa' AND r."expiraEm" > NOW()
        `;
        if (res.n > 0) throw new ErroConflito(`Há ${res.n} reserva(s) ativa(s) neste produto. Aguarde vencerem antes de arquivar.`);
      }
      const [depois] = await tx`
        UPDATE "LojaProduto" SET
          nome = ${(campos.nome as string) ?? antes.nome},
          slug = ${(campos.slug as string) ?? antes.slug},
          descricao = ${campos.descricao === undefined ? antes.descricao : (campos.descricao as string | null)},
          origem = ${(campos.origem as string) ?? antes.origem},
          status = ${(campos.status as string) ?? antes.status},
          imagens = ${tx.json((campos.imagens as string[]) ?? antes.imagens)},
          "updatedAt" = NOW()
        WHERE id = ${id} RETURNING *
      `;
      await auditar(tx, { entidade: "produto", entidadeId: id, acao: "atualizar", antes, depois, ator: a.ator, ip: a.ip });
      return depois;
    });
  } catch (e) {
    return traduzDuplicidade(e, "endereço (slug)");
  }
}

export async function adicionarVariacao(sql: Sql, produtoId: string, body: Record<string, unknown>, a: Ator) {
  const va = {
    sku: v.sku(body.sku),
    rotulo: v.texto(body.rotulo, "rótulo", 1, 60),
    precoCentavos: v.precoCentavos(body.precoCentavos),
    custoCentavos: v.inteiroOpcional(body.custoCentavos, "custo", 0, 100_000_000),
    estoqueMinimo: body.estoqueMinimo === undefined || body.estoqueMinimo === "" ? 0 : v.inteiro(body.estoqueMinimo, "estoque mínimo", 0, 1_000_000),
  };
  try {
    return await sql.begin(async (tx: any) => {
      const [p] = await tx`SELECT id FROM "LojaProduto" WHERE id = ${produtoId} FOR UPDATE`;
      if (!p) return null;
      const [x] = await tx`
        INSERT INTO "LojaVariacao" ("produtoId", sku, rotulo, "precoCentavos", "custoCentavos", "estoqueMinimo", ordem)
        VALUES (${produtoId}, ${va.sku}, ${va.rotulo}, ${va.precoCentavos}, ${va.custoCentavos}, ${va.estoqueMinimo},
                (SELECT COALESCE(MAX(ordem), 0) + 1 FROM "LojaVariacao" WHERE "produtoId" = ${produtoId}))
        RETURNING id
      `;
      await tx`INSERT INTO "LojaEstoqueSaldo" ("variacaoId") VALUES (${x.id})`;
      await auditar(tx, { entidade: "variacao", entidadeId: x.id, acao: "criar", depois: { produtoId, ...va }, ator: a.ator, ip: a.ip });
      return { variacaoId: x.id as string };
    });
  } catch (e) {
    return traduzDuplicidade(e, "SKU");
  }
}

export async function atualizarVariacao(sql: Sql, id: string, body: Record<string, unknown>, a: Ator) {
  const campos: Record<string, unknown> = {};
  if (body.rotulo !== undefined) campos.rotulo = v.texto(body.rotulo, "rótulo", 1, 60);
  if (body.sku !== undefined) campos.sku = v.sku(body.sku);
  if (body.precoCentavos !== undefined) campos.precoCentavos = v.precoCentavos(body.precoCentavos);
  if (body.custoCentavos !== undefined) campos.custoCentavos = v.inteiroOpcional(body.custoCentavos, "custo", 0, 100_000_000);
  if (body.estoqueMinimo !== undefined) campos.estoqueMinimo = v.inteiro(body.estoqueMinimo, "estoque mínimo", 0, 1_000_000);
  if (body.ativo !== undefined) {
    if (typeof body.ativo !== "boolean") throw new v.ErroValidacao("ativo", "ativo: use verdadeiro ou falso.");
    campos.ativo = body.ativo;
  }
  if (Object.keys(campos).length === 0) throw new v.ErroValidacao("corpo", "Nada para atualizar.");

  try {
    return await sql.begin(async (tx: any) => {
      // trava o PRODUTO antes da variação (mesma ordem de atualizarProduto: sem corrida publicar × desativar)
      const [pre] = await tx`SELECT "produtoId" FROM "LojaVariacao" WHERE id = ${id}`;
      if (!pre) return null;
      const [prod] = await tx`SELECT status FROM "LojaProduto" WHERE id = ${pre.produtoId} FOR UPDATE`;
      const [antes] = await tx`SELECT * FROM "LojaVariacao" WHERE id = ${id} FOR UPDATE`;
      if (!antes) return null;
      if (campos.ativo === false && antes.ativo) {
        const [res] = await tx`SELECT COUNT(*)::int AS n FROM "LojaReserva" WHERE "variacaoId" = ${id} AND status = 'ativa' AND "expiraEm" > NOW()`;
        if (res.n > 0) throw new ErroConflito(`Há ${res.n} reserva(s) ativa(s) nesta variação. Aguarde vencerem ou liberem antes de desativar.`);
        if (prod?.status === "ativo") {
          const [outras] = await tx`SELECT COUNT(*)::int AS n FROM "LojaVariacao" WHERE "produtoId" = ${pre.produtoId} AND ativo = true AND id <> ${id}`;
          if (outras.n === 0) throw new v.ErroValidacao("ativo", "Não dá para desativar a única variação ativa de um produto publicado. Tire o produto do ar primeiro.");
        }
      }
      const [depois] = await tx`
        UPDATE "LojaVariacao" SET
          rotulo = ${(campos.rotulo as string) ?? antes.rotulo},
          sku = ${(campos.sku as string) ?? antes.sku},
          "precoCentavos" = ${(campos.precoCentavos as number) ?? antes.precoCentavos},
          "custoCentavos" = ${campos.custoCentavos === undefined ? antes.custoCentavos : (campos.custoCentavos as number | null)},
          "estoqueMinimo" = ${(campos.estoqueMinimo as number) ?? antes.estoqueMinimo},
          ativo = ${(campos.ativo as boolean) ?? antes.ativo},
          "updatedAt" = NOW()
        WHERE id = ${id} RETURNING *
      `;
      await auditar(tx, { entidade: "variacao", entidadeId: id, acao: "atualizar", antes, depois, ator: a.ator, ip: a.ip });
      return depois;
    });
  } catch (e) {
    return traduzDuplicidade(e, "SKU");
  }
}
