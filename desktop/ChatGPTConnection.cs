using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal sealed class ChatGPTConnection
{
    private const string Issuer = "https://auth.openai.com";
    private const string Resource = "https://api.openai.com/v1";
    private const string Scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
    private readonly string path;
    private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 4000000 };
    private readonly HttpClient http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false })
        { Timeout = TimeSpan.FromMinutes(2), MaxResponseContentBufferSize = 4000000 };
    private readonly SemaphoreSlim gate = new SemaphoreSlim(1);
    public sealed class Profile {
        public string client, subject, email, idToken, access, refresh, scope;
        public long expires;
    }
    public sealed class Saved {
        public string host, selected;
        public List<Profile> profiles = new List<Profile>();
    }
    private Saved saved;
    internal ChatGPTConnection(string folder)
    {
        path = Path.Combine(folder, "chatgpt.dpapi");
    }
    private Saved Load()
    {
        if (saved != null) return saved;
        if (!File.Exists(path)) return saved = new Saved { host = "urn:uuid:" + Guid.NewGuid() };
        return saved = json.Deserialize<Saved>(Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser)));
    }
    private void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        var target = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try {
            File.WriteAllBytes(target, ProtectedData.Protect(Encoding.UTF8.GetBytes(json.Serialize(saved)), null, DataProtectionScope.CurrentUser));
            if (File.Exists(path)) File.Replace(target, path, null);
            else File.Move(target, path);
        } finally { if (File.Exists(target)) File.Delete(target); }
    }
    private Profile Active() { return Load().profiles.FirstOrDefault(p => p.client == saved.selected); }
    private static bool Sharing(Profile p) { return p != null && !String.IsNullOrEmpty(p.access) &&
        (p.scope ?? "").Split(' ').Contains("chatgpt.tokens.use.direct"); }
    internal static Profile PendingRegistration(Saved s) { return s.profiles.LastOrDefault(p => String.IsNullOrEmpty(p.subject) && String.IsNullOrEmpty(p.access)); }
    internal static void RememberRegistration(Saved s, string client) {
        if (!s.profiles.Any(p => p.client == client)) s.profiles.Add(new Profile { client=client });
        if (!s.profiles.Any(p => p.client == s.selected && !String.IsNullOrEmpty(p.subject))) s.selected = client;
    }
    private object Session()
    {
        var active = Active();
        return new { sharing = Sharing(active), selected = saved.selected, profiles = saved.profiles.Select(p =>
            new { id = p.client, email = p.email, connected = Sharing(p) }).ToArray() };
    }
    internal async Task<object> Execute(string action, Dictionary<string, object> args)
    {
        await gate.WaitAsync();
        FileStream profileLock = null;
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            try { profileLock = new FileStream(path + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
            catch (IOException) { throw new InvalidOperationException("Another InLife window is using ChatGPT. Retry shortly."); }
            saved = null;
            Load();
            if (action == "status") return Session();
            if (action == "connect") { await Authorize(PendingRegistration(saved)); return Session(); }
            if (action == "select" || action == "reconnect") {
                var profile = saved.profiles.FirstOrDefault(p => p.client == Text(args,"profile"));
                if (profile == null) throw new InvalidOperationException("Unknown account.");
                if (action == "reconnect") await Authorize(profile);
                else { saved.selected = profile.client; Save(); }
                return Session();
            }
            if (action == "logout") { var p = Active(); if (p != null) await Logout(p); return Session(); }
            if (action == "models") {
                var p = await Access();
                return new { models = await Models(p) };
            }
            if (action == "prompt") {
                var p = await Access(); var input = Text(args,"input"); var model = Text(args,"model");
                if (String.IsNullOrWhiteSpace(input) || input.Length > 60000 || String.IsNullOrWhiteSpace(model)) throw new InvalidOperationException("Invalid request.");
                var models = await Models(p);
                if (!models.Any(m => Text(m, "slug") == model)) throw new InvalidOperationException("Model unavailable. Refresh model list.");
                var body = json.Serialize(new { model, input = new[] { new { role = "user", content = input } }, store = false, stream = true });
                using (var request = new HttpRequestMessage(HttpMethod.Post, Resource + "/responses")) {
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", p.access);
                    request.Content = new StringContent(body, Encoding.UTF8, "application/json");
                    using (var response = await http.SendAsync(request)) {
                        if (!response.IsSuccessStatusCode) throw new InvalidOperationException("ChatGPT request failed (" + (int)response.StatusCode + "). Check usage or reconnect.");
                        var result = ParseStream(await response.Content.ReadAsStringAsync());
                        return new { text = result };
                    }
                }
            }
            throw new InvalidOperationException("Unknown ChatGPT action.");
        } finally { if (profileLock != null) profileLock.Dispose(); gate.Release(); }
    }
    internal static string ParseStream(string data)
    {
        var codec = new JavaScriptSerializer { MaxJsonLength = 4000000 };
        var result = new StringBuilder(); bool completed = false;
        foreach (var line in data.Split('\n')) {
            if (!line.StartsWith("data: ", StringComparison.Ordinal)) continue;
            var payload = line.Substring(6).TrimEnd('\r');
            if (payload == "[DONE]") continue;
            var evt = codec.Deserialize<Dictionary<string,object>>(payload);
            switch (Text(evt,"type")) {
                case "response.output_text.delta": result.Append(Text(evt,"delta")); break;
                case "response.completed": completed = true; break;
                case "response.failed": case "response.incomplete": case "error":
                    throw new InvalidOperationException("ChatGPT did not complete the request. Check usage and retry.");
            }
        }
        if (!completed || String.IsNullOrWhiteSpace(result.ToString())) throw new InvalidOperationException("ChatGPT response was interrupted or empty.");
        return result.ToString();
    }
    private async Task<Dictionary<string,object>[]> Models(Profile p)
    {
        using (var request = new HttpRequestMessage(HttpMethod.Get, Resource + "/models")) {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", p.access);
            using (var response = await http.SendAsync(request)) {
                if (!response.IsSuccessStatusCode) throw new InvalidOperationException("ChatGPT models unavailable (" + (int)response.StatusCode + ").");
                return Rows(json.Deserialize<Dictionary<string,object>>(await response.Content.ReadAsStringAsync()),"models")
                    .Where(m => Text(m,"visibility") == "list" && !String.IsNullOrEmpty(Text(m,"slug")))
                    .Select(m => new Dictionary<string,object>{{"slug",Text(m,"slug")},{"display_name",Text(m,"display_name") ?? Text(m,"slug")}}).ToArray();
            }
        }
    }
    private async Task<Profile> Access()
    {
        var p = Active();
        if (!Sharing(p)) throw new InvalidOperationException("Connect ChatGPT and enable plan usage first.");
        if (p.expires > DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 60) return p;
        if (String.IsNullOrEmpty(p.refresh)) throw new InvalidOperationException("Sign in again.");
        Dictionary<string,object> tokens;
        try { tokens = await Token(new Dictionary<string,string>{{"grant_type","refresh_token"},{"client_id",p.client},{"refresh_token",p.refresh},{"resource",Resource}}); }
        catch (TokenFailure failed) {
            if (failed.RefreshInvalid) {
                p.access = p.refresh = p.scope = null; p.expires = 0; Save();
            }
            throw;
        }
        var fresh = Credentials(tokens,p.client,p.subject,p.email,p.idToken,p.refresh,p.scope);
        saved.profiles[saved.profiles.IndexOf(p)] = fresh; Save();
        if (!Sharing(fresh)) throw new InvalidOperationException("ChatGPT plan usage is no longer enabled.");
        return fresh;
    }
    private async Task Logout(Profile p)
    {
        bool confirmed = String.IsNullOrEmpty(p.refresh);
        try {
            if (!confirmed) {
                var discovery = await GetJson(Issuer + "/.well-known/openid-configuration");
                var endpoint = new Uri(Text(discovery,"revocation_endpoint"));
                if (endpoint.GetLeftPart(UriPartial.Authority) == Issuer) {
                    using (var resp = await http.PostAsync(endpoint,new FormUrlEncodedContent(new Dictionary<string,string>{
                        {"token",p.refresh},{"token_type_hint","refresh_token"},{"client_id",p.client}}))) confirmed = resp.StatusCode == HttpStatusCode.OK;
                }
            }
        } catch { }
        p.access = p.refresh = p.idToken = p.scope = null; p.expires = 0; Save();
        if (!confirmed) throw new InvalidOperationException("Signed out locally. Confirm revocation in ChatGPT Settings.");
    }
    private async Task Authorize(Profile previous)
    {
        var s = Load(); Save();
        var probe = new TcpListener(IPAddress.Loopback,0); probe.Start();
        int port = ((IPEndPoint)probe.LocalEndpoint).Port; probe.Stop();
        var prefix = "http://127.0.0.1:" + port + "/";
        var redirect = prefix + "auth/callback"; var verifier = RandomText(); var state = RandomText(); var nonce = RandomText();
        string challenge; using (var sha = SHA256.Create()) challenge = Base64(sha.ComputeHash(Encoding.ASCII.GetBytes(verifier)));
        var query = new Dictionary<string,string>{{"client_id",previous == null ? "dynamic_agent_client" : previous.client},
            {"ext_agent_host_id",s.host},{"response_type","code"},{"redirect_uri",redirect},{"scope",Scope},
            {"resource",Resource},{"state",state},{"nonce",nonce},{"code_challenge_method","S256"},{"code_challenge",challenge}};
        if (previous == null) query.Add("agent_name_hint","InLife");
        else {
            if (!String.IsNullOrEmpty(previous.idToken)) query.Add("id_token_hint",previous.idToken);
            if (!String.IsNullOrEmpty(previous.subject) && !Sharing(previous)) query.Add("prompt","consent");
        }
        using (var listener = new HttpListener()) {
            listener.Prefixes.Add(prefix); listener.Start();
            Process.Start(new ProcessStartInfo(Issuer + "/api/accounts/authorize?" + String.Join("&", query.Select(x=> Uri.EscapeDataString(x.Key)+"="+Uri.EscapeDataString(x.Value)))) { UseShellExecute = true });
            var timeout = Task.Delay(TimeSpan.FromMinutes(3));
            while (true) {
                var next = listener.GetContextAsync();
                if (await Task.WhenAny(next,timeout) != next) throw new TimeoutException("ChatGPT sign-in timed out.");
                var ctx = await next;
                bool valid = ctx.Request.HttpMethod == "GET" && ctx.Request.Url.AbsolutePath == "/auth/callback" && ctx.Request.QueryString["state"] == state;
                var code = valid ? ctx.Request.QueryString["code"] : null;
                var callbackError = valid ? ctx.Request.QueryString["error"] : null;
                var client = valid ? ctx.Request.QueryString["client_id"] : null;
                byte[] page = Encoding.UTF8.GetBytes(valid ? "Return to InLife to finish signing in." : "Invalid callback.");
                ctx.Response.StatusCode = valid ? 200 : 400; ctx.Response.ContentType = "text/plain; charset=utf-8";
                ctx.Response.Headers["Cache-Control"] = "no-store";
                ctx.Response.ContentLength64 = page.Length; await ctx.Response.OutputStream.WriteAsync(page,0,page.Length); ctx.Response.Close();
                if (!valid) continue;
                if (callbackError != null || String.IsNullOrEmpty(code)) throw new InvalidOperationException("ChatGPT authorization was declined or interrupted.");
                if (previous != null) {
                    if (client != null && client != previous.client) throw new InvalidOperationException("Mismatched ChatGPT registration.");
                    client = previous.client;
                }
                if (String.IsNullOrEmpty(client) || !client.StartsWith("oaiapp_",StringComparison.Ordinal) || client.Length > 512) throw new InvalidOperationException("Missing ChatGPT registration.");
                RememberRegistration(s, client); Save();
                var tokens = await Token(new Dictionary<string,string>{{"grant_type","authorization_code"},{"client_id",client},{"code",code},
                    {"code_verifier",verifier},{"redirect_uri",redirect},{"resource",Resource}});
                var idToken = Text(tokens,"id_token");
                var identity = VerifyIdentity(idToken,client,nonce,await GetJson(Issuer+"/.well-known/jwks.json"));
                if (previous != null && !String.IsNullOrEmpty(previous.subject) && previous.subject != Text(identity,"sub")) throw new InvalidOperationException("Wrong ChatGPT account.");
                var p = Credentials(tokens,client,Text(identity,"sub"),Text(identity,"email"),idToken,null,null);
                var existing = s.profiles.FirstOrDefault(x=>x.client==client);
                if (existing != null && !String.IsNullOrEmpty(existing.subject) && existing.subject != p.subject) throw new InvalidOperationException("Mismatched ChatGPT account.");
                if (existing != null) s.profiles.Remove(existing);
                s.profiles.Add(p); s.selected = p.client; Save();
                return;
            }
        }
    }
    private async Task<Dictionary<string,object>> Token(Dictionary<string,string> form)
    {
        using (var resp = await http.PostAsync(Issuer+"/api/accounts/oauth/token",new FormUrlEncodedContent(form))) {
            if (!resp.IsSuccessStatusCode) throw TokenFailure.FromResponse((int)resp.StatusCode, await resp.Content.ReadAsStringAsync(), form["grant_type"] == "refresh_token");
            return json.Deserialize<Dictionary<string,object>>(await resp.Content.ReadAsStringAsync());
        }
    }
    internal sealed class TokenFailure : InvalidOperationException {
        internal readonly bool RefreshInvalid;
        private static readonly HashSet<string> InvalidRefreshCodes = new HashSet<string> {
            "invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"
        };
        internal static TokenFailure FromResponse(int status, string body, bool refresh) { return new TokenFailure(status, ErrorCode(body), refresh); }
        private TokenFailure(int status, string code, bool refresh)
            : base("ChatGPT: " + (status == 429 || status >= 500 ? "service temporarily unavailable; retry later" :
                code == "invalid_client" ? "client registration rejected" :
                code == "invalid_grant" ? "authorization expired or rejected; reconnect with the saved account" :
                status == 403 ? "authorization not permitted; check account and workspace access" :
                "authorization failed") + " (HTTP " + status + (code == null ? "" : ", " + code) + ").") {
            RefreshInvalid = refresh && status >= 400 && status < 500 && status != 429 && InvalidRefreshCodes.Contains(code);
        }
        private static string ErrorCode(string body) {
            if (String.IsNullOrEmpty(body) || body.Length > 16384) return null;
            try {
                var response = new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(body);
                object error;
                if (response == null || !response.TryGetValue("error",out error)) return null;
                var code = error as string ?? Text(error as Dictionary<string,object>,"code");
                return InvalidRefreshCodes.Contains(code) || code == "invalid_client" || code == "access_denied" ||
                    code == "invalid_request" || code == "unauthorized_client" || code == "invalid_scope" ? code : null;
            } catch (ArgumentException) { return null; } catch (InvalidOperationException) { return null; }
        }
    }

    private async Task<Dictionary<string,object>> GetJson(string url)
    {
        return json.Deserialize<Dictionary<string,object>>(await http.GetStringAsync(url));
    }
    private static Profile Credentials(Dictionary<string,object> tokens,string client,string subject,string email,string idToken,string refresh,string scope)
    {
        if (String.IsNullOrWhiteSpace(Text(tokens,"access_token")) || !String.Equals(Text(tokens,"token_type"),"Bearer",StringComparison.OrdinalIgnoreCase) || !tokens.ContainsKey("expires_in"))
            throw new InvalidOperationException("Invalid ChatGPT credentials.");
        return new Profile { client=client,subject=subject,email=email,idToken=idToken,access=Text(tokens,"access_token"),
            refresh=Text(tokens,"refresh_token") ?? refresh,scope=Text(tokens,"scope") ?? scope,
            expires=DateTimeOffset.UtcNow.ToUnixTimeSeconds()+Math.Max(0,Convert.ToInt64(tokens["expires_in"])) };
    }
    internal static Dictionary<string,object> VerifyIdentity(string jwt,string client,string nonce,Dictionary<string,object> jwks)
    {
        if (String.IsNullOrEmpty(jwt) || jwt.Length>65536) throw new InvalidOperationException("Missing ChatGPT identity.");
        var parts=jwt.Split('.'); if(parts.Length!=3)throw new InvalidOperationException("Invalid ChatGPT identity.");
        var codec=new JavaScriptSerializer();
        var header=codec.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(Decode(parts[0])));
        var claims=codec.Deserialize<Dictionary<string,object>>(Encoding.UTF8.GetString(Decode(parts[1])));
        var key=Rows(jwks,"keys").FirstOrDefault(k=>Text(k,"kty")=="RSA" && Text(k,"kid")==Text(header,"kid"));
        if(Text(header,"alg")!="RS256" || String.IsNullOrEmpty(Text(header,"kid")) || key==null)throw new InvalidOperationException("Unknown identity signing key.");
        using(var rsa=new RSACryptoServiceProvider(2048,new CspParameters(24))) {
            rsa.PersistKeyInCsp=false;
            rsa.ImportParameters(new RSAParameters{Modulus=Decode(Text(key,"n")),Exponent=Decode(Text(key,"e"))});
            if(!rsa.VerifyData(Encoding.ASCII.GetBytes(parts[0]+"."+parts[1]),CryptoConfig.MapNameToOID("SHA256"),Decode(parts[2])))
                throw new InvalidOperationException("Invalid identity signature.");
        }
        object aud; claims.TryGetValue("aud",out aud);
        var audiences = aud is System.Collections.IEnumerable && !(aud is string) ? ((System.Collections.IEnumerable)aud).Cast<object>().ToArray() : null;
        bool accepted = (aud as string)==client || (audiences != null && audiences.Length == 1 && (audiences[0] as string)==client);
        var now=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        if(!accepted || Text(claims,"iss")!=Issuer || Text(claims,"nonce")!=nonce || String.IsNullOrEmpty(Text(claims,"sub")) ||
            !claims.ContainsKey("exp") || Convert.ToInt64(claims["exp"])<now-5 || (claims.ContainsKey("nbf") && Convert.ToInt64(claims["nbf"])>now+5))
            throw new InvalidOperationException("Invalid ChatGPT identity claims.");
        return claims;
    }
    private static Dictionary<string,object>[] Rows(Dictionary<string,object> obj,string name) {
        object value; return obj != null && obj.TryGetValue(name,out value) && value is System.Collections.IEnumerable && !(value is string) ? ((System.Collections.IEnumerable)value).OfType<Dictionary<string,object>>().ToArray() : new Dictionary<string,object>[0];
    }
    private static string Text(Dictionary<string,object> obj,string name) { object v; return obj != null && obj.TryGetValue(name,out v) ? v as string : null; }
    private static string Base64(byte[] value) { return Convert.ToBase64String(value).TrimEnd('=').Replace('+','-').Replace('/','_'); }
    private static byte[] Decode(string v) { v=v.Replace('-','+').Replace('_','/'); return Convert.FromBase64String(v.PadRight((v.Length+3)/4*4,'=')); }
    private static string RandomText() { var b=new byte[32]; using(var rng=RandomNumberGenerator.Create())rng.GetBytes(b); return Base64(b); }
}
