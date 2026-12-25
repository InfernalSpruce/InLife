using System;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// The portable app has no local HTTP server. The fixed, existing preview endpoint
// handles public DNS/address validation; never let WebView messages control the destination.
internal static class BookmarkPreview
{
    private static readonly HttpClient http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
        { Timeout = TimeSpan.FromSeconds(7), MaxResponseContentBufferSize = 8192 };
    public sealed class Request { public string id { get; set; } public string url { get; set; } }
    public sealed class Result { public string title { get; set; } public string description { get; set; } public string image { get; set; } }
    internal static async Task<Result> Get(Uri site, string raw, HttpClient client = null)
    {
        var empty = new Result();
        Uri url;
        if (String.IsNullOrEmpty(raw) || raw.Length > 2048 || !Uri.TryCreate(raw, UriKind.Absolute, out url) ||
            (url.Scheme != "http" && url.Scheme != "https") || !url.IsDefaultPort || !String.IsNullOrEmpty(url.UserInfo) ||
            url.HostNameType != UriHostNameType.Dns) return empty;
        try {
            var host = url.IdnHost.TrimEnd('.');
            if (!Regex.IsMatch(host, @"^[a-z0-9.-]+\.[a-z][a-z0-9-]*$", RegexOptions.IgnoreCase) ||
                Regex.IsMatch(host, @"\.(localhost|local|internal|test|invalid|lan|home|arpa)$", RegexOptions.IgnoreCase)) return empty;
            var codec = new JavaScriptSerializer { MaxJsonLength = 8192 };
            var address = new UriBuilder(url) { Fragment = String.Empty }.Uri.AbsoluteUri;
            using (var body = new StringContent(codec.Serialize(new { url = address }), Encoding.UTF8, "application/json"))
            using (var response = await (client ?? http).PostAsync(new Uri(site, "api/bookmark-preview"), body)) {
                if (!response.IsSuccessStatusCode || response.StatusCode == System.Net.HttpStatusCode.NoContent) return empty;
                var parsed = codec.Deserialize<Result>(await response.Content.ReadAsStringAsync());
                return parsed ?? empty;
            }
        } catch { return empty; }
    }
}
