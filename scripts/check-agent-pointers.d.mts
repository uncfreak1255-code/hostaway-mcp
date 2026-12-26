export type Finding = {
  file: string;
  line: number;
  message: string;
};

export type Allowlist = {
  entries: Array<{ token: string; reason: string }>;
};

export type RetiredNames = {
  names: Array<{ name: string; match?: string; replacedBy?: string }>;
};

export type WorkflowIndex = {
  names: Set<string>;
  files: Set<string>;
};

export function loadJson(filePath: string): any;
export function listTrackedFiles(root?: string): string[];
export function listWorkflowIndex(root?: string): WorkflowIndex;
export function collectScanFiles(root?: string): string[];
export function looksLikePath(token: string): boolean;
export function collectFindings(input: {
  files: string[];
  readFile: (file: string) => string;
  trackedFiles: string[];
  scripts: string[];
  workflows: WorkflowIndex;
  allowlist: Allowlist;
  retiredNames: RetiredNames;
}): Finding[];
export function scanRepo(root?: string): Finding[];
export function formatWarning(finding: Finding): string;
