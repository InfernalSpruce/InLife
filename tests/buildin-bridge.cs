using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed class BuildinBridgeFixture : HttpMessageHandler
{
    private sealed class OpenEventStream : Stream
    {
        private readonly byte[] bytes;
        private int offset;
        internal OpenEventStream(string payload) { bytes = Encoding.UTF8.GetBytes(payload); }
        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return false; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { throw new NotSupportedException(); } }
        public override long Position { get { return offset; } set { throw new NotSupportedException(); } }
        public override void Flush() { throw new NotSupportedException(); }
        public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
        public override void SetLength(long value) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer, int start, int count) { throw new NotSupportedException(); }
        public override int Read(byte[] buffer, int start, int count)
        {
            if (offset >= bytes.Length) throw new InvalidOperationException("The bridge read beyond the final JSON-RPC event.");
            var length = Math.Min(7, Math.Min(count, bytes.Length - offset));
            Array.Copy(bytes, offset, buffer, start, length);
            offset += length;
            return length;
        }
    }

    private const string Operation = "buildin_get_block_children";
    private readonly JavaScriptSerializer json = new JavaScriptSerializer();
    private readonly List<string> cursors = new List<string>();
    private int calls;

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var rpc = json.Deserialize<Dictionary<string, object>>(await request.Content.ReadAsStringAsync());
        var args = (Dictionary<string, object>)((Dictionary<string, object>)rpc["params"])["arguments"];
        cursors.Add((string)args["start_cursor"]);
        switch (++calls)
        {
            case 1:
                var limited = new HttpResponseMessage((HttpStatusCode)429);
                limited.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(TimeSpan.Zero);
                return limited;
            case 2:
                return Reply(new { id = rpc["id"], result = new { isError = true, structuredContent = (object)null,
                    content = new[] { new { type = "text", text = "{\"status_code\":\"429\",\"retry_after_ms\":1000}" } } } });
            case 3:
                return Reply(new { id = rpc["id"], error = new { code = -32000, message = "HTTP 429",
                    data = new { retryAfterMs = 1000 } } });
            case 4:
                return Reply(new { id = rpc["id"], result = new { structuredContent = new { results = new object[0] } } });
            case 5:
                return Reply(new { id = rpc["id"], result = new { isError = true,
                    content = new[] { new { type = "text", text = "Buildin rejected request (HTTP 403)." } } } });
            case 6:
                return Reply(new { id = rpc["id"], result = new { isError = true,
                    content = new[] { new { type = "text", text = "403 Forbidden" } } } });
            case 7:
                return Reply(new { id = rpc["id"], result = new { isError = true, structuredContent = "Unauthorized" } });
            case 8:
                return Reply(new { id = rpc["id"], error = new { code = -32000, message = "HTTP 503" } });
            case 9:
                return new HttpResponseMessage(HttpStatusCode.Unauthorized);
            case 10:
                throw new TaskCanceledException("Synthetic network timeout");
            case 11:
                throw new HttpRequestException("Synthetic connection loss");
            case 12:
                return new HttpResponseMessage(HttpStatusCode.OK) {
                    Content = new StringContent(": transient stream closed\n", Encoding.UTF8, "text/event-stream")
                };
            case 13:
                var sse = ": keep-alive\r\n\r\nevent: notification\r\ndata: [notice]\r\n\r\n" +
                    "event: message\r\ndata: {\"jsonrpc\":\"2.0\",\r\n" +
                    "data: \"id\":" + rpc["id"] + ",\r\n" +
                    "data: \"result\":{\"structuredContent\":{\"title\":\"Синтэтическая запись\",\"results\":[]}}}\r\n\r\n";
                var stream = new StreamContent(new OpenEventStream(sse));
                stream.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("text/event-stream");
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = stream };
            default: throw new Exception("Unexpected request");
        }
    }

    private HttpResponseMessage Reply(object body)
    {
        return new HttpResponseMessage(HttpStatusCode.OK) {
            Content = new StringContent(json.Serialize(body), Encoding.UTF8, "application/json")
        };
    }

    private sealed class DiscoveryFixture : HttpMessageHandler
    {
        private readonly int workspaceStatus;
        internal int Lists, Reads;
        internal DiscoveryFixture(int workspaceStatus) { this.workspaceStatus = workspaceStatus; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            var codec = new JavaScriptSerializer();
            var rpc = codec.Deserialize<Dictionary<string, object>>(await req.Content.ReadAsStringAsync());
            var method = (string)rpc["method"];
            var args = (Dictionary<string, object>)rpc["params"];
            object result;
            if (method == "tools/list")
            {
                Lists++;
                if (Lists == 1) result = new { tools = workspaceStatus == 0 ? new object[0]
                    : new object[] { new { name = "buildin_get_space" } }, nextCursor = "remaining-tools" };
                else if (Lists == 2 && Equals(args["cursor"], "remaining-tools"))
                    result = new { tools = new[] { new { name = "buildin_get_page" }, new { name = "buildin_search" } } };
                else throw new Exception("Pagination cursor not preserved");
            }
            else if (method == "tools/call" && Equals(args["name"], "buildin_get_space"))
            {
                if (workspaceStatus == 0) throw new Exception("Invoked an unadvertised tool");
                return new HttpResponseMessage((HttpStatusCode)workspaceStatus);
            }
            else if (method == "tools/call" && Equals(args["name"], "buildin_get_page"))
            {
                Reads++;
                result = new { structuredContent = new { title = "Synthetic allowed page" } };
            }
            else throw new Exception("Unexpected Buildin request");
            return new HttpResponseMessage(HttpStatusCode.OK) {
                Content = new StringContent(codec.Serialize(new { id = rpc["id"], result }), Encoding.UTF8, "application/json")
            };
        }

        internal static void Verify()
        {
            foreach (var status in new[] { 0, 403, 401 })
            {
                var mock = new DiscoveryFixture(status);
                var bridge = new BuildinConnection();
                var flags = BindingFlags.Instance | BindingFlags.NonPublic;
                typeof(BuildinConnection).GetField("token", flags).SetValue(bridge, "synthetic");
                typeof(BuildinConnection).GetField("http", flags).SetValue(bridge, new HttpClient(mock));
                try {
                    var source = bridge.DiscoverSource().GetAwaiter().GetResult();
                    if (status == 401) throw new Exception("Revocation treated as a restricted grant");
                    var restricted = (bool)source.GetType().GetProperty("restricted").GetValue(source, null);
                    if (!restricted) throw new Exception("Expected selected-pages mode");
                    bridge.Execute("buildin_get_page", new Dictionary<string, object> { { "page_id", "synthetic" } }).GetAwaiter().GetResult();
                    if (mock.Reads != 1) throw new Exception("No page reached through limited grant");
                } catch (BuildinConnection.BuildinReadException error) {
                    if (status != 401 || error.Status != 401) throw;
                }
                if (mock.Lists != 2) throw new Exception("Did not traverse full tool listing");
            }
            Console.WriteLine("Passed: selected-page tools on second cursor, absent and forbidden metadata, and genuine HTTP 401.");
        }
    }

    private sealed class AttachmentToolFixture : HttpMessageHandler
    {
        internal int Calls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            var codec = new JavaScriptSerializer();
            var rpc = codec.Deserialize<Dictionary<string, object>>(await req.Content.ReadAsStringAsync());
            var number = Interlocked.Increment(ref Calls);
            var result = new { structuredContent = new { file = new { url = "https://cdn2.buildin.ai/s3/test-" + number } } };
            return new HttpResponseMessage(HttpStatusCode.OK) {
                Content = new StringContent(codec.Serialize(new { id = rpc["id"], result }), Encoding.UTF8, "application/json")
            };
        }
    }

    private sealed class AttachmentMediaFixture : HttpMessageHandler
    {
        private int calls;
        internal string FailOnce;
        internal readonly TaskCompletionSource<bool> First = new TaskCompletionSource<bool>();
        internal readonly TaskCompletionSource<bool> Second = new TaskCompletionSource<bool>();
        internal readonly TaskCompletionSource<bool> Finish = new TaskCompletionSource<bool>();
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            if (req.RequestUri.Host != "cdn2.buildin.ai" || !req.RequestUri.AbsolutePath.StartsWith("/s3/"))
                throw new Exception("Unexpected media address");
            if (FailOnce != null && req.RequestUri.AbsolutePath.EndsWith(FailOnce, StringComparison.Ordinal))
            {
                FailOnce = null;
                return new HttpResponseMessage(HttpStatusCode.Forbidden);
            }
            if (Interlocked.Increment(ref calls) == 1) First.TrySetResult(true);
            else Second.TrySetResult(true);
            await Finish.Task;
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("fixture") };
        }
    }

    private static async Task VerifyParallelMedia()
    {
        var tool = new AttachmentToolFixture();
        var media = new AttachmentMediaFixture();
        var bridge = new BuildinConnection();
        var flags = BindingFlags.Instance | BindingFlags.NonPublic;
        typeof(BuildinConnection).GetField("available", flags).SetValue(bridge, new HashSet<string> { "buildin_get_download_url" });
        typeof(BuildinConnection).GetField("token", flags).SetValue(bridge, "synthetic");
        typeof(BuildinConnection).GetField("http", flags).SetValue(bridge, new HttpClient(tool));
        var mediaField = typeof(BuildinConnection).GetField("mediaHttp", BindingFlags.Static | BindingFlags.NonPublic);
        var original = mediaField.GetValue(null);
        using (var client = new HttpClient(media))
        {
            mediaField.SetValue(null, client);
            try
            {
                var args = new Dictionary<string, object> { { "block_id", Guid.NewGuid().ToString("D") }, { "oss_name", "s3/test" } };
                var first = bridge.Execute("inlife_read_buildin_attachment", args);
                var started = await Task.WhenAny(media.First.Task, Task.Delay(5000));
                if (started != media.First.Task) throw new Exception("First attachment did not reach media transfer");
                var second = bridge.Execute("inlife_read_buildin_attachment", args);
                try
                {
                    started = await Task.WhenAny(media.Second.Task, Task.Delay(5000));
                    if (started != media.Second.Task || tool.Calls != 2 || first.IsCompleted)
                        throw new Exception("A slow CDN download blocks another authorized attachment read");
                }
                finally { media.Finish.TrySetResult(true); }
                var results = await Task.WhenAll(first, second);
                foreach (var result in results)
                    if (!Equals(result.GetType().GetProperty("base64").GetValue(result, null), Convert.ToBase64String(Encoding.UTF8.GetBytes("fixture"))))
                        throw new Exception("Parallel media bytes were changed");
            }
            finally { media.Finish.TrySetResult(true); mediaField.SetValue(null, original); }
        }
        Console.WriteLine("Passed: CDN downloads overlap serialized MCP authorization and preserve bytes.");
    }

    private sealed class RecordFilesFixture : HttpMessageHandler
    {
        internal int Calls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            var codec = new JavaScriptSerializer();
            var rpc = codec.Deserialize<Dictionary<string, object>>(await req.Content.ReadAsStringAsync());
            Calls++;
            var files = new List<object>();
            for (var index = 0; index < 3; index++) files.Add(new { type = "file", file = new {
                oss_name = "s3/record-" + index, url = "https://cdn2.buildin.ai/s3/record-" + index } });
            return new HttpResponseMessage(HttpStatusCode.OK) {
                Content = new StringContent(codec.Serialize(new { id = rpc["id"], result = new {
                  structuredContent = new { type = "files", files = files } } }), Encoding.UTF8, "application/json")
            };
        }
    }

    private static async Task VerifyRecordFileReads()
    {
        var tool = new RecordFilesFixture();
        var media = new AttachmentMediaFixture();
        media.Finish.TrySetResult(true);
        var bridge = new BuildinConnection();
        var flags = BindingFlags.Instance | BindingFlags.NonPublic;
        typeof(BuildinConnection).GetField("available", flags).SetValue(bridge, new HashSet<string> { "buildin_get_page_property" });
        typeof(BuildinConnection).GetField("token", flags).SetValue(bridge, "synthetic");
        typeof(BuildinConnection).GetField("http", flags).SetValue(bridge, new HttpClient(tool));
        var mediaField = typeof(BuildinConnection).GetField("mediaHttp", BindingFlags.Static | BindingFlags.NonPublic);
        var original = mediaField.GetValue(null);
        using (var client = new HttpClient(media))
        {
            mediaField.SetValue(null, client);
            try
            {
                var args = new Dictionary<string, object> { { "page_id", Guid.NewGuid().ToString("D") }, { "property_id", "file-field" } };
                for (var index = 0; index < 3; index++)
                {
                    args["oss_name"] = "s3/record-" + index;
                    var result = await bridge.Execute("inlife_read_buildin_attachment", args);
                    if (!Equals(result.GetType().GetProperty("base64").GetValue(result, null), Convert.ToBase64String(Encoding.UTF8.GetBytes("fixture"))))
                        throw new Exception("Record file bytes were changed");
                }
                if (tool.Calls != 1) throw new Exception("Expected one property read, got " + tool.Calls);
                media.FailOnce = "record-1";
                args["oss_name"] = "s3/record-1";
                await bridge.Execute("inlife_read_buildin_attachment", args);
                if (tool.Calls != 2) throw new Exception("Expired signed URL did not reauthorize once");
                typeof(BuildinConnection).GetField("cachedAttachmentUntil", flags).SetValue(bridge, DateTimeOffset.UtcNow.AddSeconds(-1));
                await bridge.Execute("inlife_read_buildin_attachment", args);
                if (tool.Calls != 3) throw new Exception("Expired property cache was reused");
                args["page_id"] = Guid.NewGuid().ToString("D");
                await bridge.Execute("inlife_read_buildin_attachment", args);
                if (tool.Calls != 4) throw new Exception("Property result crossed page boundary");
                args["property_id"] = "another-field";
                await bridge.Execute("inlife_read_buildin_attachment", args);
                if (tool.Calls != 5) throw new Exception("Property result crossed field boundary");
                args["oss_name"] = "s3/missing";
                try { await bridge.Execute("inlife_read_buildin_attachment", args); throw new Exception("Missing file unexpectedly downloaded"); }
                catch (BuildinConnection.BuildinReadException error) { if (error.Status != 404) throw; }
                if (tool.Calls != 6) throw new Exception("A cache miss did not re-read the property");
            }
            finally { mediaField.SetValue(null, original); }
        }
        Console.WriteLine("Passed: three record attachments use one authorized property read; expiry, retry, page/property boundaries and cache miss checked.");
    }

    private sealed class RootListFixture : HttpMessageHandler
    {
        internal int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            if (req.Method != HttpMethod.Get || req.RequestUri.Host != "api.buildin.ai" ||
                req.RequestUri.AbsolutePath != "/v2/pages" || req.Headers.Authorization.Parameter != "synthetic" ||
                req.RequestUri.Query != (Calls == 0 ? "?page_size=100" : "?page_size=100&start_cursor=a%26b"))
                throw new Exception("Unexpected root-list request");
            Calls++;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) {
                Content = new StringContent("{\"results\":[]}", Encoding.UTF8, "application/json")
            });
        }
    }

    private static void VerifyRootList()
    {
        var bridge = new BuildinConnection();
        var flags = BindingFlags.Instance | BindingFlags.NonPublic;
        var mock = new RootListFixture();
        typeof(BuildinConnection).GetField("available", flags).SetValue(bridge, new HashSet<string>());
        typeof(BuildinConnection).GetField("token", flags).SetValue(bridge, "synthetic");
        typeof(BuildinConnection).GetField("http", flags).SetValue(bridge, new HttpClient(mock));
        var result = (Dictionary<string, object>)bridge.Execute("inlife_buildin_list_roots", new Dictionary<string, object>()).GetAwaiter().GetResult();
        if (!result.ContainsKey("results")) throw new Exception("Root list missing");
        bridge.Execute("inlife_buildin_list_roots", new Dictionary<string, object> { { "start_cursor", "a&b" } }).GetAwaiter().GetResult();
        if (mock.Calls != 2) throw new Exception("Root list pagination failed");
        Console.WriteLine("Passed: scoped root-list endpoint and encoded cursor.");
    }

    private static void Main()
    {
        VerifyRootList();
        DiscoveryFixture.Verify();
        VerifyParallelMedia().GetAwaiter().GetResult();
        VerifyRecordFileReads().GetAwaiter().GetResult();
        var mock = new BuildinBridgeFixture();
        var bridge = new BuildinConnection();
        var flags = BindingFlags.Instance | BindingFlags.NonPublic;
        typeof(BuildinConnection).GetField("available", flags).SetValue(bridge, new HashSet<string> { Operation });
        typeof(BuildinConnection).GetField("token", flags).SetValue(bridge, "synthetic");
        typeof(BuildinConnection).GetField("http", flags).SetValue(bridge, new HttpClient(mock));
        var args = new Dictionary<string, object> { { "start_cursor", "second-page" } };
        int pauses = 0;
        bridge.CoolingDown += until => { if (until <= DateTimeOffset.UtcNow) throw new Exception("Cooldown already elapsed"); pauses++; };
        bridge.Execute(Operation, args).GetAwaiter().GetResult();
        if (mock.calls != 4 || pauses != 3 || mock.cursors.Exists(cursor => cursor != "second-page"))
            throw new Exception("Retry did not keep the cursor and respect all three cooldowns");
        foreach (var expected in new[] { 403, 403, 401, 503, 401, 408, 503, 502 })
        {
            try {
                bridge.Execute(Operation, args).GetAwaiter().GetResult();
                throw new Exception("Expected Buildin error " + expected);
            } catch (BuildinConnection.BuildinReadException error) {
                if (error.Status != expected) throw;
            }
        }
        var streamed = (Dictionary<string, object>)bridge.Execute(Operation, args).GetAwaiter().GetResult();
        if (!Equals(streamed["title"], "Синтэтическая запись") || mock.calls != 13)
            throw new Exception("Failed to assemble and return the multi-line SSE response");
        Console.WriteLine("Passed: timeout and error classification, cursor replay and a complete multi-line SSE reply before the stream closes.");
    }
}
