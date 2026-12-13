# Endereço de teste (https://luna-fin-roxo.vercel.app)

Toda mudança visual é testada primeiro aqui e só depois vai para o site oficial (https://luna-fin.vercel.app).

- É um projeto separado na Vercel (`luna-fin-roxo`) que publica só a parte visual (o build do `web-app`).
- O `vercel.json` desta pasta repassa `/api/...` para o servidor do site oficial: o teste usa a mesma conta e os
  mesmos dados reais. Criar, editar ou apagar algo no teste muda também no oficial.
- O site oficial não é tocado por esta publicação.

Publicar no teste (Git Bash, na raiz do projeto):

```bash
npx nx build web-app --configuration=production
D=$(mktemp -d)
cp -r dist/apps/web-app/browser/. "$D"/ && cp deploy/teste/vercel.json "$D"/
(cd "$D" && vercel deploy --prod --yes --name luna-fin-roxo)
```

Aprovado no teste, o oficial sai com `vercel deploy --prod --yes` na raiz (projeto `luna-fin`).
