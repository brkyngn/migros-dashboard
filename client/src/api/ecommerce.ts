// E-Ticaret (Trendyol + kittycady.com) API istemcisi.

export type EcomKanal = 'trendyol' | 'shopify' | 'hepsi';
export type EcomKirilim = 'gun' | 'hafta' | 'ay';

export interface EcomSeriSatir {
  donem: string;
  siparis: number;
  iptal: number;
  iade: number;
  odenen: string | number;
  net_kdvsiz: string | number;
  komisyon: string | number;
  iade_tutar: string | number;
  kargo_gelir: string | number;
}

export interface EcomUrun {
  sku: string | null;
  urun_adi: string | null;
  adet: number;
  odenen: string | number;
  net_kdvsiz: string | number;
  komisyon: string | number;
}

export interface EcomToplam {
  siparis: number; iptal: number; iade: number;
  odenen: number; net_kdvsiz: number; komisyon: number;
  iade_tutar: number; kargo_gelir: number;
  kargo_maliyet: number; net_eline_gecen: number;
  iade_orani: number; iptal_orani: number;
}

export interface EcomOzet {
  from: string; to: string; kanal: string; kirilim: string;
  seri: EcomSeriSatir[];
  urunler: EcomUrun[];
  durumlar: { durum: string | null; adet: number }[];
  sehirler: { sehir: string; siparis: number; odenen: string | number }[];
  toplam: EcomToplam;
  ayar: Record<string, number>;
}

export interface EcomKanalSatir {
  kanal: string; donem: string; net_kdvsiz: string | number; siparis: number;
}

export interface EcomDurum {
  kanallar: { kanal: string; siparis: number; ilk: string; son: string; cekildi: string }[];
  yapilandirma: { trendyol: boolean; shopify: boolean };
}

const q = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  return p.toString();
};

export async function fetchEcomOzet(
  kanal: EcomKanal, from: string, to: string, kirilim: EcomKirilim,
): Promise<EcomOzet> {
  const res = await fetch(`/api/ecom/ozet?${q({ kanal, from, to, kirilim })}`);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'E-ticaret özeti alınamadı');
  return res.json();
}

export async function fetchEcomKanallar(
  from: string, to: string, kirilim: EcomKirilim,
): Promise<{ satirlar: EcomKanalSatir[] }> {
  const res = await fetch(`/api/ecom/kanallar?${q({ from, to, kirilim })}`);
  if (!res.ok) throw new Error('Kanal karşılaştırması alınamadı');
  return res.json();
}

export async function fetchEcomDurum(): Promise<EcomDurum> {
  const res = await fetch('/api/ecom/durum');
  if (!res.ok) throw new Error('Veri durumu alınamadı');
  return res.json();
}

export interface GenelSatir {
  kanal: string; donem: string; ciro: number; adet_5l: number; siparis: number;
}
export interface GenelKalem {
  kanal: string; donem: string; sku: string | null; urun: string;
  adet: number; adet_5l: number; ciro: number;
}
export interface GenelOzet {
  from: string; to: string; kirilim: string;
  satirlar: GenelSatir[];
  kalemler: GenelKalem[];
  veriDurumu: Record<string, string | null>;
  stok: { sifir: number; toplam: number } | null;
}

export async function fetchGenelOzet(
  from: string, to: string, kirilim: EcomKirilim,
): Promise<GenelOzet> {
  const res = await fetch(`/api/genel-ozet?${q({ from, to, kirilim })}`);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Genel özet alınamadı');
  return res.json();
}

// ---- İade / kargo operasyonları ----------------------------------------

export type IadeDurum = 'bekliyor' | 'geldi' | 'islendi';

export interface IadeKalem {
  sku: string; urun: string;
  koli_adedi: number; kutu_toplam: number;
  kutu_saglam: number; kutu_hasarli: number;
  gelen_koli: number | null;
}

export interface IadeKayit {
  id: number; siparis_id: number | null;
  kanal: string; siparis_no: string;
  kargo_firma: string | null; kargo_takip: string | null;
  musteri_ad: string | null;
  giden_takip: string | null;      // giden kargonun numarası
  sebep_kod: string | null;        // Trendyol talep kodu (WRONGORDER…)
  kaynak: string | null;           // 'talep' | 'paket'
  siparis_tarihi: string | null;   // müşterinin sipariş verdiği an
  iade_tarihi: string | null;      // pazaryerinin iadeyi işaretlediği an
  sebep: string; durum: IadeDurum;
  olusturan: string | null; isleyen: string | null;
  geldi_at: string | null; islendi_at: string | null;
  aciklama: string | null; olusturuldu_t: string;
  // Sunucudan metin olarak da geliyor: kartta saatiyle gösteriliyor ve
  // İşlendi sekmesinin sıralama ölçütü bu.
  islendi_at_t: string | null; geldi_at_t: string | null;
  kalemler: IadeKalem[];
}

export interface IadeHavuz {
  sku: string; urun: string;
  saglam_kutu: number; hasarli_kutu: number; toplam_kutu: number;
  hazir_koli: number; acik_kutu: number; hasar_orani: number;
}

export interface AramaSonuc {
  id: number; kanal: string; siparis_no: string; tarih: string;
  durum: string; sehir: string | null;
  kargo_firma: string | null; kargo_takip: string | null;
  musteri_ad: string | null;
  kalemler: { sku: string; urun: string; adet: number; koli: number; kutu: number }[];
  koli_adedi: number; kutu_adedi: number; iade_adayi: boolean;
}

async function json<T>(r: Response): Promise<T> {
  const v = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((v as { error?: string }).error || 'İstek başarısız');
  return v as T;
}

export const fetchIadeListe = (durum?: string, haric?: string) =>
  fetch(`/api/iade/liste?${q({ durum, haric, limit: '300' })}`)
    .then(r => json<{ sonuc: IadeKayit[]; sayim: { durum: string; adet: number }[] }>(r));

export const fetchIadeHavuz = () =>
  fetch('/api/iade/havuz').then(r => json<{ havuz: IadeHavuz[]; koli_ici: number }>(r));

export const iadeAra = (soru: string) =>
  fetch(`/api/iade/ara?${q({ q: soru })}`)
    .then(r => json<{
      aranan: string; normalize: string;
      iadeler: IadeKayit[];   // mevcut iade kayıtları — asıl sonuç
      sonuc: AramaSonuc[];    // henüz kaydı olmayan siparişler
    }>(r));

export const iadeGeldi = (id: number) =>
  fetch(`/api/iade/${id}/geldi`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  }).then(r => json<{ id: number; durum: string }>(r));

export const iadeGeriAl = (id: number) =>
  fetch(`/api/iade/${id}/geri-al`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  }).then(r => json<{ id: number; durum: string }>(r));

export const iadeIslemIptal = (id: number) =>
  fetch(`/api/iade/${id}/islem-iptal`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  }).then(r => json<{ id: number; durum: string }>(r));

export const iadeIsle = (
  id: number, kalemler: { sku: string; kutu_hasarli: number; gelen_koli?: number }[],
  isleyen?: string, aciklama?: string,
) =>
  fetch(`/api/iade/${id}/isle`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kalemler, isleyen, aciklama }),
  }).then(r => json<{ id: number; durum: string; kalemler: IadeKalem[] }>(r));

export const iadeOlustur = (siparis_id: number, sebep: string, olusturan?: string) =>
  fetch('/api/iade/olustur', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ siparis_id, sebep, olusturan }),
  }).then(r => json<{ id: number; yeni: boolean }>(r));

export const iadeOtomatikTara = (gun = 60) =>
  fetch('/api/iade/otomatik-tara', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gun }),
  }).then(r => json<{ ok: boolean; incelenen: number; acilan: number }>(r));

export async function ecomCek(kanal: EcomKanal, gun: number) {
  const res = await fetch('/api/ecom/cek', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kanal, gun }),
  });
  const veri = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(veri.error || 'Çekme başarısız');
  return veri as Record<string, unknown>;
}

// ---- Kargo raporları ----------------------------------------------------

export interface KargoRapor {
  from: string; to: string;
  ozet: { siparis: number; teslim_edildi: number; iptal: number;
          teslim_edilemedi: number; iade_isaretli: number; yolda: number };
  iadeAkibet: { isaretli: number; kaydi_var: number; geri_dondu_islendi: number;
                geldi_islenmedi: number; donmedi: number };
  sehirler: { sehir: string; teslimat: number; ort_gun: string | null; en_uzun: string | null }[];
  iadeSuresi: { adet: number; siparisten_ort: string | null; teslimden_ort: string | null };
  donusSuresi: { adet: number; ort_gun: string | null };
  takilan: { kanal: string; siparis_no: string; musteri_ad: string | null; sehir: string | null;
             kargo_firma: string | null; kargo_takip: string | null;
             son_hareket_durum: string | null; son_hareket: string; hareketsiz_gun: string }[];
  tasiyici: { kargo_firma: string; kanal: string; iade: number; bekliyor: number; geldi: number;
              islendi: number; saglam: number; hasarli: number; hasar_orani: number }[];
  gonderiTasiyici: { kargo_firma: string; kanal: string; gonderi: number; iade: number;
                     teslim: number; iade_orani: number }[];
  sebepler: { sebep: string; adet: number }[];
  sebepKodlari: { kod: string; adet: number; gelmedi: number }[];
  gelmeyen: { id: number; kanal: string; siparis_no: string; musteri_ad: string | null;
              sebep: string; sebep_kod: string | null; kargo_firma: string | null;
              kargo_takip: string | null; giden_takip: string | null;
              iade_tarihi: string; bekleyen_gun: string; odenen: string | null;
              kalemler: { urun: string; koli: number }[] }[];
  gelmeyenOzet: { adet: number; tutar: number; gecikmis: number };
}

export const fetchKargoRapor = (from: string, to: string) =>
  fetch(`/api/kargo-rapor?${q({ from, to })}`).then(r => json<KargoRapor>(r));
