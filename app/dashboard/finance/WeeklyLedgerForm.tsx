'use client';

import { useRef, useState } from 'react';

export interface WeeklyReportSubmissionState {
  status: 'idle' | 'success' | 'error';
  message: string | null;
}

interface WeeklyLedgerFormProps {
  onSubmitAction: (
    formData: FormData
  ) => Promise<{ ok: boolean; message: string }>;
}

const STUDIOS = ['Studio Alpha', 'Studio Beta', 'Studio Gamma'] as const;

const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export default function WeeklyLedgerForm({
  onSubmitAction,
}: WeeklyLedgerFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [studioId, setStudioId] = useState<string>(STUDIOS[0]);
  const [grossRevenue, setGrossRevenue] = useState<string>('');
  const [ffExpense, setFfExpense] = useState<string>('');
  const [opsExpense, setOpsExpense] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<WeeklyReportSubmissionState>({
    status: 'idle',
    message: null,
  });

  const grossValue = parseFloat(grossRevenue) || 0;
  const ffValue = parseFloat(ffExpense) || 0;
  const opsValue = parseFloat(opsExpense) || 0;
  const projectedNet = grossValue - (ffValue + opsValue);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setIsSubmitting(true);
    setFeedback({ status: 'idle', message: null });

    const formData = new FormData(e.currentTarget);
    const result = await onSubmitAction(formData);

    setIsSubmitting(false);

    if (result.ok) {
      setFeedback({ status: 'success', message: result.message });
      setGrossRevenue('');
      setFfExpense('');
      setOpsExpense('');
      formRef.current?.reset();
      setStudioId(STUDIOS[0]);
    } else {
      setFeedback({ status: 'error', message: result.message });
    }
  };

  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.02] p-6 shadow-2xl backdrop-blur-xl sm:p-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 right-0 h-56 w-56 rounded-full bg-indigo-500/10 blur-3xl"
      />

      <form ref={formRef} onSubmit={handleSubmit} className="relative z-10 space-y-6">
        {/* Studio Selector */}
        <div className="space-y-2">
          <label
            htmlFor="studio_id"
            className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400"
          >
            Studio Unit
          </label>
          <select
            id="studio_id"
            name="studio_id"
            value={studioId}
            onChange={(e) => setStudioId(e.target.value)}
            required
            className="w-full rounded-xl border border-white/10 bg-neutral-900/80 px-3.5 py-2.5 text-sm text-white transition focus:border-white/25 focus:outline-none focus:ring-2 focus:ring-white/20"
          >
            {STUDIOS.map((studio) => (
              <option key={studio} value={studio} className="bg-neutral-950">
                {studio}
              </option>
            ))}
          </select>
        </div>

        {/* Gross Revenue */}
        <div className="space-y-2">
          <label
            htmlFor="gross_revenue"
            className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400"
          >
            Gross Revenue (USD)
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center font-mono text-sm text-neutral-500">
              $
            </span>
            <input
              id="gross_revenue"
              name="gross_revenue"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              required
              placeholder="0.00"
              value={grossRevenue}
              onChange={(e) => setGrossRevenue(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-neutral-900/70 py-2.5 pr-4 pl-8 font-mono text-sm tabular-nums text-white placeholder:text-neutral-600 transition focus:border-white/25 focus:outline-none focus:ring-2 focus:ring-white/20"
            />
          </div>
        </div>

        {/* Expenses Grid */}
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div className="space-y-2">
            <label
              htmlFor="ff_expense"
              className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400"
            >
              FF Expense (USD)
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center font-mono text-sm text-neutral-500">
                $
              </span>
              <input
                id="ff_expense"
                name="ff_expense"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                required
                placeholder="0.00"
                value={ffExpense}
                onChange={(e) => setFfExpense(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-neutral-900/70 py-2.5 pr-4 pl-8 font-mono text-sm tabular-nums text-white placeholder:text-neutral-600 transition focus:border-white/25 focus:outline-none focus:ring-2 focus:ring-white/20"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="ops_expense"
              className="block font-mono text-[11px] uppercase tracking-wider text-neutral-400"
            >
              Ops Expense (USD)
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center font-mono text-sm text-neutral-500">
                $
              </span>
              <input
                id="ops_expense"
                name="ops_expense"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                required
                placeholder="0.00"
                value={opsExpense}
                onChange={(e) => setOpsExpense(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-neutral-900/70 py-2.5 pr-4 pl-8 font-mono text-sm tabular-nums text-white placeholder:text-neutral-600 transition focus:border-white/25 focus:outline-none focus:ring-2 focus:ring-white/20"
              />
            </div>
          </div>
        </div>

        {/* Live Net Preview */}
        <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
          <span className="font-mono text-[11px] uppercase tracking-wider text-neutral-400">
            Calculated Net Profit
          </span>
          <span
            className={`font-mono text-sm font-semibold tabular-nums ${
              projectedNet >= 0 ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {currencyFormatter.format(projectedNet)}
          </span>
        </div>

        {/* Inline Feedback Toast */}
        {feedback.status !== 'idle' && feedback.message && (
          <div
            role={feedback.status === 'error' ? 'alert' : 'status'}
            className={`flex items-center justify-between rounded-xl border px-4 py-3 text-xs ${
              feedback.status === 'success'
                ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                : 'border-red-500/25 bg-red-500/10 text-red-300'
            }`}
          >
            <span className="font-mono">{feedback.message}</span>
            <button
              type="button"
              onClick={() => setFeedback({ status: 'idle', message: null })}
              className="ml-3 text-current opacity-70 transition hover:opacity-100"
              aria-label="Dismiss notification"
            >
              ✕
            </button>
          </div>
        )}

        {/* Glowing Submit Button */}
        <div className="pt-1">
          <button
            type="submit"
            disabled={isSubmitting}
            className="group relative flex w-full items-center justify-center gap-2 overflow-hidden rounded-xl border border-indigo-400/30 bg-indigo-500/20 px-4 py-3 text-sm font-medium text-white shadow-[0_0_28px_-6px_rgba(99,102,241,0.55)] transition-all duration-200 hover:border-indigo-400/50 hover:bg-indigo-500/30 hover:shadow-[0_0_36px_-4px_rgba(99,102,241,0.75)] focus:outline-none focus:ring-2 focus:ring-white/20 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>
              {isSubmitting
                ? 'Recording Submission...'
                : 'Submit Weekly Report'}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
}
