require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { ethers } = require("ethers");

const app = express();
app.use(cors());
app.use(express.json());

const ETHERSCAN_KEY = process.env.ETHERSCAN_API_KEY;
const ETHERSCAN_API = "https://api.etherscan.io/v2/api";
const HARD_MAX_HOPS = 5;
const TOP_N = 3;
const TOP_TOKENS = 3;
const MAX_PAGES = 8;
const PORT = process.env.PORT;

const CHAIN_CONFIG = {
  eth: {
    chainId: 1,
    rpcUrl: process.env.ETH_RPC_URL,
    symbol: "ETH",
    name: "Ethereum",
  },
  arb: {
    chainId: 42161,
    rpcUrl: process.env.ARB_RPC_URL,
    symbol: "ETH",
    name: "Arbitrum One",
  },
  bsc: {
    chainId: 56,
    rpcUrl: process.env.BSC_RPC_URL,
    symbol: "BNB",
    name: "BNB Chain",
  },
};

const RANGE_BLOCKS = {
  eth:  { "1week": 50_400,    "2weeks": 100_000,   "4months": 1_000_000  },
  arb:  { "1week": 2_419_200, "2weeks": 4_838_400, "4months": 38_707_200 },
  bsc:  { "1week": 201_600,   "2weeks": 403_200,   "4months": 3_225_600  },
};

// ── Etherscan helpers ─────────────────────────────────────────────────────────

async function fetchAllPages(params, chainId) {
  const results = [];
  let page = 1;
  let rateLimitRetries = 0;

  while (page <= MAX_PAGES) {
    const url = new URL(ETHERSCAN_API);
    const query = { ...params, page, offset: 200, chainid: chainId, apikey: ETHERSCAN_KEY };
    for (const [k, v] of Object.entries(query)) {
      url.searchParams.set(k, String(v));
    }

    let data;
    try {
      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(20000) });
      data = await res.json();
    } catch {
      break;
    }

    if (data.status === "0") {
      const r = data.result || "";
      if (typeof r === "string" && r.includes("Max rate limit")) {
        if (rateLimitRetries++ > 3) break;
        await new Promise((x) => setTimeout(x, 2500));
        continue;
      }
      break;
    }

    const txs = Array.isArray(data.result) ? data.result : [];
    results.push(...txs);
    if (txs.length < 200) break;
    page++;
    await new Promise((x) => setTimeout(x, 250));
  }
  return results;
}

function fetchTxs(address, startBlock, endBlock, chainId) {
  return fetchAllPages(
    { module: "account", action: "txlist", address, startblock: startBlock, endblock: endBlock, sort: "asc" },
    chainId
  );
}

function fetchTokenTxs(address, startBlock, endBlock, chainId) {
  return fetchAllPages(
    { module: "account", action: "tokentx", address, startblock: startBlock, endblock: endBlock, sort: "asc" },
    chainId
  );
}

// ── RPC helpers ───────────────────────────────────────────────────────────────

async function getBalance(address, provider) {
  try {
    const bal = await provider.getBalance(address);
    return parseFloat(ethers.formatEther(bal));
  } catch {
    return null;
  }
}

async function getTxCount(address, provider) {
  try {
    return await provider.getTransactionCount(address);
  } catch {
    return null;
  }
}

async function classifyAddress(address, provider) {
  try {
    const code = await provider.getCode(address);
    if (code !== "0x") return "contract";
    const count = await provider.getTransactionCount(address);
    if (count === 0) return "fresh";
    if (count > 500) return "active";
    return "wallet";
  } catch {
    return "unknown";
  }
}

// ── Wallet analysis ───────────────────────────────────────────────────────────

async function analyseWallet(address, startBlock, endBlock, chainId) {
  const [txs, tokenTxs] = await Promise.all([
    fetchTxs(address, startBlock, endBlock, chainId),
    fetchTokenTxs(address, startBlock, endBlock, chainId),
  ]);

  const addr = address.toLowerCase();
  const sent = new Map();
  const received = new Map();

  function ensureEntry(map, key) {
    if (!map.has(key)) map.set(key, { count: 0, total: 0, txs: [], tokenMap: new Map() });
    return map.get(key);
  }

  // Native transfers
  for (const tx of txs) {
    if (tx.isError === "1") continue;
    const from = (tx.from || "").toLowerCase();
    const to = (tx.to || "").toLowerCase();
    const value = parseFloat(ethers.formatEther(tx.value || "0"));
    const ts = tx.timeStamp ? new Date(parseInt(tx.timeStamp) * 1000) : null;
    const entry = { hash: tx.hash, value, ts, block: parseInt(tx.blockNumber) };

    if (from === addr && to) {
      const s = ensureEntry(sent, to);
      s.count++;
      s.total += value;
      s.txs.push(entry);
    }
    if (to === addr && from) {
      const r = ensureEntry(received, from);
      r.count++;
      r.total += value;
      r.txs.push(entry);
    }
  }

  // Token transfers (ERC-20 / BEP-20)
  for (const tx of tokenTxs) {
    const from = (tx.from || "").toLowerCase();
    const to = (tx.to || "").toLowerCase();
    const decimal = Math.min(parseInt(tx.tokenDecimal) || 18, 36);
    let amount = 0;
    try { amount = parseFloat(ethers.formatUnits(tx.value || "0", decimal)); } catch { /* skip */ }
    const symbol = (tx.tokenSymbol || "?").slice(0, 12);
    const contract = (tx.contractAddress || "unknown").toLowerCase();

    if (from === addr && to) {
      const s = ensureEntry(sent, to);
      if (!s.tokenMap.has(contract)) s.tokenMap.set(contract, { symbol, count: 0, total: 0 });
      const t = s.tokenMap.get(contract);
      t.count++;
      t.total += amount;
    }
    if (to === addr && from) {
      const r = ensureEntry(received, from);
      if (!r.tokenMap.has(contract)) r.tokenMap.set(contract, { symbol, count: 0, total: 0 });
      const t = r.tokenMap.get(contract);
      t.count++;
      t.total += amount;
    }
  }

  return { sent, received, txTotal: txs.length };
}

function topNEntries(map, n) {
  return [...map.entries()]
    .sort((a, b) => {
      const nativeDiff = b[1].total - a[1].total;
      if (nativeDiff !== 0) return nativeDiff;
      // Tiebreak: whichever has more token activity
      const aTokens = [...a[1].tokenMap.values()].reduce((s, t) => s + t.count, 0);
      const bTokens = [...b[1].tokenMap.values()].reduce((s, t) => s + t.count, 0);
      return bTokens - aTokens;
    })
    .slice(0, n);
}

function extractTopTokens(tokenMap) {
  return [...tokenMap.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, TOP_TOKENS)
    .map(([, t]) => ({ symbol: t.symbol, amount: t.total, count: t.count }));
}

function toCounterparty(addr, agg) {
  return {
    address: addr,
    count: agg.count,
    total: agg.total,
    firstTx: agg.txs[0]?.ts?.toISOString() ?? null,
    lastTx: agg.txs.at(-1)?.ts?.toISOString() ?? null,
    tokens: extractTopTokens(agg.tokenMap),
  };
}

// ── Route ─────────────────────────────────────────────────────────────────────

app.post("/api/trace", async (req, res) => {
  const {
    address,
    maxHops: maxHopsRaw,
    range,
    startBlock: customStart,
    endBlock: customEnd,
    network: networkRaw,
  } = req.body || {};

  const seed = (address || "").trim().toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(seed)) {
    return res.status(400).json({ error: "Invalid address." });
  }

  const network = CHAIN_CONFIG[networkRaw] ? networkRaw : "eth";
  const chainConf = CHAIN_CONFIG[network];

  // Fresh provider per request — no caching
  const provider = new ethers.JsonRpcProvider(chainConf.rpcUrl, chainConf.chainId, { staticNetwork: true });

  const maxHops = Math.min(Math.max(Number(maxHopsRaw) || 3, 1), HARD_MAX_HOPS);

  let currentBlock;
  try {
    currentBlock = await provider.getBlockNumber();
  } catch {
    return res.status(502).json({ error: `Could not reach ${chainConf.name} RPC node.` });
  }

  const rangeBlocks = RANGE_BLOCKS[network];
  let startBlock = 0;
  let endBlock = currentBlock;
  switch (range) {
    case "1week":   startBlock = Math.max(0, currentBlock - rangeBlocks["1week"]);   break;
    case "2weeks":  startBlock = Math.max(0, currentBlock - rangeBlocks["2weeks"]);  break;
    case "4months": startBlock = Math.max(0, currentBlock - rangeBlocks["4months"]); break;
    case "custom":
      startBlock = Math.max(0, Number(customStart) || 0);
      endBlock = Number(customEnd) || currentBlock;
      break;
    case "all":
    default:
      startBlock = 0;
  }

  const hops = [];
  const links = [];
  const visited = new Set();

  let currentAddr = seed;
  let endedEarly = false;
  visited.add(currentAddr);

  for (let hop = 0; hop <= maxHops; hop++) {
    const [balance, txCount, type, analysis] = await Promise.all([
      getBalance(currentAddr, provider),
      getTxCount(currentAddr, provider),
      classifyAddress(currentAddr, provider),
      analyseWallet(currentAddr, startBlock, endBlock, chainConf.chainId),
    ]);

    const tSent = topNEntries(analysis.sent, TOP_N);
    const tReceived = topNEntries(analysis.received, TOP_N);

    hops.push({
      hop,
      address: currentAddr,
      balance,
      txCount,
      type,
      txTotal: analysis.txTotal,
      topSent: tSent.map(([a, s]) => toCounterparty(a, s)),
      topReceived: tReceived.map(([a, r]) => toCounterparty(a, r)),
    });

    if (hop === maxHops) break;

    let nextAddr = null;
    for (const [addr] of tSent) {
      if (!visited.has(addr.toLowerCase())) {
        nextAddr = addr.toLowerCase();
        break;
      }
    }

    if (!nextAddr) {
      endedEarly = true;
      break;
    }

    const linkData = analysis.sent.get(nextAddr);
    if (linkData) {
      links.push({
        from: currentAddr,
        to: nextAddr,
        count: linkData.count,
        totalNative: linkData.total,
        tokens: extractTopTokens(linkData.tokenMap),
        firstTx: linkData.txs[0]?.ts?.toISOString() ?? null,
        lastTx: linkData.txs.at(-1)?.ts?.toISOString() ?? null,
      });
    }

    visited.add(nextAddr);
    currentAddr = nextAddr;
  }

  res.json({
    timestamp: new Date().toISOString(),
    seedAddress: seed,
    network,
    maxHops,
    scannedBlocks: { start: startBlock, end: endBlock },
    endedEarly,
    chain: hops,
    links,
  });
});

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.listen(PORT, () => {
  console.log(`Wallet Tracer backend running on http://localhost:${PORT}`);
  if (!ETHERSCAN_KEY) {
    console.warn("Warning: ETHERSCAN_API_KEY not set — requests will be rate limited");
  }
});
