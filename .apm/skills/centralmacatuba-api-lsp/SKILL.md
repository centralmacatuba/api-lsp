---
name: centralmacatuba-api-lsp
description: Work with the Central Macatuba - API language server for OpenAPI-aware HTTP files and public TypeScript SDK intelligence.
---

# Central Macatuba API Language Server

The Central Macatuba API LSP provides static editor intelligence from the public OpenAPI contract and public TypeScript declarations supplied by the installed `@centralmacatuba/api` SDK.

## Supported documents

- `.http` and `.rest`: HTTP method and path completion, operation hover, query/header completion, required-parameter diagnostics, request-body diagnostics, deprecated-operation hints, document symbols and quick fixes.
- TypeScript and JavaScript files: completion, hover, go-to-definition and find-references for public SDK members, based on declarations distributed by the SDK.

The server complements the editor's native language server. It does not replace TypeScript or JavaScript semantic diagnostics.

## Contract source

By default, the LSP reads `openapi/openapi.json` from the public `@centralmacatuba/api` package installed in the workspace. A workspace may override the contract with `centralMacatuba.apiLsp.openapiPath` or the equivalent initialization option.

The server is static and offline with respect to production services: it does not call the API, require credentials, execute SDK code, or download remote specifications. It respects workspace boundaries and validates local paths.

## Requirements and availability

- Node.js 22 or newer.
- The npm package `@centralmacatuba/api-lsp@0.1.0` must be published and available to npm.
- The public `@centralmacatuba/api` SDK should be installed in the workspace for the default OpenAPI contract and SDK declaration intelligence.

APM writes the LSP client configuration; it does not install the server binary itself. The configured `npx --package @centralmacatuba/api-lsp@0.1.0 centralmacatuba-api-lsp --stdio` command explicitly selects the package executable and starts the required STDIO transport. Version `0.1.0` is the first release expected from the minor changeset in PR #1; publish it before enabling this integration.
