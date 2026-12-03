import { describe, expect, it } from "vitest";
import { createOpenApiIndex, resolveWorkspaceFile } from "../src/openapi/index.js";

describe("createOpenApiIndex", () => {
  it("indexes public HTTP operations and their documentation", () => {
    const index = createOpenApiIndex({
      openapi: "3.1.2",
      paths: {
        "/api/tempo/verificar": {
          get: { summary: "Consulta o tempo", operationId: "tempo_verificar" },
          head: { description: "Health check" }
        }
      }
    });
    expect(index.operations).toHaveLength(2);
    expect(index.byPath.get("/api/tempo/verificar")?.[0]).toMatchObject({
      method: "get",
      summary: "Consulta o tempo"
    });
  });

  it("rejects documents without an OpenAPI 3.x paths object", () => {
    expect(() => createOpenApiIndex({ swagger: "2.0", paths: {} })).toThrow(/OpenAPI 3/);
    expect(() => createOpenApiIndex({ openapi: "3.1.2" })).toThrow(/paths/);
  });

  it("prevents configured contract paths from escaping the workspace", () => {
    expect(resolveWorkspaceFile("/workspace", "openapi/openapi.json"))
      .toBe("/workspace/openapi/openapi.json");
    expect(() => resolveWorkspaceFile("/workspace", "../outside.json")).toThrow(/inside the workspace/);
  });
});
