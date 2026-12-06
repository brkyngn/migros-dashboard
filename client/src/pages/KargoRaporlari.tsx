import { useCallback, useEffect, useState } from 'react';
import { fetchKargoRapor } from '../api/ecommerce';
import type { KargoRapor } from '../api/ecommerce';
import { formatNum, formatPct, formatTL } from '../utils/formatters';
import KPICard from '../components/common/KPICard';
import LoadingSkeleton from '../components/common/LoadingSkeleton';

const gunOnce = (g: number) => new Date(Date.now() - g * 86400000).toISOString().slice(0, 10);
const bugun = () => new Date().toISOString().slice(0, 10);

const ARALIKLAR = [
  { etiket: 'Son 30 gün', gun: 30 },
  { etiket: 'Son 60 gün', gun: 60 },
  { etiket: 'Son 90 gün', gun: 90 },
];

// Aynı kargo firması iki kanalda iki ayrı sözleşme: Trendyol'un Aras
// anlaşması ile bizim Nestro üzerinden çıkan Aras gönderimiz ayrı ayrı
// ölçülüyor. Kanal sütunu olmadan tabloda "iki tane Aras Kargo" gibi
// duruyor ve hata sanılıyor.
const KANAL_AD: Record<string, string> = {
  trendyol: 'Trendyol',
  shopify: 'KittyCady.com',
};
const kanalAd = (k: string) => KANAL_AD[k] || k;

const SEBEP_AD: Record<string, string> = {
  musteri_iadesi: 'Müşteri iadesi',
  teslim_edilemedi: 'Teslim edilemedi',
  diger: 'Diğer',
};

// Trendyol'un kendi talep kodları. Bilinmeyen kod olduğu gibi gösteriliyor —
// uydurma çeviri yapmaktansa ham kodu göstermek doğru.
const KOD_AD: Record<string, string> = {
  COMPENSATION: 'Bedel iadesi',
  UNDELIVERED: 'Teslim edilemedi',
  WRONGORDER: 'Yanlış sipariş',
  ABANDON: 'Vazgeçti',
  BETTERPRICE: 'Daha ucuz buldu',
  UNSUPPLIED: 'Tedarik edilemedi',
  DAMAGEDITEM: 'Hasarlı ürün',
};

const sayi = (v: string | number | null | undefined) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : null;
};

const gun = (v: string | number | null | undefined) => {
  const n = sayi(v);
  return n === null ? '—' : `${n.toLocaleString('tr-TR')} gün`;
};

function Bolum({ baslik, aciklama, children }: {
  baslik: string; aciklama?: string; children: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
      <div className="px-4 md:px-5 py-3 border-b border-gray-100">
        <div className="font-semibold text-gray-800 text-sm">{baslik}</div>
        {aciklama && <div className="text-xs text-gray-400 mt-0.5">{aciklama}</div>}
      </div>
      {children}
    </div>
  );
}

export default function KargoRaporlari() {
  const [from, setFrom] = useState(gunOnce(30));
  const [to, setTo] = useState(bugun());
  const [veri, setVeri] = useState<KargoRapor | null>(null);
  const [yukleniyor, setYukleniyor] = useState(true);
  const [hata, setHata] = useState<string | null>(null);

  const yukle = useCallback(async () => {
    setYukleniyor(true); setHata(null);
    try { setVeri(await fetchKargoRapor(from, to)); }
    catch (e) { setHata(e instanceof Error ? e.message : 'Veri alınamadı'); setVeri(null); }
    finally { setYukleniyor(false); }
  }, [from, to]);

  useEffect(() => { yukle(); }, [yukle]);

  const o = veri?.ozet;
  const a = veri?.iadeAkibet;
  const teslimOrani = o && o.siparis ? 100 * o.teslim_edildi / o.siparis : 0;
  const iadeOrani = o && o.siparis ? 100 * o.iade_isaretli / o.siparis : 0;

  return (
    <div className="p-3 md:p-8 space-y-4 md:space-y-6">
      <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide mr-1">Dönem</span>
        {ARALIKLAR.map(x => (
          <button key={x.gun} onClick={() => { setFrom(gunOnce(x.gun)); setTo(bugun()); }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors
              ${from === gunOnce(x.gun) && to === bugun()
                ? 'bg-gray-800 text-white border-gray-800'
                : 'bg-white text-gray-600 border-gray-200'}`}>{x.etiket}</button>
        ))}
        <input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)}
               className="px-2 py-1.5 rounded-lg border border-gray-200 text-xs" />
        <span className="text-gray-400 text-xs">–</span>
        <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)}
               className="px-2 py-1.5 rounded-lg border border-gray-200 text-xs" />
      </div>

      {hata && <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm">⛔ {hata}</div>}

      {yukleniyor ? <LoadingSkeleton rows={6} /> : !veri ? null : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
            <KPICard label="Gönderi" value={formatNum(o!.siparis)} sub="dönem içi sipariş" color="#374151" />
            <KPICard label="Teslim Edildi" value={formatNum(o!.teslim_edildi)}
                     sub={formatPct(teslimOrani)} color="#16a34a" />
            <KPICard label="Yolda" value={formatNum(o!.yolda)} sub="henüz teslim yok" color="#0891b2" />
            <KPICard label="İade İşaretli" value={formatNum(o!.iade_isaretli)}
                     sub={formatPct(iadeOrani)} color="#C0392B" />
          </div>

          {/* İade açıldı ama gelmedi — asıl kayıp kalemi */}
          <Bolum
            baslik={`İade Açıldı, Gelmedi · ${veri.gelmeyenOzet.adet}`}
            aciklama="Pazaryerinde iade açılmış ama paket henüz elinize ulaşmamış. Dönemden bağımsız.">
            {veri.gelmeyen.length === 0 ? (
              <div className="p-4 text-xs text-green-700">✅ Bekleyen iade yok.</div>
            ) : (
              <>
                <div className="p-4 grid grid-cols-3 gap-3 border-b border-gray-100">
                  <div>
                    <div className="text-[10px] text-gray-500 uppercase tracking-wide">Bekleyen</div>
                    <div className="text-2xl font-bold text-gray-800">{formatNum(veri.gelmeyenOzet.adet)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-gray-500 uppercase tracking-wide">Tutar</div>
                    <div className="text-2xl font-bold text-red-600">{formatTL(veri.gelmeyenOzet.tutar)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-gray-500 uppercase tracking-wide">14 günü aşan</div>
                    <div className="text-2xl font-bold text-amber-600">{formatNum(veri.gelmeyenOzet.gecikmis)}</div>
                  </div>
                </div>
                <div className="divide-y divide-gray-100 max-h-96 overflow-y-auto">
                  {veri.gelmeyen.map(g => {
                    const bek = sayi(g.bekleyen_gun) ?? 0;
                    return (
                      <div key={g.id} className="p-3 md:px-5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-gray-800 truncate">
                            {g.musteri_ad || 'İsim yok'}
                            <span className="text-gray-400 font-normal"> · {g.siparis_no}</span>
                          </div>
                          <div className="text-xs text-gray-500">
                            {g.sebep_kod ? (KOD_AD[g.sebep_kod] || g.sebep_kod) : (SEBEP_AD[g.sebep] || g.sebep)}
                            {g.kalemler.length > 0 &&
                              ` · ${g.kalemler.map(x => `${x.urun} ${x.koli} koli`).join(', ')}`}
                          </div>
                          {/* İade kargosunun numarası henüz oluşmamış olabilir */}
                          <div className="font-mono text-[12px] text-gray-700">
                            {g.kargo_takip
                              ? `iade: ${g.kargo_takip}`
                              : <span className="font-sans text-gray-400">iade kargo no henüz yok</span>}
                          </div>
                        </div>
                        <div className="text-right whitespace-nowrap">
                          <div className={`text-lg font-bold ${bek > 14 ? 'text-red-600' : 'text-gray-700'}`}>{bek}</div>
                          <div className="text-[10px] text-gray-400">gündür<br />bekliyor</div>
                          {g.odenen && (
                            <div className="text-[11px] text-gray-500 mt-1">{formatTL(sayi(g.odenen) ?? 0)}</div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </Bolum>

          {/* ŞU AN müdahale gerektirenler — en üstte, dönem filtresinden bağımsız */}
          <Bolum baslik={`Takılan Gönderiler · ${veri.takilan.length}`}
                 aciklama="4+ gündür hareket yok ve teslim edilmedi. Dönemden bağımsız: şu an müdahale gerektirenler.">
            {veri.takilan.length === 0 ? (
              <div className="p-4 text-xs text-green-700">✅ Takılan gönderi yok.</div>
            ) : (
              <div className="divide-y divide-gray-100 max-h-96 overflow-y-auto">
                {veri.takilan.map(t => (
                  <div key={`${t.kanal}-${t.siparis_no}`} className="p-3 md:px-5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-gray-800 truncate">
                        {t.musteri_ad || 'İsim yok'}
                        <span className="text-gray-400 font-normal"> · {t.sehir || '—'}</span>
                      </div>
                      <div className="text-xs text-gray-500">
                        {t.kargo_firma || '—'} · {t.son_hareket_durum || 'durum yok'}
                      </div>
                      {t.kargo_takip && (
                        <div className="font-mono text-[12px] text-gray-700">{t.kargo_takip}</div>
                      )}
                    </div>
                    <div className="text-right whitespace-nowrap">
                      <div className="text-lg font-bold text-amber-600">{sayi(t.hareketsiz_gun)}</div>
                      <div className="text-[10px] text-gray-400">gündür<br />hareketsiz</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Bolum>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6">
            {/* İade akıbeti */}
            <Bolum baslik="İade Akıbeti"
                   aciklama="İade işaretlenen gönderilerin kaçı fiziken geri döndü.">
              <div className="p-4 space-y-3">
                {[
                  { etiket: 'İade işaretlendi', deger: a!.isaretli, renk: 'text-gray-800' },
                  { etiket: 'Geri döndü ve işlendi', deger: a!.geri_dondu_islendi, renk: 'text-green-700' },
                  { etiket: 'Geldi, henüz işlenmedi', deger: a!.geldi_islenmedi, renk: 'text-cyan-700' },
                  { etiket: 'Henüz dönmedi', deger: a!.donmedi, renk: 'text-red-600' },
                ].map(x => (
                  <div key={x.etiket} className="flex items-center justify-between">
                    <span className="text-sm text-gray-600">{x.etiket}</span>
                    <span className={`text-lg font-bold ${x.renk}`}>{formatNum(x.deger)}</span>
                  </div>
                ))}
                {a!.donmedi > 0 && (
                  <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    Dönmeyen {a!.donmedi} gönderide hem ürün elinizde değil hem para iade edilmiş olabilir.
                    Kargo firmasıyla takip edilmeli.
                  </div>
                )}
              </div>
            </Bolum>

            {/* Süreler */}
            <Bolum baslik="Süreler" aciklama="Ortalamalar, seçilen dönem içindeki gönderiler.">
              <div className="p-4 space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-gray-600">Müşteri siparişten kaç gün sonra iade ediyor</span>
                  <b className="text-gray-800">{gun(veri.iadeSuresi.siparisten_ort)}</b>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-600">Teslimden sonra iade süresi</span>
                  <b className="text-gray-800">{gun(veri.iadeSuresi.teslimden_ort)}</b>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-600">Teslim edilemeyenlerin geri dönüşü</span>
                  <b className="text-gray-800">{gun(veri.donusSuresi.ort_gun)}</b>
                </div>
                <div className="text-xs text-gray-400 pt-1 border-t border-gray-100">
                  {formatNum(veri.iadeSuresi.adet)} iade, {formatNum(veri.donusSuresi.adet)} geri dönüş üzerinden.
                </div>
              </div>
            </Bolum>
          </div>

          {/* İADE taşıyıcısı: paketi kim geri getiriyor */}
          <Bolum baslik="İade Taşıyıcısı"
                 aciklama="Paketi geri getiren firma. Hasar yalnızca işlenmiş iadelerden hesaplanır.">
            {veri.tasiyici.length === 0 ? (
              <div className="p-4 text-xs text-gray-400">Henüz iade kaydı yok.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                    <th className="px-4 py-2 text-left">Taşıyıcı</th>
                    <th className="px-4 py-2 text-left">Kanal</th>
                    <th className="px-4 py-2 text-right">İade</th>
                    <th className="px-4 py-2 text-right">Bekliyor</th>
                    <th className="px-4 py-2 text-right">İşlendi</th>
                    <th className="px-4 py-2 text-right">Hasarlı</th>
                    <th className="px-4 py-2 text-right">Hasar</th>
                  </tr></thead>
                  <tbody>
                    {veri.tasiyici.map(t => (
                      <tr key={`${t.kargo_firma}|${t.kanal}`} className="border-t border-gray-100">
                        <td className="px-4 py-2.5">{t.kargo_firma}</td>
                        <td className="px-4 py-2.5 text-xs text-gray-500">{kanalAd(t.kanal)}</td>
                        <td className="px-4 py-2.5 text-right font-medium">{formatNum(t.iade)}</td>
                        <td className="px-4 py-2.5 text-right text-amber-600">{formatNum(t.bekliyor)}</td>
                        <td className="px-4 py-2.5 text-right text-gray-500">{formatNum(t.islendi)}</td>
                        <td className="px-4 py-2.5 text-right text-red-600">{formatNum(t.hasarli)}</td>
                        <td className="px-4 py-2.5 text-right font-semibold">
                          {t.islendi === 0
                            ? <span className="text-gray-300">—</span>
                            : <span className={t.hasar_orani >= 25 ? 'text-red-600' : 'text-gray-700'}>
                                %{t.hasar_orani.toLocaleString('tr-TR')}
                              </span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Bolum>

          {/* GÖNDERİ taşıyıcısı: hangisiyle gönderince daha çok iade geliyor */}
          <Bolum baslik="Gönderi Taşıyıcısı · İade Oranı"
                 aciklama="Kargoya çıkmış gönderiler üzerinden. En az 5 gönderisi olan taşıyıcılar.">
            {veri.gonderiTasiyici.length === 0 ? (
              <div className="p-4 text-xs text-gray-400">Yeterli gönderi verisi yok.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                    <th className="px-4 py-2 text-left">Taşıyıcı</th>
                    <th className="px-4 py-2 text-left">Kanal</th>
                    <th className="px-4 py-2 text-right">Gönderi</th>
                    <th className="px-4 py-2 text-right">Teslim</th>
                    <th className="px-4 py-2 text-right">Teslim oranı</th>
                    <th className="px-4 py-2 text-right">İade</th>
                    <th className="px-4 py-2 text-right">İade oranı</th>
                  </tr></thead>
                  <tbody>
                    {veri.gonderiTasiyici.map(t => {
                      // Teslim oranı iade oranından bağımsız bir sinyal:
                      // taşıyıcı teslim edemiyorsa paket zaten geri dönüyor.
                      const teslimOrani = t.gonderi > 0 ? (100 * t.teslim) / t.gonderi : 0;
                      return (
                      <tr key={`${t.kargo_firma}|${t.kanal}`} className="border-t border-gray-100">
                        <td className="px-4 py-2.5">{t.kargo_firma}</td>
                        <td className="px-4 py-2.5 text-xs text-gray-500">{kanalAd(t.kanal)}</td>
                        <td className="px-4 py-2.5 text-right">{formatNum(t.gonderi)}</td>
                        <td className="px-4 py-2.5 text-right text-green-700">{formatNum(t.teslim)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <span className={teslimOrani < 90 ? 'font-semibold text-red-600' : 'text-gray-700'}>
                            {formatPct(teslimOrani)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right text-red-600">{formatNum(t.iade)}</td>
                        <td className="px-4 py-2.5 text-right font-semibold">
                          <span className={t.iade_orani >= 5 ? 'text-red-600' : 'text-gray-700'}>
                            %{t.iade_orani.toLocaleString('tr-TR')}
                          </span>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Bolum>

          {/* Şehir */}
          <Bolum baslik="Şehir Bazında Teslimat Süresi"
                 aciklama="Kargoya verilişten teslime. En az 3 gönderi olan şehirler; tek gönderiden ortalama yanıltıcı olur.">
            {veri.sehirler.length === 0 ? (
              <div className="p-4 text-xs text-gray-400">Yeterli teslimat verisi yok.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                    <th className="px-4 py-2 text-left">Şehir</th>
                    <th className="px-4 py-2 text-right">Teslimat</th>
                    <th className="px-4 py-2 text-right">Ortalama</th>
                    <th className="px-4 py-2 text-right">En uzun</th>
                  </tr></thead>
                  <tbody>
                    {veri.sehirler.map(c => {
                      const ort = sayi(c.ort_gun) ?? 0;
                      return (
                        <tr key={c.sehir} className="border-t border-gray-100">
                          <td className="px-4 py-2.5">{c.sehir}</td>
                          <td className="px-4 py-2.5 text-right text-gray-500">{formatNum(c.teslimat)}</td>
                          <td className="px-4 py-2.5 text-right font-semibold">
                            <span className={ort >= 4 ? 'text-amber-600' : 'text-gray-700'}>{gun(c.ort_gun)}</span>
                          </td>
                          <td className="px-4 py-2.5 text-right text-gray-500">{gun(c.en_uzun)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Bolum>

          {/* Sebep */}
          <Bolum baslik="İade Sebebi"
                 aciklama="&quot;Teslim edilemedi&quot; adres ya da kargo sorunudur; düzeltilebilir bir maliyet.">
            <div className="p-4 flex flex-wrap gap-2">
              {veri.sebepler.map(s => (
                <span key={s.sebep}
                      className="px-3 py-1.5 rounded-lg bg-gray-50 border border-gray-200 text-xs">
                  <b>{SEBEP_AD[s.sebep] || s.sebep}</b>
                  <span className="text-gray-500 ml-1.5">{formatNum(s.adet)}</span>
                </span>
              ))}
              {!veri.sebepler.length && <span className="text-xs text-gray-400">Kayıt yok.</span>}
            </div>
            {veri.sebepKodlari.length > 0 && (
              <div className="px-4 pb-4">
                <div className="text-[10px] text-gray-500 uppercase tracking-wide mb-2">
                  Trendyol talep kodu
                </div>
                <table className="w-full text-sm">
                  <tbody>
                    {veri.sebepKodlari.map(x => (
                      <tr key={x.kod} className="border-t border-gray-100">
                        <td className="py-2">{KOD_AD[x.kod] || x.kod}</td>
                        <td className="py-2 text-right text-gray-500">{formatNum(x.adet)}</td>
                        <td className="py-2 text-right w-28">
                          {x.gelmedi > 0
                            ? <span className="text-red-600">{formatNum(x.gelmedi)} gelmedi</span>
                            : <span className="text-green-700">hepsi geldi</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Bolum>

          <div className="text-xs text-gray-400 px-1">
            Teslimat ve hareket verisi Trendyol'un paket geçmişinden ve Shopify'ın gönderi
            olaylarından geliyor; her sabah tazeleniyor. Teslim tarihi olmayan gönderiler
            "yolda" sayılıyor — kargo firması durumu geç bildirirse rakam gerçekten biraz yüksek çıkar.
          </div>
        </>
      )}
    </div>
  );
}
