export interface OsceMatchableItem {
  id: string;
  label: string;
  meaning?: string | null;
  groups: string[][];
  critical?: boolean;
  weight?: number;
  mustOrder?: boolean;
  verify?: boolean;
  reference_text?: string | null;
}

interface SpokenConceptRule {
  detectPattern: RegExp;
  synonyms: string[];
  /** Jika true dan label fokus ke satu konsep ini (bukan gabungan langkah), satukan grup kaku menjadi grup sinonim lisan. */
  singleConceptRegex?: RegExp;
}

const SPOKEN_CONCEPT_RULES: SpokenConceptRule[] = [
  {
    detectPattern: /\b(salam|sapa|menyapa|assalamualaikum|selamat pagi|selamat siang|selamat sore|selamat malam)\b/i,
    singleConceptRegex: /^(mengucapkan|memberi|beri|ucapkan)?\s*(salam|sapaan|salam pembuka|salam terapeutik)$/i,
    synonyms: [
      'salam',
      'selamat pagi',
      'selamat siang',
      'selamat sore',
      'selamat malam',
      'assalamualaikum',
      'assalamu alaikum',
      'halo',
      'hai',
      'permisi',
      'selamat datang',
      'apa kabar',
    ],
  },
  {
    detectPattern: /\b(perkenal|memperkenalkan|nama perawat|nama saya)\b/i,
    singleConceptRegex: /^(memperkenalkan|perkenalkan|kenalkan)\s*(diri|nama)?$/i,
    synonyms: [
      'perkenalan',
      'perkenalkan',
      'nama saya',
      'saya perawat',
      'saya suster',
      'saya ners',
      'saya bidan',
      'mahasiswa keperawatan',
      'perawat yang bertugas',
      'yang merawat',
      'jaga hari ini',
    ],
  },
  {
    detectPattern: /\b(identifikasi|identitas|gelang|nama pasien|tanggal lahir)\b/i,
    synonyms: [
      'nama lengkap',
      'boleh tahu nama',
      'siapa nama',
      'tanggal lahir',
      'gelang',
      'identitas',
      'identifikasi',
      'usia',
      'umur',
      'alamat',
      'rekam medis',
    ],
  },
  {
    detectPattern: /\b(cuci tangan|mencuci tangan|hand\s?rub|hand\s?wash|hand hygiene|6 langkah|enam langkah)\b/i,
    singleConceptRegex: /^(cuci|mencuci|membersihkan|bersihkan)\s*tangan(\s*6\s*langkah|\s*enam\s*langkah)?$/i,
    synonyms: [
      'cuci tangan',
      'mencuci tangan',
      'bersihkan tangan',
      'membersihkan tangan',
      'handrub',
      'hand rub',
      'handwash',
      'hand wash',
      'hand hygiene',
      'handsanitizer',
      'hand sanitizer',
      'pakai sabun',
      'air mengalir',
      'antiseptik',
    ],
  },
  {
    detectPattern: /\b(persetujuan|informed consent|kesediaan|izin tindakan|setuju|bersedia)\b/i,
    synonyms: [
      'persetujuan',
      'informed consent',
      'setuju',
      'bersedia',
      'apakah ibu bersedia',
      'apakah bapak bersedia',
      'apakah bersedia',
      'izin',
      'izinkan',
      'boleh saya',
      'mohon izin',
    ],
  },
  {
    detectPattern: /\b(tujuan|prosedur|kontrak waktu|menjelaskan tindakan|menjelaskan langkah)\b/i,
    synonyms: [
      'tujuan',
      'bertujuan',
      'untuk mengetahui',
      'untuk memeriksa',
      'prosedur',
      'langkah',
      'saya akan melakukan',
      'kita akan melakukan',
      'kontrak waktu',
      'sekitar',
      'beberapa menit',
      'kurang lebih',
    ],
  },
  {
    detectPattern: /\b(privasi|sampiran|tirai|gorden|menutup pintu)\b/i,
    synonyms: [
      'privasi',
      'sampiran',
      'tirai',
      'gorden',
      'tutup tirai',
      'tutup sampiran',
      'tutup pintu',
      'jaga privasi',
    ],
  },
  {
    detectPattern: /\b(alat|perlengkapan|sarung tangan|handscoon|handschoen)\b/i,
    synonyms: [
      'siapkan alat',
      'persiapkan alat',
      'dekatkan alat',
      'peralatan',
      'sarung tangan',
      'handscoon',
      'handskun',
      'stetoskop',
      'tensimeter',
      'termometer',
    ],
  },
  {
    detectPattern: /\b(posisi|nyaman|rileks|fowler|supinasi)\b/i,
    synonyms: [
      'posisi nyaman',
      'atur posisi',
      'posisikan',
      'nyaman',
      'berbaring',
      'duduk',
      'rileks',
      'fowler',
      'semifowler',
      'supinasi',
    ],
  },
  {
    detectPattern: /\b(terminasi|evaluasi|pamit|terima kasih|kontrak selanjutnya|bel perawat)\b/i,
    synonyms: [
      'evaluasi',
      'bagaimana perasaan',
      'apakah ada keluhan',
      'sudah selesai',
      'terima kasih',
      'pamit',
      'kembali ke ruang',
      'panggil perawat',
      'pencet bel',
      'tekan bel',
      'jika membutuhkan',
    ],
  },
  {
    detectPattern: /\b(tekanan darah|tensi|sistol|diastol)\b/i,
    synonyms: ['tekanan darah', 'tensi', 'sistol', 'diastol', 'mmhg', 'tensimeter', 'manset'],
  },
];

/**
 * Memperluas grup kata kunci checklist OSCE dengan variasi ucapan lisan bahasa Indonesia sehari-hari
 * agar pencocokan lokal langsung responsif tanpa menunggu putusan AI dan tetap akurat maknanya.
 */
export function enrichOsceItemsWithSpokenSynonyms<T extends OsceMatchableItem>(items: T[]): T[] {
  return items.map((item) => {
    const labelText = (item.label || '').trim();
    const combinedContext = `${labelText} ${item.meaning || ''}`.trim();
    const existingGroups = Array.isArray(item.groups) && item.groups.length > 0
      ? item.groups.map((g) => [...g])
      : [[labelText.toLowerCase()]];

    let nextGroups = existingGroups;

    for (const rule of SPOKEN_CONCEPT_RULES) {
      if (!rule.detectPattern.test(combinedContext)) continue;

      if (rule.singleConceptRegex && rule.singleConceptRegex.test(labelText)) {
        // Langkah tunggal (mis. "Mengucapkan salam"): satukan semua sinonim ke 1 grup agar tidak terlalu kaku
        const flattened = Array.from(new Set([...nextGroups.flat(), ...rule.synonyms]));
        nextGroups = [flattened];
      } else {
        // Langkah majemuk atau spesifik: tambahkan sinonim ke grup yang beririsan atau grup pertama
        let attached = false;
        nextGroups = nextGroups.map((grp) => {
          const grpText = grp.join(' ').toLowerCase();
          if (rule.detectPattern.test(grpText)) {
            attached = true;
            return Array.from(new Set([...grp, ...rule.synonyms]));
          }
          return grp;
        });
        if (!attached && nextGroups.length === 1) {
          nextGroups[0] = Array.from(new Set([...nextGroups[0], ...rule.synonyms]));
        }
      }
    }

    return {
      ...item,
      groups: nextGroups,
    };
  });
}
