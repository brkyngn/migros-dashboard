// Servis modu ve oturum. Tek derleme iki serviste çalıştığı için hangi
// modda olduğumuzu sunucudan soruyoruz.

export type ServisModu = 'tam' | 'iade';

export async function fetchMod(): Promise<ServisModu> {
  try {
    const r = await fetch('/api/mod');
    if (!r.ok) return 'tam';
    const v = await r.json();
    return v.mod === 'iade' ? 'iade' : 'tam';
  } catch {
    // Uç yoksa (eski sürüm) tam panel varsay: mevcut davranış bozulmasın.
    return 'tam';
  }
}

export async function fetchOturum(): Promise<{ girisli: boolean; kullanici: string | null }> {
  try {
    const r = await fetch('/api/oturum');
    if (!r.ok) return { girisli: false, kullanici: null };
    return await r.json();
  } catch {
    return { girisli: false, kullanici: null };
  }
}

export async function giris(kullanici: string, sifre: string) {
  const r = await fetch('/api/giris', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kullanici, sifre }),
  });
  const v = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(v.error || 'Giriş başarısız');
  return v as { ok: boolean; kullanici: string };
}

export async function cikis() {
  await fetch('/api/cikis', { method: 'POST' });
}
