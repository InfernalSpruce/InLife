const repo = new URL(process.argv[2] ?? 'https://github.com')
if (repo.origin !== 'https://github.com' || repo.username || repo.password ||
    !/^\/[\w.-]+\/[\w.-]+\/?$/.test(repo.pathname) || repo.search || repo.hash) {
  throw new Error('Use https://github.com/OWNER/REPOSITORY')
}
const url = new URL('https://vercel.com/new/clone')
url.searchParams.set('repository-url', repo.href)
url.searchParams.set('env', 'VITE_SUPABASE_URL,VITE_SUPABASE_PUBLISHABLE_KEY')
console.log(url.href)
