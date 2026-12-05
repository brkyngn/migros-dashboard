import { useCallback, useEffect, useState } from 'react';
import {
  fetchIadeListe, fetchIadeHavuz, iadeAra, iadeGeldi, iadeIsle,
  iadeOlustur, iadeOtomatikTara,
} from '../api/ecommerce';
import type { IadeKayit, IadeHavuz, AramaSonuc } from '../api/ecommerce';
import { formatNum } from '../utils/formatters';
import LoadingSkeleton from '../components/common/LoadingSkeleton';

const DURUMLAR = [
  { id: '', etiket: 'Tümü', renk: '#374151' },
  { id: 'bekliyor', etiket: 'Bekliyor', renk: '#f5a623' },
  { id: 'geldi', etiket: 'Geldi', renk: '#0891b2' },
  { id: 'islendi', etiket: 'İşlendi', renk: '#16a34a' },
];

const SEBEP_AD: Record<string, string> = {
  musteri_iadesi: 'Müşteri iadesi',
  teslim_edilemedi: 'Teslim edilemedi',
  diger: 'Diğer',
};

const KANAL_AD: Record<string, string> = { trendyol: 'Trendyol', shopify: 'KittyCady.com' };

const tarihTR = (s: string | null) =>
  s ? new Date(s).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: '2-digit' }) : '—';

function DurumRozeti({ durum }: { durum: string }) {
  const d = DURUMLAR.find(x => x.id === durum);
  return (
    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold text-white whitespace-nowrap"
          style={{ background: d?.renk || '#6b7280' }}>
      {d?.etiket || durum}
    </span>
  );
}

// Hasar girişi: depoda telefonla, muhtemelen eldivenle kullanılacak.
// Yazı alanı yerine büyük artı/eksi — koli 4'ten fazla kutu içerebildiği
// için (çok kolili sipariş) sabit 0-4 düğmesi yetmiyor.
function Sayac({ deger, enfazla, degisti }: {
  deger: number; enfazla: number; degisti: (v: number) => void;
}) {
  const btn = 'w-11 h-11 rounded-lg border text-lg font-bold select-none disabled:opacity-30';
  return (
    <div className="flex items-center gap-2">
      <button type="button" disabled={deger <= 0} onClick={() => degisti(deger - 1)}
              className={`${btn} border-gray-300 bg-white text-gray-700`} aria-label="azalt">−</button>
      <div className="w-12 text-center">
        <div className={`text-xl font-bold ${deger > 0 ? 'text-red-600' : 'text-gray-400'}`}>{deger}</div>
        <div className="text-[10px] text-gray-400">/ {enfazla}</div>
      </div>
      <button type="button" disabled={deger >= enfazla} onClick={() => degisti(deger + 1)}
              className={`${btn} border-gray-300 bg-white text-gray-700`} aria-label="artır">+</button>
      <button type="button" onClick={() => degisti(enfazla)}
              className="ml-1 px-2 py-1.5 rounded-lg border border-gray-200 text-[11px] text-gray-600">
        hepsi hasarlı
      </button>
    </div>
  );
}

function IadeKarti({ k, yenile }: { k: IadeKayit; yenile: () => void }) {
  const [acik, setAcik] = useState(false);
  const [hasar, setHasar] = useState<Record<string, number>>({});
  const [kaydediyor, setKaydediyor] = useState(false);
  const [hata, setHata] = useState<string | null>(null);

  const kutuToplam = k.kalemler.reduce((t, x) => t + x.kutu_toplam, 0);
  const saglamToplam = k.kalemler.reduce((t, x) => t + x.kutu_saglam, 0);
  const hasarliToplam = k.kalemler.reduce((t, x) => t + x.kutu_hasarli, 0);

  const geldi = async () => {
    setKaydediyor(true); setHata(null);
    try { await iadeGeldi(k.id); yenile(); }
    catch (e) { setHata(e instanceof Error ? e.message : 'Hata'); }
    finally { setKaydediyor(false); }
  };

  const isle = async () => {
    setKaydediyor(true); setHata(null);
    try {
      await iadeIsle(k.id, k.kalemler.map(x => ({ sku: x.sku, kutu_hasarli: hasar[x.sku] ?? 0 })));
      setAcik(false); yenile();
    } catch (e) { setHata(e instanceof Error ? e.message : 'Hata'); }
    finally { setKaydediyor(false); }
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
      <div className="p-4 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold text-gray-800 text-sm truncate">
              {k.musteri_ad || 'İsim yok'}
            </div>
            <div className="text-xs text-gray-500">
              {KANAL_AD[k.kanal] || k.kanal} · {k.siparis_no}
            </div>
            <div className="text-xs text-gray-500 mt-0.5 truncate">
              {k.kargo_firma || 'kargo bilinmiyor'}
            </div>
            {/* Takip no kendi satırında ve eşgenişlikli: depocu bunu eldeki
                etiketle karşılaştırıyor, rakam ortasından kırılmamalı. */}
            {k.kargo_takip && (
              <div className="font-mono text-[13px] text-gray-800 tracking-tight mt-0.5">
                {k.kargo_takip}
              </div>
            )}
          </div>
          <DurumRozeti durum={k.durum} />
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
          <span>{SEBEP_AD[k.sebep] || k.sebep}</span>
          <span className="text-gray-400">açıldı {tarihTR(k.olusturuldu_t)}</span>
          {k.durum === 'islendi' && (
            <span className="text-green-700 font-medium">
              {saglamToplam} sağlam · {hasarliToplam} hasarlı
            </span>
          )}
        </div>

        <div className="text-xs text-gray-700">
          {k.kalemler.map(x => (
            <div key={x.sku} className="flex justify-between py-0.5">
              <span>{x.urun}</span>
              <span className="text-gray-500">{x.koli_adedi} koli · {x.kutu_toplam} kutu</span>
            </div>
          ))}
          {!k.kalemler.length && <span className="text-gray-400">ürün bilgisi yok</span>}
        </div>

        {hata && <div className="text-xs text-red-600">{hata}</div>}

        {k.durum === 'bekliyor' && (
          <button onClick={geldi} disabled={kaydediyor}
                  className="w-full h-12 rounded-lg bg-cyan-600 text-white font-semibold text-sm disabled:opacity-50">
            {kaydediyor ? 'Kaydediliyor…' : '📦 Paket geldi'}
          </button>
        )}

        {k.durum === 'geldi' && !acik && (
          <button onClick={() => setAcik(true)}
                  className="w-full h-12 rounded-lg bg-gray-800 text-white font-semibold text-sm">
            Hasar girişi yap ({kutuToplam} kutu)
          </button>
        )}

        {k.durum === 'geldi' && acik && (
          <div className="space-y-3 pt-2 border-t border-gray-100">
            {k.kalemler.map(x => (
              <div key={x.sku} className="space-y-1.5">
                <div className="text-xs font-medium text-gray-700">
                  {x.urun} <span className="text-gray-400">· {x.kutu_toplam} kutu</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-gray-500">Hasarlı kutu</span>
                  <Sayac deger={hasar[x.sku] ?? 0} enfazla={x.kutu_toplam}
                         degisti={v => setHasar(h => ({ ...h, [x.sku]: v }))} />
                </div>
                <div className="text-xs text-green-700">
                  Sağlam: <b>{x.kutu_toplam - (hasar[x.sku] ?? 0)}</b> kutu
                </div>
              </div>
            ))}
            <div className="flex gap-2">
              <button onClick={() => setAcik(false)}
                      className="flex-1 h-12 rounded-lg border border-gray-300 text-gray-700 text-sm font-medium">
                Vazgeç
              </button>
              <button onClick={isle} disabled={kaydediyor}
                      className="flex-1 h-12 rounded-lg bg-green-600 text-white font-semibold text-sm disabled:opacity-50">
                {kaydediyor ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function KargoOperasyonlari() {
  const [durum, setDurum] = useState('');
  const [liste, setListe] = useState<IadeKayit[]>([]);
  const [sayim, setSayim] = useState<Record<string, number>>({});
  const [havuz, setHavuz] = useState<IadeHavuz[]>([]);
  const [yukleniyor, setYukleniyor] = useState(true);
  const [hata, setHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);

  const [arama, setArama] = useState('');
  const [aramaSonuc, setAramaSonuc] = useState<AramaSonuc[] | null>(null);
  const [aramaIade, setAramaIade] = useState<IadeKayit[] | null>(null);

  const yukle = useCallback(async () => {
    setYukleniyor(true); setHata(null);
    try {
      const [l, h] = await Promise.all([fetchIadeListe(durum || undefined), fetchIadeHavuz()]);
      setListe(l.sonuc);
      setSayim(Object.fromEntries(l.sayim.map(x => [x.durum, x.adet])));
      setHavuz(h.havuz);
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'Veri alınamadı');
    } finally { setYukleniyor(false); }
  }, [durum]);

  useEffect(() => { yukle(); }, [yukle]);

  const tara = async () => {
    setMesgul(true); setBilgi(null);
    try {
      const r = await iadeOtomatikTara(60);
      setBilgi(`${r.incelenen} sipariş incelendi, ${r.acilan} yeni iade kaydı açıldı.`);
      await yukle();
    } catch (e) { setBilgi(e instanceof Error ? e.message : 'Tarama başarısız'); }
    finally { setMesgul(false); }
  };

  const ara = async () => {
    if (arama.trim().length < 4) { setBilgi('En az 4 karakter girin'); return; }
    setMesgul(true); setBilgi(null);
    try {
      const r = await iadeAra(arama.trim());
      setAramaIade(r.iadeler);
      setAramaSonuc(r.sonuc);
      if (!r.iadeler.length && !r.sonuc.length) setBilgi('Eşleşen kayıt bulunamadı.');
    } catch (e) { setBilgi(e instanceof Error ? e.message : 'Arama başarısız'); }
    finally { setMesgul(false); }
  };

  const kayitAc = async (s: AramaSonuc) => {
    setMesgul(true);
    try {
      const r = await iadeOlustur(s.id, 'diger', 'panel');
      setBilgi(r.yeni ? 'İade kaydı açıldı.' : 'Bu sipariş için kayıt zaten vardı.');
      setAramaSonuc(null); setAramaIade(null); setArama('');
      await yukle();
    } catch (e) { setBilgi(e instanceof Error ? e.message : 'Kayıt açılamadı'); }
    finally { setMesgul(false); }
  };

  const toplamHazir = havuz.reduce((t, h) => t + h.hazir_koli, 0);

  return (
    <div className="p-3 md:p-8 space-y-4 md:space-y-6">
      {/* Arama + tarama */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
        <div className="flex gap-2">
          <input
            value={arama}
            onChange={e => setArama(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && ara()}
            placeholder="Takip no, sipariş no veya müşteri adı"
            inputMode="search"
            className="flex-1 min-w-0 h-12 px-3 rounded-lg border border-gray-200 text-sm"
          />
          <button onClick={ara} disabled={mesgul}
                  className="h-12 px-4 rounded-lg bg-gray-800 text-white text-sm font-semibold disabled:opacity-50">
            Ara
          </button>
        </div>
        <button onClick={tara} disabled={mesgul}
                className="w-full h-10 rounded-lg border border-gray-200 text-xs font-medium text-gray-600 disabled:opacity-50">
          {mesgul ? 'Çalışıyor…' : '↻ Pazaryerinden iadeleri tara (son 60 gün)'}
        </button>
        {bilgi && <div className="text-xs text-gray-600 bg-gray-50 rounded-lg px-3 py-2">{bilgi}</div>}
      </div>

      {/* Asıl sonuç: beklenen iadeler. Aynı kartlar, aynı düğmeler —
          paket elde dururken doğrudan işlem yapılabilsin. */}
      {aramaIade && aramaIade.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="font-semibold text-gray-800 text-sm">
              İade kayıtlarında {aramaIade.length} eşleşme
            </span>
            <button onClick={() => { setAramaIade(null); setAramaSonuc(null); }}
                    className="text-xs text-gray-400">kapat</button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 md:gap-4">
            {aramaIade.map(k => (
              <IadeKarti key={`ara-${k.id}`} k={k}
                         yenile={async () => { await yukle(); await ara(); }} />
            ))}
          </div>
        </div>
      )}

      {aramaSonuc && aramaSonuc.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
            <span className="font-semibold text-gray-800 text-sm">
              Henüz iade kaydı olmayan siparişler
            </span>
            <button onClick={() => { setAramaSonuc(null); setAramaIade(null); }}
                    className="text-xs text-gray-400">kapat</button>
          </div>
          {aramaSonuc.map(s => (
            <div key={`${s.kanal}-${s.id}`} className="p-4 border-b border-gray-100 last:border-0 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-sm text-gray-800">
                    {s.musteri_ad || 'İsim yok'}
                  </div>
                  <div className="text-xs text-gray-500">
                    {KANAL_AD[s.kanal] || s.kanal} · {s.siparis_no}
                  </div>
                  <div className="text-xs text-gray-500 truncate">{s.kargo_firma || '—'}</div>
                  {s.kargo_takip && (
                    <div className="font-mono text-[13px] text-gray-800 tracking-tight">{s.kargo_takip}</div>
                  )}
                  <div className="text-xs text-gray-600 mt-1">
                    {s.kalemler.map(x => `${x.urun} ${x.koli} koli`).join(' · ')} ({s.kutu_adedi} kutu)
                  </div>
                </div>
                {s.iade_adayi && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold whitespace-nowrap">
                    {s.durum}
                  </span>
                )}
              </div>
              <button onClick={() => kayitAc(s)} disabled={mesgul}
                      className="w-full h-11 rounded-lg bg-cyan-600 text-white text-sm font-semibold disabled:opacity-50">
                Bu sipariş için iade kaydı aç
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Kutu havuzu */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
          <span className="font-semibold text-gray-800 text-sm">Kutu Havuzu</span>
          {toplamHazir > 0 && (
            <span className="text-xs font-semibold text-green-700">
              {toplamHazir} koli yeniden paketlenmeye hazır
            </span>
          )}
        </div>
        {havuz.length === 0 ? (
          <div className="p-4 text-xs text-gray-400">Henüz işlenmiş iade yok.</div>
        ) : (
          <div className="divide-y divide-gray-100">
            {havuz.map(h => (
              <div key={h.sku} className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-sm text-gray-800">{h.urun}</div>
                  <div className="text-xs text-gray-500">
                    {formatNum(h.saglam_kutu)} sağlam · {formatNum(h.hasarli_kutu)} hasarlı
                    <span className="text-red-600"> (%{h.hasar_orani})</span>
                  </div>
                </div>
                <div className="text-right whitespace-nowrap">
                  <div className="text-lg font-bold text-green-700">{h.hazir_koli} koli</div>
                  <div className="text-xs text-gray-400">+{h.acik_kutu} açık kutu</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Durum filtresi */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {DURUMLAR.map(d => (
          <button key={d.id} onClick={() => setDurum(d.id)}
            className={`px-3 py-2 rounded-lg text-xs font-medium border whitespace-nowrap transition-colors
              ${durum === d.id ? 'bg-gray-800 text-white border-gray-800'
                               : 'bg-white text-gray-600 border-gray-200'}`}>
            {d.etiket}
            {d.id && sayim[d.id] != null && <span className="ml-1.5 opacity-70">{sayim[d.id]}</span>}
          </button>
        ))}
      </div>

      {hata && <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">⛔ {hata}</div>}

      {yukleniyor ? <LoadingSkeleton rows={5} /> : liste.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-gray-500 text-sm">
          Bu durumda iade kaydı yok.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 md:gap-4">
          {liste.map(k => <IadeKarti key={k.id} k={k} yenile={yukle} />)}
        </div>
      )}

      <div className="text-xs text-gray-400 px-1">
        Bir koli 4 kutu içerir. Sağlam çıkan kutular havuzda birikir; 4'e ulaşınca
        yeniden kolilenebilir. Hasarlı sayısı kolideki kutu sayısını aşamaz.
      </div>
    </div>
  );
}
