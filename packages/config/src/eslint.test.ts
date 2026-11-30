import { describe, expect, test } from "bun:test";
import { ESLint } from "eslint";
import { eslintConfig } from "./eslint.ts";

const root = new URL("..", import.meta.url).pathname;

function lint(code: string) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: eslintConfig(root),
  });
  return eslint.lintText(code, { filePath: `${root}src/eslint.test.ts` });
}

describe("shared ESLint config", () => {
  test("rejects explicit any", async () => {
    const [result] = await lint("export const value: any = 1;\n");
    const rules = result?.messages.map((m) => m.ruleId);
    expect(rules).toContain("@typescript-eslint/no-explicit-any");
  });

  test("accepts strictly typed code", async () => {
    const [result] = await lint("export const value = 1;\n");
    expect(result?.messages.filter((m) => m.severity === 2)).toEqual([]);
  });
});
