import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";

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

export interface ApiSchemaSummary {
  type?: string;
  format?: string;
  description?: string;
  requiredProperties: string[];
  properties: Array<{ name: string; type?: string; description?: string; required: boolean; example?: unknown; enumValues?: unknown[]; properties?: ApiSchemaSummary["properties"] }>;
  example?: unknown;
  enumValues?: unknown[];
  variants?: ApiSchemaSummary[];
}

export interface ApiRequestBody {
  required: boolean;
  description?: string;
  content: Array<{ mediaType: string; schema?: ApiSchemaSummary; example?: unknown }>;
}

export interface ApiResponse {
  status: string;
  description?: string;
  content: Array<{ mediaType: string; schema?: ApiSchemaSummary; example?: unknown }>;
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
  requestBody?: ApiRequestBody;
  responses: ApiResponse[];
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
    throw new Error(`External component reference '${reference}' in '${context}' is not supported.`);
  }
  let segments: string[];
  try {
    const decodedPointer = decodeURIComponent(reference.slice(1));
    segments = decodedPointer.slice(1).split("/").map((segment) =>
      segment.replace(/~1/g, "/").replace(/~0/g, "~")
    );
  } catch {
    throw new Error(`Component reference '${reference}' in '${context}' contains invalid URI encoding.`);
  }
  let current: unknown = document;
  for (const segment of segments) {
    if (!isRecord(current) || !Object.prototype.hasOwnProperty.call(current, segment)) {
      throw new Error(`Component reference '${reference}' in '${context}' could not be resolved.`);
    }
    current = current[segment];
  }
  if (!isRecord(current)) {
    throw new Error(`Component reference '${reference}' in '${context}' does not resolve to an object.`);
  }
  return current;
}

function parseParameters(value: unknown, context: string, document: unknown): ApiParameter[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`'${context}.parameters' must be an array.`);
  const seen = new Set<string>();
  return value.flatMap((item, index): ApiParameter[] => {
    if (!isRecord(item)) throw new Error(`'${context}.parameters[${index}]' must be an object.`);
    let resolved: Record<string, unknown> = item;
    const references = new Set<string>();
    while (typeof resolved.$ref === "string") {
      const reference = resolved.$ref;
      if (references.has(reference)) throw new Error(`Cyclic parameter reference '${reference}' in '${context}'.`);
      references.add(reference);
      const siblings = { ...resolved }; delete siblings.$ref;
      resolved = { ...resolveLocalReference(document, reference, context), ...siblings };
    }
    if (typeof resolved.name !== "string" || resolved.name.trim() === "" || typeof resolved.in !== "string") {
      throw new Error(`'${context}.parameters[${index}]' must declare a non-empty name and an 'in' location.`);
    }
    if (!["query", "header", "path", "cookie"].includes(resolved.in)) throw new Error(`Parameter '${resolved.name}' in '${context}' has an unsupported location '${resolved.in}'.`);
    if (resolved.in === "header" && !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(resolved.name)) throw new Error(`Header parameter name '${resolved.name}' in '${context}' is not a valid HTTP field name.`);
    const key = `${resolved.in}:${resolved.in === "header" ? resolved.name.toLowerCase() : resolved.name}`;
    if (seen.has(key)) throw new Error(`'${context}.parameters' contains duplicate parameter '${resolved.name}' in '${resolved.in}'.`);
    seen.add(key);
    const schema = isRecord(resolved.schema) ? resolved.schema : undefined;
    const enumValues = schema && Array.isArray(schema.enum) ? schema.enum.filter((entry): entry is string => typeof entry === "string") : undefined;
    return [{
      name: resolved.name, location: resolved.in, required: resolved.required === true,
      ...(typeof resolved.description === "string" ? { description: resolved.description } : {}),
      ...(schema && typeof schema.type === "string" ? { type: schema.type } : {}),
      ...(enumValues?.length ? { enumValues } : {})
    }];
  });
}

function summarizeSchema(value: unknown, document: unknown, context: string, depth = 0): ApiSchemaSummary | undefined {
  if (!isRecord(value) || depth > 5) return undefined;
  let resolved = value;
  const seen = new Set<string>();
  while (typeof resolved.$ref === "string") {
    const reference = resolved.$ref;
    if (seen.has(reference)) throw new Error(`Cyclic schema reference '${reference}' in '${context}'.`);
    seen.add(reference);
    const siblings = { ...resolved }; delete siblings.$ref;
    resolved = { ...resolveLocalReference(document, reference, context), ...siblings };
  }
  const schemaValue: Record<string, unknown> = { ...resolved };
  const required = new Set<string>(Array.isArray(schemaValue.required) ? schemaValue.required.filter((x): x is string => typeof x === "string") : []);
  const merged: Record<string, unknown> = isRecord(schemaValue.properties) ? { ...schemaValue.properties } : {};
  for (const member of Array.isArray(schemaValue.allOf) ? schemaValue.allOf : []) {
    const part = summarizeSchema(member, document, context, depth + 1);
    if (!part) continue;
    for (const name of part.requiredProperties) required.add(name);
    for (const property of part.properties) if (!(property.name in merged)) {
      merged[property.name] = { type: property.type, description: property.description, example: property.example, enum: property.enumValues,
        ...(property.properties ? {
          properties: Object.fromEntries(property.properties.map((p) => [p.name, p])),
          required: property.properties.filter((p) => p.required).map((p) => p.name)
        } : {}) };
    }
  }
  const properties = Object.entries(merged).map(([name, raw]) => {
    let property = isRecord(raw) ? raw : {};
    const refs = new Set<string>();
    while (typeof property.$ref === "string") {
      const ref = property.$ref;
      if (refs.has(ref)) throw new Error(`Cyclic property schema reference '${ref}' in '${context}'.`);
      refs.add(ref);
      const siblings = { ...property }; delete siblings.$ref;
      property = { ...resolveLocalReference(document, ref, context), ...siblings };
    }
    const nested = summarizeSchema(property, document, context, depth + 1);
    return { name, ...(typeof property.type === "string" ? { type: property.type } : {}),
      ...(typeof property.description === "string" ? { description: property.description } : {}),
      required: required.has(name),
      ...(Object.prototype.hasOwnProperty.call(property, "example") ? { example: property.example } : {}),
      ...(Array.isArray(property.enum) ? { enumValues: property.enum } : {}),
      ...(nested?.properties.length ? { properties: nested.properties } : {}) };
  });
  const variantSource = Array.isArray(schemaValue.oneOf) ? schemaValue.oneOf
    : Array.isArray(schemaValue.anyOf) ? schemaValue.anyOf : undefined;
  const variants = variantSource
    ?.map((variant) => summarizeSchema(variant, document, context, depth + 1))
    .filter((variant): variant is ApiSchemaSummary => variant !== undefined);
  return { ...(typeof schemaValue.type === "string" ? { type: schemaValue.type } : {}),
    ...(typeof schemaValue.format === "string" ? { format: schemaValue.format } : {}),
    ...(typeof schemaValue.description === "string" ? { description: schemaValue.description } : {}),
    requiredProperties: [...required], properties,
    ...(Object.prototype.hasOwnProperty.call(schemaValue, "example") ? { example: schemaValue.example } : {}),
    ...(Array.isArray(schemaValue.enum) ? { enumValues: schemaValue.enum } : {}),
    ...(variants?.length ? { variants } : {}) };
}function parseContent(value: unknown, document: unknown, context: string): Array<{ mediaType: string; schema?: ApiSchemaSummary; example?: unknown }> {
  if (!isRecord(value)) return [];
  return Object.entries(value).map(([mediaType, rawMedia]) => {
    const media = isRecord(rawMedia) ? rawMedia : {};
    const schema = summarizeSchema(media.schema, document, context);
    let example: unknown = media.example;
    if (example === undefined && isRecord(media.examples)) {
      for (const item of Object.values(media.examples)) {
        if (!isRecord(item)) continue;
        const resolved = typeof item.$ref === "string" ? resolveLocalReference(document, item.$ref, context) : item;
        if (Object.prototype.hasOwnProperty.call(resolved, "value")) { example = resolved.value; break; }
        if (Object.prototype.hasOwnProperty.call(resolved, "externalValue")) { example = resolved.externalValue; break; }
      }
    }
    return { mediaType, ...(schema ? { schema } : {}), ...(example !== undefined ? { example } : {}) };
  });
}
function parseRequestBody(value: unknown, context: string, document: unknown): ApiRequestBody | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error(`'${context}.requestBody' must be an object.`);
  let resolved = value;
  const seen = new Set<string>();
  while (typeof resolved.$ref === "string") {
    const reference = resolved.$ref;
    if (seen.has(reference)) throw new Error(`Cyclic requestBody reference '${reference}' in '${context}'.`);
    seen.add(reference);
    const siblings = { ...resolved };
    delete siblings.$ref;
    resolved = { ...resolveLocalReference(document, reference, context), ...siblings };
  }
  return {
    required: resolved.required === true,
    ...(typeof resolved.description === "string" ? { description: resolved.description } : {}),
    content: parseContent(resolved.content, document, context)
  };
}

function parseResponses(value: unknown, document: unknown, context: string): ApiResponse[] {
  if (!isRecord(value) || Object.keys(value).length === 0) throw new Error(`'${context}.responses' must be a non-empty object.`);
  return Object.entries(value).map(([status, rawResponse]) => {
    let response = isRecord(rawResponse) ? rawResponse : {};
    const seen = new Set<string>();
    while (typeof response.$ref === "string") {
      const reference = response.$ref;
      if (seen.has(reference)) throw new Error(`Cyclic response reference '${reference}' in '${context}'.`);
      seen.add(reference);
      const siblings = { ...response }; delete siblings.$ref;
      response = { ...resolveLocalReference(document, reference, context), ...siblings };
    }
    if (typeof response.description !== "string") throw new Error(`Response '${status}' in '${context}' must declare a description.`);
    return { status, description: response.description, content: parseContent(response.content, document, context) };
  });
}
function parameterKey(parameter: ApiParameter): string {
  // HTTP header names are case-insensitive; query, path and cookie names are not.
  return `${parameter.location}:${parameter.location === "header" ? parameter.name.toLowerCase() : parameter.name}`;
}

function mergeParameters(pathParameters: ApiParameter[], operationParameters: ApiParameter[]): ApiParameter[] {
  const merged = new Map<string, ApiParameter>();
  for (const parameter of pathParameters) merged.set(parameterKey(parameter), parameter);
  for (const parameter of operationParameters) merged.set(parameterKey(parameter), parameter);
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
      !/^3\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(document.openapi)) throw new Error("Expected an OpenAPI 3.x document with a valid 'openapi' version field.");
  if (!isRecord(document.paths)) throw new Error("The OpenAPI document must contain a 'paths' object.");
  const operations: ApiOperation[] = [];
  for (const [route, rawValue] of Object.entries(document.paths)) {
    if (!route.startsWith("/") || route.includes("?") || route.includes("#")) throw new Error(`OpenAPI path '${route}' must start with '/' and must not contain a query or fragment.`);
    if (!isRecord(rawValue)) throw new Error(`OpenAPI path item '${route}' must be an object.`);
    let pathItem = rawValue;
    const seenRefs = new Set<string>();
    while (typeof pathItem.$ref === "string") {
      const ref = pathItem.$ref;
      if (seenRefs.has(ref)) throw new Error(`Cyclic path item reference '${ref}' in '${route}'.`);
      seenRefs.add(ref);
      const siblings = { ...pathItem }; delete siblings.$ref;
      pathItem = { ...resolveLocalReference(document, ref, `paths.${route}`), ...siblings };
    }
    const pathParameterNames = getPathParameterNames(route);
    const pathParameters = parseParameters(pathItem.parameters, `paths.${route}`, document);
    for (const method of HTTP_METHODS) {
      const rawOperation = pathItem[method];
      if (rawOperation === undefined) continue;
      if (!isRecord(rawOperation)) throw new Error(`Operation '${method.toUpperCase()} ${route}' must be an object.`);
      const operationParameters = parseParameters(rawOperation.parameters, `paths.${route}.${method}`, document);
      const parameters = mergeParameters(pathParameters, operationParameters);
      for (const parameterName of pathParameterNames) {
        const parameter = parameters.find((p) => p.location === "path" && p.name === parameterName);
        if (!parameter || !parameter.required) throw new Error(`Operation '${method.toUpperCase()} ${route}' must declare path parameter '${parameterName}' as required.`);
      }
      if (!isRecord(rawOperation.responses) || Object.keys(rawOperation.responses).length === 0) throw new Error(`Operation '${method.toUpperCase()} ${route}' must declare a non-empty 'responses' object.`);
      const responses = parseResponses(rawOperation.responses, document, `paths.${route}.${method}`);
      operations.push({ path: route, method, parameters,
        requestBody: parseRequestBody(rawOperation.requestBody, `paths.${route}.${method}`, document),
        responses, tags: Array.isArray(rawOperation.tags) ? rawOperation.tags.filter((tag): tag is string => typeof tag === "string") : [],
        deprecated: rawOperation.deprecated === true, responseStatuses: responses.map((response) => response.status),
        ...(typeof rawOperation.summary === "string" ? { summary: rawOperation.summary } : {}),
        ...(typeof rawOperation.description === "string" ? { description: rawOperation.description } : {}),
        ...(typeof rawOperation.operationId === "string" ? { operationId: rawOperation.operationId } : {}) });
    }
  }
  const byPath = new Map<string, ApiOperation[]>();
  for (const operation of operations) { const current = byPath.get(operation.path) ?? []; current.push(operation); byPath.set(operation.path, current); }
  return { version: document.openapi, operations, byPath };
}

export async function loadOpenApiIndex(filePath: string): Promise<OpenApiIndex> {
  const handle = await open(filePath, "r");
  try {
    const openedMetadata = await handle.stat();
    if (!openedMetadata.isFile()) throw new Error("The configured OpenAPI path is not a regular file.");
    const canonicalPath = await realpath(filePath);
    const requestedPath = path.resolve(filePath);
    const sameCanonicalPath = process.platform === "win32"
      ? canonicalPath.toLowerCase() === requestedPath.toLowerCase()
      : canonicalPath === requestedPath;
    if (!sameCanonicalPath) throw new Error("The configured OpenAPI file must not resolve through a symbolic link.");
    const canonicalMetadata = await stat(canonicalPath);
    if (openedMetadata.dev !== canonicalMetadata.dev || openedMetadata.ino !== canonicalMetadata.ino) throw new Error("The configured OpenAPI file changed while it was being opened; retry loading the contract.");
    if (openedMetadata.size > MAX_OPENAPI_FILE_BYTES) throw new Error(`The OpenAPI document exceeds the ${MAX_OPENAPI_FILE_BYTES / 1024 / 1024} MiB size limit.`);
    const chunks: Buffer[] = [], buffer = Buffer.alloc(64 * 1024);
    let total = 0, position = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > MAX_OPENAPI_FILE_BYTES) throw new Error(`The OpenAPI document exceeds the ${MAX_OPENAPI_FILE_BYTES / 1024 / 1024} MiB size limit.`);
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead))); position += bytesRead;
    }
    return createOpenApiIndex(parse(Buffer.concat(chunks).toString("utf8")));
  } finally { await handle.close(); }
}
/**
 * Resolve the OpenAPI file shipped inside an installed public SDK package.
 * This reads package metadata and a data file only; it never imports or executes
 * the SDK package or any of its modules.
 */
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
