import { useEffect, useState } from 'react';
import Sidebar from './components/layout/Sidebar';
import Header from './components/layout/Header';
import Dashboard from './pages/Dashboard';
import SalesPerformance from './pages/SalesPerformance';
import StockAlerts from './pages/StockAlerts';
import TurnoverAnalysis from './pages/TurnoverAnalysis';
import Reports from './pages/Reports';
import DailyReport from './pages/DailyReport';
import DailyStock from './pages/DailyStock';
import StockComparison from './pages/StockComparison';
import StoreTypes from './pages/StoreTypes';
import Availability from './pages/Availability';
import StockAvailability from './pages/StockAvailability';
import Campaign from './pages/Campaign';
import Expenses from './pages/Expenses';
import ProfitLoss from './pages/ProfitLoss';
import FinanceSettings from './pages/FinanceSettings';
import Banka from './pages/Banka';
import Cari from './pages/Cari';
import EcomSales from './pages/EcomSales';
import EcomChannels from './pages/EcomChannels';
import GeneralDashboard from './pages/GeneralDashboard';
import KargoOperasyonlari from './pages/KargoOperasyonlari';
import KargoRaporlari from './pages/KargoRaporlari';
import Giris from './pages/Giris';
import { fetchMod, fetchOturum, cikis } from './api/auth';
import type { ServisModu } from './api/auth';
import type { Page } from './types';

export default function App() {
  // Açılış sayfası: tüm kanalları kapsayan genel panel.
  const [page, setPage] = useState<Page>('genel');
  const [stockFilter, setStockFilter] = useState<string | undefined>();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Aynı derleme iki serviste çalışıyor: tam panel ve Nestro'nun iade
  // servisi. Hangisinde olduğumuzu sunucu söylüyor.
  const [mod, setMod] = useState<ServisModu | null>(null);
  const [kullanici, setKullanici] = useState<string | null>(null);

  useEffect(() => {
    fetchMod().then(async m => {
      if (m === 'iade') {
        const o = await fetchOturum();
        setKullanici(o.girisli ? o.kullanici : null);
      }
      setMod(m);
    });
  }, []);

  const navigate = (p: Page, filter?: string) => {
    setPage(p);
    if (filter) setStockFilter(filter);
    setSidebarOpen(false); // sayfaya gidince kapat
  };

  if (mod === null) {
    return <div className="min-h-screen flex items-center justify-center text-gray-400 text-sm">Yükleniyor…</div>;
  }

  // ---- İade servisi: tek sayfa, menü yok, giriş zorunlu ----
  if (mod === 'iade') {
    if (!kullanici) return <Giris onBasarili={setKullanici} />;
    return (
      <div className="min-h-screen bg-sand">
        <header className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between sticky top-0 z-10">
          <div className="min-w-0">
            <div className="font-bold text-gray-900 text-sm">KittyCady · İadeler</div>
            <div className="text-xs text-gray-400 truncate">{kullanici}</div>
          </div>
          <button
            onClick={async () => { await cikis(); setKullanici(null); }}
            className="px-3 py-2 rounded-lg border border-gray-200 text-xs text-gray-600"
          >Çıkış</button>
        </header>
        <main><KargoOperasyonlari /></main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Sidebar
        current={page}
        onChange={p => { setPage(p); setSidebarOpen(false); }}
        isOpen={sidebarOpen}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <Header
          page={page}
          lastUpdate={new Date().toLocaleString('tr-TR')}
          onMenuClick={() => setSidebarOpen(o => !o)}
        />
        <main className="flex-1 overflow-auto bg-sand">
          {page === 'genel'         && <GeneralDashboard onNavigate={navigate} />}
          {page === 'dashboard'     && <Dashboard onNavigate={navigate} />}
          {page === 'daily-report'  && <DailyReport />}
          {page === 'sales'         && <SalesPerformance />}
          {page === 'stock-alerts'  && <StockAlerts initialFilter={stockFilter} />}
          {page === 'daily-stock'      && <DailyStock />}
          {page === 'stock-comparison' && <StockComparison />}
          {page === 'store-types'      && <StoreTypes />}
          {page === 'availability'     && <Availability />}
          {page === 'stock-availability' && <StockAvailability />}
          {page === 'campaign'         && <Campaign />}
          {page === 'turnover'      && <TurnoverAnalysis />}
          {page === 'reports'       && <Reports />}
          {/* key: kanal değişince bileşen sıfırdan kurulsun, filtreler taşınmasın */}
          {page === 'ecom-trendyol'    && <EcomSales key="trendyol" kanal="trendyol" baslik="Trendyol" renk="#f5a623" />}
          {page === 'ecom-shopify'     && <EcomSales key="shopify"  kanal="shopify"  baslik="KittyCady.com" renk="#1A3A5C" />}
          {page === 'ecom-kanallar'    && <EcomChannels />}
          {page === 'ecom-kargo'       && <KargoOperasyonlari />}
          {page === 'ecom-kargo-rapor' && <KargoRaporlari />}
          {page === 'expenses'         && <Expenses />}
          {page === 'banka'            && <Banka />}
          {page === 'cari'             && <Cari />}
          {page === 'pnl'              && <ProfitLoss />}
          {page === 'finance-settings' && <FinanceSettings />}
        </main>
      </div>
    </div>
  );
}
