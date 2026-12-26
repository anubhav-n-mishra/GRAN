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
// Match the heading forms used by this repository. Ignore code samples.
const headings = new Map();
function hasSection(file, fragment) {
  if (!headings.has(file)) {
    const ids = new Set();
    let fence = '';
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker) {
        if (!fence) fence = marker[1];
        else if (marker[1].startsWith(fence)) fence = '';
        continue;
      }
      if (fence) continue;
      const heading = line.match(/^#{1,6}\s+(.+)/);
      if (!heading) continue;
      const base = heading[1].trim().toLowerCase()
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-');
      let id = base;
      for (let i = 1; ids.has(id); i++) id = base + '-' + i;
      ids.add(id);
    }
    headings.set(file, ids);
  }
  return headings.get(file).has(decodeURIComponent(fragment));
}
let count = 0;
let sections = 0;
let links = 0;
for (const file of files) {
  if (!file.endsWith('.md')) continue;
  count++;
  const body = readFileSync(file, 'utf8');
  for (const [, url] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/i.test(url)) continue;
    const fragment = url.split('#')[1];
    const target = url.startsWith('#') ? file : path.join(path.dirname(file), url.split(/[?#]/)[0]).replace(/\/$/, '');
    links++;
    if (!targets.has(target)) {
      console.error(file, 'missing local target', url);
      process.exitCode = 1;
    } else if (fragment && target.endsWith('.md')) {
      sections++;
      if (!hasSection(target, fragment)) {
        console.error(file, 'missing local section', url);
        process.exitCode = 1;
      }
    }
  }
}
console.log('Checked', links, 'local links including', sections, 'section references across', count, 'Markdown files');
if (!count || !links) throw new Error('No documentation checked');
