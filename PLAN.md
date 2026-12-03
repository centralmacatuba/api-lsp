# Central Macatuba API Language Server — plano técnico

## 1. Objetivo

Desenvolver um servidor Language Server Protocol (LSP) independente que ofereça inteligência estática sobre contratos OpenAPI e declarações públicas de SDKs instaladas no workspace.

O LSP complementa os servidores de linguagem dos editores; não substitui o TypeScript Language Server, não executa requisições a serviços de produção e não exige credenciais.

## 2. Fontes de informação permitidas

O projeto trabalha exclusivamente com artefatos públicos ou fornecidos pelo próprio usuário do workspace:

1. **SDK pública instalada:** o pacote npm público `@centralmacatuba/api` é a fonte padrão do contrato `openapi/openapi.json` e das declarações TypeScript públicas.
2. **Contrato local opcional:** arquivo JSON/YAML indicado por `centralMacatuba.apiLsp.openapiPath`, que substitui a fonte padrão da SDK.
3. **Documentação pública:** documentação explicitamente publicada pelo mantenedor do pacote ou informada pelo workspace.

O LSP não depende de repositórios de implementação de serviços, não acessa seus históricos, não baixa código-fonte privado e não replica catálogos internos. O LSP resolve a instalação da SDK pública no workspace e lê somente o contrato `openapi/openapi.json` e as declarações TypeScript que o próprio pacote distribui. Não consulta o repositório privado `centralmacatuba/api` nem qualquer origem remota. Um caminho local explícito pode substituir o contrato da SDK.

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
- Análise de declarações públicas TypeScript: TypeScript Compiler API, quando integrada.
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

## 6. Próximas etapas

### Marco 1 — foundation-hardening

- Fortalecer a validação estrutural de OpenAPI e a apresentação de erros.
- Validar o teste de ciclo de vida LSP por stdio: initialize, initialized, didOpen, diagnostics, documentSymbol, shutdown e exit.
- Testar instalação npm e pnpm, caminhos inválidos, symlinks e documentos JSON/YAML.
- Validar Node.js 22 e 24 na CI.
- Revisar empacotamento, dependências, permissões e logs.

### Marco 2 — sdk-intelligence

- [x] Inspecionar somente declarações públicas instaladas da SDK.
- [x] Completar namespaces e métodos a partir do TypeScript Type Checker.
- [x] Exibir assinaturas e documentação JSDoc no hover.
- [x] Reconhecer aliases de import e variáveis instanciadas como `CentralMacatubaSDK`.
- [x] Não duplicar manualmente métodos nem importar módulos internos não exportados.
- [ ] Adicionar diagnósticos de incompatibilidade entre chamadas e tipos de SDK; manter a validação de tipos do TypeScript Language Server como autoridade.

### Marco 3 — advanced-language-features

- [x] Document Symbols para operações em arquivos HTTP.
- [x] Go to Definition e Find References para membros da SDK com origem em declarações públicas.
- [x] Diagnósticos de parâmetros obrigatórios e operações depreciadas.
- [x] Code Action para inserir parâmetros de query obrigatórios ausentes.
- [ ] Diagnósticos de incompatibilidades entre chamadas SDK e assinaturas: manter o TypeScript Language Server como autoridade e evitar duplicar seu type checker.
- Suporte a headers e exemplos de requisição quando definidos no contrato.

### Marco 4 — distribution-integration

- Cliente/extensão para VS Code e editores compatíveis.
- Instalação e configuração documentadas.
- Integração opcional com APM e Agent Marketplace.
- Publicação npm com proveniência, release notes e cadeia de suprimentos verificável.

## 7. Segurança e privacidade

- Não solicitar nem armazenar tokens, chaves de API ou credenciais de identidade.
- Não fazer chamadas HTTP a serviços de produção.
- Não acessar repositórios privados nem consumir arquivos privados.
- Não copiar especificações, código, workflows, configurações ou documentação de implementações privadas.
- Ler o contrato OpenAPI e as declarações públicas fornecidos pelo pacote SDK instalado, ou o arquivo local explicitamente selecionado pelo workspace.
- Restringir caminhos ao workspace e considerar escapes por symlinks.
- Não registrar conteúdo integral de documentos, headers ou valores potencialmente sensíveis.
- Manter o funcionamento independente de APM, marketplace e conectividade externa.

## 8. Workflows

- CI: matriz Node.js 22/24, typecheck, testes, build e verificação do pacote npm.
- Dependabot: atualizações semanais de dependências npm e GitHub Actions.
- Sync pnpm lockfile: workflow manual, executado em branch de trabalho, com instalação congelada, auditoria, testes, build e commit apenas quando houver alteração no lockfile.
- Actions fixadas em SHAs completos e permissões mínimas.
- Não publicar automaticamente o pacote nem fazer commits na branch principal.

## 9. Critérios de aceitação

- Instalação reproduzível com lockfile congelado.
- Typecheck, testes, build e empacotamento aprovados em Node.js 22 e 24.
- Servidor inicia e encerra pelo protocolo LSP.
- Contrato ausente ou inválido gera diagnóstico acionável, sem crash.
- A análise da SDK é limitada ao contrato OpenAPI e às declarações TypeScript públicas distribuídas pelo pacote instalado; não executa o código da SDK.
- Nenhum segredo, código ou arquivo de implementação privada é incluído no repositório ou no pacote npm.
- Nenhuma integração externa é necessária para uso básico.

## 10. Progresso e limites conhecidos

A base OpenAPI/HTTP foi endurecida com validação estrutural, limite de tamanho e proteção contra symlinks; foram adicionados diagnósticos de parâmetros obrigatórios/depreciação, Document Symbols e um teste LSP real por stdio. A execução de sincronização anterior do lockfile passou com auditoria sem vulnerabilidades conhecidas e 13 testes unitários aprovados.

As novas alterações ainda precisam ser executadas pela CI em Node.js 22/24. A inteligência básica de namespaces/métodos da SDK foi adicionada usando declarações públicas e TypeScript Compiler API, com testes unitários. Diagnósticos de incompatibilidade, navegação avançada e integração com editores permanecem como entregas posteriores.

Nenhuma publicação, PR ou merge faz parte deste plano sem autorização explícita.
