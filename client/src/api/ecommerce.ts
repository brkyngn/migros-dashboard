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
