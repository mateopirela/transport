-- Novedades: wave W (W1-W5, merged 2026-12-11). Newest first on screen. The
-- SMS code and the truck route wait for their provider (docs/release.md
-- §3.11), so their lines say so.
insert into public.changelog_entries (summary, merged_at) values
  ('Código por SMS para confirmar el teléfono, por activar.', '2026-12-11 12:00:00-06'),
  ('Ruta para camión con casetas por ejes, por activar.', '2026-12-11 12:00:01-06'),
  ('Cada empresa agrega la dirección donde opera.', '2026-12-11 12:00:02-06'),
  ('El RFC se valida y se revisa en las listas del SAT.', '2026-12-11 12:00:03-06'),
  ('Escanea el QR de la INE al subirla.', '2026-12-11 12:00:04-06'),
  ('El operador toma la foto de la carga al recogerla.', '2026-12-11 12:00:05-06'),
  ('Logística recibe y cotiza las cargas de los clientes.', '2026-12-11 12:00:06-06');
