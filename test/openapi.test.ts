import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOpenApiIndex,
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
