using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal static class Installer
{
    private const string Host = "com.idealland.ataraxia_wallpaper";
    private const string Helper = "ataraxia-wallpaper-host.exe";
    private const string Manifest = Host + ".json";
    private const string Receipt = "installed-files.json";
    private const string LegacyUninstaller = "Uninstall.ps1";
    private static readonly string[] Files = { Helper, Manifest, "Installer.exe", "Uninstall.cmd" };
    private static readonly string[] Keys = {
        @"Software\Google\Chrome\NativeMessagingHosts\" + Host,
        @"Software\Microsoft\Edge\NativeMessagingHosts\" + Host
    };
    private static readonly string Folder = Path.Combine(
        Environment.GetEnvironmentVariable("LOCALAPPDATA"), @"Programs\AtaraxiaWallpaperHelper");
    private static readonly string ManifestPath = Path.Combine(Folder, Manifest);
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

    public static int Main(string[] args)
    {
        try
        {
            if (args.Length == 1 && args[0] == "install")
            {
                Install(AppDomain.CurrentDomain.BaseDirectory);
                Console.WriteLine("Installed in {0}. Return to Ataraxia Setup and select Check again.", Folder);
            }
            else if (args.Length == 1 && args[0] == "uninstall")
            {
                Uninstall();
                Console.WriteLine("Removed the Ataraxia wallpaper helper. Your downloaded wallpapers remain on disk.");
            }
            else
            {
                throw new InvalidOperationException("Run Setup.cmd or the installed Uninstall.cmd.");
            }
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }

    private static string Hash(string path)
    {
        using (var input = File.OpenRead(path))
        using (var sha = SHA256.Create())
        {
            return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");
        }
    }

    private static Dictionary<string, string> ReadReceipt(bool upgrading)
    {
        var path = Path.Combine(Folder, Receipt);
        var hashes = Json.Deserialize<Dictionary<string, string>>(File.ReadAllText(path));
        var expected = upgrading && hashes != null && hashes.ContainsKey(LegacyUninstaller)
            ? new[] { Helper, Manifest, LegacyUninstaller } : Files;
        if (hashes == null || hashes.Count != expected.Length ||
            expected.Any(name => !hashes.ContainsKey(name) || !Regex.IsMatch(hashes[name] ?? "", @"\A[0-9A-F]{64}\z")))
        {
            throw new InvalidDataException("Unrecognized installation record " + path);
        }
        return hashes;
    }

    private static bool PointsHere(RegistryKey key)
    {
        return String.Equals(key.GetValue("") as string, ManifestPath, StringComparison.OrdinalIgnoreCase);
    }

    private static void Install(string stage)
    {
        var manifest = new {
            name = Host,
            description = "Ataraxia desktop wallpaper helper",
            path = Path.Combine(Folder, Helper),
            type = "stdio",
            allowed_origins = new[] {
                "chrome-extension://clpkmadppffkkcmgmebemkdjdgngjdop/",
                "chrome-extension://ibldkepeldldkehgclbddbaipkekadfh/"
            }
        };
        File.WriteAllText(Path.Combine(stage, Manifest), Json.Serialize(manifest));
        File.Copy(Path.Combine(stage, "Setup.exe"), Path.Combine(stage, "Installer.exe"));
        var hashes = Files.ToDictionary(name => name, name => Hash(Path.Combine(stage, name)));
        File.WriteAllText(Path.Combine(stage, Receipt), Json.Serialize(hashes));

        var previous = File.Exists(Path.Combine(Folder, Receipt)) ? ReadReceipt(true) : new Dictionary<string, string>();
        foreach (var name in Files.Union(previous.Keys))
        {
            var path = Path.Combine(Folder, name);
            if (File.Exists(path) && (!previous.ContainsKey(name) || Hash(path) != previous[name]))
            {
                throw new IOException("Setup will not overwrite an unrecognized file at " + path);
            }
        }
        var missing = new List<string>();
        foreach (var key in Keys)
        {
            using (var machine = Registry.LocalMachine.OpenSubKey(key))
            using (var wow = Registry.LocalMachine.OpenSubKey(key.Replace(@"Software\", @"Software\WOW6432Node\")))
            using (var user = Registry.CurrentUser.OpenSubKey(key))
            {
                if (machine != null || wow != null || (user != null && (previous.Count == 0 || !PointsHere(user))))
                {
                    throw new IOException("Another registration exists at " + key +
                        ". Remove it with its original installer before retrying.");
                }
                if (user == null) missing.Add(key);
            }
        }

        Directory.CreateDirectory(Folder);
        var installed = new List<string>();
        var registered = new List<string>();
        try
        {
            foreach (var name in Files.Concat(new[] { Receipt }))
            {
                var source = Path.Combine(stage, name);
                var path = Path.Combine(Folder, name);
                if (File.Exists(path)) File.Replace(source, path, source + ".old");
                else File.Move(source, path);
                installed.Add(name);
            }
            foreach (var key in missing)
            {
                using (var registration = Registry.CurrentUser.CreateSubKey(key))
                {
                    registered.Add(key);
                    registration.SetValue("", ManifestPath);
                }
            }
            if (previous.ContainsKey(LegacyUninstaller)) File.Delete(Path.Combine(Folder, LegacyUninstaller));
        }
        catch
        {
            foreach (var key in registered) Registry.CurrentUser.DeleteSubKey(key);
            foreach (var name in installed)
            {
                var path = Path.Combine(Folder, name);
                var backup = Path.Combine(stage, name + ".old");
                if (File.Exists(backup)) File.Replace(backup, path, null);
                else File.Delete(path);
            }
            throw;
        }
    }

    private static void Uninstall()
    {
        var hashes = ReadReceipt(false);
        var owned = new List<string>();
        foreach (var name in Files)
        {
            var path = Path.Combine(Folder, name);
            if (!File.Exists(path)) continue;
            if (Hash(path) == hashes[name]) owned.Add(path);
            else Console.WriteLine("Kept the changed file at " + path);
        }
        if (owned.Contains(ManifestPath) || !File.Exists(ManifestPath))
        {
            foreach (var key in Keys)
            {
                using (var registration = Registry.CurrentUser.OpenSubKey(key, true))
                {
                    if (registration == null || !PointsHere(registration)) continue;
                    registration.DeleteValue("");
                    if (registration.ValueCount == 0 && registration.SubKeyCount == 0)
                    {
                        Registry.CurrentUser.DeleteSubKey(key);
                    }
                }
            }
        }
        foreach (var path in owned) File.Delete(path);
        File.Delete(Path.Combine(Folder, Receipt));
        try
        {
            Directory.Delete(Folder);
        }
        catch (IOException)
        {
            Console.WriteLine("Kept the nonempty or busy folder at " + Folder);
        }
    }
}
