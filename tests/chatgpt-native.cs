using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

internal static class ChatGPTConnectionTest
{
    static string B64(byte[] input) { return Convert.ToBase64String(input).TrimEnd('=').Replace('+','-').Replace('/','_'); }
    static string B64(string input) { return B64(Encoding.UTF8.GetBytes(input)); }
    static void Check(bool value) { if (!value) throw new Exception("Test failed"); }
    static void Reject(Action action) { try { action(); } catch { return; } throw new Exception("Expected rejection"); }
    static int Main()
    {
        Check(ChatGPTConnection.ParseStream("data: {\"type\":\"response.output_text.delta\",\"delta\":\"Hello\"}\n\ndata: {\"type\":\"response.completed\"}\n") == "Hello");
        Reject(()=>ChatGPTConnection.ParseStream("data: {\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}\n"));
        Reject(()=>ChatGPTConnection.ParseStream("data: {\"type\":\"response.failed\"}\n"));
        var saved=new ChatGPTConnection.Saved();
        var ready=new ChatGPTConnection.Profile { client="oaiapp_ready", subject="verified", access="fake" };
        var pending=new ChatGPTConnection.Profile { client="oaiapp_pending" };
        saved.profiles.Add(ready); Check(ChatGPTConnection.PendingRegistration(saved)==null);
        saved.profiles.Add(pending); Check(ChatGPTConnection.PendingRegistration(saved)==pending);
        pending.subject="verified"; Check(ChatGPTConnection.PendingRegistration(saved)==null);
        saved.selected=ready.client; ChatGPTConnection.RememberRegistration(saved, "oaiapp_new");
        Check(saved.selected==ready.client && ChatGPTConnection.PendingRegistration(saved).client=="oaiapp_new");
        saved.selected=null; ChatGPTConnection.RememberRegistration(saved, "oaiapp_new"); Check(saved.selected=="oaiapp_new");
        var expired=ChatGPTConnection.TokenFailure.FromResponse(400,"{\"error\":\"invalid_grant\"}",true);
        Check(expired.RefreshInvalid && expired.Message.Contains("HTTP 400") && expired.Message.Contains("invalid_grant"));
        Check(!ChatGPTConnection.TokenFailure.FromResponse(400,"{\"error\":\"invalid_grant\"}",false).RefreshInvalid);
        Check(!ChatGPTConnection.TokenFailure.FromResponse(503,"<html>temporary</html>",true).RefreshInvalid);
        var unknown=ChatGPTConnection.TokenFailure.FromResponse(403,"{\"error\":\"SECRET-should-not-leak\"}",true);
        Check(!unknown.RefreshInvalid && !unknown.Message.Contains("SECRET"));
        using (var rsa=new RSACryptoServiceProvider(2048,new CspParameters(24))) {
            rsa.PersistKeyInCsp=false;
            var key=rsa.ExportParameters(false);
            var jwks=new Dictionary<string,object>{{"keys",new object[]{new Dictionary<string,object>{{"kid","key"},{"kty","RSA"},{"n",B64(key.Modulus)},{"e",B64(key.Exponent)}}}}};
            var json=new JavaScriptSerializer();
            string header=B64("{\"alg\":\"RS256\",\"kid\":\"key\"}");
            Func<string,string,string> token=(aud,nonce)=>{
                var claims=json.Serialize(new { aud,nonce,iss="https://auth.openai.com",sub="fake",exp=DateTimeOffset.UtcNow.ToUnixTimeSeconds()+100 });
                var data=header+"."+B64(claims);
                return data+"."+B64(rsa.SignData(Encoding.ASCII.GetBytes(data),CryptoConfig.MapNameToOID("SHA256")));
            };
            var jwt=token("client","state");
            Check((string)ChatGPTConnection.VerifyIdentity(jwt,"client","state",jwks)["sub"]=="fake");
            Reject(()=>ChatGPTConnection.VerifyIdentity(jwt,"client","wrong",jwks));
            Reject(()=>ChatGPTConnection.VerifyIdentity(jwt,"other","state",jwks));
            Reject(()=>ChatGPTConnection.VerifyIdentity(header+"."+B64("{\"sub\":\"forged\"}")+"."+jwt.Split('.')[2],"client","state",jwks));
        }
        Console.WriteLine("ChatGPT signature/claims and SSE completion tests passed");
        return 0;
    }
}
