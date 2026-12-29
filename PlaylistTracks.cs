using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace Klaxio
{
    /// <summary>
    /// Reads every song of a playlist.
    ///
    /// The embedded YouTube player only ever reports the first 200 entries, so
    /// the list is paged through here, the same way the YouTube sites do it.
    /// Both sites are asked because neither knows everything: YouTube Music
    /// drops whatever is not music, youtube.com hides some playable songs.
    ///
    /// This is not a documented API. The browser falls back to the player's own
    /// list when the answer is not complete.
    /// </summary>
    static class PlaylistTracks
    {
        /// <summary>One of the two sites, and what it wants to be told about the client.</summary>
        record Source(string Origin, string ClientName, string ClientVersion);

        static readonly Source[] _sources =
        {
            new Source("https://music.youtube.com", "WEB_REMIX", "1.20250101.01.00"),
            new Source("https://www.youtube.com",   "WEB",       "2.20250101.00.00"),
        };

        /// <summary>YouTube caps playlists at 5000 entries and sends 100 per page.</summary>
        const int MaxPages = 60;

        static readonly Regex ValidId = new Regex("^[A-Za-z0-9_-]+$", RegexOptions.Compiled);

        // The pages are several hundred KB of repetitive JSON each, so compression pays off.
        static readonly HttpClient _http =
            new HttpClient(new HttpClientHandler { AutomaticDecompression = DecompressionMethods.All })
            {
                Timeout = TimeSpan.FromSeconds(10)
            };

        /// <summary>JSON for the browser: the video ids, and whether that is known to be all of them.</summary>
        public static async Task<string> GetJsonAsync(string listId)
        {
            var ids      = new List<string>();
            var complete = false;

            if (listId != null && ValidId.IsMatch(listId))
            {
                var results = await Task.WhenAll(_sources.Select(s => ReadAsync(s, listId)));
                ids      = results.SelectMany(r => r.Ids).Distinct().ToList();
                complete = ids.Count > 0 && results.All(r => r.Complete);
            }
            return JsonSerializer.Serialize(new { ids, complete });
        }

        static async Task<(List<string> Ids, bool Complete)> ReadAsync(Source source, string listId)
        {
            var ids = new List<string>();
            try
            {
                var    seen    = new HashSet<string>();
                string visitor = null;
                string token   = null;

                for (var i = 0; i < MaxPages; i++)
                {
                    using var page = await FetchAsync(source, listId, token, visitor);

                    // Without the visitor id of the first answer every further page starts over.
                    visitor ??= VisitorId(page.RootElement);

                    var added = 0;
                    token = null;
                    foreach (var (name, value) in Properties(page.RootElement))
                    {
                        if (name == "continuationCommand") token ??= Str(value, "token");

                        var id = VideoId(name, value);
                        if (id == null || !seen.Add(id)) continue;
                        ids.Add(id);
                        added++;
                    }
                    if (token == null || added == 0) return (ids, true);
                }
            }
            catch (Exception e)
            {
                Console.WriteLine(L.Get("PlaylistTracksFailed", source.Origin, e.Message));
            }
            return (ids, false);
        }

        static async Task<JsonDocument> FetchAsync(Source source, string listId, string token, string visitor)
        {
            var client = new Dictionary<string, string>
            {
                ["clientName"]    = source.ClientName,
                ["clientVersion"] = source.ClientVersion,
            };
            if (visitor != null) client["visitorData"] = visitor;

            var request = new Dictionary<string, object> { ["context"] = new { client } };
            if (token == null) request["browseId"]     = "VL" + listId;
            else               request["continuation"] = token;

            using var body     = new StringContent(JsonSerializer.Serialize(request), Encoding.UTF8, "application/json");
            using var response = await _http.PostAsync(source.Origin + "/youtubei/v1/browse?prettyPrint=false", body);
            response.EnsureSuccessStatusCode();

            using var stream = await response.Content.ReadAsStreamAsync();
            return await JsonDocument.ParseAsync(stream);
        }

        static string VisitorId(JsonElement page) =>
            page.TryGetProperty("responseContext", out var context) ? Str(context, "visitorData") : null;

        /// <summary>The video a list entry stands for, or null for anything that cannot be played.</summary>
        static string VideoId(string name, JsonElement value)
        {
            switch (name)
            {
                // music.youtube.com
                case "musicResponsiveListItemRenderer":
                    if ((Str(value, "musicItemRendererDisplayPolicy") ?? "").Contains("GREY_OUT")) return null;
                    return value.TryGetProperty("playlistItemData", out var item) ? Str(item, "videoId") : null;

                // www.youtube.com, which is moving from the first form to the second
                case "playlistVideoRenderer":
                    return Str(value, "videoId");
                case "lockupViewModel":
                    return Str(value, "contentType") == "LOCKUP_CONTENT_TYPE_VIDEO" ? Str(value, "contentId") : null;

                default:
                    return null;
            }
        }

        /// <summary>
        /// Every property that holds an object, in document order. The entries sit
        /// deep inside layout containers that change often, so look for them by name.
        /// </summary>
        static IEnumerable<(string Name, JsonElement Value)> Properties(JsonElement node)
        {
            if (node.ValueKind == JsonValueKind.Array)
            {
                foreach (var child in node.EnumerateArray())
                    foreach (var found in Properties(child)) yield return found;
            }
            else if (node.ValueKind == JsonValueKind.Object)
            {
                foreach (var property in node.EnumerateObject())
                {
                    if (property.Value.ValueKind == JsonValueKind.Object) yield return (property.Name, property.Value);
                    foreach (var found in Properties(property.Value)) yield return found;
                }
            }
        }

        static string Str(JsonElement node, string name) =>
            node.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    }
}
