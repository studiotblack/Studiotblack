import Link from "next/link";
import { redirect } from "next/navigation";
import { listarVitrine } from "@/lib/loja/vitrine";
import { brl } from "@/lib/loja/formato";

export const dynamic = "force-dynamic";

export default async function VitrinePage() {
  const produtos = await listarVitrine();
  // vitrine de produto único: vai direto para ele
  if (produtos.length === 1) redirect(`/comprar/${produtos[0].slug}`);

  return (
    <>
      <div className="lp-eyebrow">Studio T&apos;Black</div>
      <h1>Loja</h1>
      <p className="lp-suave" style={{ maxWidth: 520 }}>Produtos escolhidos pelo nosso time. Retirada no studio ou entrega combinada pelo WhatsApp.</p>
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
                  <span className="lp-suave">{esgotado ? "Esgotado" : `${p.variacoes.length > 1 ? "A partir de " : ""}${brl(menor)}`}</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
