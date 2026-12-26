/** After a failed test run in CI: put the important part of the log in an annotation, also when Node itself stopped before the reporter could speak. */
import { existsSync, readFileSync } from 'node:fs';

const file = process.argv[2], escape = (s) => s.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
const lines = existsSync(file) ? readFileSync(file, 'utf8').replace(/\u001b\[[0-9;]*m/g, '').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('::error')) : [];
const from = lines.findLastIndex((l) => l.includes('failing tests:')), odd = lines.filter((l) => /^✖|Error\b|not ok|Assertion|exit code/i.test(l)).slice(0, 25);
const say = (title, text) => { if (text.length) console.log(`\n::error title=${title}::${escape(text.join('\n').slice(0, 3500))}`); };
say('Failing tests', from >= 0 ? lines.slice(from, from + 60) : odd);
say('End of the test log', lines.slice(-30));
