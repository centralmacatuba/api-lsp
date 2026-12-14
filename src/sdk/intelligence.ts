import { realpathSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import type * as TypeScript from "typescript";

export interface SdkMember {
  name: string;
  kind: "namespace" | "method" | "property";
  type: string;
  documentation?: string;
  deprecated: boolean;
  members: SdkMember[];
  definition?: { uri: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } };
}

export interface SdkTypeIndex {
  className: "CentralMacatubaSDK";
  members: SdkMember[];
  declarationPath: string;
  typescript: typeof import("typescript");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * Locate the installed public SDK by walking node_modules directories upward
 * from the workspace. This reads package metadata only and does not require a
 * CommonJS export, so import-only packages resolve correctly; it never imports
 * or executes SDK code.
 */
async function findInstalledSdkPackageRoot(workspaceRoot: string): Promise<string | undefined> {
  let directory = path.resolve(workspaceRoot);
  while (true) {
    const candidate = path.join(directory, "node_modules", "@centralmacatuba", "api");
    try {
      const manifest = JSON.parse(await readFile(path.join(candidate, "package.json"), "utf8")) as { name?: unknown };
      if (manifest.name === "@centralmacatuba/api") return await realpath(candidate);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    }
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

function findExportedTypes(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.types === "string") return value.types;
  for (const nested of Object.values(value)) {
    const found = findExportedTypes(nested);
    if (found) return found;
  }
  return undefined;
}

function findDeclarationFile(ts: typeof import("typescript"), source: TypeScript.SourceFile, className: string): TypeScript.ClassDeclaration | undefined {
  let result: TypeScript.ClassDeclaration | undefined;
  const visit = (node: TypeScript.Node): void => {
    if (result) return;
    if (ts.isClassDeclaration(node) && node.name?.text === className) {
      result = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
}

function buildMembers(
  ts: typeof import("typescript"),
  checker: TypeScript.TypeChecker,
  symbols: readonly TypeScript.Symbol[],
  depth = 0,
  ancestors = new Set<TypeScript.Type>()
): SdkMember[] {
  if (depth > 4) return [];
  return symbols
    .filter((symbol) => !symbol.getName().startsWith("__"))
    .map((symbol): SdkMember => {
      const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
      if (!declaration) {
        return {
          name: symbol.getName(),
          kind: "property",
          type: "unknown",
          deprecated: false,
          members: []
        };
      }
      const type = checker.getTypeOfSymbolAtLocation(symbol, declaration);
      const signatures = type.getCallSignatures();
      const nextAncestors = new Set(ancestors);
      const recursive = nextAncestors.has(type);
      nextAncestors.add(type);
      const children = signatures.length || recursive || depth >= 4
        ? []
        : buildMembers(ts, checker, checker.getPropertiesOfType(type), depth + 1, nextAncestors);
      const documentation = ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim();
      const deprecated = symbol.getJsDocTags(checker).some((tag) => tag.name === "deprecated");
      const sourceFile = declaration.getSourceFile();
      const start = sourceFile.getLineAndCharacterOfPosition(declaration.getStart(sourceFile));
      const end = sourceFile.getLineAndCharacterOfPosition(declaration.getEnd());
      return {
        name: symbol.getName(),
        kind: signatures.length ? "method" : children.length ? "namespace" : "property",
        type: checker.typeToString(type, declaration, ts.TypeFormatFlags.NoTruncation),
        ...(documentation ? { documentation } : {}),
        deprecated,
        members: children,
        definition: {
          uri: pathToFileURL(sourceFile.fileName).toString(),
          range: {
            start: { line: start.line, character: start.character },
            end: { line: end.line, character: end.character }
          }
        }
      };
    });
}

function getSdkVariableAliases(ts: typeof import("typescript"), source: TypeScript.SourceFile): Set<string> {
  const aliases = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.moduleSpecifier.text !== "@centralmacatuba/api") continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const specifier of bindings.elements) {
      if ((specifier.propertyName?.text ?? specifier.name.text) === "CentralMacatubaSDK") {
        aliases.add(specifier.name.text);
      }
    }
  }
  return aliases;
}

function isSdkInstanceVariable(
  ts: typeof import("typescript"), source: TypeScript.SourceFile, variableName: string,
  aliases: Set<string>, useOffset: number
): boolean {
  const candidates: Array<{ declaration: TypeScript.VariableDeclaration | TypeScript.ParameterDeclaration; scopeSize: number; start: number }> = [];
  const visit = (node: TypeScript.Node): void => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name) && node.name.text === variableName) {
      let scope: TypeScript.Node = node.parent;
      while (scope.parent && !ts.isSourceFile(scope) && !ts.isBlock(scope) && !ts.isFunctionLike(scope) && !ts.isCatchClause(scope)) scope = scope.parent;
      const start = scope.getStart(source), end = scope.getEnd();
      if (useOffset >= start && useOffset <= end) candidates.push({ declaration: node, scopeSize: end - start, start: node.getStart(source) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  candidates.sort((a, b) => a.scopeSize - b.scopeSize || b.start - a.start);
  const declaration = candidates[0]?.declaration;
  if (!declaration) return false;
  const initializer = ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
  if (initializer && ts.isNewExpression(initializer) && ts.isIdentifier(initializer.expression) && aliases.has(initializer.expression.text)) return true;
  const annotation = declaration.type;
  return Boolean(annotation && ts.isTypeReferenceNode(annotation) && ts.isIdentifier(annotation.typeName) && aliases.has(annotation.typeName.text));
}
function resolveMemberPath(members: SdkMember[], segments: string[], allowPartial = false): SdkMember[] | SdkMember | undefined {
  let current: SdkMember | undefined;
  let currentMembers = members;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!;
    if (allowPartial && index === segments.length - 1) {
      return currentMembers.filter((member) => member.name.startsWith(segment));
    }
    current = currentMembers.find((member) => member.name === segment);
    if (!current) return undefined;
    currentMembers = current.members;
  }
  return current ?? currentMembers;
}

function getExpressionContext(index: SdkTypeIndex, text: string, offset: number, fileName?: string): {
  members: SdkMember[];
  member?: SdkMember;
} | undefined {
  const before = text.slice(0, offset);
  const match = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.?$/.exec(before);
  if (!match) return undefined;
  const expression = match[1]!;
  const trailingDot = before.endsWith(".");
  const segments = expression.split(".");
  const root = segments.shift()!;
  const tsx = fileName ? /\.(?:tsx|jsx)$/i.test(fileName) : /<\w[\w.-]*(?:\s|>)/.test(text);
  const source = index.typescript.createSourceFile(
    fileName ?? (tsx ? "workspace-document.tsx" : "workspace-document.ts"),
    text, index.typescript.ScriptTarget.Latest, true,
    tsx ? index.typescript.ScriptKind.TSX : index.typescript.ScriptKind.TS
  );
  const aliases = getSdkVariableAliases(index.typescript, source);
  if (!aliases.size || !isSdkInstanceVariable(index.typescript, source, root, aliases, match.index)) return undefined;

  if (trailingDot) {
    const members = resolveMemberPath(index.members, segments);
    return Array.isArray(members) ? { members } : members ? { members: members.members } : undefined;
  }
  const member = resolveMemberPath(index.members, segments);
  if (member && !Array.isArray(member)) return { members: member.members, member };
  const partial = resolveMemberPath(index.members, segments, true);
  return Array.isArray(partial) ? { members: partial } : undefined;
}

export async function resolveInstalledSdkOpenApiPath(workspaceRoot: string): Promise<string | undefined> {
  const packageRoot = await findInstalledSdkPackageRoot(workspaceRoot);
  if (!packageRoot) return undefined;
  const candidate = path.join(packageRoot, "openapi", "openapi.json");
  let resolved: string;
  try {
    resolved = await realpath(candidate);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  if (!isInside(packageRoot, resolved)) {
    throw new Error("The SDK OpenAPI contract must stay inside the installed public package.");
  }
  const info = await stat(resolved);
  if (!info.isFile()) return undefined;
  return resolved;
}

export async function loadSdkTypeIndex(workspaceRoot: string): Promise<SdkTypeIndex | undefined> {
  const packageRoot = await findInstalledSdkPackageRoot(workspaceRoot);
  if (!packageRoot) return undefined;
  // Never execute a workspace-provided TypeScript package. Use the version
  // bundled with this language server unless an explicit trust model exists.
  const ts = createRequire(import.meta.url)("typescript") as typeof import("typescript");
  const manifest = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8")) as {
    types?: unknown;
    typings?: unknown;
    exports?: unknown;
  };
  const exportRoot = isRecord(manifest.exports) ? manifest.exports["."] : undefined;
  const exportedTypes = findExportedTypes(exportRoot);
  const typeEntry = typeof manifest.types === "string" ? manifest.types
    : typeof manifest.typings === "string" ? manifest.typings : exportedTypes;
  if (!typeEntry) return undefined;

  const declarationPath = await realpath(path.resolve(packageRoot, typeEntry));
  if (!isInside(packageRoot, declarationPath)) {
    throw new Error("The SDK declaration file must stay inside the installed package.");
  }
  if (!declarationPath.endsWith(".d.ts") && !declarationPath.endsWith(".d.cts") && !declarationPath.endsWith(".d.mts")) {
    throw new Error("The SDK types entry must point to a TypeScript declaration file.");
  }

  const compilerOptions: TypeScript.CompilerOptions = {
    target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true, skipLibCheck: true, noEmit: true
  };
  const host = ts.createCompilerHost(compilerOptions);
  const defaultLibRoot = realpathSync(path.dirname(ts.getDefaultLibFilePath(compilerOptions)));
  const allowed = (fileName: string): boolean => {
    try {
      const canonical = realpathSync(fileName);
      return isInside(packageRoot, canonical) || isInside(defaultLibRoot, canonical);
    } catch {
      return false;
    }
  };
  const originalFileExists = host.fileExists.bind(host);
  const originalReadFile = host.readFile.bind(host);
  host.fileExists = (fileName) => allowed(fileName) && originalFileExists(fileName);
  host.readFile = (fileName) => allowed(fileName) ? originalReadFile(fileName) : undefined;
  const originalGetSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreateNewSourceFile) =>
    allowed(fileName) ? originalGetSourceFile(fileName, languageVersion, onError, shouldCreateNewSourceFile) : undefined;
  const program = ts.createProgram([declarationPath], compilerOptions, host);
  const declarationSources = program.getSourceFiles().filter((sourceFile) =>
    isInside(packageRoot, path.resolve(sourceFile.fileName)) &&
    /\.d\.(?:ts|cts|mts)$/i.test(sourceFile.fileName)
  );
  const classDeclaration = declarationSources
    .map((sourceFile) => findDeclarationFile(ts, sourceFile, "CentralMacatubaSDK"))
    .find((declaration) => declaration !== undefined);
  if (!classDeclaration) return undefined;

  const checker = program.getTypeChecker();
  const classSymbol = checker.getSymbolAtLocation(classDeclaration.name!);
  if (!classSymbol) return undefined;
  const classType = checker.getDeclaredTypeOfSymbol(classSymbol);
  return {
    className: "CentralMacatubaSDK",
    members: buildMembers(ts, checker, checker.getPropertiesOfType(classType), 0, new Set()),
    declarationPath,
    typescript: ts
  };
}

export function getSdkCompletions(index: SdkTypeIndex, text: string, offset: number, fileName?: string): SdkMember[] {
  const context = getExpressionContext(index, text, offset, fileName);
  return context?.members ?? [];
}

export function getSdkHover(index: SdkTypeIndex, text: string, offset: number, fileName?: string): SdkMember | undefined {
  const left = text.slice(0, offset);
  const right = text.slice(offset);
  const leftChain = /[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.?$/.exec(left)?.[0] ?? "";
  const rightWord = /^[\w$]*/.exec(right)?.[0] ?? "";
  const expressionEnd = offset + rightWord.length;
  if (!leftChain || !rightWord && left.endsWith(".")) return undefined;
  return getExpressionContext(index, text, expressionEnd, fileName)?.member;
}


function getSdkPropertyChain(
  ts: typeof import("typescript"),
  source: TypeScript.SourceFile,
  offset: number
): TypeScript.PropertyAccessExpression | undefined {
  let result: TypeScript.PropertyAccessExpression | undefined;
  const visit = (node: TypeScript.Node): void => {
    if (offset < node.getStart(source) || offset > node.getEnd()) return;
    // Select the access whose member name contains the cursor, so references
    // for an intermediate namespace (sdk.resources) do not resolve to the
    // outermost chain (sdk.resources.avisos.verificar).
    if (ts.isPropertyAccessExpression(node) &&
        offset >= node.name.getStart(source) && offset <= node.name.getEnd()) {
      result = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
}

function getSdkMemberPath(
  ts: typeof import("typescript"),
  source: TypeScript.SourceFile,
  expression: TypeScript.PropertyAccessExpression
): string | undefined {
  let root: TypeScript.Expression = expression.expression;
  const segments = [expression.name.text];
  while (ts.isPropertyAccessExpression(root)) {
    segments.unshift(root.name.text);
    root = root.expression;
  }
  if (!ts.isIdentifier(root)) return undefined;
  const aliases = getSdkVariableAliases(ts, source);
  if (!aliases.size || !isSdkInstanceVariable(ts, source, root.text, aliases, root.getStart(source))) return undefined;
  return segments.join(".");
}

export function getSdkReferenceExpression(index: SdkTypeIndex, text: string, offset: number, fileName?: string): string | undefined {
  const isTsx = fileName ? /\.(?:tsx|jsx)$/i.test(fileName) : /<\w[\w.-]*(?:\s|>)/.test(text);
  const source = index.typescript.createSourceFile(
    isTsx ? "workspace-references.tsx" : "workspace-references.ts",
    text, index.typescript.ScriptTarget.Latest, true,
    isTsx ? index.typescript.ScriptKind.TSX : index.typescript.ScriptKind.TS
  );
  const chain = getSdkPropertyChain(index.typescript, source, offset);
  if (!chain) return undefined;
  const candidate = getSdkMemberPath(index.typescript, source, chain);
  return candidate && getSdkHover(index, text, offset, fileName) ? candidate : undefined;
}

export function findSdkReferenceOffsets(text: string, expression: string, index?: SdkTypeIndex, fileName?: string): number[] {
  if (!index) return [];
  const ts = index.typescript;
  const isTsx = fileName ? /\.(?:tsx|jsx)$/i.test(fileName) : /<\w[\w.-]*(?:\s|>)/.test(text);
  const source = ts.createSourceFile("workspace-references" + (isTsx ? ".tsx" : ".ts"), text, ts.ScriptTarget.Latest, true, isTsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const offsets: number[] = [];
  const visit = (node: TypeScript.Node): void => {
    if (ts.isPropertyAccessExpression(node) && getSdkMemberPath(ts, source, node) === expression) {
      let root: TypeScript.Expression = node.expression;
      while (ts.isPropertyAccessExpression(root)) root = root.expression;
      if (ts.isIdentifier(root)) {
        const separator = source.text.slice(root.getEnd(), node.getEnd()).startsWith("?.") ? 2 : 1;
        offsets.push(root.getEnd() + separator);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return offsets;
}

export function getSdkReferences(index: SdkTypeIndex, text: string, offset: number, fileName?: string): number[] {
  const expression = getSdkReferenceExpression(index, text, offset, fileName);
  return expression ? findSdkReferenceOffsets(text, expression, index, fileName) : [];
}
