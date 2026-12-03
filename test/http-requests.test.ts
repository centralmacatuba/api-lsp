import { describe, expect, it } from "vitest";
import { completePaths, findOperation, getRequestAtPosition, parseRequestLines } from "../src/http/requests.js";
import { createOpenApiIndex } from "../src/openapi/index.js";

const index = createOpenApiIndex({
  openapi: "3.1.2",
  paths: {
    "/api/tempo/verificar": { get: { summary: "Consulta o tempo" } },
    "/api/jornal/pesquisar": { get: { summary: "Pesquisa o jornal" } }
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
});
