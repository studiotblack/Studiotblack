import type { Sql } from "@/lib/financeiro-db";
import { SicoobPixClient } from "@/lib/bank/sicoob-pix-client";
import { ErroHttp } from "@/lib/loja/validacao";

// Porta de saída do Pix. Em produção é o Sicoob; nos testes entra um gateway simulado.
export interface PagamentoRecebido { endToEndId: string; valorCentavos: number; horario: string }
export interface GatewayPix {
  criarCobranca(txid: string, p: { valorCentavos: number; nome: string; cpf: string; descricao: string; expiracaoSegundos: number }): Promise<{ pixCopiaECola: string; locId?: string | null }>;
  consultarCobranca(txid: string): Promise<{ status: string; valorCentavos: number; pagamentos: PagamentoRecebido[] }>;
  /** Falha cedo (503) se o Pix não está configurado — antes de gravar pedido ou reservar estoque. */
  verificarConfiguracao?(): Promise<void>;
}

export const centavosDe = (valor: string | number): number => {
  const n = Math.round(Number(valor) * 100);
  if (!Number.isFinite(n) || n < 0) throw new Error("Valor Pix inválido");
  return n;
};
export const reaisDe = (centavos: number): string => (centavos / 100).toFixed(2);

export async function lerConfig(sql: Sql, chave: string): Promise<string | null> {
  const [r] = await sql`SELECT valor FROM "LojaConfig" WHERE chave = ${chave}`;
  return r?.valor ?? null;
}

export async function gravarConfig(sql: Sql, chave: string, valor: string) {
  await sql`INSERT INTO "LojaConfig" (chave, valor) VALUES (${chave}, ${valor}) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, "atualizadoEm" = NOW()`;
}

// Credenciais do Sicoob: as mesmas já cadastradas na conta bancária do studio (Cadastros → Contas).
export async function sicoobConfigurado(sql: Sql): Promise<{ credenciais: boolean; chavePix: string | null }> {
  const [c] = await sql`SELECT 1 AS ok FROM "ContaBancaria" WHERE ativa = true AND "sicoobClientId" IS NOT NULL AND "sicoobCertificado" IS NOT NULL AND "sicoobChavePrivada" IS NOT NULL LIMIT 1`;
  return { credenciais: !!c, chavePix: await lerConfig(sql, "chavePix") };
}

export function gatewaySicoob(sql: Sql): GatewayPix {
  let cache: { cli: SicoobPixClient; chave: string } | null = null;
  const carregar = async () => {
    if (cache) return cache;
    const chave = await lerConfig(sql, "chavePix");
    const [conta] = await sql`
      SELECT "sicoobClientId", "sicoobCertificado", "sicoobChavePrivada" FROM "ContaBancaria"
      WHERE ativa = true AND "sicoobClientId" IS NOT NULL AND "sicoobCertificado" IS NOT NULL AND "sicoobChavePrivada" IS NOT NULL
      ORDER BY "createdAt" LIMIT 1
    `;
    if (!chave || !conta) throw new ErroHttp(503, "Pagamento por Pix ainda não está configurado.");
    cache = { cli: new SicoobPixClient(conta.sicoobClientId, conta.sicoobCertificado, conta.sicoobChavePrivada), chave };
    return cache;
  };
  return {
    async verificarConfiguracao() { await carregar(); },
    async criarCobranca(txid, p) {
      const { cli, chave } = await carregar();
      const r = await cli.criarCobranca(txid, { chave, valor: reaisDe(p.valorCentavos), nome: p.nome, cpf: p.cpf, descricao: p.descricao, expiracaoSegundos: p.expiracaoSegundos });
      if (!r?.pixCopiaECola) throw new Error("Sicoob não devolveu o Pix copia e cola");
      return { pixCopiaECola: String(r.pixCopiaECola), locId: r.loc?.id != null ? String(r.loc.id) : null };
    },
    async consultarCobranca(txid) {
      const { cli } = await carregar();
      const r = await cli.consultarCobranca(txid);
      return {
        status: String(r?.status ?? ""),
        valorCentavos: centavosDe(r?.valor?.original ?? 0),
        pagamentos: (Array.isArray(r?.pix) ? r.pix : [])
          .filter((x: any) => typeof x?.endToEndId === "string" && x.endToEndId.length > 0)
          .map((x: any) => ({ endToEndId: x.endToEndId as string, valorCentavos: centavosDe(x.valor ?? 0), horario: String(x.horario ?? "") })),
      };
    },
  };
}
