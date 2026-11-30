import Link from "next/link";
import { listarVitrine } from "@/lib/loja/vitrine";
import { brl } from "@/lib/loja/formato";
import { STUDIO } from "@/lib/loja/studio";

export const dynamic = "force-dynamic";

const PASSOS = [
  { n: "1", t: "Escolha", d: "Veja o produto, a opção e a quantidade que você quer." },
  { n: "2", t: "Pague com Pix", d: "Gere o QR code na hora. A confirmação é automática, em segundos." },
  { n: "3", t: "Retire ou receba", d: "Combinamos a retirada no studio ou a entrega pelo WhatsApp." },
];

const FAQ = [
  { p: "Como funciona o pagamento?", r: "Por Pix. Você preenche seus dados, gera o QR code e paga no app do seu banco. A página confirma sozinha quando o pagamento cai. Cartão de crédito em breve." },
  { p: "Retirada ou entrega?", r: "Depois do pagamento, falamos com você pelo WhatsApp para combinar a retirada no studio ou a entrega." },
  { p: "Posso trocar?", r: "Sim, em até 7 dias, com o produto lacrado e sem uso." },
  { p: "Por que pedem CPF?", r: "Para o pedido e para a nota fiscal. Seus dados são usados só para isso." },
  { p: "Paguei e não apareceu a confirmação.", r: "Aguarde alguns segundos e não feche a página. Se demorar, fale com a gente pelo WhatsApp informando o número do pedido." },
];

export default async function LojaHome() {
  const produtos = await listarVitrine();
  return (
    <>
      <section className="lp-hero">
        <div className="lp-eyebrow">Loja oficial</div>
        <h1>Produtos para cuidar dos seus cachos</h1>
        <p>Escolhidos pelo time do Studio T Black. Pague com Pix e combine a retirada ou entrega pelo WhatsApp.</p>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <a href="#produtos" className="lp-btn lp-btn-auto">Ver produtos</a>
          <Link href="/comprar/pedidos" className="lp-btn-sec">Acompanhar meu pedido</Link>
        </div>
      </section>

      <section className="lp-secao" id="produtos" aria-labelledby="t-produtos">
        <h2 id="t-produtos">Produtos</h2>
        {produtos.length === 0 ? (
          <div className="lp-vazio">Em breve, novidades por aqui.</div>
        ) : (
          <div className="lp-grade">
            {produtos.map((p) => {
              const menor = Math.min(...p.variacoes.map((v) => v.precoCentavos));
              const esgotado = p.variacoes.every((v) => !v.disponivel);
              return (
                <Link key={p.slug} href={`/comprar/${p.slug}`} className="lp-cartao">
                  <div className="lp-foto">
                    {p.imagens[0] ? <img src={p.imagens[0]} alt={p.nome} /> : <span className="lp-foto-vazia" aria-hidden="true">{p.nome.charAt(0)}</span>}
                  </div>
                  <div className="lp-cartao-corpo">
                    <b>{p.nome}</b>
                    <span className={esgotado ? "lp-suave" : "lp-preco-mini"}>{esgotado ? "Esgotado" : `${p.variacoes.length > 1 ? "A partir de " : ""}${brl(menor)}`}</span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <section className="lp-secao" aria-labelledby="t-como">
        <h2 id="t-como">Como funciona</h2>
        <div className="lp-passos">
          {PASSOS.map((s) => <div className="lp-passo" key={s.n}><b>{s.n}</b><strong style={{ display: "block", marginBottom: 6 }}>{s.t}</strong><span>{s.d}</span></div>)}
        </div>
      </section>

      <section className="lp-secao" aria-labelledby="t-faq">
        <h2 id="t-faq">Perguntas frequentes</h2>
        <div className="lp-faq">
          {FAQ.map((f) => <details key={f.p}><summary>{f.p}</summary><p>{f.r}</p></details>)}
        </div>
      </section>

      <div className="lp-faixa">
        <div>
          <h2>Ficou com dúvida?</h2>
          <p className="lp-suave" style={{ margin: "6px 0 0" }}>Fale com a gente no WhatsApp {STUDIO.telefoneExibicao}.</p>
        </div>
        <a className="lp-btn lp-btn-auto" href={STUDIO.whatsappUrl} target="_blank" rel="noopener noreferrer">Chamar no WhatsApp</a>
      </div>
    </>
  );
}
