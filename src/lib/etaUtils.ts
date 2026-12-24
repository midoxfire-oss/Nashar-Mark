import { roundMoney } from './format';
import { allocateInvoiceDiscountTax } from './taxUtils';
import type { FishUnit, SaleInvoice, ShopProfile } from '../types/shop';

export type EtaEnvironment = 'preprod' | 'prod';
export type EtaStatus = NonNullable<SaleInvoice['etaStatus']>;

export interface EtaReadinessResult {
  ready: boolean;
  errors: string[];
  taxNumberDigits: string;
}

const ETA_UNIT_MAP: Record<FishUnit, string> = {
  كجم: 'KGM',
  جم: 'GRM',
  لتر: 'LTR',
  مل: 'MLT',
  صندوق: 'BX',
  قطعة: 'EA',
  وجبة: 'EA',
};

export function extractTaxDigits(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '');
}

export function isEgyptianInvoice(sale: SaleInvoice, shop: ShopProfile): boolean {
  const m = sale.market || shop.market || 'EG';
  return m === 'EG';
}

export function validateEtaReadiness(shop: ShopProfile, sale?: SaleInvoice): EtaReadinessResult {
  const errors: string[] = [];
  const rawTax = sale?.sellerTaxNumber || shop.marketTaxNumbers?.EG || shop.taxRegistrationNumber || '';
  const taxNumberDigits = extractTaxDigits(rawTax);

  if (taxNumberDigits.length !== 9) {
    errors.push('يجب إدخال رقم تسجيل ضريبي مصري صحيح مكوّن من 9 أرقام قبل التفعيل أو الإرسال.');
  }
  const issuerName = (sale?.sellerName || shop.shopName || '').trim();
  if (!issuerName) {
    errors.push('يرجى إدخال اسم المنشأة في الإعدادات.');
  }
  if (!shop.etaEnabled) {
    errors.push('خيار الفاتورة الإلكترونية المصرية (ETA) غير مفعّل في الإعدادات.');
  }
  const activityCode = (shop.etaActivityCode || '').trim();
  if (!activityCode) {
    errors.push('يرجى إدخال كود النشاط الضريبي (ETA Activity Code) في الإعدادات.');
  }
  const itemCode = (shop.etaDefaultItemCode || '').trim();
  if (!itemCode) {
    errors.push('يرجى إدخال كود الصنف الافتراضي (EGS / GS1) في الإعدادات.');
  }
  if (sale) {
    if (!isEgyptianInvoice(sale, shop)) {
      errors.push('منظومة ETA تدعم الفواتير الصادرة للسوق المصري فقط.');
    }
    if (sale.status === 'ملغاة') {
      errors.push('لا يمكن إرسال فاتورة ملغاة إلى منظومة ETA.');
    }
    if (!Array.isArray(sale.items) || sale.items.length === 0) {
      errors.push('الفاتورة لا تحتوي على أصناف.');
    }
  }

  return { ready: errors.length === 0, errors, taxNumberDigits };
}

function round5(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100000) / 100000;
}

function toEtaUtcIso(sale: SaleInvoice): string {
  if (sale.createdIso) {
    const parsed = new Date(sale.createdIso);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }
  }
  const d = new Date(`${sale.invoiceDate || new Date().toISOString().slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime())
    ? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
    : d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Builds an Egyptian Tax Authority (ETA) e-Invoice document object (v0.9 / v1.0).
 * Note: v1.0 submissions require a digital signature (USB token / HSM) attached before calling ETA prod.
 */
export function buildEtaInvoiceDocument(sale: SaleInvoice, shop: ShopProfile): Record<string, unknown> {
  const taxDigits = extractTaxDigits(
    sale.sellerTaxNumber || shop.marketTaxNumbers?.EG || shop.taxRegistrationNumber || '',
  );
  const version = shop.etaDocumentTypeVersion === '1.0' ? '1.0' : '0.9';
  const itemType = shop.etaDefaultItemType === 'GS1' ? 'GS1' : 'EGS';
  const defaultItemCode = (shop.etaDefaultItemCode || `EG-${taxDigits || '000000000'}-1`).trim();
  const taxRate =
    typeof sale.taxRate === 'number' && Number.isFinite(sale.taxRate)
      ? Math.max(0, Math.min(50, sale.taxRate))
      : 0;
  // Legacy sales predate the snapshot; prices were inclusive by default.
  const taxInclusive = sale.taxInclusive !== false;
  const serviceFee = round5(Math.max(0, Number(sale.serviceFee) || 0));
  const deliveryFee = round5(Math.max(0, Number(sale.deliveryFee) || 0));
  const fees = round5(serviceFee + deliveryFee);
  const discount = round5(Math.max(0, Number(sale.discount) || 0));

  // Same canonical allocation as Sales/Tables: discount across lines first
  // (excess reduces fees), fees are taxable — so ETA tax/total match the
  // invoice instead of taxing the pre-discount amount with exempt fees.
  const lineGross = sale.items.map((line) =>
    round5(
      typeof line.lineTotal === 'number' && Number.isFinite(line.lineTotal)
        ? Math.max(0, line.lineTotal)
        : Math.max(0, Number(line.qty) || 0) * Math.max(0, Number(line.unitPrice) || 0),
    ),
  );
  const taxableGross = round5(
    sale.items.reduce((acc, l, i) => acc + (l.taxExempt ? 0 : lineGross[i]), 0),
  );
  const exemptGross = round5(
    sale.items.reduce((acc, l, i) => acc + (l.taxExempt ? lineGross[i] : 0), 0),
  );
  const alloc = allocateInvoiceDiscountTax({
    taxableAmount: taxableGross,
    exemptAmount: exemptGross,
    serviceAndFees: fees,
    discount,
    enabled: taxRate > 0,
    rate: taxRate,
    inclusive: taxInclusive,
  });
  const linesSubtotal = round5(taxableGross + exemptGross);
  const lineDiscountTotal = Math.min(alloc.discount, linesSubtotal);
  const lineRatio = linesSubtotal > 0 ? lineDiscountTotal / linesSubtotal : 0;
  const feeDiscount = round5(alloc.discount - lineDiscountTotal);

  type EtaLine = {
    description: string; itemType: string; itemCode: string; unitType: string;
    quantity: number; internalCode: string; salesTotal: number; total: number;
    valueDifference: number; totalTaxableFees: number; netTotal: number;
    itemsDiscount: number;
    unitValue: { currencySold: string; amountEGP: number };
    discount: { rate: number; amount: number };
    taxableItems: { taxType: string; amount: number; subType: string; rate: number }[];
  };
  const buildLine = (params: {
    description: string; unitType: string; quantity: number; internalCode: string;
    gross: number; grossDiscount: number; exempt: boolean;
  }): EtaLine => {
    const rate = params.exempt || taxRate <= 0 ? 0 : taxRate;
    const toExcl = (gross: number) =>
      taxInclusive && rate > 0 ? gross / (1 + rate / 100) : gross;
    const salesTotal = round5(toExcl(params.gross));
    const discountAmount = round5(toExcl(params.grossDiscount));
    const netTotal = round5(salesTotal - discountAmount);
    const taxAmount = rate > 0 ? round5(netTotal * (rate / 100)) : 0;
    return {
      description: params.description,
      itemType,
      itemCode: defaultItemCode,
      unitType: params.unitType,
      quantity: params.quantity,
      internalCode: params.internalCode,
      salesTotal,
      total: round5(netTotal + taxAmount),
      valueDifference: 0,
      totalTaxableFees: 0,
      netTotal,
      itemsDiscount: 0,
      unitValue: {
        currencySold: 'EGP',
        amountEGP: params.quantity > 0 ? round5(salesTotal / params.quantity) : salesTotal,
      },
      discount: {
        rate: salesTotal > 0 ? round5((discountAmount / salesTotal) * 100) : 0,
        amount: discountAmount,
      },
      taxableItems: [
        {
          taxType: 'T1',
          amount: taxAmount,
          subType: rate > 0 ? 'V009' : 'V001',
          rate: round5(rate),
        },
      ],
    };
  };

  const invoiceLines: EtaLine[] = sale.items.map((line, idx) =>
    buildLine({
      description: line.sizeName ? `${line.itemName} (${line.sizeName})` : line.itemName,
      unitType: ETA_UNIT_MAP[line.unit] || 'EA',
      quantity: round5(Math.max(0.001, Number(line.qty) || 0)),
      internalCode: line.itemId || `ITEM-${idx + 1}`,
      gross: lineGross[idx],
      grossDiscount: round5(lineGross[idx] * lineRatio),
      exempt: Boolean(line.taxExempt),
    }),
  );
  const feeLines: [string, string, number][] = [
    ['خدمة / تجهيز', 'SERVICE-FEE', serviceFee],
    ['رسوم التوصيل', 'DELIVERY-FEE', deliveryFee],
  ];
  for (const [description, internalCode, fee] of feeLines) {
    if (fee <= 0) continue;
    invoiceLines.push(
      buildLine({
        description,
        unitType: 'EA',
        quantity: 1,
        internalCode,
        gross: fee,
        grossDiscount: fees > 0 ? round5(feeDiscount * (fee / fees)) : 0,
        exempt: false,
      }),
    );
  }

  // Reconcile to the stored invoice: ETA totals must equal sale.total and
  // sale.taxAmount exactly (legacy allocations may differ by cents). The
  // residual lands on the largest taxable line, never below zero.
  const storedTax =
    typeof sale.taxAmount === 'number' && Number.isFinite(sale.taxAmount)
      ? round5(Math.max(0, sale.taxAmount))
      : null;
  const storedTotal =
    typeof sale.total === 'number' && Number.isFinite(sale.total)
      ? round5(Math.max(0, sale.total))
      : null;
  let totalVat = round5(
    invoiceLines.reduce((sum, l) => sum + l.taxableItems[0].amount, 0),
  );
  if (storedTax !== null && Math.abs(storedTax - totalVat) > 0.00001) {
    const target =
      invoiceLines
        .filter((l) => l.taxableItems[0].rate > 0)
        .sort((a, b) => b.netTotal - a.netTotal)[0] || invoiceLines[0];
    if (target) {
      const delta = round5(storedTax - totalVat);
      target.taxableItems[0].amount = round5(Math.max(0, target.taxableItems[0].amount + delta));
      target.total = round5(target.netTotal + target.taxableItems[0].amount);
      totalVat = round5(invoiceLines.reduce((sum, l) => sum + l.taxableItems[0].amount, 0));
    }
  }
  let totalSalesAmount = round5(invoiceLines.reduce((sum, l) => sum + l.salesTotal, 0));
  const totalDiscountAmount = round5(invoiceLines.reduce((sum, l) => sum + l.discount.amount, 0));
  let netAmount = round5(totalSalesAmount - totalDiscountAmount);
  const totalAmount = storedTotal !== null ? storedTotal : round5(netAmount + totalVat);
  if (Math.abs(round5(netAmount + totalVat) - totalAmount) > 0.00001 && invoiceLines.length > 0) {
    const target = [...invoiceLines].sort((a, b) => b.netTotal - a.netTotal)[0];
    const delta = round5(totalAmount - totalVat - netAmount);
    target.netTotal = round5(Math.max(0, target.netTotal + delta));
    target.salesTotal = round5(target.netTotal + target.discount.amount);
    target.total = round5(target.netTotal + target.taxableItems[0].amount);
    if (target.quantity > 0) {
      target.unitValue.amountEGP = round5(target.salesTotal / target.quantity);
    }
    netAmount = round5(totalAmount - totalVat);
    totalSalesAmount = round5(netAmount + totalDiscountAmount);
  }
  const extraDiscountAmount = 0;

  return {
    issuer: {
      address: {
        branchID: (shop.etaBranchId || '0').trim(),
        country: 'EG',
        governate: (shop.etaIssuerGovernorate || 'Cairo').trim(),
        regionCity: (shop.etaIssuerRegionCity || 'Cairo').trim(),
        street: (shop.etaIssuerStreet || sale.sellerAddress || shop.address || 'Main St').trim(),
        buildingNumber: (shop.etaIssuerBuildingNumber || '1').trim(),
      },
      type: 'B',
      id: taxDigits,
      name: (sale.sellerName || shop.shopName || '').trim(),
    },
    receiver: {
      type: 'P',
      id: '',
      name: (sale.customerName || 'عميل نقدي').trim(),
      address: {
        country: 'EG',
        governate: (shop.etaIssuerGovernorate || 'Cairo').trim(),
        regionCity: (shop.etaIssuerRegionCity || 'Cairo').trim(),
        street: '-',
        buildingNumber: '-',
      },
    },
    documentType: 'I',
    documentTypeVersion: version,
    dateTimeIssued: toEtaUtcIso(sale),
    taxpayerActivityCode: (shop.etaActivityCode || '5610').trim(),
    internalID: sale.invoiceNumber,
    invoiceLines,
    totalDiscountAmount,
    totalSalesAmount,
    netAmount,
    taxTotals: [{ taxType: 'T1', amount: totalVat }],
    totalAmount,
    extraDiscountAmount,
    totalItemsDiscountAmount: 0,
  };
}

export function downloadEtaInvoiceJson(sale: SaleInvoice, shop: ShopProfile): void {
  const doc = buildEtaInvoiceDocument(sale, shop);
  const blob = new Blob([JSON.stringify({ documents: [doc] }, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeNum = (sale.invoiceNumber || sale.id).replace(/[^a-zA-Z0-9_-]/g, '_');
  a.href = url;
  a.download = `eta-invoice-${safeNum}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function getEtaStatusLabel(status?: SaleInvoice['etaStatus']): {
  label: string;
  tone: 'emerald' | 'amber' | 'rose' | 'sky' | 'slate';
} {
  switch (status) {
    case 'valid':
      return { label: 'معتمدة (ETA)', tone: 'emerald' };
    case 'submitted':
      return { label: 'مُرسلة للمنظومة', tone: 'sky' };
    case 'pending':
      return { label: 'قيد المراجعة', tone: 'amber' };
    case 'invalid':
      return { label: 'غير مطابقة', tone: 'rose' };
    case 'rejected':
      return { label: 'مرفوضة', tone: 'rose' };
    case 'error':
      return { label: 'فشل الإرسال', tone: 'rose' };
    default:
      return { label: 'غير مُرسلة', tone: 'slate' };
  }
}
