/**
 * Note-backed Bitwarden items hold values, not files, so a trailing line
 * ending added by `echo` or `cat` is not part of the value and breaks
 * environment consumers such as the AWS CLI. Strip only the trailing line
 * endings; interior newlines (multiline keys, JSON, certificates) are kept.
 * Attachment-backed items are files and must stay byte-exact.
 */
export function stripTrailingLineEndings(value: string): string {
  let end = value.length;
  while (end > 0) {
    const code = value.charCodeAt(end - 1);
    if (code !== 0x0a && code !== 0x0d) break;
    end--;
  }
  return end === value.length ? value : value.slice(0, end);
}
