import { access, readFile, realpath, stat } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { parse } from "yaml";

export const SDK_PACKAGE_NAME = "@centralmacatuba/api";
export const SDK_OPENAPI_RELATIVE_PATH = path.join("openapi", "openapi.json");
export const MAX_OPENAPI_FILE_BYTES = 10 * 1024 * 1024;

export const HTTP_METHODS = [
  "get", "post", "put", "patch", "delete", "head", "options", "trace"
] as const;

export type HttpMethod = (typeof HTTP_METHODS)[number];

export interface ApiParameter {
  name: string;
  location: string;
  description?: string;
  required: boolean;
  type?: string;
  enumValues?: string[];
}

export interface ApiOperation {
  path: string;
  method: HttpMethod;
  summary?: string;
  description?: string;
  operationId?: string;
  tags: string[];
  deprecated: boolean;
  responseStatuses: string[];
  parameters: ApiParameter[];
}

export interface OpenApiIndex {
  version: string;
  operations: ApiOperation[];
  byPath: Map<string, ApiOperation[]>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveLocalReference(document: unknown, reference: string, context: string): Record<string, unknown> {
  if (!reference.startsWith("#/")) {
    throw new Error(`External parameter reference '${reference}' in '${context}' is not supported.`);
  }
  const segments = reference.slice(2).split("/").map((segment) =>
    segment.replace(/~1/g, "/").replace(/~0/g, "~")
  );
  let current: unknown = document;
  for (const segment of segments) {
    if (!isRecord(current) || !(segment in current)) {
      throw new Error(`Parameter reference '${reference}' in '${context}' could not be resolved.`);
    }
    current = current[segment];
  }
  if (!isRecord(current)) {
    throw new Error(`Parameter reference '${reference}' in '${context}' does not resolve to an object.`);
  }
  return current;
}

function parseParameters(value: unknown, context: string, document: unknown): ApiParameter[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new Error(`'${context}.parameters' must be an array.`);
  }
  return value.flatMap((item, index): ApiParameter[] => {
    if (!isRecord(item)) {
      throw new Error(`'${context}.parameters[${index}]' must be an object.`);
    }
    let resolved: Record<string, unknown> = item;
    const references = new Set<string>();
    while (typeof resolved.$ref === "string") {
      const reference = resolved.$ref;
      if (references.has(reference)) {
        throw new Error(`Cyclic parameter reference '${reference}' in '${context}'.`);
      }
      references.add(reference);
      const siblings = { ...resolved };
      delete siblings.$ref;
      resolved = { ...resolveLocalReference(document, reference, context), ...siblings };
    }
    if (typeof resolved.name !== "string" || resolved.name.trim() === "" || typeof resolved.in !== "string") {
      throw new Error(`'${context}.parameters[${index}]' must declare a non-empty name and an 'in' location.`);
    }
    if (!["query", "header", "path", "cookie"].includes(resolved.in)) {
      throw new Error(`Parameter '${resolved.name}' in '${context}' has an unsupported location '${resolved.in}'.`);
    }
    const schema = isRecord(resolved.schema) ? resolved.schema : undefined;
    const enumValues = schema && Array.isArray(schema.enum)
      ? schema.enum.filter((entry): entry is string => typeof entry === "string")
      : undefined;
    return [{
      name: resolved.name,
      location: resolved.in,
      required: resolved.required === true,
      ...(typeof resolved.description === "string" ? { description: resolved.description } : {}),
      ...(schema && typeof schema.type === "string" ? { type: schema.type } : {}),
      ...(enumValues?.length ? { enumValues } : {})
    }];
  });
}

function mergeParameters(pathParameters: ApiParameter[], operationParameters: ApiParameter[]): ApiParameter[] {
  const merged = new Map<string, ApiParameter>();
  for (const parameter of pathParameters) merged.set(`${parameter.location}:${parameter.name}`, parameter);
  for (const parameter of operationParameters) merged.set(`${parameter.location}:${parameter.name}`, parameter);
  return [...merged.values()];
}

function getPathParameterNames(route: string): string[] {
  const names: string[] = [];
  const expression = /\{([^{}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = expression.exec(route)) !== null) {
    const name = match[1]!;
    if (!name.trim() || names.includes(name)) {
      throw new Error(`Path '${route}' contains an empty or duplicate path parameter.`);
    }
    names.push(name);
  }
  if (route.includes("{") || route.includes("}")) {
    const stripped = route.replace(/\{[^{}]+\}/g, "");
    if (stripped.includes("{") || stripped.includes("}")) {
      throw new Error(`Path '${route}' contains malformed path parameter braces.`);
    }
  }
  return names;
}

export function createOpenApiIndex(document: unknown): OpenApiIndex {
  if (!isRecord(document) || typeof document.openapi !== "string" ||
      !/^3\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(document.openapi)) {
    throw new Error("Expected an OpenAPI 3.x document with a valid 'openapi' version field.");
  }
  if (!isRecord(document.paths)) {
    throw new Error("The OpenAPI document must contain a 'paths' object.");
  }

  const operations: ApiOperation[] = [];
  for (const [route, rawPathItem] of Object.entries(document.paths)) {
    if (!route.startsWith("/") || route.includes("?") || route.includes("#")) {
      throw new Error(`OpenAPI path '${route}' must start with '/' and must not contain a query or fragment.`);
    }
    if (!isRecord(rawPathItem)) {
      throw new Error(`OpenAPI path item '${route}' must be an object.`);
    }
    const pathParameterNames = getPathParameterNames(route);
    const pathParameters = parseParameters(rawPathItem.parameters, `paths.${route}`, document);

    for (const method of HTTP_METHODS) {
      const rawOperation = rawPathItem[method];
      if (rawOperation === undefined) continue;
      if (!isRecord(rawOperation)) {
        throw new Error(`Operation '${method.toUpperCase()} ${route}' must be an object.`);
      }
      const parameters = mergeParameters(
        pathParameters,
        parseParameters(rawOperation.parameters, `paths.${route}.${method}`, document)
      );
      for (const parameterName of pathParameterNames) {
        const parameter = parameters.find((candidate) =>
          candidate.location === "path" && candidate.name === parameterName
        );
        if (!parameter || !parameter.required) {
          throw new Error(`Operation '${method.toUpperCase()} ${route}' must declare path parameter '${parameterName}' as required.`);
        }
      }
      const duplicateKeys = new Set<string>();
      for (const parameter of parameters) {
        const key = `${parameter.location}:${parameter.name}`;
        if (duplicateKeys.has(key)) {
          throw new Error(`Operation '${method.toUpperCase()} ${route}' contains duplicate parameter '${parameter.name}' in '${parameter.location}'.`);
        }
        duplicateKeys.add(key);
      }
      const responses = isRecord(rawOperation.responses) ? Object.keys(rawOperation.responses) : [];
      operations.push({
        path: route,
        method,
        parameters,
        tags: Array.isArray(rawOperation.tags)
          ? rawOperation.tags.filter((tag): tag is string => typeof tag === "string")
          : [],
        deprecated: rawOperation.deprecated === true,
        responseStatuses: responses,
        ...(typeof rawOperation.summary === "string" ? { summary: rawOperation.summary } : {}),
        ...(typeof rawOperation.description === "string" ? { description: rawOperation.description } : {}),
        ...(typeof rawOperation.operationId === "string" ? { operationId: rawOperation.operationId } : {})
      });
    }
  }

  const byPath = new Map<string, ApiOperation[]>();
  for (const operation of operations) {
    const current = byPath.get(operation.path) ?? [];
    current.push(operation);
    byPath.set(operation.path, current);
  }
  return { version: document.openapi, operations, byPath };
}

export async function loadOpenApiIndex(filePath: string): Promise<OpenApiIndex> {
  const metadata = await stat(filePath);
  if (!metadata.isFile()) throw new Error("The configured OpenAPI path is not a regular file.");
  if (metadata.size > MAX_OPENAPI_FILE_BYTES) {
    throw new Error(`The OpenAPI document exceeds the ${MAX_OPENAPI_FILE_BYTES / 1024 / 1024} MiB size limit.`);
  }
  const source = await readFile(filePath, "utf8");
  return createOpenApiIndex(parse(source));
}

/**
 * Resolve the OpenAPI file shipped inside an installed public SDK package.
 * This reads package metadata and a data file only; it never imports or executes
 * the SDK package or any of its modules.
 */
export async function resolveInstalledSdkOpenApiPath(workspaceRoot: string): Promise<string | undefined> {
  const requireFromWorkspace = createRequire(path.join(path.resolve(workspaceRoot), "__centralmacatuba_api_lsp__.cjs"));
  let entryPoint: string;
  try {
    entryPoint = requireFromWorkspace.resolve(SDK_PACKAGE_NAME);
  } catch {
    return undefined;
  }

  let directory = path.dirname(entryPoint);
  for (let depth = 0; depth < 8; depth += 1) {
    const manifestPath = path.join(directory, "package.json");
    try {
      const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as { name?: unknown };
      if (manifest.name === SDK_PACKAGE_NAME) {
        const packageRoot = await realpath(directory);
        const openapiPath = await realpath(path.join(packageRoot, SDK_OPENAPI_RELATIVE_PATH));
        const relative = path.relative(packageRoot, openapiPath);
        if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
          throw new Error("The SDK OpenAPI file must stay inside the installed package.");
        }
        await access(openapiPath, constants.R_OK);
        return openapiPath;
      }
    } catch {
      // Continue walking: the resolved entry may live in a nested dist folder.
    }

    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return undefined;
}

function assertInsideWorkspace(root: string, candidate: string): void {
  const relative = path.relative(root, candidate);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("The OpenAPI path must stay inside the workspace, including through symbolic links.");
  }
}

/**
 * Resolve a workspace-relative file and prevent both lexical and symlink escapes.
 * Missing leaf files are returned as normalized paths so the caller can provide
 * the normal, actionable ENOENT diagnostic from the file loader.
 */
export async function resolveWorkspaceFile(workspaceRoot: string, configuredPath: string): Promise<string> {
  if (typeof configuredPath !== "string" || configuredPath.trim() === "") {
    throw new Error("The OpenAPI path must be a non-empty string.");
  }
  const root = await realpath(path.resolve(workspaceRoot));
  const resolved = path.resolve(root, configuredPath);
  assertInsideWorkspace(root, resolved);

  let cursor = resolved;
  const missingSegments: string[] = [];
  while (true) {
    try {
      const canonical = await realpath(cursor);
      const candidate = path.join(canonical, ...missingSegments);
      assertInsideWorkspace(root, candidate);
      return candidate;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      const parent = path.dirname(cursor);
      if (parent === cursor) throw error;
      missingSegments.unshift(path.basename(cursor));
      cursor = parent;
    }
  }
}
