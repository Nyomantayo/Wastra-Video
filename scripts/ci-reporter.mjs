/** Failed tests become GitHub annotations, so the reason shows on the run and the pull request without opening the log. */
import { relative } from 'node:path';

const escape = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A'), property = (s) => escape(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
export default async function* (source) {
  for await (const { type, data } of source) {
    if (type !== 'test:fail' || data.details?.error?.failureType === 'subtestsFailed') continue;
    const error = data.details.error, cause = error?.cause ?? error, text = `${cause?.message ?? cause}\n${String(cause?.stack ?? '').split('\n').filter((l) => /^\s+at .*(tests|server|shared)[\\/]/.test(l)).slice(0, 4).join('\n')}`.trim();
    yield `\n::error ${data.file ? `file=${property(relative(process.cwd(), data.file).replaceAll('\\', '/'))},line=${data.line ?? 1},` : ''}title=${property(data.name)}::${escape(text.slice(0, 3000))}\n`;
  }
}
