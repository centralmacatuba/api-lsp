# Central Macatuba API Language Server

Servidor independente do **Language Server Protocol (LSP)** que oferece inteligência estática sobre contratos OpenAPI e declarações públicas de SDKs instaladas em workspaces.

Ele complementa as ferramentas de linguagem do editor; não substitui o TypeScript Language Server.

## Requisitos

- Node.js 22 ou superior.
- pnpm 12.12.1.

## Desenvolvimento

```bash
pnpm install
pnpm test
pnpm test:integration # depois de pnpm build
pnpm typecheck
pnpm build
```

## Recursos implementados

- Comunicação LSP por stdio.
- Carregamento de documentos OpenAPI 3.x em JSON ou YAML.
- Configuração explícita de contrato OpenAPI local.
- Descoberta opcional do contrato incluído no pacote público de SDK instalado.
- Autocomplete de caminhos e documentação contextual (hover) em arquivos `.http` e `.rest`.
- Correspondência de caminhos concretos com parâmetros de rota, como `/api/items/{itemId}`.
- Suporte a caminhos relativos e URLs HTTP absolutas.
- Autocomplete de parâmetros de query definidos no nível da rota ou operação.
- Exclusão de parâmetros de query já informados.
- Diagnósticos para caminhos inexistentes, métodos HTTP não suportados e parâmetros de query obrigatórios ausentes.
- Avisos para operações marcadas como depreciadas no OpenAPI.
- Document Symbols para navegar pelas requisições de um arquivo HTTP.
- Autocomplete de namespaces e métodos da SDK TypeScript a partir das declarações públicas instaladas.
- Hover de métodos da SDK com assinaturas e documentação JSDoc.
- Validação estrutural de parâmetros de rota, parâmetros malformados e versão OpenAPI.
- Resolução de referências locais `$ref` para parâmetros; referências externas são rejeitadas para manter o carregamento offline.
- Limite de 10 MiB para o arquivo de contrato e proteção contra escapes do workspace por caminhos e symlinks.
- Diagnósticos acionáveis quando o contrato não é encontrado ou é inválido.

A implementação é estática: não realiza chamadas a APIs em execução, não exige credenciais e não executa código dos pacotes analisados.

## Contrato OpenAPI

### Caminho explícito

Configure `centralMacatuba.apiLsp.openapiPath` com um caminho relativo à raiz do workspace:

```json
{
  "centralMacatuba.apiLsp.openapiPath": "./spec/openapi.json"
}
```

A mesma opção pode ser enviada em `initializationOptions.openapiPath`.

O caminho explícito tem prioridade sobre a descoberta automática. Caminhos que escapem da raiz do workspace são rejeitados. Se o caminho configurado estiver ausente ou inválido, o servidor apresenta o erro em vez de trocar silenciosamente de contrato.

### Descoberta de SDK

Quando não há caminho explícito, o servidor pode localizar o contrato distribuído dentro do pacote público de SDK instalado no workspace. A descoberta usa a resolução de módulos e a leitura do manifesto do pacote; não importa subpaths não exportados, não executa código da SDK e não baixa arquivos pela rede.

Se o pacote instalado não distribuir um contrato, configure um arquivo OpenAPI local. O LSP não instala dependências nem busca especificações automaticamente.

## Formato HTTP

A primeira versão reconhece linhas de requisição em arquivos `.http` e `.rest`:

```http
GET /api/items?limit=10
GET https://api.example.test/api/items/123
```

Autocomplete, hover e diagnósticos usam os caminhos e operações presentes no documento OpenAPI selecionado.

A inteligência TypeScript complementa o servidor de linguagem nativo do editor. Para ativá-la, o workspace deve ter `typescript` instalado e importar `CentralMacatubaSDK` de `@centralmacatuba/api`; as sugestões são derivadas das declarações públicas do pacote e não de um catálogo duplicado.

## Executáveis

- `centralmacatuba-api-lsp`: executável principal.
- `cm-api-lsp`: alias de compatibilidade.

Ambos iniciam o mesmo servidor por stdio.

## Automação

### CI

O workflow `CI` verifica typecheck, testes unitários, build, integração LSP por stdio e conteúdo do pacote npm em Node.js 22 e 24. Executa em pushes e pull requests destinados à branch `principal` e também pode ser iniciado manualmente.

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

A fundação OpenAPI e HTTP está implementada. O projeto segue em evolução, com foco em validação estrutural, testes de integração LSP, inteligência derivada das declarações públicas da SDK, recursos avançados de linguagem e distribuição para editores.

Consulte [PLAN.md](./PLAN.md) para o plano técnico e o estado das entregas.
