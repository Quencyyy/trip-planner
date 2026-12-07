import { describe, expect, it } from 'vitest';
import { byCategory, ownerParts, entryTwd, openBook, sealBook, settleBook, type Book, type BookEntry } from './book';

const e = (over: Partial<BookEntry>): BookEntry => ({ id: 'x', date: '2026-11-26', store: '', item: '', jpy: 0, payer: '林', owner: '共同', cat: '購物', ...over });
const book = (entries: BookEntry[]): Book => ({ title: 't', rate: 0.2, updated: '2026-11-30', entries });

describe('settleBook', () => {
  it('林刷卡買共同的東西：李要還一半', () => {
    const s = settleBook(book([e({ jpy: 10000 })]));
    expect(s.paid.林).toBe(2000);
    expect(s.share.林).toBe(1000);
    expect(s.share.李).toBe(1000);
    expect(s.from).toBe('李');
    expect(s.to).toBe('林');
    expect(s.amount).toBe(1000);
  });
  it('刷卡用帳單實際台幣，不用匯率', () => {
    expect(entryTwd(e({ jpy: 7590, twd: 1665 }), 0.205)).toBe(1665);
    expect(entryTwd(e({ jpy: 1000 }), 0.205)).toBe(205);
  });
  it('個人的東西不分攤；各付各的交通互不影響', () => {
    const s = settleBook(book([e({ jpy: 5000, owner: '林' }), e({ jpy: 1000, payer: '李', owner: '李', cat: '交通' })]));
    expect(s.from).toBeNull();
    expect(s.amount).toBe(0);
  });
  it('李付現的共同花費會抵掉', () => {
    const s = settleBook(book([e({ jpy: 10000 }), e({ jpy: 4000, payer: '李' })]));
    // 林付 2000、李付 800，各該負擔 1400 → 李給林 600
    expect(s.from).toBe('李');
    expect(s.amount).toBe(600);
  });
  it('退稅退給林：共同那筆的花費變少，兩人都受惠', () => {
    const b = book([e({ jpy: 10000, refund: { jpy: 1000, to: '林', status: 'pending' } })]);
    const all = settleBook(b, true);
    // 林付 2000、收回 200，淨付 1800；共同淨額 1800 各 900 → 李給林 900
    expect(all.amount).toBe(900);
    // 只算已退的：還沒退到，照原本 1000
    expect(settleBook(b, false).amount).toBe(1000);
  });
  it('byCategory 依金額由大到小', () => {
    expect(byCategory(book([e({ jpy: 1000, cat: '餐飲' }), e({ jpy: 5000, cat: '購物' })]))[0][0]).toBe('購物');
  });
});

describe('sealBook / openBook', () => {
  it('同一組密碼可以解開，資料一樣', async () => {
    const b = book([e({ jpy: 123, store: 'XEBIO' })]);
    const sealed = await sealBook(b, '1234567');
    expect(sealed.data).not.toContain('XEBIO');
    expect(await openBook(sealed, '1234567')).toEqual(b);
  });
  it('密碼錯會丟出「密碼不對」', async () => {
    const sealed = await sealBook(book([]), '1234567');
    await expect(openBook(sealed, '7654321')).rejects.toThrow('密碼不對');
  });
});

describe('品項歸屬', () => {
  it('照品項金額比例分，退稅也一樣', () => {
    const x = e({ jpy: 10000, payer: '林', lines: [{ name: 'a', jpy: 3000, owner: '林' }, { name: 'b', jpy: 7000, owner: '李' }], refund: { jpy: 1000, to: '林', status: 'done' } });
    expect(ownerParts(x)).toEqual([['林', 0.3], ['李', 0.7]]);
    const s = settleBook(book([x]));
    // 花 2000、退 200：林負擔 540、李負擔 1260
    expect(Math.round(s.share.林)).toBe(540);
    expect(Math.round(s.share.李)).toBe(1260);
    expect(Math.round(s.refundOf.林)).toBe(60);
    expect(Math.round(s.refundOf.李)).toBe(140);
    expect(s.got.林).toBe(200);
  });
  it('沒標歸屬的品項跟整筆的 owner', () => {
    const x = e({ owner: '共同', lines: [{ name: 'a', jpy: 1000, owner: '林' }, { name: 'b', jpy: 1000 }] });
    expect(ownerParts(x)).toEqual([['林', 0.5], ['共同', 0.5]]);
  });
});

