#!/usr/bin/env node
/**
 * Warning-only scan of agent-facing instruction files.
 * Always exits 0. Findings print as GitHub ::warning lines.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCAN_ROOT_FILES = ["AGENTS.md", "CLAUDE.md"];
const SCAN_DIRS = [
  ".claude",
  ".agents",
  ".cursor",
  ".codex",
  "docs/agents",
  "skills",
  "agents",
  "canon",
  "rules",
];
const SKIP_DIR_NAMES = new Set(["archive", "dormant", "node_modules", ".git"]);
const PATH_EXTENSIONS = /\.(md|ts|js|mjs|cjs|json|yml|yaml|toml|sh)$/i;

export function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function listTrackedFiles(root = ROOT) {
  const output = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
  });
  return output.split("\0").filter(Boolean);
}

export function listWorkflowIndex(root = ROOT) {
  const dir = path.join(root, ".github/workflows");
  const names = new Set();
  const files = new Set();
  if (!fs.existsSync(dir)) {
    return { names, files };
  }
  for (const entry of fs.readdirSync(dir)) {
    if (!/\.ya?ml$/i.test(entry)) continue;
    files.add(entry);
    files.add(`.github/workflows/${entry}`);
    names.add(entry.replace(/\.ya?ml$/i, ""));
    const text = fs.readFileSync(path.join(dir, entry), "utf8");
    const match = text.match(/^name:\s*["']?(.+?)["']?\s*$/m);
    if (match) names.add(match[1].trim());
  }
  return { names, files };
}

export function collectScanFiles(root = ROOT) {
  const found = [];
  for (const file of SCAN_ROOT_FILES) {
    const abs = path.join(root, file);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) found.push(file);
  }
  for (const dir of SCAN_DIRS) {
    walkScanDir(root, dir, found);
  }
  return found.sort();
}

function walkScanDir(root, relDir, found) {
  const abs = path.join(root, relDir);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (SKIP_DIR_NAMES.has(entry.name)) continue;
    const rel = path.posix.join(relDir.replaceAll("\\", "/"), entry.name);
    if (entry.isDirectory()) {
      walkScanDir(root, rel, found);
      continue;
    }
    if (!entry.isFile()) continue;
    if (entry.name === "README.md" || /\.(md|mdc|txt|json|yml|yaml)$/i.test(entry.name)) {
      found.push(rel);
    }
  }
}

export function looksLikePath(token) {
  if (!token || /\s/.test(token)) return false;
  if (/^https?:\/\//i.test(token) || token.startsWith("mailto:")) return false;
  if (token.includes("/") || token.includes("\\")) return true;
  if (token.startsWith(".") && /[.*]/.test(token.slice(1))) return true;
  if (PATH_EXTENSIONS.test(token)) return true;
  return false;
}

function globToRegExp(glob) {
  const escaped = glob
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replaceAll("*", "[^/]*");
  return new RegExp(`^${escaped}$`);
}

function normalizeRepoPath(token, fromFile) {
  let value = token.replaceAll("\\", "/").replace(/[?#].*$/, "");
  if (value.startsWith("./")) value = value.slice(2);
  if (value.startsWith("/Users/") || value.startsWith("/home/") || value.startsWith("~/")) {
    return value;
  }
  if (value.startsWith("/")) value = value.slice(1);
  if (!value.includes("/") && fromFile) {
    const sibling = path.posix.join(path.posix.dirname(fromFile), value);
    return { value, sibling };
  }
  return value;
}

function trackedHas(tracked, candidate) {
  const normalized = candidate.replaceAll("\\", "/").replace(/\/$/, "");
  if (tracked.has(normalized) || tracked.has(`${normalized}/`)) return true;
  if (candidate.includes("*")) {
    const re = globToRegExp(normalized);
    for (const file of tracked) {
      if (re.test(file) || re.test(path.posix.basename(file))) return true;
      if (normalized.endsWith("/*") && file.startsWith(normalized.slice(0, -1))) return true;
    }
    return false;
  }
  const prefix = `${normalized}/`;
  for (const file of tracked) {
    if (file.startsWith(prefix)) return true;
    if (!normalized.includes("/") && path.posix.basename(file) === normalized) return true;
  }
  return false;
}

function allowlistMap(allowlist) {
  const map = new Map();
  const problems = [];
  const entries = Array.isArray(allowlist?.entries) ? allowlist.entries : [];
  if (entries.length === 0) {
    problems.push({
      file: "contracts/agent-pointer-allowlist.json",
      line: 1,
      message: "allowlist is empty; intentional exceptions need a token and a reason",
    });
  }
  for (const [index, entry] of entries.entries()) {
    const token = typeof entry?.token === "string" ? entry.token.trim() : "";
    const reason = typeof entry?.reason === "string" ? entry.reason.trim() : "";
    if (!token || !reason) {
      problems.push({
        file: "contracts/agent-pointer-allowlist.json",
        line: index + 1,
        message: "allowlist entry missing token or reason",
      });
      continue;
    }
    map.set(token, reason);
  }
  return { map, problems };
}

function retiredMatchers(retired) {
  const names = Array.isArray(retired?.names) ? retired.names : [];
  return names
    .filter((entry) => typeof entry?.name === "string" && entry.name.trim())
    .map((entry) => ({
      name: entry.name.trim(),
      match: entry.match || "substring",
      replacedBy: entry.replacedBy || "retired",
    }));
}

function lineHasRetiredName(line, matcher) {
  if (matcher.match === "label") {
    const labelWord = new RegExp(`\\b${escapeRegExp(matcher.name)}\\b`, "i");
    return labelWord.test(line) && /\blabels?\b/i.test(line);
  }
  return line.toLowerCase().includes(matcher.name.toLowerCase());
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractBackticks(line) {
  return [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1].trim()).filter(Boolean);
}

function extractMarkdownLinks(line) {
  return [...line.matchAll(/\[[^\]]*]\(([^)]+)\)/g)]
    .map((match) => match[1].trim())
    .filter(Boolean);
}

function extractNpmScripts(line) {
  return [...line.matchAll(/\bnpm run ([A-Za-z0-9:_-]+)/g)].map((match) => match[1]);
}

function extractWorkflowRefs(line) {
  const refs = [];
  for (const match of line.matchAll(/\.github\/workflows\/([A-Za-z0-9._-]+\.ya?ml)/g)) {
    refs.push(match[1]);
  }
  if (/\bworkflow\b/i.test(line)) {
    for (const token of extractBackticks(line)) {
      if (/^[A-Za-z0-9._-]+$/.test(token) && !token.includes(".")) refs.push(token);
      if (/\.ya?ml$/i.test(token)) refs.push(token.replace(/^.*\//, ""));
    }
  }
  return refs;
}

export function collectFindings({
  files,
  readFile,
  trackedFiles,
  scripts,
  workflows,
  allowlist,
  retiredNames,
}) {
  const findings = [];
  const tracked = new Set(trackedFiles);
  const scriptSet = new Set(scripts);
  const { map: allowed, problems } = allowlistMap(allowlist);
  findings.push(...problems);
  const retired = retiredMatchers(retiredNames);

  if (!Array.isArray(files) || files.length === 0) {
    findings.push({
      file: "(scan)",
      line: 1,
      message: "no agent instruction files found; empty scan is a failed check",
    });
    return findings;
  }

  if (!retiredNames || retired.length === 0) {
    findings.push({
      file: "contracts/retired-names.json",
      line: 1,
      message: "retired-names list is empty; empty input must fail",
    });
  }

  for (const file of files) {
    const text = readFile(file);
    if (typeof text !== "string" || text.trim() === "") {
      findings.push({
        file,
        line: 1,
        message: "instruction file is empty; empty input must fail",
      });
      continue;
    }
    const lines = text.split(/\r?\n/);
    lines.forEach((line, index) => {
      const lineNo = index + 1;
      for (const matcher of retired) {
        if (allowed.has(matcher.name)) continue;
        if (lineHasRetiredName(line, matcher)) {
          findings.push({
            file,
            line: lineNo,
            message: `retired name \`${matcher.name}\` (replaced by ${matcher.replacedBy})`,
          });
        }
      }

      for (const script of extractNpmScripts(line)) {
        if (allowed.has(script) || allowed.has(`npm run ${script}`)) continue;
        if (!scriptSet.has(script)) {
          findings.push({
            file,
            line: lineNo,
            message: `npm run ${script} is not in package.json`,
          });
        }
      }

      for (const workflow of extractWorkflowRefs(line)) {
        if (allowed.has(workflow)) continue;
        const known =
          workflows.files.has(workflow) ||
          workflows.names.has(workflow) ||
          workflows.files.has(`.github/workflows/${workflow}`);
        if (!known) {
          findings.push({
            file,
            line: lineNo,
            message: `workflow ${workflow} is not in .github/workflows`,
          });
        }
      }

      const candidates = [
        ...extractBackticks(line).filter(looksLikePath),
        ...extractMarkdownLinks(line).filter(
          (target) => !/^https?:\/\//i.test(target) && !target.startsWith("#") && !target.startsWith("mailto:"),
        ),
      ];

      for (const raw of candidates) {
        if (allowed.has(raw)) continue;
        const normalized = normalizeRepoPath(raw, file);
        if (typeof normalized === "string") {
          if (allowed.has(normalized)) continue;
          if (normalized.startsWith("/Users/") || normalized.startsWith("/home/") || normalized.startsWith("~/")) {
            findings.push({
              file,
              line: lineNo,
              message: `path ${raw} is not in tracked files`,
            });
            continue;
          }
          if (!trackedHas(tracked, normalized)) {
            findings.push({
              file,
              line: lineNo,
              message: `path ${raw} is not in tracked files`,
            });
          }
          continue;
        }
        if (allowed.has(normalized.value) || allowed.has(normalized.sibling)) continue;
        if (!trackedHas(tracked, normalized.value) && !trackedHas(tracked, normalized.sibling)) {
          findings.push({
            file,
            line: lineNo,
            message: `path ${raw} is not in tracked files`,
          });
        }
      }
    });
  }

  return findings;
}

export function scanRepo(root = ROOT) {
  const files = collectScanFiles(root);
  const trackedFiles = listTrackedFiles(root);
  const pkg = loadJson(path.join(root, "package.json"));
  const scripts = Object.keys(pkg.scripts || {});
  const workflows = listWorkflowIndex(root);
  const allowlist = loadJson(path.join(root, "contracts/agent-pointer-allowlist.json"));
  const retiredNames = loadJson(path.join(root, "contracts/retired-names.json"));
  return collectFindings({
    files,
    readFile: (file) => fs.readFileSync(path.join(root, file), "utf8"),
    trackedFiles,
    scripts,
    workflows,
    allowlist,
    retiredNames,
  });
}

export function formatWarning(finding) {
  return `::warning file=${finding.file},line=${finding.line}::${finding.message}`;
}

function main() {
  let findings = [];
  try {
    findings = scanRepo(ROOT);
  } catch (error) {
    findings = [
      {
        file: "scripts/check-agent-pointers.mjs",
        line: 1,
        message: `pointer check could not run: ${error instanceof Error ? error.message : String(error)}`,
      },
    ];
  }
  for (const finding of findings) {
    console.log(formatWarning(finding));
  }
  if (findings.length === 0) {
    console.log("pointer check: no stale agent pointers");
  } else {
    console.log(`pointer check: ${findings.length} warning(s)`);
  }
  process.exit(0);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main();
}
