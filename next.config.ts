import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    // a loja pública já viveu em /comprar (links antigos continuam funcionando)
    return [
      { source: "/comprar", destination: "/loja", permanent: false },
      { source: "/comprar/:path*", destination: "/loja/:path*", permanent: false },
    ];
  },
};

export default nextConfig;
