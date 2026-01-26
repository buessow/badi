const express = require('express');
const fs = require('fs');
const https = require('https');
const http = require('http');
const { parse } = require('csv-parse/sync');

const app = express();
const port = process.env.PORT || 8080;
const host = process.env.HOSTNAME || process.env.HOST || '0.0.0.0';

app.use(express.static('public'));

const CSV_FILE = 'badi_stream.csv';

// Helper to read and parse CSV
function getCsvData() {
    if (!fs.existsSync(CSV_FILE)) return [];
    const fileContent = fs.readFileSync(CSV_FILE, 'utf8');
    return parse(fileContent, {
        columns: true,
        skip_empty_lines: true,
        trim: true
    });
}

// Endpoint to get list of badis
app.get('/api/badis', (req, res) => {
    if (!fs.existsSync(CSV_FILE)) return res.json([]);
    
    const fileContent = fs.readFileSync(CSV_FILE, 'utf8');
    // Parse just the first line to get headers
    const records = parse(fileContent, {
        to_line: 1,
        trim: true
    });
    
    if (records && records.length > 0) {
        const headers = records[0];
        // Filter out "Timestamp"
        const badis = headers.filter(h => h !== 'Timestamp');
        res.json(badis);
    } else {
        res.json([]);
    }
});

// Endpoint to get average data for a specific badi
app.get('/api/data/:badi', (req, res) => {
    const badiName = req.params.badi;
    const records = getCsvData();
    
    // Aggregation structure: map[weekday][hour] = { sum: 0, count: 0 }
    const stats = {};
    
    records.forEach(row => {
        const timestamp = row['Timestamp'];
        // Access using the exact key from the parsed columns
        const visitors = parseInt(row[badiName], 10);
        
        if (!timestamp || isNaN(visitors)) return;
        
        const date = new Date(timestamp);
        if (isNaN(date.getTime())) return;

        const weekday = date.getDay(); // 0 = Sunday, 1 = Monday, ...
        const hour = date.getHours(); // 0-23
        
        if (!stats[weekday]) stats[weekday] = {};
        if (!stats[weekday][hour]) stats[weekday][hour] = { sum: 0, count: 0 };
        
        stats[weekday][hour].sum += visitors;
        stats[weekday][hour].count += 1;
    });
    
    const result = {};
    const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    
    for (let d = 0; d < 7; d++) {
        // Adjust order if needed, but 0=Sunday is standard JS
        const dayName = weekdays[d];
        result[dayName] = {};
        for (let h = 0; h < 24; h++) {
            const data = stats[d] && stats[d][h];
            // Round to 1 decimal place
            const avg = data ? (data.sum / data.count) : 0;
            result[dayName][h] = parseFloat(avg.toFixed(1));
        }
    }
    
    res.json(result);
});

let server;
const sslKey = process.env.SSL_KEY;
const sslCert = process.env.SSL_CERT;

    if (sslKey && sslCert && fs.existsSync(sslKey) && fs.existsSync(sslCert)) {
        const options = {
            key: fs.readFileSync(sslKey),
            cert: fs.readFileSync(sslCert)
        };
        server = https.createServer(options, app);
        console.log('Starting HTTPS server...');
    } else {
        server = http.createServer(app);
        console.log('Starting HTTP server...');
    }

    server.listen(port, host, () => {
        const protocol = (server instanceof https.Server) ? 'https' : 'http';
        console.log(`Server running at ${protocol}://${host}:${port}`);
    });
