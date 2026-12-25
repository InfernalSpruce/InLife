using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;

internal static class PortableUpdateTest
{
    private static readonly MethodInfo Extract = typeof(PortableUpdate).GetMethod("Extract", BindingFlags.NonPublic | BindingFlags.Static);
    private static void Zip(string path, params string[] entries)
    {
        using (var archive = ZipFile.Open(path, ZipArchiveMode.Create))
            foreach (var name in entries) using (var writer = new StreamWriter(archive.CreateEntry(name).Open())) writer.Write("fixture");
    }
    private static bool Rejects(string root, string entry)
    {
        var name = Guid.NewGuid().ToString("N");
        var zip = Path.Combine(root, name + ".zip");
        Zip(zip, entry);
        try { Extract.Invoke(null, new object[] { zip, Path.Combine(root, name) }); return false; }
        catch (TargetInvocationException error) { return error.InnerException is InvalidDataException || error.InnerException is IOException; }
    }
    public static int Main()
    {
        var temp = Path.GetFullPath(Path.GetTempPath());
        var root = Path.Combine(temp, "inlife-update-fixture-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var zip = Path.Combine(root, "good.zip");
            Zip(zip,"release/InLife.exe","release/site/index.html");
            var folder=Path.Combine(root,"valid");
            Extract.Invoke(null,new object[]{zip,folder});
            if (File.ReadAllText(Path.Combine(folder,"site","index.html"))!="fixture") return 1;
            foreach (var bad in new [] { "wrongroot/test.txt", "release/../outside.txt", "release/a/../../outside2.txt", "release//double.txt", "release/bad:stream", "release/trailing. ", "release/CON.txt", "release/LPT1", "release/folder/COM¹.txt" })
                if (!Rejects(root,bad)) { Console.WriteLine("Unexpected accepted archive entry");return 2; }
            if (File.Exists(Path.Combine(root,"outside.txt")) || File.Exists(Path.Combine(root,"outside2.txt"))) return 3;
            var duplicate=Path.Combine(root,"duplicate.zip");Zip(duplicate,"release/a.txt","release/A.txt");
            try { Extract.Invoke(null,new object[]{duplicate,Path.Combine(root,"duplicate")});return 4; }
            catch (TargetInvocationException error) { if (!(error.InnerException is IOException)) return 5; }
            Console.WriteLine("PASS updater accepts valid package; rejects traversal, alternate streams, device names, duplicates");return 0;
        }
        finally { if (Path.GetFullPath(root).StartsWith(temp,StringComparison.OrdinalIgnoreCase) && Path.GetFileName(root).StartsWith("inlife-update-fixture-")) Directory.Delete(root,true); }
    }
}
