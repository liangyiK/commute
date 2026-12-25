// 行政院人事行政總處的辦公日曆 → 給網站用的假日表。只有打包時用，不用上傳。
// 來源：https://data.gov.tw/dataset/14718 。欄位是 西元日期,星期,是否放假（0 上班、2 放假）,備註
export const CALENDAR = 'https://data.gov.tw/api/v2/rest/dataset/14718';

// 同一年可能有更正版，排在後面的比較新；給 Google 行事曆用的格式不同，不要拿
export const pickFile = (list, year) => list.filter(d => new RegExp(`^${year - 1911}年`).test(d.resourceDescription || '') && !/google/i.test(d.resourceDescription)).at(-1)?.resourceDownloadUrl;
export const readText = buf => { const t = new TextDecoder().decode(buf); return t.includes('\ufffd') ? new TextDecoder('big5').decode(buf) : t }; // 有的年度是 Big5

// off 是放假的日子：國定假日、補假、調整放假。work 是補班的週末。一般週末和上班日不記，照星期幾就對
export function packDays(texts, at) {
  const off = {}, work = {}, years = Object.keys(texts).map(Number).sort();
  if (!years.length || years.some((y, i) => i && y !== years[i - 1] + 1)) throw new Error('辦公日曆的年份不連續');
  for (const y of years) {
    const seen = new Set(); let rest = 0;
    for (const line of texts[y].split(/\r?\n/)) {
      const [d, , k, note = ''] = line.split(',').map(x => x.trim()), m = /^(\d{4})(\d\d)(\d\d)$/.exec(d);
      if (!m) continue;
      if (+m[1] !== y || k !== '0' && k !== '2') throw new Error(`${y} 年的辦公日曆格式和預期不同：${line}`);
      const day = m.slice(1).join('-'), dow = new Date(day + 'T00:00:00Z').getUTCDay(), end = dow === 0 || dow === 6;
      seen.add(day);
      if (k === '2') { rest++; if (!end || note) off[day] = note || '放假' } else if (end) work[day] = note || '補班';
    }
    const days = (Date.UTC(y + 1, 0) - Date.UTC(y, 0)) / 864e5;
    if (seen.size !== days || rest < 100 || rest > 140) throw new Error(`${y} 年的辦公日曆不正常：${seen.size} 天，放假 ${rest} 天`);
  }
  return { at, from: years[0] + '-01-01', to: years.at(-1) + '-12-31', off, work };
}
