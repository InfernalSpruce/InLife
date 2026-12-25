begin;

create or replace function public.inlife_patch_collection(items jsonb, patch jsonb)
returns jsonb language plpgsql immutable security invoker set search_path = ''
as $$
declare
  changed jsonb := patch->'changed';
  edited_id text;
  edited_value jsonb;
  item_position bigint;
begin
  if not (patch ? 'order') then
    select key, value into edited_id, edited_value from jsonb_each(changed) limit 1;
    if not found then return items; end if;
    if changed - edited_id = '{}'::jsonb then
      select position into item_position
      from jsonb_array_elements(items) with ordinality as item(value, position)
      where value->>'id' = edited_id
      limit 1;
      if not found then return items; end if;
      return jsonb_set(items, array[(item_position - 1)::text], edited_value, false);
    end if;
  end if;

  return (
    with existing as materialized (
      select value->>'id' as id, value, position
      from jsonb_array_elements(items) with ordinality as item(value, position)
    ), edits as materialized (
      select key as id, value from jsonb_each(changed)
    ), ordering as (
      select id, position
      from jsonb_array_elements_text(patch->'order') with ordinality as ordered(id, position)
      union all
      select id, position from existing where not (patch ? 'order')
    )
    select coalesce(jsonb_agg(coalesce(edits.value, existing.value) order by ordering.position), '[]'::jsonb)
    from ordering
    left join existing using (id)
    left join edits using (id)
  );
end;
$$;

do $$
begin
  if exists (
    select 1 from pg_settings
    where name = 'default_toast_compression' and 'lz4' = any(enumvals)
  ) then
    execute 'alter table public.workspaces alter column document set compression lz4';
    execute 'alter table public.listva_spaces alter column document set compression lz4';
  end if;
end;
$$;

alter function public.save_inlife_workspace_v2(text, bigint, uuid, jsonb, jsonb)
  set statement_timeout to '20s';

notify pgrst, 'reload schema';
commit;
