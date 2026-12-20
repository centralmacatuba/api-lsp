import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseRequestLines, getPathParameters, findOperation, completeHeaderParameters } from "../src/http/requests.js";
import {
  createOpenApiIndex,
  loadOpenApiIndex,
  resolveWorkspaceFile
} from "../src/openapi/index.js";

const temporaryDirectories: string[] = [];

async function createWorkspace(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "centralmacatuba-api-lsp-"));
  temporaryDirectories.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })
  ));
});

describe("createOpenApiIndex", () => {
  it("indexes HTTP operations, documentation, tags, deprecation and responses", () => {
    const index = createOpenApiIndex({
      openapi: "3.1.2",
      paths: {
        "/api/weather": {
          get: {
            summary: "Consulta o tempo",
            operationId: "weather_get",
            tags: ["weather"],
            deprecated: true,
            responses: { "200": { description: "OK" }, "404": { description: "Not found" } }
          },
          head: { description: "Health check", responses: { "200": { description: "OK" } } }
        }
      }
    });
    expect(index.operations).toHaveLength(2);
    expect(index.byPath.get("/api/weather")?.[0]).toMatchObject({
      method: "get",
      summary: "Consulta o tempo",
      tags: ["weather"],
      deprecated: true,
      responseStatuses: ["200", "404"]
    });
  });

  it("rejects documents without a valid OpenAPI 3.x version and paths object", () => {
    expect(() => createOpenApiIndex({ swagger: "2.0", paths: {} })).toThrow(/OpenAPI 3/);
    expect(() => createOpenApiIndex({ openapi: "3.x", paths: {} })).toThrow(/OpenAPI 3/);
    expect(() => createOpenApiIndex({ openapi: "3.1.2" })).toThrow(/paths/);
  });

  it("rejects malformed paths and undeclared or non-required path parameters", () => {
    expect(() => createOpenApiIndex({
      openapi: "3.1.2",
      paths: { "api/items": { get: {} } }
    })).toThrow(/must start with/);

    expect(() => createOpenApiIndex({
      openapi: "3.1.2",
      paths: { "/api/items/{itemId}": { get: {} } }
    })).toThrow(/path parameter 'itemId'/);

    expect(() => createOpenApiIndex({
      openapi: "3.1.2",
      paths: {
        "/api/items/{itemId}": {
          parameters: [{ name: "itemId", in: "path", required: false }],
          get: {}
        }
      }
    })).toThrow(/path parameter 'itemId'/);

    expect(() => createOpenApiIndex({
      openapi: "3.1.2",
      paths: { "/api/items/{itemId": { get: {} } }
    })).toThrow(/malformed path parameter braces/);
  });

  it("resolves local parameter references and rejects external references", () => {
    const index = createOpenApiIndex({
      openapi: "3.1.2",
      components: {
        parameters: {
          ItemId: {
            name: "itemId",
            in: "path",
            required: true,
            description: "Identificador do item",
            schema: { type: "string" }
          }
        }
      },
      paths: {
        "/api/items/{itemId}": {
          parameters: [{ $ref: "#/components/parameters/ItemId" }],
          get: { responses: { "200": { description: "OK" } } }
        }
      }
    });
    expect(index.operations[0]?.parameters[0]).toMatchObject({
      name: "itemId",
      location: "path",
      required: true,
      description: "Identificador do item"
    });

    expect(() => createOpenApiIndex({
      openapi: "3.1.2",
      paths: { "/api/items": { get: { parameters: [{ $ref: "https://example.test/parameters.json#/Limit" }] } } }
    })).toThrow(/External component reference/);
  });

  it("rejects missing responses and duplicate parameters in one parameter list", () => {
    expect(() => createOpenApiIndex({ openapi: "3.1.2", paths: { "/items": { get: {} } } }))
      .toThrow(/non-empty 'responses' object/);
    expect(() => createOpenApiIndex({
      openapi: "3.1.2",
      paths: { "/items": { get: {
        parameters: [
          { name: "limit", in: "query" },
          { name: "limit", in: "query" }
        ],
        responses: { "200": { description: "OK" } }
      } } }
    })).toThrow(/duplicate parameter/);
  });

  it("rejects local references that traverse the prototype chain", () => {
    for (const reference of ["#/components/parameters/constructor", "#/components/__proto__/polluted", "#/constructor/prototype"]) {
      expect(() => createOpenApiIndex({
        openapi: "3.1.2",
        components: { parameters: {} },
        paths: { "/items": { get: { parameters: [{ $ref: reference }], responses: { "200": { description: "OK" } } } } }
      })).toThrow(/could not be resolved/);
    }
  });

  it("preserves case for query, path and cookie duplicates but not headers", () => {
    const index = createOpenApiIndex({
      openapi: "3.1.2",
      paths: { "/items": { get: {
        parameters: [
          { name: "limit", in: "query" },
          { name: "Limit", in: "query" },
          { name: "session", in: "cookie" },
          { name: "Session", in: "cookie" }
        ],
        responses: { "200": { description: "OK" } }
      } } }
    });
    expect(index.operations[0]?.parameters).toHaveLength(4);
    expect(() => createOpenApiIndex({
      openapi: "3.1.2",
      paths: { "/items": { get: {
        parameters: [
          { name: "X-Client-Id", in: "header" },
          { name: "x-client-id", in: "header" }
        ],
        responses: { "200": { description: "OK" } }
      } } }
    })).toThrow(/duplicate parameter/);
  });

  it("resolves encoded local references and referenced path items", () => {
    const index = createOpenApiIndex({
      openapi: "3.1.2",
      components: {
        pathItems: {
          "items list": {
            get: { responses: { "200": { description: "OK" } } }
          }
        },
        parameters: {
          "client id": { name: "X-CM-Client-Id", in: "header", required: true }
        }
      },
      paths: {
        "/items": { $ref: "#/components/pathItems/items%20list" },
        "/secure": {
          get: {
            parameters: [{ $ref: "#/components/parameters/client%20id" }],
            responses: { "200": { description: "OK" } }
          }
        }
      }
    });
    expect(findOperation(index, "get", "/items")).toBeDefined();
    expect(findOperation(index, "get", "/secure")?.parameters[0]?.name).toBe("X-CM-Client-Id");
  });

  it("includes referenced examples, nested fields and allOf properties in schema summaries", () => {
    const index = createOpenApiIndex({
      openapi: "3.1.2",
      components: {
        examples: { ItemExample: { value: { profile: { name: "Ana" } } } },
        schemas: {
          Profile: { type: "object", required: ["name"], properties: { name: { type: "string" } } },
          Item: { allOf: [
            { type: "object", required: ["id"], properties: { id: { type: "string" } } },
            { type: "object", properties: { profile: { $ref: "#/components/schemas/Profile" } } }
          ] }
        }
      },
      paths: {
        "/items": {
          get: {
            responses: { "200": {
              description: "OK",
              content: { "application/json": {
                schema: { $ref: "#/components/schemas/Item" },
                examples: { sample: { $ref: "#/components/examples/ItemExample" } }
              } }
            } }
          }
        }
      }
    });
    const content = findOperation(index, "get", "/items")!.responses[0]!.content[0]!;
    expect(content.example).toEqual({ profile: { name: "Ana" } });
    expect(content.schema?.properties).toMatchObject([
      { name: "id", required: true },
      { name: "profile", properties: [{ name: "name", required: true }] }
    ]);
  });

  it("rejects invalid HTTP header parameter names", () => {
    expect(() => createOpenApiIndex({
      openapi: "3.1.2",
      paths: { "/items": { get: {
        parameters: [{ name: "X-Test\r\nInjected: yes", in: "header" }],
        responses: { "200": { description: "OK" } }
      } } }
    })).toThrow(/valid HTTP field name/);
  });

  it("rejects malformed parameter definitions", () => {
    expect(() => createOpenApiIndex({
      openapi: "3.1.2",
      paths: { "/api/items": { get: { parameters: "invalid" } } }
    })).toThrow(/must be an array/);
  });
});

describe("loadOpenApiIndex", () => {
  it("loads YAML contracts and rejects files above the size limit", async () => {
    const workspace = await createWorkspace();
    const yamlPath = path.join(workspace, "openapi.yaml");
    await writeFile(yamlPath, "openapi: 3.1.2\npaths:\n  /health:\n    get:\n      summary: Health\n      responses:\n        \"200\":\n          description: OK\n");
    await expect(loadOpenApiIndex(yamlPath)).resolves.toMatchObject({
      version: "3.1.2",
      operations: [{ path: "/health", method: "get", summary: "Health" }]
    });

    const oversizedPath = path.join(workspace, "oversized.json");
    await writeFile(oversizedPath, " ".repeat(10 * 1024 * 1024 + 1));
    await expect(loadOpenApiIndex(oversizedPath)).rejects.toThrow(/size limit/);
  });
});

describe("resolveWorkspaceFile", () => {
  it("allows workspace-relative paths and rejects lexical traversal", async () => {
    const workspace = await createWorkspace();
    await expect(resolveWorkspaceFile(workspace, "spec/openapi.json"))
      .resolves.toBe(path.join(workspace, "spec", "openapi.json"));
    await expect(resolveWorkspaceFile(workspace, "../outside.json"))
      .rejects.toThrow(/inside the workspace/);
  });

  it("rejects a symlink that escapes the workspace", async () => {
    const workspace = await createWorkspace();
    const outside = await createWorkspace();
    const outsideFile = path.join(outside, "private.json");
    await writeFile(outsideFile, "{}");
    await symlink(outsideFile, path.join(workspace, "linked.json"));
    await expect(resolveWorkspaceFile(workspace, "linked.json"))
      .rejects.toThrow(/symbolic links/);
  });
});


describe("HTTP request parsing and schema indexing", () => {
  it("resolves .http variables and collects headers and request bodies", () => {
    const requests = parseRequestLines(`@baseUrl = https://api.example.test
@itemId = 42

GET {{baseUrl}}/items/{{itemId}}
X-Request-Id: abc
Accept: application/json

{"name":"test"}
`);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: "get",
      resolvedTarget: "https://api.example.test/items/42",
      unresolvedVariables: [],
      headers: [{ name: "X-Request-Id" }, { name: "Accept" }],
      hasBody: true
    });
    expect(parseRequestLines("GET {{unknown}}/items\\n")[0]?.unresolvedVariables).toEqual(["unknown"]);
  });

  it("indexes request body and response schemas and resolves path parameter values", () => {
    const index = createOpenApiIndex({
      openapi: "3.1.2",
      paths: {
        "/items/{itemId}": {
          parameters: [{ name: "itemId", in: "path", required: true, schema: { type: "string" } }],
          get: {
            requestBody: {
              required: true,
              content: { "application/json": { schema: {
                type: "object",
                required: ["name"],
                properties: { name: { type: "string", description: "Nome" }, active: { type: "boolean" } },
                example: { name: "Exemplo" }
              } } }
            },
            responses: {
              "200": {
                description: "OK",
                content: {
                  "application/json": {
                    schema: { type: "object", properties: { id: { type: "string" } } }
                  }
                }
              }
            }
          }
        }
      }
    });
    const operation = findOperation(index, "get", "/items/abc")!;
    expect(operation.requestBody?.required).toBe(true);
    expect(operation.requestBody?.content[0]?.schema?.properties).toMatchObject([
      { name: "name", required: true, type: "string", description: "Nome" },
      { name: "active", required: false, type: "boolean" }
    ]);
    expect(operation.responses[0]?.content[0]?.schema?.properties[0]).toMatchObject({ name: "id", type: "string" });
    expect([...getPathParameters(operation, "/items/abc")]).toEqual([["itemId", "abc"]]);
  });

  it("resolves local requestBody, schema and response references", () => {
    const index = createOpenApiIndex({
      openapi: "3.1.2",
      components: {
        schemas: {
          ItemId: { type: "string", format: "uuid" },
          Item: { type: "object", properties: { id: { $ref: "#/components/schemas/ItemId" } } }
        },
        requestBodies: {
          CreateItem: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/Item" } } }
          }
        },
        responses: {
          ItemResponse: {
            description: "Item response",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Item" } } }
          }
        }
      },
      paths: {
        "/items": {
          post: {
            requestBody: { $ref: "#/components/requestBodies/CreateItem" },
            responses: { "201": { $ref: "#/components/responses/ItemResponse" } }
          }
        }
      }
    });
    const operation = findOperation(index, "post", "/items")!;
    expect(operation.requestBody?.required).toBe(true);
    expect(operation.requestBody?.content[0]?.schema?.properties[0]?.name).toBe("id");
    expect(operation.responses[0]?.description).toBe("Item response");
    expect(operation.responses[0]?.content[0]?.schema?.properties[0]?.name).toBe("id");
  });

  it("suggests a required header even when completing its own partial name", () => {
    const index = createOpenApiIndex({
      openapi: "3.1.2",
      paths: {
        "/items": {
          get: {
            parameters: [{ name: "X-CM-Client-Id", in: "header", required: true }],
            responses: { "200": { description: "OK" } }
          }
        }
      }
    });
    const operation = findOperation(index, "get", "/items")!;
    expect(completeHeaderParameters(operation, "X-CM-", ["X-CM-Client-Id"]).map((item) => item.name))
      .toEqual(["X-CM-Client-Id"]);
  });
  it("summarizes oneOf response variants such as calendario json and url", () => {
    const index = createOpenApiIndex({
      openapi: "3.1.2",
      paths: {
        "/api/calendario/gerar": {
          get: {
            parameters: [
              { name: "retorno", in: "query", schema: { type: "string", enum: ["blob", "url"] } }
            ],
            responses: {
              "200": {
                description: "OK",
                content: {
                  "application/json": {
                    schema: {
                      oneOf: [
                        {
                          type: "object",
                          required: ["ano", "meses"],
                          properties: { ano: { type: "integer" }, meses: { type: "object" } }
                        },
                        {
                          type: "object",
                          required: ["ano", "formato", "url"],
                          properties: {
                            ano: { type: "integer" },
                            formato: { type: "string", enum: ["pdf", "png"] },
                            url: { type: "string", format: "uri" }
                          }
                        }
                      ]
                    }
                  }
                }
              }
            }
          }
        }
      }
    });
    const operation = findOperation(index, "get", "/api/calendario/gerar")!;
    expect(operation.parameters[0]?.enumValues).toEqual(["blob", "url"]);
    const variants = operation.responses[0]?.content[0]?.schema?.variants;
    expect(variants?.map((variant) => variant.properties.map((property) => property.name)))
      .toEqual([["ano", "meses"], ["ano", "formato", "url"]]);
    expect(variants?.[1]?.requiredProperties).toEqual(["ano", "formato", "url"]);
  });
});
