"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { brl } from "@/lib/loja/formato";

interface Pedido {
  numero: number; status: string; totalCentavos: number; pagoEm: string | null; expiraEm: string; pixCopiaECola: string | null; whatsapp: string | null;
  itens: { nome: string; rotulo: string; qtd: number; precoCentavos: number }[];
}

const WHATSAPP = (process.env.NEXT_PUBLIC_LOJA_WHATSAPP ?? "").replace(/\D/g, "");

function lerToken(numero: string): string | null {
  try {
    const h = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("t");
    if (h) {
      localStorage.setItem(`loja:pedido:${numero}`, h);
      window.history.replaceState(null, "", window.location.pathname); // tira o token da barra de endereço
      return h;
    }
    return localStorage.getItem(`loja:pedido:${numero}`);
  } catch {
    return new URLSearchParams(window.location.hash.replace(/^#/, "")).get("t");
  }
}

export default function PedidoPage({ params }: { params: Promise<{ numero: string }> }) {
  const { numero } = use(params);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [erro, setErro] = useState("");
  const [qr, setQr] = useState("");
  const [restante, setRestante] = useState(0);
  const [copiado, setCopiado] = useState(false);
  const token = useRef<string | null>(null);

  const buscar = useCallback(async () => {
    if (!token.current) token.current = lerToken(numero);
    if (!token.current) { setErro("Não encontramos este pedido neste aparelho. Use o link que você recebeu ao finalizar a compra."); return false; }
    try {
      const r = await fetch(`/api/loja/publico/pedido/${numero}`, { headers: { "x-pedido-token": token.current }, cache: "no-store" });
      if (r.status === 404) { setErro("Pedido não encontrado."); return false; }
      if (!r.ok) return true; // erro passageiro: tenta de novo
      const j: Pedido = await r.json();
      setPedido(j);
      setErro("");
      return j.status === "aguardando_pagamento"; // só continua consultando enquanto espera o Pix
    } catch {
      return true;
    }
  }, [numero]);

  // consulta o status a cada 4 s enquanto aguarda o pagamento
  useEffect(() => {
    let vivo = true;
    let t: ReturnType<typeof setTimeout>;
    const ciclo = async () => {
      const seguir = await buscar();
      if (!vivo || !seguir) return;
      t = setTimeout(ciclo, 4000);
    };
    ciclo();
    return () => { vivo = false; clearTimeout(t); };
  }, [buscar]);

  useEffect(() => {
    if (pedido?.pixCopiaECola) QRCode.toDataURL(pedido.pixCopiaECola, { margin: 1, width: 480, errorCorrectionLevel: "M" }).then(setQr).catch(() => setQr(""));
  }, [pedido?.pixCopiaECola]);

  useEffect(() => {
    if (!pedido || pedido.status !== "aguardando_pagamento") return;
    const tick = () => setRestante(Math.max(0, Math.floor((new Date(pedido.expiraEm).getTime() - Date.now()) / 1000)));
    tick();
    const i = setInterval(tick, 1000);
    return () => clearInterval(i);
  }, [pedido]);

  const copiar = async () => {
    if (!pedido?.pixCopiaECola) return;
    try { await navigator.clipboard.writeText(pedido.pixCopiaECola); setCopiado(true); setTimeout(() => setCopiado(false), 2500); } catch { /* o texto está visível para copiar à mão */ }
  };

  if (erro) return <div className="lp-pedido"><div className="lp-selo fim">Pedido</div><p className="lp-suave">{erro}</p><a className="lp-btn-sec" href="/comprar">Voltar à loja</a></div>;
  if (!pedido) return <div className="lp-vazio">Carregando seu pedido...</div>;

  const mm = String(Math.floor(restante / 60)).padStart(2, "0");
  const ss = String(restante % 60).padStart(2, "0");
  const pago = pedido.status === "pago" || pedido.status === "pago_sem_estoque";
  const zap = (pedido.whatsapp ?? WHATSAPP).replace(/\D/g, "");
  const contato = zap ? (
    <p><a className="lp-btn-sec" href={`https://wa.me/${zap}?text=${encodeURIComponent(`Olá! Meu pedido é o nº ${pedido.numero}.`)}`}>Falar no WhatsApp</a></p>
  ) : null;

  return (
    <div className="lp-pedido">
      <div className="lp-eyebrow">Pedido nº {pedido.numero}</div>

      {pedido.status === "aguardando_pagamento" && (
        <>
          <div className="lp-selo">Aguardando pagamento</div>
          <h1>Pague com Pix</h1>
          <p className="lp-suave">Abra o app do seu banco, escolha Pix e leia o código ou use o copia e cola.</p>
          {qr && <div className="lp-pix-qr"><img src={qr} alt="QR Code do Pix" /></div>}
          <div className="lp-tempo" aria-live="off">{restante > 0 ? `${mm}:${ss}` : "Tempo esgotado"}</div>
          <div className="lp-nota" style={{ marginBottom: 12 }}>Total: <b style={{ color: "var(--bronze)" }}>{brl(pedido.totalCentavos)}</b></div>
          <div className="lp-copia">{pedido.pixCopiaECola}</div>
          <p><button className="lp-btn" type="button" onClick={copiar}>{copiado ? "Código copiado" : "Copiar código Pix"}</button></p>
          <div className="lp-nota" role="status">Esta página confirma sozinha assim que o pagamento cair. Não precisa recarregar.</div>
        </>
      )}

      {pago && (
        <>
          <div className="lp-selo ok">Pagamento confirmado</div>
          <h1>Obrigado pela compra!</h1>
          {pedido.status === "pago_sem_estoque" ? (
            <p className="lp-suave">Recebemos seu pagamento e estamos confirmando a disponibilidade do produto. Falaremos com você pelo WhatsApp em breve.</p>
          ) : (
            <p className="lp-suave">Seu pagamento foi confirmado. Vamos combinar a retirada ou a entrega com você pelo WhatsApp.</p>
          )}
          {contato}
        </>
      )}

      {pedido.status === "expirado" && (<><div className="lp-selo fim">Pix expirado</div><h1>O tempo acabou</h1><p className="lp-suave">Este pedido não foi pago a tempo e foi encerrado. Se você chegou a pagar, fale com a gente.</p>{contato}<p><a className="lp-btn-sec" href="/comprar">Fazer novo pedido</a></p></>)}
      {pedido.status === "cancelado" && (<><div className="lp-selo fim">Cancelado</div><h1>Pedido cancelado</h1>{contato}<p><a className="lp-btn-sec" href="/comprar">Voltar à loja</a></p></>)}
      {pedido.status === "reembolsado" && (<><div className="lp-selo fim">Reembolsado</div><h1>Pedido reembolsado</h1><p className="lp-suave">O valor foi devolvido. Qualquer dúvida, fale com a gente.</p>{contato}</>)}

      <div className="lp-itens">
        {pedido.itens.map((i, k) => (
          <div key={k}><span>{i.qtd}× {i.nome}{i.rotulo && i.rotulo !== "Único" ? ` · ${i.rotulo}` : ""}</span><span>{brl(i.precoCentavos * i.qtd)}</span></div>
        ))}
        <div><b>Total</b><b>{brl(pedido.totalCentavos)}</b></div>
      </div>
    </div>
  );
}
