import type { Sql } from "@/lib/financeiro-db";

// Módulo LOJA — fase 1: produtos, variações, estoque (livro de movimentações + saldo com
// reserva) e auditoria. Pedidos, pagamentos e cupons entram nas fases seguintes.
//
// Mesmo padrão do financeiro-db/compras-db: DDL SEQUENCIAL, NUNCA em transação (ver CLAUDE.md —
// deadlock sob concorrência). Tabelas novas já nascem com RLS ligado (o sistema acessa pelo
// usuário postgres, que ignora RLS; a API pública do Supabase fica sem acesso).
//
// Regras de projeto:
//  • dinheiro SEMPRE em centavos inteiros;
//  • LojaEstoqueMov e LojaAuditoria são APPEND-ONLY (trigger bloqueia UPDATE/DELETE);
//  • LojaEstoqueSaldo é cache do livro-razão e é atualizado na MESMA transação do movimento;
//  • CHECKs no banco impedem saldo negativo e reserva maior que o estoque físico.
let tablesEnsured = false;

export const TIPOS_MOVIMENTO = ["entrada", "ajuste", "reserva", "liberacao", "venda", "devolucao"] as const;
export type TipoMovimento = (typeof TIPOS_MOVIMENTO)[number];

export async function ensureLojaTables(sql: Sql) {
  if (tablesEnsured) return;

  await sql`
    CREATE TABLE IF NOT EXISTS "LojaProduto" (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      slug TEXT NOT NULL,
      nome TEXT NOT NULL,
      descricao TEXT,
      origem TEXT NOT NULL DEFAULT 'proprio',
      status TEXT NOT NULL DEFAULT 'rascunho',
      imagens JSONB NOT NULL DEFAULT '[]'::jsonb,
      "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT "LojaProduto_status_chk" CHECK (status IN ('rascunho','ativo','arquivado')),
      CONSTRAINT "LojaProduto_origem_chk" CHECK (origem IN ('proprio','revenda'))
    )
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "LojaProduto_slug_key" ON "LojaProduto" (slug)`;

  await sql`
    CREATE TABLE IF NOT EXISTS "LojaVariacao" (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      "produtoId" TEXT NOT NULL REFERENCES "LojaProduto"(id),
      sku TEXT NOT NULL,
      rotulo TEXT NOT NULL DEFAULT 'Único',
      "precoCentavos" INT NOT NULL,
      "custoCentavos" INT,
      "estoqueMinimo" INT NOT NULL DEFAULT 0,
      ativo BOOLEAN NOT NULL DEFAULT true,
      ordem INT NOT NULL DEFAULT 0,
      "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT "LojaVariacao_preco_chk" CHECK ("precoCentavos" > 0 AND "precoCentavos" <= 100000000),
      CONSTRAINT "LojaVariacao_custo_chk" CHECK ("custoCentavos" IS NULL OR "custoCentavos" >= 0),
      CONSTRAINT "LojaVariacao_minimo_chk" CHECK ("estoqueMinimo" >= 0)
    )
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "LojaVariacao_sku_key" ON "LojaVariacao" (sku)`;
  await sql`CREATE INDEX IF NOT EXISTS "LojaVariacao_produto_idx" ON "LojaVariacao" ("produtoId")`;

  // Saldo atual (cache do livro-razão). fisico = unidades no estoque; reservado = parte dele
  // prometida a pedidos em andamento. Disponível para venda = fisico - reservado.
  await sql`
    CREATE TABLE IF NOT EXISTS "LojaEstoqueSaldo" (
      "variacaoId" TEXT PRIMARY KEY REFERENCES "LojaVariacao"(id),
      fisico INT NOT NULL DEFAULT 0,
      reservado INT NOT NULL DEFAULT 0,
      "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT "LojaEstoqueSaldo_fisico_chk" CHECK (fisico >= 0),
      CONSTRAINT "LojaEstoqueSaldo_reservado_chk" CHECK (reservado >= 0),
      CONSTRAINT "LojaEstoqueSaldo_reservado_max_chk" CHECK (reservado <= fisico)
    )
  `;

  // Livro-razão: cada linha diz quanto mexeu no físico e no reservado. Só INSERT.
  await sql`
    CREATE TABLE IF NOT EXISTS "LojaEstoqueMov" (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      "variacaoId" TEXT NOT NULL REFERENCES "LojaVariacao"(id),
      tipo TEXT NOT NULL,
      "deltaFisico" INT NOT NULL DEFAULT 0,
      "deltaReservado" INT NOT NULL DEFAULT 0,
      "reservaId" TEXT,
      "pedidoId" TEXT,
      motivo TEXT,
      ator TEXT,
      "criadoEm" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT "LojaEstoqueMov_tipo_chk" CHECK (tipo IN ('entrada','ajuste','reserva','liberacao','venda','devolucao'))
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS "LojaEstoqueMov_variacao_idx" ON "LojaEstoqueMov" ("variacaoId", "criadoEm" DESC)`;

  await sql`
    CREATE TABLE IF NOT EXISTS "LojaReserva" (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      "variacaoId" TEXT NOT NULL REFERENCES "LojaVariacao"(id),
      "pedidoId" TEXT,
      qtd INT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ativa',
      "expiraEm" TIMESTAMPTZ NOT NULL,
      "criadoEm" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      "atualizadoEm" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT "LojaReserva_qtd_chk" CHECK (qtd > 0),
      CONSTRAINT "LojaReserva_status_chk" CHECK (status IN ('ativa','consumida','liberada','expirada'))
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS "LojaReserva_status_expira_idx" ON "LojaReserva" (status, "expiraEm")`;
  await sql`CREATE INDEX IF NOT EXISTS "LojaReserva_variacao_idx" ON "LojaReserva" ("variacaoId", status)`;

  await sql`
    CREATE TABLE IF NOT EXISTS "LojaAuditoria" (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
      entidade TEXT NOT NULL,
      "entidadeId" TEXT,
      acao TEXT NOT NULL,
      antes JSONB,
      depois JSONB,
      ator TEXT,
      ip TEXT,
      "criadoEm" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS "LojaAuditoria_entidade_idx" ON "LojaAuditoria" (entidade, "entidadeId", "criadoEm" DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS "LojaAuditoria_data_idx" ON "LojaAuditoria" ("criadoEm" DESC)`;

  // Livro-razão e auditoria não podem ser alterados nem apagados (nem por bug de rota).
  // SKU não diferencia maiúscula de minúscula ("ABC-1" e "abc-1" são o mesmo código).
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS "LojaVariacao_sku_lower_key" ON "LojaVariacao" (lower(sku))`;

  // DDL que pede trava forte (trigger, RLS) só roda se ainda NÃO estiver aplicado — senão toda
  // instância nova (cold start) enfileirava atrás de transações de estoque em andamento.
  const [fn] = await sql`SELECT 1 AS ok FROM pg_proc WHERE proname = 'loja_bloqueia_alteracao'`;
  if (!fn) {
    try {
      await sql.unsafe(`
        CREATE OR REPLACE FUNCTION loja_bloqueia_alteracao() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'tabela % é append-only: % não é permitido', TG_TABLE_NAME, TG_OP;
        END;
        $$ LANGUAGE plpgsql
      `);
    } catch (e: any) {
      if (e?.code !== "XX000" && e?.code !== "23505") throw e; // outra instância criou ao mesmo tempo
    }
  }
  const gatilhos = new Set((await sql`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal`).map((r: any) => r.tgname as string));
  for (const t of ["LojaEstoqueMov", "LojaAuditoria"]) {
    if (!gatilhos.has(`${t}_append_only`)) {
      await sql.unsafe(`CREATE OR REPLACE TRIGGER "${t}_append_only" BEFORE UPDATE OR DELETE ON "${t}" FOR EACH ROW EXECUTE FUNCTION loja_bloqueia_alteracao()`);
    }
    // TRUNCATE não passa pelo gatilho de linha: bloqueio próprio.
    if (!gatilhos.has(`${t}_no_truncate`)) {
      await sql.unsafe(`CREATE OR REPLACE TRIGGER "${t}_no_truncate" BEFORE TRUNCATE ON "${t}" FOR EACH STATEMENT EXECUTE FUNCTION loja_bloqueia_alteracao()`);
    }
  }

  // Mesma regra do alerta de segurança de 03/10 (RLS): tabelas novas já nascem fechadas.
  const tabelas = ["LojaProduto", "LojaVariacao", "LojaEstoqueSaldo", "LojaEstoqueMov", "LojaReserva", "LojaAuditoria"];
  const comRls = new Set((await sql`SELECT relname FROM pg_class WHERE relrowsecurity AND relname = ANY(${tabelas})`).map((r: any) => r.relname as string));
  for (const t of tabelas) {
    if (!comRls.has(t)) await sql.unsafe(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY`);
  }
  // A API pública do Supabase (anon/authenticated) não deve tocar nestas tabelas.
  const [papeis] = await sql`SELECT COUNT(*)::int AS n FROM pg_roles WHERE rolname IN ('anon','authenticated')`;
  if (papeis.n === 2) {
    const [priv] = await sql`SELECT has_table_privilege('anon', '"LojaProduto"', 'SELECT') AS anon`;
    if (priv.anon) {
      for (const t of tabelas) await sql.unsafe(`REVOKE ALL ON "${t}" FROM anon, authenticated`);
    }
  }

  tablesEnsured = true;
}

// Registra quem fez o quê. `tx` pode ser a própria conexão ou uma transação em andamento
// (assim a trilha de auditoria entra ou sai junto com a mudança).
export async function auditar(
  tx: Sql,
  e: { entidade: string; entidadeId?: string | null; acao: string; antes?: unknown; depois?: unknown; ator?: string | null; ip?: string | null },
) {
  await tx`
    INSERT INTO "LojaAuditoria" (entidade, "entidadeId", acao, antes, depois, ator, ip)
    VALUES (${e.entidade}, ${e.entidadeId ?? null}, ${e.acao},
            ${e.antes === undefined ? null : tx.json(e.antes as any)},
            ${e.depois === undefined ? null : tx.json(e.depois as any)},
            ${e.ator ?? null}, ${e.ip ?? null})
  `;
}
