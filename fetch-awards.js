#!/usr/bin/env node
/**
 * EZ Stitch Digitizing — Past Uniform & Embroidery Contract Award Winners (USA Only)
 *
 * Uses the free USAspending.gov API v2 (no API key required) to list recent US shops
 * and apparel contractors winning federal uniform/embroidery contracts for B2B outreach.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const OUTPUT_JSON = path.join(__dirname, 'awards.json');
const OUTPUT_CSV = path.join(__dirname, 'awards-outreach.csv');

function toIso(d) {
	return d.toISOString().slice(0, 10);
}

function csvCell(v) {
	return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

async function main() {
	const end = new Date();
	const start = new Date(end.getTime() - 90 * 24 * 60 * 60 * 1000);

	const payload = {
		filters: {
			award_type_codes: ['A', 'B', 'C', 'D'],
			naics_codes: ['314999', '315210', '315990', '323113'],
			time_period: [{ start_date: toIso(start), end_date: toIso(end) }]
		},
		fields: [
			'Award ID',
			'Recipient Name',
			'Award Amount',
			'Awarding Agency',
			'Description',
			'Start Date',
			'Place of Performance State Code',
			'Place of Performance City Code'
		],
		page: 1,
		limit: 50,
		sort: 'Start Date',
		order: 'desc'
	};

	const res = await fetch('https://api.usaspending.gov/api/v2/search/spending_by_award/', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
		body: JSON.stringify(payload)
	});

	if (!res.ok) {
		throw new Error(`USAspending HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
	}

	const data = await res.json();
	const results = Array.isArray(data.results) ? data.results : [];

	const cleaned = results.map((row) => ({
		awardId: row['Award ID'] || '',
		recipientName: row['Recipient Name'] || '',
		amount: Number(row['Award Amount'] || 0),
		agency: row['Awarding Agency'] || '',
		description: row['Description'] || '',
		startDate: row['Start Date'] || '',
		state: row['Place of Performance State Code'] || ''
	}));

	fs.writeFileSync(OUTPUT_JSON, JSON.stringify(cleaned, null, 2) + '\n', 'utf8');

	const csvRows = [
		['Start Date', 'Recipient Name', 'State', 'Award Amount', 'Agency', 'Award ID', 'Description'].map(csvCell).join(',')
	];
	for (const r of cleaned) {
		csvRows.push([r.startDate, r.recipientName, r.state, r.amount, r.agency, r.awardId, r.description].map(csvCell).join(','));
	}
	fs.writeFileSync(OUTPUT_CSV, csvRows.join('\n') + '\n', 'utf8');

	console.log(`Saved ${cleaned.length} recent US contract awards to awards.json & awards-outreach.csv.`);
}

main().catch((err) => {
	console.error('Awards fetch error:', err.message);
	process.exit(1);
});
