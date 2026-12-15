import { environment as dev } from './environment';
import { environment as prod } from './environment.prod';

describe('environment', () => {
  it('usa o caminho relativo da API em desenvolvimento e testes', () => {
    expect(dev.apiUrl).toBe('/api/v1');
  });

  it('em produção usa a API do próprio site (mesmo endereço https), nunca http nem localhost', () => {
    // O site e a API são publicados juntos na Vercel: o caminho relativo herda o https do site.
    expect(prod.apiUrl === '/api/v1' || prod.apiUrl.startsWith('https://')).toBe(true);
    expect(prod.apiUrl.endsWith('/api/v1')).toBe(true);
    expect(prod.apiUrl).not.toContain('http://');
    expect(prod.apiUrl).not.toContain('localhost');
  });
});
