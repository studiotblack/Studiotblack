/**
 * Cliente da API Pix do Sicoob (mTLS) — cobrança imediata (cob). Adaptado do projeto Siao.
 * Diferente do cliente de extrato, NÃO desliga a validação do certificado do servidor.
 * Só usar em rotas de servidor (Node).
 */
import https from "https";
import qs from "querystring";
import crypto from "crypto";

const tokens = new Map<string, { token: string; expira: number }>();

export class SicoobPixClient {
  private cert: string;
  private key: string;

  constructor(private clientId: string, cert: string, key: string) {
    this.cert = cert.includes("-----BEGIN") ? cert : cert.replace(/\\n/g, "\n");
    this.key = key.includes("-----BEGIN") ? key : key.replace(/\\n/g, "\n");
  }

  private request(options: https.RequestOptions, body?: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const req = https.request(
        { ...options, cert: this.cert, key: this.key, minVersion: "TLSv1.2", timeout: 20_000, headers: { ...options.headers, client_id: this.clientId } },
        (res) => {
          let data = "";
          res.on("data", (c) => (data += c));
          res.on("end", () => {
            if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
              try { resolve(JSON.parse(data)); } catch { resolve(data); }
            } else {
              // não repete o corpo da resposta no erro (pode conter dados do pagador)
              reject(new Error(`Sicoob HTTP ${res.statusCode}`));
            }
          });
        },
      );
      req.on("timeout", () => req.destroy(new Error("Sicoob: tempo esgotado")));
      req.on("error", reject);
      if (body) req.write(body);
      req.end();
    });
  }

  async getToken(scope = "cob.write cob.read pix.read"): Promise<string> {
    const cacheKey = `${this.clientId}|${scope}`;
    const em = tokens.get(cacheKey);
    if (em && em.expira > Date.now()) return em.token;
    const body = qs.stringify({ grant_type: "client_credentials", client_id: this.clientId, scope });
    const r = await this.request(
      { hostname: "auth.sicoob.com.br", path: "/auth/realms/cooperado/protocol/openid-connect/token", method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) } },
      body,
    );
    if (!r?.access_token) throw new Error("Sicoob: token ausente");
    // cache em memória até 30 s antes de vencer (menos chamadas ao Sicoob, menos risco de limite)
    const dur = Number(r.expires_in);
    tokens.set(cacheKey, { token: r.access_token as string, expira: Date.now() + (Number.isFinite(dur) && dur > 60 ? dur - 30 : 0) * 1000 });
    return r.access_token as string;
  }

  /** txid válido (26–35 alfanuméricos). */
  static gerarTxid(): string {
    return crypto.randomBytes(17).toString("hex");
  }

  async criarCobranca(txid: string, p: { chave: string; valor: string; nome: string; cpf: string; descricao: string; expiracaoSegundos: number }): Promise<any> {
    const token = await this.getToken();
    const body = JSON.stringify({
      calendario: { expiracao: p.expiracaoSegundos },
      devedor: { cpf: p.cpf, nome: p.nome },
      valor: { original: p.valor },
      chave: p.chave,
      solicitacaoPagador: p.descricao.slice(0, 140),
    });
    return this.request(
      { hostname: "api.sicoob.com.br", path: `/pix/api/v2/cob/${txid}`, method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } },
      body,
    );
  }

  /** Webhook cadastrado para a chave Pix (uma chave tem UM webhook só). */
  async consultarWebhook(chave: string): Promise<any> {
    const token = await this.getToken("webhook.read");
    return this.request({ hostname: "api.sicoob.com.br", path: `/pix/api/v2/webhook/${encodeURIComponent(chave)}`, method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  }

  async registrarWebhook(chave: string, webhookUrl: string): Promise<any> {
    const token = await this.getToken("webhook.write");
    const body = JSON.stringify({ webhookUrl });
    return this.request(
      { hostname: "api.sicoob.com.br", path: `/pix/api/v2/webhook/${encodeURIComponent(chave)}`, method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } },
      body,
    );
  }

  async consultarCobranca(txid: string): Promise<any> {
    const token = await this.getToken();
    return this.request({ hostname: "api.sicoob.com.br", path: `/pix/api/v2/cob/${txid}`, method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  }
}
