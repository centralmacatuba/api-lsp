# Central Macatuba - API Language Server

[![npm](https://img.shields.io/npm/v/%40centralmacatuba%2Fapi-lsp)](https://www.npmjs.com/package/@centralmacatuba/api-lsp)
[![CI](https://github.com/centralmacatuba/api-lsp/actions/workflows/ci.yml/badge.svg)](https://github.com/centralmacatuba/api-lsp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-red.svg)](./LICENSE)

Servidor independente do **Language Server Protocol (LSP)** com inteligência estática sobre o contrato OpenAPI e as declarações públicas da SDK da Central Macatuba, para arquivos `.http`/`.rest` e workspaces TypeScript/JavaScript.

Ele complementa as ferramentas de linguagem do editor; não substitui o TypeScript Language Server. A análise é estática: não realiza chamadas a APIs em execução, não exige credenciais e não executa código dos pacotes analisados.

**Requisito:** Node.js 22 ou superior.

## Instalação

### APM / Agent Marketplace

Instale pelo catálogo [`centralmacatuba/agent-marketplace`](https://github.com/centralmacatuba/agent-marketplace) como `centralmacatuba-api-lsp`. O repositório inclui o manifesto APM (`apm.yml`) e uma skill instalável em `.apm/skills/centralmacatuba-api-lsp/`; a configuração gerada usa `npx --yes --package @centralmacatuba/api-lsp@0.1.3 centralmacatuba-api-lsp --stdio`, fixando a versão do runtime. O APM escreve a configuração do cliente; não publica nem instala o binário por conta própria.

### Open Plugins

O arquivo [`.lsp.json`](./.lsp.json) na raiz segue o padrão [Open Plugins](https://open-plugins.com): declara o servidor `centralmacatuba-api-lsp` (comando, argumentos, transporte `stdio` e mapa `extensionToLanguage`) para clientes compatíveis detectarem e iniciarem o LSP direto do repositório, sem configuração manual.

### Cliente LSP genérico

Qualquer cliente LSP pode iniciar o servidor pelo npm:

```bash
npx --yes --package @centralmacatuba/api-lsp@0.1.3 centralmacatuba-api-lsp --stdio
```

Executáveis publicados: `centralmacatuba-api-lsp` (principal) e `cm-api-lsp` (alias de compatibilidade). Ambos iniciam o mesmo servidor por stdio; clientes devem passar `--stdio`.

> A extensão para VS Code está fora do escopo e não é necessária para usar o servidor em clientes compatíveis.

## Configuração

| Opção | Tipo | Padrão | Descrição |
| --- | --- | --- | --- |
| `centralMacatuba.apiLsp.openapiPath` | string | — | Caminho, relativo à raiz do workspace, de um contrato OpenAPI local que substitui o da SDK instalada. |
| `centralMacatuba.apiLsp.debug` | boolean | `false` | Liga logs de diagnóstico sanitizados pelo canal de log do protocolo (`window/logMessage`), prefixados com `[centralmacatuba-api-lsp:debug]`: fonte e contagem de operações do contrato, índice da SDK pronto e recargas do watcher. Nunca inclui conteúdo de documentos nem credenciais. |

As mesmas opções podem ser enviadas em `initializationOptions` (`openapiPath`, `debug`):

```json
{
  "centralMacatuba.apiLsp.openapiPath": "./spec/openapi.json",
  "centralMacatuba.apiLsp.debug": false
}
```

## Contrato OpenAPI

Por padrão, o LSP resolve a instalação de `@centralmacatuba/api` no workspace e carrega `openapi/openapi.json` do pacote público instalado — o mesmo arquivo versionado em `centralmacatuba/api-sdk` e distribuído no npm. Sem a SDK instalada (ou sem o contrato nela), o servidor emite um diagnóstico acionável orientando instalar/atualizar a SDK ou configurar `openapiPath`; ele não acessa repositórios remotos nem baixa especificações.

- Documentos OpenAPI 3.x em JSON ou YAML, com limite de 10 MiB e proteção contra escapes do workspace por caminhos e symlinks.
- Referências locais `$ref` (parâmetros, requestBody, schemas, responses) são resolvidas; referências externas são rejeitadas para manter o carregamento offline.
- O arquivo selecionado é monitorado: alterações recarregam o contrato e revalidam os documentos abertos. Se o contrato da SDK ainda não existe, o local esperado é monitorado, então instalar a SDK dispara a recarga sem reiniciar o servidor.

## Recursos

### Arquivos `.http` e `.rest`

- Autocomplete de caminhos (filtrado pelo método), parâmetros de query e headers, e valores de enum (ex.: `retorno=blob|url`), com correspondência de caminhos concretos com parâmetros de rota e suporte a URLs absolutas.
- Hover de operações com metadados de `requestBody`, schemas de request/response, campos obrigatórios, tipos, enums, variantes `oneOf`/`anyOf` e exemplos.
- Diagnósticos: caminho inexistente, método não suportado, parâmetros obrigatórios de query/header ausentes, valor fora do enum, corpo obrigatório ausente, operação depreciada, parâmetros de rota malformados e versão OpenAPI inválida.
- Code Actions: inserir parâmetros de query obrigatórios e quick fix de headers obrigatórios.
- Document Symbols para navegar pelas requisições do arquivo.
- Variáveis `@nome = valor` interpoladas estaticamente; não resolvidas são preservadas sem diagnósticos falsos. O servidor não executa as requisições nem resolve variáveis externas/secretas.

```http
@baseUrl = https://api.example.test
@itemId = 123

GET /api/items?limit=10
GET {{baseUrl}}/api/items/{{itemId}}
X-CM-Client-Id: example-client
```

### SDK TypeScript/JavaScript

- Autocomplete de namespaces e métodos a partir das declarações públicas instaladas de `@centralmacatuba/api`, sem catálogo duplicado.
- Hover com assinaturas e documentação JSDoc.
- Go to Definition e Find References por AST TypeScript, sem correspondências em comentários/strings e entre diferentes instâncias da SDK.

O pacote inclui TypeScript como dependência de runtime, sem exigir instalação duplicada no workspace.

## Segurança e privacidade

- Nenhuma chave de API, token ou credencial é necessária; nenhuma requisição é enviada a serviços de produção.
- Apenas contratos locais selecionados pelo workspace e declarações públicas de pacotes instalados são analisados; o servidor não baixa nem executa código dos pacotes.
- Logs e diagnósticos não expõem credenciais nem conteúdo sensível dos documentos. O stdout é o canal do protocolo; logs vão pelo canal do LSP.
- A integração com APM, marketplaces e editores é opcional.

## Desenvolvimento

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm test:integration
```

Requer Node.js 22+ e pnpm 12.12.1. Consulte [PLAN.md](./PLAN.md) para o plano técnico e o estado das entregas.

## Automação e releases

- **CI**: typecheck, testes unitários, build, integração LSP por stdio e conteúdo do pacote npm em Node.js 22 e 24, em pushes na `principal`, pull requests para ela e execução manual.
- **SDK compatibility**: instala a SDK pública do npm (`@centralmacatuba/api@0.1.1`, versão exata fixada) num consumidor isolado e confirma que o LSP carrega o contrato e as declarações dela.
- **Release**: previews de PR com `pkg.pr.new` e, em push na `principal` (ou execução manual nela) com `NPM_RELEASE_ENABLED=true`, o fluxo do Changesets publica no npm e no GitHub Packages, com tag `v<versão>`.
- **Bundle APM**: o workflow **Build and publish APM bundle** (APM CLI fixado em `0.39.4`) gera o bundle Claude plugin a partir de `apm.yml` e anexa `centralmacatuba-api-lsp-claude-plugin.zip` + `SHA256SUMS.txt` à release da versão (`v<versão>`). Roda manualmente e automaticamente quando uma release de versão é publicada. O bundle contém a configuração do cliente, não o executável; o runtime continua no pacote npm.
- **Sync pnpm lockfile**: workflow manual que atualiza o lockfile em branch de trabalho com validação completa, sem commits diretos na `principal`.
- **Dependabot**: verificações semanais de dependências npm e GitHub Actions. As Actions são fixadas em SHAs completos, com permissões mínimas e checkout sem persistência de credenciais.

## Estado do projeto

Publicado no npm e no GitHub Packages como `@centralmacatuba/api-lsp` (versão atual **0.1.3**), com manifesto APM, skill instalável, `.lsp.json` no padrão Open Plugins e bundle anexado à release da versão.

## Listado em

- [Grok Build Directory](https://grok-build.directory/plugins/central-macatuba---api-lsp)

## Licença

[MIT](./LICENSE)
