import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { fetchGenelOzet } from '../api/ecommerce';
import type { EcomKirilim, GenelOzet } from '../api/ecommerce';
import { formatTL, formatNum, formatPct } from '../utils/formatters';
import KPICard from '../components/common/KPICard';
import LoadingSkeleton from '../components/common/LoadingSkeleton';
import type { Page } from '../types';

const KANALLAR = [
  { id: 'migros', ad: 'Migros', renk: '#C0392B', sayfa: 'dashboard' as Page },
  { id: 'trendyol', ad: 'Trendyol', renk: '#f5a623', sayfa: 'ecom-trendyol' as Page },
  { id: 'shopify', ad: 'KittyCady.com', renk: '#1A3A5C', sayfa: 'ecom-shopify' as Page },
];

const KIRILIMLAR: { id: EcomKirilim; etiket: string; pencere: number }[] = [
  { id: 'gun', etiket: 'Günlük', pencere: 30 },
  { id: 'hafta', etiket: 'Haftalık', pencere: 16 * 7 },
  { id: 'ay', etiket: 'Aylık', pencere: 365 },
];

const gunOnce = (g: number) => new Date(Date.now() - g * 86400000).toISOString().slice(0, 10);
const bugun = () => new Date().toISOString().slice(0, 10);

function donemEtiketi(d: string, kirilim: EcomKirilim) {
  const t = new Date(d + 'T00:00:00');
  if (Number.isNaN(t.getTime())) return d;
  if (kirilim === 'ay') return t.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
  if (kirilim === 'hafta') return t.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }) + ' haftası';
  return t.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'short' });
}

// Yüzde değişim oku. Önceki dönem 0 ise oran anlamsız — null döndürüyoruz.
function degisim(simdi: number, onceki: number): number | null {
  if (!onceki) return null;
  return 100 * (simdi - onceki) / onceki;
}

function DegisimRozeti({ oran }: { oran: number | null }) {
  if (oran === null) return <span className="text-gray-400 text-xs">önceki dönem yok</span>;
  const arti = oran >= 0;
  return (
    <span className={`text-xs font-semibold ${arti ? 'text-green-600' : 'text-red-600'}`}>
      {arti ? '▲' : '▼'} {formatPct(Math.abs(oran))}
    </span>
  );
}

interface Props { onNavigate: (p: Page) => void; }

export default function GeneralDashboard({ onNavigate }: Props) {
  const [kirilim, setKirilim] = useState<EcomKirilim>('gun');
  const [veri, setVeri] = useState<GenelOzet | null>(null);
  const [yukleniyor, setYukleniyor] = useState(true);
  const [hata, setHata] = useState<string | null>(null);

  const pencere = KIRILIMLAR.find(k => k.id === kirilim)!.pencere;

  const yukle = useCallback(async () => {
    setYukleniyor(true); setHata(null);
    try {
      setVeri(await fetchGenelOzet(gunOnce(pencere), bugun(), kirilim));
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'Veri alınamadı');
      setVeri(null);
    } finally { setYukleniyor(false); }
  }, [kirilim, pencere]);

  useEffect(() => { yukle(); }, [yukle]);

  const donemler = useMemo(
    () => [...new Set((veri?.satirlar ?? []).map(s => s.donem))].sort(),
    [veri]);

  // İçinde bulunduğumuz dönemin başlangıcı. Postgres date_trunc('week')
  // pazartesiyi verdiği için hafta da pazartesiden başlatılıyor.
  const suankiDonemBasi = useMemo(() => {
    const t = new Date();
    if (kirilim === 'ay') return new Date(t.getFullYear(), t.getMonth(), 1);
    if (kirilim === 'hafta') {
      const g = (t.getDay() + 6) % 7; // pazartesi = 0
      return new Date(t.getFullYear(), t.getMonth(), t.getDate() - g);
    }
    return new Date(t.getFullYear(), t.getMonth(), t.getDate());
  }, [kirilim]);

  // Varsayılan: DEVAM EDEN dönemi seçme. Bugün Migros dünün satışını sabah
  // çekiyor, e-ticaret gün içinde akıyor; yarım günü varsayılan yapmak
  // "Migros bugün hiç satmamış" gibi yanıltıcı bir tablo çıkarıyordu.
  const varsayilanIndeks = useMemo(() => {
    if (!donemler.length) return -1;
    const tam = donemler.filter(d => new Date(d + 'T00:00:00') < suankiDonemBasi);
    return tam.length ? donemler.indexOf(tam[tam.length - 1]) : donemler.length - 1;
  }, [donemler, suankiDonemBasi]);

  const [secilen, setSecilen] = useState<string | null>(null);
  const indeks = secilen && donemler.includes(secilen)
    ? donemler.indexOf(secilen)
    : varsayilanIndeks;

  const guncel = indeks >= 0 ? donemler[indeks] : null;
  const onceki = indeks > 0 ? donemler[indeks - 1] : null;
  const devamEden = !!guncel && new Date(guncel + 'T00:00:00') >= suankiDonemBasi;

  const kanalToplam = useCallback((donem: string | null, alan: 'ciro' | 'adet_5l' | 'siparis') => {
    const o: Record<string, number> = {};
    for (const s of veri?.satirlar ?? []) {
      if (donem && s.donem !== donem) continue;
      o[s.kanal] = (o[s.kanal] || 0) + (s[alan] || 0);
    }
    return o;
  }, [veri]);

  const simdiCiro = kanalToplam(guncel, 'ciro');
  const oncekiCiro = kanalToplam(onceki, 'ciro');
  const simdiAdet = kanalToplam(guncel, 'adet_5l');
  const simdiSiparis = kanalToplam(guncel, 'siparis');

  const topla = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
  const toplamCiro = topla(simdiCiro);
  const toplamOnceki = topla(oncekiCiro);
  const toplamAdet = topla(simdiAdet);
  const toplamSiparis = topla(simdiSiparis);

  // Grafik: dönem başına kanal kolonları
  const grafik = useMemo(() => {
    const m = new Map<string, Record<string, number | string>>();
    for (const s of veri?.satirlar ?? []) {
      const r = m.get(s.donem) || { _d: s.donem, donem: donemEtiketi(s.donem, kirilim) };
      r[s.kanal] = ((r[s.kanal] as number) || 0) + s.ciro;
      m.set(s.donem, r);
    }
    return [...m.values()].sort((a, b) => String(a._d).localeCompare(String(b._d)));
  }, [veri, kirilim]);

  // Ürün kırılımı — güncel dönem, tüm kanallar, 5 L kutusuna normalize
  const urunler = useMemo(() => {
    const m = new Map<string, { urun: string; adet_5l: number; ciro: number; kanallar: Record<string, number> }>();
    for (const k of veri?.kalemler ?? []) {
      if (guncel && k.donem !== guncel) continue;
      const o = m.get(k.urun) || { urun: k.urun, adet_5l: 0, ciro: 0, kanallar: {} };
      o.adet_5l += k.adet_5l; o.ciro += k.ciro;
      o.kanallar[k.kanal] = (o.kanallar[k.kanal] || 0) + k.adet_5l;
      m.set(k.urun, o);
    }
    return [...m.values()].sort((a, b) => b.ciro - a.ciro);
  }, [veri, guncel]);

  const bugunStr = bugun();

  return (
    <div className="p-4 md:p-8 space-y-4 md:space-y-6">
      {/* Kırılım seçimi */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide mr-1">Kırılım</span>
        {KIRILIMLAR.map(k => (
          <button key={k.id} onClick={() => { setKirilim(k.id); setSecilen(null); }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors
              ${kirilim === k.id
                ? 'bg-gray-800 text-white border-gray-800'
                : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}
          >{k.etiket}</button>
        ))}
        <div className="flex-1" />
        {guncel && (
          <div className="flex items-center gap-1">
            <button
              onClick={() => indeks > 0 && setSecilen(donemler[indeks - 1])}
              disabled={indeks <= 0}
              aria-label="Önceki dönem"
              className="px-2 py-1.5 rounded-lg border border-gray-200 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-30"
            >◀</button>
            <div className="px-3 py-1.5 text-xs text-gray-700 min-w-[9rem] text-center">
              <b>{donemEtiketi(guncel, kirilim)}</b>
            </div>
            <button
              onClick={() => indeks < donemler.length - 1 && setSecilen(donemler[indeks + 1])}
              disabled={indeks >= donemler.length - 1}
              aria-label="Sonraki dönem"
              className="px-2 py-1.5 rounded-lg border border-gray-200 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-30"
            >▶</button>
          </div>
        )}
      </div>

      {devamEden && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-amber-800 text-xs">
          ⚠️ Bu dönem <b>henüz tamamlanmadı</b>. Migros bir önceki günün satışını her sabah
          çektiği için bu dönemde Migros verisi eksik olabilir. Tamamlanmış son dönem için
          ◀ düğmesini kullanın.
        </div>
      )}

      {hata && <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">⛔ {hata}</div>}

      {yukleniyor ? <LoadingSkeleton rows={6} /> : !guncel ? (
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-gray-500 text-sm">
          Bu dönemde hiçbir kanalda veri yok.
        </div>
      ) : (
        <>
          {/* Toplam */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
            <KPICard label="Toplam Ciro" value={formatTL(toplamCiro)} sub="KDV hariç, tüm kanallar" color="#16a34a" />
            <KPICard label="Satılan Adet" value={formatNum(Math.round(toplamAdet))} sub="5 L kutu eşdeğeri" color="#C0392B" />
            <KPICard label="E-Ticaret Siparişi" value={formatNum(toplamSiparis)} sub="Trendyol + kittycady.com" color="#f5a623" />
            <div className="bg-white rounded-xl border border-gray-200 p-4 md:p-5">
              <div className="text-xs text-gray-500 uppercase tracking-wide">Önceki Döneme Göre</div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-xl md:text-2xl font-bold text-gray-800">
                  {toplamOnceki ? formatTL(toplamCiro - toplamOnceki) : '—'}
                </span>
                <DegisimRozeti oran={degisim(toplamCiro, toplamOnceki)} />
              </div>
              <div className="text-xs text-gray-400 mt-1">
                {onceki ? donemEtiketi(onceki, kirilim) : 'karşılaştırma yok'}
              </div>
            </div>
          </div>

          {/* Kanal kartları */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 md:gap-4">
            {KANALLAR.map(k => {
              const c = simdiCiro[k.id] || 0;
              const pay = toplamCiro ? 100 * c / toplamCiro : 0;
              return (
                <button key={k.id} onClick={() => onNavigate(k.sayfa)}
                        className="text-left bg-white rounded-xl border border-gray-200 p-5 hover:border-gray-300 hover:shadow-sm transition-all">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-gray-800 text-sm">{k.ad}</span>
                    <DegisimRozeti oran={degisim(c, oncekiCiro[k.id] || 0)} />
                  </div>
                  <div className="text-2xl font-bold mt-2" style={{ color: k.renk }}>{formatTL(c)}</div>
                  <div className="text-xs text-gray-500 mt-1">
                    {formatNum(Math.round(simdiAdet[k.id] || 0))} adet (5 L)
                    {k.id !== 'migros' && ` · ${formatNum(simdiSiparis[k.id] || 0)} sipariş`}
                  </div>
                  <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden mt-3">
                    <div className="h-full rounded-full" style={{ width: `${pay}%`, background: k.renk }} />
                  </div>
                  <div className="text-xs text-gray-400 mt-1">ciro payı {formatPct(pay)}</div>
                </button>
              );
            })}
          </div>

          {/* Trend */}
          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <div className="font-semibold text-gray-800 mb-4">
              Kanal Bazında Ciro Trendi — {KIRILIMLAR.find(k => k.id === kirilim)?.etiket} (KDV hariç)
            </div>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={grafik} barGap={2}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="donem" tick={{ fontSize: 10, fill: '#9ca3af' }} />
                <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} />
                <Tooltip formatter={(v: unknown) => formatTL(Number(v))} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {KANALLAR.map(k => (
                  <Bar key={k.id} dataKey={k.id} name={k.ad} stackId="a" fill={k.renk} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6">
            {/* Ürün kırılımı */}
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-100 font-semibold text-gray-800">
                Ürün Kırılımı — {donemEtiketi(guncel, kirilim)}
              </div>
              <table className="w-full text-sm">
                <thead><tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                  <th className="px-4 py-2 text-left">Ürün</th>
                  <th className="px-4 py-2 text-right">Adet (5 L)</th>
                  <th className="px-4 py-2 text-right">Ciro</th>
                  <th className="px-4 py-2 text-left">Kanal dağılımı</th>
                </tr></thead>
                <tbody>
                  {urunler.map(u => (
                    <tr key={u.urun} className="border-t border-gray-100">
                      <td className="px-4 py-3 font-medium text-gray-800 text-xs">{u.urun}</td>
                      <td className="px-4 py-3 text-right font-medium">{formatNum(Math.round(u.adet_5l))}</td>
                      <td className="px-4 py-3 text-right font-medium">{formatTL(u.ciro)}</td>
                      <td className="px-4 py-3">
                        <div className="flex h-2 rounded-full overflow-hidden bg-gray-100">
                          {KANALLAR.map(k => {
                            const p = u.adet_5l ? 100 * (u.kanallar[k.id] || 0) / u.adet_5l : 0;
                            return p > 0
                              ? <div key={k.id} style={{ width: `${p}%`, background: k.renk }} title={`${k.ad} ${formatPct(p)}`} />
                              : null;
                          })}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Veri sağlığı */}
            <div className="space-y-4 md:space-y-6">
              <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                <div className="px-5 py-4 border-b border-gray-100 font-semibold text-gray-800">Veri Tazeliği</div>
                <table className="w-full text-sm">
                  <tbody>
                    {KANALLAR.map(k => {
                      const son = veri?.veriDurumu?.[k.id] ?? null;
                      // Son veri bugünden kaç gün geride? 2+ gün gecikme uyarı.
                      const gecikme = son
                        ? Math.round((new Date(bugunStr).getTime() - new Date(son).getTime()) / 86400000)
                        : null;
                      const sorun = gecikme === null || gecikme >= 2;
                      return (
                        <tr key={k.id} className="border-t border-gray-100">
                          <td className="px-4 py-2.5">{k.ad}</td>
                          <td className="px-4 py-2.5 text-right text-gray-500">
                            {son ? new Date(son).toLocaleDateString('tr-TR') : 'veri yok'}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <span className={`text-xs font-medium ${sorun ? 'text-amber-600' : 'text-green-600'}`}>
                              {gecikme === null ? '⚠️ yok'
                                : gecikme <= 0 ? '✅ bugün'
                                : gecikme === 1 ? '✅ dün'
                                : `⚠️ ${gecikme} gün geride`}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {veri?.stok && (
                <button onClick={() => onNavigate('stock-availability')}
                        className="w-full text-left bg-white rounded-xl border border-gray-200 p-5 hover:border-gray-300 hover:shadow-sm transition-all">
                  <div className="font-semibold text-gray-800 text-sm">Migros Stok Durumu</div>
                  <div className="flex items-baseline gap-2 mt-2">
                    <span className="text-2xl font-bold text-red-600">{formatNum(veri.stok.sifir)}</span>
                    <span className="text-sm text-gray-500">
                      / {formatNum(veri.stok.toplam)} noktada stok sıfır
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden mt-3">
                    <div className="h-full rounded-full bg-red-500"
                         style={{ width: `${veri.stok.toplam ? 100 * veri.stok.sifir / veri.stok.toplam : 0}%` }} />
                  </div>
                  <div className="text-xs text-gray-400 mt-1">Stok Bulunurluğu raporuna git →</div>
                </button>
              )}
            </div>
          </div>

          <div className="text-xs text-gray-400 px-1">
            Üç kanal da <b>KDV hariç</b> karşılaştırılıyor; Trendyol ve kittycady.com tutarları KDV dâhil
            geldiği için {'%'}20 ile ayrıştırıldı. <b>Adetler 5 L kutusuna normalize edildi</b> — Migros tekli
            satıyor, e-ticarette 4'lü koli satılıyor, ham adetler toplanamaz. İptal edilen e-ticaret
            siparişleri hariç. Migros sipariş adedi raporlanmıyor, yalnızca ciro ve adet var.
          </div>
        </>
      )}
    </div>
  );
}
