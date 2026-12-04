// UN dashboard. Public sources only, no API keys.
// Sources (the same set as the project repo, github.com/ILZ135127/Un_Dashboard_2026):
//   Articles   Wikipedia
//   News       Google News and Bing News (RSS read through rss2json), GDELT, Wikinews
//   Videos     Piped video search, linked to YouTube
//   Posts      Reddit (RSS through rss2json), Lemmy, Mastodon
//   Weather    Open-Meteo forecast, NOAA GFS, DWD ICON, Open-Meteo archive, National Weather Service
//   Air        Open-Meteo air quality
//   Places     Open-Meteo geocoding, plus the country and region list in places.js
//   Pictures   Esri World Imagery, NASA GIBS (MODIS), NASA Image and Video Library

const form = document.querySelector("#search-form");
const input = document.querySelector("#query");
const status = document.querySelector("#status");
const PLANT = {
    name: "Iowa Army Ammunition Plant, Middletown, Iowa, United States",
    latitude: 40.80944,
    longitude: -91.26889,
    timezone: "America/Chicago",
    countryCode: "US",
    zoom: 14
};
const BLOCKED = /\b(porn|porno|pornography|xxx|nsfw|hentai|nude|nudity|naked|erotic|erotica|orgasm|penis|vagina|genital|genitals|fetish|onlyfans|prostitution|escort|bestiality|snuff|sex|sexual|sexting)\b/i;
const RSS = "https://api.rss2json.com/v1/api.json?rss_url=";

let hiddenCount = 0;
let map;
let marker;
let mapLayers = {};
let mapLayerKey = "";
let currentPlace = { ...PLANT };
let searchToken = 0;
let chosen = null; // { query, place } when a place was picked from the suggestions

/* ---------- Start ---------------------------------------------------- */

form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) {
        status.textContent = "Type a place, topic, or event.";
        input.focus();
        return;
    }
    runSearch(query);
});

document.querySelector("#filter-country").addEventListener("change", () => {
    fillRegions();
    rerun();
});
document.querySelector("#filter-region").addEventListener("change", rerun);
document.querySelector("#filter-time").addEventListener("change", () => {
    syncDateField();
    if (filters().time !== "date" || filters().date) rerun();
});
document.querySelector("#filter-date").addEventListener("change", () => {
    if (filters().time === "date") rerun();
});
document.querySelectorAll("[data-home]").forEach((link) => link.addEventListener("click", (event) => {
    event.preventDefault();
    showHome();
}));
document.querySelectorAll("[data-try]").forEach((button) => button.addEventListener("click", () => {
    runSearch(button.dataset.try);
}));


function rerun() {
    const query = input.value.trim() || regionOrCountryName();
    if (document.body.classList.contains("is-home") || !query) return;
    runSearch(query);
}

/* ---------- Home and dashboard -------------------------------------- */

function showHome() {
    document.querySelector("#home-slot").append(form);
    document.body.classList.add("is-home");
    document.querySelector("#app").inert = true;
    document.querySelector("#home").inert = false;
    input.value = "";
    document.querySelector("#search-clear").hidden = true;
    chosen = null;
    status.textContent = "";
    hideSuggestions();
    history.replaceState(null, "", location.pathname);
    window.scrollTo(0, 0);
    input.focus();
}

function showDashboard() {
    if (!document.body.classList.contains("is-home")) return;
    document.querySelector("#header-slot").append(form);
    document.body.classList.remove("is-home");
    document.querySelector("#app").inert = false;
    document.querySelector("#home").inert = true;
    window.scrollTo(0, 0);
    setTimeout(() => map && map.invalidateSize(), 60);
}

/* ---------- Countries and regions (places.js) ----------------------- */

function countryList() {
    return typeof PLACES_INDEX === "undefined" ? [] : PLACES_INDEX;
}

function countryRecord(code) {
    return countryList().find((item) => item.code === code) || null;
}

function fillCountries() {
    const select = document.querySelector("#filter-country");
    const countries = countryList().slice().sort((a, b) => a.name.localeCompare(b.name));
    const any = new Option("All countries", "");
    select.replaceChildren(any, ...countries.map((country) => new Option(country.name, country.code)));
}

function fillRegions() {
    const select = document.querySelector("#filter-region");
    const record = countryRecord(document.querySelector("#filter-country").value);
    const states = record ? record.states.slice().sort((a, b) => a.localeCompare(b)) : [];
    select.replaceChildren(
        new Option(record ? `All of ${record.name}` : "All regions", ""),
        ...states.map((state) => new Option(state, state))
    );
    select.disabled = !states.length;
}

function syncDateField() {
    document.querySelector("#date-label").hidden = filters().time !== "date";
}

function localDateInput() {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function filters() {
    return {
        country: document.querySelector("#filter-country").value,
        region: document.querySelector("#filter-region").value,
        time: document.querySelector("#filter-time").value,
        date: document.querySelector("#filter-date").value
    };
}

function regionOrCountryName() {
    const { country, region } = filters();
    const record = countryRecord(country);
    return region || (record ? record.name : "");
}

function focusedQuery(query) {
    const { country, region } = filters();
    const record = countryRecord(country);
    const extras = [];
    if (region && !query.toLowerCase().includes(region.toLowerCase())) extras.push(region);
    if (record && !query.toLowerCase().includes(record.name.toLowerCase())) extras.push(record.name);
    return [query, ...extras].join(" ").trim();
}

/* ---------- Search ---------------------------------------------------- */

function runSearch(query, place) {
    query = String(query || "").trim();
    if (!query) return Promise.resolve();
    if (place) chosen = { query, place };
    else if (!chosen || chosen.query !== query) chosen = null;
    showDashboard();
    hideSuggestions();
    input.value = query;
    document.querySelector("#search-clear").hidden = false;
    history.replaceState(null, "", `${location.pathname}?q=${encodeURIComponent(query)}`);
    const token = ++searchToken;
    hiddenCount = 0;
    for (const id of ["#count-articles", "#count-news", "#count-videos", "#count-posts", "#kpi-aqi", "#kpi-temp"]) {
        document.querySelector(id).textContent = "…";
    }
    document.querySelector("#result-title").textContent = query;
    document.querySelector("#place-line").textContent = "Finding the place…";
    status.textContent = "";
    const fixed = chosen && !filters().region ? chosen.place : null;
    return (fixed ? Promise.resolve(fixed) : placeFor(query)).then((found) => {
        if (token !== searchToken) return null;
        currentPlace = found;
        moveMap(found);
        applyTimeLayer();
        paintPlace(found);
        toggleOfficialReport(query, found);
        return Promise.allSettled([
            loadArticles(query, token),
            loadNews(query, token),
            loadVideos(query, token),
            loadPosts(query, token),
            loadWeather(found, token),
            loadAir(found, token),
            loadPictures(query, found, token)
        ]);
    });
}

function paintPlace(place) {
    const zone = place.timezone || "UTC";
    document.querySelector("#place-name").textContent = place.name;
    document.querySelector("#place-coords").textContent = `${place.latitude.toFixed(3)}, ${place.longitude.toFixed(3)}`;
    document.querySelector("#place-line").textContent = `Local time ${clockIn(zone)}`;
}

function toggleOfficialReport(query, place) {
    const iowa = /iowa army ammunition/i.test(place.name) || /lead azide|iowa army ammunition/i.test(query);
    document.querySelector("#report-card").hidden = !iowa;
}

/* ---------- Live suggestions ------------------------------------------ */

const suggest = document.querySelector("#suggest");
let suggestTimer = 0;
let suggestToken = 0;
let suggestItems = [];
let activeIndex = -1;

input.addEventListener("input", () => {
    document.querySelector("#search-clear").hidden = !input.value;
    clearTimeout(suggestTimer);
    const text = input.value.trim();
    if (text.length < 2) {
        hideSuggestions();
        return;
    }
    suggestTimer = setTimeout(() => buildSuggestions(text), 220);
});
input.addEventListener("keydown", (event) => {
    if (suggest.hidden || !suggestItems.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        activeIndex = (activeIndex + step + suggestItems.length) % suggestItems.length;
        paintActive();
    } else if (event.key === "Enter" && activeIndex >= 0) {
        event.preventDefault();
        pickSuggestion(suggestItems[activeIndex]);
    } else if (event.key === "Escape") {
        hideSuggestions();
    }
});
input.addEventListener("blur", () => setTimeout(hideSuggestions, 150));
document.querySelector("#search-clear").addEventListener("click", () => {
    input.value = "";
    document.querySelector("#search-clear").hidden = true;
    hideSuggestions();
    input.focus();
});
suggest.addEventListener("mousedown", (event) => {
    const row = event.target.closest("[data-index]");
    if (!row) return;
    event.preventDefault();
    pickSuggestion(suggestItems[Number(row.dataset.index)]);
});

async function buildSuggestions(text) {
    const token = ++suggestToken;
    const lower = text.toLowerCase();
    const items = [{ kind: "topic", label: text, detail: "News, articles, videos, and posts" }];
    countryList().filter((country) => country.name.toLowerCase().startsWith(lower)).slice(0, 2)
        .forEach((country) => items.push({ kind: "country", label: country.name, detail: "Country", code: country.code }));
    renderSuggestions(items, true);
    try {
        const data = await getJson(
            `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(text)}&count=6&language=en&format=json`
        );
        if (token !== suggestToken) return;
        for (const hit of data.results || []) {
            if (String(hit.feature_code || "").startsWith("PCL") && items.some((item) => item.kind === "country" && item.code === hit.country_code)) continue;
            items.push({ kind: "place", label: hit.name, detail: [hit.admin1, hit.country].filter(Boolean).join(", "), place: placeFromHit(hit) });
        }
    } catch {
        // Suggestions are a convenience; pressing Enter still searches.
    }
    if (token !== suggestToken) return;
    renderSuggestions(items.slice(0, 8), false);
}

function renderSuggestions(items, loading) {
    suggestItems = items;
    activeIndex = -1;
    suggest.replaceChildren();
    items.forEach((item, index) => {
        const row = document.createElement("li");
        row.id = `suggest-${index}`;
        row.setAttribute("role", "option");
        row.dataset.index = String(index);
        row.className = `suggest-item is-${item.kind}`;
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("class", "icon");
        icon.setAttribute("aria-hidden", "true");
        const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
        use.setAttribute("href", item.kind === "topic" ? "#i-search" : item.kind === "country" ? "#i-globe" : "#i-pin");
        icon.append(use);
        const label = document.createElement("span");
        label.className = "suggest-label";
        label.textContent = item.kind === "topic" ? `Search for “${item.label}”` : item.label;
        const detail = document.createElement("span");
        detail.className = "suggest-detail";
        detail.textContent = item.detail;
        row.append(icon, label, detail);
        suggest.append(row);
    });
    if (loading) {
        const row = document.createElement("li");
        row.className = "suggest-loading";
        row.textContent = "Finding places…";
        suggest.append(row);
    }
    suggest.hidden = false;
    input.setAttribute("aria-expanded", "true");
}

function paintActive() {
    [...suggest.querySelectorAll("[data-index]")].forEach((row, index) => {
        row.classList.toggle("is-active", index === activeIndex);
        row.setAttribute("aria-selected", String(index === activeIndex));
    });
    if (activeIndex >= 0) input.setAttribute("aria-activedescendant", `suggest-${activeIndex}`);
}

function hideSuggestions() {
    suggestToken += 1;
    suggest.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
}

function pickSuggestion(item) {
    if (!item) return;
    if (item.kind === "country") {
        document.querySelector("#filter-country").value = item.code;
        fillRegions();
        runSearch(item.label);
    } else if (item.kind === "place") {
        if (item.place.countryCode && countryRecord(item.place.countryCode)) {
            document.querySelector("#filter-country").value = item.place.countryCode;
            fillRegions();
        }
        runSearch(item.label, item.place);
    } else {
        runSearch(item.label);
    }
}

/* ---------- Places ----------------------------------------------------- */

async function placeFor(query) {
    const { country, region } = filters();
    const record = countryRecord(country);
    if (!region && (!country || country === "US") && /lead azide|iowa army ammunition|middletown/i.test(query)) {
        return { ...PLANT };
    }
    try {
        if (region) {
            const hit = await geocode(region, country, true);
            if (hit) return { ...hit, zoom: Math.min(hit.zoom, 8) };
        }
        const fromQuery = await geocode(query, country, false);
        if (fromQuery) return fromQuery;
        if (record) {
            const hit = await geocode(record.name, country, true);
            if (hit) return { ...hit, zoom: 5 };
        }
    } catch {
        // Geocoding failed. Use a fallback place below.
    }
    if (!country && /illinois|iowa|ammunition/i.test(query)) return { ...PLANT };
    return {
        name: record ? record.name : "No single place matched, showing the world",
        latitude: 20,
        longitude: 0,
        timezone: "UTC",
        countryCode: country || "",
        zoom: record ? 3 : 2
    };
}

async function geocode(name, countryCode, acceptAny) {
    // The geocoder matches place names, so try the whole phrase, then its first part.
    const tries = [name, name.split(",")[0]].filter((value, index, list) => value && list.indexOf(value) === index);
    for (const attempt of tries) {
        const data = await getJson(
            `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(attempt.trim())}&count=8&language=en&format=json`
        );
        const results = data.results || [];
        const pool = countryCode ? results.filter((item) => item.country_code === countryCode) : results;
        const hit = acceptAny ? pool[0] : pool.find((item) => geocodeAccept(name, item));
        if (hit) return placeFromHit(hit, countryCode);
    }
    return null;
}

function placeFromHit(hit, countryCode = "") {
    const label = [hit.name, hit.admin1, hit.country].filter((part, index, list) => part && list.indexOf(part) === index).join(", ");
    const code = String(hit.feature_code || "");
    return {
        name: label,
        latitude: hit.latitude,
        longitude: hit.longitude,
        timezone: hit.timezone || "UTC",
        countryCode: hit.country_code || countryCode || "",
        zoom: code.startsWith("PCL") ? 5 : code.startsWith("ADM") ? 7 : 11
    };
}

function geocodeAccept(query, hit) {
    const name = String(hit.name || "").toLowerCase();
    const words = (query.toLowerCase().match(/[a-z0-9]+/g) || []).filter((word) => word.length > 2);
    if (!words.length) return true;
    return words.some((word) => name.includes(word));
}

function clockIn(zone) {
    try {
        return new Date().toLocaleString(undefined, {
            timeZone: zone, weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short"
        });
    } catch {
        return new Date().toLocaleString();
    }
}

/* ---------- Time window ------------------------------------------------ */

function timeWindow() {
    const { time, date } = filters();
    const now = new Date();
    if (time === "24h") return { start: new Date(now.getTime() - 86400000), end: now, label: "Past 24 hours", when: "1d" };
    if (time === "7d") return { start: new Date(now.getTime() - 7 * 86400000), end: now, label: "Past 7 days", when: "7d" };
    if (time === "30d") return { start: new Date(now.getTime() - 30 * 86400000), end: now, label: "Past 30 days", when: "30d" };
    if (time === "date" && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return { start: new Date(`${date}T00:00:00Z`), end: new Date(`${date}T23:59:59Z`), label: labelDay(date, true), day: date };
    }
    return { start: null, end: null, label: "Any time" };
}

function inTime(iso) {
    const span = timeWindow();
    if (!span.start) return true;
    const date = parseWhen(iso);
    if (!date) return false;
    // A day filter keeps a little slack so time zones don't drop same-day items.
    const slack = span.day ? 12 * 3600000 : 0;
    return date.getTime() >= span.start.getTime() - slack && date.getTime() <= span.end.getTime() + slack;
}

function focusDay() {
    return timeWindow().day || "";
}

function todayIn(zone) {
    try {
        return new Intl.DateTimeFormat("en-CA", { timeZone: zone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    } catch {
        return localDateInput();
    }
}

function pictureDate() {
    const chosenDay = focusDay();
    // NASA publishes a day's full imagery two to three days later.
    const latest = isoDay(new Date(Date.now() - 3 * 86400000));
    return !chosenDay || chosenDay > latest ? latest : chosenDay;
}

function satelliteDates() {
    const day = pictureDate();
    return { before: shiftDay(day, -1), day, after: shiftDay(day, 1) };
}

function shiftDay(day, amount) {
    const date = new Date(`${day}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + amount);
    return isoDay(date);
}

function isoDay(date) {
    return date.toISOString().slice(0, 10);
}

function labelDay(day, withYear = false) {
    return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
        month: "short", day: "numeric", year: withYear ? "numeric" : undefined, timeZone: "UTC"
    });
}

/* ---------- Articles: Wikipedia ---------------------------------------- */

async function loadArticles(query, token) {
    const box = document.querySelector("#articles");
    const count = document.querySelector("#count-articles");
    setLoading(box, "Loading articles…");
    try {
        const words = focusedQuery(query);
        let pages = pagesFrom(await getJson(wikiUrl("https://en.wikipedia.org", words)));
        if (!pages.length && words !== query) pages = pagesFrom(await getJson(wikiUrl("https://en.wikipedia.org", query)));
        if (token !== searchToken) return;
        const items = pages.filter((page) => allowed(query, page.title, page.extract, true)).slice(0, 6);
        count.textContent = String(items.length);
        if (!items.length) return setMessage(box, "No Wikipedia articles matched these words.");
        fillTextResults(box, items.map((page) => ({ title: page.title, url: page.fullurl, text: page.extract })));
    } catch {
        if (token !== searchToken) return;
        count.textContent = "0";
        setMessage(box, "Articles could not be loaded. Try Refresh.");
    }
}

/* ---------- News: Google News, Bing News, GDELT, Wikinews -------------- */

async function loadNews(query, token) {
    const box = document.querySelector("#news");
    const source = document.querySelector("#news-source");
    const count = document.querySelector("#count-news");
    const words = focusedQuery(query);
    setLoading(box, "Loading news…");
    const attempts = [
        ["Google News", () => rssHeadlines(googleNewsUrl(words), query)],
        ["Bing News", () => rssHeadlines(`https://www.bing.com/news/search?q=${encodeURIComponent(words)}&format=rss`, query)],
        ["GDELT news archive", () => gdeltHeadlines(words, query)],
        ["Wikinews", () => wikinewsHeadlines(query)]
    ];
    for (const [name, load] of attempts) {
        try {
            const stories = await load();
            if (token !== searchToken) return;
            if (!stories.length) continue;
            source.textContent = name;
            count.textContent = String(stories.length);
            fillTextResults(box, stories);
            return;
        } catch {
            // Try the next news source.
        }
    }
    if (token !== searchToken) return;
    source.textContent = "Google News, Bing News, GDELT, Wikinews";
    count.textContent = "0";
    setMessage(box, `No news stories matched${timeWindow().start ? " in this time range" : ""}.`);
}

function googleNewsUrl(words) {
    const span = timeWindow();
    let q = words;
    if (span.when) q += ` when:${span.when}`;
    if (span.day) q += ` after:${shiftDay(span.day, -1)} before:${shiftDay(span.day, 1)}`;
    return `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
}

async function rssHeadlines(feed, query) {
    const data = await getJson(`${RSS}${encodeURIComponent(feed)}`);
    if (data.status && data.status !== "ok") throw new Error(data.message || "rss");
    const seen = new Set();
    return (Array.isArray(data.items) ? data.items : []).filter((item) => {
        if (!item.title || !item.link || !inTime(item.pubDate)) return false;
        if (!allowed(query, item.title, item.description || "", true)) return false;
        const key = splitHeadline(item.title).title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }).slice(0, 6).map((item) => {
        const split = splitHeadline(item.title);
        return { title: split.title, url: item.link, text: split.source || item.author || "", meta: formatPublished(item.pubDate) };
    });
}

async function gdeltHeadlines(words, query) {
    const span = timeWindow();
    const stampOf = (date) => date.toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const dates = span.start ? `&startdatetime=${stampOf(span.start)}&enddatetime=${stampOf(span.end)}` : "";
    const data = await getJson(
        `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(words)}&mode=ArtList&maxrecords=8&format=json&sort=datedesc${dates}`
    );
    return (Array.isArray(data.articles) ? data.articles : [])
        .filter((article) => article.title && article.url && allowed(query, article.title, article.domain, true))
        .slice(0, 6)
        .map((article) => ({ title: article.title, url: article.url, text: article.domain || "", meta: formatSeen(article.seendate) }));
}

async function wikinewsHeadlines(query) {
    const pages = pagesFrom(await getJson(wikiUrl("https://en.wikinews.org", query)));
    return pages.filter((page) => allowed(query, page.title, page.extract, true)).slice(0, 6)
        .map((page) => ({ title: page.title, url: page.fullurl, text: page.extract }));
}

/* ---------- Videos: Piped search, linked to YouTube ---------------------- */

async function loadVideos(query, token) {
    const box = document.querySelector("#videos");
    const count = document.querySelector("#count-videos");
    setLoading(box, "Loading videos…");
    try {
        const words = focusedQuery(query);
        const data = await getJson(`https://api.piped.private.coffee/search?q=${encodeURIComponent(`${words} news`)}&filter=videos`);
        if (token !== searchToken) return;
        const items = Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
        const seen = new Set();
        const videos = [];
        for (const item of items) {
            const id = videoId(item.url || item.id || "");
            if (!id || seen.has(id) || (item.duration != null && item.duration < 0)) continue;
            const title = item.title || "News video";
            const channel = item.uploaderName || item.uploader || "YouTube";
            const when = item.uploadedDate || "";
            const iso = item.uploaded > 0 ? new Date(item.uploaded).toISOString() : relativeToIso(when);
            if (timeWindow().start && !inTime(iso)) continue;
            if (!allowed(query, title, channel, true)) continue;
            seen.add(id);
            videos.push({
                title,
                url: `https://www.youtube.com/watch?v=${id}`,
                text: channel,
                meta: [when, item.duration > 0 ? duration(item.duration) : ""].filter(Boolean).join(" · "),
                images: [{ src: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, alt: "" }],
                video: true
            });
        }
        const list = videos.slice(0, 6);
        count.textContent = String(list.length);
        if (!list.length) return setMessage(box, "No news videos matched these words.");
        fillTextResults(box, list);
    } catch {
        if (token !== searchToken) return;
        count.textContent = "0";
        setMessage(box, "Videos could not be loaded. Try Refresh.");
    }
}

function duration(seconds) {
    const m = Math.floor(seconds / 60);
    const s = String(Math.floor(seconds % 60)).padStart(2, "0");
    return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function videoId(value) {
    const text = String(value || "");
    const match = text.match(/(?:v=|\/vi\/|youtu\.be\/|\/shorts\/)([A-Za-z0-9_-]{11})/) || text.match(/^([A-Za-z0-9_-]{11})$/);
    return match ? match[1] : "";
}

function relativeToIso(text) {
    const value = String(text || "").toLowerCase();
    const amount = Number((value.match(/\d+/) || [])[0]);
    if (!amount) return "";
    const units = { minute: 60000, hour: 3600000, day: 86400000, week: 604800000, month: 2592000000, year: 31536000000 };
    const unit = Object.keys(units).find((name) => value.includes(name));
    return unit ? new Date(Date.now() - amount * units[unit]).toISOString() : "";
}

/* ---------- Social posts: Reddit, Lemmy, Mastodon ------------------------ */

async function loadPosts(query, token) {
    const box = document.querySelector("#posts");
    const source = document.querySelector("#posts-source");
    const count = document.querySelector("#count-posts");
    setLoading(box, "Loading posts…");
    const words = focusedQuery(query);
    const batches = await Promise.all([loadReddit(words), loadLemmy(words), loadMastodon(query)].map((job) => job.catch(() => [])));
    if (token !== searchToken) return;
    const seen = new Set();
    const merged = batches.flat().filter((post) => {
        if (!post || !post.url || seen.has(post.url)) return false;
        seen.add(post.url);
        return inTime(post.iso) && allowed(query, post.title, post.text, post.platform !== "Mastodon");
    });
    merged.sort((a, b) => stamp(b.iso) - stamp(a.iso));
    const visible = merged.slice(0, 8);
    const platforms = [...new Set(visible.map((post) => post.platform))];
    source.textContent = platforms.length ? platforms.join(", ") : "Reddit, Lemmy, Mastodon";
    count.textContent = String(visible.length);
    if (!visible.length) {
        return setMessage(box, `No public posts matched${timeWindow().start ? " in this time range" : ""}. Reddit, Lemmy, and Mastodon were checked.`);
    }
    fillTextResults(box, visible);
}

async function loadReddit(words) {
    const feed = `https://www.reddit.com/search.rss?q=${encodeURIComponent(words)}&sort=new`;
    const data = await getJson(`${RSS}${encodeURIComponent(feed)}`);
    if (data.status && data.status !== "ok") throw new Error(data.status);
    return (Array.isArray(data.items) ? data.items : []).slice(0, 8).map((item) => ({
        platform: "Reddit",
        title: item.title || "Reddit post",
        url: item.link,
        text: plainText(item.description || "").replace(/submitted by .*$/i, "").replace(/\[(link|comments)\]/gi, "").replace(/^\s*comments\s*$/i, "").trim(),
        meta: ["Reddit", redditName(item.author), formatPublished(item.pubDate)].filter(Boolean).join(" · "),
        iso: item.pubDate || "",
        images: []
    }));
}

function redditName(author) {
    const name = String(author || "").replace(/^\/?u\//i, "").trim();
    return name ? `u/${name}` : "";
}

async function loadLemmy(words) {
    const data = await getJson(`https://lemmy.world/api/v3/search?q=${encodeURIComponent(words)}&type_=Posts&sort=New&limit=8`);
    return (Array.isArray(data.posts) ? data.posts : []).map((entry) => {
        const post = entry.post || entry;
        const creator = entry.creator || {};
        return {
            platform: "Lemmy",
            title: post.name || "Lemmy post",
            url: post.ap_id || `https://lemmy.world/post/${post.id}`,
            text: plainText(post.body || ""),
            meta: ["Lemmy", creator.display_name || creator.name || "", formatPublished(post.published)].filter(Boolean).join(" · "),
            iso: post.published || "",
            images: []
        };
    });
}

async function loadMastodon(query) {
    const tags = socialTags(query);
    const lists = await Promise.all(tags.map((tag) =>
        getJson(`https://mastodon.social/api/v1/timelines/tag/${encodeURIComponent(tag)}?limit=8`).catch(() => [])
    ));
    return lists.flat().filter((post) => post && !post.sensitive).map((post) => ({
        platform: "Mastodon",
        title: (post.account && (post.account.display_name || post.account.username)) || "Mastodon",
        url: post.url,
        text: plainText(post.content || ""),
        meta: ["Mastodon", formatPublished(post.created_at)].filter(Boolean).join(" · "),
        iso: post.created_at || "",
        images: postImages(post)
    }));
}

function socialTags(query) {
    const skip = new Set(["the", "and", "for", "with", "from", "that", "this", "near", "news"]);
    const words = (query.toLowerCase().match(/[a-z0-9]+/g) || []).filter((word) => word.length > 3 && !skip.has(word));
    const joined = words.slice(0, 2).join("");
    return [...new Set([joined, ...words.slice().sort((a, b) => b.length - a.length).slice(0, 1)])].filter(Boolean);
}

function postImages(post) {
    const images = [];
    for (const media of post.media_attachments || []) {
        const src = safeImage(media.preview_url || media.url);
        if (media.type === "image" && src) images.push({ src, alt: media.description || "Image attached to this post" });
    }
    if (!images.length && post.card) {
        const src = safeImage(post.card.image);
        if (src) images.push({ src, alt: post.card.title || "Image linked from this post" });
    }
    return images.slice(0, 1);
}

/* ---------- Weather: Open-Meteo, NOAA GFS, DWD ICON, NWS, archive -------- */

async function loadWeather(place, token) {
    const box = document.querySelector("#weather");
    const source = document.querySelector("#weather-source");
    setLoading(box, "Loading weather…");
    const jobs = [
        loadMeteo(place, "https://api.open-meteo.com/v1/forecast", "Open-Meteo", true),
        loadMeteo(place, "https://api.open-meteo.com/v1/gfs", "NOAA GFS", false),
        loadMeteo(place, "https://api.open-meteo.com/v1/dwd-icon", "DWD ICON", false)
    ];
    if (place.countryCode === "US") jobs.push(loadNws(place));
    const day = focusDay();
    if (day && day !== todayIn(place.timezone)) jobs.push(loadDatedReading(place, day));
    const rows = (await Promise.all(jobs.map((job) => job.catch(() => null)))).filter(Boolean);
    if (token !== searchToken) return;
    source.textContent = rows.length ? [...new Set(rows.map((row) => row.short || row.name))].join(", ") : "Open-Meteo, NOAA GFS, DWD ICON";
    if (!rows.length) {
        document.querySelector("#kpi-temp").textContent = "–";
        return setMessage(box, "Weather could not be loaded. Try Refresh.");
    }
    paintWeather(box, rows);
}

async function loadMeteo(place, base, name, withForecast) {
    const daily = withForecast ? "&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=5" : "";
    const data = await getJson(
        `${base}?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,wind_speed_10m,wind_direction_10m,weather_code&timezone=auto&temperature_unit=fahrenheit&wind_speed_unit=mph${daily}`
    );
    const current = data.current || {};
    if (current.temperature_2m == null) throw new Error("empty");
    return {
        name,
        temp: Math.round(current.temperature_2m),
        wind: current.wind_speed_10m == null ? null : Math.round(current.wind_speed_10m),
        direction: current.wind_direction_10m,
        code: current.weather_code,
        text: weatherLabel(current.weather_code),
        forecast: withForecast ? forecastDays(data.daily) : []
    };
}

async function loadNws(place) {
    const points = await getJson(`https://api.weather.gov/points/${place.latitude.toFixed(4)},${place.longitude.toFixed(4)}`);
    const stations = await getJson(points.properties.observationStations);
    const station = (stations.features || [])[0];
    if (!station) throw new Error("No weather station");
    const latest = await getJson(`https://api.weather.gov/stations/${station.properties.stationIdentifier}/observations/latest`);
    const reading = readingFrom(latest.properties);
    if (!reading) throw new Error("No observation");
    return {
        name: `National Weather Service, ${station.properties.name}`,
        short: "National Weather Service",
        temp: reading.temp,
        wind: reading.wind,
        direction: reading.direction,
        text: reading.text,
        code: codeFromText(reading.text),
        station: true
    };
}

async function loadDatedReading(place, day) {
    const shared = `latitude=${place.latitude}&longitude=${place.longitude}&start_date=${day}&end_date=${day}&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,weather_code&timezone=auto&temperature_unit=fahrenheit&wind_speed_unit=mph`;
    for (const url of [`https://archive-api.open-meteo.com/v1/archive?${shared}`, `https://api.open-meteo.com/v1/forecast?${shared}`]) {
        try {
            const reading = hourNear((await getJson(url)).hourly, 12);
            if (!reading || reading.temp == null) continue;
            return {
                name: `Open-Meteo on ${labelDay(day)}`,
                short: "Open-Meteo archive",
                temp: Math.round(reading.temp),
                wind: reading.wind == null ? null : Math.round(reading.wind),
                direction: reading.direction,
                code: reading.code,
                text: weatherLabel(reading.code),
                dated: day
            };
        } catch {
            // Try the other weather archive.
        }
    }
    throw new Error("No dated reading");
}

function paintWeather(box, rows) {
    box.replaceChildren();
    const lead = rows.find((row) => row.station) || rows.find((row) => row.name === "Open-Meteo") || rows.find((row) => !row.dated);
    if (lead) {
        const now = document.createElement("div");
        now.className = "wx-now";
        const glyph = weatherGlyph(weatherKind(lead.code));
        glyph.setAttribute("role", "img");
        glyph.setAttribute("aria-label", lead.text || "Weather");
        const temp = document.createElement("p");
        temp.className = "temp";
        temp.setAttribute("aria-label", `${lead.temp} degrees Fahrenheit`);
        temp.textContent = `${lead.temp}°`;
        const detail = document.createElement("div");
        detail.className = "wx-detail";
        const label = document.createElement("strong");
        label.textContent = lead.text || "Now";
        detail.append(label);
        if (lead.wind != null) {
            const wind = document.createElement("span");
            wind.className = "wind";
            if (lead.direction != null) wind.append(windArrow(lead.direction));
            wind.append(`${lead.wind} mph${lead.direction == null ? "" : ` from the ${windFrom(lead.direction)}`}`);
            detail.append(wind);
        }
        const from = document.createElement("span");
        from.className = "wx-from";
        from.textContent = lead.name;
        detail.append(from);
        now.append(glyph, temp, detail);
        box.append(now);
    }
    const dated = rows.find((row) => row.dated);
    if (dated) {
        const then = document.createElement("div");
        then.className = "wx-then";
        const heading = document.createElement("strong");
        heading.textContent = `${labelDay(dated.dated)} at noon`;
        const line = document.createElement("span");
        line.textContent = [`${dated.temp}°F`, dated.text, dated.wind == null ? "" : `wind ${dated.wind} mph${dated.direction == null ? "" : ` from the ${windFrom(dated.direction)}`}`].filter(Boolean).join(", ");
        then.append(heading, line);
        box.append(then);
    }
    const forecast = (rows.find((row) => row.forecast && row.forecast.length) || {}).forecast || [];
    if (forecast.length) {
        const days = document.createElement("div");
        days.className = "wx-days";
        days.setAttribute("aria-label", "Five-day forecast");
        for (const day of forecast) {
            const cell = document.createElement("div");
            cell.className = "wx-day";
            const name = document.createElement("span");
            name.textContent = new Date(`${day.day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" });
            const glyph = weatherGlyph(weatherKind(day.code));
            glyph.setAttribute("role", "img");
            glyph.setAttribute("aria-label", weatherLabel(day.code) || "Forecast");
            const temps = document.createElement("span");
            temps.className = "wx-range";
            const high = document.createElement("b");
            high.textContent = `${day.high}°`;
            const low = document.createElement("span");
            low.textContent = day.low == null ? "" : ` ${day.low}°`;
            temps.append(high, low);
            cell.append(name, glyph, temps);
            days.append(cell);
        }
        box.append(days);
    }
    const others = rows.filter((row) => row !== lead && !row.dated);
    if (others.length) {
        const list = document.createElement("ul");
        list.className = "wx-models";
        for (const row of others) {
            const item = document.createElement("li");
            const name = document.createElement("span");
            name.textContent = row.short || row.name;
            const value = document.createElement("b");
            value.textContent = `${row.temp}°`;
            item.append(name, value);
            list.append(item);
        }
        box.append(list);
    }
}

function forecastDays(daily) {
    if (!daily || !Array.isArray(daily.time)) return [];
    return daily.time.slice(0, 5).map((day, index) => ({
        day,
        code: daily.weather_code[index],
        high: daily.temperature_2m_max[index] == null ? null : Math.round(daily.temperature_2m_max[index]),
        low: daily.temperature_2m_min[index] == null ? null : Math.round(daily.temperature_2m_min[index])
    })).filter((day) => day.high != null);
}

function readingFrom(props) {
    if (!props || !props.temperature || props.temperature.value == null) return null;
    const wind = props.windSpeed && props.windSpeed.value;
    const direction = props.windDirection && props.windDirection.value;
    return {
        temp: Math.round(props.temperature.value * 9 / 5 + 32),
        wind: wind == null ? null : Math.round(wind * 0.621371),
        direction,
        text: props.textDescription || ""
    };
}

function hourNear(hourly, hour) {
    if (!hourly || !Array.isArray(hourly.time) || !hourly.time.length) return null;
    let index = hourly.time.findIndex((value) => String(value).includes(`T${String(hour).padStart(2, "0")}:`));
    if (index < 0) index = Math.min(hour, hourly.time.length - 1);
    return {
        temp: hourly.temperature_2m[index],
        wind: hourly.wind_speed_10m[index],
        direction: hourly.wind_direction_10m[index],
        code: hourly.weather_code ? hourly.weather_code[index] : null
    };
}

function weatherLabel(code) {
    if (code == null || Number.isNaN(Number(code))) return "";
    if (code === 0) return "Clear";
    if (code <= 2) return "Partly cloudy";
    if (code <= 3) return "Cloudy";
    if (code <= 48) return "Fog";
    if (code <= 67) return "Rain";
    if (code <= 77) return "Snow";
    if (code <= 82) return "Showers";
    if (code <= 86) return "Snow";
    return "Storms";
}

function codeFromText(text) {
    const value = String(text || "").toLowerCase();
    if (value.includes("thunder")) return 95;
    if (value.includes("snow")) return 73;
    if (value.includes("rain") || value.includes("drizzle")) return 63;
    if (value.includes("fog") || value.includes("mist")) return 45;
    if (value.includes("cloud") || value.includes("overcast")) return 3;
    if (value.includes("clear") || value.includes("sunny") || value.includes("fair")) return 0;
    return 2;
}

function weatherKind(code) {
    if (code == null || Number.isNaN(Number(code))) return "cloud";
    if (code === 0) return "sun";
    if (code <= 2) return "partly";
    if (code <= 3) return "cloud";
    if (code <= 48) return "fog";
    if (code <= 67 || (code >= 80 && code <= 82)) return "rain";
    if (code <= 86) return "snow";
    return "storm";
}

function weatherGlyph(kind) {
    const art = {
        sun: '<circle cx="32" cy="32" r="10" fill="#f6b73c"/><g fill="none" stroke="#f6b73c" stroke-width="3" stroke-linecap="round"><path d="M32 6v8M32 50v8M6 32h8M50 32h8M13 13l6 6M45 45l6 6M51 13l-6 6M19 45l-6 6"/></g>',
        partly: '<circle cx="22" cy="22" r="9" fill="#f6b73c"/><path fill="#9fd3ee" d="M50 48H22a9 9 0 0 1-.6-18 12 12 0 0 1 23-2 9 9 0 0 1 5.6 20z"/>',
        cloud: '<path fill="#9fd3ee" d="M50 46H18a10 10 0 0 1-1.2-20 14 14 0 0 1 27-4 10 10 0 0 1 6.2 24z"/>',
        fog: '<g fill="none" stroke="#8aa4b5" stroke-width="4" stroke-linecap="round"><path d="M12 22h40M16 32h32M12 42h40"/></g>',
        rain: '<path fill="#9fd3ee" d="M48 34H18a8 8 0 0 1-.6-16 12 12 0 0 1 23-2 8 8 0 0 1 7.6 18z"/><g fill="#2fabe1"><path d="M22 40c0 4 3 9 3 9s3-5 3-9a3 3 0 0 0-6 0z"/><path d="M34 42c0 4 3 9 3 9s3-5 3-9a3 3 0 0 0-6 0z"/></g>',
        snow: '<path fill="#9fd3ee" d="M48 32H18a8 8 0 0 1-.6-16 12 12 0 0 1 23-2 8 8 0 0 1 7.6 18z"/><g fill="#cfe9f6" stroke="#9fd3ee"><circle cx="24" cy="44" r="3"/><circle cx="36" cy="50" r="3"/><circle cx="30" cy="40" r="2.2"/></g>',
        storm: '<path fill="#6f8fa3" d="M48 32H18a8 8 0 0 1-.6-16 12 12 0 0 1 23-2 8 8 0 0 1 7.6 18z"/><path fill="#f6b73c" d="M34 30h-8l-4 12h7l-3 12 14-16h-8l2-8z"/>'
    };
    const holder = document.createElement("span");
    holder.innerHTML = `<svg class="wx-glyph" viewBox="0 0 64 64">${art[kind] || art.cloud}</svg>`;
    return holder.firstElementChild;
}

function windArrow(degrees) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "wind-arrow");
    svg.setAttribute("aria-hidden", "true");
    svg.style.transform = `rotate(${(degrees + 180) % 360}deg)`;
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M8 1 13 12 8 9.5 3 12Z");
    svg.append(path);
    return svg;
}

function windFrom(degrees) {
    if (degrees == null || Number.isNaN(Number(degrees))) return "";
    const names = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
    return names[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
}

/* ---------- Air quality: Open-Meteo ------------------------------------- */

async function loadAir(place, token) {
    const box = document.querySelector("#air");
    const source = document.querySelector("#air-source");
    const kpi = document.querySelector("#kpi-aqi");
    const kpiLabel = document.querySelector("#kpi-aqi-label");
    setLoading(box, "Loading air quality…");
    try {
        const day = focusDay() || todayIn(place.timezone);
        const data = await getJson(
            `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${place.latitude}&longitude=${place.longitude}&current=us_aqi,european_aqi,pm2_5,pm10,carbon_monoxide,nitrogen_dioxide&hourly=pm2_5&timezone=auto&start_date=${day}&end_date=${day}`
        );
        if (token !== searchToken) return;
        const now = data.current || {};
        source.textContent = "Open-Meteo air quality model";
        const level = aqiLevel(now.us_aqi);
        kpi.textContent = now.us_aqi == null ? "–" : String(Math.round(now.us_aqi));
        kpiLabel.textContent = now.us_aqi == null ? "No reading" : level.name;

        box.replaceChildren();
        const head = document.createElement("div");
        head.className = "aqi-now";
        const value = document.createElement("p");
        value.className = "aqi-value";
        value.textContent = kpi.textContent;
        const label = document.createElement("div");
        label.className = "aqi-label";
        const name = document.createElement("strong");
        const swatch = document.createElement("span");
        swatch.className = "aqi-swatch";
        swatch.style.background = level.color;
        name.append(swatch, level.name);
        const sub = document.createElement("span");
        sub.textContent = now.european_aqi == null ? "US AQI right now" : `US AQI right now. European AQI ${Math.round(now.european_aqi)}`;
        label.append(name, sub);
        head.append(value, label);

        const list = document.createElement("dl");
        list.className = "pollutants";
        for (const [key, title] of [["pm2_5", "PM2.5"], ["pm10", "PM10"], ["nitrogen_dioxide", "NO₂"], ["carbon_monoxide", "CO"]]) {
            const cell = document.createElement("div");
            const dt = document.createElement("dt");
            dt.textContent = title;
            const dd = document.createElement("dd");
            dd.textContent = now[key] == null ? "–" : String(Math.round(now[key] * 10) / 10);
            if (now[key] != null) {
                const unit = document.createElement("small");
                unit.textContent = " µg/m³";
                dd.append(unit);
            }
            cell.append(dt, dd);
            list.append(cell);
        }
        box.append(head, list);

        const values = ((data.hourly || {}).pm2_5 || []).map((v) => (v == null ? 0 : v));
        if (values.length) {
            const max = Math.max(...values, 1);
            const peak = Math.round(Math.max(...values) * 10) / 10;
            const when = labelDay(day);
            const blastDay = /iowa army ammunition/i.test(place.name) && day === "2026-11-25";
            const chart = document.createElement("div");
            chart.className = "air-chart";
            const chartHead = document.createElement("div");
            chartHead.className = "air-chart-head";
            const t1 = document.createElement("span");
            t1.textContent = `Hourly PM2.5, ${when}`;
            const t2 = document.createElement("span");
            t2.textContent = `Peak ${peak} µg/m³`;
            chartHead.append(t1, t2);
            const bars = document.createElement("div");
            bars.className = "bars";
            bars.setAttribute("role", "img");
            bars.setAttribute("aria-label", `Hourly PM2.5 on ${when}, peak ${peak} micrograms per cubic metre`);
            values.forEach((v, hour) => {
                const bar = document.createElement("span");
                bar.style.height = `${Math.max(3, (v / max) * 100)}%`;
                bar.title = `${String(hour).padStart(2, "0")}:00  ${Math.round(v * 10) / 10} µg/m³`;
                if (blastDay && hour === 9) {
                    bar.className = "is-blast";
                    bar.title += " (detonation)";
                }
                bars.append(bar);
            });
            const axis = document.createElement("div");
            axis.className = "bar-axis";
            for (const tick of ["12 a.m.", "6 a.m.", "Noon", "6 p.m.", "11 p.m."]) {
                const span = document.createElement("span");
                span.textContent = tick;
                axis.append(span);
            }
            chart.append(chartHead, bars, axis);
            box.append(chart);
        }
        const note = document.createElement("p");
        note.className = "air-note";
        note.textContent = "Modelled from forecast and satellite data, not a ground monitor. It does not measure lead or other metals.";
        box.append(note);
    } catch {
        if (token !== searchToken) return;
        kpi.textContent = "–";
        kpiLabel.textContent = "Air quality unavailable";
        setMessage(box, "Air quality could not be loaded. Try Refresh.");
    }
}

function aqiLevel(aqi) {
    if (aqi == null) return { name: "No reading", color: "#9aa5b1" };
    if (aqi <= 50) return { name: "Good", color: "#3a9d23" };
    if (aqi <= 100) return { name: "Moderate", color: "#d4b200" };
    if (aqi <= 150) return { name: "Unhealthy for sensitive groups", color: "#e07b00" };
    if (aqi <= 200) return { name: "Unhealthy", color: "#d0312d" };
    if (aqi <= 300) return { name: "Very unhealthy", color: "#8f3f97" };
    return { name: "Hazardous", color: "#7e0023" };
}

/* ---------- Pictures: Esri, NASA GIBS, NASA Image Library ---------------- */

async function loadPictures(query, place, token) {
    const box = document.querySelector("#pictures");
    const source = document.querySelector("#pictures-source");
    setLoading(box, "Loading pictures…");
    const date = pictureDate();
    const short = place.name.split(",")[0];
    const pictures = [
        {
            title: `Aerial photo of ${short}. Esri World Imagery, not dated.`,
            url: "https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9",
            image: aerialUrl(place)
        },
        {
            title: `NASA satellite over ${short} on ${labelDay(date, true)}.`,
            url: "https://worldview.earthdata.nasa.gov/",
            image: nasaUrl(place, date)
        }
    ];
    let library = 0;
    try {
        const data = await getJson(`https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=image`);
        const items = (data.collection && data.collection.items) || [];
        for (const item of items) {
            const info = (item.data || [])[0] || {};
            const link = (item.links || []).find((l) => l.render === "image" || /\.(jpe?g|png)$/i.test(l.href || ""));
            if (!link || !safeImage(link.href) || !allowed(query, info.title, info.description || "", true)) continue;
            pictures.push({
                title: `${info.title}${info.date_created ? `, ${new Date(info.date_created).getFullYear()}` : ""}. NASA Image Library.`,
                url: `https://images.nasa.gov/details/${encodeURIComponent(info.nasa_id || "")}`,
                image: link.href
            });
            library += 1;
            if (library === 2) break;
        }
    } catch {
        // The NASA library is optional; the aerial and satellite pictures still show.
    }
    if (token !== searchToken) return;
    source.textContent = library ? "Esri, NASA GIBS, NASA Image Library" : `Esri and NASA GIBS, ${labelDay(date)}`;
    box.replaceChildren();
    for (const picture of pictures) {
        const figure = document.createElement("figure");
        figure.className = "picture";
        const frame = document.createElement("div");
        frame.className = "picture-frame";
        const image = document.createElement("img");
        image.src = picture.image;
        image.alt = picture.title;
        image.loading = "lazy";
        const zoom = document.createElement("button");
        zoom.type = "button";
        zoom.className = "zoom-hint";
        zoom.setAttribute("aria-label", "View larger");
        zoom.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-expand"/></svg>';
        frame.append(image, zoom);
        const caption = document.createElement("figcaption");
        const link = document.createElement("a");
        link.href = picture.url;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = picture.title;
        caption.append(link);
        figure.append(frame, caption);
        box.append(figure);
    }
}

function aerialUrl(place) {
    const bbox = [place.longitude - 0.04, place.latitude - 0.03, place.longitude + 0.04, place.latitude + 0.03].map((v) => v.toFixed(4)).join(",");
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=${bbox}&bboxSR=4326&size=1200,800&format=jpg&f=image`;
}

function nasaUrl(place, date) {
    const south = (place.latitude - 0.6).toFixed(3);
    const north = (place.latitude + 0.6).toFixed(3);
    const west = (place.longitude - 0.9).toFixed(3);
    const east = (place.longitude + 0.9).toFixed(3);
    return `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=MODIS_Terra_CorrectedReflectance_TrueColor&FORMAT=image/jpeg&CRS=EPSG:4326&BBOX=${south},${west},${north},${east}&WIDTH=1200&HEIGHT=800&TIME=${date}`;
}

/* ---------- Map: Esri close-up and NASA GIBS days ------------------------ */

function setupMap() {
    if (!window.L) return;
    map = L.map("map", { maxZoom: 18, zoomControl: false }).setView([PLANT.latitude, PLANT.longitude], PLANT.zoom);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    mapLayers.close = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
        attribution: "Esri World Imagery",
        maxZoom: 18,
        crossOrigin: true
    });
    ensureSatelliteLayers();
    mapLayers.close.addTo(map);
    marker = L.circleMarker([PLANT.latitude, PLANT.longitude], {
        radius: 8,
        color: "#ffffff",
        weight: 2.5,
        fillColor: "#d98e04",
        fillOpacity: 1
    }).addTo(map);
    marker.bindPopup(PLANT.name);
    document.querySelectorAll("#map-switch button").forEach((button) => {
        button.addEventListener("click", () => showMapLayer(button.dataset.layer));
    });
    window.addEventListener("resize", () => map.invalidateSize());
}

function nasaDay(date) {
    return L.tileLayer(
        `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
        { attribution: "NASA GIBS", maxNativeZoom: 9, maxZoom: 12, crossOrigin: true }
    );
}

function ensureSatelliteLayers() {
    const dates = satelliteDates();
    const key = `${dates.before}|${dates.day}|${dates.after}`;
    if (mapLayerKey !== key) {
        for (const name of ["before", "day", "after"]) {
            if (map && mapLayers[name] && map.hasLayer(mapLayers[name])) map.removeLayer(mapLayers[name]);
        }
        mapLayers.before = nasaDay(dates.before);
        mapLayers.day = nasaDay(dates.day);
        mapLayers.after = nasaDay(dates.after);
        mapLayerKey = key;
    }
    document.querySelectorAll("#map-switch button").forEach((button) => {
        if (dates[button.dataset.layer]) button.textContent = labelDay(dates[button.dataset.layer]);
    });
}

function showMapLayer(name) {
    if (!map) return;
    ensureSatelliteLayers();
    if (!mapLayers[name]) return;
    Object.values(mapLayers).forEach((layer) => {
        if (map.hasLayer(layer)) map.removeLayer(layer);
    });
    mapLayers[name].addTo(map);
    if (marker) marker.bringToFront();
    const zoom = name === "close" ? (currentPlace.zoom || 11) : Math.min(currentPlace.zoom || 8, 8);
    map.setView([currentPlace.latitude, currentPlace.longitude], zoom);
    document.querySelectorAll("#map-switch button").forEach((button) => {
        button.classList.toggle("active", button.dataset.layer === name);
    });
    const dates = satelliteDates();
    document.querySelector("#map-source").textContent = name === "close"
        ? `Esri World Imagery, ${currentPlace.name}`
        : `NASA MODIS satellite, ${labelDay(dates[name], true)}`;
}

function moveMap(place) {
    currentPlace = place;
    if (!map || !marker) return;
    marker.setLatLng([place.latitude, place.longitude]);
    marker.bindPopup(place.name);
}

function applyTimeLayer() {
    showMapLayer(focusDay() ? "day" : "close");
}

/* ---------- Shared helpers ------------------------------------------------ */

function splitHeadline(title) {
    const parts = String(title || "").split(" - ");
    if (parts.length < 2) return { title, source: "" };
    return { title: parts.slice(0, -1).join(" - "), source: parts[parts.length - 1] };
}

function parseWhen(value) {
    if (!value) return null;
    const date = new Date(String(value).trim().replace(" ", "T"));
    return Number.isNaN(date.getTime()) ? null : date;
}

function stamp(value) {
    const date = parseWhen(value);
    return date ? date.getTime() : 0;
}

function formatPublished(value) {
    const date = parseWhen(value);
    return date ? date.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
}

function formatSeen(value) {
    if (!value || value.length < 8) return "";
    const date = new Date(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T12:00:00Z`);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function allowed(query, title, text, requireMatch) {
    const blob = `${title || ""} ${text || ""}`;
    if (BLOCKED.test(blob)) {
        hiddenCount += 1;
        return false;
    }
    if (requireMatch && !isRelevant(query, blob)) {
        hiddenCount += 1;
        return false;
    }
    return true;
}

function isRelevant(query, text) {
    const skip = new Set(["the", "and", "for", "with", "from", "that", "this", "near", "news"]);
    const words = (query.toLowerCase().match(/[a-z0-9]+/g) || []).filter((word) => word.length > 2 && !skip.has(word));
    if (!words.length) return true;
    const haystack = (text || "").toLowerCase();
    return words.some((word) => haystack.includes(word));
}

function safeImage(url) {
    return typeof url === "string" && url.startsWith("https://") ? url : "";
}

function wikiUrl(site, query) {
    const params = new URLSearchParams({
        action: "query", generator: "search", gsrsearch: query, gsrlimit: "16",
        prop: "extracts|info", inprop: "url", exintro: "1", explaintext: "1", exchars: "320",
        format: "json", origin: "*"
    });
    return `${site}/w/api.php?${params.toString()}`;
}

function pagesFrom(data) {
    const pages = data.query && data.query.pages ? Object.values(data.query.pages) : [];
    return pages.filter((page) => page && page.title && page.fullurl).sort((a, b) => (a.index || 0) - (b.index || 0));
}

function fillTextResults(box, items) {
    box.replaceChildren();
    for (const item of items) {
        const block = document.createElement("article");
        block.className = item.video ? "result is-video" : "result";
        if (item.video && item.images && item.images[0]) {
            const thumb = document.createElement("a");
            thumb.className = "video-thumb";
            thumb.href = item.url;
            thumb.target = "_blank";
            thumb.rel = "noopener";
            thumb.tabIndex = -1;
            thumb.setAttribute("aria-hidden", "true");
            const img = document.createElement("img");
            img.src = item.images[0].src;
            img.alt = "";
            img.loading = "lazy";
            thumb.append(img);
            block.append(thumb);
        }
        const body = item.video ? document.createElement("div") : block;
        if (item.video) {
            body.className = "video-body";
            block.append(body);
        }
        const heading = document.createElement("h3");
        if (item.url) {
            const link = document.createElement("a");
            link.href = item.url;
            link.target = "_blank";
            link.rel = "noopener";
            link.textContent = item.title;
            heading.append(link);
        } else {
            heading.textContent = item.title;
        }
        body.append(heading);
        if (!item.video && item.images && item.images.length) {
            const gallery = document.createElement("div");
            gallery.className = "post-images";
            for (const image of item.images) {
                const photo = document.createElement("img");
                photo.src = image.src;
                photo.alt = image.alt || "";
                photo.loading = "lazy";
                gallery.append(photo);
            }
            body.append(gallery);
        }
        if (item.text) {
            const text = document.createElement("p");
            text.textContent = shorten(item.text, 280);
            body.append(text);
        }
        if (item.meta) {
            const meta = document.createElement("p");
            meta.className = "meta";
            meta.textContent = item.meta;
            body.append(meta);
        }
        box.append(block);
    }
}

function setMessage(box, message) {
    box.replaceChildren();
    const note = document.createElement("p");
    note.className = "empty";
    note.textContent = message;
    box.append(note);
}

function setLoading(box, message) {
    box.replaceChildren();
    const holder = document.createElement("div");
    holder.className = "skeleton";
    holder.setAttribute("role", "status");
    holder.setAttribute("aria-label", message);
    const lines = box.classList.contains("pictures") ? 2 : box.id === "weather" ? 3 : 6;
    for (let i = 0; i < lines; i += 1) holder.append(document.createElement("span"));
    box.append(holder);
}

function plainText(html) {
    const holder = document.createElement("template");
    holder.innerHTML = html || "";
    return holder.content.textContent.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\s+/g, " ").trim();
}

function shorten(text, limit) {
    const clean = (text || "").replace(/\s+/g, " ").trim();
    return clean.length <= limit ? clean : `${clean.slice(0, limit).trim()}…`;
}

async function getJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
}

/* ---------- Go ---------------------------------------------------------- */

fillCountries();
fillRegions();
document.querySelector("#filter-date").value = localDateInput();
syncDateField();
setupMap();
// Every visit starts on the splash screen. A shared link (?q=...) fills in the search
// so one click or Enter opens its dashboard.
const startQuery = new URLSearchParams(location.search).get("q");
const startRun = null;
showHome();
if (startQuery) {
    input.value = startQuery;
    document.querySelector("#search-clear").hidden = false;
}
