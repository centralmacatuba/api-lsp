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
- Descoberta automática do contrato `openapi/openapi.json` no pacote instalado `@centralmacatuba/api`.
- Configuração explícita para substituir o contrato descoberto automaticamente.
- Autocomplete de caminhos e documentação contextual (hover) em arquivos `.http` e `.rest`.
- Correspondência de caminhos concretos com parâmetros definidos no OpenAPI, como `/api/avisos/{avisoId}`.
- Suporte a caminhos relativos e URLs HTTP absolutas.
- Autocomplete de parâmetros de query definidos no nível da rota ou da operação.
- Exclusão de parâmetros de query que já foram informados na requisição.
- Diagnósticos para caminhos inexistentes e métodos HTTP não suportados.
- Diagnósticos acionáveis quando o contrato não é encontrado ou é inválido, sem encerrar o servidor inesperadamente.

A implementação é intencionalmente estática: não realiza chamadas à API de produção, não exige credenciais e não expõe endpoints privados.

## Contrato OpenAPI

### Descoberta automática (padrão)

Por padrão, o servidor procura o pacote `@centralmacatuba/api` instalado no workspace e localiza o arquivo `openapi/openapi.json` dentro dele.

O pacote da SDK inclui esse arquivo na lista `files` do `package.json`, portanto o contrato é distribuído junto com a SDK no npm. **Não é necessário copiar o JSON para o projeto nem informar seu caminho manualmente.**

Para habilitar essa descoberta, instale `@centralmacatuba/api` como dependência do workspace que será aberto no editor e use uma versão que inclua esse arquivo no pacote publicado. O LSP resolve a entrada pública do pacote e localiza o contrato dentro da instalação, inclusive quando o gerenciador de pacotes utiliza diretórios internos, como o pnpm.

O servidor não baixa o contrato pela internet e não instala a SDK automaticamente.

### Configuração explícita (opcional)

Se quiser usar outro contrato — por exemplo, uma versão local, uma especificação de desenvolvimento ou um documento personalizado — configure:

`centralMacatuba.apiLsp.openapiPath`

O caminho deve ser relativo à raiz do workspace e tem prioridade sobre o contrato distribuído pela SDK.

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

Se o caminho explícito estiver configurado, mas o arquivo não existir ou for inválido, o servidor apresentará o erro em vez de trocar silenciosamente para outro contrato. Para voltar à descoberta automática, remova a configuração `openapiPath`.

Caminhos que escapem da raiz do workspace são rejeitados.

Se a SDK não estiver instalada — ou se a versão instalada ainda não distribuir `openapi/openapi.json` — e nenhum caminho explícito tiver sido configurado, o servidor informará como atualizar a dependência ou configurar um contrato local.

## Formato de documentos HTTP

A primeira versão reconhece linhas de requisição em arquivos `.http` e `.rest`, por exemplo:

```http
GET /api/tempo/verificar?cidade=Macatuba
GET /api/avisos/123
```

O autocomplete e o hover utilizam os caminhos e as operações presentes no documento OpenAPI carregado.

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
- O servidor utiliza somente metadados do contrato OpenAPI público local ou distribuído pela SDK.
- Nenhuma requisição é enviada à API de produção.
- A descoberta automática resolve arquivos locais; não baixa nem executa código da SDK.
- A inteligência geral de TypeScript continua sob responsabilidade das ferramentas normais do editor.
- A integração com APM é opcional e será documentada quando o fluxo de distribuição estiver estabilizado.

## Estado do projeto

Implementação inicial em andamento.

Ainda estão planejados:

- Autocomplete e hover para namespaces e métodos da SDK em TypeScript.
- Diagnósticos de compatibilidade entre SDK e OpenAPI.
- Navegação para definições e referências.
- Code actions e correções rápidas.
- Testes de integração do ciclo de vida do protocolo LSP.
- Pacotes de integração específicos para editores.

Consulte o [plano de implementação](./PLAN.md) para acompanhar o escopo e o progresso.
