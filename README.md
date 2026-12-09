<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/gefinc-wordmark-dark-1200.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/brand/gefinc-wordmark-light-1200.png" />
  <img alt="Luna Fin — Gestão Financeira Pessoal" src="docs/brand/gefinc-wordmark-1200.png" width="420" />
</picture>

### Gestão Financeira Pessoal — Web & Mobile em Monorepo

Controle completo de contas PF/PJ, cartões de crédito, crediário, transferências, faturas, fluxo de caixa e painel analítico — com modo offline no celular, tema escuro/claro (**Aurora FinTech** + *Liquid Glass*) e painel administrativo pronto para *self-hosting*.

<p>
  <img alt="Java 21" src="https://img.shields.io/badge/Java-21-007396?style=flat-square&logo=openjdk&logoColor=white" />
  <img alt="Spring Boot 3.5" src="https://img.shields.io/badge/Spring_Boot-3.5-6DB33F?style=flat-square&logo=springboot&logoColor=white" />
  <img alt="Angular 22" src="https://img.shields.io/badge/Angular-22-DD0031?style=flat-square&logo=angular&logoColor=white" />
  <img alt="Ionic 9 + Capacitor 8" src="https://img.shields.io/badge/Ionic_9-Capacitor_8-3880FF?style=flat-square&logo=ionic&logoColor=white" />
  <img alt="PostgreSQL 16" src="https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white" />
  <img alt="Nx 24" src="https://img.shields.io/badge/Nx-24-143055?style=flat-square&logo=nx&logoColor=white" />
  <img alt="Licença MIT" src="https://img.shields.io/badge/Licença-MIT-00E599?style=flat-square" />
</p>

<p>
  <a href="#-galeria-de-telas">Galeria</a> ·
  <a href="#-funcionalidades-principais">Funcionalidades</a> ·
  <a href="#-arquitetura-do-monorepo">Arquitetura</a> ·
  <a href="#-como-executar-localmente">Como executar</a> ·
  <a href="#-aplicativo-móvel-android--ios">Mobile & APK</a> ·
  <a href="#-deploy--self-hosting">Self-Hosting</a>
</p>

</div>

---

## 💡 Sobre o Projeto

O **Luna Fin** é um sistema completo de gestão financeira pessoal construído como monorepo [Nx](https://nx.dev/), compartilhando contrato OpenAPI 3.1, regras utilitárias e componentes de interface entre o **Web App** (desktop/gestão analítica) e o **Mobile App** (Android/iOS via Ionic + Capacitor), servidos por uma API REST segura em **Java 21 + Spring Boot 3.5** com **PostgreSQL 16**.

A aplicação combina design de alta legibilidade em temas **escuro e claro** (sistema visual **Aurora FinTech** com suporte a superfícies *Liquid Glass*), paridade funcional entre Web e Mobile, operação **offline-first** no celular com sincronização automática sem duplicação, e governança operacional completa (painel administrativo, trilha de auditoria, modo de manutenção e conformidade LGPD).

---

## 📸 Galeria de Telas

### Web — Painel do Mês (Tema Escuro & Tema Claro)

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/web-dashboard-dark.png" alt="Painel do mês Web — Tema escuro" />
      <p align="center"><sub><b>Painel do mês (Dark)</b> — Saldo geral, KPIs, Gastos por categoria, Distribuição por cartão e Distribuição por crediário</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/web-dashboard-light.png" alt="Painel do mês Web — Tema claro" />
      <p align="center"><sub><b>Painel do mês (Light)</b> — Mesma hierarquia visual adaptada para ambientes claros</sub></p>
    </td>
  </tr>
</table>

### Web — Lançamentos, Contas e Cartões & Faturas

<table>
  <tr>
    <td width="33.3%">
      <img src="docs/screenshots/web-transactions.png" alt="Lançamentos Web" />
      <p align="center"><sub><b>Lançamentos</b> — Filtros por natureza, status, conta, categoria e período</sub></p>
    </td>
    <td width="33.3%">
      <img src="docs/screenshots/web-accounts.png" alt="Contas e cartões Web" />
      <p align="center"><sub><b>Contas e cartões</b> — PF/PJ, selo <i>Fora do Saldo Geral</i>, cartões vinculados e crediários</sub></p>
    </td>
    <td width="33.3%">
      <img src="docs/screenshots/web-invoices.png" alt="Faturas Web" />
      <p align="center"><sub><b>Faturas</b> — Detalhamento por cartão, pagamento parcial/quitação e projeção futura</sub></p>
    </td>
  </tr>
</table>

### Mobile — Android & iOS (Ionic + Capacitor)

<table>
  <tr>
    <td width="33.3%" align="center">
      <img src="docs/screenshots/mobile-dashboard.png" alt="Painel do mês Mobile" width="260" />
      <p align="center"><sub><b>Painel Mobile</b> — Saldo, indicadores compactos e atalho de novo lançamento</sub></p>
    </td>
    <td width="33.3%" align="center">
      <img src="docs/screenshots/mobile-accounts.png" alt="Contas e cartões Mobile" width="260" />
      <p align="center"><sub><b>Contas Mobile</b> — Ações <i>Transferir</i> e <i>Nova conta</i> simétricas e cartões responsivos</sub></p>
    </td>
    <td width="33.3%" align="center">
      <img src="docs/screenshots/mobile-transactions.png" alt="Lançamentos Mobile" width="260" />
      <p align="center"><sub><b>Lançamentos Mobile</b> — Cartões de lançamentos com baixa rápida e filtros</sub></p>
    </td>
  </tr>
</table>

---

## ✨ Funcionalidades Principais

### 🏦 Contas, Cartões de Crédito & Crediário
- **Contas bancárias (PF e PJ) e Dinheiro:** saldo inicial configurável, ícones e cores personalizadas, filtro por titular (PF/PJ), opção **Fora do Saldo Geral** (`includeInBalance`) para reservas/contas separadas, inativação com **Desfazer** e guarda de integridade antes da exclusão.
- **Cartões de crédito:** vinculados a uma conta bancária pagadora, com dia de fechamento e dia de vencimento explícitos, ícone e cor própria presentes em lançamentos, faturas e gráficos.
- **Crediário (`STORE_CREDIT`):** controle dedicado de compras a prazo em lojas/carnês, com baixa escolhendo a conta pagadora (`paidFromAccountId`) sem duplicar despesas no painel e sem misturar com faturas de cartão.
- **Transferências entre contas:** movimentações entre contas bancárias/dinheiro com histórico próprio e reflexo imediato nos saldos sem distorcer receitas/despesas.

### 🧾 Lançamentos, Faturas & Fluxo de Caixa
- **Receitas e despesas:** avulsas/variáveis, fixas recorrentes mensais e parceladas com geração automática das parcelas futuras.
- **Faturas e projeção:** consulta consolidada por cartão, pagamento parcial ou quitação integral da fatura (sem dupla contagem dos itens quitados) e projeção de faturas futuras.
- **Painel do mês (Dashboard):** saldo geral até hoje, indicadores mensais (**A pagar**, **Pago**, **Atrasado**, **A receber**), **Gastos por categoria** (gráfico de rosca), **Distribuição por cartão** e **Distribuição por crediário**.
- **Fluxo de caixa:** visão projetada de entradas, saídas e saldo residual mês a mês.

### 🔐 Autenticação, Segurança & Experiência
- **Cadastro com nome de exibição:** o usuário já informa seu nome na criação de conta (com atualização posterior em *Minha conta* e exibição imediata no cabeçalho).
- **Sessões seguras:** JWT com *refresh token* em cookie `HttpOnly` no web e armazenamento seguro no mobile, rotação de tokens, gestão de sessões ativas e recuperação de senha por e-mail.
- **Tema Escuro, Tema Claro & Liquid Glass:** alternância instantânea de tema e modo translúcido respeitando acessibilidade (WCAG 2 A/AA) e preferências do sistema.

### 🛡️ Painel Administrativo & Governança (Web)
- **Papel `ROOT` e administradores:** promoção controlada no banco (`gefinc.allow_root_change`), gestão de usuários, suspensão/reativação, convites de acesso e revogação global de sessões.
- **Parâmetros do sistema:** abertura/fechamento de novos cadastros e **modo de manutenção** com aviso nas telas.
- **Auditoria & LGPD:** trilha de auditoria pseudonimizada, agendamento e cancelamento de exclusão de conta (autoatendimento ou administrativa com motivos e avisos de entrega única).

---

## 🏗️ Arquitetura do Monorepo

```text
gefinc/
├── apps/
│   ├── api-server/          # Backend Java 21 + Spring Boot 3.5 + Flyway + PostgreSQL (+ loadtest/ k6)
│   ├── web-app/             # Frontend Angular 22 (Desktop, gestão analítica e painel admin)
│   ├── web-app-e2e/         # Testes ponta a ponta Web (Playwright + axe-core WCAG)
│   ├── mobile-app/          # App Android & iOS (Ionic 9 + Capacitor 8 + Angular 22 + modo offline)
│   └── mobile-app-e2e/      # Testes ponta a ponta Mobile em viewport de celular + smoke Android
│
├── packages/
│   ├── core-models/         # Contrato OpenAPI 3.1 (gefinc.openapi.yaml) e tipos TS gerados
│   ├── ui-shared/           # Componentes Angular compartilhados, cliente HTTP, tema e gráficos
│   └── utils/               # Utilitários puros (parcelas, vencimento de cartão, moeda BRL)
│
├── docs/                    # Identidade visual, screenshots, operação e guias de deploy self-hosted
├── specs/                   # Especificações, planos e contratos de domínio (Spec Kit)
├── tools/                   # Gerador de assets da marca e verificador de bundle de produção
├── docker-compose.yml       # PostgreSQL 16 e Mailpit para desenvolvimento local
└── docker-compose.selfhost.yml # Stack pronta para produção self-hosted (API, Web, Postgres, Tunnel)
```

---

## 🛠️ Stack Tecnológica

| Camada | Tecnologias |
|---|---|
| **Orquestração** | [Nx 24](https://nx.dev/), TypeScript 6 |
| **Backend** | Java 21, Spring Boot 3.5, Spring Data JPA, Spring Security (JWT), Flyway (23+ migrations), Maven Wrapper (`./mvnw`) |
| **Banco de Dados** | PostgreSQL 16 |
| **Frontend Web** | Angular 22 (Standalone Components, Signals, `@defer`), Tailwind CSS 4, Chart.js |
| **Mobile** | Ionic 9, Capacitor 8 (Biometria, Secure Storage, Local Notifications, Network, Haptics) |
| **Contrato & Qualidade** | OpenAPI 3.1 (`openapi-typescript` + `openapi-request-validator-mockmvc`), Jest, JUnit 5, Testcontainers, Playwright, axe-core, Spotless, k6 |

---

## ▶️ Como Executar Localmente

**Pré-requisitos:** Node.js LTS, JDK 21 e Docker (PostgreSQL, Mailpit e Testcontainers). O Maven não precisa estar instalado (`./mvnw`).

1. Copie o arquivo de ambiente de exemplo (ajuste `DB_PORT=5433` caso a porta `5432` já esteja em uso no host):

```bash
cp .env.example .env
```

2. Instale as dependências e inicie todos os serviços em paralelo:

```bash
npm install
npm run dev
```

O comando `npm run dev` sobe **PostgreSQL** e **Mailpit** via Docker Compose e inicia em paralelo:

| Serviço | Endereço |
|---|---|
| **Web App** | http://localhost:4200 |
| **Mobile App (navegador)** | http://localhost:8100 |
| **API REST** | http://localhost:8080/api/v1 |
| **Healthcheck da API** | http://localhost:8080/api/v1/actuator/health |
| **Mailpit (e-mails locais)** | http://localhost:8025 |

---

## 🧪 Testes e Qualidade

```bash
# Lint, testes unitários/integração e build de todo o monorepo
npx nx run-many -t lint test build

# Backend (Testcontainers sobe PostgreSQL 16 automaticamente)
npx nx run api-server:test
npx nx run api-server:format            # Spotless (Google Java Format)

# Frontend compartilhado e Mobile
npx nx test ui-shared
npx nx test mobile-app

# Testes ponta a ponta (Playwright + acessibilidade axe-core)
npx nx e2e web-app-e2e
npx nx e2e mobile-app-e2e

# Contrato OpenAPI -> tipos TypeScript
npx nx run core-models:generate

# Validação de ferramentas e bundle de produção
npm run brand:test
npm run tools:test
npx nx run mobile-app:check-prod-bundle
npx nx run web-app:check-prod-bundle
```

> O teste de carga (1.000 usuários simultâneos em k6) fica em `apps/api-server/loadtest/concurrent-users.js` e está documentado em [docs/operations.md](docs/operations.md).

---

## 🎨 Identidade Visual (Aurora FinTech)

O Luna Fin segue o design system **Aurora FinTech** ([docs/gefinc_identidade_visual_design_system.md](docs/gefinc_identidade_visual_design_system.md)):
- **Paleta:** fundo escuro `#090D16`, superfície `#131B2E`, verde-esmeralda `#00E599`, ciano `#00B4D8`, violeta `#7C3AED` e paleta clara equivalente.
- **Tipografia & Ícones:** fonte *Plus Jakarta Sans Variable* e conjunto unificado de ícones (`gef-icon`).
- **Assets gerados automaticamente:** a partir do SVG-fonte (`packages/ui-shared/src/brand/gefinc-symbol.svg`), todos os favicons, manifesto PWA, ícones Android/iOS, telas de abertura e wordmarks (claro/escuro) são gerados com:

```bash
npm run brand:generate
npm run brand:test
```

---

## 📱 Aplicativo Móvel (Android & iOS)

O app móvel oferece **paridade funcional com o Web** em uma experiência mobile-first com barra de abas:
- **Modo Offline-First:** consulta os últimos dados sincronizados em cache cifrado e enfileira lançamentos e pagamentos offline, sincronizando automaticamente ao reconectar sem duplicação.
- **Bloqueio por biometria** (opcional, em *Minha conta*) e **lembretes locais de vencimento**.

### Gerar APK Android (Produção)

Requer Android SDK configurado (`ANDROID_HOME`):

```bash
# 1. Build de produção (usa environment.prod.ts) + sincroniza Capacitor Android/iOS
npx nx run mobile-app:sync

# 2. Conferir que o bundle aponta para a API de produção
npx nx run mobile-app:check-prod-bundle

# 3. Gerar APK instalável (assinatura debug para instalação direta no aparelho)
cd apps/mobile-app/android && ./gradlew assembleDebug
```

O APK é gerado em `apps/mobile-app/android/app/build/outputs/apk/debug/app-debug.apk`.

> Para desenvolver o app no aparelho contra a API local, gere o build com `npx nx build mobile-app --configuration=development`, sincronize (`cd apps/mobile-app && npx cap sync android`), exponha a API via `adb reverse tcp:8080 tcp:8080` e depois retorne ao build de produção com `npx nx run mobile-app:sync --skip-nx-cache`. O projeto iOS pode ser aberto no Xcode via `npx nx run mobile-app:open -- ios`.

---

## 🚀 Deploy & Self-Hosting

O repositório inclui a stack completa de produção em [`docker-compose.selfhost.yml`](docker-compose.selfhost.yml) e guias detalhados passo a passo:

- [Deploy Self-Hosted com Docker Compose + Cloudflare Tunnel](docs/deploy-self-hosted-cloudflare-tunnel.md)
- [Deploy em Oracle Cloud Always Free (ARM A1 Flex)](docs/deploy-oracle-a1-flex.md)
- [Operação: backups, logs, limites de login, offline e teste de carga](docs/operations.md)

---

## 📚 Documentação & Modelo de Dados

### Especificações (Spec Kit)
- [001 — Gestão Financeira Pessoal](specs/001-personal-finance-management/) (`spec.md`, `plan.md`, `data-model.md`, `quickstart.md`)
- [002 — Paridade Mobile & Offline](specs/002-mobile-feature-parity/)
- [003 — Redesign de Contas Bancárias](specs/003-bank-accounts-ui-redesign/)
- [004 — Transferências entre Contas](specs/004-account-transfers/)
- [005 — Painel Administrativo, Auditoria e LGPD](specs/005-admin-panel/)

### Entidades Principais
- `users`, `auth_sessions`, `refresh_tokens`, `user_notices`, `account_deletion_requests`: autenticação, sessões, papéis (`USER`/`ADMIN`/`ROOT`) e ciclo LGPD.
- `accounts`: contas bancárias (PF/PJ, `include_in_balance`), dinheiro, cartões de crédito vinculados e crediários (`STORE_CREDIT`).
- `categories`: categorias de receitas e despesas com cores personalizadas.
- `transaction_groups` & `transactions`: lançamentos avulsos, fixos e parcelados, com vencimento, liquidação e conta pagadora (`paid_from_account_id`).
- `invoice_payments` & `account_transfers`: pagamentos/quitação de faturas de cartão e transferências entre contas.
- `audit_logs`, `system_parameters`, `invitations`: governança administrativa e auditoria.

---

## 📄 Licença


O Luna Fin é baseado no projeto [GEFINC](https://github.com/jaovinic/gefinc), criado por João VFS e distribuído sob a Licença MIT.

Este projeto está licenciado sob a **Licença MIT** — consulte o arquivo [LICENSE](LICENSE) para mais detalhes.
