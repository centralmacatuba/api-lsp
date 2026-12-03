# API Language Server — implementation plan

## 1. Purpose

Build `@centralmacatuba/api-lsp`, an independent Language Server Protocol (LSP) implementation that adds Central Macatuba API and SDK awareness to compatible editors and AI coding agents.

The server complements the TypeScript/JavaScript language tooling; it does not replace the TypeScript Language Server, execute API requests, or expose private API operations.

## 2. Sources of truth

The implementation must not maintain a hand-written duplicate of SDK endpoint metadata.

1. **SDK:** `centralmacatuba/api-sdk`, initially evaluated on PR #1 branch `feat/sdk-inicial`. Its public package is `@centralmacatuba/api`. The SDK exposes typed resource namespaces through `createResources()` and derives request/response types from generated OpenAPI declarations.
2. **OpenAPI:** the public OpenAPI 3.1.2 document maintained by `centralmacatuba/api`. It is authoritative for HTTP paths, methods, parameters, schemas, security and responses.
3. **Documentation:** official API/SDK documentation, used for explanatory hover content and links.

The SDK package currently declares Node.js >=18, ESM/CJS exports and a generated `dist/index.d.ts`. The LSP is a separate executable and may use a newer Node.js baseline; its package must state that requirement explicitly.

## 3. Repository boundaries

- `api`: API implementation and public OpenAPI contract.
- `api-sdk`: official JavaScript/TypeScript client.
- `api-lsp`: editor intelligence and static diagnostics.
- Future MCP server: agent-callable tools, kept separate from LSP.

The LSP may inspect installed SDK declarations and a configured/local OpenAPI document. It must not import private SDK internals as a runtime contract or call production API endpoints to provide static language intelligence.

## 4. Initial technology choices

- TypeScript, ESM and Node.js 22 or newer.
- pnpm 12.12.1.
- LSP implementation: `vscode-languageserver`.
- Text document model: `vscode-languageserver-textdocument`.
- SDK/type analysis: TypeScript Compiler API.
- OpenAPI parsing/validation: Redocly OpenAPI tooling, with a narrow provider abstraction so parser changes do not affect LSP features.
- Tests: Vitest, including protocol-level tests.
- Build: tsup.
- CI: GitHub Actions with actions pinned to full commit SHAs, least-privilege permissions and no unnecessary publishing credentials.
- Distribution target: npm package `@centralmacatuba/api-lsp`, primary executable `centralmacatuba-api-lsp`, compatibility alias `cm-api-lsp`.

Exact dependency versions must be selected and locked during implementation; do not invent an SDK version dependency until the SDK PR is merged and a package release is available.

## 5. MVP scope

1. Start an LSP process over stdio.
2. Advertise and implement initialization, shutdown and exit lifecycle.
3. Read workspace configuration, including an optional OpenAPI file path.
4. Load and validate the configured public OpenAPI document without network access by default.
5. Provide completion and hover for API paths in HTTP request documents (`.http` / `.rest`) based on loaded OpenAPI metadata.
6. Provide diagnostics for unknown HTTP methods/paths and malformed request targets where reliable.
7. Publish clear diagnostics when the OpenAPI file is missing or invalid, without crashing the language server.
8. Add unit tests for metadata loading, completion, hover, diagnostics and server lifecycle.
9. Document installation, configuration, supported capabilities, security boundaries and limitations.

## 6. Follow-up scope

- TypeScript/JavaScript SDK-aware completion and hover, derived from the installed `@centralmacatuba/api` declaration surface and TypeScript type checker.
- SDK/OpenAPI compatibility diagnostics (for example, methods present in one source but absent from the other).
- Go-to-definition and references where stable source locations exist.
- Code actions and quick fixes only when they can be generated safely.
- JSON/YAML OpenAPI editing support.
- APM LSP registration and an Agent Marketplace package after the executable and installation story are stable.

## 7. Compatibility and safety requirements

- LSP is static tooling: no API key, CM ID token, SOS permission, or production request is needed.
- Never suggest or expose secrets in completions, hover text, logs or diagnostics.
- Never infer private endpoints from server internals; consume only the public OpenAPI contract and public SDK declarations.
- Avoid duplicate diagnostics and handle document changes/cancellation.
- Respect workspace boundaries and validate configured file paths.
- Keep TypeScript language intelligence delegated to the editor's normal TypeScript tooling.
- Keep the server usable independently of APM; APM is an optional distribution/configuration integration.

## 8. Delivery sequence

1. Commit this plan to the repository's default branch (`principal`).
2. Create an implementation branch from that planning commit.
3. Build the LSP foundation and first tested OpenAPI-backed HTTP features on the implementation branch.
4. Add CI and documentation, then validate package build and tests.
5. Review SDK PR #1 and the public OpenAPI contract again before implementing SDK declaration introspection.
6. Do not open a pull request or merge without explicit authorization.

## 9. Acceptance criteria for the first implementation milestone

- A clean pnpm install and build succeed.
- Unit tests cover the initial OpenAPI metadata and HTTP document features.
- The executable starts over stdio and exits cleanly.
- Missing/invalid OpenAPI input produces actionable diagnostics rather than a crash.
- No production API requests or credentials are required.
- No pull request is created as part of this milestone.
