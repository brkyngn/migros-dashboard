import { useState } from 'react';
import { giris } from '../api/auth';

interface Props { onBasarili: (kullanici: string) => void; }

export default function Giris({ onBasarili }: Props) {
  const [kullanici, setKullanici] = useState('');
  const [sifre, setSifre] = useState('');
  const [hata, setHata] = useState<string | null>(null);
  const [bekliyor, setBekliyor] = useState(false);

  const gonder = async (e: React.FormEvent) => {
    e.preventDefault();
    setBekliyor(true); setHata(null);
    try {
      const v = await giris(kullanici.trim(), sifre);
      onBasarili(v.kullanici);
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'Giriş başarısız');
    } finally { setBekliyor(false); }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={{ background: '#1A1A2E' }}>
      <form onSubmit={gonder}
            className="w-full max-w-sm bg-white rounded-2xl p-6 space-y-4 shadow-xl">
        <div>
          <div className="text-xl font-bold text-gray-900">KittyCady</div>
          <div className="text-sm text-gray-500 mt-0.5">İade ve Kargo Operasyonları</div>
        </div>

        <div className="space-y-1">
          <label htmlFor="kullanici" className="text-xs font-medium text-gray-600">Kullanıcı adı</label>
          <input id="kullanici" value={kullanici} onChange={e => setKullanici(e.target.value)}
                 autoComplete="username" autoCapitalize="none" autoCorrect="off"
                 className="w-full h-12 px-3 rounded-lg border border-gray-300 text-base" />
        </div>

        <div className="space-y-1">
          <label htmlFor="sifre" className="text-xs font-medium text-gray-600">Şifre</label>
          <input id="sifre" type="password" value={sifre} onChange={e => setSifre(e.target.value)}
                 autoComplete="current-password"
                 className="w-full h-12 px-3 rounded-lg border border-gray-300 text-base" />
        </div>

        {hata && (
          <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-sm text-red-700">
            {hata}
          </div>
        )}

        <button type="submit" disabled={bekliyor || !kullanici || !sifre}
                className="w-full h-12 rounded-lg bg-gray-900 text-white font-semibold disabled:opacity-40">
          {bekliyor ? 'Giriş yapılıyor…' : 'Giriş yap'}
        </button>
      </form>
    </div>
  );
}
