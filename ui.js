// Interface behaviour layered on top of app.js (shares its globals:
// map, marker, currentPlace, runSearch, showMapLayer, satelliteDates, labelDay).

(() => {
    const root = document.documentElement;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    /* ---------- Theme ------------------------------------------- */
    const themeButton = document.querySelector("#theme-toggle");
    function labelTheme() {
        const next = root.dataset.theme === "dark" ? "light" : "dark";
        themeButton.setAttribute("aria-label", `Switch to ${next} theme`);
        themeButton.title = `Switch to ${next} theme`;
    }
    themeButton.addEventListener("click", () => {
        root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
        try { localStorage.setItem("un-theme", root.dataset.theme); } catch (e) { /* private mode */ }
        labelTheme();
    });
    labelTheme();

    /* ---------- "/" focuses search ------------------------------ */
    const query = document.querySelector("#query");
    document.addEventListener("keydown", (event) => {
        const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
        if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey) {
            event.preventDefault();
            query.focus();
            query.select();
        }
    });

    /* ---------- Last updated + refresh -------------------------- */
    const refresh = document.querySelector("#refresh");
    const updatedAt = document.querySelector("#updated-at");
    function stamp() {
        const time = new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
        updatedAt.textContent = `Updated ${time}`;
        refresh.classList.remove("is-loading");
        refresh.title = "Load the latest results";
    }
    function loading() {
        updatedAt.textContent = "Updating…";
        refresh.classList.add("is-loading");
    }
    const baseRun = runSearch;
    // eslint-disable-next-line no-global-assign
    runSearch = function (...args) {
        if (!String(args[0] || "").trim()) return baseRun(...args);
        loading();
        const result = baseRun(...args);
        Promise.resolve(result).finally(stamp);
        return result;
    };
    if (startRun) {
        loading();
        Promise.resolve(startRun).finally(stamp);
    }
    refresh.addEventListener("click", () => runSearch(query.value.trim()));

    /* ---------- KPI row mirrors weather + news source ----------- */
    const weatherBox = document.querySelector("#weather");
    const kpiTemp = document.querySelector("#kpi-temp");
    const kpiWind = document.querySelector("#kpi-wind");
    new MutationObserver(() => {
        if (weatherBox.querySelector(".skeleton")) return;
        const temp = weatherBox.querySelector(".temp");
        const wind = weatherBox.querySelector(".wind");
        const value = temp ? temp.textContent.trim() : "";
        kpiTemp.textContent = value && value !== "–" ? `${value}F` : "–";
        kpiWind.textContent = wind ? `Wind ${wind.textContent.trim()}` : temp ? "No wind reading" : "Weather unavailable";
    }).observe(weatherBox, { childList: true, subtree: true });

    const newsSource = document.querySelector("#news-source");
    const kpiNews = document.querySelector("#kpi-news-source");
    new MutationObserver(() => { kpiNews.textContent = newsSource.textContent; })
        .observe(newsSource, { childList: true, characterData: true, subtree: true });

    /* ---------- Full-screen map --------------------------------- */
    const scrim = document.querySelector("#scrim");
    let expanded = null;
    let lastFocus = null;

    function setExpandIcon(panel, open) {
        panel.querySelectorAll("[data-expand]").forEach((button) => {
            button.querySelector("use").setAttribute("href", open ? "#i-close" : "#i-expand");
            button.title = open ? "Exit full screen" : "Full screen";
        });
    }
    function collapse() {
        if (!expanded) return;
        expanded.classList.remove("is-expanded");
        setExpandIcon(expanded, false);
        scrim.hidden = true;
        document.body.style.overflow = "";
        expanded = null;
        if (typeof map !== "undefined" && map) setTimeout(() => map.invalidateSize(), 60);
        if (lastFocus) lastFocus.focus();
    }
    function expand(panel, trigger) {
        if (expanded === panel) return collapse();
        expanded = panel;
        lastFocus = trigger;
        panel.classList.add("is-expanded");
        setExpandIcon(panel, true);
        scrim.hidden = false;
        document.body.style.overflow = "hidden";
        if (typeof map !== "undefined" && map) setTimeout(() => map.invalidateSize(), 60);
    }
    document.querySelectorAll("[data-expand]").forEach((button) => {
        button.addEventListener("click", () => expand(document.querySelector(button.dataset.expand), button));
    });
    scrim.addEventListener("click", collapse);
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && expanded && !lightbox.open) collapse();
    });

    /* ---------- Picture viewer ---------------------------------- */
    const lightbox = document.querySelector("#lightbox");
    const lightboxImg = document.querySelector("#lightbox-img");
    const lightboxCaption = document.querySelector("#lightbox-caption");
    document.querySelector("#pictures").addEventListener("click", (event) => {
        const frame = event.target.closest(".picture-frame");
        if (!frame) return;
        const img = frame.querySelector("img");
        lightboxImg.src = img.src;
        lightboxImg.alt = img.alt;
        lightboxCaption.textContent = img.alt;
        lightbox.showModal();
    });
    document.querySelector("#lightbox-close").addEventListener("click", () => lightbox.close());
    lightbox.addEventListener("click", (event) => {
        if (event.target === lightbox) lightbox.close();
    });

    /* ---------- Export a report PDF ----------------------------- */
    // Builds a written report (real text, clickable links, page breaks)
    // from what the dashboard is showing, instead of a screenshot.
    const exportButton = document.querySelector("#export");
    const exportLabel = document.querySelector("#export-label");
    const pdfLibraries = [
        "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js",
        "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"
    ];
    function loadScript(src) {
        return new Promise((resolve, reject) => {
            if (document.querySelector(`script[src="${src}"]`)) return resolve();
            const script = document.createElement("script");
            script.src = src;
            script.onload = resolve;
            script.onerror = () => reject(new Error(`Could not load ${src}`));
            document.head.append(script);
        });
    }
    const pad = (n) => String(n).padStart(2, "0");
    function localDate() {
        const now = new Date();
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    }
    const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
    const selectedText = (id) => {
        const select = document.querySelector(id);
        return select ? text(select.options[select.selectedIndex]) : "";
    };
    // The built-in PDF font only covers Western characters.
    function clean(value) {
        return String(value || "")
            .replace(/₂/g, "2").replace(/[‐-‒]/g, "-").replace(/ /g, " ")
            .replace(/[^\x20-\x7e -ÿ–—‘’“”•…€™]/g, "")
            .replace(/\s+/g, " ")
            .trim();
    }
    function results(box, outletFirst = false) {
        return [...box.querySelectorAll(".result")].map((item) => {
            const link = item.querySelector("h3 a");
            const paras = [...item.querySelectorAll(":scope > p, :scope > .video-body > p")];
            const meta = paras.filter((p) => p.classList.contains("meta")).map(text);
            const body = paras.filter((p) => !p.classList.contains("meta")).map(text);
            // News items show the outlet as a short line; fold it into the meta line.
            const short = outletFirst && body.length === 1 && body[0].length < 60;
            return {
                title: text(item.querySelector("h3")),
                url: link ? link.href : "",
                meta: (short ? [body[0], ...meta] : meta).join(", "),
                body: short ? "" : body.join(" "),
                hasPictures: Boolean(item.querySelector(".post-images img"))
            };
        });
    }
    async function imageData(src, maxWidth = 1000) {
        const img = new Image();
        img.crossOrigin = "anonymous";
        await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
            img.src = src;
        });
        const scale = Math.min(1, maxWidth / img.naturalWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        return { data: canvas.toDataURL("image/jpeg", 0.85), ratio: canvas.height / canvas.width };
    }

    async function buildReport() {
        const { jsPDF } = window.jspdf;
        const pdf = new jsPDF({ unit: "pt", format: "letter", compress: true });
        const W = pdf.internal.pageSize.getWidth();
        const H = pdf.internal.pageSize.getHeight();
        const M = 48;
        const inner = W - M * 2;
        const INK = [28, 40, 48];
        const MUTED = [92, 114, 128];
        const LINK = [11, 125, 176];
        const BRAND = [47, 171, 225];
        const BORDER = [213, 224, 231];
        let y = 0;

        function newPage() {
            pdf.addPage();
            y = M;
        }
        function ensure(height) {
            if (y + height > H - M) newPage();
        }
        function lines(value, size, style = "normal", color = INK, url = "", width = inner, x = M) {
            const content = clean(value);
            if (!content) return;
            pdf.setFont("helvetica", style);
            pdf.setFontSize(size);
            pdf.setTextColor(...color);
            const lh = size * 1.4;
            pdf.splitTextToSize(content, width).forEach((line) => {
                ensure(lh);
                pdf.text(line, x, y + size);
                if (url) pdf.link(x, y, pdf.getTextWidth(line), lh, { url });
                y += lh;
            });
        }
        function heading(title, source, follow = 100) {
            ensure(50 + follow);
            y += 14;
            pdf.setDrawColor(...BORDER);
            pdf.setLineWidth(0.75);
            pdf.line(M, y, W - M, y);
            y += 12;
            lines(title, 14, "bold");
            if (source) lines(source, 9, "normal", MUTED);
            y += 6;
        }
        function entry(item) {
            ensure(46);
            lines(item.title, 11, "bold", item.url ? LINK : INK, item.url);
            if (item.meta) lines(item.meta, 9, "normal", MUTED);
            if (item.body) lines(item.body, 10, "normal", INK);
            if (item.hasPictures) lines("This post has pictures. Open the post to see them.", 9, "italic", MUTED);
            y += 8;
        }
        // Header band
        const query = document.querySelector("#query").value.trim();
        const title = `${text(document.querySelector("#result-title")) || "UN dashboard"}: dashboard report`;
        const generated = new Date().toLocaleString(undefined, {
            weekday: "long", year: "numeric", month: "long", day: "numeric",
            hour: "numeric", minute: "2-digit", timeZoneName: "short"
        });
        const headerLines = [
            `Generated ${generated}`,
            `Search: ${query || "none"}`,
            `Place: ${text(document.querySelector("#place-name"))} (${text(document.querySelector("#place-coords"))})`,
            `Filters: ${[selectedText("#filter-country"), selectedText("#filter-region"), document.querySelector("#filter-time").value === "date" ? document.querySelector("#filter-date").value : selectedText("#filter-time")].join(", ")}`
        ];
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(20);
        const titleLines = pdf.splitTextToSize(clean(title), inner);
        const bandHeight = 58 + titleLines.length * 28 + headerLines.length * 15;
        pdf.setFillColor(...BRAND);
        pdf.rect(0, 0, W, bandHeight, "F");
        y = 34;
        lines(title, 20, "bold", [11, 27, 48]);
        y += 4;
        headerLines.forEach((line) => lines(line, 10, "normal", [11, 27, 48]));
        y = bandHeight + 8;

        // Summary numbers
        heading("Summary");
        const kpis = [...document.querySelectorAll(".kpis .kpi")].map((kpi) => [
            text(kpi.querySelector(".kpi-label")),
            text(kpi.querySelector("strong")),
            text(kpi.querySelector(".kpi-sub"))
        ]);
        const colW = inner / kpis.length;
        ensure(52);
        kpis.forEach(([label, value, sub], i) => {
            const x = M + i * colW;
            pdf.setFont("helvetica", "normal"); pdf.setFontSize(8.5); pdf.setTextColor(...MUTED);
            pdf.text(pdf.splitTextToSize(clean(label), colW - 8)[0], x, y + 9);
            pdf.setFont("helvetica", "bold"); pdf.setFontSize(16); pdf.setTextColor(...INK);
            pdf.text(clean(value), x, y + 29);
            pdf.setFont("helvetica", "normal"); pdf.setFontSize(8); pdf.setTextColor(...MUTED);
            pdf.text(pdf.splitTextToSize(clean(sub), colW - 8).slice(0, 2), x, y + 42);
        });
        y += 58;

        // Map as it is on screen
        heading("Satellite map", text(document.querySelector("#map-source")), 280);
        try {
            const mapEl = document.querySelector("#map");
            // Draw the map's own loaded tiles, then the marker and ring, so they stay aligned.
            const k = 1.5;
            const box = mapEl.getBoundingClientRect();
            const shot = document.createElement("canvas");
            shot.width = Math.round(box.width * k);
            shot.height = Math.round(box.height * k);
            const ctx = shot.getContext("2d");
            ctx.fillStyle = "#dfe6ec";
            ctx.fillRect(0, 0, shot.width, shot.height);
            mapEl.querySelectorAll(".leaflet-tile-pane img.leaflet-tile-loaded").forEach((tile) => {
                const r = tile.getBoundingClientRect();
                if (r.right < box.left || r.left > box.right || r.bottom < box.top || r.top > box.bottom) return;
                ctx.drawImage(tile, (r.left - box.left) * k, (r.top - box.top) * k, r.width * k, r.height * k);
            });
            const at = map.latLngToContainerPoint(marker.getLatLng());
            let ringLayer = null;
            map.eachLayer((layer) => { if (layer instanceof L.Circle) ringLayer = layer; });
            if (ringLayer) {
                const edge = map.latLngToContainerPoint(ringLayer.getBounds().getNorthEast());
                const radius = Math.abs(edge.y - at.y);
                ctx.setLineDash([6 * k, 5 * k]);
                ctx.lineWidth = 1.5 * k;
                ctx.strokeStyle = "#d98a04";
                ctx.beginPath();
                ctx.arc(at.x * k, at.y * k, radius * k, 0, Math.PI * 2);
                ctx.stroke();
                ctx.setLineDash([]);
            }
            ctx.beginPath();
            ctx.arc(at.x * k, at.y * k, 8 * k, 0, Math.PI * 2);
            ctx.fillStyle = "#d98e04";
            ctx.fill();
            ctx.lineWidth = 2.5 * k;
            ctx.strokeStyle = "#ffffff";
            ctx.stroke();
            // Crop to a wide frame so the map doesn't take a whole page.
            const frameRatio = 0.56;
            const cropH = Math.min(shot.height, Math.round(shot.width * frameRatio));
            const crop = document.createElement("canvas");
            crop.width = shot.width;
            crop.height = cropH;
            crop.getContext("2d").drawImage(shot, 0, (shot.height - cropH) / 2, shot.width, cropH, 0, 0, shot.width, cropH);
            const h = inner * (cropH / shot.width);
            ensure(h + 10);
            pdf.addImage(crop.toDataURL("image/jpeg", 0.85), "JPEG", M, y, inner, h);
            y += h + 10;
        } catch {
            lines("The map could not be included.", 9, "italic", MUTED);
        }

        // Weather
        heading("Weather", text(document.querySelector("#weather-source")));
        const weather = document.querySelector("#weather");
        const temp = text(weather.querySelector(".wx-now .temp"));
        const sky = text(weather.querySelector(".wx-now .wx-detail strong"));
        const wind = text(weather.querySelector(".wx-now .wind"));
        if (temp) lines(`Now: ${temp}F${sky ? `, ${sky}` : ""}${wind ? `, wind ${wind}` : ""}`, 10.5);
        else lines(text(weather) || "No weather reading.", 10.5);
        const then = weather.querySelector(".wx-then");
        if (then) lines(text(then), 10, "normal", INK);
        const days = [...weather.querySelectorAll(".wx-day")].map((d) =>
            `${text(d.querySelector("span"))} ${d.querySelector(".wx-glyph").getAttribute("aria-label")} ${text(d.querySelector(".wx-range"))}`);
        if (days.length) lines(`Next days: ${days.join("; ")}`, 10);
        const models = [...weather.querySelectorAll(".wx-models li")].map((li) => text(li).replace(/(\D)(\d)/, "$1 $2"));
        if (models.length) lines(`Other readings: ${models.join(", ")}`, 9.5, "normal", MUTED);

        // Air quality
        heading("Air quality", text(document.querySelector("#air-source")));
        const air = document.querySelector("#air");
        const aqi = text(air.querySelector(".aqi-value"));
        if (aqi) {
            lines(`US AQI ${aqi}, ${text(air.querySelector(".aqi-label strong"))}`, 10.5, "bold");
            const parts = [...air.querySelectorAll(".pollutants > div")].map((d) => `${text(d.querySelector("dt"))} ${text(d.querySelector("dd"))}`);
            lines(parts.join(", "), 10);
            const bars = [...air.querySelectorAll(".bars span")];
            if (bars.length) {
                y += 8;
                const head = [...air.querySelectorAll(".air-chart-head span")].map(text);
                lines(head.join(". "), 9, "normal", MUTED);
                y += 6;
                const values = bars.map((b) => parseFloat((b.title.match(/\s([\d.]+)\s/) || [])[1]) || 0);
                const peak = Math.max(...values, 1);
                const chartH = 60;
                ensure(chartH + 22);
                const bw = inner / values.length;
                values.forEach((v, i) => {
                    const h = Math.max(1, (v / peak) * chartH);
                    pdf.setFillColor(...(bars[i].classList.contains("is-blast") ? [217, 142, 4] : [151, 210, 236]));
                    pdf.rect(M + i * bw + 1, y + chartH - h, bw - 2, h, "F");
                });
                pdf.setFont("helvetica", "normal"); pdf.setFontSize(8); pdf.setTextColor(...MUTED);
                ["12 a.m.", "6 a.m.", "Noon", "6 p.m.", "11 p.m."].forEach((label, i) => {
                    const x = M + [0, 6, 12, 18, 23][i] * bw;
                    pdf.text(label, x, y + chartH + 11);
                });
                y += chartH + 20;
            }
            lines(text(air.querySelector(".air-note")), 9, "italic", MUTED);
        } else {
            lines(text(air) || "No air-quality reading.", 10);
        }

        // Official report
        const report = document.querySelector("#report-card");
        if (!report.hidden) {
            heading("Official report", text(report.querySelector(".source")));
            lines(text(report.querySelector(".report-text")), 10.5);
            y += 4;
            report.querySelectorAll(".link-list a").forEach((a) => lines(text(a), 10, "normal", LINK, a.href));
        }

        // Pictures
        const figures = [...document.querySelectorAll("#pictures figure")];
        if (figures.length) {
            const gap = 16;
            const colWidth = (inner - gap) / 2;
            const shots = await Promise.all(figures.map((figure) =>
                imageData(figure.querySelector("img").src).catch(() => null)));
            const tallest = Math.max(...shots.map((shot) => (shot ? colWidth * shot.ratio : 40)));
            heading("Pictures", text(document.querySelector("#pictures-source")), tallest + 50);
            for (let row = 0; row < figures.length; row += 2) {
                ensure(tallest + 50);
                const top = y;
                let bottom = y;
                figures.slice(row, row + 2).forEach((figure, i) => {
                    const shot = shots[row + i];
                    const x = M + i * (colWidth + gap);
                    y = top;
                    if (shot) {
                        pdf.addImage(shot.data, "JPEG", x, y, colWidth, colWidth * shot.ratio);
                        y += colWidth * shot.ratio + 6;
                    } else {
                        lines("Picture could not be included.", 9, "italic", MUTED, "", colWidth, x);
                    }
                    const link = figure.querySelector("figcaption a");
                    lines(text(figure.querySelector("figcaption")), 8.5, "normal", link ? LINK : MUTED, link ? link.href : "", colWidth, x);
                    bottom = Math.max(bottom, y);
                });
                y = bottom + 8;
            }
        }

        // Feeds
        const feeds = [
            ["Articles", "Wikipedia", "#articles"],
            ["News", text(document.querySelector("#news-source")), "#news"],
            ["Videos", "YouTube, found with Piped", "#videos"],
            ["Social posts", text(document.querySelector("#posts-source")), "#posts"]
        ];
        for (const [name, source, id] of feeds) {
            heading(name, source);
            const items = results(document.querySelector(id), id === "#news" || id === "#videos");
            if (!items.length) lines(text(document.querySelector(id)) || "Nothing matched this search.", 10, "italic", MUTED);
            items.forEach(entry);
        }

        // Sources and page numbers
        heading("Sources");
        lines(text(document.querySelector(".page-foot")).replace(/^Sources:\s*/, ""), 9, "normal", MUTED);
        const pages = pdf.getNumberOfPages();
        for (let i = 1; i <= pages; i++) {
            pdf.setPage(i);
            pdf.setFont("helvetica", "normal"); pdf.setFontSize(8); pdf.setTextColor(...MUTED);
            pdf.text(`Page ${i} of ${pages}`, W - M, H - 24, { align: "right" });
        }
        pdf.setProperties({ title: clean(title), subject: `Generated ${generated}` });
        const slug = (query || "report").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        return { pdf, name: `un-dashboard-${slug}-${localDate()}.pdf` };
    }

    exportButton.addEventListener("click", async () => {
        if (exportButton.getAttribute("aria-busy") === "true") return;
        exportButton.setAttribute("aria-busy", "true");
        exportLabel.textContent = "Preparing PDF…";
        try {
            await Promise.all(pdfLibraries.map(loadScript));
            const { pdf, name } = await buildReport();
            pdf.save(name);
            exportLabel.textContent = "PDF downloaded";
        } catch (error) {
            console.error(error);
            exportLabel.textContent = "Export failed, try again";
        } finally {
            exportButton.removeAttribute("aria-busy");
            setTimeout(() => { exportLabel.textContent = "Export PDF"; }, 3000);
        }
    });

    /* ---------- Map tools --------------------------------------- */
    if (!window.L || typeof map === "undefined" || !map) return;

    // Don't hijack page scrolling: wheel-zoom only after the map is clicked
    // (or while it is full screen).
    map.scrollWheelZoom.disable();
    map.on("click focus", () => map.scrollWheelZoom.enable());
    map.on("mouseout blur", () => {
        if (!document.querySelector("#map-card").classList.contains("is-expanded")) map.scrollWheelZoom.disable();
    });
    new MutationObserver(() => {
        const full = document.querySelector("#map-card").classList.contains("is-expanded");
        map.scrollWheelZoom[full ? "enable" : "disable"]();
    }).observe(document.querySelector("#map-card"), { attributes: true, attributeFilter: ["class"] });

    const legend = document.querySelector("#map-legend");
    const ringButton = document.querySelector("#map-ring");
    const playButton = document.querySelector("#map-play");
    const switcher = document.querySelector("#map-switch");
    const pressed = (button) => button.getAttribute("aria-pressed") === "true";
    const syncLegend = () => { legend.hidden = !pressed(ringButton); };

    // 20-mile ring around the place being shown.
    const ring = L.circle([currentPlace.latitude, currentPlace.longitude], {
        radius: 32187,
        color: "#d98a04",
        weight: 1.5,
        dashArray: "6 5",
        fillColor: "#d98a04",
        fillOpacity: 0.05,
        interactive: false
    });
    ringButton.addEventListener("click", () => {
        const on = !pressed(ringButton);
        ringButton.setAttribute("aria-pressed", String(on));
        if (on) {
            ring.setLatLng([currentPlace.latitude, currentPlace.longitude]).addTo(map);
            map.flyToBounds(ring.getBounds(), { padding: [24, 24], duration: reduceMotion ? 0 : 0.7 });
        } else {
            map.removeLayer(ring);
        }
        syncLegend();
    });
    // Keep the ring on the place when a new search moves the marker.
    marker.on("move", () => ring.setLatLng(marker.getLatLng()));

    // Step through Nov 24 → 25 → 26 imagery.
    const sequence = ["before", "day", "after"];
    let timer = null;
    let position = 0;
    function stopPlaying() {
        clearInterval(timer);
        timer = null;
        playButton.setAttribute("aria-pressed", "false");
        playButton.title = "Play the three satellite days";
    }
    function startPlaying() {
        position = 0;
        showMapLayer(sequence[position]);
        playButton.setAttribute("aria-pressed", "true");
        playButton.title = "Pause";
        timer = setInterval(() => {
            position = (position + 1) % sequence.length;
            showMapLayer(sequence[position]);
        }, 2400);
    }
    playButton.addEventListener("click", () => (timer ? stopPlaying() : startPlaying()));
    switcher.querySelectorAll("button").forEach((button) => button.addEventListener("click", stopPlaying));
})();
