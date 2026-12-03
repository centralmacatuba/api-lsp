import type { Position } from "vscode-languageserver";
import type { ApiOperation, OpenApiIndex } from "../openapi/index.js";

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

export function completePaths(index: OpenApiIndex, prefix: string): ApiOperation[] {
  return index.operations.filter((operation) => operation.path.startsWith(prefix));
}

export function findOperation(index: OpenApiIndex, method: string, target: string): ApiOperation | undefined {
  const path = target.split(/[?#]/, 1)[0] ?? target;
  return index.byPath.get(path)?.find((operation) => operation.method === method.toLowerCase());
}

export function hasPath(index: OpenApiIndex, target: string): boolean {
  const path = target.split(/[?#]/, 1)[0] ?? target;
  return index.byPath.has(path);
}
