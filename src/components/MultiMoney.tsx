import { formatMoney, formatSignedMoney } from '../lib/format';
import type { CurrencyAmount } from '../lib/taxUtils';

interface MultiMoneyProps {
  entries: CurrencyAmount[];
  fallbackCurrency: string;
  signedTone?: boolean;
  positiveClass?: string;
  negativeClass?: string;
  multiTextClass?: string;
  sign?: '+' | '-';
}

export function MultiMoney({
  entries,
  fallbackCurrency,
  signedTone = false,
  positiveClass = 'text-emerald-700',
  negativeClass = 'text-red-700',
  multiTextClass = '',
  sign,
}: MultiMoneyProps) {
  const list = entries.length > 0 ? entries : [{ currency: fallbackCurrency, amount: 0 }];
  const renderVal = (amount: number, currency: string) =>
    sign ? formatSignedMoney(amount, currency, sign) : formatMoney(amount, currency);

  if (list.length === 1) {
    const item = list[0];
    const tone = signedTone ? (item.amount >= 0 ? positiveClass : negativeClass) : '';
    return <span className={`whitespace-nowrap ${tone}`.trim()}>{renderVal(item.amount, item.currency)}</span>;
  }

  return (
    <div className={`space-y-0.5 leading-snug ${multiTextClass}`.trim()}>
      {list.map((item) => {
        const tone = signedTone ? (item.amount >= 0 ? positiveClass : negativeClass) : '';
        return (
          <div key={item.currency} className={`whitespace-nowrap ${tone}`.trim()}>
            {renderVal(item.amount, item.currency)}
          </div>
        );
      })}
    </div>
  );
}
