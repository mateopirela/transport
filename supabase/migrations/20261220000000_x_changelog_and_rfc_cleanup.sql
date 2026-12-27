-- Novedades: what merged on 2026-12-14 (W7, X2, X3, X4), at each PR's merge
-- time. The Next.js upgrade (X1) is not user-facing, so it has no line.
insert into public.changelog_entries (summary, merged_at) values
  ('El RFC va en cualquier formato y el equipo lo revisa.', '2026-12-14 14:28:22-06'),
  ('Admin corrige la persona física o moral de una empresa.', '2026-12-14 15:25:42-06'),
  ('El botón de solicitudes ya no tapa el formulario en celular.', '2026-12-14 16:00:12-06'),
  ('Admin puede activar la publicación directa en Ajustes.', '2026-12-14 16:14:57-06');

-- W7 follow-up: since 20261218000000_rfc_any_format.sql no function, check or
-- client calls rfc_date_ok or rfc_check_digit_ok. The date and the check digit
-- live on in TypeScript (packages/shared/src/rfc.ts), where rfcReviewIssue
-- warns the admin about an RFC without the shape of the SAT.
drop function public.rfc_date_ok(text);
drop function public.rfc_check_digit_ok(text);
