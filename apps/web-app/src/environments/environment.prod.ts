// Produção (Render): o site e a API ficam no mesmo endereço. O site estático encaminha `/api/*`
// para o serviço da API (regra de rewrite em `render.yaml`), então o cookie de sessão
// (SameSite=Strict) funciona sem domínio próprio.
export const environment = {
  apiUrl: '/api/v1',
  mobileUrl: '/',
};
