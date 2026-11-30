import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { obterProdutoPublico } from "@/lib/loja/vitrine";
import ProdutoView from "./ProdutoView";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const p = await obterProdutoPublico(slug);
  return { title: p ? `${p.nome} · Studio T Black` : "Loja · Studio T Black", robots: { index: false, follow: false } };
}

export default async function ProdutoPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const produto = await obterProdutoPublico(slug);
  if (!produto) notFound();
  return <ProdutoView produto={produto} />;
}
