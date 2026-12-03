# API Language Server — plano de implementação

## 1. Objetivo

Construir o `@centralmacatuba/api-lsp`, um servidor independente do Language Server Protocol (LSP) que ofereça inteligência contextual sobre a API e a SDK da Central Macatuba para editores e agentes de desenvolvimento compatíveis.

O servidor complementa as ferramentas de linguagem JavaScript/TypeScript; não substitui o TypeScript Language Server, não executa requisições à API e não expõe operações privadas.

## 2. Fontes de verdade

A implementação não deve manter um catálogo manual duplicado dos endpoints da SDK.

1. **SDK:** `centralmacatuba/api-sdk`, inicialmente analisada na branch do PR #1, `feat/sdk-inicial`. O pacote público é `@centralmacatuba/api`. A SDK expõe namespaces tipados por meio de `createResources()` e deriva tipos de requisição/resposta das declarações OpenAPI geradas.
2. **OpenAPI:** documento público OpenAPI 3.1.2 mantido em `centralmacatuba/api`. É a fonte oficial de caminhos HTTP, métodos, parâmetros, schemas, segurança e respostas.
3. **Documentação:** documentação oficial da API/SDK, utilizada para explicações no hover e links.

O `package.json` da SDK inclui `openapi/openapi.json` na lista `files`, portanto o contrato é distribuído junto com o pacote npm. O LSP agora descobre esse arquivo automaticamente na instalação local de `@centralmacatuba/api`, sem exigir que o usuário copie ou informe manualmente o contrato. A configuração explícita continua disponível e tem prioridade para contratos locais ou personalizados.

A descoberta resolve a entrada pública do pacote pelo mecanismo de resolução Node.js e procura o manifesto do pacote para localizar `openapi/openapi.json`. Isso também funciona com a estrutura de dependências do pnpm. O LSP não importa subpaths não exportados, não executa código da SDK e não baixa arquivos pela rede.

A SDK declara Node.js >=18, exports ESM/CJS e declarações geradas em `dist/index.d.ts`. O LSP é um executável separado e exige Node.js 22 ou superior.

## 3. Limites entre repositórios

- `api`: implementação da API e contrato OpenAPI público.
- `api-sdk`: cliente oficial JavaScript/TypeScript.
- `api-lsp`: inteligência de editor e diagnósticos estáticos.
- Futuro servidor MCP: ferramentas executáveis para agentes, mantidas separadamente do LSP.

O LSP poderá inspecionar as declarações públicas da SDK instalada e o documento OpenAPI local ou distribuído pelo pacote. Não deve importar detalhes internos privados da SDK como contrato de runtime nem chamar endpoints de produção para fornecer inteligência estática.

## 4. Tecnologias iniciais

- TypeScript, ESM e Node.js 22 ou superior.
- pnpm 12.12.1.
- LSP: `vscode-languageserver`.
- Modelo de documentos: `vscode-languageserver-textdocument`.
- Análise de tipos/SDK: TypeScript Compiler API (planejada; ainda não implementada).
- OpenAPI: parser `yaml` com validação estrutural restrita para OpenAPI 3.x; validação formal com Redocly pode ser avaliada posteriormente.
- Testes: Vitest.
- Build: tsup.
- CI: GitHub Actions com Actions fixadas em SHAs completos, permissões mínimas e sem credenciais de publicação desnecessárias.
- Distribuição: pacote npm `@centralmacatuba/api-lsp`, executável principal `centralmacatuba-api-lsp` e alias de compatibilidade `cm-api-lsp`.

As versões exatas das dependências devem ser selecionadas e travadas durante a implementação. Não adicionar dependência de uma versão da SDK que ainda não esteja publicada e disponível no registry.

## 5. Escopo do MVP

1. Iniciar um processo LSP por stdio.
2. Implementar inicialização, encerramento e saída do protocolo.
3. Ler configuração do workspace, incluindo caminho opcional para um arquivo OpenAPI.
4. Descobrir automaticamente o contrato OpenAPI da SDK instalada; usar o caminho explicitamente configurado quando fornecido.
5. Carregar e validar o contrato OpenAPI local, sem acesso à rede.
6. Oferecer autocomplete e hover de caminhos da API em documentos HTTP (`.http` / `.rest`).
7. Oferecer autocomplete de parâmetros de query definidos no nível da rota e da operação OpenAPI.
8. Diagnosticar caminhos desconhecidos e métodos HTTP não suportados.
9. Informar claramente quando o contrato OpenAPI estiver ausente ou inválido, sem encerrar o servidor inesperadamente.
10. Adicionar testes unitários para descoberta da SDK, carregamento de metadados, autocomplete, hover e diagnósticos.
11. Documentar instalação, configuração, capacidades, limites de segurança e limitações.

## 6. Funcionalidades posteriores

- Autocomplete e hover com reconhecimento da SDK em TypeScript/JavaScript, derivados das declarações públicas instaladas de `@centralmacatuba/api` e do TypeScript Type Checker.
- Diagnósticos de compatibilidade entre SDK e OpenAPI.
- Ir para definição e localizar referências quando houver localizações estáveis.
- Code actions e correções rápidas somente quando puderem ser geradas com segurança.
- Suporte à edição de documentos OpenAPI em JSON/YAML.
- Testes de ciclo de vida e integração cliente/servidor.
- Registro do LSP no APM e publicação no Agent Marketplace depois que o executável e a instalação estiverem estáveis.

## 7. Compatibilidade e segurança

- O LSP é uma ferramenta estática: não exige chave da API, token CM ID, permissão SOS nem requisição à produção.
- Nunca sugerir ou expor segredos em autocomplete, hover, logs ou diagnósticos.
- Nunca inferir endpoints privados a partir de detalhes internos do servidor; consumir somente o contrato OpenAPI público e as declarações públicas da SDK.
- Evitar diagnósticos duplicados e tratar alterações/cancelamentos de documentos.
- Respeitar os limites do workspace e validar caminhos de arquivos configurados.
- Delegar a inteligência geral de TypeScript às ferramentas normais do editor.
- Manter o servidor utilizável sem APM; APM é uma integração opcional de distribuição/configuração.

## 8. Estratégia de workflows

Foram analisados os workflows de `centralmacatuba/api-sdk`, no PR #1 (`feat/sdk-inicial`).

Adotados e adaptados:
- **CI:** matriz Node.js 22/24, typecheck, testes, build e validação do conteúdo do pacote; SHAs completos, permissões somente de leitura, checkout sem persistência de credenciais e cancelamento de execuções concorrentes.
- **Dependabot:** atualizações semanais de dependências npm e GitHub Actions.
- **Sync pnpm lockfile:** workflow manual para gerar/atualizar `pnpm-lock.yaml`, validar instalação congelada, auditar dependências, executar testes e build, e enviar um commit à branch de trabalho somente quando o lockfile mudar. A branch `principal` é protegida contra commits desse workflow.

Não copiados:
- **Publicação da documentação:** ainda não há site VitePress ou saída GitHub Pages neste repositório.
- **Integração com API em execução:** o LSP é estático e não deve chamar a API de produção durante validações.
- **Release:** publicação npm, Changesets, OIDC e GitHub Packages são prematuros antes da estabilização do pacote.
- **Sincronização de arquivos gerados da SDK:** não há fontes geradas equivalentes neste repositório.

## 9. Sequência de entrega

1. Registrar este plano na branch principal (`principal`).
2. Criar uma branch de implementação a partir do commit do planejamento.
3. Construir a base LSP e os primeiros recursos OpenAPI na branch de implementação.
4. Adicionar CI e automação de dependências e validar build/testes.
5. Revisar novamente o PR #1 da SDK e o contrato OpenAPI público antes de implementar introspecção das declarações da SDK.
6. Não abrir PR nem fazer merge sem autorização explícita.

## 10. Progresso da implementação

Concluído em `feat/openapi-lsp-foundation`:
- Servidor LSP inicial por stdio e carregador local de OpenAPI JSON/YAML.
- Autocomplete de caminhos HTTP, hover e diagnósticos.
- Correspondência de caminhos concretos com parâmetros de rota OpenAPI.
- Suporte a URLs HTTP absolutas e caminhos iniciados por barra.
- Autocomplete de parâmetros de query do OpenAPI, incluindo parâmetros de rota e operação, sem repetir parâmetros já presentes.
- Descoberta automática de `openapi/openapi.json` no pacote instalado `@centralmacatuba/api`, usando a resolução de módulos Node.js e sem importar subpaths não exportados.
- Prioridade da configuração explícita `centralMacatuba.apiLsp.openapiPath` sobre a descoberta automática; erros no caminho explicitamente configurado são apresentados em vez de acionar fallback silencioso.
- Diagnóstico orientando a instalar a SDK ou configurar um contrato local quando nenhum contrato for encontrado.
- Testes para descoberta bem-sucedida, SDK ausente, contrato não incluído no pacote e caminhos do workspace.
- Executável principal `centralmacatuba-api-lsp` e alias `cm-api-lsp`, apontando para a mesma entrada.
- Testes para parâmetros de caminho, URLs absolutas, autocomplete de query e nomes dos executáveis.
- Workflow CI com SHAs fixados.
- Dependabot semanal.
- Workflow manual de sincronização do pnpm lockfile, adaptado do workflow da SDK.
- README atualizado em português brasileiro com instruções da descoberta automática.

Ainda não validado em ambiente com dependências instaladas:
- Typecheck, suíte Vitest, build tsup e pacote npm.
- Ciclo de vida LSP por meio de um cliente real.
- Instalação congelada com o lockfile gerado.

Ainda não implementado:
- Inteligência TypeScript baseada nas declarações públicas da SDK.

## 11. Critérios de aceitação do primeiro marco

- Instalação pnpm limpa e build bem-sucedido.
- Testes cobrindo descoberta da SDK, metadados OpenAPI e recursos de documentos HTTP.
- Executável inicia por stdio e encerra corretamente.
- SDK ausente ou contrato inválido produz diagnóstico acionável em vez de crash.
- Nenhuma requisição à API de produção ou credencial é necessária.
- Nenhum PR é criado como parte deste marco.
