import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { COOKIE_SESSAO, verificarSessaoEdge } from "@/lib/session-token-edge";

const rotasPublicas = ["/", "/api/auth/login", "/api/auth/logout"];

const EXTENSOES_ESTATICAS = [".png", ".jpg", ".jpeg", ".svg", ".ico", ".css", ".js"];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Checkpoint semanal de compras da recepção: abre no celular sem login. Só estes dois
  // prefixos; a chave de acesso é o token longo na URL (validado dentro da rota).
  const isChecklistPublico =
    pathname.startsWith("/compras/lista/") || pathname.startsWith("/api/compras/publico/");

  // Loja pública: vitrine (/loja), checkout/status do pedido (token próprio) e webhook do Sicoob (segredo na URL
  // + re-consulta ao banco). O resto de /api/loja/ (admin, cron) continua exigindo sessão ou CRON_SECRET.
  const isLojaPublica =
    pathname === "/loja" || pathname.startsWith("/loja/") || // "/loja-admin" (painel) NÃO casa: continua exigindo sessão
    // lista EXATA: rota nova em /api/loja/** nasce protegida
    pathname === "/api/loja/publico/checkout" ||
    /^\/api\/loja\/publico\/pedido\/\d{1,12}$/.test(pathname) ||
    pathname === "/api/loja/webhooks/sicoob-pix";

  const isRotaPublica = rotasPublicas.includes(pathname) || isChecklistPublico || isLojaPublica;
  const isArquivoEstatico =
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    // Extensão de arquivo só vale fora de /api/: antes, GET /api/<rota>/x.js pulava a autenticação
    // (um [id] terminado em .js/.css/.png passava sem sessão).
    (!pathname.startsWith("/api/") &&
      EXTENSOES_ESTATICAS.some(function (ext) {
        return pathname.endsWith(ext);
      }));

  if (isRotaPublica || isArquivoEstatico) {
    return NextResponse.next();
  }

  // A sessão precisa ter ASSINATURA válida (antes bastava o cookie existir — qualquer cookie
  // inventado passava). Ver src/lib/session-token.ts.
  const sessao = await verificarSessaoEdge(request.cookies.get(COOKIE_SESSAO)?.value);

  if (!sessao) {
    // Vercel Cron (e as chamadas internas que os cron routes fazem pras rotas de
    // /api/financeiro/*) nunca carregam o cookie de sessão do navegador — sem essa
    // exceção, TODO acesso automatizado (inclusive o cron diário já existente) cai no
    // redirect de login antes mesmo de chegar na checagem de CRON_SECRET dentro da rota.
    // Só libera quando o segredo bate exatamente — não abre acesso novo pra quem não
    // conhece o valor, e se CRON_SECRET não estiver configurado essa comparação nunca
    // passa (mesmo comportamento estrito de antes).
    const cronSecret = process.env.CRON_SECRET;
    const auth = request.headers.get("authorization");
    const ehChamadaDeCron = !!cronSecret && auth === `Bearer ${cronSecret}`;
    if (!ehChamadaDeCron) {
      // API sem sessão devolve 401 (JSON), em vez de redirecionar um fetch para uma página HTML.
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
      }
      const loginUrl = new URL("/", request.url);
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api/auth/login|_next/static|_next/image|favicon.ico).*)"],
};
