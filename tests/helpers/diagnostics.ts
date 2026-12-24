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

/**
 * Clerk Protect (Clerk's bot check) loads one script and sends background probes on every page with
 * Clerk. Leaving the page while they are in flight cancels them. Chromium calls that
 * net::ERR_ABORTED (already ignored below); Firefox and WebKit use other words, and WebKit also
 * reports the cancelled probe as a page error. Only these exact cancellations are ignored, and only
 * within LEAVE_MS of a main-frame navigation. A script that is really blocked (Content-Security-Policy,
 * DNS, network) gives a different failure text or a console error, and still fails the test.
 */
const LEAVE_MS = 1_000;
const CLERK_PROTECT_SCRIPT = /^https:\/\/cdn\.protect\.clerk\.com\/ins_\w+\/(c\/[\w-]+\/)?bootstrap\.js(\?|$)/;
const CANCELLED = new Set(["NS_BINDING_ABORTED", "cancelled"]);
const CLERK_PROTECT_PROBE_CANCELLED =
  /^\/[\w-]+\.client\.protect\.clerk\.com(:\d+)?\/ins_\w+\/(c\/[\w-]+\/)?probe(\?\S*)? due to access control checks\.$/;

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
    let lastNavigation = 0;
    let undoOnLeave: { at: number; undo: () => void }[] = [];
    // Firefox and WebKit report the cancellation just before the navigation that caused it, so record
    // the issue and take it back only if the page is in fact being left.
    const pushUnlessLeaving = <T>(list: T[], entry: T): void => {
      const now = Date.now();
      if (now - lastNavigation <= LEAVE_MS) return;
      list.push(entry);
      undoOnLeave.push({
        at: now,
        undo: () => {
          const idx = list.indexOf(entry);
          if (idx >= 0) list.splice(idx, 1);
        },
      });
    };
    page.on("request", (req) => {
      if (!req.isNavigationRequest() || req.frame() !== page.mainFrame()) return;
      lastNavigation = Date.now();
      for (const { at, undo } of undoOnLeave) {
        if (lastNavigation - at <= LEAVE_MS) undo();
      }
      undoOnLeave = [];
    });

    page.on("pageerror", (err) => {
      const entry = `${page.url()} :: ${err.message}`;
      if (CLERK_PROTECT_PROBE_CANCELLED.test(err.message)) {
        pushUnlessLeaving(this.pageErrors, entry);
        return;
      }
      this.pageErrors.push(entry);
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
      const issue: RequestFailureIssue = { url: failedUrl.split("?")[0], method: req.method(), failureText };
      if (CLERK_PROTECT_SCRIPT.test(failedUrl) && CANCELLED.has(failureText)) {
        pushUnlessLeaving(this.requestFailures, issue);
        return;
      }
      this.requestFailures.push(issue);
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
