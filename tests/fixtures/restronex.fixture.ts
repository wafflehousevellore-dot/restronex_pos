import { test as base, expect } from "@playwright/test";
import { PageDiagnostics } from "../helpers/diagnostics";
import { cleanupTrackedClerkUsers } from "../helpers/clerk";

export interface RestroNexFixtures {
  diagnostics: PageDiagnostics;
}

export const test = base.extend<RestroNexFixtures>({
  diagnostics: async ({ page }, use, testInfo) => {
    const diag = new PageDiagnostics();
    diag.attach(page);
    await use(diag);
    await diag.attachOnFailure(testInfo);
  },
});

test.afterAll(async () => {
  await cleanupTrackedClerkUsers();
});

export { expect };
