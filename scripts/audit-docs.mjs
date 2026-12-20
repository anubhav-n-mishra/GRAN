// Check local inline Markdown links against repository files, including case.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix as path } from 'node:path';

const files = new Set(execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  { encoding: 'utf8' }).split('\0').filter(Boolean));
const targets = new Set(files);
for (const file of files) {
  for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) targets.add(dir);
}
let count = 0;
let links = 0;
for (const file of files) {
  if (!file.endsWith('.md')) continue;
  count++;
  const body = readFileSync(file, 'utf8');
  for (const [, url] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:|^#/i.test(url)) continue;
    const target = path.join(path.dirname(file), url.split(/[?#]/)[0]).replace(/\/$/, '');
    links++;
    if (!targets.has(target)) {
      console.error(file, 'missing local target', url);
      process.exitCode = 1;
    }
  }
}
console.log('Checked', links, 'local links across', count, 'Markdown files');
if (!count || !links) throw new Error('No documentation checked');
