import type { Metadata } from "next";
import { Bodoni_Moda, Hanken_Grotesk } from "next/font/google";
import "./comprar.css";

const titulo = Bodoni_Moda({ subsets: ["latin"], variable: "--lp-titulo", display: "swap" });
const corpo = Hanken_Grotesk({ subsets: ["latin"], variable: "--lp-corpo", display: "swap" });

// noindex enquanto a loja não for divulgada (troque ao lançar)
export const metadata: Metadata = {
  title: "Loja · Studio T'Black",
  description: "Produtos do Studio T'Black.",
  robots: { index: false, follow: false },
};

export default function LojaPublicaLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`lp ${titulo.variable} ${corpo.variable}`}>
      <header className="lp-topo">
        <a href="/comprar" className="lp-marca">Studio T&apos;Black</a>
        <span className="lp-topo-sub">Loja</span>
      </header>
      <main className="lp-main">{children}</main>
      <footer className="lp-rodape">
        <div>Studio T&apos;Black · São José dos Campos, SP</div>
        <div>Troca em até 7 dias com o produto lacrado e sem uso.</div>
      </footer>
    </div>
  );
}
