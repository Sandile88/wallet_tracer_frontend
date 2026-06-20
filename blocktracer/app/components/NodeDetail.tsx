"use client";

import {
  ExternalLink,
  ArrowUpRight,
  ArrowDownLeft,
  Copy,
  Check,
} from "lucide-react";
import { useState } from "react";
import type { Chain, ChainNode, Counterparty } from "../lib/types";
import { CHAIN_META, TYPE_META } from "../lib/types";
import { shortAddr, fmtNative, fmtToken, fmtDate, explorerUrl, explorerName } from "../lib/format";

function CopyBtn({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      className="text-muted transition hover:text-primary"
      aria-label="Copy address"
    >
      {copied ? (
        <Check className="size-3.5 text-emerald-400" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
    </button>
  );
}

export default function NodeDetail({ node, network }: { node: ChainNode; network: Chain }) {
  const meta = TYPE_META[node.type];
  const isSeed = node.hop === 0;
  const symbol = CHAIN_META[network].symbol;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2">
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
              isSeed ? "bg-amber-400/15 text-amber-300" : "bg-primary/15 text-primary"
            }`}
          >
            {isSeed ? "Seed" : `Hop ${node.hop}`}
          </span>
          <span className={`text-xs font-medium ${meta.tint}`}>
            {meta.label}
          </span>
        </div>

        <div className="mt-2 flex items-center gap-2">
          <span className="break-all font-mono text-xs text-foreground/80">
            {node.address}
          </span>
          <CopyBtn value={node.address} />
        </div>

        <a
          href={explorerUrl(network, node.address)}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent transition hover:underline"
        >
          View on {explorerName(network)}
          <ExternalLink className="size-3" aria-hidden />
        </a>
      </div>

      {/* stats */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat label="Balance" value={`${fmtNative(node.balance)} ${symbol}`} tone="emerald" />
        <Stat label="Nonce" value={String(node.txCount ?? "—")} />
        <Stat label="Txs (range)" value={String(node.txTotal)} />
      </div>

      {/* top recipients */}
      <Section
        title={`Top recipients (${symbol} sent)`}
        icon={<ArrowUpRight className="size-3.5 text-amber-300" aria-hidden />}
        empty={`No outbound transfers in range.`}
        rows={node.topSent}
        tone="amber"
        network={network}
        symbol={symbol}
      />

      {/* top senders */}
      <Section
        title={`Top senders (${symbol} received)`}
        icon={<ArrowDownLeft className="size-3.5 text-accent" aria-hidden />}
        empty={`No inbound transfers in range.`}
        rows={node.topReceived}
        tone="cyan"
        network={network}
        symbol={symbol}
      />
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "emerald";
}) {
  return (
    <div className="rounded-lg border border-[var(--panel-border)] bg-black/25 px-2 py-2">
      <p className="text-[10px] uppercase tracking-wide text-muted">{label}</p>
      <p
        className={`mt-0.5 font-mono text-sm font-semibold ${
          tone === "emerald" ? "text-emerald-300" : "text-foreground"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function Section({
  title,
  icon,
  empty,
  rows,
  tone,
  network,
  symbol,
}: {
  title: string;
  icon: React.ReactNode;
  empty: string;
  rows: Counterparty[];
  tone: "amber" | "cyan";
  network: Chain;
  symbol: string;
}) {
  return (
    <div>
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-foreground/90">
        {icon}
        {title}
      </p>
      {rows.length === 0 ? (
        <p className="text-xs italic text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {rows.map((r) => (
            <li
              key={r.address}
              className="flex flex-col gap-1 rounded-md border border-[var(--panel-border)] bg-black/20 px-2.5 py-1.5"
            >
              {/* address + native amount */}
              <div className="flex items-center justify-between gap-2">
                <a
                  href={explorerUrl(network, r.address)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-xs text-foreground/80 transition hover:text-primary"
                >
                  {shortAddr(r.address, 8, 6)}
                </a>
                <div className="flex items-center gap-2 text-right">
                  {r.count > 0 && (
                    <span
                      className={`font-mono text-xs font-semibold ${
                        tone === "amber" ? "text-amber-300" : "text-accent"
                      }`}
                    >
                      {fmtNative(r.total, 6)} {symbol}
                    </span>
                  )}
                  <span className="text-[10px] text-muted">{r.count} tx</span>
                </div>
              </div>
              {/* token flows */}
              {r.tokens.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {r.tokens.map((t) => (
                    <span
                      key={t.symbol}
                      className="inline-flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-foreground/60"
                    >
                      <span className="font-semibold text-foreground/80">{fmtToken(t.amount)}</span>
                      {t.symbol}
                      <span className="text-muted">·{t.count}tx</span>
                    </span>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
