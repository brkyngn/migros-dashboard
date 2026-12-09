import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchIadeListe, fetchIadeHavuz, iadeAra, iadeGeldi, iadeGeriAl, iadeIsle, iadeIslemIptal,
  iadeOlustur, iadeOtomatikTara,
} from '../api/ecommerce';
import type { IadeKayit, IadeHavuz, AramaSonuc } from '../api/ecommerce';
import { formatNum } from '../utils/formatters';
import LoadingSkeleton from '../components/common/LoadingSkeleton';

const DURUMLAR = [
  { id: '', etiket: 'Açık işler', renk: '#374151' },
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

// İşlenme anı saatiyle gösteriliyor: aynı gün içinde onlarca koli işleniyor,
// yalnız gün yazarsak sıralamanın neye göre olduğu kartta okunmuyor.
const anTR = (s: string | null) =>
  s ? new Date(s).toLocaleString('tr-TR',
    { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

function DurumRozeti({ durum }: { durum: string }) {
  const d = DURUMLAR.find(x => x.id === durum);
  return (
    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold text-white whitespace-nowrap"
          style={{ background: d?.renk || '#6b7280' }}>
      {d?.etiket || durum}
    </span>
  );
}

const KOLI_ICI = 4;

// Ürün görselleri Shopify CDN'inden (mağazadaki ürün fotoğrafının aynısı).
// Depocu kutuyu elinde tutarken ekrandakiyle eşleştirebilsin diye jenerik
// emoji yerine gerçek ambalaj gösteriliyor.
const URUN_GORSEL: Record<string, string> = {
  'Active Carbon': 'https://cdn.shopify.com/s/files/1/0999/8581/7921/files/ActiveCarbonkutu.jpg?v=1786127371&width=160',
  'Marseille Breeze': 'https://cdn.shopify.com/s/files/1/0999/8581/7921/files/marseillekutu.jpg?v=1786127568&width=160',
};

function UrunGorsel({ urun, sonuk }: { urun: string; sonuk?: boolean }) {
  const src = URUN_GORSEL[urun];
  const [hata, setHata] = useState(false);
  // Görsel yüklenmezse (CDN değişti, bağlantı yok) emojiye düş —
  // depoda ekranın boş kalması işi durdurur.
  if (!src || hata) return <span className={`text-2xl ${sonuk ? 'opacity-25' : ''}`}>📦</span>;
  return (
    <img src={src} alt="" loading="lazy" onError={() => setHata(true)}
         className={`w-full h-full object-contain p-1 ${sonuk ? 'opacity-20' : ''}`} />
  );
}

// ADIM 1 (yalnız çok kolili siparişte): hangi koliler gelmedi?
// Kutularla aynı mantık — sorunlu olana dokunuluyor.
function Koliler({ toplam, gelmeyen, degisti }: {
  toplam: number; gelmeyen: Set<number>; degisti: (s: Set<number>) => void;
}) {
  const cevir = (i: number) => {
    const y = new Set(gelmeyen);
    if (y.has(i)) y.delete(i); else y.add(i);
    degisti(y);
  };
  return (
    <div className="grid grid-cols-4 gap-2">
      {Array.from({ length: toplam }).map((_, i) => {
        const yok = gelmeyen.has(i);
        return (
          <button key={i} type="button" onClick={() => cevir(i)}
            aria-pressed={yok}
            aria-label={`${i + 1}. koli — ${yok ? 'gelmedi' : 'geldi'}`}
            className={`relative aspect-square rounded-xl border-2 flex flex-col items-center
              justify-center gap-0.5 transition-colors select-none
              ${yok ? 'bg-gray-100 border-gray-400' : 'bg-white border-cyan-500'}`}>
            <span className={`text-2xl ${yok ? 'opacity-25 grayscale' : ''}`}>📦</span>
            <span className={`text-[10px] font-semibold ${yok ? 'text-gray-400' : 'text-cyan-700'}`}>
              {yok ? 'gelmedi' : `${i + 1}. koli`}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ADIM 2: gelen kolilerin kutuları. Hasarlıya dokun, kırmızı çarpı gelsin.
// Nesneyi doğrudan seçmek sayaçla rakam ayarlamaktan hızlı ve yanlış sayı
// girme ihtimalini ortadan kaldırıyor.
function Kutular({ toplam, urun, secili, degisti }: {
  toplam: number; urun: string; secili: Set<number>; degisti: (s: Set<number>) => void;
}) {
  const koliSayisi = Math.max(1, Math.ceil(toplam / KOLI_ICI));
  const cevir = (i: number) => {
    const y = new Set(secili);
    if (y.has(i)) y.delete(i); else y.add(i);
    degisti(y);
  };

  return (
    <div className="space-y-2">
      {Array.from({ length: koliSayisi }).map((_, ki) => {
        const adet = Math.min(KOLI_ICI, toplam - ki * KOLI_ICI);
        return (
          <div key={ki}>
            {koliSayisi > 1 && (
              <div className="text-[11px] text-gray-400 mb-1">{ki + 1}. koli</div>
            )}
            <div className="grid grid-cols-4 gap-2">
              {Array.from({ length: adet }).map((_, bi) => {
                const i = ki * KOLI_ICI + bi;
                const hasarli = secili.has(i);
                return (
                  <button
                    key={i} type="button" onClick={() => cevir(i)}
                    aria-pressed={hasarli}
                    aria-label={`${i + 1}. kutu — ${hasarli ? 'hasarlı' : 'sağlam'}`}
                    className={`relative aspect-square rounded-xl border-2 overflow-hidden
                      flex items-center justify-center transition-colors select-none
                      ${hasarli
                        ? 'bg-red-50 border-red-500'
                        : 'bg-white border-gray-200 active:border-gray-400'}`}
                  >
                    <UrunGorsel urun={urun} sonuk={hasarli} />
                    {hasarli && (
                      <svg viewBox="0 0 48 48" className="absolute inset-0 w-full h-full p-2"
                           aria-hidden="true">
                        <path d="M8 8 L40 40 M40 8 L8 40" stroke="#dc2626" strokeWidth="7"
                              strokeLinecap="round" fill="none" />
                      </svg>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function IadeKarti({ k, guncelle, havuzYenile }: {
  k: IadeKayit;
  guncelle: (eskiDurum: string, yeni: IadeKayit) => void;
  havuzYenile: () => void;
}) {
  // sku → hasarlı işaretlenen kutu indeksleri
  const [hasar, setHasar] = useState<Record<string, Set<number>>>({});
  // sku → gelmeyen koli indeksleri (çok kolili siparişlerde)
  const [eksikKoli, setEksikKoli] = useState<Record<string, Set<number>>>({});
  const [kaydediyor, setKaydediyor] = useState(false);
  const [hata, setHata] = useState<string | null>(null);

  const cokKoli = k.kalemler.some(x => x.koli_adedi > 1);
  // Çok kolili siparişte önce "hangi koliler geldi" sorulur; tek koliliyse
  // o adım atlanıyor, gereksiz tıklama olurdu.
  const [koliAsamasi, setKoliAsamasi] = useState(cokKoli);

  const hasarliSayisi = (sku: string) => hasar[sku]?.size ?? 0;
  const gelenKoli = (x: { sku: string; koli_adedi: number }) =>
    x.koli_adedi - (eksikKoli[x.sku]?.size ?? 0);
  const gelenKutu = (x: { sku: string; koli_adedi: number }) => gelenKoli(x) * KOLI_ICI;

  // Kart "geldi"ye geçince ekranda kalsın: liste yeniden kurulmadığı için
  // yerinden oynamıyor, ama alta doğru büyüdüğünden görüş alanının dışına
  // taşabilir. 'nearest' yalnızca gerekiyorsa kaydırır.
  const kartRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (k.durum === 'geldi') {
      kartRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [k.durum]);

  const saglamToplam = k.kalemler.reduce((t, x) => t + x.kutu_saglam, 0);
  const hasarliToplam = k.kalemler.reduce((t, x) => t + x.kutu_hasarli, 0);

  // Listeyi yeniden ÇEKMİYORUZ: tüm kartlar yeniden kurulunca sayfa
  // kayıyor ve operatör üzerinde çalıştığı kutuyu kaybediyor. Yalnızca
  // bu kaydı yerinde güncelliyoruz, kart yerinde durup büyüyor.
  const geldi = async () => {
    setKaydediyor(true); setHata(null);
    try {
      await iadeGeldi(k.id);
      guncelle(k.durum, { ...k, durum: 'geldi', geldi_at: new Date().toISOString() });
    } catch (e) { setHata(e instanceof Error ? e.message : 'Hata'); }
    finally { setKaydediyor(false); }
  };

  // Kaydırırken yanlışlıkla "Paket geldi"ye basmak kolay; iptal onu geri alır.
  const geriAl = async () => {
    setKaydediyor(true); setHata(null);
    try {
      await iadeGeriAl(k.id);
      setHasar({}); setEksikKoli({}); setKoliAsamasi(cokKoli);
      guncelle(k.durum, { ...k, durum: 'bekliyor', geldi_at: null });
    } catch (e) { setHata(e instanceof Error ? e.message : 'Hata'); }
    finally { setKaydediyor(false); }
  };

  // İşlenmiş kaydı geri alma: kutu sayımları sıfırlanıp havuzdan düşeceği
  // için onay soruyoruz. Yanlışlıkla basılırsa veri sessizce bozulurdu.
  const islemIptal = async () => {
    const ozet = k.kalemler.map(x => `${x.urun}: ${x.kutu_saglam} sağlam / ${x.kutu_hasarli} hasarlı`).join('\n');
    const onay = window.confirm(
      `Bu iade işlemini iptal etmek üzeresiniz.\n\n${ozet}\n\n` +
      'Kayıt "bekliyor" durumuna dönecek ve bu kutular havuzdan düşülecek. Emin misiniz?');
    if (!onay) return;
    setKaydediyor(true); setHata(null);
    try {
      await iadeIslemIptal(k.id);
      setHasar({}); setEksikKoli({}); setKoliAsamasi(cokKoli);
      guncelle(k.durum, {
        ...k, durum: 'bekliyor', geldi_at: null, geldi_at_t: null,
        islendi_at: null, islendi_at_t: null, isleyen: null,
        kalemler: k.kalemler.map(x => ({ ...x, kutu_saglam: 0, kutu_hasarli: 0, gelen_koli: null })),
      });
      havuzYenile();
    } catch (e) { setHata(e instanceof Error ? e.message : 'Hata'); }
    finally { setKaydediyor(false); }
  };

  const isle = async () => {
    setKaydediyor(true); setHata(null);
    try {
      const r = await iadeIsle(k.id, k.kalemler.map(x => ({
        sku: x.sku,
        kutu_hasarli: hasarliSayisi(x.sku),
        gelen_koli: gelenKoli(x),
      })));
      guncelle(k.durum, {
        // Sunucu aynı anı islendi_at olarak yazıyor; listeyi yeniden
        // çekmeden kartın tarihi görünsün diye ikisini de tazeliyoruz.
        ...k, durum: 'islendi', islendi_at: new Date().toISOString(),
        islendi_at_t: new Date().toISOString(),
        kalemler: r.kalemler,
      });
      havuzYenile();   // havuz listenin ÜSTÜNDE, yalnız o değişiyor
    } catch (e) { setHata(e instanceof Error ? e.message : 'Hata'); }
    finally { setKaydediyor(false); }
  };

  return (
    <div ref={kartRef}
         className={`bg-white rounded-xl border overflow-hidden transition-shadow
           ${k.durum === 'geldi'
             ? 'border-cyan-500 ring-2 ring-cyan-200 shadow-md'
             : 'border-gray-200'}`}>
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
            {/* İade kargosu Nestro'nun elindeki etiket; giden kargo referans.
                İkisini karıştırmamak için ayrı etiketleniyor. */}
            {k.kargo_takip ? (
              <div className="font-mono text-[13px] text-gray-800 tracking-tight mt-0.5">
                <span className="font-sans text-[10px] text-gray-400 mr-1">İADE</span>{k.kargo_takip}
              </div>
            ) : (
              <div className="text-[11px] text-gray-400 mt-0.5">İade kargo no henüz yok</div>
            )}
            {k.giden_takip && k.giden_takip !== k.kargo_takip && (
              <div className="font-mono text-[12px] text-gray-500 tracking-tight">
                <span className="font-sans text-[10px] text-gray-400 mr-1">GİDEN</span>{k.giden_takip}
              </div>
            )}
          </div>
          <DurumRozeti durum={k.durum} />
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
          <span>{SEBEP_AD[k.sebep] || k.sebep}</span>
          <span className="text-gray-500">
            Sipariş <b className="text-gray-700">{tarihTR(k.siparis_tarihi)}</b>
          </span>
          <span className="text-gray-500">
            İade <b className="text-gray-700">{tarihTR(k.iade_tarihi)}</b>
            {/* Pazaryeri tarihi yoksa kaydın bizde açıldığı güne düşüyoruz;
                hangisi olduğu belli olsun diye işaretliyoruz. */}
            {!k.iade_tarihi && <span className="text-gray-400"> ({tarihTR(k.olusturuldu_t)} tarandı)</span>}
          </span>
          {/* Kaydın bizde açıldığı gün: iade tarihi zaten yazıldığında
              yukarıda tekrar edilmiyor. */}
          {k.durum === 'islendi' && k.iade_tarihi && (
            <span className="text-gray-500">
              Kayıt <b className="text-gray-700">{tarihTR(k.olusturuldu_t)}</b>
            </span>
          )}
          {k.durum === 'islendi' && (
            <>
              {/* Listenin sıralama ölçütü bu; kartta görünmezse sıra
                  keyfi duruyor. */}
              <span className="text-gray-500">
                İşlendi <b className="text-gray-700">{anTR(k.islendi_at_t || k.islendi_at)}</b>
                {k.isleyen && <span className="text-gray-400"> · {k.isleyen}</span>}
              </span>
              <span className="text-green-700 font-medium">
                {saglamToplam} sağlam · {hasarliToplam} hasarlı
              </span>
            </>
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

        {/* ADIM 1 — yalnız çok kolili siparişte: hangi koliler gelmedi? */}
        {k.durum === 'geldi' && koliAsamasi && (
          <div className="space-y-3 pt-2 border-t border-gray-100">
            <div className="text-xs text-gray-500">
              Gelmeyen kolilere dokunun. Hepsi geldiyse doğrudan devam edin.
            </div>
            {k.kalemler.filter(x => x.koli_adedi > 1).map(x => (
              <div key={x.sku} className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-medium text-gray-700">{x.urun}</span>
                  <span className="text-xs">
                    <b className="text-cyan-700">{gelenKoli(x)}</b>
                    <span className="text-gray-400"> / {x.koli_adedi} koli geldi</span>
                  </span>
                </div>
                <Koliler toplam={x.koli_adedi}
                         gelmeyen={eksikKoli[x.sku] ?? new Set<number>()}
                         degisti={s => setEksikKoli(e => ({ ...e, [x.sku]: s }))} />
              </div>
            ))}
            <div className="flex gap-2">
              <button onClick={geriAl} disabled={kaydediyor}
                      className="w-1/3 h-12 rounded-lg border border-gray-300 bg-white text-gray-700 font-medium text-sm disabled:opacity-50">
                İptal
              </button>
              <button onClick={() => setKoliAsamasi(false)}
                      className="flex-1 h-12 rounded-lg bg-gray-800 text-white font-semibold text-sm">
                Devam · {k.kalemler.reduce((t, x) => t + gelenKutu(x), 0)} kutu
              </button>
            </div>
          </div>
        )}

        {/* ADIM 2 — kutular. "Paket geldi"den sonra doğrudan açılıyor;
            araya "hasar girişi yap" adımı koymak gereksiz tıklamaydı. */}
        {k.durum === 'geldi' && !koliAsamasi && (
          <div className="space-y-3 pt-2 border-t border-gray-100">
            <div className="text-xs text-gray-500">
              Hasarlı kutulara dokunun, sonra kaydedin.
            </div>
            {k.kalemler.map(x => (
              <div key={x.sku} className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-medium text-gray-700">{x.urun}</span>
                  <span className="text-xs">
                    <b className="text-green-700">{gelenKutu(x) - hasarliSayisi(x.sku)}</b>
                    <span className="text-gray-400"> sağlam</span>
                    {hasarliSayisi(x.sku) > 0 && (
                      <>
                        <span className="text-gray-300"> · </span>
                        <b className="text-red-600">{hasarliSayisi(x.sku)}</b>
                        <span className="text-gray-400"> hasarlı</span>
                      </>
                    )}
                    {gelenKoli(x) < x.koli_adedi && (
                      <>
                        <span className="text-gray-300"> · </span>
                        <b className="text-amber-600">{x.koli_adedi - gelenKoli(x)}</b>
                        <span className="text-gray-400"> koli eksik</span>
                      </>
                    )}
                  </span>
                </div>
                {gelenKutu(x) > 0 ? (
                  <Kutular
                    toplam={gelenKutu(x)} urun={x.urun}
                    secili={hasar[x.sku] ?? new Set<number>()}
                    degisti={s => setHasar(h => ({ ...h, [x.sku]: s }))}
                  />
                ) : (
                  <div className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
                    Bu üründen hiç koli gelmedi.
                  </div>
                )}
              </div>
            ))}
            <div className="flex gap-2">
              <button onClick={() => (cokKoli ? setKoliAsamasi(true) : geriAl())}
                      disabled={kaydediyor}
                      className="w-1/3 h-12 rounded-lg border border-gray-300 bg-white text-gray-700 font-medium text-sm disabled:opacity-50">
                {cokKoli ? 'Geri' : 'İptal'}
              </button>
              <button onClick={isle} disabled={kaydediyor}
                      className="flex-1 h-12 rounded-lg bg-green-600 text-white font-semibold text-sm disabled:opacity-50">
                {kaydediyor ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </div>
          </div>
        )}

        {/* İşlenmiş kayıt: hatalı girişi düzeltme yolu */}
        {k.durum === 'islendi' && (
          <button onClick={islemIptal} disabled={kaydediyor}
                  className="w-full h-11 rounded-lg border border-gray-300 text-gray-600 text-xs font-medium disabled:opacity-50">
            {kaydediyor ? 'İptal ediliyor…' : 'İşlemi iptal et'}
          </button>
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

  // Tek kaydı yerinde değiştir + durum sayaçlarını elle düzelt.
  // Sayaçlar için de sunucuya gitmiyoruz; gidersek liste yine yeniden kurulur.
  const kayitGuncelle = useCallback((eskiDurum: string, yeni: IadeKayit) => {
    const degistir = (l: IadeKayit[]) => l.map(x => (x.id === yeni.id ? yeni : x));
    setListe(degistir);
    setAramaIade(a => (a ? degistir(a) : a));
    if (eskiDurum !== yeni.durum) {
      setSayim(s => ({
        ...s,
        [eskiDurum]: Math.max(0, (s[eskiDurum] ?? 0) - 1),
        [yeni.durum]: (s[yeni.durum] ?? 0) + 1,
      }));
    }
  }, []);

  const havuzYenile = useCallback(async () => {
    try { setHavuz((await fetchIadeHavuz()).havuz); } catch { /* sessiz */ }
  }, []);

  const yukle = useCallback(async () => {
    setYukleniyor(true); setHata(null);
    try {
      const [l, h] = await Promise.all([
        // "Tümü" işlenmişleri hariç tutuyor: biten iş listeyi şişirip
        // bekleyen paketleri gözden kaçırtıyordu.
        fetchIadeListe(durum || undefined, durum ? undefined : 'islendi'),
        fetchIadeHavuz(),
      ]);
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
                         guncelle={kayitGuncelle} havuzYenile={havuzYenile} />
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
          {liste.map(k => (
            <IadeKarti key={k.id} k={k} guncelle={kayitGuncelle} havuzYenile={havuzYenile} />
          ))}
        </div>
      )}

      <div className="text-xs text-gray-400 px-1">
        Bir koli 4 kutu içerir. Sağlam çıkan kutular havuzda birikir; 4'e ulaşınca
        yeniden kolilenebilir. Hasarlı sayısı kolideki kutu sayısını aşamaz.
      </div>
    </div>
  );
}
