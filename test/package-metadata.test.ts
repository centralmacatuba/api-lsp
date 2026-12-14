import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
) as { version?: string; bin?: Record<string, string> };

describe("package executables", () => {
  it("keeps the unpublished version at 0.0.0 so the minor changeset publishes 0.1.0", () => {
    expect(packageJson.version).toBe("0.0.0");
    const changeset = readFileSync(
      new URL("../.changeset/static-lsp-language-improvements.md", import.meta.url), "utf8"
    );
    expect(changeset).toContain('"@centralmacatuba/api-lsp": minor');
    const apm = readFileSync(new URL("../apm.yml", import.meta.url), "utf8");
    expect(apm).toContain("@centralmacatuba/api-lsp@0.1.0");
  });

  it("exposes the canonical command and the compatibility alias", () => {
    expect(packageJson.bin).toEqual({
      "centralmacatuba-api-lsp": "./dist/server.js",
      "cm-api-lsp": "./dist/server.js"
    });
  });
});
