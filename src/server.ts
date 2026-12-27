import { fileURLToPath } from "node:url";
import { watch, existsSync, type FSWatcher } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path, { basename, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createConnection,
  TextDocuments,
  CompletionItemKind,
  DiagnosticSeverity,
  DiagnosticTag,
  SymbolKind,
  MarkupKind,
  CodeActionKind,
  type Diagnostic,
  ProposedFeatures,
} from "vscode-languageserver/node";
import { TextDocument } from "vscode-languageserver-textdocument";
import packageJson from "../package.json" with { type: "json" };
import {
  loadOpenApiIndex,
  resolveWorkspaceFile,
  type ApiOperation,
  type ApiSchemaSummary,
  type OpenApiIndex
} from "./openapi/index.js";
import { findSdkReferenceOffsets, getSdkCompletions, getSdkHover, getSdkReferenceExpression, loadSdkTypeIndex, resolveInstalledSdkOpenApiPath, type SdkTypeIndex } from "./sdk/intelligence.js";
import {
  completePaths,
  completeQueryParameters,
  completeQueryParameterValues,
  findInvalidQueryParameterValues,
  completeHeaderParameters,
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
let contractWatcher: FSWatcher | undefined;
let reloadTimer: NodeJS.Timeout | undefined;
let loadGeneration = 0;
let shuttingDown = false;
let debugEnabled = false;

function debugLog(message: string): void {
  if (debugEnabled && !shuttingDown) connection.console.info(`[centralmacatuba-api-lsp:debug] ${message}`);
}

function watchContractFile(filePath: string | undefined): void {
  const previous = contractWatcher;
  contractWatcher = undefined;
  previous?.close();
  if (!filePath || shuttingDown) return;
  let watchedDirectory = dirname(filePath);
  while (!existsSync(watchedDirectory)) {
    const parent = dirname(watchedDirectory);
    if (parent === watchedDirectory) return;
    watchedDirectory = parent;
  }
  try {
    const watcher = watch(watchedDirectory, { persistent: false }, (_event, filename) => {
      if (shuttingDown) return;
      // The nearest existing ancestor is watched when the configured directory
      // does not exist yet, so creating missing directories also triggers reload.
      if (watchedDirectory === dirname(filePath) && filename !== null &&
          filename.toString() !== basename(filePath)) return;
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => { reloadTimer = undefined; debugLog("Contract file changed; reloading."); void loadConfiguredContract(); }, 180);
    });
    contractWatcher = watcher;
    watcher.on("error", (error) => {
      if (!shuttingDown) connection.console.warn(`Unable to watch OpenAPI contract: ${error.message}`);
      if (contractWatcher === watcher) {
        contractWatcher = undefined;
        watcher.close();
      }
    });
  } catch (error) {
    connection.console.warn(`Unable to watch OpenAPI contract: ${error instanceof Error ? error.message : String(error)}`);
  }
}
function formatSchema(schema: ApiSchemaSummary | undefined): string {
  if (!schema) return "";
  const renderProperties = (properties: ApiSchemaSummary["properties"], depth = 0): string[] =>
    properties.flatMap((property) => {
      const label = `${"  ".repeat(depth)}${property.name}${property.required ? " (obrigatório)" : ""}${property.type ? `: ${property.type}` : ""}`;
      return [label, ...(property.properties ? renderProperties(property.properties, depth + 1) : [])];
    });
  const fields = renderProperties(schema.properties);
  return [
    schema.type ? `Tipo: ${schema.type}` : undefined,
    schema.description,
    fields.length ? `Campos: ${fields.join(", ")}` : undefined,
    schema.enumValues?.length ? `Valores: ${schema.enumValues.map(String).join(", ")}` : undefined,
    schema.variants?.length
      ? `Variantes: ${schema.variants.map((variant) =>
          variant.properties.length
            ? `{${variant.properties.map((property) => property.name).join(", ")}}`
            : variant.type ?? "valor"
        ).join(" | ")}`
      : undefined,
    schema.example !== undefined ? `Exemplo: ${JSON.stringify(schema.example)}` : undefined
  ].filter(Boolean).join("\n\n");
}

interface ServerSettings {
  openapiPath?: string;
  debug?: boolean;
}

function isTypeScriptDocument(uri: string, languageId: string): boolean {
  if (["typescript", "typescriptreact", "javascript", "javascriptreact"].includes(languageId)) return true;
  try {
    return /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/i.test(new URL(uri).pathname);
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
  const generation = ++loadGeneration;
  let nextApiIndex: OpenApiIndex | undefined;
  let nextSdkIndex: SdkTypeIndex | undefined;
  let nextLoadError: string | undefined;
  let nextContractPath: string | undefined;
  if (shuttingDown) return;

  if (!workspaceRoot) {
    nextLoadError = "No file-based workspace is available. Open a local workspace or configure centralMacatuba.apiLsp.openapiPath.";
  } else {
    try {
      nextSdkIndex = await loadSdkTypeIndex(workspaceRoot);
      if (nextSdkIndex && !shuttingDown && generation === loadGeneration) { connection.console.info("Loaded public @centralmacatuba/api TypeScript declarations for SDK completions."); debugLog("SDK declaration index ready."); }
    } catch (error) {
      if (!shuttingDown && generation === loadGeneration) connection.console.warn(`Unable to inspect public SDK declarations: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (shuttingDown || generation !== loadGeneration) return;
    try {
      const contractPath = openapiPath
        ? await resolveWorkspaceFile(workspaceRoot, openapiPath)
        : await resolveInstalledSdkOpenApiPath(workspaceRoot);
      if (!contractPath) throw new Error("The public @centralmacatuba/api SDK with openapi/openapi.json was not found. Install/update the SDK or set centralMacatuba.apiLsp.openapiPath to a local contract.");
      nextContractPath = contractPath;
      nextApiIndex = await loadOpenApiIndex(contractPath);
      if (!shuttingDown && generation === loadGeneration) { connection.console.info(`Loaded Central Macatuba OpenAPI ${nextApiIndex.version} from ${openapiPath ? "configured workspace file" : "public @centralmacatuba/api SDK"}.`); debugLog(`Contract loaded: ${nextApiIndex.operations.length} operation(s), source=${openapiPath ? "configured workspace file" : "installed SDK"}.`); }
    } catch (error) {
      nextLoadError = error instanceof Error ? error.message : String(error);
      if (!shuttingDown && generation === loadGeneration) connection.console.warn(`Unable to load the Central Macatuba OpenAPI contract: ${nextLoadError}`);
    }
  }
  if (shuttingDown || generation !== loadGeneration) return;
  apiIndex = nextApiIndex;
  sdkIndex = nextSdkIndex;
  loadError = nextLoadError;
  // When the default SDK contract is missing, watch its expected location so
  // installing the SDK triggers a reload without restarting the server. The
  // watcher attaches to the nearest existing ancestor and moves deeper as
  // directories are created.
  watchContractFile(nextContractPath ?? (!openapiPath && workspaceRoot
    ? path.join(workspaceRoot, "node_modules", "@centralmacatuba", "api", "openapi", "openapi.json")
    : undefined));
  if (shuttingDown) return;
  for (const document of documents.all()) if (isHttpDocument(document.uri, document.languageId)) validateDocument(document);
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
      if (request.unresolvedVariables.length > 0) continue;
      const target = request.resolvedTarget;
      // Validate against the resolved URL, but display only the original template.
      // A base-URL variable may not itself begin with '/', so use a neutral label.
      const resolvedPath = requestPath(target);
      if (!resolvedPath.startsWith("/")) continue;
      const pathOnly = request.target.includes("{{")
        ? (request.target.startsWith("/") ? requestPath(request.target) : "(URL com variáveis)")
        : requestPath(request.target);
      const operations = getOperationsForPath(apiIndex, target);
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

        const queryText = target.includes("?") ? target.split("?", 2)[1]?.split("#", 1)[0] ?? "" : "";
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
            source: "centralmacatuba-api-lsp",
            code: "missing-required-query-parameter",
            data: { parameterName: parameter.name }
          });
        }

        if (!request.target.includes("{{")) {
          for (const invalid of findInvalidQueryParameterValues(operation, target)) {
            diagnostics.push({
              severity: DiagnosticSeverity.Warning,
              range: {
                start: { line: request.line, character: request.targetStart + invalid.valueStart },
                end: { line: request.line, character: request.targetStart + invalid.valueEnd }
              },
              message: `O valor '${invalid.value}' não é válido para o parâmetro de query '${invalid.parameter.name}'. Valores permitidos: ${invalid.parameter.enumValues?.join(", ")}.`,
              source: "centralmacatuba-api-lsp",
              code: "invalid-query-parameter-value",
              data: { parameterName: invalid.parameter.name }
            });
          }
        }

        const suppliedHeaders = new Set(request.headers.map((header) => header.name.toLowerCase()));
        for (const parameter of operation.parameters) {
          if (parameter.location !== "header" || !parameter.required || suppliedHeaders.has(parameter.name.toLowerCase())) continue;
          diagnostics.push({
            severity: DiagnosticSeverity.Warning,
            range: { start: { line: request.line, character: request.targetStart }, end: { line: request.line, character: request.targetEnd } },
            message: `O header obrigatório '${parameter.name}' está ausente para '${request.method.toUpperCase()} ${operation.path}'.`,
            source: "centralmacatuba-api-lsp",
            code: "missing-required-header-parameter",
            data: { parameterName: parameter.name }
          });
        }
        if (operation.requestBody?.required && !request.hasBody) {
          diagnostics.push({
            severity: DiagnosticSeverity.Warning,
            range: { start: { line: request.line, character: request.targetStart }, end: { line: request.line, character: request.targetEnd } },
            message: `O corpo da requisição é obrigatório para '${request.method.toUpperCase()} ${operation.path}'.`,
            source: "centralmacatuba-api-lsp",
            code: "missing-required-request-body"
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
  debugEnabled = options?.debug === true;
  return {
    capabilities: {
      textDocumentSync: 2,
      completionProvider: { triggerCharacters: ["/", "?", "&", "=", "."] },
      hoverProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      codeActionProvider: { codeActionKinds: [CodeActionKind.QuickFix] },
      documentSymbolProvider: true
    },
    serverInfo: { name: "Central Macatuba API Language Server", version: packageJson.version }
  };
});

connection.onInitialized(async () => {
  await loadConfiguredContract();
});

connection.onDidChangeConfiguration(async (change) => {
  const settings = change.settings as { centralMacatuba?: { apiLsp?: ServerSettings } };
  const apiSettings = settings.centralMacatuba?.apiLsp;
  openapiPath = apiSettings?.openapiPath;
  debugEnabled = apiSettings?.debug === true;
  await loadConfiguredContract();
});

documents.onDidOpen(({ document }) => validateDocument(document));
documents.onDidChangeContent(({ document }) => { validateDocument(document); });
documents.onDidClose(({ document }) => connection.sendDiagnostics({ uri: document.uri, diagnostics: [] }));
connection.onShutdown(() => {
  shuttingDown = true;
  loadGeneration += 1;
  if (reloadTimer) clearTimeout(reloadTimer);
  contractWatcher?.close();
  contractWatcher = undefined;
});

connection.onCompletion((params) => {
  const document = documents.get(params.textDocument.uri);
  if (!document) return [];
  if (sdkIndex && isTypeScriptDocument(document.uri, document.languageId)) {
    return getSdkCompletions(sdkIndex, document.getText(), document.offsetAt(params.position), document.uri).map((member) => ({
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
  if (!request) {
    const line = document.getText().split(/\r?\n/)[params.position.line] ?? "";
    const partialMethod = /^\s*([A-Za-z]*)\s+\S*/.exec(line);
    if (partialMethod && params.position.character <= partialMethod[0].length - (line.trimStart().split(/\s+/, 1)[0]?.length ?? 0)) {
      return ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE", "CONNECT"]
        .filter((method) => method.startsWith((partialMethod[1] ?? "").toUpperCase()))
        .map((method) => ({ label: method, kind: CompletionItemKind.Keyword, insertText: method }));
    }
    return [];
  }
  if (params.position.line === request.line && params.position.character < request.targetStart) {
    const line = document.getText().split(/\r?\n/)[request.line] ?? "";
    const methodPrefix = line.trim().split(/\s+/, 1)[0] ?? "";
    return ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE", "CONNECT"]
      .filter((method) => method.startsWith(methodPrefix.toUpperCase()))
      .map((method) => ({ label: method, kind: CompletionItemKind.Keyword, insertText: method }));
  }
  const header = request.headers.find((item) => item.line === params.position.line);
  if (!header && params.position.character < request.targetStart) return [];
  const lineText = document.getText().split(/\r?\n/)[params.position.line] ?? "";
  if (header) {
    const operation = findOperation(apiIndex, request.method, request.resolvedTarget);
    if (!operation) return [];
    if (params.position.character > header.start + header.name.length) return [];
    const headerPrefix = lineText.slice(header.start, params.position.character);
    return completeHeaderParameters(operation, headerPrefix, request.headers.map((item) => item.name)).map((parameter) => ({
      label: parameter.name,
      insertText: `${parameter.name}: `,
      kind: CompletionItemKind.Property,
      detail: `${parameter.required ? "obrigatório" : "opcional"} · header`,
      documentation: parameter.description
    }));
  }
  if (request.unresolvedVariables.length > 0) return [];
  const originalOffset = Math.max(0, params.position.character - request.targetStart);
  const variables = new Map<string, string>();
  for (const line of document.getText().split(/\r?\n/)) {
    const match = /^\s*@([A-Za-z_][\w.-]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) variables.set(match[1], match[2]);
  }
  // Expand variables while remembering how expanded offsets map back to the
  // original target, so completion edit ranges never overwrite a {{variable}}
  // that only supplied the origin (for example {{baseUrl}}/api/...).
  const originalPrefix = request.target.slice(0, originalOffset);
  const segments: Array<{ expandedStart: number; expandedLength: number; originalStart: number; originalLength: number }> = [];
  let prefix = "";
  let cursor = 0;
  for (const match of originalPrefix.matchAll(/\{\{([A-Za-z_][\w.-]*)\}\}/g)) {
    const value = match[1] !== undefined ? variables.get(match[1]) : undefined;
    if (value === undefined || match.index === undefined) continue;
    if (match.index > cursor) {
      segments.push({ expandedStart: prefix.length, expandedLength: match.index - cursor, originalStart: cursor, originalLength: match.index - cursor });
      prefix += originalPrefix.slice(cursor, match.index);
    }
    segments.push({ expandedStart: prefix.length, expandedLength: value.length, originalStart: match.index, originalLength: match[0].length });
    prefix += value;
    cursor = match.index + match[0].length;
  }
  if (cursor < originalPrefix.length) {
    segments.push({ expandedStart: prefix.length, expandedLength: originalPrefix.length - cursor, originalStart: cursor, originalLength: originalPrefix.length - cursor });
    prefix += originalPrefix.slice(cursor);
  }
  const expandedOffsetToOriginal = (expandedOffset: number): number => {
    for (const segment of segments) {
      if (expandedOffset <= segment.expandedStart + segment.expandedLength) {
        if (segment.expandedLength === segment.originalLength) {
          return segment.originalStart + Math.max(0, expandedOffset - segment.expandedStart);
        }
        // Inside a variable expansion: only its boundaries map cleanly.
        return expandedOffset <= segment.expandedStart
          ? segment.originalStart
          : segment.originalStart + segment.originalLength;
      }
    }
    return originalPrefix.length;
  };
  if (prefix.includes("?")) {
    const valueCompletion = completeQueryParameterValues(apiIndex, request.method, prefix);
    if (valueCompletion) {
      const valueStart = request.targetStart + expandedOffsetToOriginal(valueCompletion.valueStart);
      return valueCompletion.values.map((value) => ({
        label: value,
        kind: CompletionItemKind.EnumMember,
        detail: `valor de ${valueCompletion.parameter.name}`,
        documentation: valueCompletion.parameter.description,
        textEdit: {
          range: { start: { line: params.position.line, character: valueStart }, end: params.position },
          newText: value
        }
      }));
    }
    return completeQueryParameters(apiIndex, request.method, prefix).map((parameter) => ({
      label: parameter.name,
      insertText: `${parameter.name}=`,
      kind: CompletionItemKind.Property,
      detail: `${parameter.required ? "obrigatório" : "opcional"} · parâmetro de query${parameter.type ? ` · ${parameter.type}` : ""}`,
      documentation: parameter.description ?? (parameter.enumValues ? `Valores permitidos: ${parameter.enumValues.join(", ")}` : undefined),
      sortText: parameter.required ? `0:${parameter.name}` : `1:${parameter.name}`
    }));
  }
  const absolute = /^https?:\/\//i.test(prefix);
  let replacementStart = request.targetStart;
  let routePrefix = prefix;
  if (absolute) {
    try {
      const pathname = new URL(prefix).pathname;
      const pathnameOffset = prefix.indexOf(pathname);
      replacementStart += expandedOffsetToOriginal(Math.max(0, pathnameOffset));
      routePrefix = pathname;
    } catch { return []; }
  }
  return completePaths(apiIndex, routePrefix, request.method).map((operation) => ({
    label: operation.path,
    kind: CompletionItemKind.Reference,
    detail: operation.method.toUpperCase(),
    documentation: operation.summary ?? operation.description,
    textEdit: {
      range: { start: { line: params.position.line, character: replacementStart }, end: params.position },
      newText: operation.path
    },
    sortText: `${operation.path}:${operation.method}`
  }));
});

connection.onHover((params) => {
  const document = documents.get(params.textDocument.uri);
  if (!document) return null;
  if (sdkIndex && isTypeScriptDocument(document.uri, document.languageId)) {
    const member = getSdkHover(sdkIndex, document.getText(), document.offsetAt(params.position), document.uri);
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
  const operation = findOperation(apiIndex, request.method, request.resolvedTarget);
  if (operation) {
    const content = [
      `**${operation.method.toUpperCase()} ${operation.path}**`,
      operation.summary,
      operation.description,
      operation.operationId ? `ID da operação: \`${operation.operationId}\`` : undefined,
      operation.tags.length ? `Tags: ${operation.tags.join(", ")}` : undefined,
      operation.deprecated ? "**Operação depreciada**" : undefined,
      operation.responseStatuses.length ? `Respostas documentadas: ${operation.responseStatuses.join(", ")}` : undefined,
      operation.requestBody ? `**Corpo da requisição** (${operation.requestBody.required ? "obrigatório" : "opcional"})${operation.requestBody.description ? `\n\n${operation.requestBody.description}` : ""}${operation.requestBody.content.map((item) => `\n\n${item.mediaType}\n\n${formatSchema(item.schema)}${item.example !== undefined ? `\n\nExemplo: ${JSON.stringify(item.example)}` : ""}`).join("")}` : undefined,
      operation.responses.map((response) => `**Resposta ${response.status}**${response.description ? `: ${response.description}` : ""}${response.content.map((item) => `\n\n${item.mediaType}\n\n${formatSchema(item.schema)}${item.example !== undefined ? `\n\nExemplo: ${JSON.stringify(item.example)}` : ""}`).join("")}`).join("\n\n")
    ].filter(Boolean).join("\n\n");
    return { contents: { kind: MarkupKind.Markdown, value: content } };
  }
  if (getOperationsForPath(apiIndex, request.target).length > 0) {
    return { contents: { kind: MarkupKind.Markdown, value: "Este caminho existe no contrato OpenAPI público, mas o método HTTP informado não está definido para ele." } };
  }
  return null;
});


connection.onDefinition((params) => {
  const document = documents.get(params.textDocument.uri);
  if (!document || !sdkIndex || !isTypeScriptDocument(document.uri, document.languageId)) return null;
  const member = getSdkHover(sdkIndex, document.getText(), document.offsetAt(params.position));
  if (!member?.definition) return null;
  return {
    uri: member.definition.uri,
    range: member.definition.range
  };
});

connection.onReferences(async (params) => {
  const document = documents.get(params.textDocument.uri);
  if (!document || !sdkIndex || !isTypeScriptDocument(document.uri, document.languageId) || !workspaceRoot) return [];
  const expression = getSdkReferenceExpression(sdkIndex, document.getText(), document.offsetAt(params.position), document.uri);
  if (!expression) return [];
  const results: Array<{ uri: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } }> = [];
  const openDocuments = new Map(documents.all().map((item) => [item.uri, item]));
  const ignored = new Set([".git", "node_modules", "dist", "build", "coverage", ".next", ".turbo"]);
  const root = path.resolve(workspaceRoot);
  const scan = async (directory: string): Promise<void> => {
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const absolute = path.resolve(directory, entry.name);
      if (absolute !== root && !absolute.startsWith(root + path.sep)) continue;
      if (entry.isDirectory()) {
        if (!ignored.has(entry.name) && !entry.name.startsWith(".")) await scan(absolute);
        continue;
      }
      if (!entry.isFile() || !/\.(?:ts|tsx|js|jsx|mts|cts|mjs|cjs)$/i.test(entry.name)) continue;
      const uri = pathToFileURL(absolute).toString();
      const openDocument = openDocuments.get(uri);
      let sourceText: string;
      try { sourceText = openDocument ? openDocument.getText() : await readFile(absolute, "utf8"); } catch { continue; }
      if (sourceText.length > 2 * 1024 * 1024) continue;
      for (const offset of findSdkReferenceOffsets(sourceText, expression, sdkIndex, absolute)) {
        const before = sourceText.slice(0, offset).split(/\r?\n/);
        const after = sourceText.slice(0, offset + expression.length).split(/\r?\n/);
        results.push({
          uri,
          range: {
            start: { line: before.length - 1, character: (before[before.length - 1] ?? "").length },
            end: { line: after.length - 1, character: (after[after.length - 1] ?? "").length }
          }
        });
      }
    }
  };
  await scan(root);
  return results;
});

connection.onCodeAction((params) => {
  const document = documents.get(params.textDocument.uri);
  if (!document || !isHttpDocument(document.uri, document.languageId)) return [];
  const actions = [];
  for (const diagnostic of params.context.diagnostics) {
    if ((diagnostic.code !== "missing-required-query-parameter" &&
         diagnostic.code !== "missing-required-header-parameter") ||
        typeof diagnostic.data !== "object" || diagnostic.data === null ||
        !("parameterName" in diagnostic.data) || typeof diagnostic.data.parameterName !== "string") continue;
    const request = parseRequestLines(document.getText()).find((item) => item.line === diagnostic.range.start.line);
    if (!request) continue;
    const parameterName = diagnostic.data.parameterName;
    if (diagnostic.code === "missing-required-header-parameter") {
      const lineLength = document.getText().split(/\r?\n/)[request.line]?.length ?? request.targetEnd;
      const newline = document.getText().includes("\r\n") ? "\r\n" : "\n";
      actions.push({
        title: `Adicionar header obrigatório '${parameterName}'`,
        kind: CodeActionKind.QuickFix,
        diagnostics: [diagnostic],
        isPreferred: true,
        edit: { changes: { [document.uri]: [{
          range: { start: { line: request.line, character: lineLength }, end: { line: request.line, character: lineLength } },
          newText: `${newline}${parameterName}: `
        }] } }
      });
      continue;
    }
    const fragmentIndex = request.target.indexOf("#");
    const targetInsertion = fragmentIndex >= 0 ? fragmentIndex : request.target.length;
    const insertionCharacter = request.targetStart + targetInsertion;
    const separator = request.target.includes("?") ? (request.target.endsWith("?") ? "" : "&") : "?";
    actions.push({
      title: `Adicionar parâmetro obrigatório '${parameterName}'`,
      kind: CodeActionKind.QuickFix,
      diagnostics: [diagnostic],
      isPreferred: true,
      edit: {
        changes: {
          [document.uri]: [{
            range: {
              start: { line: request.line, character: insertionCharacter },
              end: { line: request.line, character: insertionCharacter }
            },
            newText: `${separator}${encodeURIComponent(parameterName)}=`
          }]
        }
      }
    });
  }
  return actions;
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
