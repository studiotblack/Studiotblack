"use client";

import { useEffect, useState } from "react";
import { MENU_SITE, STUDIO } from "@/lib/loja/studio";

// Cabeçalho igual ao do site do studio (logo, mesmos links, botão AGENDAR), com "Loja" e "Meus pedidos".
export default function LojaHeader() {
  const [aberto, setAberto] = useState(false);

  useEffect(() => {
    if (!aberto) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAberto(false); };
    document.addEventListener("keydown", esc);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", esc); document.body.style.overflow = ""; };
  }, [aberto]);

  const logo = (
    <a href="/comprar" className="lp-logo" aria-label="Studio T Black: loja">
      <img src="/vitrine/logo-tblack.png" alt="Studio T Black" width={36} height={48} />
      <span className="lp-logo-nome">Studio T Black</span>
    </a>
  );

  return (
    <>
      <header className="lp-header">
        <div className="lp-header-in">
          {logo}
          <nav className="lp-nav" aria-label="Navegação principal">
            {MENU_SITE.map((l) => <a key={l.label} href={l.href}>{l.label}</a>)}
            <a href="/comprar" className="lp-nav-ativo" aria-current="page">Loja</a>
            <a href="/comprar/pedidos">Meus pedidos</a>
          </nav>
          <a className="lp-agendar" href={STUDIO.agendamentoUrl} target="_blank" rel="noopener noreferrer">AGENDAR</a>
          <button type="button" className="lp-menu-btn" aria-label="Abrir menu" aria-expanded={aberto} aria-controls="lp-menu-mobile" onClick={() => setAberto(true)}>
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
        </div>
      </header>

      {aberto && (
        <div id="lp-menu-mobile" className="lp-menu-mobile" role="dialog" aria-modal="true" aria-label="Menu de navegação">
          <button type="button" className="lp-menu-fechar" aria-label="Fechar menu" onClick={() => setAberto(false)}>
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
          <nav aria-label="Menu mobile">
            {MENU_SITE.map((l) => <a key={l.label} href={l.href} onClick={() => setAberto(false)}>{l.label}</a>)}
            <a href="/comprar" onClick={() => setAberto(false)} className="lp-nav-ativo">Loja</a>
            <a href="/comprar/pedidos" onClick={() => setAberto(false)}>Meus pedidos</a>
            <a className="lp-agendar lp-agendar-grande" href={STUDIO.agendamentoUrl} target="_blank" rel="noopener noreferrer">AGENDAR</a>
          </nav>
        </div>
      )}
    </>
  );
}
