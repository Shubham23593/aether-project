import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseGitRemoteRepo, summarizeDiff } from "./filters";

const execFileAsync = promisify(execFile);

export type GitContext = {
  root: string;
  remoteUrl: string;
  repoFullName: string;
  branch: string;
};

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    timeout: 5000,
    maxBuffer: 1024 * 1024
  });
  return stdout.trim();
}

export async function detectGitContext(folderPath: string): Promise<GitContext> {
  let root = folderPath;
  let remoteUrl = "";
  let repoFullName = "";
  let branch = "";

  try {
    root = await runGit(folderPath, ["rev-parse", "--show-toplevel"]);
  } catch {
    return { root, remoteUrl, repoFullName, branch };
  }

  try {
    remoteUrl = await runGit(root, ["config", "--get", "remote.origin.url"]);
    repoFullName = parseGitRemoteRepo(remoteUrl) || "";
  } catch {
    remoteUrl = "";
  }

  try {
    branch = await runGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  } catch {
    branch = "";
  }

  return { root, remoteUrl, repoFullName, branch };
}

export async function readFileDiffSummary(repoRoot: string, relativePath: string) {
  try {
    const rawDiff = await runGit(repoRoot, ["diff", "--unified=2", "HEAD", "--", relativePath]);
    if (rawDiff) return summarizeDiff(rawDiff);
  } catch {
    // HEAD may not exist in a fresh repo; fall through to unstaged diff.
  }

  try {
    const unstaged = await runGit(repoRoot, ["diff", "--unified=2", "--", relativePath]);
    return summarizeDiff(unstaged);
  } catch {
    return { addedLines: 0, removedLines: 0, hunks: "" };
  }
}
