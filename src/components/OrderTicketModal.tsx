import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Minus, Plus, X } from 'lucide-react';
import type { OrderTicketDraft } from '../types/trading';
import { formatInr } from '../engine/indicators';
import { createDurableManualPaperOrder } from '../engine/manualPaperOrders';

interface OrderTicketModalProps {
  draft: OrderTicketDraft;
  onClose: () => void;
  onOrderPlaced?: () => void;
}

export function OrderTicketModal({ draft, onClose, onOrderPlaced }: OrderTicketModalProps) {
  const [lots, setLots] = useState(1);
  const [orderType, setOrderType] = useState<'LIMIT' | 'MARKET'>('MARKET');
  const initialMarketPrice = draft.ask && draft.ask > 0 ? draft.ask : draft.ltp;
  const [limitPrice, setLimitPrice] = useState(initialMarketPrice.toFixed(2));
  const [confirming, setConfirming] = useState(false);
  const [resultMsg, setResultMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setLots(1);
    setOrderType('MARKET');
    setLimitPrice((draft.ask && draft.ask > 0 ? draft.ask : draft.ltp).toFixed(2));
    setConfirming(false);
    setResultMsg(null);
  }, [draft]);

  const quantity = lots * draft.lotSize;
  const fillPrice = orderType === 'MARKET'
    ? (draft.ask && draft.ask > 0 ? draft.ask : draft.ltp)
    : Math.max(0.05, Number(limitPrice) || draft.ltp);
  const paperDebit = quantity * fillPrice;

  const handleBuyPaper = async () => {
    if (!confirming) {
      setConfirming(true);
      setResultMsg(null);
      return;
    }
    if (draft.side !== 'BUY') {
      setResultMsg({ ok: false, text: 'This paper ticket only opens option buys. Close open buys from the Paper Orders ledger.' });
      setConfirming(false);
      return;
    }
    try {
      await createDurableManualPaperOrder({
        symbol: draft.symbol,
        contractLabel: draft.contractLabel,
        instrumentKey: draft.instrumentKey,
        strike: draft.strike,
        optionType: draft.optionType,
        expiryDate: draft.expiryDate,
        lotSize: draft.lotSize,
        lots,
        quantity,
        entrySpot: draft.spotPrice ?? 0,
        delta: draft.delta ?? (draft.optionType === 'CE' ? 0.5 : -0.5),
        entryPrice: fillPrice,
        priceSource: draft.source === 'upstox_live' ? 'upstox_live' : 'spot_delta_estimate',
      });
      setResultMsg({ ok: true, text: `Paper buy recorded in the durable ledger: ${quantity} ${draft.strike} ${draft.optionType} at ₹${fillPrice.toFixed(2)}.` });
      setConfirming(false);
      onOrderPlaced?.();
    } catch (error) {
      setResultMsg({ ok: false, text: error instanceof Error ? error.message : 'Could not save this paper order.' });
      setConfirming(false);
    }
  };

  return <div className="fixed bottom-12 right-[390px] z-50 w-[340px] max-w-[94vw] overflow-hidden rounded-xl border border-[#ECEDF0] bg-white shadow-[0_14px_40px_rgba(30,34,51,0.16)]">
    <header className="flex items-start justify-between gap-2 border-b border-[#F0F1F4] px-4 pb-3 pt-3.5">
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold text-[#1E2233]">{draft.contractLabel}</div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
          <span className="font-medium text-[#1E2233]">₹{draft.ltp.toFixed(2)}</span>
          {draft.changePct !== undefined && <span className={draft.changePct >= 0 ? 'text-[#008B68]' : 'text-[#C94126]'}>{draft.changePct >= 0 ? '+' : ''}{draft.changePct.toFixed(2)}%</span>}
          <span className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${draft.source === 'upstox_live' ? 'bg-[#EBFCF7] text-[#008B68]' : 'bg-[#FFF6E5] text-[#946200]'}`}>{draft.source === 'upstox_live' ? 'LIVE QUOTE' : 'MODELLED QUOTE'}</span>
        </div>
        {draft.signalReason && <div className="mt-1 text-[10px] font-medium text-[#008B68]">Signal: {draft.signalReason}</div>}
      </div>
      <button type="button" onClick={onClose} aria-label="Close paper order ticket" className="rounded p-1 text-[#7C7E8C] hover:bg-[#F3F4F6] hover:text-[#1E2233]"><X className="h-4 w-4" /></button>
    </header>

    <div className="space-y-3.5 p-4">
      <div className="flex items-center justify-between gap-3">
        <div><div className="text-xs font-medium text-[#1E2233]">Lots</div><div className="text-[10px] text-[#7C7E8C]">{draft.lotSize} units per lot</div></div>
        <div className="flex items-center overflow-hidden rounded-lg border border-[#D8DCE3]">
          <button type="button" onClick={() => { setLots((value) => Math.max(1, value - 1)); setConfirming(false); }} aria-label="Decrease lots" className="px-2.5 py-1.5 text-[#44475B] hover:bg-[#F3F4F6]"><Minus className="h-3.5 w-3.5" /></button>
          <input
            aria-label="Number of lots"
            type="number"
            min="1"
            max="25"
            step="1"
            inputMode="numeric"
            value={lots}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (Number.isFinite(next)) setLots(Math.max(1, Math.min(25, Math.floor(next))));
              setConfirming(false);
            }}
            className="w-14 appearance-none bg-white text-center font-mono text-xs font-semibold tabular-nums text-[#1E2233] outline-none"
          />
          <button type="button" onClick={() => { setLots((value) => Math.min(25, value + 1)); setConfirming(false); }} aria-label="Increase lots" className="px-2.5 py-1.5 text-[#44475B] hover:bg-[#F3F4F6]"><Plus className="h-3.5 w-3.5" /></button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <label htmlFor="paper-order-type" className="text-xs font-medium text-[#1E2233]">Paper fill</label>
        <select id="paper-order-type" value={orderType} onChange={(event) => { setOrderType(event.target.value as 'LIMIT' | 'MARKET'); setConfirming(false); }} className="rounded-md border border-[#D8DCE3] bg-white px-2 py-1.5 text-xs font-semibold text-[#344054]">
          <option value="MARKET">At current ask / LTP</option>
          <option value="LIMIT">At my limit price</option>
        </select>
      </div>
      {orderType === 'LIMIT' && <div className="flex items-center justify-between gap-3"><label htmlFor="paper-limit-price" className="text-xs text-[#667085]">Limit price (₹)</label><input id="paper-limit-price" type="number" min="0.05" step="0.05" value={limitPrice} onChange={(event) => { setLimitPrice(event.target.value); setConfirming(false); }} className="w-28 rounded-lg border border-[#D8DCE3] px-2.5 py-1.5 text-right font-mono text-xs tabular-nums focus:border-[#00B386] focus:outline-none" /></div>}

      <div className="flex items-center justify-between border-t border-[#F0F1F4] pt-2.5 text-[11px] text-[#667085]"><span>Total paper debit · {quantity} units</span><strong className="font-mono text-[#1E2233]">{formatInr(paperDebit)}</strong></div>

      {draft.source !== 'upstox_live' && <div className="rounded-lg border border-[#F1DEAA] bg-[#FFFBEE] px-3 py-2 text-[10px] leading-relaxed text-[#765800]">This option premium is modelled from spot, not a live contract quote. The paper ledger will mark it with a spot-delta estimate.</div>}
      {confirming && <div className="flex items-start gap-2 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E]"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>Confirm paper buy: <strong>{quantity} {draft.strike} {draft.optionType}</strong> at ₹{fillPrice.toFixed(2)}. This is saved in this browser only.</span></div>}
      {resultMsg && <div role="status" className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] ${resultMsg.ok ? 'border-[#00D09C]/50 bg-[#EBFCF7] text-[#008B68]' : 'border-[#EB5B3C]/40 bg-[#FEF2F0] text-[#C94126]'}`}>{resultMsg.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}<span>{resultMsg.text}</span></div>}

      <div className="grid grid-cols-2 gap-2 pt-0.5">
        <button type="button" onClick={() => confirming ? setConfirming(false) : onClose()} className="rounded-lg bg-[#F3F4F6] py-2.5 text-xs font-semibold text-[#44475B] hover:bg-[#E5E7EB]">{confirming ? 'Cancel' : 'Close'}</button>
        <button type="button" disabled={draft.side !== 'BUY'} onClick={handleBuyPaper} className="rounded-lg bg-[#00B386] py-2.5 text-xs font-semibold text-white hover:bg-[#009E76] disabled:cursor-not-allowed disabled:opacity-50">{confirming ? 'Confirm Paper Buy' : 'Review Paper Buy'}</button>
      </div>
    </div>
  </div>;
}
