import type { Metadata } from "next";
import { Bodoni_Moda, Hanken_Grotesk } from "next/font/google";
import "./comprar.css";
import LojaHeader from "./LojaHeader";
import LojaFooter from "./LojaFooter";
import { STUDIO } from "@/lib/loja/studio";

// Mesmas duas fontes do site do studio.
const titulo = Bodoni_Moda({ subsets: ["latin"], style: ["normal", "italic"], variable: "--lp-titulo", display: "swap" });
const corpo = Hanken_Grotesk({ subsets: ["latin"], variable: "--lp-corpo", display: "swap" });

// noindex enquanto a loja não for divulgada (trocar ao lançar)
export const metadata: Metadata = {
  title: "Loja · Studio T Black",
  description: "Produtos do Studio T Black.",
  robots: { index: false, follow: false },
};

export default function LojaPublicaLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`lp ${titulo.variable} ${corpo.variable}`}>
      <a href="#conteudo" className="lp-pular">Pular para o conteúdo</a>
      <LojaHeader />
      <main id="conteudo" className="lp-main">{children}</main>
      <LojaFooter />
      <a href={STUDIO.whatsappUrl} target="_blank" rel="noopener noreferrer" className="lp-fab" aria-label="Falar pelo WhatsApp">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
        </svg>
      </a>
    </div>
  );
}
