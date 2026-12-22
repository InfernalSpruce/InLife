# Public pages: selection and password

Apply `supabase/009_page_share_access.sql` before releasing the corresponding InLife and web builds. It leaves existing public links and their options unchanged. It expects Supabase's standard `extensions` schema for pgcrypto.

A new or edited publication includes only explicitly selected child pages. A parent must be selected before its children, and new pages do not join an already selected branch automatically. The navigation panel is a separate display preference. Published database views still include their permitted records; excluded pages in the selected branch cannot reappear as record pages. A separate public link on an excluded page is unaffected.

The password covers the root and every page included under the same link. Readers enter it again after reloading. The hash and per-link attempt counters are server-only. Removing or changing the password applies to future reads; it cannot erase copies a visitor already received. The existing read endpoint returns no data for a protected link.

For integration testing, run `tests/page-share-access.sql` against a disposable database initialized with the auth test roles and migrations 003 and 009. Never run the test on the production database.
