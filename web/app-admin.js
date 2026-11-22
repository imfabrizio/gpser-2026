// Codice della pagina admin.html: sta in un file a parte perché la Content-Security-Policy del sito non ammette script scritti dentro le pagine.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let token = localStorage.getItem('token'), me = JSON.parse(localStorage.getItem('me') || 'null');
let eventi = [], ev = null, tab = 'menu', cache = {};
// due famiglie di eventi con aree di gestione separate: gare (gara, olimpiadi, allenamento) e corsi (corso, mega code, esame)
let fam = 'gara';
const FAM_TIPI = { gara: ['gara', 'olimpiadi', 'allenamento', 'corso_giudici'], corsi: ['corso', 'megacode', 'esame'], comune: ['gara', 'olimpiadi', 'allenamento', 'corso_giudici'] };
const VERS_NOME = { gara: 'Gara', olimpiadi: 'Olimpiadi', megacode: 'Mega Code' };
const NOME_TIPO = { corso_giudici: 'corso giudici', megacode: 'mega code' };
const eventiFam = () => eventi.filter((e) => FAM_TIPI[fam].includes(e.tipo));
const impostaFam = (f) => { fam = f; document.body.classList.toggle('corsi', f === 'corsi'); const s = localStorage.getItem('ev_' + fam), l = eventiFam(); ev = l.find((e) => e.id === s) || l.find((e) => e.attivo) || l[0] || null; };
const LIV = ['mb', 'be', 'su', 'in', 'ne'];

async function api(path, opt = {}) {
  const r = await fetch('/api' + path, { method: opt.method || (opt.body ? 'POST' : 'GET'),
    headers: { ...(opt.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined });
  if (r.status === 403 && (await r.clone().json().catch(() => ({}))).errore === 'configura_mfa') { location.href = '/#sicurezza'; throw new Error('configura la MFA'); }
  if (r.status === 401 && !path.startsWith('/login') && !path.startsWith('/auth/')) { localStorage.removeItem('token'); localStorage.removeItem('me'); location.href = '/'; throw new Error('sessione scaduta'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.errore || r.statusText), { dettaglio: j.dettaglio });
  return j;
}
const flash = (testo, ok = true) => { const d = document.createElement('div'); d.className = 'msg ' + (ok ? 'ok' : 'err'); d.textContent = testo;
  document.body.append(d); setTimeout(() => d.remove(), ok ? 3000 : 8000); };

// Selettore del luogo: regione → provincia → comune (con ricerca). Le coordinate si ricavano dal comune scelto.
const htmlComune = (p) => `<div class="riga"><div><label>Regione</label><select id="${p}_reg"><option value="">—</option></select></div>
  <div><label>Provincia</label><select id="${p}_prov"><option value="">—</option></select></div>
  <div><label>Cerca il comune</label><input id="${p}_q" placeholder="scrivi il nome" autocomplete="off"></div>
  <div><label>Comune</label><select id="${p}_com"><option value="">— scegli regione, provincia o cerca —</option></select></div></div>`;
async function attivaComune(p, ini = {}) {
  const $r = $('#' + p + '_reg'), $p = $('#' + p + '_prov'), $q = $('#' + p + '_q'), $c = $('#' + p + '_com');
  const opt = (v, t, sel) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(t)}</option>`;
  const caricaComuni = async (selIstat) => {
    const qs = new URLSearchParams({ regione: $r.value, provincia: $p.value, q: $q.value.trim(), limite: 300 });
    if (!$r.value && !$p.value && $q.value.trim().length < 2 && !selIstat) { $c.innerHTML = '<option value="">— scegli regione, provincia o cerca —</option>'; return; }
    const l = await api('/comuni?' + qs);
    $c.innerHTML = '<option value="">— scegli il comune —</option>' + l.map((c) => opt(c.istat, `${c.nome} (${c.sigla})${$r.value ? '' : ' · ' + c.regione}`, c.istat === selIstat)).join('');
    if (l.length === 1 && !selIstat) { $c.value = l[0].istat; $c.dispatchEvent(new Event('change')); }
  };
  const caricaProvince = async (selNome) => {
    const l = await api('/comuni/province?regione=' + encodeURIComponent($r.value));
    $p.innerHTML = '<option value="">—</option>' + l.map((x) => opt(x.sigla, x.nome, selNome && x.nome === selNome)).join('');
  };
  $r.innerHTML = '<option value="">—</option>' + (await api('/comuni/regioni')).map((x) => opt(x, x, x === ini.regione)).join('');
  await caricaProvince(ini.provincia);
  if (ini.istat) await caricaComuni(ini.istat);
  $r.onchange = async () => { await caricaProvince(); $q.value = ''; await caricaComuni(); };
  $p.onchange = async () => { $q.value = ''; await caricaComuni(); };
  let t; $q.oninput = () => { clearTimeout(t); t = setTimeout(() => caricaComuni().catch(() => {}), 250); };
  if (ini.onChange) $c.addEventListener('change', () => ini.onChange($c.value));
}
const fai = async (fn, okMsg) => { try { await fn(); await render(); if (okMsg) flash(okMsg); } catch (e) { flash(e.message, false); } };
// nella Formazione le squadre si chiamano equipaggi
const SOSTITUZIONI = [[/\btutte le squadre\b/g, 'tutti gli equipaggi'], [/\bdelle squadre\b/g, 'degli equipaggi'], [/\bdalle squadre\b/g, 'dagli equipaggi'], [/\balle squadre\b/g, 'agli equipaggi'], [/\b(L|l)e squadre\b/g, (m, a) => (a === 'L' ? 'Gli' : 'gli') + ' equipaggi'], [/\bSquadre \(1 attive\)/g, 'Equipaggi (1 attivo)'], [/\b(Nuova|nuova) squadra\b/g, (m, a) => (a === 'Nuova' ? 'Nuovo' : 'nuovo') + ' equipaggio'], [/\b(Una|una) squadra\b/g, (m, a) => (a === 'Una' ? 'Un' : 'un') + ' equipaggio'], [/\b(Una|una) o più squadre\b/g, (m, a) => (a === 'Una' ? 'Uno' : 'uno') + ' o più equipaggi'],
  [/\bSquadre \((\d+) attive\)/g, 'Equipaggi ($1 attivi)'], [/\bsquadre\b/g, 'equipaggi'], [/\bSquadre\b/g, 'Equipaggi'], [/\bsquadra\b/g, 'equipaggio'], [/\bSquadra\b/g, 'Equipaggio'], [/\bdella squadra\b/g, 'dell\'equipaggio']];
const inEquipaggi = (t) => SOSTITUZIONI.reduce((x, [r, n]) => x.replace(r, n), t);
function equipaggi(radice) {
  if (fam !== 'corsi' || !radice) return;
  const w = document.createTreeWalker(radice, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { if (n.parentNode.closest('script,style')) continue; const v = inEquipaggi(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
  radice.querySelectorAll('[placeholder],[title]').forEach((el) => { for (const a of ['placeholder', 'title']) if (el.hasAttribute(a)) el.setAttribute(a, inEquipaggi(el.getAttribute(a))); });
}
new MutationObserver(() => equipaggi(document.getElementById('dlg'))).observe(document.getElementById('dlg'), { childList: true, subtree: true });
const dlg = (html) => { $('#dlg').innerHTML = html; equipaggi($('#dlg')); $('#dlg').showModal(); };
const chiudi = () => $('#dlg').close();
// niente gestori scritti dentro l'HTML (la Content-Security-Policy li blocca): i pulsanti dichiarano cosa fare con un attributo
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-chiudi]')) return chiudi();
  const v = e.target.closest('[data-vai]'); if (v) location.href = v.dataset.vai;
});
window.chiudi = chiudi;

$('#esci').onclick = () => { localStorage.removeItem('token'); localStorage.removeItem('me'); location.href = '/'; };

const TABS = [['menu', 'Portale'], ['valutazione', 'Valutazione'], ['hub', 'Menu'], ['corsi', 'Corsi'], ['evento', 'Dati della gara'], ['discenti', 'Discenti'], ['scene', 'Scene'], ['risorse', 'Risorse'], ['offline', 'Offline'], ['squadre', 'Squadre'], ['segreteria', 'Arrivi e badge'], ['persone', 'Persone'], ['comitati', 'Comitati'], ['importa', 'Importa'],
  ['libreria', 'Libreria'], ['punteggi', 'Punteggi'], ['classifiche', 'Classifiche'], ['monitor', 'Monitor'], ['stampa', 'Stampa'], ['statistiche', 'Statistiche corso'], ['storico', 'Esiti e storico'], ['backup', 'Backup'], ['news', 'Notizie'], ['documenti', 'Documentazione'], ['richieste', 'Richieste'], ['ruoli', 'Ruoli e permessi'], ['utenti', 'Utenti']];
const AREA_TAB = { corsi: ['esami', 'gara'], risorse: 'scene', offline: 'scene', segreteria: 'segreteria', valutazione: 'valutazione', evento: 'gara', discenti: ['esami', 'gara'], scene: 'scene', libreria: ['schede', 'formazione_esame'], punteggi: 'schede', squadre: 'squadre', persone: 'anagrafiche', comitati: 'anagrafiche', news: 'notizie', documenti: 'documentazione', classifiche: 'classifiche', monitor: 'classifiche', stampa: ['stampa', 'esami'], statistiche: ['esami', 'classifiche'], storico: ['esami', 'classifiche'], importa: 'importa' };
const DESC = { valutazione: 'Inizia a valutare: scegli scena, scheda e squadra', discenti: 'Chi frequenta il corso: con loro si compongono gli equipaggi dei Mega Code', corsi: 'Corsi, Mega Code ed esami', evento: 'Date, luogo, tipo ed eventuale soglia', scene: 'Una scena è un gruppo di schede', risorse: 'Giudici, simulatori e truccatori per scena', offline: 'Scene senza copertura: codici dei giudici, tablet e dispositivi', squadre: 'Squadre, comitato e componenti',
  segreteria: 'Registra gli arrivi e stampa i badge', persone: 'Anagrafica, qualifiche, accesso al sito e ruoli di ogni persona', comitati: 'Elenco dei comitati, unità territoriali e nomi da correggere', importa: 'Carica le scene dai vecchi file Excel', libreria: 'Crea e modifica le schede, anche dei comitati', punteggi: 'Valore di MB, BE, SU, IN, NE per ogni scala',
  classifiche: 'Generale, SEP, BLSD, Master, DIU', monitor: 'Avanzamento delle schede', stampa: 'Schede vuote o compilate, per scena o squadra', news: 'Avvisi per i partecipanti e notizie pubbliche', documenti: 'Regolamento, comunicazioni e manuali',
  richieste: 'Chi ha chiesto l\'accesso: approva e assegna il ruolo', ruoli: 'Crea ruoli e scegli a quali aree possono accedere', backup: 'Copia di sicurezza di database e sito, ogni 6 ore e quando vuoi', utenti: 'Accessi, ruoli e gara assegnata' };
// tre mondi separati: si sceglie all'ingresso e dentro si vede solo ciò che li riguarda (il motore è lo stesso)
const GRUPPI = [['gara', 'Gare e Olimpiadi', 'Gare, allenamenti, scene, schede, squadre e classifiche', 'evento', ['valutazione', 'evento', 'scene', 'risorse', 'offline', 'squadre', 'segreteria', 'libreria', 'punteggi', 'classifiche', 'monitor', 'stampa', 'importa', 'news', 'documenti']],
  ['corsi', 'Formazione', 'Corsi, Mega Code ed esami', 'corsi', ['valutazione', 'corsi', 'evento', 'discenti', 'scene', 'libreria', 'risorse', 'squadre', 'stampa', 'statistiche', 'storico', 'news']],
  ['comune', 'Gestione comune', 'Persone e accessi, comitati, ruoli e permessi', 'persone', ['persone', 'comitati', 'richieste', 'ruoli', 'backup']]];
const DESC_CORSI = { stampa: 'Stampa di tutti i Mega Code del corso, vuoti o compilati con le X', statistiche: 'Dove i discenti sbagliano di più: voci e skill', storico: 'Esiti di ogni equipaggio; pubblicali ai discenti quando hai chiuso', evento: 'Periodo, luogo e dati del corso', risorse: 'Valutatori e simulatori delle scene dei Mega Code' };
const SOLO_ADMIN = ['utenti', 'richieste', 'ruoli', 'backup'];
const admin = () => me.ruolo === 'admin';
const consentito = (k) => k === 'menu' || k === 'hub' || (SOLO_ADMIN.includes(k) ? admin() : admin() || [].concat(AREA_TAB[k]).some((a) => (me.aree || []).includes(a)));
const mondoCorrente = () => GRUPPI.find((g) => g[0] === fam);
const gruppoDi = (k) => { const c = GRUPPI.filter((g) => g[4].includes(k)); return c.find((g) => g[0] === fam) || c[0]; };
const mondiVisibili = () => GRUPPI.filter((g) => figliVisibili(g).length);
const impostaMondo = (f) => { if (f === 'comune') { impostaFam('gara'); fam = 'comune'; document.body.classList.remove('corsi'); } else impostaFam(f); };
const haArea = (a) => admin() || (me.aree || []).includes(a);
// ogni mondo mostra solo le sezioni consentite: la Formazione richiede l'area Esami, i dati dell'evento l'area del proprio mondo
const figliVisibili = (g) => g[4].filter((k) => k === 'evento' ? haArea(g[0] === 'corsi' ? 'esami' : 'gara') : g[0] === 'corsi' ? haArea('esami') && consentito(k) : consentito(k));
const nomeTab = (k) => k === 'evento' ? (fam === 'corsi' ? 'Dati del corso' : 'Gare e allenamenti') : (fam === 'corsi' && k === 'risorse') ? 'Valutatori' : (TABS.find(([x]) => x === k)?.[1] || '');
let ELENCO_RUOLI = [];
window.addEventListener('hashchange', () => { const h = location.hash.slice(1).replace(/^hub:(\w+)$/, (_, m) => { if (GRUPPI.some((g) => g[0] === m)) impostaMondo(m); return 'hub'; }).replace(/^(\w+)\.(\w+)$/, (_, m, t) => { if (GRUPPI.some((g) => g[0] === m)) impostaMondo(m); return t; }) || 'menu'; if (TABS.some(([k]) => k === h) && consentito(h) && (h !== tab || h === 'hub')) { vai(h, true); } });
const vai = (t, daHash) => { if (t === 'monitor') { location.href = '/#monitor'; return; }
  if (t === 'valutazione') { try { localStorage.setItem('mondo', fam === 'corsi' ? 'formazione' : 'gara'); } catch { /* ignora */ } location.href = '/#valutazione'; return; }
  if (t !== 'menu' && t !== 'hub') { const m = GRUPPI.find((g) => g[0] === fam && g[4].includes(t)) || GRUPPI.find((g) => g[4].includes(t)); if (m && m[0] !== fam) impostaMondo(m[0]); }
  tab = t; if (!daHash) history.replaceState(null, '', t === 'menu' ? location.pathname : t === 'hub' ? '#hub:' + fam : (fam === 'corsi' ? '#corsi.' : '#') + t); disegnaTabs(); render(); };
function disegnaTabs() {
  if (!TABS.some(([k]) => k === tab)) tab = 'menu';
  const g = tab === 'menu' ? null : mondoCorrente(), hubForm = tab === 'hub' && fam === 'corsi', vis = g ? figliVisibili(g) : [];
  const inizio = tab === 'menu';
  // menu a sinistra solo dentro una sezione (è il menu di quell'area); nel portale e nei riquadri a sinistra ci sono strumenti. Nella classifica servono le linguette in alto e tutta la larghezza.
  const laterale = true;                                                // le due colonne ci sono in tutte le pagine, classifiche comprese
  $('#tabs').hidden = false;
  $('#tabs').classList.toggle('strumenti', inizio);
  document.body.classList.toggle('laterale', laterale);
  if (inizio) { $('#tabs').onclick = null; aggiornaSx(); return; }
  $('#tabs').innerHTML = bandaSez() + vis.map((k) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${nomeTab(k)}</button>`).join('') + '<div class="w" id="cal_sx"></div>';
  if (window.Widget) Widget.calendario($('#cal_sx'));
  equipaggi($('#tabs'));
  $('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (b && b.dataset.t) { vai(b.dataset.t); } };
}
const bandaSez = () => (window.Barra ? Barra.banda(fam === 'corsi' ? 'formazione' : fam) : '');
// colonna di sinistra del portale e dei riquadri: strumenti, non navigazione
async function aggiornaSx() {
  const t = $('#tabs'); if (!t.classList.contains('strumenti')) return;
  const att = (eventi.length ? eventi : await api('/eventi').catch(() => [])).find((e) => e.attivo);
  if (!t.classList.contains('strumenti')) return;
  t.innerHTML = `${tab === 'menu' ? '' : bandaSez()}${true ? '' : `<div class="w"><h4>Gara attiva</h4>${att ? `<b class="n">${esc(att.nome)}</b><small>${esc([dataIt(att.data), att.luogo].filter(Boolean).join(' · ') || 'data e luogo da indicare')}</small>` : '<small>Nessuna gara attiva</small>'}</div>`}
    <div class="w" id="sx_ri" hidden><h4>Da approvare</h4><b class="n"></b><a href="#" data-v="richieste">Apri le richieste</a></div><div class="w" id="cal_sx"></div>`;
  if (window.Widget) Widget.calendario($('#cal_sx'));
  t.querySelectorAll('[data-v]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); vai(a.dataset.v); }; });
  if (me.ruolo === 'admin') api('/richieste/conteggio').then((c) => { if (c.n && $('#sx_ri')) { $('#sx_ri').hidden = false; $('#sx_ri b').textContent = c.n + (c.n === 1 ? ' richiesta di accesso' : ' richieste di accesso'); } }).catch(() => {});
}

// tipi di corso (TSSA, manovre salvavita, …): decidono chi può aprire un corso, chi vi si invita e chi valuta
const nomeTipoCorso = (c) => (cache.tipiCorso || []).find((t) => t.codice === c)?.nome || '';
const optTipiCorso = (sel) => (cache.tipiCorso || []).map((t) => `<option value="${esc(t.codice)}" ${t.codice === sel ? 'selected' : ''}>${esc(t.nome)}</option>`).join('');
async function caricaEventi() {
  eventi = await api('/eventi');
  cache.tipiCorso = await api('/tipi-corso').catch(() => cache.tipiCorso || []);
  impostaFam(fam);
}
const etichettaEv = (e) => `${esc(e.codice)} – ${esc(e.nome)}${e.attivo ? ' (attivo)' : ''}${e.invitato ? ' · invitato' : ''}`;
// nei corsi i Mega Code stanno dentro il loro corso, non in un elenco a parte
const raggruppaCorsi = (l, opt) => { const corsi = l.filter((e) => e.tipo === 'corso'), id = new Set(corsi.map((c) => c.id)), resto = l.filter((e) => e.tipo !== 'corso' && !id.has(e.corso_id));
  return corsi.map((c) => `<optgroup label="${esc(c.nome)}">${opt(c)}${l.filter((e) => e.corso_id === c.id).map((e) => opt(e).replace('>', '>↳ ')).join('')}</optgroup>`).join('') + (resto.length ? `<optgroup label="Altri">${resto.map(opt).join('')}</optgroup>` : ''); };
const selettoreEvento = () => { const l = eventiFam(), opt = (e) => `<option value="${e.id}" ${ev && e.id === ev.id ? 'selected' : ''}>${etichettaEv(e)}</option>`;
  const all = l.filter((e) => e.tipo === 'allenamento'), altri = l.filter((e) => e.tipo !== 'allenamento');
  return `<div class="card"><label>${fam === 'corsi' ? 'Corso / evento' : 'Gara o allenamento'}</label><div class="riga">
  <select id="selev">${fam === 'corsi' ? raggruppaCorsi(l, opt) : fam === 'gara' && all.length && altri.length ? `<optgroup label="Gare e Olimpiadi">${altri.map(opt).join('')}</optgroup><optgroup label="Allenamenti">${all.map(opt).join('')}</optgroup>` : l.map(opt).join('')}</select></div></div>`; };
const legaSelettore = () => { const s = $('#selev'); if (s) s.onchange = () => { ev = eventi.find((e) => e.id === s.value); localStorage.setItem('ev_' + fam, ev.id); render(); }; };

// ───────── EVENTO ─────────
async function caricaRotazione() {
  const box = $('#rotaz'); if (!box) return;
  try {
    const d = await api(`/eventi/${ev.id}/rotazione`);
    const opz = (sel) => '<option value="">— non indicata —</option>' + d.scene.map((s) => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.codice)}${s.sosta ? ' (sosta)' : ''} · ${esc(s.titolo || '')}</option>`).join('');
    box.innerHTML = `<h3>Svolgimento della gara</h3>
      <div class="riga"><div><label>Modalità</label><select id="r_mod"><option value="cartacea" ${d.modalita === 'cartacea' ? 'selected' : ''}>Cartacea: le schede si inseriscono dopo</option><option value="online" ${d.modalita === 'online' ? 'selected' : ''}>Online: il giudice master apre e chiude ogni scena</option></select></div></div>
      <p class="nota">Scegli la modalità prima di iniziare e non cambiarla a gara avviata. Quanti giudici servono in una scena lo decidi nelle schede della scena: togli le schede che non servono.</p>
      <p class="nota"><b>Scena di partenza di ogni squadra.</b> Le squadre poi ruotano in ordine di scena; le soste contano come posizioni. Due squadre non possono partire dalla stessa scena.</p>
      ${d.squadre.length ? `<table><tr><th>Squadra</th><th>Parte dalla scena</th></tr>${d.squadre.map((q) => `<tr><td><b>${esc(q.numero)}</b> ${esc(q.nome || '')}</td><td><select class="r_p" data-q="${q.id}">${opz(q.partenza_scena_id)}</select></td></tr>`).join('')}</table>` : '<p>Non ci sono ancora squadre.</p>'}
      <p><button class="b" id="r_salva">Salva</button> <button class="s" id="r_auto">Assegna in ordine</button></p>`;
    $('#r_mod').onchange = async () => { try { await api(`/eventi/${ev.id}/rotazione`, { method: 'PUT', body: { modalita: $('#r_mod').value } }); flash('Modalità salvata'); } catch (e) { flash(e.message, false); caricaRotazione(); } };
    $('#r_salva').onclick = async () => { const partenze = {}; document.querySelectorAll('.r_p').forEach((x) => { partenze[x.dataset.q] = x.value || null; }); try { await api(`/eventi/${ev.id}/rotazione`, { method: 'PUT', body: { partenze } }); flash('Partenze salvate'); } catch (e) { flash(e.message, false); } };
    $('#r_auto').onclick = async () => { try { await api(`/eventi/${ev.id}/rotazione`, { method: 'PUT', body: { auto: true } }); flash('Squadre assegnate in ordine'); caricaRotazione(); } catch (e) { flash(e.message, false); } };
  } catch (e) { box.innerHTML = `<h3>Svolgimento della gara</h3><p>${esc(e.message)}</p>`; }
}
// direzione gara: le persone (3-4) che in questa gara riaprono le schede chiuse e compilano al posto dei giudici
async function cardDirezione(ev) {   // «Staff della gara»: direzione gara e logistica, assegnate gara per gara
  const D = await api(`/eventi/${ev.id}/staff`).catch(() => null); if (!D) return;
  const sel = { direzione: new Set(D.direzione.map((x) => x.utente_id)), logistica: new Set(D.logistica.map((x) => x.utente_id)) };
  const blocco = (k, titolo, nota) => `<div class="stf"><h4>${titolo}</h4><p class="nota">${nota}</p>
    ${D.gruppi?.some((g) => g.membri.length) ? `<select class="stf_g" data-k="${k}"><option value="">Aggiungi un gruppo intero…</option>${D.gruppi.filter((g) => g.membri.length).map((g) => `<option value="${esc(g.codice)}">${esc(g.nome)} (${g.membri.length})</option>`).join('')}</select>` : ''}
    <input class="stf_q" data-k="${k}" placeholder="Cerca per nome o email" autocomplete="off">
    <div class="stf_l" data-k="${k}" style="max-height:220px;overflow:auto;margin:8px 0">${D.persone.map((g) => `<label class="ck-t" data-q="${esc((g.nome + ' ' + g.email).toLowerCase())}" style="display:flex;gap:8px;align-items:center"><input type="checkbox" value="${g.id}" ${sel[k].has(g.id) ? 'checked' : ''}> ${esc(g.nome)} <small>${esc(g.email)}</small></label>`).join('')}</div>
    <small class="stf_n" data-k="${k}"></small></div>`;
  $('#app').insertAdjacentHTML('beforeend', `<div class="card" id="dz"><h3>Staff della gara</h3>
    <div class="griglia" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px">
    ${blocco('direzione', 'Direzione gara', 'Solo in questa gara possono riaprire le schede chiuse e compilarle al posto dei giudici. Il giudice master consulta le schede degli altri e può solo riaprirle al giudice; il giudice da solo non può riaprire la sua.')}
    ${blocco('logistica', 'Logistica', 'Vedono i materiali necessari di ogni scena di questa gara, mai le schede di valutazione.')}</div>
    <p><button class="b" id="dz_ok">Salva lo staff</button></p></div>`);
  const conta = () => ['direzione', 'logistica'].forEach((k) => { document.querySelector(`.stf_n[data-k=${k}]`).textContent = document.querySelectorAll(`.stf_l[data-k=${k}] input:checked`).length + ' persone'; });
  conta(); document.querySelectorAll('.stf_l').forEach((l) => { l.onchange = conta; });
  document.querySelectorAll('.stf_g').forEach((s) => { s.onchange = () => { const g = D.gruppi.find((x) => x.codice === s.value); if (g) { const m = new Set(g.membri); document.querySelectorAll(`.stf_l[data-k=${s.dataset.k}] input`).forEach((c) => { if (m.has(c.value)) c.checked = true; }); conta(); } s.value = ''; }; });
  document.querySelectorAll('.stf_q').forEach((i) => { i.oninput = () => { const q = i.value.trim().toLowerCase(); document.querySelectorAll(`.stf_l[data-k=${i.dataset.k}] .ck-t`).forEach((l) => { l.style.display = !q || l.dataset.q.includes(q) ? 'flex' : 'none'; }); }; });
  const prendi = (k) => [...document.querySelectorAll(`.stf_l[data-k=${k}] input:checked`)].map((i) => i.value);
  $('#dz_ok').onclick = () => fai(() => api(`/eventi/${ev.id}/staff`, { method: 'PUT', body: { direzione: prendi('direzione'), logistica: prendi('logistica') } }), 'Staff della gara salvato');
}
async function tEvento() {
  const regioni = me.ruolo === 'admin' ? await api('/regioni').catch(() => []) : [];
  $('#app').innerHTML = selettoreEvento() + (ev ? `
  <div class="card"><h3>${fam === 'corsi' ? ({ corso: 'Dati del corso', megacode: 'Dati del Mega Code', esame: 'Dati dell\'esame' }[ev.tipo] || 'Dati del corso') : 'Dati della gara'} ${ev.attivo ? '<span class="tag ok">attivo</span>' : ''}</h3>
    <div class="riga"><div><label>Codice</label><input id="e_cod" value="${esc(ev.codice)}"></div><div><label>Nome</label><input id="e_nome" value="${esc(ev.nome)}"></div>
      <div><label>Titolo in stampa</label><input id="e_tit" value="${esc(ev.titolo_stampa || '')}"></div></div>
    <p class="nota" style="margin:0 0 4px"><b>Luogo:</b> ${esc(ev.luogo || 'non indicato')} ${ev.comune_istat ? '' : (ev.luogo ? '<span class="tag no">non scelto dall\'elenco</span>' : '')}</p>
    ${htmlComune('lc')}
    <div class="riga"><div><label>${fam === 'corsi' && ev.tipo === 'corso' ? 'Inizio del corso' : 'Data'}</label><input id="e_data" type="date" value="${esc(ev.data || '')}"></div>
      <div><label>${fam === 'corsi' && ev.tipo === 'corso' ? 'Fine del corso (anche dopo mesi)' : 'Ultimo giorno (se dura più giorni)'}</label><input id="e_dfine" type="date" value="${esc(ev.data_fine || '')}"></div>
      ${fam === 'corsi' ? `<input type="hidden" id="e_tipo" value="${esc(ev.tipo)}">` : `<div><label>Tipo</label><select id="e_tipo">${FAM_TIPI.gara.map((t) => `<option value="${t}" ${ev.tipo === t ? 'selected' : ''}>${NOME_TIPO[t] || t}</option>`).join('')}</select></div>`}</div>
    ${fam === 'corsi' ? '' : `<div class="riga"><div><label>Coordinate del comune ${ev.lat != null ? '<span class="tag ok">ricavate</span>' : '<span class="tag no">mancanti</span>'}</label><input id="e_lat" value="${ev.lat != null ? esc(ev.lat + ', ' + ev.lng) : ''}" readonly placeholder="si ricavano dal comune scelto"></div>
      <div><label>Coordinate della segreteria (arrivi e registrazioni)</label><input id="e_seg" value="${ev.segreteria_lat != null ? esc(ev.segreteria_lat + ', ' + ev.segreteria_lng) : ''}" placeholder="44.4056, 10.5912 (da Google Maps: tasto destro sul punto)"></div></div>
      ${me.ruolo === 'admin' ? '<p><button class="s" id="e_geo_tutte">Associa i comuni alle gare già caricate</button></p>' : ''}`}
    ${fam === 'corsi' ? `<div class="riga"><div><label>N° corso su Gaia</label><input id="e_gaia" value="${esc(ev.codice_gaia || '')}"></div>
      ${ev.tipo === 'corso' ? `<div><label>Tipo di corso</label><select id="e_tc">${optTipiCorso(ev.tipo_corso)}</select></div>` : `<div><label>Corso di riferimento</label><select id="e_corso"><option value="">—</option>${eventi.filter((x) => x.tipo === 'corso' && !x.archiviato && x.id !== ev.id).map((x) => `<option value="${x.id}" ${x.id === ev.corso_id ? 'selected' : ''}>${esc((x.codice_gaia ? x.codice_gaia + ' · ' : '') + x.nome)}</option>`).join('')}</select></div>`}</div>` : ''}
    ${fam === 'corsi' ? (ev.tipo === 'esame' ? `<div class="riga"><div><label>Soglia di superamento (%)</label><input id="e_soglia" type="number" min="1" max="100" value="${esc(ev.soglia_pct ?? '')}"></div></div>` : '') : `<div class="riga"><div><label>Soglia di superamento (%) — vuota se non serve</label><input id="e_soglia" type="number" min="1" max="100" value="${esc(ev.soglia_pct ?? '')}"></div>
      <div><label style="display:block">Punteggi ai giudici</label><label style="font-size:15px;color:inherit"><input type="checkbox" id="e_mp" ${ev.mostra_punteggi ? 'checked' : ''}> mostra punti e percentuale mentre compilano (esami, corsi, allenamenti)</label></div></div>`}
    ${fam === 'corsi' ? `<p class="nota">Proprietario: ${ev.comitato ? 'comitato ' + esc(ev.comitato) : 'nessun comitato indicato'}. Per i corsi è sempre il comitato di chi li apre.</p>` : me.ruolo === 'admin' ? `<div class="riga"><div><label>Proprietario del materiale</label><select id="e_liv"><option value="">Nessuno (storico, visibile a tutto lo staff)</option>
        ${[['comitato', 'Un comitato'], ['regione', 'Una regione'], ['nazionale', 'Nazionale']].map(([v, t]) => `<option value="${v}" ${ev.livello === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div><label>Comitato (se proprietario è un comitato)</label><input id="e_comp" list="dl_comitati" autocomplete="off" value="${esc(ev.livello === 'comitato' ? ev.comitato || '' : '')}" placeholder="cerca il comitato"><datalist id="dl_comitati"></datalist></div>
      <div><label>Regione (se proprietaria è una regione)</label><select id="e_reg"><option value="">—</option>${regioni.map((r) => `<option ${ev.regione === r && ev.livello === 'regione' ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></div></div>`
      : (ev.livello ? `<p class="nota">Materiale ${ev.livello === 'comitato' ? 'del comitato ' + esc(ev.comitato || '') : ev.livello === 'regione' ? 'della regione ' + esc(ev.regione || '') : 'nazionale'}: lo vedono solo i membri di quell'ente.</p>` : '')}
    <p><button class="b" id="e_salva">Salva</button> <button class="s" id="e_attiva">${ev.attivo ? 'Disattiva' : 'Rendi attivo'}</button>
    <button class="x" id="e_arch">Archivia</button>${admin() ? ' <button class="x" id="e_del">Elimina definitivamente</button>' : ''}</p></div>
  ${fam === 'corsi' ? '' : `<div class="card"><h3>Mappa del percorso</h3><label>Incorporamento Google My Maps (facoltativo)</label>
    <input id="e_map" value="${esc(ev.mappa_url || '')}" placeholder="https://www.google.com/maps/d/embed?mid=…">
    <p class="nota">Crea la mappa su Google My Maps con i punti delle scene, poi Condividi → Incorpora mappa e incolla qui solo l'indirizzo (src). Gli indirizzi o le coordinate delle singole scene si inseriscono in Scene.</p>
    <p><button class="b" id="e_map_ok">Salva mappa</button></p></div>`}
  ${fam === 'corsi' ? '' : '<div class="card" id="rotaz"><h3>Svolgimento della gara</h3><p>Carico…</p></div>'}` : '') + `
  ${fam === 'corsi' ? '' : `<div class="card"><h3>Nuova gara</h3><div class="riga">
    <div><label>Nome</label><input id="n_nome" placeholder="GPSER 2027"></div><div><label>Codice (se vuoto, ricavato dal nome)</label><input id="n_cod" placeholder="GPSER-2027"></div>
    <div><label>Tipo</label><select id="n_tipo">${fam === 'corsi' ? '<option value="corso">corso</option><option value="megacode">mega code (formativo)</option><option value="esame">esame (soglia 75%)</option>' : '<option value="gara">gara</option><option value="olimpiadi">olimpiadi</option><option value="allenamento">allenamento</option><option value="corso_giudici">corso giudici</option>'}</select></div>
    <div><label>Data</label><input id="n_data" type="date"></div>
    ${fam === 'corsi' ? '<div><label>N° corso su Gaia</label><input id="n_gaia" placeholder="es. 12345"></div>' : ''}
    ${fam !== 'corsi' ? '' : `<div><label>Corso di riferimento (Mega Code, esami)</label><select id="n_corso"><option value="">—</option>${eventi.filter((x) => x.tipo === 'corso' && !x.archiviato).map((x) => `<option value="${x.id}">${esc((x.codice_gaia ? x.codice_gaia + ' · ' : '') + x.nome)}</option>`).join('')}</select></div>`}</div>
    <p class="nota" style="margin:8px 0 0"><b>Luogo</b> (comune dell'evento)</p>${htmlComune('nc')}
    <p><button class="b" id="n_crea">Crea evento</button></p></div>`}${cardArchiviati(FAM_TIPI[fam === 'corsi' ? 'corsi' : 'gara'], fam === 'corsi' ? 'Archiviati' : 'Gare e allenamenti archiviati')}`;
  legaRiapri();
  if (ev && fam !== 'corsi') caricaRotazione();
  if (me.ruolo === 'admin') api('/richieste/conteggio').then((c) => { const b = document.querySelector('.hubb[data-t=richieste]'); if (b && c.n) b.insertAdjacentHTML('afterbegin', `<em class="badge">${c.n}</em>`); }).catch(() => {});
  legaSelettore();
  if (ev && ev.tipo === 'allenamento') {
    const sola = !!ev.invitato; let inv = await api(`/eventi/${ev.id}/comitati-invitati`).catch(() => []);
    $('#app').insertAdjacentHTML('beforeend', `<div class="card"><h3>Comitati invitati all'allenamento</h3>
      <p class="nota">${sola ? 'Il tuo comitato è invitato: puoi consultare l\'allenamento ma non modificarlo.' : 'L\'allenamento è del comitato ' + esc(ev.comitato || '') + ': le schede restano sue. I comitati invitati possono consultare scene, squadre e classifica, senza modificarli. Per rendere utile una scena a tutti, proponila alla regione dal tab Scene.'}</p>
      <div id="ci_l"></div>${sola ? '' : `<div class="riga"><div style="flex:3"><label>Aggiungi un comitato</label><input id="ci_q" placeholder="cerca per nome o provincia" autocomplete="off"><div id="ci_r"></div></div><div class="stretto"><button class="b" id="ci_ok">Salva inviti</button></div></div>`}</div>`);
    const disegnaInv = () => { $('#ci_l').innerHTML = inv.length ? inv.map((n, i) => `<span class="tag">${esc(n)} ${sola ? '' : `<a href="#" class="ci_x" data-i="${i}" style="text-decoration:none">✕</a>`}</span>`).join(' ') : '<p><em>Nessun comitato invitato.</em></p>';
      document.querySelectorAll('.ci_x').forEach((a) => { a.onclick = (e) => { e.preventDefault(); inv.splice(+a.dataset.i, 1); disegnaInv(); }; }); };
    disegnaInv();
    if (!sola) { let t; $('#ci_q').oninput = () => { clearTimeout(t); t = setTimeout(async () => { const q = $('#ci_q').value.trim(); if (q.length < 2) { $('#ci_r').innerHTML = ''; return; }
        const r = await api('/comitati/cerca?q=' + encodeURIComponent(q)).catch(() => []);
        $('#ci_r').innerHTML = r.slice(0, 8).map((c) => `<button class="s p ci_a" data-n="${esc(c.nome)}">${esc(c.nome)} <small>${esc(c.provincia || '')}</small></button>`).join(' ');
        document.querySelectorAll('.ci_a').forEach((b) => { b.onclick = () => { if (!inv.includes(b.dataset.n)) inv.push(b.dataset.n); $('#ci_q').value = ''; $('#ci_r').innerHTML = ''; disegnaInv(); }; }); }, 250); };
      $('#ci_ok').onclick = () => fai(async () => { inv = await api(`/eventi/${ev.id}/comitati-invitati`, { method: 'PUT', body: { comitati: inv } }); disegnaInv(); }, 'Inviti salvati'); }
  }
  if (ev) {
    if (fam !== 'corsi') cardDirezione(ev);
    if (ev.comitato) COMITATI_OK.add(ev.comitato); cercaComitato('e_comp');
    attivaComune('lc', { istat: ev.comune_istat, regione: ev.luogo_regione, provincia: ev.luogo_provincia }).catch((e) => flash(e.message, false));
    $('#e_salva').onclick = () => fai(async () => { if ($('#e_comp') && !comitatoValido($('#e_comp').value.trim())) throw new Error('Scegli il comitato dall\'elenco'); await api(`/eventi/${ev.id}`, { method: 'PATCH', body: { codice: $('#e_cod').value.trim(), nome: $('#e_nome').value, titolo_stampa: $('#e_tit').value,
      luogo: ev.luogo || '', data: $('#e_data').value || null, tipo: $('#e_tipo').value, soglia_pct: $('#e_soglia') ? $('#e_soglia').value : (ev.soglia_pct ?? ''), mostra_punteggi: $('#e_mp') ? $('#e_mp').checked : ev.mostra_punteggi, codice_gaia: $('#e_gaia')?.value ?? ev.codice_gaia, corso_id: $('#e_corso') ? $('#e_corso').value || null : ev.corso_id, tipo_corso: $('#e_tc') && $('#e_tc').value !== (ev.tipo_corso || '') ? $('#e_tc').value : undefined } })
      .then(() => api(`/eventi/${ev.id}/data-fine`, { method: 'PUT', body: { data_fine: $('#e_dfine').value || null } }))
      .then(() => (me.ruolo === 'admin' && $('#e_liv') ? api(`/eventi/${ev.id}/ente`, { method: 'PUT', body: { livello: $('#e_liv').value, comitato: $('#e_comp').value.trim(), regione: $('#e_reg').value } }) : null))
      .then(() => ($('#lc_com').value && $('#lc_com').value !== ev.comune_istat ? api(`/eventi/${ev.id}/posizione`, { method: 'PUT', body: { comune: $('#lc_com').value } }) : null)).then(caricaEventi);
    }, 'Salvato');
    if ($('#e_seg')) $('#e_seg').onchange = () => fai(async () => { await api(`/eventi/${ev.id}/posizione`, { method: 'PUT', body: { segreteria: $('#e_seg').value.trim() } }); await caricaEventi(); ev = eventi.find((x) => x.id === ev.id) || ev; }, 'Coordinate della segreteria salvate');
    if ($('#e_geo_tutte')) $('#e_geo_tutte').onclick = async () => { $('#e_geo_tutte').disabled = true; $('#e_geo_tutte').textContent = 'Associo i comuni…';
      try { const r = await api('/eventi/ricava-coordinate', { body: {} }); await caricaEventi(); ev = eventi.find((x) => x.id === ev.id) || ev; flash(`${r.fatti.length} gare associate a un comune${r.mancanti.length ? ' · da scegliere a mano: ' + r.mancanti.join('; ') : ''}`, !r.mancanti.length); render(); } catch (e) { flash(e.message, false); render(); } };
    $('#e_attiva').onclick = () => fai(() => api(`/eventi/${ev.id}/${ev.attivo ? 'disattiva' : 'attiva'}`, { method: 'POST', body: {} }).then(caricaEventi), ev.attivo ? 'Evento disattivato' : 'Evento attivato: gli altri eventi attivi restano attivi');
    if ($('#e_del')) $('#e_del').onclick = () => { if (confirm(`Eliminare DEFINITIVAMENTE «${ev.nome}» con scene, schede, valutazioni, squadre e iscritti${ev.tipo === 'corso' ? ', insieme ai suoi Mega Code ed esami' : ''}? Non si può annullare.`) && confirm('Sicuro? Se vuoi solo toglierlo dagli elenchi usa Archivia.')) fai(async () => { await api(`/eventi/${ev.id}`, { method: 'DELETE' }); try { localStorage.removeItem('ev_' + fam); } catch { /* ignora */ } await caricaEventi(); impostaFam(fam); }, 'Evento eliminato'); };
    $('#e_arch').onclick = () => { if (confirm('Archiviare questo evento? Sparisce dagli elenchi ma i dati restano.')) fai(() => api(`/eventi/${ev.id}`, { method: 'PATCH', body: { archiviato: true } }).then(caricaEventi), 'Archiviato'); };
    if ($('#e_map_ok')) $('#e_map_ok').onclick = () => fai(() => api(`/eventi/${ev.id}`, { method: 'PATCH', body: { mappa_url: $('#e_map').value.trim() } }).then(caricaEventi), 'Mappa salvata');
  }
  if ($('#n_crea')) attivaComune('nc').catch((e) => flash(e.message, false));
  if ($('#n_crea')) $('#n_crea').onclick = () => fai(async () => {
    const e = await api('/eventi', { body: { codice: $('#n_cod').value.trim() || $('#n_nome').value.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, ''), tipo: $('#n_tipo').value, nome: $('#n_nome').value.trim(), titolo_stampa: $('#n_nome').value.trim(), comune: $('#nc_com').value || undefined, data: $('#n_data').value || null, codice_gaia: $('#n_gaia')?.value || null, corso_id: $('#n_corso')?.value || null } });
    await caricaEventi(); ev = eventi.find((x) => x.id === e.id) || ev; localStorage.setItem('ev_' + fam, ev.id);
  }, fam === 'corsi' ? 'Evento creato' : 'Gara creata');
}


// ───────── MENU GESTIONE ─────────
const ICONE = {"corsi": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8l9-4 9 4-9 4z"/><path d="M7 10v5c0 1.5 2.2 3 5 3s5-1.500 5-3v-5"/><path d="M21 8v6"/></svg>', "documenti": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/><path d="M9 8h7M9 12h7"/></svg>', "risorse": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.4"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M15 14.5c3 0 6 1.5 6 5.5"/></svg>', "segreteria": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 13l2 2 4-4"/></svg>', "punteggi": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20V10M12 20V4M19 20v-7"/><path d="M3 20h18"/></svg>', "ruoli": '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z\"/><path d=\"M9 12l2 2 4-4\"/></svg>', "richieste": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="8" r="4"/><path d="M3 21c0-4 3-6.5 7-6.5M17 14v6M14 17h6"/></svg>', "evento": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 21V4m0 0h11l-2 4 2 4H5\"/></svg>", "scene": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"14\" rx=\"2\"/><path d=\"M3 9h18M8 4v5M13 4v5M18 4v5\"/></svg>", "libreria": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M6 3h9l4 4v14H6z\"/><path d=\"M14 3v5h5M9 13h7M9 17h7\"/></svg>", "squadre": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"9\" cy=\"8\" r=\"3\"/><circle cx=\"17\" cy=\"9\" r=\"2.5\"/><path d=\"M3 20c0-3.5 3-6 6-6s6 2.5 6 6M15 15c3 0 6 1.5 6 5\"/></svg>", "news": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 5h13v14H6a2 2 0 0 1-2-2z\"/><path d=\"M17 9h3v8a2 2 0 0 1-2 2M7 9h7M7 13h7\"/></svg>", "persone": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"8\" r=\"4\"/><path d=\"M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7\"/></svg>", "classifiche": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3\"/></svg>", "stampa": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M7 9V3h10v6M7 17H4v-7h16v7h-3\"/><rect x=\"7\" y=\"14\" width=\"10\" height=\"7\"/></svg>", "importa": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12 3v12m0 0l-4-4m4 4l4-4M4 19h16\"/></svg>", "utenti": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"5\" y=\"11\" width=\"14\" height=\"10\" rx=\"2\"/><path d=\"M8 11V8a4 4 0 0 1 8 0v3\"/></svg>", "valutazione": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"5\" y=\"3\" width=\"14\" height=\"18\" rx=\"2\"/><path d=\"M9 8l1.5 1.5L13 7M9 14l1.5 1.5L13 13M15 8h1M15 14h1\"/></svg>", "monitor": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 12h4l3-7 4 14 3-7h4\"/></svg>", "gestione": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2\"/></svg>"};
const iconaMondo = (g) => ICONE[g[3]] || '';
function tMenu() {
  const m = mondiVisibili();
  if (m.length === 1) { impostaMondo(m[0][0]); tab = 'hub'; disegnaTabs(); return tHub(); }   // un solo mondo: si entra direttamente
  $('#app').innerHTML = `<div class="griglia hub">${m.map((g) => `<button class="hubb" data-g="${g[0]}"><i class="ico">${iconaMondo(g)}</i><b>${esc(g[1])}</b><span>${esc(g[2])}</span></button>`).join('')}</div>`;
  document.querySelectorAll('.hubb').forEach((b) => { b.onclick = () => { impostaMondo(b.dataset.g); vai('hub'); }; });
}
function tHub() {
  const g = mondoCorrente() || mondiVisibili()[0]; if (!g) { $('#app').innerHTML = '<div class="card">Nessuna area disponibile per il tuo ruolo.</div>'; return; }
  const v = figliVisibili(g);
  $('#app').innerHTML = `<h2 style="margin:4px auto 12px">${esc(g[1])}</h2><div class="griglia hub">${v.map((k) => `<button class="hubb" data-t="${k}"><i class="ico">${ICONE[k] || iconaMondo(g)}</i><b>${esc(nomeTab(k))}</b><span>${esc((g[0] === 'corsi' && DESC_CORSI[k]) || DESC[k] || '')}</span></button>`).join('')}</div>`;
  document.querySelectorAll('.hubb').forEach((b) => { b.onclick = () => vai(b.dataset.t); });
  if (g[0] === 'comune' || g[0] === 'gara') if (me.ruolo === 'admin') api('/richieste/conteggio').then((c) => { const b = document.querySelector('.hubb[data-t=richieste]'); if (b && c.n) b.insertAdjacentHTML('afterbegin', `<em class="badge">${c.n}</em>`); }).catch(() => {});
}

// anteprima di una scheda della libreria, stampabile (la stampa isola il solo contenuto dell'anteprima)
async function anteprimaScheda(p) {
  dlg(`<h3>${esc(p.nome)} <span class="tag">${esc(p.sigla)}</span> ${p.bozza ? '<span class="tag no">Bozza</span>' : ''}</h3>
    <iframe id="an_if" title="Anteprima scheda" style="width:100%;height:68vh;border:1px solid #ccc;background:#eee"></iframe>
    <p><button class="b" id="an_st">Stampa</button> ${p.comitato && !p.bozza ? '<button class="s" id="an_pr" title="Proponi la scheda al catalogo della tua regione">Proponi alla regione</button> ' : ''}<button class="s" data-chiudi>Chiudi</button></p>`);
  if ($('#an_pr')) $('#an_pr').onclick = async () => { try { const r = await api(`/libreria/patologie/${p.id}/proponi`, { body: {} }); chiudi(); flash(r.stato === 'approvata' ? 'Catalogata nella tua regione' : 'Proposta inviata all\'approvatore'); } catch (e) { flash(e.message, false); } };
  try { $('#an_if').src = await pdfUrl(`/libreria/patologie/${p.id}/anteprima.pdf`); }
  catch (e) { $('#an_if').srcdoc = `<p style="font-family:sans-serif;color:#b00;padding:12px">${esc(e.message)}</p>`; }
  $('#an_st').onclick = () => { const f = $('#an_if').contentWindow; f.focus(); f.print(); };
}


// nuovo canovaccio (o modifica di uno scenario Mega Code): si sceglie prima il tipo, poi si compila il modulo adatto
function dialogCanovaccio(c, ctx) {
  const linee = (v) => (Array.isArray(v) ? v : []).join('\n');
  const ta = (id, et, v, righe = 3, nota = '') => `<label>${et}${nota ? ` <small>${nota}</small>` : ''}</label><textarea id="${id}" rows="${righe}" style="width:100%">${esc(v || '')}</textarea>`;
  const scelta = () => {
    dlg(`<h3>Nuovo canovaccio</h3><p>Di che tipo è?</p>
      <p><button class="b cv_t" data-v="megacode">Mega Code <small>(descrizione di uno scenario)</small></button> <button class="s cv_t" data-v="gara">Gara</button> <button class="s cv_t" data-v="olimpiadi">Olimpiadi</button> <button class="s" data-chiudi>Annulla</button></p>`);
    document.querySelectorAll('.cv_t').forEach((b) => { b.onclick = () => modulo(b.dataset.v, null); });
  };
  const modulo = (v, esist) => {
    const d = esist?.dati || {}, mc = v === 'megacode', pre = !esist && ctx ? { codice: ctx.scena.codice, titolo: ctx.scena.titolo, gara_codice: ctx.evento.codice } : {};
    if (pre.codice !== undefined) esist = null;
    const sez = (t) => linee((d.sezioni || []).find((x) => x.tipo === t)?.blocchi?.map((b) => b.testo));
    dlg(`<h3>${esist ? 'Modifica' : 'Nuovo'} canovaccio · ${esc(VERS_NOME[v])}</h3>
      <div class="riga"><div class="stretto"><label>${mc ? 'Scenario (1-3 caratteri)' : 'Lettera della scena'}</label><input id="cn_c" maxlength="3" value="${esc(esist?.codice || pre.codice || '')}" style="text-transform:uppercase"></div>
        <div style="flex:3"><label>Titolo</label><input id="cn_t" value="${esc(esist?.titolo || pre.titolo || '')}"></div>
        <div><label>Codice evento</label><input id="cn_g" placeholder="${mc ? 'es. MC-2026' : 'es. GPSER-2027'}" value="${esc(esist?.gara_codice || pre.gara_codice || '')}"></div>
        <div class="stretto"><label>Minuti</label><input id="cn_m" type="number" min="1" max="600" value="${esist?.tempo_min || ''}" style="width:80px"></div></div>
      ${mc ? `<p class="nota" id="cn_pas"></p>
        <div class="cn-p">${ta('cn_dispatch', 'Dispatch', d.dispatch, 3, '(cosa dice la centrale: luogo, motivo della chiamata, codice)')}${ta('cn_scena', 'Scena', d.scena, 3, '(com\'è l\'ambiente, i pericoli, quante persone ci sono)')}${ta('cn_racconto', 'Racconto del paziente', d.racconto, 3, '(cosa dice il paziente e cosa raccontano i presenti)')}</div>
        <div class="cn-p" hidden>${ta('cn_ql', 'Quick look', linee(d.quick_look), 3, '(una voce per riga: aspetto generale, respiro, colorito…)')}
          <div class="riga">${['A', 'B', 'C', 'D', 'E'].map((k) => `<div>${ta('cn_ab' + k, k + ' · ' + ({ A: 'Vie aeree', B: 'Respiro', C: 'Circolo', D: 'Neurologico', E: 'Esposizione' })[k], d.abcde?.[k], 3)}</div>`).join('')}</div></div>
        <div class="cn-p" hidden><div class="riga">${['S', 'A', 'M', 'P', 'L', 'E'].map((k) => `<div>${ta('cn_sa' + k, k + ' · ' + ({ S: 'Sintomi', A: 'Allergie', M: 'Medicinali', P: 'Patologie', L: 'Ultimo pasto', E: 'Eventi' })[k], d.sample?.[k], 2)}</div>`).join('')}</div>
          ${ta('cn_opq', 'OPQRST', d.opqrst, 2, '(Insorgenza, Provocazione, Qualità, Irradiazione, Severità, Tempo)')}${ta('cn_evo', 'Evoluzione', d.evoluzione, 3, '(cosa cambia dopo gli interventi)')}${ta('cn_dest', 'Destinazione', d.destinazione, 1, '(codice di trasporto, rendez-vous…)')}</div>
        <div class="cn-p" hidden>${ta('cn_tru', 'Trucchi del simulatore', linee(d.trucchi), 3, '(uno per riga)')}${ta('cn_com', 'Comportamenti del simulatore', linee(d.comportamenti), 4, '(uno per riga)')}${ta('cn_pre', 'Presidi', linee(d.presidi), 3, '(uno per riga)')}${ta('cn_note', 'Note', d.note, 2)}</div>`
      : `<p class="nota" id="cn_pas"></p>
        <div class="cn-p"><div class="riga"><div><label>Sottotitolo</label><input id="cn_sub" value="${esc(d.sottotitolo || '')}"></div><div><label>Squadra</label><input id="cn_sq" value="${esc(d.squadra || '')}" placeholder="1 Team Leader + 4 soccorritori"></div></div>
          ${ta('cn_bri', 'Briefing per la squadra', sez('briefing'), 4, '(un paragrafo per riga)')}${ta('cn_des', 'Descrizione della scena', sez('descrizione'), 4)}${ta('cn_rec', 'Scena recitata', sez('scena_recitata'), 4)}</div>
        <div class="cn-p" hidden><p class="nota">Elenca i pazienti dal più grave al meno grave: l'ordine di questa lista è l'ordine del triage. Il triage si ricava da qui.</p><div id="cn_paz"></div><p><button class="s" id="cn_padd" type="button">+ Aggiungi paziente</button></p></div>
        <div class="cn-p" hidden>${ta('cn_log', 'Logistica', (d.logistica || []).map((x) => x.k + ': ' + x.v).join('\n'), 5, '(una riga per voce, es. «Simulatori: 2», «Manichini RCP: 1», «Trucchi: ferita (semplice)»)')}</div>`}
      <p class="err" id="cn_e" hidden></p><p style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end"><button class="s" id="cn_ind" type="button">‹ Indietro</button><button class="s" id="cn_av" type="button">Avanti ›</button><button class="b" id="cn_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
    const val = (id) => $('#' + id).value;
    let paz = (d.pazienti || []).map((p) => ({ nome: p.nome || '', patologia: p.patologia || '', gravita: p.gravita || 'bianco', coscienza: p.coscienza || '', parametri: p.parametri || '', righe: (p.righe || []).map((r) => (r.tipo === 'nota' && r.k === 'Nota' ? r.v : r.k + ': ' + r.v)).join('\n') }));
    const GR = { rosso: 'Rosso · T1', giallo: 'Giallo · T2', verde: 'Verde · T3', bianco: 'Bianco' };
    const leggiPaz = () => { document.querySelectorAll('.pz').forEach((el, i) => { el.querySelectorAll('[data-f]').forEach((x) => { paz[i][x.dataset.f] = x.value; }); }); };
    const dipingiPaz = () => { const box = $('#cn_paz'); if (!box) return;
      box.innerHTML = paz.length ? paz.map((p, i) => `<div class="pz scheda" data-i="${i}"><div class="riga"><div class="stretto"><b>${i + 1}</b></div><div style="flex:2"><label>Nome</label><input data-f="nome" value="${esc(p.nome)}" placeholder="es. Uomo 45 anni"></div>
          <div style="flex:2"><label>Patologia</label><input data-f="patologia" value="${esc(p.patologia)}"></div><div><label>Gravità</label><select data-f="gravita">${Object.entries(GR).map(([k, n]) => `<option value="${k}" ${p.gravita === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
          <div class="stretto sez-a"><button class="s pz_su" type="button" ${i === 0 ? 'disabled' : ''} title="Più grave">↑</button><button class="s pz_giu" type="button" ${i === paz.length - 1 ? 'disabled' : ''} title="Meno grave">↓</button><button class="x pz_del" type="button">Elimina</button></div></div>
          <div class="riga"><div><label>Coscienza</label><input data-f="coscienza" value="${esc(p.coscienza)}" placeholder="es. Vigile"></div><div><label>Parametri</label><input data-f="parametri" value="${esc(p.parametri)}" placeholder="FR – FC – PA – SpO2"></div></div>
          <label>Dati clinici e note <small>(una riga per voce, es. «Allergie: nessuna»)</small></label><textarea data-f="righe" rows="3" style="width:100%">${esc(p.righe)}</textarea></div>`).join('') : '<p class="nota">Nessun paziente: aggiungine uno.</p>';
      box.querySelectorAll('.pz').forEach((el) => { const i = Number(el.dataset.i);
        el.querySelector('.pz_su').onclick = () => { leggiPaz(); [paz[i - 1], paz[i]] = [paz[i], paz[i - 1]]; dipingiPaz(); };
        el.querySelector('.pz_giu').onclick = () => { leggiPaz(); [paz[i + 1], paz[i]] = [paz[i], paz[i + 1]]; dipingiPaz(); };
        el.querySelector('.pz_del').onclick = () => { leggiPaz(); paz.splice(i, 1); dipingiPaz(); }; }); };
    if (!mc) { dipingiPaz(); $('#cn_padd').onclick = () => { leggiPaz(); paz.push({ nome: '', patologia: '', gravita: 'giallo', coscienza: '', parametri: '', righe: '' }); dipingiPaz(); }; }
    { const pg = [...document.querySelectorAll('.cn-p')], nomi = mc ? ['Scenario', 'Valutazione del paziente', 'Storia clinica ed evoluzione', 'Simulatore e presidi'] : ['La scena', 'Pazienti e triage', 'Logistica e materiale']; let k = 0;
      const mostra = () => { pg.forEach((x, i) => { x.hidden = i !== k; }); $('#cn_pas').innerHTML = `<b>Passo ${k + 1} di ${pg.length} · ${nomi[k]}</b> <small>— puoi salvare in qualsiasi momento e completare dopo</small>`; $('#cn_ind').hidden = k === 0; $('#cn_av').hidden = k === pg.length - 1; };
      $('#cn_ind').onclick = () => { k = Math.max(0, k - 1); mostra(); }; $('#cn_av').onclick = () => { k = Math.min(pg.length - 1, k + 1); mostra(); }; mostra(); }
    $('#cn_ok').onclick = async () => {
      const dati = mc ? { dispatch: val('cn_dispatch'), scena: val('cn_scena'), racconto: val('cn_racconto'), quick_look: val('cn_ql'), abcde: Object.fromEntries(['A', 'B', 'C', 'D', 'E'].map((k) => [k, val('cn_ab' + k)])),
          sample: Object.fromEntries(['S', 'A', 'M', 'P', 'L', 'E'].map((k) => [k, val('cn_sa' + k)])), opqrst: val('cn_opq'), evoluzione: val('cn_evo'), destinazione: val('cn_dest'), trucchi: val('cn_tru'), comportamenti: val('cn_com'), presidi: val('cn_pre'), note: val('cn_note') }
        : { sottotitolo: val('cn_sub'), squadra: val('cn_sq'), briefing: val('cn_bri'), descrizione: val('cn_des'), scena_recitata: val('cn_rec'), logistica: val('cn_log'), pazienti: (leggiPaz(), paz) };
      const body = { versione: v, codice: val('cn_c'), titolo: val('cn_t'), gara_codice: val('cn_g'), tempo_min: val('cn_m'), dati };
      try { const r = await api(esist ? `/canovacci/${esist.id}` : '/canovacci', { method: esist ? 'PUT' : 'POST', body });
        if (ctx && !esist) await api(`/scene/${ctx.scena.id}`, { method: 'PATCH', body: { canovaccio_id: r.id } });   // collegato subito alla scena
        chiudi(); await render(); flash(ctx && !esist ? 'Canovaccio creato e collegato alla scena' : 'Canovaccio salvato'); }
      catch (e) { $('#cn_e').textContent = e.message; $('#cn_e').hidden = false; }
    };
  };
  if (c) modulo(c.versione, c); else if (ctx) modulo(ctx.versione || 'megacode', null); else scelta();
}

async function anteprimaCanovaccio(c) {
  dlg(`<h3>Canovaccio ${esc(c.codice)} · ${esc(c.titolo)} <span class="tag">${VERS_NOME[c.versione] || 'Gara'}</span></h3>
    <iframe id="cv_if" title="Canovaccio" style="width:100%;height:70vh;border:1px solid #ccc;background:#eee"></iframe>
    <p><button class="b" id="cv_st">Stampa</button> <button class="s" data-chiudi>Chiudi</button></p>`);
  try { $('#cv_if').src = await pdfUrl(`/canovacci/${c.id}/canovaccio.pdf`); }
  catch (e) { $('#cv_if').srcdoc = `<p style="font-family:sans-serif;color:#b00;padding:12px">${esc(e.message)}</p>`; }
  $('#cv_st').onclick = () => { const f = $('#cv_if').contentWindow; f.focus(); f.print(); };
}

// ───────── CORSI: corso (n. Gaia) con i suoi Mega Code ed esami ─────────
// comitato scelto dall'anagrafica comitati: suggerimenti mentre si scrive, e il valore deve essere uno di quelli
const COMITATI_OK = new Set();
function cercaComitato(id) { const el = $('#' + id); if (!el) return; let t;
  const carica = async () => { const r = await api('/comitati/cerca?q=' + encodeURIComponent(el.value.trim())).catch(() => []); r.forEach((c) => COMITATI_OK.add(c.nome));
    $('#dl_comitati').innerHTML = r.map((c) => `<option value="${esc(c.nome)}"></option>`).join(''); };
  el.oninput = () => { clearTimeout(t); t = setTimeout(carica, 200); }; el.onfocus = carica; }
const comitatoValido = (v) => !v || COMITATI_OK.has(v);
// elenco di ciò che è stato archiviato, con il tasto per riaprirlo (utile per le prove)
const cardArchiviati = (tipi, titolo) => { const l = eventi.filter((e) => e.archiviato && tipi.includes(e.tipo)); return l.length ? `<div class="card"><h3>${titolo}</h3>${l.map((e) => `<div class="riga" style="align-items:center"><div style="flex:3"><b>${esc(e.nome)}</b> <small>${esc(NOME_TIPO[e.tipo] || e.tipo)}${e.data ? ' · ' + esc(periodo(e)) : ''}</small></div><div class="stretto"><button class="s p riap" data-id="${e.id}">Riapri</button></div></div>`).join('')}</div>` : ''; };
const legaRiapri = () => document.querySelectorAll('.riap').forEach((b) => { b.onclick = () => fai(() => api(`/eventi/${b.dataset.id}`, { method: 'PATCH', body: { archiviato: false } }).then(caricaEventi), 'Riaperto'); });
let creaCorso = false;
const periodo = (c) => (c.data ? dataIt(c.data) + (c.data_fine && c.data_fine !== c.data ? ' – ' + dataIt(c.data_fine) : '') : 'date da indicare');
async function tNuovoCorso() {
  $('#app').innerHTML = `<div class="card"><h3>Nuovo corso</h3>
    <div class="riga"><div><label>N° corso su Gaia</label><input id="c_gaia" placeholder="es. 12345"></div><div style="flex:2"><label>Nome del corso</label><input id="c_nome" placeholder="Corso TSSA Modena autunno"></div>
      <div><label>Tipo di corso</label><select id="c_tipo"><option value="">in base alla mia qualifica</option>${optTipiCorso()}</select></div></div>
    <div class="riga"><div><label>Inizio del corso</label><input id="c_data" type="date"></div><div><label>Fine del corso (anche dopo mesi)</label><input id="c_fine" type="date"></div>
      <div style="flex:2"><label>Comitato organizzatore</label><input id="c_com" list="dl_comitati" placeholder="cerca il comitato (se vuoto, il tuo)" autocomplete="off"><datalist id="dl_comitati"></datalist></div></div>
    <p class="nota" style="margin:8px 0 0"><b>Luogo</b> (comune del corso)</p>${htmlComune('nc')}
    <p><button class="b" id="c_ok">Crea corso</button> <button class="s" id="c_no">Annulla</button></p>
    <p class="nota">Il corso è del comitato che lo apre. I Mega Code e gli esami si creano poi dentro il corso, e restano suoi. Il tipo decide chi può insegnare e valutare: compaiono solo le persone con la qualifica prevista. Chi apre il corso ne è il direttore.<br>TSSA e manovre salvavita si aprono nel proprio comitato; per un altro comitato della tua regione parte una richiesta di delega alla formazione regionale, e il corso nasce quando viene approvata.</p></div>`;
  attivaComune('nc').catch((e) => flash(e.message, false)); cercaComitato('c_com');
  $('#c_no').onclick = () => { creaCorso = false; render(); };
  $('#c_ok').onclick = () => { const nome = $('#c_nome').value.trim(), g = $('#c_gaia').value.trim(); if (!nome) return flash('Scrivi il nome del corso', false);
    if (!comitatoValido($('#c_com').value.trim())) return flash('Scegli il comitato dall\'elenco che compare mentre scrivi', false);
    if ($('#c_data').value && $('#c_fine').value && $('#c_fine').value < $('#c_data').value) return flash('La fine del corso è prima dell\'inizio', false);
    (async () => { try { const e = await api('/eventi', { body: { codice: ('CORSO-' + (g || nome)).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, ''), tipo: 'corso', nome, titolo_stampa: nome, comune: $('#nc_com').value || undefined, data: $('#c_data').value || null, data_fine: $('#c_fine').value || null, codice_gaia: g, comitato: $('#c_com').value.trim() || undefined, tipo_corso: $('#c_tipo').value || undefined } });
      creaCorso = false; await caricaEventi();
      if (e.delega) { await render(); return flash(e.messaggio); }                  // corso per un altro comitato della regione: nasce quando la formazione regionale approva
      ev = eventi.find((x) => x.id === e.id) || ev; localStorage.setItem('ev_corsi', ev.id); await render(); flash('Corso creato'); } catch (x) { flash(x.message, false); } })(); };
}
const cAperti = new Set();
async function tCorsi() {
  if (creaCorso) return tNuovoCorso();
  const corsi = eventi.filter((e) => e.tipo === 'corso' && !e.archiviato);
  const sess = await api('/esami/sessioni').catch(() => []);
  const del = await api('/deleghe-corso').catch(() => ({ mie: [], da_decidere: [] }));
  const passaDir = (c) => admin() || me.id === c.direttore_id || (me.aree || []).includes('formazione_regione');   // chi può passare l'incarico di direttore
  const figli = (c) => eventi.filter((e) => e.corso_id === c.id && !e.archiviato);
  const extra = Object.fromEntries(await Promise.all(corsi.map(async (c) => [c.id, await Promise.all([api(`/eventi/${c.id}/inviti`).catch(() => []), api(`/eventi/${c.id}/invitabili`).catch(() => [])])])));
  const sezione = (titolo, azione, righe, vuoto) => `<div class="sez-c"><div class="sez-t"><b>${titolo}</b><span>${azione}</span></div>${righe.length ? righe.join('') : `<p class="nota" style="margin:4px 0 0">${vuoto}</p>`}</div>`;
  const riga = (testo, sotto, az) => `<div class="sez-r"><div>${testo}${sotto ? `<br><small>${sotto}</small>` : ''}</div><div class="sez-a">${az}</div></div>`;
  const corpo = (c) => {
    const [inv, possibili] = extra[c.id], mcs = figli(c).filter((e) => e.tipo === 'megacode'), es = sess.filter((x) => x.evento_id === c.id);
    const gruppi = {}; for (const x of possibili) (gruppi[x.comitato || 'Comitato non indicato'] ||= []).push(x);
    const nomiG = Object.keys(gruppi).sort((a, b) => (gruppi[b][0].stesso_comitato ? 1 : 0) - (gruppi[a][0].stesso_comitato ? 1 : 0) || a.localeCompare(b));
    const stato = { attivo: '<span class="tag ok">valutatore</span>', richiesto: '<span class="tag">in attesa di risposta</span>', rifiutato: '<span class="tag no">ha rifiutato</span>' };
    return sezione('Mega Code', `<button class="b p nmc" data-id="${c.id}">Crea Mega Code</button>`,
        mcs.map((e) => riga(esc(e.nome), esc(periodo(e)), `<button class="s p apri" data-id="${e.id}">Apri</button>`)), 'Nessun Mega Code in questo corso.')
      + sezione('Sessioni d\'esame', `<button class="b p" data-vai="/esami.html">Crea esame</button>`,
        es.map((x) => riga(esc(x.nome), `${x.prove} prove`, `<button class="s p" data-vai="/esami.html#s/${x.id}">Apri</button>`)), 'Nessuna sessione d\'esame.')
      + sezione('Trainer e formatori', `<small>${inv.filter((i) => i.stato === 'attivo').length} valutatori</small>`,
        inv.map((i) => riga(`<b>${esc(i.nome)}</b> ${i.utente_id === c.direttore_id ? '<span class="tag ok">direttore del corso</span>' : ''} ${stato[i.stato] || ''}`, [i.comitato, i.qualifiche].filter(Boolean).map(esc).join(' · '),
          `${i.stato === 'attivo' && i.utente_id !== c.direttore_id && passaDir(c) ? `<button class="s p dir" data-e="${c.id}" data-u="${i.utente_id}" data-n="${esc(i.nome)}">Rendi direttore</button> ` : ''}${i.utente_id === c.direttore_id ? '' : `<button class="x p dinv" data-e="${c.id}" data-u="${i.utente_id}">Togli</button>`}`)), 'Nessuno ancora.')
      + `<details class="aggiungi"><summary>Aggiungi trainer o formatori…</summary>
          <p class="nota">Spunta chi vuoi: i colleghi del comitato del corso diventano subito valutatori di tutti i Mega Code; per chi è di un altro comitato parte una richiesta, e lo diventa quando accetta.</p>
          <input class="cerca-t" placeholder="Cerca per nome o comitato" data-e="${c.id}">
          <div class="lista-t">${nomiG.map((g) => `<div class="gr-t"><b>${esc(g)}</b>${gruppi[g][0].stesso_comitato ? ' <span class="tag ok">attivazione immediata</span>' : ' <span class="tag">richiesta</span>'}
            ${gruppi[g].map((x) => `<label class="ck-t" data-q="${esc((x.cognome + ' ' + x.nome + ' ' + (x.comitato || '')).toLowerCase())}"><input type="checkbox" value="${x.id}"> ${esc(x.cognome + ' ' + x.nome)}${x.qualifiche ? ` <small>· ${esc(x.qualifiche)}</small>` : ''}</label>`).join('')}</div>`).join('') || '<p class="nota">Nessuna persona disponibile: servono persone in anagrafica con accesso al sito e una qualifica da trainer o formatore.</p>'}</div>
          <p style="text-align:right"><button class="b add-t" data-e="${c.id}">Aggiungi i selezionati</button></p></details>`;
  };
  $('#app').innerHTML = `<div class="card"><div class="riga" style="align-items:center;justify-content:space-between"><h3 style="margin:0">Corsi attivi</h3><div class="stretto"><button class="b" id="c_nuovo">Crea nuovo corso</button></div></div></div>
    ${del.da_decidere.length ? `<div class="card"><h3>Deleghe da approvare</h3><p class="nota">Richieste di aprire e dirigere un corso per un altro comitato della regione. Approvando, il corso viene creato e chi l'ha chiesto ne diventa il direttore.</p>
      ${del.da_decidere.map((d) => riga(`<b>${esc(d.nome)}</b> <span class="tag">${esc(d.tipo_nome)}</span> per <b>${esc(d.comitato)}</b>`, `chiesto da ${esc(d.richiedente)}${d.richiedente_comitato ? ' (' + esc(d.richiedente_comitato) + ')' : ''} il ${new Date(d.created_at).toLocaleDateString('it-IT')}${d.data ? ' · inizio ' + dataIt(d.data) : ''}`,
        `<button class="b p dl_ok" data-id="${d.id}">Approva</button> <button class="x p dl_no" data-id="${d.id}">Rifiuta</button>`)).join('')}</div>` : ''}
    ${del.mie.length ? `<div class="card"><h3>Le tue richieste di delega</h3>
      ${del.mie.map((d) => riga(`<b>${esc(d.nome)}</b> per ${esc(d.comitato)} ${d.stato === 'richiesta' ? '<span class="tag">in attesa della formazione regionale</span>' : d.stato === 'approvata' ? '<span class="tag ok">approvata: il corso è stato creato</span>' : '<span class="tag no">non approvata</span>'}`,
        [`${esc(d.tipo_nome)} · chiesta il ${new Date(d.created_at).toLocaleDateString('it-IT')}`, d.nota ? esc(d.nota) : ''].filter(Boolean).join(' · '), d.stato === 'richiesta' ? `<button class="x p dl_del" data-id="${d.id}">Ritira</button>` : '')).join('')}</div>` : ''}
    ${corsi.map((c) => `<div class="scena corso" data-id="${c.id}"><div class="sc-testa"><button class="sc-t" data-id="${c.id}" aria-expanded="${cAperti.has(c.id)}">${cAperti.has(c.id) ? '▾' : '▸'}</button>
        <h3>${c.codice_gaia ? esc(c.codice_gaia) + ' · ' : ''}${esc(c.nome)}</h3>
        <small class="sc-sint">${c.tipo_corso ? esc(nomeTipoCorso(c.tipo_corso) || c.tipo_corso) + ' · ' : ''}${esc(c.comitato || 'comitato non indicato')}${c.direttore ? ' · direttore ' + esc(c.direttore) : ''} · ${esc(periodo(c))}${cAperti.has(c.id) ? '' : ` · ${figli(c).filter((e) => e.tipo === 'megacode').length} Mega Code · ${extra[c.id][0].filter((i) => i.stato === 'attivo').length} valutatori`}</small></div>
      <div class="sc-corpo" ${cAperti.has(c.id) ? '' : 'hidden'}>${cAperti.has(c.id) ? corpo(c) : ''}
        <div class="sez-a" style="padding:10px 14px;border-top:1px solid #e3e5ea"><button class="s p apri" data-id="${c.id}">Dati del corso</button> <button class="s p dsc" data-id="${c.id}">Discenti</button></div></div></div>`).join('') || '<div class="card"><em>Nessun corso: creane uno con «Crea nuovo corso».</em></div>'}${cardArchiviati(['corso', 'megacode', 'esame'], 'Archiviati')}`;
  legaRiapri();
  $('#c_nuovo').onclick = () => { creaCorso = true; render(); };
  document.querySelectorAll('.corso .sc-t').forEach((b) => { b.onclick = () => { cAperti.has(b.dataset.id) ? cAperti.delete(b.dataset.id) : cAperti.add(b.dataset.id); tCorsi(); }; });
  document.querySelectorAll('.nmc').forEach((b) => { b.onclick = () => { const c = eventi.find((e) => e.id === b.dataset.id), n = figli(c).filter((e) => e.tipo === 'megacode').length + 1;
    fai(async () => { const e = await api('/eventi', { body: { codice: `${c.codice}-MC${n}`, tipo: 'megacode', nome: `Mega Code ${n} · ${c.nome}`, titolo_stampa: `Mega Code ${n}`, luogo: c.luogo, data: c.data, corso_id: c.id } });
      await caricaEventi(); ev = eventi.find((x) => x.id === e.id) || ev; localStorage.setItem('ev_corsi', ev.id); }, 'Mega Code creato'); }; });
  document.querySelectorAll('.cerca-t').forEach((x) => { x.oninput = () => { const q = x.value.trim().toLowerCase(), box = x.closest('.aggiungi'); box.querySelectorAll('.ck-t').forEach((l) => { l.hidden = !!q && !l.dataset.q.includes(q); }); box.querySelectorAll('.gr-t').forEach((g) => { g.hidden = ![...g.querySelectorAll('.ck-t')].some((l) => !l.hidden); }); }; });
  document.querySelectorAll('.add-t').forEach((b) => { b.onclick = () => { const ids = [...b.closest('.aggiungi').querySelectorAll('input[type=checkbox]:checked')].map((c) => c.value); if (!ids.length) return flash('Spunta almeno una persona', false);
    fai(async () => { const r = await api(`/eventi/${b.dataset.e}/inviti`, { body: { partecipanti: ids } }); flash(`${r.attivi ? r.attivi + ' valutatori attivati' : ''}${r.attivi && r.richiesti ? ' · ' : ''}${r.richiesti ? r.richiesti + ' richieste inviate' : ''}`); }); }; });
  document.querySelectorAll('.dinv').forEach((a) => { a.onclick = (e) => { e.preventDefault(); fai(() => api(`/eventi/${a.dataset.e}/inviti/${a.dataset.u}`, { method: 'DELETE' }), 'Tolto dal corso'); }; });
  document.querySelectorAll('.dir').forEach((b) => { b.onclick = () => { if (confirm(`Passare a ${b.dataset.n} l'incarico di direttore del corso?`)) fai(() => api(`/eventi/${b.dataset.e}/direttore`, { method: 'PUT', body: { utente_id: b.dataset.u } }).then(caricaEventi), 'Direttore del corso cambiato'); }; });
  document.querySelectorAll('.dl_ok').forEach((b) => { b.onclick = () => fai(() => api(`/deleghe-corso/${b.dataset.id}/approva`, { body: {} }).then(caricaEventi), 'Delega approvata: il corso è stato creato'); });
  document.querySelectorAll('.dl_no').forEach((b) => { b.onclick = () => { const nota = prompt('Motivo (facoltativo), lo leggerà chi ha fatto la richiesta:'); if (nota !== null) fai(() => api(`/deleghe-corso/${b.dataset.id}/rifiuta`, { body: { nota } }), 'Richiesta non approvata'); }; });
  document.querySelectorAll('.dl_del').forEach((b) => { b.onclick = () => fai(() => api(`/deleghe-corso/${b.dataset.id}`, { method: 'DELETE' }), 'Richiesta ritirata'); });
  document.querySelectorAll('.corso .apri').forEach((b) => { b.onclick = () => { ev = eventi.find((e) => e.id === b.dataset.id); localStorage.setItem('ev_corsi', ev.id); vai('evento'); }; });
  document.querySelectorAll('.dsc').forEach((b) => { b.onclick = () => { ev = eventi.find((e) => e.id === b.dataset.id); localStorage.setItem('ev_corsi', ev.id); vai('discenti'); }; });
}

// ───────── NOTIZIE ─────────
async function tNews() {
  const amb = fam === 'corsi' ? 'formazione' : 'gare', l = await api(`/avvisi?ambito=${amb}${ev ? '&evento=' + ev.id : ''}`);
  $('#app').innerHTML = selettoreEvento() + `<div class="card"><h3>Nuova notizia ${amb === 'formazione' ? 'per la Formazione' : 'per le Gare e Olimpiadi'}</h3>
    <div class="riga"><div style="flex:2"><label>Titolo</label><input id="av_t"></div><div style="flex:3"><label>Testo</label><input id="av_x"></div></div>
    <div class="riga"><div><label>Visibile a</label><select id="av_d"><option value="ev">solo chi partecipa a questo evento</option><option value="tutti">${amb === 'formazione' ? 'tutta la Formazione' : 'tutti gli utenti'}</option></select></div>
    ${amb === 'formazione' ? '<div><p class="nota">Le notizie della Formazione sono interne: non compaiono mai nella Home pubblica.</p></div>' : '<div><label>Home pubblica</label><label style="font-size:15px;color:inherit"><input type="checkbox" id="av_p"> mostra anche senza login</label></div>'}
    <div class="stretto"><button class="b" id="av_ok">Pubblica</button></div></div></div>
    <div class="card"><h3>Notizie pubblicate</h3>${l.length ? `<table>${l.map((x) => `<tr><td><b>${esc(x.titolo)}</b> ${x.pubblico ? '<span class="tag ok">pubblica</span>' : ''}<span class="tag">${x.evento_id ? 'questo evento' : 'tutti'}</span><br><small>${esc(x.testo || '')} · ${esc(String(x.created_at).slice(0, 10))}</small></td>
      <td style="width:90px"><button class="x p dav" data-id="${x.id}">Elimina</button></td></tr>`).join('')}</table>` : '<p class="nota">Nessuna notizia.</p>'}</div>`;
  legaSelettore();
  document.querySelectorAll('.dav').forEach((b) => { b.onclick = () => fai(() => api(`/avvisi/${b.dataset.id}`, { method: 'DELETE' }), 'Notizia eliminata'); });
  $('#av_ok').onclick = () => { const t = $('#av_t').value.trim(); if (t) fai(() => api('/avvisi', { body: { evento_id: $('#av_d').value === 'ev' && ev ? ev.id : null, titolo: t, testo: $('#av_x').value.trim(), pubblico: !!$('#av_p')?.checked, ambito: amb } }), 'Notizia pubblicata'); };
}

// ───────── CLASSIFICHE ─────────
const CLASSIFICHE = [['generale', 'Generale', 'totale'], ['sep', 'SEP', 'sep'], ['bls', 'BLSD', 'bls'], ['master', 'Master', 'master'], ['diu', 'DIU', 'diu']];
async function tClassifiche() {
  if (!ev) { $('#app').innerHTML = selettoreEvento() + '<div class="card">Crea prima una gara.</div>'; return; }
  const q = localStorage.getItem('clsTipo') || 'generale';
  const [nome, , campo] = CLASSIFICHE.find(([k]) => k === q) || CLASSIFICHE[0];
  const r = await api(`/eventi/${ev.id}/classifica?tipo=${q}`);
  const max = q === 'generale' ? r.massimi?.max_totale : q === 'sep' ? r.massimi?.max_sep : null;
  const valore = (c) => Number(q === 'generale' ? c.totale : c[campo]);
  $('#app').innerHTML = selettoreEvento() + `<div class="card"><div class="riga" style="gap:6px">${CLASSIFICHE.map(([k, n]) => `<button class="${k === q ? 'b' : 's'} cl" data-k="${k}" style="flex:0 0 auto">${n}</button>`).join('')}</div>
    <p style="margin:10px 0 0"><a class="b" style="display:inline-block;text-decoration:none;padding:9px 14px;border-radius:8px" target="_blank" href="/classifica.html?ev=${ev.id}&tipo=${q}">Proietta a schermo intero</a> <button class="s" id="cl_pdf">PDF</button></p>
    <h3 style="margin-top:12px">Classifica ${esc(nome)}</h3>
    <table><tr><th>#</th><th>Squadra</th><th style="text-align:right">Punti</th>${max ? '<th style="text-align:right">%</th>' : ''}</tr>
    ${r.classifica.map((c) => `<tr><td>${c.posizione}</td><td>${esc(c.nome)}</td><td style="text-align:right"><b>${valore(c)}</b></td>${max ? `<td style="text-align:right">${(valore(c) / max * 100).toFixed(1)}%</td>` : ''}</tr>`).join('')}</table>
    ${max ? `<p class="nota">Massimo teorico: ${max}</p>` : ''}
    <p class="nota">${{ generale: 'Tutte le voci di tutte le schede.', sep: 'Solo le voci contrassegnate SEP.', bls: 'Solo le schede contrassegnate BLS/BLSD.', master: 'Solo le schede Master.', diu: 'Solo le schede contrassegnate DIU.' }[q]}</p></div>`;
  legaSelettore();
  document.querySelectorAll('.cl').forEach((b) => { b.onclick = () => { localStorage.setItem('clsTipo', b.dataset.k); render(); }; });
  $('#cl_pdf').onclick = async () => { try { window.open(await pdfUrl(`/eventi/${ev.id}/classifica.pdf?tipo=${q}`), '_blank'); } catch (e) { flash(e.message, false); } };
}

// ───────── STATISTICHE DEL CORSO ─────────
async function tStatistiche() {
  if (!ev) { $('#app').innerHTML = selettoreEvento() + '<div class="card">Scegli prima un corso.</div>'; return; }
  const idc = ev.tipo === 'corso' ? ev.id : (ev.corso_id || ev.id);
  const d = await api(`/eventi/${idc}/statistiche`), corso = eventi.find((x) => x.id === idc);
  const barra = (p, col) => `<span style="display:inline-block;width:${Math.max(2, Math.min(100, p))}px;max-width:100px;height:9px;background:${col};border-radius:3px;vertical-align:middle"></span>`;
  $('#app').innerHTML = selettoreEvento() + `<div class="card"><h3>Statistiche · ${esc(corso ? corso.nome : d.evento)}</h3>
    <p class="nota">Calcolate sulle valutazioni compilate di tutti i Mega Code del corso. «Non eseguito» è l'errore; «sufficiente» è eseguito ma non bene.</p></div>
    <div class="card"><h3>Punteggio medio per scheda e skill</h3>${d.gruppi.length ? `<table><tr><th>Scheda / skill</th><th style="text-align:right">Valutazioni</th><th style="text-align:right">Punti</th><th style="text-align:right">Media</th></tr>
      ${d.gruppi.map((g) => `<tr><td>${g.skill && !/^skill/i.test(g.nome) ? 'Skill · ' : ''}${esc(g.nome)}</td><td style="text-align:right">${g.valutazioni}</td><td style="text-align:right">${g.punti} / ${g.massimo}</td><td style="text-align:right"><b>${g.perc}%</b> ${barra(g.perc, g.perc < 60 ? '#C62828' : g.perc < 80 ? '#E0A100' : '#2E7D32')}</td></tr>`).join('')}</table>` : '<p class="nota">Ancora nessuna valutazione compilata.</p>'}</div>
    <div class="card"><h3>Dove si sbaglia di più</h3>${d.voci.length ? `<table><tr><th>Voce</th><th>Scheda / skill</th><th style="text-align:right">Non eseguito</th><th style="text-align:right">Sufficiente</th><th style="text-align:right">Valutate</th></tr>
      ${d.voci.map((v) => `<tr><td>${esc(v.testo)}</td><td><small>${v.skill ? (/^skill/i.test(v.skill) ? '' : 'Skill · ') + esc(v.skill) : esc(v.scheda)}</small></td><td style="text-align:right"><b>${v.ne}</b> <small>(${v.perc_ne}%)</small></td><td style="text-align:right">${v.su} <small>(${v.perc_su}%)</small></td><td style="text-align:right">${v.tot}</td></tr>`).join('')}</table>` : '<p class="nota">Nessuna voce con errori nelle valutazioni compilate finora.</p>'}</div>`;
  legaSelettore();
}

// ───────── ESITI E STORICO ─────────
async function tStorico() {
  if (!ev) { $('#app').innerHTML = selettoreEvento() + '<div class="card">Scegli prima un corso.</div>'; return; }
  const idc = ev.tipo === 'corso' ? ev.id : (ev.corso_id || ev.id);
  const d = await api(`/eventi/${idc}/storico`), corso = eventi.find((x) => x.id === idc);
  const pdf = async (sch, sq) => { const w = window.open('', '_blank');
    try { const r = await fetch(`/api/schede/${sch}/esito.pdf?squadra=${sq}`, { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).errore || r.statusText); w.location = URL.createObjectURL(await r.blob());
    } catch (e) { w.close(); flash(e.message, false); } };
  const blocchi = d.eventi.map((x) => {
    const righe = d.righe.filter((r) => r.evento_id === x.id);
    return `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><h3 style="margin:0">${esc(x.nome)}</h3>
      <span>${x.pubblicato ? `<span class="tag ok">Visibile ai discenti</span> <button class="s" data-pub="${x.id}" data-val="0">Ritira</button>` : `<span class="tag">Non ancora pubblicato</span> <button class="b" data-pub="${x.id}" data-val="1">Pubblica ai discenti</button>`}</span></div>
      ${righe.length ? `<table><tr><th>Equipaggio</th><th>Scena</th><th>Scheda</th><th style="text-align:right">Punti</th><th style="text-align:right">%</th><th>Giudizio</th><th></th></tr>
      ${righe.map((r) => `<tr><td><b>${r.numero} · ${esc(r.squadra)}</b><br><small>${r.equipaggio.map((m) => esc(m.nome) + (m.ruolo ? ' (' + esc(m.ruolo) + ')' : '')).join(', ')}</small></td><td>${esc(r.scena)}</td><td>${esc(r.scheda)}${r.stato === 'bozza' ? ' <small>(in corso)</small>' : ''}</td><td style="text-align:right">${r.punti} / ${r.massimo}</td><td style="text-align:right">${r.perc}%</td><td>${esc(r.giudizio || '')}</td><td><button class="s" data-pdf="${r.scheda_id}|${r.squadra_id}">PDF</button></td></tr>`).join('')}</table>` : '<p class="nota">Nessuna valutazione compilata.</p>'}</div>`;
  }).join('');
  $('#app').innerHTML = selettoreEvento() + `<div class="card"><h3>Esiti · ${esc(corso ? corso.nome : d.evento)}</h3>
    <p class="nota">Riepilogo di ogni equipaggio, scena per scena. Finché non pubblichi, i discenti non vedono nulla; dopo la pubblicazione ognuno ritrova i propri esiti nel suo storico. Puoi ritirare la pubblicazione quando vuoi.</p></div>${blocchi || '<div class="card">Il corso non ha ancora Mega Code.</div>'}`;
  legaSelettore();
  document.querySelectorAll('[data-pdf]').forEach((b) => b.onclick = () => pdf(...b.dataset.pdf.split('|')));
  document.querySelectorAll('[data-pub]').forEach((b) => b.onclick = async () => { try { await api(`/eventi/${b.dataset.pub}/esiti-pubblicati`, { method: 'POST', body: { pubblica: b.dataset.val === '1' } }); flash(b.dataset.val === '1' ? 'Esiti pubblicati ai discenti' : 'Pubblicazione ritirata'); tStorico(); } catch (e) { flash(e.message, false); } });
}

// ───────── STAMPA ─────────
async function tStampa() {
  if (!ev) { $('#app').innerHTML = selettoreEvento() + '<div class="card">Crea prima una gara.</div>'; return; }
  if (fam === 'corsi' && ev.tipo === 'corso') {                         // dal corso si stampano insieme tutti i suoi Mega Code
    $('#app').innerHTML = selettoreEvento() + `<div class="card"><h3>Stampa dei Mega Code del corso</h3>
      <div class="riga"><div><label>Schede</label><select id="p_v"><option value="0">Compilate (con le X)</option><option value="1">Vuote (da compilare a mano)</option></select></div></div>
      <p><button class="b" id="p_go">Apri PDF di tutti i Mega Code</button></p>
      <p class="nota">Un unico PDF: per ogni Mega Code, equipaggio per equipaggio e scena per scena, con le skill incorporate dopo ogni scheda. Per un solo Mega Code scegli prima quello nel menu in alto.</p></div>`;
    legaSelettore();
    $('#p_go').onclick = async () => { const w = window.open('', '_blank');
      try { const r = await fetch(`/api/eventi/${ev.id}/stampa.pdf?corso=1&vuote=${$('#p_v').value}`, { headers: { Authorization: 'Bearer ' + token } });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).errore || r.statusText); w.location = URL.createObjectURL(await r.blob());
      } catch (e) { w.close(); flash(e.message, false); } };
    return;
  }
  const [scene, squadre] = await Promise.all([api(`/eventi/${ev.id}/scene`), api(`/eventi/${ev.id}/squadre`)]);
  const att = squadre.filter((x) => x.attiva);
  $('#app').innerHTML = selettoreEvento() + `<div class="card"><h3>Cosa vuoi stampare</h3>
    <div class="riga"><div><label>Schede</label><select id="p_v"><option value="1">Vuote (da compilare a mano)</option><option value="0">Compilate</option></select></div>
    <div><label>Per</label><select id="p_per"><option value="tutte">Tutte</option><option value="scena">Una scena</option><option value="squadra">Una o più squadre</option></select></div></div>
    <div id="p_sc_box" hidden><label>Scena</label><select id="p_sc">${scene.map((s) => `<option value="${esc(s.codice)}">${esc(s.codice)} – ${esc(s.titolo)}</option>`).join('')}</select></div>
    <div id="p_sq_box" hidden><label>Squadre</label>${att.map((x) => `<label style="font-size:15px;color:inherit;display:inline-block;margin-right:14px"><input type="checkbox" class="p_sq" value="${x.numero}"> ${x.numero} – ${esc(x.nome)}</label>`).join('')}</div>
    <p><button class="b" id="p_go">Apri PDF</button></p>
    <p class="nota">Il PDF ha una pagina per scheda, ordinate squadra → scena → scheda.</p></div>`;
  legaSelettore();
  const mostra = () => { $('#p_sc_box').hidden = $('#p_per').value !== 'scena'; $('#p_sq_box').hidden = $('#p_per').value !== 'squadra'; };
  $('#p_per').onchange = mostra; mostra();
  $('#p_go').onclick = async () => { const q = new URLSearchParams({ vuote: $('#p_v').value });
    if ($('#p_per').value === 'scena') q.set('scena', $('#p_sc').value);
    if ($('#p_per').value === 'squadra') { const n = [...document.querySelectorAll('.p_sq:checked')].map((i) => i.value); if (!n.length) return flash('Scegli almeno una squadra', false); q.set('squadra', n.join(',')); }
    const w = window.open('', '_blank');   // PDF scaricato con Authorization: nessun token nell'indirizzo
    try { const r = await fetch(`/api/eventi/${ev.id}/stampa.pdf?${q}`, { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).errore || r.statusText); w.location = URL.createObjectURL(await r.blob());
    } catch (e) { w.close(); flash(e.message, false); } };
}

// ───────── SQUADRE ─────────
// ───────── DISCENTI del corso (con loro si compongono gli equipaggi dei Mega Code) ─────────
async function tDiscenti() {
  if (!ev) { $('#app').innerHTML = selettoreEvento() + '<div class="card">Crea prima un corso.</div>'; legaSelettore(); return; }
  const D = await api(`/eventi/${ev.id}/discenti`), eCorso = ev.tipo === 'corso';
  const corso = (eventi || []).find((x) => x.id === D.corso_id);
  let trovati = [], qtxt = '';
  const disegna = () => {
    $('#app').innerHTML = selettoreEvento() + `<div class="card"><h3>Discenti${corso ? ' · ' + esc(corso.nome) : ''} (${D.discenti.length})</h3>
      ${eCorso ? '' : D.corso_id ? `<p class="nota">I discenti sono quelli del corso «${esc(corso?.nome || '')}». Per aggiungerne o toglierne scegli il corso nel selettore qui sopra.</p>` : '<p class="nota">Questo evento non è collegato a nessun corso: scegli il corso nei dati dell\'evento.</p>'}
      <table>${D.discenti.map((d) => `<tr><td>${esc(d.cognome)} ${esc(d.nome)}<br><small>${esc(d.comitato || '—')}${d.provincia ? ' (' + esc(d.provincia) + ')' : ''}</small></td><td>${eCorso ? `<button class="x p dx" data-p="${d.partecipante_id}">Togli</button>` : ''}</td></tr>`).join('') || '<tr><td><em>Nessun discente.</em></td></tr>'}</table>
      ${eCorso ? `<div style="margin-top:10px"><label>Aggiungi discente</label><input id="dq" value="${esc(qtxt)}" placeholder="cognome, nome, comitato o codice fiscale" autocomplete="off">
        <div>${trovati.filter((p) => !D.discenti.some((d) => d.partecipante_id === p.id)).slice(0, 8).map((p) => `<button class="s p da" data-id="${p.id}" style="display:block;width:100%;text-align:left;margin:3px 0">${esc(p.cognome)} ${esc(p.nome)} · ${esc(p.comitato || '—')}${(p.qualifiche || []).includes('discente_tssa') ? ' <span class="tag">discente TSSA</span>' : ''}</button>`).join('') || (qtxt.trim().length >= 2 ? '<small>Nessuna persona trovata: deve prima essere registrata in Anagrafiche.</small>' : '')}</div></div>` : ''}</div>`;
    legaSelettore();
    document.querySelectorAll('.dx').forEach((b) => { b.onclick = () => { if (confirm('Togliere il discente dal corso? Esce anche dagli equipaggi dei Mega Code.')) fai(() => api(`/eventi/${ev.id}/discenti/${b.dataset.p}`, { method: 'DELETE' }), 'Discente tolto'); }; });
    document.querySelectorAll('.da').forEach((b) => { b.onclick = () => fai(() => api(`/eventi/${ev.id}/discenti`, { body: { partecipante_id: b.dataset.id } }), 'Discente aggiunto'); });
    if ($('#dq')) { let t; $('#dq').oninput = (e) => { qtxt = e.target.value; clearTimeout(t); t = setTimeout(async () => { trovati = qtxt.trim().length >= 2 ? await api('/persone?q=' + encodeURIComponent(qtxt.trim())).catch(() => []) : []; const pos = $('#dq').selectionStart; disegna(); $('#dq').focus(); $('#dq').setSelectionRange(pos, pos); }, 300); }; }
  };
  disegna();
}

async function tSquadre() {
  if (!ev) { $('#app').innerHTML = selettoreEvento() + '<div class="card">Crea prima un evento.</div>'; return; }
  const sq = await api(`/eventi/${ev.id}/squadre`);
  $('#app').innerHTML = selettoreEvento() + `<div class="card"><h3>Squadre (${sq.filter((s) => s.attiva).length} attive)</h3>
    <table><tr><th>N.</th><th>Squadra</th><th>Comitato</th><th></th><th></th></tr>${sq.map((s) => `<tr><td>${s.numero}</td><td><input data-id="${s.id}" class="nm" value="${esc(s.nome)}"></td>
      <td><input data-id="${s.id}" class="cm" placeholder="comitato" value="${esc(s.comitato || '')}"></td>
      <td><span class="tag ${s.attiva ? 'ok' : 'no'}">${s.attiva ? 'attiva' : 'disattivata'}</span></td>
      <td style="white-space:nowrap"><button class="s p mb" data-sq="${s.id}" data-n="${esc(s.nome)}">Componenti…</button>
        <button class="s p tg" data-sq="${s.id}" data-a="${s.attiva}">${s.attiva ? 'Disattiva' : 'Riattiva'}</button></td></tr>`).join('')}</table>
    <p class="nota">Le squadre non si cancellano: si disattivano, così il numero non viene mai riusato e le valutazioni restano.</p></div>
    <div class="card"><h3>Nuova squadra</h3><div class="riga"><input id="ns" placeholder="Nome squadra"><input id="ns_c" placeholder="Comitato"><div class="stretto"><button class="b" id="ns_ok">Aggiungi</button></div></div></div>`;
  legaSelettore();
  document.querySelectorAll('.nm').forEach((i) => { i.onchange = () => fai(() => api(`/squadre/${i.dataset.id}`, { method: 'PATCH', body: { nome: i.value } }), 'Nome aggiornato'); });
  document.querySelectorAll('.cm, #ns_c').forEach((i) => legaComitato(i));
  document.querySelectorAll('.cm').forEach((i) => { i.onchange = () => fai(() => api(`/squadre/${i.dataset.id}`, { method: 'PATCH', body: { comitato: i.value } }), 'Comitato aggiornato'); });
  document.querySelectorAll('.tg').forEach((b) => { b.onclick = () => fai(() => api(`/squadre/${b.dataset.sq}`, { method: 'PATCH', body: { attiva: b.dataset.a !== 'true' } })); });
  document.querySelectorAll('.mb').forEach((b) => { b.onclick = () => apriComponenti(b.dataset.sq, b.dataset.n); });
  $('#ns_ok').onclick = () => { const n = $('#ns').value.trim(); if (n) fai(() => api(`/eventi/${ev.id}/squadre`, { body: { nome: n, comitato: $('#ns_c').value.trim() } }), 'Squadra aggiunta'); };
}

const RUOLI_MEGACODE = [['team leader', 'Team Leader'], ['autista', 'Autista'], ['barelliere', 'Barelliere']];
const RUOLI_SQUADRA = [['capo squadra', 'Team leader'], ['componente', 'Soccorritore'], ['accompagnatore', 'Accompagnatore'], ['fotografo', 'Fotografo']];
async function apriComponenti(squadraId, nomeSquadra) {
  const daCorso = ev && ev.tipo === 'megacode' && ev.corso_id;   // equipaggio di Mega Code: solo i discenti del corso
  const [membri, quals, discCorso] = await Promise.all([api(`/squadre/${squadraId}/membri`), api('/qualifiche').catch(() => []), daCorso ? api(`/eventi/${ev.id}/discenti`).then((r) => r.discenti.map((d) => ({ ...d, id: d.partecipante_id }))).catch(() => []) : Promise.resolve(null)]);
  const trainer = new Set(quals.filter((q) => q.ambito).map((q) => q.codice));
  const nomiQ = Object.fromEntries(quals.map((q) => [q.codice, q.nome]));
  const avvisoTrainer = (qs) => { const t = (qs || []).filter((q) => trainer.has(q)); return t.length ? `<span class="tag no" title="Per regolamento i trainer non gareggiano">qualifica da trainer: ${t.map((x) => esc(nomiQ[x] || x)).join(', ')}</span>` : ''; };
  let lista = membri.map((m) => ({ partecipante_id: m.partecipante_id, ruolo: m.ruolo || '', cognome: m.cognome, nome: m.nome, comitato: m.comitato, provincia: m.provincia, qualifiche: m.qualifiche || [] }));
  const RUOLI = discCorso ? RUOLI_MEGACODE : RUOLI_SQUADRA;
  let trovati = [], qtxt = '';
  const disegna = () => {
    $('#dlg').innerHTML = `<h3>Componenti · ${esc(nomeSquadra)}</h3>
      ${discCorso ? '<p class="nota">L\'equipaggio si compone dai discenti del corso (tab Discenti). Scegli il ruolo di ciascuno: Autista, Team Leader e Barelliere (i barellieri possono essere più di uno).</p>' : '<p class="nota">Cerca tra le persone già registrate (per cognome, nome, comitato o codice fiscale) e scegli il ruolo nella squadra. I componenti possono appartenere a comitati diversi.</p>'}
      <table>${lista.length ? lista.map((m, i) => `<tr><td>${esc(m.cognome)} ${esc(m.nome)}<br><small>${esc(m.comitato || '—')}${m.provincia ? ' (' + esc(m.provincia) + ')' : ''}</small> ${avvisoTrainer(m.qualifiche)}</td>
        <td><select class="mr" data-i="${i}">${RUOLI.map(([v, t]) => `<option value="${v}" ${m.ruolo === v ? 'selected' : ''}>${t}</option>`).join('')}${m.ruolo && !RUOLI.some(([v]) => v === m.ruolo) ? `<option selected>${esc(m.ruolo)}</option>` : ''}${m.ruolo ? '' : '<option value="" selected>— ruolo —</option>'}</select></td><td><button class="x p mx" data-i="${i}">✕</button></td></tr>`).join('') : '<tr><td><em>Nessun componente</em></td></tr>'}</table>
      <div style="margin-top:10px"><label>Aggiungi ${discCorso ? 'discente' : 'persona'}</label>${discCorso ? '' : `<input id="mq" value="${esc(qtxt)}" placeholder="cognome, nome, comitato o codice fiscale" autocomplete="off">`}
        <div id="mr_l">${(discCorso ? discCorso : trovati).filter((p) => !lista.some((m) => m.partecipante_id === p.id)).slice(0, discCorso ? 60 : 8).map((p) => `<button class="s p ma" data-id="${p.id}" style="display:block;width:100%;text-align:left;margin:3px 0">${esc(p.cognome)} ${esc(p.nome)} · ${esc(p.comitato || '—')} ${avvisoTrainer(p.qualifiche)}</button>`).join('') || (discCorso ? '<small>Nessun discente disponibile: aggiungili al corso dal tab Discenti.</small>' : qtxt.trim().length >= 2 ? '<small>Nessuna persona trovata: deve prima registrarsi o essere inserita in anagrafica.</small>' : '')}</div></div>
      <p><button class="b" id="mps">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`;
    document.querySelectorAll('#dlg .mr').forEach((i) => { i.onchange = () => { lista[i.dataset.i].ruolo = i.value; }; });
    document.querySelectorAll('#dlg .mx').forEach((b) => { b.onclick = () => { lista.splice(Number(b.dataset.i), 1); disegna(); }; });
    document.querySelectorAll('#dlg .ma').forEach((b) => { b.onclick = () => { const p = (discCorso || trovati).find((x) => x.id === b.dataset.id); lista.push({ partecipante_id: p.id, ruolo: discCorso ? '' : 'componente', cognome: p.cognome, nome: p.nome, comitato: p.comitato, provincia: p.provincia, qualifiche: p.qualifiche || [] }); trovati = []; qtxt = ''; disegna(); }; });
    if ($('#mq')) { let t; $('#mq').oninput = (e) => { qtxt = e.target.value; clearTimeout(t); t = setTimeout(async () => { trovati = qtxt.trim().length >= 2 ? await api('/persone?q=' + encodeURIComponent(qtxt.trim())).catch(() => []) : []; const pos = $('#mq').selectionStart; disegna(); $('#mq').focus(); $('#mq').setSelectionRange(pos, pos); }, 300); }; }
    $('#mps').onclick = () => { const body = { membri: lista.map((m) => ({ partecipante_id: m.partecipante_id, ruolo: (m.ruolo || '').trim() || null })) }; chiudi();
      fai(() => api(`/squadre/${squadraId}/membri`, { method: 'PUT', body }), 'Componenti salvati'); };
  };
  equipaggi($('#dlg')); $('#dlg').showModal(); disegna();
}

// ───────── PERSONE (anagrafica) ─────────
const RUOLI_GARA = { accompagnatore: 'accompagnatore', simulatore: 'simulatore', truccatore: 'truccatore', partecipante_leader: 'capo squadra', partecipante_membro: 'componente', giudice: 'giudice', giudice_master: 'giudice master', allenatore: 'allenatore', fotografo: 'fotografo', supporter: 'supporter', altro: 'altro' };
async function tComitati() {
  const adm = admin();   // l'elenco ufficiale decide la regione di persone ed eventi: lo modifica solo l'amministratore, gli altri lo consultano
  const [lista, daRic] = await Promise.all([api('/comitati'), adm ? api('/comitati/da-ricondurre') : []]);
  const opz = lista.map((c) => `<option value="${c.id}">${esc(c.nome)}${c.provincia ? ' (' + esc(c.provincia) + ')' : ''}</option>`).join('');
  $('#app').innerHTML = `${daRic.length ? `<div class="card"><h3>Nomi da correggere (${daRic.length})</h3><p class="nota">Scritti a mano e diversi dall'elenco. Scegli il comitato giusto: tutti i dati si aggiornano e quella scrittura viene riconosciuta in futuro.</p>
      <table>${daRic.map((d, i) => `<tr><td><b>${esc(d.testo)}</b><br><small>${d.n} volte</small></td><td>
        ${d.suggerimenti.map((s) => `<button class="s p rc" data-i="${i}" data-c="${s.id}">${esc(s.nome)}</button>`).join(' ')}
        <select class="rs" data-i="${i}"><option value="">altro comitato…</option>${opz}</select></td></tr>`).join('')}</table></div>` : (!adm ? '<div class="card"><p class="nota">L\'elenco dei comitati lo aggiorna un amministratore: se manca un comitato o un nome è sbagliato, segnalalo.</p></div>' : lista.length ? '<div class="card">Nessun nome da correggere: tutte le anagrafiche usano i nomi dell\'elenco.</div>' : '')}
    <div class="card" ${adm ? '' : 'hidden'}><h3>Aggiungi o importa</h3><div class="riga"><div style="flex:2"><label>Comitato</label><input id="c_n"></div><div><label>Prov.</label><input id="c_p" maxlength="2"></div><div><label>Regione</label><input id="c_r"></div></div>
      <div class="riga"><div><label>Unità territoriali (separate da virgola; vuoto = una sola, col nome del comitato)</label><input id="c_u"></div><div class="stretto"><button class="b" id="c_ok">Aggiungi</button></div></div>
      <details><summary>Importa un elenco</summary><p class="nota">Una riga per comitato: <code>nome;provincia;regione;unità1|unità2</code> (si può incollare anche da Excel). Chi esiste già viene aggiornato.</p>
      <textarea id="c_t" rows="6" placeholder="Prignano sulla Secchia;MO;Emilia-Romagna;Prignano|Pavullo"></textarea><p><button class="b" id="c_imp">Importa</button></p></details></div>
    <div class="card"><h3>Elenco (<span id="c_n">${lista.length}</span>)</h3><input id="c_q" placeholder="Cerca per nome, provincia o regione" autocomplete="off">
      <table id="c_tab">${lista.map((c) => `<tr data-k="${esc((c.nome + ' ' + (c.provincia || '') + ' ' + (c.regione || '') + ' ' + c.alias.join(' ')).toLowerCase())}"><td><b>${esc(c.nome)}</b> <small>${esc(c.provincia || '')} ${esc(c.regione || '')}</small><br><small>${c.unita.length ? esc(c.unita.join(', ')) : 'unità: ' + esc(c.nome)}${c.alias.length ? ' · alias: ' + esc(c.alias.join(', ')) : ''}</small></td>
        <td>${adm ? `<button class="s p ce" data-id="${c.id}">Modifica</button> <button class="x p cd" data-id="${c.id}">Elimina</button>` : ''}</td></tr>`).join('') || '<tr><td>Elenco vuoto: importa i comitati qui sopra.</td></tr>'}</table></div>`;
  const ricondurci = (i, id) => { if (id) fai(async () => { const r = await api('/comitati/ricondurre', { body: { da: daRic[i].testo, comitatoId: id } }); flash(r.aggiornate + ' voci aggiornate'); }); };
  document.querySelectorAll('.rc').forEach((b) => { b.onclick = () => ricondurci(Number(b.dataset.i), b.dataset.c); });
  document.querySelectorAll('.rs').forEach((s) => { s.onchange = () => ricondurci(Number(s.dataset.i), s.value); });
  $('#c_ok').onclick = () => { const nome = $('#c_n').value.trim(); if (!nome) return flash('Scrivi il nome del comitato', false);
    fai(() => api('/comitati', { body: { nome, provincia: $('#c_p').value, regione: $('#c_r').value, unita: $('#c_u').value.split(',') } }), 'Comitato aggiunto'); };
  $('#c_imp').onclick = () => { if (!$('#c_t').value.trim()) return flash('Incolla prima le righe da importare', false);
    fai(async () => { const r = await api('/comitati/importa', { body: { testo: $('#c_t').value } }); flash(r.importati + ' comitati importati'); }); };
  $('#c_q').oninput = () => { const q = $('#c_q').value.trim().toLowerCase(); document.querySelectorAll('#c_tab tr').forEach((r) => { r.hidden = !!q && !(r.dataset.k || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q.normalize('NFD').replace(/[\u0300-\u036f]/g, '')); }); $('#c_n').textContent = q ? document.querySelectorAll('#c_tab tr:not([hidden])').length + ' di ' + lista.length : lista.length; };
  document.querySelectorAll('.cd').forEach((b) => { b.onclick = () => { if (confirm('Eliminare il comitato dall\'elenco? Le anagrafiche che lo usano restano com\'è.')) fai(() => api('/comitati/' + b.dataset.id, { method: 'DELETE' }), 'Comitato eliminato'); }; });
  document.querySelectorAll('.ce').forEach((b) => { b.onclick = () => { const c = lista.find((x) => x.id === b.dataset.id);
    dlg(`<h3>Modifica comitato</h3><div class="griglia"><div><label>Nome</label><input id="m_n" value="${esc(c.nome)}"></div><div><label>Prov.</label><input id="m_p" maxlength="2" value="${esc(c.provincia || '')}"></div><div><label>Regione</label><input id="m_r" value="${esc(c.regione || '')}"></div></div>
      <label>Unità territoriali (virgola)</label><input id="m_u" value="${esc(c.unita.join(', '))}"><label>Altri modi di scriverlo (virgola)</label><input id="m_a" value="${esc(c.alias.join(', '))}">
      <p class="nota">Se cambi il nome, si aggiorna anche nelle anagrafiche e nelle squadre.</p><p><button class="b" id="m_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
    $('#m_ok').onclick = () => { const body = { nome: $('#m_n').value, provincia: $('#m_p').value, regione: $('#m_r').value, unita: $('#m_u').value.split(','), alias: $('#m_a').value.split(',') }; chiudi();
      fai(() => api('/comitati/' + c.id, { method: 'PATCH', body }), 'Comitato salvato'); }; }; });
}

const pAperte = new Set();
async function tPersone() {
  const q = (cache.qPersone || '').trim();
  const [lista, ruoliR, quals, gruppi] = await Promise.all([api('/persone' + (q ? '?q=' + encodeURIComponent(q) : '')), admin() ? api('/ruoli') : Promise.resolve({ ruoli: [] }), api('/qualifiche'), admin() ? api('/gruppi') : Promise.resolve([])]);
  const ruoli = ruoliR.ruoli; QUALIFICHE = Object.fromEntries(quals.map((q) => [q.codice, q.nome]));
  const gestioneDi = (x) => x.utente_id && [x.ruolo_codice, ...(x.ruoli_extra || []), ...(x.gruppi || []).flatMap((g) => (gruppi.find((y) => y.codice === g) || { ruoli: [] }).ruoli)].some((c) => ((ruoli.find((r) => r.codice === c) || { aree: [] }).aree || []).length);
  const vista = { accesso: (x) => x.utente_id, gestione: gestioneDi, admin: (x) => x.admin_utente }[cache.filtroPers] ? lista.filter({ accesso: (x) => x.utente_id, gestione: gestioneDi, admin: (x) => x.admin_utente }[cache.filtroPers]) : lista;
  $('#app').innerHTML = `<div class="card"><h3>Persone (${vista.length}${lista.length === 500 ? '+' : ''})</h3>
    <div class="riga"><input id="pq" placeholder="Cerca per cognome, nome, comitato, codice fiscale" value="${esc(q)}"><div class="stretto"><button class="s" id="pqc">Cerca</button> <button class="b" id="pn">Nuova persona</button></div></div>
    ${admin() ? `<div class="riga" style="margin:6px 0"><div><label>Mostra</label><select id="p_fil">${[['', 'Tutte le persone'], ['accesso', 'Solo con accesso al sito'], ['gestione', 'Solo con ruolo organizzativo'], ['admin', 'Solo admin']].map(([v, t]) => `<option value="${v}" ${(cache.filtroPers || '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>` : ''}
    <div class="pers-l">${vista.map((p) => {
      const aperta = pAperte.has(p.id), nomeRuolo = (c) => (ruoli.find((r) => r.codice === c) || {}).nome || c;
      const accesso = !p.utente_id ? '' : p.admin_utente ? '<span class="tag no">admin</span>' : `<span class="tag ok">accesso</span>${gestioneDi(p) ? '<span class="tag" title="Ha un ruolo organizzativo: entra nella Gestione">gestione</span>' : ''}`;
      const dato = (et, v) => (v ? `<div><small>${et}</small><br>${esc(v)}</div>` : '');
      return `<div class="pers ${aperta ? 'ap' : ''}" data-id="${p.id}"><div class="pers-r"><button class="sc-t pt" data-id="${p.id}" aria-expanded="${aperta}" aria-label="Dettaglio">${aperta ? '▾' : '▸'}</button>
        <b class="pn">${esc(p.cognome)} ${esc(p.nome)}<small class="pe-m">${esc(p.email || 'senza email')}</small></b><span class="pc">${esc(p.comitato || '')}</span><span class="pa">${accesso}</span></div>
        ${aperta ? `<div class="pers-d"><div class="pers-g">${dato('Data di nascita', dataIt(p.data_nascita))}${dato('Provincia', p.provincia)}${dato('Email', p.email)}${dato('Codice fiscale', p.codice_fiscale || (p.ha_cf ? 'registrato' : ''))}${dato('Ruolo in gara', p.ruolo_gara ? (RUOLI_GARA[p.ruolo_gara] || p.ruolo_gara) : '')}${dato('Squadre', p.squadre ? String(p.squadre) : '')}</div>
          ${(p.qualifiche || []).length ? `<p class="pers-q"><small>Qualifiche</small><br>${p.qualifiche.map((q) => `<span class="tag">${esc(QUALIFICHE[q] || q)}</span>`).join('')}</p>` : ''}
          ${p.utente_id && (p.ruoli_extra || []).length ? `<p class="pers-q"><small>Ruoli aggiuntivi</small><br>${p.ruoli_extra.map((c) => `<span class="tag">${esc(nomeRuolo(c))}</span>`).join('')}</p>` : ''}
          ${admin() && p.utente_id ? `<div class="acc-box"><small>Ruoli</small>${[p.ruolo_codice, ...(p.ruoli_extra || [])].filter(Boolean).map((c) => `<span class="tag ok">${esc(nomeRuolo(c))}</span>`).join('')}${(p.gruppi || []).map((g) => `<span class="tag">gruppo: ${esc((gruppi.find((x) => x.codice === g) || {}).nome || g)}</span>`).join('')}</div>` : ''}
          ${admin() ? `<div class="acc-box"><small>Accesso al sito</small><br>${p.utente_id ? `<span class="tag ${p.accesso_attivo ? 'ok' : 'no'}">${p.accesso_attivo ? 'attivo' : 'disattivato'}</span> <span class="tag ${p.accesso_mfa ? 'ok' : ''}">MFA ${p.accesso_mfa ? 'sì' : 'no'}</span>
            <button class="s p pw2" data-u="${p.utente_id}">Password</button> ${p.accesso_mfa ? `<button class="x p mfr2" data-u="${p.utente_id}">Reset MFA</button> ` : ''}<button class="s p at2" data-u="${p.utente_id}" data-a="${p.accesso_attivo}">${p.accesso_attivo ? 'Disattiva' : 'Riattiva'}</button>
            <select class="ug2" data-u="${p.utente_id}" title="Gara a cui è legato (vuoto: la gara attiva)"><option value="">gara attiva</option>${eventi.map((e) => `<option value="${e.id}" ${e.id === p.accesso_evento ? 'selected' : ''}>${esc(e.nome)}</option>`).join('')}</select>` : '<em>nessun accesso</em> (serve l\'email in anagrafica)'}</div>` : ''}
          <div class="sez-a">${admin() ? `<button class="s p pr" data-id="${p.id}">${p.utente_id ? 'Ruoli…' : 'Dai accesso…'}</button>` : ''}<button class="s p pe" data-id="${p.id}">Modifica</button><button class="x p pd" data-id="${p.id}">Elimina</button></div></div>` : ''}</div>`; }).join('') || '<p><em>Nessuna persona.</em></p>'}</div>
    <p class="nota">Dati personali: visibili solo a organizzazione e admin. Codice fiscale, email e data di nascita sono facoltativi.</p></div>`;
  const cerca = () => { cache.qPersone = $('#pq').value; render(); };
  if ($('#p_fil')) $('#p_fil').onchange = () => { cache.filtroPers = $('#p_fil').value; render(); };
  document.querySelectorAll('.pw2').forEach((b) => { b.onclick = () => { const x = prompt('Nuova password (min. 8 caratteri):'); if (x) fai(() => api(`/utenti/${b.dataset.u}`, { method: 'PATCH', body: { password: x } }), 'Password cambiata'); }; });
  document.querySelectorAll('.mfr2').forEach((b) => { b.onclick = () => { if (confirm('Azzerare la MFA? Al prossimo accesso dovrà rifare la configurazione.')) fai(() => api(`/utenti/${b.dataset.u}/mfa-reset`, { body: {} }), 'MFA azzerata'); }; });
  document.querySelectorAll('.at2').forEach((b) => { b.onclick = () => fai(() => api(`/utenti/${b.dataset.u}`, { method: 'PATCH', body: { attivo: b.dataset.a !== 'true' } }), 'Accesso aggiornato'); });
  document.querySelectorAll('.ug2').forEach((c) => { c.onchange = () => fai(() => api(`/utenti/${c.dataset.u}`, { method: 'PATCH', body: { evento_id: c.value || null } }), 'Gara assegnata'); });
  $('#pqc').onclick = cerca; $('#pq').onkeydown = (e) => { if (e.key === 'Enter') cerca(); };
  $('#pn').onclick = () => formPersona(null);
  document.querySelectorAll('.pers-r').forEach((r) => { r.style.cursor = 'pointer'; r.onclick = (e) => { if (e.target.closest('.pr,.pe,.pd')) return; const id = r.closest('.pers').dataset.id; pAperte.has(id) ? pAperte.delete(id) : pAperte.add(id); tPersone(); }; });
  document.querySelectorAll('.pr').forEach((c) => { c.onclick = () => formRuoli(lista.find((p) => p.id === c.dataset.id), ruoli, gruppi); });
  document.querySelectorAll('.pe').forEach((b) => { b.onclick = () => formPersona(lista.find((p) => p.id === b.dataset.id)); });
  document.querySelectorAll('.pd').forEach((b) => { b.onclick = () => { if (confirm('Eliminare la persona dall\'anagrafica? Se ha un accesso al sito, viene eliminato anche quello.')) fai(() => api(`/persone/${b.dataset.id}`, { method: 'DELETE' }), 'Persona eliminata'); }; });
}
const FAMIGLIE_Q = [['Formazione', ['capo_monitore', 'formatore_ms', 'formatore_tssa', 'istruttore_du', 'trainer_ms', 'trainer_tssa', 'monitore']], ['Gara e scene', ['giudice', 'giudice_master', 'simulatore', 'truccatore']], ['Mega Code e retraining TSSA', ['operatore_tssa', 'discente_tssa']], ['Altre', []]];
let QUALIFICHE = {};   // codice → nome, caricato da /api/qualifiche
function formRuoli(p, ruoli, gruppi = []) {
  const miei = new Set([p.ruolo_codice, ...(p.ruoli_extra || [])].filter(Boolean)), mieiG = new Set(p.gruppi || []);
  if (!p.utente_id) miei.clear();
  const base = ruoli.filter((r) => r.sistema), altri = ruoli.filter((r) => !r.sistema);
  const daQual = (r) => r.codice in QUALIFICHE;   // alcuni ruoli (giudice master, istruttore…) derivano dalle qualifiche della persona: si cambiano da «Modifica»
  const ck = (r) => daQual(r) ? `<label class="ar" title="Deriva dalla qualifica: si assegna da Modifica, Qualifiche"><input type="checkbox" class="r_q" disabled ${miei.has(r.codice) ? 'checked' : ''}> ${esc(r.nome)} <small>(da qualifica)</small></label>` : `<label class="ar"><input type="checkbox" class="r_x" value="${r.codice}" ${miei.has(r.codice) ? 'checked' : ''}> ${esc(r.nome)}</label>`;
  dlg(`<h3>Ruoli di ${esc(p.cognome)} ${esc(p.nome)}</h3>
    <p class="nota">Spunta tutti i ruoli che la persona ha: i permessi sono la somma di tutti. ${p.utente_id ? '' : 'La persona non ha ancora un accesso: sarà creato con l\'email in anagrafica. '}I ruoli in grigio derivano dalle <b>qualifiche</b> della persona (Modifica, Qualifiche) e non si spuntano da qui. Direzione gara e logistica si assegnano gara per gara, nello «Staff della gara».</p>
    <label>Ruoli</label><div class="aree">${[...base, ...altri].map(ck).join('')}</div>
    ${gruppi.length ? `<label>Gruppi di ruoli</label><div class="aree">${gruppi.map((g) => `<label class="ar" title="${esc(g.ruoli.join(', '))}"><input type="checkbox" class="r_g" value="${g.codice}" ${mieiG.has(g.codice) ? 'checked' : ''}> ${esc(g.nome)} <small>(${g.ruoli.length} ruoli)</small></label>`).join('')}</div>` : ''}
    <label class="ar"><input type="checkbox" id="r_ad" ${p.admin_utente ? 'checked' : ''}> Amministratore</label>
    <label class="ar"><input type="checkbox" id="r_pe" ${p.per_evento ? 'checked' : ''}> Organizzazione solo per le gare a cui è iscritto come «Organizzazione» (Segreteria)</label>
    <p><button class="b" id="r_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
  $('#r_ok').onclick = () => {
    const body = { ruoli: [...document.querySelectorAll('.r_x')].filter((i) => i.checked).map((i) => i.value), admin: $('#r_ad').checked, per_evento: $('#r_pe').checked };
    const g = [...document.querySelectorAll('.r_g')].filter((i) => i.checked).map((i) => i.value), haG = document.querySelectorAll('.r_g').length > 0;
    chiudi(); fai(async () => { const r = await api(`/persone/${p.id}/accesso`, { body }); if (haG) await api(`/persone/${p.id}/gruppi`, { method: 'PUT', body: { gruppi: g } }); return r; }, 'Ruoli salvati');
  };
}
function formPersona(p) {
  const f = (id, et, v = '', tipo = 'text', extra = '') => `<div><label>${et}</label><input id="${id}" type="${tipo}" value="${esc(v)}" ${extra}></div>`;
  dlg(`<h3>${p ? 'Modifica' : 'Nuova'} persona</h3><div class="griglia">
    ${f('f_cog', 'Cognome *', p?.cognome)}${f('f_nom', 'Nome *', p?.nome)}${f('f_dn', 'Data di nascita', p?.data_nascita, 'date')}
    ${f('f_cf', admin() ? 'Codice fiscale (facoltativo)' : 'Codice fiscale (facoltativo, non leggibile dopo il salvataggio)', p?.codice_fiscale, 'text', `maxlength="16" ${p?.ha_cf && !admin() ? 'placeholder="già registrato"' : ''}`)}${f('f_em', 'Email (sarà anche il login)', p?.email, 'email')}
    ${f('f_cm', 'Comitato di appartenenza', p?.comitato)}${f('f_pr', 'Provincia (sigla)', p?.provincia, 'text', 'maxlength="2"')}
    <div><label>Unità territoriale</label><select id="f_un"><option>${esc(p?.unita || p?.comitato || '')}</option></select></div></div>
    <label>Qualifiche <small>(per formazione e scena danno anche il ruolo corrispondente sul sito, se la persona ha un accesso)</small></label>${FAMIGLIE_Q.map(([fn, codici]) => { const el = Object.entries(QUALIFICHE).filter(([k]) => codici.includes(k) || (fn === 'Altre' && !FAMIGLIE_Q.some((f) => f[1].includes(k)))); return el.length ? `<p class="nota" style="margin:6px 0 2px"><b>${fn}</b></p><div class="aree">${el.map(([k, n]) => `<label class="ar"><input type="checkbox" class="f_q" value="${k}" ${(p?.qualifiche || []).includes(k) ? 'checked' : ''}> ${n}</label>`).join('')}</div>` : ''; }).join('')}
    <label>Note</label><textarea id="f_no" rows="2">${esc(p?.note || '')}</textarea>
    <p><button class="b" id="f_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
  legaComitato($('#f_cm'), { provincia: $('#f_pr'), unita: $('#f_un') });
  $('#f_ok').onclick = () => {
    const body = { cognome: $('#f_cog').value, nome: $('#f_nom').value, data_nascita: $('#f_dn').value || null, email: $('#f_em').value,
      comitato: $('#f_cm').value, provincia: $('#f_pr').value, unita: $('#f_un').value, note: $('#f_no').value };
    if (admin() || $('#f_cf').value.trim()) body.codice_fiscale = $('#f_cf').value;     // chi non è admin non vede il codice: lo manda solo se lo scrive
    if (!body.cognome.trim() || !body.nome.trim()) return alert('Cognome e nome sono obbligatori');
    const qualifiche = [...document.querySelectorAll('.f_q')].filter((i) => i.checked).map((i) => i.value);
    chiudi();
    fai(async () => { const r = p ? await api(`/persone/${p.id}`, { method: 'PATCH', body }) : await api('/persone', { body }); await api(`/persone/${r.id}/qualifiche`, { method: 'PUT', body: { qualifiche } }); return r; }, 'Persona salvata');
  };
}

// ───────── SCENE E SCHEDE ─────────
const scAperte = new Set();
async function tScene() {
  if (!ev) { $('#app').innerHTML = selettoreEvento() + '<div class="card">Crea prima un evento.</div>'; return; }
  const [scene, pat, ass, mas, macro, canov] = await Promise.all([api(`/eventi/${ev.id}/scene`), api('/libreria/patologie'), api(`/eventi/${ev.id}/assegnazioni`), api(`/eventi/${ev.id}/master`), api('/libreria/macro'), api('/canovacci').catch(() => [])]);
  const inAppr = Object.fromEntries((await api('/promozioni').catch(() => [])).filter((x) => x.stato === 'in_attesa').map((x) => [x.scena_id, x.id]));
  const verEv = ev.tipo === 'olimpiadi' ? 'olimpiadi' : ev.tipo === 'megacode' ? 'megacode' : 'gara';
  const scaleLib = await api('/libreria/scale');
  const tutte = localStorage.getItem('schedeTutte') === '1', tipoOk = TIPOLOGIE_EVENTO[ev.tipo] || ['gara'];
  const patEv = tutte ? pat : pat.filter((p) => tipologieDi(p).some((t) => tipoOk.includes(t)));
  const optCan = (s) => `<option value="">— nessuno —</option>${[...canov].filter((c) => c.versione === verEv || c.id === s.canovaccio_id).sort((a, b) => a.codice.localeCompare(b.codice)).map((c) => `<option value="${c.id}" ${s.canovaccio_id === c.id ? 'selected' : ''}>${esc(c.codice)} · ${esc(c.titolo)} ${c.versione === verEv ? '' : ' (' + (c.versione === 'olimpiadi' ? 'Olimpiadi' : 'Gara') + ')'}</option>`).join('')}`;
  const schede = {};
  for (const s of scene) for (const k of s.schede || []) schede[k.id] = (await api(`/schede/${k.id}`));
  cache = { schede, giudici: null, macro, scale: scaleLib, pat, tipiCorso: cache.tipiCorso };
  const nomiAss = (id) => ass.filter((a) => a.scheda_id === id).map((a) => esc(a.nome)).join(', ') || '<em>nessuno</em>';
  $('#app').innerHTML = selettoreEvento() + (canov.length && scene.some((x) => !x.canovaccio_id) ? `<div class="card"><p>Ci sono ${canov.filter((c) => c.versione === verEv).length} canovacci ${verEv === 'olimpiadi' ? 'delle Olimpiadi' : verEv === 'megacode' ? 'degli scenari Mega Code' : 'delle gare'} in libreria. <button class="b" id="cv_auto">Collega i canovacci alle scene (stessa lettera)</button></p></div>` : '') + (!canov.length ? `<div class="card"><p class="nota">Nessun canovaccio caricato: importali da <strong>Importa → Importa canovacci (.docx)</strong>, poi qui potrai collegarli alle scene.</p></div>` : '') + '<div class="navbar">' + (scene.length > 1 ? '<button id="sc_apri">Apri tutte</button><button id="sc_chiudi">Chiudi tutte</button>' : '') + `<label style="display:inline-flex;gap:6px;align-items:center;font-size:14px"><input type="checkbox" id="sc_tutte" style="width:auto" ${tutte ? 'checked' : ''}> Mostra anche le schede di altre tipologie</label></div>` + scene.map((s) => `<div class="card scena ${s.sosta ? 'sosta' : ''}" data-id="${s.id}"><div class="sc-testa"><button class="sc-t" data-id="${s.id}" aria-expanded="${scAperte.has(s.id)}" title="Apri o chiudi">${scAperte.has(s.id) ? '▾' : '▸'}</button><h3>${s.sosta ? 'Sosta' : 'Scena'} ${esc(s.codice)} · <input class="t_sc" data-id="${s.id}" value="${esc(s.titolo)}" style="width:auto;min-width:240px"></h3>
    <small class="sc-sint">${s.sosta ? 'sosta · senza schede' : (s.schede || []).length + ' schede · master: ' + (mas.filter((m) => m.scena_id === s.id).map((m) => esc(m.nome)).join(', ') || 'nessuno')}</small></div><div class="sc-corpo" ${scAperte.has(s.id) ? '' : 'hidden'}>
    <p>Giudice master: <strong>${mas.filter((m) => m.scena_id === s.id).map((m) => esc(m.nome)).join(', ') || '<em>nessuno</em>'}</strong> <button class="s p mas-b" data-id="${s.id}">Giudice master…</button></p>
    <div class="riga"><div style="flex:3"><label>Indirizzo della scena (per la mappa)</label><input class="s_ind" data-id="${s.id}" value="${esc(s.indirizzo || '')}" placeholder="Via Roma 1, Piacenza"></div>
      <div><label>Latitudine</label><input class="s_lat" data-id="${s.id}" value="${s.lat ?? ''}" placeholder="45.0526"></div><div><label>Longitudine</label><input class="s_lng" data-id="${s.id}" value="${s.lng ?? ''}" placeholder="9.6930"></div>
      <div class="stretto"><button class="s p s_pos" data-id="${s.id}">Salva posizione</button></div></div>
    ${true ? `<div class="riga"><div style="flex:3"><label>Canovaccio (descrizione, pazienti e materiale della scena)</label><select class="s_cv" data-id="${s.id}">${optCan(s)}</select></div>
      <div class="stretto sez-a"><button class="s p cv_apri" data-id="${s.id}" ${s.canovaccio_id ? '' : 'disabled'}>Apri canovaccio</button>${s.canovaccio_id ? `<button class="s p cv_mod" data-id="${s.id}">Modifica</button>` : `<button class="b p cv_new" data-id="${s.id}">Crea canovaccio</button>`}</div></div>` : ''}
    <p><button class="s p elp" data-id="${s.id}" title="Scrive nel Master i pazienti della scena in ordine di gravità">Aggiorna l'elenco pazienti del Master</button> <button class="s p dup" data-id="${s.id}">Duplica in un altro evento…</button> ${inAppr[s.id] ? `<span class="tag">in approvazione dalla regione</span> <button class="s p pr_rit" data-id="${inAppr[s.id]}" title="Ritira la proposta: la scena resta solo tua">Ritira la proposta</button>` : `<button class="s p prom" data-id="${s.id}" title="Proponi la scena o le sue schede alla libreria regionale o nazionale">Proponi alla libreria…</button>`} <button class="x p delsc" data-id="${s.id}">Elimina scena</button></p>
    ${(s.schede || []).map((k) => { const d = schede[k.id]; const p = d.parametri || {}; return `<div class="scheda">
      <div class="riga"><div style="flex:2"><strong>${esc(d.titolo)}</strong> <span class="tag">slot ${d.slot}</span><span class="tag">sim. ${esc(d.simulatore)}</span>
        ${d.is_bls ? '<span class="tag">BLS</span>' : ''}${d.is_master ? '<span class="tag">Master</span>' : ''}<span class="tag">${d.voci.length} voci</span>
        <br><small>Giudici: ${nomiAss(k.id)}</small></div><div class="stretto"><button class="b p voci-b" data-id="${k.id}">Modifica scheda…</button> <button class="s p an-b" data-id="${k.id}">Anteprima</button></div></div>
      <div class="riga"><div><label>Coscienza</label><input class="pp" data-id="${k.id}" data-k="coscienza" value="${esc(p.coscienza || '')}"></div>
        <div><label>FR</label><input class="pp" data-id="${k.id}" data-k="fr" value="${esc(p.fr ?? '')}"></div>
        <div><label>FC</label><input class="pp" data-id="${k.id}" data-k="fc" value="${esc(p.fc ?? '')}"></div>
        <div><label>Cute</label><input class="pp" data-id="${k.id}" data-k="cute" value="${esc(p.cute || '')}"></div>
        <div><label>Simulatore</label><input class="ps" data-id="${k.id}" value="${esc(d.simulatore)}"></div>
        ${d.is_master ? '' : `<div><label>Gravità</label><select class="pg" data-id="${k.id}"><option value="">—</option>${['rosso', 'giallo', 'verde'].map((g) => `<option value="${g}" ${d.gravita === g ? 'selected' : ''}>${g}</option>`).join('')}</select></div>`}</div>
      <p><button class="s p ass-b" data-id="${k.id}">${fam === 'corsi' ? 'Valutatori…' : 'Giudici…'}</button>
        <button class="x p delsk" data-id="${k.id}">${fam === 'corsi' ? 'Togli dalla scena' : 'Elimina scheda'}</button></p></div>`; }).join('')}
    <div class="scheda"><strong>Aggiungi scheda da patologia</strong><div class="riga">
      <div style="flex:1 1 100%"><label>Scheda (${esc(TIPOLOGIE.filter((t) => tipoOk.includes(t[0])).map((t) => t[1]).join(' / ') || 'tutte')})</label><select class="a_pat">${opzioniPatologie(patEv)}</select>
        <p style="margin:6px 0 0"><button class="s a_an" type="button">Anteprima</button> <button class="s a_ed" type="button">Modifica</button> <button class="s a_nu" type="button">Nuova scheda</button> <button class="s a_rv" type="button">Revisioni</button> <small class="a_rvl"></small></p></div>
      <div><label>Slot</label><input class="a_slot num" type="number" min="0" value="${(s.schede || []).length}"></div>
      <div><label>Simulatore</label><input class="a_sim" value="${(s.schede || []).length === 0 ? 'M' : String((s.schede || []).length).padStart(2, '0')}"></div>
      <div class="stretto"><button class="b a_ok" data-id="${s.id}">Aggiungi</button></div></div></div></div></div>`).join('') + `
  <div class="card"><h3>Nuova scena</h3><div class="riga"><div><label>Codice</label><input id="ns_cod" placeholder="A" maxlength="3"></div>
    <div style="flex:3"><label>Titolo (per una sosta, il nome dell'attività)</label><input id="ns_tit"></div>
    <div class="stretto"><label style="white-space:nowrap"><input type="checkbox" id="ns_sosta" style="width:auto"> Scena di sosta</label></div><div class="stretto"><button class="b" id="ns_ok">Crea</button></div></div>
    <p class="nota">Una sosta è una posizione senza schede, per le squadre che aspettano (attività ludica o riposo): usa un codice che finisce con S, per esempio 1S o AS.</p></div>`;
  legaSelettore();
  document.querySelectorAll('.sc-t').forEach((b) => { b.onclick = () => { const c = b.closest('.scena'), corpo = c.querySelector('.sc-corpo'); corpo.hidden = !corpo.hidden; b.textContent = corpo.hidden ? '▸' : '▾'; b.setAttribute('aria-expanded', String(!corpo.hidden)); corpo.hidden ? scAperte.delete(b.dataset.id) : scAperte.add(b.dataset.id); }; });
  if ($('#sc_apri')) { $('#sc_apri').onclick = () => { scene.forEach((x) => scAperte.add(x.id)); tScene(); }; $('#sc_chiudi').onclick = () => { scAperte.clear(); tScene(); }; }
  document.querySelectorAll('.t_sc').forEach((i) => { i.onchange = () => fai(() => api(`/scene/${i.dataset.id}`, { method: 'PATCH', body: { titolo: i.value } }), 'Titolo aggiornato'); });
  if ($('#cv_auto')) $('#cv_auto').onclick = () => fai(async () => { const r = await api(`/eventi/${ev.id}/collega-canovacci`, { body: {} }); flash(r.collegate.length ? 'Collegate le scene: ' + r.collegate.join(', ') : 'Nessuna scena con la stessa lettera di un canovaccio', r.collegate.length > 0); });
  document.querySelectorAll('.s_cv').forEach((i) => { i.onchange = () => fai(() => api(`/scene/${i.dataset.id}`, { method: 'PATCH', body: { canovaccio_id: i.value } }), 'Canovaccio collegato'); });
  document.querySelectorAll('.cv_new').forEach((b) => { b.onclick = () => dialogCanovaccio(null, { scena: scene.find((x) => x.id === b.dataset.id), evento: ev, versione: verEv }); });
  document.querySelectorAll('.cv_mod').forEach((b) => { b.onclick = async () => { const sc = scene.find((x) => x.id === b.dataset.id); try { dialogCanovaccio(await api(`/canovacci/${sc.canovaccio_id}`)); } catch (e) { flash(e.message, false); } }; });
  document.querySelectorAll('.cv_apri').forEach((b) => { b.onclick = () => { const c = canov.find((x) => x.id === document.querySelector(`.s_cv[data-id="${b.dataset.id}"]`).value); if (c) anteprimaCanovaccio(c); }; });
  document.querySelectorAll('.pr_rit').forEach((b) => { b.onclick = () => fai(() => api(`/promozioni/${b.dataset.id}/ritira`, { body: {} }), 'Proposta ritirata: la scena resta solo tua'); });
  document.querySelectorAll('.prom').forEach((b) => { b.onclick = () => {
    const appr = admin() || (me.aree || []).includes('approvazione');
    dlg(`<h3>Proponi alla regione</h3><p class="nota">${appr ? 'Sei approvatore: la promozione è immediata.' : 'La proposta va all\'approvatore della tua regione: finché non la accetta, la scena resta solo tua.'} Le scene di gare e allenamenti si condividono solo dopo la data dell'evento.</p>
      <label>Cosa proporre</label><select id="pr_t"><option value="scena">Tutta la scena (schede e scena: diventa un modello da copiare)</option><option value="schede">Solo le schede</option></select>
      <label>Nota per l'approvatore (facoltativa)</label><textarea id="pr_n" rows="3" placeholder="es. testata all'allenamento del 12 ottobre con 5 squadre"></textarea>
      ${admin() ? '<label style="font-size:14px;color:inherit"><input type="checkbox" id="pr_sb"> Sblocca prima della data dell\'evento (solo admin)</label>' : ''}
      <p><button class="b" id="pr_ok">${appr ? 'Promuovi ora' : 'Invia la proposta'}</button> <button class="s" data-chiudi>Annulla</button></p>`);
    $('#pr_ok').onclick = async () => { try { const r = await api(`/scene/${b.dataset.id}/promozione`, { body: { tipo: $('#pr_t').value, nota: $('#pr_n').value, sblocca: !!$('#pr_sb')?.checked } }); chiudi();
      flash(r.stato === 'approvata' ? 'Promossa: ora è nel catalogo della regione' : 'Proposta inviata all\'approvatore'); } catch (e) { flash(e.message, false); } }; }; });
  document.querySelectorAll('.s_pos').forEach((b) => { b.onclick = () => { const id = b.dataset.id, g = (c) => document.querySelector(`.${c}[data-id="${id}"]`).value.trim();
    fai(() => api(`/scene/${id}`, { method: 'PATCH', body: { indirizzo: g('s_ind'), lat: g('s_lat'), lng: g('s_lng') } }), 'Posizione salvata'); }; });
  document.querySelectorAll('.pp').forEach((i) => { i.onchange = () => { const d = cache.schede[i.dataset.id]; const p = { ...(d.parametri || {}) };
    const v = i.value.trim(); p[i.dataset.k] = v === '' ? null : (['fr', 'fc'].includes(i.dataset.k) ? Number(v) : v);
    fai(() => api(`/schede/${i.dataset.id}`, { method: 'PATCH', body: { parametri: p } }), 'Parametri salvati'); }; });
  document.querySelectorAll('.pg').forEach((i) => { i.onchange = () => fai(() => api(`/schede/${i.dataset.id}`, { method: 'PATCH', body: { gravita: i.value } }), 'Gravità aggiornata'); });
  document.querySelectorAll('.elp').forEach((b) => { b.onclick = () => fai(async () => { const r = await api(`/scene/${b.dataset.id}/elenco-pazienti`, { body: {} }); flash('Elenco nel Master: ' + r.pazienti.join(' · ')); }); });
  document.querySelectorAll('.ps').forEach((i) => { i.onchange = () => fai(() => api(`/schede/${i.dataset.id}`, { method: 'PATCH', body: { simulatore: i.value.trim() } }), 'Simulatore aggiornato'); });
  document.querySelectorAll('.delsk').forEach((b) => { b.onclick = () => { if (confirm(fam === 'corsi' ? 'Togliere questa scheda dalla scena?' : 'Eliminare questa scheda?')) fai(() => api(`/schede/${b.dataset.id}`, { method: 'DELETE' }), fam === 'corsi' ? 'Scheda tolta dalla scena' : 'Scheda eliminata'); }; });
  document.querySelectorAll('.delsc').forEach((b) => { b.onclick = () => { if (confirm('Eliminare la scena con tutte le sue schede?')) fai(() => api(`/scene/${b.dataset.id}`, { method: 'DELETE' }), 'Scena eliminata'); }; });
  document.querySelectorAll('.a_an').forEach((b) => { b.onclick = () => { const p = pat.find((x) => x.id === b.closest('.scheda').querySelector('.a_pat').value); if (p) anteprimaScheda(p); }; });
  document.querySelectorAll('.a_ed').forEach((b) => { b.onclick = async () => { const p = pat.find((x) => x.id === b.closest('.scheda').querySelector('.a_pat').value); if (p) editorPatologia(p, await api(`/libreria/patologie/${p.id}`)); }; });
  document.querySelectorAll('.a_nu').forEach((b) => { b.onclick = () => editorPatologia(null, [], true); });
  document.querySelectorAll('.a_pat').forEach((sel) => { sel.onchange = () => { delete sel.dataset.rev; const l = sel.closest('.scheda').querySelector('.a_rvl'); if (l) l.textContent = ''; }; });
  document.querySelectorAll('.a_rv').forEach((b) => { b.onclick = () => { const c = b.closest('.scheda'), sel = c.querySelector('.a_pat'); dialogRevisioni(sel.value, (r) => { sel.dataset.rev = r.id; c.querySelector('.a_rvl').textContent = 'Userai la revisione ' + r.revisione; }); }; });
  if ($('#sc_tutte')) $('#sc_tutte').onchange = () => { localStorage.setItem('schedeTutte', $('#sc_tutte').checked ? '1' : '0'); tScene(); };
  document.querySelectorAll('.a_ok').forEach((b) => { b.onclick = () => { const c = b.closest('.scheda');
    fai(() => api(`/scene/${b.dataset.id}/schede`, { body: { patologiaId: c.querySelector('.a_pat').dataset.rev || c.querySelector('.a_pat').value, slot: Number(c.querySelector('.a_slot').value), simulatore: c.querySelector('.a_sim').value.trim() } }), 'Scheda aggiunta'); }; });
  $('#ns_ok').onclick = () => { const c = $('#ns_cod').value.trim().toUpperCase(), t = $('#ns_tit').value.trim(); if (!c || !t) return flash('Scrivi il codice (es. A) e il titolo della scena', false);
    if (scene.some((x) => x.codice === c)) return flash(`La scena ${c} esiste già in questa gara: scegli un altro codice`, false);
    fai(() => api(`/eventi/${ev.id}/scene`, { body: { codice: c, titolo: t, ordine: scene.length, sosta: $('#ns_sosta').checked } }), 'Scena creata'); };
  document.querySelectorAll('.dup').forEach((b) => { b.onclick = () => dlg(`<h3>Duplica scena</h3><label>Evento di destinazione</label>
    <select id="d_ev">${eventi.map((e) => `<option value="${e.id}">${esc(e.codice)} – ${esc(e.nome)}</option>`).join('')}</select>
    <label>Codice nella destinazione</label><input id="d_cod" maxlength="3">
    <p><button class="b" id="d_ok">Duplica</button> <button class="s" data-chiudi>Annulla</button></p>`) || ($('#d_ok').onclick = () => { const cod = $('#d_cod').value.trim().toUpperCase();
      if (!cod) return; chiudi(); fai(() => api(`/scene/${b.dataset.id}/duplica`, { body: { eventoDestId: $('#d_ev').value, nuovoCodice: cod } }), 'Scena duplicata'); }); });
  document.querySelectorAll('.ass-b').forEach((b) => { b.onclick = () => apriAssegnazioni(b.dataset.id, ass); });
  document.querySelectorAll('.mas-b').forEach((b) => { b.onclick = () => apriMaster(b.dataset.id, mas); });
  document.querySelectorAll('.voci-b').forEach((b) => { b.onclick = () => { $('#dlg').addEventListener('close', () => render(), { once: true }); apriVociScheda(b.dataset.id); }; });
  document.querySelectorAll('.an-b').forEach((b) => { b.onclick = () => { $('#dlg').addEventListener('close', () => render(), { once: true }); apriVociScheda(b.dataset.id, 'an'); }; });
}
async function apriMaster(scenaId, mas) {
  const g = (await api('/giudici')).filter((x) => x.ruoli.includes('giudice_master')); const sel = new Set(mas.filter((m) => m.scena_id === scenaId).map((m) => m.utente_id));
  dlg(`<h3>Giudice master della scena</h3><p class="nota">Il master comanda la scena: vede e può correggere o riaprire tutte le sue schede. Ogni sua correzione resta nel registro modifiche.</p>
    ${g.length ? g.map((x) => `<label style="font-size:15px;color:inherit"><input type="checkbox" value="${x.id}" ${sel.has(x.id) ? 'checked' : ''}> ${esc(x.nome)} <small>${esc(x.email)}</small></label>`).join('') : '<p>Nessun utente con ruolo «giudice master». Un admin può crearlo (o cambiare il ruolo di un giudice) in «Utenti».</p>'}
    <p><button class="b" id="ms_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
  $('#ms_ok').onclick = () => { const ids = [...document.querySelectorAll('#dlg input:checked')].map((i) => i.value); chiudi();
    fai(() => api(`/scene/${scenaId}/master`, { method: 'PUT', body: { utenti: ids } }), 'Giudice master salvato'); };
}
async function apriAssegnazioni(schedaId, ass) {
  const giud = await api('/giudici' + (fam === 'corsi' ? '?valutatori=' + (ev?.tipo === 'megacode' ? 'megacode' : '1') + (ev?.id ? '&evento=' + ev.id : '') : ''));   // nei corsi: chi ha una qualifica prevista dal tipo di corso const sel = new Set(ass.filter((a) => a.scheda_id === schedaId).map((a) => a.utente_id));
  dlg(`<h3>${fam === 'corsi' ? 'Valutatori della scheda' : 'Giudici della scheda'}</h3>${giud.length ? giud.map((g) => `<label style="font-size:15px;color:inherit"><input type="checkbox" value="${g.id}" ${sel.has(g.id) ? 'checked' : ''}> ${esc(g.nome)} <small>${esc(g.email)}${g.ruolo === 'giudice_master' ? ' · master' : ''}</small></label>`).join('') : `<p>Nessun utente con ruolo ${fam === 'corsi' ? 'di formazione' : 'giudice'}. Un admin può crearli in "Utenti".</p>`}
    <p><button class="b" id="as_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
  $('#as_ok').onclick = () => { const ids = [...document.querySelectorAll('#dlg input:checked')].map((i) => i.value); chiudi();
    fai(() => api(`/schede/${schedaId}/assegnazioni`, { method: 'PUT', body: { utenti: ids } }), 'Assegnazioni salvate'); };
}
// Modifica di una scheda della scena (è una copia: la libreria non cambia) con anteprima
async function apriVociScheda(id, vista = 'voci', scala) {
  const d = cache.schede[id] = await api(`/schede/${id}`);
  const scale = scala || await api('/libreria/scale').catch(() => []);
  const sezioni = []; for (const v of d.voci) { let g = sezioni.find((x) => x.nome === v.sezione); if (!g) sezioni.push(g = { nome: v.sezione, voci: [] }); g.voci.push(v); }
  const riga = (v) => `<tr data-o="${v.ordine}"><td><input class="vt" value="${esc(v.testo)}" style="width:100%"> <small>${esc(v.scala)}</small></td>${LIV.map((l) => `<td><input class="num" data-l="${l}" value="${v[l] ?? ''}"></td>`).join('')}
    <td class="csep"><input type="checkbox" class="sep" ${v.is_sep ? 'checked' : ''}></td><td style="white-space:nowrap"><button class="b p sv">Salva</button> <button class="x p el" title="Elimina la voce">✕</button></td></tr>`;
  dlg(`<h3>${esc(d.titolo)} <span class="tag">sim. ${esc(d.simulatore)}</span> <small>(solo per questa scena)</small></h3>
    <div class="navbar"><button id="vs_voci" class="${vista === 'voci' ? 'val' : ''}">Modifica</button><button id="vs_an" class="${vista === 'an' ? 'val' : ''}">Anteprima</button></div>
    ${vista === 'an' ? `<iframe id="an_if" title="Anteprima scheda" style="width:100%;height:66vh;border:1px solid #ccc;background:#eee"></iframe>
      <p><button class="b" id="an_st">Stampa</button> <button class="s" data-chiudi>Chiudi</button></p>` : `
    <div class="riga"><div style="flex:3"><label>Titolo della scheda</label><input id="vs_tit" value="${esc(d.titolo)}"></div><div class="stretto"><button class="s" id="vs_tit_ok">Salva titolo</button></div></div>
    <p class="nota">Cambia il testo, i punteggi o l'ordine delle voci solo per questa scena. Lascia vuoto un livello per renderlo non selezionabile. Le voci già usate in valutazioni non si possono eliminare.</p>
    <table class="voci punteggi"><colgroup><col><col style="width:58px"><col style="width:58px"><col style="width:58px"><col style="width:58px"><col style="width:58px"><col style="width:48px"><col style="width:110px"></colgroup>
    <tr><th>Voce</th><th>MB</th><th>BE</th><th>SU</th><th>IN</th><th>NE</th><th class="csep">SEP</th><th></th></tr>
    ${sezioni.map((g, i) => `<tr class="sez" data-s="${esc(g.nome)}"><td colspan="6" style="background:var(--grigio)"><input class="sn" value="${esc(g.nome)}" style="width:70%;font-weight:700"> <button class="s p sn_ok">Rinomina sezione</button></td><td colspan="2" style="background:var(--grigio)"><button class="s p nv" data-dopo="${g.voci[g.voci.length - 1].ordine}" data-sez="${i}">+ voce</button></td></tr>`
      + g.voci.map(riga).join('')).join('')}</table>
    <p class="nota"><b>Libreria:</b> le modifiche valgono solo per questa scena finché non le salvi qui sotto.</p>
    <p><button class="b" id="vs_rev_n">Salva come nuova revisione</button> <button class="s" id="vs_rev_c">Correggi la revisione in libreria</button> <button class="s" data-chiudi>Chiudi</button></p>`}`);
  const ricarica = (v) => apriVociScheda(id, v || vista, scale);
  $('#vs_voci').onclick = () => ricarica('voci'); $('#vs_an').onclick = () => ricarica('an');
  if (vista === 'an') {
    try { $('#an_if').src = await pdfUrl(`/schede/${id}/anteprima.pdf`); } catch (e) { $('#an_if').srcdoc = `<p style="font-family:sans-serif;color:#b00;padding:12px">${esc(e.message)}</p>`; }
    $('#an_st').onclick = () => { const f = $('#an_if').contentWindow; f.focus(); f.print(); };
    return;
  }
  const ok = async (fn, msg) => { try { await fn(); if (msg) flash(msg); await ricarica(); } catch (e) { flash(e.message, false); } };
  $('#vs_rev_n').onclick = () => { if (confirm('Salvare questa scheda in libreria come nuova revisione? La revisione attuale resta com\'è.')) ok(() => api(`/schede/${id}/revisione`, { body: { modo: 'nuova' } }), 'Nuova revisione salvata'); };
  $('#vs_rev_c').onclick = async () => {
    if (!confirm('Correggere la revisione in libreria con questa scheda? Sovrascrive la revisione attuale (usa «nuova revisione» per tenerla).')) return;
    try { const r = await api(`/schede/${id}/revisione`, { body: { modo: 'correggi' } }); flash(`Revisione corretta${r.aggiornate ? ' · aggiornate ' + r.aggiornate + ' schede' : ''}`); }
    catch (e) { if (!e.dettaglio) return flash(e.message, false);
      const l = e.dettaglio.aggiornate.map((x) => `• ${x.evento} (scena ${x.scena}${x.data ? ', ' + dataIt(x.data) : ''})`).join('\n');
      if (!confirm(`${e.message}\n\nCambieranno le schede di:\n${l}\n${e.dettaglio.intatte ? '\nLe ' + e.dettaglio.intatte + ' schede già valutate non cambiano.' : ''}\n\nProcedere?`)) return;
      try { const r = await api(`/schede/${id}/revisione`, { body: { modo: 'correggi', conferma: true } }); flash(`Revisione corretta · aggiornate ${r.aggiornate} schede`); } catch (e2) { flash(e2.message, false); } }
  };
  $('#vs_tit_ok').onclick = () => ok(() => api(`/schede/${id}`, { method: 'PATCH', body: { titolo: $('#vs_tit').value.trim() } }), 'Titolo salvato');
  document.querySelectorAll('#dlg .sv').forEach((b) => { b.onclick = async () => { const tr = b.closest('tr'); const body = { is_sep: tr.querySelector('.sep').checked, testo: tr.querySelector('.vt').value.trim() };
    tr.querySelectorAll('[data-l]').forEach((i) => { body[i.dataset.l] = i.value.trim() === '' ? null : Number(i.value); });
    if (!body.testo) return flash('Scrivi il testo della voce', false);
    if (LIV.every((l) => body[l] === null)) return flash('Almeno un livello deve restare selezionabile', false);
    try { await api(`/schede/${id}/voci/${tr.dataset.o}`, { method: 'PUT', body }); b.textContent = '✓'; setTimeout(() => (b.textContent = 'Salva'), 1200); } catch (e) { alert(e.message); } }; });
  document.querySelectorAll('#dlg .el').forEach((b) => { b.onclick = () => { if (confirm('Eliminare questa voce dalla scheda della scena?')) ok(() => api(`/schede/${id}/voci/${b.closest('tr').dataset.o}`, { method: 'DELETE' }), 'Voce eliminata'); }; });
  document.querySelectorAll('#dlg .sn_ok').forEach((b) => { b.onclick = () => { const tr = b.closest('tr'); ok(() => api(`/schede/${id}/sezione`, { method: 'PUT', body: { da: tr.dataset.s, a: tr.querySelector('.sn').value } }), 'Sezione rinominata'); }; });
  document.querySelectorAll('#dlg .nv').forEach((b) => { b.onclick = () => { const tr = b.closest('tr'), sez = tr.dataset.s;
    if (document.getElementById('nv_riga')) document.getElementById('nv_riga').remove();
    const ultima = [...document.querySelectorAll(`#dlg tr[data-o]`)].filter((r) => Number(r.dataset.o) <= Number(b.dataset.dopo)).pop() || tr;
    ultima.insertAdjacentHTML('afterend', `<tr id="nv_riga"><td colspan="8" style="background:#fff8e1"><div class="riga"><div style="flex:3"><label>Nuova voce in «${esc(sez)}»</label><input id="nv_t" placeholder="Testo della voce"></div>
      <div><label>Punteggi (scala)</label><select id="nv_s">${scale.map((x) => `<option value="${esc(x.codice)}">${esc(x.codice)} (${LIV.map((l) => x[l] ?? '–').join('/')})</option>`).join('')}</select></div>
      <div class="stretto csep"><label><input type="checkbox" id="nv_sep" style="width:auto"> SEP</label></div><div class="stretto"><button class="b" id="nv_ok">Aggiungi</button></div></div></td></tr>`);
    $('#nv_t').focus();
    $('#nv_ok').onclick = () => { if (!$('#nv_t').value.trim()) return flash('Scrivi il testo della voce', false); ok(() => api(`/schede/${id}/voci`, { body: { sezione: sez, testo: $('#nv_t').value, scala: $('#nv_s').value, dopo: Number(b.dataset.dopo), is_sep: $('#nv_sep').checked } }), 'Voce aggiunta'); }; }; });
}

// blocchi comprimibili con filtri (somiglianza, tipologia, gara, anno, testo): le righe portano data-s, data-t, data-g, data-a, data-n
const SIM_OPZ = [['0', 'Qualsiasi somiglianza'], ['75', 'Almeno 75%'], ['85', 'Almeno 85%'], ['95', 'Almeno 95%'], ['100', 'Identiche']];
const barraFiltri = (id, { sim, tip, gare, anni, testo }) => `<div class="riga" style="margin:8px 0">
  ${testo ? `<div style="flex:2"><input id="${id}_q" placeholder="Cerca per nome, scena o gara"></div>` : ''}
  ${gare ? `<div><select id="${id}_g"><option value="">Tutte le gare</option>${gare.map((g) => `<option value="${esc(g)}">${esc(g === '-' ? 'Senza codice gara' : g)}</option>`).join('')}</select></div>` : ''}
  ${anni ? `<div><select id="${id}_a"><option value="">Tutti gli anni</option>${anni.map((a) => `<option>${esc(a)}</option>`).join('')}</select></div>` : ''}
  ${tip ? `<div><select id="${id}_t"><option value="">Gare e Olimpiadi</option>${TIPOLOGIE.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></div>` : ''}
  ${sim ? `<div><select id="${id}_s">${SIM_OPZ.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></div>` : ''}
  <div class="stretto"><small id="${id}_n"></small></div></div>`;
function attivaFiltri(id) {
  const val = (k) => document.getElementById(`${id}_${k}`)?.value || '';
  const applica = () => { const q = val('q').trim().toLowerCase(), g = val('g'), a = val('a'), t = val('t'), sm = Number(val('s') || 0); let n = 0;
    document.querySelectorAll(`#b_${id} tr[data-n]`).forEach((r) => { const ok = (!q || r.dataset.n.includes(q)) && (!g || (r.dataset.g || '-') === g) && (!a || r.dataset.a === a) && (!t || (r.dataset.t || '').split(' ').includes(t)) && (!sm || Number(r.dataset.s || 0) >= sm); r.hidden = !ok; if (ok) n++; });
    const c = document.getElementById(`${id}_n`); if (c) c.textContent = n + ' mostrati'; };
  ['q', 'g', 'a', 't', 's'].forEach((k) => { const e = document.getElementById(`${id}_${k}`); if (e) { e.oninput = applica; e.onchange = applica; } });
  applica();
}

// ───────── REVISIONI ─────────
const htmlConfronto = (cf) => {
  const r = cf.riepilogo, col = { aggiunta: '#e3f5e6', tolta: '#fde4e4', ritoccata: '#fff3cd' }, et = { aggiunta: 'aggiunta', tolta: 'tolta', ritoccata: 'ritoccata', uguale: '' };
  const NL = ['MB', 'BE', 'SU', 'IN', 'NE'], pt = (v) => (v || []).map((x) => x ?? '–').join('/');
  const peso = (x) => NL.map((n, i) => (x.pa[i] !== x.pb[i] ? `${n} ${x.pa[i] ?? '–'}→${x.pb[i] ?? '–'}` : '')).filter(Boolean).join(', ');
  const righe = cf.righe.filter((x) => x.tipo !== 'uguale' || x.punti || x.sezione);
  const leg = `<p class="nota" style="margin:4px 0"><span style="background:#fde4e4;padding:2px 8px;border-radius:4px">rosa: solo in A (a sinistra)</span> <span style="background:#e3f5e6;padding:2px 8px;border-radius:4px">verde: solo in B (a destra)</span> <span style="background:#fff3cd;padding:2px 8px;border-radius:4px">giallo: parole ritoccate</span> <span style="padding:2px 8px">senza colore: stessa voce, punteggi o sezione diversi</span></p>`;
  return `<p><b>${Math.round(cf.somiglianza * 100)}%</b> simili · ${r.uguali} uguali, ${r.ritoccate} ritoccate, ${r.aggiunte} aggiunte, ${r.tolte} tolte${r.punti ? ', ' + r.punti + ' con punteggi diversi' : ''}${r.ordine_diverso ? ' · <span class="tag">stesse voci in ordine diverso</span>' : ''}</p>${leg}
    ${righe.length ? `<table><tr><th style="background:#e8eefc">A · ${esc(cf.a?.nome || '')} <small>(rev. ${cf.a?.revisione ?? ''})</small></th><th style="background:#fdeede">B · ${esc(cf.b?.nome || '')} <small>(rev. ${cf.b?.revisione ?? ''})</small></th><th></th></tr>${righe.map((x) => `<tr style="background:${col[x.tipo] || '#fff'}"><td>${x.tipo === 'aggiunta' ? '<small style="color:#888">— non presente —</small>' : esc(x.a || '')}</td><td>${x.tipo === 'tolta' ? '<small style="color:#888">— non presente —</small>' : esc(x.b || x.a || '')}${x.punti ? `<br><small><b>peso cambiato:</b> ${peso(x)}</small>` : ''}${x.sezione ? `<br><small>sezione: ${esc(x.sezione_a)} → ${esc(x.sezione_b)}</small>` : ''}</td><td>${et[x.tipo] || (x.punti ? 'punteggi' : 'sezione')}</td></tr>`).join('')}</table>` : '<p class="nota">Nessuna riga diversa.</p>'}`;
};
async function dialogRevisioni(patId, scegli) {
  let rev; try { rev = await api(`/libreria/patologie/${patId}/revisioni`); } catch (e) { return flash(e.message, false); }
  dlg(`<h3>Revisioni di «${esc(rev[0].nome)}»</h3>
    <table><tr><th>Rev.</th><th>Data</th><th>Gara di origine</th><th>Rispetto alla prima</th><th>Usata in</th><th></th></tr>${rev.map((r, i) => `<tr><td><b>${r.revisione}</b></td><td>${esc(dataIt((r.creata_il || '').slice(0, 10)))}</td>
      <td>${r.origine ? esc([r.origine.nome, r.origine.luogo, dataIt(r.origine.data)].filter(Boolean).join(' - ')) : '<small>originale</small>'}${r.autore ? '<br><small>' + esc(r.autore) + '</small>' : ''}</td>
      <td>${r.cambi ? `${r.cambi.ritoccate} ritoccate · +${r.cambi.aggiunte} · −${r.cambi.tolte}${r.cambi.punti ? ' · ' + r.cambi.punti + ' punteggi' : ''}` : '–'}</td>
      <td><small>${r.usi.length ? esc(r.usi.slice(0, 3).map((u) => [u.evento, dataIt(u.data)].filter(Boolean).join(' ')).join(', ')) + (r.usi.length > 3 ? '…' : '') : 'mai'}</small></td>
      <td style="white-space:nowrap">${i ? `<button class="s p rv_c" data-i="${i}">Confronta con la prima</button> ` : ''}${i > 1 ? `<button class="s p rv_p" data-i="${i}">con la precedente</button> ` : ''}${scegli ? `<button class="b p rv_u" data-i="${i}">Usa questa</button>` : ''}</td></tr>`).join('')}</table>
    <div id="rv_cf"></div><p><button class="s" data-chiudi>Chiudi</button></p>`);
  const mostra = async (a, b) => { try { $('#rv_cf').innerHTML = '<h4>Confronto</h4>' + htmlConfronto(await api(`/libreria/confronta?a=${a}&b=${b}`)); } catch (e) { flash(e.message, false); } };
  document.querySelectorAll('#dlg .rv_c').forEach((b) => { b.onclick = () => mostra(rev[0].id, rev[+b.dataset.i].id); });
  document.querySelectorAll('#dlg .rv_p').forEach((b) => { b.onclick = () => mostra(rev[+b.dataset.i - 1].id, rev[+b.dataset.i].id); });
  document.querySelectorAll('#dlg .rv_u').forEach((b) => { b.onclick = () => { chiudi(); scegli(rev[+b.dataset.i]); }; });
}

// ───────── LIBRERIA ─────────
const categoriaDi = (p) => (p.categoria || p.nome.split(' · ')[0] || 'Altre').trim();
const GRAV = { rosso: '#c8102e', giallo: '#e0a800', verde: '#2e8b3d' };
const puntoGrav = (g) => (g ? `<span title="Gravità: ${g}" style="display:inline-block;width:11px;height:11px;border-radius:50%;background:${GRAV[g]};vertical-align:middle;margin-right:4px"></span>` : '');
// raggruppa per categoria principale (e, senza duplicare la scheda, anche sotto la secondaria); le schede senza categoria stanno in «Da classificare»
function gruppiPatologie(pat) {
  const macro = cache.macro || [];
  const nome = (c) => macro.find((m) => m.codice === c)?.nome;
  const m = new Map();
  const aggiungi = (c, p) => { if (!m.has(c)) m.set(c, []); m.get(c).push(p); };
  for (const p of pat) {
    if (p.is_master) aggiungi('Schede Master', p);
    else if (p.macro && nome(p.macro)) { aggiungi(nome(p.macro), p); if (p.macro2 && nome(p.macro2)) aggiungi(nome(p.macro2), { ...p, _sec: true }); }
    else aggiungi('Da classificare', p);
  }
  const ordine = (c) => (c === 'Da classificare' ? 98 : c === 'Schede Master' ? 99 : (macro.find((x) => x.nome === c)?.priorita ?? 50));
  for (const l of m.values()) l.sort((a, b) => categoriaDi(a).localeCompare(categoriaDi(b), 'it') || a.nome.localeCompare(b.nome, 'it'));
  return [...m.entries()].sort((a, b) => ordine(a[0]) - ordine(b[0]));
}
const opzioniPatologie = (pat) => gruppiPatologie(pat).map(([c, l]) => `<optgroup label="${esc(c)}">${l.filter((p) => !p._sec).map((p) => `<option value="${p.id}">${esc(p.nome)}${p.categoria2 ? ' + ' + esc(p.categoria2) : ''} (${p.voci} voci${p.revisioni > 1 ? ' · rev. ' + p.revisione + ' di ' + p.revisioni : ''})</option>`).join('')}</optgroup>`).join('');
const TIPOLOGIE = [['gara', 'Gara'], ['olimpiadi', 'Olimpiadi'], ['megacode', 'Mega Code'], ['skill', 'Skill']];
// quali schede si propongono in un evento: per tipo di evento
const TIPOLOGIE_EVENTO = { gara: ['gara'], olimpiadi: ['olimpiadi'], allenamento: ['gara', 'olimpiadi'], corso_giudici: ['gara', 'olimpiadi'], megacode: ['megacode', 'skill'], corso: ['skill'], esame: ['skill'] };
const tipologieDi = (p) => (p && p.tipologie && p.tipologie.length ? p.tipologie : TIPOLOGIE.map((t) => t[0]));
const dataIt = (d) => (d ? d.split('-').reverse().join('/') : '');
const descGara = (u) => [u.codice || u.evento, u.luogo, dataIt(u.data)].filter(Boolean).join(' - ');
const usiTesto = (p) => (p.usi || []).map(descGara).join(' / ');
const ultimaGara = (p) => { const u = (p.usi || [])[0]; return u ? descGara(u) + (p.usi.length > 1 ? ` (+${p.usi.length - 1})` : '') : 'mai usata'; };
// ───────── PUNTEGGI (scale) ─────────
async function tPunteggi() {
  const scale = await api('/libreria/scale');
  $('#app').innerHTML = `<div class="card"><h3>Punteggi</h3>
    <p><small>Ogni scala dà un punteggio a ciascun livello di valutazione: <b>MB</b> molto bene, <b>BE</b> bene, <b>SU</b> sufficiente, <b>IN</b> insufficiente, <b>NE</b> non eseguito. Ogni voce di una scheda usa una scala (es. Standard, 3 Voci, PesoDoppio). Lascia vuoto un livello per non consentirlo (cella nera).</small></p>
    <p><button class="s" id="pul">Pulizia guidata…</button></p>
    <table class="punteggi"><colgroup><col><col style="width:62px"><col style="width:62px"><col style="width:62px"><col style="width:62px"><col style="width:62px"><col style="width:72px"><col style="width:118px"></colgroup><tr><th>Scala</th><th>MB</th><th>BE</th><th>SU</th><th>IN</th><th>NE</th><th>Usata in</th><th></th></tr>
    ${scale.map((s) => `<tr data-c="${esc(s.codice)}"><td>${esc(s.codice)}</td>${LIV.map((l) => `<td><input class="num" data-l="${l}" value="${s[l] ?? ''}"></td>`).join('')}<td class="uso">${s.uso} ${s.uso === 1 ? 'voce' : 'voci'}</td>
      <td class="az"><button class="b p ss">Salva</button><button class="s p ssx" ${s.uso ? '' : 'disabled'} title="${s.uso ? 'Sposta le voci su un\'altra scala' : 'Nessuna voce da spostare'}">Sostituisci…</button><button class="x p sd" ${s.uso || s.codice === 'Standard' ? 'disabled' : ''} title="${s.codice === 'Standard' ? 'Serve al sito: non si elimina' : s.uso ? 'Usata da ' + s.uso + ' voci: sostituiscila prima' : 'Elimina la scala'}">Elimina</button></td></tr>`).join('')}
    <tr id="nsc"><td><input id="nsc_c" placeholder="nuova scala"></td>${LIV.map((l) => `<td><input class="num" data-l="${l}"></td>`).join('')}<td></td><td class="az"><button class="b p" id="nsc_ok">Crea</button></td></tr></table>
    <p class="nota">Una modifica vale per le schede della libreria e le scene create da ora in poi: le scene già composte conservano i punteggi con cui sono state create. Elimina è attivo solo per le scale che nessuna scheda della libreria usa; per le altre usa Sostituisci…, che sposta le voci su un'altra scala.</p></div>`;
  document.querySelectorAll('.ss').forEach((b) => { b.onclick = () => { const tr = b.closest('tr'); const body = { codice: tr.dataset.c };
    tr.querySelectorAll('[data-l]').forEach((i) => { body[i.dataset.l] = i.value.trim() === '' ? null : Number(i.value); });
    fai(() => api('/libreria/scale', { body }), 'Scala salvata'); }; });
  $('#pul').onclick = () => {
    const neg = (x) => LIV.some((l) => x[l] != null && Number(x[l]) < 0), dist = (a, b) => LIV.reduce((t, l) => t + (a[l] == null && b[l] == null ? 0 : a[l] == null || b[l] == null ? 50 : Math.abs(a[l] - b[l])), 0);
    dlg(`<h3>Pulizia delle scale</h3><p class="nota">Propone di togliere le scale usate da <b>meno voci</b> della soglia, tranne «Standard» e quelle con punteggi negativi. Le voci delle schede in libreria che le usano passano alla scala più simile (la «distanza» è la differenza totale dei punti): controlla ogni proposta. Le scene già composte e le schede compilate non cambiano.</p>
      <label>Soglia: meno di <input id="pl_s" class="num" value="20" style="width:64px;display:inline-block"> voci</label><div id="pl_l" style="max-height:340px;overflow:auto;margin:10px 0"></div>
      <p><button class="b" id="pl_ok">Applica le scelte</button> <button class="s" data-chiudi>Annulla</button> <small id="pl_n"></small></p>`);
    const disegna = () => { const soglia = Number($('#pl_s').value) || 0;
      const tenute = scale.filter((x) => x.codice === 'Standard' || neg(x) || x.uso >= soglia), cand = scale.filter((x) => !tenute.includes(x));
      $('#pl_l').innerHTML = cand.length ? `<table>${cand.map((x) => { const v = tenute.map((t) => ({ t, d: dist(x, t) })).sort((a, b) => a.d - b.d);
        return `<tr data-c="${esc(x.codice)}"><td style="text-align:left"><label style="display:flex;gap:8px;align-items:center;margin:0"><input type="checkbox" class="pl_c" checked><span><b>${esc(x.codice)}</b> <small>· ${x.uso} ${x.uso === 1 ? 'voce' : 'voci'}</small></span></label></td>
          <td>${x.uso ? `<select class="pl_a">${v.map(({ t, d }) => `<option value="${esc(t.codice)}">${esc(t.codice)} (distanza ${d})</option>`).join('')}</select>` : '<small>non usata: si elimina</small>'}</td></tr>`; }).join('')}</table>` : '<p><em>Nessuna scala sotto la soglia.</em></p>';
      $('#pl_n').textContent = cand.length + ' scale proposte'; };
    disegna(); $('#pl_s').oninput = disegna;
    $('#pl_ok').onclick = async () => { const righe = [...document.querySelectorAll('#pl_l tr')].filter((r) => r.querySelector('.pl_c').checked); if (!righe.length) return chiudi();
      if (!confirm(`Togliere ${righe.length} scale? Le voci delle schede in libreria passano alla scala scelta.`)) return;
      try { for (const r of righe) { const c = r.dataset.c, a = r.querySelector('.pl_a'); if (a) await api(`/libreria/scale/${encodeURIComponent(c)}/sostituisci`, { body: { con: a.value } }); await api(`/libreria/scale/${encodeURIComponent(c)}`, { method: 'DELETE' }); } chiudi(); await render(); flash(`${righe.length} scale tolte`); }
      catch (e) { flash(e.message, false); await render(); } };
  };
  document.querySelectorAll('.ssx').forEach((b) => { b.onclick = () => { const da = b.closest('tr').dataset.c, altre = scale.filter((x) => x.codice !== da);
    dlg(`<h3>Sostituisci «${esc(da)}»</h3><p class="nota">Tutte le voci delle schede in libreria che usano «${esc(da)}» passano alla scala scelta. Le scene già composte e le schede compilate non cambiano. Poi puoi eliminare «${esc(da)}».</p>
      <label>Nuova scala</label><select id="sx_a">${altre.map((x) => `<option>${esc(x.codice)}</option>`).join('')}</select>
      <p><button class="b" id="sx_ok">Sostituisci</button> <button class="s" data-chiudi>Annulla</button></p>`);
    $('#sx_ok').onclick = () => { const con = $('#sx_a').value; chiudi(); fai(() => api(`/libreria/scale/${encodeURIComponent(da)}/sostituisci`, { body: { con } }), 'Voci spostate: ora puoi eliminare la scala'); }; }; });
  document.querySelectorAll('.sd').forEach((b) => { b.onclick = () => { const c = b.closest('tr').dataset.c; if (confirm(`Eliminare la scala «${c}»? Nessuna scheda della libreria la usa; le scene già composte non cambiano.`)) fai(() => api(`/libreria/scale/${encodeURIComponent(c)}`, { method: 'DELETE' }), 'Scala eliminata'); }; });
  $('#nsc_ok').onclick = () => { const body = { codice: $('#nsc_c').value.trim() }; $('#nsc').querySelectorAll('[data-l]').forEach((i) => { body[i.dataset.l] = i.value.trim() === '' ? null : Number(i.value); });
    if (body.codice) fai(() => api('/libreria/scale', { body }), 'Scala creata'); };
}

async function tLibreria() {
  const direzione = admin() || (me.aree || []).includes('schede');
  const conComitati = direzione && localStorage.getItem('libComitati') === '1';
  let [pat, scale, macro] = await Promise.all([api('/libreria/patologie' + (conComitati ? '?comitati=1' : '')), api('/libreria/scale'), api('/libreria/macro')]);
  cache.scale = scale; cache.pat = pat; cache.macro = macro;
  const tipFam = fam === 'corsi' ? ['megacode', 'skill'] : ['gara', 'olimpiadi'], tipVis = TIPOLOGIE.filter((t) => tipFam.includes(t[0]));
  pat = pat.filter((p) => tipologieDi(p).some((t) => tipFam.includes(t)));
  const modificabile = (p) => (p.comitato ? (!direzione || admin()) : direzione);
  $('#app').innerHTML = `<div class="card"><h3>${fam === 'corsi' ? 'Schede di Formazione: Mega Code e skill' : 'Schede in libreria'} (${pat.length})</h3>
    ${direzione ? '' : `<p class="nota">Le schede che crei qui sono visibili solo al tuo comitato. Le schede generali puoi guardarle e copiarle, ma non modificarle.</p>`}
    <p><button class="b" id="np">Nuova scheda</button> ${direzione ? '<button class="s" id="vp">Punteggi MB/BE/SU/IN/NE</button> ' : ''}<button class="s" id="nm">Nuova da modello…</button> <button class="s" id="ai">Genera con l'AI</button>
      ${direzione ? `<label style="display:inline-flex;gap:6px;align-items:center;font-size:15px;color:inherit;margin-left:10px"><input type="checkbox" id="vcom" ${conComitati ? 'checked' : ''}> Vedi anche schede dei comitati</label>` : ''}</p>
    <div class="riga"><div style="flex:3"><input id="pf" placeholder="Cerca per nome, sigla, autore, gara (es. Ictus, frattura, Olimpiadi)"></div>
      <div><select id="pf_t"><option value="">Tutti i tipi</option>${(cache.macro || []).map((m) => `<option value="${m.codice}">${esc(m.nome)}</option>`).join('')}</select></div>
      <div><select id="pf_ti"><option value="">Tutte le tipologie</option>${tipVis.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></div>
      <div><select id="pf_o"><option value="">Qualsiasi origine</option><option value="generale">Libreria generale</option><option value="regione">Catalogo regionale</option><option value="comitato">Del mio comitato</option></select></div></div>
    ${gruppiPatologie(pat).map(([cat, l]) => `<details class="grp"><summary><strong>${esc(cat)}</strong> <span class="tag">${l.length}</span></summary><table class="lib"><colgroup><col><col style="width:70px"><col style="width:430px"></colgroup>${l.map((p) => `<tr class="pr" data-m="${esc(p.macro || '')}" data-m2="${esc(p.macro2 || '')}" data-o="${p.comitato ? 'comitato' : p.regione ? 'regione' : 'generale'}" data-ti="${tipologieDi(p).join(' ')}" data-n="${esc((p.nome + ' ' + (p.categoria2 || '') + ' ' + p.sigla + ' ' + (p.autore || '') + ' ' + usiTesto(p)).toLowerCase())}"><td>${puntoGrav(p.gravita)}<strong>${esc(p.nome)}</strong>${p._sec ? ' <span class="tag">secondaria</span>' : ''} <span class="tag">${esc(p.sigla)}</span>${tipologieDi(p).length < 4 ? tipologieDi(p).map((t) => `<span class="tag ok">${esc(TIPOLOGIE.find((x) => x[0] === t)?.[1] || t)}</span>`).join('') : ''}
      ${p.revisioni > 1 ? `<span class="tag ok" title="Questa scheda ha ${p.revisioni} revisioni: vedi la più recente (rev. ${p.revisione})">rev. ${p.revisione} · ${p.revisioni} revisioni</span>` : ''}
      ${p.categoria2 ? `<span class="tag">+ ${esc(p.categoria2)}</span>` : ''}${p.regione ? `<span class="tag">${esc(p.regione)}</span>` : ''}${p.bozza ? '<span class="tag no">Bozza' + (p.generata_ai ? ' AI' : '') + '</span>' : ''}${p.is_bls ? '<span class="tag">BLSD</span>' : ''}${p.is_diu ? '<span class="tag">DIU</span>' : ''}${p.is_master ? '<span class="tag">Master</span>' : ''}${p.comitato ? `<span class="tag no">Privata · ${esc(p.comitato)}</span>` : ''}
</td><td>${p.voci} voci</td>
      <td><div class="azioni">${p.bozza ? `<button class="b p pub" data-id="${p.id}">Pubblica</button>` : '<span></span>'}<button class="s p an" data-id="${p.id}">Anteprima</button>${p.revisioni > 1 ? `<button class="s p rv" data-id="${p.id}">Revisioni (${p.revisioni})</button>` : ''}${modificabile(p) ? `<button class="s p ed" data-id="${p.id}">Modifica</button>` : `<button class="s p ed" data-id="${p.id}">Apri</button>`}<button class="s p cp" data-id="${p.id}">Copia</button>${modificabile(p) ? `<button class="x p del" data-id="${p.id}">Elimina</button>` : ''}</div></td></tr>`).join('')}</table></details>`).join('')}
    <p class="nota">Modificare una patologia non cambia le scene già create: ognuna ne conserva una copia.</p></div>
`;
  const filtra = () => { const q = $('#pf').value.trim().toLowerCase(), t = $('#pf_t').value, o = $('#pf_o').value, ti = $('#pf_ti').value;
    document.querySelectorAll('tr.pr').forEach((r) => { r.hidden = !((!q || r.dataset.n.includes(q)) && (!t || r.dataset.m === t || r.dataset.m2 === t) && (!o || r.dataset.o === o) && (!ti || r.dataset.ti.split(' ').includes(ti))); });
    document.querySelectorAll('details.grp').forEach((d) => { const v = d.querySelectorAll('tr.pr:not([hidden])').length; d.hidden = !v; if (q || t || o || ti) d.open = true; }); };
  $('#pf').oninput = filtra; $('#pf_t').onchange = filtra; $('#pf_o').onchange = filtra; $('#pf_ti').onchange = filtra;
  document.querySelectorAll('.cp').forEach((b) => { b.onclick = async () => { const o = pat.find((p) => p.id === b.dataset.id);
    editorPatologia({ ...o, id: null, nome: o.nome + ' (copia)' }, await api(`/libreria/patologie/${o.id}`), true); }; });
  $('#nm').onclick = () => dlg(`<h3>Nuova scheda da modello</h3><p class="nota">Scegli la scheda da cui partire: ne verrà creata una copia da modificare.</p>
    <label>Scheda modello</label><select id="nm_s">${opzioniPatologie(pat)}</select>
    <p><button class="b" id="nm_ok">Continua</button> <button class="s" data-chiudi>Annulla</button></p>`) || ($('#nm_ok').onclick = async () => {
      const o = pat.find((p) => p.id === $('#nm_s').value); const v = await api(`/libreria/patologie/${o.id}`); chiudi();
      editorPatologia({ ...o, id: null, nome: '' }, v, true); });
  document.querySelectorAll('.rv').forEach((b) => { b.onclick = () => dialogRevisioni(b.dataset.id); });
  document.querySelectorAll('.del').forEach((b) => { b.onclick = () => { if (confirm('Eliminare la patologia?')) fai(() => api(`/libreria/patologie/${b.dataset.id}`, { method: 'DELETE' }), 'Eliminata'); }; });
  document.querySelectorAll('.ed').forEach((b) => { b.onclick = async () => editorPatologia(pat.find((p) => p.id === b.dataset.id), await api(`/libreria/patologie/${b.dataset.id}`)); });
  $('#np').onclick = () => editorPatologia(null, []);
  const canov = await api('/canovacci').catch(() => []);
  const gareCan = [...new Set(canov.map((c) => c.gara_codice || '-'))].sort(), mancanti = canov.filter((c) => !c.gara_codice);
  $('#app').insertAdjacentHTML('beforeend', `<div class="card" id="b_can"><details><summary><h3 style="display:inline">Canovacci delle scene (${canov.length})</h3>${mancanti.length ? ` <span class="tag no">${mancanti.length} senza codice gara</span>` : ''}</summary>
    ${canov.length ? `${barraFiltri('can', { testo: true, gare: gareCan, tip: true })}
    ${mancanti.some((c) => c.usato_in?.length === 1) && (admin() || (me.aree || []).includes('importa')) ? '<p><button class="s" id="cv_cod">Compila i codici gara mancanti da dove sono già usati</button></p>' : ''}
    <table><tr><th>Scena e gara</th><th>Versione</th><th>Pazienti</th><th>Simulatori</th><th>Manichini</th><th>Truccatori</th><th>In uso</th><th></th></tr>${canov.map((c) => `<tr data-n="${esc((c.codice + ' ' + c.titolo + ' ' + (c.gara_codice || '')).toLowerCase())}" data-g="${esc(c.gara_codice || '')}" data-t="${c.versione}"><td><strong>${esc(c.codice)}</strong> · ${esc(c.titolo)}<br>${c.gara_codice ? `<span class="tag ok">${esc(c.gara_codice)}</span>` : '<span class="tag no">senza codice gara</span>'}</td>
      <td><span class="tag">${VERS_NOME[c.versione] || 'Gara'}</span></td><td>${c.pazienti ?? '–'}</td><td>${c.fabbisogno?.simulatori ?? '–'}</td><td>${c.fabbisogno?.manichini_rcp ?? '–'}</td><td>${c.fabbisogno?.truccatori ?? '–'}</td>
      <td>${c.scene ? c.scene + ' scene' : '–'}${c.usato_in?.length ? `<br><small>${esc(c.usato_in.join(', '))}</small>` : ''}</td><td><button class="s p cv_pdf" data-id="${c.id}">Apri</button> <button class="s p cv_ed" data-id="${c.id}">Modifica</button> ${admin() || (me.aree || []).includes('importa') ? `<button class="s p cv_cd" data-id="${c.id}" data-g="${esc(c.gara_codice || c.usato_in?.[0] || '')}">Codice gara</button> <button class="x p cv_del" data-id="${c.id}">Elimina</button>` : ''}</td></tr>`).join('')}</table>`
      : '<p class="nota">Nessun canovaccio. Si caricano da <strong>Importa</strong> (file .docx) oppure si creano qui.</p>'}
    ${admin() || (me.aree || []).includes('importa') ? `<p><button class="b" id="cv_nuovo">Crea nuovo canovaccio</button>${canov.some((c) => c.versione === 'megacode') ? '' : ' <button class="s" id="cv_esempi">Carica i 4 scenari di esempio del Mega Code</button>'}</p>` : ''}
    <p class="nota">Il canovaccio si collega a una scena dal tab Scene. Simulatori, manichini e truccatori sono calcolati dalla logistica del file. Il codice gara (per esempio GPSER-2027 o OLIER-2025) distingue la scena A di una gara dalla scena A di un'altra.</p></details></div>`);
  if (canov.length) attivaFiltri('can');
  if ($('#cv_nuovo')) $('#cv_nuovo').onclick = () => dialogCanovaccio(null);
  if ($('#cv_esempi')) $('#cv_esempi').onclick = () => fai(async () => { const r = await api('/canovacci/esempi-megacode', { body: {} }); flash(`Scenari caricati: ${r.creati}`); }, null);
  document.querySelectorAll('.cv_ed').forEach((b) => { b.onclick = async () => dialogCanovaccio(await api(`/canovacci/${b.dataset.id}`)); });
  document.querySelectorAll('.cv_cd').forEach((b) => { b.onclick = () => { const g = prompt('Codice della gara a cui appartiene questo canovaccio (es. GPSER-2027, OLIER-2025):', b.dataset.g); if (g === null) return; fai(() => api(`/canovacci/${b.dataset.id}`, { method: 'PATCH', body: { gara_codice: g } }), 'Codice gara salvato'); }; });
  if ($('#cv_cod')) $('#cv_cod').onclick = () => fai(async () => { const r = await api('/canovacci/codici-mancanti', { body: {} }); flash(`Codici compilati: ${r.compilati}`); }, null);
  const dopp = await api('/libreria/doppioni').catch(() => []);
  if (dopp.length) { $('#app').insertAdjacentHTML('beforeend', `<div class="card" id="b_dop"><details><summary><h3 style="display:inline">Possibili doppioni (${dopp.length})</h3></summary>
    <p class="nota">Schede con voci molto simili. Unendole, scene ed esami che usano la scheda eliminata passano a quella che tieni: non si perde nulla.</p>
    ${barraFiltri('dop', { sim: true, tip: true, testo: true })}
    <table class="tbl-sim"><colgroup><col style="width:27%"><col style="width:27%"><col style="width:16%"><col style="width:30%"></colgroup><tr><th>Scheda A</th><th>Scheda B</th><th>Somiglianza</th><th></th></tr>${dopp.map((d, i) => `<tr data-n="${esc((d.a.nome + ' ' + d.b.nome).toLowerCase())}" data-s="${Math.round(d.somiglianza * 100)}" data-t="${(d.tipologie || []).join(' ')}"><td>${esc(d.a.nome)}<br><small>${d.a.voci} voci · usata ${d.a.usi} volte</small></td><td>${esc(d.b.nome)}<br><small>${d.b.voci} voci · usata ${d.b.usi} volte</small></td>
      <td>${Math.round(d.somiglianza * 100)}%${d.somiglianza === 1 ? ' <span class="tag no">identiche</span>' : ''}</td>
      <td><div class="azr"><button class="s p dp_u" data-i="${i}" data-dup="a">Tieni B</button><button class="s p dp_u" data-i="${i}" data-dup="b">Tieni A</button><button class="s p dp_i" data-i="${i}" style="grid-column:1/3">Sono diverse</button></div></td></tr>`).join('')}</table></details></div>`);
    attivaFiltri('dop'); }
  const ragg = await api('/libreria/raggruppamenti').catch(() => []);
  if (ragg.length) { $('#app').insertAdjacentHTML('beforeend', `<div class="card" id="b_rag"><details><summary><h3 style="display:inline">Schede simili da riunire in revisioni (${ragg.length})</h3></summary>
    <p class="nota">Il confronto guarda le voci, non l'ordine, e le parole ritoccate contano come la stessa voce. «Stessa scheda» da 90% di somiglianza (80% se ha meno di 20 voci); tra 75% e la soglia chiede la tua conferma. Gare e olimpiadi non vengono mai riunite. Non si cancella niente: la seconda diventa la revisione successiva della prima.</p>
    ${barraFiltri('rag', { sim: true, tip: true, testo: true })}
    <table class="tbl-sim"><colgroup><col style="width:24%"><col style="width:24%"><col style="width:22%"><col style="width:30%"></colgroup><tr><th>Scheda A</th><th>Scheda B</th><th>Somiglianza</th><th></th></tr>${ragg.map((d, i) => `<tr data-n="${esc((d.a.nome + ' ' + d.b.nome).toLowerCase())}" data-s="${Math.round(d.somiglianza * 100)}" data-t="${(d.tipologie || []).join(' ')}"><td>${esc(d.a.nome)}<br><small>${d.a.voci} voci · usata ${d.a.usi} volte</small></td><td>${esc(d.b.nome)}<br><small>${d.b.voci} voci · usata ${d.b.usi} volte</small></td>
      <td class="sim"><b>${Math.round(d.somiglianza * 100)}%</b> <span class="tag ${d.esito === 'stessa' ? 'ok' : ''}">${d.esito === 'stessa' ? 'stessa scheda' : 'da confermare'}</span><br><small>${d.riepilogo.ritoccate} ritoccate · +${d.riepilogo.aggiunte} · −${d.riepilogo.tolte}${d.riepilogo.punti ? ' · <b>' + d.riepilogo.punti + ' con punteggi diversi</b>' : ''}${d.riepilogo.ordine_diverso ? ' · ordine diverso' : ''}</small></td>
      <td><div class="azr"><button class="s p rg_c" data-i="${i}">Confronta</button><button class="s p rg_i" data-i="${i}">Sono diverse</button><button class="b p rg_u" data-i="${i}" data-b="b" title="La scheda B diventa una revisione della A">B è revisione di A</button><button class="s p rg_u" data-i="${i}" data-b="a" title="La scheda A diventa una revisione della B">A è revisione di B</button></div></td></tr>`).join('')}</table></details></div>`);
    attivaFiltri('rag'); }
  document.querySelectorAll('.rg_c').forEach((b) => { b.onclick = async () => { const d = ragg[+b.dataset.i]; try { dlg(`<h3>Confronto</h3>${htmlConfronto(await api(`/libreria/confronta?a=${d.a.id}&b=${d.b.id}`))}<p><button class="s" data-chiudi>Chiudi</button></p>`); } catch (e) { flash(e.message, false); } }; });
  document.querySelectorAll('.rg_u').forEach((b) => { b.onclick = () => { const d = ragg[+b.dataset.i], base = d[b.dataset.b === 'b' ? 'a' : 'b'], rv = d[b.dataset.b];
    if (confirm(`«${rv.nome}» diventa una revisione di «${base.nome}». ${d.riepilogo.punti ? 'Ci sono ' + d.riepilogo.punti + ' voci con punteggi diversi: nel confronto tra revisioni le vedrai evidenziate. ' : ''}Le scene che la usano restano com'è. Le voci vengono messe nello stesso ordine della prima. Procedere?`)) fai(() => api('/libreria/raggruppamenti', { body: { base: base.id, revisione: rv.id, allinea: true } }), 'Schede riunite in revisioni'); }; });
  document.querySelectorAll('.rg_i').forEach((b) => { b.onclick = () => { const d = ragg[+b.dataset.i]; fai(() => api('/libreria/doppioni/ignora', { body: { a: d.a.id, b: d.b.id } }), 'Non verranno più proposte'); }; });
  document.querySelectorAll('.dp_u').forEach((b) => { b.onclick = () => { const d = dopp[+b.dataset.i], dup = d[b.dataset.dup], tieni = d[b.dataset.dup === 'a' ? 'b' : 'a'];
    if (confirm(`Unire «${dup.nome}» in «${tieni.nome}»? La prima verrà eliminata.`)) fai(() => api(`/libreria/patologie/${dup.id}/unisci`, { body: { in: tieni.id } }), 'Schede unite'); }; });
  document.querySelectorAll('.dp_i').forEach((b) => { b.onclick = () => { const d = dopp[+b.dataset.i]; fai(() => api('/libreria/doppioni/ignora', { body: { a: d.a.id, b: d.b.id } }), 'Non verranno più proposte'); }; });
  const [prom, cond, cat, regioniTutte] = await Promise.all([api('/promozioni').catch(() => []), api('/scene-condivise').catch(() => []), api('/catalogo').catch(() => ({ voci: [] })), api('/regioni').catch(() => [])]);
  const appr = cat.approvatore || admin();
  const stPr = { in_attesa: '<span class="tag">in attesa</span>', approvata: '<span class="tag ok">approvata</span>', rifiutata: '<span class="tag no">rifiutata</span>', ritirata: '<span class="tag">ritirata</span>' };
  const sceltaRegioni = (sel, escludi) => `<div class="regioni" style="columns:2;font-size:14px">${regioniTutte.filter((r) => r !== escludi).map((r) => `<label style="display:block;color:inherit;font-size:14px"><input type="checkbox" class="rg" value="${esc(r)}" ${sel.includes(r) ? 'checked' : ''}> ${esc(r)}</label>`).join('')}</div>`;
  const prop = (x) => x.tipo === 'scena' ? `Scena ${esc(x.scena)} · ${esc(x.scena_titolo)}<br><small>${esc(x.evento || '')}</small>` : `Scheda «${esc(x.scheda)}»`;
  if (prom.length) $('#app').insertAdjacentHTML('beforeend', `<div class="card"><h3>Proposte alla regione${prom.filter((x) => x.stato === 'in_attesa').length ? ` (${prom.filter((x) => x.stato === 'in_attesa').length} in attesa)` : ''}</h3>
    <table><tr><th>Cosa</th><th>Da</th><th>Controllo catalogo</th><th>Stato</th><th></th></tr>${prom.map((x) => `<tr><td>${prop(x)}<br><small>${x.tipo === 'scena' ? 'scena intera' : 'solo schede'}${x.nota ? ' · ' + esc(x.nota) : ''}</small></td>
      <td>${esc(x.comitato || '')}<br><small>${esc(x.proponente || '')} → ${esc(x.regione || '')}${x.automatica ? ' · automatica' : ''}</small></td>
      <td>${(x.controllo || []).map((c) => `<span class="tag ${c.stato === 'nuova' ? 'ok' : c.stato === 'identica' ? 'no' : ''}">${c.stato}</span> <small>${esc(c.titolo)}${c.con ? ' ≈ ' + esc(c.con.nome) : ''}</small>`).join('<br>')}</td>
      <td>${stPr[x.stato]}${x.motivo ? `<br><small>${esc(x.motivo)}</small>` : ''}</td>
      <td>${x.stato === 'in_attesa' && appr ? `<button class="b p pr_ok" data-id="${x.id}">Approva…</button> <button class="x p pr_no" data-id="${x.id}">Rifiuta</button>` : ''}</td></tr>`).join('')}</table></div>`);
  if (cat.voci.length) $('#app').insertAdjacentHTML('beforeend', `<div class="card"><h3>Catalogo ${cat.regione ? 'di ' + esc(cat.regione) : ''}</h3>
    <p class="nota">${appr ? 'Decidi a chi rendere disponibile ogni elemento: ai comitati della tua regione e/o ad altre regioni. Il materiale ricevuto da altre regioni diventa visibile ai tuoi comitati solo se lo spunti tu.' : 'Materiale reso disponibile dalla tua regione.'}</p>
    <table><tr><th>Elemento</th><th>Regione</th><th>${appr ? 'Disponibile ai comitati' : ''}</th><th>${appr ? 'Condiviso con' : ''}</th></tr>${cat.voci.map((v) => { const mia = v.proprietaria === cat.regione || (admin() && v.origine);
      return `<tr><td>${v.tipo === 'scena' ? 'Scena' : 'Scheda'} · ${esc(v.nome)}</td><td>${esc(v.proprietaria || '')}</td>
      <td>${appr ? `<input type="checkbox" class="cg_com" data-t="${v.tipo}" data-id="${v.id}" data-mia="${mia ? 1 : 0}" ${v.comitati ? 'checked' : ''}>` : ''}</td>
      <td>${appr && mia ? `${v.con_regioni.length ? v.con_regioni.length + ' regioni' : 'nessuna'} <button class="s p cg_reg" data-t="${v.tipo}" data-id="${v.id}">Scegli…</button>` : ''}</td></tr>`; }).join('')}</table></div>`);
  if (cond.length) { $('#app').insertAdjacentHTML('beforeend', `<div class="card" id="b_sco"><details><summary><h3 style="display:inline">Scene del catalogo (${cond.length})</h3></summary>
    ${barraFiltri('sco', { testo: true, gare: [...new Set(cond.map((x) => x.evento_codice || '-'))].sort(), anni: [...new Set(cond.map((x) => x.anno).filter(Boolean))].sort().reverse(), tip: true })}
    <table><tr><th>Scena e gara</th><th>Regione</th><th>Schede</th><th></th></tr>${cond.map((x) => `<tr data-n="${esc((x.codice + ' ' + x.titolo + ' ' + (x.evento_codice || '') + ' ' + (x.evento || '')).toLowerCase())}" data-g="${esc(x.evento_codice || '')}" data-a="${esc(x.anno || '')}" data-t="${x.evento_tipo === 'olimpiadi' ? 'olimpiadi' : 'gara'}"><td><strong>${esc(x.codice)}</strong> · ${esc(x.titolo)}<br><span class="tag ok">${esc(x.evento_codice || x.evento || '')}</span>${x.anno ? ` <small>${esc(x.anno)}</small>` : ''}</td><td>${esc(x.condivisa)}</td><td>${x.schede}</td>
      <td><button class="s p co_cp" data-id="${x.id}" data-t="${esc(x.titolo)}">Copia in un evento…</button></td></tr>`).join('')}</table></details></div>`);
    attivaFiltri('sco'); }
  document.querySelectorAll('.cg_com').forEach((i) => { i.onchange = () => fai(() => api(`/condivisione/${i.dataset.t}/${i.dataset.id}${i.dataset.mia === '1' ? '' : '/ricevuta'}`, { method: 'PUT', body: { comitati: i.checked } }), i.checked ? 'Disponibile ai comitati' : 'Non più disponibile ai comitati'); });
  document.querySelectorAll('.cg_reg').forEach((b) => { b.onclick = () => { const v = cat.voci.find((x) => x.id === b.dataset.id && x.tipo === b.dataset.t);
    dlg(`<h3>Condividi con altre regioni</h3><p class="nota">Le regioni spuntate vedono questo elemento (gli approvatori); sta a loro renderlo disponibile ai propri comitati.</p>
      <p><button class="s p" id="rg_t">Tutte</button> <button class="s p" id="rg_n">Nessuna</button></p>${sceltaRegioni(v.con_regioni, cat.regione)}
      <p><button class="b" id="rg_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
    $('#rg_t').onclick = () => document.querySelectorAll('.rg').forEach((c) => { c.checked = true; }); $('#rg_n').onclick = () => document.querySelectorAll('.rg').forEach((c) => { c.checked = false; });
    $('#rg_ok').onclick = () => { const r = [...document.querySelectorAll('.rg:checked')].map((c) => c.value); chiudi(); fai(() => api(`/condivisione/${b.dataset.t}/${b.dataset.id}`, { method: 'PUT', body: { regioni: r } }), 'Condivisione aggiornata'); }; }; });
  document.querySelectorAll('.pr_ok').forEach((b) => { b.onclick = () => { const x = prom.find((q) => q.id === b.dataset.id);
    dlg(`<h3>Approva: ${x.tipo === 'scena' ? 'scena ' + esc(x.scena_titolo) : esc(x.scheda)}</h3><p class="nota">Proposta di ${esc(x.comitato || '')}. Confronto con il catalogo:</p>
      ${(x.controllo || []).map((c, i) => `<p><span class="tag ${c.stato === 'nuova' ? 'ok' : c.stato === 'identica' ? 'no' : ''}">${c.stato}</span> <strong>${esc(c.titolo)}</strong>${c.con ? ` ≈ «${esc(c.con.nome)}» (${Math.round(c.somiglianza * 100)}%)` : ''}
        ${c.stato === 'simile' ? `<br><label style="font-size:14px;color:inherit"><input type="checkbox" class="pe" value="${esc(c.titolo)}"> non aggiungerla: usa quella esistente (altrimenti entra come variante)</label>` : ''}
        ${c.stato === 'identica' ? '<br><small>Non verrà creata: è già in catalogo.</small>' : ''}</p>`).join('')}
      <label style="font-size:14px;color:inherit"><input type="checkbox" id="ap_com"> Rendi subito disponibile ai comitati della regione</label>
      <label style="margin-top:8px">Condividi con altre regioni</label><select id="ap_rg"><option value="">Nessuna per ora</option><option value="tutte">Tutte le regioni</option></select>
      <p><button class="b" id="ap_ok">Approva</button> <button class="s" data-chiudi>Annulla</button></p>`);
    $('#ap_ok').onclick = () => { const body = { comitati: $('#ap_com').checked, escludi: [...document.querySelectorAll('.pe:checked')].map((c) => c.value) }; if ($('#ap_rg').value) body.regioni = $('#ap_rg').value; chiudi(); fai(() => api(`/promozioni/${x.id}/approva`, { body }), 'Approvata e catalogata'); }; }; });
  document.querySelectorAll('.pr_no').forEach((b) => { b.onclick = () => { const m = prompt('Motivo del rifiuto (facoltativo)'); if (m === null) return; fai(() => api(`/promozioni/${b.dataset.id}/rifiuta`, { body: { motivo: m } }), 'Proposta rifiutata'); }; });
  document.querySelectorAll('.co_cp').forEach((b) => { b.onclick = () => {
    dlg(`<h3>Copia «${esc(b.dataset.t)}» in un evento</h3><label>Evento</label><select id="cc_e">${eventi.filter((e) => !e.archiviato).map((e) => `<option value="${e.id}">${esc(e.codice)} – ${esc(e.nome)}</option>`).join('')}</select>
      <label>Codice della nuova scena</label><input id="cc_c" maxlength="3" placeholder="A">
      <p><button class="b" id="cc_ok">Copia</button> <button class="s" data-chiudi>Annulla</button></p>`);
    $('#cc_ok').onclick = async () => { try { await api(`/scene-condivise/${b.dataset.id}/copia`, { body: { eventoDestId: $('#cc_e').value, nuovoCodice: $('#cc_c').value.trim().toUpperCase() } }); chiudi(); flash('Scena copiata nell\'evento'); } catch (e) { flash(e.message, false); } }; }; });
  document.querySelectorAll('.cv_pdf').forEach((b) => { b.onclick = () => anteprimaCanovaccio(canov.find((c) => c.id === b.dataset.id)); });
  document.querySelectorAll('.cv_del').forEach((b) => { b.onclick = () => { if (confirm('Eliminare il canovaccio? Le scene collegate restano, senza canovaccio.')) fai(() => api(`/canovacci/${b.dataset.id}`, { method: 'DELETE' }), 'Canovaccio eliminato'); }; });
  document.querySelectorAll('.an').forEach((b) => { b.onclick = async () => { const p = pat.find((x) => x.id === b.dataset.id); anteprimaScheda(p); }; });
  document.querySelectorAll('.pub').forEach((b) => { b.onclick = () => { if (confirm('Pubblicare la scheda? Dopo averla controllata sarà utilizzabile nelle scene e negli esami.')) fai(() => api(`/libreria/patologie/${b.dataset.id}/pubblica`, { body: {} }), 'Scheda pubblicata'); }; });
  $('#ai').onclick = async () => { const st = await api('/ai/stato').catch((e) => ({ errore: e.message }));
    dlg(`<h3>Genera una scheda con l'AI</h3><p class="nota">L'AI prepara una bozza: la ritrovi qui in libreria con l'etichetta «Bozza». Rileggila e correggila prima di pubblicarla: non usare mai una scheda generata senza controllarla.</p>
      <label>Argomento</label><input id="ai_a" placeholder="es. Ictus, Frattura di femore, Overdose da oppioidi">
      <label>Indicazioni (facoltative)</label><textarea id="ai_i" rows="3" placeholder="es. solo valutazione primaria, per soccorritori TSSA, circa 15 voci"></textarea>
      <label>Servizio</label><select id="ai_p"><option value="gemini" ${st.predefinito || (st.personali || []).includes('gemini') ? '' : 'disabled'}>Gemini ${st.predefinito ? '(del sito)' : (st.personali || []).includes('gemini') ? '(tua chiave)' : '— non attivo'}</option>
        <option value="anthropic" ${(st.personali || []).includes('anthropic') ? '' : 'disabled'}>Claude ${(st.personali || []).includes('anthropic') ? '(tua chiave)' : '— serve la tua chiave'}</option>
        <option value="openai" ${(st.personali || []).includes('openai') ? '' : 'disabled'}>ChatGPT ${(st.personali || []).includes('openai') ? '(tua chiave)' : '— serve la tua chiave'}</option></select>
      <details style="margin-top:8px"><summary>Usa una mia chiave personale</summary><div class="riga"><div><label>Servizio</label><select id="k_p"><option value="gemini">Gemini</option><option value="anthropic">Claude</option><option value="openai">ChatGPT</option></select></div>
        <div style="flex:3"><label>Chiave</label><input id="k_k" type="password" autocomplete="off" placeholder="incolla qui la chiave: resta cifrata sul sito"></div><div class="stretto"><button class="s" id="k_ok">Salva chiave</button></div></div></details>
      <label>Modello</label><select id="ai_m"><option value="">Predefinito</option></select><p class="nota" id="ai_mn"></p>
      <p><button class="b" id="ai_ok">Genera bozza</button> <button class="s" data-chiudi>Annulla</button></p>`);
    const caricaModelli = async () => { const pv = $('#ai_p').value, m = $('#ai_m'); m.innerHTML = '<option value="">Predefinito</option>'; $('#ai_mn').textContent = '';
      if (pv !== 'gemini' && !(st.personali || []).includes(pv)) return;
      try { const r = await api('/ai/modelli/' + pv); m.innerHTML = r.modelli.map((x) => `<option value="${esc(x.id)}" ${x.id === r.scelto ? 'selected' : ''}>${esc(x.nome)}${x.id === r.predefinito ? ' (predefinito)' : ''}</option>`).join(''); if (!r.dalla_chiave) $('#ai_mn').textContent = 'Elenco di riserva: la chiave non ha restituito i modelli.'; }
      catch (e) { $('#ai_mn').textContent = e.message; $('#ai_mn').style.color = '#C62828'; } };
    $('#ai_p').onchange = caricaModelli; caricaModelli();
    $('#k_ok').onclick = async () => { try { await api('/me/chiavi-ai', { method: 'PUT', body: { provider: $('#k_p').value, chiave: $('#k_k').value } }); flash('Chiave salvata'); chiudi(); $('#ai').click(); } catch (e) { flash(e.message, false); } };
    $('#ai_ok').onclick = () => { const a = $('#ai_a').value.trim(); if (a.length < 3) return flash('Scrivi l\'argomento', false); const body = { argomento: a, indicazioni: $('#ai_i').value, provider: $('#ai_p').value, modello: $('#ai_m').value || undefined };
      $('#ai_ok').disabled = true; $('#ai_ok').textContent = 'Sto generando…';
      api('/libreria/genera', { body }).then(() => { chiudi(); render(); flash('Bozza creata: controllala e pubblicala'); }).catch((e) => { flash(e.message, false); $('#ai_ok').disabled = false; $('#ai_ok').textContent = 'Genera bozza'; }); }; };
  if ($('#vp')) $('#vp').onclick = () => vai('punteggi');
  if ($('#vcom')) $('#vcom').onchange = () => { localStorage.setItem('libComitati', $('#vcom').checked ? '1' : '0'); render(); };
}
function editorPatologia(p, voci, nuova = false) {
  const sc = cache.scale.map((s) => s.codice);
  const riga = (v = {}) => `<tr><td><input class="r_sez" value="${esc(v.sezione || '')}" placeholder="sezione"></td><td><input class="r_tx" value="${esc(v.testo || '')}" placeholder="testo della voce"></td>
    <td><select class="r_sc">${cache.scale.map((x) => `<option value="${esc(x.codice)}" ${x.codice === (v.scala || 'Standard') ? 'selected' : ''}>${esc(x.codice)} (${LIV.map((l) => x[l]).filter((n) => n !== null && n !== undefined).join(',')})</option>`).join('')}</select></td>
    <td class="csep"><input type="checkbox" class="r_sep" ${v.is_sep ? 'checked' : ''}></td>
    <td style="white-space:nowrap"><button class="s p su" title="Sposta su">↑</button> <button class="s p gi" title="Sposta giù">↓</button> <button class="b p piu" title="Aggiungi una voce sotto, nella stessa sezione">＋</button> <button class="x p rm">✕</button></td></tr>`;
  const dir = admin() || (me.aree || []).includes('schede'), sola = !!(p && p.id && !nuova && (p.comitato ? (dir && !admin()) : !dir));
  dlg(`<h3>${p && !nuova ? (sola ? 'Scheda' : 'Modifica') : 'Nuova'} scheda${p?.comitato ? ` <small>(privata · ${esc(p.comitato)})</small>` : ''}</h3>${sola ? '<p class="nota">Solo lettura: usa «Copia» per averne una tua da modificare.</p>' : ''}<div class="riga">
    <div><label>Nome</label><input id="pt_n" value="${esc(p?.nome || '')}"></div><div><label>Sigla (3 lettere)</label><input id="pt_s" maxlength="4" value="${esc(p?.sigla || '')}"></div></div>
    <div class="riga"><div><label>Categoria</label><select id="pt_mc"><option value="">— da classificare —</option>${(cache.macro || []).map((m) => `<option value="${m.codice}" ${p?.macro === m.codice ? 'selected' : ''}>${esc(m.nome)}</option>`).join('')}</select></div>
    <div><label>Categoria secondaria</label><select id="pt_mc2"><option value="">nessuna</option>${(cache.macro || []).map((m) => `<option value="${m.codice}" ${p?.macro2 === m.codice ? 'selected' : ''}>${esc(m.nome)}</option>`).join('')}</select></div>
    <div><label>Gravità</label><select id="pt_gr"><option value="">—</option>${['rosso', 'giallo', 'verde'].map((g) => `<option value="${g}" ${p?.gravita === g ? 'selected' : ''}>${g}</option>`).join('')}</select></div></div>
    <div class="riga"><div><label>Patologia (gruppo)</label><input id="pt_c" list="dl_cat" value="${esc(p ? categoriaDi(p) : '')}" placeholder="es. Ictus"><datalist id="dl_cat">${[...new Set((cache.pat || []).map(categoriaDi))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
    <div><label>Seconda patologia (facoltativa)</label><input id="pt_c2" list="dl_cat" value="${esc(p?.categoria2 || '')}" placeholder="es. Frattura polso"></div>
    <div class="stretto"><label>BLSD</label><input type="checkbox" id="pt_b" ${p?.is_bls ? 'checked' : ''}></div><div class="stretto"><label>DIU</label><input type="checkbox" id="pt_d" ${p?.is_diu ? 'checked' : ''}></div><div class="stretto"><label>Master</label><input type="checkbox" id="pt_m" ${p?.is_master ? 'checked' : ''}></div></div>
    <div class="riga" style="align-items:center"><strong>Si usa in:</strong> ${TIPOLOGIE.map(([k, n]) => `<label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" class="pt_ti" value="${k}" style="width:auto" ${(p && p.tipologie ? p.tipologie : [fam === 'corsi' ? 'skill' : 'gara']).includes(k) ? 'checked' : ''}> ${n}</label>`).join('')}</div>
    ${(p?.tipologie || []).includes('skill') || (p?.tipologie || []).includes('megacode') ? `<div class="riga"><div style="flex:1"><label>Errori gravi (uno per riga, si stampano nel riquadro della scheda)</label><textarea id="pt_eg" rows="3" style="width:100%">${esc((p?.errori_gravi || []).join('\n'))}</textarea></div></div>` : ''}
    <div id="pt_sk"></div>
    ${(p?.tipologie || []).includes('skill') && !(p?.tipologie || []).includes('gara') && voci.length && voci.length < 10 ? `<p class="nota" style="color:#a15c00">Questa skill ha solo ${voci.length} voci: sotto le 10 le fasce di punteggio non hanno molto senso. Meglio accorparla in un'altra skill o aggiungere voci.</p>` : ''}<table class="voci" id="pt_t"><tr><th>Sezione</th><th>Voce</th><th>Scala</th><th class="csep">SEP</th><th></th></tr>${voci.map(riga).join('')}</table>
    <p><button class="s" id="pt_add">+ Voce</button> <button class="b" id="pt_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
  const t = $('#pt_t');
  // skill incorporate (schede composte, es. la Valutazione di un Mega Code): ognuna si apre dopo la voce indicata, con punteggio proprio
  let incorp = null;
  if (p && p.id && !nuova && !sola) api(`/libreria/patologie/${p.id}/skill`).then((l) => {
    incorp = l; const skills = (cache.pat || []).filter((x) => x.id !== p.id && Array.isArray(x.tipologie) && x.tipologie.includes('skill') && !x.tipologie.includes('gara') && !x.tipologie.includes('olimpiadi') || x.categoria === 'Esame TSSA');
    const nVoci = () => t.rows.length - 1;
    const disegna = () => { $('#pt_sk').innerHTML = `<p><strong>Skill incorporate</strong> <small>(si aprono dentro la scheda, con punteggio, fasce ed errori gravi propri; i loro punti non entrano nel totale)</small></p>
      ${incorp.map((x, i) => `<p>${esc(x.nome)} — dopo la voce n° <input type="number" min="0" max="${nVoci()}" value="${x.dopo_ordine}" class="sk_n" data-i="${i}" style="width:70px"> <button class="x p sk_x" data-i="${i}">✕</button></p>`).join('') || '<p><em>nessuna</em></p>'}
      <p><select id="sk_s"><option value="">+ aggiungi una skill…</option>${skills.filter((s) => !incorp.some((x) => x.skill_id === s.id)).map((s) => `<option value="${s.id}">${esc(s.nome)}</option>`).join('')}</select></p>`;
      document.querySelectorAll('.sk_n').forEach((e) => { e.onchange = () => { incorp[+e.dataset.i].dopo_ordine = Math.max(0, Math.min(nVoci(), +e.value || 0)); }; });
      document.querySelectorAll('.sk_x').forEach((e) => { e.onclick = () => { incorp.splice(+e.dataset.i, 1); disegna(); }; });
      $('#sk_s').onchange = () => { const s = skills.find((q) => q.id === $('#sk_s').value); if (s) { incorp.push({ skill_id: s.id, nome: s.nome, dopo_ordine: nVoci() }); disegna(); } }; };
    disegna();
  }).catch(() => {});
  $('#pt_mc').onchange = () => { const m = (cache.macro || []).find((x) => x.codice === $('#pt_mc').value); if (m && !$('#pt_gr').value) $('#pt_gr').value = m.gravita; };
  if (sola) { $('#pt_ok').hidden = true; $('#pt_add').hidden = true; document.querySelectorAll('#dlg input, #dlg select').forEach((e) => { e.disabled = true; }); t.querySelectorAll('button').forEach((b) => { b.hidden = true; }); }
  $('#pt_add').onclick = () => { const last = t.querySelector('tr:last-child .r_sez'); t.insertAdjacentHTML('beforeend', riga({ sezione: last && last.closest('tr') !== t.rows[0] ? last.value : '' })); t.lastElementChild.querySelector('.r_tx').focus(); };
  t.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; const tr = b.closest('tr');
    if (b.classList.contains('piu')) { tr.insertAdjacentHTML('afterend', riga({ sezione: tr.querySelector('.r_sez').value, scala: tr.querySelector('.r_sc').value })); tr.nextElementSibling.querySelector('.r_tx').focus(); return; }
    if (b.classList.contains('rm')) tr.remove(); else if (b.classList.contains('su') && tr.previousElementSibling?.querySelector('.r_tx')) tr.previousElementSibling.before(tr);
    else if (b.classList.contains('gi') && tr.nextElementSibling) tr.nextElementSibling.after(tr); };
  $('#pt_ok').onclick = () => {
    const vv = [...t.querySelectorAll('tr')].slice(1).map((tr) => ({ sezione: tr.querySelector('.r_sez').value.trim(), testo: tr.querySelector('.r_tx').value.trim(),
      scala: tr.querySelector('.r_sc').value, is_sep: tr.querySelector('.r_sep').checked })).filter((v) => v.testo);
    if (vv.some((v) => !v.sezione)) return alert('Ogni voce deve avere una sezione');
    const body = { nome: $('#pt_n').value.trim(), sigla: $('#pt_s').value.trim().toUpperCase(), is_bls: $('#pt_b').checked, is_diu: $('#pt_d').checked, is_master: $('#pt_m').checked, categoria: $('#pt_c').value.trim(), categoria2: $('#pt_c2').value.trim(), macro: $('#pt_mc').value, macro2: $('#pt_mc2').value, gravita: $('#pt_gr').value, tipologie: [...document.querySelectorAll('#dlg .pt_ti')].filter((c) => c.checked).map((c) => c.value), voci: vv };
    if (!body.nome || !body.sigla) return alert('Nome e sigla obbligatori');
    if (!body.tipologie.length) return alert('Scegli almeno una tipologia: Gara, Olimpiadi, Mega Code o Skill');
    if ($('#pt_eg')) body.errori_gravi = $('#pt_eg').value.split('\n').map((x) => x.trim()).filter(Boolean);
    chiudi();
    fai(() => p && p.id ? api(`/libreria/patologie/${p.id}`, { method: 'PUT', body }).then(async (r) => { if (incorp) await api(`/libreria/patologie/${p.id}/skill`, { method: 'PUT', body: { skill: incorp.map((x) => ({ skill_id: x.skill_id, dopo_ordine: x.dopo_ordine })) } }); return r; }) : api('/libreria/patologie', { body: { ...body, codice: body.nome.toUpperCase().replace(/[^A-Z0-9]+/g, '_') + '_' + Date.now().toString(36).toUpperCase() } }), 'Patologia salvata');
  };
}

// ───────── IMPORTA da Excel ─────────
const aBase64 = (file) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => ko(new Error('file illeggibile')); r.readAsDataURL(file); });
async function tImporta() {
  $('#app').innerHTML = `<div class="card"><h3>Importa scene da Excel</h3>
    <p class="nota">Carica i file Excel delle scene (formato GareCRI, oppure il vecchio «All in one» con i fogli Calcolo: lo riconosco da solo). I file con «OLI» nel nome sono considerati Olimpiadi, gli altri gare. Ogni file diventa una scena dell'evento scelto,
      con schede e valutazioni già inserite; le schede entrano anche nella <strong>libreria</strong> come «Tipo · Gara/Olimpiadi Scena». L'evento attivo non viene cambiato.
      Una scena già presente nell'evento non viene sovrascritta, a meno che tu spunti «Sostituisci».</p>
    <input type="file" id="im_f" accept=".xlsx" multiple><div id="im_cfg"></div><div id="im_ris"></div></div>
    <div class="card"><h3>Importa canovacci (.docx)</h3>
    <p class="nota">Carica i documenti di descrizione delle scene (briefing, pazienti, triage, logistica). La lettera e la versione (Gara o Olimpiadi) si riconoscono dal nome del file: se carichi di nuovo lo stesso canovaccio, viene aggiornato. Poi li colleghi alle scene dal tab Scene.</p>
    <div class="riga"><div><label>Codice della gara (es. GPSER-2027, OLIER-2025)</label><input id="cv_g" placeholder="GPSER-2027" style="text-transform:uppercase"></div></div>
    <input type="file" id="cv_f" accept=".docx" multiple><div id="cv_ris"></div></div>`;
  $('#cv_f').onchange = async () => { const fl = [...$('#cv_f').files]; if (!fl.length) return;
    if (!$('#cv_g').value.trim() && !confirm('Non hai scritto il codice della gara: il canovaccio della stessa scena di un\'altra gara senza codice verrebbe sostituito. Continuare senza codice?')) { $('#cv_f').value = ''; return; }
    $('#cv_ris').innerHTML = '<p>⏳ Importo…</p>';
    try { const files = []; for (const f of fl) files.push({ nome: f.name, dati: await aBase64(f) }); const r = await api('/import/canovacci', { body: { files, gara_codice: $('#cv_g').value.trim() } });
      $('#cv_ris').innerHTML = `<table style="margin-top:10px"><tr><th>File</th><th>Esito</th></tr>${r.esiti.map((x) => `<tr><td>${esc(x.file)}</td><td>${x.errore ? `<span class="tag no">✗</span> ${esc(x.errore)}`
        : `<span class="tag ok">✓ ${esc(x.codice)} · ${esc(x.titolo)}</span> ${x.versione === 'olimpiadi' ? 'Olimpiadi' : 'Gara'}, ${x.pazienti} pazienti${x.nuovo ? '' : ' (aggiornato)'}${(x.avvisi || []).length ? '<br><small>⚠ ' + x.avvisi.map(esc).join(' · ') + '</small>' : ''}`}</td></tr>`).join('')}</table>`;
      flash(`Canovacci importati: ${r.esiti.filter((x) => !x.errore).length} su ${r.esiti.length}`, r.esiti.every((x) => !x.errore)); } catch (e) { $('#cv_ris').innerHTML = ''; flash(e.message, false); } };
  let files = [];
  const tipoDi = (f) => (/OLI/i.test(f.name) ? 'olimpiadi' : 'gara');
  const cfg = (tipo) => {
    const ex = eventi.filter((e) => e.tipo === tipo);
    return `<div class="scheda" data-tipo="${tipo}"><strong>Evento per ${tipo === 'gara' ? 'le gare' : 'le Olimpiadi'}</strong>
      <div class="riga"><div><label>Evento</label><select class="ic_ev"><option value="">➕ Nuovo evento…</option>${ex.map((e) => `<option value="${e.id}" selected>${esc(e.codice)} – ${esc(e.nome)}</option>`).join('')}</select></div></div>
      <div class="riga ic_nuovo" ${ex.length ? 'hidden' : ''}><div><label>Codice</label><input class="ic_cod" value="${tipo === 'gara' ? '' : 'OLI-' + new Date().getFullYear()}" placeholder="${tipo === 'gara' ? 'GPSER-2027' : 'OLI-2026'}"></div>
        <div><label>Nome</label><input class="ic_nome" value="${tipo === 'gara' ? '' : 'Olimpiadi di primo soccorso'}"></div>
        <div><label>Luogo</label><input class="ic_luogo"></div><div><label>Data</label><input class="ic_data" type="date"></div></div>
      <div class="riga ic_nuovo" ${ex.length ? 'hidden' : ''}><div style="flex:2"><label>Squadre (facoltative, una per riga: 1-Carpineti)</label><textarea class="ic_sq" rows="3"></textarea></div>
        <div><label>Storico</label><label style="font-size:14px;color:inherit"><input type="checkbox" class="ic_sto"> archivia la gara (solo consultazione)</label></div></div></div>`;
  };
  const disegna = () => {
    const tipi = [...new Set(files.map((f) => f.tipo))];
    $('#im_cfg').innerHTML = files.length ? `<table style="margin-top:10px"><tr><th>File</th><th>Tipo</th><th>Esito</th></tr>${files.map((f, i) => `<tr><td>${esc(f.file.name)}<br><small>${Math.round(f.file.size / 1024)} KB</small></td>
      <td><select class="im_t" data-i="${i}"><option value="gara" ${f.tipo === 'gara' ? 'selected' : ''}>gara</option><option value="olimpiadi" ${f.tipo === 'olimpiadi' ? 'selected' : ''}>olimpiadi</option></select></td>
      <td id="im_e${i}"><small>da importare</small></td></tr>`).join('')}</table>${tipi.map(cfg).join('')}
      <p><label style="font-size:14px;color:inherit"><input type="checkbox" id="im_val"> <strong>Sono file compilati</strong>: importa le <em>valutazioni</em> (le «x» dei giudici) nelle scene già presenti dell'evento scelto, una squadra per file</label></p>
      <p><label style="font-size:14px;color:inherit"><input type="checkbox" id="im_sost"> <strong>Sostituisci</strong> le scene già presenti: cancella le loro valutazioni e le reimporta dal file</label></p>
      <p><button class="b" id="im_go">Importa ${files.length} file</button></p>` : '';
    document.querySelectorAll('.im_t').forEach((sel) => { sel.onchange = () => { files[sel.dataset.i].tipo = sel.value; disegna(); }; });
    document.querySelectorAll('.ic_ev').forEach((sel) => { sel.onchange = () => { sel.closest('.scheda').querySelectorAll('.ic_nuovo').forEach((x) => { x.hidden = sel.value !== ''; }); }; });
    if ($('#im_go')) $('#im_go').onclick = vai;
  };
  const vai = async () => {
    const dest = {};
    for (const blocco of document.querySelectorAll('#im_cfg .scheda')) {
      const t = blocco.dataset.tipo, id = blocco.querySelector('.ic_ev').value;
      dest[t] = id ? { evento_id: id } : { evento: { codice: blocco.querySelector('.ic_cod').value.trim(), nome: blocco.querySelector('.ic_nome').value.trim(),
        luogo: blocco.querySelector('.ic_luogo').value.trim(), data: blocco.querySelector('.ic_data').value || null,
        squadre: blocco.querySelector('.ic_sq').value, storico: blocco.querySelector('.ic_sto').checked } };
      if (!id && (!dest[t].evento.codice || !dest[t].evento.nome)) return flash('Per un nuovo evento servono codice e nome', false);
    }
    const sostituisci = $('#im_sost').checked, valutazioni = $('#im_val').checked;
    if (valutazioni && Object.values(dest).some((x) => !x.evento_id)) return flash('Per le valutazioni scegli un evento esistente che contiene già le scene', false);
    if (sostituisci && !confirm('Le scene già presenti, con le loro valutazioni, verranno cancellate e ricaricate dai file. Continuare?')) return;
    $('#im_go').disabled = true; document.querySelectorAll('.im_t, .ic_ev').forEach((x) => (x.disabled = true));
    let ok = 0, ko = 0;
    for (const [i, f] of files.entries()) {
      const cella = $(`#im_e${i}`); cella.innerHTML = '⏳ in corso…';
      try {
        const r = await api('/import/excel', { body: { dati: await aBase64(f.file), tipo: f.tipo, sostituisci, valutazioni, ...dest[f.tipo] } });
        cella.innerHTML = `<span class="tag ok">✓ scena ${esc(r.scenaCodice)}</span> ${esc(r.scenaTitolo)}<br><small>${r.schede} schede · ${r.voci} voci · ${r.squadre} squadre · ${r.risposte} valutazioni</small>
          ${r.avvisi.length ? '<br><small>⚠ ' + [...new Set(r.avvisi)].slice(0, 4).map(esc).join(' · ') + '</small>' : ''}`;
        ok++;
      } catch (e) { cella.innerHTML = `<span class="tag no">✗</span> ${esc(e.message)}`; ko++; }
    }
    await caricaEventi();
    flash(`Importazione terminata: ${ok} file importati${ko ? `, ${ko} non importati` : ''}`, ko === 0);
  };
  $('#im_f').onchange = () => { files = [...$('#im_f').files].sort((a, b) => a.name.localeCompare(b.name)).map((file) => ({ file, tipo: tipoDi(file) })); disegna(); };
}

// ───────── SEGRETERIA: arrivi e badge ─────────
const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const oraIt = (d) => new Date(d).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
async function pdfUrl(path) {
  const r = await fetch('/api' + path, { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.errore || r.statusText); }
  return URL.createObjectURL(await r.blob());
}
// anteprima del badge in una finestra, con scelta del formato e stampa
function anteprimaBadge(S, { iscritto, ambito = 'tutti', titolo }) {
  let url = null;
  const q = iscritto ? `iscritto=${iscritto}` : `ambito=${encodeURIComponent(ambito)}`;
  dlg(`<div style="min-width:min(840px,88vw)"><h3>${esc(titolo)}</h3><div class="riga"><div><label>Formato del badge</label><select id="bd_f">${S.formati.map((f) => `<option value="${f.id}" ${f.id === S.formato ? 'selected' : ''}>${esc(f.nome)}${f.sistema ? '' : ' (' + f.larghezza_mm + '×' + f.altezza_mm + ' mm)'}</option>`).join('')}</select></div>
    <div class="stretto"><button class="b" id="bd_p">Stampa</button> <button class="s" id="bd_o">Apri in una scheda</button> <button class="s" data-chiudi>Chiudi</button></div></div>
    <iframe id="bd_if" title="Anteprima badge" style="width:100%;height:62vh;border:1px solid #ccc;margin-top:8px;background:#eee"></iframe></div>`);
  const carica = async () => {
    try { const nuovo = await pdfUrl(`/eventi/${ev.id}/badge.pdf?${q}&formato=${$('#bd_f').value}`); if (url) URL.revokeObjectURL(url); url = nuovo; $('#bd_if').src = url; }
    catch (e) { $('#bd_if').srcdoc = `<p style="font-family:sans-serif;color:#b00;padding:12px">${esc(e.message)}</p>`; }
  };
  $('#bd_f').onchange = () => { S.formato = $('#bd_f').value; api(`/eventi/${ev.id}/formato-badge`, { method: 'PUT', body: { formato_badge_id: S.formato } }).catch(() => {}); carica(); };
  $('#bd_p').onclick = () => { const f = $('#bd_if').contentWindow; f.focus(); f.print(); };
  $('#bd_o').onclick = () => { if (url) window.open(url, '_blank'); };
  carica();
}
function dialogFormati(S) {
  dlg(`<h3>Formati dei badge</h3><table>${S.formati.map((f) => `<tr><td>${esc(f.nome)}</td><td>${f.larghezza_mm} × ${f.altezza_mm} mm</td><td>${f.sistema ? '<span class="tag">già pronto</span>' : `<button class="x p fd" data-id="${f.id}">Elimina</button>`}</td></tr>`).join('')}</table>
    <h3 style="margin-top:14px">Nuovo formato</h3><div class="riga"><div><label>Nome (facoltativo)</label><input id="fm_n" placeholder="es. A6"></div><div><label>Larghezza (mm)</label><input id="fm_w" type="number" min="30" max="300"></div><div><label>Altezza (mm)</label><input id="fm_h" type="number" min="30" max="300"></div></div>
    <p><button class="b" id="fm_ok">Aggiungi</button> <button class="s" data-chiudi>Chiudi</button></p>`);
  $('#fm_ok').onclick = () => { chiudi(); fai(() => api('/badge/formati', { body: { nome: $('#fm_n').value, larghezza_mm: Number($('#fm_w').value), altezza_mm: Number($('#fm_h').value) } }), 'Formato aggiunto'); };
  document.querySelectorAll('.fd').forEach((b) => { b.onclick = () => { chiudi(); fai(() => api(`/badge/formati/${b.dataset.id}`, { method: 'DELETE' }), 'Formato eliminato'); }; });
}
function dialogIscritto(S, x = null) {
  const optR = Object.entries(S.ruoli).map(([k, v]) => `<option value="${k}" ${(x ? x.ruolo : 'partecipante_membro') === k ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const optS = `<option value="">— nessuna —</option>` + S.squadre.map((q) => `<option value="${q.id}" ${x && x.squadra_id === q.id ? 'selected' : ''}>${esc(q.nome)}${q.comitato ? ' · ' + esc(q.comitato) : ''}</option>`).join('');
  const f = (id, et, v = '', extra = '') => `<div><label>${et}</label><input id="${id}" value="${esc(v)}" ${extra}></div>`;
  dlg(`<h3>${x ? 'Modifica iscrizione' : 'Aggiungi una persona alla gara'}</h3>
    ${x ? `<p><b>${esc(x.cognome)} ${esc(x.nome)}</b></p>` : `<label>Cerca in anagrafica</label><input id="ag_q" placeholder="cognome, nome o comitato" autocomplete="off"><div id="ag_r" class="ris"></div>
    <div class="riga">${f('ag_c', 'Cognome *')}${f('ag_n', 'Nome *')}${f('ag_co', 'Comitato')}${f('ag_p', 'Prov.', '', 'maxlength="2" style="width:4em"')}</div>
    <p class="nota">Se non è in anagrafica, scrivi i dati: viene aggiunto automaticamente.</p>`}
    <div class="riga"><div><label>Ruolo</label><select id="ag_r_">${optR}</select></div><div><label>Squadra (obbligatoria per chi gareggia, allena o accompagna)</label><select id="ag_s">${optS}</select></div></div>
    ${x ? '' : '<p><label style="font-size:15px;color:inherit"><input type="checkbox" id="ag_arr" checked> segna subito come arrivato</label></p>'}
    <p class="err" id="ag_e" hidden></p><p><button class="b" id="ag_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
  let pid = null, t = null;
  if (!x) {
    $('#ag_q').oninput = () => { clearTimeout(t); t = setTimeout(async () => {
      const q = $('#ag_q').value.trim(); if (q.length < 2) { $('#ag_r').innerHTML = ''; return; }
      const r = await api('/segreteria/persone?q=' + encodeURIComponent(q)).catch(() => []);
      $('#ag_r').innerHTML = r.map((p) => `<button class="s p sc" data-i="${p.id}" data-c="${esc(p.cognome)}" data-n="${esc(p.nome)}" data-co="${esc(p.comitato || '')}" data-p="${esc(p.provincia || '')}">${esc(p.cognome)} ${esc(p.nome)} <small>${esc(p.comitato || '')}</small></button>`).join('') || '<small>Nessuna persona trovata: scrivi i dati qui sotto.</small>';
      document.querySelectorAll('.sc').forEach((b) => { b.onclick = () => { pid = b.dataset.i; $('#ag_c').value = b.dataset.c; $('#ag_n').value = b.dataset.n; $('#ag_co').value = b.dataset.co; $('#ag_p').value = b.dataset.p; $('#ag_r').innerHTML = `<small>Selezionato dall'anagrafica: ${esc(b.dataset.c)} ${esc(b.dataset.n)}</small>`; }; });
    }, 250); };
    legaComitato($('#ag_co'), { provincia: $('#ag_p') });
    ['ag_c', 'ag_n', 'ag_co', 'ag_p'].forEach((id) => { $('#' + id).oninput = () => { pid = null; }; });
  }
  $('#ag_ok').onclick = async () => {
    const e = $('#ag_e'); e.hidden = true; $('#ag_ok').disabled = true;
    try {
      if (x) await api(`/iscritti/${x.id}`, { method: 'PATCH', body: { ruolo: $('#ag_r_').value, squadra_id: $('#ag_s').value || null } });
      else {
        const r = await api(`/eventi/${ev.id}/iscritti`, { body: { partecipante_id: pid, cognome: $('#ag_c').value, nome: $('#ag_n').value, comitato: $('#ag_co').value, provincia: $('#ag_p').value,
          ruolo: $('#ag_r_').value, squadra_id: $('#ag_s').value || null, arrivato: $('#ag_arr').checked } });
        if ($('#ag_arr').checked && S.apri) { chiudi(); await render(); return anteprimaBadge(S, { iscritto: r.id, titolo: `Badge di ${r.cognome} ${r.nome}` }); }
      }
      chiudi(); await render(); flash('Salvato');
    } catch (err) { e.textContent = err.message; e.hidden = false; $('#ag_ok').disabled = false; }
  };
}
async function tSegreteria() {
  if (!ev) { $('#app').innerHTML = selettoreEvento() + '<div class="card">Crea prima una gara.</div>'; legaSelettore(); return; }
  const [d, formati, squadre] = await Promise.all([api(`/eventi/${ev.id}/iscritti`), api('/badge/formati'), api(`/eventi/${ev.id}/squadre`)]);
  const S = { ...d, formati, squadre, formato: (formati.find((f) => f.id === d.formato_badge_id) || formati[0])?.id, apri: localStorage.getItem('seg_apri') !== '0' };
  const F = cache.seg || (cache.seg = { q: '', stato: 'tutti', ruolo: '' });
  const visibili = () => S.iscritti.filter((i) => (!F.q || norm([i.cognome, i.nome, i.comitato, i.squadra].join(' ')).includes(norm(F.q)))
    && (F.stato === 'tutti' || (F.stato === 'arrivati') === !!i.arrivato_at) && (!F.ruolo || i.ruolo === F.ruolo));
  const c = S.conteggi, perc = c.totale ? Math.round((c.arrivati / c.totale) * 100) : 0;
  const righe = () => visibili().map((i) => `<tr class="${i.arrivato_at ? 'arr' : ''}"><td><b>${esc(i.cognome)}</b> ${esc(i.nome)}<br><small>${esc(i.comitato || '')}${i.provincia ? ' (' + esc(i.provincia) + ')' : ''}</small></td>
    <td>${esc(S.ruoli[i.ruolo] || i.ruolo)}</td><td>${esc(i.squadra || '')}</td>
    <td>${i.arrivato_at ? `<span class="tag ok">✓ ${oraIt(i.arrivato_at)}</span><br><small>${esc(i.arrivato_da || '')}</small>` : '<span class="tag">da arrivare</span>'}</td>
    <td style="white-space:nowrap">${i.arrivato_at ? `<button class="s p an" data-id="${i.id}">Annulla</button>` : `<button class="b p ar" data-id="${i.id}">Arrivato</button>`}
      <button class="s p bg" data-id="${i.id}">Badge</button> <button class="s p md" data-id="${i.id}">Modifica</button> <button class="x p el" data-id="${i.id}">✕</button></td></tr>`).join('')
    || '<tr><td colspan="5"><em>Nessuna persona trovata.</em></td></tr>';
  $('#app').innerHTML = selettoreEvento() + `<div class="card"><div class="contatore"><div><b class="grande">${c.arrivati}</b> <span>arrivati su ${c.totale}</span></div><div class="barra"><i style="width:${perc}%"></i></div></div>
    <div class="chips">${Object.entries(c.per_ruolo).map(([k, v]) => `<span class="tag">${esc(S.ruoli[k] || k)} ${v.arr}/${v.tot}</span>`).join('') || '<small>Nessun iscritto: importa le squadre o aggiungi le persone.</small>'}</div></div>
    <div class="card"><div class="riga"><div><label>Cerca (cognome, nome, comitato, squadra)</label><input id="sg_q" value="${esc(F.q)}" autocomplete="off" autofocus></div>
      <div><label>Mostra</label><select id="sg_st"><option value="tutti">tutti</option><option value="da" ${F.stato === false ? 'selected' : ''}>da arrivare</option><option value="arrivati" ${F.stato === 'arrivati' ? 'selected' : ''}>arrivati</option></select></div>
      <div><label>Ruolo</label><select id="sg_ru"><option value="">tutti</option>${Object.entries(S.ruoli).map(([k, v]) => `<option value="${k}" ${F.ruolo === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div></div>
    <p><button class="b" id="sg_add">＋ Aggiungi / nuovo arrivato</button> <button class="s" id="sg_imp">Importa dalle squadre</button> <button class="s" id="sg_stp">Stampa badge…</button> <button class="s" id="sg_fmt">Formati badge</button>
      <label style="font-size:14px;color:inherit;margin-left:8px"><input type="checkbox" id="sg_apri" ${S.apri ? 'checked' : ''}> apri il badge dopo l'arrivo</label></p>
    <table id="sg_t" class="sg">${righe()}</table></div>`;
  const ridisegna = () => { $('#sg_t').innerHTML = righe(); lega(); };
  $('#sg_q').oninput = () => { F.q = $('#sg_q').value; ridisegna(); };
  $('#sg_st').onchange = () => { F.stato = $('#sg_st').value === 'da' ? false : $('#sg_st').value; ridisegna(); };
  $('#sg_ru').onchange = () => { F.ruolo = $('#sg_ru').value; ridisegna(); };
  $('#sg_apri').onchange = () => { S.apri = $('#sg_apri').checked; localStorage.setItem('seg_apri', S.apri ? '1' : '0'); };
  $('#sg_add').onclick = () => dialogIscritto(S);
  $('#sg_fmt').onclick = () => dialogFormati(S);
  $('#sg_imp').onclick = () => { if (confirm('Iscrivere alla gara tutti i componenti delle squadre? Chi è già iscritto non viene toccato.')) fai(async () => { const r = await api(`/eventi/${ev.id}/iscritti/da-squadre`, { body: {} }); flash(`Iscritti ${r.aggiunti} componenti`); }); };
  $('#sg_stp').onclick = () => {
    dlg(`<h3>Stampa badge</h3><label>Quali badge</label><select id="st_a"><option value="tutti">Tutti gli iscritti</option><option value="arrivati">Solo chi è arrivato</option>
      <optgroup label="Una squadra">${S.squadre.map((q) => `<option value="squadra:${q.id}">${esc(q.nome)}</option>`).join('')}</optgroup>
      <optgroup label="Un ruolo">${Object.entries(S.ruoli).map(([k, v]) => `<option value="ruolo:${k}">${esc(v)}</option>`).join('')}</optgroup></select>
      <p><button class="b" id="st_ok">Anteprima</button> <button class="s" data-chiudi>Annulla</button></p>`);
    $('#st_ok').onclick = () => { const a = $('#st_a').value; anteprimaBadge(S, { ambito: a, titolo: 'Badge: ' + $('#st_a').selectedOptions[0].textContent }); };
  };
  function lega() {
    const per = (id) => S.iscritti.find((i) => i.id === id);
    document.querySelectorAll('.ar').forEach((b) => { b.onclick = async () => { b.disabled = true; try {
      const r = await api(`/iscritti/${b.dataset.id}/arrivo`, { method: 'POST', body: {} });
      Object.assign(per(r.id), r); c.arrivati = S.iscritti.filter((i) => i.arrivato_at).length; await render();
      if (S.apri) anteprimaBadge(S, { iscritto: r.id, titolo: `Badge di ${r.cognome} ${r.nome}` });
    } catch (e) { flash(e.message, false); b.disabled = false; } }; });
    document.querySelectorAll('.an').forEach((b) => { b.onclick = () => fai(() => api(`/iscritti/${b.dataset.id}/annulla-arrivo`, { method: 'POST', body: {} }), 'Arrivo annullato'); });
    document.querySelectorAll('.bg').forEach((b) => { b.onclick = () => { const i = per(b.dataset.id); anteprimaBadge(S, { iscritto: i.id, titolo: `Badge di ${i.cognome} ${i.nome}` }); }; });
    document.querySelectorAll('.md').forEach((b) => { b.onclick = () => dialogIscritto(S, per(b.dataset.id)); });
    document.querySelectorAll('.el').forEach((b) => { b.onclick = () => { const i = per(b.dataset.id); if (confirm(`Togliere ${i.cognome} ${i.nome} dalla gara?`)) fai(() => api(`/iscritti/${i.id}`, { method: 'DELETE' }), 'Tolto dalla gara'); }; });
  }
  legaSelettore(); lega();
}

// ───────── RISORSE DELLA GARA: giudici, simulatori, truccatori per scena ─────────
async function dialogRisorseScena(R, sc, ruolo, etichetta) {
  const cand = R.persone.filter((p) => p.ruolo === ruolo);
  const nomeScena = (id) => { const x = R.scene.find((q) => q.id === id); return x ? x.codice : ''; };
  dlg(`<h3>${etichetta} · scena ${esc(sc.codice)}</h3>${cand.length ? cand.map((p) => { const altre = p.scene.filter((i) => i !== sc.id);
      return `<label style="font-size:15px;color:inherit"><input type="checkbox" value="${p.id}" ${sc.risorse.includes(p.id) ? 'checked' : ''}> ${esc(p.cognome)} ${esc(p.nome)} <small>${esc(p.comitato || '')}${p.arrivato_at ? ' · arrivato' : ''}${altre.length ? ' · anche in scena ' + altre.map(nomeScena).join(', ') : ''}</small></label>`; }).join('')
    : `<p>Nessuno iscritto con questo ruolo. Aggiungilo dalla Segreteria (ruolo «${esc(etichetta)}»).</p>`}
    <p><button class="b" id="rs_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
  $('#rs_ok').onclick = () => {
    // la lista della scena contiene sia simulatori sia truccatori: cambio solo quelli del ruolo scelto
    const altri = sc.risorse.filter((id) => R.persone.find((p) => p.id === id)?.ruolo !== ruolo);
    const scelti = [...document.querySelectorAll('#dlg input:checked')].map((i) => i.value);
    chiudi(); fai(() => api(`/scene/${sc.id}/risorse`, { method: 'PUT', body: { iscrizioni: [...altri, ...scelti] } }), 'Risorse salvate');
  };
}
// giudici di una scheda scelti tra gli iscritti alla gara (Segreteria): chi è arrivato è in evidenza
async function dialogGiudiciRisorse(R, schedaId, ass) {
  const utenti = (await api('/giudici')).filter((u) => u.ruoli.includes('giudice'));
  const sel = new Set(ass.filter((a) => a.scheda_id === schedaId).map((a) => a.utente_id));
  const iscr = new Map(R.persone.filter((p) => p.utente_id).map((p) => [p.utente_id, p]));
  const dove = (uid) => R.scene.flatMap((sc) => sc.schede.filter((k) => k.id !== schedaId && k.giudici.some((g) => g.utente_id === uid)).map((k) => `${sc.codice} · ${k.titolo}`));
  const riga = (u) => { const p = iscr.get(u.id), altre = dove(u.id);
    return `<label style="font-size:15px;color:inherit"><input type="checkbox" value="${u.id}" ${sel.has(u.id) ? 'checked' : ''}> ${esc(u.nome)} <small>${p ? (p.arrivato_at ? 'arrivato' : 'iscritto, non ancora arrivato') : esc(u.email)}${altre.length ? ' · già su ' + esc(altre.join('; ')) : ''}</small></label>`; };
  const iscritti = utenti.filter((u) => iscr.has(u.id)), altri = utenti.filter((u) => !iscr.has(u.id));
  const senza = R.persone.filter((p) => ['giudice', 'giudice_master'].includes(p.ruolo) && !p.utente_id);
  dlg(`<h3>Giudici della scheda</h3>
    <p><b>Iscritti alla gara</b></p>${iscritti.length ? iscritti.map(riga).join('') : '<p class="nota">Nessun giudice iscritto con un account. Iscrivi i giudici dalla Segreteria e collegali a un utente.</p>'}
    ${senza.length ? `<p class="nota">Iscritti come giudici ma senza accesso:</p>${senza.map((p) => `<p style="margin:2px 0">${esc(p.cognome + ' ' + p.nome)} <button class="s p gs_acc" data-id="${p.id}">Crea accesso</button></p>`).join('')}` : ''}
    ${altri.length ? `<details style="margin-top:8px"><summary>Altri giudici non iscritti a questa gara (${altri.length})</summary>${altri.map(riga).join('')}</details>` : ''}
    <p><button class="b" id="gs_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
  document.querySelectorAll('.gs_acc').forEach((b) => { b.onclick = () => { chiudi(); fai(() => api(`/iscrizioni/${b.dataset.id}/accesso`, { body: {} }), 'Accesso creato: vale per questa gara'); }; });
  $('#gs_ok').onclick = () => { const ids = [...document.querySelectorAll('#dlg input:checked')].map((i) => i.value); chiudi();
    fai(() => api(`/schede/${schedaId}/assegnazioni`, { method: 'PUT', body: { utenti: ids } }), 'Giudici assegnati'); };
}
// gara offline: scene senza copertura, codici temporanei per i giudici (foglietti) e tablet preparati
async function tOffline() {
  if (!ev) { $('#app').innerHTML = selettoreEvento() + '<div class="card">Crea prima una gara.</div>'; legaSelettore(); return; }
  const D = await api(`/eventi/${ev.id}/offline`);
  const quando = (t) => (t ? new Date(t).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–');
  const nOff = D.scene.filter((x) => x.offline).length;
  $('#app').innerHTML = selettoreEvento() + `<div class="card"><h3>Scene offline</h3>
    <p class="nota">Una scena offline è in una zona senza copertura: si valuta solo dai tablet preparati. Online nessuno può valutarla, salvo lo sblocco della direzione gara con avviso.</p>
    ${D.scene.length ? D.scene.map((x) => `<label style="display:flex;gap:10px;align-items:center;min-height:40px"><input type="checkbox" class="of_sc" data-id="${x.id}" ${x.offline ? 'checked' : ''}> <b>${esc(x.codice)}</b> ${esc(x.titolo)}</label>`).join('') : '<p><em>Nessuna scena: creale nel tab Scene.</em></p>'}</div>
    <div class="card"><h3>Codici dei giudici</h3>
    <p class="nota">Ogni giudice (e giudice master) delle scene offline ha un codice temporaneo che apre sul tablet solo le sue schede. Il codice del master serve anche a riaprire una scheda chiusa sul tablet di un giudice. Stampa i foglietti e consegnali; il tablet non riceve mai i codici.</p>
    ${nOff ? `<p><button class="b" id="of_cod">Mostra i codici</button> <button class="s" id="of_rig">Rigenera tutti</button> <button class="s" id="of_stampa" hidden>Stampa i foglietti</button></p><div id="of_l"></div>
    <p class="nota">Persone nelle scene offline: ${D.persone.length ? D.persone.map((p) => esc(p.nome) + (p.master ? ' (master)' : '')).join(', ') : 'nessuna: assegna i giudici nel tab Risorse'}.</p>` : '<p><em>Segna almeno una scena come offline.</em></p>'}</div>
    <div class="card"><h3>Preparare un tablet</h3><ol class="nota" style="margin:0 0 0 18px;line-height:1.7">
      <li>Sul tablet, con la rete, apri il sito e aggiungilo alla schermata Home (Safari: Condividi → Aggiungi a Home; Chrome: Installa app). Poi usa sempre l'icona.</li>
      <li>Accedi con un account di direzione gara o organizzazione e apri <b>Offline</b> dalla Home.</li>
      <li>Scegli la gara, dai un nome al tablet (es. «Tablet 3, scena Bravo») e premi <b>Prepara questo tablet</b>.</li>
      <li>Da quel momento i giudici lo sbloccano con il loro codice, anche senza rete.</li>
      <li>Al rientro, accedi con la direzione gara sullo stesso tablet e premi <b>Sincronizza</b>.</li></ol>
      ${nOff ? `<p style="margin-top:12px"><button class="b" id="of_prep">Prepara QUESTO dispositivo per «${esc(ev.nome)}»</button></p><p class="nota" id="of_prep_r">Usalo sul tablet che deve funzionare senza rete, con la rete attiva.</p>` : ''}</div>
    <div class="card"><h3>Dispositivi</h3>
    ${D.dispositivi.length ? `<table><tr><th>Nome</th><th>Tipo</th><th>Stato</th><th>Ultimo utente</th><th>Preparato</th><th>Ultima sincronizzazione</th><th></th></tr>${D.dispositivi.map((d) => `<tr><td><input class="of_nome" data-id="${d.id}" value="${esc(d.nome || '')}" placeholder="dai un nome"></td>
      <td>${esc(d.tipo)}<br><small>${esc(d.sistema || '')}</small></td><td>${d.modalita === 'offline' ? '<span class="tag no">offline</span>' : '<span class="tag ok">online</span>'}<br><small>visto ${quando(d.visto_il)}</small></td>
      <td>${esc(d.ultimo_utente || '–')}</td><td>${quando(d.preparato_il)}</td><td>${quando(d.ultima_sync)}</td>
      <td>${d.modalita === 'offline' ? `<button class="s p of_on" data-id="${d.id}" title="Solo se il tablet non ha dati da inviare">Rimetti online</button>` : ''}</td></tr>`).join('')}</table>` : '<p><em>Nessun dispositivo ancora registrato: compaiono quando qualcuno accede dal tablet.</em></p>'}</div>`;
  legaSelettore();
  document.querySelectorAll('.of_sc').forEach((c) => { c.onchange = () => fai(() => api(`/scene/${c.dataset.id}/offline`, { method: 'PUT', body: { offline: c.checked } }).then(tOffline), c.checked ? 'Scena offline' : 'Scena di nuovo online'); });
  document.querySelectorAll('.of_nome').forEach((i) => { i.onchange = () => fai(() => api(`/dispositivi/${i.dataset.id}`, { method: 'PATCH', body: { nome: i.value } }), 'Nome salvato'); });
  document.querySelectorAll('.of_on').forEach((b) => { b.onclick = () => { if (confirm('Rimetti online il tablet? Fallo solo dopo aver sincronizzato i suoi dati.')) fai(() => api(`/dispositivi/${b.dataset.id}/online`, { method: 'POST', body: {} }).then(tOffline), 'Tablet di nuovo online'); }; });
  if ($('#of_prep')) $('#of_prep').onclick = async () => { const bt = $('#of_prep'); bt.disabled = true; $('#of_prep_r').textContent = 'Scarico le schede…';
    try { const O = await import('/offline.js'); await O.registraDispositivo(api); const pk = await O.prepara(api, ev.id);
      $('#of_prep_r').innerHTML = `<b>Fatto.</b> Questo dispositivo ha ${pk.scene.length} scena/e e ${pk.giudici.length} giudici. Ora i giudici lo sbloccano col loro codice dall'icona del sito.`; flash('Dispositivo preparato'); }
    catch (e) { $('#of_prep_r').textContent = e.message; bt.disabled = false; flash(e.message, false); } };
  let codici = [];
  const mostra = async (rigenera) => { codici = await api(`/eventi/${ev.id}/offline/codici`, { method: 'POST', body: { rigenera } });
    if (!codici.length) { $('#of_l').innerHTML = '<p class="err">Nessun codice: nelle scene offline non c\'è ancora nessun giudice. Assegna i giudici alle schede (o il giudice master alla scena) nel tab Risorse, poi riprova.</p>'; $('#of_stampa').hidden = true; return; }
    $('#of_l').innerHTML = `<table><tr><th>Persona</th><th>Scene</th><th>Codice</th></tr>${codici.map((c) => `<tr><td>${esc(c.nome)}${c.master ? ' <span class="tag">master</span>' : ''}</td><td>${esc((c.scene || []).join(', '))}</td><td><b style="font-family:monospace;font-size:18px;letter-spacing:2px">${esc(c.codice)}</b></td></tr>`).join('')}</table>`; $('#of_stampa').hidden = !codici.length; };
  if ($('#of_cod')) {
    $('#of_cod').onclick = async () => { try { await mostra(false); } catch (e) { flash(e.message, false); } };   // niente fai(): ridisegnerebbe la pagina e farebbe sparire i codici
    $('#of_rig').onclick = () => { if (confirm('Rigenerare tutti i codici? I foglietti già consegnati e i tablet già preparati non funzioneranno più: i tablet vanno preparati di nuovo.')) (async () => { try { await mostra(true); flash('Codici rigenerati'); } catch (e) { flash(e.message, false); } })(); };
    $('#of_stampa').onclick = () => { const w = window.open('', '_blank'); if (!w) return flash('Consenti le finestre per stampare', false);
      w.document.write(`<title>Codici offline</title><style>body{font-family:sans-serif;margin:12mm}.f{display:inline-block;width:88mm;border:1.5px dashed #555;padding:8mm;margin:0 4mm 6mm 0;vertical-align:top;page-break-inside:avoid}.f b.c{display:block;font:700 26px monospace;letter-spacing:3px;margin:6px 0}.f small{color:#444}</style>
        ${codici.map((c) => `<div class="f"><small>${esc(ev.nome)}</small><div><b>${esc(c.nome)}</b>${c.master ? ' (giudice master)' : ''}</div><small>Scene: ${esc((c.scene || []).join(', '))}</small><b class="c">${esc(c.codice)}</b><small>Codice temporaneo per sbloccare il tablet offline. Non condividerlo.${c.master ? ' Serve anche a riaprire una scheda chiusa.' : ''}</small></div>`).join('')}`); w.document.close(); w.print(); }; }
}
async function tRisorse() {
  if (!ev) { $('#app').innerHTML = selettoreEvento() + '<div class="card">Crea prima una gara.</div>'; legaSelettore(); return; }
  const R = await api(`/eventi/${ev.id}/risorse`);
  const NOMI = { giudice: 'Giudici', giudice_master: 'Giudici master', simulatore: 'Simulatori', truccatore: 'Truccatori' };
  const corsi = fam === 'corsi';
  const chips = Object.entries(R.conteggi).filter(([k]) => !corsi || !['giudice', 'giudice_master'].includes(k)).map(([k, c]) => `<div class="tile-ris"><b>${c.assegnati}/${c.totale}</b><span>${NOMI[k]} assegnati</span><small>${c.arrivati} arrivati${c.senza_account ? ` · ${c.senza_account} senza account` : ''}</small></div>`).join('');
  const nomi = (ids) => ids.map((i) => R.persone.find((p) => p.id === i)).filter(Boolean);
  const scene = R.scene.map((sc) => {
    const sim = nomi(sc.risorse).filter((p) => p.ruolo === 'simulatore'), tru = nomi(sc.risorse).filter((p) => p.ruolo === 'truccatore');
    const lista = (l) => l.length ? l.map((p) => `${esc(p.cognome)} ${esc(p.nome)}`).join(', ') : '<em>nessuno</em>';
    return `<div class="card"><h3 style="margin:0">Scena ${esc(sc.codice)} · ${esc(sc.titolo)}</h3>
      ${corsi ? '' : `<p><b>Giudice master:</b> ${sc.master.length ? sc.master.map((m) => esc(m.nome)).join(', ') : '<em>da assegnare</em>'} <button class="s p rmas" data-id="${sc.id}">Modifica</button></p>
      <table>${sc.schede.map((k) => `<tr><td>${esc(k.titolo)}</td><td>${k.giudici.length ? k.giudici.map((g) => esc(g.nome)).join(', ') : '<em>nessun giudice</em>'}</td><td><button class="s p rg" data-id="${k.id}">Giudici</button></td></tr>`).join('') || '<tr><td><em>Nessuna scheda</em></td></tr>'}</table>`}
      <p><b>Simulatori:</b> ${lista(sim)} <button class="s p rs" data-id="${sc.id}" data-r="simulatore">Modifica</button></p>
      <p><b>Truccatori:</b> ${lista(tru)} <button class="s p rs" data-id="${sc.id}" data-r="truccatore">Modifica</button></p></div>`;
  }).join('');
  const liberi = R.persone.filter((p) => ['simulatore', 'truccatore'].includes(p.ruolo) && !p.scene.length);
  $('#app').innerHTML = selettoreEvento() + `<div class="card"><div class="chips-ris">${chips}</div>
    <p class="nota">Gli iscritti si registrano dalla Segreteria. ${corsi ? 'Qui si assegnano simulatori e truccatori alle scene.' : 'I giudici assegnati a una scheda trovano quella scheda già pronta quando aprono la Valutazione.'}</p>
    ${liberi.length ? `<p><b>Da assegnare a una scena:</b> ${liberi.map((p) => `${esc(p.cognome)} ${esc(p.nome)} <small>(${p.ruolo})</small>`).join(', ')}</p>` : ''}</div>${scene || '<div class="card">Nessuna scena in questa gara.</div>'}`;
  legaSelettore();
  const ass = R.scene.flatMap((sc) => sc.schede.flatMap((k) => k.giudici.map((g) => ({ scheda_id: k.id, utente_id: g.utente_id }))));
  document.querySelectorAll('.rg').forEach((b) => { b.onclick = () => dialogGiudiciRisorse(R, b.dataset.id, ass); });
  const mas = R.scene.flatMap((sc) => sc.master.map((m) => ({ scena_id: sc.id, utente_id: m.utente_id })));
  document.querySelectorAll('.rmas').forEach((b) => { b.onclick = () => apriMaster(b.dataset.id, mas); });
  document.querySelectorAll('.rs').forEach((b) => { b.onclick = () => dialogRisorseScena(R, R.scene.find((q) => q.id === b.dataset.id), b.dataset.r, b.dataset.r === 'simulatore' ? 'Simulatori' : 'Truccatori'); });
}

// ───────── DOCUMENTAZIONE (link visibili a tutti gli utenti registrati) ─────────
async function tDocumenti() {
  const d = await api('/documenti');
  const cat = (sel) => Object.entries(d.categorie).map(([k, n]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const per = (k) => d.documenti.filter((x) => x.categoria === k);
  $('#app').innerHTML = `<div class="card"><h3>Aggiungi un documento</h3>
    <p class="nota">Tutti gli utenti registrati lo vedranno nella Home, sotto Documentazione. Carica il file su Drive o OneDrive e incolla qui il collegamento (https://…): chi apre deve avere il permesso di lettura.</p>
    <div class="riga"><div><label>Categoria</label><select id="dc_c">${cat('regolamento')}</select></div><div><label>Titolo</label><input id="dc_t" maxlength="150"></div></div>
    <label>Collegamento</label><input id="dc_u" placeholder="https://…"><label>Descrizione (facoltativa)</label><input id="dc_d" maxlength="500">
    <p class="err" id="dc_e" hidden></p><p><button class="b" id="dc_ok">Aggiungi</button></p></div>
    ${Object.entries(d.categorie).map(([k, n]) => per(k).length ? `<div class="card"><h3>${esc(n)}</h3><table>${per(k).map((x) => `<tr><td><b>${esc(x.titolo)}</b>${x.descrizione ? `<br><small>${esc(x.descrizione)}</small>` : ''}<br><small><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.url.slice(0, 70))}</a></small></td>
      <td style="white-space:nowrap"><button class="s p dm" data-id="${x.id}">Modifica</button> <button class="x p dx" data-id="${x.id}">Elimina</button></td></tr>`).join('')}</table></div>` : '').join('') || '<div class="card"><em>Nessun documento: aggiungi il primo qui sopra.</em></div>'}`;
  $('#dc_ok').onclick = async () => { const e = $('#dc_e'); e.hidden = true;
    try { await api('/documenti', { body: { categoria: $('#dc_c').value, titolo: $('#dc_t').value, url: $('#dc_u').value, descrizione: $('#dc_d').value } }); await render(); flash('Documento aggiunto'); }
    catch (err) { e.textContent = err.message; e.hidden = false; } };
  document.querySelectorAll('.dx').forEach((b) => { b.onclick = () => { if (confirm('Eliminare il documento dall\'elenco? Il file originale non viene toccato.')) fai(() => api(`/documenti/${b.dataset.id}`, { method: 'DELETE' }), 'Documento eliminato'); }; });
  document.querySelectorAll('.dm').forEach((b) => { b.onclick = () => { const x = d.documenti.find((q) => q.id === b.dataset.id);
    dlg(`<h3>Modifica documento</h3><div class="riga"><div><label>Categoria</label><select id="dm_c">${cat(x.categoria)}</select></div><div><label>Titolo</label><input id="dm_t" value="${esc(x.titolo)}"></div></div>
      <label>Collegamento</label><input id="dm_u" value="${esc(x.url)}"><label>Descrizione</label><input id="dm_d" value="${esc(x.descrizione || '')}">
      <p><button class="b" id="dm_ok">Salva</button> <button class="s" data-chiudi>Annulla</button></p>`);
    $('#dm_ok').onclick = () => { const body = { categoria: $('#dm_c').value, titolo: $('#dm_t').value, url: $('#dm_u').value, descrizione: $('#dm_d').value }; chiudi(); fai(() => api(`/documenti/${x.id}`, { method: 'PATCH', body }), 'Documento aggiornato'); }; }; });
}

// ───────── RICHIESTE DI ACCESSO ─────────
async function tRichieste() {
  const [r, { ruoli }, quals] = await Promise.all([api('/richieste'), api('/ruoli'), api('/qualifiche')]);
  const ore = (d) => Math.max(0, Math.round((new Date(d) - Date.now()) / 3600e3));
  $('#app').innerHTML = `<div class="card"><h3>Richieste di accesso</h3><p><small>Chi si registra o entra con Google/Microsoft compila un modulo e resta in attesa: non ha alcun accesso finché non approvi. Le qualifiche indicate dalla persona sono solo proposte: diventano vere quando le confermi. Se non rispondi entro 48 ore la richiesta viene cancellata.</small></p>
    ${r.length ? r.map((x) => `<div class="card" style="margin:8px 0"><b>${esc(x.nome)} ${esc(x.cognome)}</b> <span class="tag">${esc(x.tipo_nome || x.ruolo_gara_nome || '')}</span> · <small>${esc(x.email)} (${esc(x.provider === 'password' ? 'email e password' : x.provider)})</small> ${x.email_verificata ? '<span class="tag ok">email verificata</span>' : '<span class="tag no">email NON verificata</span>'}<br>
      ${x.data_nascita || x.luogo_nascita ? `Nato/a il ${esc(x.data_nascita || '?')} a ${esc(x.luogo_nascita || '?')}<br>` : ''}
      ${x.codice_fiscale ? `Cod. fiscale: <code>${esc(x.codice_fiscale)}</code> ${(x.cf_avvisi || []).length || x.cf_coerente === false ? `<span class="tag no">da controllare</span>${(x.cf_avvisi || []).map((a) => `<br><small>⚠ ${esc(a)}</small>`).join('')}` : '<span class="tag ok">coerente con i dati scritti</span>'}<br>` : ''}
      ${x.comitato ? `Comitato: ${esc(x.comitato)}${x.provincia ? ' (' + esc(x.provincia) + ')' : ''}` : ''}${x.squadra ? ` · Squadra seguita: ${esc(x.squadra)} <small>(${esc(x.evento)})</small>` : ''}${x.codice_ruolo ? ` · Codice ruolo: <code>${esc(x.codice_ruolo)}</code>` : ''}<br>
      ${x.tipo_registrazione === 'volontario' ? `<div style="margin-top:6px"><label>Qualifiche (proposte dalla persona: conferma, togli o aggiungi)</label><div class="chips">${quals.map((q) => `<label style="font-size:14px;color:inherit;display:inline-block;margin:2px 10px 2px 0"><input type="checkbox" class="rq_q" data-id="${x.id}" value="${esc(q.codice)}" ${(x.qualifiche || []).includes(q.codice) ? 'checked' : ''}> ${esc(q.nome)}</label>`).join('')}</div></div>` : ''}
      <small>scade tra circa ${ore(x.scade_il)} ore</small>
      <div class="riga" style="margin-top:6px"><div><label>Ruolo di accesso</label><select class="rq_r" data-id="${x.id}">${ruoli.map((k) => `<option value="${k.codice}" ${k.codice === x.ruolo_proposto ? 'selected' : ''}>${esc(k.nome)}</option>`).join('')}</select></div>
      <div class="stretto"><label>Admin</label><label style="font-size:14px;color:inherit"><input type="checkbox" class="rq_a" data-id="${x.id}"> anche amministratore</label></div>
      <div class="stretto">${x.provider === 'microsoft' && x.utente_esistente_id ? `<button class="b rq_link" data-id="${x.id}" data-utente="${x.utente_esistente_id}">Verifica identità e collega Microsoft</button>` : `<button class="b rq_ok" data-id="${x.id}">Approva</button>`} <button class="x rq_no" data-id="${x.id}">Rifiuta</button></div></div></div>`).join('') : '<p>Nessuna richiesta in attesa.</p>'}</div>`;
  document.querySelectorAll('.rq_link').forEach((b) => { b.onclick = () => { if (confirm('Hai verificato con la persona che questo account Microsoft le appartenga? La sola corrispondenza dell’email non basta. Il collegamento mantiene i ruoli attuali.')) fai(() => api(`/richieste/${b.dataset.id}/collega`, { body: { utente_id: b.dataset.utente, conferma_identita: true } }), 'Identità Microsoft collegata'); }; });
  document.querySelectorAll('.rq_ok').forEach((b) => { b.onclick = () => {
    const x = r.find((q) => q.id === b.dataset.id);
    // email mai confermata con il codice: chiunque può aver scritto quell'indirizzo, quindi chi approva dichiara di aver controllato la persona
    if (x && !x.email_verificata && !confirm(`L'indirizzo ${x.email} NON è stato verificato: chi ha fatto la richiesta potrebbe non esserne il proprietario.\n\nHai controllato di persona (telefono, di presenza) che la richiesta sia davvero sua?`)) return;
    fai(() => api(`/richieste/${b.dataset.id}/approva`, { body: { ruolo: document.querySelector(`.rq_r[data-id="${b.dataset.id}"]`).value, admin: document.querySelector(`.rq_a[data-id="${b.dataset.id}"]`).checked, conferma_email: !!x && !x.email_verificata,
      qualifiche: [...document.querySelectorAll(`.rq_q[data-id="${b.dataset.id}"]:checked`)].map((i) => i.value) } }), 'Utente creato e abilitato, e inserito in anagrafica'); }; });
  document.querySelectorAll('.rq_no').forEach((b) => { b.onclick = () => { if (confirm('Rifiutare questa richiesta? La persona riceverà una mail.')) { const motivo = prompt('Motivo del rifiuto (facoltativo, va nella mail):', '') ?? ''; fai(() => api(`/richieste/${b.dataset.id}`, { method: 'DELETE', body: { motivo } }), 'Richiesta rifiutata'); } }; });
}

// ───────── UTENTI ─────────
// ───────── BACKUP (solo admin) ─────────
async function tBackup() {
  const d = await api('/backup'), c = d.config;
  const voce = (ok, si, no) => `<div class="sez-r"><div>${ok ? '✔' : '✖'} ${ok ? si : no}</div></div>`;
  const dim = (n) => (n ? (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB') : '');
  const quando = (t) => new Date(t).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
  const ultimo = d.elenco.find((x) => x.ok && x.nome?.startsWith('db/'));
  $('#app').innerHTML = `<div class="card"><h3>Backup di database e sito</h3>
      <p class="nota">Ogni 6 ore il programma salva tutto il database (cifrato) e, una volta al giorno, il sito in un repository GitHub privato. Si tengono gli ultimi ${c.giorni} giorni. ${ultimo ? `Ultimo backup riuscito: <b>${quando(ultimo.creato_il)}</b>.` : '<b>Nessun backup riuscito finora.</b>'}</p>
      <div class="sez-a" style="justify-content:flex-start;flex-wrap:wrap"><button class="b" id="bk_ora">Esegui backup ora</button><button class="s" id="bk_db">Scarica il database</button><button class="s" id="bk_sito">Scarica il sito</button></div></div>
    <div class="card"><h3>Stato della configurazione</h3>
      ${voce(c.github, `Repository privato collegato (${esc(c.repo)})`, 'Repository GitHub non collegato: su Render servono BACKUP_GITHUB_TOKEN e BACKUP_GITHUB_REPO')}
      ${voce(c.cifratura, 'Cifratura attiva: i backup si leggono solo con la tua frase', 'Frase di cifratura mancante: su Render serve BACKUP_PASSPHRASE')}
      ${voce(c.pianificazione, 'Pianificazione ogni 6 ore attiva', 'Pianificazione non attiva: su Render serve BACKUP_CRON_TOKEN, e lo stesso segreto su GitHub (Actions)')}</div>
    <div class="card"><h3>Ultimi backup</h3>${d.elenco.length ? `<table><tr><th>Quando</th><th>Tipo</th><th>File</th><th style="text-align:right">Dimensione</th><th>Esito</th></tr>
      ${d.elenco.map((x) => `<tr><td>${quando(x.creato_il)}</td><td>${x.tipo}</td><td><small>${esc(x.nome || '')}</small></td><td style="text-align:right">${dim(x.dimensione)}</td><td>${x.ok ? '<span class="tag ok">riuscito</span>' : `<span class="tag no">non riuscito</span><br><small>${esc(x.errore || '')}</small>`}</td></tr>`).join('')}</table>` : '<p class="nota">Ancora nessun backup.</p>'}</div>`;
  const scarica = async (tipo, b) => { b.disabled = true; try { const r = await fetch(`/api/backup/scarica?tipo=${tipo}`, { headers: { Authorization: 'Bearer ' + token } }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).errore || r.statusText);
    const cd = r.headers.get('Content-Disposition') || '', nome = /filename="([^"]+)"/.exec(cd)?.[1] || 'backup', a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = nome; a.click(); } catch (e) { flash(e.message, false); } b.disabled = false; };
  $('#bk_db').onclick = (e) => scarica('db', e.target); $('#bk_sito').onclick = (e) => scarica('sito', e.target);
  $('#bk_ora').onclick = async (e) => { e.target.disabled = true; e.target.textContent = 'Backup in corso…'; try { const r = await api('/backup', { body: {} }); flash(r.ok ? 'Backup completato' : 'Backup non riuscito: ' + (r.errore || ''), r.ok); } catch (er) { flash(er.message, false); } tBackup(); };
}

async function tUtenti() {
  const [u, { ruoli }] = await Promise.all([api('/utenti'), api('/ruoli')]);
  $('#app').innerHTML = `<div class="card"><h3>Utenti</h3><table>${u.map((x) => `<tr><td>${esc(x.nome)}<br><small>${esc(x.email)}${x.ruolo_gara ? ' · ' + esc(x.ruolo_gara) : ''}</small></td>
    <td><select class="ru" data-id="${x.id}">${ruoli.map((r) => `<option value="${r.codice}" ${r.codice === x.ruolo ? 'selected' : ''}>${esc(r.nome)}</option>`).join('')}</select>
      <br><label style="font-size:13px;color:inherit"><input type="checkbox" class="ad" data-id="${x.id}" ${x.admin ? 'checked' : ''}> Admin</label></td>
    <td><select class="ug" data-id="${x.id}"><option value="">gara attiva</option>${eventi.map((e) => `<option value="${e.id}" ${e.id === x.evento_id ? 'selected' : ''}>${esc(e.nome)}</option>`).join('')}</select></td>
    <td><span class="tag ${x.attivo ? 'ok' : 'no'}">${x.attivo ? 'attivo' : 'disattivato'}</span><br><span class="tag ${x.mfa_attiva ? 'ok' : ''}">MFA ${x.mfa_attiva ? 'sì' : 'no'}</span>${(x.identita || []).map((i) => `<span class="tag">${esc(i)}</span>`).join('')}</td>
    <td><button class="s p pw" data-id="${x.id}">Password</button> ${x.mfa_attiva ? `<button class="x p mfr" data-id="${x.id}">Reset MFA</button> ` : ''}<button class="s p at" data-id="${x.id}" data-a="${x.attivo}">${x.attivo ? 'Disattiva' : 'Riattiva'}</button></td></tr>`).join('')}</table></div>
    <div class="card"><h3>Nuovo utente</h3><div class="riga"><div><label>Nome</label><input id="u_n"></div><div><label>Cognome</label><input id="u_cg"></div><div><label>Email</label><input id="u_e" type="email"></div>
    <div><label>Ruolo</label><select id="u_r">${ruoli.map((r) => `<option value="${r.codice}">${esc(r.nome)}</option>`).join('')}</select></div>
    <div><label>Amministratore</label><label style="font-size:14px;color:inherit"><input type="checkbox" id="u_ad"> in più al ruolo</label></div>
    <div><label>Password (min. 8)</label><input id="u_p" type="text"></div>
    <div><label>Solo accesso Google/Microsoft</label><label style="font-size:14px;color:inherit"><input type="checkbox" id="u_sso"> senza password</label></div><div class="stretto"><button class="b" id="u_ok">Crea</button></div></div></div>`;
  document.querySelectorAll('.ru').forEach((s) => { s.onchange = () => fai(() => api(`/utenti/${s.dataset.id}`, { method: 'PATCH', body: { ruolo: s.value } }), 'Ruolo aggiornato'); });
  document.querySelectorAll('.ug').forEach((s) => { s.onchange = () => fai(() => api(`/utenti/${s.dataset.id}`, { method: 'PATCH', body: { evento_id: s.value || null } }), 'Gara assegnata'); });
  document.querySelectorAll('.mfr').forEach((b) => { b.onclick = () => { if (confirm('Azzerare la MFA di questo utente? Al prossimo accesso dovrà rifare la configurazione.')) fai(() => api(`/utenti/${b.dataset.id}/mfa-reset`, { body: {} }), 'MFA azzerata'); }; });
  document.querySelectorAll('.at').forEach((b) => { b.onclick = () => fai(() => api(`/utenti/${b.dataset.id}`, { method: 'PATCH', body: { attivo: b.dataset.a !== 'true' } })); });
  document.querySelectorAll('.pw').forEach((b) => { b.onclick = () => { const p = prompt('Nuova password (min. 8 caratteri):'); if (p) fai(() => api(`/utenti/${b.dataset.id}`, { method: 'PATCH', body: { password: p } }), 'Password cambiata'); }; });
  $('#u_ok').onclick = () => fai(() => api('/utenti', { body: { nome: $('#u_n').value.trim(), cognome: $('#u_cg').value.trim(), admin: $('#u_ad').checked, email: $('#u_e').value.trim(), ruolo: $('#u_r').value, password: $('#u_p').value, solo_sso: $('#u_sso').checked } }), 'Utente creato (aggiunto anche in anagrafica)');
  document.querySelectorAll('.ad').forEach((c) => { c.onchange = () => fai(() => api(`/utenti/${c.dataset.id}`, { method: 'PATCH', body: { admin: c.checked } }), 'Admin aggiornato'); });
}

// ───────── RUOLI E PERMESSI ─────────
async function tRuoli() {
  const [{ ruoli, aree }, quals, gruppi] = await Promise.all([api('/ruoli'), api('/qualifiche'), api('/gruppi')]);
  const casella = (r, k) => `<label class="ar"><input type="checkbox" data-k="${k}" ${r.aree.includes(k) ? 'checked' : ''} ${r.sistema && r.codice !== 'organizzazione' ? 'disabled' : ''}> ${esc(aree[k])}</label>`;
  const chiavi = Object.keys(aree), soloApp = (r) => r.sistema && r.codice !== 'organizzazione';
  const gestori = ruoli.filter((r) => !soloApp(r)), base = ruoli.filter(soloApp);
  $('#app').innerHTML = `<div class="card"><h3>Ruoli e permessi</h3>
    <p class="nota">Ogni riga è un ruolo, ogni colonna un'area di Gestione: spunta dove il ruolo può entrare e premi <b>Salva</b> sulla riga. Utenti, Ruoli e Richieste sono solo per gli admin.</p>
    <div class="matrice"><table><thead><tr><th class="mr">Ruolo</th>${chiavi.map((k) => `<th class="mc"><span>${esc(aree[k])}</span></th>`).join('')}<th></th></tr></thead>
    <tbody>${gestori.map((r) => `<tr data-c="${r.codice}"><th class="mr"><b>${esc(r.nome)}</b><br><small>${r.utenti} person${r.utenti === 1 ? 'a' : 'e'}${r.sistema ? ' · di base' : ''}</small></th>
      ${chiavi.map((k) => `<td><input type="checkbox" data-k="${k}" aria-label="${esc(r.nome)}: ${esc(aree[k])}" ${r.aree.includes(k) ? 'checked' : ''}></td>`).join('')}
      <td class="ma"><button class="b p rs">Salva</button>${r.sistema ? '' : '<button class="x p rd">Elimina</button>'}</td></tr>`).join('')}</tbody></table></div>
    ${base.length ? `<p class="nota" style="margin-top:12px"><b>Ruoli di sola app</b> (nessun accesso alla Gestione, usano l'app o la Home): ${base.map((r) => `${esc(r.nome)} <small>(${r.utenti})</small>`).join(', ')}.</p>` : ''}
  </div>
  <div class="card"><h3>Gruppi di ruoli</h3><p class="nota">Un gruppo raccoglie più ruoli (per esempio «Staff tecnico»): chi è nel gruppo ha tutti i ruoli del gruppo. Si assegna alla persona da Persone, «Ruoli…».</p>
    ${gruppi.map((g) => `<div class="gr" data-g="${g.codice}" style="border:1px solid var(--bordo);border-radius:10px;padding:10px 12px;margin:8px 0"><b>${esc(g.nome)}</b> <small>${g.persone} person${g.persone === 1 ? 'a' : 'e'}</small>
      <div class="aree">${ruoli.map((r) => `<label class="ar"><input type="checkbox" class="gr_r" value="${r.codice}" ${g.ruoli.includes(r.codice) ? 'checked' : ''}> ${esc(r.nome)}</label>`).join('')}</div>
      <button class="b p grs">Salva</button> <button class="x p grd">Elimina</button></div>`).join('') || '<p><em>Nessun gruppo.</em></p>'}
    <div class="riga"><div><label>Nuovo gruppo</label><input id="ng_n" placeholder="es. Staff tecnico"></div><div class="stretto"><button class="b" id="ng_ok">Crea gruppo</button></div></div></div>
  <div class="card"><h3>Nuovo ruolo</h3><div class="riga"><div><label>Nome (es. Segreteria, Gestore news)</label><input id="nr_n"></div></div>
    <div class="aree">${chiavi.map((k) => casella({ aree: [], sistema: false }, k)).join('')}</div><p><button class="b" id="nr_ok">Crea ruolo</button></p></div>
  <div class="card"><h3>Qualifiche</h3><p><small>Titoli permanenti della persona (si assegnano dall'anagrafica). Da sole non danno accesso: l'accesso arriva dall'assegnazione a un evento. «Formazione» = qualifica con cui si insegna; dove si può operare lo decide il tipo di corso, qui sotto.</small></p>
    <table>${quals.map((q) => `<tr><td>${esc(q.nome)}${q.ambito ? ` <span class="tag">${q.ambito}</span>` : ''}${q.sistema ? ' <span class="tag">di base</span>' : ''}</td><td><small>${q.persone} persone</small></td><td>${q.sistema ? '' : `<button class="x p qd" data-c="${q.codice}">Elimina</button>`}</td></tr>`).join('')}</table>
    <div class="riga"><div><label>Nuova qualifica</label><input id="nq_n"></div><div><label>Ambito</label><select id="nq_a"><option value="">nessuno</option><option value="formazione">formazione (può insegnare)</option></select></div><div class="stretto"><button class="b" id="nq_ok">Aggiungi</button></div></div></div>`;
  document.querySelectorAll('.grs').forEach((b) => { b.onclick = () => { const g = b.closest('[data-g]'); fai(() => api(`/gruppi/${g.dataset.g}`, { method: 'PUT', body: { ruoli: [...g.querySelectorAll('.gr_r:checked')].map((i) => i.value) } }), 'Gruppo salvato'); }; });
  document.querySelectorAll('.grd').forEach((b) => { b.onclick = () => { if (confirm('Eliminare il gruppo? Le persone perdono i ruoli che avevano solo da questo gruppo.')) fai(() => api(`/gruppi/${b.closest('[data-g]').dataset.g}`, { method: 'DELETE' }), 'Gruppo eliminato'); }; });
  $('#ng_ok').onclick = () => { const n = $('#ng_n').value.trim(); if (!n) return alert('Scrivi il nome del gruppo'); fai(() => api('/gruppi', { body: { nome: n, ruoli: [] } }), 'Gruppo creato: spunta i ruoli e salva'); };
  $('#nq_ok').onclick = () => { const n = $('#nq_n').value.trim(); if (!n) return alert('Scrivi il nome della qualifica'); fai(() => api('/qualifiche', { body: { nome: n, ambito: $('#nq_a').value || null } }), 'Qualifica aggiunta'); };
  document.querySelectorAll('.qd').forEach((b) => { b.onclick = () => { if (confirm('Eliminare la qualifica?')) fai(() => api(`/qualifiche/${b.dataset.c}`, { method: 'DELETE' }), 'Qualifica eliminata'); }; });
  const scelte = (el) => [...el.querySelectorAll('input[data-k]')].filter((i) => i.checked).map((i) => i.dataset.k);
  document.querySelectorAll('.rs').forEach((b) => { b.onclick = () => fai(() => api(`/ruoli/${b.closest('[data-c]').dataset.c}`, { method: 'PUT', body: { aree: scelte(b.closest('[data-c]')) } }), 'Permessi salvati'); });
  document.querySelectorAll('.rd').forEach((b) => { b.onclick = () => { if (confirm('Eliminare il ruolo?')) fai(() => api(`/ruoli/${b.closest('[data-c]').dataset.c}`, { method: 'DELETE' }), 'Ruolo eliminato'); }; });
  $('#nr_ok').onclick = () => { const n = $('#nr_n').value.trim(); if (!n) return alert('Scrivi il nome del ruolo'); fai(() => api('/ruoli', { body: { nome: n, aree: scelte($('#nr_ok').closest('.card')) } }), 'Ruolo creato'); };
  // ── tipi di corso: per ognuno le qualifiche di chi insegna e di chi valuta ──
  const tipiC = await api('/tipi-corso'), formative = quals.filter((q) => q.ambito);
  cache.tipiCorso = tipiC;   // l'elenco aggiornato serve subito anche al modulo «Nuovo corso»
  const caselleTc = (t, campo) => formative.map((q) => `<label class="ar"><input type="checkbox" class="tc_${campo}" value="${esc(q.codice)}" ${(t?.[campo] || []).includes(q.codice) ? 'checked' : ''}> ${esc(q.nome)}</label>`).join('');
  const ambitoTc = (t) => `<div><label>Dove si apre</label><select class="tc_amb"><option value="regionale" ${t?.ambito === 'nazionale' ? '' : 'selected'}>nella propria regione (fuori dal proprio comitato serve la delega)</option><option value="nazionale" ${t?.ambito === 'nazionale' ? 'selected' : ''}>in tutta Italia</option></select></div>`;
  const rigaTc = (t) => `${ambitoTc(t)}<div class="riga"><div><label>Può aprirlo e insegnare</label><div class="aree">${caselleTc(t, 'docenti')}</div></div><div><label>Può valutare</label><div class="aree">${caselleTc(t, 'valutatori')}</div></div></div>`;
  $('#app').insertAdjacentHTML('beforeend', `<div class="card"><h3>Tipi di corso</h3>
    <p class="nota">Per ogni tipo di corso scegli chi può aprirlo e insegnarvi e chi può valutare. Nei corsi di quel tipo compaiono, tra le persone da invitare e tra i valutatori, solo quelle con una di queste qualifiche. Per un corso nuovo (per esempio il corso per trainer) aggiungi un tipo qui sotto.</p>
    ${tipiC.map((t) => `<div class="card" data-tc="${esc(t.codice)}" style="margin:8px 0"><b>${esc(t.nome)}</b> <span class="tag">${t.ambito === 'nazionale' ? 'nazionale' : 'regionale'}</span> <small>· ${t.corsi} ${t.corsi === 1 ? 'corso' : 'corsi'}</small>${rigaTc(t)}
      <p><button class="b p tc_s">Salva</button> ${t.corsi ? '' : '<button class="x p tc_d">Elimina</button>'}</p></div>`).join('')}
    <div class="card" id="tc_nuovo" style="margin:8px 0"><label>Nuovo tipo di corso</label><input id="tc_n" placeholder="es. Corso Trainer TSSA">${rigaTc(null)}<p><button class="b" id="tc_ok">Aggiungi</button></p></div></div>`);
  const sceltiTc = (el) => ({ ambito: el.querySelector('.tc_amb').value, docenti: [...el.querySelectorAll('.tc_docenti:checked')].map((i) => i.value), valutatori: [...el.querySelectorAll('.tc_valutatori:checked')].map((i) => i.value) });
  document.querySelectorAll('.tc_s').forEach((b) => { b.onclick = () => { const el = b.closest('[data-tc]'); fai(() => api(`/tipi-corso/${el.dataset.tc}`, { method: 'PUT', body: sceltiTc(el) }), 'Tipo di corso salvato'); }; });
  document.querySelectorAll('.tc_d').forEach((b) => { b.onclick = () => { if (confirm('Eliminare questo tipo di corso?')) fai(() => api(`/tipi-corso/${b.closest('[data-tc]').dataset.tc}`, { method: 'DELETE' }), 'Tipo di corso eliminato'); }; });
  $('#tc_ok').onclick = () => { const n = $('#tc_n').value.trim(); if (!n) return alert('Scrivi il nome del tipo di corso'); fai(() => api('/tipi-corso', { body: { nome: n, ...sceltiTc($('#tc_nuovo')) } }), 'Tipo di corso aggiunto'); };
}


// Colonna di destra (schermi larghi): riepilogo della gara scelta e scorciatoie
function aggiornaRail() {
  const r = $('#rail'); if (!r) return;
  const p = aggiornaRail0();
  { r.insertAdjacentHTML('beforeend', '<div id="r_w"></div>'); if (window.Widget) Widget.disegna($('#r_w'), { mondo: fam === 'corsi' ? 'formazione' : fam === 'gara' ? 'gara' : undefined }); }
  return p;
}
async function aggiornaRail0() {
  const r = $('#rail'); if (!r) return;
  if (tab === 'menu') {
    r.innerHTML = '<img class="logo-r" src="/logo-cri.jpg" alt="">';
    return;
  }
  if (fam === 'comune' || !ev) {
    r.innerHTML = '<img class="logo-r" src="/logo-cri.jpg" alt=""><div class="w" id="rail_ri" hidden><h4>Da approvare</h4><b class="n"></b><a href="#" data-v="richieste">Apri le richieste</a></div>';
    r.querySelectorAll('[data-v]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); vai(a.dataset.v); }; });
    if (me.ruolo === 'admin') api('/richieste/conteggio').then((c) => { if (c.n && $('#rail_ri')) { $('#rail_ri').hidden = false; $('#rail_ri b').textContent = c.n + (c.n === 1 ? ' richiesta di accesso' : ' richieste di accesso'); } }).catch(() => {});
    return;
  }
  r.innerHTML = `<img class="logo-r" src="/logo-cri.jpg" alt=""><div class="w"><h4>${fam === 'corsi' ? 'Evento scelto' : 'Gara scelta'}</h4><b class="n">${esc(ev.nome)}</b><small>${esc([dataIt(ev.data), ev.luogo].filter(Boolean).join(' · ') || 'data e luogo da indicare')}</small>${ev.attivo ? '<br><span class="tag ok">attivo</span>' : ''}</div>
    <div class="w" id="rail_av"><h4>Avanzamento</h4><small>Carico…</small></div>`;
  r.querySelectorAll('[data-v]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); vai(a.dataset.v); }; });
  if (fam === 'corsi') { $('#rail_av').remove(); return; }
  const id = ev.id;
  try {
    const d = await api(`/eventi/${id}/avanzamento`); if (ev.id !== id || !$('#rail_av')) return;
    const gioco = d.scene.filter((x) => !x.sosta), tot = gioco.length * d.squadre.length;
    const fatte = d.squadre.reduce((n, q) => n + gioco.filter((sc) => d.celle[q.numero]?.[sc.codice]?.stato === 'fatta').length, 0);
    $('#rail_av').innerHTML = `<h4>Avanzamento</h4><b class="n">${d.squadre.length} squadre</b><small>${gioco.length} scene${d.scene.length > gioco.length ? ' + ' + (d.scene.length - gioco.length) + ' soste' : ''}</small>
      <div class="barra"><i style="width:${tot ? Math.round(100 * fatte / tot) : 0}%"></i></div><small>${fatte} di ${tot} scene fatte</small>`;
  } catch { if ($('#rail_av')) $('#rail_av').remove(); }
}

async function render() {
  if (!consentito(tab)) tab = 'menu';
  try {
    if (tab === 'menu') tMenu(); else if (tab === 'hub') tHub(); else if (tab === 'corsi') await tCorsi(); else if (tab === 'news') await tNews(); else if (tab === 'classifiche') await tClassifiche(); else if (tab === 'stampa') await tStampa(); else if (tab === 'statistiche') await tStatistiche(); else if (tab === 'storico') await tStorico(); else if (tab === 'evento') await tEvento(); else if (tab === 'squadre') await tSquadre(); else if (tab === 'discenti') await tDiscenti(); else if (tab === 'scene') await tScene();
    else if (tab === 'offline') await tOffline(); else if (tab === 'persone') await tPersone(); else if (tab === 'comitati') await tComitati(); else if (tab === 'libreria') await tLibreria(); else if (tab === 'importa') await tImporta(); else if (tab === 'utenti') await tUtenti(); else if (tab === 'backup') await tBackup(); else if (tab === 'richieste') await tRichieste(); else if (tab === 'ruoli') await tRuoli(); else if (tab === 'punteggi') await tPunteggi(); else if (tab === 'segreteria') await tSegreteria(); else if (tab === 'risorse') await tRisorse(); else if (tab === 'documenti') await tDocumenti();
  } catch (e) { $('#app').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  const mo = mondoCorrente(), molti = mondiVisibili().length > 1;
  { const t = $('#tit'); if (t) t.textContent = window.Barra ? Barra.titolo(tab === 'menu' || !mo ? '' : (fam === 'corsi' ? 'formazione' : fam)) : 'CRI Eventi'; }
  const briciole = tab === 'menu' ? '' : `<a href="#" id="dv_g">${molti ? 'Portale' : esc(mo[1])}</a>${molti && mo ? ` › <a href="#" id="dv_m">${esc(mo[1])}</a>` : ''}${tab !== 'hub' ? ` › <b>${esc(nomeTab(tab))}</b>` : ''}`;
  if (tab !== 'menu') $('#app').insertAdjacentHTML('afterbegin', `<div class="dove">${briciole}</div>`);
  if ($('#dv_g')) $('#dv_g').onclick = (e) => { e.preventDefault(); vai(molti ? 'menu' : 'hub'); };
  if ($('#dv_m')) $('#dv_m').onclick = (e) => { e.preventDefault(); vai('hub'); };
  equipaggi($('#app')); aggiornaRail();
  window.fam = fam; if (window.Barra) Barra.disegna('admin');
  window.scrollTo(0, 0);
}
(async () => {
  if (!token || !me) { location.href = '/'; return; }
  if (!['admin', 'organizzazione'].includes(me.ruolo)) { document.body.innerHTML = '<main><div class="card">Area riservata all\'organizzazione. <a href="/">Torna alle valutazioni</a></div></main>'; return; }
  try { me = await api('/me'); localStorage.setItem('me', JSON.stringify(me)); } catch (e) { /* offline: resta il profilo salvato */ }
  if (!['admin', 'organizzazione'].includes(me.ruolo)) { document.body.innerHTML = '<main><div class="card">Area riservata. <a href="/">Torna alla Home</a></div></main>'; return; }
  $('#chi').textContent = me.nome; const h0 = location.hash.slice(1).replace(/^hub:(\w+)$/, (_, m) => { window.__mondo0 = m; return 'hub'; }).replace(/^(\w+)\.(\w+)$/, (_, m, t) => { window.__mondo0 = m; return t; }); tab = TABS.some(([k]) => k === h0) && consentito(h0) ? h0 : 'menu';
  await caricaEventi(); if (window.__mondo0 && GRUPPI.some((g) => g[0] === window.__mondo0)) impostaMondo(window.__mondo0); else if (tab !== 'menu' && tab !== 'hub') { const m = GRUPPI.find((g) => g[4].includes(tab)); if (m) impostaMondo(m[0]); }
  disegnaTabs(); render();
})();
