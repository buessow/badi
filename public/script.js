document.addEventListener('DOMContentLoaded', () => {
    const selector = document.getElementById('badiSelector');
    const resultsDiv = document.getElementById('results');
    const todayResultsDiv = document.getElementById('todayResults');
    const loadingDiv = document.getElementById('loading');
    const table = document.getElementById('heatmapTable');
    const todayChart = document.getElementById('todayChart');
    const todayXAxis = document.getElementById('todayXAxis');
    const todayYAxis = document.getElementById('todayYAxis');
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
        if (value >= 100) return Math.round(value).toString();
        return value.toFixed(1);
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
                loadBadiData(initialUid);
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

        loadBadiData(uid);
    });

    // Handle browser back/forward buttons
    window.addEventListener('popstate', () => {
        const urlParams = new URLSearchParams(window.location.search);
        const badi = urlParams.get('badi');
        const uid = getValidUid(badi);
        if (uid) {
            selector.value = uid;
            loadBadiData(uid);
        } else {
            selector.value = "";
            resultsDiv.style.display = 'none';
            todayResultsDiv.style.display = 'none';
        }
    });

    function loadBadiData(uid) {
        loadingDiv.style.display = 'block';
        resultsDiv.style.display = 'none';
        todayResultsDiv.style.display = 'none';

        Promise.all([
            fetch(`/api/data/${encodeURIComponent(uid)}`).then(res => res.json()),
            fetch(`/api/today/${encodeURIComponent(uid)}`).then(res => res.json())
        ])
            .then(([heatmapData, todayData]) => {
                renderHeatmap(heatmapData);
                renderTodayChart(todayData);
                loadingDiv.style.display = 'none';
                resultsDiv.style.display = 'block';
                todayResultsDiv.style.display = 'block';
            })
            .catch(err => {
                console.error('Error fetching data:', err);
                loadingDiv.textContent = 'Error loading data.';
            });
    }

    function renderHeatmap(data) {
        const thead = table.querySelector('thead tr');
        const tbody = table.querySelector('tbody');
        
        // Clear previous
        thead.innerHTML = '<th class="day-header">Weekday</th>';
        tbody.innerHTML = '';

        // Create Hour Headers
        for (let h = 0; h < 24; h++) {
            const th = document.createElement('th');
            th.textContent = h.toString().padStart(2, '0');
            thead.appendChild(th);
        }

        // Determine max value for color scaling
        let maxVal = 0;
        Object.values(data).forEach(hours => {
            Object.values(hours).forEach(val => {
                if (val > maxVal) maxVal = val;
            });
        });

        // Create Rows
        // Order: Monday to Sunday
        const dayOrder = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
        
        dayOrder.forEach(day => {
            const tr = document.createElement('tr');
            
            // Day Label
            const th = document.createElement('th');
            th.textContent = day;
            th.className = 'day-header';
            tr.appendChild(th);

            // Hour Cells
            for (let h = 0; h < 24; h++) {
                const td = document.createElement('td');
                const val = data[day][h] || 0;
                
                td.textContent = val > 0 ? Math.round(val) : '-';
                td.className = 'cell';
                
                // Color scale (White to Blue)
                if (val > 0) {
                    const intensity = maxVal > 0 ? (val / maxVal) : 0;
                    // Use a blue scale: hsl(210, 100%, 95% -> 50%)
                    // Lightness: 95% -> 50%
                    const lightness = 95 - (intensity * 45);
                    td.style.backgroundColor = `hsl(210, 80%, ${lightness}%)`;
                    // Text color for contrast
                    if (lightness < 65) td.style.color = 'white';
                }

                tr.appendChild(td);
            }
            tbody.appendChild(tr);
        });
    }

    function renderTodayChart(payload) {
        todayChart.innerHTML = '';
        todayXAxis.innerHTML = '';
        todayYAxis.innerHTML = '';

        const rows = payload?.today || [];
        const avgRows = payload?.average || [];

        if (!Array.isArray(rows) || rows.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'chart-empty';
            empty.textContent = 'No data for today yet.';
            todayChart.appendChild(empty);
            return;
        }

        const values = rows
            .map((row) => Number(row.avg))
            .filter((val) => Number.isFinite(val));
        const avgValues = avgRows
            .map((row) => Number(row.avg))
            .filter((val) => Number.isFinite(val));
        const maxVal = values.length || avgValues.length
            ? Math.max(...values, ...avgValues)
            : 0;

        const columnCount = rows.length;
        if (columnCount > 0) {
            const columns = `repeat(${columnCount}, minmax(0, 1fr))`;
            todayChart.style.gridTemplateColumns = columns;
            todayXAxis.style.gridTemplateColumns = columns;
        }

        const yTicks = [maxVal, maxVal / 2, 0];
        yTicks.forEach((tickValue) => {
            const tick = document.createElement('div');
            tick.className = 'tick';
            tick.textContent = formatAxisValue(tickValue);
            todayYAxis.appendChild(tick);
        });

        for (let hour = 0; hour < 24; hour += 1) {
            const tick = document.createElement('div');
            tick.className = 'tick';
            tick.textContent = hour % 2 === 0 ? hour.toString().padStart(2, '0') : '';
            todayXAxis.appendChild(tick);
        }

        rows.forEach((row) => {
            const value = Number(row.avg);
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

            bar.title = `${label} — ${hasValue ? safeValue.toFixed(1) : '-'}`;
            todayChart.appendChild(bar);
        });

        renderAverageArea(avgRows, maxVal);
    }

    function renderAverageArea(avgRows, maxVal) {
        if (!Array.isArray(avgRows) || avgRows.length === 0 || maxVal <= 0) {
            return;
        }

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.classList.add('area-svg');
        svg.setAttribute('viewBox', `0 0 ${avgRows.length - 1} 100`);
        svg.setAttribute('preserveAspectRatio', 'none');

        const points = avgRows.map((row, index) => {
            const value = Number(row.avg);
            const safeValue = Number.isFinite(value) ? value : 0;
            const y = 100 - (safeValue / maxVal) * 100;
            return `${index},${y}`;
        });

        const areaPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const linePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const areaD = `M ${points[0]} L ${points.slice(1).join(' ')} L ${avgRows.length - 1},100 L 0,100 Z`;
        const lineD = `M ${points[0]} L ${points.slice(1).join(' ')}`;

        areaPath.setAttribute('d', areaD);
        areaPath.setAttribute('class', 'area-fill');

        linePath.setAttribute('d', lineD);
        linePath.setAttribute('class', 'area-line');

        svg.appendChild(areaPath);
        svg.appendChild(linePath);
        todayChart.appendChild(svg);
    }
});
