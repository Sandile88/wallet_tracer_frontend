import type { Chain } from "./types";

export function shortAddr(addr: string, head = 6, tail = 4): string {
  if (!addr) return "";
  if (addr.length <= head + tail + 2) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

export function fmtNative(value: number | null | undefined, dp = 4): string {
  if (value == null) return "—";
  if (value === 0) return "0";
  if (value < 0.0001) return "<0.0001";
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: dp,
  });
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return iso.slice(0, 10);
}

const EXPLORER_BASE: Record<Chain, string> = {
  eth: "https://etherscan.io/address",
  arb: "https://arbiscan.io/address",
  bsc: "https://bscscan.com/address",
};

const EXPLORER_NAME: Record<Chain, string> = {
  eth: "Etherscan",
  arb: "Arbiscan",
  bsc: "BscScan",
};

export function explorerUrl(network: Chain, addr: string): string {
  return `${EXPLORER_BASE[network]}/${addr}`;
}

export function explorerName(network: Chain): string {
  return EXPLORER_NAME[network];
}

export function fmtToken(value: number, dp = 2): string {
  if (value == null || isNaN(value)) return "—";
  if (value === 0) return "0";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  if (value < 0.01) return "<0.01";
  return value.toLocaleString(undefined, { maximumFractionDigits: dp });
}
