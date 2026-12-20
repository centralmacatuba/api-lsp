import type { Position } from "vscode-languageserver";
import type { ApiOperation, ApiParameter, OpenApiIndex } from "../openapi/index.js";

const HTTP_METHOD_PATTERN = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)$/i;
const REQUEST_LINE = /^\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)\s+(\S*)?/i;
const VARIABLE_LINE = /^\s*@([A-Za-z_][\w.-]*)\s*=\s*(.*?)\s*$/;
const HEADER_LINE = /^\s*([!#$%&'*+.^_`|~0-9A-Za-z-]+)(?:\s*:\s*(.*?)\s*)?$/;

export interface ParsedHeader {
  name: string;
  value: string;
  line: number;
  start: number;
  end: number;
}
export interface ParsedRequestLine {
  method: string;
  target: string;
  resolvedTarget: string;
  unresolvedVariables: string[];
  headers: ParsedHeader[];
  hasBody: boolean;
  line: number;
  targetStart: number;
  targetEnd: number;
}

export function parseRequestLines(text: string): ParsedRequestLine[] {
  const lines = text.split(/\r?\n/);
  const variables = new Map<string, string>();
  for (const line of lines) {
    const match = VARIABLE_LINE.exec(line);
    if (match) variables.set(match[1]!, match[2]!);
  }
  const requests: ParsedRequestLine[] = [];
  for (let line = 0; line < lines.length; line += 1) {
    const lineText = lines[line]!;
    const match = REQUEST_LINE.exec(lineText);
    if (!match || !HTTP_METHOD_PATTERN.test(match[1]!)) continue;
    const method = match[1]!;
    const target = match[2] ?? "";
    const targetStart = match[0].length - target.length;
    const unresolvedVariables: string[] = [];
    const resolvedTarget = target.replace(/\{\{([A-Za-z_][\w.-]*)\}\}/g, (whole, name: string) => {
      const value = variables.get(name);
      if (value === undefined) {
        unresolvedVariables.push(name);
        return whole;
      }
      return value;
    });
    const headers: ParsedHeader[] = [];
    for (let headerLine = line + 1; headerLine < lines.length; headerLine += 1) {
      const headerText = lines[headerLine]!;
      if (!headerText.trim() || /^\s*###/.test(headerText)) break;
      if (/^\s*(?:#|\/\/)/.test(headerText)) continue;
      const header = HEADER_LINE.exec(headerText);
      if (!header) break;
      headers.push({
        name: header[1]!,
        value: header[2] ?? "",
        line: headerLine,
        start: headerText.indexOf(header[1]!),
        end: headerText.length
      });
    }
    let hasBody = false;
    let bodyStarted = false;
    for (let bodyLine = line + 1; bodyLine < lines.length; bodyLine += 1) {
      const bodyText = lines[bodyLine]!;
      if (/^\s*###/.test(bodyText) || REQUEST_LINE.test(bodyText)) break;
      if (!bodyStarted) {
        if (!bodyText.trim()) bodyStarted = true;
        continue;
      }
      // Separators and comments after the blank line are not a request body.
      if (/^\s*(?:#|\/\/)/.test(bodyText)) continue;
      if (bodyText.trim()) { hasBody = true; break; }
    }
    requests.push({
      method: method.toLowerCase(),
      target,
      resolvedTarget,
      unresolvedVariables,
      headers,
      hasBody,
      line,
      targetStart,
      targetEnd: targetStart + target.length
    });
  }
  return requests;
}

export function getRequestAtPosition(text: string, position: Position): ParsedRequestLine | undefined {
  const requests = parseRequestLines(text);
  return requests.find((request) =>
    request.line === position.line &&
    position.character >= Math.max(0, request.targetStart - request.method.length - 1) &&
    position.character <= request.targetEnd
  ) ?? requests.find((request) => request.headers.some((header) => header.line === position.line));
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

function matchesPathTemplate(template: string, pathname: string): boolean {
  const templateParts = template.split("/");
  const requestParts = pathname.split("/");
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

export function getPathParameters(operation: ApiOperation, target: string): Map<string, string> {
  const template = operation.path.split("/");
  const actual = requestPath(target).split("/");
  const values = new Map<string, string>();
  if (template.length !== actual.length) return values;
  template.forEach((part, index) => {
    const match = /^\{([^{}]+)\}$/.exec(part);
    if (match && actual[index]) values.set(match[1]!, decodeURIComponent(actual[index]!));
  });
  return values;
}

export function completePaths(index: OpenApiIndex, prefix: string, method?: string): ApiOperation[] {
  let normalizedPrefix = prefix;
  try {
    if (/^https?:\/\//i.test(prefix)) normalizedPrefix = new URL(prefix).pathname;
  } catch {
    return [];
  }
  return index.operations.filter((operation) =>
    operation.path.startsWith(normalizedPrefix) &&
    (method === undefined || operation.method === method.toLowerCase())
  );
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
  const used = new Set(parts.slice(0, -1).map((part) => {
    const rawName = part.split("=", 1)[0] ?? "";
    try { return decodeURIComponent(rawName); } catch { return rawName; }
  }));
  return operation.parameters.filter((parameter) =>
    parameter.location === "query" && !used.has(parameter.name) && parameter.name.startsWith(current)
  );
}

export function completeHeaderParameters(operation: ApiOperation, headerPrefix: string, suppliedHeaders: string[]): ApiParameter[] {
  const currentName = headerPrefix.split(":", 1)[0]!.trim().toLowerCase();
  const used = new Set(suppliedHeaders.map((name) => name.toLowerCase()));
  if (currentName) {
    for (const parameter of operation.parameters) {
      if (parameter.name.toLowerCase().startsWith(currentName)) used.delete(parameter.name.toLowerCase());
    }
  }
  return operation.parameters.filter((parameter) =>
    parameter.location === "header" &&
    !used.has(parameter.name.toLowerCase()) &&
    parameter.name.toLowerCase().startsWith(currentName)
  );
}

export function findOperation(index: OpenApiIndex, method: string, target: string): ApiOperation | undefined {
  return getOperationsForPath(index, target).find((operation) => operation.method === method.toLowerCase());
}

export function hasPath(index: OpenApiIndex, target: string): boolean {
  return getOperationsForPath(index, target).length > 0;
}

export interface QueryParameterValueCompletion {
  parameter: ApiParameter;
  values: string[];
  valueStart: number;
}

export function completeQueryParameterValues(
  index: OpenApiIndex,
  method: string,
  targetPrefix: string
): QueryParameterValueCompletion | undefined {
  const queryStart = targetPrefix.indexOf("?");
  if (queryStart < 0) return undefined;
  const operation = getOperationsForPath(index, targetPrefix)
    .find((candidate) => candidate.method === method.toLowerCase());
  if (!operation) return undefined;
  const query = targetPrefix.slice(queryStart + 1).split("#", 1)[0] ?? "";
  const current = query.split("&").at(-1) ?? "";
  const equals = current.indexOf("=");
  if (equals < 0) return undefined;
  const rawName = current.slice(0, equals);
  let name = rawName;
  try { name = decodeURIComponent(rawName); } catch { /* keep raw name */ }
  const parameter = operation.parameters.find((candidate) =>
    candidate.location === "query" && candidate.name === name && candidate.enumValues?.length
  );
  if (!parameter?.enumValues) return undefined;
  const valuePrefix = current.slice(equals + 1);
  let decodedPrefix = valuePrefix;
  try { decodedPrefix = decodeURIComponent(valuePrefix); } catch { /* keep raw prefix */ }
  return {
    parameter,
    values: parameter.enumValues.filter((value) => value.startsWith(decodedPrefix)),
    valueStart: targetPrefix.length - valuePrefix.length
  };
}

export interface InvalidQueryParameterValue {
  parameter: ApiParameter;
  value: string;
  valueStart: number;
  valueEnd: number;
}

export function findInvalidQueryParameterValues(
  operation: ApiOperation,
  target: string
): InvalidQueryParameterValue[] {
  const queryStart = target.indexOf("?");
  if (queryStart < 0) return [];
  const query = target.slice(queryStart + 1).split("#", 1)[0] ?? "";
  const invalid: InvalidQueryParameterValue[] = [];
  let offset = queryStart + 1;
  for (const part of query.split("&")) {
    const equals = part.indexOf("=");
    if (equals >= 0) {
      const rawName = part.slice(0, equals);
      const rawValue = part.slice(equals + 1);
      let name = rawName;
      let value = rawValue;
      try { name = decodeURIComponent(rawName); } catch { /* keep raw name */ }
      try { value = decodeURIComponent(rawValue.replace(/\+/g, " ")); } catch { /* keep raw value */ }
      const parameter = operation.parameters.find((candidate) =>
        candidate.location === "query" && candidate.name === name && candidate.enumValues?.length
      );
      if (parameter?.enumValues && value !== "" && !parameter.enumValues.includes(value)) {
        invalid.push({
          parameter,
          value,
          valueStart: offset + equals + 1,
          valueEnd: offset + part.length
        });
      }
    }
    offset += part.length + 1;
  }
  return invalid;
}
