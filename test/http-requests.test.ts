import { describe, expect, it } from "vitest";
import { completePaths, completeQueryParameters, completeQueryParameterValues, findInvalidQueryParameterValues, findOperation, getOperationsForPath, getRequestAtPosition, parseRequestLines, requestPath } from "../src/http/requests.js";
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
        ],
        responses: { "200": { description: "OK" } }
      }
    },
    "/api/jornal/pesquisar": { get: { summary: "Pesquisa o jornal", responses: { "200": { description: "OK" } } } },
    "/api/calendario/gerar": {
      get: {
        summary: "gerar",
        parameters: [
          { name: "ano", in: "query", schema: { type: "integer" } },
          { name: "formato", in: "query", schema: { type: "string", enum: ["json", "pdf", "png"] } },
          {
            name: "retorno", in: "query",
            description: "Somente para formato=pdf ou png: blob devolve o arquivo; url devolve JSON com ano, formato e url.",
            schema: { type: "string", enum: ["blob", "url"] }
          }
        ],
        responses: { "200": { description: "OK" } }
      }
    },
    "/api/avisos/{avisoId}": {
      parameters: [{ name: "avisoId", in: "path", required: true, schema: { type: "string" } }],
      get: { summary: "Consulta um aviso", responses: { "200": { description: "OK" } } },
      delete: { summary: "Remove um aviso", responses: { "204": { description: "No Content" } } }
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

  it("ignores ordinary body lines that are not HTTP methods", () => {
    const requests = parseRequestLines("POST /items\n\nname is required\nthis is plain text");
    expect(requests).toHaveLength(1);
    expect(getRequestAtPosition("POST /items\n\nname is required", { line: 2, character: 4 })).toBeUndefined();
  });

  it("recognizes method-token positions for completion", () => {
    expect(getRequestAtPosition("GET /items", { line: 0, character: 1 })?.method).toBe("get");
  });

  it("normalizes absolute URL prefixes and percent-decodes used query keys", () => {
    expect(completePaths(index, "https://api.example.test/api/te").map((item) => item.path))
      .toEqual(["/api/tempo/verificar"]);
    expect(completeQueryParameters(index, "GET", "/api/tempo/verificar?%63idade=Macatuba&").map((item) => item.name))
      .toEqual(["uf"]);
  });

  it("does not treat separators or comments as a request body", () => {
    const separated = parseRequestLines("POST /items\nContent-Type: application/json\n\n###\nGET /api/tempo/verificar");
    expect(separated[0]?.hasBody).toBe(false);
    const commented = parseRequestLines("POST /items\n\n# sem corpo\n// tambem nao\n### proxima\nGET /api/tempo/verificar");
    expect(commented[0]?.hasBody).toBe(false);
    const withBody = parseRequestLines("POST /items\n\n# comentario\n{\"name\": \"x\"}\n###\nGET /api/tempo/verificar");
    expect(withBody[0]?.hasBody).toBe(true);
  });

  it("filters path completions by the typed method", () => {
    expect(completePaths(index, "/api/avisos/", "delete").map((item) => item.method)).toEqual(["delete"]);
    expect(completePaths(index, "/api/avisos/")).toHaveLength(2);
  });

  it("completes enum values for query parameters such as calendario retorno", () => {
    expect(completeQueryParameterValues(index, "GET", "/api/calendario/gerar?formato=pdf&retorno=")?.values)
      .toEqual(["blob", "url"]);
    expect(completeQueryParameterValues(index, "GET", "/api/calendario/gerar?retorno=u")?.values)
      .toEqual(["url"]);
    expect(completeQueryParameterValues(index, "GET", "/api/calendario/gerar?formato=p")?.values)
      .toEqual(["pdf", "png"]);
    expect(completeQueryParameterValues(index, "GET", "/api/calendario/gerar?ano=202") ).toBeUndefined();
    expect(completeQueryParameterValues(index, "GET", "/api/calendario/gerar?ret") ).toBeUndefined();
    const completion = completeQueryParameterValues(index, "GET", "/api/calendario/gerar?retorno=u");
    expect(completion?.parameter.name).toBe("retorno");
    expect("/api/calendario/gerar?retorno=u".slice(completion?.valueStart)).toBe("u");
  });

  it("flags query parameter values outside the declared enum", () => {
    const operation = findOperation(index, "GET", "/api/calendario/gerar")!;
    expect(findInvalidQueryParameterValues(operation, "/api/calendario/gerar?formato=pdf&retorno=url"))
      .toEqual([]);
    const invalid = findInvalidQueryParameterValues(operation, "/api/calendario/gerar?retorno=arquivo&formato=docx");
    expect(invalid.map((item) => [item.parameter.name, item.value]))
      .toEqual([["retorno", "arquivo"], ["formato", "docx"]]);
    const target = "/api/calendario/gerar?retorno=arquivo";
    expect(target.slice(invalid[0]!.valueStart, invalid[0]!.valueEnd)).toBe("arquivo");
    expect(findInvalidQueryParameterValues(operation, "/api/calendario/gerar?retorno=")).toEqual([]);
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
