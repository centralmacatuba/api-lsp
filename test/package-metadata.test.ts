import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
) as { version?: string; bin?: Record<string, string> };

describe("package executables", () => {
  it("keeps the first release intentional: 0.0.0 plus a minor changeset, then 0.1.0 or later", () => {
    const version = packageJson.version ?? "";
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    if (version === "0.0.0") {
      const changesetUrl = new URL(
        "../.changeset/static-lsp-language-improvements.md", import.meta.url
      );
      expect(existsSync(changesetUrl)).toBe(true);
      expect(readFileSync(changesetUrl, "utf8"))
        .toContain('"@centralmacatuba/api-lsp": minor');
      const apm = readFileSync(new URL("../apm.yml", import.meta.url), "utf8");
      expect(apm).toContain("@centralmacatuba/api-lsp@0.1.0");
    } else {
      const [major, minor] = version.split(".").map(Number);
      expect(major > 0 || minor >= 1).toBe(true);
    }
  });

  it("keeps .lsp.json (Open Plugins) aligned with apm.yml and the package version", () => {
    const lsp = JSON.parse(readFileSync(new URL("../.lsp.json", import.meta.url), "utf8")) as Record<string, {
      command?: string; args?: string[]; transport?: string; extensionToLanguage?: Record<string, string>;
    }>;
    const server = lsp["centralmacatuba-api-lsp"];
    expect(server?.command).toBe("npx");
    expect(server?.transport).toBe("stdio");
    const pinned = server?.args?.find((arg) => arg.startsWith("@centralmacatuba/api-lsp@"));
    expect(pinned).toMatch(/^@centralmacatuba\/api-lsp@\d+\.\d+\.\d+$/);
    expect(server?.args).toContain("--stdio");
    const apm = readFileSync(new URL("../apm.yml", import.meta.url), "utf8");
    expect(apm).toContain(pinned!);
    expect(apm).toContain(`version: ${pinned!.split("@").at(-1)}`);
    for (const [extension, language] of Object.entries(server?.extensionToLanguage ?? {})) {
      expect(apm).toContain(`"${extension}": ${language}`);
    }
    expect(Object.keys(server?.extensionToLanguage ?? {}).length).toBeGreaterThan(0);
  });

  it("exposes the canonical command and the compatibility alias", () => {
    expect(packageJson.bin).toEqual({
      "centralmacatuba-api-lsp": "./dist/server.js",
      "cm-api-lsp": "./dist/server.js"
    });
  });
});
