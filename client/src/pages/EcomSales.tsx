import { useCallback, useEffect, useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { fetchEcomOzet, fetchEcomDurum, ecomCek } from '../api/ecommerce';
import type { EcomKanal, EcomKirilim, EcomOzet, EcomDurum } from '../api/ecommerce';
import { formatTL, formatNum, formatPct } from '../utils/formatters';
import KPICard from '../components/common/KPICard';
import LoadingSkeleton from '../components/common/LoadingSkeleton';

const n = (v: string | number | null | undefined) => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? '0'));
  return Number.isFinite(x) ? x : 0;
};

const gunOnce = (g: number) =>
  new Date(Date.now() - g * 86400000).toISOString().slice(0, 10);
const bugun = () => new Date().toISOString().slice(0, 10);

const ARALIKLAR: { etiket: string; gun: number }[] = [
  { etiket: 'Son 7 gün', gun: 7 },
  { etiket: 'Son 30 gün', gun: 30 },
  { etiket: 'Son 90 gün', gun: 90 },
  { etiket: 'Son 1 yıl', gun: 365 },
];

const KIRILIMLAR: { id: EcomKirilim; etiket: string }[] = [
  { id: 'gun', etiket: 'Günlük' },
  { id: 'hafta', etiket: 'Haftalık' },
  { id: 'ay', etiket: 'Aylık' },
];

// Dönem etiketi: haftalıkta "3 Kas haftası", aylıkta "Kasım 2026".
function donemEtiketi(d: string, kirilim: EcomKirilim) {
  const t = new Date(d + 'T00:00:00');
  if (Number.isNaN(t.getTime())) return d;
  if (kirilim === 'ay') return t.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
  if (kirilim === 'hafta') return t.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }) + ' hf.';
  return t.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

interface Props { kanal: Exclude<EcomKanal, 'hepsi'>; baslik: string; renk: string; }

export default function EcomSales({ kanal, baslik, renk }: Props) {
  const [from, setFrom] = useState(gunOnce(30));
  const [to, setTo] = useState(bugun());
  const [kirilim, setKirilim] = useState<EcomKirilim>('gun');
  const [veri, setVeri] = useState<EcomOzet | null>(null);
  const [durum, setDurum] = useState<EcomDurum | null>(null);
  const [yukleniyor, setYukleniyor] = useState(true);
  const [hata, setHata] = useState<string | null>(null);
  const [cekiliyor, setCekiliyor] = useState(false);
  const [bilgi, setBilgi] = useState<string | null>(null);

  const yukle = useCallback(async () => {
    setYukleniyor(true);
    setHata(null);
    try {
      const [o, d] = await Promise.all([
        fetchEcomOzet(kanal, from, to, kirilim),
        fetchEcomDurum().catch(() => null),
      ]);
      setVeri(o);
      if (d) setDurum(d);
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'Veri alınamadı');
      setVeri(null);
    } finally {
      setYukleniyor(false);
    }
  }, [kanal, from, to, kirilim]);

  useEffect(() => { yukle(); }, [yukle]);

  const cek = async (gun: number) => {
    setCekiliyor(true);
    setBilgi(null);
    try {
      const s = await ecomCek(kanal, gun);
      const adet = s[kanal];
      const kanalHata = s[`${kanal}Hata`];
      setBilgi(kanalHata ? `Hata: ${kanalHata}` : `${adet ?? 0} sipariş işlendi.`);
      await yukle();
    } catch (e) {
      setBilgi(e instanceof Error ? e.message : 'Çekme başarısız');
    } finally {
      setCekiliyor(false);
    }
  };

  const yapilandirildi = durum?.yapilandirma?.[kanal] ?? true;
  const t = veri?.toplam;

  // Seçilen aralığın gün sayısı (iki uç dahil) — ortalama günlük ciro için.
  const gunSayisi = Math.max(1, Math.round(
    (new Date(to + 'T00:00:00').getTime() - new Date(from + 'T00:00:00').getTime()) / 86400000) + 1);

  const grafik = (veri?.seri ?? []).map(s => ({
    donem: donemEtiketi(s.donem, kirilim),
    net: Math.round(n(s.net_kdvsiz)),
    iade: Math.round(n(s.iade_tutar)),
    siparis: s.siparis,
  }));

  return (
    <div className="p-4 md:p-8 space-y-4 md:space-y-6">
      {/* Filtreler */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide mr-1">Dönem</span>
          {ARALIKLAR.map(a => (
            <button
              key={a.gun}
              onClick={() => { setFrom(gunOnce(a.gun)); setTo(bugun()); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors
                ${from === gunOnce(a.gun) && to === bugun()
                  ? 'bg-gray-800 text-white border-gray-800'
                  : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}
            >{a.etiket}</button>
          ))}
          <input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)}
                 className="px-2 py-1.5 rounded-lg border border-gray-200 text-xs" />
          <span className="text-gray-400 text-xs">–</span>
          <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)}
                 className="px-2 py-1.5 rounded-lg border border-gray-200 text-xs" />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide mr-1">Kırılım</span>
          {KIRILIMLAR.map(k => (
            <button
              key={k.id}
              onClick={() => setKirilim(k.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors
                ${kirilim === k.id
                  ? 'bg-gray-800 text-white border-gray-800'
                  : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}
            >{k.etiket}</button>
          ))}

          <div className="flex-1" />

          <button onClick={() => cek(30)} disabled={cekiliyor || !yapilandirildi}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-50">
            {cekiliyor ? 'Çekiliyor…' : '↻ Son 30 günü çek'}
          </button>
          <button onClick={() => cek(365)} disabled={cekiliyor || !yapilandirildi}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-50">
            Son 1 yılı çek
          </button>
        </div>

        {bilgi && <div className="text-xs text-gray-600 bg-gray-50 rounded-lg px-3 py-2">{bilgi}</div>}
      </div>

      {!yapilandirildi && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-amber-800 text-sm">
          ⚠️ <b>{baslik}</b> API bilgileri sunucuda tanımlı değil. Railway ortam değişkenlerine
          {kanal === 'trendyol'
            ? ' TRENDYOL_API_KEY, TRENDYOL_API_SECRET, TRENDYOL_SELLER_ID'
            : ' SHOPIFY_STORE_DOMAIN, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET'} eklenmeli.
        </div>
      )}

      {hata && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">
          ⛔ {hata}
        </div>
      )}

      {yukleniyor ? <LoadingSkeleton rows={6} /> : !t ? null : t.siparis === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-gray-500 text-sm">
          Bu dönemde kayıtlı sipariş yok. Yukarıdaki <b>çek</b> düğmesiyle veriyi getirin.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
            <KPICard label="Sipariş" value={formatNum(t.siparis)}
                     sub={`${formatNum(t.iptal)} iptal · ${formatNum(t.iade)} iade`} color={renk} />
            <KPICard label="Ciro (KDV hariç)" value={formatTL(t.net_kdvsiz)}
                     sub={`KDV dahil ${formatTL(t.odenen)}`} color="#16a34a" />
            <KPICard label="Komisyon" value={formatTL(t.komisyon)}
                     sub={t.net_kdvsiz ? `ciro oranı ${formatPct(100 * t.komisyon / t.net_kdvsiz)}` : '—'}
                     color="#f5a623" />
            <KPICard label="Net (komisyon sonrası)" value={formatTL(t.net_eline_gecen)}
                     sub="komisyon ve iade düşülmüş" color="#1A3A5C" />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
            <KPICard label="İade Oranı" value={formatPct(t.iade_orani)}
                     sub={formatTL(t.iade_tutar)} color="#C0392B" />
            <KPICard label="İptal Oranı" value={formatPct(t.iptal_orani)} color="#9333ea" />
            <KPICard label="Ortalama Sepet"
                     value={formatTL(t.siparis - t.iptal > 0 ? t.net_kdvsiz / (t.siparis - t.iptal) : 0)}
                     sub="KDV hariç" color="#0891b2" />
            <KPICard label="Ort. Günlük Ciro" value={formatTL(gunSayisi ? t.net_kdvsiz / gunSayisi : 0)}
                     sub={`${formatNum(gunSayisi)} günlük dönem`} color="#64748b" />
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <div className="font-semibold text-gray-800 mb-4">
              {KIRILIMLAR.find(k => k.id === kirilim)?.etiket} Ciro (KDV hariç)
            </div>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={grafik} barGap={2}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="donem" tick={{ fontSize: 11, fill: '#9ca3af' }} />
                <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} />
                <Tooltip formatter={(v: unknown) => formatTL(Number(v))} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="net" name="Ciro" fill={renk} radius={[3, 3, 0, 0]} />
                <Bar dataKey="iade" name="İade" fill="#C0392B" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6">
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-100 font-semibold text-gray-800">
                Ürün Kırılımı
              </div>
              <table className="w-full text-sm">
                <thead><tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                  <th className="px-4 py-2 text-left">Ürün</th>
                  <th className="px-4 py-2 text-right">Adet</th>
                  <th className="px-4 py-2 text-right">Ciro</th>
                  <th className="px-4 py-2 text-right">Pay</th>
                </tr></thead>
                <tbody>
                  {veri!.urunler.map(u => {
                    const ciro = n(u.net_kdvsiz);
                    const pay = t.net_kdvsiz ? 100 * ciro / t.net_kdvsiz : 0;
                    return (
                      <tr key={u.sku ?? 'bilinmiyor'} className="border-t border-gray-100">
                        <td className="px-4 py-3">
                          <div className="font-medium text-gray-800 text-xs">{u.urun_adi || '—'}</div>
                          <div className="text-xs text-gray-400">{u.sku || 'SKU yok'}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-medium">{formatNum(u.adet)}</td>
                        <td className="px-4 py-3 text-right font-medium">{formatTL(ciro)}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="text-xs font-semibold mb-1">{formatPct(pay)}</div>
                          <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
                            <div className="h-full rounded-full" style={{ width: `${pay}%`, background: renk }} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="space-y-4 md:space-y-6">
              <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                <div className="px-5 py-4 border-b border-gray-100 font-semibold text-gray-800">
                  Sipariş Durumları
                </div>
                <div className="p-4 flex flex-wrap gap-2">
                  {veri!.durumlar.map(d => (
                    <span key={d.durum ?? 'yok'}
                          className="px-3 py-1.5 rounded-lg bg-gray-50 border border-gray-200 text-xs">
                      <b>{d.durum || 'Bilinmiyor'}</b>
                      <span className="text-gray-500 ml-1.5">{formatNum(d.adet)}</span>
                    </span>
                  ))}
                </div>
              </div>

              <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                <div className="px-5 py-4 border-b border-gray-100 font-semibold text-gray-800">
                  En Çok Sipariş Veren Şehirler
                </div>
                <table className="w-full text-sm">
                  <tbody>
                    {veri!.sehirler.slice(0, 10).map(s => (
                      <tr key={s.sehir} className="border-t border-gray-100">
                        <td className="px-4 py-2">{s.sehir}</td>
                        <td className="px-4 py-2 text-right text-gray-500">{formatNum(s.siparis)} sipariş</td>
                        <td className="px-4 py-2 text-right font-medium">{formatTL(n(s.odenen))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="text-xs text-gray-400 px-1">
            Tutarlar KDV hariç gösteriliyor ({baslik} tutarları KDV dâhil gelir, {'%'}20 ile ayrıştırıldı).
            “Net (komisyon sonrası)” = ciro − komisyon − iade. Kargo ve diğer maliyetler
            dahil değildir; bu sayfa ciro takibi içindir, maliyet hesabı Kâr/Zarar modülünde.
          </div>
        </>
      )}
    </div>
  );
}
