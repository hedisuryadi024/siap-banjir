import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    // NFR-06: cakupan Modul Risiko diukur terhadap target 80%.
    coverage: {
      provider: "v8",
      include: ["src/server/services/risk.service.ts", "src/lib/mesin-risiko.ts"],
      reporter: ["text", "html"],
    },
  },
});