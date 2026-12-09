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
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed class BuildinConnection
{
    private const string Server = "https://mcp.buildin.ai/message";
    private const string Origin = "https://api.buildin.ai";
    private static readonly HashSet<string> ReadTools = new HashSet<string> {
        "buildin_get_space", "buildin_list_workspace_directory", "buildin_list_pages",
        "buildin_list_team_pages", "buildin_list_share_pages", "buildin_list_private_pages",
        "buildin_get_page", "buildin_get_block_children", "buildin_get_database",
        "buildin_query_database", "buildin_list_database_views", "buildin_get_download_url"
    };
    private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
    private readonly HttpClient http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
        { Timeout = TimeSpan.FromSeconds(35), MaxResponseContentBufferSize = 16 * 1024 * 1024 };
    private readonly SemaphoreSlim gate = new SemaphoreSlim(1);
    private readonly SemaphoreSlim refreshGate = new SemaphoreSlim(1);
    private string token, refresh, client, session, redirect;
    private HashSet<string> available;
    private string protocol = "2025-03-26";
    private int sequence;
    private DateTimeOffset nextToolCall;
    private DateTimeOffset blockedUntil;
    internal event Action<DateTimeOffset> CoolingDown;

    internal async Task<object> Execute(string action, Dictionary<string, object> args)
    {
        await gate.WaitAsync();
        try
        {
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
                var tools = AsObject(await Rpc("tools/list", new {}));
                available = new HashSet<string>();
                foreach (var item in (object[])tools["tools"]) available.Add(Text(AsObject(item), "name"));
                try { return await Tool("buildin_get_space", new Dictionary<string, object>()); }
                catch (BuildinReadException error)
                {
                    if (error.Status != 401 && error.Status != 403) throw;
                    return new { restricted = true };
                }
            }
            return await Tool(action, args ?? new Dictionary<string, object>());
        }
        finally { gate.Release(); }
    }

    private async Task<object> Tool(string name, Dictionary<string, object> args)
    {
        if (available == null || !ReadTools.Contains(name) || !available.Contains(name))
            throw new InvalidOperationException("Подключите Buildin или повторите авторизацию.");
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
            if (transportLimit != null)
            {
                await BackOff(name, attempt, transportLimit.Delay);
                continue;
            }
            object value;
            bool failed = result.TryGetValue("isError", out value) && true.Equals(value);
            if (!result.TryGetValue("structuredContent", out value) && result.TryGetValue("content", out value))
            {
                var parts = value as object[] ?? new object[0];
                value = null;
                foreach (var part in parts)
                {
                    var content = Text(AsObject(part), "text");
                    if (content == null) continue;
                    try { value = json.DeserializeObject(content); }
                    catch (ArgumentException) { if (!failed) throw; }
                    if (value is Dictionary<string, object>) break;
                }
            }
            var details = value as Dictionary<string, object>;
            if (!failed && (details == null || Text(details, "object") != "error"))
            {
                if (value == null) throw new InvalidDataException("Buildin не вернул данные.");
                return value;
            }
            object rawStatus;
            int status = details != null && details.TryGetValue("statusCode", out rawStatus) && rawStatus is int ? (int)rawStatus : 0;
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
            "Buildin всё ещё ограничивает частоту запросов. Подождите и повторите чтение пространства." :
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
                var html = code == null ? "Buildin authorization was not completed." : "You can return to InLife.";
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
            using (var response = await http.SendAsync(request))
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
                if (!response.IsSuccessStatusCode) throw new InvalidOperationException("Buildin вернул HTTP " + (int)response.StatusCode + ".");
                IEnumerable<string> values;
                if (response.Headers.TryGetValues("Mcp-Session-Id", out values)) session = values.FirstOrDefault();
                if (notice) return null;
                var raw = await response.Content.ReadAsStringAsync();
                if (response.Content.Headers.ContentType != null && response.Content.Headers.ContentType.MediaType == "text/event-stream")
                {
                    foreach (var line in raw.Split('\n'))
                    {
                        if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
                        var item = AsObject(json.DeserializeObject(line.Substring(5).Trim()));
                        object found;
                        if (item.TryGetValue("id", out found) && id.Equals(found)) return Result(item);
                    }
                    throw new InvalidDataException("Buildin завершил поток без ответа.");
                }
                return Result(AsObject(json.DeserializeObject(raw)));
            }
        }
        throw new InvalidOperationException("Не удалось обновить авторизацию Buildin.");
    }

    private static object Result(Dictionary<string, object> data)
    {
        object value;
        if (!data.TryGetValue("result", out value)) throw new InvalidDataException("Buildin не подтвердил MCP-запрос.");
        return value;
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
