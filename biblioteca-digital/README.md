# Biblioteca Virtual

Aplicação web em português para administrar o acervo e acompanhar retiradas e devoluções. A interface usa a identidade visual verde do HTML de referência. Os dados ficam no PostgreSQL; as senhas são armazenadas com hash e as sessões ficam no banco.

## Requisitos

- Node.js 20 ou mais recente
- Docker com Docker Compose, ou uma instância PostgreSQL 14+

## Iniciar com Docker

1. Copie `.env.example` para `.env` e troque `SESSION_SECRET` por um valor aleatório longo (por exemplo, gere um segredo com `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) e `POSTGRES_PASSWORD` por uma senha forte composta por letras e números.
2. Inicie a aplicação e o banco: `docker compose up --build -d`.
3. Acesse [http://localhost:3000](http://localhost:3000). No primeiro acesso, crie a conta administrativa.

Para desenvolvimento fora do Docker, inicie apenas o banco com `docker compose up -d db`, instale Node.js 20+, rode `npm install` e `npm start`.

O schema é aplicado automaticamente quando o servidor inicia. Se o volume do banco ainda não existe, o Docker também executa `db/schema.sql` durante a inicialização.

## PostgreSQL existente

Configure `DATABASE_URL` em `.env` para apontar para o banco e inicie o servidor. A conta informada precisa poder criar tabelas, índices e a tabela de sessões. Em produção, use uma senha de banco forte, TLS, HTTPS, `NODE_ENV=production` e um `SESSION_SECRET` exclusivo. Se a aplicação estiver atrás de um proxy HTTPS confiável, configure `TRUST_PROXY=true`.

## O que o sistema oferece

- Criação única da primeira conta administrativa e acesso por sessão protegida.
- Cadastro de leitores com usuário, senha e validade do acesso; desativação e renovação.
- Catálogo com autor, categoria, link opcional de PDF e quantidade de exemplares.
- Registro de retirada, previsão de devolução configurável e registro de retorno.
- Disponibilidade calculada no banco, limite de empréstimos por leitor e prevenção de duas retiradas simultâneas do último exemplar.
- Painel com títulos, exemplares, leitores, empréstimos abertos e atrasos.
- Pesquisa por título ou autor, filtro por categoria e histórico de empréstimos preservado.

## Configurações

`LOAN_DAYS` define o prazo inicial de devolução (14 dias por padrão). `MAX_ACTIVE_LOANS` define o limite por leitor (3 por padrão). A data de operação usa o fuso de São Paulo.

O servidor limita tentativas de login e usa cookies de sessão `HttpOnly` e `SameSite=Lax`. Para disponibilizar a biblioteca na internet, publique por HTTPS e mantenha Node, PostgreSQL e dependências atualizados.
