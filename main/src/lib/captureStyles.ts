/**
 * html2canvas renders a *copy* of the page inside a hidden iframe. In the Vite
 * dev server all CSS lives in <style> tags, which are copied with the page.
 * In a production build the CSS is an external <link rel="stylesheet"> file that
 * the iframe has to (re)load on its own, and depending on the host (caching,
 * CDN, async-CSS optimisers, CSP, library version) the capture can be taken
 * without it. The result is a document preview with no Tailwind styling at all.
 *
 * This helper makes the capture independent of that: it copies every rule of
 * every stylesheet that is active in the real page into a <style> element in the
 * cloned document, so the styles are guaranteed to be there when html2canvas
 * paints. Use it as the `onclone` option (or call it from your own onclone).
 */
async function readSheetCss(sheet: CSSStyleSheet): Promise<string> {
  try {
    return Array.from(sheet.cssRules).map((rule) => rule.cssText).join('\n');
  } catch {
    // Cross-origin stylesheet (e.g. served from a CDN): rules are not readable,
    // so download the CSS text instead.
    if (!sheet.href) return '';
    try {
      const response = await fetch(sheet.href, { credentials: 'same-origin' });
      return response.ok ? await response.text() : '';
    } catch {
      return '';
    }
  }
}

export async function inlineStylesIntoClone(clonedDocument: Document): Promise<void> {
  const sheets = Array.from(document.styleSheets).filter((sheet) => !sheet.disabled);
  const chunks = await Promise.all(sheets.map(readSheetCss));
  const css = chunks.filter(Boolean).join('\n');
  if (!css) return;

  const style = clonedDocument.createElement('style');
  style.setAttribute('data-sk-capture-styles', 'true');
  style.textContent = css;
  // Appended last so these rules apply with the same cascade order as the page.
  (clonedDocument.head ?? clonedDocument.documentElement).appendChild(style);
}