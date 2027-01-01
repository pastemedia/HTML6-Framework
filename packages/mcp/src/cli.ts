#!/usr/bin/env node
import { runStdioMcpServer } from "./stdio.js";

function parseArgs(argv: string[]): { projectRoot?: string; outputDir?: string; chromePath?: string } {
  const out: { projectRoot?: string; outputDir?: string; chromePath?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--project-root" && next) {
      out.projectRoot = next;
      i++;
    } else if (arg === "--output-dir" && next) {
      out.outputDir = next;
      i++;
    } else if (arg === "--chrome-path" && next) {
      out.chromePath = next;
      i++;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
runStdioMcpServer(args);
