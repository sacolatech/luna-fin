// Servidor local para testes: npm run dev (lê o .env.local da raiz do projeto).
import { serve } from '@hono/node-server';
import app from './index.js';

const port = Number(process.env.API_PORT ?? 8787);
serve({ fetch: app.fetch, port }, () => {
  console.log(`API do Luna Fin em http://localhost:${port}/api/v1`);
});
