export interface DailySale {
  id?: number;
  DateTransaction: string;
  StoreType: string;
  StoreNumber: string;
  StoreName: string;
  SupplierItemNumber: string;
  SupplierItemName: string;
  QuantitySold: string;
  NetSalesValue: string;
  BarcodeNumber?: string;
  // magazalar tablosundan zenginleştirme (LEFT JOIN — eşleşmezse null)
  il?: string | null;
  bolge?: string | null;
  magaza_tipi?: string | null;
}

export interface StockRecord {
  id?: number;
  STOK_MIKTARI: string;
  STOK_TUTARI: string;
  GUNLUK_SATIS_MIKTARI: string;
  GUNLUK_SATIS_TUTARI: string;
  GUNLUK_YUKLEME_MIKTARI: string;
  GUNLUK_YUKLEME_TUTARI: string;
  STOK_GUN: string;
  IL_ADI: string;
  TESLIM_NOKTASI_ID?: string;
  TESLIM_NOKTASI_ACIKLAMA: string;
  DEPO_TUR?: string;
  URUN_SATICI_ADI: string;
  SATICI_URUN_KODU: string;
  veri_tarihi?: string;
}

export type StockStatus = 'zero' | 'critical' | 'warning' | 'healthy';

export interface ProductSummary {
  sku: string;
  name: string;
  color: string;
  quantity: number;
  revenue: number;
  stores: number;
  avgPrice: number;
  shareQty: number;
  shareRevenue: number;
}

export interface FetchLog {
  id: number;
  raport_adi: string;
  durum: string;
  satir_sayisi: number;
  mesaj: string;
  cekme_tarihi: string;
}

export type Page = 'genel' | 'dashboard' | 'sales' | 'stock-alerts' | 'turnover' | 'reports' | 'daily-report' | 'daily-stock' | 'stock-comparison' | 'store-types' | 'availability' | 'stock-availability' | 'campaign' | 'expenses' | 'pnl' | 'finance-settings' | 'banka' | 'cari' | 'ecom-trendyol' | 'ecom-shopify' | 'ecom-kanallar' | 'ecom-kargo' | 'ecom-kargo-rapor';
