# Endereço de teste (https://luna-fin-roxo.vercel.app)

Toda mudança é testada primeiro aqui e só depois vai para o site oficial (https://luna-fin.vercel.app).

- É um projeto separado na Vercel (`luna-fin-roxo`, tipo "Services"), com o mesmo `vercel.json` da raiz:
  publica o site **e** o servidor (`apps/api-node`), então mudanças no servidor também podem ser testadas aqui.
- Usa o **mesmo banco de dados** do oficial (`DATABASE_URL` copiado). Criar, editar ou apagar algo no teste
  muda também no oficial. Mudança de banco (migração) precisa ser aditiva: o oficial continua com o código antigo.
- `JWT_SECRET` e `PSEUDONYM_SECRET` são próprios do teste: quem entra no teste faz login de novo.
- O site oficial não é tocado por esta publicação.

Publicar no teste (Git Bash, na raiz do projeto):

```bash
VERCEL_ORG_ID=$(node -p "require('./.vercel/project.json').orgId") \
VERCEL_PROJECT_ID=prj_yrr6ZYeUUOvvOAuQ8O5XQQXJDl7A \
vercel deploy --prod --yes
```

Aprovado no teste, o oficial sai com `vercel deploy --prod --yes` na raiz (projeto `luna-fin`).
O antigo `deploy/teste/vercel.json` (só o site, repassando `/api` ao oficial) fica como alternativa.
