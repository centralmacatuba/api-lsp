import { fileURLToPath } from "node:url";
import {
  createConnection,
  ProposedFeatures,
  TextDocuments,
  CompletionItemKind,
  DiagnosticSeverity,
  MarkupKind,
  type Diagnostic
} from "vscode-languageserver/node";
import { TextDocument } from "vscode-languageserver-textdocument";
import {
  loadOpenApiIndex,
  resolveWorkspaceFile,
  type OpenApiIndex
} from "./openapi/index.js";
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
let loadError: string | undefined;

interface ServerSettings {
  openapiPath?: string;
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
  loadError = undefined;
  if (!openapiPath) {
    for (const document of documents.all()) {
      if (isHttpDocument(document.uri, document.languageId)) validateDocument(document);
    }
    return;
  }
  if (!workspaceRoot) {
    loadError = "A file-based workspace root is required when openapiPath is configured.";
  } else {
    try {
      const resolved = resolveWorkspaceFile(workspaceRoot, openapiPath);
      apiIndex = await loadOpenApiIndex(resolved);
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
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
      message: `Central Macatuba OpenAPI contract unavailable: ${loadError}`,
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
          message: `Path '${pathOnly}' is not present in the configured public OpenAPI document.`,
          source: "centralmacatuba-api-lsp"
        });
      } else if (!operations.some((operation) => operation.method === request.method)) {
        diagnostics.push({
          severity: DiagnosticSeverity.Warning,
          range: {
            start: { line: request.line, character: 0 },
            end: { line: request.line, character: request.targetEnd }
          },
          message: `HTTP method '${request.method.toUpperCase()}' is not defined for '${pathOnly}'.`,
          source: "centralmacatuba-api-lsp"
        });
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
      completionProvider: { triggerCharacters: ["/", "?", "&"] },
      hoverProvider: true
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
  if (!document || !apiIndex || !isHttpDocument(document.uri, document.languageId)) return [];
  const request = getRequestAtPosition(document.getText(), params.position);
  if (!request || params.position.character < request.targetStart) return [];
  const prefix = request.target.slice(0, Math.max(0, params.position.character - request.targetStart));
  if (prefix.includes("?")) {
    return completeQueryParameters(apiIndex, request.method, prefix).map((parameter) => ({
      label: parameter.name,
      insertText: `${parameter.name}=`,
      kind: CompletionItemKind.Property,
      detail: `${parameter.required ? "required" : "optional"} query parameter${parameter.type ? ` · ${parameter.type}` : ""}`,
      documentation: parameter.description ?? (parameter.enumValues ? `Allowed values: ${parameter.enumValues.join(", ")}` : undefined),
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
  if (!document || !apiIndex || !isHttpDocument(document.uri, document.languageId)) return null;
  const request = getRequestAtPosition(document.getText(), params.position);
  if (!request) return null;
  const operation = findOperation(apiIndex, request.method, request.target);
  if (operation) {
    const content = [
      `**${operation.method.toUpperCase()} ${operation.path}**`,
      operation.summary,
      operation.description,
      operation.operationId ? `Operation ID: \`${operation.operationId}\`` : undefined
    ].filter(Boolean).join("\n\n");
    return { contents: { kind: MarkupKind.Markdown, value: content } };
  }
  if (getOperationsForPath(apiIndex, request.target).length > 0) {
    return { contents: { kind: MarkupKind.Markdown, value: "This path exists in the public OpenAPI contract, but this HTTP method is not defined for it." } };
  }
  return null;
});

documents.listen(connection);
connection.listen();
