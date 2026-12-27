import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

interface JsonRpcMessage {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

function createMessageReader(stream: NodeJS.ReadableStream, getStderr: () => string) {
  let buffer = Buffer.alloc(0);
  const messages: JsonRpcMessage[] = [];
  const waiters: Array<{
    predicate: (message: JsonRpcMessage) => boolean;
    resolve: (message: JsonRpcMessage) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  stream.on("data", (chunk: Buffer | string) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    while (true) {
      const separator = buffer.indexOf("\r\n\r\n");
      if (separator < 0) break;
      const header = buffer.subarray(0, separator).toString("ascii");
      const length = Number(/Content-Length:\s*(\d+)/i.exec(header)?.[1]);
      if (!Number.isFinite(length) || length < 0) {
        buffer = buffer.subarray(separator + 4);
        continue;
      }
      const bodyStart = separator + 4;
      if (buffer.length < bodyStart + length) break;
      const body = buffer.subarray(bodyStart, bodyStart + length).toString("utf8");
      buffer = buffer.subarray(bodyStart + length);
      const message = JSON.parse(body) as JsonRpcMessage;
      const waiterIndex = waiters.findIndex((waiter) => waiter.predicate(message));
      if (waiterIndex >= 0) {
        const [waiter] = waiters.splice(waiterIndex, 1);
        clearTimeout(waiter!.timer);
        waiter!.resolve(message);
      } else {
        messages.push(message);
      }
    }
  });

  return {
    waitFor(predicate: (message: JsonRpcMessage) => boolean, timeoutMs = 5_000): Promise<JsonRpcMessage> {
      const existingIndex = messages.findIndex(predicate);
      if (existingIndex >= 0) return Promise.resolve(messages.splice(existingIndex, 1)[0]!);
      return new Promise((resolve, reject) => {
        const waiter = {
          predicate,
          resolve,
          reject,
          timer: setTimeout(() => {
            const index = waiters.indexOf(waiter);
            if (index >= 0) waiters.splice(index, 1);
            reject(new Error(`Timed out waiting for LSP message. stderr: ${getStderr()}`));
          }, timeoutMs)
        };
        waiters.push(waiter);
      });
    }
  };
}

function send(process: ReturnType<typeof spawn>, message: JsonRpcMessage): void {
  const body = JSON.stringify({ jsonrpc: "2.0", ...message });
  process.stdin!.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
}

describe("LSP stdio integration", () => {
  let workspace: string | undefined;

  afterEach(async () => {
    if (workspace) await rm(workspace, { recursive: true, force: true });
    workspace = undefined;
  });

  it("initializes, publishes OpenAPI diagnostics, provides document symbols and shuts down", async () => {
    workspace = await mkdtemp(path.join(os.tmpdir(), "cm-api-lsp-integration-"));
    await writeFile(path.join(workspace, "openapi.json"), JSON.stringify({
      openapi: "3.1.2",
      paths: {
        "/items": {
          get: {
            summary: "Lista itens",
            parameters: [
              { name: "limit", in: "query", required: true, schema: { type: "integer" } },
              { name: "X-CM-Client-Id", in: "header", required: true, schema: { type: "string" } }
            ],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: { type: "object", properties: { name: { type: "string" } } }
                }
              }
            },
            responses: { "200": { description: "OK" } }
          }
        }
      }
    }));

    const serverPath = path.join(process.cwd(), "dist", "server.js");
    const child = spawn(process.execPath, [serverPath, "--stdio"], { stdio: ["pipe", "pipe", "pipe"] });
    if (!child.stdin || !child.stdout) throw new Error("LSP process pipes were not created.");
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
    const reader = createMessageReader(child.stdout, () => stderr);

    try {
      send(child, {
        id: 1,
        method: "initialize",
        params: {
          processId: process.pid,
          rootUri: pathToFileURL(workspace).toString(),
          capabilities: {},
          initializationOptions: { openapiPath: "openapi.json", debug: true }
        }
      });
      const initialized = await reader.waitFor((message) => message.id === 1);
      expect(initialized.error).toBeUndefined();
      expect(initialized.result).toBeDefined();

      send(child, { method: "initialized", params: {} });
      const debugMessage = await reader.waitFor((message) => {
        if (message.method !== "window/logMessage") return false;
        const params = message.params as { message?: string };
        return params.message?.includes("[centralmacatuba-api-lsp:debug] Contract loaded: 1 operation(s)") === true;
      });
      expect(debugMessage.params).toBeDefined();
      const documentUri = pathToFileURL(path.join(workspace, "requests.http")).toString();
      send(child, {
        method: "textDocument/didOpen",
        params: {
          textDocument: {
            uri: documentUri,
            languageId: "http",
            version: 1,
            text: "GET /missing\nGET /items\nGET /items\nX-CM-Client-Id: value\nG /\n"
          }
        }
      });

      const diagnosticsMessage = await reader.waitFor((message) => {
        if (message.method !== "textDocument/publishDiagnostics") return false;
        const params = message.params as { diagnostics?: unknown[] };
        return (params.diagnostics?.length ?? 0) >= 2;
      });
      const diagnostics = (diagnosticsMessage.params as { diagnostics: Array<{ message: string }> }).diagnostics;
      expect(diagnostics.some((item) => item.message.includes("não existe"))).toBe(true);
      expect(diagnostics.some((item) => item.message.includes("parâmetro de query obrigatório 'limit'"))).toBe(true);
      expect(diagnostics.some((item) => item.message.includes("header obrigatório 'X-CM-Client-Id'"))).toBe(true);
      expect(diagnostics.some((item) => item.message.includes("corpo da requisição é obrigatório"))).toBe(true);

      await writeFile(path.join(workspace, "openapi.json"), JSON.stringify({
        openapi: "3.1.2",
        paths: { "/replacement": { get: { responses: { "200": { description: "OK" } } } } }
      }));
      const reloadedDiagnostics = await reader.waitFor((message) => {
        if (message.method !== "textDocument/publishDiagnostics") return false;
        const params = message.params as { uri?: string; diagnostics?: Array<{ message: string; range: { start: { line: number } } }> };
        return params.uri === documentUri &&
          params.diagnostics?.some((item) => item.range.start.line === 1 && item.message.includes("não existe")) === true;
      }, 5_000);
      expect(reloadedDiagnostics.params).toBeDefined();

      send(child, {
        id: 4,
        method: "textDocument/completion",
        params: { textDocument: { uri: documentUri }, position: { line: 3, character: 20 } }
      });
      const valueCompletion = await reader.waitFor((message) => message.id === 4);
      expect(valueCompletion.result).toEqual([]);

      send(child, {
        id: 5,
        method: "textDocument/completion",
        params: { textDocument: { uri: documentUri }, position: { line: 4, character: 1 } }
      });
      const methodCompletion = await reader.waitFor((message) => message.id === 5);
      expect(methodCompletion.result).toMatchObject([{ label: "GET" }]);

      send(child, {
        id: 2,
        method: "textDocument/documentSymbol",
        params: { textDocument: { uri: documentUri } }
      });
      const symbolsMessage = await reader.waitFor((message) => message.id === 2);
      expect(symbolsMessage.result).toMatchObject([
        { name: "GET /missing" },
        { name: "GET /items" },
        { name: "GET /items" }
      ]);

      const variableDocumentUri = pathToFileURL(path.join(workspace, "variable.http")).toString();
      send(child, {
        method: "textDocument/didOpen",
        params: {
          textDocument: {
            uri: variableDocumentUri,
            languageId: "http",
            version: 1,
            text: "@baseUrl = https://api.example.test\nGET {{baseUrl}}/repl"
          }
        }
      });
      send(child, {
        id: 6,
        method: "textDocument/completion",
        params: { textDocument: { uri: variableDocumentUri }, position: { line: 1, character: 20 } }
      });
      const variableCompletion = await reader.waitFor((message) => message.id === 6);
      expect(variableCompletion.result).toMatchObject([{
        label: "/replacement",
        detail: "GET",
        textEdit: {
          range: { start: { line: 1, character: 15 }, end: { line: 1, character: 20 } },
          newText: "/replacement"
        }
      }]);

      send(child, { id: 3, method: "shutdown", params: null });
      const shutdown = await reader.waitFor((message) => message.id === 3);
      expect(shutdown.error).toBeUndefined();
      const exitPromise = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`LSP process did not exit. stderr: ${stderr}`)), 5_000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
      send(child, { method: "exit" });
      await exitPromise;
    } finally {
      if (!child.killed) child.kill();
    }
  }, 15_000);
});
