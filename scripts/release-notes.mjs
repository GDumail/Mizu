// Prints the changelog.json entry for a version as Markdown (used by CI release notes).
import { readFileSync } from 'node:fs';

const version = process.argv[2];
const log = JSON.parse(readFileSync(new URL('../changelog.json', import.meta.url), 'utf8'));
const entry = log.find(e => e.version === version) ?? log[0];
const lines = [`## ${entry.title}`, '', ...entry.changes.map(c => `- ${c}`), '', `Build ${process.env.GITHUB_RUN_NUMBER ?? ''} · ${process.env.GITHUB_SHA?.slice(0, 7) ?? ''}`];
console.log(lines.join('\n'));
