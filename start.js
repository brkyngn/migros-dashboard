// Başlatma yönlendiricisi.
//
// Aynı repo iki Railway servisinde çalışıyor. Hangisinin ne çalıştıracağını
// Railway panelinden ayrı ayrı "custom start command" girmek yerine
// SERVIS_MODU değişkeninden okuyoruz: deploy ayarı kodda, gözle görülür
// ve iki servis arasında tutarlı.
//
//   SERVIS_MODU yok / 'tam'  → server.js + agent.js   (ana panel)
//   SERVIS_MODU = 'iade'     → iadeServer.js          (Nestro servisi)

const { spawn } = require('child_process');

const mod = (process.env.SERVIS_MODU || 'tam').toLowerCase();
const hedef = mod === 'iade' ? 'start:iade' : 'start:tam';

console.log(`▶️  SERVIS_MODU=${mod} → npm run ${hedef}`);

const p = spawn('npm', ['run', hedef], { stdio: 'inherit', env: process.env });
p.on('exit', (kod, sinyal) => {
  if (sinyal) process.kill(process.pid, sinyal);
  else process.exit(kod ?? 0);
});
