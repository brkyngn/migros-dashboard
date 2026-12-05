// Basit oturum doğrulama — iade servisi internete açık olacağı için şart.
//
// Harici bağımlılık yok: imzalı çerez (HMAC-SHA256) + yerleşik crypto.
// Oturum sunucuda tutulmuyor, çerezin kendisi imzalı; yeniden başlatmada
// kullanıcılar düşmesin diye imza anahtarı şifreden türetiliyor.

const crypto = require('crypto');

const CEREZ_ADI = 'kc_oturum';
const OMUR_SN = 12 * 60 * 60; // 12 saat — vardiya boyu yeter, çalınırsa da kısa ömürlü

function sir() {
  // OTURUM_SIR verilmemişse şifreden TÜRET: sabit kalsın ki her deploy'da
  // herkesin oturumu düşmesin. Rastgele üretseydik restart = toplu çıkış.
  const acik = process.env.OTURUM_SIR || process.env.IADE_SIFRE || '';
  if (!acik) return null;
  return crypto.createHash('sha256').update('kc-oturum|' + acik).digest();
}

function imzala(govde) {
  const k = sir();
  if (!k) return null;
  return crypto.createHmac('sha256', k).update(govde).digest('base64url');
}

function tokenUret(kullanici) {
  const govde = Buffer.from(JSON.stringify({
    k: kullanici, b: Math.floor(Date.now() / 1000) + OMUR_SN,
  })).toString('base64url');
  const imza = imzala(govde);
  return imza ? `${govde}.${imza}` : null;
}

function tokenDogrula(token) {
  if (!token || !token.includes('.')) return null;
  const [govde, imza] = token.split('.');
  const beklenen = imzala(govde);
  if (!beklenen) return null;
  // Sabit zamanlı karşılaştırma: imza tahmin etmeyi zorlaştırır.
  const a = Buffer.from(imza), b = Buffer.from(beklenen);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const v = JSON.parse(Buffer.from(govde, 'base64url').toString());
    if (!v.b || v.b < Math.floor(Date.now() / 1000)) return null;
    return v.k;
  } catch { return null; }
}

function cerezOku(req, ad) {
  const ham = req.headers.cookie;
  if (!ham) return null;
  for (const parca of ham.split(';')) {
    const [k, ...v] = parca.trim().split('=');
    if (k === ad) return decodeURIComponent(v.join('='));
  }
  return null;
}

// Aynı şifreyi deneyip duran birini yavaşlatmak için basit sayaç.
// Kalıcı bir çözüm değil ama kaba kuvveti pratikte işe yaramaz hale getirir.
const denemeler = new Map();
const PENCERE_MS = 15 * 60 * 1000;
const UST_SINIR = 10;

function denemeKontrol(ip) {
  const simdi = Date.now();
  const kayit = denemeler.get(ip);
  if (!kayit || simdi - kayit.bas > PENCERE_MS) {
    denemeler.set(ip, { bas: simdi, adet: 0 });
    return true;
  }
  return kayit.adet < UST_SINIR;
}

function denemeArtir(ip) {
  const kayit = denemeler.get(ip);
  if (kayit) kayit.adet++;
}

function sifreDogru(girilen) {
  const dogru = process.env.IADE_SIFRE || '';
  if (!dogru || !girilen) return false;
  // Uzunluk farkı timingSafeEqual'ı patlatır; önce hash'leyip sabit
  // uzunluğa getiriyoruz.
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(girilen), h(dogru));
}

// Giriş/çıkış/oturum uçları + koruma ara katmanı
function authRoutes() {
  const express = require('express');
  const router = express.Router();

  router.post('/giris', (req, res) => {
    const ip = req.headers['x-forwarded-for'] || req.ip || 'bilinmiyor';
    if (!denemeKontrol(String(ip))) {
      return res.status(429).json({ error: 'Çok fazla deneme. 15 dakika sonra tekrar deneyin.' });
    }
    const { kullanici, sifre } = req.body || {};
    const beklenen = process.env.IADE_KULLANICI || 'nestro';

    if (!process.env.IADE_SIFRE) {
      return res.status(500).json({ error: 'Sunucuda IADE_SIFRE tanımlı değil' });
    }
    if (String(kullanici || '').trim().toLowerCase() !== beklenen.toLowerCase()
        || !sifreDogru(sifre)) {
      denemeArtir(String(ip));
      // Hangisinin yanlış olduğunu söyleme: kullanıcı adı taramasını zorlaştırır.
      return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı' });
    }

    const token = tokenUret(beklenen);
    res.setHeader('Set-Cookie',
      `${CEREZ_ADI}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${OMUR_SN}`);
    res.json({ ok: true, kullanici: beklenen });
  });

  router.post('/cikis', (req, res) => {
    res.setHeader('Set-Cookie', `${CEREZ_ADI}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
    res.json({ ok: true });
  });

  router.get('/oturum', (req, res) => {
    const kullanici = tokenDogrula(cerezOku(req, CEREZ_ADI));
    res.json({ girisli: !!kullanici, kullanici: kullanici || null });
  });

  return router;
}

function girisGerekli(req, res, next) {
  const kullanici = tokenDogrula(cerezOku(req, CEREZ_ADI));
  if (!kullanici) return res.status(401).json({ error: 'Giriş gerekli' });
  req.kullanici = kullanici;
  next();
}

module.exports = { authRoutes, girisGerekli, tokenDogrula, cerezOku, CEREZ_ADI };
