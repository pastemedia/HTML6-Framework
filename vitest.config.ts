import { defineConfig } from "vitest/config";
import path from "node:path";

const root = path.resolve(__dirname);

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    testTimeout: 120_000,
    hookTimeout: 60_000,
    include: ["tests/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"]
  },
  resolve: {
    alias: {
      "@omega/html6": path.join(root, "packages/core/src/index.ts"),
      "@omega/html6-ir": path.join(root, "packages/ir/src/index.ts"),
      "@omega/html6-components": path.join(root, "packages/components/src/index.ts"),
      "@omega/html6-utilities": path.join(root, "packages/utilities/src/index.ts"),
      "@omega/html6-themes": path.join(root, "packages/themes/src/index.ts"),
      "@omega/html6-compiler": path.join(root, "packages/compiler/src/index.ts"),
      "@omega/html6-timeline": path.join(root, "packages/timeline/src/index.ts"),
      "@omega/html6-camera": path.join(root, "packages/camera/src/index.ts"),
      "@omega/html6-actors": path.join(root, "packages/actors/src/index.ts"),
      "@omega/html6-audio": path.join(root, "packages/audio/src/index.ts"),
      "@omega/html6-assets": path.join(root, "packages/assets/src/index.ts"),
      "@omega/html6-compositor": path.join(root, "packages/compositor/src/index.ts"),
      "@omega/html6-renderer-three": path.join(root, "packages/renderer-three/src/index.ts"),
      "@omega/html6-ai-sdk": path.join(root, "packages/ai-sdk/src/index.ts"),
      "@omega/html6-aiv": path.join(root, "packages/aiv/src/index.ts"),
      "@omega/html6-exporter": path.join(root, "packages/exporter/src/index.ts"),
      "@omega/html6-cli": path.join(root, "packages/cli/src/index.ts"),
      "@omega/html6-mcp": path.join(root, "packages/mcp/src/index.ts")
    }
  }
});
