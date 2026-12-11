import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
) as { bin?: Record<string, string> };

describe("package executables", () => {
  it("exposes the canonical command and the compatibility alias", () => {
    expect(packageJson.bin).toEqual({
      "centralmacatuba-api-lsp": "./dist/server.js",
      "cm-api-lsp": "./dist/server.js"
    });
  });
});
