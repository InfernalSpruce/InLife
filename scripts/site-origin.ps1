function Get-InLifeSiteOrigin([string]$SiteUrl) {
  $site = $null
  if (![Uri]::TryCreate($SiteUrl, [UriKind]::Absolute, [ref]$site) -or
      $site.Scheme -cne 'https' -or $site.HostNameType -ne [UriHostNameType]::Dns -or
      !$site.IsDefaultPort -or $site.UserInfo -or $site.AbsolutePath -ne '/' -or
      $site.Query -or $site.Fragment -or $site.IdnHost -cnotmatch '^[a-zA-Z0-9.-]+$') {
    throw 'SiteUrl must be an HTTPS domain without a path, query, credentials, or custom port.'
  }
  return 'https://' + $site.IdnHost.ToLowerInvariant() + '/'
}
