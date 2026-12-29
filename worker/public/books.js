// Books are read in this browser. Only the text of each passage is uploaded.
const LIMIT = 50 * 1024 * 1024;

function* split(text) {
  text = text.split(/\s+/).join(' ').trim();
  let start = 0;
  while (start < text.length) {
    let end = start + 1150;
    if (end >= text.length) { yield text.slice(start); return; }
    const space = text.lastIndexOf(' ', end);
    if (space > start + 850) end = space;
    yield text.slice(start, end);
    start = end - 130;
  }
}

async function pdf(file) {
  const lib = await import('/vendor/pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
  const doc = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    pages.push({ location: `PDF page ${n}`, text: content.items.map(i => i.str + (i.hasEOL ? ' ' : '')).join('') });
    page.cleanup();
  }
  return pages;
}

/** DOCX is a ZIP. Read word/document.xml and use headings as section names. */
async function docx(file) {
  const bytes = new Uint8Array(await file.arrayBuffer()), view = new DataView(bytes.buffer);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw Error('This is not a valid DOCX file.');
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const nameSize = view.getUint16(at + 28, true), name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameSize));
    if (name === 'word/document.xml') {
      const local = view.getUint32(at + 42, true), size = view.getUint32(at + 20, true);
      const data = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      let stream = new Blob([bytes.subarray(data, data + size)]).stream();
      if (view.getUint16(at + 10, true) === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
      const xml = new DOMParser().parseFromString(await new Response(stream).text(), 'text/xml');
      const sections = [{ location: 'Start', text: '' }];
      for (const p of xml.getElementsByTagName('w:p')) {
        const text = [...p.getElementsByTagName('w:t')].map(t => t.textContent).join('');
        const style = p.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val') ?? '';
        if (/^(heading|title)/i.test(style) && text.trim()) sections.push({ location: `Section: ${text.trim().slice(0, 48)}`, text: '' });
        sections.at(-1).text += text + ' ';
      }
      return sections;
    }
    at += 46 + nameSize + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  throw Error('This is not a valid DOCX file.');
}

async function plain(file) {
  let location = 'Start';
  const sections = [{ location, text: '' }];
  for (const line of (await file.text()).split('\n')) {
    const heading = line.match(/^#{1,3}\s+(.+)/);
    if (heading) sections.push({ location: `Section: ${heading[1].trim().slice(0, 48)}`, text: '' });
    sections.at(-1).text += line + '\n';
  }
  return sections;
}

async function upload(file) {
  const say = text => { $('upload').textContent = text; };
  if (!file || file.size > LIMIT) throw Error('Choose a file up to 50 MB.');
  say('Reading the book…');
  const read = { pdf, docx, txt: plain, md: plain }[file.name.split('.').pop().toLowerCase()];
  if (!read) throw Error('Choose a PDF, DOCX, TXT or Markdown file.');
  const pages = await read(file);
  const parts = pages.flatMap(p => [...split(p.text)].map(passage => ({ location: p.location, passage })));
  if (!parts.length) throw Error('No selectable text found. Scanned books need text recognition (OCR) first.');
  const { id } = await api('book-start', { name: file.name, pages: pages.length });
  for (let i = 0; i < parts.length; i += 16) {
    say(`Adding ${Math.round(100 * i / parts.length)}%`);
    await api('book-parts', { book: id, parts: parts.slice(i, i + 16) });
  }
  await api('book-finish', { book: id });
  say(`Added ${file.name} (${parts.length} passages).`);
}

async function show() {
  const data = await api('settings');
  $('books').replaceChildren(...data.books.map(book => {
    const card = el('div', '', 'item'), row = el('div', '', 'row'), name = el('div', ''), remove = el('button', 'Remove');
    name.append(el('strong', book.name), el('small', ` ${book.ready ? `${book.pages} pages · ${book.passages} passages` : 'Upload not finished. Add it again.'}`));
    remove.onclick = async () => {
      if (remove.textContent === 'Remove') { remove.textContent = 'Remove this book?'; return; }
      await api('book-remove', { book: book.id }); show();
    };
    row.append(name, remove); card.append(row); return card;
  }));
  if (!data.books.length) $('books').append(el('p', 'No books yet, so no points can be deducted.'));
  $('meter').style.width = Math.min(100, 100 * data.used / data.cap) + '%';
  $('usage').textContent = (data.stopped ? 'The free limit is reached, so audio and points are paused. ' : '') + `${data.used.toLocaleString()} of ${data.cap.toLocaleString()} neurons. Audio and scoring stop at the limit and restart at 5:30 AM, so nothing is ever charged.`;
  const login = $('secret').elements.login, chosen = login.value;
  login.replaceChildren(...data.operators.map(o => el('option', o)));
  if (chosen) login.value = chosen;
  $('activity').replaceChildren(...data.activity.map(a => el('div', `${new Date(a.at).toLocaleString()} · ${a.who} · ${a.action}`)));
}

$('settings').onclick = async () => {
  $('options').showModal(); $('upload').textContent = '';
  try { await show(); } catch (e) { $('upload').textContent = e.message; }
};
$('closeOptions').onclick = () => $('options').close();
$('file').onchange = async () => {
  const file = $('file').files[0];
  $('file').disabled = true;
  try { await upload(file); } catch (e) { $('upload').textContent = e.message; }
  $('file').disabled = false; $('file').value = '';
  show().catch(() => {});
};
submit('secret', async data => {
  await api('password', data);
  $('secret').reset();
  $('upload').textContent = `Password changed for ${data.login}. That account has been signed out.`;
});
