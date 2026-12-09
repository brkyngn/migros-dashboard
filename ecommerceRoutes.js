// E-Ticaret modülü: Trendyol + Shopify (kittycady.com) satış raporları.
//
// Migros tarafıyla aynı deseni izler: veri API'den çekilip Postgres'e yazılır,
// raporlar veritabanından okunur. Canlı API sorgusu yapılmaz — Trendyol tek
// istekte en fazla 2 hafta veriyor ve günlük/haftalık/aylık geçmiş raporlar
// her sayfa açılışında API kotası yakardı.
//
// ÖNEMLİ — KDV: Trendyol ve Shopify tutarları KDV DÂHİL gelir, Migros'un
// NetSalesValue'su KDV HARİÇ. Kanal karşılaştırmasında elma-elma olması için
// her şeyi KDV hariç'e çeviriyoruz (bkz. netKdvsizSQL).

const KDV_VARSAYILAN = 20;

// ---- Taşıyıcı tespiti (Shopify) ----------------------------------------
//
// Shopify fulfillment'ındaki trackingInfo.company alanı her siparişte
// "Nestro" geliyor. Nestro TAŞIYICI DEĞİL: siparişi hazırlayıp kargoya veren
// fulfillment firması. Gerçek taşıyıcı yalnızca takip numarasının önekinden
// anlaşılıyor (nestro.link/track/<no> sayfası da "Kargo Firması" olarak
// aynısını yazıyor; 6 numarayla doğrulandı, 2026-12-06).
//
// Önek tanınmazsa UYDURMUYORUZ. Taşıyıcıyı tahmin etmek, taşıyıcı bazlı
// hasar/iade oranını yanlış firmaya yazar — raporun tek işi bu ayrımı
// doğru yapmak. Tanınmayan önek raporda eşleme boşluğu olarak görünür.
const NESTRO_TASIYICI = [
  ['NES', 'HepsiJet MP'],
  ['937', 'Aras Kargo'],
];
const NESTRO_BILINMEYEN = 'Nestro (bilinmeyen taşıyıcı)';

function shopifyTasiyici(takip) {
  if (!takip) return null;
  const t = String(takip).trim().toUpperCase();
  for (const [onek, firma] of NESTRO_TASIYICI) if (t.startsWith(onek)) return firma;
  return NESTRO_BILINMEYEN;
}

// Aynı eşlemenin SQL hâli (geri doldurma için). Değerler yukarıdaki sabit
// listeden geliyor, kullanıcı girdisi değil.
const nestroTasiyiciSQL = (alan) => 'CASE ' +
  NESTRO_TASIYICI.map(([o, f]) => `WHEN upper(${alan}) LIKE '${o}%' THEN '${f}'`).join(' ') +
  ` ELSE '${NESTRO_BILINMEYEN}' END`;

// "Kargoya çıktı mı" testi kanala göre değişiyor:
//   Trendyol sipariş açılır açılmaz takip numarası veriyor — müşteri kargo
//   çıkmadan vazgeçse bile numara duruyor. Orada tek geçerli kanıt sevk anı
//   (operasyonsuz iadeleri bu ayıklıyor).
//   Shopify'da takip numarası ancak fulfillment ile oluşuyor, yani numara
//   varsa paket çıkmıştır. 2026-10 öncesi çekimlerde fulfillment.createdAt
//   okunmadığı için 88 eski siparişte sevk tarihi boş kaldı; numarayı da
//   kanıt saymazsak o paketler "hiç gönderilmemiş" gibi davranır.
// Taşıyıcı adı iki ayrı kaynaktan geliyor ve aynı firma iki ad taşıyor:
// Trendyol kendi API'sinde "Aras Kargo Marketplace" diyor, Shopify tarafında
// numaradan türettiğimiz ad "Aras Kargo". Aynı kurye ağı ama AYRI sözleşme
// (biri Trendyol'un anlaşması, diğeri bizim Nestro üzerinden çıkan
// gönderimiz), o yüzden satırları BİRLEŞTİRMİYORUZ — performansları ayrı
// ölçülmeli. Yalnızca pazaryeri eki ("Marketplace", "MP") atılıyor ki aynı
// firma tabloda aynı adla görünsün; hangi sözleşme olduğunu kanal sütunu
// söylüyor.
const TASIYICI_ADI = (t = 's') =>
  `regexp_replace(COALESCE(${t}.kargo_firma,'Bilinmiyor'), '\\s+(Marketplace|MP)$', '')`;

const KARGOYA_CIKTI = (t = 's') =>
  `(${t}.kargoya_verildi IS NOT NULL` +
  ` OR (${t}.kanal = 'shopify' AND ${t}.kargo_takip IS NOT NULL))`;

// ---------------------------------------------------------------- tablolar

async function initializeEcomTables(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ecom_siparis (
      id          SERIAL PRIMARY KEY,
      kanal       TEXT NOT NULL,
      siparis_no  TEXT NOT NULL,
      paket_no    TEXT,
      tarih       TIMESTAMPTZ NOT NULL,
      durum       TEXT,
      iptal       BOOLEAN DEFAULT FALSE,
      iade        BOOLEAN DEFAULT FALSE,
      brut        NUMERIC(14,2) DEFAULT 0,
      indirim     NUMERIC(14,2) DEFAULT 0,
      kargo_gelir NUMERIC(14,2) DEFAULT 0,
      vergi       NUMERIC(14,2) DEFAULT 0,
      iade_tutar  NUMERIC(14,2) DEFAULT 0,
      odenen      NUMERIC(14,2) DEFAULT 0,
      komisyon    NUMERIC(14,2) DEFAULT 0,
      kdv_orani   NUMERIC(6,2)  DEFAULT ${KDV_VARSAYILAN},
      sehir       TEXT,
      para_birimi TEXT DEFAULT 'TRY',
      guncellendi TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (kanal, siparis_no)
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ecom_kalem (
      id         SERIAL PRIMARY KEY,
      siparis_id INT REFERENCES ecom_siparis(id) ON DELETE CASCADE,
      kanal      TEXT NOT NULL,
      tarih      TIMESTAMPTZ NOT NULL,
      sku        TEXT,
      urun_adi   TEXT,
      adet       INT DEFAULT 0,
      brut       NUMERIC(14,2) DEFAULT 0,
      indirim    NUMERIC(14,2) DEFAULT 0,
      odenen     NUMERIC(14,2) DEFAULT 0,
      komisyon_orani NUMERIC(6,2),
      komisyon   NUMERIC(14,2) DEFAULT 0,
      kdv_orani  NUMERIC(6,2) DEFAULT ${KDV_VARSAYILAN}
    );
  `);

  // Kargo takip alanları sonradan eklendi; mevcut kurulumlarda tablo zaten
  // var olduğu için CREATE TABLE bunları getirmez.
  // İade operasyonunda paket fiziken gelince kaydı takip numarasından
  // bulacağız, o yüzden bu alanlar şart.
  // musteri_ad: iade gelince paketi eşleştirmeyi kolaylaştırıyor. Kargo
  // etiketinde zaten yazdığı için fulfillment tarafına ek bir ifşa değil.
  for (const kolon of ['kargo_firma', 'kargo_takip', 'kargo_link', 'musteri_ad']) {
    await pool.query(`ALTER TABLE ecom_siparis ADD COLUMN IF NOT EXISTS ${kolon} TEXT`);
  }
  // Gerçek iade tarihi: pazaryerinin iadeyi işaretlediği an. Kaydın bizde
  // açıldığı tarihle karıştırılmamalı — biz günde bir tarıyoruz, araya
  // günler girebiliyor.
  await pool.query(`ALTER TABLE ecom_siparis ADD COLUMN IF NOT EXISTS iade_tarihi TIMESTAMPTZ`);
  // Kargo zaman çizelgesi — raporların tamamı buna dayanıyor.
  for (const k of ['kargoya_verildi', 'teslim_tarihi', 'son_hareket']) {
    await pool.query(`ALTER TABLE ecom_siparis ADD COLUMN IF NOT EXISTS ${k} TIMESTAMPTZ`);
  }
  await pool.query(`ALTER TABLE ecom_siparis ADD COLUMN IF NOT EXISTS son_hareket_durum TEXT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ix_ecom_siparis_hareket ON ecom_siparis (son_hareket)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ix_ecom_siparis_takip ON ecom_siparis (kargo_takip)`);

  // Raporlar hep tarih + kanal üzerinden filtreliyor.
  await pool.query(`CREATE INDEX IF NOT EXISTS ix_ecom_siparis_tarih ON ecom_siparis (kanal, tarih)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ix_ecom_kalem_tarih   ON ecom_kalem   (kanal, tarih)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ix_ecom_kalem_siparis ON ecom_kalem   (siparis_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ecom_ayar (
      anahtar TEXT PRIMARY KEY,
      deger   TEXT,
      aciklama TEXT
    );
  `);

  // Komisyon Trendyol'da satır bazında API'den geliyor. Kargo ve Shopify
  // ödeme komisyonu API'de YOK; buradan ayarlanır (0 = hesaba katma).
  const varsayilanlar = [
    ['trendyol_kargo_birim', '0',  'Trendyol paket başına kargo maliyeti (TL). Kargo satıcıya ait.'],
    ['shopify_kargo_birim',  '0',  'kittycady.com sipariş başına kargo maliyeti (TL, Nestro).'],
    ['shopify_komisyon_orani', '0', 'Shopify/ödeme altyapısı komisyon oranı (%).'],
  ];
  for (const [a, d, ac] of varsayilanlar) {
    await pool.query(
      `INSERT INTO ecom_ayar (anahtar, deger, aciklama) VALUES ($1,$2,$3)
       ON CONFLICT (anahtar) DO NOTHING`, [a, d, ac]);
  }
  // ---- İade / kargo operasyonları ---------------------------------------
  //
  // Bir koli = 4 kutu (KC-*-5L-4). Geri dönen kolide kutuların bir kısmı
  // hasarlı olabilir; sağlam çıkanlar 4'e tamamlandıkça yeniden kolilenir.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS iade_kayit (
      id          SERIAL PRIMARY KEY,
      siparis_id  INT REFERENCES ecom_siparis(id) ON DELETE SET NULL,
      kanal       TEXT,
      siparis_no  TEXT,
      kargo_firma TEXT,
      kargo_takip TEXT,
      sebep       TEXT,                       -- musteri_iadesi | teslim_edilemedi | diger
      durum       TEXT NOT NULL DEFAULT 'bekliyor',  -- bekliyor | geldi | islendi
      olusturan   TEXT DEFAULT 'sistem',
      isleyen     TEXT,
      geldi_at    TIMESTAMPTZ,
      islendi_at  TIMESTAMPTZ,
      aciklama    TEXT,
      olusturuldu TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (kanal, siparis_no)
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS iade_kalem (
      id           SERIAL PRIMARY KEY,
      iade_id      INT REFERENCES iade_kayit(id) ON DELETE CASCADE,
      sku          TEXT,
      urun         TEXT,
      koli_adedi   INT DEFAULT 0,
      kutu_toplam  INT DEFAULT 0,
      kutu_saglam  INT DEFAULT 0,
      kutu_hasarli INT DEFAULT 0,
      UNIQUE (iade_id, sku)
    );
  `);

  await pool.query(`ALTER TABLE iade_kayit ADD COLUMN IF NOT EXISTS musteri_ad TEXT`);
  await pool.query(`ALTER TABLE iade_kayit ADD COLUMN IF NOT EXISTS siparis_tarihi TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE iade_kayit ADD COLUMN IF NOT EXISTS iade_tarihi TIMESTAMPTZ`);

  // Geri doldurma: musteri_ad alanı sonradan eklendi, önce açılmış iade
  // kayıtlarında boş kaldı. Siparişten tamamlıyoruz (idempotent).
  await pool.query(`
    UPDATE iade_kayit i SET musteri_ad = s.musteri_ad
      FROM ecom_siparis s
     WHERE i.musteri_ad IS NULL AND s.musteri_ad IS NOT NULL
       AND s.kanal = i.kanal AND s.siparis_no = i.siparis_no`);

  await pool.query(`
    UPDATE iade_kayit i
       SET siparis_tarihi = COALESCE(i.siparis_tarihi, s.tarih),
           iade_tarihi    = COALESCE(i.iade_tarihi, s.iade_tarihi)
      FROM ecom_siparis s
     WHERE s.kanal = i.kanal AND s.siparis_no = i.siparis_no
       AND (i.siparis_tarihi IS NULL OR (i.iade_tarihi IS NULL AND s.iade_tarihi IS NOT NULL))`);

  // Sipariş 3 koli olabilir ama 2'si gelmiş olabilir. Gelen koli sayısını
  // ayrı tutuyoruz: eksik koli ne sağlam ne hasarlı, hiç gelmemiş demek.
  await pool.query(`ALTER TABLE iade_kalem ADD COLUMN IF NOT EXISTS gelen_koli INT`);

  // Trendyol İADE TALEPLERİ (/claims). Sipariş paket durumundan AYRI bir
  // gerçeklik: müşteri teslim aldıktan sonra iade açtığında paketin durumu
  // 'Delivered' kalıyor, iade yalnızca burada görünüyor. Üstelik buradaki
  // kargo takip no İADE gönderisine ait — Nestro'nun eline gelen etiket bu.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ecom_iade_talebi (
      talep_id      TEXT PRIMARY KEY,
      kanal         TEXT NOT NULL DEFAULT 'trendyol',
      siparis_no    TEXT,
      talep_tarihi  TIMESTAMPTZ,
      kargo_firma   TEXT,
      kargo_takip   TEXT,
      kargo_link    TEXT,
      musteri_ad    TEXT,
      sebep_kod     TEXT,
      cozuldu       BOOLEAN,
      kabul_edildi  BOOLEAN,
      guncellendi   TIMESTAMPTZ DEFAULT NOW()
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ecom_iade_talebi_kalem (
      id        SERIAL PRIMARY KEY,
      talep_id  TEXT REFERENCES ecom_iade_talebi(talep_id) ON DELETE CASCADE,
      sku       TEXT,
      urun_adi  TEXT,
      adet      INT DEFAULT 0,
      UNIQUE (talep_id, sku)
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS ix_talep_takip ON ecom_iade_talebi (kargo_takip)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ix_talep_siparis ON ecom_iade_talebi (siparis_no)`);

  for (const k of ['talep_id', 'kaynak', 'sebep_kod', 'giden_takip']) {
    await pool.query(`ALTER TABLE iade_kayit ADD COLUMN IF NOT EXISTS ${k} TEXT`);
  }

  // Taşıyıcısı "Nestro" yazılmış eski Shopify kayıtlarını gerçek taşıyıcıya
  // çevir. Yazma anındaki düzeltme tek başına yetmiyor: çekim penceresi 60
  // gün, dışına düşen siparişler bir daha yazılmıyor. IS DISTINCT FROM ile
  // hem fikirde olanlara dokunmuyor, hem eşleme listesi büyüyünce kendini
  // düzeltiyor.
  const tasiyiciDuzeltme = await pool.query(`
    UPDATE ecom_siparis
       SET kargo_firma = ${nestroTasiyiciSQL('kargo_takip')}
     WHERE kanal = 'shopify' AND kargo_takip IS NOT NULL
       AND kargo_firma IS DISTINCT FROM ${nestroTasiyiciSQL('kargo_takip')}`);
  if (tasiyiciDuzeltme.rowCount) {
    console.log(`   taşıyıcı düzeltildi: ${tasiyiciDuzeltme.rowCount} Shopify siparişi`);
  }
  // İade kayıtları taşıyıcıyı siparişten kopyalıyor; açılmış kayıtları da
  // aynı düzeltmeye tabi tut.
  await pool.query(`
    UPDATE iade_kayit i
       SET kargo_firma = s.kargo_firma
      FROM ecom_siparis s
     WHERE s.kanal = i.kanal AND s.siparis_no = i.siparis_no
       AND i.kanal = 'shopify' AND s.kargo_firma IS NOT NULL
       AND i.kargo_firma IS DISTINCT FROM s.kargo_firma`);

  await pool.query(`CREATE INDEX IF NOT EXISTS ix_iade_durum  ON iade_kayit (durum, olusturuldu DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ix_iade_takip  ON iade_kayit (kargo_takip)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ix_iade_kalem  ON iade_kalem (iade_id)`);

  console.log('✅ E-Ticaret tabloları hazır');
}

async function ayarlariAl(pool) {
  const r = await pool.query('SELECT anahtar, deger FROM ecom_ayar');
  const o = {};
  for (const s of r.rows) o[s.anahtar] = parseFloat(s.deger) || 0;
  return o;
}

// ---------------------------------------------------------------- yardımcı

const sayi = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

// Kayıt yazımı: sipariş upsert + kalemleri tazele.
// E-ticaret siparişi Migros satırından farklı olarak DEĞİŞİR (Created →
// Delivered → Returned), bu yüzden DO NOTHING değil DO UPDATE kullanıyoruz.
async function siparisYaz(pool, s, kalemler) {
  const r = await pool.query(`
    INSERT INTO ecom_siparis
      (kanal, siparis_no, paket_no, tarih, durum, iptal, iade, brut, indirim,
       kargo_gelir, vergi, iade_tutar, odenen, komisyon, kdv_orani, sehir, para_birimi,
       kargo_firma, kargo_takip, kargo_link, musteri_ad, iade_tarihi,
       kargoya_verildi, teslim_tarihi, son_hareket, son_hareket_durum, guncellendi)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,
            $23,$24,$25,$26,NOW())
    ON CONFLICT (kanal, siparis_no) DO UPDATE SET
      paket_no=EXCLUDED.paket_no, tarih=EXCLUDED.tarih, durum=EXCLUDED.durum,
      iptal=EXCLUDED.iptal, iade=EXCLUDED.iade, brut=EXCLUDED.brut,
      indirim=EXCLUDED.indirim, kargo_gelir=EXCLUDED.kargo_gelir, vergi=EXCLUDED.vergi,
      iade_tutar=EXCLUDED.iade_tutar, odenen=EXCLUDED.odenen, komisyon=EXCLUDED.komisyon,
      kdv_orani=EXCLUDED.kdv_orani, sehir=EXCLUDED.sehir,
      -- Takip bilgisi sonradan oluşuyor (sipariş önce Created, sonra kargolanıyor).
      -- Yeni değer boşsa eskiyi KORU, yoksa bir kez yazılan numarayı silerdik.
      kargo_firma=COALESCE(EXCLUDED.kargo_firma, ecom_siparis.kargo_firma),
      kargo_takip=COALESCE(EXCLUDED.kargo_takip, ecom_siparis.kargo_takip),
      kargo_link =COALESCE(EXCLUDED.kargo_link,  ecom_siparis.kargo_link),
      musteri_ad =COALESCE(EXCLUDED.musteri_ad,  ecom_siparis.musteri_ad),
      iade_tarihi=COALESCE(EXCLUDED.iade_tarihi, ecom_siparis.iade_tarihi),
      kargoya_verildi=COALESCE(EXCLUDED.kargoya_verildi, ecom_siparis.kargoya_verildi),
      teslim_tarihi  =COALESCE(EXCLUDED.teslim_tarihi,   ecom_siparis.teslim_tarihi),
      -- son_hareket ileri gidebilir, COALESCE değil GREATEST
      son_hareket    =GREATEST(EXCLUDED.son_hareket, ecom_siparis.son_hareket),
      son_hareket_durum=COALESCE(EXCLUDED.son_hareket_durum, ecom_siparis.son_hareket_durum),
      guncellendi=NOW()
    RETURNING id`,
    [s.kanal, s.siparis_no, s.paket_no, s.tarih, s.durum, s.iptal, s.iade, s.brut,
     s.indirim, s.kargo_gelir, s.vergi, s.iade_tutar, s.odenen, s.komisyon,
     s.kdv_orani, s.sehir, s.para_birimi,
     s.kargo_firma || null, s.kargo_takip || null, s.kargo_link || null,
     s.musteri_ad || null, s.iade_tarihi || null,
     s.kargoya_verildi || null, s.teslim_tarihi || null,
     s.son_hareket || null, s.son_hareket_durum || null]);

  const sid = r.rows[0].id;
  // Kalemleri sil-yaz: siparişten ürün çıkarılmış olabilir, upsert bunu yakalamaz.
  await pool.query('DELETE FROM ecom_kalem WHERE siparis_id=$1', [sid]);
  for (const k of kalemler) {
    await pool.query(`
      INSERT INTO ecom_kalem
        (siparis_id, kanal, tarih, sku, urun_adi, adet, brut, indirim, odenen,
         komisyon_orani, komisyon, kdv_orani)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [sid, s.kanal, s.tarih, k.sku, k.urun_adi, k.adet, k.brut, k.indirim,
       k.odenen, k.komisyon_orani, k.komisyon, k.kdv_orani]);
  }
  return sid;
}

// ---------------------------------------------------------------- Trendyol

const TY_IPTAL = new Set(['Cancelled', 'UnSupplied']);
const TY_IADE  = new Set(['Returned']);

// Trendyol `orderDate` tuzağı: alan gerçek UTC epoch DEĞİL, İstanbul duvar
// saatinin epoch gibi yazılmış hâli — yani 3 saat ileri. Kanıt: aynı siparişte
// paketin `packageHistories[Created]` kaydı `orderDate`ten 2 saat 59 dakika
// ÖNCE görünüyor; sipariş olmadan paket oluşamayacağına göre kayma orderDate'te.
// 3 saat geri alınınca sipariş 22:50, paket 22:51 TR oluyor (tutarlı).
//
// Düzeltilmezse: akşam 21:00'den sonraki siparişler ertesi güne yazılır, çünkü
// raporlar `AT TIME ZONE 'Europe/Istanbul'` ile grupluyor ve üstüne bir +3 daha
// biniyor. Türkiye 2016'dan beri sabit UTC+3 olduğu için fark her zaman 3 saat.
const TY_SAAT_KAYMASI_MS = 3 * 60 * 60 * 1000;

async function trendyolCek(pool, baslangic, bitis) {
  const KEY = process.env.TRENDYOL_API_KEY;
  const SECRET = process.env.TRENDYOL_API_SECRET;
  const SELLER = process.env.TRENDYOL_SELLER_ID;
  if (!KEY || !SECRET || !SELLER) {
    throw new Error('TRENDYOL_API_KEY / TRENDYOL_API_SECRET / TRENDYOL_SELLER_ID tanımlı değil');
  }

  const auth = Buffer.from(`${KEY}:${SECRET}`).toString('base64');
  const basliklar = {
    Authorization: `Basic ${auth}`,
    'User-Agent': `${SELLER} - SelfIntegration`,
    'Content-Type': 'application/json',
  };

  let toplam = 0;
  // Trendyol tek istekte en fazla 2 hafta kabul ediyor → pencereye böl.
  const PENCERE = 13 * 24 * 60 * 60 * 1000;
  for (let bas = baslangic.getTime(); bas < bitis.getTime(); bas += PENCERE) {
    const son = Math.min(bas + PENCERE, bitis.getTime());
    let sayfa = 0, toplamSayfa = 1;

    while (sayfa < toplamSayfa && sayfa < 200) {
      const url = `https://apigw.trendyol.com/integration/order/sellers/${SELLER}/orders`
        + `?startDate=${bas}&endDate=${son}&page=${sayfa}&size=200`
        + `&orderByField=PackageLastModifiedDate&orderByDirection=DESC`;

      // Zaman aşımı şart: takılan bir istek ajanın e-posta akışını
      // süresiz bloke ederdi (fetch'in varsayılan zaman aşımı yok).
      const cevap = await fetch(url, { headers: basliklar, signal: AbortSignal.timeout(90_000) });
      if (!cevap.ok) {
        throw new Error(`Trendyol ${cevap.status}: ${(await cevap.text()).slice(0, 200)}`);
      }
      const veri = await cevap.json();
      toplamSayfa = veri.totalPages || 1;

      for (const o of veri.content || []) {
        const satirlar = o.lines || [];
        let komisyonToplam = 0;
        const kalemler = satirlar.map(l => {
          const odenen = sayi(l.amount) - sayi(l.discount) - sayi(l.tyDiscount);
          // `commission` ORAN (yüzde) olarak geliyor; tutara çeviriyoruz.
          const oran = sayi(l.commission);
          const kom = odenen * oran / 100;
          komisyonToplam += kom;
          return {
            sku: l.merchantSku || l.stockCode || l.barcode || null,
            urun_adi: l.productName || null,
            adet: parseInt(l.quantity, 10) || 0,
            brut: sayi(l.amount),
            indirim: sayi(l.discount) + sayi(l.tyDiscount),
            odenen,
            komisyon_orani: oran || null,
            komisyon: kom,
            kdv_orani: sayi(l.vatRate) || KDV_VARSAYILAN,
          };
        });

        // İade tarihi packageHistories'ten: 'Returned' yoksa 'UnDelivered'.
        // Bu alanlar orderDate gibi KAYMIYOR (bkz. TY_SAAT_KAYMASI_MS), olduğu
        // gibi kullanılıyor.
        const gecmis = o.packageHistories || [];
        const anlar = (...durumlar) => gecmis
          .filter(h => durumlar.includes(h.status))
          .map(h => sayi(h.createdDate)).filter(Boolean).sort((a, b) => b - a)[0];

        // DİKKAT: 'UnDelivered' bir BAŞARISIZ TESLİM DENEMESİ, iade değil.
        // Kargo ilk denemede bulamayıp ertesi gün teslim edebiliyor. İade
        // tarihi ancak siparişin SON durumu iade/teslim edilemedi ise anlamlı;
        // aksi halde teslim edilmiş bir siparişe "iade tarihi" yazıp
        // teslim-iade farkını negatif yapıyorduk.
        const sonDurum = o.status;
        const iadeAni = ['Returned', 'UnDelivered'].includes(sonDurum)
          ? anlar(sonDurum)
          : null;
        const kargoAni = anlar('Shipped');
        const teslimAni = anlar('Delivered');
        // Son hareket: zaman çizelgesindeki en yeni kayıt, durumu ne olursa olsun.
        const sonKayit = [...gecmis].sort((a, b) => sayi(b.createdDate) - sayi(a.createdDate))[0];

        const durum = o.status || null;
        const iptal = TY_IPTAL.has(durum);
        const iade = TY_IADE.has(durum);
        const odenen = sayi(o.totalPrice);

        await siparisYaz(pool, {
          kanal: 'trendyol',
          siparis_no: String(o.orderNumber),
          paket_no: o.id != null ? String(o.id) : null,
          tarih: new Date(sayi(o.orderDate) - TY_SAAT_KAYMASI_MS),
          durum, iptal, iade,
          brut: sayi(o.grossAmount),
          indirim: sayi(o.totalDiscount) + sayi(o.totalTyDiscount),
          kargo_gelir: 0,                      // Trendyol'da kargo müşteriden alınmıyor
          vergi: 0,                            // satır bazında kdv_orani tutuluyor
          iade_tutar: iade ? odenen : 0,
          odenen,
          komisyon: komisyonToplam,
          kdv_orani: kalemler[0]?.kdv_orani || KDV_VARSAYILAN,
          sehir: o.shipmentAddress?.city || null,
          para_birimi: o.currencyCode || 'TRY',
          kargo_firma: o.cargoProviderName || null,
          // JSON'da sayı olarak geliyor; metin olarak saklıyoruz ki baştaki
          // sıfırlar ve harf içeren numaralar bozulmasın.
          kargo_takip: o.cargoTrackingNumber != null ? String(o.cargoTrackingNumber) : null,
          kargo_link: o.cargoTrackingLink || null,
          musteri_ad: [o.customerFirstName, o.customerLastName]
            .filter(Boolean).join(' ').trim() || null,
          iade_tarihi: iadeAni ? new Date(iadeAni) : null,
          kargoya_verildi: kargoAni ? new Date(kargoAni) : null,
          teslim_tarihi: teslimAni ? new Date(teslimAni) : null,
          son_hareket: sonKayit ? new Date(sayi(sonKayit.createdDate)) : null,
          son_hareket_durum: sonKayit?.status || null,
        }, kalemler);
        toplam++;
      }
      sayfa++;
    }
  }
  return toplam;
}

// Trendyol iade talepleri (/claims).
// Tarih parametreleri (claimCreationStartDate/EndDate) API tarafından YOK
// SAYILIYOR — denendi, filtre dışı kayıt döndü. Bu yüzden hepsi çekilip
// tarihe göre burada süzülüyor. Hacim küçükken sorun değil.
async function trendyolTalepCek(pool, baslangic) {
  const KEY = process.env.TRENDYOL_API_KEY;
  const SECRET = process.env.TRENDYOL_API_SECRET;
  const SELLER = process.env.TRENDYOL_SELLER_ID;
  if (!KEY || !SECRET || !SELLER) throw new Error('Trendyol kimlik bilgileri tanımlı değil');

  const basliklar = {
    Authorization: `Basic ${Buffer.from(`${KEY}:${SECRET}`).toString('base64')}`,
    'User-Agent': `${SELLER} - SelfIntegration`,
    'Content-Type': 'application/json',
  };

  let sayfa = 0, toplamSayfa = 1, yazilan = 0;
  while (sayfa < toplamSayfa && sayfa < 100) {
    const url = `https://apigw.trendyol.com/integration/order/sellers/${SELLER}/claims`
      + `?page=${sayfa}&size=200`;
    const cevap = await fetch(url, { headers: basliklar, signal: AbortSignal.timeout(90_000) });
    if (!cevap.ok) throw new Error(`Trendyol claims ${cevap.status}: ${(await cevap.text()).slice(0, 200)}`);
    const veri = await cevap.json();
    toplamSayfa = veri.totalPages || 1;

    for (const t of veri.content || []) {
      const tarih = sayi(t.claimDate);
      if (baslangic && tarih && tarih < baslangic.getTime()) continue;

      // Sebep ve çözüm bilgisi kalem seviyesinde; talebin geneli için
      // ilk kalemi temsilci alıyoruz (pratikte hepsi aynı sebep oluyor).
      const ilkKalem = (t.items || []).flatMap(i => i.claimItems || [])[0];

      await pool.query(`
        INSERT INTO ecom_iade_talebi
          (talep_id, kanal, siparis_no, talep_tarihi, kargo_firma, kargo_takip,
           kargo_link, musteri_ad, sebep_kod, cozuldu, kabul_edildi, guncellendi)
        VALUES ($1,'trendyol',$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
        ON CONFLICT (talep_id) DO UPDATE SET
          talep_tarihi=EXCLUDED.talep_tarihi, kargo_firma=EXCLUDED.kargo_firma,
          kargo_takip=COALESCE(EXCLUDED.kargo_takip, ecom_iade_talebi.kargo_takip),
          kargo_link=COALESCE(EXCLUDED.kargo_link, ecom_iade_talebi.kargo_link),
          musteri_ad=COALESCE(EXCLUDED.musteri_ad, ecom_iade_talebi.musteri_ad),
          sebep_kod=EXCLUDED.sebep_kod, cozuldu=EXCLUDED.cozuldu,
          kabul_edildi=EXCLUDED.kabul_edildi, guncellendi=NOW()`,
        [String(t.claimId || t.id), String(t.orderNumber || ''),
         tarih ? new Date(tarih) : null,
         t.cargoProviderName || null,
         t.cargoTrackingNumber != null ? String(t.cargoTrackingNumber) : null,
         t.cargoTrackingLink || null,
         [t.customerFirstName, t.customerLastName].filter(Boolean).join(' ').trim() || null,
         ilkKalem?.customerClaimItemReason?.code || null,
         ilkKalem?.resolved ?? null,
         ilkKalem?.acceptedBySeller ?? null]);

      // Kalemler: her claimItem bir adet demek.
      const talepId = String(t.claimId || t.id);
      await pool.query('DELETE FROM ecom_iade_talebi_kalem WHERE talep_id=$1', [talepId]);
      const sayac = new Map();
      for (const i of t.items || []) {
        const sku = i.orderLine?.merchantSku || i.orderLine?.barcode;
        if (!sku) continue;
        const o = sayac.get(sku) || { ad: i.orderLine?.productName || null, adet: 0 };
        o.adet += (i.claimItems || []).length || 1;
        sayac.set(sku, o);
      }
      for (const [sku, o] of sayac) {
        await pool.query(
          `INSERT INTO ecom_iade_talebi_kalem (talep_id, sku, urun_adi, adet)
           VALUES ($1,$2,$3,$4) ON CONFLICT (talep_id, sku) DO UPDATE SET adet=EXCLUDED.adet`,
          [talepId, sku, o.ad, o.adet]);
      }
      yazilan++;
    }
    sayfa++;
  }
  return yazilan;
}

// ---------------------------------------------------------------- Shopify

// Shopify API sürümleri yalnızca 12 ay destekleniyor; eski sürüm 400/410 döner.
// Gerekirse SHOPIFY_API_VERSION ile koda dokunmadan güncellenebilir.
const SHOPIFY_SURUM = process.env.SHOPIFY_API_VERSION || '2026-10';

// Shopify belirteci — "client credentials grant".
//
// 2026'daki Dev Dashboard değişikliğinden sonra yeni uygulamalarda panelden
// kopyalanacak sabit bir Admin API belirteci YOK. Belirteç client_id/secret
// ile uçtan alınıyor ve 24 saat (expires_in: 86399) geçerli; yenileme
// belirteci yok, aynı istek tekrar atılıyor.
// Eski (admin'de üretilmiş) sabit belirteç varsa SHOPIFY_ADMIN_TOKEN ile
// kullanılmaya devam edilebilir.
let shopifyBelirtecOnbellek = { deger: null, bitis: 0 };

async function shopifyBelirtec() {
  const sabit = process.env.SHOPIFY_ADMIN_TOKEN;
  if (sabit) return sabit;

  const DOMAIN = process.env.SHOPIFY_STORE_DOMAIN;
  const id = process.env.SHOPIFY_CLIENT_ID;
  const sir = process.env.SHOPIFY_CLIENT_SECRET;
  if (!DOMAIN || !id || !sir) {
    throw new Error('SHOPIFY_STORE_DOMAIN ve (SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET) ya da SHOPIFY_ADMIN_TOKEN tanımlı değil');
  }

  // 60 sn pay bırak: istek ortasında süre dolmasın.
  if (shopifyBelirtecOnbellek.deger && Date.now() < shopifyBelirtecOnbellek.bitis - 60_000) {
    return shopifyBelirtecOnbellek.deger;
  }

  const cevap = await fetch(`https://${DOMAIN}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: id,
      client_secret: sir,
    }).toString(),
    signal: AbortSignal.timeout(30_000),
  });
  if (!cevap.ok) {
    throw new Error(`Shopify belirteç ${cevap.status}: ${(await cevap.text()).slice(0, 200)}`);
  }
  const veri = await cevap.json();
  if (!veri.access_token) throw new Error('Shopify belirteç yanıtında access_token yok');

  shopifyBelirtecOnbellek = {
    deger: veri.access_token,
    bitis: Date.now() + (Number(veri.expires_in) || 86399) * 1000,
  };
  return shopifyBelirtecOnbellek.deger;
}

async function shopifyCek(pool, baslangic, bitis) {
  const DOMAIN = process.env.SHOPIFY_STORE_DOMAIN;
  if (!DOMAIN) throw new Error('SHOPIFY_STORE_DOMAIN tanımlı değil');
  const TOKEN = await shopifyBelirtec();

  const sorgu = `
    query($q: String!, $after: String) {
      orders(first: 100, query: $q, sortKey: CREATED_AT, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id name createdAt cancelledAt displayFinancialStatus
          currentTotalPriceSet   { shopMoney { amount currencyCode } }
          totalDiscountsSet      { shopMoney { amount } }
          totalShippingPriceSet  { shopMoney { amount } }
          totalTaxSet            { shopMoney { amount } }
          totalRefundedSet       { shopMoney { amount } }
          shippingAddress { name city province }
          refunds(first: 5) { createdAt }
          fulfillments(first: 5) {
            status displayStatus createdAt inTransitAt deliveredAt updatedAt
            trackingInfo { company number url }
            events(first: 20) { nodes { status happenedAt } }
          }
          lineItems(first: 100) {
            nodes {
              sku title quantity currentQuantity
              originalTotalSet   { shopMoney { amount } }
              discountedTotalSet { shopMoney { amount } }
            }
          }
        }
      }
    }`;

  const iso = (d) => d.toISOString();
  const q = `created_at:>='${iso(baslangic)}' created_at:<='${iso(bitis)}'`;

  let after = null, toplam = 0, tur = 0;
  while (tur < 200) {
    const cevap = await fetch(`https://${DOMAIN}/admin/api/${SHOPIFY_SURUM}/graphql.json`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: sorgu, variables: { q, after } }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!cevap.ok) {
      throw new Error(`Shopify ${cevap.status}: ${(await cevap.text()).slice(0, 200)}`);
    }
    const veri = await cevap.json();
    if (veri.errors) throw new Error('Shopify GraphQL: ' + JSON.stringify(veri.errors).slice(0, 300));

    const blok = veri.data.orders;
    for (const o of blok.nodes) {
      const kdv = KDV_VARSAYILAN;
      // fulfillments bir dizi, her birinin trackingInfo'su da dizi.
      // İlk dolu takip kaydını alıyoruz (Nestro tek gönderi yapıyor).
      const takip = (o.fulfillments || [])
        .flatMap(f => f.trackingInfo || [])
        .find(t => t && t.number);
      const sevk = (o.fulfillments || [])[0];
      const sonOlay = (o.fulfillments || [])
        .flatMap(f => f.events?.nodes || [])
        .filter(e => e?.happenedAt)
        .sort((a, b) => new Date(b.happenedAt) - new Date(a.happenedAt))[0];
      const kalemler = (o.lineItems?.nodes || []).map(l => {
        const brut = sayi(l.originalTotalSet?.shopMoney?.amount);
        const odenen = sayi(l.discountedTotalSet?.shopMoney?.amount);
        return {
          sku: l.sku || null,
          urun_adi: l.title || null,
          // currentQuantity iptal/iade sonrası kalan adet; yoksa quantity.
          adet: (l.currentQuantity != null ? l.currentQuantity : l.quantity) || 0,
          brut,
          indirim: brut - odenen,
          odenen,
          komisyon_orani: null,
          komisyon: 0,
          kdv_orani: kdv,
        };
      });

      const iptal = !!o.cancelledAt;
      const iadeTutar = sayi(o.totalRefundedSet?.shopMoney?.amount);

      await siparisYaz(pool, {
        kanal: 'shopify',
        siparis_no: o.name || o.id,
        paket_no: o.id,
        tarih: new Date(o.createdAt),
        durum: iptal ? 'Cancelled' : (o.displayFinancialStatus || null),
        iptal,
        iade: iadeTutar > 0,
        brut: kalemler.reduce((t, k) => t + k.brut, 0),
        indirim: sayi(o.totalDiscountsSet?.shopMoney?.amount),
        kargo_gelir: sayi(o.totalShippingPriceSet?.shopMoney?.amount),
        vergi: sayi(o.totalTaxSet?.shopMoney?.amount),
        iade_tutar: iadeTutar,
        odenen: sayi(o.currentTotalPriceSet?.shopMoney?.amount),
        komisyon: 0,     // Shopify komisyonu API'de yok; ecom_ayar'dan oranla hesaplanır
        kdv_orani: kdv,
        sehir: o.shippingAddress?.city || null,
        para_birimi: o.currentTotalPriceSet?.shopMoney?.currencyCode || 'TRY',
        // Bir siparişin birden çok gönderisi olabilir; iade takibinde ilk
        // takip numarası yeterli (hepsini tutmak ayrı tablo gerektirir).
        // takip.company daima "Nestro" (fulfillment firması) geliyor; raporun
        // ihtiyacı olan gerçek taşıyıcıyı numaradan türetiyoruz.
        kargo_firma: shopifyTasiyici(takip?.number) || takip?.company || null,
        kargo_takip: takip?.number || null,
        kargo_link: takip?.url || null,
        kargoya_verildi: sevk?.createdAt ? new Date(sevk.createdAt) : null,
        teslim_tarihi: sevk?.deliveredAt ? new Date(sevk.deliveredAt) : null,
        son_hareket: sonOlay ? new Date(sonOlay.happenedAt)
          : (sevk?.updatedAt ? new Date(sevk.updatedAt) : null),
        son_hareket_durum: sonOlay?.status || sevk?.displayStatus || null,
        musteri_ad: o.shippingAddress?.name || null,
        // İlk para iadesi anı = fiziksel dönüşün tetikleyicisi.
        iade_tarihi: o.refunds?.[0]?.createdAt ? new Date(o.refunds[0].createdAt) : null,
      }, kalemler);
      toplam++;
    }

    if (!blok.pageInfo.hasNextPage) break;
    after = blok.pageInfo.endCursor;
    tur++;
  }
  return toplam;
}

async function ecomCek(pool, kanal, gunSayisi = 30) {
  const bitis = new Date();
  const baslangic = new Date(bitis.getTime() - gunSayisi * 24 * 60 * 60 * 1000);
  if (kanal === 'trendyol') {
    return {
      trendyol: await trendyolCek(pool, baslangic, bitis),
      talep: await trendyolTalepCek(pool, baslangic),
    };
  }
  if (kanal === 'shopify')  return { shopify:  await shopifyCek(pool, baslangic, bitis) };
  const sonuc = {};
  // Biri patlarsa diğeri yine yazılsın.
  try {
    sonuc.trendyol = await trendyolCek(pool, baslangic, bitis);
    sonuc.talep = await trendyolTalepCek(pool, baslangic);
  } catch (e) { sonuc.trendyolHata = e.message; }
  try { sonuc.shopify = await shopifyCek(pool, baslangic, bitis); }
  catch (e) { sonuc.shopifyHata = e.message; }
  return sonuc;
}

// ---------------------------------------------------------------- raporlar

// KDV hariç net: tutar / (1 + kdv/100). Migros NetSalesValue zaten KDV hariç.
const netKdvsizSQL = (alan, kdvAlan = 'kdv_orani') =>
  `(${alan} / (1 + COALESCE(NULLIF(${kdvAlan},0), ${KDV_VARSAYILAN})/100.0))`;

const KIRILIM = { gun: 'day', hafta: 'week', ay: 'month' };

// ADET TUZAĞI: Migros tekli 5 L satıyor, e-ticarette 4'lü koli satılıyor.
// Ham adetleri toplamak "3 koli = 3 adet" demek olurdu; hepsini 5 L kutu
// eşdeğerine çeviriyoruz.
const KOLI_ICI_ADET = 4;
const KOLI_ICI = { 'KC-AC-5L-4': KOLI_ICI_ADET, 'KC-MB-5L-4': KOLI_ICI_ADET };
const SKU_AD = {
  '41075315': 'Active Carbon', 'KC-AC-5L-4': 'Active Carbon',
  '41075312': 'Marseille Breeze', 'KC-MB-5L-4': 'Marseille Breeze',
};
const koliIci = (sku) => KOLI_ICI[sku] || 1;
const urunAdi = (sku) => SKU_AD[sku] || sku || 'Diğer';

// Tüm kanalların (Migros + Trendyol + Shopify) birleşik özeti.
// Panel de günlük e-posta da BURAYI kullanıyor — iki ayrı hesap tutmak
// zamanla birbirinden ayrışan rakamlar üretirdi.
async function genelOzet(pool, from, to, kirilimAdi = 'gun') {
  const kirilim = KIRILIM[kirilimAdi] || 'day';
  const trTarih = `(s.tarih AT TIME ZONE 'Europe/Istanbul')`;
  const kosul = `${trTarih} >= $1::date AND ${trTarih} < ($2::date + 1)`;

  const ecomSeri = await pool.query(`
    SELECT s.kanal,
           to_char(date_trunc('${kirilim}', ${trTarih}), 'YYYY-MM-DD') AS donem,
           COALESCE(SUM(${netKdvsizSQL('s.odenen', 's.kdv_orani')}),0) AS ciro,
           COUNT(*)::int AS siparis
      FROM ecom_siparis s
     WHERE ${kosul} AND NOT s.iptal
     GROUP BY 1,2`, [from, to]);

  const ecomKalem = await pool.query(`
    SELECT s.kanal,
           to_char(date_trunc('${kirilim}', ${trTarih}), 'YYYY-MM-DD') AS donem,
           k.sku, SUM(k.adet)::int AS adet,
           COALESCE(SUM(${netKdvsizSQL('k.odenen', 'k.kdv_orani')}),0) AS ciro
      FROM ecom_kalem k JOIN ecom_siparis s ON s.id = k.siparis_id
     WHERE ${kosul} AND NOT s.iptal
     GROUP BY 1,2,3`, [from, to]);

  const migros = await pool.query(`
    SELECT to_char(date_trunc('${kirilim}', "DateTransaction"::date), 'YYYY-MM-DD') AS donem,
           "SupplierItemNumber" AS sku,
           COALESCE(SUM(NULLIF("QuantitySold",'')::numeric),0)  AS adet,
           COALESCE(SUM(NULLIF("NetSalesValue",'')::numeric),0) AS ciro
      FROM gunluk_satis
     WHERE "DateTransaction" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
       AND "DateTransaction"::date BETWEEN $1::date AND $2::date
     GROUP BY 1,2`, [from, to]);

  const kalemler = [];
  for (const r of ecomKalem.rows) {
    kalemler.push({
      kanal: r.kanal, donem: r.donem, sku: r.sku, urun: urunAdi(r.sku),
      adet: r.adet, adet_5l: r.adet * koliIci(r.sku), ciro: sayi(r.ciro),
    });
  }
  for (const r of migros.rows) {
    const adet = sayi(r.adet);
    kalemler.push({
      kanal: 'migros', donem: r.donem, sku: r.sku, urun: urunAdi(r.sku),
      adet, adet_5l: adet, ciro: sayi(r.ciro),
    });
  }

  const harita = new Map();
  const ekle = (kanal, donem, alan, deger) => {
    const a = `${kanal}|${donem}`;
    const o = harita.get(a) || { kanal, donem, ciro: 0, adet_5l: 0, siparis: 0 };
    o[alan] += deger;
    harita.set(a, o);
  };
  for (const r of ecomSeri.rows) {
    ekle(r.kanal, r.donem, 'ciro', sayi(r.ciro));
    ekle(r.kanal, r.donem, 'siparis', r.siparis);
  }
  for (const k of kalemler) {
    ekle(k.kanal, k.donem, 'adet_5l', k.adet_5l);
    if (k.kanal === 'migros') ekle(k.kanal, k.donem, 'ciro', k.ciro);
  }

  const ecomSon = await pool.query(
    `SELECT kanal, to_char(MAX(tarih AT TIME ZONE 'Europe/Istanbul'),'YYYY-MM-DD') AS son
       FROM ecom_siparis GROUP BY kanal`);
  const migrosSon = await pool.query(
    `SELECT MAX("DateTransaction") AS son FROM gunluk_satis
      WHERE "DateTransaction" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'`);

  let stok = null;
  try {
    const r = await pool.query(`
      WITH son AS (SELECT MAX(veri_tarihi) AS g FROM stok)
      SELECT COUNT(*) FILTER (WHERE COALESCE(NULLIF("STOK_MIKTARI",'')::numeric,0) = 0)::int AS sifir,
             COUNT(*)::int AS toplam
        FROM stok, son
       WHERE veri_tarihi = son.g AND COALESCE("DEPO_TUR",'') <> 'A'`);
    stok = r.rows[0];
  } catch { /* stok tablosu şekli değişmişse paneli düşürme */ }

  return {
    from, to, kirilim: kirilimAdi,
    satirlar: [...harita.values()].sort((a, b) => a.donem.localeCompare(b.donem)),
    kalemler,
    veriDurumu: {
      migros: migrosSon.rows[0]?.son || null,
      ...Object.fromEntries(ecomSon.rows.map(r => [r.kanal, r.son])),
    },
    stok,
  };
}

function ecommerceRoutes(pool) {
  const express = require('express');
  const router = express.Router();

  const araligi = (req) => {
    const to = req.query.to || new Date().toISOString().slice(0, 10);
    const from = req.query.from
      || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    return [from, to];
  };

  // Tek kanal (veya hepsi) için zaman serisi + toplamlar + ürün kırılımı
  router.get('/ecom/ozet', async (req, res) => {
    try {
      const [from, to] = araligi(req);
      const kanal = req.query.kanal && req.query.kanal !== 'hepsi' ? req.query.kanal : null;
      const kirilim = KIRILIM[req.query.kirilim] || 'day';
      const ayar = await ayarlariAl(pool);

      const kanalKosul = kanal ? 'AND s.kanal = $3' : '';
      const p = kanal ? [from, to, kanal] : [from, to];
      // Tarihler TR gününe göre gruplanmalı; tarih TIMESTAMPTZ.
      const trTarih = `(s.tarih AT TIME ZONE 'Europe/Istanbul')`;
      const where = `WHERE ${trTarih} >= $1::date AND ${trTarih} < ($2::date + 1) ${kanalKosul}`;

      const seri = await pool.query(`
        SELECT to_char(date_trunc('${kirilim}', ${trTarih}), 'YYYY-MM-DD') AS donem,
               COUNT(*)::int                                        AS siparis,
               COUNT(*) FILTER (WHERE s.iptal)::int                  AS iptal,
               COUNT(*) FILTER (WHERE s.iade)::int                   AS iade,
               COALESCE(SUM(s.odenen),0)                             AS odenen,
               COALESCE(SUM(${netKdvsizSQL('s.odenen', 's.kdv_orani')}),0) AS net_kdvsiz,
               COALESCE(SUM(s.komisyon),0)                           AS komisyon,
               COALESCE(SUM(s.iade_tutar),0)                         AS iade_tutar,
               COALESCE(SUM(s.kargo_gelir),0)                        AS kargo_gelir
          FROM ecom_siparis s ${where}
         GROUP BY 1 ORDER BY 1`, p);

      const urunler = await pool.query(`
        SELECT k.sku,
               MAX(k.urun_adi)                                       AS urun_adi,
               SUM(k.adet)::int                                      AS adet,
               COALESCE(SUM(k.odenen),0)                             AS odenen,
               COALESCE(SUM(${netKdvsizSQL('k.odenen', 'k.kdv_orani')}),0) AS net_kdvsiz,
               COALESCE(SUM(k.komisyon),0)                           AS komisyon
          FROM ecom_kalem k
          JOIN ecom_siparis s ON s.id = k.siparis_id
         ${where} AND NOT s.iptal
         GROUP BY k.sku ORDER BY 4 DESC`, p);

      const durumlar = await pool.query(`
        SELECT s.durum, COUNT(*)::int AS adet
          FROM ecom_siparis s ${where}
         GROUP BY s.durum ORDER BY 2 DESC`, p);

      const sehirler = await pool.query(`
        SELECT COALESCE(s.sehir,'Bilinmiyor') AS sehir, COUNT(*)::int AS siparis,
               COALESCE(SUM(s.odenen),0) AS odenen
          FROM ecom_siparis s ${where} AND NOT s.iptal
         GROUP BY 1 ORDER BY 2 DESC LIMIT 20`, p);

      const t = seri.rows.reduce((a, r) => ({
        siparis: a.siparis + r.siparis,
        iptal: a.iptal + r.iptal,
        iade: a.iade + r.iade,
        odenen: a.odenen + sayi(r.odenen),
        net_kdvsiz: a.net_kdvsiz + sayi(r.net_kdvsiz),
        komisyon: a.komisyon + sayi(r.komisyon),
        iade_tutar: a.iade_tutar + sayi(r.iade_tutar),
        kargo_gelir: a.kargo_gelir + sayi(r.kargo_gelir),
      }), { siparis: 0, iptal: 0, iade: 0, odenen: 0, net_kdvsiz: 0, komisyon: 0, iade_tutar: 0, kargo_gelir: 0 });

      // Kargo ve Shopify komisyonu API'de yok; ayarlardan sipariş başına uygulanır.
      const kargoBirim = kanal === 'shopify' ? ayar.shopify_kargo_birim : ayar.trendyol_kargo_birim;
      const gecerliSiparis = t.siparis - t.iptal;
      t.kargo_maliyet = (kargoBirim || 0) * gecerliSiparis;
      if (kanal === 'shopify' && ayar.shopify_komisyon_orani) {
        t.komisyon = t.odenen * ayar.shopify_komisyon_orani / 100;
      }
      t.net_eline_gecen = t.net_kdvsiz - t.komisyon - t.kargo_maliyet
        - (t.iade_tutar / (1 + KDV_VARSAYILAN / 100));
      t.iade_orani = t.siparis ? (100 * t.iade / t.siparis) : 0;
      t.iptal_orani = t.siparis ? (100 * t.iptal / t.siparis) : 0;

      res.json({
        from, to, kanal: kanal || 'hepsi', kirilim: req.query.kirilim || 'gun',
        seri: seri.rows, urunler: urunler.rows, durumlar: durumlar.rows,
        sehirler: sehirler.rows, toplam: t, ayar,
      });
    } catch (e) {
      console.error('ecom/ozet:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // Kanal karşılaştırması — Migros dahil, hepsi KDV HARİÇ
  router.get('/ecom/kanallar', async (req, res) => {
    try {
      const [from, to] = araligi(req);
      const kirilim = KIRILIM[req.query.kirilim] || 'day';
      const trTarih = `(s.tarih AT TIME ZONE 'Europe/Istanbul')`;

      const ecom = await pool.query(`
        SELECT s.kanal,
               to_char(date_trunc('${kirilim}', ${trTarih}), 'YYYY-MM-DD') AS donem,
               COALESCE(SUM(${netKdvsizSQL('s.odenen', 's.kdv_orani')}),0) AS net_kdvsiz,
               COUNT(*)::int AS siparis
          FROM ecom_siparis s
         WHERE ${trTarih} >= $1::date AND ${trTarih} < ($2::date + 1) AND NOT s.iptal
         GROUP BY 1,2 ORDER BY 2`, [from, to]);

      // Migros: NetSalesValue zaten KDV hariç, DateTransaction metin kolon.
      const migros = await pool.query(`
        SELECT 'migros' AS kanal,
               to_char(date_trunc('${kirilim}', "DateTransaction"::date), 'YYYY-MM-DD') AS donem,
               COALESCE(SUM(NULLIF("NetSalesValue",'')::numeric),0) AS net_kdvsiz,
               0::int AS siparis
          FROM gunluk_satis
         WHERE "DateTransaction" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
           AND "DateTransaction"::date BETWEEN $1::date AND $2::date
         GROUP BY 1,2 ORDER BY 2`, [from, to]);

      res.json({ from, to, kirilim: req.query.kirilim || 'gun',
                 satirlar: [...ecom.rows, ...migros.rows] });
    } catch (e) {
      console.error('ecom/kanallar:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // ---- Kargo raporları (yalnız ana panelde; Nestro'nun servisinde yok) ----
  router.get('/kargo-rapor', async (req, res) => {
    try {
      const [from, to] = araligi(req);
      const p = [from, to];
      const ara = `s.tarih >= $1::date AND s.tarih < ($2::date + 1)`;

      // Gönderinin akıbeti: teslim mi, yolda mı, iade mi.
      const ozet = await pool.query(`
        SELECT
          COUNT(*)::int                                                  AS siparis,
          COUNT(*) FILTER (WHERE s.teslim_tarihi IS NOT NULL)::int       AS teslim_edildi,
          COUNT(*) FILTER (WHERE s.iptal)::int                           AS iptal,
          COUNT(*) FILTER (WHERE s.durum = 'UnDelivered')::int           AS teslim_edilemedi,
          COUNT(*) FILTER (WHERE s.iade OR s.durum = 'Returned')::int    AS iade_isaretli,
          COUNT(*) FILTER (WHERE s.teslim_tarihi IS NULL AND NOT s.iptal
                             AND s.durum NOT IN ('Returned','UnDelivered'))::int AS yolda
          FROM ecom_siparis s WHERE ${ara}`, p);

      // İade işaretlenenlerden kaçı fiziken döndü? Dönmeyen = para geri
      // alınmamış, ürün de elde yok demek.
      const iadeAkibet = await pool.query(`
        SELECT
          COUNT(*)::int                                            AS isaretli,
          COUNT(i.id)::int                                         AS kaydi_var,
          COUNT(*) FILTER (WHERE i.durum = 'islendi')::int          AS geri_dondu_islendi,
          COUNT(*) FILTER (WHERE i.durum = 'geldi')::int            AS geldi_islenmedi,
          COUNT(*) FILTER (WHERE i.durum = 'bekliyor' OR i.id IS NULL)::int AS donmedi
          FROM ecom_siparis s
          LEFT JOIN iade_kayit i ON i.kanal = s.kanal AND i.siparis_no = s.siparis_no
         WHERE ${ara} AND (s.iade OR s.durum IN ('Returned','UnDelivered'))`, p);

      // Teslimat süresi × şehir. En az 3 gönderi olan şehirler — tek
      // gönderiden ortalama çıkarmak yanıltıcı.
      const sehirler = await pool.query(`
        SELECT COALESCE(s.sehir,'Bilinmiyor') AS sehir,
               COUNT(*)::int AS teslimat,
               ROUND(AVG(EXTRACT(EPOCH FROM (s.teslim_tarihi - s.kargoya_verildi))/86400)::numeric, 1) AS ort_gun,
               ROUND(MAX(EXTRACT(EPOCH FROM (s.teslim_tarihi - s.kargoya_verildi))/86400)::numeric, 1) AS en_uzun
          FROM ecom_siparis s
         WHERE ${ara} AND s.teslim_tarihi IS NOT NULL AND s.kargoya_verildi IS NOT NULL
         GROUP BY 1 HAVING COUNT(*) >= 3
         ORDER BY 3 DESC NULLS LAST LIMIT 25`, p);

      // Müşteri siparişten/teslimden kaç gün sonra iade ediyor?
      const iadeSuresi = await pool.query(`
        SELECT COUNT(*)::int AS adet,
               ROUND(AVG(EXTRACT(EPOCH FROM (s.iade_tarihi - s.tarih))/86400)::numeric, 1)          AS siparisten_ort,
               ROUND(AVG(EXTRACT(EPOCH FROM (s.iade_tarihi - s.teslim_tarihi))/86400)::numeric, 1)  AS teslimden_ort
          FROM ecom_siparis s
         WHERE ${ara} AND s.iade_tarihi IS NOT NULL`, p);

      // Teslim edilemeyip geri dönenler ne kadar sürede döndü?
      const donusSuresi = await pool.query(`
        SELECT COUNT(*)::int AS adet,
               ROUND(AVG(EXTRACT(EPOCH FROM (s.iade_tarihi - s.kargoya_verildi))/86400)::numeric, 1) AS ort_gun
          FROM ecom_siparis s
         WHERE ${ara} AND s.durum IN ('UnDelivered','Returned')
           AND s.iade_tarihi IS NOT NULL AND s.kargoya_verildi IS NOT NULL`, p);

      // İADE AÇILDI AMA GELMEDİ — takip edilmek istenen asıl kayıp kalemi.
      // Para iade edilmiş olabilir ve ürün de elde yok. Dönem filtresinden
      // bağımsız: açık bir kayıp, ne zaman açıldığından bağımsız olarak
      // kovalanması gerekiyor.
      const gelmeyen = await pool.query(`
        SELECT i.id, i.kanal, i.siparis_no, i.musteri_ad, i.sebep, i.sebep_kod,
               i.kargo_firma, i.kargo_takip, i.giden_takip,
               COALESCE(i.iade_tarihi, i.olusturuldu)::text AS iade_tarihi,
               ROUND(EXTRACT(EPOCH FROM (NOW() - COALESCE(i.iade_tarihi, i.olusturuldu)))/86400) AS bekleyen_gun,
               s.odenen,
               COALESCE(json_agg(json_build_object('urun', k.urun, 'koli', k.koli_adedi))
                        FILTER (WHERE k.id IS NOT NULL), '[]') AS kalemler
          FROM iade_kayit i
          LEFT JOIN iade_kalem k ON k.iade_id = i.id
          LEFT JOIN ecom_siparis s ON s.kanal = i.kanal AND s.siparis_no = i.siparis_no
         WHERE i.durum = 'bekliyor'
         GROUP BY i.id, s.odenen
         ORDER BY bekleyen_gun DESC NULLS LAST
         LIMIT 100`);

      // Takılan gönderiler: 4+ gündür hareket yok ve hâlâ teslim edilmedi.
      // Tarih aralığından bağımsız — şu an müdahale gerektirenler.
      const takilan = await pool.query(`
        SELECT s.kanal, s.siparis_no, s.musteri_ad, s.sehir, s.kargo_firma, s.kargo_takip,
               s.son_hareket_durum,
               s.son_hareket::text AS son_hareket,
               ROUND(EXTRACT(EPOCH FROM (NOW() - s.son_hareket))/86400) AS hareketsiz_gun
          FROM ecom_siparis s
         WHERE s.teslim_tarihi IS NULL AND NOT s.iptal
           AND s.son_hareket IS NOT NULL
           AND s.son_hareket < NOW() - INTERVAL '4 days'
           AND s.durum NOT IN ('Returned','Cancelled','UnSupplied')
         ORDER BY s.son_hareket ASC LIMIT 50`);

      // İADE taşıyıcısı: paketi kim geri getiriyor, hangi durumda, ne kadar
      // hasarlı. Hasar yalnızca işlenmişlerden sayılabilir ama iade adedi
      // tüm durumları kapsıyor — bekleyenleri dışarıda bırakmak taşıyıcının
      // yükünü olduğundan küçük gösterirdi.
      const tasiyici = await pool.query(`
        SELECT ${TASIYICI_ADI('i')} AS kargo_firma, i.kanal,
               COUNT(DISTINCT i.id)::int                                        AS iade,
               COUNT(DISTINCT i.id) FILTER (WHERE i.durum='bekliyor')::int      AS bekliyor,
               COUNT(DISTINCT i.id) FILTER (WHERE i.durum='geldi')::int         AS geldi,
               COUNT(DISTINCT i.id) FILTER (WHERE i.durum='islendi')::int       AS islendi,
               COALESCE(SUM(k.kutu_saglam),0)::int                              AS saglam,
               COALESCE(SUM(k.kutu_hasarli),0)::int                             AS hasarli
          FROM iade_kayit i LEFT JOIN iade_kalem k ON k.iade_id = i.id
         -- Sayfadaki dönem seçicisine uy. Filtre yokken bu tablo tüm
         -- zamanları gösteriyordu: kullanıcı "Son 30 gün" seçerken gönderi
         -- tablosu 30 güne, iade tablosu her şeye bakıyordu.
         -- Ölçüt pazaryerinin iade tarihi; biz günde bir taradığımız için
         -- kaydın bizde açıldığı an günler sonra olabiliyor, o yüzden
         -- olusturuldu yalnızca yedek.
         WHERE COALESCE(i.iade_tarihi, i.olusturuldu) >= $1::date
           AND COALESCE(i.iade_tarihi, i.olusturuldu) < ($2::date + 1)
         GROUP BY 1, 2 ORDER BY 3 DESC`, p);

      // GÖNDERİ taşıyıcısı × iade oranı: hangi taşıyıcıyla gönderdiğimizde
      // daha çok iade geliyor. Yalnızca kargoya çıkmış gönderiler payda.
      const gonderiTasiyici = await pool.query(`
        SELECT ${TASIYICI_ADI('s')} AS kargo_firma, s.kanal,
               COUNT(*)::int                                   AS gonderi,
               COUNT(i.id)::int                                AS iade,
               COUNT(*) FILTER (WHERE s.teslim_tarihi IS NOT NULL)::int AS teslim
          FROM ecom_siparis s
          LEFT JOIN iade_kayit i ON i.kanal = s.kanal AND i.siparis_no = s.siparis_no
         WHERE ${ara} AND ${KARGOYA_CIKTI()} AND NOT s.iptal
         GROUP BY 1, 2 HAVING COUNT(*) >= 5
         ORDER BY 3 DESC`, p);

      // İade sebebi: 'teslim_edilemedi' adres/kargo sorunu demek, düzeltilebilir.
      const sebepler = await pool.query(`
        SELECT sebep, COUNT(*)::int AS adet FROM iade_kayit GROUP BY 1 ORDER BY 2 DESC`);

      // Trendyol'un gerçek talep kodları — kendi iki kategorimden çok daha bilgili.
      const sebepKodlari = await pool.query(`
        SELECT COALESCE(sebep_kod,'(kod yok)') AS kod, COUNT(*)::int AS adet,
               COUNT(*) FILTER (WHERE durum = 'bekliyor')::int AS gelmedi
          FROM iade_kayit GROUP BY 1 ORDER BY 2 DESC`);

      res.json({
        from, to,
        ozet: ozet.rows[0],
        iadeAkibet: iadeAkibet.rows[0],
        sehirler: sehirler.rows,
        iadeSuresi: iadeSuresi.rows[0],
        donusSuresi: donusSuresi.rows[0],
        takilan: takilan.rows,
        gelmeyen: gelmeyen.rows,
        gelmeyenOzet: {
          adet: gelmeyen.rowCount,
          tutar: gelmeyen.rows.reduce((t, x) => t + sayi(x.odenen), 0),
          // 14 günü geçenler: kargo süreci bu kadar uzamaz, kovalanmalı.
          gecikmis: gelmeyen.rows.filter(x => sayi(x.bekleyen_gun) > 14).length,
        },
        tasiyici: tasiyici.rows.map(t => ({
          ...t,
          hasar_orani: (t.saglam + t.hasarli) ? +(100 * t.hasarli / (t.saglam + t.hasarli)).toFixed(1) : 0,
        })),
        gonderiTasiyici: gonderiTasiyici.rows.map(t => ({
          ...t,
          iade_orani: t.gonderi ? +(100 * t.iade / t.gonderi).toFixed(1) : 0,
        })),
        sebepler: sebepler.rows,
        sebepKodlari: sebepKodlari.rows,
      });
    } catch (e) {
      console.error('kargo-rapor:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // Genel panel ucu — hesap genelOzet()'te, panel ve e-posta aynı kaynağı kullanır.
  router.get('/genel-ozet', async (req, res) => {
    try {
      const [from, to] = araligi(req);
      res.json(await genelOzet(pool, from, to, req.query.kirilim));
    } catch (e) {
      console.error('genel-ozet:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // Veri durumu: her kanalda en son ne zamana kadar veri var
  router.get('/ecom/durum', async (req, res) => {
    try {
      const r = await pool.query(`
        SELECT kanal, COUNT(*)::int AS siparis,
               MIN(tarih) AS ilk, MAX(tarih) AS son, MAX(guncellendi) AS cekildi
          FROM ecom_siparis GROUP BY kanal`);
      res.json({
        kanallar: r.rows,
        yapilandirma: {
          trendyol: !!(process.env.TRENDYOL_API_KEY && process.env.TRENDYOL_API_SECRET && process.env.TRENDYOL_SELLER_ID),
          shopify: !!(process.env.SHOPIFY_STORE_DOMAIN
            && (process.env.SHOPIFY_ADMIN_TOKEN
              || (process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET))),
        },
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Manuel çekim
  router.post('/ecom/cek', async (req, res) => {
    const kanal = req.body?.kanal || req.query.kanal || 'hepsi';
    const gun = parseInt(req.body?.gun || req.query.gun, 10) || 30;
    try {
      const sonuc = await ecomCek(pool, kanal, gun);
      res.json({ ok: true, gun, ...sonuc });
    } catch (e) {
      console.error('ecom/cek:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // Ayarlar (kargo birim maliyeti, Shopify komisyon oranı)
  router.get('/ecom/ayarlar', async (req, res) => {
    try {
      const r = await pool.query('SELECT * FROM ecom_ayar ORDER BY anahtar');
      res.json(r.rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.put('/ecom/ayarlar', async (req, res) => {
    try {
      for (const [k, v] of Object.entries(req.body || {})) {
        await pool.query('UPDATE ecom_ayar SET deger=$2 WHERE anahtar=$1', [k, String(v)]);
      }
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  return router;
}


// İade / kargo operasyonları — AYRI router.
// Dışarıya açılan servis (SERVIS_MODU=iade) yalnızca bunu yüklüyor;
// böylece o süreçte finans/ciro uçlarının kodu hiç bulunmuyor.
async function iadeOlustur(pool, siparisId, sebep, olusturan) {
  const s = await pool.query('SELECT * FROM ecom_siparis WHERE id=$1', [siparisId]);
  if (!s.rows.length) throw new Error('Sipariş bulunamadı');
  const o = s.rows[0];

  const r = await pool.query(`
    INSERT INTO iade_kayit (siparis_id, kanal, siparis_no, kargo_firma, kargo_takip,
                            musteri_ad, siparis_tarihi, iade_tarihi, sebep, olusturan)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    ON CONFLICT (kanal, siparis_no) DO UPDATE SET
      kargo_takip    = COALESCE(EXCLUDED.kargo_takip, iade_kayit.kargo_takip),
      musteri_ad     = COALESCE(EXCLUDED.musteri_ad,  iade_kayit.musteri_ad),
      siparis_tarihi = COALESCE(EXCLUDED.siparis_tarihi, iade_kayit.siparis_tarihi),
      iade_tarihi    = COALESCE(EXCLUDED.iade_tarihi, iade_kayit.iade_tarihi)
    RETURNING id, (xmax = 0) AS yeni`,
    [o.id, o.kanal, o.siparis_no, o.kargo_firma, o.kargo_takip, o.musteri_ad,
     o.tarih, o.iade_tarihi, sebep || 'diger', olusturan || 'sistem']);

  const iadeId = r.rows[0].id;

  // Kalemler siparişten kopyalanıyor: Nestro kolide ne olması gerektiğini
  // görmeli. Zaten işlenmiş bir kaydın kalemlerine dokunmuyoruz.
  const mevcut = await pool.query('SELECT durum FROM iade_kayit WHERE id=$1', [iadeId]);
  if (mevcut.rows[0].durum !== 'islendi') {
    const k = await pool.query('SELECT sku, adet FROM ecom_kalem WHERE siparis_id=$1', [o.id]);
    for (const x of k.rows) {
      await pool.query(`
        INSERT INTO iade_kalem (iade_id, sku, urun, koli_adedi, kutu_toplam)
        VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (iade_id, sku) DO UPDATE SET
          koli_adedi = EXCLUDED.koli_adedi, kutu_toplam = EXCLUDED.kutu_toplam`,
        [iadeId, x.sku, urunAdi(x.sku), x.adet, x.adet * koliIci(x.sku)]);
    }
  }
  return { id: iadeId, yeni: r.rows[0].yeni };
}


// Pazaryerinin iade/teslim edilemedi dediği siparişler için kayıt aç.
// Ajan her sabah çağırıyor; panelde de düğmesi var.
// İade talebinden kayıt aç. ASIL kaynak bu: müşteri teslim aldıktan sonra
// iade açtığında paketin durumu 'Delivered' kalıyor, paket durumuna bakan
// tarama bu iadeleri hiç görmüyordu.
async function talepIadeOlustur(pool, t) {
  // Nestro'nun eline gelen etikette İADE kargosunun numarası var; giden
  // kargonunki değil. Arama bunun üzerinden çalışmalı.
  const sip = await pool.query(
    `SELECT id, kargo_takip, tarih, kargoya_verildi
       FROM ecom_siparis WHERE kanal=$1 AND siparis_no=$2`,
    ['trendyol', t.siparis_no]);
  const o = sip.rows[0];

  // OPERASYONSUZ İADE: müşteri kargo çıkmadan vazgeçmişse ortada fiziksel
  // bir paket yok. Nestro'nun eline hiç gelmeyecek, "gelmedi" raporunda da
  // kayıp gibi durmamalı. Yalnızca kargoya çıkmış sipariş takip edilir.
  if (!o || !o.kargoya_verildi) {
    return { id: null, yeni: false, atlandi: o ? 'kargoya_cikmamis' : 'siparis_yok' };
  }

  const r = await pool.query(`
    INSERT INTO iade_kayit
      (siparis_id, kanal, siparis_no, kargo_firma, kargo_takip, giden_takip,
       musteri_ad, siparis_tarihi, iade_tarihi, sebep, sebep_kod, talep_id, kaynak, olusturan)
    VALUES ($1,'trendyol',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'talep','sistem')
    ON CONFLICT (kanal, siparis_no) DO UPDATE SET
      kargo_firma = COALESCE(EXCLUDED.kargo_firma, iade_kayit.kargo_firma),
      -- kargo_takip YALNIZCA iade gönderisinin numarasıdır. COALESCE ile
      -- eski değeri korursak giden kargonun numarası iade numarasıymış gibi
      -- görünür ve depocu yanlış numarayla eşleştirir. Henüz oluşmadıysa boş
      -- kalsın; arama sipariş no, müşteri adı ve giden numara üzerinden çalışıyor.
      kargo_takip = EXCLUDED.kargo_takip,
      giden_takip = COALESCE(EXCLUDED.giden_takip, iade_kayit.giden_takip),
      musteri_ad  = COALESCE(EXCLUDED.musteri_ad,  iade_kayit.musteri_ad),
      siparis_tarihi = COALESCE(EXCLUDED.siparis_tarihi, iade_kayit.siparis_tarihi),
      iade_tarihi = COALESCE(EXCLUDED.iade_tarihi, iade_kayit.iade_tarihi),
      sebep_kod   = COALESCE(EXCLUDED.sebep_kod, iade_kayit.sebep_kod),
      talep_id    = COALESCE(EXCLUDED.talep_id, iade_kayit.talep_id),
      kaynak      = 'talep',
      -- Sebebi talep koduna göre düzeltiyoruz: paket durumundan türetilen
      -- eski etiketler yanlıştı ('Returned' çoğunlukla teslim edilemedi demek).
      sebep       = EXCLUDED.sebep
    RETURNING id, (xmax = 0) AS yeni`,
    [o?.id || null, t.siparis_no, t.kargo_firma, t.kargo_takip,
     o?.kargo_takip || null, t.musteri_ad, o?.tarih || null, t.talep_tarihi,
     t.sebep_kod === 'UNDELIVERED' ? 'teslim_edilemedi' : 'musteri_iadesi',
     t.sebep_kod, t.talep_id]);

  const iadeId = r.rows[0].id;
  const mevcut = await pool.query('SELECT durum FROM iade_kayit WHERE id=$1', [iadeId]);
  if (mevcut.rows[0].durum !== 'islendi') {
    // Kalemler talepten: müşteri siparişin tamamını değil bir kısmını iade
    // edebiliyor, sipariş kalemlerini kopyalamak yanlış adet verirdi.
    const k = await pool.query(
      'SELECT sku, urun_adi, adet FROM ecom_iade_talebi_kalem WHERE talep_id=$1', [t.talep_id]);
    if (k.rows.length) {
      await pool.query('DELETE FROM iade_kalem WHERE iade_id=$1', [iadeId]);
      for (const x of k.rows) {
        await pool.query(`
          INSERT INTO iade_kalem (iade_id, sku, urun, koli_adedi, kutu_toplam)
          VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (iade_id, sku) DO UPDATE SET
            koli_adedi = EXCLUDED.koli_adedi, kutu_toplam = EXCLUDED.kutu_toplam`,
          [iadeId, x.sku, urunAdi(x.sku), x.adet, x.adet * koliIci(x.sku)]);
      }
    }
  }
  return { id: iadeId, yeni: r.rows[0].yeni };
}

async function iadeTara(pool, gun = 60) {
    const aday = await pool.query(`
      SELECT s.id, s.durum, s.kanal, s.son_hareket_durum
        FROM ecom_siparis s
        LEFT JOIN iade_kayit i ON i.kanal = s.kanal AND i.siparis_no = s.siparis_no
       WHERE i.id IS NULL
         AND s.tarih > NOW() - ($1 || ' days')::interval
         AND (
           (s.kanal='trendyol' AND s.durum IN ('Returned','UnDelivered'))
           -- Shopify'da fiziksel dönüş iki yoldan belli oluyor:
           --   (a) para iadesi yapılmış (müşteri iadesi),
           --   (b) kargo olayı FAILURE — taşıyıcı teslim edemedi ve paket
           --       depoya dönüyor. Trendyol'daki 'UnDelivered'ın karşılığı;
           --       para iadesi şartı arandığı için bunlar hiç görülmüyordu.
           -- Kargoya çıkmamış siparişte fiziksel paket yok: operasyonsuz
           -- iade, listeye girmez.
           OR (s.kanal='shopify' AND ${KARGOYA_CIKTI()}
               AND (s.iade OR s.son_hareket_durum = 'FAILURE'))
         )`, [String(gun)]);

    // Mevcut kayıtların eksik tarihlerini de tamamla: açılıştaki geri
    // doldurma tek seferlik, o an kaynak henüz boşsa bir daha çalışmıyordu.
    await pool.query(`
      UPDATE iade_kayit i
         SET siparis_tarihi = COALESCE(i.siparis_tarihi, s.tarih),
             iade_tarihi    = COALESCE(i.iade_tarihi, s.iade_tarihi),
             musteri_ad     = COALESCE(i.musteri_ad, s.musteri_ad)
        FROM ecom_siparis s
       WHERE s.kanal = i.kanal AND s.siparis_no = i.siparis_no
         AND (i.siparis_tarihi IS NULL OR i.musteri_ad IS NULL
              OR (i.iade_tarihi IS NULL AND s.iade_tarihi IS NOT NULL))`);

    // 1) İADE TALEPLERİ — asıl kaynak. Müşteri teslim aldıktan sonra iade
    // açtığında paketin durumu 'Delivered' kalıyor; paket durumuna bakan
    // tarama bu iadeleri hiç görmüyordu.
    let talepAcilan = 0;
    const atlanan = {};
    const talepler = await pool.query(`
      SELECT * FROM ecom_iade_talebi
       WHERE talep_tarihi IS NULL OR talep_tarihi > NOW() - ($1 || ' days')::interval`,
      [String(gun)]);
    for (const t of talepler.rows) {
      if (!t.siparis_no) continue;
      try {
        const r = await talepIadeOlustur(pool, t);
        if (r.atlandi) atlanan[r.atlandi] = (atlanan[r.atlandi] || 0) + 1;
        else if (r.yeni) talepAcilan++;
      } catch (e) { console.error('talep iade:', t.talep_id, e.message); }
    }

    // Daha önce açılmış ama kargoya hiç çıkmamış kayıtları temizle.
    // İşlenmişlere dokunmuyoruz: fiziken geldiyse zaten kargoya çıkmıştır,
    // veri eksikse bile operatörün yaptığı işi silmek yanlış olur.
    const temizlik = await pool.query(`
      DELETE FROM iade_kayit i
       USING ecom_siparis s
       WHERE s.kanal = i.kanal AND s.siparis_no = i.siparis_no
         AND i.durum = 'bekliyor' AND NOT ${KARGOYA_CIKTI()}`);

    // 2) Paket durumundan: talebi olmayan, teslim edilemeyip geri dönenler
    let acilan = 0;
    for (const a of aday.rows) {
      const teslimEdilemedi = a.durum === 'UnDelivered' || a.son_hareket_durum === 'FAILURE';
      const sebep = teslimEdilemedi ? 'teslim_edilemedi' : 'musteri_iadesi';
      const r = await iadeOlustur(pool, a.id, sebep, 'sistem');
      if (r.yeni) acilan++;
    }
  return { incelenen: aday.rowCount, acilan: acilan + talepAcilan,
           talepten: talepAcilan, paketten: acilan, talep: talepler.rowCount,
           atlanan, temizlenen: temizlik.rowCount };
}

function iadeRoutes(pool) {
  const express = require('express');
  const router = express.Router();

  // ---- İade / kargo operasyonları ---------------------------------------
  //
  // Nestro elinde fiziksel paketle arama yapacak. Numara biçimleri tek tip
  // DEĞİL: Trendyol salt rakam (7330039804516278), Nestro harf önekli
  // (NES6850412266978) kullanıyor. Üstelik etiketten okurken önek atlanabilir
  // ya da araya boşluk/tire girebilir. Bu yüzden hem saklanan değeri hem
  // aranan değeri normalleştirip (harf-rakam dışını at, büyük harf) tam
  // eşleşme + sondan eşleşme deniyoruz; yoksa paket elde dururken
  // "bulunamadı" denir ve operasyon tıkanır.
  const NORM = (alan) => `upper(regexp_replace(coalesce(${alan},''), '[^A-Za-z0-9]', '', 'g'))`;

  router.get('/iade/ara', async (req, res) => {
    const ham = String(req.query.q || '');
    const q = ham.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    // Çok kısa aramada yüzlerce kayıt dönerdi; 4 hane alt sınır.
    if (q.length < 4) {
      return res.status(400).json({ error: 'En az 4 karakter girin', aranan: ham });
    }

    try {
      const r = await pool.query(`
        SELECT s.id, s.kanal, s.siparis_no, s.tarih::text AS tarih, s.durum,
               s.iptal, s.iade, s.sehir, s.kargo_firma, s.kargo_takip, s.kargo_link,
               s.musteri_ad,
               CASE
                 WHEN ${NORM('s.kargo_takip')} = $1 THEN 1
                 WHEN ${NORM('s.siparis_no')}  = $1 THEN 2
                 WHEN ${NORM('s.kargo_takip')} LIKE '%'||$1 THEN 3
                 WHEN $1 LIKE '%'||${NORM('s.kargo_takip')} THEN 4
                 WHEN s.musteri_ad ILIKE '%'||$2||'%' THEN 5
                 ELSE 6
               END AS oncelik
          FROM ecom_siparis s
         WHERE ${NORM('s.kargo_takip')} = $1
            OR ${NORM('s.siparis_no')}  = $1
            OR (length(${NORM('s.kargo_takip')}) >= 6 AND ${NORM('s.kargo_takip')} LIKE '%'||$1)
            OR (length($1) >= 6 AND length(${NORM('s.kargo_takip')}) >= 6
                AND $1 LIKE '%'||${NORM('s.kargo_takip')})
            -- Müşteri adıyla arama: numara okunamıyorsa (etiket yırtık,
            -- barkod silik) isimden bulmak tek çare oluyor.
            OR ($2 <> '' AND s.musteri_ad ILIKE '%'||$2||'%')
         ORDER BY oncelik, s.tarih DESC
         LIMIT 20`, [q, ham.trim()]);

      // ÖNCE iade kayıtlarında ara: Nestro'nun işi "elimdeki paketi
      // beklediğim iadeler arasında bul". Tüm siparişlerde arama ikincil —
      // yalnızca henüz kaydı açılmamış bir paket gelirse gerekiyor.
      const iadeler = await pool.query(`
        SELECT i.*, i.olusturuldu::text AS olusturuldu_t,
               COALESCE(json_agg(json_build_object(
                 'sku', k.sku, 'urun', k.urun, 'koli_adedi', k.koli_adedi,
                 'kutu_toplam', k.kutu_toplam, 'kutu_saglam', k.kutu_saglam,
                 'kutu_hasarli', k.kutu_hasarli, 'gelen_koli', k.gelen_koli
               )) FILTER (WHERE k.id IS NOT NULL), '[]') AS kalemler
          FROM iade_kayit i
          LEFT JOIN iade_kalem k ON k.iade_id = i.id
         WHERE ${NORM('i.kargo_takip')} = $1
            OR ${NORM('i.giden_takip')} = $1
            OR ${NORM('i.siparis_no')}  = $1
            OR (length(${NORM('i.kargo_takip')}) >= 6 AND ${NORM('i.kargo_takip')} LIKE '%'||$1)
            OR (length(${NORM('i.giden_takip')}) >= 6 AND ${NORM('i.giden_takip')} LIKE '%'||$1)
            OR ($2 <> '' AND i.musteri_ad ILIKE '%'||$2||'%')
         GROUP BY i.id
         ORDER BY i.durum = 'bekliyor' DESC, i.olusturuldu DESC
         LIMIT 20`, [q, ham.trim()]);

      if (!r.rows.length) {
        return res.json({ aranan: ham, normalize: q, iadeler: iadeler.rows, sonuc: [] });
      }

      // Kalemler: Nestro kolide ne olması gerektiğini görmeli.
      const idler = r.rows.map(x => x.id);
      const k = await pool.query(
        `SELECT siparis_id, sku, urun_adi, adet FROM ecom_kalem WHERE siparis_id = ANY($1)`,
        [idler]);

      const kalemHarita = new Map();
      for (const x of k.rows) {
        const liste = kalemHarita.get(x.siparis_id) || [];
        liste.push({ sku: x.sku, urun: urunAdi(x.sku), adet: x.adet, koli: x.adet, kutu: x.adet * koliIci(x.sku) });
        kalemHarita.set(x.siparis_id, liste);
      }

      const sonuc = r.rows.map(o => {
        const kalemler = kalemHarita.get(o.id) || [];
        return {
          ...o,
          kalemler,
          koli_adedi: kalemler.reduce((t, x) => t + x.koli, 0),
          kutu_adedi: kalemler.reduce((t, x) => t + x.kutu, 0),
          // Pazaryeri zaten iade/teslim edilemedi diyorsa işaretle.
          iade_adayi: !!(o.iade || o.iptal
            || ['Returned', 'UnDelivered', 'Cancelled', 'UnSupplied', 'REFUNDED', 'PARTIALLY_REFUNDED']
              .includes(String(o.durum))),
        };
      });

      // Zaten iade kaydı açılmış siparişleri sipariş listesinden çıkar:
      // aynı paket iki yerde görünürse hangisine basacağı belirsiz kalır.
      const kayitli = new Set(iadeler.rows.map(x => `${x.kanal}|${x.siparis_no}`));
      res.json({
        aranan: ham, normalize: q,
        iadeler: iadeler.rows,
        sonuc: sonuc.filter(x => !kayitli.has(`${x.kanal}|${x.siparis_no}`)),
      });
    } catch (e) {
      console.error('iade/ara:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // Siparişten iade kaydı aç (otomatik tarama da, Nestro'nun elle açması da buradan)
  router.post('/iade/olustur', async (req, res) => {
    try {
      const { siparis_id, sebep, olusturan } = req.body || {};
      if (!siparis_id) return res.status(400).json({ error: 'siparis_id gerekli' });
      res.json(await iadeOlustur(pool, siparis_id, sebep, olusturan));
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.post('/iade/otomatik-tara', async (req, res) => {
    try {
      res.json({ ok: true, ...(await iadeTara(pool, parseInt(req.body?.gun, 10) || 60)) });
    } catch (e) {
      console.error('iade/otomatik-tara:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // sayımlarını da sıfırlamayı gerektirir, o ayrı bir karar.
  router.post('/iade/:id/geldi', async (req, res) => {
    try {
      const r = await pool.query(`
        UPDATE iade_kayit SET durum='geldi', geldi_at=NOW(),
               kargo_firma=COALESCE($2, kargo_firma)
         WHERE id=$1 AND durum='bekliyor' RETURNING id, durum`,
        [req.params.id, req.body?.kargo_firma || null]);
      if (!r.rows.length) return res.status(409).json({ error: 'Kayıt bekliyor durumunda değil' });
      res.json(r.rows[0]);
    } catch (e) {
      console.error('iade/geldi:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/iade/:id/geri-al', async (req, res) => {
    try {
      const r = await pool.query(`
        UPDATE iade_kayit SET durum='bekliyor', geldi_at=NULL
         WHERE id=$1 AND durum='geldi' RETURNING id, durum`, [req.params.id]);
      if (!r.rows.length) {
        return res.status(409).json({ error: 'Yalnızca "geldi" durumundaki kayıt geri alınabilir' });
      }
      res.json(r.rows[0]);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Hasar girişi: her SKU için kaç kutu hasarlı. Sağlam = toplam − hasarlı.
  router.post('/iade/:id/isle', async (req, res) => {
    const id = req.params.id;
    try {
      const kayit = await pool.query('SELECT durum FROM iade_kayit WHERE id=$1', [id]);
      if (!kayit.rows.length) return res.status(404).json({ error: 'Kayıt yok' });

      const girilen = req.body?.kalemler || [];
      if (!Array.isArray(girilen) || !girilen.length) {
        return res.status(400).json({ error: 'kalemler gerekli' });
      }

      for (const g of girilen) {
        const mevcut = await pool.query(
          'SELECT koli_adedi, kutu_toplam FROM iade_kalem WHERE iade_id=$1 AND sku=$2', [id, g.sku]);
        if (!mevcut.rows.length) continue;
        const beklenenKoli = mevcut.rows[0].koli_adedi || 0;

        // Gelen koli belirtilmemişse hepsi geldi varsayılıyor (tek kolili
        // siparişlerde soru sorulmuyor).
        const gelenKoli = Math.min(
          Math.max(parseInt(g.gelen_koli, 10) || beklenenKoli, 0), beklenenKoli);
        const gelenKutu = gelenKoli * KOLI_ICI_ADET;

        // Hasarlı sayısı GELEN kutuyu aşamaz; aşarsa sağlam negatife düşer
        // ve havuz bozulur.
        const hasarli = Math.min(Math.max(parseInt(g.kutu_hasarli, 10) || 0, 0), gelenKutu);
        await pool.query(
          `UPDATE iade_kalem SET gelen_koli=$3, kutu_hasarli=$4, kutu_saglam=$5
            WHERE iade_id=$1 AND sku=$2`,
          [id, g.sku, gelenKoli, hasarli, gelenKutu - hasarli]);
      }

      const r = await pool.query(`
        UPDATE iade_kayit SET durum='islendi', islendi_at=NOW(),
               isleyen=COALESCE($2, isleyen), aciklama=COALESCE($3, aciklama)
         WHERE id=$1 RETURNING id, durum, islendi_at`,
        [id, req.body?.isleyen || null, req.body?.aciklama || null]);

      const kalemler = await pool.query(
        'SELECT sku, urun, kutu_toplam, kutu_saglam, kutu_hasarli FROM iade_kalem WHERE iade_id=$1', [id]);
      res.json({ ...r.rows[0], kalemler: kalemler.rows });
    } catch (e) {
      console.error('iade/isle:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // İşlenmiş kaydı geri al: hatalı hasar girişi düzeltilebilmeli.
  // Kutu sayımları sıfırlanıyor, yoksa havuzda hayalet kutular kalır.
  router.post('/iade/:id/islem-iptal', async (req, res) => {
    const id = req.params.id;
    try {
      const r = await pool.query(`
        UPDATE iade_kayit SET durum='bekliyor', geldi_at=NULL, islendi_at=NULL, isleyen=NULL
         WHERE id=$1 AND durum='islendi' RETURNING id, durum`, [id]);
      if (!r.rows.length) {
        return res.status(409).json({ error: 'Yalnızca işlenmiş kayıt iptal edilebilir' });
      }
      await pool.query(
        `UPDATE iade_kalem SET kutu_saglam=0, kutu_hasarli=0, gelen_koli=NULL WHERE iade_id=$1`, [id]);
      res.json(r.rows[0]);
    } catch (e) {
      console.error('iade/islem-iptal:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/iade/liste', async (req, res) => {
    try {
      const durum = req.query.durum;
      // "Tümü" sekmesi işlenmişleri göstermiyor: biten iş listeyi şişirip
      // bekleyen paketleri gözden kaçırtıyor.
      const haric = req.query.haric;
      const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
      // İşlendi sekmesinde sıralama ölçütü İŞLENME anı olmalı. Kayıt sırası
      // (olusturuldu) iadenin ne zaman bitirildiğini söylemiyor: haftalardır
      // bekleyen bir kayıt bugün işlenince listenin dibinde kalıyordu, yani
      // "en son ne yaptım" sorusunun cevabı görünmüyordu.
      // Değer sabit listeden seçiliyor, sorguya kullanıcı metni girmiyor.
      const sira = durum === 'islendi'
        ? 'COALESCE(i.islendi_at, i.olusturuldu) DESC'
        : 'i.olusturuldu DESC';
      const r = await pool.query(`
        SELECT i.*, i.olusturuldu::text AS olusturuldu_t,
               i.islendi_at::text AS islendi_at_t,
               i.geldi_at::text    AS geldi_at_t,
               COALESCE(json_agg(json_build_object(
                 'sku', k.sku, 'urun', k.urun, 'koli_adedi', k.koli_adedi,
                 'kutu_toplam', k.kutu_toplam, 'kutu_saglam', k.kutu_saglam,
                 'kutu_hasarli', k.kutu_hasarli, 'gelen_koli', k.gelen_koli
               )) FILTER (WHERE k.id IS NOT NULL), '[]') AS kalemler
          FROM iade_kayit i
          LEFT JOIN iade_kalem k ON k.iade_id = i.id
         WHERE ($1::text IS NULL OR i.durum = $1)
           AND ($3::text IS NULL OR i.durum <> $3)
         GROUP BY i.id
         ORDER BY ${sira}
         LIMIT $2`, [durum || null, limit, haric || null]);

      const sayim = await pool.query(
        'SELECT durum, COUNT(*)::int AS adet FROM iade_kayit GROUP BY durum');
      res.json({ sonuc: r.rows, sayim: sayim.rows });
    } catch (e) {
      console.error('iade/liste:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // Kutu havuzu — ayrı sayaç tablosu TUTMUYORUZ, kalemlerden türetiliyor.
  // Sayaç tutsaydık iade düzeltildiğinde havuz kayar ve sessizce yanlışlanırdı.
  router.get('/iade/havuz', async (req, res) => {
    try {
      const r = await pool.query(`
        SELECT k.sku, MAX(k.urun) AS urun,
               COALESCE(SUM(k.kutu_saglam),0)::int  AS saglam_kutu,
               COALESCE(SUM(k.kutu_hasarli),0)::int AS hasarli_kutu,
               -- Hasar oranı GELEN kutu üzerinden: hiç gelmemiş koliyi
               -- "hasarsız" saymak oranı yapay olarak düşürürdü.
               COALESCE(SUM(k.kutu_saglam + k.kutu_hasarli),0)::int AS toplam_kutu,
               COALESCE(SUM(k.koli_adedi * 4 - (k.kutu_saglam + k.kutu_hasarli)),0)::int AS eksik_kutu
          FROM iade_kalem k
          JOIN iade_kayit i ON i.id = k.iade_id
         WHERE i.durum = 'islendi'
         GROUP BY k.sku`);

      const havuz = r.rows.map(x => ({
        ...x,
        hazir_koli: Math.floor(x.saglam_kutu / 4),
        acik_kutu: x.saglam_kutu % 4,
        hasar_orani: x.toplam_kutu ? +(100 * x.hasarli_kutu / x.toplam_kutu).toFixed(1) : 0,
      }));
      res.json({ havuz, koli_ici: 4 });
    } catch (e) {
      console.error('iade/havuz:', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  return router;
}

module.exports = { ecommerceRoutes, iadeRoutes, iadeTara, initializeEcomTables, ecomCek, genelOzet };
