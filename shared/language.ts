/** Dua bahasa yang dikenal teks otomatis. */
export type Lang = 'id' | 'en';
export const LANG_NAME: Record<Lang, string> = { id: 'Indonesia', en: 'Inggris' };
/** Tebak bahasa dari kata-kata umum. */
export function guessLanguage(text: string): Lang {
  const count = (re: RegExp) => (text.match(re) ?? []).length;
  return count(/\b(the|and|is|are|you|this|that|with|for|of|we|it|to|was)\b/gi) > count(/\b(yang|dan|di|ini|itu|kita|aku|saya|ke|dari|untuk|dengan|nih|ya|ada)\b/gi) ? 'en' : 'id';
}
