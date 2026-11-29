var config = require('../config');
var pricing = require('./pricing');
var coupons = require('./coupons');
var tax = require('./tax');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function round2(n) {
  return Math.round((Number(n) + 1e-9) * 100) / 100;
}

// added for the accountant, 2021-11 (Neha)
exports.computeInvoiceFigures = function (order) {
  var items = order.items || [];
  var calculated = pricing.computeTotals(items, order.coupon || '');
  var subtotal = order.subtotal == null ? calculated.subtotal : Number(order.subtotal);
  var calculatedSubtotal = pricing.subtotal(items);
  var discount = order.discount == null ? calculated.discount : Number(order.discount);
  var discountRatio = calculatedSubtotal > 0 ? discount / calculatedSubtotal : 0;
  var lineRows = [];
  var lineGrossTotal = 0;
  var lineTaxableTotal = 0;
  var calculatedTax = 0;

  items.forEach(function (it) {
    var gross = round2(Number(it.price) * Number(it.qty));
    var lineDiscount = round2(gross * discountRatio);
    var lineTaxable = round2(gross - lineDiscount);
    var rate = tax.getRateForItem(it);
    var lineTax = round2(lineTaxable * rate);
    lineGrossTotal = round2(lineGrossTotal + gross);
    lineTaxableTotal = round2(lineTaxableTotal + lineTaxable);
    calculatedTax = round2(calculatedTax + lineTax);
    lineRows.push({
      name: it.name,
      sku: it.sku || '-',
      hsn: it.hsn || '-',
      qty: it.qty,
      price: it.price,
      gstPercent: Math.round(rate * 100),
      taxable: lineTaxable,
      line: gross,
      lineTax: lineTax
    });
  });

  var totalTax = order.tax == null ? calculatedTax : Number(order.tax);
  var split = tax.splitCgstSgst(totalTax);
  var taxable = round2(subtotal - discount);
  var calculatedTaxable = round2(calculatedSubtotal - discount);
  var calculatedTotal = round2(calculatedTaxable + calculatedTax);
  var total = order.total == null ? round2(taxable + totalTax) : Number(order.total);

  return {
    subtotal: subtotal,
    calculatedSubtotal: calculatedSubtotal,
    subtotalBreakdownAdjustment: round2(subtotal - lineGrossTotal),
    discount: discount,
    taxable: taxable,
    taxableRoundingAdjustment: round2(taxable - lineTaxableTotal),
    tax: totalTax,
    calculatedTax: calculatedTax,
    gstBreakdownAdjustment: order.tax == null ? 0 : round2(totalTax - calculatedTax),
    cgst: split.cgst,
    sgst: split.sgst,
    calculatedTotal: calculatedTotal,
    summaryAdjustment: round2(total - round2(taxable + totalTax)),
    total: total,
    rows: lineRows
  };
};

exports.render = function (order) {
  var calc = exports.computeInvoiceFigures(order);
  var couponCode = coupons.normalizeCode(order.coupon);
  var couponAccepted = !!couponCode &&
    (order.discount != null || coupons.validate(couponCode, calc.calculatedSubtotal).valid);
  var rowsHtml = '';
  var discountAttributionNotice = '';
  var subtotalBreakdownNotice = '';
  var summaryAdjustmentNotice = '';
  var taxableRoundingNotice = '';
  var gstBreakdownNotice = '';

  if (calc.discount > 0 && !couponCode) {
    discountAttributionNotice = '<div class="meta" style="text-align:right">Recorded discount has no coupon code.</div>';
  }

  if (calc.subtotalBreakdownAdjustment !== 0) {
    subtotalBreakdownNotice = '<div class="meta" style="text-align:right">' +
      (order.subtotal == null ? 'Calculated subtotal is &#8377;' : 'Recorded subtotal is &#8377;') +
      Math.abs(calc.subtotalBreakdownAdjustment).toFixed(2) + ' ' +
      (calc.subtotalBreakdownAdjustment > 0 ? 'higher' : 'lower') +
      ' than the sum of line gross values.</div>';
  }

  if (calc.summaryAdjustment !== 0) {
    summaryAdjustmentNotice = '<div class="meta" style="text-align:right">Invoice total is &#8377;' +
      Math.abs(calc.summaryAdjustment).toFixed(2) + ' ' +
      (calc.summaryAdjustment > 0 ? 'higher' : 'lower') +
      ' than taxable subtotal plus GST.</div>';
  }

  if (calc.taxableRoundingAdjustment !== 0) {
    taxableRoundingNotice = '<div class="meta" style="text-align:right">Whole-order taxable base is &#8377;' +
      Math.abs(calc.taxableRoundingAdjustment).toFixed(2) + ' ' +
      (calc.taxableRoundingAdjustment > 0 ? 'higher' : 'lower') +
      ' than the sum of rounded line taxable values.</div>';
  }

  if (calc.gstBreakdownAdjustment !== 0) {
    gstBreakdownNotice = '<div class="meta" style="text-align:right">Recorded GST is &#8377;' +
      Math.abs(calc.gstBreakdownAdjustment).toFixed(2) + ' ' +
      (calc.gstBreakdownAdjustment > 0 ? 'higher' : 'lower') +
      ' than the sum of line GST amounts.</div>';
  }

  calc.rows.forEach(function (r, idx) {
    rowsHtml += '<tr>' +
      '<td>' + (idx + 1) + '</td>' +
      '<td><strong>' + esc(r.name) + '</strong><div style="font-size:11px;color:#64748b">SKU: ' + esc(r.sku) + '</div></td>' +
      '<td>' + esc(r.hsn) + '</td>' +
      '<td class="r">' + r.qty + '</td>' +
      '<td class="r">&#8377;' + r.price.toFixed(2) + '</td>' +
      '<td class="r">' + r.gstPercent + '%</td>' +
      '<td class="r">&#8377;' + r.taxable.toFixed(2) + '</td>' +
      '<td class="r">&#8377;' + r.lineTax.toFixed(2) + '</td>' +
      '<td class="r"><strong>&#8377;' + r.line.toFixed(2) + '</strong></td>' +
      '</tr>';
  });

  var ledgerDiff = order.total == null ? 0 : round2(calc.calculatedTotal - Number(order.total));
  var mismatchBanner = '';
  if (order.total != null && Math.abs(ledgerDiff) >= 0.01) {
    mismatchBanner = '<div class="warn-box">' +
      '<strong>Accountant Reconciliation Notice:</strong> Invoice computed total (&#8377;' + calc.calculatedTotal.toFixed(2) + ') ' +
      'differs from Order Ledger recorded total (&#8377;' + Number(order.total).toFixed(2) + ') by ' +
      (ledgerDiff > 0 ? '+&#8377;' : '-&#8377;') + Math.abs(ledgerDiff).toFixed(2) + '.' +
      '</div>';
  }

  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<title>Tax Invoice #' + order.id + ' - ' + esc(config.shop.name) + '</title>' +
    '<style>' +
    'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#f1f5f9;color:#0f172a;margin:0;padding:32px 16px}' +
    '.sheet{max-width:780px;margin:0 auto;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:32px;box-shadow:0 4px 12px rgba(15,23,42,0.06)}' +
    '.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:18px;margin-bottom:20px}' +
    '.shop-title{font-size:22px;font-weight:700;margin:0 0 4px 0;color:#0f172a}' +
    '.meta{font-size:13px;color:#475569;line-height:1.5}' +
    '.badge{display:inline-block;padding:4px 10px;border-radius:4px;font-size:11px;font-weight:700;text-transform:uppercase;background:#e2e8f0;color:#1e293b}' +
    '.info-grid{display:flex;justify-content:space-between;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:14px 18px;margin-bottom:20px;font-size:13px}' +
    'table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px}' +
    'th{background:#f1f5f9;color:#334155;font-weight:600;text-transform:uppercase;font-size:11px;letter-spacing:0.03em;padding:10px 8px;border-bottom:2px solid #cbd5e1;text-align:left}' +
    'td{padding:10px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top}' +
    '.r{text-align:right}' +
    '.totals-wrap{display:flex;justify-content:flex-end}' +
    '.totals-table{width:320px;font-size:13px}' +
    '.totals-table td{padding:6px 8px;border-bottom:1px solid #f1f5f9}' +
    '.totals-table tr.grand td{font-size:16px;font-weight:700;border-top:2px solid #0f172a;border-bottom:none;padding-top:10px}' +
    '.warn-box{margin-top:20px;padding:12px 16px;background:#fef2f2;border:1px solid #fecaca;border-left:4px solid #dc2626;color:#991b1b;font-size:13px;border-radius:4px}' +
    '.actions{margin-top:24px;padding-top:16px;border-top:1px dashed #cbd5e1;display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#64748b}' +
    '.btn-print{background:#0f172a;color:#fff;border:none;padding:8px 16px;border-radius:5px;cursor:pointer;font-size:13px;font-weight:600}' +
    '@media print{body{background:#fff;padding:0}.sheet{border:none;box-shadow:none;padding:0}.btn-print{display:none}}' +
    '</style></head><body>' +
    '<div class="sheet">' +
    '<div class="hdr">' +
    '<div><h1 class="shop-title">' + esc(config.shop.name) + '</h1>' +
    '<div class="meta">' + esc(config.shop.address) + '<br>Phone: ' + esc(config.shop.phone) + '<br><strong>GSTIN: ' + esc(config.shop.gstin) + '</strong> &middot; State: ' + esc(config.shop.stateCode) + '</div></div>' +
    '<div style="text-align:right"><span class="badge">Tax Invoice</span>' +
    '<h2 style="margin:8px 0 2px 0;font-size:18px">INV-' + order.id + '</h2>' +
    '<div class="meta">Date: ' + esc(order.date) + '<br>Status: ' + esc((order.status || 'completed').toUpperCase()) + '</div></div>' +
    '</div>' +
    '<div class="info-grid">' +
    '<div><strong>Billed To:</strong><br>' + esc(order.customer || 'Walk-in Customer') + '</div>' +
    '<div><strong>Payment Mode:</strong><br>' + esc((order.paymentMode || 'cash').toUpperCase()) + '</div>' +
    '<div><strong>Promo Applied:</strong><br>' + (couponAccepted ? esc(couponCode) : 'None') + '</div>' +
    '</div>' +
      '<table><thead><tr><th>#</th><th>Item Description</th><th>HSN</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">GST %</th><th class="r">Taxable Value</th><th class="r">GST Amt</th><th class="r">Line Gross</th></tr></thead>' +
    '<tbody>' + rowsHtml + '</tbody></table>' +
    '<div class="totals-wrap"><table class="totals-table">' +
    '<tr><td>Gross Subtotal</td><td class="r">&#8377;' + calc.subtotal.toFixed(2) + '</td></tr>' +
    (calc.discount ? '<tr><td>' + (couponCode ? 'Coupon Discount (' + esc(couponCode) + ')' : 'Recorded Discount (no coupon code)') + '</td><td class="r" style="color:#16a34a">-&#8377;' + calc.discount.toFixed(2) + '</td></tr>' : '') +
    '<tr><td>Taxable Subtotal</td><td class="r">&#8377;' + calc.taxable.toFixed(2) + '</td></tr>' +
    '<tr><td>CGST + SGST (Total GST)</td><td class="r">&#8377;' + calc.tax.toFixed(2) + '</td></tr>' +
    '<tr class="grand"><td>Invoice Total</td><td class="r">&#8377;' + calc.total.toFixed(2) + '</td></tr>' +
    '</table></div>' +
    discountAttributionNotice +
    subtotalBreakdownNotice +
    summaryAdjustmentNotice +
    taxableRoundingNotice +
    gstBreakdownNotice +
    mismatchBanner +
    '<div class="actions">' +
    '<span>Computer generated tax invoice &middot; Subject to Pune Jurisdiction</span>' +
    '<button class="btn-print" onclick="window.print()">Print Invoice</button>' +
    '</div>' +
    '</div></body></html>';
};
