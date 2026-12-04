import type { E2EConfig } from "e2e";
import { web } from "@e2e-dev/web";

const targetUrl = process.env.E2E_APP_URL || process.env.TEST_APP_URL || "http://localhost:3005";

export default {
  targets: [
    {
      engine: web(),
      app: {
        url: targetUrl,
        command: {
          executable: "npm",
          args: ["run", "start", "--", "-p", "3005"],
          reuseExisting: true,
        },
      },
    },
  ],
} satisfies E2EConfig;
