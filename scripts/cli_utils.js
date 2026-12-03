#!/usr/bin/env node
/**
 * scripts/cli_utils.js
 * Shared CLI plumbing for the Node utility scripts under scripts/.
 *
 * One exit-code contract across them: success 0, failure 1, bad usage 64 with
 * the reason on stderr and an untouched (empty) stdout. None of these scripts
 * emit colour, so NO_COLOR and non-TTY output are ANSI-free by construction.
 */

import { parseArgs } from "node:util";

export const EX_OK = 0;
export const EX_ERROR = 1;
export const EX_USAGE = 64;

/** True when the raw argv asks for the usage text. */
export function wantsHelp(argv) {
  return argv.includes("--help") || argv.includes("-h");
}

/**
 * parseArgs with the project's usage-error contract: a malformed or unknown
 * flag prints the reason (and the usage, when given) to stderr, then exits 64.
 */
export function parseCliArgs({ options = {}, allowPositionals = false, argv = process.argv.slice(2), usage } = {}) {
  try {
    return parseArgs({ options, allowPositionals, args: argv });
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    if (usage) process.stderr.write(`${usage.trim()}\n`);
    process.exit(EX_USAGE);
  }
}
