// 把私人 repo 裡的帳本明文加密成網站用的檔案（跟網頁解密用同一份程式）
// 用法：BOOK_PASSWORD=xxxx npx vite-node scripts/seal-book.ts <明文.json> <輸出.enc.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { openBook, sealBook, type Book } from '../src/book';

const [src, out] = process.argv.slice(2);
const pw = process.env.BOOK_PASSWORD;
if (!src || !out || !pw) throw new Error('用法：BOOK_PASSWORD=xxxx npx vite-node scripts/seal-book.ts <明文.json> <輸出.enc.json>');
const book = JSON.parse(readFileSync(src, 'utf8')) as Book;
const sealed = await sealBook(book, pw);
// 存檔前先用同一組密碼解開一次，確認沒問題
const back = await openBook(sealed, pw);
if (JSON.stringify(back) !== JSON.stringify(book)) throw new Error('加密後解不回來，不寫檔');
writeFileSync(out, JSON.stringify(sealed) + '\n');
console.log(`已加密 ${book.entries.length} 筆 → ${out}`);
