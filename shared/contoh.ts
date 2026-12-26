/**
 * Contoh proyek ("Mulai dari contoh"): susunan bagian lengkap dengan judul, transisi, panjang yang disarankan, dan petunjuk rekaman.
 * Setelah dipakai, hasilnya proyek biasa: tiap bagian berupa klip kosong (shared/slot.ts) yang tinggal diisi, dan judulnya overlay
 * biasa dari shared/templates.ts. Tidak ada gambar atau musik bawaan, jadi tidak ada hak cipta yang perlu dipikirkan.
 */
import { newId, type OpInput } from './ops.ts';
import { Clip, LOOKS, type Canvas, type Captions, type Project } from './project.ts';
import { SLOT_MEDIA } from './slot.ts';
import { builtinTemplates, placeTemplate } from './templates.ts';
import { layoutClips } from './timeline.ts';

type TransitionName = Clip['transition']['type'];
export interface Title {
  /** id template judul bawaan */
  use: string;
  /** isi teksnya, menurut urutan teks di template; null = biarkan. {nama} diganti isian pemakai, {nama^} huruf pertamanya */
  text: (string | null)[];
  /** detik sesudah bagiannya mulai */
  at?: number;
  seconds?: number;
  /** tulisannya berada di dalam bentuk kecil (stiker, pita), jadi lebarnya dijaga mendekati aslinya */
  tight?: boolean;
}
export interface Section {
  name: string;
  /** rekaman apa yang ditaruh di sini, dan cara merekamnya */
  hint: string;
  seconds: number;
  titles?: Title[];
  /** transisi masuk; tanpa ini memakai transisi contoh */
  enter?: [TransitionName, number];
  /** bagian ini membuka bab baru */
  chapter?: string;
  /** foto atau video diperbesar pelan sepanjang tampil */
  slowZoom?: boolean;
}
export interface Field { id: string; label: string; example: string }
export interface Contoh {
  id: string;
  name: string;
  /** satu kalimat: untuk apa contoh ini */
  about: string;
  /** bentuk video yang disarankan */
  goal: '360' | 'landscape-1080' | 'portrait-1080' | 'square-1080';
  enter: [TransitionName, number];
  /** gaya warna seluruh video, dari LOOKS */
  look?: string;
  caption?: Partial<Captions>;
  /** pertanyaan singkat yang mengisi judul */
  fields: Field[];
  sections: Section[];
  /** saran sesudah semua bagian terisi */
  next: string[];
}

export const CONTOH: Contoh[] = [
  {
    id: 'desa-wisata', name: 'Promosi desa wisata', about: 'Kenalkan desa: suasana, kegiatan, makanan, dan cara datang.', goal: 'landscape-1080', enter: ['dissolve', 0.7], look: 'sawah',
    fields: [{ id: 'nama', label: 'Nama desa wisata', example: 'Desa Wisata Sukamaju' }, { id: 'daerah', label: 'Kecamatan atau kabupaten', example: 'Kabupaten Garut' }, { id: 'kontak', label: 'Nomor atau akun yang bisa dihubungi', example: '0812-3456-7890' }],
    sections: [
      { name: 'Pemandangan pembuka', hint: 'Pemandangan terbaik desa, direkam pelan atau dari ketinggian. Pagi atau sore cahayanya paling bagus.', seconds: 7, titles: [{ use: 'nusa-tumpal', text: ['{nama}', '{daerah}'], at: 0.8, seconds: 5.4 }], enter: ['none', 0], chapter: 'Selamat datang' },
      { name: 'Suasana desa', hint: 'Jalan desa, rumah, sawah, anak bermain. Cukup kamera diam 5 detik per tempat.', seconds: 6 },
      { name: 'Warga menyambut', hint: 'Warga atau pengelola menyapa ke kamera. Minta mereka bicara dekat kamera supaya suaranya jelas.', seconds: 9, titles: [{ use: 'nusa-parang', text: ['Nama pengelola', 'Pengelola desa wisata'], at: 0.6, seconds: 5 }] },
      { name: 'Kegiatan pertama', hint: 'Kegiatan yang bisa diikuti tamu, misalnya menanam padi atau membatik. Rekam tangan dari dekat.', seconds: 9, titles: [{ use: 'bab-kartu', text: ['1', 'Ikut menanam padi'], seconds: 4 }], chapter: 'Kegiatan' },
      { name: 'Kegiatan kedua', hint: 'Kegiatan lain yang suasananya berbeda, misalnya jalan ke air terjun atau bermain di sungai.', seconds: 9, titles: [{ use: 'bab-kartu', text: ['2', 'Jelajah sungai'], seconds: 4 }] },
      { name: 'Makanan khas', hint: 'Makanan khas saat dimasak atau disajikan. Dekatkan kamera sampai uapnya terlihat.', seconds: 7, titles: [{ use: 'sorot-tahu', text: ['Semua bahannya dari kebun warga', 'Tahukah kamu?'], at: 0.5, seconds: 5.5 }], chapter: 'Makanan khas' },
      { name: 'Tempat menginap', hint: 'Kamar, teras, atau pemandangan dari homestay.', seconds: 6, slowZoom: true },
      { name: 'Tamu bercerita', hint: 'Tamu bercerita singkat apa yang paling mereka suka.', seconds: 9, titles: [{ use: 'kutip-sorot', text: ['Rasanya seperti *pulang kampung*'], at: 1, seconds: 4.5 }], chapter: 'Kata tamu dan cara datang' },
      { name: 'Ajakan datang', hint: 'Pemandangan luas atau warga melambaikan tangan.', seconds: 8, titles: [{ use: 'nusa-mendung', text: ['Ayo berkunjung!', '{kontak}'], at: 0.6, seconds: 7.2 }], enter: ['fadeblack', 0.8] },
    ],
    next: ['Tambahkan musik yang tenang di panel Musik. Suaranya mengecil sendiri saat ada yang bicara.', 'Kode QR ke lokasi atau WhatsApp bisa ditempel di bagian penutup.'],
  },
  {
    id: 'vlog', name: 'Vlog perjalanan', about: 'Dari berangkat sampai pulang, dengan pembuka yang membuat orang ingin menonton.', goal: 'landscape-1080', enter: ['whipleft', 0.4], look: 'tropis',
    fields: [{ id: 'tempat', label: 'Mau ke mana?', example: 'Pantai Selatan' }, { id: 'daerah', label: 'Kota atau provinsi', example: 'Yogyakarta' }, { id: 'nama', label: 'Namamu', example: 'Rani' }],
    sections: [
      { name: 'Cuplikan paling seru', hint: 'Momen paling seru dari seluruh perjalanan. Lima detik pertama menentukan orang lanjut menonton atau tidak.', seconds: 5, titles: [{ use: 'buka-tumpuk', text: ['SEHARIAN DI', '{tempat}', 'ternyata begini rasanya'], at: 0.3, seconds: 4.4 }], enter: ['none', 0], chapter: 'Berangkat' },
      { name: 'Sapaan', hint: 'Kamu menyapa penonton dan bilang mau ke mana. Hadapkan wajah ke arah cahaya.', seconds: 10, titles: [{ use: 'nama-coret', text: ['{nama}', 'teman jalanmu hari ini'], at: 0.8, seconds: 5 }] },
      { name: 'Di perjalanan', hint: 'Jalanan dari jendela, naik motor, atau kereta. Boleh dipercepat supaya terasa cepat sampai.', seconds: 7 },
      { name: 'Sampai di lokasi', hint: 'Gerbang, papan nama, atau pemandangan pertama yang kamu lihat.', seconds: 8, titles: [{ use: 'lokasi-pin', text: ['{tempat}', '{daerah}'], at: 0.5, seconds: 5 }], chapter: 'Sampai' },
      { name: 'Berkeliling', hint: 'Jalan sambil merekam. Pegang kamera dengan dua tangan dan melangkah pelan.', seconds: 12 },
      { name: 'Kegiatan utama', hint: 'Hal yang paling ingin kamu ceritakan: berenang, mendaki, atau mencoba sesuatu.', seconds: 14, chapter: 'Kegiatan' },
      { name: 'Makan', hint: 'Makanannya dari dekat, lalu reaksimu saat suapan pertama.', seconds: 8, titles: [{ use: 'harga-label', text: ['mulai', 'Rp15 rb'], at: 0.8, seconds: 4, tight: true }] },
      { name: 'Tips singkat', hint: 'Kamu memberi satu atau dua tips: jam terbaik, biaya, atau yang perlu dibawa.', seconds: 10, titles: [{ use: 'daftar-centang', text: ['Yang perlu dibawa', 'Air minum', 'Topi atau payung', 'Uang tunai'], at: 0.5, seconds: 7 }], chapter: 'Tips' },
      { name: 'Penutup', hint: 'Matahari terbenam atau kamu berpamitan. Ajak penonton menulis komentar.', seconds: 9, titles: [{ use: 'ajak-langganan', text: ['LANGGANAN'], at: 2, seconds: 5 }], enter: ['dissolve', 0.8] },
    ],
    next: ['Pilih musik dulu, lalu pakai “Paskan potongan ke ketukan” di Efek suara, bagian Ketukan musik.', 'Bagian yang kamu bicara bisa diberi teks otomatis.'],
  },
  {
    id: 'homestay', name: 'Profil homestay', about: 'Ajak calon tamu berkeliling kamar, fasilitas, dan harganya.', goal: 'landscape-1080', enter: ['dissolve', 0.6], look: 'hangat',
    fields: [{ id: 'nama', label: 'Nama penginapan', example: 'Homestay Melati' }, { id: 'daerah', label: 'Lokasi', example: 'Dieng, Wonosobo' }, { id: 'harga', label: 'Harga mulai', example: 'Rp250.000' }, { id: 'kontak', label: 'Nomor pemesanan', example: '0812-3456-7890' }],
    sections: [
      { name: 'Tampak depan', hint: 'Bangunan dari depan pada pagi hari. Sapu halaman dan singkirkan kendaraan dulu.', seconds: 6, titles: [{ use: 'buka-bioskop', text: ['{nama}', '{daerah}'], at: 0.5, seconds: 5 }], enter: ['none', 0], slowZoom: true },
      { name: 'Pintu masuk', hint: 'Berjalan pelan dari halaman masuk ke dalam rumah.', seconds: 6 },
      { name: 'Kamar tidur', hint: 'Dari pojok kamar supaya terlihat luas. Buka gorden dan nyalakan lampu.', seconds: 7, titles: [{ use: 'nama-garis', text: ['Kamar tidur', 'untuk 2 orang'], at: 0.4, seconds: 5 }], slowZoom: true },
      { name: 'Kamar mandi', hint: 'Kamar mandi yang bersih dan kering, dari pintu.', seconds: 5, titles: [{ use: 'nama-garis', text: ['Kamar mandi', 'air hangat 24 jam'], at: 0.4, seconds: 4 }] },
      { name: 'Ruang bersama', hint: 'Teras, dapur, atau ruang keluarga saat dipakai tamu.', seconds: 6, titles: [{ use: 'daftar-centang', text: ['Yang kamu dapat', 'Sarapan rumahan', 'Wifi gratis', 'Parkir luas'], at: 0.4, seconds: 5.4 }] },
      { name: 'Sarapan', hint: 'Sarapan di meja, rekam dari atas lalu dari samping.', seconds: 5 },
      { name: 'Pemandangan sekitar', hint: 'Apa yang terlihat dari jendela atau yang bisa dicapai dengan jalan kaki.', seconds: 7 },
      { name: 'Harga dan pemesanan', hint: 'Foto atau video terbaik penginapanmu sebagai latar harga.', seconds: 8, titles: [{ use: 'nusa-truntum', text: ['Mulai {harga} per malam', 'pesan lewat {kontak}'], at: 0.5, seconds: 7 }], slowZoom: true },
    ],
    next: ['Kalau punya kamera 360, buat juga tur virtualnya supaya tamu bisa melihat-lihat sendiri.', 'Tempel kode QR WhatsApp di bagian harga.'],
  },
  {
    id: 'umkm', name: 'Promosi produk UMKM', about: 'Tunjukkan produk, cara membuatnya, kata pembeli, lalu harganya.', goal: 'portrait-1080', enter: ['slideleft', 0.35], look: 'lezat',
    fields: [{ id: 'nama', label: 'Nama produk', example: 'Keripik Bu Sri' }, { id: 'harga', label: 'Harga', example: 'Rp15.000' }, { id: 'kontak', label: 'Cara memesan', example: 'WA 0812-3456-7890' }],
    sections: [
      { name: 'Produk dari dekat', hint: 'Produk di dekat jendela, tanpa lampu kilat. Putar pelan produknya atau kameranya.', seconds: 4, titles: [{ use: 'buka-tegas', text: ['SUDAH COBA', '{nama}?'], at: 0.2, seconds: 3.6 }], enter: ['none', 0] },
      { name: 'Masalah pembeli', hint: 'Situasi saat orang butuh produk ini, misalnya lapar di jam kerja.', seconds: 4 },
      { name: 'Cara dibuat', hint: 'Tangan yang sedang membuat produk. Orang percaya kalau melihat prosesnya.', seconds: 6, titles: [{ use: 'kutip-sorot', text: ['Dibuat *setiap pagi* di dapur sendiri'], at: 0.4, seconds: 4.5 }] },
      { name: 'Dipakai atau dimakan', hint: 'Seseorang mencoba produknya. Rekam reaksi pertamanya, jangan diulang.', seconds: 5 },
      { name: 'Kata pembeli', hint: 'Pembeli memberi pendapat singkat, atau foto pesan dari mereka.', seconds: 6, titles: [{ use: 'kutip-balon', text: ['Renyah, tidak berminyak!'], at: 0.3, seconds: 4.5 }] },
      { name: 'Harga dan cara pesan', hint: 'Semua pilihan produk ditata rapi, dari atas.', seconds: 6, titles: [{ use: 'harga-ledak', text: ['MULAI', '{harga}'], at: 0.3, seconds: 5.5, tight: true }, { use: 'nama-balok', text: ['Pesan sekarang', '{kontak}'], at: 1, seconds: 4.9 }] },
    ],
    next: ['Hentikan orang menggulir: bagian pertama paling lama 3-4 detik.', 'Hapus latar foto produkmu, lalu tempel sebagai gambar.'],
  },
  {
    id: 'tutorial', name: 'Tutorial layar', about: 'Penjelasan langkah demi langkah, cocok dengan rekaman layar.', goal: 'landscape-1080', enter: ['none', 0], caption: { style: 'kotak' },
    fields: [{ id: 'judul', label: 'Apa yang dijelaskan?', example: 'Membuat toko online' }, { id: 'nama', label: 'Namamu', example: 'Dimas' }],
    sections: [
      { name: 'Hasil akhirnya dulu', hint: 'Tunjukkan hasil jadinya beberapa detik, supaya penonton tahu apa yang didapat.', seconds: 6, titles: [{ use: 'buka-kapur', text: ['{judul}'], at: 0.3, seconds: 5 }], chapter: 'Hasilnya' },
      { name: 'Perkenalan', hint: 'Kamu bicara ke webcam: siapa kamu dan apa yang dibutuhkan sebelum mulai.', seconds: 12, titles: [{ use: 'nama-kapsul', text: ['{nama}', '{nama^}'], at: 0.6, seconds: 5 }], enter: ['dissolve', 0.5] },
      { name: 'Langkah pertama', hint: 'Rekaman layar langkah pertama. Perbesar bagian yang diklik dengan zoom.', seconds: 25, titles: [{ use: 'bab-kartu', text: ['1', 'Siapkan bahannya'], seconds: 4 }], chapter: 'Langkah 1' },
      { name: 'Langkah kedua', hint: 'Rekaman layar langkah kedua. Potong bagian menunggu.', seconds: 25, titles: [{ use: 'bab-kartu', text: ['2', 'Mulai mengatur'], seconds: 4 }], chapter: 'Langkah 2' },
      { name: 'Langkah ketiga', hint: 'Rekaman layar langkah ketiga sampai berhasil.', seconds: 25, titles: [{ use: 'bab-kartu', text: ['3', 'Periksa hasilnya'], seconds: 4 }], chapter: 'Langkah 3' },
      { name: 'Kesalahan yang sering terjadi', hint: 'Tunjukkan satu kesalahan umum dan cara memperbaikinya.', seconds: 14, titles: [{ use: 'sorot-tahu', text: ['Kalau tombolnya tidak muncul, muat ulang halamannya', 'Sering terjadi'], at: 0.5, seconds: 6 }], chapter: 'Kalau gagal' },
      { name: 'Penutup', hint: 'Rangkum dalam satu kalimat, lalu sebutkan video berikutnya.', seconds: 12, titles: [{ use: 'ajak-suka', text: ['Suka kalau ini membantu'], at: 2, seconds: 4.5 }], enter: ['dissolve', 0.5], chapter: 'Penutup' },
    ],
    next: ['Rekam layarmu langsung dari aplikasi ini lewat tombol Rekam.', 'Potong jeda dan “eee” otomatis di Alat pintar, lalu tambahkan teks otomatis.'],
  },
  {
    id: 'resep', name: 'Resep masakan', about: 'Bahan, langkah memasak, sampai hidangan siap disantap.', goal: 'landscape-1080', enter: ['dissolve', 0.4], look: 'lezat',
    fields: [{ id: 'nama', label: 'Nama masakan', example: 'Nasi goreng kampung' }, { id: 'waktu', label: 'Lama memasak (menit)', example: '15' }, { id: 'porsi', label: 'Untuk berapa porsi', example: '2' }],
    sections: [
      { name: 'Hidangan jadi', hint: 'Hidangan jadi dari dekat, masih beruap. Ini yang membuat orang ingin mencoba.', seconds: 6, titles: [{ use: 'resep-info', text: ['{nama}', '{waktu}', 'menit', '{porsi}', 'porsi', 'Mudah', 'dibuat'], at: 0.4, seconds: 5.4 }], enter: ['none', 0], chapter: 'Hidangan dan bahan' },
      { name: 'Bahan-bahan', hint: 'Semua bahan ditata di meja, direkam dari atas.', seconds: 9, titles: [{ use: 'resep-bahan', text: ['Bahan', null], at: 0.4, seconds: 8.2 }] },
      { name: 'Menyiapkan bumbu', hint: 'Mengiris atau mengulek bumbu, dari dekat. Biarkan suaranya terdengar.', seconds: 10, titles: [{ use: 'bab-kartu', text: ['1', 'Haluskan bumbu'], seconds: 4 }], chapter: 'Memasak' },
      { name: 'Memasak', hint: 'Bahan masuk ke wajan. Lap lensa kalau terkena uap.', seconds: 12, titles: [{ use: 'bab-kartu', text: ['2', 'Tumis sampai harum'], seconds: 4 }] },
      { name: 'Mencampur', hint: 'Bahan utama dimasukkan dan diaduk.', seconds: 10, titles: [{ use: 'bab-kartu', text: ['3', 'Masukkan bahan utama'], seconds: 4 }] },
      { name: 'Menyajikan', hint: 'Menata di piring, pelan dari samping.', seconds: 7, slowZoom: true, chapter: 'Penyajian' },
      { name: 'Mencicipi', hint: 'Suapan pertama. Tunjukkan reaksimu.', seconds: 7, titles: [{ use: 'ajak-komentar', text: ['Mau resep apa lagi? Tulis di komentar'], at: 1, seconds: 5 }] },
    ],
    next: ['Bagian mengaduk yang lama bisa dipercepat 4x di panel kanan.', 'Takaran di daftar bahan tinggal diklik lalu diketik ulang.'],
  },
  {
    id: 'acara', name: 'Dokumentasi acara', about: 'Pernikahan, upacara adat, wisuda, atau kegiatan warga, urut sesuai jalannya acara.', goal: 'landscape-1080', enter: ['dissolve', 1], look: 'nikah',
    fields: [{ id: 'acara', label: 'Nama acara', example: 'Sedekah Bumi' }, { id: 'tanggal', label: 'Hari dan tanggal', example: 'Minggu, 12 Oktober' }, { id: 'tempat', label: 'Tempat', example: 'Balai Desa Sukamaju' }],
    sections: [
      { name: 'Suasana sebelum acara', hint: 'Dekorasi, kursi, atau warga yang sedang menyiapkan. Tanpa bicara.', seconds: 8, titles: [{ use: 'nusa-songket', text: ['{acara}', '{tanggal}'], at: 0.8, seconds: 6 }], enter: ['none', 0], chapter: 'Persiapan' },
      { name: 'Tempat acara', hint: 'Tempatnya dari jauh supaya terlihat seluruhnya.', seconds: 6, titles: [{ use: 'nusa-tenun', text: ['{tempat}', '{tanggal}'], at: 0.5, seconds: 5 }] },
      { name: 'Tamu berdatangan', hint: 'Tamu datang, bersalaman, dan tertawa.', seconds: 8 },
      { name: 'Pembukaan', hint: 'Sambutan atau doa pembuka. Taruh kamera di tripod dekat pengeras suara.', seconds: 12, titles: [{ use: 'nama-berita', text: ['Nama pemberi sambutan', 'Kepala desa'], at: 1, seconds: 5.5 }], chapter: 'Pembukaan' },
      { name: 'Acara inti', hint: 'Bagian terpenting acara. Siapkan dua kamera kalau bisa, karena tidak bisa diulang.', seconds: 20, chapter: 'Acara inti' },
      { name: 'Momen haru', hint: 'Wajah keluarga atau peserta dari dekat.', seconds: 8 },
      { name: 'Makan bersama', hint: 'Suasana makan dan mengobrol.', seconds: 8, chapter: 'Kebersamaan' },
      { name: 'Foto bersama', hint: 'Foto bersama. Foto biasa juga bisa, nanti diperbesar pelan.', seconds: 7, slowZoom: true },
      { name: 'Penutup', hint: 'Lampu, langit sore, atau tangan melambai.', seconds: 8, titles: [{ use: 'nusa-truntum', text: ['Terima kasih sudah hadir', '{acara}'], at: 0.8, seconds: 6.5 }], enter: ['fadeblack', 1] },
    ],
    next: ['Buat satu versi panjang untuk keluarga dan satu versi pendek lewat “Versi Shorts”.', 'Minta izin sebelum menampilkan wajah tamu, atau pakai sensor wajah.'],
  },
  {
    id: 'pendek', name: 'Shorts / Reels', about: 'Video tegak 25 detik dengan kait di awal dan ajakan di akhir.', goal: 'portrait-1080', enter: ['whipleft', 0.3], look: 'cerah', caption: { style: 'membesar', y: 0.7 },
    fields: [{ id: 'kait', label: 'Kalimat pembuka yang bikin penasaran', example: 'Tempat ini jarang ada yang tahu' }, { id: 'tempat', label: 'Nama tempat atau topik', example: 'Curug Panjang' }],
    sections: [
      { name: 'Kait', hint: 'Gambar paling menarik. Tiga detik pertama harus langsung terlihat apa isinya.', seconds: 3, titles: [{ use: 'kutip-sorot', text: ['*{kait}*'], seconds: 3 }], enter: ['none', 0] },
      { name: 'Jawabannya', hint: 'Langsung tunjukkan tempat atau bendanya.', seconds: 4, titles: [{ use: 'lokasi-pin', text: ['{tempat}', 'simpan dulu, nanti lupa'], at: 0.2, seconds: 3.6 }] },
      { name: 'Alasan pertama', hint: 'Satu hal yang membuatnya istimewa.', seconds: 4, titles: [{ use: 'bab-kartu', text: ['1', 'Airnya jernih'], seconds: 3.4 }] },
      { name: 'Alasan kedua', hint: 'Hal kedua, ambil dari sudut yang berbeda.', seconds: 4, titles: [{ use: 'bab-kartu', text: ['2', 'Masuknya murah'], seconds: 3.4 }] },
      { name: 'Alasan ketiga', hint: 'Hal ketiga. Boleh kejutan.', seconds: 4, titles: [{ use: 'bab-kartu', text: ['3', 'Belum ramai'], seconds: 3.4 }] },
      { name: 'Ajakan', hint: 'Kamu atau temanmu di lokasi, menghadap kamera.', seconds: 5, titles: [{ use: 'ajak-komentar', text: ['Mau ke sini sama siapa? Tulis di komentar'], at: 0.4, seconds: 4.5 }] },
    ],
    next: ['Pakai musik yang sedang ramai langsung di aplikasi TikTok atau Instagram supaya aman dari hak cipta.', 'Tambahkan teks otomatis: banyak orang menonton tanpa suara.'],
  },
];
export const findContoh = (id: string) => CONTOH.find((x) => x.id === id);
export const contohSeconds = (t: Contoh) => layoutClips(contohClips(t)).at(-1)!.end;

const filled = (s: string, t: Contoh, values: Record<string, string>) => s.replace(/\{(\w+)(\^?)\}/g, (all, id: string, first: string) => { const f = t.fields.find((x) => x.id === id), v = f && (values[id]?.trim() || f.example); return !v ? all : first ? [...v][0]!.toUpperCase() : v; });

/** Lebar rata-rata satu huruf dalam tinggi huruf; huruf yang tidak disebut dianggap lebar sedang. */
const WIDTH: Record<string, number> = { 'Cormorant SC': 0.62, Cinzel: 0.78, Anton: 0.46, 'Bebas Neue': 0.42, Oswald: 0.47, Poppins: 0.62, Montserrat: 0.64, 'Great Vibes': 0.42, Lobster: 0.46, 'Kaushan Script': 0.5, 'Cormorant Garamond': 0.45, Caveat: 0.42, 'Playfair Display': 0.54 };
/**
 * Isian yang lebih panjang dari contoh aslinya dikecilkan supaya jumlah barisnya tetap; tanpa ini nama yang panjang menimpa baris di bawahnya.
 * Lebarnya diperkirakan dari jumlah huruf karena di sini belum tentu ada kanvas dengan hurufnya.
 */
function fitText<T extends { text: string; size: number; maxWidth: number; font: string; spacing: number; uppercase: boolean; boxColor: string | null; boxPadX: number }>(o: T, was: string, wide: number, tight = false): T {
  const longest = (s: string) => Math.max(...s.replaceAll('*', '').split('\n').map((x) => x.length)), em = ((WIDTH[o.font] ?? 0.56) * (o.uppercase ? 1.18 : 1) + o.spacing), room = o.maxWidth * wide - (o.boxColor ? o.boxPadX * 2 * o.size : 0);
  const rows = Math.max(1, Math.round((longest(was) * em * o.size) / room)), need = (longest(o.text) * em * o.size) / (room * rows * (rows > 1 ? 0.88 : 1)), over = tight ? Math.max(need, longest(o.text) / (longest(was) * 1.55)) : need;
  return over > 1 ? { ...o, size: Math.round(Math.max(o.size * 0.42, o.size / over) * 1e4) / 1e4 } : o;
}
function contohClips(t: Contoh): Clip[] {
  return t.sections.map((s, i) => {
    const [type, duration] = i ? s.enter ?? t.enter : (['none', 0] as const);
    return Clip.parse({
      id: `bagian${i}`, mediaId: SLOT_MEDIA, name: s.name, slot: { hint: s.hint, seconds: s.seconds }, in: 0, out: s.seconds, transition: { type, duration: duration || 0.6 },
      // Zoom pelan hanya berlaku untuk rekaman dan foto biasa; pada rekaman 360 arah pandangnya kembali ke depan.
      ...(s.slowZoom && { camera: [{ t: 0, yaw: 0, pitch: 0, fov: 100, ease: 'linear' }, { t: s.seconds, yaw: 0, pitch: 0, fov: 90, ease: 'linear' }] }),
    });
  });
}
/** Operasi yang mengubah proyek kosong menjadi contoh ini. `values` = isian pemakai; yang dikosongkan memakai contohnya. */
export function contohOps(t: Contoh, canvas: Pick<Canvas, 'width' | 'height'>, values: Record<string, string> = {}): OpInput[] {
  const clips = contohClips(t), placed = layoutClips(clips), titles = new Map(builtinTemplates().map((x) => [x.id, x])), ops: OpInput[] = [];
  const look = t.look ? LOOKS[t.look] : undefined;
  if (look) ops.push({ op: 'project.update', master: { grade: look.grade, ...(look.color && { color: look.color }) } } as OpInput);
  for (const c of clips) ops.push({ op: 'clip.add', clip: { ...c, id: newId('clip') } });
  t.sections.forEach((s, i) => {
    for (const x of s.titles ?? []) {
      const base = titles.get(x.use);
      if (!base) throw new Error(`Template judul "${x.use}" tidak ada`);
      const p = placed[i]!, start = p.start + p.transition + (x.at ?? 0.2), seconds = Math.max(1, Math.min(x.seconds ?? base.duration, p.end - start));
      let n = 0;
      const own = { ...base, items: base.items.map((o) => { if (o.type !== 'text' || o.count) return o; const text = x.text[n++]; return text === null || text === undefined ? o : fitText({ ...o, text: filled(text, t, values) || o.text }, o.text, base.canvas.width / Math.min(base.canvas.width, base.canvas.height), x.tight); }) };
      for (const overlay of placeTemplate(own, canvas, start, seconds)) ops.push({ op: 'overlay.add', overlay });
    }
  });
  const chapters = t.sections.flatMap((s, i) => (s.chapter ? [{ t: placed[i]!.start, name: s.chapter }] : []));
  if (chapters.length) ops.push({ op: 'markers.set', kind: 'chapter', items: chapters });
  if (t.caption) ops.push({ op: 'captions.update', patch: t.caption });
  return ops;
}

// ---------- contoh buatan pemakai ----------
export interface OwnContoh { id: string; name: string; createdAt: string; project: Project }
export interface OwnBrief { id: string; name: string; createdAt: string; sections: { name: string; seconds: number }[]; duration: number; width: number; height: number; output: Project['output'] }
