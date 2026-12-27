// A small Markdown reader for specs, plans and pull request text. It returns plain data, and the page
// builds elements from it with textContent only, so nothing an agent wrote can run in the browser.

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(~~[^~\n]+?~~)|(\*[^*\s][^*\n]*?\*)|(\[[^\]\n]+\]\([^)\s]+\))/g;

export function inline(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ t: 'text', text: text.slice(last, m.index) });
    const s = m[0];
    if (m[1]) out.push({ t: 'code', text: s.slice(1, -1) });
    else if (m[2]) out.push({ t: 'b', kids: inline(s.slice(2, -2)) });
    else if (m[3]) out.push({ t: 's', kids: inline(s.slice(2, -2)) });
    else if (m[4]) out.push({ t: 'i', kids: inline(s.slice(1, -1)) });
    else { const [, label, href] = s.match(/^\[([^\]]+)\]\(([^)]+)\)$/); out.push({ t: 'a', kids: inline(label), href }); }
    last = m.index + s.length;
  }
  if (last < text.length) out.push({ t: 'text', text: text.slice(last) });
  return out;
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|'));
const isRule = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes('-');
const starts = (line) => /^(#{1,6}\s|```|>|\s*([-*+]|\d+[.)])\s)/.test(line) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line);

function list(lines) {
  const root = { ordered: /\d/.test(lines[0].match(LIST)[2]), items: [] };
  const stack = [{ indent: lines[0].match(LIST)[1].length, list: root }];
  for (const line of lines) {
    const m = line.match(LIST);
    if (!m) { const item = stack.at(-1).list.items.at(-1); item.text += ` ${line.trim()}`; continue; }
    const indent = m[1].length;
    while (stack.length > 1 && indent < stack.at(-1).indent) stack.pop();
    if (indent > stack.at(-1).indent + 1) {
      const parent = stack.at(-1).list.items.at(-1);
      parent.sub = { ordered: /\d/.test(m[2]), items: [] };
      stack.push({ indent, list: parent.sub });
    }
    const box = m[3].match(/^\[([ xX])\]\s+(.*)$/);
    stack.at(-1).list.items.push({ text: box ? box[2] : m[3], checked: box ? box[1] !== ' ' : null });
  }
  const finish = (l) => ({ t: 'list', ordered: l.ordered, items: l.items.map((i) => ({ inline: inline(i.text), checked: i.checked, sub: i.sub ? finish(i.sub) : null })) });
  return finish(root);
}

export function parse(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const fence = line.match(/^\s*```/);
    if (fence) {
      const body = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) body.push(lines[i]);
      blocks.push({ t: 'code', text: body.join('\n') });
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*$/);
    if (h) { blocks.push({ t: 'h', level: h[1].length, inline: inline(h[2]) }); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push({ t: 'hr' }); continue; }
    if (line.includes('|') && i + 1 < lines.length && isRule(lines[i + 1])) {
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cells(lines[i]));
      i--;
      blocks.push({ t: 'table', head: head.map(inline), rows: rows.map((r) => head.map((_, k) => inline(r[k] ?? ''))) });
      continue;
    }
    if (line.startsWith('>')) {
      const body = [];
      for (; i < lines.length && lines[i].startsWith('>'); i++) body.push(lines[i].replace(/^>\s?/, ''));
      i--;
      blocks.push({ t: 'quote', blocks: parse(body.join('\n')) });
      continue;
    }
    if (LIST.test(line)) {
      const body = [];
      for (; i < lines.length && lines[i].trim() && (LIST.test(lines[i]) || /^\s+\S/.test(lines[i])); i++) body.push(lines[i]);
      i--;
      blocks.push(list(body));
      continue;
    }
    const para = [line.trim()];
    for (; i + 1 < lines.length && lines[i + 1].trim() && !starts(lines[i + 1]) && !(lines[i + 1].includes('|') && i + 2 < lines.length && isRule(lines[i + 2])); i++) para.push(lines[i + 1].trim());
    blocks.push({ t: 'p', inline: inline(para.join(' ')) });
  }
  return blocks;
}
