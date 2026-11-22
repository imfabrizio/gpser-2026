-- GareCRI – schema PostgreSQL 16
-- Principi:
--  * chiavi UUID generate anche dal client (pronto per l'offline)
--  * ogni riga modificabile ha updated_at (+ updated_by) per sync e audit
--  * la libreria (voci/patologie) è riusabile; la scena ne contiene una COPIA (snapshot):
--    modificare la libreria non altera mai le gare passate
--  * livello non consentito = punteggio NULL (sostituisce i flag Has_MB/Has_B/...)

create extension if not exists pgcrypto;

create type ruolo_utente as enum ('admin', 'organizzazione', 'giudice', 'giudice_master', 'partecipante');
create type livello      as enum ('MB', 'BE', 'SU', 'IN', 'NE');
create type stato_scheda as enum ('bozza', 'completata', 'verificata');
create type origine_dato as enum ('carta', 'tablet_online', 'tablet_offline');

-- ───────── utenti ─────────
create table ruolo (
  codice     text primary key,
  nome       text not null,
  sistema    boolean not null default false,
  aree       text[] not null default '{}',
  created_at timestamptz not null default now()
);
insert into ruolo (codice, nome, sistema, aree) values
  ('giudice', 'Giudice', true, '{valutazione}'),
  ('giudice_master', 'Giudice master', true, '{valutazione}'),
  ('partecipante', 'Partecipante e altri ruoli', true, '{}'),
  ('organizzazione', 'Organizzazione', true, '{gara,scene,schede,squadre,notizie,anagrafiche,classifiche,stampa,importa,segreteria,valutazione,documentazione,esami}'),
  ('segreteria', 'Segreteria', false, '{segreteria}'),
  ('istruttore', 'Istruttore', false, '{formazione_esame,esami}'),
  ('manovre_salvavita', 'Manovre salvavita', false, '{formazione_esame,esami}'),
  ('monitore', 'Monitore', false, '{formazione_esame,esami}');

create table utente (
  id            uuid primary key default gen_random_uuid(),
  tema          text check (tema in ('a', 'b', 'c')),          -- aspetto scelto dall'utente
  email         text not null unique,
  nome          text not null,
  password_hash text not null,
  ruolo         text not null default 'giudice' references ruolo(codice),
  admin         boolean not null default false,  -- amministratore: accesso a tutto, in aggiunta al ruolo
  attivo        boolean not null default true,
  evento_id     uuid,                            -- gara a cui l'utente è legato (FK aggiunta dopo la tabella evento)
  mfa_secret    text,                            -- segreto TOTP cifrato
  mfa_attiva    boolean not null default false,
  mfa_recupero  text[] not null default '{}',    -- hash dei codici di recupero
  ruolo_gara    text,                            -- ruolo in gara chiesto in registrazione (partecipante_leader, allenatore...)
  squadra_id    uuid,                            -- FK aggiunta dopo la tabella squadra
  cf_cifrato    text,                            -- codice fiscale cifrato
  comitato      text,
  provincia     text,
  created_at    timestamptz not null default now()
);

-- ───────── eventi (gare / olimpiadi) ─────────
create table formato_badge (
  id           uuid primary key default gen_random_uuid(),
  nome         text not null unique,
  larghezza_mm numeric(5,1) not null check (larghezza_mm between 30 and 300),
  altezza_mm   numeric(5,1) not null check (altezza_mm between 30 and 300),
  sistema      boolean not null default false,
  created_at   timestamptz not null default now()
);
insert into formato_badge (nome, larghezza_mm, altezza_mm, sistema) values ('10 × 7,5 cm', 100, 75, true), ('6 × 9 cm', 60, 90, true) ;

create table evento (
  id          uuid primary key default gen_random_uuid(),
  codice      text not null unique,              -- es. GPSER-2026
  nome        text not null,
  tipo        text not null default 'gara' check (tipo in ('gara','olimpiadi','allenamento','corso','esame','megacode','corso_giudici')),
  soglia_pct  numeric(5,2) check (soglia_pct between 1 and 100),   -- percentuale minima per superare (esami)
  mostra_punteggi boolean not null default false,                   -- il giudice vede i punti e la percentuale mentre compila
  titolo_stampa text,                            -- "Gara Regionale di primo soccorso"
  luogo       text,
  data        date,
  attivo      boolean not null default false,
  esiti_pubblicati_at timestamptz,               -- quando il docente ha reso visibili gli esiti ai discenti
  archiviato  boolean not null default false,
  mappa_url   text,                              -- incorporamento di Google My Maps (facoltativo)
  formato_badge_id uuid references formato_badge(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index evento_unico_attivo on evento ((true)) where attivo;   -- un solo evento attivo
alter table utente add constraint utente_evento_fk foreign key (evento_id) references evento(id) on delete set null;

create table utente_identita (                   -- accesso con Google / Microsoft
  provider  text not null,
  sub       text not null,
  utente_id uuid not null references utente(id) on delete cascade,
  email     text,
  creata_at timestamptz not null default now(),
  primary key (provider, sub)
);

create table avviso (                            -- bacheca della Home
  id         uuid primary key default gen_random_uuid(),
  evento_id  uuid references evento(id) on delete cascade,   -- NULL = per tutti
  titolo     text not null,
  testo      text,
  pubblico   boolean not null default false,       -- visibile anche senza login
  ambito     text not null default 'gare' check (ambito in ('gare','formazione')),   -- a chi è rivolta
  created_at timestamptz not null default now()
);

create table squadra (
  id         uuid primary key default gen_random_uuid(),
  evento_id  uuid not null references evento(id) on delete cascade,
  numero     int  not null,                      -- il vecchio SquadraID, non si riusa mai
  nome       text not null,
  comitato   text,                               -- comitato con cui la squadra gareggia (i componenti possono venire da comitati diversi)
  attiva     boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (evento_id, numero)
);

-- ───────── anagrafica partecipanti (verifica requisiti, futura) ─────────
create table partecipante (
  id            uuid primary key default gen_random_uuid(),
  cognome       text not null,
  nome          text not null,
  data_nascita  date,
  luogo_nascita text,
  codice_fiscale text unique,                    -- (non più usato: il codice fiscale è in cf_cifrato)
  utente_id     uuid unique references utente(id) on delete set null,
  cf_cifrato    text,
  cf_hash       text unique,
  ruolo_gara    text,
  email         text,
  comitato      text,
  provincia     text,
  note          text,
  created_at    timestamptz not null default now()
);
alter table utente add constraint utente_squadra_fk foreign key (squadra_id) references squadra(id) on delete set null;
create table squadra_membro (
  squadra_id      uuid not null references squadra(id) on delete cascade,
  partecipante_id uuid not null references partecipante(id),
  ruolo           text,                          -- capo squadra, soccorritore, riserva...
  primary key (squadra_id, partecipante_id)
);

-- ───────── segreteria: iscritti e arrivi ─────────
create table iscrizione (
  id              uuid primary key default gen_random_uuid(),
  evento_id       uuid not null references evento(id) on delete cascade,
  partecipante_id uuid not null references partecipante(id),
  ruolo           text not null default 'partecipante_membro',   -- ruolo in gara (capo squadra, soccorritore, giudice, simulatore...)
  squadra_id      uuid references squadra(id) on delete set null,
  arrivato_at     timestamptz,
  arrivato_da     uuid references utente(id) on delete set null,
  created_at      timestamptz not null default now(),
  unique (evento_id, partecipante_id)
);
create index iscrizione_evento_idx on iscrizione (evento_id);

-- ───────── libreria ─────────
-- scala di punteggio: un NULL significa "livello non consentito" (cella nera)
create table scala_punteggio (
  id      uuid primary key default gen_random_uuid(),
  codice  text not null unique,                  -- Standard, 3 Voci, PesoDoppio, Binario Punitivo
  mb int, be int, su int, "in" int, ne int,
  check (mb is not null or be is not null or su is not null or "in" is not null or ne is not null)
);

create table voce (                              -- "si guarda attorno (prima di entrare in scena)"
  id        uuid primary key default gen_random_uuid(),
  testo     text not null,
  note      text,
  created_at timestamptz not null default now()
);
create unique index voce_testo_uq on voce (lower(testo));

create table patologia (                         -- Master, PBLS, Overdose, TC, Asma...
  id           uuid primary key default gen_random_uuid(),
  codice       text not null unique,
  nome         text not null,
  sigla        text not null,                    -- MAS, PBL, OVE: usata nelle chiavi di stampa
  is_bls       boolean not null default false,   -- conta nella classifica BLS
  is_master    boolean not null default false,   -- conta nella classifica Master/Leader
  is_diu       boolean not null default false,   -- conta nella classifica DIU
  categoria    text,                             -- raggruppamento (es. Ictus)
  categoria2   text,                             -- seconda patologia (es. Frattura polso)
  fasce        jsonb,                            -- giudizi per punteggio, es. [{"da":0,"nome":"Insufficiente"},{"da":21,"nome":"Sufficiente"}]
  descrizione  text,
  comitato     text,                             -- null = libreria generale; altrimenti scheda privata del comitato
  creata_da    uuid references utente(id) on delete set null
);
create index patologia_comitato_idx on patologia (lower(comitato));
create table patologia_voce (
  patologia_id uuid not null references patologia(id) on delete cascade,
  ordine       int  not null,
  sezione      text not null,                    -- intestazione nera (AUTOPROTEZIONE e SICUREZZA...)
  voce_id      uuid not null references voce(id),
  scala_id     uuid not null references scala_punteggio(id),   -- override per patologia
  is_sep       boolean not null default false,
  primary key (patologia_id, ordine)
);

-- ───────── scene e schede di un evento (snapshot) ─────────
create table scena (
  id         uuid primary key default gen_random_uuid(),
  evento_id  uuid not null references evento(id) on delete restrict,
  codice     text not null,                      -- A, B, C...
  titolo     text not null,
  ordine     int  not null default 0,
  indirizzo  text,
  lat        numeric(9,6),
  lng        numeric(9,6),
  unique (evento_id, codice)
);

create table scena_scheda (                      -- una scheda = una patologia in una scena
  id               uuid primary key default gen_random_uuid(),
  scena_id         uuid not null references scena(id) on delete cascade,
  slot             int  not null,                -- 0 = Master, 1..n = simulatori
  patologia_id     uuid references patologia(id),-- origine (informativa)
  titolo           text not null,                -- "Master", "PBLS"...
  sigla            text not null,
  simulatore       text not null,                -- "M", "01", "02"...
  is_bls           boolean not null default false,
  is_master        boolean not null default false,
  is_diu           boolean not null default false,
  parametri        jsonb not null default '{}',  -- {coscienza, fr, fc, cute}
  fasce            jsonb,                        -- copia delle fasce di giudizio della patologia
  unique (scena_id, slot)
);

create table scena_scheda_voce (                 -- COPIA delle voci: modificabile per singola scena
  id            uuid primary key default gen_random_uuid(),
  scheda_id     uuid not null references scena_scheda(id) on delete cascade,
  ordine        int  not null,
  sezione       text not null,
  voce_id       uuid references voce(id),
  testo         text not null,
  scala         text not null,                   -- nome scala (informativo)
  mb int, be int, su int, "in" int, ne int,
  is_sep        boolean not null default false,
  unique (scheda_id, ordine),
  check (mb is not null or be is not null or su is not null or "in" is not null or ne is not null)
);

-- ───────── compilazione ─────────
create table compilazione (                      -- una scheda compilata per una squadra
  id          uuid primary key default gen_random_uuid(),
  scheda_id   uuid not null references scena_scheda(id) on delete restrict,   -- mai perdere valutazioni a cascata
  squadra_id  uuid not null references squadra(id) on delete restrict,
  stato       stato_scheda not null default 'bozza',
  origine     origine_dato not null default 'tablet_online',
  giudice     text,                              -- nome mostrato in stampa
  giudice_id  uuid references utente(id),
  iniziata_at timestamptz,
  completata_at timestamptz,
  verificata_at timestamptz,
  verificata_da uuid references utente(id),
  updated_at  timestamptz not null default now(),
  unique (scheda_id, squadra_id)                 -- impedisce le doppie compilazioni
);

create table risposta (                          -- una riga per voce compilata
  compilazione_id uuid not null references compilazione(id) on delete cascade,
  voce_id         uuid not null references scena_scheda_voce(id) on delete restrict,
  livello         livello,                              -- NULL = risposta annullata (tombstone: un dato vecchio non la fa risorgere)
  updated_at      timestamptz not null default now(),   -- decide i conflitti (vince il più recente)
  updated_by      uuid references utente(id),
  da_org          boolean not null default false,       -- scritta da organizzazione/admin: prevale sul giudice
  primary key (compilazione_id, voce_id)
);

-- ───────── audit ─────────
create table audit_log (
  id        bigserial primary key,
  at        timestamptz not null default now(),
  utente_id uuid,
  azione    text not null,
  entita    text,
  entita_id text,
  dettaglio jsonb
);

-- ───────── viste punteggi ─────────
create view v_punti_voce as
select r.compilazione_id, r.voce_id, c.squadra_id, c.scheda_id, v.is_sep,
       case r.livello when 'MB' then v.mb when 'BE' then v.be when 'SU' then v.su
                      when 'IN' then v."in" when 'NE' then v.ne end as punti,
       coalesce(greatest(v.mb, v.be, v.su, v."in", v.ne), 0) as punti_max
from risposta r
join compilazione c on c.id = r.compilazione_id
join scena_scheda_voce v on v.id = r.voce_id
where r.livello is not null;

create view v_classifica as
select sq.evento_id, sq.id as squadra_id, sq.numero, sq.nome,
  coalesce(sum(p.punti),0)                                              as totale,
  coalesce(sum(p.punti) filter (where p.is_sep),0)                      as sep,
  coalesce(sum(p.punti) filter (where p.is_bls),0)                      as bls,
  coalesce(sum(p.punti) filter (where p.is_master),0)                   as master,
  coalesce(sum(p.punti) filter (where p.is_diu),0)                      as diu
from squadra sq
left join (
  -- solo schede dello STESSO evento della squadra
  select pv.squadra_id, pv.punti, pv.is_sep, s.is_bls, s.is_master, s.is_diu, sc.evento_id
  from v_punti_voce pv
  join scena_scheda s on s.id = pv.scheda_id
  join scena sc on sc.id = s.scena_id
) p on p.squadra_id = sq.id and p.evento_id = sq.evento_id
group by sq.evento_id, sq.id, sq.numero, sq.nome;

-- massimi teorici per la percentuale (corregge il bug di CONTROLLO!E21:F25)
create view v_massimi_evento as
select sc.evento_id,
  sum(greatest(v.mb, v.be, v.su, v."in", v.ne))                         as max_totale,
  sum(greatest(v.mb, v.be, v.su, v."in", v.ne)) filter (where v.is_sep) as max_sep
from scena sc
join scena_scheda s on s.scena_id = sc.id
join scena_scheda_voce v on v.scheda_id = s.id
group by sc.evento_id;

-- stato avanzamento (monitor)
create view v_monitor as
select sc.evento_id, sc.codice as scena, sq.numero as squadra, sq.nome,
       s.slot, s.titolo as scheda, c.stato, c.giudice, c.origine, c.updated_at,
       (select count(*) from risposta r where r.compilazione_id = c.id and r.livello is not null) as voci_compilate,
       (select count(*) from scena_scheda_voce v where v.scheda_id = s.id) as voci_totali
from scena sc
join scena_scheda s on s.scena_id = sc.id
join squadra sq on sq.evento_id = sc.evento_id and sq.attiva
left join compilazione c on c.scheda_id = s.id and c.squadra_id = sq.id;

-- ───────── assegnazione giudici alle schede (sostituisce tblOperatori) ─────────
create table assegnazione (
  scheda_id uuid not null references scena_scheda(id) on delete cascade,
  utente_id uuid not null references utente(id) on delete cascade,
  primary key (scheda_id, utente_id)
);

-- ───────── giudice master: comanda la scena (vede e corregge tutte le sue schede, chiude/verifica) ─────────
create table scena_master (
  scena_id  uuid not null references scena(id) on delete cascade,
  utente_id uuid not null references utente(id) on delete cascade,
  primary key (scena_id, utente_id)
);

-- ───────── risorse della gara: simulatori e truccatori per scena ─────────
create table if not exists scena_risorsa (
  scena_id     uuid not null references scena(id) on delete cascade,
  iscrizione_id uuid not null references iscrizione(id) on delete cascade,
  primary key (scena_id, iscrizione_id)
);
create index if not exists scena_risorsa_iscr_idx on scena_risorsa (iscrizione_id);

-- ───────── documentazione per gli utenti registrati (link) ─────────
create table documento (
  id          uuid primary key default gen_random_uuid(),
  categoria   text not null check (categoria in ('regolamento', 'comunicazioni', 'manuali', 'formazione', 'altro')),
  titolo      text not null check (length(titolo) between 1 and 150),
  descrizione text,
  url         text not null check (url ~ '^https://'),
  ordine      int  not null default 0,
  creato_da   uuid references utente(id) on delete set null,
  created_at  timestamptz not null default now()
);

-- ───────── versione dello schema ─────────
create table schema_migrazioni (nome text primary key, applicata_at timestamptz not null default now());
-- ───────── richieste di accesso (registrazione con approvazione) ─────────
create table richiesta_accesso (
  id            uuid primary key default gen_random_uuid(),
  provider      text not null,
  sub           text not null,
  email         text not null,
  nome          text,
  cognome       text,
  cf_cifrato    text,
  cf_coerente   boolean,                      -- il codice corrisponde a nome e cognome? (avviso, non blocca)
  comitato      text,
  provincia     text,
  ruolo_gara    text,                         -- ruolo chiesto: partecipante_leader, giudice, allenatore...
  squadra_id    uuid references squadra(id) on delete set null,
  codice_ruolo  text,
  compilata     boolean not null default false,
  created_at    timestamptz not null default now(),
  scade_il      timestamptz not null default now() + interval '48 hours',
  password_hash text,                         -- registrazione con email e password
  mfa_secret    text,
  mfa_ok        boolean not null default false,
  mfa_recupero  text[] not null default '{}',
  tipo_registrazione text,                    -- supporter, aspirante, volontario
  data_nascita  date,
  luogo_nascita text,
  qualifiche    text[] not null default '{}',   -- dichiarate dalla persona: valgono solo dopo la conferma dell'admin
  cf_avvisi     text[] not null default '{}',   -- differenze tra il codice fiscale e i dati scritti
  unique (provider, sub)
);

create table if not exists sessione_esame (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null check (length(nome) between 1 and 150),
  data       date,
  luogo      text,
  creato_da  uuid references utente(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists prova_esame (
  id           uuid primary key default gen_random_uuid(),
  sessione_id  uuid not null references sessione_esame(id) on delete cascade,
  patologia_id uuid references patologia(id) on delete set null,
  titolo       text not null,
  fasce        jsonb,
  voci         jsonb not null,                  -- copia della scheda: [{ordine, sezione, testo, ne, su, mb}]
  valutatore   text,
  stato        text not null default 'bozza' check (stato in ('bozza', 'chiusa')),
  errore_grave boolean not null default false,  -- vale per tutti i candidati, salvo diversa indicazione sul candidato
  chiusa_at    timestamptz,
  ordine       int not null default 0,
  created_at   timestamptz not null default now()
);
create table if not exists candidato_esame (
  id              uuid primary key default gen_random_uuid(),
  prova_id        uuid not null references prova_esame(id) on delete cascade,
  ruolo           text not null check (ruolo in ('principale', 'secondario')),
  nome            text not null,
  comitato        text,
  partecipante_id uuid references partecipante(id) on delete set null,
  errore_grave    boolean,                      -- null = segue la prova
  ordine          int not null default 0
);
create table if not exists risposta_esame (      -- candidato_id null = valutazione comune a tutti; con candidato = valore diverso solo per lui
  prova_id     uuid not null references prova_esame(id) on delete cascade,
  candidato_id uuid references candidato_esame(id) on delete cascade,
  ordine       int not null,
  livello      text not null check (livello in ('NE', 'SU', 'MB'))
);
create unique index if not exists risposta_esame_uq on risposta_esame (prova_id, coalesce(candidato_id, '00000000-0000-0000-0000-000000000000'::uuid), ordine);

create table if not exists comitato (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null check (length(nome) between 1 and 120),
  regione    text,
  provincia  text,
  alias      text[] not null default '{}',     -- altri modi di scriverlo (Prignano SS, Prignano s.S., …)
  created_at timestamptz not null default now()
);
create unique index if not exists comitato_nome_uq on comitato (lower(nome));
create table if not exists unita_territoriale (
  id          uuid primary key default gen_random_uuid(),
  comitato_id uuid not null references comitato(id) on delete cascade,
  nome        text not null check (length(nome) between 1 and 120)
);
create unique index if not exists unita_uq on unita_territoriale (comitato_id, lower(nome));
alter table partecipante add column if not exists unita text;

-- Comitati dell'Emilia-Romagna (elenco del portale Gaia della CRI; le province vanno verificate)
insert into comitato (nome, regione, provincia) values
  ('Bassa Romagna', 'Emilia-Romagna', 'RA'),
  ('Bagnolo in Piano', 'Emilia-Romagna', 'RE'),
  ('Bedonia', 'Emilia-Romagna', 'PR'),
  ('Bologna', 'Emilia-Romagna', 'BO'),
  ('Canossa', 'Emilia-Romagna', 'RE'),
  ('Carpi', 'Emilia-Romagna', 'MO'),
  ('Carpineti', 'Emilia-Romagna', 'RE'),
  ('Casina', 'Emilia-Romagna', 'RE'),
  ('Castellarano', 'Emilia-Romagna', 'RE'),
  ('Cattolica - Morciano di Romagna', 'Emilia-Romagna', 'RN'),
  ('Cavriago', 'Emilia-Romagna', 'RE'),
  ('Cento-Bondeno', 'Emilia-Romagna', 'FE'),
  ('Cervia', 'Emilia-Romagna', 'RA'),
  ('Cesena', 'Emilia-Romagna', 'FC'),
  ('Cesenatico', 'Emilia-Romagna', 'FC'),
  ('Correggio', 'Emilia-Romagna', 'RE'),
  ('Fabbrico', 'Emilia-Romagna', 'RE'),
  ('Faenza', 'Emilia-Romagna', 'RA'),
  ('Ferrara', 'Emilia-Romagna', 'FE'),
  ('Fidenza', 'Emilia-Romagna', 'PR'),
  ('Finale Emilia', 'Emilia-Romagna', 'MO'),
  ('Fontanellato', 'Emilia-Romagna', 'PR'),
  ('Forlì', 'Emilia-Romagna', 'FC'),
  ('Forlimpopoli - Bertinoro', 'Emilia-Romagna', 'FC'),
  ('Guastalla', 'Emilia-Romagna', 'RE'),
  ('Imola', 'Emilia-Romagna', 'BO'),
  ('Medesano', 'Emilia-Romagna', 'PR'),
  ('Modena', 'Emilia-Romagna', 'MO'),
  ('Novellara', 'Emilia-Romagna', 'RE'),
  ('Palanzano', 'Emilia-Romagna', 'PR'),
  ('Parma', 'Emilia-Romagna', 'PR'),
  ('Piacenza', 'Emilia-Romagna', 'PC'),
  ('Ponte Taro', 'Emilia-Romagna', 'PR'),
  ('Prignano sulla Secchia', 'Emilia-Romagna', 'MO'),
  ('Quattro Castella', 'Emilia-Romagna', 'RE'),
  ('Ravenna', 'Emilia-Romagna', 'RA'),
  ('Reggio Emilia', 'Emilia-Romagna', 'RE'),
  ('Reggiolo', 'Emilia-Romagna', 'RE'),
  ('Riccione', 'Emilia-Romagna', 'RN'),
  ('Rimini', 'Emilia-Romagna', 'RN'),
  ('Rubiera', 'Emilia-Romagna', 'RE'),
  ('San Secondo Parmense', 'Emilia-Romagna', 'PR'),
  ('Sassuolo', 'Emilia-Romagna', 'MO'),
  ('Scandiano', 'Emilia-Romagna', 'RE'),
  ('Scurano', 'Emilia-Romagna', 'PR'),
  ('Soragna', 'Emilia-Romagna', 'PR'),
  ('Sorbolo', 'Emilia-Romagna', 'PR'),
  ('Toano', 'Emilia-Romagna', 'RE'),
  ('Tizzano Val Parma', 'Emilia-Romagna', 'PR')
on conflict (lower(nome)) do nothing;
update comitato set alias = (select array(select distinct unnest(alias || array['Prignano SS','Prignano S/S','Prignano S.S.']))) where lower(nome) = 'prignano sulla secchia';
insert into unita_territoriale (comitato_id, nome)
  select c.id, u from comitato c, unnest(array['Prignano sulla Secchia','Pavullo nel Frignano']) as u where lower(c.nome) = 'prignano sulla secchia' on conflict do nothing;

-- Comitati delle altre regioni (elenchi regionali del portale Gaia della CRI, ottobre 2026; province da aggiungere)
insert into comitato (nome, regione) values
  ('Area Nord Milanese', 'Lombardia'),
  ('Comprensorio Lecchese', 'Lombardia'),
  ('l''Area Sud Milanese', 'Lombardia'),
  ('le Alte Groane', 'Lombardia'),
  ('le Groane', 'Lombardia'),
  ('l''Insubria', 'Lombardia'),
  ('Medio Verbano', 'Lombardia'),
  ('Agrate Brianza', 'Lombardia'),
  ('Asola', 'Lombardia'),
  ('Basso Lario', 'Lombardia'),
  ('Bergamo', 'Lombardia'),
  ('Bergamo Hinterland', 'Lombardia'),
  ('Bergamo Ovest e Valle Imagna', 'Lombardia'),
  ('Brescia', 'Lombardia'),
  ('Bresso', 'Lombardia'),
  ('Brugherio', 'Lombardia'),
  ('Buccinasco', 'Lombardia'),
  ('Busto Arsizio', 'Lombardia'),
  ('Calvisano', 'Lombardia'),
  ('Cantù', 'Lombardia'),
  ('Caravaggio', 'Lombardia'),
  ('Casalmaggiore', 'Lombardia'),
  ('Casatenovo', 'Lombardia'),
  ('Casorate Primo', 'Lombardia'),
  ('Casteggio', 'Lombardia'),
  ('Castiglione delle Stiviere', 'Lombardia'),
  ('Cellatica e Gussago', 'Lombardia'),
  ('Cermenate', 'Lombardia'),
  ('Cinisello Balsamo', 'Lombardia'),
  ('Codogno', 'Lombardia'),
  ('Colico', 'Lombardia'),
  ('Como', 'Lombardia'),
  ('Crema', 'Lombardia'),
  ('Cremona', 'Lombardia'),
  ('Desio', 'Lombardia'),
  ('Gallarate', 'Lombardia'),
  ('Gambolò', 'Lombardia'),
  ('Gardone Val Trompia', 'Lombardia'),
  ('Ghedi', 'Lombardia'),
  ('Grandate', 'Lombardia'),
  ('Lainate', 'Lombardia'),
  ('Lecco', 'Lombardia'),
  ('Legnano', 'Lombardia'),
  ('Lentate sul Seveso', 'Lombardia'),
  ('Lodi', 'Lombardia'),
  ('Lomazzo', 'Lombardia'),
  ('Luino e Valli', 'Lombardia'),
  ('Lurate Caccivio', 'Lombardia'),
  ('Mantova', 'Lombardia'),
  ('Mede e Valle Lomellina', 'Lombardia'),
  ('Menaggio', 'Lombardia'),
  ('Merate', 'Lombardia'),
  ('Milano', 'Lombardia'),
  ('Milano Est', 'Lombardia'),
  ('Montorfano', 'Lombardia'),
  ('Monza', 'Lombardia'),
  ('Morbegno', 'Lombardia'),
  ('Mortara', 'Lombardia'),
  ('Muggiò', 'Lombardia'),
  ('Nova Milanese', 'Lombardia'),
  ('Ostiglia', 'Lombardia'),
  ('Paderno Dugnano', 'Lombardia'),
  ('Palazzolo sull''Oglio', 'Lombardia'),
  ('Pavia', 'Lombardia'),
  ('Pieve Emanuele', 'Lombardia'),
  ('Pizzighettone', 'Lombardia'),
  ('Poggio-Sermide', 'Lombardia'),
  ('San Donato Milanese', 'Lombardia'),
  ('San Fermo della Battaglia', 'Lombardia'),
  ('Saronno', 'Lombardia'),
  ('Sesto San Giovanni', 'Lombardia'),
  ('Settimo Milanese', 'Lombardia'),
  ('Solferino', 'Lombardia'),
  ('Sondrio', 'Lombardia'),
  ('Stradella', 'Lombardia'),
  ('Suzzara', 'Lombardia'),
  ('Treviglio e Geradadda', 'Lombardia'),
  ('Triangolo Lariano', 'Lombardia'),
  ('Uggiate Trevano', 'Lombardia'),
  ('Valceresio', 'Lombardia'),
  ('Valle Camonica', 'Lombardia'),
  ('Valmadrera', 'Lombardia'),
  ('Varedo', 'Lombardia'),
  ('Varese', 'Lombardia'),
  ('Vigevano', 'Lombardia'),
  ('Villasanta', 'Lombardia'),
  ('Voghera', 'Lombardia'),
  ('Garda Bresciano', 'Lombardia'),
  ('Lodigiano Ovest', 'Lombardia'),
  ('Valle Intelvi', 'Lombardia'),
  ('Basso Garda Veronese', 'Veneto'),
  ('Basso Veronese', 'Veneto'),
  ('Bardolino Baldo Garda', 'Veneto'),
  ('Bassano Del Grappa', 'Veneto'),
  ('Belluno', 'Veneto'),
  ('Conegliano', 'Veneto'),
  ('Due Carrare', 'Veneto'),
  ('Feltre', 'Veneto'),
  ('Maserà di Padova', 'Veneto'),
  ('Mogliano Veneto', 'Veneto'),
  ('Padova', 'Veneto'),
  ('Padova Sud', 'Veneto'),
  ('Portogruaro', 'Veneto'),
  ('Rovigo', 'Veneto'),
  ('San Donà di Piave', 'Veneto'),
  ('Schio', 'Veneto'),
  ('Selvazzano Dentro', 'Veneto'),
  ('Terme Euganee', 'Veneto'),
  ('Thiene', 'Veneto'),
  ('Treviso', 'Veneto'),
  ('Valdagno', 'Veneto'),
  ('Valpolicella', 'Veneto'),
  ('Venezia', 'Veneto'),
  ('Verona', 'Veneto'),
  ('Vicenza', 'Veneto'),
  ('Vigodarzere', 'Veneto'),
  ('Est Veronese', 'Veneto'),
  ('Acqui Terme', 'Piemonte'),
  ('Agliè', 'Piemonte'),
  ('Airasca', 'Piemonte'),
  ('Alba', 'Piemonte'),
  ('Alessandria', 'Piemonte'),
  ('Arona e Lesa', 'Piemonte'),
  ('Asti', 'Piemonte'),
  ('Bardonecchia', 'Piemonte'),
  ('Baveno', 'Piemonte'),
  ('Beinasco', 'Piemonte'),
  ('Biella', 'Piemonte'),
  ('Borgomanero', 'Piemonte'),
  ('Borgo San Dalmazzo', 'Piemonte'),
  ('Borgosesia', 'Piemonte'),
  ('Bra', 'Piemonte'),
  ('Busca', 'Piemonte'),
  ('Canelli', 'Piemonte'),
  ('Cannobio', 'Piemonte'),
  ('Caraglio', 'Piemonte'),
  ('Carignano', 'Piemonte'),
  ('Carmagnola', 'Piemonte'),
  ('Casale Monferrato', 'Piemonte'),
  ('Cassine', 'Piemonte'),
  ('Castellamonte', 'Piemonte'),
  ('Castelnuovo Don Bosco E Piovà Massaia', 'Piemonte'),
  ('Cavaglià', 'Piemonte'),
  ('Centallo', 'Piemonte'),
  ('Chieri', 'Piemonte'),
  ('Chivasso', 'Piemonte'),
  ('Cocconato', 'Piemonte'),
  ('Cossato', 'Piemonte'),
  ('Crescentino', 'Piemonte'),
  ('Cuneo', 'Piemonte'),
  ('Cuorgnè', 'Piemonte'),
  ('Domodossola', 'Piemonte'),
  ('Dronero', 'Piemonte'),
  ('Druento', 'Piemonte'),
  ('Fiano Torinese', 'Piemonte'),
  ('Galliate', 'Piemonte'),
  ('Gassino Torinese', 'Piemonte'),
  ('Gattinara', 'Piemonte'),
  ('Gavi', 'Piemonte'),
  ('Giaveno', 'Piemonte'),
  ('Isola D''Asti', 'Piemonte'),
  ('Ivrea', 'Piemonte'),
  ('Lauriano', 'Piemonte'),
  ('Leini', 'Piemonte'),
  ('Limone Piemonte', 'Piemonte'),
  ('Mappano', 'Piemonte'),
  ('Melle', 'Piemonte'),
  ('Moncalieri', 'Piemonte'),
  ('Mondovì', 'Piemonte'),
  ('Monesiglio', 'Piemonte'),
  ('Montanaro', 'Piemonte'),
  ('Montegrosso D''asti', 'Piemonte'),
  ('Moretta', 'Piemonte'),
  ('Nichelino', 'Piemonte'),
  ('Novara', 'Piemonte'),
  ('Novi Ligure', 'Piemonte'),
  ('Oleggio', 'Piemonte'),
  ('Peveragno', 'Piemonte'),
  ('Piossasco', 'Piemonte'),
  ('Poirino', 'Piemonte'),
  ('Pont Canavese', 'Piemonte'),
  ('Racconigi', 'Piemonte'),
  ('Rivarolo Canavese', 'Piemonte'),
  ('Rivoli', 'Piemonte'),
  ('Sampeyre', 'Piemonte'),
  ('San Damiano D''Asti', 'Piemonte'),
  ('San Francesco Al Campo', 'Piemonte'),
  ('San Giorgio Canavese', 'Piemonte'),
  ('Santena', 'Piemonte'),
  ('Savigliano', 'Piemonte'),
  ('Serravalle Scrivia', 'Piemonte'),
  ('Settimo Torinese', 'Piemonte'),
  ('Settimo Vittone', 'Piemonte'),
  ('Sommariva Del Bosco', 'Piemonte'),
  ('Strambino', 'Piemonte'),
  ('Stresa', 'Piemonte'),
  ('Susa', 'Piemonte'),
  ('Torino', 'Piemonte'),
  ('Torre Pellice', 'Piemonte'),
  ('Tortona', 'Piemonte'),
  ('Trecate', 'Piemonte'),
  ('Trofarello', 'Piemonte'),
  ('Valle Stura', 'Piemonte'),
  ('Valli di Lanzo', 'Piemonte'),
  ('Verbania', 'Piemonte'),
  ('Vercelli', 'Piemonte'),
  ('Vignole Borbera', 'Piemonte'),
  ('Vigone', 'Piemonte'),
  ('Villanova D''Asti', 'Piemonte'),
  ('Villar Dora', 'Piemonte'),
  ('Provincia Granda', 'Piemonte'),
  ('Alto Casentino', 'Toscana'),
  ('Costa d''Argento', 'Toscana'),
  ('Albiano Magra', 'Toscana'),
  ('Arezzo', 'Toscana'),
  ('Bagni di Lucca', 'Toscana'),
  ('Bagno A Ripoli', 'Toscana'),
  ('Bibbiena', 'Toscana'),
  ('Buggiano/Montecatini Terme', 'Toscana'),
  ('Capalbio', 'Toscana'),
  ('Casciana Terme', 'Toscana'),
  ('Castelfranco di Sotto', 'Toscana'),
  ('Castell''Azzara', 'Toscana'),
  ('Castiglione della Pescaia', 'Toscana'),
  ('Castiglion Fiorentino', 'Toscana'),
  ('Certaldo', 'Toscana'),
  ('Chiusi della Verna', 'Toscana'),
  ('Donoratico', 'Toscana'),
  ('Empoli', 'Toscana'),
  ('Fauglia', 'Toscana'),
  ('Firenze', 'Toscana'),
  ('Foiano della Chiana', 'Toscana'),
  ('Follonica', 'Toscana'),
  ('Fucecchio', 'Toscana'),
  ('Gavorrano', 'Toscana'),
  ('Greve In Chianti', 'Toscana'),
  ('Grosseto', 'Toscana'),
  ('Guardistallo - Casale Marittimo', 'Toscana'),
  ('Incisa Valdarno', 'Toscana'),
  ('Isola D''Elba', 'Toscana'),
  ('Livorno', 'Toscana'),
  ('Lucca', 'Toscana'),
  ('Massa Carrara', 'Toscana'),
  ('Monsummano Terme', 'Toscana'),
  ('Montecatini Val di Cecina', 'Toscana'),
  ('Montepulciano', 'Toscana'),
  ('Monterotondo Marittimo', 'Toscana'),
  ('Monte San Savino', 'Toscana'),
  ('Pescia', 'Toscana'),
  ('Piombino', 'Toscana'),
  ('Pisa', 'Toscana'),
  ('Pistoia', 'Toscana'),
  ('Pistoia-Cireglio', 'Toscana'),
  ('Pitigliano', 'Toscana'),
  ('Ponte A Egola', 'Toscana'),
  ('Pontedera', 'Toscana'),
  ('Prato', 'Toscana'),
  ('Ravi', 'Toscana'),
  ('Ribolla', 'Toscana'),
  ('Rignano sull''Arno', 'Toscana'),
  ('Rosignano Solvay', 'Toscana'),
  ('San Frediano A Settimo', 'Toscana'),
  ('San Giuliano Terme Pontasserchio', 'Toscana'),
  ('San Godenzo', 'Toscana'),
  ('San Marcello Pistoiese', 'Toscana'),
  ('Sansepolcro', 'Toscana'),
  ('Santa Luce', 'Toscana'),
  ('San Vincenzo', 'Toscana'),
  ('Scandicci', 'Toscana'),
  ('Scarlino', 'Toscana'),
  ('Siena', 'Toscana'),
  ('Strada In Chianti', 'Toscana'),
  ('Suvereto', 'Toscana'),
  ('Uliveto Terme', 'Toscana'),
  ('Venturina', 'Toscana'),
  ('Vernio', 'Toscana'),
  ('Viareggio e Versilia', 'Toscana'),
  ('Volterra', 'Toscana'),
  ('Piana Pistoiese', 'Toscana'),
  ('Bassa Sabina', 'Lazio'),
  ('Acquapendente', 'Lazio'),
  ('Amatrice', 'Lazio'),
  ('Aprilia', 'Lazio'),
  ('Bagnoregio', 'Lazio'),
  ('Canino', 'Lazio'),
  ('Capranica', 'Lazio'),
  ('Carbognano', 'Lazio'),
  ('Cassino', 'Lazio'),
  ('Civita Castellana', 'Lazio'),
  ('Civitella D''agliano', 'Lazio'),
  ('Corchiano', 'Lazio'),
  ('Fondi', 'Lazio'),
  ('Frosinone', 'Lazio'),
  ('Itri', 'Lazio'),
  ('Latina', 'Lazio'),
  ('Monte Romano', 'Lazio'),
  ('Nepi', 'Lazio'),
  ('Orte', 'Lazio'),
  ('Paliano', 'Lazio'),
  ('Piedimonte San Germano', 'Lazio'),
  ('Piglio', 'Lazio'),
  ('Rieti', 'Lazio'),
  ('Ronciglione', 'Lazio'),
  ('Sora', 'Lazio'),
  ('Soriano Nel Cimino', 'Lazio'),
  ('Tarquinia', 'Lazio'),
  ('Vignanello', 'Lazio'),
  ('Viterbo', 'Lazio'),
  ('Sud Pontino', 'Lazio'),
  ('Ciampino', 'Lazio'),
  ('Municipio 10 di Roma', 'Lazio'),
  ('Municipio 13-14 di Roma', 'Lazio'),
  ('Municipio 2-3 di Roma', 'Lazio'),
  ('Municipio 4 di Roma', 'Lazio'),
  ('Municipio 5 di Roma', 'Lazio'),
  ('Municipio 7 di Roma', 'Lazio'),
  ('Municipio 8-11-12 di Roma', 'Lazio'),
  ('Municipio 9 di Roma', 'Lazio'),
  ('Alto Casertano e Matesino', 'Campania'),
  ('Agro', 'Campania'),
  ('Agropoli E Del Cilento', 'Campania'),
  ('Ariano Irpino', 'Campania'),
  ('Aurunco', 'Campania'),
  ('Avellino', 'Campania'),
  ('Benevento', 'Campania'),
  ('Capaccio Paestum', 'Campania'),
  ('Casal di Principe', 'Campania'),
  ('Caserta', 'Campania'),
  ('Cava De''Tirreni', 'Campania'),
  ('Costa Amalfitana', 'Campania'),
  ('Ercolano', 'Campania'),
  ('Frattamaggiore', 'Campania'),
  ('Giffoni Valle Piana', 'Campania'),
  ('Maddaloni', 'Campania'),
  ('Mondragone', 'Campania'),
  ('Napoli', 'Campania'),
  ('Napoli Nord', 'Campania'),
  ('Napoli Sud', 'Campania'),
  ('Pompei', 'Campania'),
  ('Portici', 'Campania'),
  ('Salerno', 'Campania'),
  ('San Lorenzello', 'Campania'),
  ('Santa Maria Capua Vetere - Curti', 'Campania'),
  ('Sapri', 'Campania'),
  ('Sarno', 'Campania'),
  ('Serre', 'Campania'),
  ('Telese Terme', 'Campania'),
  ('Vairano', 'Campania'),
  ('Monti Sicani', 'Sicilia'),
  ('Tirreno-Nebrodi', 'Sicilia'),
  ('Acireale', 'Sicilia'),
  ('Agrigento', 'Sicilia'),
  ('Alcamo', 'Sicilia'),
  ('Avola', 'Sicilia'),
  ('Barcellona Pozzo di Gotto', 'Sicilia'),
  ('Caltagirone', 'Sicilia'),
  ('Caltanissetta', 'Sicilia'),
  ('Campofelice di Roccella', 'Sicilia'),
  ('Castelvetrano', 'Sicilia'),
  ('Catania', 'Sicilia'),
  ('Enna', 'Sicilia'),
  ('Fiumefreddo di Sicilia', 'Sicilia'),
  ('Francofonte', 'Sicilia'),
  ('Gela', 'Sicilia'),
  ('Lampedusa e Linosa', 'Sicilia'),
  ('Marsala', 'Sicilia'),
  ('Mascalucia', 'Sicilia'),
  ('Mazara Del Vallo', 'Sicilia'),
  ('Messina', 'Sicilia'),
  ('Milazzo - Isole Eolie', 'Sicilia'),
  ('Mussomeli', 'Sicilia'),
  ('Nicosia', 'Sicilia'),
  ('Noto', 'Sicilia'),
  ('Pachino / Portopalo', 'Sicilia'),
  ('Palermo', 'Sicilia'),
  ('Pantelleria', 'Sicilia'),
  ('Ragusa', 'Sicilia'),
  ('Roccalumera e Taormina', 'Sicilia'),
  ('San Salvatore di Fitalia', 'Sicilia'),
  ('Scordia', 'Sicilia'),
  ('Siracusa', 'Sicilia'),
  ('Trapani', 'Sicilia'),
  ('Troina', 'Sicilia'),
  ('Valle dell''Halaesa', 'Sicilia'),
  ('Viagrande', 'Sicilia'),
  ('Floridia', 'Sicilia'),
  ('Jonico-etneo', 'Sicilia'),
  ('Bassa Murgia', 'Puglia'),
  ('Acquaviva Delle Fonti', 'Puglia'),
  ('Andria', 'Puglia'),
  ('Bari', 'Puglia'),
  ('Barletta', 'Puglia'),
  ('Bitonto', 'Puglia'),
  ('Brindisi', 'Puglia'),
  ('Carovigno', 'Puglia'),
  ('Casarano', 'Puglia'),
  ('Cerignola', 'Puglia'),
  ('Cisternino', 'Puglia'),
  ('Fasano', 'Puglia'),
  ('Foggia', 'Puglia'),
  ('Francavilla Fontana-Oria', 'Puglia'),
  ('Gioia Del Colle', 'Puglia'),
  ('Grottaglie', 'Puglia'),
  ('Lecce', 'Puglia'),
  ('Leverano', 'Puglia'),
  ('Manfredonia', 'Puglia'),
  ('Martina Franca', 'Puglia'),
  ('Molfetta', 'Puglia'),
  ('Monopoli', 'Puglia'),
  ('Ostuni', 'Puglia'),
  ('San Nicandro-Garganico', 'Puglia'),
  ('San Severo-Torremaggiore', 'Puglia'),
  ('Santeramo in Colle', 'Puglia'),
  ('Taranto', 'Puglia'),
  ('Valenzano', 'Puglia'),
  ('Spezia', 'Liguria'),
  ('Alassio', 'Liguria'),
  ('Albenga', 'Liguria'),
  ('Ameglia', 'Liguria'),
  ('Arenzano', 'Liguria'),
  ('Bargagli', 'Liguria'),
  ('Bordighera', 'Liguria'),
  ('Campo Ligure', 'Liguria'),
  ('Campomorone', 'Liguria'),
  ('Cengio', 'Liguria'),
  ('Ceranesi', 'Liguria'),
  ('Ceriale', 'Liguria'),
  ('Chiavari', 'Liguria'),
  ('Cicagna', 'Liguria'),
  ('Cogoleto', 'Liguria'),
  ('Cogorno', 'Liguria'),
  ('Davagna', 'Liguria'),
  ('Diano Marina', 'Liguria'),
  ('Follo', 'Liguria'),
  ('Gattorna', 'Liguria'),
  ('Genova', 'Liguria'),
  ('Genova Ponente', 'Liguria'),
  ('Imperia', 'Liguria'),
  ('Lavagna', 'Liguria'),
  ('Levanto', 'Liguria'),
  ('Loano', 'Liguria'),
  ('Magliolo', 'Liguria'),
  ('Masone', 'Liguria'),
  ('Millesimo', 'Liguria'),
  ('Pieve di Teco', 'Liguria'),
  ('Pontedassio', 'Liguria'),
  ('Rezzoaglio', 'Liguria'),
  ('Ricco''Del Golfo', 'Liguria'),
  ('Riva Trigoso', 'Liguria'),
  ('Rossiglione', 'Liguria'),
  ('Sanremo', 'Liguria'),
  ('Santa Margherita Ligure', 'Liguria'),
  ('Santo Stefano D''Aveto', 'Liguria'),
  ('Sassello', 'Liguria'),
  ('Savona', 'Liguria'),
  ('Serra Ricco''', 'Liguria'),
  ('Sesta Godano', 'Liguria'),
  ('S. Olcese', 'Liguria'),
  ('Sori', 'Liguria'),
  ('Stella', 'Liguria'),
  ('Toirano', 'Liguria'),
  ('Torriglia', 'Liguria'),
  ('Urbe', 'Liguria'),
  ('Uscio', 'Liguria'),
  ('Vado Ligure - Quiliano', 'Liguria'),
  ('Vallescrivia', 'Liguria'),
  ('Varazze', 'Liguria'),
  ('Varese Ligure', 'Liguria'),
  ('Ventimiglia', 'Liguria'),
  ('Ancona', 'Marche'),
  ('Ascoli Piceno', 'Marche'),
  ('Cagli', 'Marche'),
  ('Camerino', 'Marche'),
  ('Castelplanio', 'Marche'),
  ('Castignano', 'Marche'),
  ('Cingoli', 'Marche'),
  ('Fabriano', 'Marche'),
  ('Fano', 'Marche'),
  ('Fermignano', 'Marche'),
  ('Fermo', 'Marche'),
  ('Fossombrone', 'Marche'),
  ('Jesi', 'Marche'),
  ('Loreto', 'Marche'),
  ('Macerata', 'Marche'),
  ('Marotta - Mondolfo', 'Marche'),
  ('Matelica', 'Marche'),
  ('Montelabbate-Vallefoglia', 'Marche'),
  ('Osimo', 'Marche'),
  ('Pergola', 'Marche'),
  ('Pesaro', 'Marche'),
  ('Porto Potenza Picena', 'Marche'),
  ('San Benedetto Del Tronto', 'Marche'),
  ('San Severino Marche', 'Marche'),
  ('Sant''Angelo In Vado', 'Marche'),
  ('Sarnano', 'Marche'),
  ('Sassoferrato', 'Marche'),
  ('Senigallia', 'Marche'),
  ('Sibillini', 'Marche'),
  ('Tolentino', 'Marche'),
  ('Urbino', 'Marche'),
  ('Visso', 'Marche'),
  ('Avezzano', 'Abruzzo'),
  ('Carsoli', 'Abruzzo'),
  ('Cepagatti', 'Abruzzo'),
  ('Chieti', 'Abruzzo'),
  ('Giulianova', 'Abruzzo'),
  ('Lanciano', 'Abruzzo'),
  ('L''Aquila', 'Abruzzo'),
  ('Penne', 'Abruzzo'),
  ('Pescara', 'Abruzzo'),
  ('Roseto', 'Abruzzo'),
  ('Spoltore', 'Abruzzo'),
  ('Sulmona', 'Abruzzo'),
  ('Teramo', 'Abruzzo'),
  ('Vasto', 'Abruzzo'),
  ('Siritide', 'Basilicata'),
  ('Vulture', 'Basilicata'),
  ('Lavello', 'Basilicata'),
  ('Matera', 'Basilicata'),
  ('Melandro', 'Basilicata'),
  ('Melfi', 'Basilicata'),
  ('Noce', 'Basilicata'),
  ('Potenza', 'Basilicata'),
  ('Val D''Agri', 'Basilicata'),
  ('Valle del Trono', 'Basilicata'),
  ('Alto Ionio Cosentino', 'Calabria'),
  ('Amantea', 'Calabria'),
  ('Basso Ionio Catanzarese', 'Calabria'),
  ('Costa Degli Dei', 'Calabria'),
  ('l''Alto Tirreno Cosentino', 'Calabria'),
  ('Vallata Del Gallico', 'Calabria'),
  ('Acri', 'Calabria'),
  ('Bagnara Calabra', 'Calabria'),
  ('Castrovillari', 'Calabria'),
  ('Catanzaro', 'Calabria'),
  ('Corigliano-Rossano', 'Calabria'),
  ('Cosenza', 'Calabria'),
  ('Cotronei', 'Calabria'),
  ('Crotone', 'Calabria'),
  ('Delianuova', 'Calabria'),
  ('Gioia Tauro', 'Calabria'),
  ('Lamezia Terme', 'Calabria'),
  ('Mirto Crosia', 'Calabria'),
  ('Monasterace', 'Calabria'),
  ('Palmi', 'Calabria'),
  ('Paola e del Medio Tirreno Cosentino', 'Calabria'),
  ('Reggio Calabria', 'Calabria'),
  ('Riviera Dei Gelsomini', 'Calabria'),
  ('Rosarno', 'Calabria'),
  ('San Giovanni in Fiore', 'Calabria'),
  ('Taurianova', 'Calabria'),
  ('Vibo Valentia', 'Calabria'),
  ('Alto Friuli', 'Friuli-Venezia Giulia'),
  ('Casarsa della Delizia', 'Friuli-Venezia Giulia'),
  ('Gorizia', 'Friuli-Venezia Giulia'),
  ('Maniago', 'Friuli-Venezia Giulia'),
  ('Monfalcone', 'Friuli-Venezia Giulia'),
  ('Palmanova', 'Friuli-Venezia Giulia'),
  ('Pordenone', 'Friuli-Venezia Giulia'),
  ('San Vito Al Tagliamento - Azzano Decimo', 'Friuli-Venezia Giulia'),
  ('Trieste', 'Friuli-Venezia Giulia'),
  ('Udine', 'Friuli-Venezia Giulia'),
  ('Campobasso', 'Molise'),
  ('Isernia', 'Molise'),
  ('Termoli', 'Molise'),
  ('Bosa', 'Sardegna'),
  ('Cagliari', 'Sardegna'),
  ('Gallura', 'Sardegna'),
  ('Nuoro', 'Sardegna'),
  ('Olbia', 'Sardegna'),
  ('Oristano', 'Sardegna'),
  ('Sassari', 'Sardegna'),
  ('Assisi', 'Umbria'),
  ('Avigliano Umbro', 'Umbria'),
  ('Bastia Umbra', 'Umbria'),
  ('Citta''di Castello', 'Umbria'),
  ('Corciano', 'Umbria'),
  ('Deruta Torgiano', 'Umbria'),
  ('Foligno', 'Umbria'),
  ('Gualdo Tadino', 'Umbria'),
  ('Guardea - Alviano', 'Umbria'),
  ('Gubbio', 'Umbria'),
  ('Massa Martana', 'Umbria'),
  ('Orvieto', 'Umbria'),
  ('Perugia', 'Umbria'),
  ('Spello', 'Umbria'),
  ('Spoleto', 'Umbria'),
  ('Terni', 'Umbria'),
  ('Todi', 'Umbria'),
  ('Valfabbrica', 'Umbria'),
  ('Valnestore', 'Umbria')
on conflict (lower(nome)) do nothing;

-- Comitati regionali/provinciali non presenti negli elenchi Gaia letti (Trentino-Alto Adige, Valle d'Aosta): unità da aggiungere a mano
insert into comitato (nome, regione, provincia) values
  ('Provincia Autonoma di Trento', 'Trentino-Alto Adige', 'TN'),
  ('Provincia Autonoma di Bolzano', 'Trentino-Alto Adige', 'BZ'),
  ('Valle d''Aosta', 'Valle d''Aosta', 'AO')
on conflict (lower(nome)) do nothing;

-- Elenco ufficiale sedi CRI (Gaia, rilevazione 24 ottobre 2026): sostituisce i comitati precedenti, con province e unità territoriali.
-- I nomi già usati in utenti/partecipanti/squadre non vengono toccati; quelli che non coincidono si riconducono dall'area Comitati.
delete from unita_territoriale;
delete from comitato;
insert into comitato (nome, regione, provincia) values
  ('Avezzano', 'Abruzzo', 'AQ'),
  ('Carsoli', 'Abruzzo', 'AQ'),
  ('Cepagatti', 'Abruzzo', 'PE'),
  ('Chieti', 'Abruzzo', 'CH'),
  ('Giulianova', 'Abruzzo', 'TE'),
  ('L''Aquila', 'Abruzzo', 'AQ'),
  ('Lanciano', 'Abruzzo', 'CH'),
  ('Penne', 'Abruzzo', 'PE'),
  ('Pescara', 'Abruzzo', 'PE'),
  ('Roseto', 'Abruzzo', 'TE'),
  ('Spoltore', 'Abruzzo', 'PE'),
  ('Sulmona', 'Abruzzo', 'AQ'),
  ('Teramo', 'Abruzzo', 'TE'),
  ('Vasto', 'Abruzzo', 'CH'),
  ('Vulture', 'Basilicata', 'PZ'),
  ('Siritide', 'Basilicata', 'MT'),
  ('Lavello', 'Basilicata', 'PZ'),
  ('Matera', 'Basilicata', 'MT'),
  ('Melandro', 'Basilicata', 'PZ'),
  ('Melfi', 'Basilicata', 'PZ'),
  ('Noce', 'Basilicata', 'PZ'),
  ('Potenza', 'Basilicata', 'PZ'),
  ('Val D''Agri', 'Basilicata', 'PZ'),
  ('Valle del Trono', 'Basilicata', 'PZ'),
  ('Alto Ionio Cosentino', 'Calabria', 'CS'),
  ('Amantea', 'Calabria', 'CS'),
  ('Basso Ionio Catanzarese', 'Calabria', 'CZ'),
  ('Costa degli dei', 'Calabria', 'VV'),
  ('l''Alto Tirreno Cosentino', 'Calabria', 'CS'),
  ('Vallata del Gallico', 'Calabria', 'RC'),
  ('Acri', 'Calabria', 'CS'),
  ('Bagnara Calabra', 'Calabria', 'RC'),
  ('Castrovillari', 'Calabria', 'CS'),
  ('Catanzaro', 'Calabria', 'CZ'),
  ('Corigliano-Rossano', 'Calabria', 'CS'),
  ('Cosenza', 'Calabria', 'CS'),
  ('Cotronei', 'Calabria', 'KR'),
  ('Crotone', 'Calabria', 'KR'),
  ('Delianuova', 'Calabria', 'RC'),
  ('Gioia Tauro', 'Calabria', 'RC'),
  ('Lamezia Terme', 'Calabria', 'CZ'),
  ('Mirto Crosia', 'Calabria', 'CS'),
  ('Monasterace', 'Calabria', 'RC'),
  ('Palmi', 'Calabria', 'RC'),
  ('Paola e del Medio Tirreno Cosentino', 'Calabria', 'CS'),
  ('Reggio Calabria', 'Calabria', 'RC'),
  ('Riviera dei Gelsomini', 'Calabria', 'RC'),
  ('Rosarno', 'Calabria', 'RC'),
  ('San Giovanni in Fiore', 'Calabria', 'CS'),
  ('Taurianova', 'Calabria', 'RC'),
  ('Vibo Valentia', 'Calabria', 'VV'),
  ('Alto Casertano e Matesino', 'Campania', 'CE'),
  ('Agro', 'Campania', 'SA'),
  ('Agropoli e del Cilento', 'Campania', 'SA'),
  ('Ariano Irpino', 'Campania', 'AV'),
  ('Aurunco', 'Campania', null),
  ('Avellino', 'Campania', 'AV'),
  ('Benevento', 'Campania', 'BN'),
  ('Capaccio Paestum', 'Campania', 'SA'),
  ('Casal di Principe', 'Campania', 'CE'),
  ('Caserta', 'Campania', 'CE'),
  ('Cava De''Tirreni', 'Campania', 'SA'),
  ('Costa Amalfitana', 'Campania', 'SA'),
  ('Ercolano', 'Campania', 'NA'),
  ('Frattamaggiore', 'Campania', 'NA'),
  ('Giffoni Valle Piana', 'Campania', 'SA'),
  ('Maddaloni', 'Campania', 'CE'),
  ('Mondragone', 'Campania', 'CE'),
  ('Napoli', 'Campania', 'NA'),
  ('Napoli Nord', 'Campania', 'NA'),
  ('Napoli Sud', 'Campania', 'NA'),
  ('Pompei', 'Campania', 'NA'),
  ('Portici', 'Campania', 'NA'),
  ('Salerno', 'Campania', 'SA'),
  ('San Lorenzello O.D.V.', 'Campania', 'BN'),
  ('Santa Maria Capua Vetere - Curti', 'Campania', 'CE'),
  ('Sapri', 'Campania', 'SA'),
  ('Sarno', 'Campania', 'SA'),
  ('Serre', 'Campania', 'SA'),
  ('Telese Terme', 'Campania', 'BN'),
  ('Vairano', 'Campania', 'CE'),
  ('Tizzano Val Parma', 'Emilia-Romagna', 'PR'),
  ('Bassa Romagna', 'Emilia-Romagna', 'RA'),
  ('Bagnolo in Piano', 'Emilia-Romagna', 'RE'),
  ('Bedonia', 'Emilia-Romagna', 'PR'),
  ('Bologna', 'Emilia-Romagna', 'BO'),
  ('Canossa', 'Emilia-Romagna', 'RE'),
  ('Carpi', 'Emilia-Romagna', 'MO'),
  ('Carpineti', 'Emilia-Romagna', 'RE'),
  ('Casina', 'Emilia-Romagna', 'RE'),
  ('Castellarano', 'Emilia-Romagna', 'RE'),
  ('Cattolica - Morciano di Romagna', 'Emilia-Romagna', 'RN'),
  ('Cavriago', 'Emilia-Romagna', 'RE'),
  ('Cento-Bondeno', 'Emilia-Romagna', 'FE'),
  ('Cervia', 'Emilia-Romagna', 'RA'),
  ('Cesena', 'Emilia-Romagna', 'FC'),
  ('Cesenatico', 'Emilia-Romagna', 'FC'),
  ('Correggio', 'Emilia-Romagna', 'RE'),
  ('Fabbrico', 'Emilia-Romagna', 'RE'),
  ('Faenza', 'Emilia-Romagna', 'RA'),
  ('Ferrara', 'Emilia-Romagna', 'FE'),
  ('Fidenza', 'Emilia-Romagna', 'PR'),
  ('Finale Emilia', 'Emilia-Romagna', 'MO'),
  ('Fontanellato', 'Emilia-Romagna', 'PR'),
  ('Forlimpopoli - Bertinoro', 'Emilia-Romagna', 'FC'),
  ('Forlì', 'Emilia-Romagna', 'FC'),
  ('Guastalla', 'Emilia-Romagna', 'RE'),
  ('Imola', 'Emilia-Romagna', 'BO'),
  ('Medesano', 'Emilia-Romagna', 'PR'),
  ('Modena', 'Emilia-Romagna', 'MO'),
  ('Novellara', 'Emilia-Romagna', 'RE'),
  ('Palanzano', 'Emilia-Romagna', 'PR'),
  ('Parma', 'Emilia-Romagna', 'PR'),
  ('Piacenza', 'Emilia-Romagna', 'PC'),
  ('Ponte Taro', 'Emilia-Romagna', 'PR'),
  ('Prignano sulla Secchia', 'Emilia-Romagna', 'MO'),
  ('Quattro Castella', 'Emilia-Romagna', 'RE'),
  ('Ravenna', 'Emilia-Romagna', 'RA'),
  ('Reggio Emilia', 'Emilia-Romagna', 'RE'),
  ('Reggiolo', 'Emilia-Romagna', 'RE'),
  ('Riccione', 'Emilia-Romagna', 'RN'),
  ('Rimini', 'Emilia-Romagna', 'RN'),
  ('Rubiera', 'Emilia-Romagna', 'RE'),
  ('San Secondo Parmense', 'Emilia-Romagna', 'PR'),
  ('Sassuolo', 'Emilia-Romagna', 'MO'),
  ('Scandiano', 'Emilia-Romagna', 'RE'),
  ('Scurano', 'Emilia-Romagna', 'PR'),
  ('Soragna', 'Emilia-Romagna', 'PR'),
  ('Sorbolo', 'Emilia-Romagna', 'PR'),
  ('Toano', 'Emilia-Romagna', 'RE'),
  ('Alto Friuli', 'Friuli-Venezia Giulia', 'UD'),
  ('Casarsa della Delizia', 'Friuli-Venezia Giulia', 'PN'),
  ('Gorizia', 'Friuli-Venezia Giulia', 'GO'),
  ('Maniago', 'Friuli-Venezia Giulia', 'PN'),
  ('Monfalcone', 'Friuli-Venezia Giulia', 'GO'),
  ('Palmanova', 'Friuli-Venezia Giulia', 'UD'),
  ('Pordenone', 'Friuli-Venezia Giulia', 'PN'),
  ('San Vito al Tagliamento - Azzano Decimo', 'Friuli-Venezia Giulia', 'PN'),
  ('Trieste', 'Friuli-Venezia Giulia', null),
  ('Udine', 'Friuli-Venezia Giulia', 'UD'),
  ('Sud Pontino', 'Lazio', 'LT'),
  ('Bassa Sabina', 'Lazio', 'RI'),
  ('Acquapendente', 'Lazio', 'VT'),
  ('Amatrice', 'Lazio', 'RI'),
  ('Aprilia', 'Lazio', 'LT'),
  ('Bagnoregio', 'Lazio', 'VT'),
  ('Canino', 'Lazio', 'VT'),
  ('Capranica', 'Lazio', 'VT'),
  ('Carbognano', 'Lazio', 'VT'),
  ('Cassino', 'Lazio', 'FR'),
  ('Civita Castellana', 'Lazio', 'VT'),
  ('Civitella D''agliano', 'Lazio', 'VT'),
  ('Corchiano', 'Lazio', 'VT'),
  ('Fondi', 'Lazio', 'LT'),
  ('Frosinone', 'Lazio', 'FR'),
  ('Itri', 'Lazio', 'LT'),
  ('Latina', 'Lazio', 'LT'),
  ('Monte Romano', 'Lazio', 'VT'),
  ('Nepi', 'Lazio', 'VT'),
  ('Orte', 'Lazio', 'VT'),
  ('Paliano', 'Lazio', 'FR'),
  ('Piedimonte San Germano', 'Lazio', 'FR'),
  ('Piglio', 'Lazio', 'FR'),
  ('Rieti', 'Lazio', 'RI'),
  ('Ronciglione', 'Lazio', 'VT'),
  ('Sora', 'Lazio', 'FR'),
  ('Soriano nel Cimino', 'Lazio', 'VT'),
  ('Tarquinia', 'Lazio', 'VT'),
  ('Vignanello', 'Lazio', 'VT'),
  ('Viterbo', 'Lazio', 'VT'),
  ('Comuni dell''Appia', 'Lazio', 'RM'),
  ('Municipio 10 di Roma', 'Lazio', 'RM'),
  ('Municipio 13-14 di Roma', 'Lazio', 'RM'),
  ('Municipio 15 di Roma', 'Lazio', 'RM'),
  ('Municipio 2-3 di Roma', 'Lazio', 'RM'),
  ('Municipio 4 di Roma', 'Lazio', 'RM'),
  ('Municipio 5 di Roma', 'Lazio', null),
  ('Municipio 6 di Roma', 'Lazio', 'RM'),
  ('Municipio 7 di Roma', 'Lazio', 'RM'),
  ('Municipio 8-11-12 di Roma', 'Lazio', null),
  ('Municipio 9 di Roma', 'Lazio', 'RM'),
  ('Tusculum', 'Lazio', 'RM'),
  ('Colli Albani', 'Lazio', 'RM'),
  ('Allumiere e Tolfa', 'Lazio', 'RM'),
  ('Anzio - Nettuno', 'Lazio', 'RM'),
  ('Ardea', 'Lazio', 'RM'),
  ('Bellegra', 'Lazio', 'RM'),
  ('Ciampino', 'Lazio', 'RM'),
  ('Civitavecchia', 'Lazio', 'RM'),
  ('Fiumicino', 'Lazio', 'RM'),
  ('Formello', 'Lazio', 'RM'),
  ('Gabio', 'Lazio', 'RM'),
  ('Guidonia', 'Lazio', 'RM'),
  ('Monterotondo', 'Lazio', 'RM'),
  ('Monti Prenestini', 'Lazio', 'RM'),
  ('Morlupo', 'Lazio', 'RM'),
  ('Nomentum', 'Lazio', 'RM'),
  ('Pomezia', 'Lazio', 'RM'),
  ('Sabatino', 'Lazio', 'RM'),
  ('Sabina Romana', 'Lazio', 'RM'),
  ('Santa Severa – Santa Marinella', 'Lazio', 'RM'),
  ('Valle del Sacco', 'Lazio', 'RM'),
  ('Valle del Tevere', 'Lazio', 'RM'),
  ('Valle dell''aniene', 'Lazio', 'RM'),
  ('Valmontone', 'Lazio', 'RM'),
  ('Velletri', 'Lazio', 'RM'),
  ('Spezia', 'Liguria', 'SP'),
  ('Alassio', 'Liguria', 'SV'),
  ('Albenga', 'Liguria', 'SV'),
  ('Ameglia', 'Liguria', 'SP'),
  ('Arenzano', 'Liguria', 'GE'),
  ('Bargagli', 'Liguria', 'GE'),
  ('Bordighera', 'Liguria', null),
  ('Campo Ligure', 'Liguria', 'GE'),
  ('Campomorone', 'Liguria', 'GE'),
  ('Cengio', 'Liguria', 'SV'),
  ('Ceranesi', 'Liguria', 'GE'),
  ('Ceriale', 'Liguria', 'SV'),
  ('Chiavari', 'Liguria', 'GE'),
  ('Cicagna', 'Liguria', 'GE'),
  ('Cogoleto', 'Liguria', 'GE'),
  ('Cogorno', 'Liguria', 'GE'),
  ('Davagna', 'Liguria', 'GE'),
  ('Diano Marina', 'Liguria', 'IM'),
  ('Follo', 'Liguria', 'SP'),
  ('Gattorna', 'Liguria', 'GE'),
  ('Genova', 'Liguria', 'GE'),
  ('Genova Ponente', 'Liguria', null),
  ('Imperia', 'Liguria', 'IM'),
  ('Lavagna', 'Liguria', 'GE'),
  ('Levanto', 'Liguria', 'SP'),
  ('Loano', 'Liguria', 'SV'),
  ('Magliolo', 'Liguria', 'SV'),
  ('Masone', 'Liguria', 'GE'),
  ('Millesimo', 'Liguria', 'SV'),
  ('Pieve di Teco', 'Liguria', 'IM'),
  ('Pontedassio', 'Liguria', 'IM'),
  ('Rezzoaglio', 'Liguria', 'GE'),
  ('Ricco''del Golfo', 'Liguria', 'SP'),
  ('Riva Trigoso', 'Liguria', 'GE'),
  ('Rossiglione', 'Liguria', 'GE'),
  ('S. Olcese', 'Liguria', 'GE'),
  ('Sanremo', 'Liguria', 'IM'),
  ('Santa Margherita Ligure', 'Liguria', 'GE'),
  ('Santo Stefano D''Aveto', 'Liguria', 'GE'),
  ('Sassello', 'Liguria', 'SV'),
  ('Savona', 'Liguria', 'SV'),
  ('Serra Ricco''', 'Liguria', 'GE'),
  ('Sesta Godano', 'Liguria', 'SP'),
  ('Sori', 'Liguria', 'GE'),
  ('Stella', 'Liguria', 'SV'),
  ('Toirano', 'Liguria', 'SV'),
  ('Torriglia', 'Liguria', null),
  ('Urbe', 'Liguria', 'SV'),
  ('Uscio', 'Liguria', 'GE'),
  ('Vado Ligure - Quiliano', 'Liguria', 'SV'),
  ('Vallescrivia', 'Liguria', 'GE'),
  ('Varazze', 'Liguria', 'SV'),
  ('Varese Ligure', 'Liguria', 'SP'),
  ('Ventimiglia', 'Liguria', 'IM'),
  ('Area Nord Milanese', 'Lombardia', 'MI'),
  ('Garda Bresciano', 'Lombardia', 'BS'),
  ('Lodigiano Ovest', 'Lombardia', 'LO'),
  ('Valle Intelvi', 'Lombardia', 'CO'),
  ('Comprensorio Lecchese', 'Lombardia', 'LC'),
  ('Medio Verbano', 'Lombardia', 'VA'),
  ('l''Area Sud Milanese', 'Lombardia', 'MI'),
  ('l''Insubria', 'Lombardia', 'VA'),
  ('le Alte Groane', 'Lombardia', 'MB'),
  ('le Groane', 'Lombardia', 'MI'),
  ('Agrate Brianza', 'Lombardia', 'MB'),
  ('Asola', 'Lombardia', 'MN'),
  ('Basso Lario', 'Lombardia', 'CO'),
  ('Bergamo', 'Lombardia', 'BG'),
  ('Bergamo Hinterland', 'Lombardia', 'BG'),
  ('Bergamo Ovest e Valle Imagna', 'Lombardia', 'BG'),
  ('Brescia', 'Lombardia', 'BS'),
  ('Bresso', 'Lombardia', 'MI'),
  ('Brugherio', 'Lombardia', 'MB'),
  ('Buccinasco', 'Lombardia', 'MI'),
  ('Busto Arsizio', 'Lombardia', 'VA'),
  ('Calvisano', 'Lombardia', 'BS'),
  ('Cantù', 'Lombardia', 'CO'),
  ('Caravaggio', 'Lombardia', 'BG'),
  ('Casalmaggiore', 'Lombardia', 'CR'),
  ('Casatenovo', 'Lombardia', 'LC'),
  ('Casorate Primo', 'Lombardia', 'PV'),
  ('Casteggio', 'Lombardia', 'PV'),
  ('Castiglione delle Stiviere', 'Lombardia', 'MN'),
  ('Cellatica e Gussago', 'Lombardia', 'BS'),
  ('Cermenate', 'Lombardia', 'CO'),
  ('Cinisello Balsamo', 'Lombardia', 'MI'),
  ('Codogno', 'Lombardia', 'LO'),
  ('Colico', 'Lombardia', 'LC'),
  ('Como', 'Lombardia', 'CO'),
  ('Crema', 'Lombardia', 'CR'),
  ('Cremona', 'Lombardia', 'CR'),
  ('Desio', 'Lombardia', 'MB'),
  ('Gallarate', 'Lombardia', 'VA'),
  ('Gambolò', 'Lombardia', 'PV'),
  ('Gardone Val Trompia', 'Lombardia', 'BS'),
  ('Ghedi', 'Lombardia', 'BS'),
  ('Grandate', 'Lombardia', 'CO'),
  ('Lainate', 'Lombardia', 'MI'),
  ('Lecco', 'Lombardia', 'LC'),
  ('Legnano', 'Lombardia', 'MI'),
  ('Lentate sul Seveso', 'Lombardia', 'MB'),
  ('Lodi', 'Lombardia', 'LO'),
  ('Lomazzo', 'Lombardia', 'CO'),
  ('Luino e Valli', 'Lombardia', 'VA'),
  ('Lurate Caccivio', 'Lombardia', 'CO'),
  ('Mantova', 'Lombardia', 'MN'),
  ('Mede e Valle Lomellina', 'Lombardia', 'PV'),
  ('Menaggio', 'Lombardia', 'CO'),
  ('Merate', 'Lombardia', 'LC'),
  ('Milano', 'Lombardia', 'MI'),
  ('Milano Est', 'Lombardia', 'MI'),
  ('Montorfano', 'Lombardia', 'CO'),
  ('Monza', 'Lombardia', 'MB'),
  ('Morbegno', 'Lombardia', 'SO'),
  ('Mortara', 'Lombardia', 'PV'),
  ('Muggiò', 'Lombardia', 'MB'),
  ('Nova Milanese', 'Lombardia', 'MB'),
  ('Ostiglia', 'Lombardia', 'MN'),
  ('Paderno Dugnano', 'Lombardia', 'MI'),
  ('Palazzolo sull''Oglio', 'Lombardia', 'BS'),
  ('Pavia', 'Lombardia', 'PV'),
  ('Pieve Emanuele', 'Lombardia', 'MI'),
  ('Pizzighettone', 'Lombardia', 'CR'),
  ('Poggio-Sermide', 'Lombardia', 'MN'),
  ('San Donato Milanese', 'Lombardia', 'MI'),
  ('San Fermo della Battaglia', 'Lombardia', 'CO'),
  ('Saronno', 'Lombardia', 'VA'),
  ('Sesto San Giovanni', 'Lombardia', 'MI'),
  ('Settimo Milanese', 'Lombardia', 'MI'),
  ('Solferino', 'Lombardia', 'MN'),
  ('Sondrio', 'Lombardia', 'SO'),
  ('Stradella', 'Lombardia', 'PV'),
  ('Suzzara', 'Lombardia', 'MN'),
  ('Treviglio e Geradadda', 'Lombardia', 'BG'),
  ('Triangolo Lariano', 'Lombardia', 'CO'),
  ('Uggiate Trevano', 'Lombardia', 'CO'),
  ('Valceresio', 'Lombardia', 'VA'),
  ('Valle Camonica', 'Lombardia', 'BS'),
  ('Valmadrera', 'Lombardia', 'LC'),
  ('Varedo', 'Lombardia', 'MB'),
  ('Varese', 'Lombardia', 'VA'),
  ('Vigevano', 'Lombardia', 'PV'),
  ('Villasanta', 'Lombardia', 'MB'),
  ('Voghera', 'Lombardia', 'PV'),
  ('Ancona', 'Marche', null),
  ('Ascoli Piceno', 'Marche', 'AP'),
  ('Cagli', 'Marche', 'PU'),
  ('Camerino', 'Marche', 'MC'),
  ('Castelplanio', 'Marche', 'AN'),
  ('Castignano', 'Marche', 'AP'),
  ('Cingoli', 'Marche', 'MC'),
  ('Fabriano', 'Marche', 'AN'),
  ('Fano', 'Marche', 'PU'),
  ('Fermignano', 'Marche', 'PU'),
  ('Fermo', 'Marche', 'FM'),
  ('Fossombrone', 'Marche', 'PU'),
  ('Jesi', 'Marche', 'AN'),
  ('Loreto', 'Marche', 'AN'),
  ('Macerata', 'Marche', 'MC'),
  ('Marotta - Mondolfo', 'Marche', 'PU'),
  ('Matelica', 'Marche', 'MC'),
  ('Montelabbate-Vallefoglia', 'Marche', 'PU'),
  ('Osimo', 'Marche', 'AN'),
  ('Pergola', 'Marche', 'PU'),
  ('Pesaro', 'Marche', 'PU'),
  ('Porto Potenza Picena', 'Marche', 'MC'),
  ('San Benedetto del Tronto', 'Marche', 'AP'),
  ('San Severino Marche', 'Marche', 'MC'),
  ('Sant''Angelo in Vado', 'Marche', 'PU'),
  ('Sarnano', 'Marche', 'MC'),
  ('Sassoferrato', 'Marche', 'AN'),
  ('Senigallia', 'Marche', 'AN'),
  ('Sibillini', 'Marche', 'AP'),
  ('Tolentino', 'Marche', 'MC'),
  ('Urbino', 'Marche', 'PU'),
  ('Visso', 'Marche', 'MC'),
  ('Campobasso', 'Molise', 'CB'),
  ('Isernia', 'Molise', 'IS'),
  ('Termoli', 'Molise', 'CB'),
  ('Provincia Granda', 'Piemonte', 'CN'),
  ('Acqui Terme', 'Piemonte', 'AL'),
  ('Agliè', 'Piemonte', 'TO'),
  ('Airasca', 'Piemonte', 'TO'),
  ('Alba', 'Piemonte', 'CN'),
  ('Alessandria', 'Piemonte', 'AL'),
  ('Arona e Lesa', 'Piemonte', 'NO'),
  ('Asti', 'Piemonte', 'AT'),
  ('Bardonecchia', 'Piemonte', 'TO'),
  ('Baveno', 'Piemonte', 'VB'),
  ('Beinasco', 'Piemonte', 'TO'),
  ('Biella', 'Piemonte', 'BI'),
  ('Borgo San Dalmazzo', 'Piemonte', 'CN'),
  ('Borgomanero', 'Piemonte', 'NO'),
  ('Borgosesia', 'Piemonte', 'VC'),
  ('Bra', 'Piemonte', 'CN'),
  ('Busca', 'Piemonte', 'CN'),
  ('Canelli', 'Piemonte', 'AT'),
  ('Cannobio', 'Piemonte', 'VB'),
  ('Caraglio', 'Piemonte', 'CN'),
  ('Carignano', 'Piemonte', 'TO'),
  ('Carmagnola', 'Piemonte', 'TO'),
  ('Casale Monferrato', 'Piemonte', 'AL'),
  ('Cassine', 'Piemonte', 'AL'),
  ('Castellamonte', 'Piemonte', 'TO'),
  ('Castelnuovo Don Bosco e Piovà Massaia', 'Piemonte', 'AT'),
  ('Cavaglià', 'Piemonte', 'BI'),
  ('Centallo', 'Piemonte', 'CN'),
  ('Chieri', 'Piemonte', 'TO'),
  ('Chivasso', 'Piemonte', 'TO'),
  ('Cocconato', 'Piemonte', 'AT'),
  ('Cossato', 'Piemonte', 'BI'),
  ('Crescentino', 'Piemonte', 'VC'),
  ('Cuneo', 'Piemonte', 'CN'),
  ('Cuorgnè', 'Piemonte', 'TO'),
  ('Domodossola', 'Piemonte', 'VB'),
  ('Dronero', 'Piemonte', 'CN'),
  ('Druento', 'Piemonte', 'TO'),
  ('Fiano Torinese', 'Piemonte', 'TO'),
  ('Galliate', 'Piemonte', 'NO'),
  ('Gassino Torinese', 'Piemonte', 'TO'),
  ('Gattinara', 'Piemonte', 'VC'),
  ('Gavi', 'Piemonte', 'AL'),
  ('Giaveno', 'Piemonte', 'TO'),
  ('Isola D''Asti', 'Piemonte', 'AT'),
  ('Ivrea', 'Piemonte', 'TO'),
  ('Lauriano', 'Piemonte', 'TO'),
  ('Leini', 'Piemonte', 'TO'),
  ('Limone Piemonte', 'Piemonte', 'CN'),
  ('Mappano', 'Piemonte', 'TO'),
  ('Melle', 'Piemonte', 'CN'),
  ('Moncalieri', 'Piemonte', 'TO'),
  ('Mondovì', 'Piemonte', 'CN'),
  ('Monesiglio', 'Piemonte', 'CN'),
  ('Montanaro', 'Piemonte', 'TO'),
  ('Montegrosso D''asti', 'Piemonte', 'AT'),
  ('Moretta', 'Piemonte', 'CN'),
  ('Nichelino', 'Piemonte', 'TO'),
  ('Novara', 'Piemonte', 'NO'),
  ('Novi Ligure', 'Piemonte', 'AL'),
  ('Oleggio', 'Piemonte', 'NO'),
  ('Peveragno', 'Piemonte', 'CN'),
  ('Piossasco', 'Piemonte', 'TO'),
  ('Poirino', 'Piemonte', 'TO'),
  ('Pont Canavese', 'Piemonte', 'TO'),
  ('Racconigi', 'Piemonte', 'CN'),
  ('Rivarolo Canavese', 'Piemonte', 'TO'),
  ('Rivoli', 'Piemonte', 'TO'),
  ('Sampeyre', 'Piemonte', 'CN'),
  ('San Damiano D''Asti', 'Piemonte', 'AT'),
  ('San Francesco al Campo', 'Piemonte', 'TO'),
  ('San Giorgio Canavese', 'Piemonte', 'TO'),
  ('Santena', 'Piemonte', 'TO'),
  ('Savigliano', 'Piemonte', 'CN'),
  ('Serravalle Scrivia', 'Piemonte', 'AL'),
  ('Settimo Torinese', 'Piemonte', 'TO'),
  ('Settimo Vittone', 'Piemonte', 'TO'),
  ('Sommariva del Bosco', 'Piemonte', 'CN'),
  ('Strambino', 'Piemonte', 'TO'),
  ('Stresa', 'Piemonte', 'VB'),
  ('Susa', 'Piemonte', 'TO'),
  ('Torino', 'Piemonte', null),
  ('Torre Pellice', 'Piemonte', 'TO'),
  ('Tortona', 'Piemonte', 'AL'),
  ('Trecate', 'Piemonte', 'NO'),
  ('Trofarello', 'Piemonte', 'TO'),
  ('Valle Stura', 'Piemonte', 'CN'),
  ('Valli di Lanzo', 'Piemonte', 'TO'),
  ('Verbania', 'Piemonte', 'VB'),
  ('Vercelli', 'Piemonte', 'VC'),
  ('Vignole Borbera', 'Piemonte', 'AL'),
  ('Vigone', 'Piemonte', 'TO'),
  ('Villanova D''Asti', 'Piemonte', 'AT'),
  ('Villar Dora', 'Piemonte', 'TO'),
  ('Bassa Murgia', 'Puglia', 'BA'),
  ('Acquaviva delle Fonti', 'Puglia', 'BA'),
  ('Andria', 'Puglia', 'BT'),
  ('Bari', 'Puglia', null),
  ('Barletta', 'Puglia', 'BT'),
  ('Bitonto', 'Puglia', 'BA'),
  ('Brindisi', 'Puglia', 'BR'),
  ('Carovigno', 'Puglia', 'BR'),
  ('Casarano', 'Puglia', 'LE'),
  ('Cerignola', 'Puglia', 'FG'),
  ('Cisternino', 'Puglia', 'BR'),
  ('Fasano', 'Puglia', 'BR'),
  ('Foggia', 'Puglia', 'FG'),
  ('Francavilla Fontana-Oria', 'Puglia', 'BR'),
  ('Gioia del Colle', 'Puglia', 'BA'),
  ('Grottaglie', 'Puglia', 'TA'),
  ('Lecce', 'Puglia', 'LE'),
  ('Leverano', 'Puglia', 'LE'),
  ('Manfredonia', 'Puglia', 'FG'),
  ('Martina Franca', 'Puglia', 'TA'),
  ('Molfetta', 'Puglia', 'BA'),
  ('Monopoli', 'Puglia', 'BA'),
  ('Ostuni', 'Puglia', 'BR'),
  ('San Nicandro-Garganico', 'Puglia', 'FG'),
  ('San Severo-Torremaggiore', 'Puglia', 'FG'),
  ('Santeramo in Colle', 'Puglia', 'BA'),
  ('Taranto', 'Puglia', 'TA'),
  ('Valenzano', 'Puglia', 'BA'),
  ('Bosa', 'Sardegna', 'OR'),
  ('Cagliari', 'Sardegna', 'CI'),
  ('Gallura', 'Sardegna', 'SS'),
  ('Nuoro', 'Sardegna', 'NU'),
  ('Olbia', 'Sardegna', 'SS'),
  ('Oristano', 'Sardegna', 'OR'),
  ('Sassari', 'Sardegna', 'SS'),
  ('Floridia', 'Sicilia', 'SR'),
  ('Jonico-etneo', 'Sicilia', 'CT'),
  ('Monti Sicani', 'Sicilia', 'PA'),
  ('Tirreno-Nebrodi', 'Sicilia', 'ME'),
  ('Acireale', 'Sicilia', 'CT'),
  ('Agrigento', 'Sicilia', 'AG'),
  ('Alcamo', 'Sicilia', 'TP'),
  ('Avola', 'Sicilia', 'SR'),
  ('Barcellona Pozzo di Gotto', 'Sicilia', 'ME'),
  ('Caltagirone', 'Sicilia', 'CT'),
  ('Caltanissetta', 'Sicilia', 'CL'),
  ('Campofelice di Roccella', 'Sicilia', 'PA'),
  ('Castelvetrano', 'Sicilia', 'TP'),
  ('Catania', 'Sicilia', 'CT'),
  ('Enna', 'Sicilia', 'EN'),
  ('Fiumefreddo di Sicilia', 'Sicilia', 'CT'),
  ('Francofonte', 'Sicilia', 'SR'),
  ('Gela', 'Sicilia', 'CL'),
  ('Lampedusa e Linosa', 'Sicilia', 'AG'),
  ('Marsala', 'Sicilia', 'TP'),
  ('Mascalucia', 'Sicilia', 'CT'),
  ('Mazara del Vallo', 'Sicilia', 'TP'),
  ('Messina', 'Sicilia', 'ME'),
  ('Milazzo - Isole Eolie', 'Sicilia', 'ME'),
  ('Mussomeli', 'Sicilia', 'CL'),
  ('Nicosia', 'Sicilia', 'EN'),
  ('Noto', 'Sicilia', 'SR'),
  ('Pachino / Portopalo', 'Sicilia', 'SR'),
  ('Palermo', 'Sicilia', 'PA'),
  ('Pantelleria', 'Sicilia', 'TP'),
  ('Ragusa', 'Sicilia', 'RG'),
  ('Roccalumera e Taormina', 'Sicilia', 'ME'),
  ('San Salvatore di Fitalia', 'Sicilia', 'ME'),
  ('Scordia', 'Sicilia', 'CT'),
  ('Siracusa', 'Sicilia', 'SR'),
  ('Trapani', 'Sicilia', 'TP'),
  ('Troina', 'Sicilia', 'EN'),
  ('Valle dell''Halaesa', 'Sicilia', 'ME'),
  ('Viagrande', 'Sicilia', 'CT'),
  ('Alto Casentino', 'Toscana', 'AR'),
  ('Costa d''Argento', 'Toscana', 'GR'),
  ('Piana Pistoiese', 'Toscana', 'PT'),
  ('Albiano Magra', 'Toscana', 'MS'),
  ('Arezzo', 'Toscana', 'AR'),
  ('Bagni di Lucca', 'Toscana', 'LU'),
  ('Bagno a Ripoli', 'Toscana', 'FI'),
  ('Bibbiena', 'Toscana', 'AR'),
  ('Buggiano/Montecatini Terme', 'Toscana', 'PT'),
  ('Capalbio', 'Toscana', 'GR'),
  ('Casciana Terme', 'Toscana', 'PI'),
  ('Castelfranco di sotto', 'Toscana', 'PI'),
  ('Castell''Azzara', 'Toscana', 'GR'),
  ('Castiglion Fiorentino', 'Toscana', 'AR'),
  ('Castiglione della Pescaia', 'Toscana', 'GR'),
  ('Certaldo', 'Toscana', 'FI'),
  ('Chiusi della Verna', 'Toscana', 'AR'),
  ('Donoratico', 'Toscana', 'LI'),
  ('Empoli', 'Toscana', 'FI'),
  ('Fauglia', 'Toscana', 'PI'),
  ('Firenze', 'Toscana', 'FI'),
  ('Foiano della Chiana', 'Toscana', 'AR'),
  ('Follonica', 'Toscana', 'GR'),
  ('Fucecchio', 'Toscana', 'FI'),
  ('Gavorrano', 'Toscana', 'GR'),
  ('Greve in Chianti', 'Toscana', 'FI'),
  ('Grosseto', 'Toscana', 'GR'),
  ('Guardistallo - Casale Marittimo', 'Toscana', 'PI'),
  ('Incisa Valdarno', 'Toscana', 'FI'),
  ('Isola D''Elba', 'Toscana', 'LI'),
  ('Livorno', 'Toscana', 'LI'),
  ('Lucca', 'Toscana', 'LU'),
  ('Massa Carrara', 'Toscana', 'MS'),
  ('Monsummano Terme', 'Toscana', 'PT'),
  ('Monte San Savino', 'Toscana', 'AR'),
  ('Montecatini Val di Cecina', 'Toscana', 'PI'),
  ('Montepulciano', 'Toscana', 'SI'),
  ('Monterotondo Marittimo', 'Toscana', 'GR'),
  ('Pescia', 'Toscana', 'PT'),
  ('Piombino', 'Toscana', 'LI'),
  ('Pisa', 'Toscana', 'PI'),
  ('Pistoia', 'Toscana', 'PT'),
  ('Pistoia-Cireglio', 'Toscana', 'PT'),
  ('Pitigliano', 'Toscana', 'GR'),
  ('Ponte a Egola', 'Toscana', 'PI'),
  ('Pontedera', 'Toscana', 'PI'),
  ('Prato', 'Toscana', 'PO'),
  ('Ravi', 'Toscana', 'GR'),
  ('Ribolla', 'Toscana', 'GR'),
  ('Rignano sull''Arno', 'Toscana', 'FI'),
  ('Rosignano Solvay', 'Toscana', 'LI'),
  ('San Frediano a Settimo', 'Toscana', 'PI'),
  ('San Giuliano Terme Pontasserchio', 'Toscana', 'PI'),
  ('San Godenzo', 'Toscana', 'FI'),
  ('San Marcello Pistoiese', 'Toscana', 'PT'),
  ('San Vincenzo', 'Toscana', 'LI'),
  ('Sansepolcro', 'Toscana', 'AR'),
  ('Santa Luce', 'Toscana', 'PI'),
  ('Scandicci', 'Toscana', 'FI'),
  ('Scarlino', 'Toscana', 'GR'),
  ('Siena', 'Toscana', 'SI'),
  ('Strada in Chianti', 'Toscana', 'FI'),
  ('Suvereto', 'Toscana', 'LI'),
  ('Uliveto Terme', 'Toscana', 'PI'),
  ('Venturina', 'Toscana', 'LI'),
  ('Vernio', 'Toscana', 'PO'),
  ('Viareggio e Versilia', 'Toscana', 'LU'),
  ('Volterra', 'Toscana', 'PI'),
  ('Altipiani', 'Trentino-Alto Adige', 'TN'),
  ('Val di Fassa e Fiemme', 'Trentino-Alto Adige', 'TN'),
  ('Trento', 'Trentino-Alto Adige', 'TN'),
  ('Oltradige - Bassa Atesina', 'Trentino-Alto Adige', 'BZ'),
  ('Val Pusteria e Badia/ Komitee Pustertal und Gadertal', 'Trentino-Alto Adige', 'BZ'),
  ('Val Venosta - Vinschgau', 'Trentino-Alto Adige', 'BZ'),
  ('Bolzano', 'Trentino-Alto Adige', 'BZ'),
  ('Val Passiria e Val D''Adige', 'Trentino-Alto Adige', null),
  ('Assisi', 'Umbria', 'PG'),
  ('Avigliano Umbro', 'Umbria', 'TR'),
  ('Bastia Umbra', 'Umbria', 'PG'),
  ('Citta''di Castello', 'Umbria', 'PG'),
  ('Corciano', 'Umbria', 'PG'),
  ('Deruta Torgiano', 'Umbria', 'PG'),
  ('Foligno', 'Umbria', 'PG'),
  ('Gualdo Tadino', 'Umbria', 'PG'),
  ('Guardea - Alviano', 'Umbria', 'TR'),
  ('Gubbio', 'Umbria', 'PG'),
  ('Massa Martana', 'Umbria', 'PG'),
  ('Orvieto', 'Umbria', 'TR'),
  ('Perugia', 'Umbria', 'PG'),
  ('Spello', 'Umbria', 'PG'),
  ('Spoleto', 'Umbria', 'PG'),
  ('Terni', 'Umbria', 'TR'),
  ('Todi', 'Umbria', 'PG'),
  ('Valfabbrica', 'Umbria', 'PG'),
  ('Valnestore', 'Umbria', 'PG'),
  ('Aosta', 'Valle d''Aosta', null),
  ('Courmayeur', 'Valle d''Aosta', 'AO'),
  ('Saint-Vincent', 'Valle d''Aosta', 'AO'),
  ('Basso Garda Veronese', 'Veneto', 'VR'),
  ('Basso Veronese', 'Veneto', 'VR'),
  ('Est Veronese', 'Veneto', 'VR'),
  ('Bardolino Baldo Garda', 'Veneto', 'VR'),
  ('Bassano del Grappa', 'Veneto', 'VI'),
  ('Belluno', 'Veneto', 'BL'),
  ('Conegliano', 'Veneto', 'TV'),
  ('Due Carrare', 'Veneto', 'PD'),
  ('Feltre', 'Veneto', 'BL'),
  ('Maserà di Padova', 'Veneto', 'PD'),
  ('Mogliano Veneto', 'Veneto', 'TV'),
  ('Padova', 'Veneto', 'PD'),
  ('Padova Sud', 'Veneto', 'PD'),
  ('Portogruaro', 'Veneto', 'VE'),
  ('Rovigo', 'Veneto', 'RO'),
  ('San Donà di Piave', 'Veneto', 'VE'),
  ('Schio', 'Veneto', 'VI'),
  ('Selvazzano Dentro', 'Veneto', 'PD'),
  ('Terme Euganee', 'Veneto', 'PD'),
  ('Thiene', 'Veneto', 'VI'),
  ('Treviso', 'Veneto', 'TV'),
  ('Valdagno', 'Veneto', 'VI'),
  ('Valpolicella', 'Veneto', 'VR'),
  ('Venezia', 'Veneto', 'VE'),
  ('Verona', 'Veneto', 'VR'),
  ('Vicenza', 'Veneto', 'VI'),
  ('Vigodarzere', 'Veneto', 'PD')
on conflict (lower(nome)) do nothing;
update comitato set alias = (select array(select distinct unnest(alias || array['Prignano SS','Prignano S/S','Prignano S.S.']))) where lower(nome) = 'prignano sulla secchia';
update comitato set alias = (select array(select distinct unnest(alias || array['San Lorenzello'])) ) where lower(nome) like '%lorenzello%';
insert into unita_territoriale (comitato_id, nome)
  select c.id, v.u from comitato c join (values
  ('Avezzano', 'Capistrello'),
  ('Avezzano', 'Lecce nei Marsi'),
  ('Avezzano', 'Ovindoli'),
  ('Avezzano', 'Pescasseroli'),
  ('Avezzano', 'Pescina'),
  ('Avezzano', 'Tagliacozzo'),
  ('Avezzano', 'Villavallelonga - Collelongo'),
  ('Cepagatti', 'Catignano'),
  ('Cepagatti', 'Popoli'),
  ('Cepagatti', 'Torre De Passeri'),
  ('Chieti', 'Francavilla al Mare'),
  ('Chieti', 'Giuliano Teatino'),
  ('Chieti', 'Guardiagrele'),
  ('Chieti', 'Orsogna'),
  ('Chieti', 'Ortona'),
  ('Chieti', 'San Giovanni Teatino'),
  ('Giulianova', 'Alba Adriatica'),
  ('Giulianova', 'Corropoli'),
  ('L''Aquila', 'Castel del Monte'),
  ('L''Aquila', 'Rocca di Mezzo'),
  ('L''Aquila', 'San Demetrio'),
  ('Lanciano', 'Palena'),
  ('Lanciano', 'Pietraferrazzana'),
  ('Lanciano', 'Torino di Sangro'),
  ('Penne', 'Cappelle sul Tavo'),
  ('Penne', 'Loreto Aprutino'),
  ('Penne', 'Montesilvano'),
  ('Penne', 'Pianella'),
  ('Roseto', 'Atri'),
  ('Roseto', 'Silvi'),
  ('Roseto', 'Valle del Fino'),
  ('Sulmona', 'Castel di Sangro'),
  ('Sulmona', 'Scanno'),
  ('Teramo', 'Campli'),
  ('Teramo', 'Val Vomano'),
  ('Vasto', 'Casalbordino'),
  ('Vasto', 'Castiglione Messer Marino'),
  ('Vasto', 'Cupello'),
  ('Vasto', 'San Salvo'),
  ('Vulture', 'Atella'),
  ('Vulture', 'Barile'),
  ('Vulture', 'Rionero in Vulture'),
  ('Vulture', 'Ripacandida'),
  ('Siritide', 'Bernalda'),
  ('Siritide', 'Montalbano Jonico'),
  ('Siritide', 'Valsinni'),
  ('Lavello', 'Montemilone'),
  ('Matera', 'Irsina'),
  ('Matera', 'Montescaglioso'),
  ('Melandro', 'Balvano'),
  ('Melandro', 'Picerno'),
  ('Noce', 'Chiaromonte-Senise'),
  ('Noce', 'Francavilla sul Sinni'),
  ('Noce', 'Lagonegro'),
  ('Noce', 'Lauria'),
  ('Noce', 'Maratea'),
  ('Noce', 'Nemoli'),
  ('Noce', 'Rivello'),
  ('Noce', 'Trecchina'),
  ('Noce', 'Viggianello'),
  ('Potenza', 'Baragiano'),
  ('Potenza', 'Bella'),
  ('Potenza', 'Brienza'),
  ('Potenza', 'Muro Lucano'),
  ('Potenza', 'Rapone'),
  ('Potenza', 'San Fele'),
  ('Potenza', 'Satriano di Lucania'),
  ('Val D''Agri', 'Castelsaraceno'),
  ('Val D''Agri', 'Marsico Nuovo'),
  ('Val D''Agri', 'San Chirico Raparo'),
  ('Val D''Agri', 'Tramutola'),
  ('Val D''Agri', 'Val d''Agri'),
  ('Valle del Trono', 'Acerenza'),
  ('Valle del Trono', 'Avigliano'),
  ('Valle del Trono', 'Cancellara'),
  ('Valle del Trono', 'Filiano'),
  ('Valle del Trono', 'Forenza'),
  ('Valle del Trono', 'Genzano-Banzi'),
  ('Valle del Trono', 'Oppido Lucano'),
  ('Valle del Trono', 'Pietragalla'),
  ('Valle del Trono', 'Tolve'),
  ('Alto Ionio Cosentino', 'San Demetrio Corone'),
  ('Basso Ionio Catanzarese', 'Chiaravalle Centrale'),
  ('Catanzaro', 'Botricello'),
  ('Catanzaro', 'Montepaone'),
  ('Catanzaro', 'San Pietro Apostolo'),
  ('Catanzaro', 'Sellia Marina'),
  ('Catanzaro', 'Sersale'),
  ('Catanzaro', 'Squillace'),
  ('Catanzaro', 'Zagarise'),
  ('Cosenza', 'Colosimi'),
  ('Cotronei', 'Caccuri'),
  ('Crotone', 'Casabona'),
  ('Crotone', 'Cirò Marina'),
  ('Crotone', 'Melissa'),
  ('Crotone', 'Mesoraca'),
  ('Crotone', 'Pagliarelle'),
  ('Crotone', 'Scandale'),
  ('Crotone', 'Verzino'),
  ('Lamezia Terme', 'Curinga'),
  ('Lamezia Terme', 'Decollatura'),
  ('Lamezia Terme', 'Falerna'),
  ('Lamezia Terme', 'Gizzeria'),
  ('Lamezia Terme', 'Nocera Terinese'),
  ('Lamezia Terme', 'Pianopoli'),
  ('Lamezia Terme', 'San Mango D''Aquino'),
  ('Monasterace', 'Caulonia'),
  ('Paola e del Medio Tirreno Cosentino', 'Guardia Piemontese'),
  ('Paola e del Medio Tirreno Cosentino', 'Paola'),
  ('Vibo Valentia', 'Acquaro - Arena'),
  ('Vibo Valentia', 'Briatico - Drapia - Pizzo - Tropea'),
  ('Vibo Valentia', 'Filadelfia - Francavilla Angitola'),
  ('Vibo Valentia', 'Joppolo - Nicotera'),
  ('Vibo Valentia', 'Mileto - San Costantino Calabro'),
  ('Vibo Valentia', 'Rombiolo - SantÂ''onofrio'),
  ('Vibo Valentia', 'San Nicola da Crissa Â–serra San Bruno'),
  ('Vibo Valentia', 'Vibo Valentia'),
  ('Vibo Valentia', 'Zungri'),
  ('Alto Casertano e Matesino', 'Pietravairano'),
  ('Alto Casertano e Matesino', 'Teano'),
  ('Agro', 'Angri'),
  ('Agro', 'Nocera Superiore'),
  ('Agro', 'Pagani'),
  ('Agro', 'Roccapiemonte'),
  ('Agropoli e del Cilento', 'Agropoli'),
  ('Agropoli e del Cilento', 'Castel San Lorenzo'),
  ('Agropoli e del Cilento', 'Castellabate'),
  ('Agropoli e del Cilento', 'Omignano - Salento'),
  ('Agropoli e del Cilento', 'Pollica'),
  ('Agropoli e del Cilento', 'Rutino'),
  ('Agropoli e del Cilento', 'Torchiara'),
  ('Agropoli e del Cilento', 'Vallo della Lucania'),
  ('Ariano Irpino', 'Villanova del Battista'),
  ('Avellino', 'Cervinara'),
  ('Avellino', 'Guardia dei Lombardi'),
  ('Avellino', 'Lauro'),
  ('Avellino', 'Montefalcione'),
  ('Avellino', 'Parolise'),
  ('Avellino', 'Sant''angelo dei Lombardi'),
  ('Avellino', 'Taurasi'),
  ('Benevento', 'Calvi'),
  ('Benevento', 'Morcone'),
  ('Capaccio Paestum', 'Roccadaspide'),
  ('Caserta', 'Aversa'),
  ('Caserta', 'Capodrise'),
  ('Caserta', 'Capua'),
  ('Caserta', 'Casapulla'),
  ('Caserta', 'Grazzanise'),
  ('Caserta', 'Marcianise'),
  ('Caserta', 'Pignataro Maggiore'),
  ('Caserta', 'Sant''Arpino'),
  ('Caserta', 'Vitulazio'),
  ('Costa Amalfitana', 'Maiori'),
  ('Costa Amalfitana', 'Positano'),
  ('Costa Amalfitana', 'Praiano'),
  ('Costa Amalfitana', 'Vietri sul Mare'),
  ('Ercolano', 'Torre Annunziata'),
  ('Ercolano', 'Torre del Greco'),
  ('Frattamaggiore', 'Cardito'),
  ('Frattamaggiore', 'Frattaminore'),
  ('Napoli', 'Acerra'),
  ('Napoli', 'Casalnuovo'),
  ('Napoli', 'Cercola'),
  ('Napoli', 'Giugliano'),
  ('Napoli', 'Ischia'),
  ('Napoli', 'Marigliano'),
  ('Napoli', 'Mugnano'),
  ('Napoli', 'Pollena'),
  ('Napoli', 'Pomigliano'),
  ('Napoli', 'Pozzuoli'),
  ('Napoli', 'San Giorgio a Cremano'),
  ('Napoli', 'San Sebastiano'),
  ('Napoli', 'Sant''anastasia'),
  ('Napoli', 'Somma Vesuviana'),
  ('Napoli Nord', 'Afragola'),
  ('Napoli Nord', 'Arzano'),
  ('Napoli Nord', 'Caivano'),
  ('Napoli Nord', 'Casandrino'),
  ('Napoli Nord', 'Casoria'),
  ('Napoli Nord', 'Volla'),
  ('Napoli Sud', 'Castellammare di Stabia'),
  ('Napoli Sud', 'Sorrento'),
  ('Napoli Sud', 'Vico Equense'),
  ('Salerno', 'Acerno'),
  ('Salerno', 'Battipaglia'),
  ('Salerno', 'Bracigliano'),
  ('Salerno', 'Castel San Giorgio'),
  ('Salerno', 'Giffoni Sei Casali'),
  ('Salerno', 'Mercato San Severino'),
  ('Salerno', 'Montecorvino Pugliano'),
  ('Salerno', 'Polla'),
  ('Salerno', 'Pontecagnano'),
  ('Salerno', 'Sala Consilina'),
  ('Salerno', 'San Cipriano Picentino'),
  ('Salerno', 'Sant Arsenio'),
  ('Salerno', 'Teggiano'),
  ('San Lorenzello O.D.V.', 'Faicchio'),
  ('Sarno', 'Sarno territoriale'),
  ('Serre', 'Altavilla Silentina'),
  ('Serre', 'Buccino'),
  ('Serre', 'Colliano'),
  ('Serre', 'Controne'),
  ('Serre', 'Contursi Terme'),
  ('Serre', 'Eboli'),
  ('Serre', 'Laviano'),
  ('Serre', 'Palomonte'),
  ('Serre', 'Postiglione'),
  ('Bologna', 'Bologna CM'),
  ('Bologna', 'Bologna II.VV.'),
  ('Bologna', 'Bologna Sede Operativa'),
  ('Bologna', 'Calderara di Reno'),
  ('Bologna', 'Camugnano'),
  ('Bologna', 'Casalecchio di Reno'),
  ('Bologna', 'Castel D''Aiano'),
  ('Bologna', 'Castel di Casio'),
  ('Bologna', 'Castel San Pietro Terme'),
  ('Bologna', 'Castiglione dei Pepoli'),
  ('Bologna', 'Gaggio Montano'),
  ('Bologna', 'Lizzano in Belvedere'),
  ('Bologna', 'Loiano'),
  ('Bologna', 'Medicina'),
  ('Bologna', 'Molinella'),
  ('Bologna', 'Vergato'),
  ('Carpi', 'Campogalliano'),
  ('Carpi', 'Novi di Modena'),
  ('Carpineti', 'Baiso'),
  ('Carpineti', 'Cerreto Laghi'),
  ('Cattolica - Morciano di Romagna', 'Morciano di Romagna UT'),
  ('Cesena', 'Sogliano al Rubicone'),
  ('Cesenatico', 'Gatteo'),
  ('Ferrara', 'Argenta'),
  ('Ferrara', 'Codigoro'),
  ('Ferrara', 'Comacchio'),
  ('Ferrara', 'Copparo'),
  ('Forlì', 'Castrocaro Terme e Terra del Sole'),
  ('Forlì', 'Meldola'),
  ('Forlì', 'Predappio'),
  ('Guastalla', 'Luzzara'),
  ('Imola', 'Castel del Rio'),
  ('Modena', 'Ravarino'),
  ('Modena', 'Terre dei Castelli'),
  ('Parma', 'Berceto'),
  ('Parma', 'Monchio delle Corti'),
  ('Piacenza', 'Agazzano'),
  ('Piacenza', 'Bobbio'),
  ('Piacenza', 'Borgonovo Val Tidone'),
  ('Piacenza', 'Cadeo'),
  ('Piacenza', 'Farini'),
  ('Piacenza', 'Nibbiano'),
  ('Piacenza', 'Ottone'),
  ('Piacenza', 'Piacenza'),
  ('Piacenza', 'Piozzano'),
  ('Piacenza', 'Podenzano'),
  ('Piacenza', 'Rottofreno'),
  ('Prignano sulla Secchia', 'Prignano sulla Secchia'),
  ('Prignano sulla Secchia', 'Pavullo nel Frignano'),
  ('Rimini', 'Secchiano di Novafeltria'),
  ('Rimini', 'Villa Verucchio'),
  ('Sassuolo', 'Formigine'),
  ('Sassuolo', 'Maranello'),
  ('Maniago', 'Spilimbergo'),
  ('Palmanova', 'Cervignano'),
  ('Palmanova', 'Grado'),
  ('Palmanova', 'Torviscosa'),
  ('Pordenone', 'Aviano'),
  ('Pordenone', 'Pordenone UT'),
  ('Pordenone', 'Prata di Pordenone'),
  ('Pordenone', 'Sacile'),
  ('San Vito al Tagliamento - Azzano Decimo', 'Azzano Decimo'),
  ('San Vito al Tagliamento - Azzano Decimo', 'San Vito al Tagliamento'),
  ('Udine', 'Cercivento'),
  ('Udine', 'Cividale del Friuli'),
  ('Udine', 'Codroipo'),
  ('Udine', 'Gemona del Friuli'),
  ('Udine', 'Latisana'),
  ('Udine', 'Moggio Udinese'),
  ('Udine', 'Ovaro'),
  ('Udine', 'Paularo'),
  ('Udine', 'San Daniele del Friuli'),
  ('Udine', 'San Giovanni al Natisone'),
  ('Udine', 'Tarcento'),
  ('Udine', 'Tarvisio'),
  ('Udine', 'Tolmezzo'),
  ('Udine', 'Udine'),
  ('Sud Pontino', 'Castelforte'),
  ('Sud Pontino', 'Formia'),
  ('Sud Pontino', 'Minturno'),
  ('Bassa Sabina', 'Poggio Mirteto'),
  ('Bassa Sabina', 'Toffia'),
  ('Bassa Sabina', 'Torri in Sabina'),
  ('Acquapendente', 'Bolsena'),
  ('Acquapendente', 'Gradoli'),
  ('Acquapendente', 'Grotte di Castro'),
  ('Acquapendente', 'Onano'),
  ('Acquapendente', 'Proceno'),
  ('Acquapendente', 'San Lorenzo Nuovo'),
  ('Bagnoregio', 'Lubriano'),
  ('Canino', 'Cellere'),
  ('Canino', 'Ischia di Castro'),
  ('Frosinone', 'Alatri'),
  ('Frosinone', 'Amaseno'),
  ('Frosinone', 'Anagni'),
  ('Frosinone', 'Aquino'),
  ('Frosinone', 'Atina'),
  ('Frosinone', 'Ferentino'),
  ('Frosinone', 'Pico'),
  ('Frosinone', 'Serrone'),
  ('Itri', 'Sperlonga'),
  ('Latina', 'Cisterna di Latina'),
  ('Latina', 'Priverno'),
  ('Latina', 'San Felice Circeo'),
  ('Latina', 'Terracina'),
  ('Orte', 'Vasanello'),
  ('Piedimonte San Germano', 'San Donato Val Comino'),
  ('Piedimonte San Germano', 'Sant''Elia Fiumerapido'),
  ('Rieti', 'Contigliano'),
  ('Rieti', 'Poggio Moiano'),
  ('Rieti', 'Valle del Velino'),
  ('Viterbo', 'Blera'),
  ('Viterbo', 'Capodimonte'),
  ('Viterbo', 'Tuscania'),
  ('Viterbo', 'Valentano'),
  ('Viterbo', 'Vetralla'),
  ('Tusculum', 'Frascati'),
  ('Tusculum', 'Grottaferrata'),
  ('Tusculum', 'San Cesareo'),
  ('Bellegra', 'Genazzano'),
  ('Bellegra', 'Olevano Romano'),
  ('Bellegra', 'San Vito Romano'),
  ('Morlupo', 'Mazzano Romano'),
  ('Sabatino', 'Manziana'),
  ('Sabina Romana', 'Monteflavio'),
  ('Sabina Romana', 'Montelibretti'),
  ('Sabina Romana', 'Montorio Romano'),
  ('Sabina Romana', 'Moricone'),
  ('Sabina Romana', 'Nerola'),
  ('Valle del Tevere', 'Capena'),
  ('Valle del Tevere', 'Nazzano'),
  ('Spezia', 'Calice al Cornoviglio'),
  ('Spezia', 'Fezzano'),
  ('Spezia', 'Muggiano'),
  ('Spezia', 'S. Stefano Magra'),
  ('Ceranesi', 'Geo'),
  ('Ceranesi', 'Pontasso'),
  ('Imperia', 'Villaregia-Santo Stefano al Mare'),
  ('Millesimo', 'Osiglia'),
  ('Sanremo', 'Ospedaletti'),
  ('Sanremo', 'Taggia'),
  ('Santa Margherita Ligure', 'Camogli'),
  ('Santa Margherita Ligure', 'Rapallo'),
  ('Vado Ligure - Quiliano', 'Quiliano'),
  ('Vallescrivia', 'Isola del Cantone'),
  ('Vallescrivia', 'Montoggio'),
  ('Vallescrivia', 'Savignone'),
  ('Garda Bresciano', 'Salò'),
  ('Comprensorio Lecchese', 'Galbiate'),
  ('Comprensorio Lecchese', 'Premana'),
  ('Comprensorio Lecchese', 'Valsassina'),
  ('le Alte Groane', 'Solaro'),
  ('le Groane', 'Bollate'),
  ('Basso Lario', 'Maslianico'),
  ('Bergamo', 'San Pellegrino Terme'),
  ('Bergamo', 'Villa D''Almè'),
  ('Bergamo Hinterland', 'Alta Val Seriana'),
  ('Bergamo Hinterland', 'Alzano Lombardo'),
  ('Bergamo Hinterland', 'Bassa Bergamo Est'),
  ('Bergamo Hinterland', 'Calcinate'),
  ('Bergamo Hinterland', 'Capriate San Gervasio'),
  ('Bergamo Hinterland', 'Dalmine'),
  ('Bergamo Hinterland', 'Grumello del Monte'),
  ('Bergamo Hinterland', 'Romano di Lombardia'),
  ('Bergamo Hinterland', 'Seriate'),
  ('Bergamo Hinterland', 'Urgnano'),
  ('Bergamo Hinterland', 'Val Cavallina'),
  ('Bergamo Hinterland', 'Valgandino'),
  ('Bergamo Hinterland', 'Valle di Scalve'),
  ('Bergamo Ovest e Valle Imagna', 'Ponte San Pietro'),
  ('Bergamo Ovest e Valle Imagna', 'Pontida'),
  ('Bergamo Ovest e Valle Imagna', 'Sant''Omobono Terme'),
  ('Caravaggio', 'Mozzanica'),
  ('Como', 'Como'),
  ('Como', 'Lipomo'),
  ('Como', 'Valsolda'),
  ('Cremona', 'Ostiano'),
  ('Gallarate', 'Somma Lombardo'),
  ('Gallarate', 'Sumirago'),
  ('Ghedi', 'Castenedolo'),
  ('Legnano', 'Parabiago'),
  ('Lodi', 'Zelo Buon Persico'),
  ('Mantova', 'Rodigo'),
  ('Mantova', 'Roncoferraro'),
  ('Mantova', 'Viadana'),
  ('Morbegno', 'Valchiavenna'),
  ('Mortara', 'Cilavegna'),
  ('Palazzolo sull''Oglio', 'Capriolo'),
  ('Palazzolo sull''Oglio', 'Cologne'),
  ('Palazzolo sull''Oglio', 'Cortefranca'),
  ('Palazzolo sull''Oglio', 'Erbusco'),
  ('Palazzolo sull''Oglio', 'Iseo'),
  ('Palazzolo sull''Oglio', 'Paratico'),
  ('Palazzolo sull''Oglio', 'Pontoglio'),
  ('Pavia', 'Siziano'),
  ('Poggio-Sermide', 'Poggio Rusco'),
  ('Poggio-Sermide', 'Sermide'),
  ('San Donato Milanese', 'Vizzolo Predabissi'),
  ('Saronno', 'Cislago'),
  ('Sesto San Giovanni', 'Cologno Monzese'),
  ('Sesto San Giovanni', 'Vaprio d''Adda'),
  ('Sondrio', 'Alta Valtellina'),
  ('Sondrio', 'Aprica'),
  ('Sondrio', 'Livigno'),
  ('Sondrio', 'Tirano'),
  ('Sondrio', 'Valmalenco'),
  ('Suzzara', 'Gonzaga'),
  ('Treviglio e Geradadda', 'Arcene'),
  ('Treviglio e Geradadda', 'Canonica d''Adda'),
  ('Treviglio e Geradadda', 'Fara Gera d''Adda'),
  ('Treviglio e Geradadda', 'Inzago'),
  ('Treviglio e Geradadda', 'Pontirolo Nuovo'),
  ('Treviglio e Geradadda', 'Pozzuolo Martesana'),
  ('Varese', 'Gazzada Schianno'),
  ('Varese', 'Tradate'),
  ('Voghera', 'Varzi'),
  ('Ascoli Piceno', 'Castel di Lama'),
  ('Castelplanio', 'Montecarotto'),
  ('Fano', 'Cartoceto'),
  ('Fermo', 'Grottazzolina'),
  ('Fermo', 'Monterubbiano - Rubbianello'),
  ('Jesi', 'Monsano'),
  ('Jesi', 'Staffolo e San Paolo di Jesi'),
  ('Macerata', 'Petriolo'),
  ('San Benedetto del Tronto', 'Centobuchi di Monteprandone'),
  ('Senigallia', 'Castelleone di Suasa'),
  ('Campobasso', 'Boiano'),
  ('Campobasso', 'Campobasso'),
  ('Campobasso', 'Castelbottaccio'),
  ('Campobasso', 'Cercemaggiore'),
  ('Campobasso', 'Larino'),
  ('Campobasso', 'Montagano'),
  ('Campobasso', 'Sepino'),
  ('Campobasso', 'Trivento'),
  ('Campobasso', 'Ururi'),
  ('Campobasso', 'Vinchiaturo'),
  ('Provincia Granda', 'Valle Bormida'),
  ('Alba', 'Albaretto della Torre'),
  ('Alba', 'Monforte D''Alba'),
  ('Alba', 'Monticello D''Alba'),
  ('Alba', 'Montà D''Alba'),
  ('Alba', 'Neive'),
  ('Alessandria', 'Fubine'),
  ('Alessandria', 'Piovera'),
  ('Alessandria', 'Predosa'),
  ('Alessandria', 'San Salvatore Monferrato'),
  ('Alessandria', 'Valenza'),
  ('Alessandria', 'Vignale Monferrato'),
  ('Arona e Lesa', 'Lesa'),
  ('Asti', 'Calliano'),
  ('Asti', 'Castell''Alfero'),
  ('Asti', 'Castello di Annone'),
  ('Asti', 'Costigliole D''Asti'),
  ('Asti', 'Monale'),
  ('Asti', 'Moncalvo'),
  ('Asti', 'Montiglio Monferrato'),
  ('Asti', 'Valbormida Astigiana'),
  ('Asti', 'Villafranca D''Asti'),
  ('Busca', 'Manta'),
  ('Cannobio', 'Cannero Riviera'),
  ('Carignano', 'Castagnole Piemonte'),
  ('Carmagnola', 'Pancalieri'),
  ('Casale Monferrato', 'Cerrina'),
  ('Casale Monferrato', 'Pontestura'),
  ('Cassine', 'Ricaldone'),
  ('Cassine', 'Sezzadio'),
  ('Castelnuovo Don Bosco e Piovà Massaia', 'Piovà Massaia'),
  ('Chieri', 'Pecetto'),
  ('Chieri', 'Pino Torinese'),
  ('Chivasso', 'Brandizzo'),
  ('Chivasso', 'Casalborgone'),
  ('Chivasso', 'Foglizzo'),
  ('Chivasso', 'Saluggia'),
  ('Cossato', 'Trivero'),
  ('Domodossola', 'Antrona Schieranco'),
  ('Domodossola', 'Baceno'),
  ('Domodossola', 'Formazza'),
  ('Domodossola', 'Piedimulera'),
  ('Dronero', 'Acceglio'),
  ('Druento', 'Val della Torre'),
  ('Fiano Torinese', 'La Cassa'),
  ('Fiano Torinese', 'Mathi'),
  ('Gavi', 'Voltaggio'),
  ('Melle', 'Pontechianale'),
  ('Moncalieri', 'La Loggia'),
  ('Mondovì', 'Morozzo'),
  ('Mondovì', 'Niella Tanaro'),
  ('Mondovì', 'San Giacomo di Roburent'),
  ('Mondovì', 'San Michele Mondovì'),
  ('Mondovì', 'Villanova'),
  ('Monesiglio', 'Bosia'),
  ('Monesiglio', 'Saliceto'),
  ('Novi Ligure', 'Pozzolo Formigaro'),
  ('Piossasco', 'Bruino'),
  ('Racconigi', 'Barge'),
  ('Racconigi', 'Paesana'),
  ('Rivarolo Canavese', 'Bosconero'),
  ('Rivoli', 'Grugliasco'),
  ('Rivoli', 'Pianezza'),
  ('Susa', 'Bussoleno'),
  ('Susa', 'Claviere/Vialattea'),
  ('Susa', 'Moncenisio'),
  ('Torino', 'Torino Ovest'),
  ('Torre Pellice', 'Pinerolo'),
  ('Tortona', 'Bassa Valle Scrivia'),
  ('Tortona', 'Valcurone'),
  ('Valle Stura', 'Demonte'),
  ('Valli di Lanzo', 'Corio'),
  ('Valli di Lanzo', 'Viù'),
  ('Verbania', 'Gravellona Toce'),
  ('Verbania', 'Mergozzo'),
  ('Verbania', 'Premeno'),
  ('Verbania', 'Premosello Chiovenda'),
  ('Vignole Borbera', 'Cabella Ligure'),
  ('Bassa Murgia', 'Alberobello'),
  ('Bassa Murgia', 'Castellana Grotte'),
  ('Bassa Murgia', 'Locorotondo'),
  ('Bassa Murgia', 'Noci'),
  ('Bassa Murgia', 'Putignano'),
  ('Andria', 'Trani'),
  ('Andria', 'Trinitapoli'),
  ('Carovigno', 'Ceglie Messapica'),
  ('Carovigno', 'San Michele Salentino'),
  ('Cerignola', 'Carapelle'),
  ('Cerignola', 'Castelluccio dei Sauri'),
  ('Cerignola', 'Ordona'),
  ('Cerignola', 'Ortanova'),
  ('Cerignola', 'Stornara'),
  ('Cerignola', 'Stornarella'),
  ('Foggia', 'Apricena'),
  ('Foggia', 'Lucera'),
  ('Foggia', 'San Marco in Lamis'),
  ('Lecce', 'Racale - Melissano'),
  ('Lecce', 'Santa Maria di Leuca'),
  ('Lecce', 'Tricase'),
  ('Lecce', 'Ugento'),
  ('Manfredonia', 'San Giovanni Rotondo'),
  ('Manfredonia', 'Vieste'),
  ('San Nicandro-Garganico', 'Ischitella'),
  ('San Nicandro-Garganico', 'Vico del Gargano'),
  ('Taranto', 'Carosino'),
  ('Taranto', 'Manduria'),
  ('Taranto', 'Maruggio'),
  ('Taranto', 'Massafra'),
  ('Taranto', 'Monteiasi'),
  ('Taranto', 'Palagiano'),
  ('Taranto', 'Sava'),
  ('Cagliari', 'Cortoghiana'),
  ('Cagliari', 'Iglesias'),
  ('Cagliari', 'Santadi'),
  ('Cagliari', 'Serrenti'),
  ('Cagliari', 'Soleminis'),
  ('Nuoro', 'Arzana'),
  ('Nuoro', 'Macomer'),
  ('Nuoro', 'Sadali'),
  ('Nuoro', 'Siniscola'),
  ('Oristano', 'Abbasanta'),
  ('Oristano', 'Busachi'),
  ('Oristano', 'Cuglieri'),
  ('Oristano', 'Marrubiu'),
  ('Oristano', 'Narbolia'),
  ('Oristano', 'Riola Sardo'),
  ('Sassari', 'Alghero'),
  ('Sassari', 'Porto Torres'),
  ('Jonico-etneo', 'Linguaglossa'),
  ('Jonico-etneo', 'Piedimonte Etneo'),
  ('Jonico-etneo', 'Riposto'),
  ('Jonico-etneo', 'Sant''Alfio'),
  ('Tirreno-Nebrodi', 'Brolo'),
  ('Tirreno-Nebrodi', 'Librizzi'),
  ('Tirreno-Nebrodi', 'Patti'),
  ('Tirreno-Nebrodi', 'Piraino'),
  ('Acireale', 'Aci Bonaccorsi'),
  ('Acireale', 'Aci Castello'),
  ('Acireale', 'Aci San Antonio'),
  ('Acireale', 'Acicatena'),
  ('Acireale', 'Santa Venerina'),
  ('Agrigento', 'Cammarata San Giovanni'),
  ('Agrigento', 'Canicattì'),
  ('Agrigento', 'Favara'),
  ('Agrigento', 'Licata'),
  ('Agrigento', 'Menfi'),
  ('Agrigento', 'Montallegro'),
  ('Agrigento', 'Ravanusa'),
  ('Agrigento', 'Ribera'),
  ('Agrigento', 'Sambuca di Sicilia'),
  ('Agrigento', 'Sciacca'),
  ('Agrigento', 'Terre Sicane'),
  ('Alcamo', 'Calatafimi - Segesta'),
  ('Barcellona Pozzo di Gotto', 'Castroreale'),
  ('Caltagirone', 'Licodia Eubea'),
  ('Caltagirone', 'Vizzini'),
  ('Caltanissetta', 'Bompensiere e Campofranco'),
  ('Caltanissetta', 'Milena'),
  ('Caltanissetta', 'Resuttano'),
  ('Caltanissetta', 'Santa Caterina Villarmosa'),
  ('Caltanissetta', 'Serradifalco'),
  ('Caltanissetta', 'Sommatino'),
  ('Campofelice di Roccella', 'Castellana Sicula'),
  ('Catania', 'Biancavilla'),
  ('Catania', 'Bronte'),
  ('Catania', 'Maletto'),
  ('Catania', 'Paternò'),
  ('Catania', 'Randazzo'),
  ('Catania', 'Sant''agata Li Battiati'),
  ('Catania', 'Tremestieri Etneo'),
  ('Enna', 'Aidone'),
  ('Enna', 'Barrafranca'),
  ('Francofonte', 'Lentini'),
  ('Gela', 'Mazzarino'),
  ('Gela', 'Niscemi'),
  ('Gela', 'Riesi'),
  ('Milazzo - Isole Eolie', 'Filicudi'),
  ('Milazzo - Isole Eolie', 'Lipari'),
  ('Milazzo - Isole Eolie', 'Stromboli'),
  ('Milazzo - Isole Eolie', 'Vulcano'),
  ('Mussomeli', 'Acquaviva Platani'),
  ('Mussomeli', 'Marianopoli'),
  ('Pachino / Portopalo', 'Portopalo di Capo Passero'),
  ('Palermo', 'Bagheria'),
  ('Palermo', 'Monreale'),
  ('Palermo', 'Montelepre'),
  ('Roccalumera e Taormina', 'Francavilla di Sicilia'),
  ('Roccalumera e Taormina', 'Roccalumera'),
  ('Roccalumera e Taormina', 'Santa Teresa di Riva'),
  ('Roccalumera e Taormina', 'Taormina'),
  ('San Salvatore di Fitalia', 'San Salvatore di Fitalia'),
  ('Scordia', 'Militello'),
  ('Scordia', 'Mineo'),
  ('Siracusa', 'Augusta'),
  ('Siracusa', 'Canicattini Bagni'),
  ('Siracusa', 'Melilli'),
  ('Siracusa', 'Palazzolo Acreide'),
  ('Siracusa', 'Priolo Gargallo'),
  ('Siracusa', 'Rosolini'),
  ('Trapani', 'Erice'),
  ('Trapani', 'Favignana'),
  ('Valle dell''Halaesa', 'Capizzi'),
  ('Valle dell''Halaesa', 'Castel di Lucio'),
  ('Valle dell''Halaesa', 'Mistretta'),
  ('Costa d''Argento', 'Isola del Giglio e di Giannutri'),
  ('Firenze', 'Fiesole'),
  ('Firenze', 'Sesto Fiorentino'),
  ('Grosseto', 'Alberese'),
  ('Grosseto', 'Braccagni'),
  ('Grosseto', 'Magliano in Toscana'),
  ('Grosseto', 'Montieri'),
  ('Grosseto', 'Roccalbegna'),
  ('Grosseto', 'Roccastrada'),
  ('Grosseto', 'Semproniano'),
  ('Grosseto', 'Sticciano'),
  ('Isola D''Elba', 'Campo Nell''Elba'),
  ('Pisa', 'Canneto'),
  ('Pisa', 'Litorale Pisano'),
  ('Pisa', 'San Giovanni alla Vena'),
  ('Rosignano Solvay', 'Cecina'),
  ('Viareggio e Versilia', 'Ripa di Seravezza'),
  ('Altipiani', 'Folgaria Centro'),
  ('Altipiani', 'Lavarone'),
  ('Val di Fassa e Fiemme', 'Cavalese'),
  ('Val di Fassa e Fiemme', 'Moena'),
  ('Val di Fassa e Fiemme', 'Vigo di Fassa Centro'),
  ('Trento', 'Bassa Valsugana'),
  ('Trento', 'Basso Sarca'),
  ('Trento', 'Brentonico'),
  ('Trento', 'Canal San Bovo'),
  ('Trento', 'Dimaro'),
  ('Trento', 'Giudicarie'),
  ('Trento', 'Lavis'),
  ('Trento', 'Levico'),
  ('Trento', 'Mezzocorona'),
  ('Trento', 'Pergine'),
  ('Trento', 'Rovereto'),
  ('Trento', 'Sover'),
  ('Trento', 'Trento Centro'),
  ('Trento', 'Val del Chiese'),
  ('Trento', 'Val di Ledro'),
  ('Trento', 'Val di Non'),
  ('Trento', 'Valle dei Laghi'),
  ('Bolzano', 'Bolzano'),
  ('Bolzano', 'Bressanone'),
  ('Bolzano', 'Laives'),
  ('Bolzano', 'Merano'),
  ('Bolzano', 'Valgardena'),
  ('Avigliano Umbro', 'Amelia'),
  ('Citta''di Castello', 'Pietralunga'),
  ('Citta''di Castello', 'Umbertide'),
  ('Gualdo Tadino', 'Nocera Umbra'),
  ('Spoleto', 'Montefalco'),
  ('Terni', 'Castel Giorgio'),
  ('Terni', 'Narni'),
  ('Terni', 'San Gemini'),
  ('Todi', 'Marsciano'),
  ('Basso Veronese', 'Bovolone'),
  ('Padova', 'Cittadella'),
  ('Padova', 'Noventa Padovana'),
  ('Padova', 'Piove di Sacco'),
  ('Padova', 'Trebaseleghe'),
  ('Rovigo', 'Fratta Polesine'),
  ('Rovigo', 'Lendinara'),
  ('Rovigo', 'Stienta'),
  ('San Donà di Piave', 'Torre di Mosto'),
  ('Thiene', 'Altopiano dei Sette Comuni'),
  ('Treviso', 'Castelfranco Veneto'),
  ('Treviso', 'Mareno di Piave'),
  ('Treviso', 'Nervesa della Battaglia'),
  ('Treviso', 'Oderzo'),
  ('Treviso', 'Spresiano'),
  ('Treviso', 'Susegana'),
  ('Treviso', 'Vittorio Veneto'),
  ('Treviso', 'Volpago del Montello'),
  ('Valpolicella', 'Pescantina'),
  ('Venezia', 'Chioggia'),
  ('Venezia', 'Mestre'),
  ('Venezia', 'Mirano - Spinea'),
  ('Venezia', 'Noale'),
  ('Venezia', 'Riviera del Brenta'),
  ('Venezia', 'Venezia Lido'),
  ('Vicenza', 'Arzignano'),
  ('Vicenza', 'Camisano Vicentino'),
  ('Vicenza', 'Costabissara Isola Caldogno')
  ) v(c, u) on lower(c.nome) = lower(v.c)
on conflict do nothing;

-- Qualifiche permanenti della persona (titoli: giudice, simulatore, trainer…) e ruoli di accesso aggiuntivi dell'utente.
create table if not exists persona_qualifica (
  partecipante_id uuid not null references partecipante(id) on delete cascade,
  qualifica text not null,
  primary key (partecipante_id, qualifica)
);
create table if not exists utente_ruolo_extra (
  utente_id uuid not null references utente(id) on delete cascade,
  ruolo text not null references ruolo(codice) on delete cascade,
  primary key (utente_id, ruolo)
);

-- Qualifiche gestibili (si possono aggiungere nuove), numero del corso su Gaia, e collegamento di Mega Code ed esami al corso.
create table if not exists qualifica (
  codice  text primary key,
  nome    text not null,
  ambito  text check (ambito in ('locale','nazionale')),   -- trainer/monitore: locale; formatore/capo monitore: nazionale
  sistema boolean not null default false
);
insert into qualifica (codice, nome, ambito, sistema) values
  ('giudice','Giudice',null,true), ('giudice_master','Giudice master',null,true), ('simulatore','Simulatore',null,true), ('truccatore','Truccatore',null,true),
  ('trainer_ms','Trainer MS','locale',true), ('trainer_tssa','Trainer TSSA','locale',true), ('monitore','Monitore','locale',true),
  ('formatore_ms','Formatore MS','nazionale',true), ('formatore_tssa','Formatore TSSA','nazionale',true), ('capo_monitore','Capo monitore','nazionale',true)
on conflict do nothing;
alter table persona_qualifica drop constraint if exists persona_qualifica_qualifica_check;
delete from persona_qualifica where qualifica not in (select codice from qualifica);
alter table persona_qualifica drop constraint if exists persona_qualifica_qualifica_fk;
alter table persona_qualifica add constraint persona_qualifica_qualifica_fk foreign key (qualifica) references qualifica(codice) on delete restrict;
alter table evento add column if not exists codice_gaia text;                                    -- numero assegnato da Gaia al corso
alter table evento add column if not exists corso_id uuid references evento(id) on delete set null;   -- Mega Code / esami figli di un corso
alter table sessione_esame add column if not exists evento_id uuid references evento(id) on delete set null;

-- Corsi: comitato organizzatore (ambito locale dei trainer) e inviti di trainer di altri comitati al singolo evento.
alter table evento add column if not exists comitato text;
create table if not exists evento_invito (
  evento_id   uuid not null references evento(id) on delete cascade,
  utente_id   uuid not null references utente(id) on delete cascade,
  invitato_da uuid references utente(id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (evento_id, utente_id)
);

-- Organizzazione limitata alle gare a cui la persona è iscritta con ruolo «organizzazione» (invece che a tutte).
alter table utente add column if not exists per_evento boolean not null default false;

-- Schede generate con l'AI: sempre bozze, visibili solo a chi le ha generate finché non vengono pubblicate. Chiavi AI personali cifrate.
alter table patologia add column if not exists bozza boolean not null default false;
alter table patologia add column if not exists generata_ai text;          -- provider usato (gemini, anthropic, openai)
create table if not exists utente_chiave_ai (
  utente_id uuid not null references utente(id) on delete cascade,
  provider  text not null check (provider in ('gemini','anthropic','openai')),
  chiave_cifrata text not null,
  created_at timestamptz not null default now(),
  primary key (utente_id, provider)
);

-- Categorie principali delle schede (con priorità) e codice di gravità rosso/giallo/verde
create table if not exists macro_categoria (
  codice   text primary key,
  nome     text not null,
  priorita int  not null,                       -- 1 = più urgente: ordina i pazienti a parità di gravità
  gravita  text not null check (gravita in ('rosso','giallo','verde'))   -- gravità proposta per le schede della categoria
);
insert into macro_categoria (codice, nome, priorita, gravita) values
  ('arresto',  'Arresto e rianimazione',   1, 'rosso'),
  ('cardio',   'Cardiocircolatorie',       2, 'rosso'),
  ('respiro',  'Respiratorie',             3, 'rosso'),
  ('neuro',    'Neurologiche',             4, 'rosso'),
  ('trauma',   'Traumatiche',              5, 'giallo'),
  ('ambiente', 'Ambientali e da agenti',   6, 'giallo'),
  ('metab',    'Metaboliche',              7, 'giallo'),
  ('ostpe',    'Ostetriche e pediatriche', 8, 'giallo'),
  ('comp',     'Comportamentali',          9, 'verde')
on conflict (codice) do nothing;

alter table patologia add column if not exists macro   text references macro_categoria(codice);
alter table patologia add column if not exists macro2  text references macro_categoria(codice);
alter table patologia add column if not exists gravita text;
alter table scena_scheda add column if not exists gravita text;
alter table scena_scheda add column if not exists macro   text;
alter table patologia drop constraint if exists patologia_gravita_check;
alter table patologia add constraint patologia_gravita_check check (gravita is null or gravita in ('rosso','giallo','verde'));
alter table scena_scheda drop constraint if exists scena_scheda_gravita_check;
alter table scena_scheda add constraint scena_scheda_gravita_check check (gravita is null or gravita in ('rosso','giallo','verde'));

-- proposta iniziale dalle parole del nome: la prima regola che corrisponde decide; si corregge dall'editor
create or replace function pg_temp.macro_di(t text) returns text language sql immutable as $$
  select case
    when t ~* '(\mbls|\mpbls|blsd|\macc\M|arresto|rcp|rianimaz)' then 'arresto'
    when t ~* '(infarto|cardiac|angina|shock|ipotensione|aritmi)' then 'cardio'
    when t ~* '(asma|soffoc|annega|respir|pneumot|ostruz|anafilass|\mpnx\M)' then 'respiro'
    when t ~* '(ictus|epiless|epilett|convuls|sincope|svenim|neurolog|\mcoma\M|lipotim)' then 'neuro'
    when t ~* '(autist|disturbator)' then 'comp'
    when t ~* '(frattur|ferita|ampu|conficc|eviscer|trauma|caduta|investit|emorrag|schiacc|\mtc\M|volet)' then 'trauma'
    when t ~* '(ustion|folgor|sole|calore|ipoterm|vipera|morso|intossic|avvelen|overdose|elettr)' then 'ambiente'
    when t ~* '(ipoglic|iperglic|diabet|metabol)' then 'metab'
    when t ~* '(\mpart[oi]\M|partoriente|gravid|bambin|pediatr|neonat)' then 'ostpe'
    when t ~* '(agitat|ubriac|panico|autist|alzheimer|psich|demenz|euforic)' then 'comp'
    else null end
$$;
update patologia set macro = pg_temp.macro_di(coalesce(categoria,'') || ' ' || nome)
 where macro is null and not is_master;
update patologia set macro2 = pg_temp.macro_di(categoria2) where macro2 is null and categoria2 is not null and macro2 is distinct from macro;
update patologia p set gravita = coalesce(case when (coalesce(categoria,'') || ' ' || nome) ~* 'emorrag|arresto|\mbls|blsd' then 'rosso' end,
                                          (select gravita from macro_categoria m where m.codice = p.macro))
 where gravita is null and not is_master;

update scena_scheda s set gravita = p.gravita, macro = p.macro from patologia p where s.patologia_id = p.id and s.gravita is null and s.macro is null and not s.is_master;

-- Canovacci: descrizione completa di una scena (briefing, pazienti, triage, logistica) in versione Gara oppure Olimpiadi
create table if not exists canovaccio (
  id         uuid primary key default gen_random_uuid(),
  codice     text not null,                                   -- lettera della scena: A, B, C...
  versione   text not null check (versione in ('gara','olimpiadi')),
  titolo     text not null,
  tempo_min  int,
  dati       jsonb not null default '{}'::jsonb,              -- sezioni, triage, pazienti, logistica
  fabbisogno jsonb not null default '{}'::jsonb,              -- simulatori, manichini, attori, trucchi (calcolato)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (codice, versione)
);
alter table scena add column if not exists canovaccio_id uuid references canovaccio(id) on delete set null;

-- Promozione di scene e schede dagli allenamenti (e dalle gare) alla libreria regionale o nazionale
alter table patologia add column if not exists livello text check (livello in ('regionale','nazionale'));   -- null = libreria generale storica
alter table scena     add column if not exists condivisa text check (condivisa in ('regionale','nazionale')); -- scena disponibile a tutti come modello
create table if not exists promozione (
  id            uuid primary key default gen_random_uuid(),
  scena_id      uuid not null references scena(id) on delete cascade,
  tipo          text not null check (tipo in ('scena','schede')),            -- tutta la scena oppure solo le schede
  livello       text not null check (livello in ('regionale','nazionale')),
  stato         text not null default 'in_attesa' check (stato in ('in_attesa','approvata','rifiutata')),
  automatica    boolean not null default false,                               -- proposta da chi può approvare: promossa subito
  proposta_da   uuid references utente(id) on delete set null,
  nota          text,
  deciso_da     uuid references utente(id) on delete set null,
  deciso_il     timestamptz,
  motivo        text,                                                         -- motivo del rifiuto
  esito         jsonb,                                                        -- schede pubblicate / create
  created_at    timestamptz not null default now()
);
create index if not exists promozione_stato_idx on promozione (stato, created_at);

-- Proprietà del materiale (comitato / regione / nazionale), condivisione tra regioni, ruolo Approvatore
alter table evento add column if not exists data_fine date;                                                  -- ultimo giorno (gare su più giorni)
alter table evento add column if not exists livello text check (livello in ('comitato','regione','nazionale')); -- null = evento storico, visibile a tutto lo staff
alter table evento add column if not exists regione text;                                                    -- ente regionale proprietario (livello «regione»)
alter table patologia add column if not exists regione text;                                                 -- scheda del catalogo di una regione
alter table scena add column if not exists regione text;                                                     -- scena del catalogo di una regione
create table if not exists condivisione (
  tipo       text not null check (tipo in ('scena','patologia')),
  risorsa_id uuid not null,
  regione    text not null,                      -- ente regionale che può vederla
  comitati   boolean not null default false,     -- la regione la rende disponibile ai propri comitati
  origine    boolean not null default false,     -- riga della regione proprietaria
  created_at timestamptz not null default now(),
  primary key (tipo, risorsa_id, regione)
);
alter table promozione alter column scena_id drop not null;                                                 -- si può proporre anche una scheda della libreria (skill, Mega Code)
alter table promozione add column if not exists patologia_id uuid references patologia(id) on delete cascade;
alter table promozione add column if not exists regione text;                                                -- regione che deve decidere
alter table promozione add column if not exists comitato text;                                               -- comitato proponente
alter table promozione add column if not exists controllo jsonb;                                             -- confronto con il catalogo: identica / simile / nuova
insert into ruolo (codice, nome, sistema, aree) values ('approvatore', 'Approvatore', true, '{approvazione,scene,formazione_esame}') on conflict (codice) do nothing;

-- Doppioni in libreria (coppie da non riproporre) e comitati invitati agli allenamenti
create table if not exists accorpamento_ignorato (
  a          uuid not null references patologia(id) on delete cascade,
  b          uuid not null references patologia(id) on delete cascade,
  deciso_da  uuid references utente(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b)
);
create table if not exists evento_comitato_invitato (
  evento_id   uuid not null references evento(id) on delete cascade,
  comitato    text not null,                       -- nome ufficiale del comitato invitato
  invitato_da uuid references utente(id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (evento_id, comitato)
);
update ruolo set aree = (select array(select distinct unnest(aree || '{gara,squadre,classifiche,stampa}'::text[]))) where codice = 'approvatore';

-- notifiche per utente (richieste di accesso, proposte alla regione, esiti)
create table if not exists notifica (
  id         uuid primary key default gen_random_uuid(),
  utente_id  uuid not null references utente(id) on delete cascade,
  tipo       text not null,
  titolo     text not null,
  testo      text,
  link       text,
  letta      boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notifica_utente_idx on notifica (utente_id, letta, created_at desc);

insert into qualifica (codice, nome, ambito, sistema) values ('operatore_tssa','Operatore TSSA',null,true), ('istruttore_du','Istruttore DU',null,true) on conflict do nothing;
-- coordinate degli eventi: città (ricavata da OpenStreetMap) e punto della segreteria (arrivi e registrazioni)
alter table evento add column if not exists lat numeric(9,6);
alter table evento add column if not exists lng numeric(9,6);
alter table evento add column if not exists segreteria_lat numeric(9,6);
alter table evento add column if not exists segreteria_lng numeric(9,6);
alter table evento add column if not exists comune_istat text;
alter table evento add column if not exists luogo_provincia text;
alter table evento add column if not exists luogo_regione text;
alter table scena add column if not exists sosta boolean not null default false;
alter table patologia add column if not exists tipologie text[] not null default '{gara,olimpiadi,megacode,skill}';
alter table evento add column if not exists modalita text not null default 'cartacea' check (modalita in ('online','cartacea'));
alter table squadra add column if not exists partenza_scena_id uuid references scena(id) on delete set null;
create table if not exists scena_turno (
  scena_id    uuid not null references scena(id) on delete cascade,
  squadra_id  uuid not null references squadra(id) on delete cascade,
  stato       text not null default 'aperta' check (stato in ('attesa','aperta','chiusa')),
  attesa_at   timestamptz,
  aperta_at   timestamptz,
  chiusa_at   timestamptz,
  aperta_da   uuid references utente(id) on delete set null,
  chiusa_da   uuid references utente(id) on delete set null,
  primary key (scena_id, squadra_id)
);
create unique index if not exists scena_turno_una_aperta_scena on scena_turno (scena_id) where stato = 'aperta';
create unique index if not exists scena_turno_una_aperta_squadra on scena_turno (squadra_id) where stato = 'aperta';


insert into schema_migrazioni (nome) values ('001-revisione.sql'), ('002-giudice-master-ruolo.sql'), ('003-anagrafica-master.sql'), ('004-categorie-news-gara.sql'), ('005-pubblico-mappe.sql'), ('006-mfa-sso.sql'), ('007-richieste-accesso.sql'), ('008-ruoli-anagrafica.sql'), ('009-segreteria-badge.sql'), ('010-risorse-gara.sql'), ('011-esami-corsi.sql'), ('012-schede-comitato.sql'), ('013-aree-valutazione-documenti.sql'), ('014-tema.sql'), ('015-schede-esame-tssa.sql'), ('016-esami.sql'), ('017-megacode.sql'), ('018-comitati.sql'), ('019-comitati-emilia-romagna.sql'), ('020-comitati-italia.sql'), ('021-comitati-province-autonome.sql'), ('022-comitati-gaia-ufficiale.sql'), ('023-qualifiche-ruoli-multipli.sql'), ('024-qualifiche-corsi.sql'), ('025-eventi-ambito.sql'), ('026-organizzazione-per-evento.sql'), ('027-schede-ai.sql'), ('028-categorie-gravita.sql'), ('029-canovacci.sql'), ('030-promozioni.sql'), ('031-enti-visibilita.sql'), ('032-accorpamenti-allenamenti.sql'), ('033-notizie-ambito-corso-giudici.sql'), ('034-registrazione-password.sql'), ('035-notifiche.sql'), ('036-registrazione-tipi.sql'), ('037-coordinate-eventi.sql'), ('038-comune-evento.sql'), ('039-scene-sosta.sql'), ('040-tipologie-schede.sql'), ('041-turni-rotazione.sql'),
  ('042-revisioni-schede.sql'),
  ('043-accompagnatore.sql'),
  ('044-canovacci-per-gara.sql');   -- lo schema qui sopra le include già tutte

-- schede d'esame TSSA (stesso contenuto della migrazione 015)
insert into scala_punteggio (codice, mb, su, ne) values ('Esame 0-1-2', 2, 1, 0) on conflict (codice) do nothing;

insert into patologia (codice, nome, sigla, categoria, descrizione, fasce) values ('esame-ptc', 'Skill 01 – PTC', 'PTC', 'Esame TSSA', 'Mod. SKILL 01 · TSSA/01. Errori gravi: non mantenere l''immobilizzazione manuale della testa; palpazione di addome e bacino; mancata sequenza ABCD. Sulla scheda cartacea: capacità di leader.', '[{"da": 0, "nome": "Insufficiente"}, {"da": 32, "nome": "Sufficiente"}, {"da": 36, "nome": "Discreto"}, {"da": 40, "nome": "Buono"}, {"da": 44, "nome": "Ottimo"}]'::jsonb) on conflict (codice) do nothing;
insert into voce (testo) values ('Sicurezza') on conflict do nothing;
insert into voce (testo) values ('AVECA/AVCEA') on conflict do nothing;
insert into voce (testo) values ('Controllo emorragie') on conflict do nothing;
insert into voce (testo) values ('Blocca manualmente il capo (approccio frontale) e controlla la pervietà (dichiara l''eventuale spessore)') on conflict do nothing;
insert into voce (testo) values ('Fa porre il collare cervicale (prende la misura, controlla giugulari e trachea)') on conflict do nothing;
insert into voce (testo) values ('Ossigeno ad alti flussi 12/15 l con maschera reservoir') on conflict do nothing;
insert into voce (testo) values ('O = Osservazione espansione toracica') on conflict do nothing;
insert into voce (testo) values ('PA = Palpo e ascolto (crepitii, rumori respiratori)') on conflict do nothing;
insert into voce (testo) values ('C = Conto atti respiratori') on conflict do nothing;
insert into voce (testo) values ('S = Saturimetria e regolazione O2') on conflict do nothing;
insert into voce (testo) values ('Controllo fonti emorragiche, cute e segni di shock') on conflict do nothing;
insert into voce (testo) values ('Conto atti respiratori') on conflict do nothing;
insert into voce (testo) values ('Pressione') on conflict do nothing;
insert into voce (testo) values ('AVPU – Disabilità motoria (valida anche in E)') on conflict do nothing;
insert into voce (testo) values ('E: taglia e ricopre con metallina') on conflict do nothing;
insert into voce (testo) values ('Controllo testa (neurocranio e splancnocranio)') on conflict do nothing;
insert into voce (testo) values ('Controllo collo (eventuale disabilità motoria se non fatta in E)') on conflict do nothing;
insert into voce (testo) values ('Controllo torace (tattile)') on conflict do nothing;
insert into voce (testo) values ('Controllo addome e bacino (solo visivo)') on conflict do nothing;
insert into voce (testo) values ('Controllo gambe') on conflict do nothing;
insert into voce (testo) values ('Controllo braccia') on conflict do nothing;
insert into voce (testo) values ('AMPLE') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, 'Valutazione tecnica', (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Sicurezza'),
  (2, 'AVECA/AVCEA'),
  (3, 'Controllo emorragie'),
  (4, 'Blocca manualmente il capo (approccio frontale) e controlla la pervietà (dichiara l''eventuale spessore)'),
  (5, 'Fa porre il collare cervicale (prende la misura, controlla giugulari e trachea)'),
  (6, 'Ossigeno ad alti flussi 12/15 l con maschera reservoir'),
  (7, 'O = Osservazione espansione toracica'),
  (8, 'PA = Palpo e ascolto (crepitii, rumori respiratori)'),
  (9, 'C = Conto atti respiratori'),
  (10, 'S = Saturimetria e regolazione O2'),
  (11, 'Controllo fonti emorragiche, cute e segni di shock'),
  (12, 'Conto atti respiratori'),
  (13, 'Pressione'),
  (14, 'AVPU – Disabilità motoria (valida anche in E)'),
  (15, 'E: taglia e ricopre con metallina'),
  (16, 'Controllo testa (neurocranio e splancnocranio)'),
  (17, 'Controllo collo (eventuale disabilità motoria se non fatta in E)'),
  (18, 'Controllo torace (tattile)'),
  (19, 'Controllo addome e bacino (solo visivo)'),
  (20, 'Controllo gambe'),
  (21, 'Controllo braccia'),
  (22, 'AMPLE')
) as t(n, testo)
where p.codice='esame-ptc' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);

insert into patologia (codice, nome, sigla, categoria, descrizione, fasce) values ('esame-valutazione', 'Skill 04 – Valutazione', 'VAL', 'Esame TSSA', 'Mod. SKILL 04 · TS/01. Errori gravi: non mantenere l''immobilizzazione manuale della testa; palpazione di addome e bacino; mancata sequenza ABCD. Sulla scheda cartacea: capacità di leader.', '[{"da": 0, "nome": "Insufficiente"}, {"da": 21, "nome": "Sufficiente"}, {"da": 22, "nome": "Discreto"}, {"da": 23, "nome": "Buono"}, {"da": 24, "nome": "Ottimo"}]'::jsonb) on conflict (codice) do nothing;
insert into voce (testo) values ('Sicurezza') on conflict do nothing;
insert into voce (testo) values ('Controllo pervietà e coscienza') on conflict do nothing;
insert into voce (testo) values ('O = Osservazione espansione toracica') on conflict do nothing;
insert into voce (testo) values ('PA = Palpo e ascolto (crepitii, rumori respiratori)') on conflict do nothing;
insert into voce (testo) values ('C = Conto atti respiratori') on conflict do nothing;
insert into voce (testo) values ('S = Saturimetria e regolazione O2') on conflict do nothing;
insert into voce (testo) values ('Conto frequenza cardiaca') on conflict do nothing;
insert into voce (testo) values ('Pressione') on conflict do nothing;
insert into voce (testo) values ('Controllo colore cute') on conflict do nothing;
insert into voce (testo) values ('AVPU – Disabilità motoria (valida anche in E)') on conflict do nothing;
insert into voce (testo) values ('Segni e sintomi') on conflict do nothing;
insert into voce (testo) values ('AMPLE') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, 'Valutazione tecnica', (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Sicurezza'),
  (2, 'Controllo pervietà e coscienza'),
  (3, 'O = Osservazione espansione toracica'),
  (4, 'PA = Palpo e ascolto (crepitii, rumori respiratori)'),
  (5, 'C = Conto atti respiratori'),
  (6, 'S = Saturimetria e regolazione O2'),
  (7, 'Conto frequenza cardiaca'),
  (8, 'Pressione'),
  (9, 'Controllo colore cute'),
  (10, 'AVPU – Disabilità motoria (valida anche in E)'),
  (11, 'Segni e sintomi'),
  (12, 'AMPLE')
) as t(n, testo)
where p.codice='esame-valutazione' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);

insert into patologia (codice, nome, sigla, categoria, descrizione, fasce) values ('esame-seggetta', 'Skill 03 – Seggetta', 'SEG', 'Esame TSSA', 'Mod. SKILL 3 · TS/02 (10/11/2024). Errori gravi: passare sopra al paziente; non assicurare il paziente al presidio; montaggio B-Lock dopo il posizionamento su barella. Sulla scheda cartacea: capacità di leader.', '[{"da": 0, "nome": "Insufficiente"}, {"da": 21, "nome": "Sufficiente"}, {"da": 24, "nome": "Discreto"}, {"da": 26, "nome": "Buono"}, {"da": 28, "nome": "Ottimo"}]'::jsonb) on conflict (codice) do nothing;
insert into voce (testo) values ('Apre il presidio assicurando il corretto bloccaggio di tutte le componenti') on conflict do nothing;
insert into voce (testo) values ('Slaccia le cinture') on conflict do nothing;
insert into voce (testo) values ('Si assicura del corretto bloccaggio delle ruote') on conflict do nothing;
insert into voce (testo) values ('Posiziona il presidio in maniera sicura per la successiva movimentazione del paziente') on conflict do nothing;
insert into voce (testo) values ('Fa posizionare il secondo operatore alle gambe del paziente') on conflict do nothing;
insert into voce (testo) values ('Prende il paziente sotto le ascelle') on conflict do nothing;
insert into voce (testo) values ('Mantiene le braccia del paziente') on conflict do nothing;
insert into voce (testo) values ('Si coordina col secondo operatore per lo spostamento') on conflict do nothing;
insert into voce (testo) values ('Sposta il paziente sulla sedia') on conflict do nothing;
insert into voce (testo) values ('Allaccia le cinture della sedia') on conflict do nothing;
insert into voce (testo) values ('Garantisce la protezione termica') on conflict do nothing;
insert into voce (testo) values ('Verifica la giusta tensione della cintura toracica') on conflict do nothing;
insert into voce (testo) values ('Estrae le maniglie di trasporto') on conflict do nothing;
insert into voce (testo) values ('Movimenta correttamente il presidio (scale o terreno accidentato)') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, 'Valutazione tecnica', (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Apre il presidio assicurando il corretto bloccaggio di tutte le componenti'),
  (2, 'Slaccia le cinture'),
  (3, 'Si assicura del corretto bloccaggio delle ruote'),
  (4, 'Posiziona il presidio in maniera sicura per la successiva movimentazione del paziente'),
  (5, 'Fa posizionare il secondo operatore alle gambe del paziente'),
  (6, 'Prende il paziente sotto le ascelle'),
  (7, 'Mantiene le braccia del paziente'),
  (8, 'Si coordina col secondo operatore per lo spostamento'),
  (9, 'Sposta il paziente sulla sedia'),
  (10, 'Allaccia le cinture della sedia'),
  (11, 'Garantisce la protezione termica'),
  (12, 'Verifica la giusta tensione della cintura toracica'),
  (13, 'Estrae le maniglie di trasporto'),
  (14, 'Movimenta correttamente il presidio (scale o terreno accidentato)')
) as t(n, testo)
where p.codice='esame-seggetta' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);

insert into patologia (codice, nome, sigla, categoria, descrizione, fasce) values ('esame-scoop', 'Skill 15 – Barella Scoop EXL (trasporto)', 'SCO', 'Esame TSSA', 'Mod. SKILL 15 · TSSA/02 (10/11/2024). Errori gravi: passare sopra al paziente; non assicurare il paziente al presidio; montaggio B-Lock dopo il posizionamento su barella. Sulla scheda cartacea: capacità di leader.', '[{"da": 0, "nome": "Insufficiente"}, {"da": 21, "nome": "Sufficiente"}, {"da": 24, "nome": "Discreto"}, {"da": 26, "nome": "Buono"}, {"da": 28, "nome": "Ottimo"}]'::jsonb) on conflict (codice) do nothing;
insert into voce (testo) values ('Posiziona correttamente la base fermacapo') on conflict do nothing;
insert into voce (testo) values ('Posiziona correttamente i coni laterali') on conflict do nothing;
insert into voce (testo) values ('Posiziona correttamente la base fermacapo (punto 3)') on conflict do nothing;
insert into voce (testo) values ('Pone la scoop a lato del paziente e prende correttamente la misura (riferimento collo/testa)') on conflict do nothing;
insert into voce (testo) values ('Apre la barella in sicurezza (lontano dal paziente)') on conflict do nothing;
insert into voce (testo) values ('Sposta una valva al lato opposto senza passare sopra al paziente') on conflict do nothing;
insert into voce (testo) values ('Posiziona le due valve sotto al paziente senza sollevarlo') on conflict do nothing;
insert into voce (testo) values ('Verifica la corretta chiusura della barella alla testa e ai piedi') on conflict do nothing;
insert into voce (testo) values ('Applica correttamente le cinture toraciche incrociate (1sx-3dx, 1sx-3dx o 1sx-2dx, 1sx-2dx)') on conflict do nothing;
insert into voce (testo) values ('Applica correttamente la cintura alle gambe (3sx-3dx)') on conflict do nothing;
insert into voce (testo) values ('Applica correttamente la cintura ai piedi (otto)') on conflict do nothing;
insert into voce (testo) values ('Ferma il blocco testa con cintura H') on conflict do nothing;
insert into voce (testo) values ('Afferra correttamente la barella e assume la posizione più idonea al sollevamento') on conflict do nothing;
insert into voce (testo) values ('Solleva la barella in modo sincrono con l''altro operatore') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, 'Valutazione tecnica', (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Posiziona correttamente la base fermacapo'),
  (2, 'Posiziona correttamente i coni laterali'),
  (3, 'Posiziona correttamente la base fermacapo (punto 3)'),
  (4, 'Pone la scoop a lato del paziente e prende correttamente la misura (riferimento collo/testa)'),
  (5, 'Apre la barella in sicurezza (lontano dal paziente)'),
  (6, 'Sposta una valva al lato opposto senza passare sopra al paziente'),
  (7, 'Posiziona le due valve sotto al paziente senza sollevarlo'),
  (8, 'Verifica la corretta chiusura della barella alla testa e ai piedi'),
  (9, 'Applica correttamente le cinture toraciche incrociate (1sx-3dx, 1sx-3dx o 1sx-2dx, 1sx-2dx)'),
  (10, 'Applica correttamente la cintura alle gambe (3sx-3dx)'),
  (11, 'Applica correttamente la cintura ai piedi (otto)'),
  (12, 'Ferma il blocco testa con cintura H'),
  (13, 'Afferra correttamente la barella e assume la posizione più idonea al sollevamento'),
  (14, 'Solleva la barella in modo sincrono con l''altro operatore')
) as t(n, testo)
where p.codice='esame-scoop' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
alter table patologia add column if not exists gruppo_id uuid;
alter table patologia add column if not exists revisione int not null default 1;
alter table patologia add column if not exists creata_il timestamptz not null default now();
alter table patologia add column if not exists evento_origine_id uuid references evento(id) on delete set null;
update patologia set gruppo_id = id where gruppo_id is null;
alter table patologia alter column gruppo_id set default gen_random_uuid();
alter table patologia alter column gruppo_id set not null;
create unique index if not exists patologia_gruppo_rev_uq on patologia (gruppo_id, revisione);
insert into ruolo (codice, nome, sistema, aree) values ('accompagnatore', 'Accompagnatore', true, '{accompagnatore}') on conflict (codice) do nothing;
alter table canovaccio add column if not exists gara_codice text;
alter table canovaccio drop constraint if exists canovaccio_codice_versione_key;
create unique index if not exists canovaccio_gara_scena_versione_uq on canovaccio ((coalesce(gara_codice, '')), codice, versione);
-- Nessun dato viene eliminato. Sessioni senza proprietario riconoscibile: solo admin.
alter table sessione_esame add column if not exists comitato text;
update sessione_esame s set comitato = (
  select p.comitato from partecipante p where p.utente_id=s.creato_da and p.comitato is not null order by p.created_at, p.id limit 1
) where s.comitato is null;
create table if not exists sessione_esame_invito (
  sessione_id uuid not null references sessione_esame(id) on delete cascade,
  utente_id uuid not null references utente(id) on delete cascade,
  invitato_da uuid references utente(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (sessione_id, utente_id)
);
create index if not exists sessione_esame_invito_utente_idx on sessione_esame_invito (utente_id);
insert into schema_migrazioni (nome) values ('045-esami-accesso-locale.sql'), ('046-skill-fasce-scoop.sql'), ('047-errori-gravi-skill.sql'), ('048-schede-composte.sql'), ('049-canovacci-megacode.sql'), ('050-skill-solo-formazione.sql'), ('051-istruttori-valutano.sql'), ('052-ruoli-come-qualifiche.sql'), ('053-via-istruttore-generico.sql'), ('054-skill-scenari-megacode.sql'), ('055-preferenze-utente.sql'), ('056-istruttore-du-apre-corsi.sql'), ('057-esiti-pubblicati.sql'), ('058-trainer-del-corso.sql'), ('059-backup-log.sql'), ('060-direzione-gara.sql'), ('061-offline.sql'), ('062-gruppi-logistica.sql'), ('063-materiali-scena.sql'), ('064-sopralluogo.sql'), ('065-materiali-passaggi.sql') on conflict do nothing;

-- 046-skill-fasce-scoop
-- Skill: fasce di giudizio automatiche (75/80/85/95%, calcolate sul numero di voci) e Barella Scoop in due schede (trasporto, semi-verticalizzazione).
-- Le fasce fisse delle skill di esame inserite in origine vengono tolte: da ora si calcolano. Le sessioni già svolte conservano la loro copia.
update patologia set fasce = null where categoria = 'Esame TSSA';
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie) values ('skill-scoop-trasporto', 'Skill – Barella Scoop (cinghiaggio da trasporto)', 'SCT', 'Esame TSSA', 'Barella Scoop, cinghiaggio da trasporto. Minimo 10 voci, una per gesto indipendente; fasce automatiche. Errori gravi: passare sopra al paziente; non assicurare il paziente al presidio; lasciare il capo prima del montaggio della cintura H.', '{skill,megacode}') on conflict (codice) do nothing;
insert into voce (testo) values ('Mantiene sempre il capo (il soccorritore di testa non lascia la presa fino al montaggio della cintura H)') on conflict do nothing;
insert into voce (testo) values ('Posiziona il cuscino e la base fermacapo sotto la testa') on conflict do nothing;
insert into voce (testo) values ('Monta i fermacapi con frontale e mentoniera') on conflict do nothing;
insert into voce (testo) values ('Posiziona la barella di fianco al paziente') on conflict do nothing;
insert into voce (testo) values ('Prende la misura corretta della barella (due soccorritori)') on conflict do nothing;
insert into voce (testo) values ('Allontana la barella dal paziente prima di aprirla') on conflict do nothing;
insert into voce (testo) values ('Apre la barella partendo dai piedi e poi dalla testa') on conflict do nothing;
insert into voce (testo) values ('Porta una valva al lato opposto senza passare sopra al paziente') on conflict do nothing;
insert into voce (testo) values ('Posiziona la prima valva sotto al paziente') on conflict do nothing;
insert into voce (testo) values ('Posiziona la seconda valva sotto al paziente senza urtare la testa') on conflict do nothing;
insert into voce (testo) values ('Chiude la barella prima dalla testa e poi dai piedi') on conflict do nothing;
insert into voce (testo) values ('Verifica la corretta chiusura della barella alla testa e ai piedi') on conflict do nothing;
insert into voce (testo) values ('Applica le cinture toraciche a X (1sx-3dx e 1dx-3sx)') on conflict do nothing;
insert into voce (testo) values ('Applica la cintura al bacino (3 con 3)') on conflict do nothing;
insert into voce (testo) values ('Applica la cintura ai piedi (otto)') on conflict do nothing;
insert into voce (testo) values ('Monta la cintura H (dopo l''ultima cintura dei piedi)') on conflict do nothing;
insert into voce (testo) values ('Verifica la posizione di tutte le cinture') on conflict do nothing;
insert into voce (testo) values ('Coordina il posizionamento dei soccorritori') on conflict do nothing;
insert into voce (testo) values ('Esegue la prova di sollevamento in modo sincrono con l''altro operatore') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, 'Valutazione tecnica', (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Mantiene sempre il capo (il soccorritore di testa non lascia la presa fino al montaggio della cintura H)'),
  (2, 'Posiziona il cuscino e la base fermacapo sotto la testa'),
  (3, 'Monta i fermacapi con frontale e mentoniera'),
  (4, 'Posiziona la barella di fianco al paziente'),
  (5, 'Prende la misura corretta della barella (due soccorritori)'),
  (6, 'Allontana la barella dal paziente prima di aprirla'),
  (7, 'Apre la barella partendo dai piedi e poi dalla testa'),
  (8, 'Porta una valva al lato opposto senza passare sopra al paziente'),
  (9, 'Posiziona la prima valva sotto al paziente'),
  (10, 'Posiziona la seconda valva sotto al paziente senza urtare la testa'),
  (11, 'Chiude la barella prima dalla testa e poi dai piedi'),
  (12, 'Verifica la corretta chiusura della barella alla testa e ai piedi'),
  (13, 'Applica le cinture toraciche a X (1sx-3dx e 1dx-3sx)'),
  (14, 'Applica la cintura al bacino (3 con 3)'),
  (15, 'Applica la cintura ai piedi (otto)'),
  (16, 'Monta la cintura H (dopo l''ultima cintura dei piedi)'),
  (17, 'Verifica la posizione di tutte le cinture'),
  (18, 'Coordina il posizionamento dei soccorritori'),
  (19, 'Esegue la prova di sollevamento in modo sincrono con l''altro operatore')
) as t(n, testo)
where p.codice='skill-scoop-trasporto' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie) values ('skill-scoop-semiverticale', 'Skill – Barella Scoop (cinghiaggio da semi-verticalizzazione)', 'SCV', 'Esame TSSA', 'Barella Scoop, cinghiaggio da semi-verticalizzazione. Minimo 10 voci, una per gesto indipendente; fasce automatiche. Errori gravi: passare sopra al paziente; non assicurare il paziente al presidio; lasciare il capo prima del montaggio della cintura H.', '{skill,megacode}') on conflict (codice) do nothing;
insert into voce (testo) values ('Mantiene sempre il capo (il soccorritore di testa non lascia la presa fino al montaggio della cintura H)') on conflict do nothing;
insert into voce (testo) values ('Posiziona il cuscino e la base fermacapo sotto la testa') on conflict do nothing;
insert into voce (testo) values ('Monta i fermacapi con frontale e mentoniera') on conflict do nothing;
insert into voce (testo) values ('Posiziona la barella di fianco al paziente') on conflict do nothing;
insert into voce (testo) values ('Prende la misura corretta della barella (due soccorritori)') on conflict do nothing;
insert into voce (testo) values ('Allontana la barella dal paziente prima di aprirla') on conflict do nothing;
insert into voce (testo) values ('Apre la barella partendo dai piedi e poi dalla testa') on conflict do nothing;
insert into voce (testo) values ('Porta una valva al lato opposto senza passare sopra al paziente') on conflict do nothing;
insert into voce (testo) values ('Posiziona la prima valva sotto al paziente') on conflict do nothing;
insert into voce (testo) values ('Posiziona la seconda valva sotto al paziente senza urtare la testa') on conflict do nothing;
insert into voce (testo) values ('Chiude la barella prima dalla testa e poi dai piedi') on conflict do nothing;
insert into voce (testo) values ('Verifica la corretta chiusura della barella alla testa e ai piedi') on conflict do nothing;
insert into voce (testo) values ('Applica la cintura toracica sottoascellare (1 con 1)') on conflict do nothing;
insert into voce (testo) values ('Applica le cinture inguinali a imbragatura (2 con 2, da entrambi i lati)') on conflict do nothing;
insert into voce (testo) values ('Applica la cintura ai piedi (otto)') on conflict do nothing;
insert into voce (testo) values ('Monta la cintura H (dopo l''ultima cintura dei piedi)') on conflict do nothing;
insert into voce (testo) values ('Verifica la posizione di tutte le cinture') on conflict do nothing;
insert into voce (testo) values ('Coordina il posizionamento dei soccorritori') on conflict do nothing;
insert into voce (testo) values ('Esegue la prova di sollevamento in modo sincrono con l''altro operatore') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, 'Valutazione tecnica', (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Mantiene sempre il capo (il soccorritore di testa non lascia la presa fino al montaggio della cintura H)'),
  (2, 'Posiziona il cuscino e la base fermacapo sotto la testa'),
  (3, 'Monta i fermacapi con frontale e mentoniera'),
  (4, 'Posiziona la barella di fianco al paziente'),
  (5, 'Prende la misura corretta della barella (due soccorritori)'),
  (6, 'Allontana la barella dal paziente prima di aprirla'),
  (7, 'Apre la barella partendo dai piedi e poi dalla testa'),
  (8, 'Porta una valva al lato opposto senza passare sopra al paziente'),
  (9, 'Posiziona la prima valva sotto al paziente'),
  (10, 'Posiziona la seconda valva sotto al paziente senza urtare la testa'),
  (11, 'Chiude la barella prima dalla testa e poi dai piedi'),
  (12, 'Verifica la corretta chiusura della barella alla testa e ai piedi'),
  (13, 'Applica la cintura toracica sottoascellare (1 con 1)'),
  (14, 'Applica le cinture inguinali a imbragatura (2 con 2, da entrambi i lati)'),
  (15, 'Applica la cintura ai piedi (otto)'),
  (16, 'Monta la cintura H (dopo l''ultima cintura dei piedi)'),
  (17, 'Verifica la posizione di tutte le cinture'),
  (18, 'Coordina il posizionamento dei soccorritori'),
  (19, 'Esegue la prova di sollevamento in modo sincrono con l''altro operatore')
) as t(n, testo)
where p.codice='skill-scoop-semiverticale' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);

-- 047-errori-gravi-skill
-- Errori gravi di una scheda (skill): elenco stampato nel riquadro "Sono errori gravi"
alter table patologia add column if not exists errori_gravi text[] not null default '{}';
update patologia set errori_gravi = '{"Non mantenere l''immobilizzazione manuale della testa","Palpazione di addome e bacino","Mancata sequenza ABCD"}' where codice in ('esame-ptc','esame-valutazione') and errori_gravi = '{}';
update patologia set errori_gravi = '{"Passare sopra al paziente","Non assicurare il paziente al presidio","Montaggio B-Lock dopo il posizionamento su barella"}' where codice = 'esame-scoop' and errori_gravi = '{}';
update patologia set errori_gravi = '{"Passare sopra al paziente","Non assicurare il paziente al presidio","Lasciare il capo prima del montaggio della cintura H"}' where codice in ('skill-scoop-trasporto','skill-scoop-semiverticale') and errori_gravi = '{}';

-- 048-schede-composte
-- Schede composte: una scheda (es. Valutazione) può incorporare altre skill, che diventano blocchi della scheda di scena.
-- Ogni blocco ha il proprio punteggio, le proprie fasce e i propri errori gravi; i suoi punti NON entrano nei totali della composta.
create table if not exists patologia_skill (
  patologia_id uuid not null references patologia(id) on delete cascade,
  dopo_ordine  int  not null,                                  -- la skill si apre subito dopo questa voce della composta
  skill_id     uuid not null references patologia(id) on delete restrict,
  primary key (patologia_id, skill_id),
  check (patologia_id <> skill_id)
);
alter table scena_scheda_voce add column if not exists blocco_id uuid;     -- patologia della skill incorporata (null = voce della scheda stessa)
alter table scena_scheda_voce add column if not exists blocco_nome text;

create or replace view v_punti_voce as
select r.compilazione_id, r.voce_id, c.squadra_id, c.scheda_id, v.is_sep,
       case r.livello when 'MB' then v.mb when 'BE' then v.be when 'SU' then v.su
                      when 'IN' then v."in" when 'NE' then v.ne end as punti,
       coalesce(greatest(v.mb, v.be, v.su, v."in", v.ne), 0) as punti_max
from risposta r
join compilazione c on c.id = r.compilazione_id
join scena_scheda_voce v on v.id = r.voce_id
where r.livello is not null and v.blocco_id is null;

create or replace view v_massimi_evento as
select sc.evento_id,
  sum(greatest(v.mb, v.be, v.su, v."in", v.ne))                         as max_totale,
  sum(greatest(v.mb, v.be, v.su, v."in", v.ne)) filter (where v.is_sep) as max_sep
from scena sc
join scena_scheda s on s.scena_id = sc.id
join scena_scheda_voce v on v.scheda_id = s.id
where v.blocco_id is null
group by sc.evento_id;

-- 049-canovacci-megacode
-- Canovacci: oltre a Gara e Olimpiadi, la descrizione di uno scenario di Mega Code
alter table canovaccio drop constraint if exists canovaccio_versione_check;
alter table canovaccio add constraint canovaccio_versione_check check (versione in ('gara','olimpiadi','megacode'));

-- 050-skill-solo-formazione
-- Le skill (schede d'esame TSSA e Scoop) si usano solo nei Mega Code e negli esami: fuori da gare, olimpiadi e allenamenti
update patologia set tipologie = '{skill}' where categoria = 'Esame TSSA' or codice like 'skill-scoop-%';

-- 051-istruttori-valutano
-- Nei corsi e nei Mega Code valutano gli istruttori/formatori: serve l'area valutazione
update ruolo set aree = array_append(aree, 'valutazione') where codice = 'istruttore' and not ('valutazione' = any(aree));

-- 052-ruoli-come-qualifiche
-- Le qualifiche di formazione e di scena hanno un ruolo con lo stesso codice; la qualifica "discente TSSA" è solo un'etichetta
insert into ruolo (codice, nome, sistema, aree) values
  ('capo_monitore',  'Capo monitore',  false, '{formazione_esame,esami,valutazione}'),
  ('formatore_ms',   'Formatore MS',   false, '{formazione_esame,esami,valutazione}'),
  ('formatore_tssa', 'Formatore TSSA', false, '{formazione_esame,esami,valutazione}'),
  ('trainer_ms',     'Trainer MS',     false, '{formazione_esame,esami,valutazione}'),
  ('trainer_tssa',   'Trainer TSSA',   false, '{formazione_esame,esami,valutazione}'),
  ('istruttore_du',  'Istruttore DU',  false, '{formazione_esame,esami,valutazione}'),
  ('simulatore',     'Simulatore',     false, '{}'),
  ('truccatore',     'Truccatore',     false, '{}')
on conflict (codice) do nothing;
update ruolo set aree = array_append(aree, 'valutazione') where codice = 'monitore' and not ('valutazione' = any(aree));
-- «Manovre salvavita» diventa «Trainer MS»
update utente set ruolo = 'trainer_ms' where ruolo = 'manovre_salvavita';
insert into utente_ruolo_extra select utente_id, 'trainer_ms' from utente_ruolo_extra where ruolo = 'manovre_salvavita' on conflict do nothing;
delete from utente_ruolo_extra where ruolo = 'manovre_salvavita';
delete from ruolo where codice = 'manovre_salvavita';
insert into qualifica (codice, nome, ambito, sistema) values ('discente_tssa', 'Discente TSSA', null, true) on conflict do nothing;
-- chi ha già una qualifica con ruolo omonimo e un accesso riceve il ruolo (aggiuntivo)
insert into utente_ruolo_extra
  select distinct p.utente_id, pq.qualifica from persona_qualifica pq
  join partecipante p on p.id = pq.partecipante_id join utente u on u.id = p.utente_id join ruolo r on r.codice = pq.qualifica
  where u.ruolo <> pq.qualifica on conflict do nothing;

-- 053-via-istruttore-generico
-- Il ruolo generico «Istruttore» era un'impostazione iniziale sbagliata: chi lo aveva passa a «Istruttore DU» (stessi permessi)
update utente set ruolo = 'istruttore_du' where ruolo = 'istruttore';
insert into utente_ruolo_extra select utente_id, 'istruttore_du' from utente_ruolo_extra where ruolo = 'istruttore' on conflict do nothing;
delete from utente_ruolo_extra where ruolo = 'istruttore';
delete from ruolo where codice = 'istruttore';

-- 054-skill-scenari-megacode
-- Nuove skill (collare, pronosupinazione, casco, sedia, barella Scoop 2020, XT) e schede dei 4 scenari Mega Code, con le skill incorporate nelle schede.
-- Le fasce di giudizio sono automatiche (75/80/85/95%).
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie, errori_gravi) values ('skill-02-collare', 'Skill 02 – Collare cervicale monovalva', 'COL', 'Esame TSSA', 'Mod. SKILL 02 · TSSA/01. Collare cervicale monovalva. Fasce automatiche.', '{skill}', '{"Non verificare la posizione neutra","Non garantire l''allineamento del rachide","Posizionare un collare di misura sbagliata","Muovere il paziente durante la manovra"}') on conflict (codice) do nothing;
insert into voce (testo) values ('Si approccia frontalmente') on conflict do nothing;
insert into voce (testo) values ('Immobilizza correttamente la testa') on conflict do nothing;
insert into voce (testo) values ('Fa immobilizzare la testa al secondo operatore') on conflict do nothing;
insert into voce (testo) values ('Fa allineare il rachide in posizione neutra') on conflict do nothing;
insert into voce (testo) values ('Scopre il collo e rimuove eventuali monili') on conflict do nothing;
insert into voce (testo) values ('Verifica l''allineamento della trachea e le giugulari') on conflict do nothing;
insert into voce (testo) values ('Prende correttamente la misura del presidio') on conflict do nothing;
insert into voce (testo) values ('Infila la parte posteriore dietro al collo del paziente') on conflict do nothing;
insert into voce (testo) values ('Posiziona la parte frontale del collare') on conflict do nothing;
insert into voce (testo) values ('Chiude correttamente il collare') on conflict do nothing;
insert into voce (testo) values ('Verifica il corretto posizionamento del collare cervicale') on conflict do nothing;
insert into voce (testo) values ('Verifica il collo e l''apertura della bocca') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, t.sez, (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Valutazione tecnica', 'Si approccia frontalmente'),
  (2, 'Valutazione tecnica', 'Immobilizza correttamente la testa'),
  (3, 'Valutazione tecnica', 'Fa immobilizzare la testa al secondo operatore'),
  (4, 'Valutazione tecnica', 'Fa allineare il rachide in posizione neutra'),
  (5, 'Valutazione tecnica', 'Scopre il collo e rimuove eventuali monili'),
  (6, 'Valutazione tecnica', 'Verifica l''allineamento della trachea e le giugulari'),
  (7, 'Valutazione tecnica', 'Prende correttamente la misura del presidio'),
  (8, 'Valutazione tecnica', 'Infila la parte posteriore dietro al collo del paziente'),
  (9, 'Valutazione tecnica', 'Posiziona la parte frontale del collare'),
  (10, 'Valutazione tecnica', 'Chiude correttamente il collare'),
  (11, 'Valutazione tecnica', 'Verifica il corretto posizionamento del collare cervicale'),
  (12, 'Valutazione tecnica', 'Verifica il collo e l''apertura della bocca')
) as t(n, sez, testo) where p.codice='skill-02-collare' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie, errori_gravi) values ('skill-05-pronosupinazione', 'Skill 05 – Pronosupinazione su tavola spinale', 'PSP', 'Esame TSSA', 'Mod. SKILL 05 · TSSA/01. Pronosupinazione su tavola spinale. Fasce automatiche.', '{skill}', '{"Eseguire la rotazione in maniera non coordinata","Non prendere la testa dopo la manovra per permettere il posizionamento dell''altro soccorritore"}') on conflict (codice) do nothing;
insert into voce (testo) values ('Fa posizionare un soccorritore per bloccare la testa') on conflict do nothing;
insert into voce (testo) values ('Allinea gli arti') on conflict do nothing;
insert into voce (testo) values ('Posiziona la tavola spinale tra paziente e soccorritori') on conflict do nothing;
insert into voce (testo) values ('Si posiziona all''altezza del busto del paziente') on conflict do nothing;
insert into voce (testo) values ('Fa posizionare il terzo soccorritore alle gambe') on conflict do nothing;
insert into voce (testo) values ('Fa posizionare le mani al soccorritore ai piedi (gamba-fianco)') on conflict do nothing;
insert into voce (testo) values ('Posiziona le mani sul paziente (spalla-bacino)') on conflict do nothing;
insert into voce (testo) values ('Esegue la rotazione del paziente con il coordinamento del soccorritore in testa') on conflict do nothing;
insert into voce (testo) values ('Si affretta a immobilizzare la testa') on conflict do nothing;
insert into voce (testo) values ('Lascia che il soccorritore di testa riprenda l''immobilizzazione del capo') on conflict do nothing;
insert into voce (testo) values ('Coordina eventuale correzione del posizionamento') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, t.sez, (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Valutazione tecnica', 'Fa posizionare un soccorritore per bloccare la testa'),
  (2, 'Valutazione tecnica', 'Allinea gli arti'),
  (3, 'Valutazione tecnica', 'Posiziona la tavola spinale tra paziente e soccorritori'),
  (4, 'Valutazione tecnica', 'Si posiziona all''altezza del busto del paziente'),
  (5, 'Valutazione tecnica', 'Fa posizionare il terzo soccorritore alle gambe'),
  (6, 'Valutazione tecnica', 'Fa posizionare le mani al soccorritore ai piedi (gamba-fianco)'),
  (7, 'Valutazione tecnica', 'Posiziona le mani sul paziente (spalla-bacino)'),
  (8, 'Valutazione tecnica', 'Esegue la rotazione del paziente con il coordinamento del soccorritore in testa'),
  (9, 'Valutazione tecnica', 'Si affretta a immobilizzare la testa'),
  (10, 'Valutazione tecnica', 'Lascia che il soccorritore di testa riprenda l''immobilizzazione del capo'),
  (11, 'Valutazione tecnica', 'Coordina eventuale correzione del posizionamento')
) as t(n, sez, testo) where p.codice='skill-05-pronosupinazione' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie, errori_gravi) values ('skill-10-casco', 'Skill 10 – Estrazione del casco', 'CAS', 'Esame TSSA', 'Mod. SKILL 10 · TSSA/01. Estrazione del casco. Fasce automatiche.', '{skill}', '{"Non garantire l''immobilizzazione della testa"}') on conflict (codice) do nothing;
insert into voce (testo) values ('Si approccia frontalmente al paziente') on conflict do nothing;
insert into voce (testo) values ('Immobilizza il capo') on conflict do nothing;
insert into voce (testo) values ('Fa bloccare la testa dal secondo operatore (dietro)') on conflict do nothing;
insert into voce (testo) values ('Allinea il paziente ed effettua l''eventuale pronosupinazione (con secondo operatore)') on conflict do nothing;
insert into voce (testo) values ('Apre la visiera, rimuove eventuali occhiali e slaccia il casco') on conflict do nothing;
insert into voce (testo) values ('Immobilizza correttamente la testa per liberare l''altro operatore') on conflict do nothing;
insert into voce (testo) values ('Fa eseguire correttamente la prima parte dell''estrazione del casco fino a vedere il naso') on conflict do nothing;
insert into voce (testo) values ('Fa completare la rimozione del casco mantenendo la testa') on conflict do nothing;
insert into voce (testo) values ('Allinea la testa e la fa accompagnare a terra') on conflict do nothing;
insert into voce (testo) values ('Posiziona il collare cervicale') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, t.sez, (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Valutazione tecnica', 'Si approccia frontalmente al paziente'),
  (2, 'Valutazione tecnica', 'Immobilizza il capo'),
  (3, 'Valutazione tecnica', 'Fa bloccare la testa dal secondo operatore (dietro)'),
  (4, 'Valutazione tecnica', 'Allinea il paziente ed effettua l''eventuale pronosupinazione (con secondo operatore)'),
  (5, 'Valutazione tecnica', 'Apre la visiera, rimuove eventuali occhiali e slaccia il casco'),
  (6, 'Valutazione tecnica', 'Immobilizza correttamente la testa per liberare l''altro operatore'),
  (7, 'Valutazione tecnica', 'Fa eseguire correttamente la prima parte dell''estrazione del casco fino a vedere il naso'),
  (8, 'Valutazione tecnica', 'Fa completare la rimozione del casco mantenendo la testa'),
  (9, 'Valutazione tecnica', 'Allinea la testa e la fa accompagnare a terra'),
  (10, 'Valutazione tecnica', 'Posiziona il collare cervicale')
) as t(n, sez, testo) where p.codice='skill-10-casco' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie, errori_gravi) values ('skill-12-sedia-portantina', 'Skill 12 – Sedia portantina', 'SED', 'Esame TSSA', 'Mod. SKILL 12 · TSSA/01. Sedia portantina. Fasce automatiche.', '{skill}', '{"Non assicurare il corretto bloccaggio di tutte le componenti","Non bloccare le ruote","Non allacciare correttamente le cinture"}') on conflict (codice) do nothing;
insert into voce (testo) values ('Apre il presidio assicurando il corretto bloccaggio di tutte le componenti') on conflict do nothing;
insert into voce (testo) values ('Slaccia le cinture') on conflict do nothing;
insert into voce (testo) values ('Si assicura del corretto bloccaggio delle ruote') on conflict do nothing;
insert into voce (testo) values ('Posiziona il presidio in maniera sicura per la successiva movimentazione del paziente') on conflict do nothing;
insert into voce (testo) values ('Fa posizionare il secondo operatore alle gambe del paziente') on conflict do nothing;
insert into voce (testo) values ('Prende il paziente sotto le ascelle') on conflict do nothing;
insert into voce (testo) values ('Mantiene le braccia del paziente') on conflict do nothing;
insert into voce (testo) values ('Si coordina col secondo operatore per lo spostamento') on conflict do nothing;
insert into voce (testo) values ('Sposta il paziente sulla sedia') on conflict do nothing;
insert into voce (testo) values ('Allaccia le cinture della sedia') on conflict do nothing;
insert into voce (testo) values ('Garantisce la protezione termica') on conflict do nothing;
insert into voce (testo) values ('Verifica la giusta tensione della cintura toracica') on conflict do nothing;
insert into voce (testo) values ('Estrae le maniglie di trasporto') on conflict do nothing;
insert into voce (testo) values ('Movimenta correttamente il presidio (scale o terreno accidentato)') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, t.sez, (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Valutazione tecnica', 'Apre il presidio assicurando il corretto bloccaggio di tutte le componenti'),
  (2, 'Valutazione tecnica', 'Slaccia le cinture'),
  (3, 'Valutazione tecnica', 'Si assicura del corretto bloccaggio delle ruote'),
  (4, 'Valutazione tecnica', 'Posiziona il presidio in maniera sicura per la successiva movimentazione del paziente'),
  (5, 'Valutazione tecnica', 'Fa posizionare il secondo operatore alle gambe del paziente'),
  (6, 'Valutazione tecnica', 'Prende il paziente sotto le ascelle'),
  (7, 'Valutazione tecnica', 'Mantiene le braccia del paziente'),
  (8, 'Valutazione tecnica', 'Si coordina col secondo operatore per lo spostamento'),
  (9, 'Valutazione tecnica', 'Sposta il paziente sulla sedia'),
  (10, 'Valutazione tecnica', 'Allaccia le cinture della sedia'),
  (11, 'Valutazione tecnica', 'Garantisce la protezione termica'),
  (12, 'Valutazione tecnica', 'Verifica la giusta tensione della cintura toracica'),
  (13, 'Valutazione tecnica', 'Estrae le maniglie di trasporto'),
  (14, 'Valutazione tecnica', 'Movimenta correttamente il presidio (scale o terreno accidentato)')
) as t(n, sez, testo) where p.codice='skill-12-sedia-portantina' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie, errori_gravi) values ('skill-14-scoop-2020', 'Skill 14 – Barella Scoop (ver. 2020)', 'SC2', 'Esame TSSA', 'Mod. SKILL 14 · TSSA/01 (ver. 28/01/2020). Barella Scoop. Fasce automatiche.', '{skill}', '{"Passare sopra al paziente","Non assicurare il paziente al presidio","Utilizzare blocchi fermacapo non idonei"}') on conflict (codice) do nothing;
insert into voce (testo) values ('Allinea il paziente') on conflict do nothing;
insert into voce (testo) values ('Posiziona la base fermacapo sotto la testa del paziente') on conflict do nothing;
insert into voce (testo) values ('Applica i blocchi fermacapo e le fasce frontale e mentoniera') on conflict do nothing;
insert into voce (testo) values ('Pone la scoop a lato del paziente e prende correttamente la misura') on conflict do nothing;
insert into voce (testo) values ('Apre la barella') on conflict do nothing;
insert into voce (testo) values ('Sposta una valva al lato opposto senza passare sopra al paziente') on conflict do nothing;
insert into voce (testo) values ('Posiziona le due valve sotto al paziente senza sollevarlo') on conflict do nothing;
insert into voce (testo) values ('Verifica la corretta chiusura della barella alla testa e ai piedi') on conflict do nothing;
insert into voce (testo) values ('Applica correttamente le 4 cinghie (immobilizzazione: incrocio sul torace, bacino e piedi; semiverticalizzazione: torace sotto il cavo ascellare, inguinali, piedi)') on conflict do nothing;
insert into voce (testo) values ('Applica la fascia velcro ad H') on conflict do nothing;
insert into voce (testo) values ('Afferra correttamente la barella e assume la posizione più idonea al sollevamento') on conflict do nothing;
insert into voce (testo) values ('Solleva la barella in modo sincrono con l''altro operatore') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, t.sez, (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Valutazione tecnica', 'Allinea il paziente'),
  (2, 'Valutazione tecnica', 'Posiziona la base fermacapo sotto la testa del paziente'),
  (3, 'Valutazione tecnica', 'Applica i blocchi fermacapo e le fasce frontale e mentoniera'),
  (4, 'Valutazione tecnica', 'Pone la scoop a lato del paziente e prende correttamente la misura'),
  (5, 'Valutazione tecnica', 'Apre la barella'),
  (6, 'Valutazione tecnica', 'Sposta una valva al lato opposto senza passare sopra al paziente'),
  (7, 'Valutazione tecnica', 'Posiziona le due valve sotto al paziente senza sollevarlo'),
  (8, 'Valutazione tecnica', 'Verifica la corretta chiusura della barella alla testa e ai piedi'),
  (9, 'Valutazione tecnica', 'Applica correttamente le 4 cinghie (immobilizzazione: incrocio sul torace, bacino e piedi; semiverticalizzazione: torace sotto il cavo ascellare, inguinali, piedi)'),
  (10, 'Valutazione tecnica', 'Applica la fascia velcro ad H'),
  (11, 'Valutazione tecnica', 'Garantisce la protezione termica'),
  (12, 'Valutazione tecnica', 'Afferra correttamente la barella e assume la posizione più idonea al sollevamento'),
  (13, 'Valutazione tecnica', 'Solleva la barella in modo sincrono con l''altro operatore')
) as t(n, sez, testo) where p.codice='skill-14-scoop-2020' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie, errori_gravi) values ('skill-15-xt', 'Skill 15 – Estricatore XT (estricazione cautelativa)', 'XTC', 'Esame TSSA', 'Mod. SKILL 15 · TSSA/01. Dispositivo di estricazione XT, estricazione cautelativa. Fasce automatiche.', '{skill}', '{"Non garantire l''immobilizzazione del rachide","Muovere eccessivamente il paziente durante la manovra","Non garantire il corretto fissaggio delle cinghie"}') on conflict (codice) do nothing;
insert into voce (testo) values ('Immobilizza frontalmente la testa') on conflict do nothing;
insert into voce (testo) values ('Verifica che il secondo operatore mantenga l''immobilizzazione da dietro') on conflict do nothing;
insert into voce (testo) values ('Posiziona correttamente il collare cervicale') on conflict do nothing;
insert into voce (testo) values ('Sposta il paziente in avanti bloccando testa e collo, lasciando dietro lo spazio per l''estricatore') on conflict do nothing;
insert into voce (testo) values ('Inserisce l''estricatore XT dietro al paziente in modo centrato, con cinghie e maniglie disposte lateralmente e pronte all''uso') on conflict do nothing;
insert into voce (testo) values ('Riposiziona il paziente sull''estricatore') on conflict do nothing;
insert into voce (testo) values ('Applica il triangolo fermacapo sopra le sopracciglia del paziente') on conflict do nothing;
insert into voce (testo) values ('Posiziona (entrambi gli operatori) le cinghie toraciche (gialla e rossa) incrociate, regola la tensione e lascia libere le maniglie rosse sopra le spalle') on conflict do nothing;
insert into voce (testo) values ('Posiziona (entrambi gli operatori) le cinghie inguinali (nera e verde), ognuna sullo stesso lato, evitando compressioni') on conflict do nothing;
insert into voce (testo) values ('Posiziona la fascia rossa per il fissaggio definitivo del rachide cervicale') on conflict do nothing;
insert into voce (testo) values ('Si assicura, assieme all''altro operatore, di aver applicato e regolato tutti i sistemi di fissaggio') on conflict do nothing;
insert into voce (testo) values ('Afferra correttamente le maniglie rosse di sollevamento e trasporto') on conflict do nothing;
insert into voce (testo) values ('Invita il paziente a mantenere le braccia sul petto') on conflict do nothing;
insert into voce (testo) values ('Completa l''estricazione coordinandosi con gli altri operatori, posizionando il paziente sul presidio scelto (spinale o scoop)') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, t.sez, (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Valutazione tecnica', 'Immobilizza frontalmente la testa'),
  (2, 'Valutazione tecnica', 'Verifica che il secondo operatore mantenga l''immobilizzazione da dietro'),
  (3, 'Valutazione tecnica', 'Posiziona correttamente il collare cervicale'),
  (4, 'Valutazione tecnica', 'Sposta il paziente in avanti bloccando testa e collo, lasciando dietro lo spazio per l''estricatore'),
  (5, 'Valutazione tecnica', 'Inserisce l''estricatore XT dietro al paziente in modo centrato, con cinghie e maniglie disposte lateralmente e pronte all''uso'),
  (6, 'Valutazione tecnica', 'Riposiziona il paziente sull''estricatore'),
  (7, 'Valutazione tecnica', 'Applica il triangolo fermacapo sopra le sopracciglia del paziente'),
  (8, 'Valutazione tecnica', 'Posiziona (entrambi gli operatori) le cinghie toraciche (gialla e rossa) incrociate, regola la tensione e lascia libere le maniglie rosse sopra le spalle'),
  (9, 'Valutazione tecnica', 'Posiziona (entrambi gli operatori) le cinghie inguinali (nera e verde), ognuna sullo stesso lato, evitando compressioni'),
  (10, 'Valutazione tecnica', 'Posiziona la fascia rossa per il fissaggio definitivo del rachide cervicale'),
  (11, 'Valutazione tecnica', 'Si assicura, assieme all''altro operatore, di aver applicato e regolato tutti i sistemi di fissaggio'),
  (12, 'Valutazione tecnica', 'Afferra correttamente le maniglie rosse di sollevamento e trasporto'),
  (13, 'Valutazione tecnica', 'Invita il paziente a mantenere le braccia sul petto'),
  (14, 'Valutazione tecnica', 'Completa l''estricazione coordinandosi con gli altri operatori, posizionando il paziente sul presidio scelto (spinale o scoop)')
) as t(n, sez, testo) where p.codice='skill-15-xt' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie, errori_gravi) values ('mc-scenario-1-spinale', 'Mega Code – Scenario trauma 1: infortunio domestico', 'MC1', 'Mega Code', 'Pronosupinazione su tavola spinale. Scheda di valutazione per fasi (PHTC).', '{megacode}', '{}') on conflict (codice) do nothing;
insert into voce (testo) values ('Assegna ruoli e compiti') on conflict do nothing;
insert into voce (testo) values ('Indossa presidi di protezione individuali') on conflict do nothing;
insert into voce (testo) values ('Controlla la presenza di pericoli') on conflict do nothing;
insert into voce (testo) values ('Sicurezza') on conflict do nothing;
insert into voce (testo) values ('Chiede una descrizione della scena') on conflict do nothing;
insert into voce (testo) values ('«Colpo d''occhio»') on conflict do nothing;
insert into voce (testo) values ('Dinamica dell''evento') on conflict do nothing;
insert into voce (testo) values ('Approccio frontale, immobilizza manualmente il rachide cervicale') on conflict do nothing;
insert into voce (testo) values ('Si qualifica come soccorritore') on conflict do nothing;
insert into voce (testo) values ('Verifica pervietà delle vie aeree') on conflict do nothing;
insert into voce (testo) values ('Fa posizionare il collare cervicale') on conflict do nothing;
insert into voce (testo) values ('Fa mettere maschera O2 ad alti flussi se necessario') on conflict do nothing;
insert into voce (testo) values ('Osserva meccanica respiratoria ed espansione toracica simmetrica, uso muscoli accessori') on conflict do nothing;
insert into voce (testo) values ('Palpa delicatamente il torace') on conflict do nothing;
insert into voce (testo) values ('Ascolta rumori respiratori') on conflict do nothing;
insert into voce (testo) values ('Conta atti respiratori') on conflict do nothing;
insert into voce (testo) values ('Saturimetria') on conflict do nothing;
insert into voce (testo) values ('Osserva se emorragie esterne') on conflict do nothing;
insert into voce (testo) values ('Rileva polso radiale') on conflict do nothing;
insert into voce (testo) values ('Conta FC') on conflict do nothing;
insert into voce (testo) values ('Valuta cute e temperatura') on conflict do nothing;
insert into voce (testo) values ('Rileva PA') on conflict do nothing;
insert into voce (testo) values ('Valuta secondo AVPU') on conflict do nothing;
insert into voce (testo) values ('Pone domande idonee') on conflict do nothing;
insert into voce (testo) values ('Valuta sensibilità e motilità') on conflict do nothing;
insert into voce (testo) values ('Non spoglia completamente il paziente ma espone gli arti con sospette fratture e le zone da analizzare') on conflict do nothing;
insert into voce (testo) values ('Protezione termica') on conflict do nothing;
insert into voce (testo) values ('SAMPLE') on conflict do nothing;
insert into voce (testo) values ('OPQRST') on conflict do nothing;
insert into voce (testo) values ('Conferma dinamica') on conflict do nothing;
insert into voce (testo) values ('Stato di coscienza') on conflict do nothing;
insert into voce (testo) values ('Parametri rilevati') on conflict do nothing;
insert into voce (testo) values ('Lesioni rilevate') on conflict do nothing;
insert into voce (testo) values ('Patologie pregresse') on conflict do nothing;
insert into voce (testo) values ('Manovre eseguite') on conflict do nothing;
insert into voce (testo) values ('Rivalutazione ABCDE e monitoraggio parametri vitali') on conflict do nothing;
insert into voce (testo) values ('Relazione adeguata con il paziente') on conflict do nothing;
insert into voce (testo) values ('Utilizzo di presidi adeguati per il trasporto') on conflict do nothing;
insert into voce (testo) values ('Identifica gli errori') on conflict do nothing;
insert into voce (testo) values ('Fluidità dell''esecuzione') on conflict do nothing;
insert into voce (testo) values ('Coordinamento dell''équipe') on conflict do nothing;
insert into voce (testo) values ('Capacità di leader') on conflict do nothing;
insert into voce (testo) values ('Comunicazione efficace') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, t.sez, (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Anticipazione', 'Assegna ruoli e compiti'),
  (2, 'Autoprotezione', 'Indossa presidi di protezione individuali'),
  (3, 'Autoprotezione', 'Controlla la presenza di pericoli'),
  (4, 'Sicurezza, dinamica e quick look', 'Sicurezza'),
  (5, 'Sicurezza, dinamica e quick look', 'Chiede una descrizione della scena'),
  (6, 'Sicurezza, dinamica e quick look', '«Colpo d''occhio»'),
  (7, 'Sicurezza, dinamica e quick look', 'Dinamica dell''evento'),
  (8, 'A · Vie aeree', 'Approccio frontale, immobilizza manualmente il rachide cervicale'),
  (9, 'A · Vie aeree', 'Si qualifica come soccorritore'),
  (10, 'A · Vie aeree', 'Verifica pervietà delle vie aeree'),
  (11, 'A · Vie aeree', 'Fa posizionare il collare cervicale'),
  (12, 'A · Vie aeree', 'Fa mettere maschera O2 ad alti flussi se necessario'),
  (13, 'B · Respiro', 'Osserva meccanica respiratoria ed espansione toracica simmetrica, uso muscoli accessori'),
  (14, 'B · Respiro', 'Palpa delicatamente il torace'),
  (15, 'B · Respiro', 'Ascolta rumori respiratori'),
  (16, 'B · Respiro', 'Conta atti respiratori'),
  (17, 'B · Respiro', 'Saturimetria'),
  (18, 'C · Circolo', 'Osserva se emorragie esterne'),
  (19, 'C · Circolo', 'Rileva polso radiale'),
  (20, 'C · Circolo', 'Conta FC'),
  (21, 'C · Circolo', 'Valuta cute e temperatura'),
  (22, 'C · Circolo', 'Rileva PA'),
  (23, 'D · Controllo neurologico', 'Valuta secondo AVPU'),
  (24, 'D · Controllo neurologico', 'Pone domande idonee'),
  (25, 'D · Controllo neurologico', 'Valuta sensibilità e motilità'),
  (26, 'E · Esame obiettivo testa-piedi', 'Non spoglia completamente il paziente ma espone gli arti con sospette fratture e le zone da analizzare'),
  (27, 'E · Esame obiettivo testa-piedi', 'Protezione termica'),
  (28, 'Valutazione secondaria e dolore', 'SAMPLE'),
  (29, 'Valutazione secondaria e dolore', 'OPQRST'),
  (30, 'Comunicazione alla CO', 'Conferma dinamica'),
  (31, 'Comunicazione alla CO', 'Stato di coscienza'),
  (32, 'Comunicazione alla CO', 'Parametri rilevati'),
  (33, 'Comunicazione alla CO', 'Lesioni rilevate'),
  (34, 'Comunicazione alla CO', 'Patologie pregresse'),
  (35, 'Comunicazione alla CO', 'Manovre eseguite'),
  (36, 'Rivalutazione', 'Rivalutazione ABCDE e monitoraggio parametri vitali'),
  (37, 'Rivalutazione', 'Relazione adeguata con il paziente'),
  (38, 'Rivalutazione', 'Utilizzo di presidi adeguati per il trasporto'),
  (39, 'Valutazione del soccorso (aggiuntiva)', 'Identifica gli errori'),
  (40, 'Valutazione del soccorso (aggiuntiva)', 'Fluidità dell''esecuzione'),
  (41, 'Valutazione del soccorso (aggiuntiva)', 'Coordinamento dell''équipe'),
  (42, 'Valutazione del soccorso (aggiuntiva)', 'Capacità di leader'),
  (43, 'Valutazione del soccorso (aggiuntiva)', 'Comunicazione efficace')
) as t(n, sez, testo) where p.codice='mc-scenario-1-spinale' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia_skill (patologia_id, dopo_ordine, skill_id) select p.id, 11, s.id from patologia p, patologia s where p.codice='mc-scenario-1-spinale' and s.codice='skill-02-collare' on conflict do nothing;
insert into patologia_skill (patologia_id, dopo_ordine, skill_id) select p.id, 27, s.id from patologia p, patologia s where p.codice='mc-scenario-1-spinale' and s.codice='skill-05-pronosupinazione' on conflict do nothing;
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie, errori_gravi) values ('mc-scenario-2-scoop', 'Mega Code – Scenario trauma 2: incidente in moto', 'MC2', 'Mega Code', 'Estrazione del casco, immobilizzazione su tavola Scoop. Scheda di valutazione per fasi (PHTC).', '{megacode}', '{}') on conflict (codice) do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, t.sez, (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Anticipazione', 'Assegna ruoli e compiti'),
  (2, 'Autoprotezione', 'Indossa presidi di protezione individuali'),
  (3, 'Autoprotezione', 'Controlla la presenza di pericoli'),
  (4, 'Sicurezza, dinamica e quick look', 'Sicurezza'),
  (5, 'Sicurezza, dinamica e quick look', 'Chiede una descrizione della scena'),
  (6, 'Sicurezza, dinamica e quick look', '«Colpo d''occhio»'),
  (7, 'Sicurezza, dinamica e quick look', 'Dinamica dell''evento'),
  (8, 'A · Vie aeree', 'Approccio frontale, immobilizza manualmente il rachide cervicale'),
  (9, 'A · Vie aeree', 'Si qualifica come soccorritore'),
  (10, 'A · Vie aeree', 'Verifica pervietà delle vie aeree'),
  (11, 'A · Vie aeree', 'Fa posizionare il collare cervicale'),
  (12, 'A · Vie aeree', 'Fa mettere maschera O2 ad alti flussi se necessario'),
  (13, 'B · Respiro', 'Osserva meccanica respiratoria ed espansione toracica simmetrica, uso muscoli accessori'),
  (14, 'B · Respiro', 'Palpa delicatamente il torace'),
  (15, 'B · Respiro', 'Ascolta rumori respiratori'),
  (16, 'B · Respiro', 'Conta atti respiratori'),
  (17, 'B · Respiro', 'Saturimetria'),
  (18, 'C · Circolo', 'Osserva se emorragie esterne'),
  (19, 'C · Circolo', 'Rileva polso radiale'),
  (20, 'C · Circolo', 'Conta FC'),
  (21, 'C · Circolo', 'Valuta cute e temperatura'),
  (22, 'C · Circolo', 'Rileva PA'),
  (23, 'D · Controllo neurologico', 'Valuta secondo AVPU'),
  (24, 'D · Controllo neurologico', 'Pone domande idonee'),
  (25, 'D · Controllo neurologico', 'Valuta sensibilità e motilità'),
  (26, 'E · Esame obiettivo testa-piedi', 'Non spoglia completamente il paziente ma espone gli arti con sospette fratture e le zone da analizzare'),
  (27, 'E · Esame obiettivo testa-piedi', 'Protezione termica'),
  (28, 'Valutazione secondaria e dolore', 'SAMPLE'),
  (29, 'Valutazione secondaria e dolore', 'OPQRST'),
  (30, 'Comunicazione alla CO', 'Conferma dinamica'),
  (31, 'Comunicazione alla CO', 'Stato di coscienza'),
  (32, 'Comunicazione alla CO', 'Parametri rilevati'),
  (33, 'Comunicazione alla CO', 'Lesioni rilevate'),
  (34, 'Comunicazione alla CO', 'Patologie pregresse'),
  (35, 'Comunicazione alla CO', 'Manovre eseguite'),
  (36, 'Rivalutazione', 'Rivalutazione ABCDE e monitoraggio parametri vitali'),
  (37, 'Rivalutazione', 'Relazione adeguata con il paziente'),
  (38, 'Rivalutazione', 'Utilizzo di presidi adeguati per il trasporto'),
  (39, 'Valutazione del soccorso (aggiuntiva)', 'Identifica gli errori'),
  (40, 'Valutazione del soccorso (aggiuntiva)', 'Fluidità dell''esecuzione'),
  (41, 'Valutazione del soccorso (aggiuntiva)', 'Coordinamento dell''équipe'),
  (42, 'Valutazione del soccorso (aggiuntiva)', 'Capacità di leader'),
  (43, 'Valutazione del soccorso (aggiuntiva)', 'Comunicazione efficace')
) as t(n, sez, testo) where p.codice='mc-scenario-2-scoop' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia_skill (patologia_id, dopo_ordine, skill_id) select p.id, 27, s.id from patologia p, patologia s where p.codice='mc-scenario-2-scoop' and s.codice='skill-10-casco' on conflict do nothing;
insert into patologia_skill (patologia_id, dopo_ordine, skill_id) select p.id, 27, s.id from patologia p, patologia s where p.codice='mc-scenario-2-scoop' and s.codice='skill-14-scoop-2020' on conflict do nothing;
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie, errori_gravi) values ('mc-scenario-3-xt', 'Mega Code – Scenario trauma 3: auto contro albero', 'MC3', 'Mega Code', 'Estricazione cautelativa con XT. Scheda di valutazione per fasi (PHTC).', '{megacode}', '{}') on conflict (codice) do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, t.sez, (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Anticipazione', 'Assegna ruoli e compiti'),
  (2, 'Autoprotezione', 'Indossa presidi di protezione individuali'),
  (3, 'Autoprotezione', 'Controlla la presenza di pericoli'),
  (4, 'Sicurezza, dinamica e quick look', 'Sicurezza'),
  (5, 'Sicurezza, dinamica e quick look', 'Chiede una descrizione della scena'),
  (6, 'Sicurezza, dinamica e quick look', '«Colpo d''occhio»'),
  (7, 'Sicurezza, dinamica e quick look', 'Dinamica dell''evento'),
  (8, 'A · Vie aeree', 'Approccio frontale, immobilizza manualmente il rachide cervicale'),
  (9, 'A · Vie aeree', 'Si qualifica come soccorritore'),
  (10, 'A · Vie aeree', 'Verifica pervietà delle vie aeree'),
  (11, 'A · Vie aeree', 'Fa posizionare il collare cervicale'),
  (12, 'A · Vie aeree', 'Fa mettere maschera O2 ad alti flussi se necessario'),
  (13, 'B · Respiro', 'Osserva meccanica respiratoria ed espansione toracica simmetrica, uso muscoli accessori'),
  (14, 'B · Respiro', 'Palpa delicatamente il torace'),
  (15, 'B · Respiro', 'Ascolta rumori respiratori'),
  (16, 'B · Respiro', 'Conta atti respiratori'),
  (17, 'B · Respiro', 'Saturimetria'),
  (18, 'C · Circolo', 'Osserva se emorragie esterne'),
  (19, 'C · Circolo', 'Rileva polso radiale'),
  (20, 'C · Circolo', 'Conta FC'),
  (21, 'C · Circolo', 'Valuta cute e temperatura'),
  (22, 'C · Circolo', 'Rileva PA'),
  (23, 'D · Controllo neurologico', 'Valuta secondo AVPU'),
  (24, 'D · Controllo neurologico', 'Pone domande idonee'),
  (25, 'D · Controllo neurologico', 'Valuta sensibilità e motilità'),
  (26, 'E · Esame obiettivo testa-piedi', 'Non spoglia completamente il paziente ma espone gli arti con sospette fratture e le zone da analizzare'),
  (27, 'E · Esame obiettivo testa-piedi', 'Protezione termica'),
  (28, 'Valutazione secondaria e dolore', 'SAMPLE'),
  (29, 'Valutazione secondaria e dolore', 'OPQRST'),
  (30, 'Comunicazione alla CO', 'Conferma dinamica'),
  (31, 'Comunicazione alla CO', 'Stato di coscienza'),
  (32, 'Comunicazione alla CO', 'Parametri rilevati'),
  (33, 'Comunicazione alla CO', 'Lesioni rilevate'),
  (34, 'Comunicazione alla CO', 'Patologie pregresse'),
  (35, 'Comunicazione alla CO', 'Manovre eseguite'),
  (36, 'Rivalutazione', 'Rivalutazione ABCDE e monitoraggio parametri vitali'),
  (37, 'Rivalutazione', 'Relazione adeguata con il paziente'),
  (38, 'Rivalutazione', 'Utilizzo di presidi adeguati per il trasporto'),
  (39, 'Valutazione del soccorso (aggiuntiva)', 'Identifica gli errori'),
  (40, 'Valutazione del soccorso (aggiuntiva)', 'Fluidità dell''esecuzione'),
  (41, 'Valutazione del soccorso (aggiuntiva)', 'Coordinamento dell''équipe'),
  (42, 'Valutazione del soccorso (aggiuntiva)', 'Capacità di leader'),
  (43, 'Valutazione del soccorso (aggiuntiva)', 'Comunicazione efficace')
) as t(n, sez, testo) where p.codice='mc-scenario-3-xt' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia_skill (patologia_id, dopo_ordine, skill_id) select p.id, 27, s.id from patologia p, patologia s where p.codice='mc-scenario-3-xt' and s.codice='skill-15-xt' on conflict do nothing;
insert into patologia (codice, nome, sigla, categoria, descrizione, tipologie, errori_gravi) values ('mc-scenario-4-ictus', 'Mega Code – Scenario medico 4: sospetto ictus', 'MC4', 'Mega Code', 'Sedia cardiologica, caricamento su barella autocaricante. Scheda di valutazione per fasi (PHTC).', '{megacode}', '{}') on conflict (codice) do nothing;
insert into voce (testo) values ('Approccio frontale') on conflict do nothing;
insert into voce (testo) values ('FAST / Cincinnati') on conflict do nothing;
insert into patologia_voce (patologia_id, ordine, sezione, voce_id, scala_id)
select p.id, t.n, t.sez, (select id from voce where lower(testo)=lower(t.testo)), (select id from scala_punteggio where codice='Esame 0-1-2')
from patologia p, (values
  (1, 'Anticipazione', 'Assegna ruoli e compiti'),
  (2, 'Autoprotezione', 'Indossa presidi di protezione individuali'),
  (3, 'Autoprotezione', 'Controlla la presenza di pericoli'),
  (4, 'Sicurezza, dinamica e quick look', 'Sicurezza'),
  (5, 'Sicurezza, dinamica e quick look', 'Chiede una descrizione della scena'),
  (6, 'Sicurezza, dinamica e quick look', '«Colpo d''occhio»'),
  (7, 'Sicurezza, dinamica e quick look', 'Dinamica dell''evento'),
  (8, 'A · Vie aeree', 'Approccio frontale'),
  (9, 'A · Vie aeree', 'Si qualifica come soccorritore'),
  (10, 'A · Vie aeree', 'Verifica pervietà delle vie aeree'),
  (11, 'B · Respiro', 'Osserva meccanica respiratoria ed espansione toracica simmetrica, uso muscoli accessori'),
  (12, 'B · Respiro', 'Palpa delicatamente il torace'),
  (13, 'B · Respiro', 'Ascolta rumori respiratori'),
  (14, 'B · Respiro', 'Conta atti respiratori'),
  (15, 'B · Respiro', 'Saturimetria'),
  (16, 'C · Circolo', 'Osserva se emorragie esterne'),
  (17, 'C · Circolo', 'Rileva polso radiale'),
  (18, 'C · Circolo', 'Conta FC'),
  (19, 'C · Circolo', 'Valuta cute e temperatura'),
  (20, 'C · Circolo', 'Rileva PA'),
  (21, 'D · Controllo neurologico', 'Valuta secondo AVPU'),
  (22, 'D · Controllo neurologico', 'Pone domande idonee'),
  (23, 'D · Controllo neurologico', 'Valuta sensibilità e motilità'),
  (24, 'D · Controllo neurologico', 'FAST / Cincinnati'),
  (25, 'E · Esame obiettivo testa-piedi', 'Non spoglia completamente il paziente ma espone gli arti con sospette fratture e le zone da analizzare'),
  (26, 'E · Esame obiettivo testa-piedi', 'Protezione termica'),
  (27, 'Valutazione secondaria e dolore', 'SAMPLE'),
  (28, 'Comunicazione alla CO', 'Conferma dinamica'),
  (29, 'Comunicazione alla CO', 'Stato di coscienza'),
  (30, 'Comunicazione alla CO', 'Parametri rilevati'),
  (31, 'Comunicazione alla CO', 'Lesioni rilevate'),
  (32, 'Comunicazione alla CO', 'Patologie pregresse'),
  (33, 'Comunicazione alla CO', 'Manovre eseguite'),
  (34, 'Rivalutazione', 'Rivalutazione ABCDE e monitoraggio parametri vitali'),
  (35, 'Rivalutazione', 'Relazione adeguata con il paziente'),
  (36, 'Rivalutazione', 'Utilizzo di presidi adeguati per il trasporto'),
  (37, 'Valutazione del soccorso (aggiuntiva)', 'Identifica gli errori'),
  (38, 'Valutazione del soccorso (aggiuntiva)', 'Fluidità dell''esecuzione'),
  (39, 'Valutazione del soccorso (aggiuntiva)', 'Coordinamento dell''équipe'),
  (40, 'Valutazione del soccorso (aggiuntiva)', 'Capacità di leader'),
  (41, 'Valutazione del soccorso (aggiuntiva)', 'Comunicazione efficace')
) as t(n, sez, testo) where p.codice='mc-scenario-4-ictus' and not exists (select 1 from patologia_voce x where x.patologia_id=p.id);
insert into patologia_skill (patologia_id, dopo_ordine, skill_id) select p.id, 26, s.id from patologia p, patologia s where p.codice='mc-scenario-4-ictus' and s.codice='skill-12-sedia-portantina' on conflict do nothing;

-- 055-preferenze-utente
alter table utente add column if not exists preferenze jsonb not null default '{}'::jsonb;

-- 056-istruttore-du-apre-corsi
update qualifica set ambito = 'locale' where codice = 'istruttore_du' and ambito is null;

-- 057-esiti-pubblicati
alter table evento add column if not exists esiti_pubblicati_at timestamptz;

-- 058-trainer-del-corso
alter table evento_invito add column if not exists stato text not null default 'attivo' check (stato in ('attivo','richiesto','rifiutato'));
alter table promozione drop constraint if exists promozione_stato_check;
alter table promozione add constraint promozione_stato_check check (stato in ('in_attesa','approvata','rifiutata','ritirata'));

-- 059-backup-log
create table if not exists backup_log (
  id         uuid primary key default gen_random_uuid(),
  creato_il  timestamptz not null default now(),
  tipo       text not null check (tipo in ('automatico','manuale')),
  ok         boolean not null,
  nome       text,
  dimensione bigint,
  destinazione text,              -- github / solo scaricato
  errore     text,
  eseguito_da uuid references utente(id) on delete set null
);
create index if not exists backup_log_data_idx on backup_log (creato_il desc);

-- 060-direzione-gara
-- Direzione gara: le persone (3-4) che per una gara possono riaprire le schede chiuse e compilare al posto dei giudici
create table if not exists evento_direzione (
  evento_id  uuid not null references evento(id) on delete cascade,
  utente_id  uuid not null references utente(id) on delete cascade,
  aggiunto_da uuid references utente(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (evento_id, utente_id)
);

-- 061-offline
-- Gara offline: scene senza copertura, codici temporanei dei giudici, elenco dei dispositivi
alter table scena add column if not exists offline boolean not null default false;

-- codice temporaneo di un giudice (o master) per una gara: salvato cifrato (si può ristampare il foglietto), mai in chiaro
create table if not exists offline_codice (
  evento_id  uuid not null references evento(id) on delete cascade,
  utente_id  uuid not null references utente(id) on delete cascade,
  codice_cifrato text not null,
  created_at timestamptz not null default now(),
  primary key (evento_id, utente_id)
);

-- browser/tablet/telefoni che hanno usato il sito; l'identificativo lo genera il dispositivo la prima volta
create table if not exists dispositivo (
  id          uuid primary key,
  nome        text,
  tipo        text not null default 'computer' check (tipo in ('telefono','tablet','computer')),
  sistema     text,
  ultimo_utente uuid references utente(id) on delete set null,
  visto_il    timestamptz not null default now(),
  creato_il   timestamptz not null default now(),
  modalita    text not null default 'online' check (modalita in ('online','offline')),
  evento_id   uuid references evento(id) on delete set null,
  preparato_il timestamptz,
  ultima_sync timestamptz
);

-- 062-gruppi-logistica
-- Gruppi di ruoli (trasversali): un gruppo raccoglie più ruoli, chi è nel gruppo li ha tutti. Logistica: ruolo per singola gara
create table if not exists gruppo (
  codice text primary key,
  nome   text not null,
  created_at timestamptz not null default now()
);
create table if not exists gruppo_ruolo (
  gruppo text not null references gruppo(codice) on delete cascade,
  ruolo  text not null references ruolo(codice) on delete cascade,
  primary key (gruppo, ruolo)
);
create table if not exists utente_gruppo (
  utente_id uuid not null references utente(id) on delete cascade,
  gruppo    text not null references gruppo(codice) on delete cascade,
  primary key (utente_id, gruppo)
);
create table if not exists evento_logistica (
  evento_id uuid not null references evento(id) on delete cascade,
  utente_id uuid not null references utente(id) on delete cascade,
  aggiunto_da uuid references utente(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (evento_id, utente_id)
);

-- 063-materiali-scena
-- Materiali necessari: per ogni scena (e generici di gara, es. gazebo dell'attesa). La logistica li vede e segna quelli pronti
create table if not exists scena_materiale (
  id         uuid primary key default gen_random_uuid(),
  evento_id  uuid not null references evento(id) on delete cascade,
  scena_id   uuid references scena(id) on delete cascade,   -- vuoto = materiale generico della gara
  nome       text not null,
  quantita   int  not null default 1 check (quantita > 0),
  nota       text,
  pronto     boolean not null default false,
  ordine     int  not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists scena_materiale_evento_idx on scena_materiale (evento_id, scena_id);

-- 064-sopralluogo
-- Sopralluogo: percorso registrato (elenco di punti) della gara; le posizioni delle scene stanno già in scena.lat/lng
alter table evento add column if not exists percorso jsonb;

-- 065-materiali-passaggi
-- Materiali: oltre a "pronto" (preparato) si segnano caricato, montato in scena e ritirato a fine gara
alter table scena_materiale add column if not exists caricato boolean not null default false;
alter table scena_materiale add column if not exists montato  boolean not null default false;
alter table scena_materiale add column if not exists ritirato boolean not null default false;

-- 066-regioni-eventi-sicurezza
-- Più eventi attivi insieme: una gara in una regione non ne chiude un'altra, e lo stesso giorno possono esserci molti corsi
drop index if exists evento_unico_attivo;

-- Canovacci per regione: ogni regione vede e modifica i propri; quelli senza regione restano generali (storici ed esempi)
alter table canovaccio add column if not exists regione text;
update canovaccio c set regione = x.reg from (
  select distinct on (cv.id) cv.id, coalesce(e.regione,
           (select case when k.regione ilike 'trentino%' and k.provincia is not null then k.regione || ' · ' || k.provincia else k.regione end
              from comitato k where lower(k.nome) = lower(trim(e.comitato)) limit 1)) as reg
    from canovaccio cv join evento e on e.codice = cv.gara_codice or e.id in (select s.evento_id from scena s where s.canovaccio_id = cv.id)
   where coalesce(e.regione, (select k.regione from comitato k where lower(k.nome) = lower(trim(e.comitato)) limit 1)) is not null
   order by cv.id, (e.codice = cv.gara_codice) desc nulls last) x
 where x.id = c.id and c.regione is null;
drop index if exists canovaccio_gara_scena_versione_uq;
create unique index if not exists canovaccio_regione_gara_scena_versione_uq on canovaccio ((coalesce(regione, '')), (coalesce(gara_codice, '')), codice, versione);

-- Registrazione con password: l'indirizzo email va verificato con un codice (chi entra con Google o Microsoft è già verificato dal provider)
alter table richiesta_accesso add column if not exists email_verificata boolean not null default false;
alter table richiesta_accesso add column if not exists verifica_hash text;
alter table richiesta_accesso add column if not exists verifica_scade timestamptz;
update richiesta_accesso set email_verificata = true where provider <> 'password';

-- Sessioni: quelle nate prima di questo istante non valgono più (cambio password, reset). Codice OTP: un passo usato non si riusa
alter table utente add column if not exists sessioni_da timestamptz;
alter table utente add column if not exists mfa_ultimo_passo bigint;
insert into schema_migrazioni (nome) values ('066-regioni-eventi-sicurezza.sql') on conflict do nothing;

-- 067-tipi-corso
-- Tipi di corso: quali qualifiche possono aprire un corso di quel tipo e insegnarvi (docenti) e quali possono valutare (valutatori).
-- La regola sta nei dati: un nuovo tipo di corso si aggiunge qui (dalla Gestione), senza toccare il codice.
create table if not exists tipo_corso (
  codice     text primary key,
  nome       text not null check (length(nome) between 1 and 60),
  docenti    text[] not null default '{}',
  valutatori text[] not null default '{}',
  ordine     int not null default 0,
  created_at timestamptz not null default now()
);
insert into tipo_corso (codice, nome, docenti, valutatori, ordine) values
  ('tssa', 'TSSA',              '{trainer_tssa,formatore_tssa}', '{trainer_tssa,formatore_tssa}', 1),
  ('ms',   'Manovre salvavita', '{trainer_ms,formatore_ms}',     '{trainer_ms,formatore_ms}',     2),
  ('ps',   'Primo soccorso',    '{monitore,capo_monitore}',      '{monitore,capo_monitore}',      3),
  ('du',   'Istruttore DU',     '{istruttore_du}',               '{istruttore_du}',               4)
on conflict (codice) do nothing;
-- il tipo sta sul corso (o sull'esame che non appartiene a un corso); Mega Code ed esami di un corso seguono il corso
alter table evento add column if not exists tipo_corso text references tipo_corso(codice);
update evento set tipo_corso = 'tssa' where tipo in ('corso','esame','megacode') and corso_id is null and tipo_corso is null;   -- finora il sito è stato usato per il TSSA
insert into schema_migrazioni (nome) values ('067-tipi-corso.sql') on conflict do nothing;

-- 068-ambito-regionale
-- Ambito regionale: il formatore opera come un trainer, ma in tutta la propria regione (non in tutta Italia)
alter table qualifica drop constraint if exists qualifica_ambito_check;
alter table qualifica add constraint qualifica_ambito_check check (ambito in ('locale','regionale','nazionale','formazione'));
update qualifica set ambito = 'regionale' where codice in ('formatore_tssa', 'formatore_ms');
insert into schema_migrazioni (nome) values ('068-ambito-regionale.sql') on conflict do nothing;

-- 069-ambito-sul-tipo-di-corso
-- L'ambito sta sul tipo di corso, non sulla persona.
--   regionale: chi ha la qualifica apre il corso nel proprio comitato; per un altro comitato della sua regione serve la delega
--              approvata dalla formazione regionale. Fuori regione non si opera.
--   nazionale: si apre per qualunque comitato (primo soccorso, DU, corsi che formano i trainer).
alter table tipo_corso add column if not exists ambito text not null default 'regionale';
alter table tipo_corso drop constraint if exists tipo_corso_ambito_check;
alter table tipo_corso add constraint tipo_corso_ambito_check check (ambito in ('regionale','nazionale'));
update tipo_corso set ambito = 'nazionale' where codice in ('ps', 'du');
-- i corsi che formano i trainer li tengono i formatori (che, essendo anche trainer, restano tra i docenti dei corsi per operatori)
insert into tipo_corso (codice, nome, docenti, valutatori, ordine, ambito) values
  ('ttssa', 'TTSSA (corso per trainer TSSA)', '{formatore_tssa}', '{formatore_tssa}', 5, 'nazionale'),
  ('tms',   'Corso per trainer MS',           '{formatore_ms}',   '{formatore_ms}',   6, 'nazionale')
on conflict (codice) do nothing;

-- sulle qualifiche resta solo l'indicazione «di formazione» (serve a sapere chi può insegnare): locale / regionale / nazionale non contano più
alter table qualifica drop constraint if exists qualifica_ambito_check;
update qualifica set ambito = 'formazione' where ambito is not null;
alter table qualifica add constraint qualifica_ambito_check check (ambito in ('formazione','locale','regionale','nazionale'));   -- i valori vecchi restano ammessi solo perché le migrazioni precedenti si possano rieseguire

-- direttore del corso: chi lo apre; può passare l'incarico a un altro docente del corso
alter table evento add column if not exists direttore_id uuid references utente(id) on delete set null;
update evento e set direttore_id = (select i.utente_id from evento_invito i where i.evento_id = e.id and i.stato = 'attivo' and i.invitato_da = i.utente_id order by i.created_at limit 1)
 where e.tipo = 'corso' and e.direttore_id is null;

-- delega: richiesta di aprire un corso per un altro comitato della propria regione; alla approvazione il corso nasce con i dati salvati qui
create table if not exists delega_corso (
  id          uuid primary key default gen_random_uuid(),
  richiedente uuid not null references utente(id) on delete cascade,
  comitato    text not null,
  regione     text,
  tipo_corso  text not null references tipo_corso(codice),
  dati        jsonb not null,
  stato       text not null default 'richiesta' check (stato in ('richiesta','approvata','rifiutata')),
  nota        text,
  deciso_da   uuid references utente(id) on delete set null,
  deciso_il   timestamptz,
  evento_id   uuid references evento(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists delega_corso_stato_idx on delega_corso (stato, regione);
insert into schema_migrazioni (nome) values ('069-ambito-sul-tipo-di-corso.sql') on conflict do nothing;

-- 070-modello-ai
-- Chiavi AI personali: modello scelto dall'utente per ciascun servizio (vuoto = modello predefinito del sito)
alter table utente_chiave_ai add column if not exists modello text;
insert into schema_migrazioni (nome) values ('070-modello-ai.sql') on conflict do nothing;
