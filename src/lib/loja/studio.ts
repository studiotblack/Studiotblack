// Dados do studio usados na loja pública. ESPELHA o site (repositório studio-tblack, app/data/business.ts),
// que é a fonte da verdade do NAP: se algo mudar lá (telefone, endereço, links), atualizar aqui também.
export const SITE = "https://www.studiotblack.com.br";

export const STUDIO = {
  nome: "Studio T Black",
  telefoneExibicao: "(12) 99637-5825",
  telefoneTel: "+5512996375825",
  whatsappUrl: "https://wa.me/5512996375825",
  agendamentoUrl: "https://sites.appbarber.com.br/studiotblack-dv6d",
  instagramUrl: "https://www.instagram.com/studiotblack",
  endereco: ["R. Casemiro de Abreu, 86", "Vila Ema — São José dos Campos/SP", "CEP 12243-600"],
  descricao: "Especialista em Arte Crespa e Cacheada. Onde cada curvatura conta uma história de poder e beleza.",
} as const;

// Mesmos links do cabeçalho do site (apontam para o site no domínio próprio).
export const MENU_SITE = [
  { label: "Home", href: `${SITE}/` },
  { label: "Serviços", href: `${SITE}/servicos` },
  { label: "Equipe", href: `${SITE}/#team` },
  { label: "Salão", href: `${SITE}/#salon` },
  { label: "Cursos", href: `${SITE}/#courses` },
  { label: "Contato", href: `${SITE}/#contact` },
] as const;

export const SERVICOS_FOOTER = [
  { label: "Cortes & Finalização", href: `${SITE}/servicos/corte-cabelo-cacheado-crespo` },
  { label: "Tratamentos Capilares", href: `${SITE}/servicos/tratamento-capilar` },
] as const;
