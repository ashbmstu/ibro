param([string]$Sku, [ValidateSet('ozon', 'avito', 'wb', 'aliexpress', 'yandex', 'dns', 'citilink')][string]$Market = 'ozon', [string]$SearchBase64)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

try {
    $search = ''
    if ($SearchBase64) {
        $search = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($SearchBase64))
        if ($Sku -or !$search) { throw 'Invalid search' }
    } elseif ($Market -notin 'avito','ozon' -or $Sku -cnotmatch '\A[1-9][0-9]{0,31}\z') { throw 'Invalid SKU' }
    $processId = 0
    if ($env:IBRO_EDGE_PID) {
        if ($env:IBRO_EDGE_PID -cnotmatch '\A[1-9][0-9]*\z') { throw 'Invalid process ID' }
        $processId = [int]$env:IBRO_EDGE_PID
    }

    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
    Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Automation;

public static class EdgeCard {
    [DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr window);

    [DllImport("user32.dll")]
    static extern bool IsIconic(IntPtr window);

    static readonly TreeWalker Walker = TreeWalker.ControlViewWalker;
    static readonly CacheRequest Types = new CacheRequest();

    static EdgeCard() {
        Types.Add(AutomationElement.ControlTypeProperty);
    }

    static bool Visible(AutomationElement window) {
        var handle = new IntPtr(window.Current.NativeWindowHandle);
        return IsWindowVisible(handle) && !IsIconic(handle) && !window.Current.IsOffscreen;
    }

    // Search browser chrome only. A Document is always a boundary.
    static IEnumerable<AutomationElement> Panes(AutomationElement parent) {
        for (var child = Walker.GetFirstChild(parent, Types); child != null;
             child = Walker.GetNextSibling(child, Types)) {
            if (child.Cached.ControlType == ControlType.Document) continue;
            if (child.Current.ClassName == "MultiContentsView") {
                if (!child.Current.IsOffscreen) yield return child;
            } else {
                foreach (var pane in Panes(child)) yield return pane;
            }
        }
    }

    static IEnumerable<AutomationElement> Documents(AutomationElement parent) {
        for (var child = Walker.GetFirstChild(parent, Types); child != null;
             child = Walker.GetNextSibling(child, Types)) {
            if (child.Cached.ControlType == ControlType.Document) {
                if (!child.Current.IsOffscreen) yield return child;
            } else {
                foreach (var document in Documents(child)) yield return document;
            }
        }
    }

    static string Url(AutomationElement document) {
        return document.GetCurrentPropertyValue(ValuePattern.ValueProperty, true) as string;
    }

    static bool Current(AutomationElement window, AutomationElement pane, AutomationElement document, string address) {
        if (!Visible(window) || pane.Current.IsOffscreen || document.Current.IsOffscreen) return false;
        foreach (var active in Documents(pane)) {
            if (active.Equals(document)) return Url(active) == address;
        }
        return false;
    }

    static string Bounded(string value) {
        if (value.Length <= 512) return value;
        return value.Substring(0, char.IsHighSurrogate(value[511]) ? 511 : 512);
    }

    static readonly List<object> Links = new List<object>();
    static readonly Dictionary<string, string> Routes = new Dictionary<string, string> {
        {"avito", @"(?:www\.)?avito\.ru/[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)?"},
        {"ozon", @"www\.ozon\.ru/search"},
        {"wb", @"www\.wildberries\.ru/catalog/0/search\.aspx"},
        {"aliexpress", @"aliexpress\.ru/wholesale"},
        {"yandex", @"market\.yandex\.ru/search"},
        {"dns", @"www\.dns-shop\.ru/search"},
        {"citilink", @"www\.citilink\.ru/search"}
    };

    static string SearchKey(string url, string market) {
        if (url.Length > 4096) return null;
        var path = Regex.Match(url, @"\Ahttps://" + Routes[market] + @"/?(?=\?)");
        if (!path.Success) return null;
        string field = market == "avito" || market == "dns" ? "q" :
            market == "wb" ? "search" : market == "aliexpress" ? "SearchText" : "text";
        string query = null;
        foreach (var pair in url.Substring(path.Length + 1).Split('#')[0].Split('&')) {
            var parts = pair.Split(new[] {'='}, 2);
            if (Uri.UnescapeDataString(parts[0]) != field) continue;
            if (query != null || parts.Length != 2) return null;
            query = Uri.UnescapeDataString(parts[1].Replace('+',' '));
        }
        if (String.IsNullOrWhiteSpace(query)) return null;
        return path.Value.TrimEnd('/') + "?" + field + "=" + Uri.EscapeDataString(query);
    }

    static string ListingUrl(string value, string market) {
        if (value == null || value.Length > 4096) return null;
        if (market == "avito") {
            var match = Regex.Match(value, @"\Ahttps://(?:www\.)?avito\.ru/[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+/[a-zA-Z0-9_.-]+_[1-9][0-9]{0,31}/?(?=[?#]|\z)");
            return match.Success ? match.Value : null;
        }
        var path = value.Split('#')[0].Split('?')[0];
        if (!Regex.IsMatch(path, @"\Ahttps://(?:www\.)?(?:ozon\.(?:ru|com)/product/|wildberries\.(?:ru|by)/catalog/|aliexpress\.(?:ru|com)/item/|market\.yandex\.ru/(?:product--|card/)|(?:dns-shop|citilink)\.ru/product/)")) return null;
        var options = Regex.Matches(value.Split('#')[0], @"[?&]((?:sku|skuId|sku_id|variantId|offerId|chrtId)=[0-9]{1,32})(?=&|\z)", RegexOptions.IgnoreCase);
        foreach (Match option in options) path += (path.Contains("?") ? "&" : "?") + option.Groups[1].Value;
        return path;
    }

    static void ReadText(AutomationElement parent, List<string> lines, ref int remaining, ref int nodes, string market) {
        for (var child = Walker.GetFirstChild(parent, Types); child != null;
             child = Walker.GetNextSibling(child, Types)) {
            if (++nodes > 4000 || lines.Count >= 500 || remaining <= 0) return;
            var type = child.Cached.ControlType;
            if (type == ControlType.Document) continue;
            if (market != null && type == ControlType.Hyperlink && Links.Count < 150) {
                var path = ListingUrl(Url(child), market);
                if (path != null && path.Length <= 1024)
                    Links.Add(new { index = lines.Count, url = path, name = Bounded(child.Current.Name.Trim()) });
            }
            if (type == ControlType.Text || type == ControlType.Button) {
                var name = Bounded(child.Current.Name.Trim());
                if (name.Length > 0 && name.Length <= remaining) {
                    lines.Add(name);
                    remaining -= name.Length;
                }
            } else {
                ReadText(child, lines, ref remaining, ref nodes, market);
            }
        }
    }

    public static object Read(string sku, int processId, string market, string search) {
        var key = SearchKey(search, market);
        if (search.Length > 0 && key == null) return new { error = "UNAVAILABLE" };
        var prefix = market == "avito"
            ? @"\Ahttps://(?:www\.)?avito\.ru/[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+/[a-zA-Z0-9_.-]+_"
            : @"\Ahttps://(?:www\.)?ozon\.ru/product/(?:[a-zA-Z0-9_-]+-)?";
        var product = new Regex(prefix + sku + @"/?(?=[?#]|\z)", RegexOptions.CultureInvariant);
        AutomationElement selected = null, selectedWindow = null, selectedPane = null;
        string address = null, url = null;
        foreach (var process in Process.GetProcessesByName("msedge")) {
            if (processId != 0 && process.Id != processId) continue;
            var condition = new AndCondition(
                new PropertyCondition(AutomationElement.ProcessIdProperty, process.Id),
                new PropertyCondition(AutomationElement.ClassNameProperty, "Chrome_WidgetWin_1"));
            foreach (AutomationElement window in AutomationElement.RootElement.FindAll(TreeScope.Children, condition)) {
                if (!Visible(window)) continue;
                foreach (var pane in Panes(window)) {
                    foreach (var document in Documents(pane)) {
                        var value = Url(document);
                        if (value == null) continue;
                        var match = product.Match(value);
                        if (key != null ? SearchKey(value, market) != key : (!match.Success || match.Length > 2048)) continue;
                        if (selected != null) return new { error = "AMBIGUOUS" };
                        selected = document;
                        selectedWindow = window;
                        selectedPane = pane;
                        address = value;
                        url = match.Value;
                    }
                }
            }
        }
        if (selected == null) return new { error = "NO_MATCH" };
        try {
            if (!Current(selectedWindow, selectedPane, selected, address))
                return new { error = "CHANGED" };
            var title = Bounded(selected.Current.Name);
            var lines = new List<string>();
            int remaining = 32768, nodes = 0;
            ReadText(selected, lines, ref remaining, ref nodes, key != null ? market : null);
            if (!Current(selectedWindow, selectedPane, selected, address) || Bounded(selected.Current.Name) != title)
                return new { error = "CHANGED" };
            if (key != null) return new { url = key, title, lines, links = Links };
            return new { url, title, lines };
        } catch (ElementNotAvailableException) {
            return new { error = "CHANGED" };
        }
    }
}
'@
    $result = [EdgeCard]::Read($Sku, $processId, $Market.ToLowerInvariant(), $search)
    # Edge can expose the browser frame before its accessibility tree is ready.
    if ($result.error -eq 'NO_MATCH') {
        Start-Sleep -Milliseconds 450
        $result = [EdgeCard]::Read($Sku, $processId, $Market.ToLowerInvariant(), $search)
    }
    [Console]::WriteLine(($result | ConvertTo-Json -Compress))
} catch {
    [Console]::WriteLine('{"error":"UNAVAILABLE"}')
}
