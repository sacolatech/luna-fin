#!/usr/bin/env node
// Confere a política de conteúdo (Content-Security-Policy) do vercel.json contra o index.html gerado no build.
// O index.html tem scripts embutidos (tema antes da primeira pintura e o do Beasties, que libera o CSS): a CSP só
// deixa rodar os que tiverem o "hash" listado. Se um deles mudar e o hash não for atualizado, o site quebraria em
// produção; por isso o build da Vercel roda esta checagem e falha antes de publicar.
// Uso: node tools/check-csp.mjs --dist <pasta do build> [--config vercel.json] [--write]
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    dist: { type: 'string' },
    config: { type: 'string', default: 'vercel.json' },
    write: { type: 'boolean', default: false },
  },
});
if (!values.dist) {
  console.error(
    'Uso: node tools/check-csp.mjs --dist <pasta do build> [--config vercel.json] [--write]',
  );
  process.exit(2);
}

const hash = (text) =>
  `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
const inlineScripts = (html) =>
  [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(
    (m) => m[1],
  );

// Todas as páginas .html do build (o app em index.html e páginas estáticas como /conheca/).
const htmlFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? htmlFiles(join(dir, e.name))
      : e.name.endsWith('.html')
        ? [join(dir, e.name)]
        : [],
  );
const scripts = [
  ...new Set(
    htmlFiles(values.dist).flatMap((f) =>
      inlineScripts(readFileSync(f, 'utf8')),
    ),
  ),
];
// Hashes do build atual (obrigatórios) e das variantes com quebra de linha LF e CRLF (aceitas): o build feito no
// Windows e o feito no Linux geram o mesmo index.html com quebras de linha diferentes.
const expected = scripts.map(hash);
const variants = [
  ...new Set(
    scripts.flatMap((s) => {
      const lf = s.replace(/\r\n/g, '\n');
      return [hash(lf), hash(lf.replace(/\n/g, '\r\n'))];
    }),
  ),
];
const config = JSON.parse(readFileSync(values.config, 'utf8'));
const header = config.headers
  ?.flatMap((h) => h.headers)
  .find((h) => h.key === 'Content-Security-Policy');
if (!header) {
  console.error(
    `Erro: ${values.config} não tem o cabeçalho Content-Security-Policy.`,
  );
  process.exit(1);
}
const scriptSrc = header.value
  .split(';')
  .map((d) => d.trim())
  .find((d) => d.startsWith('script-src '));
const listed = (scriptSrc ?? '')
  .split(/\s+/)
  .filter((t) => t.startsWith("'sha256-"));
const missing = expected.filter((h) => !listed.includes(h));
const stale = listed.filter((h) => !variants.includes(h));

const complete = variants.every((h) => listed.includes(h));
if (missing.length === 0 && stale.length === 0 && (!values.write || complete)) {
  console.log(
    `CSP ok: ${expected.length} script(s) embutido(s) com hash na política.`,
  );
  process.exit(0);
}
if (values.write) {
  const next = ["script-src 'self'", ...variants].join(' ');
  header.value = header.value.replace(/script-src [^;]*/, next);
  writeFileSync(values.config, JSON.stringify(config, null, 2) + '\n');
  console.log(`CSP atualizada em ${values.config}: ${next}`);
  process.exit(0);
}
console.error(
  'Erro: os scripts embutidos do index.html não batem com a CSP do vercel.json.',
);
if (missing.length) console.error(`  faltam: ${missing.join(' ')}`);
if (stale.length) console.error(`  sobrando: ${stale.join(' ')}`);
console.error(
  '  Rode: npx nx build web-app && node tools/check-csp.mjs --dist dist/apps/web-app/browser --write',
);
process.exit(1);
