# Central Macatuba API Language Server

Servidor independente do **Language Server Protocol (LSP)** que oferece recursos de inteligência estática, baseados no OpenAPI, para trabalhar com a API pública da Central Macatuba em editores e ferramentas compatíveis.

Ele complementa as ferramentas de linguagem JavaScript/TypeScript do editor; não substitui o TypeScript Language Server.

## Requisitos

- Node.js 22 ou superior.
- pnpm 12.12.1.

## Desenvolvimento

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm build
```

## Recursos implementados

- Comunicação LSP por stdio.
- Carregamento de documentos OpenAPI 3.x em JSON ou YAML.
- Autocomplete de caminhos e documentação contextual (hover) em arquivos `.http` e `.rest`.
- Correspondência de caminhos concretos com parâmetros definidos no OpenAPI, como `/api/avisos/{avisoId}`.
- Suporte a caminhos relativos e URLs HTTP absolutas.
- Autocomplete de parâmetros de query definidos no nível da rota ou da operação.
- Exclusão de parâmetros de query que já foram informados na requisição.
- Diagnósticos para caminhos inexistentes e métodos HTTP não suportados.
- Tratamento de contratos OpenAPI ausentes ou inválidos sem encerrar o servidor inesperadamente.

A implementação é intencionalmente estática: não realiza chamadas à API de produção, não exige credenciais e não expõe endpoints privados.

## Contrato OpenAPI

O servidor precisa de um documento OpenAPI público para fornecer autocomplete, hover e diagnósticos.

A configuração explícita está disponível pela opção de workspace:

`centralMacatuba.apiLsp.openapiPath`

O caminho deve ser relativo à raiz do workspace.

Exemplo de configuração no VS Code:

```json
{
  "centralMacatuba.apiLsp.openapiPath": "./openapi/openapi.json"
}
```

A mesma opção pode ser informada nas opções de inicialização do LSP:

```json
{
  "openapiPath": "./openapi/openapi.json"
}
```

O servidor não baixa contratos automaticamente. Isso mantém a análise previsível e evita acesso oculto à rede. Caminhos que escapem da raiz do workspace são rejeitados.

### Integração planejada com a SDK

O pacote `@centralmacatuba/api` da Central Macatuba inclui `openapi/openapi.json` na lista de arquivos distribuídos pelo npm. A integração automática com esse contrato é planejada para evitar que o usuário tenha de copiar ou indicar manualmente o arquivo em instalações convencionais.

Até que a descoberta automática esteja implementada e a versão da SDK esteja disponível no ambiente, use `centralMacatuba.apiLsp.openapiPath` para indicar o documento OpenAPI. A configuração explícita continuará disponível para substituir o contrato padrão.

## Formato de documentos HTTP

A primeira versão reconhece linhas de requisição em arquivos `.http` e `.rest`, por exemplo:

```http
GET /api/tempo/verificar?cidade=Macatuba
GET /api/avisos/123
```

O autocomplete e o hover utilizam os caminhos e as operações presentes no documento OpenAPI configurado.

A inteligência sobre namespaces e métodos da SDK em arquivos TypeScript ainda não está implementada. Essa funcionalidade será desenvolvida com base nas declarações públicas do pacote `@centralmacatuba/api`, sem duplicar manualmente o catálogo de endpoints.

## Executáveis

O pacote disponibiliza dois comandos para iniciar o mesmo servidor LSP por stdio:

- `centralmacatuba-api-lsp`: executável principal.
- `cm-api-lsp`: alias de compatibilidade.

## Automação

### Integração contínua

O workflow `CI` verifica:

- Typecheck.
- Testes automatizados.
- Build.
- Conteúdo do pacote npm.

A validação utiliza Node.js 22 e 24, é executada em pushes e pull requests destinados à branch `principal` e também pode ser iniciada manualmente.

As GitHub Actions são fixadas em SHAs completos. As permissões são restritas, o checkout não mantém credenciais e execuções concorrentes anteriores podem ser canceladas.

### Sincronização do lockfile

O workflow `Sync pnpm lockfile` pode ser executado manualmente em uma branch de trabalho. Ele:

1. Gera ou atualiza `pnpm-lock.yaml` com pnpm 12.12.1.
2. Valida a instalação com `--frozen-lockfile`.
3. Audita as dependências.
4. Executa typecheck, testes e build.
5. Verifica o conteúdo do pacote npm.
6. Cria um commit e envia o lockfile à própria branch somente quando houver alterações.

O workflow não realiza commits diretamente na branch `principal`.

### Dependabot

O Dependabot verifica semanalmente atualizações de dependências npm e GitHub Actions.

## Segurança e limites

- Não são necessárias chaves da API, credenciais do CM ID ou permissões do SOS.
- O servidor utiliza metadados do contrato OpenAPI público configurado.
- Nenhuma requisição é enviada à API de produção.
- A inteligência geral de TypeScript continua sob responsabilidade das ferramentas normais do editor.
- A integração com APM é opcional e será documentada quando o fluxo de distribuição estiver estabilizado.

## Estado do projeto

Implementação inicial em andamento.

Ainda estão planejados:

- Descoberta automática do OpenAPI distribuído pela SDK.
- Autocomplete e hover para namespaces e métodos da SDK em TypeScript.
- Diagnósticos de compatibilidade entre SDK e OpenAPI.
- Navegação para definições e referências.
- Code actions e correções rápidas.
- Testes de integração do ciclo de vida do protocolo LSP.
- Pacotes de integração específicos para editores.

Consulte o [plano de implementação](./PLAN.md) para acompanhar o escopo e o progresso.
