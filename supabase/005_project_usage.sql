create or replace function public.inlife_project_usage()
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'database_bytes', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'workspace_bytes',
      coalesce((select sum(pg_catalog.pg_column_size(document)) from public.workspaces
        where owner_id = (select auth.uid())), 0) +
      coalesce((select sum(pg_catalog.pg_column_size(document)) from public.listva_spaces
        where owner_id = (select auth.uid())), 0),
    'workspace_count',
      (select count(*) from public.listva_spaces where owner_id = (select auth.uid()) and id <> 'main') +
      (select count(*) from public.workspaces where owner_id = (select auth.uid()))
  );
$$;

revoke all on function public.inlife_project_usage() from public, anon, authenticated;
grant execute on function public.inlife_project_usage() to authenticated;
notify pgrst, 'reload schema';
