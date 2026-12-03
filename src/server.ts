import { fileURLToPath } from "node:url";
import {
  createConnection,
  TextDocuments,
  CompletionItemKind,
  DiagnosticSeverity,
  DiagnosticTag,
  SymbolKind,
  MarkupKind,
  type Diagnostic,
  ProposedFeatures,
} from "vscode-languageserver/node";
import { TextDocument } from "vscode-languageserver-textdocument";
import {
  loadOpenApiIndex,
  resolveInstalledSdkOpenApiPath,
  resolveWorkspaceFile,
  type OpenApiIndex
} from "./openapi/index.js";
import { getSdkCompletions, getSdkHover, loadSdkTypeIndex, type SdkTypeIndex } from "./sdk/intelligence.js";
import {
  completePaths,
  completeQueryParameters,
  findOperation,
  getOperationsForPath,
  getRequestAtPosition,
  parseRequestLines,
  requestPath
} from "./http/requests.js";

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

let workspaceRoot: string | undefined;
let openapiPath: string | undefined;
let apiIndex: OpenApiIndex | undefined;
let sdkIndex: SdkTypeIndex | undefined;
let loadError: string | undefined;

interface ServerSettings {
  openapiPath?: string;
}

function isTypeScriptDocument(uri: string, languageId: string): boolean {
  if (["typescript", "typescriptreact", "javascript", "javascriptreact"].includes(languageId)) return true;
  try {
    return /\\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/i.test(new URL(uri).pathname);
  } catch {
    return false;
  }
}

function isHttpDocument(uri: string, languageId: string): boolean {
  if (languageId === "http" || languageId === "rest") return true;
  try {
    return /\.(http|rest)$/i.test(new URL(uri).pathname);
  } catch {
    return false;
  }
}

async function loadConfiguredContract(): Promise<void> {
  apiIndex = undefined;
  sdkIndex = undefined;
  loadError = undefined;

  if (!workspaceRoot) {
    loadError = "No file-based workspace is available. Open a local workspace or configure centralMacatuba.apiLsp.openapiPath.";
  } else {
    try {
      sdkIndex = await loadSdkTypeIndex(workspaceRoot);
      if (sdkIndex) {
        connection.console.info("Loaded public @centralmacatuba/api TypeScript declarations for SDK completions.");
      }
    } catch (error) {
      connection.console.warn(`Unable to inspect public SDK declarations: ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      // An explicit path always wins. If it is invalid, report that error instead
      // of silently switching to a different API contract.
      const contractPath = openapiPath
        ? await resolveWorkspaceFile(workspaceRoot, openapiPath)
        : await resolveInstalledSdkOpenApiPath(workspaceRoot);

      if (!contractPath) {
        throw new Error(
          "Could not find openapi/openapi.json in the installed @centralmacatuba/api package. Install or update the SDK to a version that ships this file, or set centralMacatuba.apiLsp.openapiPath to a local OpenAPI JSON/YAML file."
        );
      }

      apiIndex = await loadOpenApiIndex(contractPath);
      connection.console.info(
        `Loaded Central Macatuba OpenAPI ${apiIndex.version} from ${openapiPath ? "configured workspace file" : "installed SDK"}.`
      );
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
      connection.console.warn(`Unable to load the Central Macatuba OpenAPI contract: ${loadError}`);
    }
  }

  for (const document of documents.all()) {
    if (isHttpDocument(document.uri, document.languageId)) validateDocument(document);
  }
}

function validateDocument(document: TextDocument): void {
  if (!isHttpDocument(document.uri, document.languageId)) return;
  const diagnostics: Diagnostic[] = [];
  if (loadError) {
    diagnostics.push({
      severity: DiagnosticSeverity.Warning,
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      message: `Contrato OpenAPI da Central Macatuba indisponível: ${loadError}`,
      source: "centralmacatuba-api-lsp"
    });
  } else if (apiIndex) {
    for (const request of parseRequestLines(document.getText())) {
      const pathOnly = requestPath(request.target);
      if (!pathOnly.startsWith("/")) continue;
      const operations = getOperationsForPath(apiIndex, request.target);
      if (operations.length === 0) {
        diagnostics.push({
          severity: DiagnosticSeverity.Warning,
          range: {
            start: { line: request.line, character: request.targetStart },
            end: { line: request.line, character: request.targetEnd }
          },
          message: `O caminho '${pathOnly}' não existe no documento OpenAPI público carregado.`,
          source: "centralmacatuba-api-lsp"
        });
      } else {
        const operation = operations.find((candidate) => candidate.method === request.method);
        if (!operation) {
          diagnostics.push({
            severity: DiagnosticSeverity.Warning,
            range: {
              start: { line: request.line, character: 0 },
              end: { line: request.line, character: request.targetEnd }
            },
            message: `O método HTTP '${request.method.toUpperCase()}' não está definido para '${pathOnly}'.`,
            source: "centralmacatuba-api-lsp"
          });
          continue;
        }

        const queryText = request.target.includes("?") ? request.target.split("?", 2)[1]?.split("#", 1)[0] ?? "" : "";
        const suppliedParameters = new Set([...new URLSearchParams(queryText).keys()]);
        for (const parameter of operation.parameters) {
          if (parameter.location !== "query" || !parameter.required || suppliedParameters.has(parameter.name)) continue;
          diagnostics.push({
            severity: DiagnosticSeverity.Warning,
            range: {
              start: { line: request.line, character: request.targetStart },
              end: { line: request.line, character: request.targetEnd }
            },
            message: `O parâmetro de query obrigatório '${parameter.name}' está ausente para '${request.method.toUpperCase()} ${operation.path}'.`,
            source: "centralmacatuba-api-lsp"
          });
        }

        if (operation.deprecated) {
          diagnostics.push({
            severity: DiagnosticSeverity.Hint,
            range: {
              start: { line: request.line, character: request.targetStart },
              end: { line: request.line, character: request.targetEnd }
            },
            message: `A operação '${request.method.toUpperCase()} ${operation.path}' está marcada como deprecated no OpenAPI.`,
            source: "centralmacatuba-api-lsp",
            tags: [DiagnosticTag.Deprecated]
          });
        }
      }
    }
  }
  connection.sendDiagnostics({ uri: document.uri, diagnostics });
}

connection.onInitialize((params) => {
  const rootUri = params.rootUri ?? params.workspaceFolders?.[0]?.uri;
  if (rootUri) {
    try {
      const parsedRoot = new URL(rootUri);
      if (parsedRoot.protocol === "file:") workspaceRoot = fileURLToPath(parsedRoot);
    } catch {
      workspaceRoot = undefined;
    }
  }
  const options = params.initializationOptions as ServerSettings | undefined;
  openapiPath = options?.openapiPath;
  return {
    capabilities: {
      textDocumentSync: 2,
      completionProvider: { triggerCharacters: ["/", "?", "&", "."] },
      hoverProvider: true,
      documentSymbolProvider: true
    },
    serverInfo: { name: "Central Macatuba API Language Server", version: "0.1.0" }
  };
});

connection.onInitialized(async () => {
  await loadConfiguredContract();
});

connection.onDidChangeConfiguration(async (change) => {
  const settings = change.settings as { centralMacatuba?: { apiLsp?: ServerSettings } };
  const apiSettings = settings.centralMacatuba?.apiLsp;
  if (apiSettings && Object.prototype.hasOwnProperty.call(apiSettings, "openapiPath")) {
    openapiPath = apiSettings.openapiPath;
  }
  await loadConfiguredContract();
});

documents.onDidOpen(({ document }) => validateDocument(document));
documents.onDidChangeContent(({ document }) => validateDocument(document));
documents.onDidClose(({ document }) => connection.sendDiagnostics({ uri: document.uri, diagnostics: [] }));

connection.onCompletion((params) => {
  const document = documents.get(params.textDocument.uri);
  if (!document) return [];
  if (sdkIndex && isTypeScriptDocument(document.uri, document.languageId)) {
    return getSdkCompletions(sdkIndex, document.getText(), document.offsetAt(params.position)).map((member) => ({
      label: member.name,
      kind: member.kind === "method"
        ? CompletionItemKind.Method
        : member.kind === "namespace" ? CompletionItemKind.Module : CompletionItemKind.Property,
      detail: member.type,
      documentation: member.documentation,
      deprecated: member.deprecated,
      sortText: `${member.deprecated ? "1" : "0"}:${member.name}`
    }));
  }
  if (!apiIndex || !isHttpDocument(document.uri, document.languageId)) return [];
  const request = getRequestAtPosition(document.getText(), params.position);
  if (!request || params.position.character < request.targetStart) return [];
  const prefix = request.target.slice(0, Math.max(0, params.position.character - request.targetStart));
  if (prefix.includes("?")) {
    return completeQueryParameters(apiIndex, request.method, prefix).map((parameter) => ({
      label: parameter.name,
      insertText: `${parameter.name}=`,
      kind: CompletionItemKind.Property,
      detail: `${parameter.required ? "obrigatório" : "opcional"} · parâmetro de query${parameter.type ? ` · ${parameter.type}` : ""}`,
      documentation: parameter.description ?? (parameter.enumValues ? `Valores permitidos: ${parameter.enumValues.join(", ")}` : undefined),
      sortText: parameter.required ? `0:${parameter.name}` : `1:${parameter.name}`
    }));
  }
  return completePaths(apiIndex, prefix).map((operation) => ({
    label: operation.path,
    kind: CompletionItemKind.Reference,
    detail: operation.method.toUpperCase(),
    documentation: operation.summary ?? operation.description,
    sortText: `${operation.path}:${operation.method}`
  }));
});

connection.onHover((params) => {
  const document = documents.get(params.textDocument.uri);
  if (!document) return null;
  if (sdkIndex && isTypeScriptDocument(document.uri, document.languageId)) {
    const member = getSdkHover(sdkIndex, document.getText(), document.offsetAt(params.position));
    if (!member) return null;
    const content = [
      `**${member.name}**`,
      `\`\`\`ts\n${member.type}\n\`\`\``,
      member.documentation,
      member.deprecated ? "**Deprecated**" : undefined
    ].filter(Boolean).join("\n\n");
    return { contents: { kind: MarkupKind.Markdown, value: content } };
  }
  if (!apiIndex || !isHttpDocument(document.uri, document.languageId)) return null;
  const request = getRequestAtPosition(document.getText(), params.position);
  if (!request) return null;
  const operation = findOperation(apiIndex, request.method, request.target);
  if (operation) {
    const content = [
      `**${operation.method.toUpperCase()} ${operation.path}**`,
      operation.summary,
      operation.description,
      operation.operationId ? `ID da operação: \`${operation.operationId}\`` : undefined,
      operation.tags.length ? `Tags: ${operation.tags.join(", ")}` : undefined,
      operation.deprecated ? "**Operação depreciada**" : undefined,
      operation.responseStatuses.length ? `Respostas documentadas: ${operation.responseStatuses.join(", ")}` : undefined
    ].filter(Boolean).join("\n\n");
    return { contents: { kind: MarkupKind.Markdown, value: content } };
  }
  if (getOperationsForPath(apiIndex, request.target).length > 0) {
    return { contents: { kind: MarkupKind.Markdown, value: "Este caminho existe no contrato OpenAPI público, mas o método HTTP informado não está definido para ele." } };
  }
  return null;
});


connection.onDocumentSymbol((params) => {
  const document = documents.get(params.textDocument.uri);
  if (!document || !isHttpDocument(document.uri, document.languageId)) return [];
  const lines = document.getText().split(/\r?\n/);
  return parseRequestLines(document.getText()).map((request) => {
    const lineLength = lines[request.line]?.length ?? request.targetEnd;
    return {
      name: `${request.method.toUpperCase()} ${requestPath(request.target)}`,
      detail: request.target,
      kind: SymbolKind.Function,
      range: {
        start: { line: request.line, character: 0 },
        end: { line: request.line, character: lineLength }
      },
      selectionRange: {
        start: { line: request.line, character: request.targetStart },
        end: { line: request.line, character: request.targetEnd }
      }
    };
  });
});

documents.listen(connection);
connection.listen();
