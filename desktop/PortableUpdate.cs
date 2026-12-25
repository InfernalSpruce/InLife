using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal static class PortableUpdate
{
    private const string Repo = "https://api.github.com/repos/InfernalSpruce/InLife/releases/latest";
    private const string Download = "https://github.com/InfernalSpruce/InLife/releases/download/";
    private const string Asset = "InLife-Windows-x64.zip";
    private static readonly string Root = Path.GetFullPath(Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "InLife", "Updates"));
    private static readonly string Marker = Path.Combine(Root, "current");
    private static readonly Regex Tag = new Regex(@"^v[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$");
    private static readonly Version Installed = Assembly.GetExecutingAssembly().GetName().Version;
    private static readonly HttpClient Http = new HttpClient
        { Timeout = TimeSpan.FromMinutes(3), MaxResponseContentBufferSize = 64 * 1024 * 1024 };

    private static Version VersionOf(string tag)
    {
        if (!Tag.IsMatch(tag)) throw new InvalidDataException("Invalid release version.");
        return new Version(tag.Substring(1) + ".0");
    }

    private static string Executable(string tag)
    {
        VersionOf(tag);
        return Path.Combine(Root, tag, "InLife.exe");
    }

    internal static bool LaunchCurrent()
    {
        try
        {
            if (!File.Exists(Marker)) return false;
            var tag = File.ReadAllText(Marker).Trim();
            if (VersionOf(tag) <= Installed) return false;
            var exe = Executable(tag);
            if (!File.Exists(exe) || FileVersionInfo.GetVersionInfo(exe).FileVersion != VersionOf(tag).ToString()) return false;
            using (var moved = Process.Start(exe)) return moved != null;
        }
        catch { return false; }
    }

    internal static async Task Stage(string tag)
    {
        if (VersionOf(tag) <= Installed) throw new InvalidDataException("Release is already installed.");
        Directory.CreateDirectory(Root);
        var stage = Path.Combine(Root, ".staging-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try
        {
            var url = Download + tag + "/" + Asset;
            string metadata;
            using (var request = new HttpRequestMessage(HttpMethod.Get, Repo))
            {
                request.Headers.UserAgent.ParseAdd("InLife-Updater/1");
                request.Headers.Accept.ParseAdd("application/vnd.github+json");
                using (var response = await Http.SendAsync(request))
                {
                    response.EnsureSuccessStatusCode();
                    metadata = await response.Content.ReadAsStringAsync();
                }
            }
            var json = new JavaScriptSerializer { MaxJsonLength = 1000000 };
            ReleaseMetadata guard = json.Deserialize<ReleaseMetadata>(metadata);
            if (guard == null || guard.tag_name != tag || guard.draft || guard.prerelease || guard.assets == null)
                throw new InvalidDataException("Release does not match GitHub.");
            string digest = null;
            foreach (var asset in guard.assets)
                if (asset.name == Asset && asset.browser_download_url == url && asset.state == "uploaded") digest = asset.digest;
            if (digest == null || !Regex.IsMatch(digest, "^sha256:[0-9a-f]{64}$", RegexOptions.IgnoreCase))
                throw new InvalidDataException("No release checksum.");

            var zip = Path.Combine(stage, "download.zip");
            using (var response = await Http.GetAsync(url))
            {
                response.EnsureSuccessStatusCode();
                var bytes = await response.Content.ReadAsByteArrayAsync();
                if (bytes.Length > 64 * 1024 * 1024) throw new InvalidDataException("Download too large.");
                using (var sha = SHA256.Create())
                {
                    var actual = "sha256:" + BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "");
                    if (!String.Equals(actual, digest, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Checksum mismatch.");
                }
                File.WriteAllBytes(zip, bytes);
            }
            var content = Path.Combine(stage, "content");
            await Task.Run(delegate { Extract(zip, content); });
            var exe = Path.Combine(content, "InLife.exe");
            if (!File.Exists(exe) || !File.Exists(Path.Combine(content, "site", "index.html")) ||
                FileVersionInfo.GetVersionInfo(exe).FileVersion != VersionOf(tag).ToString())
                throw new InvalidDataException("Invalid Windows package.");
            var passed = await Task.Run(delegate
            {
                using (var probe = Process.Start(new ProcessStartInfo(exe, "--smoke") { UseShellExecute = false, CreateNoWindow = true }))
                {
                    if (probe == null) return false;
                    if (!probe.WaitForExit(25000)) { probe.Kill(); return false; }
                    return probe.ExitCode == 0;
                }
            });
            if (!passed) throw new InvalidDataException("The update could not start.");
            var destination = Path.GetDirectoryName(Executable(tag));
            if (!Directory.Exists(destination)) Directory.Move(content, destination);
            else if (!EquivalentPackage(content, destination)) throw new InvalidDataException("An existing update differs from the verified release.");
        }
        finally
        {
            try { Directory.Delete(stage, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }

    private static bool EquivalentPackage(string verified, string installed)
    {
        var paths = Directory.GetFiles(verified, "*", SearchOption.AllDirectories);
        if (paths.Length != Directory.GetFiles(installed, "*", SearchOption.AllDirectories).Length) return false;
        using (var sha = SHA256.Create())
        {
            foreach (var source in paths)
            {
                var target = Path.Combine(installed, source.Substring(verified.Length + 1));
                if (!File.Exists(target)) return false;
                using (var a = File.OpenRead(source))
                using (var b = File.OpenRead(target))
                    if (Convert.ToBase64String(sha.ComputeHash(a)) != Convert.ToBase64String(sha.ComputeHash(b))) return false;
            }
        }
        return true;
    }

    private static void Extract(string zip, string folder)
    {
        Directory.CreateDirectory(folder);
        folder = Path.GetFullPath(folder);
        using (var archive = ZipFile.OpenRead(zip))
        {
            long expanded = 0;
            if (archive.Entries.Count > 5000) throw new InvalidDataException("Too many archive entries.");
            foreach (var entry in archive.Entries)
            {
                var name = entry.FullName.Replace('\\', '/');
                if (!name.StartsWith("release/", StringComparison.Ordinal)) throw new InvalidDataException("Unexpected archive layout.");
                var relative = name.Substring("release/".Length);
                if (relative.Length == 0) continue;
                foreach (var part in relative.TrimEnd('/').Split('/'))
                    if (part.Length == 0 || part == "." || part == ".." || part.EndsWith(".") ||
                        part.EndsWith(" ") || part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                        Regex.IsMatch(part, @"^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)", RegexOptions.IgnoreCase))
                        throw new InvalidDataException("Invalid archive path.");
                var target = Path.GetFullPath(Path.Combine(folder, relative));
                if (!target.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Invalid archive path.");
                if (name.EndsWith("/")) { Directory.CreateDirectory(target); continue; }
                expanded += entry.Length;
                if (expanded > 128 * 1024 * 1024) throw new InvalidDataException("Expanded package too large.");
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                entry.ExtractToFile(target);
            }
        }
    }

    internal static void Restart(string tag)
    {
        var exe = Executable(tag);
        var temporary = Marker + "." + Guid.NewGuid().ToString("N");
        File.WriteAllText(temporary, tag);
        try
        {
            using (var next = Process.Start(exe, "--after-update " + Process.GetCurrentProcess().Id))
            {
                if (next == null) throw new IOException("Unable to restart.");
                if (File.Exists(Marker)) File.Replace(temporary, Marker, null);
                else File.Move(temporary, Marker);
            }
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    public sealed class ReleaseMetadata
    {
        public string tag_name { get; set; }
        public bool draft { get; set; }
        public bool prerelease { get; set; }
        public ReleaseAsset[] assets { get; set; }
    }

    public sealed class ReleaseAsset
    {
        public string name { get; set; }
        public string browser_download_url { get; set; }
        public string state { get; set; }
        public string digest { get; set; }
    }
}
