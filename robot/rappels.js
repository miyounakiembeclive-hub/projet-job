// Robot des rappels de mission — Mes heures étudiant
// Lancé toutes les 10 minutes par GitHub Actions.
// Il lit les créneaux « pris » de chaque compte et envoie une notification :
//   • le matin du jour de la mission (heure choisie dans l'appli),
//   • X minutes avant le début (2 h par défaut).
const admin = require('firebase-admin');
const webpush = require('web-push');

const SA = JSON.parse(process.env.FIREBASE_SA || '{}');
if (!SA.project_id) { console.error('Secret FIREBASE_SA manquant'); process.exit(1); }
if (!process.env.VAPID_PRIVATE) { console.error('Secret VAPID_PRIVATE manquant'); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(SA) });
const db = admin.firestore();
webpush.setVapidDetails('mailto:rappels@mes-heures.app', process.env.VAPID_PUBLIC, process.env.VAPID_PRIVATE);

const TZ = 'Europe/Paris';
const pad = n => String(n).padStart(2, '0');
// décalage de Paris (en ms) à un instant donné
function tzOffset(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
}
// « 2026-11-30 » + « 13:30 » à Paris → instant UTC
function parisTime(date, hm) {
  const [y, m, d] = date.split('-').map(Number), [h, mi] = (hm || '00:00').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - tzOffset(guess);
  return guess - tzOffset(t);
}
function parisToday(ms) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  return p; // AAAA-MM-JJ
}
const fH = min => min >= 60 ? (Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + pad(min % 60) : '')) : min + ' min';

async function main() {
  const now = Date.now(), today = parisToday(now);
  const pushes = await db.collection('push').get();
  let sentCount = 0;
  for (const pdoc of pushes.docs) {
    const P = pdoc.data(), uid = pdoc.id;
    const subs = Array.isArray(P.subs) ? P.subs : [];
    if (!subs.length || P.actif === false) continue;
    const avant = Number(P.avant ?? 120), matin = P.matin !== false, heureMatin = P.heureMatin || '08:00';
    const udoc = await db.collection('users').doc(uid).get();
    if (!udoc.exists) continue;
    let st; try { st = JSON.parse(udoc.data().data || '{}'); } catch { continue; }
    const plans = (st.plans || []).filter(p => p && p.statut === 'pris' && p.date && p.date >= today);
    const missions = st.missions || [];
    const sent = { ...(P.sent || {}) }, msgs = [];
    for (const p of plans) {
      const mis = missions.find(m => m.id === p.contrat) || missions.find(m => (!m.debut || m.debut <= p.date) && (!m.fin || p.date <= m.fin) && m.hDeb) || {};
      const deb = p.deb || mis.hDeb || '';
      const fin = p.fin || mis.hFin || '';
      const lieu = mis.client || p.mission || 'ta mission';
      const start = deb ? parisTime(p.date, deb) : parisTime(p.date, '09:00');
      if (start <= now) continue;
      // rappel X min avant
      const kA = 'a:' + p.id + ':' + p.date + ':' + deb;
      if (deb && !sent[kA] && now >= start - avant * 60000) {
        msgs.push({ k: kA, title: 'Mission dans ' + fH(Math.max(1, Math.round((start - now) / 60000))), body: 'Début à ' + deb + (fin ? ' (jusqu\'à ' + fin + ')' : '') + ' · ' + lieu + '. Pense à partir à l\'heure !', tag: 'mission-' + p.id, urgent: true });
      }
      // rappel du matin
      const kM = 'm:' + p.id + ':' + p.date;
      if (matin && p.date === today && !sent[kM] && now >= parisTime(today, heureMatin) && now < start - avant * 60000) {
        msgs.push({ k: kM, title: 'Mission aujourd\'hui', body: (deb ? deb + (fin ? '–' + fin : '') + ' · ' : '') + lieu + (p.h ? ' · ' + p.h + ' h' : ''), tag: 'jour-' + p.id });
      }
    }
    if (!msgs.length) continue;
    const keep = [];
    for (const sub of subs) {
      let ok = true;
      for (const m of msgs) {
        try {
          await webpush.sendNotification(sub, JSON.stringify({ title: m.title, body: m.body, tag: m.tag, urgent: !!m.urgent, url: './#planning' }), { TTL: 3600, urgency: 'high' });
          sentCount++;
        } catch (e) {
          if (e.statusCode === 404 || e.statusCode === 410) { ok = false; break; }
          console.error('Envoi raté', e.statusCode || e.message);
        }
      }
      if (ok) keep.push(sub);
    }
    for (const m of msgs) sent[m.k] = now;
    for (const k of Object.keys(sent)) if (now - sent[k] > 4 * 864e5) delete sent[k];
    await pdoc.ref.set({ subs: keep, sent }, { merge: true });
  }
  console.log('Rappels envoyés :', sentCount);
}
main().catch(e => { console.error(e); process.exit(1); });
