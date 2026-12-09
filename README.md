# Central Macatuba - API Language Server

Servidor independente do **Language Server Protocol (LSP)** que oferece inteligência estática sobre contratos OpenAPI e declarações públicas de SDKs instaladas em workspaces.

Ele complementa as ferramentas de linguagem do editor; não substitui o TypeScript Language Server.

## Requisitos

- Node.js 22 ou superior.
- pnpm 12.12.1.

## Desenvolvimento

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm test:integration
```

## Recursos implementados

- Comunicação LSP por stdio.
- Carregamento de documentos OpenAPI 3.x em JSON ou YAML.
- Carregamento prioritário do contrato OpenAPI distribuído pela SDK pública `@centralmacatuba/api`.
- Caminho OpenAPI local opcional para substituir o contrato da SDK.
- Autocomplete de caminhos e documentação contextual (hover) em arquivos `.http` e `.rest`.
- Correspondência de caminhos concretos com parâmetros de rota, como `/api/items/{itemId}`.
- Suporte a caminhos relativos e URLs HTTP absolutas.
- Autocomplete de parâmetros de query e headers definidos no nível da rota ou operação.
- Exclusão de parâmetros já informados e conclusão de headers parcialmente digitados.
- Interpolação estática de variáveis `@nome = valor` em arquivos `.http` e `.rest`; variáveis não resolvidas são preservadas sem diagnósticos falsos.
- Diagnósticos para caminhos inexistentes, métodos HTTP não suportados e parâmetros obrigatórios de query e headers ausentes.
- Diagnóstico de corpo ausente quando a operação OpenAPI declara `requestBody.required: true`, com quick fix para headers obrigatórios.
- Avisos para operações marcadas como depreciadas no OpenAPI.
- Document Symbols para navegar pelas requisições de um arquivo HTTP.
- Autocomplete de namespaces e métodos da SDK TypeScript a partir das declarações públicas instaladas.
- Hover de métodos da SDK com assinaturas e documentação JSDoc.
- Go to Definition e Find References por AST TypeScript, evitando correspondências em comentários e strings e encontrando referências entre diferentes instâncias da SDK.
- Hover de operações HTTP com metadados de requestBody, schemas de request/response, campos obrigatórios, tipos, enums e exemplos.
- Code Action para inserir parâmetros de query obrigatórios ausentes.
- Validação estrutural de parâmetros de rota, parâmetros malformados e versão OpenAPI.
- Resolução de referências locais `$ref` para parâmetros, requestBody, schemas e responses; referências externas são rejeitadas para manter o carregamento offline.
- Monitoramento do arquivo OpenAPI selecionado, com recarga automática e revalidação dos documentos HTTP abertos quando o contrato é alterado.
- Limite de 10 MiB para o arquivo de contrato e proteção contra escapes do workspace por caminhos e symlinks.
- Diagnósticos acionáveis quando o contrato não é encontrado ou é inválido.

A implementação é estática: não realiza chamadas a APIs em execução, não exige credenciais e não executa código dos pacotes analisados.

## APM e Agent Marketplace

O repositório inclui um manifesto APM e uma skill instalável em `.apm/skills/centralmacatuba-api-lsp/`. O pacote declara o servidor LSP por STDIO e associa arquivos `.http`, `.rest`, TypeScript e JavaScript aos identificadores de linguagem correspondentes.

Instale pelo catálogo `centralmacatuba/agent-marketplace` como `centralmacatuba-api-lsp`. A configuração usa `npx --package @centralmacatuba/api-lsp@0.1.1 centralmacatuba-api-lsp --stdio`: seleciona explicitamente o executável principal, inicia o transporte STDIO e fixa a versão que será produzida pelo changeset patch do PR #1. Essa versão npm precisa estar publicada antes de ativar a integração. O APM escreve a configuração do cliente; não publica nem instala o binário por conta própria. O Node.js 22 ou superior é necessário.

A integração APM não inclui a extensão VS Code, que permanece fora do escopo desta etapa.

## Contrato OpenAPI

### Fonte padrão: SDK pública

O LSP resolve a instalação de `@centralmacatuba/api` no workspace e carrega `openapi/openapi.json` diretamente do pacote público instalado. O contrato é o mesmo arquivo versionado em `centralmacatuba/api-sdk` e incluído na distribuição npm da SDK. O servidor utiliza apenas artefatos distribuídos pelo pacote público da SDK.

A opção `centralMacatuba.apiLsp.openapiPath` é opcional e permite substituir a fonte padrão por um contrato local do workspace:



Configure `centralMacatuba.apiLsp.openapiPath` com um caminho relativo à raiz do workspace:

```json
{
  "centralMacatuba.apiLsp.openapiPath": "./spec/openapi.json"
}
```

A mesma opção pode ser enviada em `initializationOptions.openapiPath`.

Se o pacote público da SDK não estiver instalado ou não distribuir o contrato, o servidor apresenta um diagnóstico acionável orientando a instalar/atualizar a SDK ou configurar um caminho local. O LSP não acessa repositórios remotos nem baixa especificações automaticamente.

Referências locais `$ref` para parâmetros são resolvidas. Referências externas de parâmetros (`$ref` por URL) não são carregadas; use referências locais ou definições inline.

## Formato HTTP

A primeira versão reconhece linhas de requisição em arquivos `.http` e `.rest`:

```http
@baseUrl = https://api.example.test
@itemId = 123

GET /api/items?limit=10
GET {{baseUrl}}/api/items/{{itemId}}
X-CM-Client-Id: example-client
```

As variáveis declaradas com `@nome = valor` são interpoladas estaticamente para correspondência com as rotas do contrato. O servidor não executa as requisições nem resolve variáveis externas/secretas.

Autocomplete, hover e diagnósticos usam os caminhos e operações presentes no documento OpenAPI selecionado.

A inteligência TypeScript complementa o servidor de linguagem nativo do editor. Ela lê as declarações públicas de `CentralMacatubaSDK` e o contrato OpenAPI do mesmo pacote `@centralmacatuba/api`; as sugestões e validações não dependem de um catálogo duplicado. O próprio pacote LSP inclui TypeScript como dependência de runtime, sem exigir uma instalação duplicada no workspace.

## Executáveis

- `centralmacatuba-api-lsp`: executável principal.
- `cm-api-lsp`: alias de compatibilidade.

Ambos iniciam o mesmo servidor pelo transporte stdio; clientes LSP devem passar o argumento `--stdio`.

## Automação

### CI

O workflow `CI` verifica typecheck, testes unitários, build, integração LSP por stdio e conteúdo do pacote npm em Node.js 22 e 24. Executa em pushes na branch `principal` e na branch de desenvolvimento `feat/openapi-lsp-foundation`, pull requests destinados à `principal` e também pode ser iniciado manualmente.

As GitHub Actions são fixadas em SHAs completos, com permissões mínimas e checkout sem persistência de credenciais.

### Sincronização do lockfile

O workflow manual `Sync pnpm lockfile` atualiza o lockfile em uma branch de trabalho, valida instalação congelada, executa auditoria, typecheck, testes e build e envia um commit somente quando o lockfile mudar. Não realiza commits diretamente na branch `principal`.

### Dependabot

O Dependabot verifica semanalmente atualizações de dependências npm e GitHub Actions.

## Segurança e privacidade

- Não são necessárias chaves de API, tokens ou credenciais de identidade.
- Nenhuma requisição é enviada a serviços de produção.
- O LSP não acessa repositórios privados nem inclui código, configurações ou documentação de implementações privadas.
- Apenas contratos locais selecionados pelo workspace e declarações públicas de pacotes instalados podem ser analisados.
- O servidor não baixa nem executa código dos pacotes analisados.
- Logs e diagnósticos não devem expor credenciais ou conteúdo sensível dos documentos.
- A integração com APM, marketplaces e editores é opcional.

## Estado do projeto

A fundação OpenAPI/HTTP e a integração com o contrato distribuído pela SDK pública estão implementadas. O servidor oferece recarga automática do contrato, validação estática de variáveis/headers/corpos, schemas e exemplos em hover e referências SDK baseadas em AST. A extensão para VS Code e a integração com APM/marketplace estão adiadas e não são necessárias para utilizar o servidor LSP por clientes compatíveis.

Consulte [PLAN.md](./PLAN.md) para o plano técnico e o estado das entregas.

## Bundle APM

O workflow manual **Build and publish APM bundle** usa o APM CLI fixado em `0.39.4`. Ele materializa a configuração LSP declarada em `apm.yml` para Claude Code e gera um bundle Claude plugin com o manifesto do plugin, `.lsp.json` e os recursos da skill.

O ZIP `centralmacatuba-api-lsp-claude-plugin.zip` e `SHA256SUMS.txt` são anexados a uma GitHub Release identificada pela versão do pacote e pelo SHA do commit (`apm-bundle-v<versão>-<sha>`). Execute o workflow manualmente na revisão que deseja distribuir.

**O bundle contém a configuração do cliente, não o executável do servidor LSP.** O runtime continua sendo distribuído separadamente pelo pacote npm `@centralmacatuba/api-lsp`, resolvido pela configuração APM. A geração do bundle não publica no npm nem altera a versão do runtime.


### Releases integrados

O workflow oficial `Release` gera o bundle APM somente quando o Changesets confirma uma nova publicação npm. O ZIP e `SHA256SUMS.txt` são anexados à mesma GitHub Release da versão (`v<versão>`); a release é criada como draft, recebe o artefato validado e só então é publicada. Não são criadas releases paralelas `apm-bundle-*`.

O workflow manual **Build and recover APM bundle** recebe uma versão já publicada, faz checkout da tag exata `v<versão>` e reconstrói o bundle para anexá-lo à release correspondente. Ele serve para recuperação de falhas e republicação de assets. Releases imutáveis já publicadas não podem receber novos assets; nesses casos, a recuperação exige uma release substituta, não uma sobrescrita.
