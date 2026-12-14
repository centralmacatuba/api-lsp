# Central Macatuba - API Language Server | plano técnico

## 1. Objetivo

Desenvolver um servidor Language Server Protocol (LSP) independente que ofereça inteligência estática sobre contratos OpenAPI e declarações públicas de SDKs instaladas no workspace.

O LSP complementa os servidores de linguagem dos editores; não substitui o TypeScript Language Server, não executa requisições a serviços de produção e não exige credenciais.

## 2. Fontes de informação permitidas

O projeto trabalha exclusivamente com artefatos públicos ou fornecidos pelo próprio usuário do workspace:

1. **SDK pública instalada:** o pacote npm público `@centralmacatuba/api` é a fonte padrão do contrato `openapi/openapi.json` e das declarações TypeScript públicas.
2. **Contrato local opcional:** arquivo JSON/YAML indicado por `centralMacatuba.apiLsp.openapiPath`, que substitui a fonte padrão da SDK.
3. **Documentação pública:** documentação explicitamente publicada pelo mantenedor do pacote ou informada pelo workspace.

O LSP não depende de repositórios de implementação de serviços, não acessa seus históricos, não baixa código-fonte privado e não replica catálogos internos. O LSP resolve a instalação da SDK pública no workspace e lê somente o contrato `openapi/openapi.json` e as declarações TypeScript que o próprio pacote distribui. Não consulta origens remotas. Um caminho local explícito pode substituir o contrato da SDK.

## 3. Limites entre componentes

- O LSP fornece análise estática e recursos de linguagem.
- A SDK fornece a interface pública tipada para consumo da API.
- O contrato OpenAPI descreve operações HTTP, parâmetros, schemas e respostas que o usuário escolheu disponibilizar ao workspace.
- Servidores MCP ou ferramentas de execução de agentes permanecem produtos separados.
- Integrações com APM, marketplaces e editores são opcionais e não podem ser requisitos para iniciar o servidor.

Não manter cópias manuais de catálogos de endpoints, tipos ou métodos quando esses dados puderem ser obtidos de artefatos públicos instalados.

## 4. Tecnologias

- TypeScript, ESM e Node.js 22 ou superior.
- pnpm 12.12.1.
- LSP: `vscode-languageserver`.
- Modelo de documentos: `vscode-languageserver-textdocument`.
- Parser YAML/JSON: `yaml`.
- Análise de declarações públicas TypeScript: TypeScript Compiler API.
- Testes: Vitest.
- Build: tsup.
- CI com SHAs completos de Actions, permissões mínimas e sem credenciais de publicação.
- Distribuição npm somente após estabilização e revisão de segurança.

## 5. Funcionalidades atuais

- Servidor LSP por stdio.
- Carregamento de contratos OpenAPI 3.x JSON/YAML.
- SDK pública `@centralmacatuba/api` como fonte padrão do contrato OpenAPI; caminho local explícito opcional.
- Resolução segura do pacote e do arquivo OpenAPI, com verificação de symlink e limite de tamanho.

- Autocomplete de caminhos e parâmetros de query em arquivos `.http` e `.rest`.
- Correspondência de caminhos concretos com templates OpenAPI.
- Hover de operações.
- Diagnósticos para caminhos desconhecidos, métodos não suportados, parâmetros de query obrigatórios ausentes e operações depreciadas.
- Document Symbols para requisições em documentos HTTP.
- Validação estrutural de caminhos e parâmetros OpenAPI, resolução de `$ref` local para parâmetros, limite de 10 MiB por contrato e bloqueio de escapes por symlinks.
- Teste de integração LSP por stdio cobrindo initialize, didOpen, diagnostics, documentSymbol, shutdown e exit.
- Testes unitários para indexação OpenAPI, resolução de caminhos, descoberta do pacote e contrato OpenAPI distribuído pela SDK, parsing HTTP e inteligência das declarações públicas.
- CI para Node.js 22 e 24, typecheck, testes, build e inspeção do pacote.
- Dependências auditadas e lockfile versionado.

## 6. Escopo concluído e itens adiados

### Marco 1 — foundation-hardening (concluído)

- [x] Validação estrutural de OpenAPI e apresentação de erros acionáveis.
- [x] Teste de ciclo de vida LSP por stdio: initialize, initialized, didOpen, diagnostics, documentSymbol, shutdown e exit.
- [x] Cobertura de instalação reproduzível com pnpm, caminhos inválidos, symlinks e documentos JSON/YAML.
- [x] CI em Node.js 22 e 24.
- [x] Revisão de empacotamento, auditoria de dependências, permissões mínimas e logs.

### Marco 2 — sdk-intelligence

- [x] Inspecionar somente declarações públicas instaladas da SDK.
- [x] Completar namespaces e métodos a partir do TypeScript Type Checker.
- [x] Exibir assinaturas e documentação JSDoc no hover.
- [x] Reconhecer aliases de import e variáveis instanciadas como `CentralMacatubaSDK`.
- [x] Não duplicar manualmente métodos nem importar módulos internos não exportados.
- [x] Definir o TypeScript Language Server como autoridade para diagnósticos semânticos de incompatibilidade entre chamadas e tipos, evitando duplicar seu type checker.

### Marco 3 — advanced-language-features

- [x] Document Symbols para operações em arquivos HTTP.
- [x] Go to Definition e Find References para membros da SDK com origem em declarações públicas.
- [x] Resolver Find References com AST TypeScript, ignorando comentários/strings e encontrando chamadas equivalentes em instâncias diferentes da SDK.
- [x] Diagnósticos de parâmetros obrigatórios e operações depreciadas.
- [x] Code Action para inserir parâmetros de query obrigatórios ausentes.
- [x] Diagnósticos e autocomplete de headers definidos no OpenAPI, incluindo quick fix para headers obrigatórios.
- [x] Diagnóstico de ausência de requestBody obrigatório.
- [x] Interpolação estática de variáveis `@nome = valor` em arquivos HTTP; variáveis não resolvidas não geram falsos positivos.
- [x] Indexação e hover de requestBody/responses com schemas, propriedades, campos obrigatórios, tipos, enums e exemplos.
- [x] Resolução de referências locais para requestBody, schemas e responses.
- [x] Monitoramento do contrato OpenAPI e recarga automática com revalidação dos documentos abertos.
- [x] Manter diagnósticos semânticos de incompatibilidade entre chamadas SDK e assinaturas sob responsabilidade do TypeScript Language Server, sem duplicar seu type checker.

### Marco 4 — distribution-integration (em andamento)

- [ ] Cliente/extensão para VS Code e editores compatíveis.
- [x] Documentação de instalação, configuração, capacidades e limitações do servidor independente.
- [x] Manifesto APM e skill do pacote preparados nesta etapa; a configuração seleciona explicitamente o executável, inicia STDIO e fixa a versão de servidor prevista para o próximo release.
- [ ] Publicação npm da versão 0.1.0 com proveniência, release notes e cadeia de suprimentos verificável (o `package.json` fica em 0.0.0 e o changeset minor do PR #1 produz 0.1.0); a integração APM só poderá ser ativada depois dessa publicação.

A preparação da integração com APM/marketplace faz parte desta etapa: o manifesto, a skill e o workflow de bundle estão incluídos na branch do PR #1 (via PRs #2 e #3). Sua ativação depende da publicação npm da versão 0.1.0 fixada. A extensão para VS Code permanece fora do escopo. A publicação continua condicionada à revisão e aprovação do PR #1.

## 7. Segurança e privacidade

- Não solicitar nem armazenar tokens, chaves de API ou credenciais de identidade.
- Não fazer chamadas HTTP a serviços de produção.
- Não acessar repositórios privados nem consumir arquivos de implementação não distribuídos publicamente.
- Não copiar especificações, código, workflows, configurações ou documentação de implementações privadas.
- Ler o contrato OpenAPI e as declarações públicas fornecidos pelo pacote SDK instalado, ou o arquivo local explicitamente selecionado pelo workspace.
- Restringir caminhos ao workspace e considerar escapes por symlinks.
- Não registrar conteúdo integral de documentos, headers ou valores potencialmente sensíveis.
- Manter o funcionamento independente de APM, marketplace e conectividade externa.

## 8. Workflows

- CI: matriz Node.js 22/24, typecheck, testes, build e verificação do pacote npm.
- Dependabot: atualizações semanais de dependências npm e GitHub Actions.
- Sync pnpm lockfile: workflow manual, executado em branch de trabalho, com instalação congelada, auditoria, testes, build, integração LSP e commit apenas quando houver alteração no lockfile.
- Compatibilidade SDK: workflow automático em pull requests para `principal` e também executável manualmente com `workflow_dispatch`; instala a SDK pública publicada no npm (`@centralmacatuba/api@^0.1.0`) num consumidor isolado, sem checkout de branch de desenvolvimento da SDK.
- Release: previews de PR com `pkg.pr.new`; publicação via Changesets em push na `principal` ou execução manual nela, condicionada a `NPM_RELEASE_ENABLED=true`.
- Bundle APM: workflow manual que gera o bundle Claude plugin a partir de `apm.yml`.
- Actions fixadas em SHAs completos e permissões mínimas.
- Não publicar o pacote fora do fluxo do Changesets na `principal` nem fazer commits diretos nela.

## 9. Critérios de aceitação

- Instalação reproduzível com lockfile congelado.
- Typecheck, testes, build e empacotamento aprovados em Node.js 22 e 24.
- Servidor inicia e encerra pelo protocolo LSP.
- Contrato ausente ou inválido gera diagnóstico acionável, sem crash.
- A análise da SDK é limitada ao contrato OpenAPI e às declarações TypeScript públicas distribuídas pelo pacote instalado; não executa o código da SDK.
- Nenhum segredo, código ou arquivo de implementação privada é incluído no repositório ou no pacote npm.
- Nenhuma integração externa é necessária para uso básico.

## 10. Progresso e limites conhecidos

A base OpenAPI/HTTP inclui validação estrutural, limite de tamanho, proteção contra symlinks, diagnósticos de query/header/body, quick fixes, variáveis de arquivos HTTP, schemas e exemplos de request/response e recarga automática do contrato. A inteligência SDK usa declarações públicas, TypeScript Compiler API e AST para referências mais precisas.

Os testes cobrem variáveis HTTP, headers, parâmetros de rota, schemas, referências locais, recarga automática do contrato e as correções das revisões automatizadas (referências `$ref` sem travessia de prototype-chain, parâmetros sensíveis a caixa, resolução da SDK sem export CommonJS, ranges de completion com variáveis, corpo ausente com separadores/comentários e referências de membros intermediários). A CI valida Node.js 22 e 24 com instalação congelada, auditoria, typecheck, testes, build, integração LSP por stdio e instalação do tarball em consumidor isolado; o workflow de compatibilidade instala a SDK pública publicada no npm e confirma que o LSP carrega o contrato distribuído por ela. Permanecem fora do escopo a extensão VS Code e, até a publicação de `@centralmacatuba/api-lsp@0.1.0`, a ativação da integração APM/marketplace.

O PR #1 foi aberto após sincronização com `principal` e validação dos workflows. A publicação de uma versão estável e o merge continuam condicionados à revisão e aprovação explícitas.
