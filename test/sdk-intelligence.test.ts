import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getSdkCompletions,
  getSdkHover,
  getSdkReferences,
  loadSdkTypeIndex,
  resolveInstalledSdkOpenApiPath
} from "../src/sdk/intelligence.js";

const temporaryDirectories: string[] = [];

async function createWorkspace(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "centralmacatuba-sdk-lsp-"));
  temporaryDirectories.push(root);
  return root;
}

async function installSdkFixture(workspace: string): Promise<void> {
  const packageRoot = path.join(workspace, "node_modules", "@centralmacatuba", "api");
  await mkdir(path.join(packageRoot, "dist"), { recursive: true });
  await mkdir(path.join(packageRoot, "openapi"), { recursive: true });
  await writeFile(path.join(packageRoot, "package.json"), JSON.stringify({
    name: "@centralmacatuba/api",
    type: "module",
    types: "./dist/index.d.ts",
    exports: {
      ".": {
        types: "./dist/index.d.ts",
        import: "./dist/index.js",
        require: "./dist/index.cjs"
      }
    }
  }));
  await writeFile(path.join(packageRoot, "dist", "index.js"), "export {};");
  await writeFile(path.join(packageRoot, "dist", "index.cjs"), "module.exports = {};");
  await writeFile(path.join(packageRoot, "openapi", "openapi.json"), JSON.stringify({
    openapi: "3.1.2",
    info: { title: "Public SDK fixture", version: "1.0.0" },
    paths: {}
  }));
  await writeFile(path.join(packageRoot, "dist", "index.d.ts"), `
    export declare class CentralMacatubaSDK {
      readonly resources: {
        avisos: {
          /** Verifica os avisos públicos. */
          verificar: () => Promise<{ ok: boolean }>;
          /** Pesquisa avisos por termo. */
          pesquisar: (query: { termo: string }) => Promise<unknown>;
        };
        tempo: {
          verificar: () => Promise<unknown>;
        };
      };
      readonly health: {
        verificar: () => Promise<unknown>;
      };
    }
  `);
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })
  ));
});

describe("public SDK declaration intelligence", () => {
  it("loads public declarations and exposes namespace and method completions", async () => {
    const workspace = await createWorkspace();
    await installSdkFixture(workspace);
    const index = await loadSdkTypeIndex(workspace);
    expect(index).toBeDefined();

    const source = `import { CentralMacatubaSDK } from "@centralmacatuba/api";
const client = new CentralMacatubaSDK();
client.resources.`;
    const completions = getSdkCompletions(index!, source, source.length);
    expect(completions.map((member) => member.name)).toEqual(["avisos", "tempo"]);

    const methodSource = `import { CentralMacatubaSDK } from "@centralmacatuba/api";
const client = new CentralMacatubaSDK();
client.resources.avisos.`;
    const methods = getSdkCompletions(index!, methodSource, methodSource.length);
    expect(methods.map((member) => member.name)).toEqual(["verificar", "pesquisar"]);
    expect(methods.every((member) => member.kind === "method")).toBe(true);

    const aliasedSource = `import { CentralMacatubaSDK as CM } from "@centralmacatuba/api";
const api = new CM();
api.resources.`;
    expect(getSdkCompletions(index!, aliasedSource, aliasedSource.length).map((member) => member.name))
      .toEqual(["avisos", "tempo"]);
  });

  it("offers partial member completions and respects lexical shadowing", async () => {
    const workspace = await createWorkspace();
    await installSdkFixture(workspace);
    const index = await loadSdkTypeIndex(workspace);
    const partial = `import { CentralMacatubaSDK } from "@centralmacatuba/api";
const client = new CentralMacatubaSDK();
client.resources.avi`;
    expect(getSdkCompletions(index!, partial, partial.length).map((member) => member.name)).toEqual(["avisos"]);

    const shadowed = `import { CentralMacatubaSDK } from "@centralmacatuba/api";
const client = new CentralMacatubaSDK();
function run(client: Record<string, unknown>) { client.resources. }`;
    expect(getSdkCompletions(index!, shadowed, shadowed.length)).toEqual([]);
  });

  it("parses JSX references as TSX and never executes a workspace TypeScript package", async () => {
    const workspace = await createWorkspace();
    await installSdkFixture(workspace);
    const marker = path.join(workspace, "typescript-executed");
    await mkdir(path.join(workspace, "node_modules", "typescript"), { recursive: true });
    await writeFile(path.join(workspace, "node_modules", "typescript", "package.json"), JSON.stringify({
      name: "typescript", version: "0.0.0", main: "index.js"
    }));
    await writeFile(path.join(workspace, "node_modules", "typescript", "index.js"),
      `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "executed"); module.exports = {};`);
    const index = await loadSdkTypeIndex(workspace);
    expect(index).toBeDefined();
    await expect(import("node:fs/promises").then(({ access }) => access(marker))).rejects.toThrow();

    const tsx = `import { CentralMacatubaSDK } from "@centralmacatuba/api";
const client = new CentralMacatubaSDK();
const view = <div>{client.resources.avisos.verificar()}</div>;`;
    const offset = tsx.indexOf("verificar") + 2;
    expect(getSdkReferences(index!, tsx, offset, "Component.tsx")).toHaveLength(1);
    const fragment = `import { CentralMacatubaSDK } from "@centralmacatuba/api";
const client = new CentralMacatubaSDK();
const view = <>{client.resources.avisos.verificar()}</>;`;
    expect(getSdkReferences(index!, fragment, fragment.indexOf("verificar") + 2, "Component.tsx")).toHaveLength(1);
  });

  it("provides method hover from declaration types and JSDoc", async () => {
    const workspace = await createWorkspace();
    await installSdkFixture(workspace);
    const index = await loadSdkTypeIndex(workspace);
    const source = `import { CentralMacatubaSDK } from "@centralmacatuba/api";
const client = new CentralMacatubaSDK();
client.resources.avisos.verificar`;
    const hoverOffset = source.lastIndexOf("verificar") + 3;
    const hover = getSdkHover(index!, source, hoverOffset);
    expect(hover).toMatchObject({
      name: "verificar",
      kind: "method",
      documentation: "Verifica os avisos públicos."
    });
    expect(hover?.type).toContain("Promise");
    expect(hover?.definition?.uri).toContain("/dist/index.d.ts");
    expect(hover?.definition?.range.start.line).toBeGreaterThanOrEqual(0);

    const referenceSource = `import { CentralMacatubaSDK } from "@centralmacatuba/api";
const client = new CentralMacatubaSDK();
const api = new CentralMacatubaSDK();
client.resources.avisos.verificar();
api.resources.avisos.verificar();
// client.resources.avisos.verificar()
const note = "client.resources.avisos.verificar";
const unrelated = { resources: { avisos: { verificar() {} } } };
unrelated.resources.avisos.verificar();
`;
    const referenceOffset = referenceSource.indexOf("verificar") + 2;
    const references = getSdkReferences(index!, referenceSource, referenceOffset);
    expect(references).toHaveLength(2);
    expect(references.map((offset) => referenceSource.slice(offset, offset + "resources.avisos.verificar".length)))
      .toEqual(["resources.avisos.verificar", "resources.avisos.verificar"]);
  });

  it("does not offer SDK completions for unrelated variables", async () => {
    const workspace = await createWorkspace();
    await installSdkFixture(workspace);
    const index = await loadSdkTypeIndex(workspace);
    const source = "const client = {}; client.";
    expect(getSdkCompletions(index!, source, source.length)).toEqual([]);
  });

  it("follows public type re-exports and ignores symlinked declarations outside the SDK", async () => {
    const workspace = await createWorkspace();
    const external = await createWorkspace();
    const packageRoot = path.join(workspace, "node_modules", "@centralmacatuba", "api");
    await mkdir(path.join(packageRoot, "dist"), { recursive: true });
    await writeFile(path.join(packageRoot, "package.json"), JSON.stringify({
      name: "@centralmacatuba/api",
      exports: { ".": { types: "./dist/public.d.ts", import: "./dist/index.js", require: "./dist/index.cjs" } }
    }));
    await writeFile(path.join(packageRoot, "dist", "index.js"), "export {};");
    await writeFile(path.join(packageRoot, "dist", "index.cjs"), "module.exports = {};");
    await writeFile(path.join(packageRoot, "dist", "public.d.ts"), 'export { CentralMacatubaSDK } from "./sdk.js";');
    await writeFile(path.join(packageRoot, "dist", "sdk.d.ts"), `
      export declare class CentralMacatubaSDK {
        readonly secret: Secret;
      }
      import type { Secret } from "./linked.js";
    `);
    const outsideTypes = path.join(external, "secret.d.ts");
    await writeFile(outsideTypes, "export interface Secret { externalSecretField: string }");
    await symlink(outsideTypes, path.join(packageRoot, "dist", "linked.d.ts"));

    const index = await loadSdkTypeIndex(workspace);
    expect(index).toBeDefined();
    const secret = index!.members.find((member) => member.name === "secret");
    expect(secret).toBeDefined();
    expect(secret!.members.map((member) => member.name)).not.toContain("externalSecretField");
  });

  it("rejects SDK declaration files that escape the installed package through symlinks", async () => {
    const workspace = await createWorkspace();
    const external = await createWorkspace();
    const packageRoot = path.join(workspace, "node_modules", "@centralmacatuba", "api");
    await mkdir(path.join(packageRoot, "dist"), { recursive: true });
    await writeFile(path.join(packageRoot, "package.json"), JSON.stringify({
      name: "@centralmacatuba/api",
      types: "./dist/index.d.ts",
      exports: { ".": { require: "./dist/index.cjs" } }
    }));
    await writeFile(path.join(packageRoot, "dist", "index.cjs"), "module.exports = {};");
    const externalTypes = path.join(external, "index.d.ts");
    await writeFile(externalTypes, "export declare class CentralMacatubaSDK {}");
    await symlink(externalTypes, path.join(packageRoot, "dist", "index.d.ts"));

    await expect(loadSdkTypeIndex(workspace)).rejects.toThrow(/inside the installed package/);
  });

  it("resolves the OpenAPI contract shipped by the installed public SDK", async () => {
    const workspace = await createWorkspace();
    await installSdkFixture(workspace);
    const contractPath = await resolveInstalledSdkOpenApiPath(workspace);
    expect(contractPath).toBe(path.join(workspace, "node_modules", "@centralmacatuba", "api", "openapi", "openapi.json"));
  });

  it("returns undefined when the installed SDK does not ship an OpenAPI contract", async () => {
    const workspace = await createWorkspace();
    await installSdkFixture(workspace);
    await rm(path.join(workspace, "node_modules", "@centralmacatuba", "api", "openapi"), { recursive: true });
    await expect(resolveInstalledSdkOpenApiPath(workspace)).resolves.toBeUndefined();
  });

  it("resolves an import-only SDK package without a CommonJS export", async () => {
    const workspace = await createWorkspace();
    const packageRoot = path.join(workspace, "node_modules", "@centralmacatuba", "api");
    await mkdir(path.join(packageRoot, "dist"), { recursive: true });
    await mkdir(path.join(packageRoot, "openapi"), { recursive: true });
    await writeFile(path.join(packageRoot, "package.json"), JSON.stringify({
      name: "@centralmacatuba/api",
      type: "module",
      exports: { ".": { import: { types: "./dist/index.d.ts", default: "./dist/index.js" } } }
    }));
    await writeFile(path.join(packageRoot, "dist", "index.js"), "export {};");
    await writeFile(path.join(packageRoot, "dist", "index.d.ts"),
      "export declare class CentralMacatubaSDK { readonly health: { verificar: () => Promise<unknown> }; }");
    await writeFile(path.join(packageRoot, "openapi", "openapi.json"),
      JSON.stringify({ openapi: "3.1.2", paths: {} }));

    await expect(resolveInstalledSdkOpenApiPath(workspace))
      .resolves.toBe(path.join(packageRoot, "openapi", "openapi.json"));
    const index = await loadSdkTypeIndex(workspace);
    expect(index?.members.map((member) => member.name)).toEqual(["health"]);
  });

  it("finds references for an intermediate namespace member", async () => {
    const workspace = await createWorkspace();
    await installSdkFixture(workspace);
    const index = await loadSdkTypeIndex(workspace);
    const source = `import { CentralMacatubaSDK } from "@centralmacatuba/api";
const client = new CentralMacatubaSDK();
client.resources.avisos.verificar();
client.resources.tempo.verificar();`;
    const offset = source.indexOf("resources") + 2;
    const references = getSdkReferences(index!, source, offset);
    expect(references).toHaveLength(2);
    expect(references.map((item) => source.slice(item, item + "resources".length)))
      .toEqual(["resources", "resources"]);
  });

  it("returns undefined when the public SDK is not installed", async () => {
    const workspace = await createWorkspace();
    await expect(loadSdkTypeIndex(workspace)).resolves.toBeUndefined();
  });
});
