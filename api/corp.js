const FEATURED_COMPANIES = [
  { symbol: "BBCA.JK",   name: "PT Bank Central Asia Tbk",        scope: "Dalam Negeri (IDX)", country: "Indonesia",       sector: "Perbankan",      wiki: "Bank_Central_Asia" },
  { symbol: "BBRI.JK",   name: "PT Bank Rakyat Indonesia Tbk",    scope: "Dalam Negeri (IDX)", country: "Indonesia",       sector: "Perbankan",      wiki: "Bank_Rakyat_Indonesia" },
  { symbol: "TLKM.JK",   name: "PT Telkom Indonesia Tbk",         scope: "Dalam Negeri (IDX)", country: "Indonesia",       sector: "Telekomunikasi", wiki: "Telkom_Indonesia" },
  { symbol: "BMRI.JK",   name: "PT Bank Mandiri (Persero) Tbk",   scope: "Dalam Negeri (IDX)", country: "Indonesia",       sector: "Perbankan",      wiki: "Bank_Mandiri" },
  { symbol: "ASII.JK",   name: "PT Astra International Tbk",      scope: "Dalam Negeri (IDX)", country: "Indonesia",       sector: "Otomotif & Ind", wiki: "Astra_International" },
  { symbol: "ANTM.JK",   name: "PT Aneka Tambang Tbk",            scope: "Dalam Negeri (IDX)", country: "Indonesia",       sector: "Pertambangan",   wiki: "Aneka_Tambang" },
  { symbol: "AAPL",      name: "Apple Inc.",                      scope: "Luar Negeri (Global)", country: "Amerika Serikat", sector: "Teknologi",    wiki: "Apple_Inc." },
  { symbol: "NVDA",      name: "NVIDIA Corporation",              scope: "Luar Negeri (Global)", country: "Amerika Serikat", sector: "Semikonduktor",wiki: "Nvidia" },
  { symbol: "MSFT",      name: "Microsoft Corporation",           scope: "Luar Negeri (Global)", country: "Amerika Serikat", sector: "Cloud & AI",   wiki: "Microsoft" },
  { symbol: "005930.KS", name: "Samsung Electronics Co., Ltd.",   scope: "Luar Negeri (Global)", country: "Korea Selatan",   sector: "Elektronik",   wiki: "Samsung_Electronics" },
  { symbol: "9988.HK",   name: "Alibaba Group Holding Ltd.",      scope: "Luar Negeri (Global)", country: "Cina",            sector: "E-Commerce",   wiki: "Alibaba_Group" },
  { symbol: "7203.T",    name: "Toyota Motor Corporation",        scope: "Luar Negeri (Global)", country: "Jepang",          sector: "Otomotif",     wiki: "Toyota" }
];

async function fetchJson(url, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) GhaniCorpIntel/1.0" },
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally {
    clearTimeout(id);
  }
}

async function getFxRates() {
  try {
    const d = await fetchJson("https://open.er-api.com/v6/latest/USD", 4500);
    return d && d.rates ? d.rates : { USD: 1, IDR: 16000, KRW: 1380, HKD: 7.8, JPY: 154, CNY: 7.25 };
  } catch {
    return { USD: 1, IDR: 16000, KRW: 1380, HKD: 7.8, JPY: 154, CNY: 7.25 };
  }
}

function toIdr(price, currency, rates) {
  if (price === null || price === undefined || isNaN(price)) return null;
  if (currency === "IDR") return Math.round(price);
  const idrPerUsd = Number(rates.IDR || 16000);
  const curPerUsd = Number(rates[currency] || 0);
  if (curPerUsd > 0) return Math.round((price / curPerUsd) * idrPerUsd);
  return null;
}

async function getQuote(symbol, range = "1mo") {
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol) + "?interval=1d&range=" + encodeURIComponent(range);
  const data = await fetchJson(url, 5000);
  const result = data && data.chart && data.chart.result && data.chart.result[0];
  if (!result || !result.meta) throw new Error("Data emiten tidak ditemukan");

  const meta = result.meta;
  const timestamps = result.timestamp || [];
  const closes = (result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].close) || [];
  const volumes = (result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].volume) || [];

  const history = [];
  for (let i = 0; i < timestamps.length; i++) {
    if (closes[i] !== null && closes[i] !== undefined) {
      const dt = new Date(timestamps[i] * 1000);
      const label = String(dt.getDate()).padStart(2, "0") + "/" + String(dt.getMonth() + 1).padStart(2, "0");
      history.push({ date: label, close: Number(Number(closes[i]).toFixed(2)), volume: volumes[i] || 0 });
    }
  }

  const price = Number(meta.regularMarketPrice || (history.length ? history[history.length - 1].close : 0));
  const prev  = Number(meta.chartPreviousClose || meta.previousClose || (history.length > 1 ? history[history.length - 2].close : price));
  const chg   = price - prev;
  const pct   = prev > 0 ? (chg / prev) * 100 : 0;

  return {
    symbol: meta.symbol || symbol,
    longName: meta.longName || meta.shortName || symbol,
    exchange: meta.fullExchangeName || meta.exchangeName || "-",
    currency: meta.currency || "USD",
    price: Number(price.toFixed(2)),
    previousClose: Number(prev.toFixed(2)),
    change: Number(chg.toFixed(2)),
    changePct: Number(pct.toFixed(2)),
    dayHigh: meta.regularMarketDayHigh ? Number(Number(meta.regularMarketDayHigh).toFixed(2)) : null,
    dayLow: meta.regularMarketDayLow ? Number(Number(meta.regularMarketDayLow).toFixed(2)) : null,
    fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh ? Number(Number(meta.fiftyTwoWeekHigh).toFixed(2)) : null,
    fiftyTwoWeekLow: meta.fiftyTwoWeekLow ? Number(Number(meta.fiftyTwoWeekLow).toFixed(2)) : null,
    volume: meta.regularMarketVolume || 0,
    history: history.slice(-22)
  };
}

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "s-maxage=180, stale-while-revalidate=300");

  const action = (req.query && req.query.action) ? req.query.action : "featured";
  const region = process.env.VERCEL_REGION || "VERCEL-EDGE";

  try {
    if (action === "featured") {
      const [rates, settled] = await Promise.all([
        getFxRates(),
        Promise.allSettled(FEATURED_COMPANIES.map(c => getQuote(c.symbol, "5d")))
      ]);
      const companies = FEATURED_COMPANIES.map((c, idx) => {
        const s = settled[idx];
        if (s.status === "fulfilled") {
          const q = s.value;
          return Object.assign({}, c, {
            live: true,
            exchange: q.exchange,
            currency: q.currency,
            price: q.price,
            priceIdr: toIdr(q.price, q.currency, rates),
            changePct: q.changePct,
            volume: q.volume
          });
        }
        return Object.assign({}, c, { live: false, exchange: "-", currency: "-", price: null, priceIdr: null, changePct: null, volume: 0 });
      });
      return res.status(200).json({ status: "success", relay: region, fetched_at: new Date().toISOString(), companies });
    }

    if (action === "search") {
      const q = String((req.query && req.query.q) || "").trim();
      if (!q) return res.status(200).json({ status: "success", results: [] });
      const data = await fetchJson("https://query1.finance.yahoo.com/v1/finance/search?q=" + encodeURIComponent(q) + "&quotesCount=10&newsCount=0", 5000);
      const quotes = (data && Array.isArray(data.quotes)) ? data.quotes : [];
      const results = quotes
        .filter(item => item && item.symbol && (item.quoteType === "EQUITY" || item.quoteType === "ETF"))
        .map(item => ({
          symbol: item.symbol,
          name: item.longname || item.shortname || item.symbol,
          exchange: item.exchDisp || item.exchange || "-",
          sector: item.sectorDisp || item.industryDisp || "Industri Global",
          scope: String(item.symbol).endsWith(".JK") ? "Dalam Negeri (IDX)" : "Luar Negeri (Global)"
        }));
      return res.status(200).json({ status: "success", relay: region, results });
    }

    if (action === "detail") {
      const symbol = String((req.query && req.query.symbol) || "BBCA.JK").trim().toUpperCase();
      const preset = FEATURED_COMPANIES.find(c => c.symbol === symbol);
      const [rates, quoteRes] = await Promise.all([getFxRates(), getQuote(symbol, "1mo")]);
      const companyName = preset ? preset.name : quoteRes.longName;
      const wikiSlug = preset ? preset.wiki : companyName.replace(/^PT\s+/i, "").replace(/\s+Tbk\.?$/i, "").replace(/ /g, "_");

      const [wikiRes, newsRes] = await Promise.allSettled([
        fetchJson("https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(wikiSlug), 4500),
        fetchJson("https://api.gdeltproject.org/api/v2/doc/doc?query=" + encodeURIComponent('"' + companyName.replace(/^PT\s+/i, "").replace(/\s+Tbk\.?$/i, "") + '"') + "&mode=ArtList&maxrecords=6&format=json&sort=DateDesc", 5000)
      ]);

      return res.status(200).json({
        status: "success",
        relay: region,
        fetched_at: new Date().toISOString(),
        meta: {
          symbol: quoteRes.symbol,
          name: companyName,
          scope: preset ? preset.scope : (symbol.endsWith(".JK") ? "Dalam Negeri (IDX)" : "Luar Negeri (Global)"),
          country: preset ? preset.country : (symbol.endsWith(".JK") ? "Indonesia" : "Global"),
          sector: preset ? preset.sector : "Emiten Publik",
          officialLink: symbol.endsWith(".JK")
            ? ("https://www.idx.co.id/id/perusahaan-tercatat/profil-perusahaan-tercatat/" + symbol.replace(".JK", ""))
            : ("https://finance.yahoo.com/quote/" + encodeURIComponent(symbol))
        },
        quote: Object.assign({}, quoteRes, { priceIdr: toIdr(quoteRes.price, quoteRes.currency, rates) }),
        wiki: wikiRes.status === "fulfilled" && wikiRes.value
          ? { extract: wikiRes.value.extract || "Profil ringkas belum tersedia di Wikipedia.", url: (wikiRes.value.content_urls && wikiRes.value.content_urls.desktop && wikiRes.value.content_urls.desktop.page) || "#" }
          : { extract: "Data profil publik diambil langsung dari bursa saham resmi.", url: "#" },
        news: newsRes.status === "fulfilled" && newsRes.value && Array.isArray(newsRes.value.articles)
          ? newsRes.value.articles.map(a => ({ title: a.title, url: a.url, domain: a.domain }))
          : []
      });
    }

    return res.status(400).json({ status: "error", message: "Action tidak valid." });
  } catch (err) {
    return res.status(500).json({ status: "error", message: err.message || "Gagal mengambil data perusahaan." });
  }
};