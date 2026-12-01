"use client";

import { useId, useState } from "react";
import { MapPin } from "lucide-react";
import { PilihWilayah } from "@/components/wilayah/pilih-wilayah";
import type { DataPemilih } from "@/server/services/wilayah.service";

/**
 * Wilayah yang sedang dipantau. "Ubah" membuka pemilih wilayah langsung di Beranda
 * (pencarian, GPS, atau bertingkat), jadi pengguna tidak perlu pindah ke Pengaturan (D-063).
 */
export function WilayahDipantau({
  nama,
  pemilih,
  bukaAwal = false,
}: {
  nama: string;
  pemilih: DataPemilih;
  /** Dibuka dari tautan "Ubah wilayah" halaman lain (/?ubah=wilayah). */
  bukaAwal?: boolean;
}) {
  const id = useId();
  // Pemilih tetap terbuka setelah wilayah dipilih, agar pesan hasil GPS dan pilihan bertingkat
  // masih terlihat. Pengguna menutupnya sendiri dengan "Selesai".
  const [terbuka, setTerbuka] = useState(bukaAwal);

  return (
    <section
      aria-label="Wilayah yang dipantau"
      className="flex flex-col rounded-2xl border bg-card px-3.5 py-2 text-card-foreground"
    >
      <div className="flex min-h-14 items-center gap-2.5">
        <MapPin className="size-[22px] shrink-0 text-primary" strokeWidth={2} aria-hidden="true" />
        <p className="flex min-w-0 flex-col gap-px">
          <span className="text-[12px] font-semibold text-muted-foreground">Wilayah yang dipantau</span>
          <span className="text-[15px] font-bold">{nama}</span>
        </p>
        <button
          type="button"
          aria-expanded={terbuka}
          aria-controls={`${id}-pemilih`}
          onClick={() => setTerbuka((t) => !t)}
          className="ml-auto inline-flex min-h-11 shrink-0 items-center text-[14px] font-bold text-primary hover:text-primary-hover"
        >
          {terbuka ? (
            <>
              Selesai<span className="sr-only"> mengubah wilayah</span>
            </>
          ) : (
            <>
              Ubah<span className="sr-only"> wilayah</span>
            </>
          )}
        </button>
      </div>
      <div id={`${id}-pemilih`} hidden={!terbuka} className="border-t pt-3.5 pb-2">
        {terbuka ? <PilihWilayah data={pemilih} namaTerpilih={null} tungguKonten /> : null}
      </div>
    </section>
  );
}
