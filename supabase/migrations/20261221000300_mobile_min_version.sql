-- AWS17 · Minimum version of the app (docs/runbook-corte-aws.md §4, docs/release.md §7.14).
--
-- The app asks, before anyone signs in, which is the oldest version that may
-- still be used on its platform. An older one shows only "Actualiza la app".
-- The values are platform settings, so the admin changes them in
-- /admin/ajustes through admin_set_platform_setting (is_admin(): aal2) and
-- every change is in audit_log. They ship empty: nobody is blocked.
insert into public.platform_settings (key, value, description) values
  ('mobile.min_version_ios', 'null',
   'Versión mínima de la app en iPhone (por ejemplo 0.2.0). Una versión menor queda bloqueada hasta actualizar. Vacía: ninguna.'),
  ('mobile.min_version_android', 'null',
   'Versión mínima de la app en Android (por ejemplo 0.2.0). Una versión menor queda bloqueada hasta actualizar. Vacía: ninguna.'),
  ('mobile.update_url_ios', 'null',
   'Enlace de App Store o TestFlight que abre el botón de actualizar en iPhone.'),
  ('mobile.update_url_android', 'null',
   'Enlace de Google Play o de la build de Expo que abre el botón de actualizar en Android.')
on conflict (key) do nothing;

-- anon has no privilege on any table (B24), and a blocked app may have no
-- session: this function is the only way in. It answers two public values of
-- one platform and takes nothing from the caller but the platform's name.
create function public.mobile_app_requirements(p_platform text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_platform is null or p_platform not in ('ios', 'android') then
    raise exception 'invalid platform' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'minVersion', (select s.value from public.platform_settings s where s.key = 'mobile.min_version_' || p_platform),
    'updateUrl', (select s.value from public.platform_settings s where s.key = 'mobile.update_url_' || p_platform)
  );
end;
$$;

comment on function public.mobile_app_requirements(text) is
  'Public (anon): the minimum version of the app on a platform and where to update it. No other setting is readable here.';

revoke all on function public.mobile_app_requirements(text) from public, anon, authenticated, service_role;
grant execute on function public.mobile_app_requirements(text) to anon, authenticated;

-- Same as W2 (20261211000200_logistics.sql), except it takes the four mobile.* settings.
create or replace function public.admin_set_platform_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only admins can change platform settings' using errcode = '42501';
  end if;
  -- PostgREST sends a JSON null argument as SQL NULL: both mean JSON null.
  p_value := coalesce(p_value, 'null'::jsonb);
  case p_key
    when 'billing.pilot_mode', 'auth.phone_verification', 'loads.direct_publishing' then
      if jsonb_typeof(p_value) is distinct from 'boolean' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'billing.pilot_ends_at' then
      if jsonb_typeof(p_value) is distinct from 'null' and jsonb_typeof(p_value) is distinct from 'string' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
      if jsonb_typeof(p_value) = 'string' then
        begin
          perform (p_value #>> '{}')::timestamptz;
        exception when others then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end;
      end if;
    when 'billing.enforcement' then
      if jsonb_typeof(p_value) is distinct from 'string' or (p_value #>> '{}') not in ('off', 'notice', 'block') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.whatsapp' then
      -- E.164 as packages/shared/src/phone.ts (E164_PATTERN); the apps build
      -- https://wa.me/<digits> from it.
      if jsonb_typeof(p_value) is distinct from 'null'
         and (jsonb_typeof(p_value) is distinct from 'string'
              or (p_value #>> '{}') !~ '^\+[1-9][0-9]{7,14}$') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.hours' then
      if jsonb_typeof(p_value) = 'string' then
        -- Trimmed of any whitespace, as String.prototype.trim in the apps.
        p_value := to_jsonb(regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g'));
        -- And at least one character shows, not only invisible ones.
        if char_length(p_value #>> '{}') not between 1 and 200
           or (p_value #>> '{}') !~ (
                '[^'
                '\u0001-\u0020\u007F-\u00A0\u00AD\u034F\u061C\u115F\u1160\u1680\u17B4\u17B5'
                '\u180B-\u180F\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164'
                '\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A'
                '\U000E0000-\U000E007F\U000E0100-\U000E01EF'
                ']') then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end if;
      elsif jsonb_typeof(p_value) is distinct from 'null' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.commission_bps' then
      if not public.freight_is_valid_commission(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.quick_pay_fee_bps' then
      if not public.freight_is_valid_quick_pay_fee(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.quick_pay_exposure_limit_cents' then
      if not public.freight_is_valid_exposure_limit(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'fulmis.rfc', 'fulmis.legal_name', 'fulmis.tax_regime', 'fulmis.zip' then
      if jsonb_typeof(p_value) = 'string' then
        p_value := to_jsonb(regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g'));
        if p_key = 'fulmis.rfc' then
          p_value := to_jsonb(upper(p_value #>> '{}'));
        end if;
        if (p_key = 'fulmis.rfc' and (p_value #>> '{}') !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$')
           or (p_key = 'fulmis.legal_name' and char_length(p_value #>> '{}') not between 1 and 300)
           or (p_key = 'fulmis.tax_regime' and (p_value #>> '{}') !~ '^[0-9]{3}$')
           or (p_key = 'fulmis.zip' and (p_value #>> '{}') !~ '^[0-9]{5}$') then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end if;
      elsif jsonb_typeof(p_value) is distinct from 'null' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'route_deviation.road_km', 'route_deviation.approximate_km' then
      -- T5: km from the trace beyond which a position is off the route.
      if jsonb_typeof(p_value) is distinct from 'number' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
      if (p_value #>> '{}')::numeric not between 1 and 100
         or (p_value #>> '{}')::numeric <> round((p_value #>> '{}')::numeric, 1) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'mobile.min_version_ios', 'mobile.min_version_android' then
      -- APP_VERSION_PATTERN of packages/shared/src/app-version.ts.
      if jsonb_typeof(p_value) is distinct from 'null'
         and (jsonb_typeof(p_value) is distinct from 'string'
              or (p_value #>> '{}') !~ '^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'mobile.update_url_ios', 'mobile.update_url_android' then
      -- APP_UPDATE_URL_PATTERN of the same file: the blocked app opens it, so
      -- only the stores and the builds of EAS.
      if jsonb_typeof(p_value) is distinct from 'null'
         and (jsonb_typeof(p_value) is distinct from 'string'
              or char_length(p_value #>> '{}') > 300
              or (p_value #>> '{}') !~ '^https://(apps\.apple\.com|testflight\.apple\.com|play\.google\.com|expo\.dev)/[A-Za-z0-9/?=&._~%-]+$') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    else
      raise exception 'unknown setting' using errcode = '22023';
  end case;

  update public.platform_settings
  set value = p_value, updated_by = (select auth.uid()), updated_at = now()
  where key = p_key;
  if not found then
    insert into public.platform_settings (key, value, updated_by) values (p_key, p_value, (select auth.uid()));
  end if;
end;
$$;

revoke all on function public.admin_set_platform_setting(text, jsonb) from public, anon;
grant execute on function public.admin_set_platform_setting(text, jsonb) to authenticated;
