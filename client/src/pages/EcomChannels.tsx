import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { fetchEcomKanallar } from '../api/ecommerce';
import type { EcomKirilim, EcomKanalSatir } from '../api/ecommerce';
import { formatTL, formatPct, formatNum } from '../utils/formatters';
import KPICard from '../components/common/KPICard';
import LoadingSkeleton from '../components/common/LoadingSkeleton';

const n = (v: string | number | null | undefined) => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? '0'));
  return Number.isFinite(x) ? x : 0;
};

const gunOnce = (g: number) => new Date(Date.now() - g * 86400000).toISOString().slice(0, 10);
const bugun = () => new Date().toISOString().slice(0, 10);

const KANALLAR = [
  { id: 'migros',   ad: 'Migros',        renk: '#C0392B' },
  { id: 'trendyol', ad: 'Trendyol',      renk: '#f5a623' },
  { id: 'shopify',  ad: 'KittyCady.com', renk: '#1A3A5C' },
];

const ARALIKLAR = [
  { etiket: 'Son 30 gün', gun: 30 },
  { etiket: 'Son 90 gün', gun: 90 },
  { etiket: 'Son 1 yıl', gun: 365 },
];

const KIRILIMLAR: { id: EcomKirilim; etiket: string }[] = [
  { id: 'gun', etiket: 'Günlük' },
  { id: 'hafta', etiket: 'Haftalık' },
  { id: 'ay', etiket: 'Aylık' },
];

function donemEtiketi(d: string, kirilim: EcomKirilim) {
  const t = new Date(d + 'T00:00:00');
  if (Number.isNaN(t.getTime())) return d;
  if (kirilim === 'ay') return t.toLocaleDateString('tr-TR', { month: 'short', year: '2-digit' });
  if (kirilim === 'hafta') return t.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }) + ' hf.';
  return t.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

export default function EcomChannels() {
  const [from, setFrom] = useState(gunOnce(90));
  const [to, setTo] = useState(bugun());
  const [kirilim, setKirilim] = useState<EcomKirilim>('hafta');
  const [satirlar, setSatirlar] = useState<EcomKanalSatir[]>([]);
  const [yukleniyor, setYukleniyor] = useState(true);
  const [hata, setHata] = useState<string | null>(null);

  const yukle = useCallback(async () => {
    setYukleniyor(true); setHata(null);
    try {
      const r = await fetchEcomKanallar(from, to, kirilim);
      setSatirlar(r.satirlar || []);
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'Veri alınamadı');
      setSatirlar([]);
    } finally { setYukleniyor(false); }
  }, [from, to, kirilim]);

  useEffect(() => { yukle(); }, [yukle]);

  // Dönem başına kanal kolonları: {donem, migros, trendyol, shopify}
  const grafik = useMemo(() => {
    const harita = new Map<string, Record<string, number | string>>();
    for (const s of satirlar) {
      const k = harita.get(s.donem) || { _d: s.donem, donem: donemEtiketi(s.donem, kirilim) };
      k[s.kanal] = n(k[s.kanal] as number) + n(s.net_kdvsiz);
      harita.set(s.donem, k);
    }
    return [...harita.values()].sort((a, b) => String(a._d).localeCompare(String(b._d)));
  }, [satirlar, kirilim]);

  const toplamlar = useMemo(() => {
    const t: Record<string, number> = {};
    for (const s of satirlar) t[s.kanal] = (t[s.kanal] || 0) + n(s.net_kdvsiz);
    return t;
  }, [satirlar]);

  const genelToplam = Object.values(toplamlar).reduce((a, b) => a + b, 0);

  return (
    <div className="p-4 md:p-8 space-y-4 md:space-y-6">
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide mr-1">Dönem</span>
        {ARALIKLAR.map(a => (
          <button key={a.gun} onClick={() => { setFrom(gunOnce(a.gun)); setTo(bugun()); }}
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
        <div className="w-full md:w-auto md:flex-1" />
        {KIRILIMLAR.map(k => (
          <button key={k.id} onClick={() => setKirilim(k.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors
              ${kirilim === k.id
                ? 'bg-gray-800 text-white border-gray-800'
                : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}
          >{k.etiket}</button>
        ))}
      </div>

      {hata && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">⛔ {hata}</div>
      )}

      {yukleniyor ? <LoadingSkeleton rows={5} /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
            {KANALLAR.map(k => (
              <KPICard key={k.id} label={k.ad} value={formatTL(toplamlar[k.id] || 0)}
                       sub={genelToplam ? `pay ${formatPct(100 * (toplamlar[k.id] || 0) / genelToplam)}` : '—'}
                       color={k.renk} />
            ))}
            <KPICard label="Toplam" value={formatTL(genelToplam)} sub="KDV hariç" color="#16a34a" />
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <div className="font-semibold text-gray-800 mb-4">
              Kanal Bazında Ciro — {KIRILIMLAR.find(k => k.id === kirilim)?.etiket} (KDV hariç)
            </div>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={grafik} barGap={2}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="donem" tick={{ fontSize: 11, fill: '#9ca3af' }} />
                <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} />
                <Tooltip formatter={(v: unknown) => formatTL(Number(v))} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {KANALLAR.map(k => (
                  <Bar key={k.id} dataKey={k.id} name={k.ad} fill={k.renk} radius={[3, 3, 0, 0]} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 font-semibold text-gray-800">Dönem Tablosu</div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                  <th className="px-4 py-2 text-left">Dönem</th>
                  {KANALLAR.map(k => <th key={k.id} className="px-4 py-2 text-right">{k.ad}</th>)}
                  <th className="px-4 py-2 text-right">Toplam</th>
                </tr></thead>
                <tbody>
                  {grafik.slice().reverse().map(r => {
                    const satirToplam = KANALLAR.reduce((a, k) => a + n(r[k.id] as number), 0);
                    return (
                      <tr key={String(r._d)} className="border-t border-gray-100">
                        <td className="px-4 py-2 font-medium text-gray-700">{String(r.donem)}</td>
                        {KANALLAR.map(k => (
                          <td key={k.id} className="px-4 py-2 text-right">{formatTL(n(r[k.id] as number))}</td>
                        ))}
                        <td className="px-4 py-2 text-right font-semibold">{formatTL(satirToplam)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="text-xs text-gray-400 px-1">
            Üç kanal da <b>KDV hariç</b> karşılaştırılıyor. Migros zaten KDV hariç raporluyor
            (NetSalesValue); Trendyol ve kittycady.com tutarları KDV dâhil geldiği için {'%'}20 ile
            ayrıştırıldı. Migros sipariş adedi yok, yalnızca ciro karşılaştırılabilir.
            İptal edilen e-ticaret siparişleri hariç tutuldu.
            {satirlar.length === 0 && ' Seçilen dönemde veri bulunamadı.'}
            {' '}Toplam {formatNum(satirlar.length)} dönem-kanal satırı.
          </div>
        </>
      )}
    </div>
  );
}
