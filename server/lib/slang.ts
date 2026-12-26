/**
 * Bahasa Indonesia lisan menjadi ejaan baku, hanya untuk dibaca penerjemah (tulisan di proyek tidak diubah).
 * Tanpa ini model kecil sering salah paham: "serame ini" dikira "seburuk ini", "males" dikira "takut".
 * Kata yang juga punya arti baku lain (gua, dah, pas) sengaja tidak dimasukkan.
 */
const WORDS: Record<string, string> = Object.fromEntries(`gue saya|gw saya|lo kamu|lu kamu|elo kamu|elu kamu|nggak tidak|enggak tidak|ngga tidak|gak tidak|ga tidak|kagak tidak|gapapa tidak apa-apa|gpp tidak apa-apa
rame ramai|serame seramai|bakal akan|bakalan akan|sampe sampai|nyampe sampai|udah sudah|udahan selesai|belom belum|pengen ingin|pingin ingin|kepengen ingin|pengin ingin|temen teman|temen-temen teman-teman|males malas|aja saja|gede besar|segede sebesar|bener benar|bener-bener benar-benar|beneran sungguhan
tajem tajam|kalo kalau|dapet dapat|kayak seperti|kek seperti|gini begini|gitu begitu|kayaknya sepertinya|mantep mantap|ntar nanti|entar nanti|tar nanti|liat lihat|ngeliat melihat|keliatan kelihatan|gimana bagaimana|gmn bagaimana|knp kenapa|ngapain sedang apa|laper lapar|serem seram|pake pakai|make memakai|tau tahu|ngerti mengerti|emang memang|emangnya memangnya
seneng senang|kesel kesal|capek lelah|cape lelah|pinter pintar|cakep bagus|kenceng kencang|deket dekat|anget hangat|adem sejuk|seger segar|item hitam|ijo hijau|puter putar|muter berputar|ampe sampai|ama sama|sm sama|trus lalu|yg yang|dgn dengan|utk untuk|bgt sekali|jg juga|krn karena|dr dari|tp tapi|sy saya|org orang|bikin membuat|bikinin membuatkan
nyobain mencoba|nyoba mencoba|nyari mencari|nyariin mencari|nonton menonton|nanya bertanya|nunggu menunggu|nungguin menunggu|ngomong berbicara|ngomongin membicarakan|ngobrol mengobrol|ngasih memberi|kasih beri|ngambil mengambil|ngajak mengajak|ngebut melaju kencang|ngecek memeriksa|nyetir menyetir|nyebrang menyeberang|naro menaruh|naruh menaruh|mager malas bergerak|ngantuk mengantuk|nginep menginap|nongkrong berkumpul santai|jajan membeli camilan`.split(/[|\n]/).map((x) => { const i = x.indexOf(' '); return [x.slice(0, i), x.slice(i + 1)]; }));
const like = (from: string, to: string) => (/^\p{Lu}/u.test(from) ? to.charAt(0).toLocaleUpperCase('id') + to.slice(1) : to);
export function plainIndonesian(text: string): string {
  return text
    .replace(/\b(abis|habis)(?= (ini|itu|dari)\b)/gi, (w) => like(w, 'setelah')).replace(/\babis\b/gi, (w) => like(w, 'habis'))
    .replace(/\p{L}+(?:-\p{L}+)*/gu, (w) => { const to = WORDS[w.toLocaleLowerCase('id')]; return to ? like(w, to) : w; });
}
