# Central Macatuba API Language Server

An independent Language Server Protocol (LSP) server that adds static, OpenAPI-backed intelligence for Central Macatuba API HTTP request documents. It complements—not replaces—the editor's TypeScript/JavaScript language server.

## Requirements

- Node.js 22 or newer
- pnpm 12.12.1

## Development

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm build
```

## Current capabilities

- LSP over stdio.
- Loads a local OpenAPI 3.x JSON/YAML document.
- HTTP request path completion and hover for `.http` and `.rest` documents.
- Matches concrete request paths against OpenAPI path templates such as `/api/avisos/{avisoId}`.
- Accepts relative paths and absolute request URLs.
- Query parameter completion from operation-level and path-level OpenAPI parameters, including required/optional metadata and descriptions.
- Omits query parameters already present in the request.
- Diagnostics for unknown API paths and unsupported HTTP methods.
- Graceful handling of missing or invalid OpenAPI files.

The first milestone is intentionally static. It does not call the production API, require API credentials, or expose private endpoints.

## Configuration

Configure the workspace setting `centralMacatuba.apiLsp.openapiPath` with a path to the public OpenAPI document, relative to the workspace root.

Example VS Code settings:

```json
{
  "centralMacatuba.apiLsp.openapiPath": "./openapi/openapi.json"
}
```

The setting can also be supplied through LSP initialization options as `{ "openapiPath": "./openapi/openapi.json" }`.

The server does not download a contract automatically. This keeps builds deterministic and avoids hidden network access. Paths configured outside the workspace are rejected.

## Supported document format

The initial implementation recognizes request lines in `.http` and `.rest` documents, for example:

```http
GET /api/tempo/verificar?cidade=Macatuba
GET /api/avisos/123
```

Completion and hover use the paths and HTTP operations present in the configured OpenAPI document. The server does not yet provide SDK namespace completion in TypeScript; that is a planned follow-up based on the public `@centralmacatuba/api` declaration surface.

## LSP launch

The primary executable is `centralmacatuba-api-lsp`. The shorter `cm-api-lsp` command remains available as a compatibility alias. Both launch the same stdio LSP server.

## Automation

- CI validates typechecking, tests, build and npm package contents on Node.js 22 and 24.
- CI runs for pushes and pull requests targeting `principal`, and can be started manually for another branch.
- Dependabot checks npm dependencies and GitHub Actions weekly.
- Actions are pinned to full commit SHAs, workflow permissions are read-only, and checkout does not persist credentials.

A pnpm lockfile has not been committed yet. Until it is added, CI uses `pnpm install --no-frozen-lockfile` and dependency caching is disabled. A frozen install and audit step should be enabled once the lockfile is generated and reviewed.

## Security and boundaries

- Static analysis only; no API keys, CM ID credentials or SOS permissions are needed.
- Only the configured public OpenAPI document is used as endpoint metadata.
- No production API requests are made.
- The server complements the normal TypeScript language tooling.
- APM integration is optional and will be documented after the executable contract stabilizes.

## Status

Early implementation. The SDK-aware TypeScript features, compatibility checks between SDK and OpenAPI, code actions, protocol-level lifecycle tests, and editor-specific extension packages are not implemented yet.
