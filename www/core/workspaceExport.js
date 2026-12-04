import { getLatestCutWeight } from './curingMath.js';
import { supabase } from './supabaseClient.js';

const workbookType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const column = (values, headers) => headers.map((header, i) => ({
  wch: Math.min(42, Math.max(String(header).length + 2, ...values.slice(0, 100).map(row => String(row[i] ?? '').length + 1))),
}));

async function readAll(table, userId) {
  const rows = [];
  const limit = 500;
  let cursor;
  while (true) {
    let query = supabase.from(table).select('*').eq('user_id', userId).order('id').limit(limit);
    if (cursor) query = query.gt('id', cursor);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...data);
    if (data.length < limit) return rows;
    cursor = data.at(-1).id;
  }
}

export function makeWorkspaceWorkbook(xlsx, cuts, logs) {
  const names = new Map(cuts.map(cut => [cut.id, cut.name]));
  const logsByCut = new Map();
  for (const log of logs) {
    if (!logsByCut.has(log.cut_id)) logsByCut.set(log.cut_id, []);
    logsByCut.get(log.cut_id).push(log);
  }
  const gramValue = value => Number(value) > 0 ? Number(value) : null;
  const chamberNames = { fridge: 'EQ Fridge', curing: 'Curing Chamber', fermentation: 'Fermentation Chamber' };
  const cutHeaders = [
    'Cut ID', 'Cut name', 'Chamber', 'Status', 'Start date', 'Target date', 'Completed at (UTC)',
    'Starting weight (g)', 'Latest weight (g)', 'Weight change', 'Notes',
  ];
  const cutRows = cuts.map(cut => {
    const starting = gramValue(cut.start_weight_g);
    const latest = gramValue(getLatestCutWeight(cut, logsByCut.get(cut.id) || []));
    return [
      cut.id, cut.name, chamberNames[cut.zone] || cut.zone, cut.status, cut.start_date, cut.ready_date,
      cut.completed_at, starting, latest, starting && latest ? (latest - starting) / starting : null, cut.notes,
    ];
  });
  const logHeaders = ['Log ID', 'Cut ID', 'Cut name', 'Logged date', 'Weight (g)', 'Note'];
  const logRows = [...logs].sort((a, b) => String(a.logged_date).localeCompare(String(b.logged_date)))
    .map(log => [log.id, log.cut_id, names.get(log.cut_id) || '', log.logged_date, gramValue(log.weight_g), log.note]);
  const workbook = xlsx.utils.book_new();
  for (const [label, headers, rows] of [['Cuts', cutHeaders, cutRows], ['Weight History', logHeaders, logRows]]) {
    const sheet = xlsx.utils.aoa_to_sheet([headers, ...rows]);
    sheet['!cols'] = column(rows, headers);
    sheet['!autofilter'] = { ref: sheet['!ref'] };
    if (label === 'Cuts') {
      for (let i = 2; i <= rows.length + 1; i += 1) {
        if (sheet[`J${i}`]) sheet[`J${i}`].z = '0.0%';
      }
    }
    xlsx.utils.book_append_sheet(workbook, sheet, label);
  }
  return workbook;
}

export async function exportWorkspace(userId) {
  const native = window.Capacitor?.isNativePlatform?.() === true;
  const files = window.Capacitor?.Plugins?.ChamberFiles;
  if (native && typeof files?.saveWorkbook !== 'function') {
    throw new Error('Update the Android app to save an Excel file, or export from a web browser.');
  }
  const [xlsx, cuts, logs] = await Promise.all([
    import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs'),
    readAll('cuts', userId),
    readAll('weight_logs', userId),
  ]);
  const { data } = await supabase.auth.getSession();
  if (data.session?.user?.id !== userId) throw new Error('The active account changed during export.');
  const workbook = makeWorkspaceWorkbook(xlsx, cuts, logs);
  const buffer = xlsx.write(workbook, { bookType: 'xlsx', type: native ? 'base64' : 'array', compression: true });
  const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '-');
  const name = `curing-chamber-${stamp}Z.xlsx`;
  if (native) {
    const result = await files.saveWorkbook({ name, base64: buffer });
    return result.saved ? 'Workbook saved.' : 'Save canceled.';
  }
  const url = URL.createObjectURL(new Blob([buffer], { type: workbookType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'Workbook download requested.';
}
