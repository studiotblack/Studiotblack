"use client";

import { useMemo, useState } from "react";
import { brl, mascaraCpf, mascaraTelefone } from "@/lib/loja/formato";
import type { ProdutoPublico } from "@/lib/loja/vitrine";

export default function ProdutoView({ produto }: { produto: ProdutoPublico }) {
  const primeira = produto.variacoes.find((v) => v.disponivel) ?? produto.variacoes[0];
  const [varId, setVarId] = useState(primeira.id);
  const [qtd, setQtd] = useState(1);
  const [foto, setFoto] = useState(0);
  const [nome, setNome] = useState("");
  const [cpf, setCpf] = useState("");
  const [email, setEmail] = useState("");
  const [telefone, setTelefone] = useState("");
  const [obs, setObs] = useState("");
  const [aceito, setAceito] = useState(false);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  const variacao = useMemo(() => produto.variacoes.find((v) => v.id === varId) ?? primeira, [produto, varId, primeira]);
  const total = variacao.precoCentavos * qtd;
  const esgotado = produto.variacoes.every((v) => !v.disponivel);

  const escolher = (id: string) => {
    setVarId(id);
    const v = produto.variacoes.find((x) => x.id === id);
    if (v && qtd > v.maxQtd) setQtd(Math.max(v.maxQtd, 1));
  };

  const comprar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro("");
    if (!aceito) { setErro("Confirme que leu as condições de troca."); return; }
    setEnviando(true);
    try {
      const r = await fetch("/api/loja/publico/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itens: [{ variacaoId: variacao.id, qtd }], cliente: { nome, cpf, email, telefone, observacao: obs } }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErro(j.error || "Não foi possível finalizar o pedido. Tente de novo."); setEnviando(false); return; }
      try { localStorage.setItem(`loja:pedido:${j.numero}`, j.token); } catch { /* sem armazenamento: o token vai no endereço */ }
      window.location.href = `/comprar/pedido/${j.numero}#t=${encodeURIComponent(j.token)}`;
    } catch {
      setErro("Sem conexão. Verifique a internet e tente de novo.");
      setEnviando(false);
    }
  };

  return (
    <div className="lp-produto">
      <div>
        <div className="lp-foto">
          {produto.imagens[foto] ? <img src={produto.imagens[foto]} alt={produto.nome} /> : <span className="lp-foto-vazia" aria-hidden="true">{produto.nome.charAt(0)}</span>}
        </div>
        {produto.imagens.length > 1 && (
          <div className="lp-miniaturas">
            {produto.imagens.map((src, i) => (
              <button key={src} type="button" aria-label={`Foto ${i + 1}`} aria-current={i === foto} onClick={() => setFoto(i)}><img src={src} alt="" /></button>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="lp-eyebrow">{produto.origem === "proprio" ? "Linha Studio T Black" : "Seleção do studio"}</div>
        <h1>{produto.nome}</h1>
        <div className="lp-preco">{brl(variacao.precoCentavos)}</div>
        <div className="lp-nota">Pagamento por Pix. Aprovação em segundos.</div>
        {produto.descricao && <p className="lp-desc">{produto.descricao}</p>}

        {esgotado ? (
          <p className="lp-aviso" style={{ marginTop: 28 }}>Produto esgotado no momento.</p>
        ) : (
          <form className="lp-form" onSubmit={comprar} noValidate>
            {produto.variacoes.length > 1 && (
              <fieldset>
                <legend>Opção</legend>
                <div className="lp-variacoes">
                  {produto.variacoes.map((v) => (
                    <button key={v.id} type="button" aria-pressed={v.id === varId} disabled={!v.disponivel} onClick={() => escolher(v.id)}>{v.rotulo}</button>
                  ))}
                </div>
              </fieldset>
            )}
            {variacao.poucas && <div className="lp-aviso">Últimas unidades.</div>}

            <label>
              Quantidade
              <select value={qtd} onChange={(e) => setQtd(Number(e.target.value))}>
                {Array.from({ length: Math.max(variacao.maxQtd, 1) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>

            <fieldset>
              <legend>Seus dados</legend>
              <label>Nome completo<input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" required maxLength={120} /></label>
              <div className="lp-par">
                <label>CPF<input value={cpf} onChange={(e) => setCpf(mascaraCpf(e.target.value))} inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" required /></label>
                <label>WhatsApp<input value={telefone} onChange={(e) => setTelefone(mascaraTelefone(e.target.value))} inputMode="tel" autoComplete="tel" placeholder="(12) 90000-0000" required /></label>
              </div>
              <label>E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required maxLength={120} /></label>
              <label>
                Retirada ou entrega? <span className="lp-nota">Combinamos pelo WhatsApp depois do pagamento.</span>
                <textarea value={obs} onChange={(e) => setObs(e.target.value)} maxLength={300} placeholder="Opcional: bairro, melhor horário..." />
              </label>
            </fieldset>

            <div className="lp-resumo"><span>Total</span><b>{brl(total)}</b></div>

            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: ".84rem" }}>
              <input type="checkbox" checked={aceito} onChange={(e) => setAceito(e.target.checked)} style={{ width: 18, height: 18, marginTop: 2, flexShrink: 0 }} />
              <span>Estou ciente de que posso trocar em até 7 dias, com o produto lacrado e sem uso.</span>
            </label>

            {erro && <div className="lp-erro" role="alert">{erro}</div>}
            <button className="lp-btn" disabled={enviando}>{enviando ? "Gerando seu Pix..." : "Pagar com Pix"}</button>
            <div className="lp-nota">Usamos CPF, e-mail e WhatsApp só para o pedido e a nota fiscal.</div>
          </form>
        )}
      </div>
    </div>
  );
}
