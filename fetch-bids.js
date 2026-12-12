#!/usr/bin/env node
/**
 * EZ Stitch Digitizing — Daily USA Embroidery & Uniform Bid Fetcher
 *
 * Runs cleanly on Node 20+ with zero external npm dependencies.
 * - Uses 7 SAM.gov search calls/day (safely under the 10/day public key cap).
 * - Set SAM_FETCH_DESCRIPTIONS=true once your UEI 1,000/day quota is approved.
 * - Set GEMINI_API_KEY (free Google AI Studio key) to filter noise & summarize new bids.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { fetchOpenStateBids } = require('./fetch-state-bids');

const ROOT_DIR = __dirname;
const OUTPUT_FILE = path.join(ROOT_DIR, 'bids.json');
const MANUAL_FILE = path.join(ROOT_DIR, 'manual-bids.json');
const ALERTS_FILE = path.join(ROOT_DIR, 'state-alerts.json');

const SAM_API_KEY = process.env.SAM_API_KEY || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const FETCH_DESCRIPTIONS = String(process.env.SAM_FETCH_DESCRIPTIONS || 'false').toLowerCase() === 'true';
const MAX_DESC_FETCHES = Number(process.env.MAX_DESC_FETCHES || 2);
const MAX_GEMINI_NEW = Number(process.env.MAX_GEMINI_NEW || 25);

const US_STATE_CODES = new Set([
	'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
	'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
	'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
	'VA','WA','WV','WI','WY','DC'
]);

// Must match wearable apparel, uniforms, embroidery, patches, hats, or decorated textiles
const INCLUDE_REGEX = /\b(embroider\w*|uniforms?|patches|patch|insignia|monogram\w*|polo shirts?|polos|baseball caps?|caps|hats|jackets|parkas|coats|vests|apparel|clothing|garments?|shirts?|t-shirts?|hoodies?|fleece|sweatshirts?|screen print\w*|badges|crests|name tapes?|scrubs|coveralls|workwear|jerseys?|beanies?|visors?|outerwear|trousers|dress shirts?|promotional items?|promotional apparel)\b/i;

// Exclude common federal false positives matching "uniform" or NAICS 314999/315210
const EXCLUDE_REGEX = /\b(uniform formulary|formulary|pharmacy|conveyors?|uniform rental|launder\w*|laundry|dry clean\w*|extinguisher|parachute|smoke block|curtain|bracket assembly|burial flags?|software|cybersecurity|uniform resource|it support|janitorial|custodial|hvac|elevator|roofing|asphalt|concrete|medical device|laboratory|ammunition|aircraft engine|kneepads? only|ropes?|cord,elastic)\b/i;

let geminiErrorLogged = false;

function readJsonSafe(filePath, fallback) {
	try {
		if (!fs.existsSync(filePath)) return fallback;
		const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
		return Array.isArray(parsed) ? parsed : fallback;
	} catch (err) {
		console.warn(`Warning reading ${filePath}: ${err.message}`);
		return fallback;
	}
}

function formatSamDate(date) {
	const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
	const dd = String(date.getUTCDate()).padStart(2, '0');
	const yyyy = date.getUTCFullYear();
	return `${mm}/${dd}/${yyyy}`;
}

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
	if (!isoDate) return true;
	const today = new Date().toISOString().slice(0, 10);
	return isoDate >= today;
}

function inferCategory(text) {
	const t = String(text || '').toLowerCase();
	if (/\b(patch|patches|insignia|badge|crest|name tape)\b/.test(t)) return 'Patches';
	if (/\b(cap|caps|hat|hats|beanie|visor|headwear)\b/.test(t)) return 'Caps & Hats';
	if (/\b(polo|merch|event|tote|promotional|corporate|hoodie|fleece|t-shirt|tee|screen print)\b/.test(t)) return 'Corporate Apparel';
	return 'Uniforms';
}

function extractTextField(val) {
	if (!val) return '';
	if (typeof val === 'string') return val.trim();
	if (typeof val === 'object') {
		return String(val.name || val.code || val.city || val.state || '').trim();
	}
	return String(val).trim();
}

function extractStateAndCity(opp) {
	const pop = opp.placeOfPerformance || {};
	const off = opp.officeAddress || {};

	const rawState = extractTextField(pop.state && (pop.state.code || pop.state)) || extractTextField(off.state);
	const rawCity = extractTextField(pop.city) || extractTextField(off.city);

	const state = rawState.toUpperCase().slice(0, 2);
	const city = rawCity === '[object Object]' ? '' : rawCity;
	return { state, city };
}

async function querySam(params) {
	const url = new URL('https://api.sam.gov/prod/opportunities/v2/search');
	Object.entries(params).forEach(([k, v]) => {
		if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
	});

	const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
	if (!res.ok) {
		const body = await res.text();
		const err = new Error(`SAM.gov HTTP ${res.status}: ${body.slice(0, 200)}`);
		err.status = res.status;
		throw err;
	}
	const data = await res.json();
	return Array.isArray(data.opportunitiesData) ? data.opportunitiesData : [];
}

async function fetchSamDescription(descUrl) {
	if (!descUrl || !SAM_API_KEY) return '';
	try {
		const url = new URL(descUrl);
		if (!url.searchParams.has('api_key')) {
			url.searchParams.set('api_key', SAM_API_KEY);
		}
		const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
		if (!res.ok) return '';
		const data = await res.json();
		const raw = data.description || data.text || '';
		return String(raw).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 3500);
	} catch {
		return '';
	}
}

async function enrichWithGemini(bid, descriptionText) {
	if (!GEMINI_API_KEY) return null;
	const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

	const prompt = [
		'You filter US procurement opportunities for commercial embroidery and custom apparel shops.',
		'Return strict JSON with keys:',
		'- relevant (boolean): true ONLY if this is for buying/making/decorating uniforms, shirts, polos, jackets, hats/caps, patches, insignia, scrubs, or promotional apparel. Return false for uniform rentals/laundry, pharmacy formularies, conveyors, hardware brackets, flags, or pure raw fabric rolls.',
		'- category (string): one of "Uniforms", "Caps & Hats", "Patches", "Corporate Apparel".',
		'- smallShopFriendly (boolean): true if manageable by a small/mid US embroidery or apparel shop.',
		'- summary (string): 2 concise plain-English sentences describing the apparel/embroidery opportunity and agency.',
		'- suggestedQty (number or null): estimated total piece count if explicitly stated, else null.',
		'',
		`Title: ${bid.title}`,
		`Agency: ${bid.agency}`,
		`Set-Aside: ${bid.setAside}`,
		`Description: ${descriptionText || 'Not provided (use title/agency only).'}`
	].join('\n');

	try {
		const res = await fetch(endpoint, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				contents: [{ parts: [{ text: prompt }] }],
				generationConfig: {
					temperature: 0.1,
					responseMimeType: 'application/json'
				}
			})
		});
		if (!res.ok) {
			if (!geminiErrorLogged) {
				const errBody = await res.text();
				console.warn(`Gemini API error (${GEMINI_MODEL}) HTTP ${res.status}: ${errBody.slice(0, 220)}`);
				geminiErrorLogged = true;
			}
			return null;
		}
		const json = await res.json();
		const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
		if (!text) return null;
		return JSON.parse(text);
	} catch (err) {
		if (!geminiErrorLogged) {
			console.warn(`Gemini request/parse error: ${err.message}`);
			geminiErrorLogged = true;
		}
		return null;
	}
}

async function main() {
	const existingBids = readJsonSafe(OUTPUT_FILE, []);
	const existingMap = new Map(existingBids.map((b) => [b.id, b]));

	const manualBids = readJsonSafe(MANUAL_FILE, []);
	const stateAlertBids = readJsonSafe(ALERTS_FILE, []);
	const openStateBids = await fetchOpenStateBids();
	const samRecords = [];
	let samCallSucceeded = false;
	let samAuthError = '';

	if (!SAM_API_KEY) {
		console.log('SAM_API_KEY is not set. Skipping live SAM.gov fetch and merging manual/state files only.');
	} else {
		const today = new Date();
		const fromDate = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);
		const common = {
			api_key: SAM_API_KEY,
			postedFrom: formatSamDate(fromDate),
			postedTo: formatSamDate(today),
			ptype: 'o,k,p,r',
			limit: 500
		};

		// 8 fast, high-signal calls/day — stays under the 10/day public key cap while doubling apparel coverage
		const queries = [
			{ ...common, title: 'uniform' },
			{ ...common, title: 'apparel' },
			{ ...common, title: 'embroidery' },
			{ ...common, title: 'patches' },
			{ ...common, title: 'shirts' },
			{ ...common, title: 'jackets' },
			{ ...common, title: 'hats' },
			{ ...common, title: 'insignia' }
		];

		for (const q of queries) {
			try {
				const rows = await querySam(q);
				samCallSucceeded = true;
				console.log(`SAM.gov query (${q.title || 'naics:' + q.ncode}) returned ${rows.length} rows.`);
				samRecords.push(...rows);
			} catch (err) {
				if (err.status === 401 || err.status === 403) {
					samAuthError = err.message;
					console.error(`SAM.gov authentication error (${err.status}) — stopping SAM queries.`);
					break;
				}
				console.warn(`SAM.gov query failed (${q.title || q.ncode}): ${err.message}`);
			}
		}
	}

	// Deduplicate raw SAM records by noticeId AND solicitationNumber
	const rawByNotice = new Map();
	const seenSol = new Set();
	for (const opp of samRecords) {
		if (!opp || !opp.noticeId) continue;
		const solKey = String(opp.solicitationNumber || '').trim().toUpperCase();
		if (solKey && seenSol.has(solKey)) continue;
		if (!rawByNotice.has(opp.noticeId)) {
			rawByNotice.set(opp.noticeId, opp);
			if (solKey) seenSol.add(solKey);
		}
	}

	let descFetched = 0;
	let geminiCalls = 0;
	let geminiApplied = 0;
	const normalizedSam = [];

	for (const opp of rawByNotice.values()) {
		const id = `sam-${opp.noticeId}`;
		const title = String(opp.title || '').trim();
		const deadline = toIsoDate(opp.responseDeadLine || opp.archiveDate);
		if (!title || !isFutureOrToday(deadline)) continue;

		const { state, city } = extractStateAndCity(opp);
		if (!US_STATE_CODES.has(state)) continue;

		// Require title relevance (don't let unrelated DLA hardware under NAICS 314999 slip through)
		if (EXCLUDE_REGEX.test(title) && !/embroider/i.test(title)) continue;
		if (!INCLUDE_REGEX.test(title)) continue;

		// Reuse previously Gemini-enriched record only if it already has an AI summary & clean city
		const prev = existingMap.get(id);
		if (prev && prev.aiEnriched && prev.city !== '[object Object]') {
			normalizedSam.push({ ...prev, deadline });
			continue;
		}

		const agency = String(opp.fullParentPathName || opp.department || opp.subTier || 'US Federal Agency')
			.split('.')
			.slice(-2)
			.join(' — ')
			.trim();
		const setAside = String(opp.typeOfSetAsideDescription || opp.typeOfSetAside || 'Open').trim();

		const baseBid = {
			id,
			title,
			solicitationNumber: String(opp.solicitationNumber || opp.noticeId).trim(),
			agency,
			state,
			city,
			postedDate: toIsoDate(opp.postedDate) || new Date().toISOString().slice(0, 10),
			deadline,
			category: inferCategory(title),
			setAside: setAside || 'Open',
			smallShopFriendly: /small business|sdvosb|hubzone|wosb|8\(a\)/i.test(setAside),
			suggestedQty: null,
			suggestedItems: [],
			aiSummary: `${title}. Published by ${agency}${city ? ` (${city}, ${state})` : ` (${state})`}.`,
			aiEnriched: false,
			officialUrl: opp.uiLink || `https://sam.gov/opp/${opp.noticeId}/view`,
			source: 'SAM.gov'
		};

		let descText = '';
		if (FETCH_DESCRIPTIONS && opp.description && descFetched < MAX_DESC_FETCHES) {
			descText = await fetchSamDescription(opp.description);
			descFetched++;
		}

		if (GEMINI_API_KEY && geminiCalls < MAX_GEMINI_NEW) {
			const ai = await enrichWithGemini(baseBid, descText);
			geminiCalls++;
			if (ai) {
				if (ai.relevant === false) continue;
				if (ai.category) baseBid.category = ai.category;
				if (typeof ai.smallShopFriendly === 'boolean') baseBid.smallShopFriendly = ai.smallShopFriendly;
				if (ai.summary) {
					baseBid.aiSummary = ai.summary;
					baseBid.aiEnriched = true;
					geminiApplied++;
				}
				if (typeof ai.suggestedQty === 'number' && ai.suggestedQty > 0) baseBid.suggestedQty = ai.suggestedQty;
			}
		}

		normalizedSam.push(baseBid);
	}

	// Enrich new open-data state bids with Gemini too (shares MAX_GEMINI_NEW cap)
	const enrichedOpenState = [];
	for (const sb of openStateBids) {
		const prev = existingMap.get(sb.id);
		if (prev && prev.aiEnriched && prev.source === sb.source) {
			enrichedOpenState.push({ ...prev, deadline: sb.deadline });
			continue;
		}
		if (GEMINI_API_KEY && geminiCalls < MAX_GEMINI_NEW) {
			const ai = await enrichWithGemini(sb, sb.title);
			geminiCalls++;
			if (ai) {
				if (ai.relevant === false) continue;
				if (ai.category) sb.category = ai.category;
				if (typeof ai.smallShopFriendly === 'boolean') sb.smallShopFriendly = ai.smallShopFriendly;
				if (ai.summary) {
					sb.aiSummary = ai.summary;
					sb.aiEnriched = true;
					geminiApplied++;
				}
				if (typeof ai.suggestedQty === 'number' && ai.suggestedQty > 0) sb.suggestedQty = ai.suggestedQty;
			}
		}
		enrichedOpenState.push(sb);
	}

	// Preserve existing active records if SAM_API_KEY is unset OR if SAM.gov temporarily throttled/errored
	const baseExisting = (!SAM_API_KEY || !samCallSucceeded) ? existingBids : [];
	const mergedMap = new Map();
	const seenFinalSol = new Set();
	for (const b of [...baseExisting, ...normalizedSam, ...enrichedOpenState, ...stateAlertBids, ...manualBids]) {
		if (!b || !b.id || !b.title) continue;
		const st = String(b.state || '').toUpperCase();
		if (st && !US_STATE_CODES.has(st)) continue;
		if (!isFutureOrToday(b.deadline)) continue;
		const solKey = String(b.solicitationNumber || '').trim().toUpperCase();
		if (solKey && solKey !== 'N/A' && solKey !== 'RAMP-OPEN' && seenFinalSol.has(solKey) && !mergedMap.has(b.id)) {
			continue;
		}
		if (solKey && solKey !== 'N/A' && solKey !== 'RAMP-OPEN') seenFinalSol.add(solKey);
		mergedMap.set(b.id, b);
	}

	const finalList = Array.from(mergedMap.values()).sort((a, b) =>
		String(a.deadline || '9999-12-31').localeCompare(String(b.deadline || '9999-12-31'))
	);

	fs.writeFileSync(OUTPUT_FILE, JSON.stringify(finalList, null, 2) + '\n', 'utf8');
	console.log(`Wrote ${finalList.length} active US bids to bids.json (desc fetched: ${descFetched}, Gemini calls: ${geminiCalls}, Gemini applied: ${geminiApplied}).`);

	if (samAuthError) {
		console.error('ACTION REQUIRED: SAM_API_KEY returned 401/403 (expired or invalid). Regenerate your key on SAM.gov -> Account Details and update GitHub Secret SAM_API_KEY.');
		process.exit(1);
	}
}

main().catch((err) => {
	console.error('Fatal pipeline error:', err);
	process.exit(1);
});
