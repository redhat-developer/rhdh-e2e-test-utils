const TRAILING_LINE_ENDINGS = /[\r\n]+$/;

/**
 * Note-backed Bitwarden items hold values, not files, so a trailing line
 * ending added by `echo` or `cat` is not part of the value and breaks
 * environment consumers such as the AWS CLI. Strip only the trailing line
 * endings; interior newlines (multiline keys, JSON, certificates) are kept.
 * Attachment-backed items are files and must stay byte-exact.
 */
export function stripTrailingLineEndings(value: string): string {
  return value.replace(TRAILING_LINE_ENDINGS, "");
}
