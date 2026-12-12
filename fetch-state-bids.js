#!/usr/bin/env node
/**
 * Live USA State, County & Municipal Open-Data Bid Fetcher (No API Key Required)
 *
 * Queries public Socrata Open Data API (SODA) endpoints for active solicitations:
 * - Los Angeles / RAMP Open Bid Opportunities (CA)
 * - State of Delaware Open Bids (DE)
 * - Montgomery County Active Solicitations (MD)
 * - City of Baton Rouge / East Baton Rouge Parish Bid Openings (LA)
 */

'use strict';

const INCLUDE_REGEX = /\b(embroider\w*|uniforms?|patches|patch|insignia|monogram\w*|polo shirts?|polos|caps|hats|jackets|apparel|screen print\w*|badges|crests|name tapes?|scrubs|coveralls|workwear|t-shirts?|tee shirts?|merchandise|promotional)\b/i;
const EXCLUDE_REGEX = /\b(dry cleaning|launder|laundry|rental and launder|elevator|roofing|asphalt|concrete|software|cybersecurity|audit|janitorial|custodial|hvac)\b/i;

function toIsoDate(val) {
	if (!val) return '';
	const d = new Date(val);
	if (Number.isNaN(d.getTime())) {
		const m = String(val).match(/\d{4}-\d{2}-\d{2}/);
		return m ? m[0] : '';
	}
	return d.toISOString().slice(0, 10);
}

function isFutureOrToday(isoDate) {
	if (!isoDate) return false;
	const today = new Date().toISOString().slice(0, 10);
	return isoDate >= today;
}

function inferCategory(text) {
	const t = String(text || '').toLowerCase();
	if (/\b(patch|patches|insignia|badge|crest|name tape)\b/.test(t)) return 'Patches';
	if (/\b(cap|caps|hat|hats|beanie|visor|headwear)\b/.test(t)) return 'Caps & Hats';
	if (/\b(polo|merch|event|tote|promotional|corporate|hoodie|fleece|t-shirt|tee)\b/.test(t)) return 'Corporate Apparel';
	return 'Uniforms';
}

async function fetchJson(url) {
	const res = await fetch(url, { headers: { Accept: 'application/json' } });
	if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
	return res.json();
}

async function fetchLosAngelesRamp() {
	const todayIso = new Date().toISOString().slice(0, 10);
	const url = `https://data.lacity.org/resource/hf3r-utnq.json?$where=stagename='Open' AND closedate >= '${todayIso}T00:00:00.000'&$limit=1000`;
	const rows = await fetchJson(url);
	if (!Array.isArray(rows)) return [];

	return rows
		.filter((r) => INCLUDE_REGEX.test(r.title || '') && !EXCLUDE_REGEX.test(r.title || ''))
		.map((r) => {
			const title = String(r.title || '').trim();
			const deadline = toIsoDate(r.closedate);
			const officialUrl = (r.url && r.url.url) ? r.url.url : 'https://www.rampla.org/';
			return {
				id: `ca-ramp-${r.rampid || Buffer.from(title).toString('hex').slice(0, 10)}`,
				title,
				solicitationNumber: String(r.rampid || 'RAMP-OPEN'),
				agency: String(r.department || 'City / County of Los Angeles'),
				state: 'CA',
				city: 'Los Angeles',
				postedDate: toIsoDate(r.bidpost) || todayIso,
				deadline,
				category: inferCategory(title),
				setAside: 'Open',
				smallShopFriendly: true,
				suggestedQty: null,
				suggestedItems: [],
				aiSummary: `${title}. Open solicitation via Los Angeles RAMP (${r.department || 'Municipal'}).`,
				officialUrl,
				source: 'LA RAMP (CA)'
			};
		});
}

async function fetchDelawareOpenBids() {
	const todayIso = new Date().toISOString().slice(0, 10);
	const url = `https://data.delaware.gov/resource/2hnj-zwix.json?$where=deadlinedate >= '${todayIso}T00:00:00.000'&$limit=1000`;
	const rows = await fetchJson(url);
	if (!Array.isArray(rows)) return [];

	return rows
		.filter((r) => INCLUDE_REGEX.test(r.contracttitle || '') && !EXCLUDE_REGEX.test(r.contracttitle || ''))
		.map((r) => {
			const title = String(r.contracttitle || '').trim();
			const deadline = toIsoDate(r.deadlinedate);
			const officialUrl = (r.bidurl && r.bidurl.url) ? r.bidurl.url : 'https://bids.delaware.gov/';
			return {
				id: `de-open-${r.contractnumber || Buffer.from(title).toString('hex').slice(0, 10)}`,
				title,
				solicitationNumber: String(r.contractnumber || 'DE-BID'),
				agency: `State of Delaware (${r.agencycode || 'Procurement'})`,
				state: 'DE',
				city: 'Dover',
				postedDate: toIsoDate(r.opendate) || todayIso,
				deadline,
				category: inferCategory(title),
				setAside: 'Open',
				smallShopFriendly: true,
				suggestedQty: null,
				suggestedItems: [],
				aiSummary: `${title}. Active State of Delaware bid (${r.contractnumber || ''}).`,
				officialUrl,
				source: 'Delaware Bids'
			};
		});
}

async function fetchMontgomeryCountyMd() {
	const url = `https://data.montgomerycountymd.gov/resource/eeq6-nnwe.json?status=Active&$limit=1000`;
	const rows = await fetchJson(url);
	if (!Array.isArray(rows)) return [];

	return rows
		.filter((r) => {
			const text = `${r.description || ''} ${r.department || ''}`;
			const deadline = toIsoDate(r.closingdate);
			return isFutureOrToday(deadline) && INCLUDE_REGEX.test(text) && !EXCLUDE_REGEX.test(text);
		})
		.map((r) => {
			const title = String(r.description || '').trim();
			const deadline = toIsoDate(r.closingdate);
			const officialUrl = (r.bidtab && r.bidtab.url)
				? r.bidtab.url
				: 'https://www.montgomerycountymd.gov/pro/solicitations/open-solicitations.html';
			return {
				id: `md-mc-${r.number || Buffer.from(title).toString('hex').slice(0, 10)}`,
				title,
				solicitationNumber: String(r.number || 'MC-SOL'),
				agency: `Montgomery County — ${r.department || 'Procurement'}`,
				state: 'MD',
				city: 'Rockville',
				postedDate: toIsoDate(r.issuancedate) || new Date().toISOString().slice(0, 10),
				deadline,
				category: inferCategory(title),
				setAside: String(r.lsbrpindicator || '').toUpperCase() === 'Y' ? 'Local Small Business' : 'Open',
				smallShopFriendly: true,
				suggestedQty: null,
				suggestedItems: [],
				aiSummary: `${title}. Active Montgomery County (${r.type || 'RFP'}) solicitation.`,
				officialUrl,
				source: 'Montgomery MD'
			};
		});
}

async function fetchBatonRougeLa() {
	const todayIso = new Date().toISOString().slice(0, 10);
	const url = `https://data.brla.gov/resource/u9zk-8nix.json?$where=bid_date >= '${todayIso}T00:00:00.000'&$limit=1000`;
	const rows = await fetchJson(url);
	if (!Array.isArray(rows)) return [];

	return rows
		.filter((r) => INCLUDE_REGEX.test(r.description || '') && !EXCLUDE_REGEX.test(r.description || ''))
		.map((r) => {
			const title = String(r.description || '').trim();
			const deadline = toIsoDate(r.bid_date);
			const urlMatch = String(r.note || '').match(/https?:\/\/\S+/i);
			return {
				id: `la-br-${r.unique_id || Buffer.from(title).toString('hex').slice(0, 10)}`,
				title,
				solicitationNumber: String(r.unique_id || 'BRLA-BID'),
				agency: `City of Baton Rouge — ${r.department_name || 'Procurement'}`,
				state: 'LA',
				city: 'Baton Rouge',
				postedDate: todayIso,
				deadline,
				category: inferCategory(title),
				setAside: 'Open',
				smallShopFriendly: true,
				suggestedQty: null,
				suggestedItems: [],
				aiSummary: `${title}. Open municipal bid for ${r.department_name || 'Baton Rouge'}.`,
				officialUrl: urlMatch ? urlMatch[0] : 'https://www.brla.gov/purchasing',
				source: 'Baton Rouge LA'
			};
		});
}

async function fetchNycCityRecord() {
	const today = new Date();
	const todayIso = today.toISOString().slice(0, 10);
	const maxDate = new Date(today.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
	const url = `https://data.cityofnewyork.us/resource/dg92-zbpx.json?$where=section_name='Procurement' AND due_date >= '${todayIso}T00:00:00.000' AND due_date <= '${maxDate}T23:59:59.000'&$limit=500`;
	const rows = await fetchJson(url);
	if (!Array.isArray(rows)) return [];

	return rows
		.filter((r) => {
			const title = String(r.short_title || '');
			const desc = String(r.additional_description_1 || '').replace(/<[^>]+>/g, ' ');
			const combined = `${title} ${desc}`;
			if (/cancel|postponed/i.test(title)) return false;
			return INCLUDE_REGEX.test(combined) && !EXCLUDE_REGEX.test(title);
		})
		.map((r) => {
			const title = String(r.short_title || '').trim();
			const deadline = toIsoDate(r.due_date);
			const rawDesc = String(r.additional_description_1 || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
			const urlMatch = rawDesc.match(/https?:\/\/[^\s"'<>]+/i);
			const officialUrl = urlMatch ? urlMatch[0].replace(/[.,;)]+$/, '') : `https://a856-cityrecord.nyc.gov/RequestDetail/${r.request_id || ''}`;
			return {
				id: `ny-nyc-${r.request_id || Buffer.from(title).toString('hex').slice(0, 10)}`,
				title,
				solicitationNumber: String(r.pin || r.request_id || 'NYC-SOL'),
				agency: `NYC — ${r.agency_name || 'Procurement'}`,
				state: 'NY',
				city: 'New York',
				postedDate: toIsoDate(r.start_date) || todayIso,
				deadline,
				category: inferCategory(title),
				setAside: 'Open',
				smallShopFriendly: true,
				suggestedQty: null,
				suggestedItems: [],
				aiSummary: `${title}. Published by NYC ${r.agency_name || 'Agency'}.`,
				officialUrl,
				source: 'NYC City Record'
			};
		});
}

async function fetchOpenStateBids() {
	const sources = [
		{ name: 'LA RAMP (CA)', fn: fetchLosAngelesRamp },
		{ name: 'Delaware Open Bids', fn: fetchDelawareOpenBids },
		{ name: 'Montgomery County (MD)', fn: fetchMontgomeryCountyMd },
		{ name: 'Baton Rouge (LA)', fn: fetchBatonRougeLa },
		{ name: 'NYC City Record (NY)', fn: fetchNycCityRecord }
	];

	const results = [];
	for (const s of sources) {
		try {
			const rows = await s.fn();
			console.log(`Open-data source [${s.name}] matched ${rows.length} embroidery/uniform bid(s).`);
			results.push(...rows);
		} catch (err) {
			console.warn(`Open-data source [${s.name}] skipped: ${err.message}`);
		}
	}
	return results;
}

module.exports = { fetchOpenStateBids };

if (require.main === module) {
	fetchOpenStateBids().then((items) => {
		console.log(`Total open-data state/city matches: ${items.length}`);
		console.log(JSON.stringify(items, null, 2));
	});
}
