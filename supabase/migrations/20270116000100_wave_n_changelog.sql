-- Novedades: what the accounts will notice of waves M and N (merged from
-- 2026-12-21 to 2026-12-23), at each PR's merge time. Left out on purpose: the
-- check of the Constancia (M3) and the notices of the browser (M4), which ship
-- turned off, and the pause of a carrier (N7), which is not announced (N-D22).
insert into public.changelog_entries (summary, merged_at) values
  ('Al registrar un camión se piden tamaño, ejes y equipo.', '2026-12-21 17:30:32-06'),
  ('El cliente manda sus cargas a Logística en un solo paso.', '2026-12-21 17:44:07-06'),
  ('El cliente invita a su equipo y elige qué puede hacer.', '2026-12-22 09:28:39-06'),
  ('La carga pide tipo de unidad, tiempos y valor declarado.', '2026-12-22 11:26:07-06'),
  ('El cliente ve el camión y el operador de su carga.', '2026-12-22 11:44:27-06'),
  ('El cliente califica al transportista al terminar el viaje.', '2026-12-22 19:31:40-06'),
  ('Logística registra cobros y pagos en Finanzas.', '2026-12-22 19:53:18-06'),
  ('Cada carga llega a quien tiene una unidad que cumple.', '2026-12-22 19:55:36-06'),
  ('Una empresa cliente puede cambiar de administrador.', '2026-12-22 20:10:50-06'),
  ('El cliente puede corregir su carga antes de contratar.', '2026-12-23 00:08:35-06'),
  ('Cámara y GPS se marcan con una casilla en cada unidad.', '2026-12-23 12:00:00-06'),
  ('Solo se oferta con una unidad que cumple con la carga.', '2026-12-23 12:00:01-06');
