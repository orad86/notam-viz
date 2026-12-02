// Prints scripts/capture-bookmarklet.js as a javascript: URL to paste into a
// bookmark's URL field. Drops whole-line comments; percent-encodes the rest
// so newlines survive the URL parser.
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./capture-bookmarklet.js', import.meta.url), 'utf8');
const body = source
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .map((line) => line.trim())
  .filter(Boolean)
  .join('\n');

console.log(`javascript:${encodeURIComponent(body)}`);
