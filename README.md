# Luna Fin — Gestão Financeira Pessoal

Controle de contas, caixinhas, cartões de crédito, faturas, lançamentos e fluxo de caixa, no computador e no
celular (pode ser adicionado à tela inicial do iPhone).

- Site oficial: https://luna-fin.vercel.app
- Site de teste: https://luna-fin-roxo.vercel.app (novidades passam por aqui antes; veja `deploy/teste/README.md`)

Luna Fin é um fork do [GEFINC](https://github.com/gefinc) (licença MIT, ver `LICENSE`).

## Estrutura

```
apps/
  web-app/      # O site (Angular)
  api-node/     # O servidor (Hono + PostgreSQL): login, cadastro, contas, lançamentos
  mobile-app/   # Base do futuro app de iPhone e Android (Capacitor)
packages/
  ui-shared/    # Telas e componentes usados pelo site
  core-models/  # Tipos compartilhados entre site e servidor
  utils/        # Funções de apoio (datas, dinheiro)
deploy/teste/   # Como publicar no site de teste
docs/           # Plano de Open Finance e anotações
specs/          # Especificações das funcionalidades
tools/          # Ferramentas de apoio (ícones, verificação do pacote publicado)
```

## Comandos

```bash
npm ci                 # instala as dependências
npm run dev            # abre o site em http://localhost:4200
npx nx test ui-shared  # testes das telas
npx nx test web-app    # testes do site
npx nx build web-app --configuration=production
```

O servidor (`apps/api-node`) roda na Vercel junto com o site (`vercel.json`). As mudanças de banco de dados ficam
em `apps/api-node/migrations` e são aplicadas em ordem.

## Publicação

- Oficial: `vercel deploy --prod` na raiz do projeto.
- Teste: ver `deploy/teste/README.md`.

## Licença

MIT. As marcas dos bancos pertencem aos respectivos bancos e aparecem só para identificar as contas de cada pessoa.
