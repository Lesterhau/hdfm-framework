#!/usr/bin/env node
import {readFile, writeFile} from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

// Strict comma-separated records, including quoted fields, doubled quotes and CRLF.
// Reject malformed input rather than interpreting a shifted column as native status.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', state = 'start';
  const finishField = () => { row.push(field); field = ''; state = 'start'; };
  const finishRow = () => { finishField(); rows.push(row); row = []; };
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (state === 'quoted') {
      if (c === '"') {
        if (text[i+1] === '"') { field += '"'; i++; }
        else state = 'closed';
      } else field += c;
      continue;
    }
    if (c === ',') { finishField(); continue; }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i+1] === '\n') i++;
      finishRow(); continue;
    }
    if (c === '"' && state === 'start') { state = 'quoted'; continue; }
    if (state === 'closed' || c === '"') throw Error('Malformed CSV quoting.');
    field += c; state = 'bare';
  }
  if (state === 'quoted') throw Error('Unterminated CSV quoted field.');
  if (row.length || field.length || state !== 'start') finishRow();
  return rows;
}

function columnRows(text, columns) {
  const [header, ...rows] = parseCsv(text);
  if (!header || !rows.length) throw Error('CSV must contain a header and data.');
  const keys = header.map(x => x.trim());
  if (new Set(keys).size !== keys.length || keys.some(x => !x)) throw Error('Duplicate or blank CSV header.');
  const indices = columns.map(key => {
    const i = keys.indexOf(key);
    if (i < 0) throw Error('Missing CSV column: ' + key);
    return i;
  });
  return rows.map((row,i) => {
    if (row.length !== keys.length) throw Error('Wrong number of fields on CSV record ' + (i+2));
    return indices.map(j => row[j].trim());
  });
}

function validName(name) {
  // Trim only the boundary; no case, spelling, synonym or Unicode match inference.
  if (!name || /[\u0000-\u001f\u007f]/.test(name)) throw Error('Blank or invalid species name.');
  return name;
}

export function plantingNames(text, csvColumn) {
  text = text.replace(/^\uFEFF/, '');
  const names = csvColumn === undefined
    ? text.replace(/(?:\r\n|\n|\r)$/, '').split(/\r\n|\n|\r/).map(s => s.trim())
    : columnRows(text, [csvColumn]).map(([name]) => name);
  if (names.length < 1 || names.length > 200) throw Error('Planting list must contain 1–200 entries.');
  return names.map(validName);
}

export function nativeStatus(planting, checklistText, source, date) {
  if (!source || source !== source.trim() || /[\u0000-\u001f\u007f]/.test(source)) throw Error('Provide a nonblank checklist name.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('Provide the checklist date as YYYY-MM-DD.');
  const time = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(time.getTime()) || time.toISOString().slice(0,10) !== date) throw Error('Invalid checklist date.');
  if (!Array.isArray(planting) || !planting.length || planting.length > 200) throw Error('Planting list must contain 1–200 entries.');
  const checklist = new Map();
  for (const [name, status] of columnRows(checklistText, ['name','native'])) {
    validName(name);
    if (!['true','false','TRUE','FALSE'].includes(status)) throw Error('Checklist status must be true or false (lowercase or uppercase) for ' + name);
    const native = status === 'true' || status === 'TRUE';
    if (checklist.has(name) && checklist.get(name) !== native) throw Error('Conflicting checklist status for ' + name);
    checklist.set(name, native);
  }
  const names = planting.map(validName);
  const unmatched = [...new Set(names.filter(name => !checklist.has(name)))];
  if (unmatched.length) throw Error('Unmatched scientific names:\n' + unmatched.map(name => '- ' + name).join('\n'));
  return {species: names.map(name => ({name, native: checklist.get(name)})), native_status_source: source + ' (' + date + ')'};
}

const usage = 'Usage: node scripts/native-status.mjs PLANTING CHECKLIST.csv OUTPUT.json CHECKLIST_NAME YYYY-MM-DD [--column CSV_COLUMN]';
export async function run(args) {
  if (args.length !== 5 && (args.length !== 7 || args[5] !== '--column' || !args[6])) throw Error(usage);
  const [planting, checklist, output, source, date] = args;
  const [plantingText, checklistText] = await Promise.all([readFile(planting,'utf8'), readFile(checklist,'utf8')]);
  const result = nativeStatus(plantingNames(plantingText, args[6]), checklistText, source, date);
  // Exclusive create: validation failures leave no potentially safe-looking partial result.
  await writeFile(output, JSON.stringify(result,null,2)+'\n', {flag:'wx'});
}
function isMain() {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
}
if (isMain()) {
  try { await run(process.argv.slice(2)); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
