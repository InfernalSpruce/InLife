using System;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed class BookmarkPreviewTest
{
    private sealed class Handler : HttpMessageHandler {
        public int Calls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken token) {
            Calls++;
            if (req.Method != HttpMethod.Post || req.RequestUri.AbsoluteUri != "https://inlife.example.net/api/bookmark-preview" ||
                req.Headers.Authorization != null || req.Headers.Contains("Cookie")) throw new Exception("Unexpected destination or identity");
            var data = new JavaScriptSerializer().Deserialize<BookmarkPreview.Request>(await req.Content.ReadAsStringAsync());
            if (data.url != "https://example.com/article?q=1") throw new Exception("Unexpected address");
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"title\":\"Example title\",\"description\":\"Example description\",\"image\":\"\"}") };
        }
    }
    public static int Main() {
        var handler = new Handler();
        using (var client = new HttpClient(handler)) {
            var site = new Uri("https://inlife.example.net/");
            var result = BookmarkPreview.Get(site, "https://example.com/article?q=1#fragment", client).GetAwaiter().GetResult();
            if (result.title != "Example title" || handler.Calls != 1) return 1;
            foreach(var bad in new [] { "https://127.0.0.1/", "https://example.local/", "http://user:pass@example.com/", "http://example.com:1234/", "file:///C:/test", "https://example.test/" }) {
                if (BookmarkPreview.Get(site, bad, client).GetAwaiter().GetResult().title != null || handler.Calls != 1) return 2;
            }
        }
        Console.WriteLine("PASS fixed preview endpoint, stripped fragment, no credentials, rejected internal URLs");
        return 0;
    }
}
