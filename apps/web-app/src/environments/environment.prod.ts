// Produção (Vercel): o site e a API ficam no mesmo endereço. O Vercel encaminha `/api/*`
// para o serviço da API (rewrites em `vercel.json`), então o cookie de sessão
// (SameSite=Strict) funciona sem domínio próprio.
export const environment = {
  apiUrl: '/api/v1',
  mobileUrl: '/',
};
