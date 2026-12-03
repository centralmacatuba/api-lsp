import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";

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

function parseParameters(value: unknown): ApiParameter[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): ApiParameter[] => {
    if (!isRecord(item) || typeof item.name !== "string" || typeof item.in !== "string") return [];
    const schema = isRecord(item.schema) ? item.schema : undefined;
    const enumValues = schema && Array.isArray(schema.enum)
      ? schema.enum.filter((entry): entry is string => typeof entry === "string")
      : undefined;
    return [{
      name: item.name,
      location: item.in,
      required: item.required === true,
      ...(typeof item.description === "string" ? { description: item.description } : {}),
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

export function createOpenApiIndex(document: unknown): OpenApiIndex {
  if (!isRecord(document) || typeof document.openapi !== "string" || !document.openapi.startsWith("3.")) {
    throw new Error("Expected an OpenAPI 3.x document with an 'openapi' version field.");
  }
  if (!isRecord(document.paths)) {
    throw new Error("The OpenAPI document must contain a 'paths' object.");
  }

  const operations: ApiOperation[] = [];
  for (const [route, rawPathItem] of Object.entries(document.paths)) {
    if (!route.startsWith("/") || !isRecord(rawPathItem)) continue;
    const pathParameters = parseParameters(rawPathItem.parameters);
    for (const method of HTTP_METHODS) {
      const rawOperation = rawPathItem[method];
      if (!isRecord(rawOperation)) continue;
      operations.push({
        path: route,
        method,
        parameters: mergeParameters(pathParameters, parseParameters(rawOperation.parameters)),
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
  const source = await readFile(filePath, "utf8");
  return createOpenApiIndex(parse(source));
}

export function resolveWorkspaceFile(workspaceRoot: string, configuredPath: string): string {
  const root = path.resolve(workspaceRoot);
  const resolved = path.resolve(root, configuredPath);
  const relative = path.relative(root, resolved);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("The OpenAPI path must stay inside the workspace.");
  }
  return resolved;
}
