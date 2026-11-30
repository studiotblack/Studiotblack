"use client";

import { useEffect, useState } from "react";
import { brl } from "@/lib/loja/formato";

interface Resumo { numero: number; status: string; totalCentavos: number }

const ROTULO: Record<string, string> = {
  aguardando_pagamento: "Aguardando pagamento",
  pago: "Pago",
  pago_sem_estoque: "Pago — confirmando disponibilidade",
  expirado: "Expirado",
  cancelado: "Cancelado",
  reembolsado: "Reembolsado",
};

// "Meus pedidos": lista os pedidos feitos NESTE aparelho (o token de cada um fica no localStorage).
export default function MeusPedidosPage() {
  const [itens, setItens] = useState<Resumo[] | null>(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const achados: { numero: string; token: string }[] = [];
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          const m = k?.match(/^loja:pedido:(\d{1,12})$/);
          if (k && m) { const t = localStorage.getItem(k); if (t) achados.push({ numero: m[1], token: t }); }
        }
      } catch { /* sem armazenamento */ }
      achados.sort((a, b) => Number(b.numero) - Number(a.numero));
      const respostas = await Promise.all(
        achados.slice(0, 20).map(async (a): Promise<Resumo | null> => {
          try {
            const r = await fetch(`/api/loja/publico/pedido/${a.numero}`, { headers: { "x-pedido-token": a.token }, cache: "no-store" });
            if (!r.ok) return null;
            const j = await r.json();
            return { numero: j.numero, status: j.status, totalCentavos: j.totalCentavos };
          } catch { return null; }
        }),
      );
      if (vivo) setItens(respostas.filter((x): x is Resumo => x !== null));
    })();
    return () => { vivo = false; };
  }, []);

  return (
    <>
      <div className="lp-eyebrow">Minha conta</div>
      <h1>Meus pedidos</h1>
      <p className="lp-suave" style={{ maxWidth: 560 }}>Aqui aparecem os pedidos feitos neste aparelho. Para ver outro, use o link que você recebeu ao finalizar a compra.</p>

      {itens === null && <div className="lp-vazio">Carregando...</div>}
      {itens && itens.length === 0 && (
        <div className="lp-vazio">
          Nenhum pedido neste aparelho ainda.
          <p><a className="lp-btn-sec" href="/comprar">Ver produtos</a></p>
        </div>
      )}
      {itens && itens.length > 0 && (
        <div className="lp-lista-pedidos">
          {itens.map((p) => (
            <a key={p.numero} href={`/comprar/pedido/${p.numero}`}>
              <span><b>Pedido nº {p.numero}</b><br /><span className="lp-nota">{ROTULO[p.status] ?? p.status}</span></span>
              <b style={{ color: "var(--primary)" }}>{brl(p.totalCentavos)}</b>
            </a>
          ))}
        </div>
      )}
    </>
  );
}
