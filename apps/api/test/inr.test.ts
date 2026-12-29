import { describe, expect, it } from 'vitest';
import { checkoutSchema } from '@pv/shared';
import { inrPaiseFor, razorpayCanSell, sumPaymentsUsdCents } from '../src/services/razorpay-plans';

describe('Razorpay rupee pricing', () => {
  it('converts the dollar price at the rate, rounded to ₹10', () => {
    expect(inrPaiseFor({ priceMonthlyCents: 29900, priceMonthlyInrPaise: null }, 88.4)).toBe(
      2643000,
    );
    expect(inrPaiseFor({ priceMonthlyCents: 1900, priceMonthlyInrPaise: null }, 88.4)).toBe(168000);
  });

  it('uses a fixed rupee price when staff set one', () => {
    expect(inrPaiseFor({ priceMonthlyCents: 29900, priceMonthlyInrPaise: 2499900 }, 88)).toBe(
      2499900,
    );
  });

  it('cannot price custom (Enterprise) plans', () => {
    expect(inrPaiseFor({ priceMonthlyCents: null, priceMonthlyInrPaise: null }, 88)).toBeNull();
    expect(
      razorpayCanSell({
        razorpayPlanId: null,
        priceMonthlyCents: null,
        priceMonthlyInrPaise: null,
      }),
    ).toBe(false);
    expect(
      razorpayCanSell({
        razorpayPlanId: null,
        priceMonthlyCents: 1900,
        priceMonthlyInrPaise: null,
      }),
    ).toBe(true);
  });
});

describe('revenue in USD', () => {
  const usd = (amountCents: number) => ({ amountCents, currency: 'usd' });
  const inr = (amountCents: number) => ({ amountCents, currency: 'inr' });

  it('converts paise to US cents instead of counting them as cents', () => {
    // ₹4,250 at ₹85 to the dollar is $50, not $4,250.
    expect(sumPaymentsUsdCents([inr(425000)], 85)).toEqual({ cents: 5000, unconverted: [] });
  });

  it('adds up a mix of USD and INR payments', () => {
    expect(sumPaymentsUsdCents([usd(29900), inr(425000), usd(1900)], 85).cents).toBe(36800);
  });

  it('leaves USD-only totals as they are, whatever the rate', () => {
    expect(sumPaymentsUsdCents([usd(29900), usd(1)], 88.37).cents).toBe(29901);
    expect(sumPaymentsUsdCents([], 88.37).cents).toBe(0);
  });

  it('rounds the total to whole cents, not each payment', () => {
    // Each is 0.4 cents: rounded one by one they would vanish.
    expect(sumPaymentsUsdCents(Array(5).fill(inr(34)), 85).cents).toBe(2);
  });

  it('accepts currency codes in any case', () => {
    expect(
      sumPaymentsUsdCents(
        [
          { amountCents: 100, currency: 'USD' },
          { amountCents: 8500, currency: 'INR' },
        ],
        85,
      ).cents,
    ).toBe(200);
  });

  it('leaves out and reports currencies it cannot convert', () => {
    expect(
      sumPaymentsUsdCents(
        [usd(1000), { amountCents: 5000, currency: 'eur' }, { amountCents: 1, currency: 'eur' }],
        85,
      ),
    ).toEqual({ cents: 1000, unconverted: ['eur'] });
  });
});

describe('GST number at checkout', () => {
  const parse = (gstin: string) => checkoutSchema.safeParse({ planCode: 'PRO', gstin });
  it('accepts a valid GSTIN in any case, and empty', () => {
    expect(parse('29abcde1234f1z5').success).toBe(true);
    expect(parse('').success).toBe(true);
  });
  it('rejects malformed ones', () => {
    expect(parse('29ABCDE1234F1Y5').success).toBe(false);
    expect(parse('ABCDE1234F').success).toBe(false);
  });
});
