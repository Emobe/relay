import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

// Shared flat config. Each workspace passes its own directory so type-aware
// rules resolve against that workspace's tsconfig.
export function eslintConfig(tsconfigRootDir: string) {
  return defineConfig(
    { ignores: ["dist/**", ".next/**", "coverage/**"] },
    tseslint.configs.strictTypeChecked,
    tseslint.configs.stylisticTypeChecked,
    {
      languageOptions: {
        parserOptions: { projectService: true, tsconfigRootDir },
      },
    },
  );
}
