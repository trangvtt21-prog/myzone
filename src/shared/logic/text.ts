/** Lower case without accents, so "hoc" also finds "Học". */
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

/** True when every word of the query appears somewhere in the text. */
export function matches(text: string, query: string): boolean {
  const t = fold(text);
  return fold(query).split(/\s+/).filter(Boolean).every((w) => t.includes(w));
}
