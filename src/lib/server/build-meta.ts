/**
 * Build-time metadata read from the generated data files while prerendering.
 * Server-only: never import this from client code.
 */
import fs from "node:fs";
import path from "node:path";
import { version } from "$app/env";

export interface BuildMeta {
  buildId: string;
  dataVersion: string;
  changelogTs: string;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function readDataVersion(root: string): string {
  const manifest = readJson(path.join(root, "public", "data", "manifest.json")) as { version?: unknown } | null;
  return manifest && typeof manifest.version === "string" ? manifest.version : "";
}

function readChangelogTs(root: string): string {
  const changelog = readJson(path.join(root, "public", "data", "changelog.json")) as { latestTs?: unknown } | null;
  const ts = changelog?.latestTs;
  return Number.isInteger(ts) && (ts as number) > 0 ? String(ts) : "0";
}

const root = process.cwd();

export const buildMeta: BuildMeta = {
  buildId: version,
  dataVersion: readDataVersion(root),
  changelogTs: readChangelogTs(root),
};

export function getBuildMeta(): BuildMeta {
  return buildMeta;
}
