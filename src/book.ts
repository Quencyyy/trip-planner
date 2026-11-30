// 帳本：旅行結束後整理的總帳。資料加密後放在網站上，輸入密碼才在這台解開來看。
// 密碼只能擋一般人，懂技術的人可以把加密檔下載回去慢慢猜，所以不要放個資。

import { h } from './dom';

export type Who = '林' | '李';
export type Owner = '共同' | Who;
export const PEOPLE: Who[] = ['林', '李'];

export interface BookEntry {
  id: string;
  date: string; // 2026-11-26
  store: string;
  item: string;
  jpy?: number; // 日圓金額（含稅）；刷卡明細只有台幣時可以不填
  twd?: number; // 刷卡帳單上實際扣的台幣；沒有就用日圓×匯率換算
  payer: Who; // 誰付的錢
  owner: Owner; // 這筆算誰的（交通各付各，記成付款人自己）
  cat: string; // 購物、餐飲、交通、住宿、門票、其他
  refund?: { jpy: number; to: Who; status: 'pending' | 'done' }; // 退稅：退多少、退給誰
  note?: string;
}
export interface Book {
  title: string;
  rate: number; // 現金換算用的固定匯率（¥1 = NT$）
  updated: string;
  entries: BookEntry[];
}

/** 這筆實際花了多少台幣 */
export const entryTwd = (e: BookEntry, rate: number): number => e.twd ?? Math.round((e.jpy ?? 0) * rate);
/** 退稅退回多少台幣 */
export const refundTwd = (e: BookEntry, rate: number): number => (e.refund ? Math.round(e.refund.jpy * rate) : 0);

export interface BookSettlement {
  paid: Record<Who, number>; // 實際付出
  got: Record<Who, number>; // 收到的退稅
  share: Record<Who, number>; // 應該負擔
  balance: Record<Who, number>; // 正數＝多付了，對方要還
  from: Who | null; // 誰要給錢
  to: Who | null;
  amount: number; // 要給多少（整數台幣）
}

/**
 * 結算：付款人付出的算給付款人；歸屬「共同」的兩人各一半，歸屬個人的算那個人。
 * 退稅退給誰就算誰收到，同時把那筆的花費照歸屬扣回去。withPending=false 時只算已經退到的。
 */
export function settleBook(book: Book, withPending = true): BookSettlement {
  const z = (): Record<Who, number> => ({ 林: 0, 李: 0 });
  const paid = z();
  const got = z();
  const share = z();
  const charge = (owner: Owner, amt: number) => {
    if (owner === '共同') for (const p of PEOPLE) share[p] += amt / 2;
    else share[owner] += amt;
  };
  for (const e of book.entries) {
    const amt = entryTwd(e, book.rate);
    paid[e.payer] += amt;
    charge(e.owner, amt);
    if (e.refund && (withPending || e.refund.status === 'done')) {
      const r = refundTwd(e, book.rate);
      got[e.refund.to] += r;
      charge(e.owner, -r);
    }
  }
  const balance = z();
  for (const p of PEOPLE) balance[p] = paid[p] - got[p] - share[p];
  const amount = Math.round(Math.abs(balance.林));
  const from = amount === 0 ? null : balance.林 > 0 ? '李' : '林';
  const to = from === null ? null : from === '李' ? '林' : '李';
  return { paid, got, share, balance, from, to, amount };
}

/** 各類別花費（台幣，未扣退稅） */
export function byCategory(book: Book): [string, number][] {
  const m = new Map<string, number>();
  for (const e of book.entries) m.set(e.cat, (m.get(e.cat) ?? 0) + entryTwd(e, book.rate));
  return [...m].sort((a, b) => b[1] - a[1]);
}

/* ---------- 加密：PBKDF2 + AES-GCM（瀏覽器內建 WebCrypto） ---------- */

export interface Sealed {
  v: 1;
  iter: number;
  salt: string;
  iv: string;
  data: string;
}
const ITER = 600_000;
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iter: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function sealBook(book: Book, password: string): Promise<Sealed> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITER);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(book))));
  return { v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(data) };
}

/** 密碼錯會丟出錯誤 */
export async function openBook(sealed: Sealed, password: string): Promise<Book> {
  const key = await deriveKey(password, unb64(sealed.salt), sealed.iter);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv) }, key, unb64(sealed.data));
    return JSON.parse(new TextDecoder().decode(plain)) as Book;
  } catch {
    throw new Error('密碼不對');
  }
}

/* ---------- 畫面 ---------- */

const PW_KEY = (tripId: string) => `trip-planner:book:${tripId}`;
function loadPw(tripId: string): string {
  try {
    return localStorage.getItem(PW_KEY(tripId)) ?? '';
  } catch {
    return '';
  }
}
function savePw(tripId: string, pw: string): void {
  try {
    if (pw) localStorage.setItem(PW_KEY(tripId), pw);
    else localStorage.removeItem(PW_KEY(tripId));
  } catch {
    /* 存不了就每次輸入 */
  }
}

const nt = (n: number) => `NT$${Math.round(n).toLocaleString('en-US')}`;
const yen = (n: number) => `¥${n.toLocaleString('en-US')}`;
const fmtDay = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

function unlockedView(book: Book, tripId: string, rerender: () => void): HTMLElement {
  let filter: Owner | '全部' = '全部';
  let day = ''; // 空字串＝全部天數
  const days = [...new Set(book.entries.map((e) => e.date))].sort();
  const wrap = h('div', { class: 'days book' });
  const draw = () => {
    const st = settleBook(book, true);
    const now = settleBook(book, false);
    const pending = book.entries.filter((e) => e.refund?.status === 'pending');
    const list = book.entries.filter((e) => (filter === '全部' || e.owner === filter) && (!day || e.date === day)).sort((a, b) => a.date.localeCompare(b.date));
    const listSum = list.reduce((s, e) => s + entryTwd(e, book.rate), 0);
    const total = book.entries.reduce((s, e) => s + entryTwd(e, book.rate), 0);
    const ownerSum = (o: Owner) => book.entries.filter((e) => e.owner === o).reduce((s, e) => s + entryTwd(e, book.rate), 0);
    wrap.replaceChildren(
      h(
        'section',
        { class: 'card book-settle' },
        h('div', { class: 'money-label' }, '結算（含還沒退的退稅）'),
        st.from ? h('div', { class: 'book-who' }, h('b', {}, st.from), ' 要給 ', h('b', {}, st.to!), h('span', { class: 'money-big' }, nt(st.amount))) : h('div', { class: 'book-who' }, '兩人剛好打平'),
        pending.length
          ? h('p', { class: 'book-note' }, `還有 ${pending.length} 筆退稅沒退到；只算已退的話：`, now.from ? `${now.from} 給 ${now.to} ${nt(now.amount)}` : '打平')
          : null,
        h(
          'table',
          { class: 'book-tbl' },
          h('thead', {}, h('tr', {}, h('th', {}, ''), ...PEOPLE.map((p) => h('th', {}, p)))),
          h(
            'tbody',
            {},
            h('tr', {}, h('td', {}, '實際付出'), ...PEOPLE.map((p) => h('td', {}, nt(st.paid[p])))),
            h('tr', {}, h('td', {}, '收到退稅'), ...PEOPLE.map((p) => h('td', {}, nt(st.got[p])))),
            h('tr', {}, h('td', {}, '應該負擔'), ...PEOPLE.map((p) => h('td', {}, nt(st.share[p])))),
          ),
        ),
      ),
      h(
        'section',
        { class: 'card book-sum' },
        h('div', { class: 'book-sum-row' }, h('span', {}, '總花費'), h('b', {}, nt(total))),
        h('div', { class: 'book-sum-row' }, h('span', {}, '共同'), h('b', {}, nt(ownerSum('共同')))),
        ...PEOPLE.map((p) => h('div', { class: 'book-sum-row' }, h('span', {}, `${p}個人`), h('b', {}, nt(ownerSum(p))))),
        h('div', { class: 'book-cats' }, byCategory(book).map(([c, n]) => h('span', { class: 'chip' }, `${c} ${nt(n)}`))),
      ),
      h(
        'nav',
        { class: 'day-strip store-strip', 'aria-label': '篩選歸屬' },
        (['全部', '共同', ...PEOPLE] as const).map((o, i) =>
          h('button', { type: 'button', class: `day-pick c${i % 5}${o === filter ? ' on' : ''}`, onclick: () => ((filter = o), draw()) }, h('span', { class: 'pick-n' }, o)),
        ),
      ),
      h(
        'nav',
        { class: 'day-strip store-strip', 'aria-label': '篩選日期' },
        ['', ...days].map((d, i) =>
          h('button', { type: 'button', class: `day-pick c${i % 5}${d === day ? ' on' : ''}`, onclick: () => ((day = d), draw()) }, h('span', { class: 'pick-n' }, d ? fmtDay(d) : '全部天')),
        ),
      ),
      h('p', { class: 'book-note' }, `${list.length} 筆，合計 ${nt(listSum)}`),
      list.length
        ? h(
            'ol',
            { class: 'book-list' },
            list.map((e) =>
              h(
                'li',
                { class: 'card book-row' },
                h('div', { class: 'book-row-head' }, h('span', { class: 'book-date' }, fmtDay(e.date)), h('b', {}, e.store), h('span', { class: 'book-amt' }, nt(entryTwd(e, book.rate)))),
                h('div', { class: 'book-row-sub' }, [e.item, e.jpy != null ? yen(e.jpy) + (e.twd == null ? '（匯率換算）' : '') : ''].filter(Boolean).join(' · ')),
                h(
                  'div',
                  { class: 'book-chips' },
                  h('span', { class: 'chip' }, `${e.payer}付`),
                  h('span', { class: `chip own-${e.owner === '共同' ? 'both' : 'one'}` }, `算${e.owner}`),
                  h('span', { class: 'chip' }, e.cat),
                  e.refund ? h('span', { class: `chip refund-${e.refund.status}` }, `退稅 ${yen(e.refund.jpy)}→${e.refund.to}${e.refund.status === 'done' ? ' ✓' : '（待退）'}`) : null,
                ),
                e.note ? h('p', { class: 'book-note' }, e.note) : null,
              ),
            ),
          )
        : h('p', { class: 'empty' }, '這個分類還沒有資料。'),
      h(
        'p',
        { class: 'g-foot' },
        `匯率 ¥1 = NT$${book.rate}（現金用）；刷卡用帳單實際台幣。整理於 ${book.updated}。 `,
        h('button', { type: 'button', class: 'link', onclick: () => (savePw(tripId, ''), rerender()) }, '鎖上這台'),
      ),
    );
  };
  draw();
  return wrap;
}

/** 帳本分頁：先要密碼，對了就記在這台，下次直接打開 */
export function bookView(sealed: Sealed, tripId: string): HTMLElement {
  const root = h('div', { class: 'days' });
  const show = async () => {
    const saved = loadPw(tripId);
    if (saved) {
      try {
        root.replaceChildren(unlockedView(await openBook(sealed, saved), tripId, show));
        return;
      } catch {
        savePw(tripId, ''); // 密碼換過了
      }
    }
    const input = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', id: 'book-pw', placeholder: '輸入密碼' });
    const msg = h('p', { class: 'book-err', role: 'alert' });
    const btn = h('button', { type: 'submit', class: 'primary' }, '解鎖');
    const form = h('form', { class: 'card book-lock' }, h('label', { for: 'book-pw' }, '🔒 帳本要密碼才能看'), input, btn, msg);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      btn.disabled = true;
      msg.textContent = '解鎖中…';
      try {
        const book = await openBook(sealed, input.value);
        savePw(tripId, input.value);
        root.replaceChildren(unlockedView(book, tripId, show));
      } catch (e) {
        msg.textContent = e instanceof Error ? e.message : String(e);
        btn.disabled = false;
      }
    });
    root.replaceChildren(form);
  };
  void show();
  return root;
}
