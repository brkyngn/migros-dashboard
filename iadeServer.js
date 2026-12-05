// İade servisi — Nestro'nun (fulfillment) kullandığı, internete açık servis.
//
// AYRI GİRİŞ DOSYASI olmasının sebebi: server.js'teki uçlar modül seviyesinde
// kayıt oluyor, orada bir mod koşulu koysak bile finans/Migros kodu yine
// sürece yüklenirdi. Bu dosya server.js'i ve financeRoutes.js'i HİÇ
// require etmiyor; o kod bu süreçte hiç bulunmuyor.
//
// Aynı repo, aynı derleme, aynı veritabanı — yalnızca giriş noktası farklı.
// Kod kopyalanmadığı için iki taraf birbirinden ayrışamaz.

const express = require('express');
const path = require('path');
const { Pool } = require('pg');
const { iadeRoutes, initializeEcomTables } = require('./ecommerceRoutes');
const { authRoutes, girisGerekli } = require('./auth');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;
const clientDist = path.join(__dirname, 'client', 'dist');

app.use(express.json({ limit: '1mb' }));
// Railway/Cloudflare arkasında gerçek IP x-forwarded-for'dan gelsin
// (giriş deneme sayacı bunu kullanıyor).
app.set('trust proxy', true);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

app.get('/api/health', (req, res) =>
  res.json({ status: 'ok', servis: 'iade', timestamp: new Date().toISOString() }));

// İstemci hangi modda olduğunu buradan öğreniyor: tek derleme, iki servis.
app.get('/api/mod', (req, res) => res.json({ mod: 'iade' }));

// Giriş/çıkış/oturum — korumasız olmak zorunda
app.use('/api', authRoutes());

// İade uçları yalnızca girişli kullanıcıya
app.use('/api', girisGerekli, iadeRoutes(pool));

// Statik SPA + fallback
app.use(express.static(clientDist));
app.get(/.*/, (req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Bulunamadı' });
  res.sendFile(path.join(clientDist, 'index.html'));
});

async function basla() {
  if (!process.env.IADE_SIFRE) {
    // Şifresiz açılırsa giriş ucu zaten 500 döner; erken ve net uyaralım.
    console.warn('⚠️  IADE_SIFRE tanımlı değil — hiç kimse giriş yapamaz.');
  }
  try {
    await initializeEcomTables(pool);
  } catch (e) {
    // Ana servis tabloları zaten kuruyor; burada hata servisi düşürmesin.
    console.warn('⚠️  Tablo kurulumu atlandı:', e.message);
  }
  app.listen(PORT, () => {
    console.log(`\n📦 İade servisi: http://localhost:${PORT}`);
    console.log(`   Kullanıcı: ${process.env.IADE_KULLANICI || 'nestro'}`);
    console.log('   Yüklenen uçlar: /api/health, /api/mod, /api/giris, /api/cikis, /api/oturum, /api/iade/*\n');
  });
}

basla();
