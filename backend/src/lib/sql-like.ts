/** Escapes LIKE wildcards (and the escape character itself) so a text is matched as typed. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}
