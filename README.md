# EZ Stitch Bid Data Pipeline (USA Only)

Automated off-server fetcher that updates `bids.json` (active US embroidery & uniform RFPs) and `awards.json` / `awards-outreach.csv` (recent US contract winners for B2B outreach) without putting any load on your WordPress shared hosting.

---

## How Gemini AI Studio Fits In
Google AI Studio (`aistudio.google.com`) does not host or run scheduled web scrapers itself—it provides your **free Gemini API key**. Our Node.js scrapers (`fetch-bids.js` and `fetch-state-bids.js`) run automatically on **GitHub Actions** every day, pull raw US bids, and call the Gemini API to filter noise and write plain-English summaries.

---

## Step 1: Create Your 3 Free Accounts & API Keys

### 1. SAM.gov API Key (US Federal Bids — Free)
1. Go to [sam.gov](https://sam.gov/) and sign in / create an account via **Login.gov**.
2. Open your **Profile / Account Details** and click **Generate API Key** (gives you **10 requests/day** immediately; `fetch-bids.js` uses only **4 requests/day**).
3. *(Optional later for 1,000/day)*: Register EZ Stitch Digitizing on SAM.gov for a free **Unique Entity ID (UEI)**, request the Entity Data role in Workspace, approve it as Entity Administrator, and regenerate your API key.

### 2. Google AI Studio Key (Gemini Summarizer — Free Tier)
1. Go to [aistudio.google.com](https://aistudio.google.com/) and sign in with your **personal Gmail** account.
2. Click **Get API key → Create API key** and copy it.

### 3. GitHub Repository + Pages (Free Automated Runner & JSON Hosting)
1. Sign in / create an account at [github.com](https://github.com/).
2. Create a new **public** repository (e.g., `ez-stitch-bids-data`) and upload the contents of `data-pipeline/` to its root (including `.github/workflows/daily-bids.yml`).
3. Go to **Settings → Secrets and variables → Actions → Secrets** and add:
   - `SAM_API_KEY` = your SAM.gov API key
   - `GEMINI_API_KEY` = your Google AI Studio key
4. *(Once UEI 1,000/day is approved)*: Under **Variables**, add `SAM_FETCH_DESCRIPTIONS` = `true`.
5. Go to **Settings → Pages → Build and deployment**: select **Deploy from a branch**, Branch **`main`**, folder **`/ (root)`**, and Save.
   - Your live feed URL will be: `https://YOUR_USER.github.io/ez-stitch-bids-data/bids.json`

---

## Step 2: Test Your Keys Locally (Optional)
In PowerShell inside `d:\ez-bids\data-pipeline`:
```powershell
$env:SAM_API_KEY="your-sam-key"
$env:GEMINI_API_KEY="your-gemini-key"
npm run test:keys
npm run fetch:bids
```

---

## Step 3: Live Data Sources Already Built In
* **`fetch-bids.js`** — SAM.gov Federal Opportunities (`title=embroidery`, `title=uniform`, `ncode=314999`, `ncode=315210`).
* **`fetch-state-bids.js`** — Free, unauthenticated US open-data portals (Los Angeles RAMP `CA`, Delaware Open Bids `DE`, Montgomery County `MD`, Baton Rouge `LA`).
* **`fetch-awards.js`** — Free **USAspending.gov** API pulling 50 recent US apparel/embroidery contract winners into `awards-outreach.csv`.
* **`apps-script/state-alerts-to-github.gs`** — Optional Gmail-to-GitHub script for free email alerts from **Texas ESBD**, **Cal eProcure**, **Florida VIP**, **NYS Contract Reporter**, and **Illinois BidBuy**.
* **`manual-bids.json`** — Quick file to paste any custom state/school bid anytime.

---

## Step 4: Connect to WordPress (`ezstitchdigitizing.com`)
1. Upload & activate `ez-stitch-bid-board.zip` in WordPress (**Plugins → Add New → Upload Plugin**).
2. Open **Settings → EZ Bid Board**.
3. Paste your GitHub Pages URL (`https://YOUR_USER.github.io/ez-stitch-bids-data/bids.json`) into **Remote JSON Feed URL**.
4. Confirm **Lead & Quote Email** is `info@ezstitchdigitizing.com` (routed via **FluentSMTP**).
5. Drop `[ez_bid_board]` onto your WordPress page.
