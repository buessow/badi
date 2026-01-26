document.addEventListener('DOMContentLoaded', () => {
    const selector = document.getElementById('badiSelector');
    const resultsDiv = document.getElementById('results');
    const loadingDiv = document.getElementById('loading');
    const table = document.getElementById('heatmapTable');
    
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
        }
    });

    function loadBadiData(uid) {
        loadingDiv.style.display = 'block';
        resultsDiv.style.display = 'none';

        fetch(`/api/data/${encodeURIComponent(uid)}`)
            .then(res => res.json())
            .then(data => {
                renderHeatmap(data);
                loadingDiv.style.display = 'none';
                resultsDiv.style.display = 'block';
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
});
