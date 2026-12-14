/**
 * Phase 56A — isolated tests for the hardened reconnaissance module.
 *
 * Every Git fixture is created in a throwaway directory under os.tmpdir().
 * The real RestroNex repository is only *read* (one read-only smoke check at
 * the end) and its history is never modified.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  collectRecon,
  findSecrets,
  generateReconReport,
  redactSecrets,
  safeExec,
  sanitizeRemoteUrl,
} from "./recon/repo-recon";
import { execFileSync as execFileSyncRaw } from "node:child_process";

let passed = 0;
const failures: string[] = [];

async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  \u2713 ${name}`);
  } catch (error) {
    failures.push(`${name}: ${(error as Error).message}`);
    console.error(`  \u2717 ${name}`);
    console.error(`    ${(error as Error).message}`);
  }
}

const tempRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return fs.realpathSync(dir);
}

function git(cwd: string, args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Phase56A Test",
      "-c",
      "user.email=phase56a@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "init.defaultBranch=main",
      ...args,
    ],
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
    }
  );
}

function makeRepo(prefix = "restronex-recon-"): string {
  const dir = makeTempDir(prefix);
  git(dir, ["init", "-q", "-b", "main"]);
  return dir;
}

function commit(repo: string, message: string): void {
  git(repo, ["commit", "-q", "--allow-empty", "-m", message]);
}

async function main(): Promise<void> {
  console.log("=".repeat(50));
  console.log("  Phase 56A Reconnaissance Module Tests");
  console.log("=".repeat(50));

  /* ------------------------------------------------------------ safeExec */

  await check("safeExec: argument arrays are never shell-interpreted", () => {
    const marker = path.join(os.tmpdir(), `phase56a-pwned-${process.pid}`);
    fs.rmSync(marker, { force: true });
    const payload = `$(touch ${marker})`;
    const result = safeExec(process.execPath, ["-e", "process.stdout.write(process.argv[1])", payload]);
    assert.equal(result.ok, true, "command should succeed");
    if (result.ok) assert.equal(result.stdout, payload, "argument must be passed literally");
    assert.equal(fs.existsSync(marker), false, "shell payload must not execute");
  });

  await check("safeExec: missing executable reports NOT_AVAILABLE without throwing", () => {
    const result = safeExec(path.join(os.tmpdir(), `missing-git-${process.pid}`), ["--version"]);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, "NOT_AVAILABLE");
      assert.match(String(result.reason), /executable not found/);
    }
  });

  await check("safeExec: timeout reports FAILED with timedOut=true", () => {
    const result = safeExec(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], { timeoutMs: 150 });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, "FAILED");
      assert.equal(result.timedOut, true);
      assert.match(String(result.reason), /timed out/);
    }
  });

  await check("safeExec: non-zero exit reports FAILED with the exit code", () => {
    const dir = makeTempDir("restronex-recon-nongit-");
    const result = safeExec("git", ["rev-parse", "--is-inside-work-tree"], { cwd: dir });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, "FAILED");
      assert.equal(result.exitCode, 128);
      assert.match(String(result.reason), /exit 128/);
    }
  });

  await check("safeExec: output above maxBuffer is rejected, not truncated silently", () => {
    const result = safeExec(process.execPath, ["-e", 'process.stdout.write("x".repeat(4096))'], {
      maxBuffer: 64,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, "FAILED");
      assert.match(String(result.reason), /exceeded/);
    }
  });

  /* ------------------------------------------------------ remote sanitize */

  await check("sanitize: HTTPS credentials are removed and flagged", () => {
    const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const result = sanitizeRemoteUrl(`https://alice:${token}@github.com/acme/secret-repo.git`);
    assert.equal(result.status, "PASS");
    assert.equal(result.credentialsRedacted, true);
    assert.equal(result.value, "https://github.com/acme/secret-repo.git");
    assert.equal(result.value?.includes(token), false);
    assert.equal(result.value?.includes("alice"), false);
  });

  await check("sanitize: token supplied as HTTPS username is removed", () => {
    const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const result = sanitizeRemoteUrl(`https://${token}@github.com/acme/repo.git`);
    assert.equal(result.status, "PASS");
    assert.equal(result.credentialsRedacted, true);
    assert.equal(result.value?.includes(token), false);
    assert.equal(result.value, "https://github.com/acme/repo.git");
  });

  await check("sanitize: scp-style SSH remotes pass through unchanged", () => {
    const result = sanitizeRemoteUrl("git@github.com:acme/repo.git");
    assert.equal(result.status, "PASS");
    assert.equal(result.credentialsRedacted, false);
    assert.equal(result.value, "git@github.com:acme/repo.git");
  });

  await check("sanitize: ssh:// remotes keep host and path", () => {
    const result = sanitizeRemoteUrl("ssh://git@gitlab.example.com:2222/group/project.git");
    assert.equal(result.status, "PASS");
    assert.equal(result.credentialsRedacted, false);
    assert.equal(result.value, "ssh://git@gitlab.example.com:2222/group/project.git");
  });

  await check("sanitize: sensitive query parameters are replaced", () => {
    const result = sanitizeRemoteUrl(
      "https://gitlab.com/group/project.git?private_token=glpat-abcdefghij1234567890&ref=main"
    );
    assert.equal(result.status, "PASS");
    assert.equal(result.credentialsRedacted, true);
    assert.match(result.value ?? "", /private_token=REDACTED/);
    assert.match(result.value ?? "", /ref=main/);
    assert.equal(result.value?.includes("glpat-"), false);
  });

  await check("sanitize: malformed remote is reported without echoing the value", () => {
    const result = sanitizeRemoteUrl("https://user:sup3rsecret@");
    assert.equal(result.status, "NOT_AVAILABLE");
    assert.match(result.reason ?? "", /malformed remote URL/);
    assert.equal(JSON.stringify(result).includes("sup3rsecret"), false);
  });

  await check("sanitize: control characters are rejected", () => {
    const result = sanitizeRemoteUrl("https://github.com/acme/repo.git\nfatal: boom");
    assert.equal(result.status, "FAILED");
    assert.match(result.reason ?? "", /control characters/);
  });

  /* ---------------------------------------------------------- redaction */

  await check("redaction: token families, JWTs and connection strings are replaced", () => {
    const input = [
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz",
      "glpat-abcdefghij1234567890",
      "sk_live_" + "4eC39HqLyjWDarjtT1zdp7dc",
      "rzp_live_abcdef123456",
      "AKIAIOSFODNN7EXAMPLE",
      "xoxb-123456789012-abcdefghijkl",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
      "postgresql://app:hunter2pass@db.example.com:5432/restronex",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----",
      "password = 'my-super-secret'",
    ].join("\n");
    const output = redactSecrets(input);
    assert.equal(findSecrets(output).length, 0, `residual secrets: ${findSecrets(output).join(", ")}`);
    for (const fragment of [
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "github_pat_",
      "glpat-",
      "sk_live_",
      "rzp_live_",
      "AKIAIOSFODNN7EXAMPLE",
      "xoxb-",
      "eyJhbGciOiJIUzI1NiJ9",
      "hunter2pass",
      "MIIEow",
      "my-super-secret",
    ]) {
      assert.equal(output.includes(fragment), false, `leaked fragment: ${fragment}`);
    }
  });

  await check("redaction: is idempotent and preserves benign metadata", () => {
    const once = redactSecrets("deploy ghp_abcdefghijklmnopqrstuvwxyz0123456789 to prod");
    const twice = redactSecrets(once);
    assert.equal(twice, once);
    assert.match(once, /^deploy \[REDACTED GITHUB TOKEN\] to prod$/);
  });

  /* ------------------------------------------------------------- fixtures */

  await check("detect: normal repository returns branch, commit, remote, history", () => {
    const repo = makeRepo();
    commit(repo, "initial commit");
    commit(repo, "second commit");
    git(repo, ["remote", "add", "origin", "https://github.com/acme/phase56a.git"]);

    const result = collectRecon(repo);
    assert.equal(result.detection.status, "PASS");
    assert.equal(result.detection.isGitRepository, true);
    assert.equal(result.detection.isInsideWorkTree, true);
    assert.equal(result.detection.isBare, false);
    assert.equal(result.branch.status, "PASS");
    assert.equal(result.branch.value, "main");
    assert.equal(result.branch.detached, false);
    assert.equal(result.commit.status, "PASS");
    assert.match(result.commit.value ?? "", /^[0-9a-f]{40}$/);
    assert.match(result.commit.short ?? "", /^[0-9a-f]{12}$/);
    assert.equal(result.remote.status, "PASS");
    assert.equal(result.remote.value, "https://github.com/acme/phase56a.git");
    assert.equal(result.remote.credentialsRedacted, false);
    assert.equal(result.history.status, "PASS");
    assert.equal(result.history.value?.length, 2);
    assert.equal(result.history.value?.[0].subject, "second commit");
    assert.equal(result.toplevel.value, repo);
    assert.equal(result.linkedWorktree.value, false);
    assert.equal(result.workingTree.status, "PASS");
    assert.equal(result.workingTree.clean, true);
    assert.equal(result.failures.length, 0);
  });

  await check("detect: repository without a remote marks remote NOT_AVAILABLE only", () => {
    const repo = makeRepo();
    commit(repo, "initial commit");
    const result = collectRecon(repo);
    assert.equal(result.detection.status, "PASS");
    assert.equal(result.remote.status, "NOT_AVAILABLE");
    assert.match(result.remote.reason ?? "", /no origin remote/);
    assert.equal(result.commit.status, "PASS");
    assert.equal(result.failures.some((f) => f.startsWith("remote:")), true);
  });

  await check("detect: detached HEAD reports no branch but a valid commit", () => {
    const repo = makeRepo();
    commit(repo, "initial commit");
    git(repo, ["checkout", "-q", "--detach", "HEAD"]);
    const result = collectRecon(repo);
    assert.equal(result.detection.status, "PASS");
    assert.equal(result.branch.status, "NOT_AVAILABLE");
    assert.equal(result.branch.detached, true);
    assert.equal(result.commit.status, "PASS");
    assert.match(result.commit.value ?? "", /^[0-9a-f]{40}$/);
  });

  await check("detect: linked worktree reports toplevel and shared common dir", () => {
    const mainRepo = makeRepo();
    commit(mainRepo, "initial commit");
    const worktreePath = path.join(fs.realpathSync(path.dirname(mainRepo)), `phase56a-wt-${process.pid}`);
    fs.rmSync(worktreePath, { recursive: true, force: true });
    git(mainRepo, ["worktree", "add", "-q", worktreePath, "-b", "phase56a-worktree"]);
    const worktreeReal = fs.realpathSync(worktreePath);

    const result = collectRecon(worktreeReal);
    assert.equal(result.detection.status, "PASS");
    assert.equal(result.detection.isInsideWorkTree, true);
    assert.equal(result.linkedWorktree.status, "PASS");
    assert.equal(result.linkedWorktree.value, true);
    assert.equal(result.toplevel.value, worktreeReal);
    assert.equal(result.commonGitDir.value, path.join(mainRepo, ".git"));
    assert.equal(result.branch.value, "phase56a-worktree");
    git(mainRepo, ["worktree", "remove", "--force", worktreePath]);
  });

  await check("detect: non-repository directory returns PASS with isGitRepository=false", () => {
    const dir = makeTempDir("restronex-recon-plain-");
    const result = collectRecon(dir);
    assert.equal(result.detection.status, "PASS");
    assert.equal(result.detection.isGitRepository, false);
    assert.equal(result.toplevel.status, "NOT_AVAILABLE");
    assert.equal(result.workingTree.status, "NOT_AVAILABLE");
    assert.equal(result.commit.status, "NOT_AVAILABLE");
  });

  await check("detect: empty repository reports missing commit/history without crashing", () => {
    const repo = makeRepo();
    const result = collectRecon(repo);
    assert.equal(result.detection.status, "PASS");
    assert.equal(result.detection.isGitRepository, true);
    assert.equal(result.commit.status, "NOT_AVAILABLE");
    assert.match(result.commit.reason ?? "", /no commits/);
    assert.equal(result.history.status, "NOT_AVAILABLE");
  });

  await check("detect: missing git executable degrades to NOT_AVAILABLE", () => {
    const repo = makeRepo();
    commit(repo, "initial commit");
    const result = collectRecon(repo, { gitBin: path.join(os.tmpdir(), `no-such-git-${process.pid}`) });
    assert.equal(result.gitExecutable.status, "NOT_AVAILABLE");
    assert.equal(result.detection.status, "NOT_AVAILABLE");
    assert.equal(result.branch.status, "NOT_AVAILABLE");
    assert.equal(result.workingTree.status, "NOT_AVAILABLE");
    assert.equal(result.failures.length > 0, true);
  });

  await check("detect: working tree counts staged, modified, deleted and untracked", () => {
    const repo = makeRepo();
    fs.writeFileSync(path.join(repo, "keep.txt"), "one\n");
    fs.writeFileSync(path.join(repo, "delete.txt"), "two\n");
    git(repo, ["add", "keep.txt", "delete.txt"]);
    git(repo, ["commit", "-q", "-m", "initial commit"]);

    fs.writeFileSync(path.join(repo, "keep.txt"), "one modified\n");
    fs.writeFileSync(path.join(repo, "staged.txt"), "three\n");
    git(repo, ["add", "staged.txt"]);
    fs.rmSync(path.join(repo, "delete.txt"));
    fs.writeFileSync(path.join(repo, "untracked.txt"), "four\n");

    const result = collectRecon(repo);
    assert.equal(result.workingTree.status, "PASS");
    assert.equal(result.workingTree.clean, false);
    assert.equal(result.workingTree.untracked, 1);
    assert.equal(result.workingTree.deleted, 1);
    assert.equal(result.workingTree.staged, 1);
    assert.equal(result.workingTree.modified, 1);
    assert.equal(result.workingTree.total, 4);
  });

  /* -------------------------------------------------------------- report */

  await check("report: contains every required field with status labels", () => {
    const repo = makeRepo();
    commit(repo, "initial commit");
    git(repo, ["remote", "add", "origin", "https://github.com/acme/report.git"]);
    const report = generateReconReport(collectRecon(repo));

    for (const heading of [
      "# Repository Reconnaissance Report",
      "## Metadata status",
      "## Recent commit history",
      "## Working tree status",
      "## Failed or unavailable metadata",
      "## Secret scan",
    ]) {
      assert.equal(report.includes(heading), true, `missing heading: ${heading}`);
    }
    assert.equal(report.includes("Repository path:"), true);
    assert.equal(report.includes("Git repository detected"), true);
    assert.equal(report.includes("| Branch | PASS | main |"), true);
    assert.match(report, /Generated at: `\d{4}-\d{2}-\d{2}T/);
    assert.equal(report.includes("PASS — no credential or token patterns detected"), true);
  });

  await check("report: malicious commit subject is redacted", () => {
    const repo = makeRepo();
    commit(repo, "deploy ghp_abcdefghijklmnopqrstuvwxyz0123456789 to prod");
    const report = generateReconReport(collectRecon(repo));
    assert.equal(report.includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"), false);
    assert.equal(report.includes("[REDACTED GITHUB TOKEN]"), true);
    assert.deepEqual(findSecrets(report), []);
  });

  await check("report: remote credentials never reach the markdown output", () => {
    const repo = makeRepo();
    commit(repo, "initial commit");
    git(repo, [
      "remote",
      "add",
      "origin",
      "https://x-access-token:ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/acme/private.git",
    ]);
    const report = generateReconReport(collectRecon(repo));
    assert.equal(report.includes("ghp_"), false);
    assert.equal(report.includes("x-access-token"), false);
    assert.equal(report.includes("https://github.com/acme/private.git"), true);
    assert.deepEqual(findSecrets(report), []);
  });

  await check("report: generated for a non-repository directory without crashing", () => {
    const dir = makeTempDir("restronex-recon-norepo-");
    const report = generateReconReport(collectRecon(dir));
    assert.equal(report.includes("| Git repository detected | PASS | no |"), true);
    assert.equal(report.includes("NOT_AVAILABLE"), true);
  });

  /* ------------------------------------------------ real repo smoke test */

  await check("real repo: read-only smoke check reports branch and no secrets", () => {
    const realRepo = path.resolve(__dirname, "..");
    const result = collectRecon(realRepo, { timeoutMs: 20_000, historyLimit: 5 });
    assert.equal(result.detection.status, "PASS");
    assert.equal(result.detection.isGitRepository, true);
    assert.equal(result.toplevel.status, "PASS");

    const report = generateReconReport(result);
    assert.deepEqual(findSecrets(report), [], "report must not contain secrets");
    assert.equal(report.includes(".env"), false, "report must not embed environment files");

    // Read-only proof: the porcelain status is unchanged by the recon run.
    const before = execFileSyncRaw("git", ["status", "--porcelain=v1"], {
      cwd: realRepo,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    collectRecon(realRepo, { timeoutMs: 20_000 });
    const after = execFileSyncRaw("git", ["status", "--porcelain=v1"], {
      cwd: realRepo,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    assert.equal(after, before, "reconnaissance must not modify the working tree");
  });

  /* -------------------------------------------------------------- summary */

  console.log("=".repeat(50));
  console.log(`Results: ${passed} passed, ${failures.length} failed`);
  console.log("=".repeat(50));
  for (const failure of failures) console.error(`FAILED: ${failure}`);
  if (failures.length > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error("PHASE56A_RECON_SUITE_CRASHED:", error);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const dir of tempRoots) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
