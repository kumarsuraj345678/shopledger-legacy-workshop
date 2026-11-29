'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const config = require('../config');
const coupons = require('../lib/coupons');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

const mixedCart = [
  { id: 1, name: 'Rice', sku: 'GRN-001', hsn: '1006', price: 100, qty: 1 },
  { id: 2, name: 'Tea', sku: 'BEV-001', hsn: '0902', price: 100, qty: 1 }
];

test('invoice figures match the billed pricing for HSN rates and coupons', function () {
  const billed = pricing.computeTotals(mixedCart, 'WELCOME');
  const figures = invoice.computeInvoiceFigures({
    items: mixedCart,
    coupon: 'WELCOME'
  });

  assert.deepEqual(
    {
      subtotal: figures.subtotal,
      discount: figures.discount,
      tax: figures.tax,
      cgst: figures.cgst,
      sgst: figures.sgst,
      total: figures.total
    },
    {
      subtotal: billed.subtotal,
      discount: billed.discount,
      tax: billed.tax,
      cgst: billed.cgst,
      sgst: billed.sgst,
      total: billed.total
    }
  );
  assert.deepEqual(
    figures.rows.map(function (row) {
      return { gstPercent: row.gstPercent, taxable: row.taxable, lineTax: row.lineTax };
    }),
    billed.lines.map(function (line) {
      return { gstPercent: line.gstPercent, taxable: line.taxable, lineTax: line.tax };
    })
  );
});

test('CURRENT BEHAVIOUR: order pricing applies HSN rates to post-discount line values', function () {
  const totals = pricing.computeTotals(mixedCart, 'WELCOME');

  assert.deepEqual(totals, {
    subtotal: 200,
    discount: 10,
    taxable: 190,
    tax: 21.85,
    cgst: 10.93,
    sgst: 10.92,
    total: 211.85,
    lines: [
      {
        id: 1,
        name: 'Rice',
        hsn: '1006',
        gstPercent: 5,
        gross: 100,
        discount: 5,
        taxable: 95,
        tax: 4.75,
        net: 99.75
      },
      {
        id: 2,
        name: 'Tea',
        hsn: '0902',
        gstPercent: 18,
        gross: 100,
        discount: 5,
        taxable: 95,
        tax: 17.1,
        net: 112.1
      }
    ]
  });
});

test('invoice uses HSN rates and calculates discounted GST like order pricing', function () {
  const figures = invoice.computeInvoiceFigures({
    items: mixedCart,
    coupon: 'WELCOME'
  });

  assert.deepEqual(figures, {
    subtotal: 200,
    calculatedSubtotal: 200,
    subtotalBreakdownAdjustment: 0,
    discount: 10,
    taxable: 190,
    taxableRoundingAdjustment: 0,
    tax: 21.85,
    calculatedTax: 21.85,
    gstBreakdownAdjustment: 0,
    cgst: 10.93,
    sgst: 10.92,
    calculatedTotal: 211.85,
    summaryAdjustment: 0,
    total: 211.85,
    rows: [
      { name: 'Rice', sku: 'GRN-001', hsn: '1006', qty: 1, price: 100, gstPercent: 5, taxable: 95, line: 100, lineTax: 4.75 },
      { name: 'Tea', sku: 'BEV-001', hsn: '0902', qty: 1, price: 100, gstPercent: 18, taxable: 95, line: 100, lineTax: 17.1 }
    ]
  });
});

test('invoice ignores an inactive coupon and uses the HSN slab', function () {
  const order = {
    items: [{ name: 'Rice', hsn: '1006', price: 1000, qty: 1 }],
    coupon: 'DIWALI20'
  };

  assert.equal(coupons.validate(order.coupon, 1000).valid, false);
  assert.equal(coupons.validate(order.coupon, 1000).error, 'Coupon DIWALI20 has expired');
  assert.deepEqual(invoice.computeInvoiceFigures(order), {
    subtotal: 1000,
    calculatedSubtotal: 1000,
    subtotalBreakdownAdjustment: 0,
    discount: 0,
    taxable: 1000,
    taxableRoundingAdjustment: 0,
    tax: 50,
    calculatedTax: 50,
    gstBreakdownAdjustment: 0,
    cgst: 25,
    sgst: 25,
    calculatedTotal: 1050,
    summaryAdjustment: 0,
    total: 1050,
    rows: [
      { name: 'Rice', sku: '-', hsn: '1006', qty: 1, price: 1000, gstPercent: 5, taxable: 1000, line: 1000, lineTax: 50 }
    ]
  });

  const html = invoice.render(Object.assign({ id: 104, total: 1050 }, order));
  assert.match(html, /<strong>Promo Applied:<\/strong><br>None/);
  assert.doesNotMatch(html, /Promo Applied:<\/strong><br>DIWALI20/);
  const report = reports.getGstReconciliation({
    orders: [{
      id: 104,
      date: '01/04/2024',
      items: order.items,
      coupon: order.coupon,
      subtotal: 1000,
      tax: 50,
      total: 1050
    }]
  });
  assert.equal(report.rows[0].couponApplied, false);
});

test('invoice displays the taxable value used for each line GST amount', function () {
  const html = invoice.render({
    id: 102,
    items: mixedCart,
    coupon: 'WELCOME',
    total: 211.85
  });

  assert.match(html, /<th class="r">Taxable Value<\/th>/);
  assert.match(html, /<tr><td>Gross Subtotal<\/td><td class="r">&#8377;200\.00<\/td><\/tr>/);
  assert.match(html, /<tr><td>Coupon Discount \(WELCOME\)<\/td><td class="r" style="color:#16a34a">-&#8377;10\.00<\/td><\/tr>/);
  assert.match(html, /<tr><td>Taxable Subtotal<\/td><td class="r">&#8377;190\.00<\/td><\/tr>/);
  assert.match(html, /<tr><td>CGST \+ SGST \(Total GST\)<\/td><td class="r">&#8377;21\.85<\/td><\/tr>/);
  assert.match(html, /<td class="r">5%<\/td><td class="r">&#8377;95\.00<\/td><td class="r">&#8377;4\.75<\/td>/);
  assert.match(html, /<td class="r">18%<\/td><td class="r">&#8377;95\.00<\/td><td class="r">&#8377;17\.10<\/td>/);
  assert.match(html, /<tr class="grand"><td>Invoice Total<\/td><td class="r">&#8377;211\.85<\/td><\/tr>/);
  assert.equal(html.includes(String.fromCharCode(0x00e2, 0x201a, 0x00b9)), false);
  assert.ok(
    html.indexOf('Gross Subtotal') <
    html.indexOf('Coupon Discount (WELCOME)') &&
    html.indexOf('Coupon Discount (WELCOME)') <
    html.indexOf('Taxable Subtotal') &&
    html.indexOf('Taxable Subtotal') < html.indexOf('CGST + SGST (Total GST)') &&
    html.indexOf('CGST + SGST (Total GST)') < html.indexOf('Invoice Total')
  );
});

test('invoice labels an accepted coupon even when its rounded discount is zero', function () {
  const order = {
    id: 105,
    items: [{ name: 'Rice', hsn: '1006', price: 0.09, qty: 1 }],
    coupon: 'WELCOME',
    total: 0.09
  };
  const html = invoice.render(order);

  assert.equal(coupons.validate(order.coupon, 0.09).valid, true);
  assert.match(html, /<strong>Promo Applied:<\/strong><br>WELCOME/);
  assert.doesNotMatch(html, /Coupon Discount \(WELCOME\)/);
});

test('invoice preserves the recorded discount after a coupon is deactivated', function () {
  const wasActive = config.coupons.WELCOME.active;
  config.coupons.WELCOME.active = false;

  try {
    const order = {
      id: 107,
      items: mixedCart,
      coupon: 'WELCOME',
      subtotal: 200,
      discount: 10,
      tax: 21.85,
      total: 211.85
    };
    const figures = invoice.computeInvoiceFigures(order);
    const html = invoice.render(order);

    assert.equal(coupons.validate(order.coupon, order.subtotal).valid, false);
    assert.equal(figures.discount, 10);
    assert.equal(figures.tax, 21.85);
    assert.equal(figures.total, 211.85);
    assert.match(html, /<strong>Promo Applied:<\/strong><br>WELCOME/);
    assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
    const report = reports.getGstReconciliation({ orders: [order] });
    assert.equal(report.rows[0].couponApplied, true);
  } finally {
    config.coupons.WELCOME.active = wasActive;
  }
});

test('invoice preserves a recorded zero-discount coupon after it is deactivated', function () {
  const wasActive = config.coupons.WELCOME.active;
  config.coupons.WELCOME.active = false;

  try {
    const order = {
      id: 109,
      items: [{ name: 'Rice', hsn: '1006', price: 0.09, qty: 1 }],
      coupon: 'WELCOME',
      subtotal: 0.09,
      discount: 0,
      tax: 0,
      total: 0.09
    };
    const html = invoice.render(order);

    assert.match(html, /<strong>Promo Applied:<\/strong><br>WELCOME/);
    assert.doesNotMatch(html, /Coupon Discount \(WELCOME\)/);
  } finally {
    config.coupons.WELCOME.active = wasActive;
  }
});

test('invoice validates a fallback coupon against the same subtotal used for its discount', function () {
  const html = invoice.render({
    id: 114,
    items: [{ name: 'Tea', hsn: '0902', price: 600, qty: 1 }],
    subtotal: 400,
    coupon: 'SAVE10'
  });

  assert.match(html, /<strong>Promo Applied:<\/strong><br>SAVE10/);
  assert.match(html, /Coupon Discount \(SAVE10\)/);
});

test('invoice shows a note when rounded line taxable values differ from the total taxable base', function () {
  const order = {
    id: 103,
    items: [
      { name: 'Rice A', hsn: '1006', price: 10.1, qty: 1 },
      { name: 'Rice B', hsn: '1006', price: 10.1, qty: 1 }
    ],
    coupon: 'WELCOME',
    total: 20.15
  };
  const figures = invoice.computeInvoiceFigures(order);
  const html = invoice.render(order);

  assert.equal(figures.taxable, 19.19);
  assert.equal(figures.taxableRoundingAdjustment, 0.01);
  assert.deepEqual(figures.rows.map(function (row) { return row.taxable; }), [9.59, 9.59]);
  assert.match(html, /<tr><td>Taxable Subtotal<\/td><td class="r">&#8377;19\.19<\/td><\/tr>/);
  assert.match(html, /Whole-order taxable base is &#8377;0\.01 higher than the sum of rounded line taxable values\./);
});

test('invoice subtotal notice compares the rounded gross values it displays', function () {
  const order = {
    id: 116,
    items: [
      { name: 'Rice A', hsn: '1006', price: 10.005, qty: 1 },
      { name: 'Rice B', hsn: '1006', price: 10.005, qty: 1 }
    ],
    subtotal: 20.01,
    discount: 0,
    tax: 1,
    total: 21.01
  };
  const figures = invoice.computeInvoiceFigures(order);
  const html = invoice.render(order);

  assert.equal(figures.calculatedSubtotal, 20.01);
  assert.equal(figures.subtotalBreakdownAdjustment, -0.01);
  assert.match(html, /Recorded subtotal is &#8377;0\.01 lower than the sum of line gross values\./);
});

test('invoice labels a subtotal calculated from lines when no ledger subtotal exists', function () {
  const html = invoice.render({
    id: 118,
    items: [
      { name: 'Rice A', hsn: '1006', price: 10.005, qty: 1 },
      { name: 'Rice B', hsn: '1006', price: 10.005, qty: 1 }
    ]
  });

  assert.match(html, /Calculated subtotal is &#8377;0\.01 lower than the sum of line gross values\./);
});

test('GST reconciliation matches the billed order-pricing invoice figures', function () {
  const order = {
    id: 101,
    date: '01/04/2024',
    customer: 'Test Customer',
    status: 'completed',
    items: mixedCart,
    coupon: 'WELCOME',
    subtotal: 200,
    discount: 10,
    tax: 21.85,
    total: 211.85
  };

  const reconciliation = reports.getGstReconciliation({ orders: [order] });

  assert.equal(reconciliation.totalChecked, 1);
  assert.equal(reconciliation.mismatchCount, 0);
  assert.equal(reconciliation.totalDelta, 0);
  assert.deepEqual(reconciliation.rows[0], {
    orderId: 101,
    date: '01/04/2024',
    customer: 'Test Customer',
    coupon: 'WELCOME',
      couponApplied: true,
    ledgerSubtotal: 200,
      invoiceSubtotal: 200,
      subtotalDelta: 0,
    ledgerDiscount: 10,
    ledgerTax: 21.85,
    ledgerTotal: 211.85,
    invoiceDiscount: 10,
    invoiceTax: 21.85,
    invoiceTotal: 211.85,
      taxDelta: 0,
    delta: 0,
      discountMismatch: false,
    matched: true
  });
});

test('invoice retains the reconciliation warning for a different stored ledger total', function () {
  const html = invoice.render({
    id: 108,
    items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
    subtotal: 100,
    discount: 0,
    tax: 5,
    total: 110
  });

  assert.match(html, /<tr class="grand"><td>Invoice Total<\/td><td class="r">&#8377;110\.00<\/td><\/tr>/);
  assert.match(html, /Invoice computed total \(&#8377;105\.00\) differs from Order Ledger recorded total \(&#8377;110\.00\) by -&#8377;5\.00\./);
});

test('GST reconciliation compares calculated values with stored order values', function () {
  const reconciliation = reports.getGstReconciliation({
    orders: [{
      id: 110,
      date: '01/04/2024',
      customer: 'Test Customer',
      status: 'completed',
      items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
      coupon: '',
      subtotal: 100,
      discount: 0,
      tax: 5,
      total: 110
    }]
  });

  assert.equal(reconciliation.mismatchCount, 1);
  assert.equal(reconciliation.rows[0].invoiceTax, 5);
  assert.equal(reconciliation.rows[0].invoiceTotal, 105);
  assert.equal(reconciliation.rows[0].delta, -5);
  assert.equal(reconciliation.rows[0].matched, false);
});

test('invoice discloses when current line GST no longer matches recorded GST', function () {
  const previousRate = config.tax.hsnSlabs['1006'];
  config.tax.hsnSlabs['1006'] = 12;

  try {
    const order = {
      id: 111,
      items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
      subtotal: 100,
      discount: 0,
      tax: 5,
      total: 105
    };
    const figures = invoice.computeInvoiceFigures(order);
    const html = invoice.render(order);
    const reconciliation = reports.getGstReconciliation({ orders: [order] });

    assert.equal(figures.tax, 5);
    assert.equal(figures.calculatedTax, 12);
    assert.equal(figures.gstBreakdownAdjustment, -7);
    assert.match(html, /Recorded GST is &#8377;7\.00 lower than the sum of line GST amounts\./);
    assert.equal(reconciliation.mismatchCount, 1);

    const withoutStoredTotal = invoice.computeInvoiceFigures({
      items: order.items,
      subtotal: 100,
      discount: 0,
      tax: 5
    });
    assert.equal(withoutStoredTotal.total, 105);
    assert.equal(withoutStoredTotal.calculatedTotal, 112);
  } finally {
    config.tax.hsnSlabs['1006'] = previousRate;
  }
});

test('GST reconciliation detects when the recorded subtotal disagrees with order lines', function () {
  const order = {
      id: 113,
      date: '01/04/2024',
      customer: 'Test Customer',
      status: 'completed',
      items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
      coupon: '',
      subtotal: 110,
      discount: 0,
      tax: 5,
      total: 105
  };
  const reconciliation = reports.getGstReconciliation({ orders: [order] });
  const html = invoice.render(order);

  assert.equal(reconciliation.mismatchCount, 1);
  assert.equal(reconciliation.rows[0].invoiceTotal, 105);
  assert.equal(reconciliation.rows[0].delta, 0);
  assert.equal(reconciliation.rows[0].invoiceSubtotal, 100);
  assert.equal(reconciliation.rows[0].subtotalDelta, -10);
  assert.equal(reconciliation.rows[0].matched, false);
  assert.match(html, /Recorded subtotal is &#8377;10\.00 higher than the sum of line gross values\./);
  assert.match(html, /Invoice total is &#8377;10\.00 lower than taxable subtotal plus GST\./);
  assert.doesNotMatch(html, /margin-top:-12px/);
});

test('GST reconciliation flags a recorded discount without a coupon code', function () {
  const order = {
    id: 119,
    date: '01/04/2024',
    customer: 'Test Customer',
    status: 'completed',
    items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
    subtotal: 100,
    discount: 10,
    tax: 4.5,
    total: 94.5
  };
  const reconciliation = reports.getGstReconciliation({ orders: [order] });
  const html = invoice.render(order);

  assert.equal(reconciliation.rows[0].discountMismatch, true);
  assert.equal(reconciliation.rows[0].matched, false);
  assert.match(html, /Recorded Discount \(no coupon code\)/);
  assert.match(html, /Recorded discount has no coupon code\./);
});

test('invoice treats a whitespace-only coupon as missing attribution', function () {
  const order = {
    id: 120,
    items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
    coupon: '   ',
    subtotal: 100,
    discount: 10,
    tax: 4.5,
    total: 94.5
  };
  const html = invoice.render(order);

  assert.match(html, /<strong>Promo Applied:<\/strong><br>None/);
  assert.match(html, /Recorded Discount \(no coupon code\)/);
  assert.match(html, /Recorded discount has no coupon code\./);
});

test('GST reconciliation flags a tax mismatch even when grand totals agree', function () {
  const reconciliation = reports.getGstReconciliation({
    orders: [{
      id: 115,
      date: '01/04/2024',
      customer: 'Test Customer',
      status: 'completed',
      items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
      subtotal: 100,
      discount: 0,
      tax: 12,
      total: 105
    }]
  });

  assert.equal(reconciliation.rows[0].invoiceTotal, 105);
  assert.equal(reconciliation.rows[0].delta, 0);
  assert.equal(reconciliation.rows[0].invoiceTax, 5);
  assert.equal(reconciliation.mismatchCount, 1);
  assert.equal(reconciliation.rows[0].matched, false);
});

test('GST reconciliation exposes the rounded one-paisa tax delta', function () {
  const reconciliation = reports.getGstReconciliation({
    orders: [{
      id: 121,
      date: '01/04/2024',
      customer: 'Test Customer',
      status: 'completed',
      items: [{ name: 'Rice', hsn: '1006', price: 100.1, qty: 1 }],
      subtotal: 100.1,
      discount: 0,
      tax: 5,
      total: 105.11
    }]
  });

  assert.equal(reconciliation.rows[0].invoiceTax, 5.01);
  assert.equal(reconciliation.rows[0].taxDelta, 0.01);
  assert.equal(reconciliation.rows[0].delta, 0);
  assert.equal(reconciliation.rows[0].matched, false);
});

test('GST reconciliation does not compare a subtotal that was not recorded', function () {
  const reconciliation = reports.getGstReconciliation({
    orders: [{
      id: 117,
      date: '01/04/2024',
      customer: 'Test Customer',
      status: 'completed',
      items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }],
      discount: 0,
      tax: 5,
      total: 105
    }]
  });

  assert.equal(reconciliation.mismatchCount, 0);
  assert.equal(reconciliation.rows[0].ledgerSubtotal, null);
  assert.equal(reconciliation.rows[0].subtotalDelta, null);
  assert.equal(reconciliation.rows[0].matched, true);
});

test('invoice does not show a ledger reconciliation warning without a stored total', function () {
  const html = invoice.render({
    id: 112,
    items: [{ name: 'Rice', hsn: '1006', price: 100, qty: 1 }]
  });

  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
  assert.doesNotMatch(html, /NaN/);
});
