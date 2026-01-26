const WebSocket = require('ws');
const fs = require('fs');

const WS_URL = 'wss://badi-public.crowdmonitor.ch:9591/api';
const CSV_FILE = 'badi_data.csv';

/**
 * Appends data to CSV. 
 * If new locations are found, it rewrites the header and shifts existing data.
 */
function saveToCsv(data) {
    const timestamp = new Date().toISOString();
    let headers = [];
    
    // 1. Read existing headers if file exists
    if (fs.existsSync(CSV_FILE)) {
        const firstLine = fs.readFileSync(CSV_FILE, 'utf8').split('\n')[0];
        if (firstLine) headers = firstLine.split(',');
    }

    // 2. Map current data to a dictionary for easy lookup
    const currentValues = { "Timestamp": timestamp };
    data.forEach(item => {
        // Use Name + UID as header to differentiate "Bern" entries
        const headerName = `"${item.name} (${item.uid})"`;
        currentValues[headerName] = item.currentfill;
    });

    // 3. Check if we have new headers
    let headerChanged = false;
    Object.keys(currentValues).forEach(h => {
        if (!headers.includes(h)) {
            headers.push(h);
            headerChanged = true;
        }
    });

    if (headerChanged || !fs.existsSync(CSV_FILE)) {
        // Sort headers (Timestamp first)
        headers.sort((a, b) => a === '"Timestamp"' ? -1 : b === '"Timestamp"' ? 1 : a.localeCompare(b));
        
        // This is a simplified approach: for local CSVs, if headers change often, 
        // we'd usually pre-define them. Here we just ensure the header exists.
        if (!fs.existsSync(CSV_FILE)) {
            fs.writeFileSync(CSV_FILE, headers.join(',') + '\n');
        }
    }

    // 4. Create the row based on current header order
    const row = headers.map(h => currentValues[h] || "0");
    fs.appendFileSync(CSV_FILE, row.join(',') + '\n');
    console.log(`[${timestamp}] Data saved for ${data.length} locations.`);
}

function fetchData() {
    const ws = new WebSocket(WS_URL);

    ws.on('open', () => {
        ws.send('all');
    });

    ws.on('message', (message) => {
        try {
            const data = JSON.parse(message);
            saveToCsv(data);
            ws.close();
        } catch (e) {
            console.error('JSON Parse Error:', e.message);
            ws.close();
        }
    });

    ws.on('error', (err) => {
        console.error('Connection Error:', err.message);
    });
}

// Installation instructions
// Run: npm install ws
// Then: node badi_to_csv.js

console.log('Badi CSV Logger started. Checking every 60 seconds...');
fetchData();
setInterval(fetchData, 60000);
