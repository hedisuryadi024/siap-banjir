/**
 * Uji NFR-07 (README Tabel 12 dan 29): 95% notifikasi sudah dikirim ke Layanan Web Push paling
 * lambat 2 menit setelah perhitungan menghasilkan level yang naik.
 *
 * Selisih dihitung dari data yang sudah tercatat: Notifikasi.waktuKirim (diisi saat status
 * menjadi TERKIRIM) dikurangi LevelRisiko.waktu (saat level dihitung dan disimpan).
 *
 *   npm run uji:nfr-07                       semua notifikasi
 *   npm run uji:nfr-07 -- --simulasi         hanya hasil `npm run simulasi`
 *   npm run uji:nfr-07 -- --sejak 2026-12-01 hanya sejak tanggal itu (WIB)
 *   npm run uji:nfr-07 -- --simpan           juga tulis hasil ke docs/hasil-nfr-07.txt
 *
 * Langkah uji (README kolom "Cara uji" NFR-07):
 *   1. npm run build && npm start, lalu aktifkan notifikasi untuk satu wilayah di browser.
 *   2. npm run simulasi -- aktifkan <kodeWilayah> TINGGI
 *   3. npm run cron:lokal (atau buka halaman Risiko wilayah itu) agar risiko dihitung ulang.
 *   4. npm run uji:nfr-07 -- --simulasi --simpan
 *   5. npm run simulasi -- pulihkan <kodeWilayah>
 */
import { mkdir, writeFile } from "node:fs/promises";
import { db } from "../src/server/db";

const BATAS_DETIK = 120;
const TARGET_PERSEN = 95;
const BERKAS_HASIL = "docs/hasil-nfr-07.txt";

function nilaiArgumen(nama: string): string | undefined {
  const i = process.argv.indexOf(nama);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Persentil metode nearest-rank; `urut` harus sudah terurut naik dan tidak kosong. */
function persentil(urut: number[], p: number) {
  const peringkat = Math.ceil((p / 100) * urut.length);
  return urut[Math.min(Math.max(peringkat, 1), urut.length) - 1]!;
}

const detik = (n: number) => `${n.toLocaleString("id-ID", { maximumFractionDigits: 1 })} detik`;

async function main() {
  const hanyaSimulasi = process.argv.includes("--simulasi");
  const sejakTeks = nilaiArgumen("--sejak");
  const sejak = sejakTeks ? new Date(`${sejakTeks}T00:00:00+07:00`) : undefined;
  if (sejak && Number.isNaN(sejak.getTime())) {
    console.error(`Tanggal --sejak tidak valid: "${sejakTeks}". Contoh: --sejak 2026-12-01`);
    process.exit(1);
  }

  const filterLevel = {
    ...(hanyaSimulasi ? { simulasi: true } : {}),
    ...(sejak ? { waktu: { gte: sejak } } : {}),
  };

  const [terkirim, gagal, tertunda] = await Promise.all([
    db.notifikasi.findMany({
      where: { statusKirim: "TERKIRIM", levelRisiko: filterLevel },
      select: { waktuKirim: true, levelRisiko: { select: { waktu: true, level: true } } },
    }),
    db.notifikasi.count({ where: { statusKirim: "GAGAL", levelRisiko: filterLevel } }),
    db.notifikasi.count({ where: { statusKirim: "PENDING", levelRisiko: filterLevel } }),
  ]);

  const baris: string[] = [
    "Uji NFR-07: ketepatan waktu pengiriman notifikasi",
    `Dijalankan : ${new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB`,
    `Filter     : ${hanyaSimulasi ? "hanya simulasi" : "semua level"}${sejakTeks ? `, sejak ${sejakTeks}` : ""}`,
    `Kriteria   : minimal ${TARGET_PERSEN}% notifikasi terkirim ≤ ${BATAS_DETIK} detik setelah level dihitung`,
    "",
  ];

  if (terkirim.length === 0) {
    baris.push(
      "Belum ada notifikasi berstatus TERKIRIM untuk filter ini.",
      `GAGAL: ${gagal}, PENDING: ${tertunda}.`,
      "Jalankan langkah uji di kepala berkas ini lebih dulu.",
    );
  } else {
    // Selisih negatif tidak mungkin terjadi secara normal; dibatasi 0 agar jam yang sedikit berbeda tidak merusak statistik.
    const selisih = terkirim
      .map((n) => Math.max((n.waktuKirim.getTime() - n.levelRisiko.waktu.getTime()) / 1000, 0))
      .sort((a, b) => a - b);
    const tepatWaktu = selisih.filter((s) => s <= BATAS_DETIK).length;
    const persen = (tepatWaktu / selisih.length) * 100;
    const rataRata = selisih.reduce((a, b) => a + b, 0) / selisih.length;
    const lulus = persen >= TARGET_PERSEN;

    baris.push(
      `Notifikasi TERKIRIM : ${selisih.length}`,
      `Notifikasi GAGAL    : ${gagal}`,
      `Notifikasi PENDING  : ${tertunda}`,
      "",
      `Minimum             : ${detik(selisih[0]!)}`,
      `Rata-rata           : ${detik(rataRata)}`,
      `Median (P50)        : ${detik(persentil(selisih, 50))}`,
      `Persentil ke-95     : ${detik(persentil(selisih, 95))}`,
      `Maksimum            : ${detik(selisih.at(-1)!)}`,
      `Terkirim ≤ ${BATAS_DETIK} detik : ${tepatWaktu} dari ${selisih.length} (${persen.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%)`,
      "",
      `Hasil: NFR-07 ${lulus ? "LULUS" : "TIDAK LULUS"}`,
    );
    if (selisih.length < 20) {
      baris.push(`Catatan: sampel hanya ${selisih.length} notifikasi; tambah percobaan agar persentil ke-95 lebih bermakna.`);
    }
  }

  const teks = baris.join("\n");
  console.log(teks);

  if (process.argv.includes("--simpan")) {
    await mkdir("docs", { recursive: true });
    await writeFile(BERKAS_HASIL, `${teks}\n`, "utf8");
    console.log(`\nHasil disimpan di ${BERKAS_HASIL}`);
  }
}

main()
  .catch((err) => {
    console.error("Uji NFR-07 gagal:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
