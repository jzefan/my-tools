function scaleOf(element: HTMLElement): number {
  let scale = 1;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const zoom = Number.parseFloat(getComputedStyle(node).zoom);
    if (Number.isFinite(zoom) && zoom > 0 && zoom !== 1) scale *= zoom;
  }
  return scale || 1;
}

function topOf(element: HTMLElement, scale: number): number {
  return element.getBoundingClientRect().top / scale;
}

function bottomOf(element: HTMLElement, scale: number): number {
  return element.getBoundingClientRect().bottom / scale;
}

function contentLimit(section: HTMLElement, article: HTMLElement): number | null {
  const minHeight = Number.parseFloat(getComputedStyle(section).minHeight);
  if (!Number.isFinite(minHeight) || minHeight <= 0) return null;
  const scale = scaleOf(section);
  const sectionHeight = section.getBoundingClientRect().height / scale;
  if (sectionHeight <= minHeight + 2) return null;
  const limit = minHeight - (sectionHeight - article.getBoundingClientRect().height / scale);
  return limit > 80 ? limit : null;
}

function cellAt(row: HTMLTableRowElement, column: number): HTMLTableCellElement | null {
  let cursor = 0;
  for (const cell of [...row.cells]) {
    if (cursor === column) return cell;
    cursor += cell.colSpan || 1;
  }
  return null;
}

function cutRowSpans(table: HTMLTableElement, keep: number): void {
  const rows = [...table.rows];
  const covered = rows.map(() => new Set<number>());
  const spans: Array<{ row: number; col: number; rowSpan: number; cell: HTMLTableCellElement }> = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    let column = 0;
    for (const cell of [...rows[rowIndex].cells]) {
      while (covered[rowIndex].has(column)) column += 1;
      if (cell.style.display === 'none') {
        column += cell.colSpan || 1;
        continue;
      }
      const rowSpan = cell.rowSpan || 1;
      const colSpan = cell.colSpan || 1;
      spans.push({ row: rowIndex, col: column, rowSpan, cell });
      for (let next = rowIndex; next < rowIndex + rowSpan && next < rows.length; next += 1) {
        for (let span = 0; span < colSpan; span += 1) covered[next].add(column + span);
      }
      column += colSpan;
    }
  }
  for (const span of spans) {
    if (span.row >= keep || span.row + span.rowSpan <= keep) continue;
    const remain = span.row + span.rowSpan - keep;
    span.cell.rowSpan = keep - span.row;
    const existing = cellAt(rows[keep], span.col);
    if (existing?.style.display === 'none') {
      existing.style.display = '';
      existing.rowSpan = remain;
      continue;
    }
    const cell = document.createElement('td');
    cell.rowSpan = remain;
    cell.colSpan = span.cell.colSpan || 1;
    cell.className = span.cell.className;
    cell.style.cssText = span.cell.style.cssText;
    rows[keep].insertBefore(cell, existing);
  }
}

function splitTable(table: HTMLTableElement, maxHeight: number): HTMLTableElement | null {
  const rows = [...table.rows];
  if (rows.length < 2 || maxHeight < 16) return null;
  const scale = scaleOf(table);
  const top = topOf(table, scale);
  let keep = 0;
  for (let index = 0; index < rows.length; index += 1) {
    if (bottomOf(rows[index], scale) - top > maxHeight + 1) break;
    keep = index + 1;
  }
  if (keep <= 0 || keep >= rows.length) return null;
  cutRowSpans(table, keep);
  const rest = table.cloneNode(false) as HTMLTableElement;
  const columns = table.querySelector(':scope > colgroup');
  if (columns) rest.appendChild(columns.cloneNode(true));
  const body = document.createElement('tbody');
  rest.appendChild(body);
  while (table.rows.length > keep) body.appendChild(table.rows[keep]);
  return rest;
}

function isBlankBlock(element: HTMLElement): boolean {
  if (element.querySelector('img, table, canvas')) return false;
  if (element.querySelector('svg image')) return false;
  return !(element.innerText || '').replace(/\s/g, '');
}

function continuation(section: HTMLElement): HTMLElement {
  const copy = section.cloneNode(false) as HTMLElement;
  for (const child of [...section.children]) {
    if (child.tagName === 'ARTICLE') copy.appendChild(child.cloneNode(false));
    else if (child.tagName === 'HEADER' || child.tagName === 'FOOTER') copy.appendChild(child.cloneNode(true));
  }
  if (!copy.querySelector('article')) copy.appendChild(document.createElement('article'));
  section.after(copy);
  return copy;
}

function splitOnce(section: HTMLElement): HTMLElement | null {
  const article = section.querySelector<HTMLElement>(':scope > article');
  if (!article) return null;
  const limit = contentLimit(section, article);
  if (limit == null) return null;
  const children = [...article.children] as HTMLElement[];
  if (!children.length) return null;
  const scale = scaleOf(section);
  const origin = topOf(children[0], scale);
  let last = -1;
  let table: HTMLTableElement | null = null;
  for (let index = 0; index < children.length; index += 1) {
    const edge = index + 1 < children.length ? topOf(children[index + 1], scale) : bottomOf(article, scale);
    if (edge - origin <= limit + 1) {
      last = index;
      continue;
    }
    if (children[index].tagName === 'TABLE') {
      const room = limit - (topOf(children[index], scale) - origin);
      table = splitTable(children[index] as HTMLTableElement, room);
      if (table) last = index;
    }
    if (last < 0 && index < children.length - 1) last = index;
    break;
  }
  if (last < 0) return null;
  const moving = children.slice(last + 1).filter((node) => !isBlankBlock(node));
  if (!moving.length && !table) return null;
  const next = continuation(section);
  const nextArticle = next.querySelector('article');
  if (!nextArticle) return null;
  if (table) nextArticle.appendChild(table);
  for (const node of moving) nextArticle.appendChild(node);
  return next;
}

export function splitOverflowPages(root: ParentNode, className = 'seal-page'): void {
  const pending = [...root.querySelectorAll<HTMLElement>(`section.${className}`)];
  let guard = 0;
  while (pending.length && guard < 300) {
    guard += 1;
    const next = splitOnce(pending[0]);
    if (next) pending.unshift(next);
    else pending.shift();
  }
  for (const section of [...root.querySelectorAll<HTMLElement>(`section.${className}`)]) {
    const article = section.querySelector<HTMLElement>(':scope > article');
    if (article && isBlankBlock(article)) section.remove();
  }
}

export function layoutTabLeaders(root: ParentNode): void {
  for (const mark of root.querySelectorAll<HTMLElement>('span[id^="seal-toc-"]')) {
    const paragraph = mark.closest('p');
    const leader = mark.nextElementSibling;
    if (!paragraph || !(leader instanceof HTMLElement) || paragraph.dataset.tocLeader === '1') continue;
    paragraph.dataset.tocLeader = '1';
    paragraph.classList.add('seal-toc-line');
    leader.classList.add('seal-toc-leader');
    leader.textContent = '';
  }
}

export function fitPageImages(root: ParentNode, className = 'seal-page'): void {
  for (const section of root.querySelectorAll<HTMLElement>(`section.${className}`)) {
    const article = section.querySelector(':scope > article');
    if (!article) continue;
    const minHeight = Number.parseFloat(getComputedStyle(section).minHeight);
    if (!Number.isFinite(minHeight) || minHeight <= 0) continue;
    const scale = scaleOf(section);
    const chrome = section.getBoundingClientRect().height / scale - article.getBoundingClientRect().height / scale;
    const limit = minHeight - chrome;
    const width = article.clientWidth;
    if (limit < 80 || width < 40) continue;
    for (const image of article.querySelectorAll('img')) {
      const imageHeight = image.getBoundingClientRect().height / scale;
      const imageWidth = image.getBoundingClientRect().width / scale;
      if (imageHeight <= limit - 8 && imageWidth <= width + 1) continue;
      const ratio = Math.min((limit - 8) / imageHeight, width / imageWidth, 1);
      if (!Number.isFinite(ratio) || ratio >= 1) continue;
      image.style.width = `${Math.max(1, Math.floor(imageWidth * ratio))}px`;
      image.style.height = `${Math.max(1, Math.floor(imageHeight * ratio))}px`;
      image.style.maxWidth = '100%';
    }
  }
}
