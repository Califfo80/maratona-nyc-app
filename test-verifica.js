// Test della verifica del piano (public/verifica.js) con dati inventati: nessun dato personale.
// Uso: python3 build.py && node --test test-verifica.js
const test = require('node:test'), assert = require('node:assert');
const E = require('./public/engine.js'), V = require('./public/verifica.js');

const SETTINGS = { goal: 16200, hrMax: 180, hrRest: 55, vo2max: 33, vt1: 135, vt2: 165 };
function run(id, date, key, km, min, hr) { return { id, date, key, km, sec: Math.round(min * 60), rpe: 4, hr, feel: 'ok', pain: false, painWhere: '', note: '', max: false, testSec: null }; }
// tutte le sedute del piano fino a oggi, corse a ritmo facile
function seguito(oggi) {
  return E.BASE.filter(s => s.date < oggi && s.type !== 'gara').map((s, i) => run('p' + i, s.date, s.key, s.baseKm, s.baseKm * 7.8, 140));
}
function bundle(over) {
  const giorni = [], notti = [];
  for (let i = 90; i >= 0; i--) { const d = E.addDays('2027-01-31', -i); giorni.push({ d, fcr: 52, hrv: 60, vo2: 35 + (90 - i) * 0.01, peso: null }); notti.push({ d, h: 7.4, resp: 14 }); }
  const corse = [];
  for (let i = 0; i < 12; i++) { const d = E.addDays('2026-11-17', i * 7); corse.push({ d, key: null, km: 6, sec: 2880, fc: 141, fcMax: 155, zone: [10, 75, 15, 0], deriva: 3, sforzo: 4, sforzoMano: true, rec1: 38, cad: 150, gct: 290, osc: 10, pot: 190 }); }
  const altri = []; for (let i = 0; i < 10; i++) altri.push({ d: E.addDays('2026-12-28', i * 3), tipo: 'forza', min: 55 });
  return Object.assign({ tipo: 'nyc27-salute', v: 1, creato: '2027-01-31', datiAl: '2027-01-31', test: { vo2max: 33, vt1: 135, vt2: 165, fcMax: 180, fcRiposo: 55 },
    corpo: [{ d: '2026-11-30', fonte: 'X', metodo: 'Bioimpedenza (stima)', peso: 80, grasso: 20, magra: 60 }], nutrizione: [{ d: '2026-12-02', kcal: 2200, pasti: 5 }], giorni, notti, corse, altri }, over || {});
}

test('piano seguito e corpo in ordine: il piano regge', () => {
  const oggi = '2027-02-01', state = { settings: SETTINGS, runs: seguito(oggi), skips: [] };
  const R = V.review(E.compute(state, oggi), state, bundle(), oggi);
  assert.equal(R.checks.find(c => c.id === 'costanza').status, 'ok');
  assert.equal(R.checks.find(c => c.id === 'recupero').status, 'ok');
  assert.notEqual(R.verdict, 'rivedere');
});

test('niente corse da un mese: il piano va rivisto', () => {
  const oggi = '2027-02-01', state = { settings: SETTINGS, runs: seguito('2026-12-28'), skips: [] };
  const R = V.review(E.compute(state, oggi), state, null, oggi);
  assert.equal(R.verdict, 'rivedere');
  assert.equal(R.checks.find(c => c.id === 'costanza').status, 'bad');
  assert.equal(R.checks.find(c => c.id === 'lungo').status, 'bad');
  assert.ok(R.actions.length >= 2);
  assert.equal(R.bundle, null);
});

test('recupero: HRV giù e FC a riposo su nell\'ultima settimana', () => {
  const b = bundle(); b.giorni.slice(-7).forEach(g => { g.hrv = 40; g.fcr = 58; });
  const oggi = '2027-02-01', state = { settings: SETTINGS, runs: seguito(oggi), skips: [] };
  const R = V.review(E.compute(state, oggi), state, b, oggi);
  assert.equal(R.checks.find(c => c.id === 'recupero').status, 'bad');
  assert.ok(R.actions.some(a => /Recupero/.test(a)));
});

test('import: aggiunge solo le corse mancanti, niente doppioni', () => {
  const b = bundle({ corse: [
    { d: '2026-11-20', key: '1-gio', km: 5, sec: 2400, fc: 140 },   // stessa seduta già nell'app
    { d: '2026-11-26', key: null, km: 6, sec: 2900, fc: 140 },      // gemella di una corsa dell'app del giorno prima
    { d: '2026-12-05', key: '3-dom', km: 8, sec: 3800, fc: 142, fcMax: 150, sforzo: 5, sforzoMano: true } // mancante
  ] });
  const state = { settings: SETTINGS, runs: [run('a', '2026-11-19', '1-gio', 5, 40, 140), run('b', '2026-11-25', null, 6.1, 48.5, 140)], skips: [] };
  const add = V.missingRuns(state, b);
  assert.equal(add.length, 1);
  assert.equal(add[0].date, '2026-12-05');
  assert.equal(add[0].key, '3-dom');
  assert.equal(add[0].rpe, 5);
  assert.equal(V.missingRuns(state, { runs: [] }).length, 0);
  assert.ok(!V.isBundle({ runs: [], skips: [] }));
});
