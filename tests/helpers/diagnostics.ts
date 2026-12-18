import type { Page, TestInfo } from "@playwright/test";

export interface HttpIssue {
  url: string;
  status: number;
  method: string;
}

export interface RequestFailureIssue {
  url: string;
  method: string;
  failureText: string;
}

export interface ConsoleIssue {
  type: string;
  url: string;
  text: string;
}

interface ExpectedRule {
  urlSubstr: string;
  statuses: Set<number>;
}

export class PageDiagnostics {
  readonly pageErrors: string[] = [];
  readonly consoleErrors: ConsoleIssue[] = [];
  readonly http500s: HttpIssue[] = [];
  readonly unexpected4xxs: HttpIssue[] = [];
  readonly expected4xxs: HttpIssue[] = [];
  readonly requestFailures: RequestFailureIssue[] = [];
  private readonly expectedRules: ExpectedRule[] = [];

  allowExpectedStatus(urlSubstr: string, statuses: number[]): void {
    this.expectedRules.push({ urlSubstr, statuses: new Set(statuses) });
  }

  async withExpectedStatus<T>(urlSubstr: string, statuses: number[], fn: () => Promise<T>): Promise<T> {
    const rule: ExpectedRule = { urlSubstr, statuses: new Set(statuses) };
    this.expectedRules.push(rule);
    try {
      return await fn();
    } finally {
      const idx = this.expectedRules.indexOf(rule);
      if (idx >= 0) this.expectedRules.splice(idx, 1);
    }
  }

  private isExpected(url: string, status: number): boolean {
    return this.expectedRules.some((r) => url.includes(r.urlSubstr) && r.statuses.has(status));
  }

  attach(page: Page): void {
    page.on("pageerror", (err) => {
      this.pageErrors.push(`${page.url()} :: ${err.message}`);
    });

    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      const url = page.url();
      const locUrl = msg.location()?.url || "";
      const text = msg.text();
      // Clerk Dev client-protect DNS probe fails offline or under headless test hosts
      if (locUrl.includes(".client.protect.clerk.com") || text.includes(".client.protect.clerk.com")) {
        return;
      }
      if (
        text.includes("ERR_NAME_NOT_RESOLVED") &&
        (url.includes("/sign-in") || url.includes("/owner/login") || url.includes("/staff/login"))
      ) {
        return;
      }
      if (this.expectedRules.length > 0 && text.includes("Failed to load resource")) return;
      this.consoleErrors.push({ type: msg.type(), url, text: locUrl ? `${text} (${locUrl})` : text });
    });

    page.on("requestfailed", (req) => {
      const failureText = req.failure()?.errorText || "unknown";
      const failedUrl = req.url();
      if (failureText === "net::ERR_ABORTED") return;
      if (failedUrl.includes(".client.protect.clerk.com")) return;
      if (failedUrl.includes("/api/kds/stream")) return;
      this.requestFailures.push({
        url: failedUrl.split("?")[0],
        method: req.method(),
        failureText,
      });
    });

    page.on("response", (res) => {
      const status = res.status();
      if (status < 400) return;
      const url = res.url().split("?")[0];
      const entry: HttpIssue = { url, status, method: res.request().method() };
      if (status >= 500) {
        if (this.isExpected(res.url(), status)) {
          this.expected4xxs.push(entry);
        } else {
          this.http500s.push(entry);
        }
      } else if (this.isExpected(res.url(), status)) {
        this.expected4xxs.push(entry);
      } else {
        this.unexpected4xxs.push(entry);
      }
    });
  }

  summary() {
    return {
      pageErrors: this.pageErrors,
      consoleErrors: this.consoleErrors,
      http500s: this.http500s,
      unexpected4xxs: this.unexpected4xxs,
      expected4xxCount: this.expected4xxs.length,
      requestFailures: this.requestFailures,
    };
  }

  async attachOnFailure(testInfo: TestInfo): Promise<void> {
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach("browser-diagnostics.json", {
        body: Buffer.from(JSON.stringify(this.summary(), null, 2)),
        contentType: "application/json",
      });
    }
  }
}

export async function assertNoUnexpectedBrowserErrors(
  diag: PageDiagnostics,
  options: { allowConsoleErrors?: boolean; allowUnexpected4xx?: boolean } = {}
): Promise<void> {
  if (diag.http500s.length > 0) {
    throw new Error(`Unexpected HTTP 5xx responses: ${JSON.stringify(diag.http500s)}`);
  }
  if (diag.pageErrors.length > 0) {
    throw new Error(`Unhandled page exceptions: ${JSON.stringify(diag.pageErrors)}`);
  }
  if (!options.allowUnexpected4xx && diag.unexpected4xxs.length > 0) {
    throw new Error(`Unexpected HTTP 4xx responses: ${JSON.stringify(diag.unexpected4xxs)}`);
  }
  if (!options.allowConsoleErrors && diag.consoleErrors.length > 0) {
    throw new Error(`Browser console errors: ${JSON.stringify(diag.consoleErrors)}`);
  }
  if (diag.requestFailures.length > 0) {
    throw new Error(`Failed network requests: ${JSON.stringify(diag.requestFailures)}`);
  }
}
