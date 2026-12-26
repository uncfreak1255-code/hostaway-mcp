import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

import {
  collectFindings,
  collectScanFiles,
  listTrackedFiles,
  listWorkflowIndex,
  loadJson,
  scanRepo,
} from "../scripts/check-agent-pointers.mjs";

const root = path.resolve(".");
const allowlist = loadJson(path.join(root, "contracts/agent-pointer-allowlist.json"));
const retiredNames = loadJson(path.join(root, "contracts/retired-names.json"));
const pkg = loadJson(path.join(root, "package.json")) as { scripts: Record<string, string> };

const ORIGINAL_STALE_LINE =
  "  - `/Users/sawbeck/Projects/seascape-ops/scripts/import-hostaway-conversations.js`";

function findingsFor(text: string, file = "AGENTS.md") {
  return collectFindings({
    files: [file],
    readFile: () => text,
    trackedFiles: listTrackedFiles(root),
    scripts: Object.keys(pkg.scripts),
    workflows: listWorkflowIndex(root),
    allowlist,
    retiredNames,
  });
}

describe("agent pointer check", () => {
  test("replays the original stale import-hostaway-conversations.js line", () => {
    const findings = findingsFor(`# replay\n${ORIGINAL_STALE_LINE}\n`);
    expect(findings.some((finding: { message: string }) => finding.message.includes("import-hostaway-conversations.js"))).toBe(
      true,
    );
  });

  test("flags a missing markdown link, npm script, and workflow name", () => {
    const findings = findingsFor(
      [
        "See [missing](./docs/does-not-exist.md).",
        "Run `npm run definitely-missing-script`.",
        "Use workflow `definitely-missing-workflow`.",
      ].join("\n"),
    );
    expect(findings.some((finding: { message: string }) => finding.message.includes("docs/does-not-exist.md"))).toBe(true);
    expect(findings.some((finding: { message: string }) => finding.message.includes("definitely-missing-script"))).toBe(true);
    expect(findings.some((finding: { message: string }) => finding.message.includes("definitely-missing-workflow"))).toBe(true);
  });

  test("flags every retired name from the seed list", () => {
    for (const entry of retiredNames.names as Array<{ name: string; match?: string }>) {
      const line =
        entry.match === "label" ? `Do not block on the \`${entry.name}\` label.` : `Use ${entry.name} here.`;
      const findings = findingsFor(line);
      expect(
        findings.some((finding: { message: string }) => finding.message.includes(entry.name)),
        `expected retired name ${entry.name} to warn`,
      ).toBe(true);
    }
  });

  test("empty scan input fails instead of passing quietly", () => {
    const findings = collectFindings({
      files: [],
      readFile: () => "",
      trackedFiles: [],
      scripts: [],
      workflows: { names: new Set(), files: new Set() },
      allowlist,
      retiredNames,
    });
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]?.message).toMatch(/empty scan/i);
  });

  test("empty instruction file fails instead of passing quietly", () => {
    const findings = findingsFor("   \n");
    expect(findings.some((finding: { message: string }) => /empty input must fail/i.test(finding.message))).toBe(true);
  });

  test("allowlist entries without a reason fail", () => {
    const findings = collectFindings({
      files: ["AGENTS.md"],
      readFile: () => "See `README.md`.\n",
      trackedFiles: listTrackedFiles(root),
      scripts: Object.keys(pkg.scripts),
      workflows: listWorkflowIndex(root),
      allowlist: { entries: [{ token: "agent-finish", reason: "" }] },
      retiredNames,
    });
    expect(findings.some((finding: { message: string }) => /missing token or reason/i.test(finding.message))).toBe(true);
  });

  test("fixed tree is quiet and still scans AGENTS.md and CLAUDE.md", () => {
    const scanned = collectScanFiles(root);
    expect(scanned).toEqual(expect.arrayContaining(["AGENTS.md", "CLAUDE.md"]));
    expect(scanRepo(root)).toEqual([]);
    const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
    expect(agents).toContain("/Users/sawbeck/Projects/seascape-ops/scripts/hostaway-poller.js");
    expect(agents).not.toContain("import-hostaway-conversations.js");
  });

  test("CLI stays warning-only and exits 0 on a stale replay", () => {
    const result = spawnSync(process.execPath, ["scripts/check-agent-pointers.mjs"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(result.status).toBe(0);

    const replay = findingsFor(ORIGINAL_STALE_LINE);
    expect(replay.length).toBeGreaterThan(0);
  });
});
