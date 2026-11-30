import { MENU_SITE, SERVICOS_FOOTER, STUDIO } from "@/lib/loja/studio";

// Rodapé espelhando o do site do studio.
export default function LojaFooter() {
  const ano = new Date().getFullYear();
  return (
    <footer className="lp-footer">
      <div className="lp-footer-in">
        <div className="lp-footer-grade">
          <div className="lp-footer-marca">
            <a href="/comprar" aria-label="Studio T Black: loja"><img src="/vitrine/logo-tblack.png" alt="Studio T Black" width={42} height={56} /></a>
            <p>{STUDIO.descricao}</p>
            <div className="lp-social">
              <a href={STUDIO.instagramUrl} target="_blank" rel="noopener noreferrer" aria-label="Instagram @studiotblack">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r="0.6" fill="currentColor" /></svg>
              </a>
              <a href={STUDIO.whatsappUrl} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${STUDIO.telefoneExibicao}`}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" /></svg>
              </a>
            </div>
          </div>

          <nav aria-labelledby="lp-f-serv">
            <h2 id="lp-f-serv" className="lp-rotulo">Serviços</h2>
            {SERVICOS_FOOTER.map((s) => <a key={s.label} href={s.href}>{s.label}</a>)}
          </nav>

          <nav aria-labelledby="lp-f-menu">
            <h2 id="lp-f-menu" className="lp-rotulo">Menu</h2>
            {MENU_SITE.map((l) => <a key={l.label} href={l.href}>{l.label}</a>)}
            <a href="/comprar">Loja</a>
            <a href="/comprar/pedidos">Meus pedidos</a>
          </nav>

          <div>
            <h2 className="lp-rotulo">Contato</h2>
            <address>{STUDIO.endereco.map((l) => <span key={l}>{l}</span>)}</address>
            <a href={`tel:${STUDIO.telefoneTel}`}>{STUDIO.telefoneExibicao}</a>
            <a href={STUDIO.agendamentoUrl} target="_blank" rel="noopener noreferrer" className="lp-rotulo">Agendar online</a>
          </div>
        </div>
        <p className="lp-footer-fim">© {ano} Studio T Black. Cabeleireiro especialista em cachos e crespos. São José dos Campos/SP. Todos os direitos reservados.</p>
      </div>
    </footer>
  );
}
