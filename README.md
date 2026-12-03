# Central Macatuba API Language Server

Projeto de servidor independente do **Language Server Protocol (LSP)** para oferecer inteligência estática sobre contratos OpenAPI e declarações públicas de SDKs instaladas em workspaces.

O LSP complementa os servidores de linguagem dos editores. Não substitui o TypeScript Language Server, não executa chamadas a serviços de produção e não exige credenciais.

## Fontes de informação

O projeto consome somente artefatos públicos ou arquivos fornecidos pelo usuário do workspace:

- Contratos OpenAPI JSON/YAML configurados localmente.
- Declarações TypeScript distribuídas por pacotes públicos instalados.
- Documentação explicitamente publicada e disponibilizada ao consumidor.

O LSP não acessa repositórios privados, não importa código de implementação de serviços, não replica catálogos internos e não baixa especificações pela rede automaticamente.

## Limites de responsabilidade

- O LSP fornece recursos de linguagem e diagnósticos estáticos.
- A SDK é a interface pública tipada para desenvolvedores.
- O contrato OpenAPI descreve somente as operações que o usuário escolheu disponibilizar no workspace.
- Servidores MCP, serviços de execução e integrações com produção permanecem componentes separados.
- APM, marketplace e integrações com editores são opcionais.

## Tecnologias planejadas

- TypeScript, ESM e Node.js 22 ou superior.
- pnpm 12.12.1.
- `vscode-languageserver` e `vscode-languageserver-textdocument`.
- Parser JSON/YAML e análise de declarações públicas TypeScript.
- Vitest e tsup.
- GitHub Actions com SHAs completos e permissões mínimas.

## Segurança e privacidade

- Nenhuma chave de API, credencial de identidade ou permissão de serviço é necessária.
- Nenhuma chamada é enviada a serviços de produção.
- Nenhum código, configuração, segredo ou documentação de implementação privada deve ser copiado para este repositório ou para o pacote npm.
- O servidor deve respeitar a raiz do workspace, inclusive contra escapes por symlinks.
- Logs e diagnósticos não devem expor conteúdo sensível dos documentos.

## Plano de implementação

Consulte `PLAN.md` na branch de desenvolvimento para o escopo detalhado, critérios de aceitação e progresso dos marcos.

Nenhum PR, merge ou publicação npm é realizado sem autorização explícita.
