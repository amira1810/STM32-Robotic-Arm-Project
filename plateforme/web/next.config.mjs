/** Le site est exporte en fichiers statiques (dossier out/),
 *  servis directement par le serveur Python (plateforme/backend/server.py). */
const nextConfig = {
  output: "export",
  images: { unoptimized: true },
  reactStrictMode: true,
};
export default nextConfig;
