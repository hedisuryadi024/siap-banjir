import { beforeEach, describe, expect, it, vi } from "vitest";
import { ambangSeed } from "../../prisma/seed-data";
import { db } from "@/server/db";
import { hitungParameterCuaca } from "@/server/services/parameter-cuaca";
import {
  ambilAmbangWilayah,
  buatDeskripsiRisiko,
  cekAmbang,
  evaluasiDanSimpanRisiko,
  hitungLevelRisiko,
  pilihAmbangEfektif,
  simulasiAktif,
  terapkanSimulasi,
  type AmbangAcuan,
} from "@/server/services/risk.service";

// Prisma di-mock supaya fungsi yang mengakses database bisa diuji tanpa database sungguhan.
vi.mock("@/server/db", () => ({
  db: {
    ambangRisiko: { findMany: vi.fn() },
    simulasiCuaca: { findMany: vi.fn() },
    levelRisiko: { create: vi.fn() },
  },
}));

// Nilai parameter dikontrol langsung, tanpa perlu menyusun respons Open-Meteo asli.
vi.mock("@/server/services/parameter-cuaca", () => ({
  hitungParameterCuaca: vi.fn(),
}));

// Ambang global = seed default (mengacu kategori BMKG).
const ambangGlobal: AmbangAcuan[] = ambangSeed.map((a) => ({
  idWilayah: null,
  parameter: a.parameter,
  nilaiMinimum: a.nilaiMinimum,
  nilaiMaksimum: a.nilaiMaksimum ?? null,
  levelRisiko: a.levelRisiko,
}));

const PROV = "33"; // Jawa Tengah
const KAB = "33.74"; // Kota Semarang
const DESA = "33.74.02.1002"; // Kelurahan Bulu Lor

/** Tiga rentang hujan_24jam: RENDAH < sedang ≤ SEDANG < tinggi ≤ TINGGI. */
const ambang24Jam = (
  idWilayah: string,
  sedang: number,
  tinggi: number,
): AmbangAcuan[] => [
  {
    idWilayah,
    parameter: "hujan_24jam",
    nilaiMinimum: 0,
    nilaiMaksimum: sedang,
    levelRisiko: "RENDAH",
  },
  {
    idWilayah,
    parameter: "hujan_24jam",
    nilaiMinimum: sedang,
    nilaiMaksimum: tinggi,
    levelRisiko: "SEDANG",
  },
  {
    idWilayah,
    parameter: "hujan_24jam",
    nilaiMinimum: tinggi,
    nilaiMaksimum: null,
    levelRisiko: "TINGGI",
  },
];

describe("hitungLevelRisiko", () => {
  it("semua parameter rendah → RENDAH, skor ≤ 33", () => {
    const hasil = hitungLevelRisiko(
      {
        hujan_1jam: 2,
        hujan_24jam: 5,
        hujan_3hari: 12,
        prakiraan_hujan_24jam: 3,
      },
      ambangGlobal,
    );
    expect(hasil.level).toBe("RENDAH");
    expect(hasil.adaData).toBe(true);
    expect(hasil.skorRisiko).toBeGreaterThanOrEqual(0);
    expect(hasil.skorRisiko).toBeLessThanOrEqual(33);
    expect(hasil.hasilPerParameter).toHaveLength(4);
  });

  it("satu parameter tinggi → TINGGI, dan hanya parameter itu yang jadi pemicu", () => {
    const hasil = hitungLevelRisiko(
      {
        hujan_1jam: 3,
        hujan_24jam: 72,
        hujan_3hari: 30,
        prakiraan_hujan_24jam: 25,
      },
      ambangGlobal,
    );
    expect(hasil.level).toBe("TINGGI");
    expect(hasil.skorRisiko).toBeGreaterThanOrEqual(67);
    expect(hasil.parameterPemicu.map((p) => p.parameter)).toEqual([
      "hujan_24jam",
    ]);
    expect(buatDeskripsiRisiko(hasil)).toBe(
      "Risiko TINGGI karena curah hujan 24 jam terakhir 72 mm.",
    );
  });

  it("level akhir = level tertinggi (sedang + rendah → SEDANG)", () => {
    const hasil = hitungLevelRisiko(
      { hujan_24jam: 30, hujan_1jam: 1 },
      ambangGlobal,
    );
    expect(hasil.level).toBe("SEDANG");
    expect(hasil.skorRisiko).toBeGreaterThanOrEqual(34);
    expect(hasil.skorRisiko).toBeLessThanOrEqual(66);
  });

  it("nilai tepat di batas ambang masuk ke level atas (min ≤ nilai < maks)", () => {
    expect(cekAmbang({ hujan_24jam: 20 }, ambangGlobal)[0]?.level).toBe(
      "SEDANG",
    );
    expect(cekAmbang({ hujan_24jam: 50 }, ambangGlobal)[0]?.level).toBe(
      "TINGGI",
    );
    expect(cekAmbang({ hujan_24jam: 19.99 }, ambangGlobal)[0]?.level).toBe(
      "RENDAH",
    );
    expect(cekAmbang({ hujan_1jam: 0 }, ambangGlobal)[0]?.level).toBe("RENDAH");

    const tepat50 = hitungLevelRisiko({ hujan_24jam: 50 }, ambangGlobal);
    expect(tepat50.level).toBe("TINGGI");
    expect(tepat50.skorRisiko).toBe(67);
  });

  it("ambang khusus wilayah menimpa ambang global untuk parameter yang sama", () => {
    // Kota Semarang sangat rawan: hujan 24 jam ≥ 30 mm sudah TINGGI.
    const khusus = ambang24Jam(KAB, 15, 30);
    const nilai = { hujan_24jam: 35, hujan_1jam: 1 };

    expect(hitungLevelRisiko(nilai, ambangGlobal).level).toBe("SEDANG");

    const hasil = hitungLevelRisiko(nilai, [...ambangGlobal, ...khusus]);
    expect(hasil.level).toBe("TINGGI");
    expect(hasil.parameterPemicu[0]).toMatchObject({
      parameter: "hujan_24jam",
      ambangKhusus: true,
    });
    // Parameter lain tetap memakai ambang global.
    expect(
      hasil.hasilPerParameter.find((h) => h.parameter === "hujan_1jam")
        ?.ambangKhusus,
    ).toBe(false);
  });

  it("data kosong → RENDAH, skor 0, adaData false", () => {
    const hasil = hitungLevelRisiko({}, ambangGlobal);
    expect(hasil).toMatchObject({
      level: "RENDAH",
      skorRisiko: 0,
      parameterPemicu: [],
      adaData: false,
    });
    expect(buatDeskripsiRisiko(hasil)).toMatch(/belum cukup/);
  });

  it("tanpa ambang sama sekali → dianggap tidak ada data", () => {
    expect(hitungLevelRisiko({ hujan_24jam: 100 }, []).adaData).toBe(false);
  });

  it("parameter tanpa ambang (peluang_hujan_max) diabaikan", () => {
    const hasil = hitungLevelRisiko(
      { peluang_hujan_max: 100, hujan_24jam: 1 },
      ambangGlobal,
    );
    expect(hasil.level).toBe("RENDAH");
    expect(hasil.hasilPerParameter.map((h) => h.parameter)).toEqual([
      "hujan_24jam",
    ]);
  });

  it("skor tidak melebihi 100 untuk nilai ekstrem", () => {
    expect(
      hitungLevelRisiko({ hujan_24jam: 377 }, ambangGlobal).skorRisiko,
    ).toBe(100);
  });
});

describe("buatDeskripsiRisiko (level RENDAH dengan data)", () => {
  it("menyebut tidak ada parameter yang melewati ambang Sedang", () => {
    const hasil = hitungLevelRisiko({ hujan_24jam: 1 }, ambangGlobal);
    expect(hasil.adaData).toBe(true);
    expect(buatDeskripsiRisiko(hasil)).toBe(
      "Risiko RENDAH. Tidak ada parameter yang melewati ambang Sedang.",
    );
  });
});

describe("terapkanSimulasi (ambang tidak diubah)", () => {
  it("hujan simulasi 60 mm melewati ambang TINGGI global (≥ 50 mm)", () => {
    const asli = {
      hujan_1jam: 0,
      hujan_24jam: 0.5,
      hujan_3hari: 2,
      prakiraan_hujan_24jam: 1,
    };
    expect(hitungLevelRisiko(asli, ambangGlobal).level).toBe("RENDAH");

    const hasil = hitungLevelRisiko(terapkanSimulasi(asli, 60), ambangGlobal);
    expect(hasil.level).toBe("TINGGI");
    expect(hasil.parameterPemicu.map((p) => p.parameter)).toEqual([
      "hujan_24jam",
    ]);
    expect(buatDeskripsiRisiko(hasil)).toBe(
      "Risiko TINGGI karena curah hujan 24 jam terakhir 60 mm.",
    );
  });

  it("hanya menaikkan: hujan asli yang lebih besar tetap dipakai; parameter lain tidak diubah", () => {
    const nilai = terapkanSimulasi(
      {
        hujan_1jam: 3,
        hujan_24jam: 80,
        hujan_3hari: 30,
        prakiraan_hujan_24jam: 5,
      },
      60,
    );
    expect(nilai).toEqual({
      hujan_1jam: 3,
      hujan_24jam: 80,
      hujan_3hari: 60,
      prakiraan_hujan_24jam: 5,
    });
  });

  it("nilai di bawah ambang TINGGI tidak menjadi TINGGI", () => {
    expect(
      hitungLevelRisiko(terapkanSimulasi({}, 35), ambangGlobal).level,
    ).toBe("SEDANG");
  });
});

describe("pewarisan ambang bertingkat (desa > kecamatan > kab/kota > provinsi > global)", () => {
  const nilai = { hujan_24jam: 35 };

  it("ambang kab/kota berlaku untuk desa di bawahnya", () => {
    expect(
      hitungLevelRisiko(nilai, [...ambangGlobal, ...ambang24Jam(KAB, 15, 30)])
        .level,
    ).toBe("TINGGI");
  });

  it("ambang tingkat lebih spesifik menimpa leluhurnya, tanpa dicampur", () => {
    // Provinsi longgar (TINGGI ≥ 100), kab/kota ketat (TINGGI ≥ 30), desa sedikit lebih longgar (TINGGI ≥ 40).
    const semua = [
      ...ambangGlobal,
      ...ambang24Jam(PROV, 60, 100),
      ...ambang24Jam(KAB, 15, 30),
      ...ambang24Jam(DESA, 20, 40),
    ];
    const efektif = pilihAmbangEfektif(semua).get("hujan_24jam") ?? [];
    expect(new Set(efektif.map((a) => a.idWilayah))).toEqual(new Set([DESA]));
    expect(hitungLevelRisiko(nilai, semua).level).toBe("SEDANG");
  });

  it("parameter tanpa ambang khusus di tingkat mana pun memakai ambang global", () => {
    const efektif = pilihAmbangEfektif([
      ...ambangGlobal,
      ...ambang24Jam(KAB, 15, 30),
    ]);
    expect(efektif.get("hujan_1jam")?.every((a) => a.idWilayah === null)).toBe(
      true,
    );
    expect(efektif.get("hujan_24jam")?.every((a) => a.idWilayah === KAB)).toBe(
      true,
    );
  });
});

describe("operasi database (Prisma di-mock)", () => {
  const dbMock = db as unknown as {
    ambangRisiko: { findMany: ReturnType<typeof vi.fn> };
    simulasiCuaca: { findMany: ReturnType<typeof vi.fn> };
    levelRisiko: { create: ReturnType<typeof vi.fn> };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    dbMock.ambangRisiko.findMany.mockResolvedValue(ambangGlobal);
    dbMock.simulasiCuaca.findMany.mockResolvedValue([]);
    dbMock.levelRisiko.create.mockImplementation(async ({ data }) => ({
      id: 1,
      ...data,
    }));
    vi.mocked(hitungParameterCuaca).mockReturnValue({
      hujan_24jam: 1,
      hujan_1jam: 0,
    });
  });

  describe("ambilAmbangWilayah", () => {
    it("meminta ambang global + ambang wilayah dan semua leluhurnya", async () => {
      const hasil = await ambilAmbangWilayah(DESA);
      expect(hasil).toBe(ambangGlobal);

      const { where } = dbMock.ambangRisiko.findMany.mock.calls[0][0];
      const kodeLeluhur = where.OR[0].idWilayah.in;
      expect(kodeLeluhur).toEqual(expect.arrayContaining([KAB, PROV]));
      expect(where.OR[1]).toEqual({ idWilayah: null });
    });
  });

  describe("simulasiAktif", () => {
    it("tanpa simulasi → null", async () => {
      expect(await simulasiAktif(KAB)).toBeNull();
    });

    it("memilih simulasi milik leluhur terdekat (paling dalam)", async () => {
      dbMock.simulasiCuaca.findMany.mockResolvedValue([
        { idWilayah: PROV, hujan24Jam: 100 },
        { idWilayah: KAB, hujan24Jam: 60 },
      ]);
      expect(await simulasiAktif(DESA)).toEqual({
        idWilayah: KAB,
        hujan24Jam: 60,
      });
    });
  });

  describe("evaluasiDanSimpanRisiko", () => {
    const dataCuaca = { idCuaca: 7 } as never;
    const raw = {} as never;

    it("tanpa simulasi: simpan level hasil hitungan, simulasi=false, deskripsi apa adanya", async () => {
      vi.mocked(hitungParameterCuaca).mockReturnValue({
        hujan_24jam: 72,
        hujan_1jam: 1,
      });

      await evaluasiDanSimpanRisiko(KAB, dataCuaca, raw);

      expect(dbMock.simulasiCuaca.findMany).toHaveBeenCalledTimes(1); // dicari sendiri
      const { data } = dbMock.levelRisiko.create.mock.calls[0][0];
      expect(data).toMatchObject({
        idWilayah: KAB,
        idCuaca: 7,
        level: "TINGGI",
        simulasi: false,
        deskripsi: "Risiko TINGGI karena curah hujan 24 jam terakhir 72 mm.",
      });
    });

    it("simulasi diberikan: hujan dinaikkan, deskripsi diberi label simulasi", async () => {
      await evaluasiDanSimpanRisiko(KAB, dataCuaca, raw, {
        idWilayah: KAB,
        hujan24Jam: 60,
      });

      expect(dbMock.simulasiCuaca.findMany).not.toHaveBeenCalled();
      const { data } = dbMock.levelRisiko.create.mock.calls[0][0];
      const tanpaLabel =
        "Risiko TINGGI karena curah hujan 24 jam terakhir 60 mm.";
      expect(data.level).toBe("TINGGI");
      expect(data.simulasi).toBe(true);
      expect(data.deskripsi.endsWith(tanpaLabel)).toBe(true);
      expect(data.deskripsi.length).toBeGreaterThan(tanpaLabel.length);
    });

    it("simulasi = null (eksplisit): tidak mencari simulasi dan tidak ada label", async () => {
      await evaluasiDanSimpanRisiko(KAB, dataCuaca, raw, null);

      expect(dbMock.simulasiCuaca.findMany).not.toHaveBeenCalled();
      const { data } = dbMock.levelRisiko.create.mock.calls[0][0];
      expect(data.simulasi).toBe(false);
      expect(data.deskripsi).toBe(
        "Risiko RENDAH. Tidak ada parameter yang melewati ambang Sedang.",
      );
    });

    it("simulasi tidak diberikan tapi ada di DB: dipakai otomatis", async () => {
      dbMock.simulasiCuaca.findMany.mockResolvedValue([
        { idWilayah: KAB, hujan24Jam: 60 },
      ]);

      await evaluasiDanSimpanRisiko(KAB, dataCuaca, raw);

      const { data } = dbMock.levelRisiko.create.mock.calls[0][0];
      expect(data.level).toBe("TINGGI");
      expect(data.simulasi).toBe(true);
    });
  });
});
