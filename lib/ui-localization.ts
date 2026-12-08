import type { AppLanguage } from "./app-language.ts";
import { localizedSource } from "./localized-source.ts";

export type UiTranslator = (value: string, language: AppLanguage) => string;
const attributes = ["aria-label", "aria-description", "aria-valuetext", "placeholder", "data-placeholder", "title", "alt"];
const excluded = "script, style, code, pre, [data-no-translate], [translate='no']";
const editableContent = "[contenteditable], textarea";

function withinScope(element: Element, selector: string, scope?: Element) {
  const ancestor = element.closest(selector);
  return Boolean(ancestor && (!scope || (ancestor !== scope && scope.contains(ancestor))));
}

// Keep each node's source, including nodes detached by cached routes or portals.
// Never replace text nodes: React still owns their identity and event handlers.
export function createUiLocalizer(translate: UiTranslator) {
  const texts = new WeakMap<Node, { source: string; translated: string }>();
  const labels = new WeakMap<Element, Map<string, { source: string; translated: string }>>();

  function localize(root: Node, language: AppLanguage, scope?: Element) {
    if (scope && !scope.contains(root)) return;
    if (root.nodeType === 3) {
      const node = root as Text;
      if (!node.parentElement || withinScope(node.parentElement, `${excluded}, ${editableContent}`, scope)) return;
      const previous = texts.get(node);
      const source = localizedSource(node.data, previous?.source, previous?.translated);
      const translated = translate(source, language);
      texts.set(node, { source, translated });
      if (node.data !== translated) node.data = translated;
      return;
    }
    if (root.nodeType !== 1) return;
    const element = root as Element;
    if (withinScope(element, excluded, scope) || (element.parentElement && withinScope(element.parentElement, editableContent, scope))) return;
    let sources = labels.get(element);
    if (!sources) { sources = new Map(); labels.set(element, sources); }
    for (const attribute of attributes) {
      const current = element.getAttribute(attribute);
      if (current === null) { sources.delete(attribute); continue; }
      const previous = sources.get(attribute);
      const source = localizedSource(current, previous?.source, previous?.translated);
      const translated = translate(source, language);
      sources.set(attribute, { source, translated });
      if (current !== translated) element.setAttribute(attribute, translated);
    }
    // Localize field labels and placeholders while preserving editable values,
    // including textarea defaults and disabled rich text content.
    if (!element.matches(editableContent)) for (const child of element.childNodes) localize(child, language, scope);
  }

  function observe(document: Document, language: AppLanguage, scope?: Element) {
    const root = scope ?? document.body;
    localize(root, language, scope);
    if (!scope && document.querySelector("title")) localize(document.querySelector("title")!, language);
    const observer = new document.defaultView!.MutationObserver(mutations => {
      for (const mutation of mutations) {
        if (mutation.type === "characterData" || mutation.type === "attributes") localize(mutation.target, language, scope);
        for (const node of mutation.addedNodes) localize(node, language, scope);
      }
    });
    // English also needs observation: cached pages and menus can be reattached
    // with Chinese text after the initial language-switch restoration pass.
    observer.observe(root, { childList: true, characterData: true, attributes: true, attributeFilter: attributes, subtree: true });
    if (!scope) observer.observe(document.head, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }

  return { localize, observe };
}
