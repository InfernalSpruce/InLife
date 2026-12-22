begin;

create function public.inlife_workspace_receipts(previous jsonb, mutation uuid, saved_revision bigint)
returns jsonb language sql immutable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    '_inlifeMutation', mutation,
    '_inlifeReceipts', coalesce((
      select jsonb_object_agg(recent.key, recent.value)
      from (
        select key, value from jsonb_each(
          case when jsonb_typeof(previous->'_inlifeReceipts') = 'object'
            then previous->'_inlifeReceipts' else '{}'::jsonb end
        )
        where jsonb_typeof(value) = 'number'
        order by value desc, key
        limit 15
      ) as recent
    ), '{}'::jsonb) || jsonb_build_object(mutation::text, saved_revision)
  );
$$;

revoke all on function public.inlife_workspace_receipts(jsonb, uuid, bigint) from public, anon, authenticated;
grant execute on function public.inlife_workspace_receipts(jsonb, uuid, bigint) to authenticated;

create or replace function public.save_inlife_workspace_v2(
  target_space text, expected_revision bigint, mutation_id uuid, replacement jsonb, changes jsonb
)
returns bigint language plpgsql security invoker set search_path = '' set statement_timeout to '20s'
as $$
declare
  owner uuid := auth.uid();
  saved_revision bigint;
  receipt_revision bigint := coalesce(expected_revision, 0) + 1;
begin
  if owner is null or mutation_id is null or (replacement is null) = (changes is null) then
    raise exception 'Invalid workspace save' using errcode = '22023';
  end if;

  if target_space = 'main' then
    if expected_revision is null then
      insert into public.workspaces (owner_id, document)
      values (owner, replacement || public.inlife_workspace_receipts(null, mutation_id, 1))
      on conflict (owner_id) do nothing returning revision into saved_revision;
    else
      update public.workspaces
      set revision = revision + 1, updated_at = now(),
          document = coalesce(replacement, public.inlife_patch_document(document, changes)
              || jsonb_build_object('mainRevision', (changes->>'mainRevision')::bigint))
              || public.inlife_workspace_receipts(document, mutation_id, revision + 1)
      where owner_id = owner and revision = expected_revision
      returning revision into saved_revision;
    end if;
    if saved_revision is null then
      select receipt_revision into saved_revision from public.workspaces
      where owner_id = owner and (
        document->'_inlifeReceipts'->mutation_id::text = to_jsonb(receipt_revision)
        or (revision = receipt_revision and document->>'_inlifeMutation' = mutation_id::text)
      );
    end if;
  elsif expected_revision is not null then
    update public.listva_spaces
    set revision = revision + 1,
        document = coalesce(replacement, public.inlife_patch_document(document, changes))
          || public.inlife_workspace_receipts(document, mutation_id, revision + 1)
    where owner_id = owner and id = target_space and revision = expected_revision
    returning revision into saved_revision;
    if saved_revision is null then
      select receipt_revision into saved_revision from public.listva_spaces
      where owner_id = owner and id = target_space and (
        document->'_inlifeReceipts'->mutation_id::text = to_jsonb(receipt_revision)
        or (revision = receipt_revision and document->>'_inlifeMutation' = mutation_id::text)
      );
    end if;
  end if;
  return saved_revision;
end;
$$;

notify pgrst, 'reload schema';
commit;
