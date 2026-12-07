begin;

create or replace function public.inlife_patch_collection(items jsonb, patch jsonb)
returns jsonb language sql immutable security invoker set search_path = ''
as $$
  with existing as (
    select coalesce(jsonb_object_agg(value->>'id', value), '{}'::jsonb) as by_id,
           coalesce(jsonb_agg(value->>'id' order by position), '[]'::jsonb) as item_order
    from jsonb_array_elements(items) with ordinality as item(value, position)
  ), source as (
    select by_id || (patch->'changed') as by_id, coalesce(patch->'order', item_order) as item_order
    from existing
  )
  select coalesce(jsonb_agg(source.by_id->ordered.id order by ordered.position), '[]'::jsonb)
  from source cross join lateral jsonb_array_elements_text(source.item_order) with ordinality as ordered(id, position);
$$;

create or replace function public.inlife_patch_document(previous_document jsonb, patch jsonb)
returns jsonb language plpgsql immutable security invoker set search_path = ''
as $$
declare
  result jsonb := previous_document;
  database_patch jsonb := patch->'databases';
  replacements jsonb;
begin
  if patch ? 'pages' then
    result := jsonb_set(result, '{pages}', public.inlife_patch_collection(result->'pages', patch->'pages'));
  end if;
  if database_patch is not null then
    select coalesce(jsonb_object_agg(change.key, coalesce(change.value->'replace',
      (change.value->'metadata') || jsonb_build_object('rows',
        case when change.value ? 'rows'
          then public.inlife_patch_collection(existing.value->'rows', change.value->'rows')
          else existing.value->'rows' end
      ))), '{}'::jsonb)
    into replacements
    from jsonb_each(database_patch->'changed') as change
    left join jsonb_array_elements(result->'databases') as existing(value)
      on existing.value->>'id' = change.key;
    result := jsonb_set(result, '{databases}', public.inlife_patch_collection(result->'databases',
      jsonb_set(database_patch, '{changed}', replacements)));
  end if;
  return result;
end;
$$;

create or replace function public.save_inlife_workspace_v2(
  target_space text, expected_revision bigint, mutation_id uuid, replacement jsonb, changes jsonb
)
returns bigint language plpgsql security invoker set search_path = ''
as $$
declare
  owner uuid := auth.uid();
  saved_revision bigint;
  receipt jsonb := jsonb_build_object('_inlifeMutation', mutation_id);
begin
  if owner is null or mutation_id is null or (replacement is null) = (changes is null) then
    raise exception 'Invalid workspace save' using errcode = '22023';
  end if;

  if target_space = 'main' then
    if expected_revision is null then
      insert into public.workspaces (owner_id, document)
      values (owner, replacement || receipt) on conflict (owner_id) do nothing
      returning revision into saved_revision;
    else
      update public.workspaces
      set revision = revision + 1, updated_at = now(),
          document = coalesce(replacement, public.inlife_patch_document(document, changes)
              || jsonb_build_object('mainRevision', (changes->>'mainRevision')::bigint)) || receipt
      where owner_id = owner and revision = expected_revision
      returning revision into saved_revision;
    end if;
    if saved_revision is null then
      select revision into saved_revision from public.workspaces
      where owner_id = owner and revision = coalesce(expected_revision, 0) + 1
        and document->>'_inlifeMutation' = mutation_id::text;
    end if;
  elsif expected_revision is not null then
    update public.listva_spaces
    set revision = revision + 1,
        document = coalesce(replacement, public.inlife_patch_document(document, changes)) || receipt
    where owner_id = owner and id = target_space and revision = expected_revision
    returning revision into saved_revision;
    if saved_revision is null then
      select revision into saved_revision from public.listva_spaces
      where owner_id = owner and id = target_space and revision = expected_revision + 1
        and document->>'_inlifeMutation' = mutation_id::text;
    end if;
  end if;
  return saved_revision;
end;
$$;

revoke all on function public.inlife_patch_collection(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.inlife_patch_document(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.save_inlife_workspace_v2(text, bigint, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.inlife_patch_collection(jsonb, jsonb) to authenticated;
grant execute on function public.inlife_patch_document(jsonb, jsonb) to authenticated;
grant execute on function public.save_inlife_workspace_v2(text, bigint, uuid, jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
