using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;
class Unit {
    static object Find(string json, string key, out string cursor) {
     return BuildinConnection.FindPropertyAttachment((Dictionary<string,object>)new JavaScriptSerializer().DeserializeObject(json), key, out cursor);
    }
    static void Check(bool result, string title) { if (!result) throw new Exception(title); Console.WriteLine(title); }
    static void Main() {
     const string item = "{\"type\":\"file\",\"file\":{\"oss_name\":\"s3/match.pdf\",\"url\":\"https://cdn2.buildin.ai/s3/match.pdf\"}}";
     string next;
     Check(Find("{\"files\":[" + item + "]}", "s3/match.pdf", out next) != null && next == null, "flat file property");
     const string envelope = "{\"object\":\"list\",\"property_item\":{\"id\":\"z\",\"type\":\"files\"},\"has_more\":true,\"next_cursor\":\"more\",\"results\":[null,{\"type\":\"file\",\"file\":\"invalid\"},";
     Check(Find(envelope + item + "]}", "s3/else.pdf", out next) == null && next == "more", "list misses forward only documented cursor");
     Check(Find(envelope + item + "]}", "s3/match.pdf", out next) != null, "list matches exact object");
     Check(Find(envelope.Replace("\"type\":\"files\"", "\"type\":\"relation\"") + item + "]}", "s3/match.pdf", out next) == null && next == null, "reject wrong property shape");
    }
}
