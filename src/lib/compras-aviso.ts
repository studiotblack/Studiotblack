// Texto da lista de compras pra mandar no WhatsApp. Função pura (sem banco/servidor) — usada
// pela tela pública da recepção (botão "Enviar no WhatsApp", abre o WhatsApp DO CELULAR de quem
// preencheu, sem depender da sessão do sistema) e pela tela Compras (reenviar um envio antigo).

export interface ItemResumo {
  setor: string;
  nome: string;
  qtd: number | null;
  obs: string | null;
  sugerido: boolean;
}

export function montarAvisoCompras(nome: string, resumo: ItemResumo[], quandoTexto?: string): string {
  const porSetor = new Map<string, ItemResumo[]>();
  for (const r of resumo) {
    if (!porSetor.has(r.setor)) porSetor.set(r.setor, []);
    porSetor.get(r.setor)!.push(r);
  }
  const agora = quandoTexto ?? new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  const linhas: string[] = [`🛒 *Lista de compras* — ${nome} (${agora})`, `${resumo.length} ${resumo.length === 1 ? "item" : "itens"}`, ""];
  for (const [setor, itens] of porSetor) {
    linhas.push(`*${setor}*`);
    for (const i of itens) {
      const qtd = i.qtd ? ` ×${i.qtd}` : "";
      const obs = i.obs ? ` _(${i.obs})_` : "";
      const novo = i.sugerido ? " ✨novo" : "";
      linhas.push(`• ${i.nome}${qtd}${obs}${novo}`);
    }
    linhas.push("");
  }
  return linhas.join("\n").trimEnd();
}

// Sem número: o WhatsApp abre na escolha do contato, quem está com o celular decide pra quem manda.
export const linkWhatsApp = (texto: string) => `https://wa.me/?text=${encodeURIComponent(texto)}`;
