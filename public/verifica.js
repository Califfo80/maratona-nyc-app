/* Verifica del piano: il piano regge o va rivisto?
   Incrocia il modello del motore (corse registrate, sedute, previsione) con il pacchetto «dati di salute»
   importato da file (Apple Watch, anello, test da sforzo, composizione corporea, piano alimentare).
   Funzioni pure, nessuna rete: gira nel browser e in Node. Nessun dato personale nel codice. */
(function (root) {
  'use strict';

  var E = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : root.Engine;
  var TIPO = 'nyc27-salute';
  var RANK = { bad: 3, warn: 2, ok: 1, info: 0, nd: -1 };

  function avg(a) { a = a.filter(function (x) { return x != null && !isNaN(x); }); return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null; }
  function pct(x) { return Math.round(x * 100); }
  function num1(x) { return (Math.round(x * 10) / 10).toString().replace('.', ','); }
  function signed(x) { return (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x); }
  function between(d, a, b) { return d >= a && d <= b; }
  function check(id, title, status, value, text, extra) { var c = { id: id, title: title, status: status, value: value, text: text }; for (var k in extra || {}) c[k] = extra[k]; return c; }

  /* Il pacchetto è valido? */
  function isBundle(d) { return !!d && d.tipo === TIPO && Array.isArray(d.corse); }

  /* Corse del Watch che nell'app mancano: stesso giorno, stessa seduta o corsa gemella vicina = già presente. */
  function missingRuns(state, bundle) {
    if (!isBundle(bundle)) return [];
    var dates = {}, keys = {};
    (state.runs || []).forEach(function (r) { dates[r.date] = 1; if (r.key) keys[r.key] = 1; });
    var startPrima = (state.runs || []).some(function (r) { return r.id === 'r0'; });
    return bundle.corse.filter(function (c) {
      if (dates[c.d] || (c.key && keys[c.key]) || !c.km || !c.sec) return false;
      // la stessa corsa registrata nell'app con un giorno sbagliato: km e tempo quasi uguali, entro 2 giorni
      var twin = (state.runs || []).some(function (r) {
        return Math.abs(E.diffDays(r.date, c.d)) <= 2 && r.km && r.sec && Math.abs(r.km / c.km - 1) <= 0.05 && Math.abs(r.sec / c.sec - 1) <= 0.05;
      });
      if (twin) return false;
      return !(c.d < E.START && startPrima); // la prima corsa prima del piano c'è già (r0)
    }).map(function (c) {
      return {
        id: 'w' + c.d.replace(/-/g, ''), date: c.d, key: c.key || null, km: c.km, sec: c.sec,
        rpe: c.sforzo && c.sforzoMano ? Math.max(1, Math.min(10, c.sforzo)) : 4,
        hr: c.fc || null, feel: 'ok', pain: false, painWhere: '',
        note: 'Da Apple Watch' + (c.fcMax ? ', FC max ' + c.fcMax : ''), max: false, testSec: null
      };
    });
  }

  /* ---------- i controlli ---------- */

  function costanza(M) {
    var past = M.weeks.filter(function (w) { return w.past; }).slice(-4);
    if (!past.length) return check('costanza', 'Costanza', 'nd', '–', 'Serve almeno una settimana completa del piano.');
    var sess = [], km = 0, kmBase = 0;
    past.forEach(function (w) {
      w.sessions.forEach(function (s) { if (s.type !== 'gara') sess.push(s); });
      km += w.actualKm; kmBase += w.baseKm;
    });
    var done = sess.filter(function (s) { return s.status === 'done'; }).length;
    var lunghi = sess.filter(function (s) { return s.type === 'lungo' || s.type === 'test'; });
    var altre = sess.filter(function (s) { return !(s.type === 'lungo' || s.type === 'test'); });
    var lDone = lunghi.filter(function (s) { return s.status === 'done'; }).length;
    var aDone = altre.filter(function (s) { return s.status === 'done'; }).length;
    var r = sess.length ? done / sess.length : 1, rk = kmBase ? km / kmBase : 1;
    var v = Math.min(r, rk);
    var st = v >= 0.8 ? 'ok' : v >= 0.6 ? 'warn' : 'bad';
    var weekWord = past.length === 1 ? 'nell\'ultima settimana' : 'nelle ultime ' + past.length + ' settimane';
    var txt = done + ' sedute su ' + sess.length + ' e ' + E.fmtKm(km) + ' km su ' + E.fmtKm(kmBase) + ' ' + weekWord + '. ' +
      'Lunghi: ' + lDone + ' su ' + lunghi.length + '. Uscite infrasettimanali: ' + aDone + ' su ' + altre.length + '.';
    return check('costanza', 'Costanza', st, pct(r) + '%', txt, { weekRuns: aDone, weekPlanned: altre.length, longRuns: lDone, longPlanned: lunghi.length, ratio: r });
  }

  function lungo(M, runs, today) {
    var from = E.addDays(today, -21);
    var best = runs.reduce(function (a, r) { return between(r.date, from, today) ? Math.max(a, r.km || 0) : a; }, 0);
    var to = E.addDays(today, 21);
    var next = M.sessions.filter(function (s) { return s.type === 'lungo' && s.date > today && s.date <= to; });
    var need = next.reduce(function (a, s) { return Math.max(a, s.baseKm); }, 0);
    if (!need) return check('lungo', 'Lungo', 'nd', '–', 'Nessun lungo nelle prossime tre settimane.');
    if (!best) return check('lungo', 'Lungo', 'bad', '0 km', 'Nessuna corsa nelle ultime tre settimane: il piano chiede un lungo di ' + E.fmtKm(need) + ' km.');
    var r = best / need, st = r >= 0.85 ? 'ok' : r >= 0.65 ? 'warn' : 'bad';
    var steps = Math.max(0, Math.ceil(Math.log(need / best) / Math.log(1.15)));
    return check('lungo', 'Lungo', st, E.fmtKm(best) + ' km',
      'Il più lungo delle ultime tre settimane. Il piano ne chiede ' + E.fmtKm(need) + ' entro tre settimane' +
      (st === 'ok' ? '.' : ': servono circa ' + steps + ' lunghi crescendo del 10–15% alla volta.'), { best: best, need: need });
  }

  function stima(M) {
    var f = M.forecast, g = f.goal;
    var st = f.plan <= g ? (f.cont <= g + 600 ? 'ok' : 'warn') : f.plan <= g + 600 ? 'warn' : 'bad';
    var txt = 'Seguendo il piano da qui: ' + E.fmtTime(f.plan, false) + '. Con la costanza di oggi (' + pct(Math.min(1, f.adherence)) + '%): ' + E.fmtTime(f.cont, false) + '. Obiettivo ' + E.fmtTime(g, false) + '.';
    return check('stima', 'Stima gara', st, E.fmtTime(f.cont, false), txt, { plan: f.plan, cont: f.cont, goal: g });
  }

  function facili(M, B, today) {
    var from = E.addDays(today, -28);
    if (B) {
      var rs = B.corse.filter(function (c) { return c.d >= E.START && c.d >= from && c.zone && c.sec; });
      if (rs.length) {
        var tot = 0, easy = 0;
        rs.forEach(function (c) { tot += c.sec; easy += c.sec * (c.zone[0] + c.zone[1]) / 100; });
        var r = easy / tot, eff = avg(rs.map(function (c) { return c.sforzo; }));
        var st = r >= 0.7 ? 'ok' : r >= 0.5 ? 'warn' : 'bad';
        var lim = M.zones ? M.zones.easy : null;
        return check('facili', 'Corse facili', st, pct(r) + '%',
          'Del tempo di corsa delle ultime quattro settimane sotto ' + (lim ? lim + ' bpm' : 'la zona 2') + '.' +
          (eff != null ? ' Sforzo medio del Watch ' + num1(eff) + ' su 10.' : '') +
          (st === 'ok' ? ' Il motore aerobico si allena come deve.' : ' Rallenta: nelle facili conta la FC, non il ritmo.'));
      }
    }
    var lim2 = M.zones && M.zones.easy;
    var withHr = M.sessions.filter(function (s) { return s.status === 'done' && s.date >= from && (s.type === 'facile' || s.type === 'lungo'); })
      .map(function (s) { return s.runId; });
    return check('facili', 'Corse facili', 'nd', '–', lim2 && withHr.length ? 'Importa i dati di salute per vedere il tempo in zona.' : 'Servono le soglie del test da sforzo e i dati del Watch.');
  }

  function efficienza(B) {
    if (!B) return null;
    var rs = B.corse.filter(function (c) { return c.d >= E.START && c.fc && c.km && c.sec; });
    if (rs.length < 5) return check('efficienza', 'Efficienza', 'nd', '–', 'Servono almeno cinque corse con la FC.');
    function mpb(c) { return c.km * 1000 / (c.sec / 60) / c.fc; }
    var a = avg(rs.slice(0, 3).map(mpb)), b = avg(rs.slice(-3).map(mpb));
    var d = Math.round((b / a - 1) * 100);
    var st = d >= 2 ? 'ok' : d >= -2 ? 'info' : 'warn';
    return check('efficienza', 'Efficienza', st, signed(d) + '%',
      'Metri per battito: ' + num1(b * 100) + ' cm nelle ultime tre corse contro ' + num1(a * 100) + ' nelle prime tre del piano. ' +
      (st === 'ok' ? 'A parità di cuore vai più lontano.' : st === 'info' ? 'Stabile: con questo volume è normale, sale quando i km crescono.' : 'In calo: guarda recupero e sonno.'));
  }

  function recupero(B) {
    if (!B || !B.giorni.length || !B.datiAl) return null;
    var end = B.datiAl, w7 = E.addDays(end, -6), b0 = E.addDays(end, -67), b1 = E.addDays(end, -7);
    function m(k, a, b) { return avg(B.giorni.filter(function (g) { return between(g.d, a, b); }).map(function (g) { return g[k]; })); }
    var h7 = m('hrv', w7, end), hb = m('hrv', b0, b1), r7 = m('fcr', w7, end), rb = m('fcr', b0, b1);
    if (h7 == null || hb == null || r7 == null || rb == null) return check('recupero', 'Recupero', 'nd', '–', 'Servono HRV e FC a riposo del Watch.');
    var dh = Math.round((h7 / hb - 1) * 100), dr = Math.round((r7 - rb) * 10) / 10;
    var flags = (dh <= -15 ? 1 : 0) + (dr >= 3 ? 1 : 0);
    var st = flags === 2 ? 'bad' : flags === 1 ? 'warn' : 'ok';
    return check('recupero', 'Recupero', st, 'HRV ' + signed(dh) + '%',
      'Ultimi 7 giorni contro i due mesi prima: HRV ' + Math.round(h7) + ' ms (base ' + Math.round(hb) + '), FC a riposo ' + num1(r7) + ' bpm (base ' + num1(rb) + ').' +
      (st === 'ok' ? '' : ' Se dura più di una settimana, scarico.'), { hrvDelta: dh, rhrDelta: dr });
  }

  function sonno(B) {
    if (!B || !B.notti.length || !B.datiAl) return null;
    var from = E.addDays(B.datiAl, -7);
    var hs = B.notti.filter(function (n) { return n.d >= from && n.h; }).map(function (n) { return n.h; });
    if (hs.length < 3) return check('sonno', 'Sonno', 'nd', '–', 'Poche notti registrate nell\'ultima settimana.');
    var h = avg(hs), st = h >= 7 ? 'ok' : h >= 6 ? 'warn' : 'bad';
    var low = hs.filter(function (x) { return x < 6.5; }).length;
    return check('sonno', 'Sonno', st, num1(h) + ' h', 'Media di ' + hs.length + ' notti (anello o Watch).' + (low ? ' ' + low + ' sotto le 6 ore e mezza.' : ''));
  }

  function palestra(B, today) {
    if (!B || !B.altri) return null;
    var end = B.datiAl && B.datiAl < today ? B.datiAl : today, from = E.addDays(end, -27);
    var f = B.altri.filter(function (a) { return a.tipo === 'forza' && between(a.d, from, end); });
    var r = f.length / 8, st = r >= 0.75 ? 'ok' : r >= 0.5 ? 'warn' : 'bad';
    return check('palestra', 'Palestra', st, f.length + ' su 8', 'Sedute di forza nelle ultime quattro settimane (due a settimana). Proteggono tendini e polpacci quando il volume sale.');
  }

  function forma(B) {
    if (!B) return null;
    var v = B.giorni.filter(function (g) { return g.vo2; });
    if (!v.length) return null;
    var last = v[v.length - 1], from = E.addDays(last.d, -35);
    var old = v.filter(function (g) { return g.d <= from; }).pop() || v[0];
    var d = Math.round((last.vo2 - old.vo2) * 10) / 10;
    var lab = B.test && B.test.vo2max;
    return check('forma', 'VO2max', d > 0 ? 'ok' : 'info', num1(last.vo2),
      'Stima del Watch, ' + (d > 0 ? 'in salita di ' + num1(d) : d < 0 ? 'in calo di ' + num1(-d) : 'stabile') + ' in cinque settimane.' +
      (lab ? ' Il test di laboratorio dice ' + num1(lab) + ': il riferimento resta il test, il Watch serve per la tendenza.' : ''));
  }

  function corpo(B) {
    if (!B) return null;
    var p = B.giorni.filter(function (g) { return g.peso; });
    var lastW = p.length ? p[p.length - 1] : null;
    var c = (B.corpo || []).filter(function (x) { return x.peso; }).slice(-1)[0];
    var n = (B.nutrizione || []).filter(function (x) { return x.kcal; }).slice(-1)[0];
    if (!lastW && !c) return null;
    var parts = [];
    if (c) parts.push('Ultima misura dalla nutrizionista: ' + num1(c.peso) + ' kg, grasso ' + num1(c.grasso) + '% (' + c.metodo.replace(/\s*\(.*\)/, '') + ', ' + dmy(c.d) + ').');
    if (n) parts.push('Piano alimentare dal ' + dmy(n.d) + ': ' + String(n.kcal).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' kcal in ' + n.pasti + ' pasti.');
    if (lastW && c && lastW.d > c.d) parts.push('Da allora ' + signed(Math.round((lastW.peso - c.peso) * 10) / 10).replace('.', ',') + ' kg sulla bilancia (ultima pesata in Salute il ' + dmy(lastW.d) + ').');
    return check('corpo', 'Peso', 'info', lastW ? num1(lastW.peso) + ' kg' : num1(c.peso) + ' kg', parts.join(' '));
  }

  function dinamica(B, today) {
    if (!B) return null;
    var rs = B.corse.filter(function (c) { return c.d >= E.START; }).slice(-4);
    var cad = avg(rs.map(function (c) { return c.cad; })), gct = avg(rs.map(function (c) { return c.gct; })), rec = avg(rs.map(function (c) { return c.rec1; }));
    if (cad == null && rec == null) return null;
    var parts = [];
    if (cad != null) parts.push('cadenza ' + Math.round(cad) + ' passi/min');
    if (gct != null) parts.push('contatto ' + Math.round(gct) + ' ms');
    if (rec != null) parts.push('FC che scende di ' + Math.round(rec) + ' battiti nel minuto dopo la corsa');
    return check('dinamica', 'Come corri', 'info', cad != null ? Math.round(cad) + ' ppm' : Math.round(rec) + ' bpm',
      'Media delle ultime corse: ' + parts.join(', ') + '. Da seguire nel tempo, non da correggere a forza.');
  }

  function dmy(iso) { var p = iso.split('-'); return +p[2] + '/' + +p[1]; }

  /* ---------- il verdetto ---------- */

  function review(M, state, bundle, today) {
    today = today || M.today;
    var B = isBundle(bundle) ? bundle : null;
    var runs = (state.runs || []).slice();
    if (B) missingRuns(state, B).forEach(function (r) { runs.push(r); });

    var core = [costanza(M), lungo(M, runs, today), stima(M)];
    var body = [facili(M, B, today), efficienza(B), recupero(B), sonno(B), palestra(B, today), forma(B), corpo(B), dinamica(B, today)]
      .filter(Boolean);
    var all = core.concat(body);
    var by = {}; all.forEach(function (c) { by[c.id] = c; });

    var badCore = core.filter(function (c) { return c.status === 'bad'; }).length;
    var bads = all.filter(function (c) { return c.status === 'bad'; }).length;
    var warns = all.filter(function (c) { return c.status === 'warn'; }).length;
    var verdict = badCore >= 2 ? 'rivedere' : (bads || warns >= 2) ? 'correggere' : 'ok';
    var title = { ok: 'Il piano regge', correggere: 'Regge, con qualche correzione', rivedere: 'Il piano va rivisto' }[verdict];

    var good = ['facili', 'recupero', 'sonno', 'efficienza', 'forma', 'palestra'].filter(function (k) { return by[k] && by[k].status === 'ok'; });
    var weak = core.filter(function (c) { return c.status === 'bad' || c.status === 'warn'; }).map(function (c) { return c.title.toLowerCase(); });
    var NAME = { facili: 'facili davvero facili', recupero: 'recupero', sonno: 'sonno', efficienza: 'efficienza', forma: 'VO2max in salita', palestra: 'palestra' };
    var summary = '';
    if (good.length >= 2 && weak.length) summary = 'Il corpo risponde (' + good.slice(0, 3).map(function (k) { return NAME[k]; }).join(', ') + '). ' +
      (verdict === 'rivedere' ? 'Quello che non regge è ' : 'Da correggere: ') + listIt(weak) + '.';
    else if (weak.length) summary = 'Da sistemare: ' + listIt(weak) + '.';
    else summary = 'Costanza, lungo e stima sono in linea con l\'obiettivo.';

    var actions = [];
    var c = by.costanza;
    var rWeek = c.weekPlanned ? c.weekRuns / c.weekPlanned : 1, rLong = c.longPlanned ? c.longRuns / c.longPlanned : 1;
    if (c.status !== 'ok' && rLong < rWeek) {
      actions.push('Mancano soprattutto i lunghi (' + c.longRuns + ' su ' + c.longPlanned + ' registrati sulla loro seduta): per la maratona sono la seduta che conta di più. Se il weekend è pieno, tieni il lungo e sacrifica una facile. Registra il lungo del sabato sulla seduta del lungo, non come corsa extra.');
    } else if (c.status !== 'ok' && rWeek < rLong) {
      actions.push('Saltano soprattutto le uscite infrasettimanali (' + c.weekRuns + ' su ' + c.weekPlanned + '). Mettile in agenda come la palestra, a orario fisso: due uscite fatte valgono più di tre previste.');
    } else if (c.status !== 'ok') {
      actions.push('Salta un po\' di tutto: prima di aumentare, rendi fisse le uscite che ci sono.');
    }
    if (by.lungo.status !== 'ok' && by.lungo.need) actions.push('Il sabato allunga di 1 km alla volta, senza salti: da ' + E.fmtKm(by.lungo.best) + ' verso ' + E.fmtKm(by.lungo.need) + ' km. Il motore ha già il tetto del +15%.');
    if (by.recupero && by.recupero.status !== 'ok' && by.recupero.status !== 'nd') actions.push('Recupero sotto la tua base: facili più corte e niente lavori finché HRV e FC a riposo non tornano in linea.');
    if (by.sonno && (by.sonno.status === 'warn' || by.sonno.status === 'bad')) actions.push('Il sonno è il primo allenamento: punta alle 7 ore prima dei lunghi.');
    if (by.facili && (by.facili.status === 'warn' || by.facili.status === 'bad')) actions.push('Nelle facili guarda la FC, non il ritmo: se sale oltre il limite, cammina un minuto.');
    if (by.palestra && by.palestra.status === 'bad') actions.push('Torna alle due sedute di forza: con più km servono a tendini e polpacci.');
    if (by.stima.status === 'bad' || (verdict === 'rivedere')) {
      var realistic = Math.ceil(M.forecast.cont / 300) * 300;
      actions.push('Se tra quattro settimane la costanza è ancora sotto il 60%, scegli: o un piano con meno uscite ma tutte fatte, o un obiettivo più realistico (oggi ' + E.fmtTime(realistic, false) + ').');
    }
    if (!actions.length) actions.push('Avanti così: il piano e il corpo vanno nella stessa direzione.');

    var test = M.sessions.filter(function (s) { return s.type === 'test' && s.date > today; })[0];
    var stale = B && B.datiAl ? E.diffDays(B.datiAl, today) : null;

    return {
      verdict: verdict, title: title, summary: summary, checks: all, core: core, body: body, actions: actions.slice(0, 4),
      nextTest: test ? { title: test.title, date: test.date, week: test.week } : null,
      bundle: B ? { datiAl: B.datiAl, creato: B.creato, stale: stale } : null,
      worst: all.reduce(function (a, x) { return RANK[x.status] > RANK[a] ? x.status : a; }, 'nd')
    };
  }

  function listIt(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a[a.length - 1]; }

  var api = { TIPO: TIPO, isBundle: isBundle, missingRuns: missingRuns, review: review };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Verifica = api;
})(typeof window !== 'undefined' ? window : globalThis);
