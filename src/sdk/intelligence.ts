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

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function findPackageRoot(entryPoint: string, packageName: string): Promise<string | undefined> {
  let directory = path.dirname(entryPoint);
  for (let depth = 0; depth < 10; depth += 1) {
    try {
      const manifest = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8")) as { name?: unknown };
      if (manifest.name === packageName) return await realpath(directory);
    } catch {
      // Keep walking toward the package root.
    }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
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
  ts: typeof import("typescript"),
  source: TypeScript.SourceFile,
  variableName: string,
  aliases: Set<string>
): boolean {
  let found = false;
  const visit = (node: TypeScript.Node): void => {
    if (found) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === variableName) {
      const initializer = node.initializer;
      if (initializer && ts.isNewExpression(initializer) && ts.isIdentifier(initializer.expression) &&
          aliases.has(initializer.expression.text)) {
        found = true;
        return;
      }
      const annotation = node.type;
      if (annotation && ts.isTypeReferenceNode(annotation) && ts.isIdentifier(annotation.typeName) &&
          aliases.has(annotation.typeName.text)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function resolveMemberPath(members: SdkMember[], segments: string[]): SdkMember[] | SdkMember | undefined {
  let current: SdkMember | undefined;
  let currentMembers = members;
  for (const segment of segments) {
    current = currentMembers.find((member) => member.name === segment);
    if (!current) return undefined;
    currentMembers = current.members;
  }
  return current ?? currentMembers;
}

function getExpressionContext(index: SdkTypeIndex, text: string, offset: number): {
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
  const source = index.typescript.createSourceFile(
    "workspace-document.ts",
    text,
    index.typescript.ScriptTarget.Latest,
    true,
    index.typescript.ScriptKind.TS
  );
  const aliases = getSdkVariableAliases(index.typescript, source);
  if (!aliases.size || !isSdkInstanceVariable(index.typescript, source, root, aliases)) return undefined;

  if (trailingDot) {
    const members = resolveMemberPath(index.members, segments);
    return Array.isArray(members) ? { members } : members ? { members: members.members } : undefined;
  }
  const member = resolveMemberPath(index.members, segments);
  return member && !Array.isArray(member) ? { members: member.members, member } : undefined;
}

export async function resolveInstalledSdkOpenApiPath(workspaceRoot: string): Promise<string | undefined> {
  const requireFromWorkspace = createRequire(path.join(path.resolve(workspaceRoot), "__centralmacatuba_api_lsp__.cjs"));
  let sdkEntry: string;
  try {
    sdkEntry = requireFromWorkspace.resolve("@centralmacatuba/api");
  } catch {
    return undefined;
  }

  const packageRoot = await findPackageRoot(sdkEntry, "@centralmacatuba/api");
  if (!packageRoot) return undefined;
  const candidate = path.join(packageRoot, "openapi", "openapi.json");
  let resolved: string;
  try {
    resolved = await realpath(candidate);
  } catch {
    return undefined;
  }
  if (!isInside(packageRoot, resolved)) {
    throw new Error("The SDK OpenAPI contract must stay inside the installed public package.");
  }
  const info = await stat(resolved);
  if (!info.isFile()) return undefined;
  return resolved;
}

export async function loadSdkTypeIndex(workspaceRoot: string): Promise<SdkTypeIndex | undefined> {
  const requireFromWorkspace = createRequire(path.join(path.resolve(workspaceRoot), "__centralmacatuba_api_lsp__.cjs"));
  let sdkEntry: string;
  let ts: typeof import("typescript");
  try {
    sdkEntry = requireFromWorkspace.resolve("@centralmacatuba/api");
    try {
      ts = requireFromWorkspace("typescript") as typeof import("typescript");
    } catch {
      ts = createRequire(import.meta.url)("typescript") as typeof import("typescript");
    }
  } catch {
    return undefined;
  }

  const packageRoot = await findPackageRoot(sdkEntry, "@centralmacatuba/api");
  if (!packageRoot) return undefined;
  const manifest = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8")) as {
    types?: unknown;
    typings?: unknown;
  };
  const typeEntry = typeof manifest.types === "string"
    ? manifest.types
    : typeof manifest.typings === "string" ? manifest.typings : undefined;
  if (!typeEntry) return undefined;

  const declarationPath = await realpath(path.resolve(packageRoot, typeEntry));
  if (!isInside(packageRoot, declarationPath)) {
    throw new Error("The SDK declaration file must stay inside the installed package.");
  }
  if (!declarationPath.endsWith(".d.ts") && !declarationPath.endsWith(".d.cts") && !declarationPath.endsWith(".d.mts")) {
    throw new Error("The SDK types entry must point to a TypeScript declaration file.");
  }

  const program = ts.createProgram([declarationPath], {
    target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    skipLibCheck: true,
    noEmit: true
  });
  const source = program.getSourceFile(declarationPath);
  if (!source) return undefined;
  const classDeclaration = findDeclarationFile(ts, source, "CentralMacatubaSDK");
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

export function getSdkCompletions(index: SdkTypeIndex, text: string, offset: number): SdkMember[] {
  const context = getExpressionContext(index, text, offset);
  return context?.members ?? [];
}

export function getSdkHover(index: SdkTypeIndex, text: string, offset: number): SdkMember | undefined {
  const left = text.slice(0, offset);
  const right = text.slice(offset);
  const leftChain = /[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.?$/.exec(left)?.[0] ?? "";
  const rightWord = /^[\w$]*/.exec(right)?.[0] ?? "";
  const expressionEnd = offset + rightWord.length;
  if (!leftChain || !rightWord && left.endsWith(".")) return undefined;
  return getExpressionContext(index, text, expressionEnd)?.member;
}


function getSdkPropertyChain(
  ts: typeof import("typescript"),
  source: TypeScript.SourceFile,
  offset: number
): TypeScript.PropertyAccessExpression | undefined {
  let result: TypeScript.PropertyAccessExpression | undefined;
  const visit = (node: TypeScript.Node): void => {
    if (offset < node.getStart(source) || offset > node.getEnd()) return;
    if (ts.isPropertyAccessExpression(node)) {
      result = node;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
}

function isSdkPropertyChain(
  ts: typeof import("typescript"),
  source: TypeScript.SourceFile,
  expression: TypeScript.PropertyAccessExpression
): boolean {
  let root: TypeScript.Expression = expression.expression;
  while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
    root = root.expression;
  }
  if (!ts.isIdentifier(root)) return false;
  const aliases = getSdkVariableAliases(ts, source);
  return aliases.size > 0 && isSdkInstanceVariable(ts, source, root.text, aliases);
}

export function getSdkReferenceExpression(index: SdkTypeIndex, text: string, offset: number): string | undefined {
  const source = index.typescript.createSourceFile(
    "workspace-references.ts",
    text,
    index.typescript.ScriptTarget.Latest,
    true,
    index.typescript.ScriptKind.TS
  );
  const chain = getSdkPropertyChain(index.typescript, source, offset);
  if (!chain || !isSdkPropertyChain(index.typescript, source, chain)) return undefined;
  const name = chain.name;
  const segments: string[] = [name.text];
  let expression: TypeScript.Expression = chain.expression;
  while (index.typescript.isPropertyAccessExpression(expression)) {
    segments.unshift(expression.name.text);
    expression = expression.expression;
  }
  if (!index.typescript.isIdentifier(expression)) return undefined;
  segments.unshift(expression.text);
  const candidate = segments.join(".");
  return getSdkHover(index, text, offset)?.name === name.text ? candidate : undefined;
}

export function findSdkReferenceOffsets(text: string, expression: string, index?: SdkTypeIndex): number[] {
  if (!index) return [];
  const ts = index.typescript;
  const source = ts.createSourceFile("workspace-references.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const offsets: number[] = [];
  const visit = (node: TypeScript.Node): void => {
    if (ts.isPropertyAccessExpression(node) &&
        node.getText(source) === expression &&
        isSdkPropertyChain(ts, source, node)) {
      offsets.push(node.getStart(source));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return offsets;
}

export function getSdkReferences(index: SdkTypeIndex, text: string, offset: number): number[] {
  const expression = getSdkReferenceExpression(index, text, offset);
  return expression ? findSdkReferenceOffsets(text, expression, index) : [];
}
