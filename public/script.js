document.addEventListener('DOMContentLoaded', () => {
    const selector = document.getElementById('badiSelector');
    const resultsDiv = document.getElementById('results');
    const todayResultsDiv = document.getElementById('todayResults');
    const loadingDiv = document.getElementById('loading');
    const table = document.getElementById('heatmapTable');
    const todayChart = document.getElementById('todayChart');
    const todayXAxis = document.getElementById('todayXAxis');
    const todayYAxis = document.getElementById('todayYAxis');
    const todayTitle = document.getElementById('todayTitle');
    const weekTitle = document.getElementById('weekTitle');
    const prevWeekButton = document.getElementById('prevWeek');
    const nextWeekButton = document.getElementById('nextWeek');
    const thisWeekButton = document.getElementById('thisWeek');
    let currentUid = null;
    let currentWeek = null; // Monday YYYY-MM-DD as returned by the server; null = this week
    const timeFormatter = new Intl.DateTimeFormat('de-CH', {
        timeZone: 'Europe/Zurich',
        hour: '2-digit',
        minute: '2-digit'
    });
    const timePartsFormatter = new Intl.DateTimeFormat('de-CH', {
        timeZone: 'Europe/Zurich',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    });

    function formatAxisValue(value) {
        if (!Number.isFinite(value)) return '0';
        return Math.round(value).toString();
    }
    
    let badiByUid = new Map();

    function extractUid(value) {
        if (!value) return null;
        const match = value.match(/\(([^)]+)\)\s*$/);
        return match ? match[1] : value;
    }

    function getValidUid(param) {
        const uid = extractUid(param);
        return uid && badiByUid.has(uid) ? uid : null;
    }

    function updateTodayTitle(value) {
        if (Number.isFinite(value)) {
            todayTitle.textContent = `Today — ${Math.round(value)}`;
        } else {
            todayTitle.textContent = 'Today';
        }
    }

    // Load Badi list
    fetch('/api/badis')
        .then(res => res.json())
        .then(badis => {
            const sorted = badis
                .slice()
                .sort((a, b) => a.name.localeCompare(b.name));

            sorted.forEach(badi => {
                badiByUid.set(badi.uid, badi);
                const option = document.createElement('option');
                option.value = badi.uid;
                option.textContent = badi.name;
                selector.appendChild(option);
            });

            // Check for URL parameter
            const urlParams = new URLSearchParams(window.location.search);
            const initialBadi = urlParams.get('badi');
            const initialUid = getValidUid(initialBadi);
            
            if (initialUid) {
                selector.value = initialUid;
                updateTodayTitle(null);
                loadBadiData(initialUid, weekParam(urlParams));
            }
        })
        .catch(err => console.error('Error loading badis:', err));

    // Handle selection
    selector.addEventListener('change', (e) => {
        const uid = e.target.value;
        if (!uid) return;

        // Update URL
        const url = new URL(window.location);
        url.searchParams.set('badi', uid);
        window.history.pushState({}, '', url);

        loadBadiData(uid, weekParam(url.searchParams));
    });

    function weekParam(params) {
        const week = params.get('week');
        return week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? week : null;
    }

    function shiftDays(date, days) {
        return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
    }

    function goToWeek(week) {
        if (!currentUid) return;
        const url = new URL(window.location);
        if (week) url.searchParams.set('week', week);
        else url.searchParams.delete('week');
        window.history.pushState({}, '', url);
        loadWeek(currentUid, week);
    }

    prevWeekButton.addEventListener('click', () => currentWeek && goToWeek(shiftDays(currentWeek, -7)));
    nextWeekButton.addEventListener('click', () => currentWeek && goToWeek(shiftDays(currentWeek, 7)));
    thisWeekButton.addEventListener('click', () => goToWeek(null));

    // Handle browser back/forward buttons
    window.addEventListener('popstate', () => {
        const urlParams = new URLSearchParams(window.location.search);
        const badi = urlParams.get('badi');
        const uid = getValidUid(badi);
        if (uid) {
            selector.value = uid;
            updateTodayTitle(null);
            loadBadiData(uid, weekParam(urlParams));
        } else {
            selector.value = "";
            resultsDiv.style.display = 'none';
            todayResultsDiv.style.display = 'none';
            updateTodayTitle(null);
        }
    });

    let requestId = 0;
    async function fetchJson(url) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Request failed: ${response.status}`);
        return response.json();
    }

    function weekUrl(uid, week) {
        return `/api/week/${encodeURIComponent(uid)}${week ? `?start=${week}` : ''}`;
    }

    function showWeek(data) {
        currentWeek = data.weekStart;
        renderHeatmap(data);
    }

    // Week navigation: reload only the heatmap and keep the rest of the page in place.
    function loadWeek(uid, week) {
        const id = ++requestId;
        table.style.opacity = '0.5';
        fetchJson(weekUrl(uid, week))
            .then(data => {
                if (id !== requestId) return;
                showWeek(data);
            })
            .catch(err => {
                if (id !== requestId) return;
                console.error('Error fetching week:', err);
                weekTitle.textContent = 'Could not load this week.';
            })
            .finally(() => {
                if (id === requestId) table.style.opacity = '';
            });
    }

    function loadBadiData(uid, week = null) {
        const id = ++requestId;
        currentUid = uid;
        loadingDiv.textContent = 'Loading data...';
        loadingDiv.style.display = 'block';
        resultsDiv.style.display = 'none';
        todayResultsDiv.style.display = 'none';

        Promise.all([
            fetchJson(weekUrl(uid, week)),
            fetchJson(`/api/today/${encodeURIComponent(uid)}`)
        ])
            .then(([weekData, todayData]) => {
                if (id !== requestId) return;
                showWeek(weekData);
                renderTodayChart(todayData);
                loadingDiv.style.display = 'none';
                resultsDiv.style.display = 'block';
                todayResultsDiv.style.display = 'block';
            })
            .catch(err => {
                if (id !== requestId) return;
                console.error('Error fetching data:', err);
                loadingDiv.textContent = 'Error loading data.';
            });
    }

    setInterval(() => {
        window.location.reload();
    }, 5 * 60 * 1000);

    function renderHeatmap(data) {
        const thead = table.querySelector('thead tr');
        const tbody = table.querySelector('tbody');
        
        // Clear previous
        thead.innerHTML = '<th class="day-header">Weekday</th>';
        tbody.innerHTML = '';

        // Create Hour Headers
        for (let h = 6; h <= 22; h++) {
            const th = document.createElement('th');
            th.textContent = h.toString().padStart(2, '0');
            thead.appendChild(th);
        }

        const days = data.days || [];
        // An hour shows recorded values once it is over (all past days, earlier hours today).
        const isPast = (date, h) => date < data.today || (date === data.today && (h + 1) * 4 <= data.nowSlot);
        const cells = days.map(day => Array.from({ length: 17 }, (_, i) => {
            const h = i + 6;
            const slots = day.slots.filter(slot => Math.floor(slot.slot / 4) === h);
            if (isPast(day.date, h)) {
                const values = slots.map(slot => slot.actual).filter(Number.isFinite);
                const val = values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
                return { h, val, actual: true, limited: false };
            }
            const complete = slots.length === 4 && slots.every(slot => Number.isFinite(slot.value));
            const val = complete ? slots.reduce((sum, slot) => sum + slot.value, 0) / 4 : null;
            return { h, val, actual: false, limited: slots.some(slot => slot.fallback) };
        }));
        const maxVal = Math.max(1, ...cells.flat().map(cell => cell.val || 0));
        const dateFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
        days.forEach((day, d) => {
            const tr = document.createElement('tr');
            if (day.date === data.today) tr.className = 'today';
            const th = document.createElement('th');
            th.textContent = dateFormat.format(new Date(`${day.date}T12:00:00Z`));
            th.className = 'day-header';
            tr.appendChild(th);
            for (const { h, val, actual, limited } of cells[d]) {
                const td = document.createElement('td');
                td.textContent = val === null ? '—' : `${Math.round(val)}${limited ? '*' : ''}`;
                td.className = actual ? 'cell actual' : 'cell';
                const kind = actual ? 'Recorded' : 'Forecast';
                td.title = `${day.date} ${h}:00 — ${val === null ? (actual ? 'No recorded data' : 'Insufficient recent data') : kind}${limited ? '; limited comparable history' : ''}`;
                if (val !== null) {
                    const lightness = 95 - val / maxVal * 45;
                    td.style.backgroundColor = actual ? `hsl(25, 85%, ${lightness}%)` : `hsl(210, 80%, ${lightness}%)`;
                    if (lightness < 65) td.style.color = 'white';
                }
                tr.appendChild(td);
            }
            tbody.appendChild(tr);
        });

        const end = new Date(Date.parse(`${data.weekStart}T12:00:00Z`) + 6 * 86400000);
        const short = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
        weekTitle.textContent = `${data.weekStart === data.thisWeek ? 'This week' : 'Week'} — ${short.format(new Date(`${data.weekStart}T12:00:00Z`))} to ${short.format(end)}`;
        nextWeekButton.disabled = data.weekStart >= data.maxWeekStart;
        thisWeekButton.disabled = data.weekStart === data.thisWeek;
    }

    function renderTodayChart(payload) {
        todayChart.innerHTML = '';
        todayXAxis.innerHTML = '';
        todayYAxis.innerHTML = '';

        const rows = payload?.today || [];
        const avgRows = payload?.forecast || [];

        if (!Array.isArray(rows) || rows.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'chart-empty';
            empty.textContent = 'No data for today yet.';
            todayChart.appendChild(empty);
            updateTodayTitle(null);
            return;
        }

        const latestValue = [...rows]
            .reverse()
            .map((row) => row.avg)
            .find((val) => Number.isFinite(val));
        updateTodayTitle(latestValue);
        if (!payload.lastSeen || Date.now() - new Date(payload.lastSeen).getTime() > 15 * 60000) {
            todayTitle.textContent = 'Today — live readings unavailable or stale';
        }

        const values = rows
            .map((row) => row.avg)
            .filter((val) => Number.isFinite(val));
        const avgValues = avgRows
            .map((row) => row.avg)
            .filter((val) => Number.isFinite(val));
        const upperValues = avgRows.map(row => row.upper).filter(Number.isFinite);
        const maxReading = values.length || avgValues.length || upperValues.length
            ? Math.max(...values, ...avgValues, ...upperValues)
            : 0;

        const maxVal = maxReading > 0 ? Math.ceil(maxReading / 50) * 50 : 0;

        const columnCount = rows.length;
        if (columnCount > 0) {
            const columns = `repeat(${columnCount}, minmax(0, 1fr))`;
            todayChart.style.gridTemplateColumns = columns;
            todayXAxis.style.gridTemplateColumns = columns;
        }

        const yTickOffset = -4;
        const xTickOffset = 0;
        const tickStep = 50;
        const topTick = maxVal > 0 ? Math.ceil(maxVal / tickStep) * tickStep : 0;
        for (let tickValue = topTick; tickValue >= 0; tickValue -= tickStep) {
            const tick = document.createElement('div');
            tick.className = 'tick';
            tick.textContent = formatAxisValue(tickValue);
            tick.style.transform = `translateX(${yTickOffset}px)`;
            todayYAxis.appendChild(tick);
        }

        for (let hour = 6; hour <= 22; hour += 1) {
            const tick = document.createElement('div');
            tick.className = 'tick';
            tick.textContent = (hour - 6) % 2 === 0 ? hour.toString().padStart(2, '0') : '';
            tick.style.transform = `translateX(${xTickOffset}px)`;
            todayXAxis.appendChild(tick);
        }

        rows.forEach((row, index) => {
            const value = row.avg;
            const hasValue = Number.isFinite(value);
            const safeValue = hasValue ? value : 0;
            const heightPercent = maxVal > 0 ? (safeValue / maxVal) * 100 : 0;

            const bar = document.createElement('div');
            bar.className = 'bar';
            bar.style.height = `${Math.max(1, heightPercent)}%`;

            const date = new Date(row.time);
            let label = '-';
            let isHour = false;
            if (!Number.isNaN(date.getTime())) {
                label = timeFormatter.format(date);
                const parts = timePartsFormatter.formatToParts(date);
                const minute = parts.find((part) => part.type === 'minute')?.value;
                isHour = minute === '00';
            }

            if (isHour) {
                bar.classList.add('hour');
            }
            if (!hasValue) {
                bar.classList.add('missing');
            }

            const forecast = avgRows[index];
            const interval = Number.isFinite(forecast?.lower) && Number.isFinite(forecast?.upper)
                ? `; estimated 95% range ${forecast.lower.toFixed(0)}–${forecast.upper.toFixed(0)}` : '; range unavailable';
            bar.title = `${label} — observed ${hasValue ? safeValue.toFixed(1) : '—'}; forecast ${Number.isFinite(forecast?.avg) ? forecast.avg.toFixed(1) : '—'}${interval}`;
            todayChart.appendChild(bar);
        });

        todayChart.onmousemove = event => {
            const bounds = todayChart.getBoundingClientRect();
            const index = Math.max(0, Math.min(rows.length - 1, Math.floor((event.clientX - bounds.left) / bounds.width * rows.length)));
            todayChart.title = todayChart.children[index]?.title || '';
        };
        const hasBand = avgRows.some(row => Number.isFinite(row.lower) && Number.isFinite(row.upper));
        document.getElementById('predictionBandNote').textContent = hasBand
            ? 'Shaded area: estimated 95% visitor range for each time slot. Gaps indicate limited history.'
            : '95% range unavailable: insufficient recent forecast-error history.';
        renderAverageArea(avgRows, maxVal);
    }

    // Monotone cubic (Fritsch–Carlson) path through the points: smooth, but never overshoots
    // between neighbouring values, so it cannot dip below zero or invent peaks.
    function smoothPath(points, command = 'M') {
        const n = points.length;
        if (n === 0) return '';
        let d = `${command} ${points[0].x},${points[0].y}`;
        if (n === 1) return d;
        const slopes = points.slice(0, -1).map((p, i) => (points[i + 1].y - p.y) / (points[i + 1].x - p.x));
        const tangents = points.map((_, i) => {
            if (i === 0) return slopes[0];
            if (i === n - 1) return slopes[n - 2];
            return slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
        });
        slopes.forEach((s, i) => {
            if (s === 0) { tangents[i] = tangents[i + 1] = 0; return; }
            const a = tangents[i] / s, b = tangents[i + 1] / s, h = a * a + b * b;
            if (h > 9) {
                const t = 3 / Math.sqrt(h);
                tangents[i] = t * a * s;
                tangents[i + 1] = t * b * s;
            }
        });
        for (let i = 0; i < n - 1; i++) {
            const p = points[i], q = points[i + 1], dx = (q.x - p.x) / 3;
            d += ` C ${p.x + dx},${p.y + tangents[i] * dx} ${q.x - dx},${q.y - tangents[i + 1] * dx} ${q.x},${q.y}`;
        }
        return d;
    }

    function renderAverageArea(avgRows, maxVal) {
        if (!Array.isArray(avgRows) || avgRows.length === 0 || maxVal <= 0) {
            return;
        }

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.classList.add('area-svg');
        svg.setAttribute('viewBox', `0 0 ${avgRows.length} 100`);
        svg.setAttribute('preserveAspectRatio', 'none');
        let band = [];
        function drawBand() {
            if (!band.length) return;
            const y = value => 100 - value / maxVal * 100;
            const first = band[0], last = band[band.length - 1];
            const upper = [
                { x: first.x - 0.5, y: y(first.upper) },
                ...band.map(point => ({ x: point.x, y: y(point.upper) })),
                { x: last.x + 0.5, y: y(last.upper) }
            ];
            const lower = [
                { x: last.x + 0.5, y: y(last.lower) },
                ...[...band].reverse().map(point => ({ x: point.x, y: y(point.lower) })),
                { x: first.x - 0.5, y: y(first.lower) }
            ];
            const path = document.createElementNS(svg.namespaceURI, 'path');
            path.setAttribute('d', `${smoothPath(upper)} ${smoothPath(lower, 'L')} Z`);
            path.setAttribute('class', 'prediction-band');
            svg.appendChild(path);
            band = [];
        }
        avgRows.forEach((row, index) => {
            if (Number.isFinite(row.avg) && Number.isFinite(row.lower) && Number.isFinite(row.upper)) {
                band.push({ x: index + 0.5, lower: row.lower, upper: row.upper });
            } else drawBand();
        });
        drawBand();
        // Split missing forecasts into gaps instead of drawing false zero occupancy.
        let segment = [];
        function draw() {
            if (!segment.length) return;
            const path = document.createElementNS(svg.namespaceURI, 'path');
            path.setAttribute('d', smoothPath(segment));
            path.setAttribute('class', 'area-line');
            svg.appendChild(path);
            segment = [];
        }
        avgRows.forEach((row, index) => {
            if (Number.isFinite(row.avg)) segment.push({ x: index + 0.5, y: 100 - row.avg / maxVal * 100 });
            else draw();
        });
        draw();
        todayChart.appendChild(svg);
    }

});
