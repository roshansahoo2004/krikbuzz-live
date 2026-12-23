import js from "@eslint/js";
import ts from "typescript-eslint";
export default [
  { ignores: ["**/dist/**", "**/coverage/**", "**/generated/**"] },
  js.configs.recommended,
  ...ts.configs.recommended,
];
