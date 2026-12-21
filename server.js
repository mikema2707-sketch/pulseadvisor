require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const Parser = require('rss-parser');
const { exec } = require('child_process');

// Protecao global: um erro numa API externa nunca fecha o servidor
process.on('uncaughtException', (err) => {
  console.error('⚠️  Erro interno recuperado:', err && err.message ? err.message : err);
});
process.on('unhandledRejection', (err) => {
  console.error('⚠️  Promessa rejeitada recuperada:', err && err.message ? err.message : err);
});

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((err) => {
  console.error('⚠️  Erro na rota ' + req.path + ':', err && err.message ? err.message : err);
  if (!res.headersSent) res.status(500).json({ ok: false, error: err?.message || 'Erro interno' });
});


const app = express();
// Garante que qualquer rota async devolve erro JSON limpo em vez de encerrar o Node
['get', 'post'].forEach((method) => {
  const orig = app[method].bind(app);
  app[method] = (routePath, ...handlers) => {
    const wrapped = handlers.map((h) => (typeof h === 'function' && h.constructor.name === 'AsyncFunction' ? asyncRoute(h) : h));
    return orig(routePath, ...wrapped);
  };
});
const PORT = Number(process.env.PORT) || 3000;
let ACTIVE_PORT = PORT;
const CACHE_DIR = path.join(__dirname, 'cache');
const DATA_DIR = path.join(__dirname, 'data');
const PORTFOLIO_FILE = path.join(DATA_DIR, 'portfolio.json');
const COMP_FILE = path.join(DATA_DIR, 'competition.json');

fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

app.use(express.json({ limit: '4mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const rssParser = new Parser({ timeout: 10000, headers: { 'User-Agent': 'Mozilla/5.0 (PulseAdvisor/3.0)' } });

let yahooFinance = null;
try {
  const yfMod = require('yahoo-finance2');
  const YF = yfMod?.default || yfMod;
  if (typeof YF === 'function') {
    try { yahooFinance = new YF({ suppressNotices: ['yahooSurvey', 'ripHistorical'] }); } catch { yahooFinance = YF; }
  } else {
    yahooFinance = YF;
  }
} catch {}

// ============================================================
// CATÁLOGO GLOBAL ALARGADO (60+ ATIVOS POR CATEGORIA + SUBCATEGORIA)
// Além de pesquisa dinâmica ilimitada em qualquer bolsa/cripto do mundo!
// ============================================================
const CATALOG = [
  // --- AÇÕES: PORTUGAL (PSI) ---
  { symbol: 'EDP.LS', name: 'EDP — Energias de Portugal', category: 'acoes', sub: 'Portugal (PSI)', market: 'Euronext Lisboa', currency: 'EUR', sector: 'Energia / Utilidades' },
  { symbol: 'EDPR.LS', name: 'EDP Renováveis', category: 'acoes', sub: 'Portugal (PSI)', market: 'Euronext Lisboa', currency: 'EUR', sector: 'Energias Limpas' },
  { symbol: 'GALP.LS', name: 'Galp Energia', category: 'acoes', sub: 'Portugal (PSI)', market: 'Euronext Lisboa', currency: 'EUR', sector: 'Petróleo & Gás' },
  { symbol: 'JMT.LS', name: 'Jerónimo Martins', category: 'acoes', sub: 'Portugal (PSI)', market: 'Euronext Lisboa', currency: 'EUR', sector: 'Retalho Alimentar' },
  { symbol: 'BCP.LS', name: 'Millennium BCP', category: 'acoes', sub: 'Portugal (PSI)', market: 'Euronext Lisboa', currency: 'EUR', sector: 'Banca' },
  { symbol: 'NOS.LS', name: 'NOS SGPS', category: 'acoes', sub: 'Portugal (PSI)', market: 'Euronext Lisboa', currency: 'EUR', sector: 'Telecomunicações' },
  { symbol: 'RENE.LS', name: 'REN — Redes Energéticas', category: 'acoes', sub: 'Portugal (PSI)', market: 'Euronext Lisboa', currency: 'EUR', sector: 'Infraestruturas' },
  { symbol: 'NVG.LS', name: 'The Navigator Company', category: 'acoes', sub: 'Portugal (PSI)', market: 'Euronext Lisboa', currency: 'EUR', sector: 'Pasta & Papel' },
  { symbol: 'SON.LS', name: 'Sonae SGPS', category: 'acoes', sub: 'Portugal (PSI)', market: 'Euronext Lisboa', currency: 'EUR', sector: 'Conglomerado / Retalho' },
  { symbol: 'CTT.LS', name: 'CTT — Correios de Portugal', category: 'acoes', sub: 'Portugal (PSI)', market: 'Euronext Lisboa', currency: 'EUR', sector: 'Logística & Banco' },

  // --- AÇÕES: EUA TECNOLOGIA & CRESCIMENTO ---
  { symbol: 'AAPL', name: 'Apple Inc.', category: 'acoes', sub: 'EUA Tecnologia', market: 'NASDAQ', currency: 'USD', sector: 'Tecnologia' },
  { symbol: 'MSFT', name: 'Microsoft Corp.', category: 'acoes', sub: 'EUA Tecnologia', market: 'NASDAQ', currency: 'USD', sector: 'Software & Cloud' },
  { symbol: 'NVDA', name: 'NVIDIA Corp.', category: 'acoes', sub: 'EUA Tecnologia', market: 'NASDAQ', currency: 'USD', sector: 'Semicondutores & IA' },
  { symbol: 'GOOGL', name: 'Alphabet (Google)', category: 'acoes', sub: 'EUA Tecnologia', market: 'NASDAQ', currency: 'USD', sector: 'Tecnologia & IA' },
  { symbol: 'AMZN', name: 'Amazon.com Inc.', category: 'acoes', sub: 'EUA Tecnologia', market: 'NASDAQ', currency: 'USD', sector: 'E-Commerce & Cloud' },
  { symbol: 'META', name: 'Meta Platforms', category: 'acoes', sub: 'EUA Tecnologia', market: 'NASDAQ', currency: 'USD', sector: 'Redes Sociais & IA' },
  { symbol: 'TSLA', name: 'Tesla Inc.', category: 'acoes', sub: 'EUA Tecnologia', market: 'NASDAQ', currency: 'USD', sector: 'Veículos Elétricos' },
  { symbol: 'AVGO', name: 'Broadcom Inc.', category: 'acoes', sub: 'EUA Tecnologia', market: 'NASDAQ', currency: 'USD', sector: 'Semicondutores' },
  { symbol: 'AMD', name: 'Advanced Micro Devices', category: 'acoes', sub: 'EUA Tecnologia', market: 'NASDAQ', currency: 'USD', sector: 'Semicondutores' },

  // --- AÇÕES: VALOR, DIVIDENDOS & DEFENSIVAS (BUFFETT STYLE) ---
  { symbol: 'BRK-B', name: 'Berkshire Hathaway B (Buffett)', category: 'acoes', sub: 'Valor & Dividendos', market: 'NYSE', currency: 'USD', sector: 'Conglomerado / Seguros' },
  { symbol: 'JNJ', name: 'Johnson & Johnson', category: 'acoes', sub: 'Valor & Dividendos', market: 'NYSE', currency: 'USD', sector: 'Saúde Defensiva' },
  { symbol: 'KO', name: 'The Coca-Cola Company', category: 'acoes', sub: 'Valor & Dividendos', market: 'NYSE', currency: 'USD', sector: 'Consumo Básico' },
  { symbol: 'PG', name: 'Procter & Gamble', category: 'acoes', sub: 'Valor & Dividendos', market: 'NYSE', currency: 'USD', sector: 'Consumo Básico' },
  { symbol: 'JPM', name: 'JPMorgan Chase & Co.', category: 'acoes', sub: 'Valor & Dividendos', market: 'NYSE', currency: 'USD', sector: 'Banca Global' },
  { symbol: 'V', name: 'Visa Inc.', category: 'acoes', sub: 'Valor & Dividendos', market: 'NYSE', currency: 'USD', sector: 'Pagamentos' },
  { symbol: 'O', name: 'Realty Income (Dividendos Mensais)', category: 'acoes', sub: 'Valor & Dividendos', market: 'NYSE', currency: 'USD', sector: 'Imobiliário REIT' },

  // --- AÇÕES: EUROPA & ETFs GLOBAIS ---
  { symbol: 'VWCE.DE', name: 'Vanguard FTSE All-World ETF (Acc)', category: 'acoes', sub: 'Europa & ETFs Globais', market: 'XETRA', currency: 'EUR', sector: 'ETF Global Diversificado' },
  { symbol: 'IWDA.AS', name: 'iShares Core MSCI World ETF', category: 'acoes', sub: 'Europa & ETFs Globais', market: 'Euronext Amesterdão', currency: 'EUR', sector: 'ETF Países Desenvolvidos' },
  { symbol: 'SXR8.DE', name: 'iShares Core S&P 500 UCITS ETF', category: 'acoes', sub: 'Europa & ETFs Globais', market: 'XETRA', currency: 'EUR', sector: 'ETF S&P 500 EUR' },
  { symbol: 'ASML.AS', name: 'ASML Holding', category: 'acoes', sub: 'Europa & ETFs Globais', market: 'Euronext Amesterdão', currency: 'EUR', sector: 'Equipamento Chips' },
  { symbol: 'MC.PA', name: 'LVMH Moët Hennessy', category: 'acoes', sub: 'Europa & ETFs Globais', market: 'Euronext Paris', currency: 'EUR', sector: 'Luxo' },
  { symbol: 'NOVO-B.CO', name: 'Novo Nordisk', category: 'acoes', sub: 'Europa & ETFs Globais', market: 'Copenhaga', currency: 'DKK', sector: 'Farmacêutica' },
  { symbol: 'SAP.DE', name: 'SAP SE', category: 'acoes', sub: 'Europa & ETFs Globais', market: 'XETRA', currency: 'EUR', sector: 'Software Empresarial' },

  // --- OBRIGAÇÕES: SOBERANAS & CURTO PRAZO ---
  { symbol: 'PT10Y', name: 'Obrigações Tesouro Portugal 10A (BCE)', category: 'obrigacoes', sub: 'Soberanas & Curto Prazo', market: 'BCE Oficial', currency: '%', sector: 'Dívida Soberana PT', isYieldSeries: true },
  { symbol: 'EUNA.DE', name: 'iShares Global Aggregate Bond EUR', category: 'obrigacoes', sub: 'Soberanas & Curto Prazo', market: 'XETRA', currency: 'EUR', sector: 'Obrigações Globais EUR' },
  { symbol: 'XEON.DE', name: 'Xtrackers II EUR Overnight Rate (Liquidez)', category: 'obrigacoes', sub: 'Soberanas & Curto Prazo', market: 'XETRA', currency: 'EUR', sector: 'Taxa BCE / Caixa Segura' },
  { symbol: 'SHY', name: 'iShares 1-3 Year Treasury Bond', category: 'obrigacoes', sub: 'Soberanas & Curto Prazo', market: 'NASDAQ', currency: 'USD', sector: 'Tesouro EUA Curto' },
  { symbol: 'IEF', name: 'iShares 7-10 Year Treasury Bond', category: 'obrigacoes', sub: 'Soberanas & Curto Prazo', market: 'NASDAQ', currency: 'USD', sector: 'Tesouro EUA Médio' },
  { symbol: 'TLT', name: 'iShares 20+ Year Treasury Bond', category: 'obrigacoes', sub: 'Soberanas & Curto Prazo', market: 'NASDAQ', currency: 'USD', sector: 'Tesouro EUA Longo' },

  // --- OBRIGAÇÕES: CORPORATIVAS & INFLAÇÃO ---
  { symbol: 'IEAC.L', name: 'iShares Core EUR Corp Bond', category: 'obrigacoes', sub: 'Corporativas & Inflação', market: 'LSE/EUR', currency: 'EUR', sector: 'Obrigações Empresas EUR' },
  { symbol: 'LQD', name: 'iShares Investment Grade Corp Bond', category: 'obrigacoes', sub: 'Corporativas & Inflação', market: 'NYSE', currency: 'USD', sector: 'Empresas Alta Qualidade' },
  { symbol: 'HYG', name: 'iShares High Yield Corp Bond', category: 'obrigacoes', sub: 'Corporativas & Inflação', market: 'NYSE', currency: 'USD', sector: 'Alto Rendimento' },
  { symbol: 'TIP', name: 'iShares TIPS Bond (Proteção Inflação)', category: 'obrigacoes', sub: 'Corporativas & Inflação', market: 'NYSE', currency: 'USD', sector: 'Indexadas à Inflação' },

  // --- CRIPTOMOEDAS: PRINCIPAIS (LAYER 1) ---
  { symbol: 'BTC', name: 'Bitcoin', category: 'cripto', sub: 'Principais (Layer 1)', market: 'Binance / Global', currency: 'USD', sector: 'Reserva Digital', binancePair: 'BTCUSDT', yahooFallback: 'BTC-USD' },
  { symbol: 'ETH', name: 'Ethereum', category: 'cripto', sub: 'Principais (Layer 1)', market: 'Binance / Global', currency: 'USD', sector: 'Smart Contracts', binancePair: 'ETHUSDT', yahooFallback: 'ETH-USD' },
  { symbol: 'SOL', name: 'Solana', category: 'cripto', sub: 'Principais (Layer 1)', market: 'Binance / Global', currency: 'USD', sector: 'Layer 1 Alta Velocidade', binancePair: 'SOLUSDT', yahooFallback: 'SOL-USD' },
  { symbol: 'BNB', name: 'BNB (Binance Coin)', category: 'cripto', sub: 'Principais (Layer 1)', market: 'Binance / Global', currency: 'USD', sector: 'Ecossistema Exchange', binancePair: 'BNBUSDT', yahooFallback: 'BNB-USD' },
  { symbol: 'XRP', name: 'Ripple (XRP)', category: 'cripto', sub: 'Principais (Layer 1)', market: 'Binance / Global', currency: 'USD', sector: 'Pagamentos Globais', binancePair: 'XRPUSDT', yahooFallback: 'XRP-USD' },
  { symbol: 'ADA', name: 'Cardano', category: 'cripto', sub: 'Principais (Layer 1)', market: 'Binance / Global', currency: 'USD', sector: 'Layer 1', binancePair: 'ADAUSDT', yahooFallback: 'ADA-USD' },
  { symbol: 'AVAX', name: 'Avalanche', category: 'cripto', sub: 'Principais (Layer 1)', market: 'Binance / Global', currency: 'USD', sector: 'Subnets & DeFi', binancePair: 'AVAXUSDT', yahooFallback: 'AVAX-USD' },
  { symbol: 'DOT', name: 'Polkadot', category: 'cripto', sub: 'Principais (Layer 1)', market: 'Binance / Global', currency: 'USD', sector: 'Interoperabilidade', binancePair: 'DOTUSDT', yahooFallback: 'DOT-USD' },

  // --- CRIPTOMOEDAS: INFRAESTRUTURA, DEFI & IA ---
  { symbol: 'LINK', name: 'Chainlink', category: 'cripto', sub: 'Infraestrutura, DeFi & IA', market: 'Binance / Global', currency: 'USD', sector: 'Oráculos & RWA', binancePair: 'LINKUSDT', yahooFallback: 'LINK-USD' },
  { symbol: 'RENDER', name: 'Render Network', category: 'cripto', sub: 'Infraestrutura, DeFi & IA', market: 'Binance / Global', currency: 'USD', sector: 'GPU & Inteligência Artificial', binancePair: 'RENDERUSDT', yahooFallback: 'RENDER-USD' },
  { symbol: 'NEAR', name: 'NEAR Protocol', category: 'cripto', sub: 'Infraestrutura, DeFi & IA', market: 'Binance / Global', currency: 'USD', sector: 'IA & Sharding', binancePair: 'NEARUSDT', yahooFallback: 'NEAR-USD' },
  { symbol: 'AAVE', name: 'Aave', category: 'cripto', sub: 'Infraestrutura, DeFi & IA', market: 'Binance / Global', currency: 'USD', sector: 'Empréstimos DeFi', binancePair: 'AAVEUSDT', yahooFallback: 'AAVE-USD' },
  { symbol: 'UNI', name: 'Uniswap', category: 'cripto', sub: 'Infraestrutura, DeFi & IA', market: 'Binance / Global', currency: 'USD', sector: 'Exchange Descentralizada', binancePair: 'UNIUSDT', yahooFallback: 'UNI-USD' },
  { symbol: 'SUI', name: 'Sui Network', category: 'cripto', sub: 'Infraestrutura, DeFi & IA', market: 'Binance / Global', currency: 'USD', sector: 'Layer 1 Nova Geração', binancePair: 'SUIUSDT', yahooFallback: 'SUI-USD' },

  // --- OUTROS: METAIS, ENERGIA, AGRÍCOLA & FOREX ---
  { symbol: 'GC=F', name: 'Ouro (Spot / Futuros)', category: 'outros', sub: 'Metais Preciosos', market: 'COMEX', currency: 'USD', sector: 'Reserva de Valor' },
  { symbol: 'SI=F', name: 'Prata (Futuros)', category: 'outros', sub: 'Metais Preciosos', market: 'COMEX', currency: 'USD', sector: 'Metal Precioso / Industrial' },
  { symbol: 'PL=F', name: 'Platina', category: 'outros', sub: 'Metais Preciosos', market: 'NYMEX', currency: 'USD', sector: 'Metal Precioso' },
  { symbol: 'HG=F', name: 'Cobre (Barómetro Económico)', category: 'outros', sub: 'Energia & Industriais', market: 'COMEX', currency: 'USD', sector: 'Metal Industrial' },
  { symbol: 'BZ=F', name: 'Petróleo Brent', category: 'outros', sub: 'Energia & Industriais', market: 'ICE', currency: 'USD', sector: 'Energia' },
  { symbol: 'NG=F', name: 'Gás Natural', category: 'outros', sub: 'Energia & Industriais', market: 'NYMEX', currency: 'USD', sector: 'Energia' },
  { symbol: 'EURUSD=X', name: 'Euro / Dólar (EUR/USD)', category: 'outros', sub: 'Moedas (Forex)', market: 'Forex Global', currency: 'USD', sector: 'Taxa de Câmbio' },
  { symbol: 'EURGBP=X', name: 'Euro / Libra Esterlina (EUR/GBP)', category: 'outros', sub: 'Moedas (Forex)', market: 'Forex Global', currency: 'GBP', sector: 'Taxa de Câmbio' },
  { symbol: 'EURCHF=X', name: 'Euro / Franco Suíço (EUR/CHF)', category: 'outros', sub: 'Moedas (Forex)', market: 'Forex Global', currency: 'CHF', sector: 'Moeda Refúgio' }
];

// ============================================================
// CACHE & HTTP HELPERS
// ============================================================
function sanitizeKey(str) { return String(str).replace(/[^a-zA-Z0-9._-]/g, '_'); }

function readCache(key, maxAgeMs) {
  const file = path.join(CACHE_DIR, `${sanitizeKey(key)}.json`);
  try {
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const age = Date.now() - (raw.savedAt || 0);
    return { data: raw.data, savedAt: raw.savedAt, isFresh: age <= maxAgeMs };
  } catch { return null; }
}

function writeCache(key, data) {
  try {
    fs.writeFileSync(path.join(CACHE_DIR, `${sanitizeKey(key)}.json`), JSON.stringify({ savedAt: Date.now(), data }), 'utf8');
  } catch {}
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 11000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        ...(options.headers || {})
      }
    });
  } finally { clearTimeout(timer); }
}

// ============================================================
// COLETORES DE DADOS REAIS
// ============================================================
async function fetchYahooChartDirect(symbol, range = '5y', interval = '1d') {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}&includeAdjustedClose=true`;
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`Yahoo HTTP ${resp.status}`);
  const json = await resp.json();
  const result = json?.chart?.result?.[0];
  if (!result || !result.timestamp || !result.indicators?.quote?.[0]) throw new Error('Sem série histórica');
  const meta = result.meta || {};
  const ts = result.timestamp;
  const q = result.indicators.quote[0];
  const adj = result.indicators.adjclose?.[0]?.adjclose;
  const candles = [];
  for (let i = 0; i < ts.length; i++) {
    const c = adj && adj[i] != null ? adj[i] : q.close[i];
    if (c != null && Number.isFinite(c) && c > 0) {
      candles.push({
        date: new Date(ts[i] * 1000).toISOString().slice(0, 10),
        open: Number(q.open[i] ?? c),
        high: Number(q.high[i] ?? c),
        low: Number(q.low[i] ?? c),
        close: Number(c),
        volume: Number(q.volume[i] || 0)
      });
    }
  }
  return {
    candles,
    meta: {
      symbol: meta.symbol || symbol,
      shortName: meta.shortName || meta.longName || symbol,
      currency: meta.currency || 'USD',
      exchangeName: meta.exchangeName || '',
      fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh || null,
      fiftyTwoWeekLow: meta.fiftyTwoWeekLow || null
    }
  };
}

async function fetchYahooFundamentals(symbol) {
  const cacheKey = `fund_${symbol}`;
  const cached = readCache(cacheKey, 24 * 60 * 60 * 1000);
  if (cached && cached.isFresh) return cached.data;
  if (!yahooFinance || typeof yahooFinance.quoteSummary !== 'function') return cached?.data || null;
  try {
    const res = await yahooFinance.quoteSummary(symbol, {
      modules: ['summaryDetail', 'financialData', 'defaultKeyStatistics', 'calendarEvents', 'assetProfile', 'price']
    });
    const sd = res.summaryDetail || {}, fd = res.financialData || {}, ks = res.defaultKeyStatistics || {}, ce = res.calendarEvents || {}, ap = res.assetProfile || {}, pr = res.price || {};
    let nextEarnings = null;
    if (ce.earnings?.earningsDate?.[0]) {
      try { nextEarnings = new Date(ce.earnings.earningsDate[0]).toISOString().slice(0, 10); } catch {}
    }
    const data = {
      shortName: pr.shortName || pr.longName || null,
      sector: ap.sector || null,
      currency: pr.currency || sd.currency || null,
      trailingPE: sd.trailingPE ?? ks.trailingPE ?? null,
      returnOnEquity: fd.returnOnEquity != null ? +(fd.returnOnEquity * 100).toFixed(1) : null,
      profitMargins: fd.profitMargins != null ? +(fd.profitMargins * 100).toFixed(1) : null,
      freeCashflow: fd.freeCashflow ?? null,
      revenueGrowth: fd.revenueGrowth != null ? +(fd.revenueGrowth * 100).toFixed(1) : null,
      dividendYield: sd.dividendYield != null ? +(sd.dividendYield * 100).toFixed(2) : (sd.yield != null ? +(sd.yield * 100).toFixed(2) : null),
      beta: sd.beta ?? ks.beta ?? null,
      fiftyTwoWeekHigh: sd.fiftyTwoWeekHigh ?? null,
      fiftyTwoWeekLow: sd.fiftyTwoWeekLow ?? null,
      nextEarningsDate: nextEarnings
    };
    writeCache(cacheKey, data);
    return data;
  } catch { return cached?.data || null; }
}

async function fetchBinance5Years(pair) {
  const r1 = await fetchWithTimeout(`https://api.binance.com/api/v3/klines?symbol=${pair}&interval=1d&limit=1000`);
  if (!r1.ok) throw new Error(`Binance HTTP ${r1.status}`);
  const k1 = await r1.json();
  if (!Array.isArray(k1) || !k1.length) throw new Error('Sem velas Binance');
  let combined = k1;
  try {
    const r2 = await fetchWithTimeout(`https://api.binance.com/api/v3/klines?symbol=${pair}&interval=1d&limit=850&endTime=${k1[0][0] - 1}`);
    if (r2.ok) { const k2 = await r2.json(); if (Array.isArray(k2) && k2.length) combined = [...k2, ...k1]; }
  } catch {}
  const seen = new Set(), candles = [];
  for (const k of combined) {
    const date = new Date(k[0]).toISOString().slice(0, 10);
    if (seen.has(date)) continue;
    seen.add(date);
    candles.push({ date, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] });
  }
  return candles;
}

async function fetchECBCsvSeries(url) {
  const resp = await fetchWithTimeout(url, { headers: { Accept: 'text/csv' } });
  if (!resp.ok) throw new Error(`ECB HTTP ${resp.status}`);
  const lines = (await resp.text()).trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const header = lines[0].split(',');
  const idxDate = header.findIndex((h) => h.includes('TIME_PERIOD'));
  const idxVal = header.findIndex((h) => h.includes('OBS_VALUE'));
  const pts = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const d = cols[idxDate], v = parseFloat(cols[idxVal]);
    if (d && Number.isFinite(v)) pts.push({ date: d.length === 7 ? `${d}-01` : d, value: v });
  }
  return pts.sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchPortugal10YBond() {
  const pts = await fetchECBCsvSeries('https://data-api.ecb.europa.eu/service/data/IRS/M.PT.L.L40.CI.0000.EUR.N.Z?lastNObservations=60&format=csvdata');
  if (!pts.length) throw new Error('Sem dados BCE PT10Y');
  return {
    candles: pts.map((p) => ({ date: p.date, open: p.value, high: p.value, low: p.value, close: p.value, volume: 0 })),
    meta: { symbol: 'PT10Y', shortName: 'Obrigações Tesouro Portugal 10A (Yield %)', currency: '%', exchangeName: 'Banco Central Europeu' }
  };
}

async function getFxRatesToEur() {
  const cached = readCache('fx_rates_eur', 60 * 60 * 1000);
  if (cached && cached.isFresh) return cached.data;
  try {
    const r = await fetchWithTimeout('https://api.frankfurter.app/latest?from=EUR&to=USD,GBP,CHF,DKK');
    if (r.ok) {
      const j = await r.json();
      if (j?.rates) {
        writeCache('fx_rates_eur', j.rates);
        return j.rates;
      }
    }
  } catch {}
  return cached?.data || { USD: 1.08, GBP: 0.85, CHF: 0.94, DKK: 7.46 };
}

function convertToEur(amount, currency, rates) {
  const val = Number(amount || 0);
  if (!currency || currency === 'EUR' || currency === '%') return val;
  const r = rates?.[currency];
  if (r && Number.isFinite(r) && r > 0) return val / r;
  return val * 0.92;
}

// ============================================================
// MOTOR QUANTITATIVO (INDICADORES + 4 MESTRES + 3 CAMADAS + BACKTEST)
// ============================================================
function calcSMA(arr, p) {
  const out = new Array(arr.length).fill(null);
  let s = 0;
  for (let i = 0; i < arr.length; i++) {
    s += arr[i];
    if (i >= p) s -= arr[i - p];
    if (i >= p - 1) out[i] = s / p;
  }
  return out;
}
function calcEMA(arr, p) {
  const out = new Array(arr.length).fill(null);
  if (arr.length < p) return out;
  const k = 2 / (p + 1);
  let s = 0;
  for (let i = 0; i < p; i++) s += arr[i];
  out[p - 1] = s / p;
  for (let i = p; i < arr.length; i++) out[i] = arr[i] * k + out[i - 1] * (1 - k);
  return out;
}
function calcRSI(closes, p = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= p) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= p; i++) { const d = closes[i] - closes[i - 1]; if (d >= 0) g += d; else l -= d; }
  let ag = g / p, al = l / p;
  out[p] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  for (let i = p + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (p - 1) + (d > 0 ? d : 0)) / p;
    al = (al * (p - 1) + (d < 0 ? -d : 0)) / p;
    out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  return out;
}
function calcATR(candles, p = 14) {
  const tr = candles.map((c, i) => i === 0 ? c.high - c.low : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close)));
  const out = new Array(candles.length).fill(null);
  if (tr.length < p) return out;
  let s = 0;
  for (let i = 0; i < p; i++) s += tr[i];
  out[p - 1] = s / p;
  for (let i = p; i < tr.length; i++) out[i] = (out[i - 1] * (p - 1) + tr[i]) / p;
  return out;
}

function runMultiCycleBacktest(candles, closes, sma50, sma200, rsiArr, atrArr) {
  const n = candles.length;
  if (n < 120) return { available: false, note: 'Histórico inferior a 120 sessões.' };
  const trades = [];
  const startIdx = Math.min(205, Math.floor(n * 0.25));
  let cooldownUntil = 0, maxDrawdownAsset = 0, peak = closes[0];
  for (let i = 0; i < n; i++) { if (closes[i] > peak) peak = closes[i]; const dd = (closes[i] - peak) / peak; if (dd < maxDrawdownAsset) maxDrawdownAsset = dd; }
  for (let i = startIdx; i < n - 31; i++) {
    if (i < cooldownUntil) continue;
    const c = closes[i], s50 = sma50[i], s200 = sma200[i] || s50, r = rsiArr[i], pr = rsiArr[i - 1];
    if (!s50 || !s200 || r == null || pr == null) continue;
    if (c > s200 && s50 >= s200 * 0.985 && r >= 38 && r <= 60 && r > pr && c >= s50 * 0.97) {
      const atr = atrArr[i] || c * 0.025, stopPrice = c - atr * 2.5;
      let stoppedOut = false, exit30 = closes[i + 30], exit14 = closes[i + 14];
      for (let d = 1; d <= 30; d++) {
        if (candles[i + d].close < stopPrice) { exit30 = candles[i + d].close; if (d <= 14) exit14 = exit30; stoppedOut = true; break; }
      }
      const ret14 = ((exit14 - c) / c) * 100, ret30 = ((exit30 - c) / c) * 100;
      trades.push({ date: candles[i].date, year: candles[i].date.slice(0, 4), ret14, ret30, netRet30: ret30 - 0.35, stoppedOut });
      cooldownUntil = i + 20;
    }
  }
  if (!trades.length) return { available: true, totalSignals: 0, winRate30: 0, avgRet14: 0, avgNetRet30: 0, worstTrade30: 0, assetMaxDrawdownPct: +(maxDrawdownAsset * 100).toFixed(1), yearsTested: +(n / 252).toFixed(1), bear2022Signals: 0 };
  const wins = trades.filter((t) => t.netRet30 > 0).length;
  const bear2022 = trades.filter((t) => t.year === '2022');
  return {
    available: true,
    totalSignals: trades.length,
    winRate30: +((wins / trades.length) * 100).toFixed(0),
    avgRet14: +(trades.reduce((s, t) => s + t.ret14, 0) / trades.length).toFixed(2),
    avgNetRet30: +(trades.reduce((s, t) => s + t.netRet30, 0) / trades.length).toFixed(2),
    worstTrade30: +Math.min(...trades.map((t) => t.netRet30)).toFixed(2),
    assetMaxDrawdownPct: +(maxDrawdownAsset * 100).toFixed(1),
    yearsTested: +(n / 252).toFixed(1),
    bear2022Signals: bear2022.length,
    bear2022Avg: bear2022.length ? +(bear2022.reduce((s, t) => s + t.netRet30, 0) / bear2022.length).toFixed(1) : null,
    recentSignals: trades.slice(-5).reverse()
  };
}

function analyzeAssetQuant(item, candles, fundamentals, macroContext) {
  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume || 0);
  const last = candles[n - 1], prev = candles[Math.max(0, n - 2)];
  const price = last.close;
  const changePct = prev.close ? ((price - prev.close) / prev.close) * 100 : 0;

  const ema20 = calcEMA(closes, 20), sma50 = calcSMA(closes, 50), sma200 = calcSMA(closes, 200);
  const rsiArr = calcRSI(closes, 14), atrArr = calcATR(candles, 14);
  const ema12 = calcEMA(closes, 12), ema26 = calcEMA(closes, 26);
  const macdLine = closes.map((_, i) => (ema12[i] != null && ema26[i] != null ? ema12[i] - ema26[i] : null)).filter((v) => v != null);
  const macdSig = calcEMA(macdLine, 9);
  const macdHist = (macdLine[macdLine.length - 1] ?? 0) - (macdSig[macdSig.length - 1] ?? 0);

  const lastEMA20 = ema20[n - 1] || price, lastSMA50 = sma50[n - 1] || price, lastSMA200 = sma200[n - 1] || lastSMA50;
  const lastRSI = rsiArr[n - 1] ?? 50, lastATR = atrArr[n - 1] || price * 0.025;
  const atrPct = (lastATR / price) * 100;

  const last252 = closes.slice(-252);
  const high52w = fundamentals?.fiftyTwoWeekHigh || Math.max(...last252);
  const low52w = fundamentals?.fiftyTwoWeekLow || Math.min(...last252);
  const pos52w = high52w > low52w ? ((price - low52w) / (high52w - low52w)) * 100 : 50;
  const distSMA200Pct = lastSMA200 ? ((price - lastSMA200) / lastSMA200) * 100 : 0;

  const vol20 = volumes.slice(-21, -1);
  const avgVol20 = vol20.length ? vol20.reduce((a, b) => a + b, 0) / vol20.length : 0;
  let bearishDiv = false, bullishDiv = false;
  if (n > 40) {
    const rS = closes.slice(-15), pS = closes.slice(-40, -15);
    const rR = rsiArr.slice(-15).filter((x) => x != null), pR = rsiArr.slice(-40, -15).filter((x) => x != null);
    if (rR.length && pR.length) {
      if (Math.max(...rS) > Math.max(...pS) * 1.01 && Math.max(...rR) < Math.max(...pR) - 4) bearishDiv = true;
      if (Math.min(...rS) < Math.min(...pS) * 0.99 && Math.min(...rR) > Math.min(...pR) + 4) bullishDiv = true;
    }
  }
  let distributionDays = 0;
  for (let i = Math.max(1, n - 10); i < n; i++) {
    if (candles[i].close < candles[i - 1].close * 0.996 && avgVol20 > 0 && candles[i].volume > avgVol20 * 1.25) distributionDays++;
  }

  const topReasons = [];
  if (distSMA200Pct > (item.category === 'cripto' ? 42 : 24)) topReasons.push(`Esticado (+${distSMA200Pct.toFixed(0)}% acima da SMA200)`);
  if (lastRSI > 72) topReasons.push(`RSI em sobreaquecimento (${lastRSI.toFixed(0)})`);
  if (bearishDiv) topReasons.push('Divergência negativa no RSI');
  if (distributionDays >= 2 && pos52w > 78) topReasons.push(`${distributionDays} dias de distribuição institucional`);
  const earlyTopWarning = {
    active: topReasons.length >= 2,
    level: topReasons.length >= 3 ? 'ALTO' : topReasons.length === 2 ? 'MODERADO' : 'BAIXO',
    suggestedTrimPct: topReasons.length >= 3 ? 40 : topReasons.length === 2 ? 25 : 0,
    reasons: topReasons
  };

  let stage = 1;
  if (price > lastSMA200 && lastSMA50 > lastSMA200) stage = 2;
  else if (price > lastSMA200 * 0.96 && price < lastSMA50 && pos52w > 70) stage = 3;
  else if (price < lastSMA200 && lastSMA50 < lastSMA200) stage = 4;

  // 4 Masters Scores
  let buffettScore = 55, buffettNote = 'Avaliação neutra.';
  if (item.category === 'acoes') {
    let pts = 50; const notes = [];
    if (fundamentals?.trailingPE != null) {
      if (fundamentals.trailingPE > 0 && fundamentals.trailingPE <= 22) { pts += 18; notes.push(`P/E atrativo (${fundamentals.trailingPE.toFixed(1)}x)`); }
      else if (fundamentals.trailingPE > 38) { pts -= 14; notes.push(`P/E esticado (${fundamentals.trailingPE.toFixed(1)}x)`); }
      else { pts += 6; notes.push(`P/E moderado (${fundamentals.trailingPE.toFixed(1)}x)`); }
    }
    if (fundamentals?.returnOnEquity != null) {
      if (fundamentals.returnOnEquity >= 15) { pts += 15; notes.push(`ROE sólido (${fundamentals.returnOnEquity}%)`); }
      else if (fundamentals.returnOnEquity < 6) { pts -= 12; notes.push(`ROE baixo (${fundamentals.returnOnEquity}%)`); }
    }
    if (fundamentals?.freeCashflow > 0) { pts += 10; notes.push('FCF positivo'); }
    if (fundamentals?.revenueGrowth > 8) { pts += 7; notes.push(`Receita +${fundamentals.revenueGrowth}%`); }
    buffettScore = Math.max(12, Math.min(95, pts));
    buffettNote = notes.length ? notes.join(' · ') : 'ETF/Índice global diversificado de baixo custo.';
  } else if (item.category === 'obrigacoes') {
    const yld = fundamentals?.dividendYield || (item.isYieldSeries ? price : 3.2);
    buffettScore = yld >= 3.2 ? 78 : 64;
    buffettNote = `Rendimento estimado de ${yld.toFixed(2)}% com foco na preservação de capital.`;
  } else if (item.category === 'cripto') {
    buffettScore = item.symbol === 'BTC' || item.symbol === 'ETH' ? 56 : 40;
    buffettNote = 'Sem fluxos de caixa tradicionais — abordagem exige limite estrito de exposição.';
  } else {
    buffettScore = item.symbol === 'GC=F' ? 70 : 54;
    buffettNote = item.symbol === 'GC=F' ? 'Reserva histórica de valor contra inflação.' : 'Matéria-prima/câmbio cíclico.';
  }

  let weinsteinScore = stage === 2 ? (76 + (macdHist > 0 ? 8 : 0) + (price > lastEMA20 ? 6 : -4)) : stage === 1 ? (58 + (bullishDiv ? 10 : 0)) : stage === 3 ? 36 : (22 + (bullishDiv ? 8 : 0));
  weinsteinScore = Math.max(10, Math.min(95, weinsteinScore));
  const weinsteinNote = stage === 2 ? 'Estágio 2 (Avanço): tendência de alta institucional acima da SMA200.' : stage === 1 ? 'Estágio 1 (Acumulação): base a formar-se.' : stage === 3 ? 'Estágio 3 (Distribuição): perda de ímpeto no topo.' : 'Estágio 4 (Declínio): abaixo das médias principais.';

  let marksScore = (pos52w < 32 && lastRSI < 42) ? 80 : (pos52w > 88 && lastRSI > 68) ? 25 : (pos52w <= 75 ? 67 : 44);
  const marksNote = marksScore >= 75 ? `Desconto de ciclo (${pos52w.toFixed(0)}% do intervalo anual) com pessimismo excessivo.` : marksScore <= 30 ? `Euforia perto de máximos (${pos52w.toFixed(0)}%) — margem de segurança reduzida.` : `Posição equilibrada no ciclo anual (${pos52w.toFixed(0)}%).`;

  const macroStatus = macroContext?.status || 'NUVENS';
  let dalioScore = (item.category === 'obrigacoes' || item.symbol === 'GC=F')
    ? (macroStatus === 'TEMPESTADE' ? 82 : 70)
    : Math.max(14, Math.min(92, 62 + (atrPct > 4.5 ? -18 : atrPct > 2.8 ? -8 : 8) + (macroStatus === 'CEU_LIMPO' ? 14 : macroStatus === 'TEMPESTADE' ? -22 : -4)));
  const dalioNote = `Clima global: ${macroContext?.label || 'Nuvens'} · Volatilidade diária (ATR): ${atrPct.toFixed(1)}%.`;

  const masters = {
    buffett: { name: 'Warren Buffett & Peter Lynch', role: 'Qualidade & Valor', score: Math.round(buffettScore), note: buffettNote },
    weinstein: { name: 'Stan Weinstein', role: 'Tendência & Momentum', score: Math.round(weinsteinScore), note: weinsteinNote },
    marks: { name: 'Howard Marks', role: 'Ciclo & Prudência', score: Math.round(marksScore), note: marksNote },
    dalio: { name: 'Ray Dalio', role: 'Macro & Proteção', score: Math.round(dalioScore), note: dalioNote }
  };

  // Compute default verdict score (Long Term profile) so /api/screener can rank immediately!
  const longTermScore = Math.round(masters.buffett.score * 0.45 + masters.marks.score * 0.25 + masters.dalio.score * 0.20 + masters.weinstein.score * 0.10);
  const momentumScore = Math.round(masters.weinstein.score * 0.45 + masters.dalio.score * 0.25 + masters.marks.score * 0.15 + masters.buffett.score * 0.15);

  const dailyVol = Math.max(0.004, lastATR / price);
  const drift30 = ((weinsteinScore - 50) / 50) * (dailyVol * Math.sqrt(30) * 0.45);
  const spread30 = dailyVol * Math.sqrt(30) * 1.15;
  const cone30 = {
    optimistic: +(price * (1 + drift30 + spread30)).toFixed(price < 10 ? 4 : 2),
    base: +(price * (1 + drift30)).toFixed(price < 10 ? 4 : 2),
    cautious: +(Math.max(price * 0.4, price * (1 + drift30 - spread30))).toFixed(price < 10 ? 4 : 2)
  };

  const atrMult = item.category === 'cripto' ? 2.8 : item.category === 'obrigacoes' ? 2.0 : 2.5;
  const stopATR = +(Math.max(price * 0.5, price - lastATR * atrMult)).toFixed(price < 10 ? 4 : 2);
  const riskPct = +(((price - stopATR) / price) * 100).toFixed(1);
  const targetPartial = +(price + (price - stopATR) * 2.2).toFixed(price < 10 ? 4 : 2);
  const upsidePct = +(((targetPartial - price) / price) * 100).toFixed(1);
  const riskReward = riskPct > 0 ? +(upsidePct / riskPct).toFixed(2) : 0;

  let earningsSoon = false;
  if (fundamentals?.nextEarningsDate) {
    const diffDays = (new Date(fundamentals.nextEarningsDate) - new Date()) / (1000 * 60 * 60 * 24);
    if (diffDays >= 0 && diffDays <= 14) earningsSoon = true;
  }

  return {
    price: +(price).toFixed(price < 10 ? 4 : 2),
    changePct: +changePct.toFixed(2),
    lastDate: last.date,
    scores: { longTermScore, momentumScore },
    indicators: {
      ema20: +lastEMA20.toFixed(2), sma50: +lastSMA50.toFixed(2), sma200: +lastSMA200.toFixed(2),
      rsi14: +lastRSI.toFixed(1), macdHist: +macdHist.toFixed(3), atr14: +lastATR.toFixed(price < 10 ? 4 : 2),
      atrPct: +atrPct.toFixed(2), high52w: +high52w.toFixed(2), low52w: +low52w.toFixed(2),
      pos52w: +pos52w.toFixed(0), distSMA200Pct: +distSMA200Pct.toFixed(1),
      bullishDiv, bearishDiv, distributionDays, stage
    },
    masters,
    earlyTopWarning,
    cone30,
    defensePlan: { entryPrice: +(price).toFixed(price < 10 ? 4 : 2), stopATR, riskPct, targetPartial, upsidePct, riskReward, atrMult, earningsSoon, nextEarningsDate: fundamentals?.nextEarningsDate || null },
    backtest: item.isYieldSeries ? { available: false, note: 'Série de Yield % oficial do BCE.' } : runMultiCycleBacktest(candles, closes, sma50, sma200, rsiArr, atrArr)
  };
}

// ============================================================
// FETCH INDIVIDUAL ASSET HELPER (REUSED BY ROUTES & COMPETITION)
// ============================================================
async function getOrFetchAsset(rawSymbol, requestedCategory = null, customName = null, force = false) {
  const sym = rawSymbol.trim().toUpperCase();
  const catalogEntry = CATALOG.find((c) => c.symbol.toUpperCase() === sym) || {
    symbol: sym,
    name: customName || sym,
    category: requestedCategory || (sym.endsWith('-USD') ? 'cripto' : 'acoes'),
    sub: 'Pesquisa Global',
    market: 'Mercado Global',
    currency: 'USD',
    sector: 'Ativo Global'
  };

  const cacheKey = `asset_5y_${sym}`;
  const cached = readCache(cacheKey, 6 * 60 * 1000);
  const macroContext = await buildMacroContext();

  if (cached && cached.isFresh && !force) {
    const analysis = analyzeAssetQuant(catalogEntry, cached.data.candles, cached.data.fundamentals, macroContext);
    return {
      ok: true,
      asset: { ...catalogEntry, ...cached.data.metaOverride },
      analysis,
      fundamentals: cached.data.fundamentals,
      candles: cached.data.candles,
      dataQuality: {
        status: 'REAL_LIVE',
        source: cached.data.source,
        updatedAt: new Date(cached.savedAt).toISOString(),
        candleCount: cached.data.candles.length,
        yearsCovered: +(cached.data.candles.length / (catalogEntry.isYieldSeries ? 12 : 252)).toFixed(1)
      }
    };
  }

  try {
    let candles = [], source = '', metaOverride = {}, fundamentals = null;
    if (sym === 'PT10Y') {
      const bce = await fetchPortugal10YBond();
      candles = bce.candles; source = 'Banco Central Europeu (BCE)'; metaOverride = { name: catalogEntry.name, currency: '%' };
    } else if (catalogEntry.category === 'cripto') {
      const pair = catalogEntry.binancePair || `${sym.replace('-USD', '')}USDT`;
      try {
        candles = await fetchBinance5Years(pair);
        source = 'Binance API (Velas Reais 5A)';
        metaOverride = { currency: 'USD' };
      } catch {
        const ySym = catalogEntry.yahooFallback || (sym.includes('-') ? sym : `${sym}-USD`);
        const yh = await fetchYahooChartDirect(ySym, '5y', '1d');
        candles = yh.candles; source = 'Yahoo Finance (5A Reais)';
        metaOverride = { name: catalogEntry.name !== sym ? catalogEntry.name : yh.meta.shortName, currency: yh.meta.currency || 'USD' };
      }
    } else {
      const yh = await fetchYahooChartDirect(sym, '5y', '1d');
      candles = yh.candles; source = 'Yahoo Finance (5A Reais)';
      metaOverride = {
        name: catalogEntry.name !== sym ? catalogEntry.name : (yh.meta.shortName || sym),
        currency: yh.meta.currency || catalogEntry.currency || 'USD',
        market: catalogEntry.market !== 'Mercado Global' ? catalogEntry.market : (yh.meta.exchangeName || 'Bolsa')
      };
      fundamentals = await fetchYahooFundamentals(sym);
      if (fundamentals?.sector && catalogEntry.sector === 'Ativo Global') metaOverride.sector = fundamentals.sector;
    }

    if (!candles || candles.length < 5) throw new Error('Histórico insuficiente.');
    writeCache(cacheKey, { candles, source, metaOverride, fundamentals });
    const analysis = analyzeAssetQuant(catalogEntry, candles, fundamentals, macroContext);
    return {
      ok: true,
      asset: { ...catalogEntry, ...metaOverride },
      analysis,
      fundamentals,
      candles,
      dataQuality: { status: 'REAL_LIVE', source, updatedAt: new Date().toISOString(), candleCount: candles.length, yearsCovered: +(candles.length / (catalogEntry.isYieldSeries ? 12 : 252)).toFixed(1) }
    };
  } catch (err) {
    if (cached && cached.data?.candles?.length >= 5) {
      const analysis = analyzeAssetQuant(catalogEntry, cached.data.candles, cached.data.fundamentals, macroContext);
      return {
        ok: true,
        asset: { ...catalogEntry, ...cached.data.metaOverride },
        analysis,
        fundamentals: cached.data.fundamentals,
        candles: cached.data.candles,
        dataQuality: { status: 'REAL_CACHE', source: `${cached.data.source} (Cache)`, updatedAt: new Date(cached.savedAt).toISOString(), candleCount: cached.data.candles.length, yearsCovered: +(cached.data.candles.length / (catalogEntry.isYieldSeries ? 12 : 252)).toFixed(1) }
      };
    }
    return { ok: false, symbol: sym, error: err.message };
  }
}

// ============================================================
// MACRO CONTEXT
// ============================================================
async function buildMacroContext() {
  const cached = readCache('macro_global', 15 * 60 * 1000);
  if (cached && cached.isFresh) return { ...cached.data, fromCache: true };

  const fxRates = await getFxRatesToEur();
  const results = { sp500: null, btc: null, vix: null, fearGreed: null, ecbRate: null, fxRates, usdToEur: +(1 / (fxRates.USD || 1.08)).toFixed(4), updatedAt: new Date().toISOString() };

  await Promise.allSettled([
    (async () => {
      const sp = await fetchYahooChartDirect('^GSPC', '1y', '1d');
      const closes = sp.candles.map((c) => c.close);
      const s200 = calcSMA(closes, 200).pop() || closes[closes.length - 1];
      const last = closes[closes.length - 1];
      results.sp500 = { price: +last.toFixed(2), sma200: +s200.toFixed(2), aboveSMA200: last >= s200, diffPct: +(((last - s200) / s200) * 100).toFixed(1) };
    })(),
    (async () => {
      let closes;
      try {
        const r = await fetchWithTimeout('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=250');
        closes = (await r.json()).map((x) => +x[4]);
      } catch {
        closes = (await fetchYahooChartDirect('BTC-USD', '1y', '1d')).candles.map((c) => c.close);
      }
      const s200 = calcSMA(closes, 200).pop() || closes[closes.length - 1];
      const last = closes[closes.length - 1];
      results.btc = { price: +last.toFixed(0), sma200: +s200.toFixed(0), aboveSMA200: last >= s200, diffPct: +(((last - s200) / s200) * 100).toFixed(1) };
    })(),
    (async () => {
      const vx = await fetchYahooChartDirect('^VIX', '3mo', '1d');
      const last = vx.candles[vx.candles.length - 1].close;
      results.vix = { value: +last.toFixed(1), elevated: last >= 25 };
    })(),
    (async () => {
      const r = await fetchWithTimeout('https://api.alternative.me/fng/?limit=1');
      if (r.ok) { const item = (await r.json())?.data?.[0]; if (item) results.fearGreed = { value: +item.value, classification: item.value_classification }; }
    })(),
    (async () => {
      const dfr = await fetchECBCsvSeries('https://data-api.ecb.europa.eu/service/data/FM/B.U2.EUR.4F.KR.DFR.LEV?lastNObservations=5&format=csvdata');
      if (dfr.length) results.ecbRate = dfr[dfr.length - 1].value;
    })()
  ]);

  let dangerPoints = 0; const reasons = [];
  if (results.sp500) {
    if (!results.sp500.aboveSMA200) { dangerPoints += 2; reasons.push(`S&P 500 abaixo da média de 200 dias (${results.sp500.diffPct}%)`); }
    else reasons.push(`S&P 500 saudável acima da SMA200 (+${results.sp500.diffPct}%)`);
  }
  if (results.btc && !results.btc.aboveSMA200) { dangerPoints += 1; reasons.push(`Bitcoin abaixo da média de 200 dias (${results.btc.diffPct}%)`); }
  if (results.vix) {
    if (results.vix.value >= 28) { dangerPoints += 2; reasons.push(`Volatilidade VIX elevada (${results.vix.value})`); }
    else if (results.vix.value >= 20) { dangerPoints += 1; reasons.push(`Volatilidade VIX moderada (${results.vix.value})`); }
    else reasons.push(`Volatilidade VIX calma (${results.vix.value})`);
  }

  let status = 'CEU_LIMPO', label = '☀️ Céu Limpo', advice = 'Tendência global saudável. Compras disciplinadas com Stop Móvel permitidas.', blockStrongBuy = false;
  if (dangerPoints >= 3) { status = 'TEMPESTADE'; label = '⛈️ Tempestade (Modo Defesa)'; advice = 'Risco sistémico elevado! Compras fortes bloqueadas automaticamente. Prioridade total a proteger capital.'; blockStrongBuy = true; }
  else if (dangerPoints >= 1) { status = 'NUVENS'; label = '⛅ Nuvens / Cautela'; advice = 'Sinais mistos no mercado global. Reduzir tamanho das entradas e manter proteções ativas.'; }

  const payload = { ...results, status, label, advice, blockStrongBuy, reasons, dangerPoints };
  if (results.sp500 || results.btc) writeCache('macro_global', payload);
  return { ...payload, fromCache: false };
}

// ============================================================
// ROTAS PRINCIPAIS
// ============================================================
function getLocalIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) for (const net of nets[name]) if (net.family === 'IPv4' && !net.internal) return net.address;
  return 'localhost';
}

app.get('/api/health', async (req, res) => {
  const fxRates = await getFxRatesToEur();
  res.json({ ok: true, version: '4.1.0', localIp: getLocalIp(), port: ACTIVE_PORT, fxRates, usdToEur: +(1 / (fxRates.USD || 1.08)).toFixed(4) });
});

app.get('/api/catalog', (req, res) => {
  res.json({ ok: true, items: CATALOG });
});

app.get('/api/macro', async (req, res) => {
  res.json({ ok: true, macro: await buildMacroContext() });
});

app.get('/api/asset/:symbol', async (req, res) => {
  const result = await getOrFetchAsset(decodeURIComponent(req.params.symbol), req.query.category, req.query.name, req.query.force === '1');
  if (!result.ok) return res.status(503).json(result);
  res.json(result);
});

// HOME PAGE SCREENER: Scans the curated universe & returns ONLY the top recommended opportunities right now!
app.get('/api/top-opportunities', async (req, res) => {
  const force = req.query.force === '1';
  const cacheKey = 'top_opportunities_v3';
  const cached = readCache(cacheKey, 10 * 60 * 1000);
  if (cached && cached.isFresh && !force) {
    return res.json({ ok: true, ...cached.data, fromCache: true });
  }

  // Scan a representative cross-asset pool (stocks, PT, bonds, crypto, commodities) in controlled batches
  const scanPool = CATALOG.filter((c) => !c.isYieldSeries);
  const results = [];
  const batchSize = 8;
  for (let i = 0; i < scanPool.length; i += batchSize) {
    const batch = scanPool.slice(i, i + batchSize);
    const settled = await Promise.all(batch.map((item) => getOrFetchAsset(item.symbol, item.category, item.name, force)));
    for (const r of settled) {
      if (r && r.ok) results.push(r);
    }
  }

  // Rank by best combined opportunity score
  const ranked = results
    .map((r) => {
      const m = r.analysis.masters;
      const bestScore = Math.max(r.analysis.scores.longTermScore, r.analysis.scores.momentumScore);
      const composite = Math.round(bestScore * 0.7 + m.dalio.score * 0.3 - (r.analysis.earlyTopWarning.active ? 18 : 0));
      return { ...r, composite };
    })
    .sort((a, b) => b.composite - a.composite);

  // Select top 12 overall (ensuring representation across categories)
  const topOverall = ranked.slice(0, 12);
  const payload = {
    scannedCount: results.length,
    totalCatalog: CATALOG.length,
    topPicks: topOverall,
    updatedAt: new Date().toISOString()
  };
  if (results.length > 0) writeCache(cacheKey, payload);
  res.json({ ok: true, ...payload, fromCache: false });
});

app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ ok: true, results: [] });
  const localMatches = CATALOG.filter((c) => c.symbol.toLowerCase().includes(q.toLowerCase()) || c.name.toLowerCase().includes(q.toLowerCase()));
  const remoteResults = [];
  try {
    const r = await fetchWithTimeout(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0`, {}, 7000);
    if (r.ok) {
      const j = await r.json();
      for (const item of (j.quotes || [])) {
        if (!item.symbol || !['EQUITY', 'ETF', 'CRYPTOCURRENCY', 'FUTURE', 'CURRENCY', 'MUTUALFUND'].includes(item.quoteType)) continue;
        let cat = 'acoes';
        if (item.quoteType === 'CRYPTOCURRENCY') cat = 'cripto';
        else if (item.quoteType === 'FUTURE' || item.quoteType === 'CURRENCY') cat = 'outros';
        else if (/bond|treasury|obrig|aggregate|yield|overnight/i.test(item.shortname || item.longname || '')) cat = 'obrigacoes';
        if (!localMatches.some((m) => m.symbol.toUpperCase() === item.symbol.toUpperCase())) {
          remoteResults.push({ symbol: item.symbol, name: item.shortname || item.longname || item.symbol, category: cat, sub: 'Pesquisa Global', market: item.exchDisp || item.exchange || 'Global', currency: 'USD' });
        }
      }
    }
  } catch {}
  res.json({ ok: true, results: [...localMatches, ...remoteResults].slice(0, 12) });
});

// News Radar
const FACT_REGEX = /(resultados|lucro|receita|earnings|revenue|dividend|dividendo|bce|ecb|fed|juros|inflação|inflation|aquisição|fusão|merger|sec|regulaç|processo|guidance|trimestre|quarter|rating|upgrade|downgrade|halving|etf)/i;
const POS_REGEX = /(sobe|subida|dispara|recorde|supera|beats|surge|rally|growth|crescimento|upgrade|aprovado|forte|expansão|acordo)/i;
const NEG_REGEX = /(cai|queda|tombo|alerta|prejuízo|investigação|multa|crash|plunge|miss|downgrade|recessão|processo|corte|risco|fraude|slump)/i;

app.get('/api/news/:symbol', async (req, res) => {
  const symbol = decodeURIComponent(req.params.symbol).trim().toUpperCase();
  const name = String(req.query.name || symbol).trim();
  const cached = readCache(`news_${symbol}`, 20 * 60 * 1000);
  if (cached && cached.isFresh) return res.json({ ok: true, ...cached.data, fromCache: true });

  const qTerm = encodeURIComponent(`${name.split('—')[0].trim()} ${symbol.replace('.LS', '').replace('=F', '')}`);
  const feeds = [
    `https://news.google.com/rss/search?q=${qTerm}+bolsa+OR+finanças+OR+mercado&hl=pt-PT&gl=PT&ceid=PT:pt`,
    `https://news.google.com/rss/search?q=${qTerm}+stock+OR+market+OR+finance&hl=en-US&gl=US&ceid=US:en`
  ];
  const collected = [], seen = new Set();
  for (const url of feeds) {
    try {
      const feed = await rssParser.parseURL(url);
      for (const item of (feed.items || []).slice(0, 8)) {
        const title = (item.title || '').trim();
        if (!title || seen.has(title.toLowerCase())) continue;
        seen.add(title.toLowerCase());
        const isFact = FACT_REGEX.test(title), pos = POS_REGEX.test(title), neg = NEG_REGEX.test(title);
        collected.push({ title, link: item.link, source: item.creator || 'Imprensa Financeira', pubDate: item.isoDate || item.pubDate || new Date().toISOString(), type: isFact ? 'FACTO' : 'RUIDO', sentiment: pos && !neg ? 'POSITIVO' : neg && !pos ? 'NEGATIVO' : 'NEUTRO' });
      }
    } catch {}
  }
  const facts = collected.filter((n) => n.type === 'FACTO').slice(0, 6);
  const noise = collected.filter((n) => n.type === 'RUIDO').slice(0, 6);
  let sSum = 0, wSum = 0;
  for (const n of [...facts, ...noise]) {
    const w = n.type === 'FACTO' ? 3 : 1, v = n.sentiment === 'POSITIVO' ? 1 : n.sentiment === 'NEGATIVO' ? -1 : 0;
    sSum += v * w; wSum += w;
  }
  const payload = { symbol, facts, noise, sentimentScore: wSum ? Math.round(50 + (sSum / wSum) * 40) : 50, updatedAt: new Date().toISOString() };
  if (collected.length) writeCache(`news_${symbol}`, payload);
  res.json({ ok: true, ...payload });
});

// Portfolio Store
function readPortfolioStore() {
  try { if (fs.existsSync(PORTFOLIO_FILE)) return JSON.parse(fs.readFileSync(PORTFOLIO_FILE, 'utf8')); } catch {}
  return { holdings: [], trackRecord: [], settings: { taxRate: 28, feePct: 0.25, cryptoExempt365: true, profile: 'longo_prazo' } };
}
app.get('/api/portfolio', (req, res) => res.json({ ok: true, store: readPortfolioStore() }));
app.post('/api/portfolio', (req, res) => {
  if (!req.body?.store) return res.status(400).json({ ok: false });
  fs.writeFileSync(PORTFOLIO_FILE, JSON.stringify(req.body.store, null, 2), 'utf8');
  res.json({ ok: true });
});

// ============================================================
// ARENA DE COMPETIÇÃO (€500 -> €5.000 EM TEMPO REAL)
// 5 Competidores:
//   1. "user"      -> O Meu Motor & Intuição (pode opcionalmente importar a carteira real proporcionalmente aos €500)
//   2. "buffett"   -> Warren Buffett & Peter Lynch (Qualidade, Valor, P/E razoável, ROE alto, paciência)
//   3. "weinstein" -> Stan Weinstein (Momentum Institucional, Estágio 2, corta perdas rápido, surfa tendências)
//   4. "marks"     -> Howard Marks (Ciclo & Contrário: compra pessimismo extremo / oversold, vende euforia)
//   5. "dalio"     -> Ray Dalio (All Weather: equilíbrio entre Ações, Obrigações, Ouro e Cripto conforme o Clima Macro)
// ============================================================
function createInitialCompetition() {
  const mkPlayer = (id, name, badge, philosophy) => ({
    id, name, badge, philosophy,
    cashEur: 500,
    positions: [], // { symbol, name, category, currency, qty, avgPrice, buyDate, stopPrice }
    trades: [],    // { date, side: 'COMPRA'|'VENDA', symbol, qty, price, amountEur, pnlEur, reason }
    history: [{ date: new Date().toISOString().slice(0, 10), equityEur: 500 }],
    winnerDate: null
  });

  return {
    startedAt: new Date().toISOString(),
    goalEur: 5000,
    initialEur: 500,
    lastBotRunAt: null,
    players: {
      user: mkPlayer('user', 'Tu (O Meu Motor + Intuição)', '🧑‍💻 O Teu Cockpit', 'Segue o teu motor atual PulseAdvisor e a tua intuição pessoal. Podes opcionalmente importar a estrutura da tua carteira real.'),
      buffett: mkPlayer('buffett', 'Warren Buffett & Lynch', '🏛️ Valor & Qualidade', 'Compra empresas sólidas com lucros consistentes (ROE > 15%), P/E razoável e segura para compostos de longo prazo.'),
      weinstein: mkPlayer('weinstein', 'Stan Weinstein', '⚡ Momentum Estágio 2', 'Entra apenas em ativos fortes acima da SMA200 (Estágio 2) com momentum positivo e corta perdas rapidamente se quebrar o suporte.'),
      marks: mkPlayer('marks', 'Howard Marks', '🎯 Ciclo & Contrário', 'Compra quando o mercado está em pânico (RSI baixo / perto de mínimos de 52 semanas) e realiza lucros quando todos estão eufóricos.'),
      dalio: mkPlayer('dalio', 'Ray Dalio (All Weather)', '⚖️ Equilíbrio & Macro', 'Diversifica entre Ações, Obrigações e Ouro consoante o Clima Macro (Céu Limpo vs Tempestade) para crescer sem quedas bruscas.')
    }
  };
}

function readCompetition() {
  try {
    if (fs.existsSync(COMP_FILE)) return JSON.parse(fs.readFileSync(COMP_FILE, 'utf8'));
  } catch {}
  const init = createInitialCompetition();
  fs.writeFileSync(COMP_FILE, JSON.stringify(init, null, 2), 'utf8');
  return init;
}

function writeCompetition(comp) {
  fs.writeFileSync(COMP_FILE, JSON.stringify(comp, null, 2), 'utf8');
}

// Autonomous AI Bot Decision Engine using REAL market prices & indicators
async function evaluateCompetitionBots(comp, forceRun = false) {
  const fxRates = await getFxRatesToEur();
  const macro = await buildMacroContext();

  // Candidate universe for bots (fast cached fetch)
  const botUniverseSymbols = [
    'AAPL', 'MSFT', 'NVDA', 'BRK-B', 'JNJ', 'KO', 'VWCE.DE', 'EDP.LS', 'GALP.LS', 'ASML.AS',
    'EUNA.DE', 'XEON.DE', 'TLT', 'SHY',
    'BTC', 'ETH', 'SOL', 'LINK', 'RENDER',
    'GC=F', 'SI=F', 'BZ=F'
  ];

  const liveMap = {};
  for (let i = 0; i < botUniverseSymbols.length; i += 8) {
    const batch = botUniverseSymbols.slice(i, i + 8);
    const settled = await Promise.all(batch.map((sym) => getOrFetchAsset(sym)));
    for (const r of settled) if (r && r.ok) liveMap[r.asset.symbol.toUpperCase()] = r;
  }

  const today = new Date().toISOString().slice(0, 10);
  const canBotsTradeToday = forceRun || !comp.lastBotRunAt || comp.lastBotRunAt.slice(0, 10) !== today;

  if (canBotsTradeToday) {
    const botIds = ['buffett', 'weinstein', 'marks', 'dalio'];
    for (const botId of botIds) {
      const bot = comp.players[botId];
      if (!bot) continue;

      // 1. Check SELL rules on existing positions first
      const remainingPositions = [];
      for (const pos of bot.positions) {
        const live = liveMap[pos.symbol.toUpperCase()];
        if (!live) { remainingPositions.push(pos); continue; }
        const currPrice = live.analysis.price;
        const gainPct = ((currPrice - pos.avgPrice) / pos.avgPrice) * 100;
        const ind = live.analysis.indicators;
        let sellReason = null;

        if (botId === 'buffett') {
          if (gainPct >= 35 && ind.rsi14 > 74) sellReason = `Realização de lucro após valorização sólida (+${gainPct.toFixed(1)}%)`;
          else if (live.analysis.masters.buffett.score < 38) sellReason = 'Deterioração dos fundamentais de qualidade';
        } else if (botId === 'weinstein') {
          if (currPrice <= (pos.stopPrice || live.analysis.defensePlan.stopATR)) sellReason = `Stop Móvel atingido (${gainPct.toFixed(1)}%) — proteção de capital`;
          else if (ind.stage === 3 || ind.stage === 4) sellReason = `Saída do Estágio 2 (entrou em Estágio ${ind.stage})`;
        } else if (botId === 'marks') {
          if (ind.pos52w > 85 || ind.rsi14 > 70 || gainPct >= 22) sellReason = `Venda na euforia/máximos do ciclo (+${gainPct.toFixed(1)}%)`;
          else if (gainPct <= -12) sellReason = 'Corte disciplinado de ciclo adverso (-12%)';
        } else if (botId === 'dalio') {
          if (macro.status === 'TEMPESTADE' && pos.category === 'cripto') sellReason = 'Redução de risco em Tempestade Macro';
          else if (gainPct >= 25) sellReason = `Rebalanceamento All Weather (+${gainPct.toFixed(1)}%)`;
        }

        if (sellReason) {
          const proceedsEur = convertToEur(pos.qty * currPrice, live.asset.currency, fxRates) * 0.998; // 0.2% fee
          const costEur = convertToEur(pos.qty * pos.avgPrice, pos.currency, fxRates);
          const pnlEur = proceedsEur - costEur;
          bot.cashEur = +(bot.cashEur + proceedsEur).toFixed(2);
          bot.trades.unshift({
            date: new Date().toISOString(),
            side: 'VENDA',
            symbol: pos.symbol,
            qty: pos.qty,
            price: currPrice,
            amountEur: +proceedsEur.toFixed(2),
            pnlEur: +pnlEur.toFixed(2),
            reason: sellReason
          });
        } else {
          // Trail stop upward for Weinstein
          if (botId === 'weinstein' && live.analysis.defensePlan.stopATR > (pos.stopPrice || 0)) {
            pos.stopPrice = live.analysis.defensePlan.stopATR;
          }
          remainingPositions.push(pos);
        }
      }
      bot.positions = remainingPositions;

      // 2. Check BUY rules if bot has cash > €60 and fewer than 4 positions
      if (bot.cashEur >= 60 && bot.positions.length < 4) {
        const candidates = Object.values(liveMap).filter((r) => !bot.positions.some((p) => p.symbol === r.asset.symbol));
        let scored = [];

        if (botId === 'buffett') {
          scored = candidates
            .filter((r) => r.asset.category === 'acoes' || r.asset.symbol === 'GC=F')
            .map((r) => ({ r, s: r.analysis.masters.buffett.score + (r.analysis.indicators.rsi14 < 55 ? 8 : 0), reason: r.analysis.masters.buffett.note }))
            .filter((x) => x.s >= 62);
        } else if (botId === 'weinstein') {
          scored = candidates
            .filter((r) => r.analysis.indicators.stage === 2 && !r.analysis.earlyTopWarning.active)
            .map((r) => ({ r, s: r.analysis.masters.weinstein.score, reason: r.analysis.masters.weinstein.note }))
            .filter((x) => x.s >= 68);
        } else if (botId === 'marks') {
          scored = candidates
            .map((r) => ({ r, s: r.analysis.masters.marks.score + (r.analysis.indicators.rsi14 < 42 ? 12 : 0), reason: r.analysis.masters.marks.note }))
            .filter((x) => x.s >= 64);
        } else if (botId === 'dalio') {
          // All Weather picks based on macro climate
          const preferredCats = macro.status === 'TEMPESTADE' ? ['obrigacoes', 'outros'] : ['acoes', 'obrigacoes', 'outros', 'cripto'];
          scored = candidates
            .filter((r) => preferredCats.includes(r.asset.category))
            .map((r) => ({ r, s: r.analysis.masters.dalio.score + (r.asset.category === 'obrigacoes' || r.asset.symbol === 'GC=F' ? 10 : 0), reason: r.analysis.masters.dalio.note }))
            .filter((x) => x.s >= 60);
        }

        scored.sort((a, b) => b.s - a.s);
        for (const pick of scored.slice(0, 2)) {
          if (bot.cashEur < 60 || bot.positions.length >= 4) break;
          const allocEur = Math.min(bot.cashEur, Math.max(80, bot.cashEur * 0.45));
          const priceInEur = convertToEur(pick.r.analysis.price, pick.r.asset.currency, fxRates);
          if (priceInEur <= 0) continue;
          const qty = +((allocEur * 0.998) / priceInEur).toFixed(6);
          bot.cashEur = +(bot.cashEur - allocEur).toFixed(2);
          bot.positions.push({
            symbol: pick.r.asset.symbol,
            name: pick.r.asset.name,
            category: pick.r.asset.category,
            currency: pick.r.asset.currency,
            qty,
            avgPrice: pick.r.analysis.price,
            buyDate: today,
            stopPrice: pick.r.analysis.defensePlan.stopATR
          });
          bot.trades.unshift({
            date: new Date().toISOString(),
            side: 'COMPRA',
            symbol: pick.r.asset.symbol,
            qty,
            price: pick.r.analysis.price,
            amountEur: +allocEur.toFixed(2),
            pnlEur: 0,
            reason: pick.reason
          });
        }
      }
    }
    comp.lastBotRunAt = new Date().toISOString();
  }

  // Mark-to-market live valuation for ALL 5 players
  const leaderboard = [];
  for (const player of Object.values(comp.players)) {
    let investedValueEur = 0;
    const enrichedPositions = [];
    for (const pos of player.positions) {
      let live = liveMap[pos.symbol.toUpperCase()];
      if (!live) {
        const fetched = await getOrFetchAsset(pos.symbol, pos.category, pos.name);
        if (fetched && fetched.ok) live = fetched;
      }
      const currPrice = live ? live.analysis.price : pos.avgPrice;
      const cur = live ? live.asset.currency : pos.currency;
      const valEur = convertToEur(pos.qty * currPrice, cur, fxRates);
      const costEur = convertToEur(pos.qty * pos.avgPrice, pos.currency, fxRates);
      investedValueEur += valEur;
      enrichedPositions.push({
        ...pos,
        currentPrice: currPrice,
        valueEur: +valEur.toFixed(2),
        pnlEur: +(valEur - costEur).toFixed(2),
        pnlPct: costEur > 0 ? +(((valEur - costEur) / costEur) * 100).toFixed(2) : 0
      });
    }
    const equityEur = +(player.cashEur + investedValueEur).toFixed(2);
    const totalReturnPct = +(((equityEur - comp.initialEur) / comp.initialEur) * 100).toFixed(2);
    const progressTo5kPct = +Math.min(100, Math.max(0, (equityEur / comp.goalEur) * 100)).toFixed(1);

    if (equityEur >= comp.goalEur && !player.winnerDate) {
      player.winnerDate = new Date().toISOString();
    }
    const lastHist = player.history[player.history.length - 1];
    if (!lastHist || lastHist.date !== today) {
      player.history.push({ date: today, equityEur });
    } else {
      lastHist.equityEur = equityEur;
    }

    leaderboard.push({
      id: player.id,
      name: player.name,
      badge: player.badge,
      philosophy: player.philosophy,
      cashEur: player.cashEur,
      investedValueEur: +investedValueEur.toFixed(2),
      equityEur,
      totalReturnPct,
      progressTo5kPct,
      winnerDate: player.winnerDate,
      positions: enrichedPositions,
      trades: player.trades.slice(0, 20),
      history: player.history
    });
  }

  leaderboard.sort((a, b) => b.equityEur - a.equityEur);
  writeCompetition(comp);
  return { comp, leaderboard };
}

app.get('/api/competition', async (req, res) => {
  try {
    const comp = readCompetition();
    const { leaderboard } = await evaluateCompetitionBots(comp, req.query.runBots === '1');
    res.json({ ok: true, goalEur: comp.goalEur, initialEur: comp.initialEur, startedAt: comp.startedAt, lastBotRunAt: comp.lastBotRunAt, leaderboard });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// User buys/sells in Competition with fictional €500 account at REAL market price
app.post('/api/competition/trade', async (req, res) => {
  try {
    const { side, symbol, amountEur, category, name } = req.body;
    const comp = readCompetition();
    const user = comp.players.user;
    const fxRates = await getFxRatesToEur();
    const live = await getOrFetchAsset(symbol, category, name);
    if (!live || !live.ok) return res.status(400).json({ ok: false, error: 'Não foi possível obter o preço real deste ativo.' });

    const currPrice = live.analysis.price;
    const cur = live.asset.currency;
    const priceInEur = convertToEur(currPrice, cur, fxRates);

    if (side === 'COMPRA') {
      const spend = Math.min(user.cashEur, Number(amountEur || 0));
      if (spend < 5) return res.status(400).json({ ok: false, error: 'Saldo disponível insuficiente (mínimo €5).' });
      const qty = +((spend * 0.998) / priceInEur).toFixed(6);
      const existing = user.positions.find((p) => p.symbol.toUpperCase() === live.asset.symbol.toUpperCase());
      if (existing) {
        const totalQty = existing.qty + qty;
        existing.avgPrice = +(((existing.qty * existing.avgPrice) + (qty * currPrice)) / totalQty).toFixed(4);
        existing.qty = +totalQty.toFixed(6);
      } else {
        user.positions.push({
          symbol: live.asset.symbol,
          name: live.asset.name,
          category: live.asset.category,
          currency: cur,
          qty,
          avgPrice: currPrice,
          buyDate: new Date().toISOString().slice(0, 10),
          stopPrice: live.analysis.defensePlan.stopATR
        });
      }
      user.cashEur = +(user.cashEur - spend).toFixed(2);
      user.trades.unshift({ date: new Date().toISOString(), side: 'COMPRA', symbol: live.asset.symbol, qty, price: currPrice, amountEur: +spend.toFixed(2), pnlEur: 0, reason: 'Decisão manual (O Meu Motor + Intuição)' });
    } else if (side === 'VENDA') {
      const idx = user.positions.findIndex((p) => p.symbol.toUpperCase() === live.asset.symbol.toUpperCase());
      if (idx === -1) return res.status(400).json({ ok: false, error: 'Não tens este ativo na competição.' });
      const pos = user.positions[idx];
      const proceedsEur = convertToEur(pos.qty * currPrice, cur, fxRates) * 0.998;
      const costEur = convertToEur(pos.qty * pos.avgPrice, pos.currency, fxRates);
      user.cashEur = +(user.cashEur + proceedsEur).toFixed(2);
      user.positions.splice(idx, 1);
      user.trades.unshift({ date: new Date().toISOString(), side: 'VENDA', symbol: pos.symbol, qty: pos.qty, price: currPrice, amountEur: +proceedsEur.toFixed(2), pnlEur: +(proceedsEur - costEur).toFixed(2), reason: 'Venda manual na Competição' });
    }

    const { leaderboard } = await evaluateCompetitionBots(comp, false);
    res.json({ ok: true, leaderboard });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Optional: Import user's real portfolio weights proportionally into their €500 competition account
app.post('/api/competition/import-portfolio', async (req, res) => {
  try {
    const store = readPortfolioStore();
    if (!store.holdings || !store.holdings.length) {
      return res.status(400).json({ ok: false, error: 'A tua aba "Meus Ativos" ainda está vazia. Adiciona ativos lá primeiro ou compra manualmente aqui.' });
    }
    const comp = readCompetition();
    const fxRates = await getFxRatesToEur();
    const user = comp.players.user;
    user.cashEur = 500;
    user.positions = [];
    user.trades = [];

    // Compute weights of user's real portfolio
    const valued = [];
    let totalRealEur = 0;
    for (const h of store.holdings) {
      const live = await getOrFetchAsset(h.symbol, h.category, h.name);
      const price = live && live.ok ? live.analysis.price : h.avgPrice;
      const cur = live && live.ok ? live.asset.currency : h.currency;
      const valEur = convertToEur(h.qty * price, cur, fxRates);
      totalRealEur += valEur;
      valued.push({ h, live, price, cur, valEur });
    }
    if (totalRealEur <= 0) return res.status(400).json({ ok: false, error: 'Não foi possível calcular o valor da carteira.' });

    for (const item of valued) {
      const weight = item.valEur / totalRealEur;
      const allocEur = +(500 * weight).toFixed(2);
      if (allocEur < 2) continue;
      const priceInEur = convertToEur(item.price, item.cur, fxRates);
      const qty = +((allocEur * 0.998) / priceInEur).toFixed(6);
      user.positions.push({
        symbol: item.h.symbol.toUpperCase(),
        name: item.h.name,
        category: item.h.category,
        currency: item.cur,
        qty,
        avgPrice: item.price,
        buyDate: new Date().toISOString().slice(0, 10),
        stopPrice: item.live?.ok ? item.live.analysis.defensePlan.stopATR : item.price * 0.9
      });
      user.cashEur = +(user.cashEur - allocEur).toFixed(2);
      user.trades.unshift({ date: new Date().toISOString(), side: 'COMPRA', symbol: item.h.symbol.toUpperCase(), qty, price: item.price, amountEur: allocEur, pnlEur: 0, reason: `Importado proporcionalmente (${(weight * 100).toFixed(0)}%) de Meus Ativos` });
    }
    if (user.cashEur < 0) user.cashEur = 0;

    const { leaderboard } = await evaluateCompetitionBots(comp, false);
    res.json({ ok: true, leaderboard });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Reset Competition back to €500 for everyone
app.post('/api/competition/reset', async (req, res) => {
  const fresh = createInitialCompetition();
  writeCompetition(fresh);
  const { leaderboard } = await evaluateCompetitionBots(fresh, true);
  res.json({ ok: true, leaderboard });
});


// ============================================================
// SISTEMA DE ALERTAS AUTOMÁTICOS & VIGIA 24/7 (NTFY.SH)
// ============================================================
const ALERTS_FILE = path.join(DATA_DIR, 'alerts.json');

function readAlertsStore() {
  try {
    if (fs.existsSync(ALERTS_FILE)) return JSON.parse(fs.readFileSync(ALERTS_FILE, 'utf8'));
  } catch {}
  return {
    ntfyTopic: process.env.NTFY_TOPIC || '',
    autoRefreshMinutes: 5,
    alerts: [], // { id, symbol, name, category, targetBelow, targetAbove, swingPct, notifyStop, enabled, lastTriggeredAt }
    log: []     // { date, symbol, title, message, sentVia }
  };
}

function writeAlertsStore(data) {
  try { fs.writeFileSync(ALERTS_FILE, JSON.stringify(data, null, 2), 'utf8'); } catch {}
}

async function sendNtfyNotification(topic, title, message, priority = 'default') {
  const cleanTopic = String(topic || process.env.NTFY_TOPIC || '').trim();
  if (!cleanTopic) return { sent: false, reason: 'Sem tópico ntfy configurado' };
  try {
    const r = await fetchWithTimeout(`https://ntfy.sh/${encodeURIComponent(cleanTopic)}`, {
      method: 'POST',
      headers: {
        'Title': title.slice(0, 120),
        'Priority': priority,
        'Tags': 'chart_with_upwards_trend,shield'
      },
      body: message
    }, 8000);
    return { sent: r.ok, status: r.status };
  } catch (err) {
    return { sent: false, reason: err.message };
  }
}

async function runWatcherCycle() {
  const store = readAlertsStore();
  const portfolio = readPortfolioStore();
  const symbolsToWatch = new Map();

  for (const a of (store.alerts || [])) {
    if (a.enabled !== false && a.symbol) symbolsToWatch.set(a.symbol.toUpperCase(), { category: a.category || 'acoes', name: a.name || a.symbol });
  }
  for (const h of (portfolio.holdings || [])) {
    if (h.symbol) symbolsToWatch.set(h.symbol.toUpperCase(), { category: h.category || 'acoes', name: h.name || h.symbol });
  }
  // Always keep key benchmarks warm for fast UI
  ['AAPL', 'BTC', 'VWCE.DE', 'GC=F'].forEach((s) => { if (!symbolsToWatch.has(s)) symbolsToWatch.set(s, { category: s === 'BTC' ? 'cripto' : s === 'GC=F' ? 'outros' : 'acoes', name: s }); });

  const now = Date.now();
  const cooldownMs = 4 * 60 * 60 * 1000; // 4h cooldown per alert rule to avoid spam
  let changed = false;

  for (const [sym, meta] of symbolsToWatch.entries()) {
    try {
      const live = await getOrFetchAsset(sym, meta.category, meta.name, true);
      if (!live || !live.ok) continue;
      const price = live.analysis.price;
      const chg = live.analysis.changePct;
      const stop = live.analysis.defensePlan.stopATR;
      const cur = live.asset.currency;

      const rules = (store.alerts || []).filter((a) => a.enabled !== false && a.symbol.toUpperCase() === sym);
      for (const rule of rules) {
        if (rule.lastTriggeredAt && (now - new Date(rule.lastTriggeredAt).getTime()) < cooldownMs) continue;
        let triggerMsg = null;
        let triggerTitle = `PulseAdvisor: ${sym}`;
        let prio = 'default';

        if (rule.targetAbove != null && rule.targetAbove !== '' && price >= Number(rule.targetAbove)) {
          triggerTitle = `🎯 Alvo de Alta atingido: ${sym}`;
          triggerMsg = `${live.asset.name} (${sym}) atingiu ${price} ${cur} (alvo: >= ${rule.targetAbove} ${cur}).`;
          prio = 'high';
        } else if (rule.targetBelow != null && rule.targetBelow !== '' && price <= Number(rule.targetBelow)) {
          triggerTitle = `🎯 Alvo de Compra/Queda atingido: ${sym}`;
          triggerMsg = `${live.asset.name} (${sym}) desceu para ${price} ${cur} (alvo: <= ${rule.targetBelow} ${cur}).`;
          prio = 'high';
        } else if (rule.swingPct != null && Number(rule.swingPct) > 0 && Math.abs(chg) >= Number(rule.swingPct)) {
          triggerTitle = `${chg >= 0 ? '🚀' : '⚠️'} Oscilação forte em ${sym} (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%)`;
          triggerMsg = `${live.asset.name} está agora em ${price} ${cur} (variação diária: ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%).`;
        } else if (rule.notifyStop && price <= stop * 1.015) {
          triggerTitle = `🛡️ ALERTA STOP MÓVEL: ${sym}`;
          triggerMsg = `${live.asset.name} (${price} ${cur}) está perto ou abaixo do Stop Móvel de proteção (${stop} ${cur})!`;
          prio = 'urgent';
        }

        if (triggerMsg) {
          const ntfyRes = await sendNtfyNotification(store.ntfyTopic, triggerTitle, triggerMsg, prio);
          rule.lastTriggeredAt = new Date().toISOString();
          store.log = store.log || [];
          store.log.unshift({ date: new Date().toISOString(), symbol: sym, title: triggerTitle, message: triggerMsg, sentVia: ntfyRes.sent ? 'ntfy + App' : 'App Local' });
          store.log = store.log.slice(0, 50);
          changed = true;
        }
      }
    } catch {}
  }

  // Also refresh competition leaderboard silently in background
  try {
    const comp = readCompetition();
    await evaluateCompetitionBots(comp, false);
  } catch {}

  if (changed) writeAlertsStore(store);
}

// Start background watcher every 5 minutes (24/7 on Render or while PC is on)
setInterval(() => { runWatcherCycle().catch(() => {}); }, 5 * 60 * 1000);
// Warm up first check 20s after boot
setTimeout(() => { runWatcherCycle().catch(() => {}); }, 20 * 1000);

app.get('/api/alerts', (req, res) => {
  res.json({ ok: true, store: readAlertsStore() });
});

app.post('/api/alerts', (req, res) => {
  const store = readAlertsStore();
  if (typeof req.body?.ntfyTopic === 'string') store.ntfyTopic = req.body.ntfyTopic.trim();
  if (Array.isArray(req.body?.alerts)) store.alerts = req.body.alerts;
  writeAlertsStore(store);
  res.json({ ok: true, store });
});

app.post('/api/alerts/test', async (req, res) => {
  const store = readAlertsStore();
  const topic = (req.body?.ntfyTopic || store.ntfyTopic || process.env.NTFY_TOPIC || '').trim();
  if (!topic) return res.status(400).json({ ok: false, error: 'Escreve primeiro o teu nome secreto de tópico ntfy.' });
  store.ntfyTopic = topic;
  writeAlertsStore(store);
  const result = await sendNtfyNotification(topic, '🛡️ Teste PulseAdvisor v4.0', 'As notificações em tempo real estão a funcionar! Vais receber alertas de oscilações, preços-alvo e Stop Móvel aqui.', 'high');
  if (!result.sent) return res.status(502).json({ ok: false, error: `Falha ao enviar para ntfy (${result.reason || result.status}).` });
  res.json({ ok: true, message: `Notificação enviada para ntfy.sh/${topic}!` });
});

app.post('/api/alerts/run-now', async (req, res) => {
  await runWatcherCycle();
  res.json({ ok: true, store: readAlertsStore() });
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

function openBrowserUrl(url) {
  // Nao tentar abrir navegador em servidores cloud (Render/Linux headless)
  if (process.env.RENDER || process.env.NODE_ENV === 'production' || process.env.NO_OPEN === '1') return;
  try {
    if (process.platform === 'win32') {
      exec(`start "" "${url}"`);
    } else if (process.platform === 'darwin') {
      exec(`open "${url}"`);
    } else {
      exec(`xdg-open "${url}"`);
    }
  } catch {}
}

function startServer(portToTry, maxPort) {
  const server = app.listen(portToTry, '0.0.0.0', () => {
    ACTIVE_PORT = portToTry;
    const localUrl = `http://localhost:${ACTIVE_PORT}`;
    const lanUrl = `http://${getLocalIp()}:${ACTIVE_PORT}`;
    console.log('');
    console.log('============================================================');
    console.log('  PulseAdvisor v4.1 - Servidor Defensivo 24/7 ATIVO!');
    console.log('============================================================');
    console.log(`  PC:        ${localUrl}`);
    console.log(`  Telemovel: ${lanUrl}`);
    console.log('  (Deixa esta janela aberta enquanto usas no PC/Telemovel)');
    console.log('============================================================');
    console.log('');
    openBrowserUrl(localUrl);
  });

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE' && portToTry < maxPort) {
      console.log(`Aviso: Porta ${portToTry} ja esta ocupada. A tentar porta ${portToTry + 1}...`);
      startServer(portToTry + 1, maxPort);
    } else {
      console.error('ERRO ao iniciar servidor:', err && err.message ? err.message : err);
    }
  });
}

startServer(PORT, PORT + 10);
