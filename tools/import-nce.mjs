#!/usr/bin/env node
// 把《新概念英语》1-4 册的 LRC 点读稿批量转换成打字记词 / 文章挑战用的 JSON。
// 用法: node tools/import-nce.mjs <源目录> [输出目录]
//   源目录: 含 NCE1/ NCE2/ NCE3/ NCE4/ 子目录，例如 wychl/nce 仓库里的 us/ 或 uk/
//   输出目录: 默认 public/dicts
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = resolve(process.argv[2] ?? join(ROOT, 'nce-source', 'us'));
const OUT = resolve(process.argv[3] ?? join(ROOT, 'public', 'dicts'));
const VERSION = 4;

const BOOKS = [
  { dir: 'NCE1', file: 'nce1.json', label: '新概念英语1册' },
  { dir: 'NCE2', file: 'nce2.json', label: '新概念英语2册' },
  { dir: 'NCE3', file: 'nce3.json', label: '新概念英语3册' },
  { dir: 'NCE4', file: 'nce4.json', label: '新概念英语4册' },
];

const TIME_TAG = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g;
const META_TAG = /\[(?:ti|al|ar|by|offset|re|ve|length):[^\]]*\]/gi;

function parseLrc(text) {
  const sentences = [];
  let title = '';
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const ti = /\[ti:([^\]]*)\]/i.exec(line);
    if (ti) title = ti[1].trim();
    const clean = line.replace(META_TAG, '').trim();
    if (!clean) continue;
    const tags = [...clean.matchAll(TIME_TAG)];
    if (tags.length === 0) continue;
    const last = tags[tags.length - 1];
    const body = clean.slice(last.index + last[0].length).trim();
    if (!body || /^Lesson\s*\d+/i.test(body)) continue;
    const cut = body.indexOf('|');
    const en = (cut < 0 ? body : body.slice(0, cut)).trim();
    const zh = cut < 0 ? '' : body.slice(cut + 1).trim();
    if (en) sentences.push([en, zh]);
  }
  return { title, sentences };
}

function titleFromFilename(name) {
  const stem = basename(name, '.lrc');
  const match = /^(?:\d+\s*&\s*\d+|\d+)[.．]\s*(.+)$/.exec(stem);
  return (match ? match[1] : stem).trim();
}

function importBook(book) {
  const dir = join(SRC, book.dir);
  if (!existsSync(dir)) return { book, skipped: true };
  const files = readdirSync(dir);
  const lrc = files
    .filter((name) => name.toLowerCase().endsWith('.lrc'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const audio = files.filter((name) => name.toLowerCase().endsWith('.mp3'));
  const withText = new Set(lrc.map((name) => basename(name, '.lrc')));
  const noText = audio.filter((name) => !withText.has(basename(name, '.mp3')));

  const articles = [];
  for (const name of lrc) {
    const { title, sentences } = parseLrc(readFileSync(join(dir, name), 'utf8'));
    if (sentences.length === 0) continue;
    articles.push({
      title: title || titleFromFilename(name),
      titleZh: '',
      sentences,
    });
  }
  if (articles.length === 0) return { book, skipped: true };

  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    join(OUT, book.file),
    JSON.stringify({ v: VERSION, book: book.label, articles }),
    'utf8',
  );
  return {
    book,
    skipped: false,
    articles: articles.length,
    sentences: articles.reduce((sum, item) => sum + item.sentences.length, 0),
    noText: noText.length,
    file: join(OUT, book.file),
  };
}

if (!existsSync(SRC)) {
  console.error(`源目录不存在: ${SRC}`);
  console.error('用法: node tools/import-nce.mjs <含 NCE1..NCE4 的目录> [输出目录]');
  process.exit(1);
}

console.log(`源目录: ${SRC}`);
let totalArticles = 0;
let totalSentences = 0;
for (const book of BOOKS) {
  const result = importBook(book);
  if (result.skipped) {
    console.log(`  ${book.label}: 跳过（没有找到 LRC）`);
    continue;
  }
  totalArticles += result.articles;
  totalSentences += result.sentences;
  console.log(
    `  ${book.label}: ${result.articles} 篇 / ${result.sentences} 句` +
      (result.noText ? `（${result.noText} 课只有音频没有文本，已跳过）` : '') +
      ` → ${result.file}`,
  );
}
console.log(`合计: ${totalArticles} 篇 / ${totalSentences} 句，版本号 v=${VERSION}`);
