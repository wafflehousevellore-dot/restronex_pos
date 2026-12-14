/**
 * Phase 56A — hardened repository reconnaissance.
 *
 * Collects read-only Git metadata about a repository for audit reports.
 * Design goals:
 *   - never execute a shell (argument arrays only, `shell: false`)
 *   - bounded runtime and bounded output per command
 *   - distinguish PASS / NOT_AVAILABLE / FAILED instead of guessing
 *   - never echo credentials, tokens or `.env` style secrets into a report
 *
 * Read-only: every command is a `git` query. `GIT_OPTIONAL_LOCKS=0` prevents
 * `git status` from refreshing/writing the index of the inspected repository.
 */

import { execFileSync } from "node:child_process";
import path from "node:path";

export type MetadataStatus = "PASS" | "NOT_AVAILABLE" | "FAILED";

export interface FieldStatus<T> {
  status: MetadataStatus;
  value?: T;
  reason?: string;
}

/**
 * Result of a hardened command execution. `status` / `reason` are populated
 * when `ok` is false. A single shape is used because this project compiles
 * with `strictNullChecks: false`, where literal-boolean union narrowing is not
 * available.
 */
export interface ExecResult {
  ok: boolean;
  stdout: string;
  status?: "NOT_AVAILABLE" | "FAILED";
  reason?: string;
  timedOut?: boolean;
  exitCode?: number | string | null;
  /** Redacted, truncated stderr excerpt — never raw secrets. */
  stderr?: string;
}

export interface SafeExecOptions {
  cwd?: string;
  timeoutMs?: number;
  maxBuffer?: number;
  /** Extra environment overrides; merged over process.env. */
  env?: Record<string, string | undefined>;
}

export const DEFAULT_TIMEOUT_MS = 5_000;
export const DEFAULT_MAX_BUFFER_BYTES = 1024 * 1024;
const MAX_REASON_LENGTH = 300;
const MAX_VALUE_LENGTH = 2_000;
const MAX_HISTORY_ENTRIES = 10;

/* ------------------------------------------------------------------ */
/* Secret detection / redaction                                        */
/* ------------------------------------------------------------------ */

interface SecretPattern {
  name: string;
  pattern: RegExp;
  replacement: string;
}

/**
 * Ordered most-specific-first. `findSecrets` is used to self-check generated
 * reports; `redactSecrets` is applied to every value that reaches a report.
 */
const SECRET_PATTERNS: SecretPattern[] = [
  {
    name: "private-key",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED PRIVATE KEY]",
  },
  {
    name: "github-token",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
    replacement: "[REDACTED GITHUB TOKEN]",
  },
  {
    name: "github-fine-grained-token",
    pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: "[REDACTED GITHUB TOKEN]",
  },
  {
    name: "gitlab-token",
    pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
    replacement: "[REDACTED GITLAB TOKEN]",
  },
  {
    name: "stripe-key",
    pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g,
    replacement: "[REDACTED STRIPE KEY]",
  },
  {
    name: "razorpay-key",
    pattern: /\brzp_(?:live|test)_[A-Za-z0-9]{8,}\b/g,
    replacement: "[REDACTED RAZORPAY KEY]",
  },
  {
    name: "aws-access-key",
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED AWS ACCESS KEY]",
  },
  {
    name: "slack-token",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: "[REDACTED SLACK TOKEN]",
  },
  {
    name: "jwt",
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: "[REDACTED JWT]",
  },
  {
    name: "bearer-token",
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{10,}/gi,
    replacement: "Bearer [REDACTED]",
  },
  {
    name: "connection-string",
    pattern:
      /\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqp|amqps):\/\/[^:@/\s]+:[^@/\s]+@/gi,
    replacement: "$1://[REDACTED]@",
  },
  {
    name: "credential-assignment",
    pattern:
      /\b(password|passwd|pwd|secret|client[_-]?secret|api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token)\b(\s*[:=]\s*)(["'`]?)((?!\[REDACTED)[^\s"'`,;]{4,})\3/gi,
    replacement: "$1$2[REDACTED]",
  },
];

/**
 * Returns the names (never the values) of secret patterns present in `text`.
 */
export function findSecrets(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const { name, pattern } of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) found.add(name);
  }
  return [...found];
}

/**
 * Replaces detected secrets with stable placeholders. Idempotent.
 */
export function redactSecrets(text: string): string {
  if (!text) return "";
  let output = text;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    output = output.replace(pattern, replacement);
  }
  return output;
}

/**
 * Collapses a value into a single printable line and bounds its length.
 */
function printable(value: string): string {
  return redactSecrets(value)
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, MAX_VALUE_LENGTH);
}

/* ------------------------------------------------------------------ */
/* Hardened command execution                                          */
/* ------------------------------------------------------------------ */

function firstLine(text: string): string {
  const line = text.split(/\r?\n/, 1)[0] ?? "";
  return printable(line).slice(0, MAX_REASON_LENGTH);
}

/**
 * Runs an executable with an argument array. Never uses a shell. Enforces a
 * timeout and a maximum output size, and classifies failures instead of
 * throwing them at the caller.
 */
export function safeExec(
  file: string,
  args: readonly string[],
  options: SafeExecOptions = {}
): ExecResult {
  if (typeof file !== "string" || file.length === 0) {
    return {
      ok: false,
      stdout: "",
      status: "FAILED",
      reason: "invalid executable",
      timedOut: false,
      exitCode: null,
      stderr: "",
    };
  }
  if (!Array.isArray(args) || args.some((a) => typeof a !== "string" || a.includes("\u0000"))) {
    return {
      ok: false,
      stdout: "",
      status: "FAILED",
      reason: "invalid argument vector",
      timedOut: false,
      exitCode: null,
      stderr: "",
    };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER_BYTES;

  try {
    const stdout = execFileSync(file, [...args], {
      cwd: options.cwd,
      timeout: timeoutMs,
      maxBuffer,
      encoding: "utf8",
      // No stdin, capture stdout/stderr, no console window on Windows.
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        // Prevent interactive credential prompts from hanging audits.
        GIT_TERMINAL_PROMPT: "0",
        GIT_ASKPASS: "",
        GCM_INTERACTIVE: "never",
        LC_ALL: "C",
        ...options.env,
      } as NodeJS.ProcessEnv,
    });
    return { ok: true, stdout: String(stdout ?? "") };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & {
      status?: number | string;
      signal?: string;
      killed?: boolean;
      stderr?: Buffer | string;
    };
    const rawStderr =
      typeof err.stderr === "string" ? err.stderr : err.stderr ? err.stderr.toString("utf8") : "";

    if (err.code === "ENOENT") {
      return {
        ok: false,
        stdout: "",
        status: "NOT_AVAILABLE",
        reason: `executable not found: ${path.basename(file) || file}`,
        timedOut: false,
        exitCode: null,
        stderr: "",
      };
    }

    if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" || err.code === "ENOBUFS") {
      return {
        ok: false,
        stdout: "",
        status: "FAILED",
        reason: `output exceeded the ${maxBuffer} byte limit`,
        timedOut: false,
        exitCode: null,
        stderr: "",
      };
    }

    const timedOut =
      err.code === "ETIMEDOUT" || (err.signal === "SIGTERM" && err.killed === true) || err.killed === true;
    if (timedOut) {
      return {
        ok: false,
        stdout: "",
        status: "FAILED",
        reason: `command timed out after ${timeoutMs}ms`,
        timedOut: true,
        exitCode: null,
        stderr: "",
      };
    }

    const exitCode = typeof err.status === "number" ? err.status : err.status ?? err.code ?? null;
    const detail = firstLine(rawStderr);
    return {
      ok: false,
      stdout: "",
      status: "FAILED",
      reason: detail
        ? `command failed (exit ${String(exitCode)}): ${detail}`
        : `command failed (exit ${String(exitCode)})`,
      timedOut: false,
      exitCode,
      stderr: printable(rawStderr).slice(0, 500),
    };
  }
}

/* ------------------------------------------------------------------ */
/* Remote URL sanitization                                             */
/* ------------------------------------------------------------------ */

export interface SanitizedRemote {
  status: MetadataStatus;
  value?: string;
  credentialsRedacted: boolean;
  reason?: string;
}

const SENSITIVE_QUERY_PARAMS =
  /^(access[_-]?token|token|private[_-]?token|auth|authorization|password|passwd|pwd|secret|sig|signature|x-amz-signature|x-amz-credential|x-amz-security-token)$/i;

const SCP_LIKE_REMOTE = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:.+$/;

function stripUserInfo(url: URL): boolean {
  if (!url.username && !url.password) return false;
  url.username = "";
  url.password = "";
  return true;
}

/**
 * Removes credentials, tokens and sensitive query parameters from a Git remote
 * URL before it is written to a report. Malformed values are never echoed.
 */
export function sanitizeRemoteUrl(raw: string | null | undefined): SanitizedRemote {
  if (raw == null || raw.trim() === "") {
    return { status: "NOT_AVAILABLE", credentialsRedacted: false, reason: "no remote configured" };
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_VALUE_LENGTH) {
    return { status: "FAILED", credentialsRedacted: false, reason: "remote URL is unexpectedly long" };
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return { status: "FAILED", credentialsRedacted: false, reason: "remote URL contains control characters" };
  }

  // scp-like SSH syntax (`git@host:org/repo.git`) has no password component.
  if (SCP_LIKE_REMOTE.test(trimmed) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    const value = redactSecrets(trimmed);
    return { status: "PASS", value, credentialsRedacted: value !== trimmed };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      status: "NOT_AVAILABLE",
      credentialsRedacted: false,
      reason: "malformed remote URL (value withheld)",
    };
  }
  if (!parsed.hostname) {
    return {
      status: "NOT_AVAILABLE",
      credentialsRedacted: false,
      reason: "remote URL has no host (value withheld)",
    };
  }
  if (!/^(https?|ssh|git|git\+ssh|git\+https|file):$/i.test(parsed.protocol)) {
    return {
      status: "FAILED",
      credentialsRedacted: false,
      reason: `unsupported remote protocol: ${parsed.protocol.replace(/:$/, "")}`,
    };
  }

  let credentialsRedacted = false;
  // For HTTP(S) any userinfo is treated as a credential (tokens are often
  // supplied as the username). For SSH the username is identity, not a secret.
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    credentialsRedacted = stripUserInfo(parsed) || credentialsRedacted;
  } else if (parsed.password) {
    parsed.password = "";
    credentialsRedacted = true;
  }

  for (const key of [...parsed.searchParams.keys()]) {
    if (SENSITIVE_QUERY_PARAMS.test(key)) {
      parsed.searchParams.set(key, "REDACTED");
      credentialsRedacted = true;
    }
  }

  const value = printable(parsed.toString());
  return { status: "PASS", value, credentialsRedacted };
}

/* ------------------------------------------------------------------ */
/* Git reconnaissance                                                  */
/* ------------------------------------------------------------------ */

export interface ReconHistoryEntry {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  subject: string;
}

export interface ReconWorkingTree {
  status: MetadataStatus;
  clean: boolean;
  staged: number;
  modified: number;
  deleted: number;
  untracked: number;
  conflicted: number;
  total: number;
  entries: string[];
  reason?: string;
}

export interface ReconResult {
  generatedAt: string;
  repositoryPath: string;
  gitExecutable: FieldStatus<string> & { gitBin: string };
  detection: FieldStatus<boolean> & {
    isGitRepository: boolean;
    isInsideWorkTree: boolean;
    isBare: boolean;
  };
  toplevel: FieldStatus<string>;
  gitDir: FieldStatus<string>;
  commonGitDir: FieldStatus<string>;
  linkedWorktree: FieldStatus<boolean>;
  branch: FieldStatus<string> & { detached: boolean };
  commit: FieldStatus<string> & { short?: string };
  remote: FieldStatus<string> & { credentialsRedacted: boolean };
  history: FieldStatus<ReconHistoryEntry[]>;
  workingTree: ReconWorkingTree;
  failures: string[];
}

export interface ReconOptions {
  gitBin?: string;
  timeoutMs?: number;
  historyLimit?: number;
}

const DETACHED = "HEAD";

function resolveGitPath(cwd: string, value: string): string {
  return path.isAbsolute(value) ? path.normalize(value) : path.resolve(cwd, value);
}

function emptyWorkingTree(status: MetadataStatus, reason?: string): ReconWorkingTree {
  return {
    status,
    clean: false,
    staged: 0,
    modified: 0,
    deleted: 0,
    untracked: 0,
    conflicted: 0,
    total: 0,
    entries: [],
    reason,
  };
}

function parsePorcelainStatus(output: string): Omit<ReconWorkingTree, "status" | "clean" | "reason"> {
  const tokens = output.split("\u0000");
  let staged = 0;
  let modified = 0;
  let deleted = 0;
  let untracked = 0;
  let conflicted = 0;
  const entries: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    if (token.length < 3) continue;
    const index = token.slice(0, 1);
    const worktree = token.slice(1, 2);
    const file = token.slice(3);
    entries.push(printable(`${index}${worktree} ${file}`).slice(0, 200));

    if (index === "?" && worktree === "?") {
      untracked++;
      continue;
    }
    if (index === "U" || worktree === "U" || (index === "A" && worktree === "A") || (index === "D" && worktree === "D")) {
      conflicted++;
      continue;
    }
    if (index === "R" || index === "C" || worktree === "R" || worktree === "C") {
      // Rename/copy records carry the source path in the next NUL token.
      if (tokens[i + 1]) i++;
    }
    if (index !== " " && index !== "?") staged++;
    if (worktree === "D" || index === "D") deleted++;
    else if (worktree !== " " && worktree !== "?") modified++;
  }

  return {
    staged,
    modified,
    deleted,
    untracked,
    conflicted,
    total: staged + modified + deleted + untracked + conflicted,
    entries: entries.slice(0, 50),
  };
}

/**
 * Collects Git metadata for `cwd`. Never throws for expected failure modes
 * (missing git binary, non-repository directory, timeouts).
 */
export function collectRecon(cwd: string, options: ReconOptions = {}): ReconResult {
  const gitBin = options.gitBin ?? "git";
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const historyLimit = Math.min(Math.max(options.historyLimit ?? MAX_HISTORY_ENTRIES, 1), 50);
  const repositoryPath = path.resolve(cwd);
  const failures: string[] = [];

  const git = (args: string[], extra: SafeExecOptions = {}): ExecResult =>
    safeExec(
      gitBin,
      [
        // Read-only hardening: no optional lock refresh, no fsmonitor hook
        // execution from repository config, no auto-gc during inspection.
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "gc.auto=0",
        ...args,
      ],
      {
        cwd: repositoryPath,
        timeoutMs,
        env: { GIT_OPTIONAL_LOCKS: "0" },
        ...extra,
      }
    );

  const noteFailure = (field: string, reason: string) => {
    failures.push(`${field}: ${reason}`);
  };

  const result: ReconResult = {
    generatedAt: new Date().toISOString(),
    repositoryPath,
    gitExecutable: { status: "PASS", value: gitBin, gitBin },
    detection: {
      status: "FAILED",
      value: false,
      isGitRepository: false,
      isInsideWorkTree: false,
      isBare: false,
    },
    toplevel: { status: "NOT_AVAILABLE", reason: "not evaluated" },
    gitDir: { status: "NOT_AVAILABLE", reason: "not evaluated" },
    commonGitDir: { status: "NOT_AVAILABLE", reason: "not evaluated" },
    linkedWorktree: { status: "NOT_AVAILABLE", reason: "not evaluated" },
    branch: { status: "NOT_AVAILABLE", detached: false, reason: "not evaluated" },
    commit: { status: "NOT_AVAILABLE", reason: "not evaluated" },
    remote: { status: "NOT_AVAILABLE", credentialsRedacted: false, reason: "not evaluated" },
    history: { status: "NOT_AVAILABLE", reason: "not evaluated" },
    workingTree: emptyWorkingTree("NOT_AVAILABLE", "not evaluated"),
    failures,
  };

  const inside = git(["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok) {
    if (inside.status === "NOT_AVAILABLE") {
      result.gitExecutable = {
        status: "NOT_AVAILABLE",
        value: gitBin,
        gitBin,
        reason: inside.reason,
      };
      result.detection = {
        status: "NOT_AVAILABLE",
        value: false,
        isGitRepository: false,
        isInsideWorkTree: false,
        isBare: false,
        reason: inside.reason,
      };
      for (const field of [
        "toplevel",
        "gitDir",
        "commonGitDir",
        "linkedWorktree",
        "branch",
        "commit",
        "remote",
        "history",
      ] as const) {
        (result[field] as FieldStatus<unknown>).reason = "git executable unavailable";
      }
      result.workingTree = emptyWorkingTree("NOT_AVAILABLE", "git executable unavailable");
      noteFailure("git", inside.reason ?? "git executable unavailable");
      return result;
    }

    if (inside.exitCode === 128 && /not a git repository/i.test(inside.stderr || inside.reason || "")) {
      result.detection = {
        status: "PASS",
        value: false,
        isGitRepository: false,
        isInsideWorkTree: false,
        isBare: false,
      };
      result.workingTree = emptyWorkingTree("NOT_AVAILABLE", "directory is not a Git repository");
      return result;
    }

    result.detection = {
      status: "FAILED",
      value: false,
      isGitRepository: false,
      isInsideWorkTree: false,
      isBare: false,
      reason: inside.reason,
    };
    noteFailure("detection", inside.reason);
    result.workingTree = emptyWorkingTree("FAILED", inside.reason);
    return result;
  }

  if (inside.stdout.trim() !== "true") {
    // `--is-inside-work-tree` is false inside a bare repository.
    const bare = git(["rev-parse", "--is-bare-repository"]);
    result.detection = {
      status: "PASS",
      value: true,
      isGitRepository: true,
      isInsideWorkTree: false,
      isBare: bare.ok ? bare.stdout.trim() === "true" : false,
    };
  } else {
    result.detection = {
      status: "PASS",
      value: true,
      isGitRepository: true,
      isInsideWorkTree: true,
      isBare: false,
    };
  }

  const assign = <T>(
    field: { status: MetadataStatus; value?: T; reason?: string },
    label: string,
    exec: ExecResult,
    map: (stdout: string) => T
  ) => {
    if (exec.ok) {
      field.status = "PASS";
      field.value = map(exec.stdout);
      delete field.reason;
      return true;
    }
    field.status = exec.status ?? "FAILED";
    field.reason = exec.reason ?? "command failed";
    noteFailure(label, exec.reason ?? "command failed");
    return false;
  };

  if (result.detection.isBare) {
    result.toplevel = { status: "NOT_AVAILABLE", reason: "bare repository has no work tree" };
  } else {
    assign(result.toplevel, "toplevel", git(["rev-parse", "--show-toplevel"]), (out) =>
      resolveGitPath(repositoryPath, out.trim())
    );
  }

  assign(result.gitDir, "gitDir", git(["rev-parse", "--git-dir"]), (out) =>
    resolveGitPath(repositoryPath, out.trim())
  );
  assign(result.commonGitDir, "commonGitDir", git(["rev-parse", "--git-common-dir"]), (out) =>
    resolveGitPath(repositoryPath, out.trim())
  );

  if (result.gitDir.status === "PASS" && result.commonGitDir.status === "PASS") {
    const linked = result.gitDir.value !== result.commonGitDir.value;
    result.linkedWorktree = { status: "PASS", value: linked };
  } else {
    result.linkedWorktree = {
      status: "NOT_AVAILABLE",
      reason: "git directory could not be resolved",
    };
  }

  const symbolic = git(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (symbolic.ok && symbolic.stdout.trim()) {
    result.branch = { status: "PASS", value: printable(symbolic.stdout.trim()), detached: false };
  } else {
    const head = git(["rev-parse", "--abbrev-ref", "HEAD"]);
    const detached = head.ok && head.stdout.trim() === DETACHED;
    result.branch = {
      status: "NOT_AVAILABLE",
      detached,
      reason: detached
        ? "detached HEAD (no branch)"
        : !symbolic.ok
          ? symbolic.reason
          : "branch name is empty",
    };
    noteFailure("branch", result.branch.reason ?? "branch unavailable");
  }

  const full = git(["rev-parse", "HEAD"]);
  if (full.ok) {
    const value = full.stdout.trim();
    const short = git(["rev-parse", "--short=12", "HEAD"]);
    result.commit = {
      status: "PASS",
      value,
      ...(short.ok ? { short: short.stdout.trim() } : {}),
    };
  } else {
    result.commit = { status: "NOT_AVAILABLE", reason: "repository has no commits" };
    noteFailure("commit", "repository has no commits");
  }

  const remote = git(["config", "--get", "remote.origin.url"]);
  if (remote.ok && remote.stdout.trim()) {
    const sanitized = sanitizeRemoteUrl(remote.stdout);
    result.remote = {
      status: sanitized.status,
      value: sanitized.value,
      credentialsRedacted: sanitized.credentialsRedacted,
      ...(sanitized.reason ? { reason: sanitized.reason } : {}),
    };
    if (sanitized.status !== "PASS") noteFailure("remote", sanitized.reason ?? "remote unavailable");
  } else {
    const reason = remote.ok ? "origin remote is empty" : "no origin remote configured";
    result.remote = {
      status: "NOT_AVAILABLE",
      credentialsRedacted: false,
      reason,
    };
    noteFailure("remote", reason);
  }

  const log = git([
    "log",
    "-n",
    String(historyLimit),
    "--date=iso-strict",
    "--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s",
  ]);
  if (log.ok) {
    const entries: ReconHistoryEntry[] = [];
    for (const line of log.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [hash, shortHash, author, date, subject] = line.split("\u001f");
      if (!hash || !shortHash) continue;
      entries.push({
        hash: printable(hash),
        shortHash: printable(shortHash),
        author: printable(author ?? ""),
        date: printable(date ?? ""),
        subject: printable(subject ?? ""),
      });
    }
    result.history = { status: "PASS", value: entries };
  } else {
    result.history = {
      status: "NOT_AVAILABLE",
      reason: /does not have any commits/i.test(log.reason ?? "")
        ? "repository has no commits"
        : log.reason,
    };
    noteFailure("history", result.history.reason ?? "history unavailable");
  }

  if (result.detection.isBare) {
    result.workingTree = emptyWorkingTree("NOT_AVAILABLE", "bare repository has no work tree");
  } else {
    const status = git(["status", "--porcelain=v1", "-z", "--untracked-files=normal"]);
    if (status.ok) {
      const parsed = parsePorcelainStatus(status.stdout);
      result.workingTree = {
        status: "PASS",
        clean: parsed.total === 0,
        ...parsed,
      };
    } else {
      result.workingTree = emptyWorkingTree(status.status ?? "FAILED", status.reason);
      noteFailure("workingTree", status.reason ?? "working tree status unavailable");
    }
  }

  return result;
}

/* ------------------------------------------------------------------ */
/* Markdown report                                                     */
/* ------------------------------------------------------------------ */

function inline(value: string | undefined): string {
  if (!value) return "—";
  return printable(value)
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "'")
    .replace(/\|/g, "\\|");
}

function statusLabel(status: MetadataStatus): string {
  return status;
}

function fieldRow<T>(label: string, field: FieldStatus<T>, format?: (value: T) => string): string {
  const rendered =
    field.status === "PASS"
      ? format
        ? format(field.value as T)
        : inline(String(field.value ?? ""))
      : inline(field.reason ?? "unavailable");
  return `| ${label} | ${statusLabel(field.status)} | ${rendered} |`;
}

/**
 * Renders a self-contained Markdown report. The report is scanned for secrets
 * before it is returned; the scan result is embedded in the output.
 */
export function generateReconReport(result: ReconResult): string {
  const lines: string[] = [];
  lines.push("# Repository Reconnaissance Report");
  lines.push("");
  lines.push(`- Generated at: \`${result.generatedAt}\``);
  lines.push(`- Repository path: \`${inline(result.repositoryPath)}\``);
  lines.push("");

  lines.push("## Metadata status");
  lines.push("");
  lines.push("| Field | Status | Value |");
  lines.push("| --- | --- | --- |");
  lines.push(
    `| Git executable | ${result.gitExecutable.status} | ${inline(result.gitExecutable.value)} |`
  );
  lines.push(
    `| Git repository detected | ${result.detection.status} | ${
      result.detection.status === "PASS"
        ? result.detection.isGitRepository
          ? "yes"
          : "no"
        : inline(result.detection.reason ?? "unknown")
    } |`
  );
  lines.push(
    `| Inside work tree | ${result.detection.status} | ${
      result.detection.status === "PASS" ? String(result.detection.isInsideWorkTree) : "—"
    } |`
  );
  lines.push(
    `| Bare repository | ${result.detection.status} | ${
      result.detection.status === "PASS" ? String(result.detection.isBare) : "—"
    } |`
  );
  lines.push(fieldRow("Repository root", result.toplevel));
  lines.push(fieldRow("Git directory", result.gitDir));
  lines.push(fieldRow("Common Git directory", result.commonGitDir));
  lines.push(
    fieldRow("Linked worktree", result.linkedWorktree, (v) => (v ? "yes" : "no"))
  );
  lines.push(
    `| Branch | ${result.branch.status} | ${
      result.branch.status === "PASS"
        ? inline(result.branch.value)
        : result.branch.detached
          ? "detached HEAD"
          : inline(result.branch.reason ?? "unavailable")
    } |`
  );
  lines.push(
    `| Commit | ${result.commit.status} | ${
      result.commit.status === "PASS"
        ? `${inline(result.commit.value)}${result.commit.short ? ` (\`${inline(result.commit.short)}\`)` : ""}`
        : inline(result.commit.reason ?? "unavailable")
    } |`
  );
  lines.push(
    `| Origin remote (sanitized) | ${result.remote.status} | ${
      result.remote.status === "PASS" ? inline(result.remote.value) : inline(result.remote.reason ?? "unavailable")
    } |`
  );
  lines.push(
    `| Credentials redacted from remote | ${result.remote.status} | ${
      result.remote.status === "PASS" ? String(result.remote.credentialsRedacted) : "—"
    } |`
  );
  lines.push(
    `| Working tree | ${result.workingTree.status} | ${
      result.workingTree.status === "PASS"
        ? result.workingTree.clean
          ? "clean"
          : `${result.workingTree.total} change(s)`
        : inline(result.workingTree.reason ?? "unavailable")
    } |`
  );
  lines.push("");

  lines.push("## Recent commit history");
  lines.push("");
  if (result.history.status === "PASS" && (result.history.value?.length ?? 0) > 0) {
    lines.push("| Commit | Date | Author | Subject |");
    lines.push("| --- | --- | --- | --- |");
    for (const entry of result.history.value ?? []) {
      lines.push(
        `| \`${inline(entry.shortHash)}\` | ${inline(entry.date)} | ${inline(entry.author)} | ${inline(entry.subject)} |`
      );
    }
  } else if (result.history.status === "PASS") {
    lines.push("PASS — no commits recorded.");
  } else {
    lines.push(`${result.history.status} — ${inline(result.history.reason ?? "history unavailable")}.`);
  }
  lines.push("");

  lines.push("## Working tree status");
  lines.push("");
  if (result.workingTree.status === "PASS") {
    lines.push(
      `- Clean: ${result.workingTree.clean ? "yes" : "no"}\n` +
        `- Staged: ${result.workingTree.staged}\n` +
        `- Modified: ${result.workingTree.modified}\n` +
        `- Deleted: ${result.workingTree.deleted}\n` +
        `- Untracked: ${result.workingTree.untracked}\n` +
        `- Conflicted: ${result.workingTree.conflicted}`
    );
    if (result.workingTree.entries.length > 0) {
      lines.push("");
      lines.push("Paths (truncated):");
      lines.push("");
      for (const entry of result.workingTree.entries) lines.push(`- \`${inline(entry)}\``);
    }
  } else {
    lines.push(`${result.workingTree.status} — ${inline(result.workingTree.reason ?? "unavailable")}.`);
  }
  lines.push("");

  lines.push("## Failed or unavailable metadata");
  lines.push("");
  if (result.failures.length === 0) {
    lines.push("PASS — all requested metadata was collected.");
  } else {
    for (const failure of result.failures) lines.push(`- ${inline(failure)}`);
  }
  lines.push("");

  const report = lines.join("\n");
  const secrets = findSecrets(report);
  lines.push("## Secret scan");
  lines.push("");
  lines.push(
    secrets.length === 0
      ? "PASS — no credential or token patterns detected in this report."
      : `FAIL — redaction missed pattern(s): ${secrets.join(", ")}`
  );
  lines.push("");

  return lines.join("\n");
}
