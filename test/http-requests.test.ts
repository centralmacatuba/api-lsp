import { describe, expect, it } from "vitest";
import { completePaths, completeQueryParameters, findOperation, getOperationsForPath, getRequestAtPosition, parseRequestLines, requestPath } from "../src/http/requests.js";
import { createOpenApiIndex } from "../src/openapi/index.js";

const index = createOpenApiIndex({
  openapi: "3.1.2",
  paths: {
    "/api/tempo/verificar": {
      get: {
        summary: "Consulta o tempo",
        parameters: [
          { name: "cidade", in: "query", required: true, description: "Nome da cidade", schema: { type: "string" } },
          { name: "uf", in: "query", schema: { type: "string", enum: ["SP", "PR"] } }
        ]
      }
    },
    "/api/jornal/pesquisar": { get: { summary: "Pesquisa o jornal" } },
    "/api/avisos/{avisoId}": {
      parameters: [{ name: "avisoId", in: "path", required: true, schema: { type: "string" } }],
      get: { summary: "Consulta um aviso" },
      delete: { summary: "Remove um aviso" }
    }
  }
});

describe("HTTP request helpers", () => {
  it("parses request lines", () => {
    expect(parseRequestLines("###\nGET /api/tempo/verificar\nPOST /api/x")).toHaveLength(2);
  });

  it("completes paths by prefix", () => {
    expect(completePaths(index, "/api/te").map((item) => item.path)).toEqual(["/api/tempo/verificar"]);
  });

  it("finds operations and request lines", () => {
    expect(findOperation(index, "GET", "/api/tempo/verificar")?.summary).toBe("Consulta o tempo");
    expect(getRequestAtPosition("GET /api/tempo/verificar", { line: 0, character: 7 })?.target)
      .toBe("/api/tempo/verificar");
  });

  it("matches OpenAPI path parameters without accepting empty segments", () => {
    expect(findOperation(index, "GET", "/api/avisos/123")?.summary).toBe("Consulta um aviso");
    expect(getOperationsForPath(index, "/api/avisos/123")).toHaveLength(2);
    expect(findOperation(index, "GET", "/api/avisos/")).toBeUndefined();
    expect(findOperation(index, "GET", "/api/avisos/123/extra")).toBeUndefined();
  });

  it("extracts paths from absolute URLs and strips query strings", () => {
    expect(requestPath("https://api.example.test/api/tempo/verificar?cidade=Macatuba"))
      .toBe("/api/tempo/verificar");
    expect(findOperation(index, "GET", "https://api.example.test/api/tempo/verificar?x=1")?.summary)
      .toBe("Consulta o tempo");
  });

  it("completes declared query parameters and omits parameters already present", () => {
    expect(completeQueryParameters(index, "GET", "/api/tempo/verificar?c").map((item) => item.name))
      .toEqual(["cidade"]);
    expect(completeQueryParameters(index, "GET", "/api/tempo/verificar?cidade=Macatuba&").map((item) => item.name))
      .toEqual(["uf"]);
    expect(completeQueryParameters(index, "GET", "/api/tempo/verificar?cidade=").map((item) => item.name))
      .toEqual([]);
  });
});
