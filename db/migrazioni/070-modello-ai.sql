-- Chiavi AI personali: modello scelto dall'utente per ciascun servizio (vuoto = modello predefinito del sito)
alter table utente_chiave_ai add column if not exists modello text;
