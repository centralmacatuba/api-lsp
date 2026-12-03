import type { Position } from "vscode-languageserver";
import type { ApiOperation, ApiParameter, OpenApiIndex } from "../openapi/index.js";

const REQUEST_LINE = /^\s*([A-Za-z]+)\s+(\S*)/;
const METHOD_PATTERN = /^[A-Za-z]+$/;

export interface ParsedRequestLine {
  method: string;
  target: string;
  line: number;
  targetStart: number;
  targetEnd: number;
}

export function parseRequestLines(text: string): ParsedRequestLine[] {
  const requests: ParsedRequestLine[] = [];
  text.split(/\r?\n/).forEach((lineText, line) => {
    const match = REQUEST_LINE.exec(lineText);
    if (!match) return;
    const method = match[1]!;
    if (!METHOD_PATTERN.test(method)) return;
    const target = match[2] ?? "";
    const targetStart = match[0].length - target.length;
    requests.push({ method: method.toLowerCase(), target, line, targetStart, targetEnd: targetStart + target.length });
  });
  return requests;
}

export function getRequestAtPosition(text: string, position: Position): ParsedRequestLine | undefined {
  return parseRequestLines(text).find((request) =>
    request.line === position.line && position.character >= request.targetStart - 1
  );
}

export function requestPath(target: string): string {
  const withoutQuery = target.split(/[?#]/, 1)[0] ?? target;
  if (withoutQuery.startsWith("/")) return withoutQuery;
  try {
    return new URL(target).pathname;
  } catch {
    return withoutQuery;
  }
}

function matchesPathTemplate(template: string, requestPathname: string): boolean {
  const templateParts = template.split("/");
  const requestParts = requestPathname.split("/");
  if (templateParts.length !== requestParts.length) return false;
  return templateParts.every((part, index) => {
    const requestPart = requestParts[index] ?? "";
    return /^\{[^/{}]+\}$/.test(part) ? requestPart.length > 0 : part === requestPart;
  });
}

export function getOperationsForPath(index: OpenApiIndex, target: string): ApiOperation[] {
  const pathname = requestPath(target);
  const exact = index.byPath.get(pathname);
  if (exact) return exact;
  for (const [template, operations] of index.byPath) {
    if (template.includes("{") && matchesPathTemplate(template, pathname)) return operations;
  }
  return [];
}

export function completePaths(index: OpenApiIndex, prefix: string): ApiOperation[] {
  return index.operations.filter((operation) => operation.path.startsWith(prefix));
}

export function completeQueryParameters(index: OpenApiIndex, method: string, targetPrefix: string): ApiParameter[] {
  const queryStart = targetPrefix.indexOf("?");
  if (queryStart < 0) return [];
  const operation = getOperationsForPath(index, targetPrefix)
    .find((candidate) => candidate.method === method.toLowerCase());
  if (!operation) return [];

  const query = targetPrefix.slice(queryStart + 1).split("#", 1)[0] ?? "";
  const parts = query.split("&");
  const current = parts.at(-1) ?? "";
  if (current.includes("=")) return [];

  const used = new Set(parts.slice(0, -1).map((part) => part.split("=", 1)[0]));
  return operation.parameters.filter((parameter) =>
    parameter.location === "query" &&
    !used.has(parameter.name) &&
    parameter.name.startsWith(current)
  );
}

export function findOperation(index: OpenApiIndex, method: string, target: string): ApiOperation | undefined {
  return getOperationsForPath(index, target).find((operation) => operation.method === method.toLowerCase());
}

export function hasPath(index: OpenApiIndex, target: string): boolean {
  return getOperationsForPath(index, target).length > 0;
}
