// Generazione di bozze di schede con un modello AI. Chiave predefinita: GEMINI_API_KEY (impostata su Render, mai nel codice);
// in alternativa la chiave personale dell'utente (Gemini, Claude o ChatGPT), conservata cifrata.
const MODELLI = { gemini: process.env.GEMINI_MODEL || 'gemini-3.8-flash', anthropic: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', openai: process.env.OPENAI_MODEL || 'gpt-4o-mini' };

export const PROVIDER = ['gemini', 'anthropic', 'openai'];
export const MODELLO_OK = /^[A-Za-z0-9][A-Za-z0-9._:\-]{2,79}$/;
export const modelloPredefinito = (p) => MODELLI[p];
// elenco di riserva, usato quando la chiave non riesce a leggere l'elenco vero del servizio
const SUGGERITI = {
  anthropic: [['claude-sonnet-5-5', 'Claude Sonnet 5.5'], ['claude-opus-5-5', 'Claude Opus 5.5'], ['claude-haiku-5-5', 'Claude Haiku 5.5'], ['claude-fable-5-1', 'Claude Fable 5.1']],
  gemini: [['gemini-3.8-flash', 'Gemini 3.8 Flash']],
  openai: [['gpt-4o-mini', 'GPT-4o mini'], ['gpt-4o', 'GPT-4o']],
};
const errore = (r, j) => {
  const msg = String(j?.error?.message || ''), tipo = String(j?.error?.type || '');
  if (r.status === 401 || r.status === 403 || (r.status === 400 && /API key/i.test(JSON.stringify(j)))) return 'chiave AI non valida o non autorizzata';
  if (r.status === 404) return 'modello non disponibile con questa chiave: scegline un altro';
  if (r.status === 400 && /credit|billing|balance/i.test(msg)) return 'credito esaurito sull\'account del servizio AI: ricaricalo dal sito del servizio';
  if (r.status === 429) return 'limite del servizio AI raggiunto (o credito finito): riprova più tardi';
  if (r.status === 529 || r.status === 503) return 'il servizio AI è sovraccarico: riprova tra poco';
  return 'il servizio AI ha risposto con un errore (' + r.status + (msg ? ': ' + msg.slice(0, 160) : tipo ? ': ' + tipo : '') + ')';
};

// elenco dei modelli che la chiave può davvero usare; se la chiave non è valida l'errore lo dice chiaramente
export async function elencoModelli(provider, chiave, f = fetch) {
  let r, estrai;
  if (provider === 'anthropic') { r = await conRiprova(f, 'https://api.anthropic.com/v1/models?limit=100', { headers: { 'x-api-key': chiave, 'anthropic-version': '2023-06-01' } }); estrai = (j) => (j.data || []).map((m) => [m.id, m.display_name || m.id]); }
  else if (provider === 'gemini') { r = await conRiprova(f, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', { headers: { 'x-goog-api-key': chiave } }); estrai = (j) => (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => [String(m.name).replace(/^models\//, ''), m.displayName || m.name]); }
  else if (provider === 'openai') { r = await conRiprova(f, 'https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + chiave } }); estrai = (j) => (j.data || []).map((m) => m.id).filter((id) => /^(gpt|o\d)/.test(id) && !/audio|realtime|image|tts|transcribe|embedding|search/.test(id)).sort().map((id) => [id, id]); }
  else throw new Error('provider non supportato');
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(errore(r, j));
  const l = estrai(j).filter(([id]) => MODELLO_OK.test(id)).map(([id, nome]) => ({ id, nome }));
  return { dalla_chiave: l.length > 0, modelli: l.length ? l : SUGGERITI[provider].map(([id, nome]) => ({ id, nome })) };
}


export function promptScheda({ argomento, indicazioni, nVoci }) {
  return `Sei un istruttore della Croce Rossa Italiana che prepara schede di valutazione per prove pratiche di primo soccorso.
Crea una scheda di valutazione sul tema: "${argomento}".
${indicazioni ? `Indicazioni dell'istruttore: ${indicazioni}\n` : ''}Regole:
- circa ${nVoci || 20} voci, ognuna una azione osservabile e verificabile, scritta all'infinito o in terza persona ("Si presenta e valuta la scena"), una riga ciascuna;
- raggruppale in sezioni con titolo breve in maiuscolo (es. AUTOPROTEZIONE E SICUREZZA, VALUTAZIONE PRIMARIA, TRATTAMENTO, PASSAGGIO DI CONSEGNE);
- niente dosaggi o valori clinici non sicuri: se non sei certo di un dato, lascia la voce generica;
- rispondi SOLO con JSON, senza testo attorno, in questo formato:
{"nome": "...", "sigla": "tre lettere maiuscole", "sezioni": [{"sezione": "...", "voci": ["...", "..."]}]}`;
}

// estrae e valida il JSON restituito dal modello
export function leggiScheda(testo) {
  const m = String(testo || '').match(/\{[\s\S]*\}/); if (!m) throw new Error('risposta del modello non leggibile');
  let j; try { j = JSON.parse(m[0]); } catch { throw new Error('risposta del modello non leggibile'); }
  const sezioni = (Array.isArray(j.sezioni) ? j.sezioni : []).map((s) => ({ sezione: String(s.sezione || '').trim().slice(0, 80), voci: (Array.isArray(s.voci) ? s.voci : []).map((v) => String(v).trim().slice(0, 300)).filter(Boolean) })).filter((s) => s.sezione && s.voci.length);
  const n = sezioni.reduce((a, s) => a + s.voci.length, 0);
  if (!j.nome || n < 3) throw new Error('il modello non ha prodotto una scheda utilizzabile');
  if (n > 80) throw new Error('scheda troppo lunga');
  return { nome: String(j.nome).trim().slice(0, 120), sigla: String(j.sigla || j.nome).replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 3).padEnd(3, 'X'), sezioni };
}

// chiamata di rete con scadenza e un secondo tentativo: «fetch failed» da solo non dice nulla, si riporta la causa vera (DNS, TLS, timeout…)
async function conRiprova(f, url, opt) {
  let ultimo;
  for (let t = 0; t < 2; t++) {
    try { return await f(url, { ...opt, signal: AbortSignal.timeout(90000) }); }
    catch (e) { ultimo = e; await new Promise((ok) => setTimeout(ok, 1500)); }
  }
  const causa = ultimo?.cause?.code || ultimo?.cause?.message || ultimo?.name || '';
  console.error('AI: rete non raggiungibile', url.split('?')[0], causa, ultimo?.message);
  const e = new Error(`il servizio AI non risponde${causa ? ` (${causa === 'TimeoutError' ? 'tempo scaduto' : causa})` : ''}: riprova tra poco`); e.status = 502; throw e;
}

export async function chiama(provider, chiave, prompt, f = fetch, modelloScelto = null) {
  const modello = modelloScelto && MODELLO_OK.test(modelloScelto) ? modelloScelto : MODELLI[provider];
  let r, estrai;
  if (provider === 'gemini') {
    r = await conRiprova(f, `https://generativelanguage.googleapis.com/v1beta/models/${modello}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chiave },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.4 } }) });
    estrai = (j) => j.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  } else if (provider === 'anthropic') {
    r = await conRiprova(f, 'https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': chiave, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: modello, max_tokens: 4000, messages: [{ role: 'user', content: prompt }] }) });
    estrai = (j) => j.content?.map((c) => c.text || '').join('') || '';
  } else if (provider === 'openai') {
    r = await conRiprova(f, 'https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + chiave },
      body: JSON.stringify({ model: modello, messages: [{ role: 'user', content: prompt }], response_format: { type: 'json_object' }, temperature: 0.4 }) });
    estrai = (j) => j.choices?.[0]?.message?.content || '';
  } else throw new Error('provider non supportato');
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(errore(r, j));
  return estrai(j);
}
