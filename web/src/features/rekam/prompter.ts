/** Teleprompter: kecepatan gulir dan pendeteksi "sedang bicara". Tidak ada suara yang dikirim ke mana pun. */
export interface PromptSettings { on: boolean; script: string; wpm: number; size: number; mirror: boolean; follow: boolean }
const KEY = 'editor360.naskah', DEFAULTS: PromptSettings = { on: false, script: '', wpm: 130, size: 38, mirror: false, follow: false };
export const loadPrompt = (): PromptSettings => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return DEFAULTS; } };
export const savePrompt = (p: PromptSettings) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* penyimpanan penuh */ } };

export const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;
/** Lama membaca seluruh naskah, detik. */
export const readingTime = (text: string, wpm: number) => (wordCount(text) / wpm) * 60;

/**
 * Menebak sedang bicara atau diam dari kekuatan suara (0..1). Batasnya mengikuti kebisingan ruangan: kipas angin yang
 * terus berbunyi lama-lama dianggap hening. Jeda antarkata yang pendek tetap dihitung bicara.
 */
export class VoiceGate {
  private floor = 0.3;
  private until = -1;
  talking(level: number, now: number): boolean {
    this.floor += (level - this.floor) * (level < this.floor ? 0.3 : 0.0015);
    if (level > this.floor + 0.14 && level > 0.2) this.until = now + 0.55;
    return now < this.until;
  }
}
