import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOpenApiIndex,
  loadOpenApiIndex,
  resolveInstalledSdkOpenApiPath,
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
          head: { description: "Health check" }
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
          get: {}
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
    })).toThrow(/External parameter reference/);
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
    await writeFile(yamlPath, "openapi: 3.1.2\npaths:\n  /health:\n    get:\n      summary: Health\n");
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
    await expect(resolveWorkspaceFile(workspace, "openapi/openapi.json"))
      .resolves.toBe(path.join(workspace, "openapi", "openapi.json"));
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

describe("resolveInstalledSdkOpenApiPath", () => {
  it("finds the OpenAPI file shipped inside the installed SDK package", async () => {
    const workspace = await createWorkspace();
    const packageRoot = path.join(workspace, "node_modules", "@centralmacatuba", "api");
    await mkdir(path.join(packageRoot, "dist"), { recursive: true });
    await mkdir(path.join(packageRoot, "openapi"), { recursive: true });
    await writeFile(path.join(packageRoot, "package.json"), JSON.stringify({
      name: "@centralmacatuba/api",
      exports: {
        ".": {
          require: "./dist/index.cjs",
          import: "./dist/index.js"
        }
      }
    }));
    await writeFile(path.join(packageRoot, "dist", "index.cjs"), "module.exports = {};");
    const contractPath = path.join(packageRoot, "openapi", "openapi.json");
    await writeFile(contractPath, JSON.stringify({ openapi: "3.1.2", paths: {} }));

    await expect(resolveInstalledSdkOpenApiPath(workspace)).resolves.toBe(contractPath);
  });

  it("returns undefined when the SDK is not installed", async () => {
    const workspace = await createWorkspace();
    await expect(resolveInstalledSdkOpenApiPath(workspace)).resolves.toBeUndefined();
  });

  it("does not follow an SDK OpenAPI symlink outside the installed package", async () => {
    const workspace = await createWorkspace();
    const external = await createWorkspace();
    const packageRoot = path.join(workspace, "node_modules", "@centralmacatuba", "api");
    await mkdir(path.join(packageRoot, "dist"), { recursive: true });
    await mkdir(path.join(packageRoot, "openapi"), { recursive: true });
    await writeFile(path.join(packageRoot, "package.json"), JSON.stringify({
      name: "@centralmacatuba/api",
      exports: { ".": { require: "./dist/index.cjs" } }
    }));
    await writeFile(path.join(packageRoot, "dist", "index.cjs"), "module.exports = {};");
    const outsideContract = path.join(external, "openapi.json");
    await writeFile(outsideContract, JSON.stringify({ openapi: "3.1.2", paths: {} }));
    await symlink(outsideContract, path.join(packageRoot, "openapi", "openapi.json"));

    await expect(resolveInstalledSdkOpenApiPath(workspace)).resolves.toBeUndefined();
  });

  it("returns undefined when the installed SDK does not ship its OpenAPI file", async () => {
    const workspace = await createWorkspace();
    const packageRoot = path.join(workspace, "node_modules", "@centralmacatuba", "api");
    await mkdir(path.join(packageRoot, "dist"), { recursive: true });
    await writeFile(path.join(packageRoot, "package.json"), JSON.stringify({
      name: "@centralmacatuba/api",
      exports: { ".": { require: "./dist/index.cjs" } }
    }));
    await writeFile(path.join(packageRoot, "dist", "index.cjs"), "module.exports = {};");
    await expect(resolveInstalledSdkOpenApiPath(workspace)).resolves.toBeUndefined();
  });
});
