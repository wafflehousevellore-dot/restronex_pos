/**
 * CLI entry point for the Phase 56A hardened reconnaissance module.
 *
 * Usage:
 *   npx tsx scripts/recon/run-recon.ts [path] [--json]
 *
 * Read-only: emits Git metadata and never mutates the inspected repository.
 */

import { collectRecon, generateReconReport } from "./repo-recon";

const args = process.argv.slice(2);
const json = args.includes("--json");
const target = args.find((arg) => !arg.startsWith("-")) ?? process.cwd();

const result = collectRecon(target);

if (json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(generateReconReport(result));
}

if (result.detection.status === "FAILED") process.exitCode = 2;
