using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed class BuildinConnection
{
    private const string Server = "https://mcp.buildin.ai/message";
    private const string Origin = "https://api.buildin.ai";
    private const int AttachmentLimit = 8 * 1024 * 1024;
    private static readonly HttpClient mediaHttp = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
    private static readonly HashSet<string> ReadTools = new HashSet<string> {
        "buildin_get_space", "buildin_list_workspace_directory", "buildin_list_pages",
        "buildin_list_team_pages", "buildin_list_share_pages", "buildin_list_private_pages", "buildin_search",
        "buildin_get_page", "buildin_get_page_property", "buildin_get_block_children", "buildin_get_database",
        "buildin_query_database", "buildin_list_database_views", "buildin_get_database_view", "buildin_get_download_url",
        "buildin_get_mind_map"
    };
    private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
    private readonly HttpClient http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
        { Timeout = TimeSpan.FromSeconds(35), MaxResponseContentBufferSize = 16 * 1024 * 1024 };
    private readonly SemaphoreSlim gate = new SemaphoreSlim(1);
    private readonly SemaphoreSlim mediaGate = new SemaphoreSlim(3);
    private readonly SemaphoreSlim refreshGate = new SemaphoreSlim(1);
    private string token, refresh, client, session, redirect;
    private HashSet<string> available;
    private string protocol = "2025-03-26";
    private int sequence;
    private DateTimeOffset nextToolCall;
    private DateTimeOffset blockedUntil;
    private string cachedAttachmentProperty;
    private DateTimeOffset cachedAttachmentUntil;
    private readonly Dictionary<string, string> cachedAttachmentUrls = new Dictionary<string, string>(StringComparer.Ordinal);
    internal event Action<DateTimeOffset> CoolingDown;

    internal async Task<object> Execute(string action, Dictionary<string, object> args)
    {
        if (action == "inlife_read_buildin_attachment")
        {
            await mediaGate.WaitAsync();
            try
            {
                Tuple<Uri, bool> address;
                await gate.WaitAsync();
                try { address = await ResolveAttachment(args ?? new Dictionary<string, object>()); }
                finally { gate.Release(); }
                // CDN reads do not use MCP credentials or consume its request budget.
                try { return await DownloadAttachment(address.Item1); }
                catch (BuildinReadException error)
                {
                    if (!address.Item2 || (error.Status != 403 && error.Status != 404)) throw;
                }
                // A cached signed URL may have expired. Reauthorize once instead of losing the file.
                await gate.WaitAsync();
                try { ClearRecordAttachmentCache(); address = await ResolveAttachment(args); }
                finally { gate.Release(); }
                return await DownloadAttachment(address.Item1);
            }
            finally { mediaGate.Release(); }
        }
        await gate.WaitAsync();
        try
        {
            ClearRecordAttachmentCache();
            if (action == "connect")
            {
                available = null;
                token = null;
                refresh = null;
                protocol = "2025-03-26";
                session = null;
                await Authorize();
                var initialized = AsObject(await Rpc("initialize", new { protocolVersion = protocol, capabilities = new {}, clientInfo = new { name = "InLife", version = "1" } }));
                protocol = Text(initialized, "protocolVersion") ?? protocol;
                await Rpc("notifications/initialized", new {}, true);
                return await DiscoverSource();
            }
            if (action == "inlife_buildin_list_roots")
                return await ListReadableRoots(args ?? new Dictionary<string, object>());
            return await Tool(action, args ?? new Dictionary<string, object>());
        }
        finally { gate.Release(); }
    }

    private async Task<Tuple<Uri, bool>> ResolveAttachment(Dictionary<string, object> args)
    {
        Guid id;
        var blockId = Text(args, "block_id");
        var pageId = Text(args, "page_id");
        var propertyId = Text(args, "property_id");
        var key = Text(args, "oss_name");
        if (String.IsNullOrEmpty(key) || key.Length > 1024 ||
            !key.StartsWith("s3/", StringComparison.Ordinal) || key.Contains("://"))
            throw new InvalidDataException("Некорректная ссылка на вложение Buildin.");

        object file;
        bool cached = false;
        if (pageId == null && propertyId == null && Guid.TryParseExact(blockId, "D", out id))
        {
            var data = AsObject(await Tool("buildin_get_download_url", new Dictionary<string, object>
            {
                { "block_id", id.ToString("D") }, { "oss_name", key }
            }));
            if (!data.TryGetValue("file", out file)) throw new BuildinReadException("buildin_get_download_url", 404);
        }
        else if (blockId == null && Guid.TryParseExact(pageId, "D", out id) &&
            !String.IsNullOrEmpty(propertyId) && propertyId.Length <= 256 && !propertyId.Any(Char.IsControl))
        {
            var result = await ReadRecordAttachment(id, propertyId, key);
            file = result.Item1; cached = result.Item2;
            if (file == null) throw new BuildinReadException("buildin_get_page_property", 404);
        }
        else throw new InvalidDataException("Некорректная ссылка на вложение Buildin.");

        Uri address;
        if (!Uri.TryCreate(Text(AsObject(file), "url"), UriKind.Absolute, out address) ||
            address.Scheme != Uri.UriSchemeHttps || !address.IsDefaultPort || address.UserInfo.Length != 0 ||
            !String.Equals(address.IdnHost, "cdn2.buildin.ai", StringComparison.OrdinalIgnoreCase) ||
            !address.AbsolutePath.StartsWith("/s3/", StringComparison.Ordinal))
            throw new BuildinReadException("Buildin не предоставил безопасный адрес вложения.", 404);

        return Tuple.Create(address, cached);
    }

    private static async Task<object> DownloadAttachment(Uri address)
    {
        try
        {
            using (var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(25)))
            using (var response = await mediaHttp.GetAsync(address, HttpCompletionOption.ResponseHeadersRead, deadline.Token))
            {
                if (!response.IsSuccessStatusCode)
                    throw new BuildinReadException("buildin_get_download_url", response.StatusCode == HttpStatusCode.Unauthorized ? 403 : (int)response.StatusCode);
                if (response.Content.Headers.ContentLength > AttachmentLimit)
                    throw new BuildinReadException("Вложение Buildin больше 8 МБ.", 413);
                using (var input = await response.Content.ReadAsStreamAsync())
                using (var bytes = new MemoryStream())
                {
                    var buffer = new byte[64 * 1024];
                    int read;
                    while ((read = await input.ReadAsync(buffer, 0, buffer.Length, deadline.Token)) != 0)
                    {
                        if (bytes.Length + read > AttachmentLimit)
                            throw new BuildinReadException("Вложение Buildin больше 8 МБ.", 413);
                        bytes.Write(buffer, 0, read);
                    }
                    var contentType = response.Content.Headers.ContentType;
                    return new { base64 = Convert.ToBase64String(bytes.ToArray()), mime = contentType == null
                        ? "application/octet-stream" : contentType.MediaType };
                }
            }
        }
        catch (HttpRequestException) { throw new BuildinReadException("Не удалось загрузить вложение Buildin.", 503); }
        catch (OperationCanceledException) { throw new BuildinReadException("Buildin не успел отдать вложение.", 408); }
    }

    private void ClearRecordAttachmentCache()
    {
        cachedAttachmentProperty = null;
        cachedAttachmentUrls.Clear();
    }

    private async Task<Tuple<object, bool>> ReadRecordAttachment(Guid pageId, string propertyId, string key)
    {
        // Reuse only recently authorized pages of the same record property; misses still query Buildin.
        var identity = pageId.ToString("D") + ":" + propertyId;
        if (cachedAttachmentProperty == identity && cachedAttachmentUntil > DateTimeOffset.UtcNow)
        {
            string url;
            if (cachedAttachmentUrls.TryGetValue(key, out url) && url != null)
                return Tuple.Create((object)new Dictionary<string, object> { { "url", url } }, true);
        }
        ClearRecordAttachmentCache();
        cachedAttachmentProperty = identity;
        var parameters = new Dictionary<string, object> { { "page_id", pageId.ToString("D") },
            { "property_id", propertyId }, { "page_size", 100 } };
        var used = new HashSet<string>(StringComparer.Ordinal);
        try
        {
            for (var page = 0; page < 8; page++)
            {
                var response = AsObject(await Tool("buildin_get_page_property", parameters));
                if (page == 0) cachedAttachmentUntil = DateTimeOffset.UtcNow.AddSeconds(10);
                string next;
                Dictionary<string, object> file = null;
                foreach (var candidate in PropertyAttachments(response, out next))
                {
                    var name = Text(candidate, "oss_name");
                    var url = Text(candidate, "url");
                    if (name == key && file == null) file = candidate;
                    if (name != null && name.Length <= 1024 && cachedAttachmentUrls.Count < 800 && !cachedAttachmentUrls.ContainsKey(name))
                        cachedAttachmentUrls.Add(name, url != null && url.Length <= 8192 ? url : null);
                }
                if (file != null) return Tuple.Create((object)file, false);
                if (String.IsNullOrEmpty(next) || !used.Add(next)) break;
                parameters["start_cursor"] = next;
            }
            return Tuple.Create((object)null, false);
        }
        catch { ClearRecordAttachmentCache(); throw; }
    }

    private static IEnumerable<Dictionary<string, object>> PropertyAttachments(Dictionary<string, object> response, out string cursor)
    {
        cursor = null;
        object items;
        var type = Text(response, "type");
        if (!String.IsNullOrEmpty(type) && type != "files") return new Dictionary<string, object>[0];
        if (!response.TryGetValue("files", out items))
        {
            object property, more;
            if (Text(response, "object") != "list" || !response.TryGetValue("property_item", out property) ||
                !(property is Dictionary<string, object>) || Text((Dictionary<string, object>)property, "type") != "files" || !response.TryGetValue("results", out items)) return new Dictionary<string, object>[0];
            if (response.TryGetValue("has_more", out more) && more is bool && (bool)more)
                cursor = Text(response, "next_cursor");
        }
        return (items as System.Collections.IEnumerable ?? new object[0]).OfType<Dictionary<string, object>>().Where(item => Text(item, "type") == "file")
            .Select(item => { object value; return item.TryGetValue("file", out value) ? value as Dictionary<string, object> : null; })
            .Where(candidate => candidate != null);
    }

    internal static object FindPropertyAttachment(Dictionary<string, object> response, string key, out string cursor)
    {
        return PropertyAttachments(response, out cursor).FirstOrDefault(candidate => Text(candidate, "oss_name") == key);
    }

    private async Task<object> ListReadableRoots(Dictionary<string, object> args)
    {
        if (available == null || String.IsNullOrEmpty(token))
            throw new BuildinReadException("inlife_buildin_list_roots", 401);
        var cursor = Text(args, "start_cursor");
        if (cursor != null && cursor.Length > 256)
            throw new BuildinReadException("inlife_buildin_list_roots", 400);
        var url = Origin + "/v2/pages?page_size=100" +
            (String.IsNullOrEmpty(cursor) ? "" : "&start_cursor=" + Uri.EscapeDataString(cursor));
        var now = DateTimeOffset.UtcNow;
        if (blockedUntil > now) throw new BuildinReadException("inlife_buildin_list_roots", 429);
        if (nextToolCall > now) await Task.Delay(nextToolCall - now);
        nextToolCall = DateTimeOffset.UtcNow.AddMilliseconds(850);
        try
        {
            using (var request = new HttpRequestMessage(HttpMethod.Get, url))
            {
                request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
                using (var response = await http.SendAsync(request))
                {
                    if (!response.IsSuccessStatusCode)
                        throw new BuildinReadException("inlife_buildin_list_roots", (int)response.StatusCode);
                    return json.DeserializeObject(await response.Content.ReadAsStringAsync());
                }
            }
        }
        catch (OperationCanceledException) { throw new BuildinReadException("inlife_buildin_list_roots", 408); }
        catch (HttpRequestException) { throw new BuildinReadException("inlife_buildin_list_roots", 503); }
    }

    internal async Task<object> DiscoverSource()
    {
        var supported = new HashSet<string>(StringComparer.Ordinal);
        var cursors = new HashSet<string>(StringComparer.Ordinal);
        string cursor = null;
        do
        {
            object parameters = cursor == null ? (object)new {} : new { cursor };
            var batch = AsObject(await Rpc("tools/list", parameters));
            object items;
            if (!batch.TryGetValue("tools", out items) || !(items is object[]))
                throw new InvalidDataException("Buildin вернул некорректный список инструментов.");
            foreach (var item in (object[])items)
            {
                var name = Text(AsObject(item), "name");
                if (name != null && ReadTools.Contains(name)) supported.Add(name);
            }
            cursor = Text(batch, "nextCursor");
            if (!String.IsNullOrEmpty(cursor) && (!cursors.Add(cursor) || cursors.Count >= 100))
                throw new InvalidDataException("Buildin не завершил выдачу списка инструментов.");
        } while (!String.IsNullOrEmpty(cursor));

        if (!supported.Contains("buildin_get_page") && !supported.Contains("buildin_get_database"))
            throw new InvalidOperationException("Buildin не предоставил инструменты чтения страниц или баз.");

        available = supported;
        if (!available.Contains("buildin_get_space")) return new { restricted = true };
        try { return await Tool("buildin_get_space", new Dictionary<string, object>()); }
        catch (BuildinReadException error)
        {
            if (error.Status == 403 || error.Status == 404 || error.Status == 501) return new { restricted = true };
            available = null;
            throw;
        }
    }

    private async Task<object> Tool(string name, Dictionary<string, object> args)
    {
        if (available == null || !ReadTools.Contains(name))
            throw new InvalidOperationException("Подключите Buildin или повторите авторизацию.");
        if (!available.Contains(name))
            throw new BuildinReadException(name, 501);
        for (int attempt = 0; ; attempt++)
        {
            var now = DateTimeOffset.UtcNow;
            if (blockedUntil > now) throw new BuildinReadException(name, 429);
            if (nextToolCall > now) await Task.Delay(nextToolCall - now);
            nextToolCall = DateTimeOffset.UtcNow.AddMilliseconds(850);
            Dictionary<string, object> result = null;
            RateLimitException transportLimit = null;
            try { result = AsObject(await Rpc("tools/call", new { name = name, arguments = args })); }
            catch (RateLimitException error) { transportLimit = error; }
            catch (OperationCanceledException) { throw new BuildinReadException(name, 408); }
            catch (HttpRequestException) { throw new BuildinReadException(name, 503); }
            if (transportLimit != null)
            {
                await BackOff(name, attempt, transportLimit.Delay);
                continue;
            }
            object value;
            bool failed = result.TryGetValue("isError", out value) && true.Equals(value);
            int textStatus = 0;
            object structured, partsValue;
            if (result.TryGetValue("structuredContent", out structured) && structured != null) value = structured;
            else if (result.TryGetValue("content", out partsValue))
            {
                var parts = partsValue as object[] ?? new object[0];
                value = null;
                foreach (var part in parts)
                {
                    var content = Text(AsObject(part), "text");
                    if (content == null) continue;
                    try { value = json.DeserializeObject(content); }
                    catch (ArgumentException) { if (!failed) throw; }
                    if (value is Dictionary<string, object>) break;
                    if (failed && textStatus == 0) textStatus = HttpStatusInText(content);
                }
            }
            else value = null;
            var details = value as Dictionary<string, object>;
            if (!failed && (details == null || Text(details, "object") != "error"))
            {
                if (value == null) throw new InvalidDataException("Buildin не вернул данные.");
                return value;
            }
            int status = ReadStatus(details);
            if (status == 0) status = textStatus != 0 ? textStatus : HttpStatusInText(value as string);
            var code = details == null ? null : Text(details, "code");
            if (status == 0 && code == "not_found") status = 404;
            if (status == 0 && (code == "unauthorized" || code == "unauthenticated")) status = 401;
            if (status == 0 && (code == "forbidden" || code == "permission_denied")) status = 403;
            if (code == "rate_limited" || status == 429)
            {
                await BackOff(name, attempt, ToolRetryDelay(details));
                continue;
            }
            object retry;
            if (attempt < 2 && details != null && details.TryGetValue("retryable", out retry) && true.Equals(retry))
            {
                await Task.Delay(750 * (attempt + 1));
                continue;
            }
            throw new BuildinReadException(name, status);
        }
    }

    private async Task BackOff(string tool, int attempt, TimeSpan? suggested)
    {
        var delay = suggested ?? TimeSpan.FromSeconds(65);
        delay = TimeSpan.FromMilliseconds(Math.Max(1000, delay.TotalMilliseconds) + 500);
        if (attempt >= 4 || delay > TimeSpan.FromMinutes(2))
        {
            blockedUntil = DateTimeOffset.UtcNow + delay;
            throw new BuildinReadException(tool, 429);
        }
        var handler = CoolingDown;
        if (handler != null) handler(DateTimeOffset.UtcNow + delay);
        await Task.Delay(delay);
    }

    private static int HttpStatusInText(string message)
    {
        if (String.IsNullOrEmpty(message)) return 0;
        var match = Regex.Match(message, @"(?:\bHTTP(?:/\d(?:\.\d)?)?\s+|^\s*)(401|403|404|408|429|502|503|504)\b", RegexOptions.IgnoreCase);
        if (match.Success) return Int32.Parse(match.Groups[1].Value);
        switch (message.Trim().TrimEnd('.', ':').ToLowerInvariant())
        {
            case "unauthorized": return 401;
            case "forbidden":
            case "permission_denied": return 403;
            case "not found": return 404;
        }
        return Regex.IsMatch(message, @"\btoo many requests\b|\brate[_ -]limit(?:ed| exceeded)\b", RegexOptions.IgnoreCase) ? 429 : 0;
    }

    private static int ReadStatus(Dictionary<string, object> error)
    {
        if (error == null) return 0;
        foreach (var key in new[] { "statusCode", "status_code", "status", "code" })
        {
            object raw;
            int status;
            if (error.TryGetValue(key, out raw) && Int32.TryParse(Convert.ToString(raw), out status) && status >= 400 && status <= 599)
                return status;
        }
        return HttpStatusInText(Text(error, "message"));
    }

    private static TimeSpan? ToolRetryDelay(Dictionary<string, object> details)
    {
        if (details == null) return null;
        foreach (var key in new[] { "retryAfter", "retry_after", "retryAfterSeconds", "retry_after_seconds", "retryAfterMs", "retry_after_ms" })
        {
            object value;
            double amount;
            if (details.TryGetValue(key, out value) && Double.TryParse(
                Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture),
                System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out amount)
                && amount >= 0 && amount <= 86400000)
                return TimeSpan.FromMilliseconds(key.EndsWith("Ms") || key.EndsWith("_ms") ? amount : amount * 1000);
        }
        return null;
    }

    private sealed class RateLimitException : InvalidOperationException
    {
        internal readonly TimeSpan? Delay;
        internal RateLimitException(TimeSpan? delay) : base("Buildin ограничил частоту запросов. Попробуйте чуть позже.")
        { Delay = delay; }
    }

    internal sealed class BuildinReadException : InvalidOperationException
    {
        internal readonly int Status;
        internal BuildinReadException(string tool, int status) : base(status == 429 ?
            "Buildin ограничил частоту запросов. Дождитесь окончания паузы и повторите чтение." :
            status == 401 ? "Вход в Buildin истёк. Подключите Buildin заново." :
            status == 408 ? "Buildin не ответил вовремя." :
            (status == 502 || status == 503 || status == 504) ? "Соединение с Buildin временно недоступно (HTTP " + status + ")." :
            "Buildin отклонил операцию " + tool + (status > 0 ? " (HTTP " + status + ")" : "") + ".")
        { Status = status; }
    }

    private async Task Authorize()
    {
        var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        int port = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();
        var prefix = "http://127.0.0.1:" + port + "/";
        var path = "inlife/" + RandomText();
        redirect = prefix + path;
        var verifier = RandomText();
        var state = RandomText();
        using (var listener = new HttpListener())
        {
            listener.Prefixes.Add(prefix);
            listener.Start();
            using (var register = await http.PostAsync(Origin + "/register", Json(new {
                client_name = "InLife", redirect_uris = new[] { redirect },
                grant_types = new[] { "authorization_code", "refresh_token" },
                response_types = new[] { "code" }, token_endpoint_auth_method = "none", scope = "all"
            })))
            {
                client = Text(await Read(register), "client_id");
            }
            if (String.IsNullOrEmpty(client)) throw new InvalidDataException("Buildin не зарегистрировал приложение.");
            string challenge;
            using (var sha = SHA256.Create()) challenge = Base64(sha.ComputeHash(Encoding.ASCII.GetBytes(verifier)));
            var authorize = Origin + "/oauth/authorize?response_type=code&client_id=" + Uri.EscapeDataString(client)
                + "&redirect_uri=" + Uri.EscapeDataString(redirect) + "&state=" + state
                + "&scope=all&resource=" + Uri.EscapeDataString(Server)
                + "&code_challenge_method=S256&code_challenge=" + challenge;
            Process.Start(new ProcessStartInfo(authorize) { UseShellExecute = true });
            var timeout = Task.Delay(TimeSpan.FromMinutes(3));
            while (true)
            {
                var next = listener.GetContextAsync();
                if (await Task.WhenAny(next, timeout) != next) throw new TimeoutException("Время ожидания входа в Buildin истекло.");
                var callback = await next;
                var query = callback.Request.QueryString;
                var valid = callback.Request.HttpMethod == "GET" && callback.Request.Url.AbsolutePath == "/" + path
                    && query["state"] == state;
                var code = valid ? query["code"] : null;
                var html = code == null ? "Вход в Buildin не завершён." : "Разрешение получено. Вернитесь в InLife, чтобы завершить подключение.";
                var bytes = Encoding.UTF8.GetBytes(html);
                callback.Response.StatusCode = valid ? 200 : 400;
                callback.Response.ContentType = "text/plain; charset=utf-8";
                callback.Response.Headers.Add("Cache-Control", "no-store");
                callback.Response.OutputStream.Write(bytes, 0, bytes.Length);
                callback.Response.Close();
                if (!valid) continue;
                if (code == null) throw new InvalidOperationException("Авторизация Buildin отменена.");
                await Token(new Dictionary<string, string> {
                    {"grant_type", "authorization_code"}, {"code", code}, {"redirect_uri", redirect}, {"code_verifier", verifier}
                });
                return;
            }
        }
    }

    private async Task Token(Dictionary<string, string> values)
    {
        values["client_id"] = client;
        values["resource"] = Server;
        using (var response = await http.PostAsync(Origin + "/oauth/token", new FormUrlEncodedContent(values)))
        {
            var data = await Read(response);
            token = Text(data, "access_token");
            refresh = Text(data, "refresh_token") ?? refresh;
            if (String.IsNullOrEmpty(token)) throw new InvalidDataException("Buildin не вернул OAuth-сессию.");
        }
    }

    private async Task<object> Rpc(string method, object parameters, bool notice = false)
    {
        var id = Interlocked.Increment(ref sequence);
        var body = new Dictionary<string, object> { { "jsonrpc", "2.0" }, { "method", method }, { "params", parameters } };
        if (!notice) body.Add("id", id);
        bool refreshed = false;
        for (int attempt = 0; attempt < 4; attempt++)
        using (var request = new HttpRequestMessage(HttpMethod.Post, Server))
        {
            request.Content = Json(body);
            var requestToken = token;
            request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", requestToken);
            request.Headers.Accept.ParseAdd("application/json");
            request.Headers.Accept.ParseAdd("text/event-stream");
            request.Headers.Add("MCP-Protocol-Version", protocol);
            if (session != null) request.Headers.Add("Mcp-Session-Id", session);
            using (var deadline = new CancellationTokenSource(http.Timeout))
            using (var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token))
            {
                if ((int)response.StatusCode == 429)
                {
                    var retry = response.Headers.RetryAfter;
                    throw new RateLimitException(retry == null ? null : retry.Delta ??
                        (retry.Date.HasValue ? (TimeSpan?)(retry.Date.Value - DateTimeOffset.UtcNow) : null));
                }
                if (response.StatusCode == HttpStatusCode.Unauthorized && !refreshed && refresh != null)
                {
                    refreshed = true;
                    await refreshGate.WaitAsync();
                    try
                    {
                        if (token == requestToken)
                            await Token(new Dictionary<string, string> { {"grant_type", "refresh_token"}, {"refresh_token", refresh} });
                    }
                    finally { refreshGate.Release(); }
                    continue;
                }
                if (!response.IsSuccessStatusCode) throw new BuildinReadException(method, (int)response.StatusCode);
                IEnumerable<string> values;
                if (response.Headers.TryGetValues("Mcp-Session-Id", out values)) session = values.FirstOrDefault();
                if (notice) return null;
                if (response.Content.Headers.ContentType != null && response.Content.Headers.ContentType.MediaType == "text/event-stream")
                    return await ReadEventResponse(response.Content, method, id, deadline.Token);
                await WaitForTransport(response.Content.LoadIntoBufferAsync(http.MaxResponseContentBufferSize), deadline.Token);
                return Result(AsObject(json.DeserializeObject(await response.Content.ReadAsStringAsync())));
            }
        }
        throw new InvalidOperationException("Не удалось обновить авторизацию Buildin.");
    }

    private static async Task WaitForTransport(Task task, CancellationToken cancellation)
    {
        if (!task.IsCompleted)
        {
            var stopped = new TaskCompletionSource<bool>();
            using (cancellation.Register(() => stopped.TrySetResult(true)))
            {
                if (await Task.WhenAny(task, stopped.Task) != task) throw new OperationCanceledException(cancellation);
            }
        }
        await task;
    }

    private async Task<object> ReadEventResponse(HttpContent content, string method, int id, CancellationToken cancellation)
    {
        var incoming = content.ReadAsStreamAsync();
        await WaitForTransport(incoming, cancellation);
        using (var stream = await incoming)
        {
            var bytes = new byte[4096];
            var utf8 = new UTF8Encoding(false, true);
            var decoder = utf8.GetDecoder();
            var characters = new char[utf8.GetMaxCharCount(bytes.Length)];
            var line = new StringBuilder();
            var payload = new StringBuilder();
            long total = 0;
            var first = true;
            var previousCr = false;
            while (true)
            {
                var chunk = stream.ReadAsync(bytes, 0, bytes.Length, cancellation);
                await WaitForTransport(chunk, cancellation);
                var count = await chunk;
                if (count == 0) break;
                total += count;
                if (total > http.MaxResponseContentBufferSize) throw new InvalidDataException("Ответ Buildin слишком большой.");
                int decoded;
                try { decoded = decoder.GetChars(bytes, 0, count, characters, 0, false); }
                catch (DecoderFallbackException) { throw new BuildinReadException(method, 502); }
                for (int i = 0; i < decoded; i++)
                {
                    var c = characters[i];
                    if (first) { first = false; if (c == '\uFEFF') continue; }
                    if (c == '\n' && previousCr) { previousCr = false; continue; }
                    previousCr = c == '\r';
                    if (c != '\n' && c != '\r') { line.Append(c); continue; }
                    if (line.Length == 0)
                    {
                        Dictionary<string, object> reply;
                        if (TryReadEvent(payload, id, out reply)) return Result(reply);
                        payload.Clear();
                    }
                    else
                    {
                        AppendEventData(line.ToString(), payload);
                        line.Clear();
                    }
                }
            }
            if (line.Length > 0) AppendEventData(line.ToString(), payload);
            Dictionary<string, object> finalReply;
            if (TryReadEvent(payload, id, out finalReply)) return Result(finalReply);
        }
        throw new BuildinReadException(method, 502);
    }

    private static void AppendEventData(string line, StringBuilder payload)
    {
        if (line == "data") { payload.Append('\n'); return; }
        if (!line.StartsWith("data:", StringComparison.Ordinal)) return;
        var start = line.Length > 5 && line[5] == ' ' ? 6 : 5;
        payload.Append(line, start, line.Length - start).Append('\n');
    }

    private bool TryReadEvent(StringBuilder payload, int id, out Dictionary<string, object> reply)
    {
        reply = null;
        if (payload.Length == 0) return false;
        try { reply = json.DeserializeObject(payload.ToString()) as Dictionary<string, object>; }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
        object found;
        return reply != null && reply.TryGetValue("id", out found) && id.Equals(found);
    }

    private static object Result(Dictionary<string, object> data)
    {
        object value;
        if (data.TryGetValue("result", out value)) return value;
        if (data.TryGetValue("error", out value) && value is Dictionary<string, object>)
        {
            var error = AsObject(value);
            object nested;
            var details = error.TryGetValue("data", out nested) ? nested as Dictionary<string, object> : null;
            int status = ReadStatus(details);
            if (status == 0) status = ReadStatus(error);
            if (status == 429 || (details != null && Text(details, "code") == "rate_limited"))
                throw new RateLimitException(ToolRetryDelay(details) ?? ToolRetryDelay(error));
            if (status > 0) throw new BuildinReadException("MCP", status);
        }
        throw new InvalidDataException("Buildin не подтвердил MCP-запрос.");
    }

    private StringContent Json(object data) { return new StringContent(json.Serialize(data), Encoding.UTF8, "application/json"); }
    private async Task<Dictionary<string, object>> Read(HttpResponseMessage response)
    {
        if (!response.IsSuccessStatusCode) throw new InvalidOperationException("Сервис авторизации Buildin вернул HTTP " + (int)response.StatusCode + ".");
        return AsObject(json.DeserializeObject(await response.Content.ReadAsStringAsync()));
    }
    private static Dictionary<string, object> AsObject(object value)
    {
        var result = value as Dictionary<string, object>;
        if (result == null) throw new InvalidDataException("Неожиданный формат ответа Buildin.");
        return result;
    }
    private static string Text(Dictionary<string, object> data, string key) { object value; return data.TryGetValue(key, out value) ? value as string : null; }
    private static string Base64(byte[] value) { return Convert.ToBase64String(value).TrimEnd('=').Replace('+', '-').Replace('/', '_'); }
    private static string RandomText() { var bytes = new byte[32]; using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes); return Base64(bytes); }
}
