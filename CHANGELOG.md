# @centralmacatuba/api-lsp

## 0.1.4

### Patch Changes

- 1f69a65: Atualiza o pin da SDK pública para @centralmacatuba/api@0.1.2 (contrato OpenAPI 1.2.0, formato=2d|3d|360 em mapa/verificar).

## 0.1.3

### Patch Changes

- e07fd4e: Add an opt-in `debug` setting (`initializationOptions.debug` or `centralMacatuba.apiLsp.debug`) that emits sanitized diagnostic logs through the LSP log channel. Disabled by default; no behavior change when off.

## 0.1.2

### Patch Changes

- d6d5458: Complete and validate enum values of query parameters (for example `retorno=blob|url` on `calendario/gerar` from the updated public contract), and summarize `oneOf`/`anyOf` response variants in hover.

## 0.1.1

### Patch Changes

- 0decb79: Update vscode-languageserver to v11 and adapt the Node entry-point import (`vscode-languageserver/node`).

## 0.1.0

### Minor Changes

- bea5159: Introduce the standalone Central Macatuba API Language Server with stdio-based LSP support and static intelligence sourced exclusively from the public SDK package or an explicitly configured local OpenAPI contract.

  Add OpenAPI 3.x JSON/YAML loading and structural validation, safe workspace path and symlink handling, contract size limits, local reference resolution, automatic contract watching and reloads, and actionable diagnostics for invalid or missing contracts.

  Implement HTTP/REST document intelligence for route and method completion, operation hover, route-parameter matching, query/header completion, required query/header/body diagnostics, deprecated-operation warnings, HTTP variable interpolation, document symbols, and quick fixes for missing required parameters.

  Add TypeScript SDK intelligence by inspecting only installed public declaration files: namespace and method completion, signature and JSDoc hover, AST-based Go to Definition and Find References, and support for import aliases and SDK instances without executing SDK code or duplicating the TypeScript language service.

  Include request/response schema exploration with properties, required fields, types, enums, examples, and local $ref resolution. Add unit and stdio integration coverage, Node.js 22/24 CI, dependency auditing, isolated npm package-consumer verification, SDK compatibility workflow, pinned GitHub Actions, Dependabot, reproducible pnpm lockfile maintenance, Changesets-based releases, npm and GitHub Packages publication, and pkg.pr.new pull-request previews, and the APM manifest, installable skill and manual Claude plugin bundle workflow (activation depends on this release being published).
