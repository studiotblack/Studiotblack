"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Boxes, ClipboardList, History, Pencil, Plus, RefreshCw, ShieldCheck, Store } from "lucide-react";

// Painel da LOJA (fase 1): produtos, variações, estoque com reserva, movimentos e auditoria.
// Pedidos, pagamentos e cupons entram nas próximas fases. Preços sempre em centavos no servidor.

interface Variacao {
  id: string; produtoId: string; sku: string; rotulo: string; precoCentavos: number; custoCentavos: number | null;
  estoqueMinimo: number; ativo: boolean; fisico: number; reservado: number; disponivel: number; abaixoDoMinimo: boolean;
}
interface Produto { id: string; slug: string; nome: string; descricao: string | null; origem: "proprio" | "revenda"; status: "rascunho" | "ativo" | "arquivado"; variacoes: Variacao[] }
interface Movimento { id: string; tipo: string; deltaFisico: number; deltaReservado: number; motivo: string | null; ator: string | null; criadoEm: string; sku: string; rotulo: string; produtoNome: string }
interface EventoAuditoria { id: string; entidade: string; acao: string; ator: string | null; criadoEm: string; antes: unknown; depois: unknown }

interface PedidoItem { sku: string; nome: string; rotulo: string; qtd: number; precoCentavos: number }
interface Pedido {
  id: string; numero: number; status: string; clienteNome: string; clienteEmail: string; clienteTelefone: string; clienteCpfFinal: string;
  observacao: string | null; totalCentavos: number; criadoEm: string; pagoEm: string | null; pagamentoStatus: string | null; txid: string | null; itens: PedidoItem[];
}
interface ConfigPix { credenciais: boolean; chavePix: string | null; webhookSecretConfigurado: boolean }

type Aba = "produtos" | "pedidos" | "movimentos" | "auditoria";

const STATUS_PEDIDO: Record<string, { label: string; badge: string }> = {
  aguardando_pagamento: { label: "Aguardando Pix", badge: "badge-warning" },
  pago: { label: "Pago", badge: "badge-success" },
  pago_sem_estoque: { label: "Pago sem estoque — agir!", badge: "badge-danger" },
  expirado: { label: "Expirado", badge: "badge-info" },
  cancelado: { label: "Cancelado", badge: "badge-info" },
  reembolsado: { label: "Reembolsado", badge: "badge-info" },
};

const brl = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const reaisParaCentavos = (s: string) => Math.round(Number(String(s).replace(/\./g, "").replace(",", ".")) * 100);
const slugify = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

const STATUS_BADGE: Record<string, string> = { rascunho: "badge-warning", ativo: "badge-success", arquivado: "badge-info" };
const TIPO_LABEL: Record<string, string> = { entrada: "Entrada", ajuste: "Ajuste", reserva: "Reserva", liberacao: "Liberação", venda: "Venda", devolucao: "Devolução" };

const inp: React.CSSProperties = {
  width: "100%", padding: "0.55rem 0.7rem", fontSize: "0.95rem", borderRadius: 8,
  border: "1px solid var(--color-border-light)", background: "var(--color-surface-2)", color: "var(--color-cream)",
};

async function api<T = any>(url: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Erro na requisição");
  return j as T;
}

export default function LojaPage() {
  const [aba, setAba] = useState<Aba>("produtos");
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [movimentos, setMovimentos] = useState<Movimento[]>([]);
  const [eventos, setEventos] = useState<EventoAuditoria[]>([]);
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [config, setConfig] = useState<ConfigPix | null>(null);
  const [chaveInput, setChaveInput] = useState("");
  const [reembolsar, setReembolsar] = useState<Pedido | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  const [modalProduto, setModalProduto] = useState<Produto | "novo" | null>(null);
  const [modalVariacao, setModalVariacao] = useState<{ produto: Produto; variacao: Variacao | null } | null>(null);
  const [modalEstoque, setModalEstoque] = useState<{ produto: Produto; variacao: Variacao } | null>(null);

  const avisar = (t: string) => { setMsg(t); setTimeout(() => setMsg(""), 5000); };

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const [p, m, a, pe, cf] = await Promise.all([
        api<{ produtos: Produto[] }>("/api/loja/admin/produtos"),
        api<{ movimentos: Movimento[] }>("/api/loja/admin/movimentos?limite=100"),
        api<{ eventos: EventoAuditoria[] }>("/api/loja/admin/auditoria?limite=100"),
        api<{ pedidos: Pedido[] }>("/api/loja/admin/pedidos?status=todos"),
        api<ConfigPix>("/api/loja/admin/config"),
      ]);
      setProdutos(p.produtos); setMovimentos(m.movimentos); setEventos(a.eventos); setPedidos(pe.pedidos); setConfig(cf); setErro("");
    } catch (e: any) {
      setErro(e.message || "Erro ao carregar a loja");
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const kpis = useMemo(() => {
    const vars = produtos.flatMap((p) => p.variacoes.filter((v) => v.ativo));
    return {
      ativos: produtos.filter((p) => p.status === "ativo").length,
      disponivel: vars.reduce((s, v) => s + v.disponivel, 0),
      reservado: vars.reduce((s, v) => s + v.reservado, 0),
      baixos: vars.filter((v) => v.abaixoDoMinimo).length,
    };
  }, [produtos]);

  const limpar = async () => {
    try { const r = await api<{ liberadas: number }>("/api/loja/admin/limpeza", "POST"); avisar(`${r.liberadas} reserva(s) vencida(s) liberada(s).`); carregar(); }
    catch (e: any) { setErro(e.message); }
  };
  const conferir = async () => {
    try {
      const r = await api<{ divergencias: unknown[] }>("/api/loja/admin/limpeza");
      avisar(r.divergencias.length === 0 ? "Estoque conferido: saldo bate com o livro de movimentações." : `ATENÇÃO: ${r.divergencias.length} divergência(s) entre saldo e livro de movimentações.`);
    } catch (e: any) { setErro(e.message); }
  };
  const mudarStatus = async (p: Produto, status: Produto["status"]) => {
    try { await api(`/api/loja/admin/produtos/${p.id}`, "PATCH", { status }); avisar(`“${p.nome}” agora está ${status}.`); carregar(); }
    catch (e: any) { setErro(e.message); }
  };

  const salvarChave = async () => {
    try { await api("/api/loja/admin/config", "PUT", { chavePix: chaveInput.trim() }); avisar("Chave Pix salva."); setChaveInput(""); carregar(); }
    catch (e: any) { setErro(e.message); }
  };
  const acaoPedido = async (p: Pedido, acao: "conferir" | "cancelar" | "reprocessar", ok: string) => {
    try {
      const r = await api<{ ok?: boolean; motivo?: string }>(`/api/loja/admin/pedidos/${p.id}`, "POST", { acao });
      avisar(acao === "conferir" ? (r.ok ? `Pedido ${p.numero}: pagamento confirmado.` : `Pedido ${p.numero}: Pix ainda não foi pago (${r.motivo ?? "sem retorno"}).`) : ok);
      carregar();
    } catch (e: any) { setErro(e.message); }
  };
  const pedidosAtencao = pedidos.filter((p) => p.status === "pago_sem_estoque").length;
  const vendido = pedidos.filter((p) => p.status === "pago").reduce((s, p) => s + p.totalCentavos, 0);

  const abas: { id: Aba; label: string; icon: React.ReactNode }[] = [
    { id: "produtos", label: "Produtos e estoque", icon: <Boxes size={14} /> },
    { id: "pedidos", label: `Vendas no site${pedidosAtencao ? ` (${pedidosAtencao}!)` : ""}`, icon: <Store size={14} /> },
    { id: "movimentos", label: "Movimentos", icon: <ClipboardList size={14} /> },
    { id: "auditoria", label: "Auditoria", icon: <History size={14} /> },
  ];

  return (
    <div style={{ padding: "1.5rem", maxWidth: 1100, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "1rem", flexWrap: "wrap" }}>
        <Store size={22} color="var(--color-gold)" />
        <h1 style={{ margin: 0, fontSize: "1.4rem", color: "var(--color-cream)", flex: 1 }}>Loja</h1>
        <button className="btn btn-ghost btn-sm" onClick={conferir} title="Confere o saldo contra o livro de movimentações"><ShieldCheck size={14} /> Conferir estoque</button>
        <button className="btn btn-ghost btn-sm" onClick={limpar} title="Devolve ao estoque as reservas que venceram"><RefreshCw size={14} /> Liberar reservas vencidas</button>
        <button className="btn btn-gold btn-sm" onClick={() => setModalProduto("novo")}><Plus size={14} /> Novo produto</button>
      </div>

      <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem", flexWrap: "wrap" }}>
        {abas.map((a) => (
          <button key={a.id} className={`btn btn-sm ${aba === a.id ? "btn-gold" : "btn-ghost"}`} onClick={() => setAba(a.id)}>{a.icon} {a.label}</button>
        ))}
      </div>

      {msg && <div className="badge badge-success" style={{ marginBottom: "0.75rem" }}>{msg}</div>}
      {erro && <div className="badge badge-danger" style={{ marginBottom: "0.75rem" }}>{erro}</div>}
      {carregando && <div style={{ color: "var(--color-muted)" }}>Carregando…</div>}

      {!carregando && aba === "produtos" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
            <Kpi titulo="Produtos publicados" valor={kpis.ativos} />
            <Kpi titulo="Unidades disponíveis" valor={kpis.disponivel} />
            <Kpi titulo="Em reserva (pedidos abertos)" valor={kpis.reservado} />
            <Kpi titulo="Estoque baixo" valor={kpis.baixos} alerta={kpis.baixos > 0} />
          </div>

          {produtos.length === 0 && (
            <section className="card" style={{ textAlign: "center", padding: "2rem" }}>
              <div style={{ color: "var(--color-cream)", fontSize: "1.05rem", marginBottom: "0.4rem" }}>Nenhum produto cadastrado</div>
              <div style={{ color: "var(--color-muted)", marginBottom: "1rem" }}>Cadastre o primeiro produto. Ele começa como rascunho e só aparece na loja quando você publicar.</div>
              <button className="btn btn-gold" onClick={() => setModalProduto("novo")}><Plus size={16} /> Cadastrar produto</button>
            </section>
          )}

          {produtos.map((p) => (
            <section key={p.id} className="card">
              <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
                <h2 style={{ margin: 0, fontSize: "1.1rem", color: "var(--color-cream)" }}>{p.nome}</h2>
                <span className={`badge ${STATUS_BADGE[p.status]}`}>{p.status}</span>
                <span className="badge badge-info">{p.origem === "proprio" ? "produto próprio" : "revenda"}</span>
                <span style={{ color: "var(--color-muted)", fontSize: "0.8rem", flex: 1 }}>/{p.slug}</span>
                <button className="btn btn-ghost btn-sm" onClick={() => setModalProduto(p)}><Pencil size={13} /> Editar</button>
                {p.status !== "ativo" && <button className="btn btn-success btn-sm" onClick={() => mudarStatus(p, "ativo")}>Publicar</button>}
                {p.status === "ativo" && <button className="btn btn-ghost btn-sm" onClick={() => mudarStatus(p, "rascunho")}>Tirar do ar</button>}
                {p.status !== "arquivado" && <button className="btn btn-ghost btn-sm" onClick={() => mudarStatus(p, "arquivado")}>Arquivar</button>}
              </div>

              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
                  <thead>
                    <tr style={{ color: "var(--color-muted)", textAlign: "left", fontSize: "0.75rem" }}>
                      <th style={{ padding: "0.4rem" }}>Variação / SKU</th><th>Preço</th><th>Custo</th><th>Disponível</th><th>Físico</th><th>Reservado</th><th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.variacoes.map((v) => (
                      <tr key={v.id} style={{ borderTop: "1px solid var(--color-border)", opacity: v.ativo ? 1 : 0.55 }}>
                        <td style={{ padding: "0.55rem 0.4rem" }}>
                          <div style={{ color: "var(--color-cream)" }}>{v.rotulo}{!v.ativo && " (inativa)"}</div>
                          <div style={{ color: "var(--color-muted)", fontSize: "0.75rem" }}>{v.sku}</div>
                        </td>
                        <td style={{ color: "var(--color-cream)" }}>{brl(v.precoCentavos)}</td>
                        <td style={{ color: "var(--color-muted)" }}>{v.custoCentavos != null ? brl(v.custoCentavos) : "—"}</td>
                        <td>
                          <b style={{ color: v.disponivel === 0 ? "var(--color-danger)" : "var(--color-cream)" }}>{v.disponivel}</b>
                          {v.abaixoDoMinimo && <span title={`Mínimo: ${v.estoqueMinimo}`} style={{ marginLeft: 6, color: "var(--color-warning)" }}><AlertTriangle size={13} style={{ verticalAlign: "-2px" }} /> baixo</span>}
                        </td>
                        <td style={{ color: "var(--color-cream-dim)" }}>{v.fisico}</td>
                        <td style={{ color: "var(--color-cream-dim)" }}>{v.reservado}</td>
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          <button className="btn btn-gold btn-sm" onClick={() => setModalEstoque({ produto: p, variacao: v })}>Estoque</button>{" "}
                          <button className="btn btn-ghost btn-sm" onClick={() => setModalVariacao({ produto: p, variacao: v })}><Pencil size={13} /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ marginTop: "0.6rem" }}>
                <button className="btn btn-ghost btn-sm" onClick={() => setModalVariacao({ produto: p, variacao: null })}><Plus size={13} /> Adicionar variação</button>
              </div>
            </section>
          ))}
        </div>
      )}

      {!carregando && aba === "pedidos" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <section className="card">
            <h2 style={{ margin: "0 0 0.5rem", fontSize: "1.05rem", color: "var(--color-cream)" }}>Pagamento por Pix (Sicoob)</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: "0.9rem", color: "var(--color-cream-dim)" }}>
              <div>Credenciais do Sicoob: {config?.credenciais ? <span className="badge badge-success">encontradas</span> : <span className="badge badge-danger">faltam (Cadastros → Contas Bancárias)</span>}</div>
              <div>Chave Pix das cobranças: {config?.chavePix ? <b style={{ color: "var(--color-cream)" }}>{config.chavePix}</b> : <span className="badge badge-warning">não informada</span>}</div>
              <div>Segredo do webhook: {config?.webhookSecretConfigurado ? <span className="badge badge-success">configurado</span> : <span className="badge badge-warning">falta LOJA_PIX_WEBHOOK_SECRET na Vercel</span>}</div>
            </div>
            <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.75rem", flexWrap: "wrap" }}>
              <input style={{ ...inp, maxWidth: 320 }} placeholder="Chave Pix (CNPJ, e-mail, celular ou aleatória)" value={chaveInput} onChange={(e) => setChaveInput(e.target.value)} />
              <button className="btn btn-gold btn-sm" disabled={chaveInput.trim().length < 5} onClick={salvarChave}>Salvar chave</button>
            </div>
          </section>

          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
            <Kpi titulo="Pedidos" valor={pedidos.length} />
            <Kpi titulo="Aguardando Pix" valor={pedidos.filter((p) => p.status === "aguardando_pagamento").length} />
            <Kpi titulo="Pagos" valor={pedidos.filter((p) => p.status === "pago").length} />
            <Kpi titulo="Pagos sem estoque" valor={pedidosAtencao} alerta={pedidosAtencao > 0} />
          </div>
          <div style={{ color: "var(--color-muted)", fontSize: "0.85rem" }}>Total vendido (pagos): <b style={{ color: "var(--color-gold)" }}>{brl(vendido)}</b></div>

          {pedidos.length === 0 && <section className="card" style={{ color: "var(--color-muted)" }}>Nenhum pedido ainda. Eles aparecem aqui quando a loja pública receber compras.</section>}
          {pedidos.map((p) => {
            const st = STATUS_PEDIDO[p.status] ?? { label: p.status, badge: "badge-info" };
            return (
              <section key={p.id} className="card">
                <div style={{ display: "flex", gap: "0.6rem", alignItems: "center", flexWrap: "wrap" }}>
                  <b style={{ color: "var(--color-cream)" }}>Pedido {p.numero}</b>
                  <span className={`badge ${st.badge}`}>{st.label}</span>
                  <span style={{ color: "var(--color-muted)", fontSize: "0.8rem", flex: 1 }}>{dataHora(p.criadoEm)}</span>
                  <b style={{ color: "var(--color-gold)" }}>{brl(p.totalCentavos)}</b>
                </div>
                <div style={{ color: "var(--color-cream-dim)", fontSize: "0.9rem", margin: "0.4rem 0" }}>
                  {p.clienteNome} · {p.clienteTelefone} · {p.clienteEmail} · CPF final {p.clienteCpfFinal}
                  {p.observacao && <div style={{ color: "var(--color-muted)" }}>Obs.: {p.observacao}</div>}
                </div>
                <div style={{ fontSize: "0.9rem", color: "var(--color-cream)" }}>
                  {p.itens.map((i, k) => <div key={k}>{i.qtd}× {i.nome} · {i.rotulo} <span style={{ color: "var(--color-muted)" }}>({i.sku}, {brl(i.precoCentavos)})</span></div>)}
                </div>
                {p.status === "pago_sem_estoque" && (
                  <div style={{ marginTop: "0.5rem", color: "var(--color-warning)", fontSize: "0.85rem" }}>
                    O cliente pagou mas não havia estoque. Combine a entrega pelo WhatsApp ({p.clienteTelefone}) ou reembolse.
                  </div>
                )}
                <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.6rem", flexWrap: "wrap" }}>
                  {p.status === "pago_sem_estoque" && <button className="btn btn-gold btn-sm" onClick={() => acaoPedido(p, "reprocessar", `Pedido ${p.numero} reprocessado.`)}>Já repus o estoque: reprocessar</button>}
                  {p.status === "aguardando_pagamento" && <button className="btn btn-ghost btn-sm" onClick={() => acaoPedido(p, "conferir", "")}><RefreshCw size={13} /> Conferir pagamento</button>}
                  {p.status === "aguardando_pagamento" && <button className="btn btn-ghost btn-sm" onClick={() => acaoPedido(p, "cancelar", `Pedido ${p.numero} cancelado.`)}>Cancelar</button>}
                  {(p.status === "pago" || p.status === "pago_sem_estoque") && <button className="btn btn-ghost btn-sm" onClick={() => setReembolsar(p)}>Marcar como reembolsado</button>}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {!carregando && aba === "movimentos" && (
        <section className="card">
          <h2 style={{ margin: "0 0 0.75rem", fontSize: "1.05rem", color: "var(--color-cream)" }}>Livro de movimentações do estoque</h2>
          {movimentos.length === 0 && <div style={{ color: "var(--color-muted)" }}>Nenhum movimento ainda.</div>}
          {movimentos.map((m) => (
            <div key={m.id} style={{ display: "flex", gap: "0.6rem", alignItems: "center", flexWrap: "wrap", padding: "0.45rem 0.25rem", borderBottom: "1px solid var(--color-border)" }}>
              <span style={{ color: "var(--color-muted)", fontSize: "0.8rem", minWidth: 105 }}>{dataHora(m.criadoEm)}</span>
              <span className="badge badge-info">{TIPO_LABEL[m.tipo] ?? m.tipo}</span>
              <span style={{ color: "var(--color-cream)", flex: 1 }}>{m.produtoNome} · {m.rotulo} <span style={{ color: "var(--color-muted)", fontSize: "0.75rem" }}>{m.sku}</span></span>
              <b style={{ color: m.deltaFisico < 0 ? "var(--color-danger)" : m.deltaFisico > 0 ? "var(--color-success)" : "var(--color-cream-dim)" }}>
                {m.deltaFisico !== 0 ? `${m.deltaFisico > 0 ? "+" : ""}${m.deltaFisico} físico` : `${m.deltaReservado > 0 ? "+" : ""}${m.deltaReservado} reservado`}
              </b>
              <span style={{ color: "var(--color-muted)", fontSize: "0.8rem", flexBasis: "100%" }}>{m.motivo}{m.ator ? ` · ${m.ator}` : ""}</span>
            </div>
          ))}
        </section>
      )}

      {!carregando && aba === "auditoria" && (
        <section className="card">
          <h2 style={{ margin: "0 0 0.25rem", fontSize: "1.05rem", color: "var(--color-cream)" }}>Auditoria</h2>
          <div style={{ color: "var(--color-muted)", fontSize: "0.85rem", marginBottom: "0.75rem" }}>Quem fez o quê e quando. Esta trilha não pode ser editada nem apagada.</div>
          {eventos.length === 0 && <div style={{ color: "var(--color-muted)" }}>Nenhum evento ainda.</div>}
          {eventos.map((e) => (
            <div key={e.id} style={{ display: "flex", gap: "0.6rem", alignItems: "center", flexWrap: "wrap", padding: "0.45rem 0.25rem", borderBottom: "1px solid var(--color-border)" }}>
              <span style={{ color: "var(--color-muted)", fontSize: "0.8rem", minWidth: 105 }}>{dataHora(e.criadoEm)}</span>
              <span className="badge badge-gold">{e.entidade}</span>
              <span style={{ color: "var(--color-cream)", flex: 1 }}>{e.acao}</span>
              <span style={{ color: "var(--color-muted)", fontSize: "0.8rem" }}>{e.ator ?? "sistema"}</span>
            </div>
          ))}
        </section>
      )}

      {reembolsar && <ModalReembolso pedido={reembolsar} onClose={() => setReembolsar(null)} onSaved={(t) => { setReembolsar(null); avisar(t); carregar(); }} />}
      {modalProduto && <ModalProduto produto={modalProduto === "novo" ? null : modalProduto} onClose={() => setModalProduto(null)} onSaved={(t) => { setModalProduto(null); avisar(t); carregar(); }} />}
      {modalVariacao && <ModalVariacao dados={modalVariacao} onClose={() => setModalVariacao(null)} onSaved={(t) => { setModalVariacao(null); avisar(t); carregar(); }} />}
      {modalEstoque && <ModalEstoque dados={modalEstoque} onClose={() => setModalEstoque(null)} onSaved={(t) => { setModalEstoque(null); avisar(t); carregar(); }} />}
    </div>
  );
}

function ModalReembolso({ pedido, onClose, onSaved }: { pedido: Pedido; onClose: () => void; onSaved: (t: string) => void }) {
  const [motivo, setMotivo] = useState("");
  const [devolver, setDevolver] = useState<"" | "sim" | "nao">("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const enviar = async (e: React.FormEvent) => {
    e.preventDefault(); setErro(""); setSalvando(true);
    if (devolver === "") { setErro("Diga se o produto voltou para o estoque."); setSalvando(false); return; }
    try { await api(`/api/loja/admin/pedidos/${pedido.id}`, "POST", { acao: "reembolsado", motivo, devolverEstoque: devolver === "sim" }); onSaved(`Pedido ${pedido.numero} marcado como reembolsado.`); }
    catch (e: any) { setErro(e.message); } finally { setSalvando(false); }
  };
  return (
    <Modal titulo={`Reembolso · pedido ${pedido.numero}`} onClose={onClose}>
      <div style={{ color: "var(--color-cream-dim)", fontSize: "0.9rem", marginBottom: "0.75rem" }}>
        Isto só <b>registra</b> que {brl(pedido.totalCentavos)} foi devolvido a {pedido.clienteNome}. A devolução do Pix em si é feita no app do banco.
      </div>
      <form onSubmit={enviar} style={{ display: "flex", flexDirection: "column", gap: "0.7rem" }}>
        <Campo rotulo="O produto voltou para a prateleira?" dica="Se sim, o estoque é devolvido automaticamente (só o que foi vendido neste pedido).">
          <select style={inp} value={devolver} required onChange={(e) => setDevolver(e.target.value as "" | "sim" | "nao")}>
            <option value="">Escolha…</option>
            <option value="sim">Sim, devolver ao estoque</option>
            <option value="nao">Não (quebrou, não foi entregue, etc.)</option>
          </select>
        </Campo>
        <Campo rotulo="Motivo / como foi devolvido"><input style={inp} value={motivo} maxLength={300} required onChange={(e) => setMotivo(e.target.value)} /></Campo>
        <Rodape erro={erro} salvando={salvando} onClose={onClose} rotulo="Registrar reembolso" />
      </form>
    </Modal>
  );
}

function Kpi({ titulo, valor, alerta }: { titulo: string; valor: number; alerta?: boolean }) {
  return (
    <div className="kpi-card" style={{ flex: "1 1 180px" }}>
      <div style={{ fontSize: "0.75rem", color: "var(--color-muted)" }}>{titulo}</div>
      <div style={{ fontSize: "1.6rem", fontWeight: 700, color: alerta ? "var(--color-warning)" : "var(--color-gold)" }}>{valor}</div>
    </div>
  );
}

function Campo({ rotulo, dica, children }: { rotulo: string; dica?: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span style={{ fontSize: "0.8rem", color: "var(--color-cream-dim)" }}>{rotulo}</span>
      {children}
      {dica && <span style={{ fontSize: "0.72rem", color: "var(--color-muted)" }}>{dica}</span>}
    </label>
  );
}

function Modal({ titulo, onClose, children }: { titulo: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560, width: "100%", maxHeight: "88vh", overflowY: "auto" }}>
        <h3 style={{ marginTop: 0, color: "var(--color-cream)" }}>{titulo}</h3>
        {children}
      </div>
    </div>
  );
}

function Rodape({ erro, salvando, onClose, rotulo = "Salvar" }: { erro: string; salvando: boolean; onClose: () => void; rotulo?: string }) {
  return (
    <>
      {erro && <div style={{ color: "var(--color-danger)", fontSize: "0.85rem", marginTop: "0.6rem" }}>{erro}</div>}
      <div style={{ display: "flex", gap: "0.5rem", justifyContent: "flex-end", marginTop: "1rem" }}>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" className="btn btn-gold" disabled={salvando}>{salvando ? "Salvando…" : rotulo}</button>
      </div>
    </>
  );
}

function ModalProduto({ produto, onClose, onSaved }: { produto: Produto | null; onClose: () => void; onSaved: (t: string) => void }) {
  const novo = produto === null;
  const [nome, setNome] = useState(produto?.nome ?? "");
  const [slug, setSlug] = useState(produto?.slug ?? "");
  const [slugEditado, setSlugEditado] = useState(!novo);
  const [descricao, setDescricao] = useState(produto?.descricao ?? "");
  const [origem, setOrigem] = useState<string>(produto?.origem ?? "proprio");
  const [sku, setSku] = useState("");
  const [rotulo, setRotulo] = useState("Único");
  const [preco, setPreco] = useState("");
  const [custo, setCusto] = useState("");
  const [estoqueInicial, setEstoqueInicial] = useState("0");
  const [estoqueMinimo, setEstoqueMinimo] = useState("0");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault(); setErro(""); setSalvando(true);
    try {
      if (novo) {
        await api("/api/loja/admin/produtos", "POST", {
          nome, slug, descricao, origem, status: "rascunho", sku, rotulo,
          precoCentavos: reaisParaCentavos(preco), custoCentavos: custo.trim() ? reaisParaCentavos(custo) : null,
          estoqueInicial: Number(estoqueInicial), estoqueMinimo: Number(estoqueMinimo),
        });
        onSaved(`Produto “${nome}” criado como rascunho.`);
      } else {
        await api(`/api/loja/admin/produtos/${produto!.id}`, "PATCH", { nome, slug, descricao, origem });
        onSaved(`Produto “${nome}” atualizado.`);
      }
    } catch (e: any) { setErro(e.message); } finally { setSalvando(false); }
  };

  return (
    <Modal titulo={novo ? "Novo produto" : `Editar ${produto!.nome}`} onClose={onClose}>
      <form onSubmit={enviar} style={{ display: "flex", flexDirection: "column", gap: "0.7rem" }}>
        <Campo rotulo="Nome do produto"><input style={inp} value={nome} maxLength={120} required onChange={(e) => { setNome(e.target.value); if (!slugEditado) setSlug(slugify(e.target.value)); }} /></Campo>
        <Campo rotulo="Endereço na loja (slug)" dica="Aparece no link do produto: loja…/produto/este-nome"><input style={inp} value={slug} maxLength={80} required onChange={(e) => { setSlug(e.target.value); setSlugEditado(true); }} /></Campo>
        <Campo rotulo="Descrição"><textarea style={{ ...inp, minHeight: 80 }} value={descricao} maxLength={5000} onChange={(e) => setDescricao(e.target.value)} /></Campo>
        <Campo rotulo="Origem">
          <select style={inp} value={origem} onChange={(e) => setOrigem(e.target.value)}>
            <option value="proprio">Produto próprio</option>
            <option value="revenda">Revenda de marca parceira</option>
          </select>
        </Campo>
        {novo && (
          <>
            <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: "0.7rem", color: "var(--color-cream)", fontWeight: 600 }}>Primeira variação e estoque</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.7rem" }}>
              <Campo rotulo="SKU (código interno)"><input style={inp} value={sku} maxLength={40} required onChange={(e) => setSku(e.target.value)} /></Campo>
              <Campo rotulo="Rótulo da variação"><input style={inp} value={rotulo} maxLength={60} onChange={(e) => setRotulo(e.target.value)} /></Campo>
              <Campo rotulo="Preço de venda (R$)"><input style={inp} value={preco} inputMode="decimal" placeholder="59,90" required onChange={(e) => setPreco(e.target.value)} /></Campo>
              <Campo rotulo="Custo (R$)" dica="Opcional; usado para margem e piso de cupom"><input style={inp} value={custo} inputMode="decimal" placeholder="20,00" onChange={(e) => setCusto(e.target.value)} /></Campo>
              <Campo rotulo="Estoque inicial"><input style={inp} value={estoqueInicial} inputMode="numeric" onChange={(e) => setEstoqueInicial(e.target.value)} /></Campo>
              <Campo rotulo="Estoque mínimo (alerta)"><input style={inp} value={estoqueMinimo} inputMode="numeric" onChange={(e) => setEstoqueMinimo(e.target.value)} /></Campo>
            </div>
          </>
        )}
        <Rodape erro={erro} salvando={salvando} onClose={onClose} rotulo={novo ? "Criar produto" : "Salvar"} />
      </form>
    </Modal>
  );
}

function ModalVariacao({ dados, onClose, onSaved }: { dados: { produto: Produto; variacao: Variacao | null }; onClose: () => void; onSaved: (t: string) => void }) {
  const { produto, variacao } = dados;
  const [sku, setSku] = useState(variacao?.sku ?? "");
  const [rotulo, setRotulo] = useState(variacao?.rotulo ?? "");
  const [preco, setPreco] = useState(variacao ? String((variacao.precoCentavos / 100).toFixed(2)).replace(".", ",") : "");
  const [custo, setCusto] = useState(variacao?.custoCentavos != null ? String((variacao.custoCentavos / 100).toFixed(2)).replace(".", ",") : "");
  const [minimo, setMinimo] = useState(String(variacao?.estoqueMinimo ?? 0));
  const [ativo, setAtivo] = useState(variacao?.ativo ?? true);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault(); setErro(""); setSalvando(true);
    try {
      const corpo = { sku, rotulo, precoCentavos: reaisParaCentavos(preco), custoCentavos: custo.trim() ? reaisParaCentavos(custo) : null, estoqueMinimo: Number(minimo) };
      if (variacao) await api(`/api/loja/admin/variacoes/${variacao.id}`, "PATCH", { ...corpo, ativo });
      else await api(`/api/loja/admin/produtos/${produto.id}/variacoes`, "POST", corpo);
      onSaved(variacao ? "Variação atualizada." : "Variação adicionada.");
    } catch (e: any) { setErro(e.message); } finally { setSalvando(false); }
  };

  return (
    <Modal titulo={variacao ? `Editar variação · ${produto.nome}` : `Nova variação · ${produto.nome}`} onClose={onClose}>
      <form onSubmit={enviar} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.7rem" }}>
        <Campo rotulo="SKU"><input style={inp} value={sku} maxLength={40} required onChange={(e) => setSku(e.target.value)} /></Campo>
        <Campo rotulo="Rótulo"><input style={inp} value={rotulo} maxLength={60} required onChange={(e) => setRotulo(e.target.value)} /></Campo>
        <Campo rotulo="Preço (R$)" dica={variacao ? "Pedidos já criados mantêm o preço da época." : undefined}><input style={inp} value={preco} inputMode="decimal" required onChange={(e) => setPreco(e.target.value)} /></Campo>
        <Campo rotulo="Custo (R$)"><input style={inp} value={custo} inputMode="decimal" onChange={(e) => setCusto(e.target.value)} /></Campo>
        <Campo rotulo="Estoque mínimo (alerta)"><input style={inp} value={minimo} inputMode="numeric" onChange={(e) => setMinimo(e.target.value)} /></Campo>
        {variacao && (
          <Campo rotulo="Situação">
            <select style={inp} value={ativo ? "1" : "0"} onChange={(e) => setAtivo(e.target.value === "1")}>
              <option value="1">Ativa (pode ser vendida)</option><option value="0">Inativa</option>
            </select>
          </Campo>
        )}
        <div style={{ gridColumn: "1 / -1" }}><Rodape erro={erro} salvando={salvando} onClose={onClose} /></div>
      </form>
    </Modal>
  );
}

function ModalEstoque({ dados, onClose, onSaved }: { dados: { produto: Produto; variacao: Variacao }; onClose: () => void; onSaved: (t: string) => void }) {
  const { produto, variacao } = dados;
  const [tipo, setTipo] = useState<"entrada" | "ajuste">("entrada");
  const [qtd, setQtd] = useState("");
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault(); setErro(""); setSalvando(true);
    try {
      await api("/api/loja/admin/estoque", "POST", tipo === "entrada"
        ? { variacaoId: variacao.id, tipo, qtd: Number(qtd), motivo }
        : { variacaoId: variacao.id, tipo, delta: Number(qtd), motivo });
      onSaved(`Estoque de “${produto.nome} · ${variacao.rotulo}” atualizado.`);
    } catch (e: any) { setErro(e.message); } finally { setSalvando(false); }
  };

  return (
    <Modal titulo={`Estoque · ${produto.nome} · ${variacao.rotulo}`} onClose={onClose}>
      <div style={{ color: "var(--color-cream-dim)", fontSize: "0.9rem", marginBottom: "0.75rem" }}>
        Hoje: <b>{variacao.fisico}</b> no estoque, <b>{variacao.reservado}</b> reservado(s), <b>{variacao.disponivel}</b> disponível(is).
      </div>
      <form onSubmit={enviar} style={{ display: "flex", flexDirection: "column", gap: "0.7rem" }}>
        <Campo rotulo="O que aconteceu?">
          <select style={inp} value={tipo} onChange={(e) => setTipo(e.target.value as "entrada" | "ajuste")}>
            <option value="entrada">Chegou mercadoria (entrada)</option>
            <option value="ajuste">Corrigir a contagem (ajuste)</option>
          </select>
        </Campo>
        <Campo rotulo={tipo === "entrada" ? "Quantidade que chegou" : "Quanto somar ou tirar"} dica={tipo === "ajuste" ? "Use número negativo para tirar (ex.: -2 se quebraram 2)." : undefined}>
          <input style={inp} value={qtd} inputMode="numeric" required onChange={(e) => setQtd(e.target.value)} />
        </Campo>
        <Campo rotulo={tipo === "ajuste" ? "Motivo (obrigatório)" : "Observação (opcional)"}>
          <input style={inp} value={motivo} maxLength={300} required={tipo === "ajuste"} placeholder={tipo === "ajuste" ? "ex.: contagem do inventário" : "ex.: compra do fornecedor X"} onChange={(e) => setMotivo(e.target.value)} />
        </Campo>
        <Rodape erro={erro} salvando={salvando} onClose={onClose} rotulo="Registrar" />
      </form>
    </Modal>
  );
}
