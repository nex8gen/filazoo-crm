import { strToU8, unzipSync, zipSync, type Unzipped } from "fflate"

const wordNamespaces = [
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]
const contentTypesNamespace = "http://schemas.openxmlformats.org/package/2006/content-types"
const wordContentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
const xmlNamespace = "http://www.w3.org/XML/1998/namespace"
const documentPart = "word/document.xml"
const maxExpandedBytes = 128 * 1024 * 1024
const maxXmlBytes = 8 * 1024 * 1024
const unsupportedXmlCharacters = /[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u

const paragraphMarkers = new Set([
  "pPr", "bookmarkStart", "bookmarkEnd", "commentRangeStart", "commentRangeEnd", "proofErr",
])
const runMarkers = new Set(["rPr", "lastRenderedPageBreak", "commentReference"])
const protectedContainers = new Set(["sdt", "ins", "del", "moveFrom", "moveTo", "customXml"])

type TextSpan = { element: Element; text: string }

export type EditableDocxParagraph = {
  readonly element: Element
  readonly text: string
  readonly editable: boolean
  readonly inTable: boolean
}

export type EditableDocx = {
  readonly original: Uint8Array
  readonly parts: Unzipped
  readonly xml: XMLDocument
  readonly namespace: string
  readonly paragraphs: readonly EditableDocxParagraph[]
}

function parseXml(bytes: Uint8Array) {
  if (bytes.byteLength > maxXmlBytes) throw new Error("This Word document is too large to edit here.")
  const encoding = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x3c && bytes[1] === 0)
    ? "utf-16le"
    : (bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1] === 0x3c)
      ? "utf-16be"
      : "utf-8"
  const xml = new DOMParser().parseFromString(new TextDecoder(encoding, { fatal: true }).decode(bytes), "application/xml")
  if (xml.doctype || xml.getElementsByTagNameNS("*", "parsererror").length) {
    throw new Error("This Word document contains invalid XML.")
  }
  return xml
}

function isWord(element: Element | null, namespace: string, name: string) {
  return element?.namespaceURI === namespace && element.localName === name
}

function hasWordAncestor(element: Element, namespace: string, name: string) {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (isWord(parent, namespace, name)) return true
  }
  return false
}

function bodyParagraphs(body: Element, namespace: string) {
  return Array.from(body.getElementsByTagNameNS(namespace, "p")).filter((paragraph) => (
    !hasWordAncestor(paragraph, namespace, "p") && !hasWordAncestor(paragraph, namespace, "txbxContent")
  ))
}

function controlText(element: Element, namespace: string) {
  if (isWord(element, namespace, "tab")) return "\t"
  if (isWord(element, namespace, "cr")) return "\n"
  if (isWord(element, namespace, "br")) {
    const type = element.getAttributeNS(namespace, "type")
    if ((!type || type === "textWrapping") && !element.hasAttributeNS(namespace, "clear")) return "\n"
  }
  return null
}

function editableSpans(paragraph: Element, namespace: string) {
  const spans: TextSpan[] = []
  for (const item of paragraph.children) {
    if (item.namespaceURI === namespace && paragraphMarkers.has(item.localName)) continue
    if (!isWord(item, namespace, "r")) return null
    for (const element of item.children) {
      if (element.namespaceURI === namespace && runMarkers.has(element.localName)) continue
      const text = isWord(element, namespace, "t") ? element.textContent ?? "" : controlText(element, namespace)
      if (text === null) return null
      spans.push({ element, text })
    }
  }
  return spans
}

function inspectParagraphs(body: Element, namespace: string) {
  let fieldDepth = 0
  return bodyParagraphs(body, namespace).map((element): EditableDocxParagraph => {
    const spans = editableSpans(element, namespace)
    let editable = spans !== null && fieldDepth === 0
    for (let parent = element.parentElement; parent && parent !== body; parent = parent.parentElement) {
      if ((parent.namespaceURI === namespace && protectedContainers.has(parent.localName)) || parent.localName === "AlternateContent") {
        editable = false
      }
    }
    let text = ""
    if (spans) {
      text = spans.map((span) => span.text).join("")
    } else {
      for (const child of element.getElementsByTagNameNS(namespace, "*")) {
        let owner = child.parentElement
        while (owner && !isWord(owner, namespace, "p")) owner = owner.parentElement
        if (owner !== element) continue
        if (child.localName === "fldChar") {
          const type = child.getAttributeNS(namespace, "fldCharType")
          if (type === "begin") fieldDepth++
          if (type === "end") fieldDepth = Math.max(0, fieldDepth - 1)
        }
        text += child.localName === "t" ? child.textContent ?? "" : controlText(child, namespace) ?? ""
      }
    }
    return { element, text, editable, inTable: hasWordAncestor(element, namespace, "tc") }
  })
}

export function readDocx(bytes: Uint8Array): EditableDocx {
  let expandedBytes = 0
  const names = new Set<string>()
  let parts: Unzipped
  try {
    parts = unzipSync(bytes, {
      filter({ name, originalSize }) {
        expandedBytes += originalSize
        if (names.has(name) || name.split("/").some((part) => part === ".." || part === "__proto__")) {
          throw new Error("This Word document contains invalid package paths.")
        }
        names.add(name)
        if (expandedBytes > maxExpandedBytes || names.size > 10_000) {
          throw new Error("This Word document is too large to edit here.")
        }
        if (name.toLowerCase().startsWith("_xmlsignatures/")) {
          throw new Error("This Word document has a digital signature.")
        }
        return true
      },
    })
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("This Word document")) throw error
    throw new Error("This Word document could not be opened. It may be encrypted or damaged.")
  }

  if (!parts[documentPart] || !parts["[Content_Types].xml"]) {
    throw new Error("This file is missing the main Word document.")
  }
  const types = parseXml(parts["[Content_Types].xml"])
  const isDocument = Array.from(types.getElementsByTagNameNS(contentTypesNamespace, "Override")).some((part) => (
    part.getAttribute("PartName") === `/${documentPart}` && part.getAttribute("ContentType") === wordContentType
  ))
  if (!isDocument) throw new Error("This file must be a Word document saved as .docx.")

  const xml = parseXml(parts[documentPart])
  const namespace = xml.documentElement.namespaceURI ?? ""
  const body = Array.from(xml.documentElement.children).find((element) => isWord(element, namespace, "body"))
  if (!wordNamespaces.includes(namespace) || xml.documentElement.localName !== "document" || !body) {
    throw new Error("This file is missing the main Word document.")
  }
  if (parts["word/settings.xml"]) {
    const settings = parseXml(parts["word/settings.xml"])
    const protectedDocument = Array.from(settings.getElementsByTagNameNS(namespace, "documentProtection")).some((element) => (
      ["1", "true", "on"].includes(element.getAttributeNS(namespace, "enforcement") ?? "")
    ))
    if (protectedDocument) throw new Error("This Word document has editing restrictions.")
  }

  return { original: bytes, parts, xml, namespace, paragraphs: inspectParagraphs(body, namespace) }
}

function createWordElement(owner: Element, name: string) {
  return owner.ownerDocument.createElementNS(owner.namespaceURI, owner.prefix ? `${owner.prefix}:${name}` : name)
}

function setWordText(element: Element, text: string) {
  element.textContent = text
  if (/^\s|\s$/.test(text)) element.setAttributeNS(xmlNamespace, "xml:space", "preserve")
}

function wordRunContent(run: Element, text: string) {
  const fragment = run.ownerDocument.createDocumentFragment()
  for (const part of text.split(/(\t|\n)/)) {
    if (!part) continue
    const name = part === "\t" ? "tab" : part === "\n" ? "br" : "t"
    const element = createWordElement(run, name)
    if (name === "t") setWordText(element, part)
    fragment.append(element)
  }
  return fragment
}

function appendRunText(paragraph: Element, text: string) {
  const run = Array.from(paragraph.children).find((child) => isWord(child, paragraph.namespaceURI ?? "", "r"))
    ?? paragraph.appendChild(createWordElement(paragraph, "r"))
  run.append(wordRunContent(run, text))
}

function changedRange(before: string, after: string) {
  const original = Array.from(before)
  const updated = Array.from(after)
  let prefix = 0
  while (prefix < original.length && prefix < updated.length && original[prefix] === updated[prefix]) prefix++
  let beforeEnd = original.length
  let afterEnd = updated.length
  while (beforeEnd > prefix && afterEnd > prefix && original[beforeEnd - 1] === updated[afterEnd - 1]) {
    beforeEnd--
    afterEnd--
  }
  return {
    start: original.slice(0, prefix).join("").length,
    end: original.slice(0, beforeEnd).join("").length,
    inserted: updated.slice(prefix, afterEnd).join(""),
  }
}

export function editDocxParagraph(paragraph: EditableDocxParagraph, value: string): EditableDocxParagraph {
  const text = value.replace(/\r\n?/g, "\n")
  if (!paragraph.editable || paragraph.text === text) return paragraph
  const element = paragraph.element.cloneNode(true) as Element
  const spans = editableSpans(element, element.namespaceURI ?? "") ?? []
  if (!spans.length) {
    appendRunText(element, text)
    return { ...paragraph, element, text }
  }

  // Each textarea update changes one range. Keep the text outside that range in its original runs.
  const change = changedRange(paragraph.text, text)
  let offset = 0
  let inserted = false
  spans.forEach((span, index) => {
    const start = offset
    offset += span.text.length
    const anchor = !inserted && (offset > change.start || index === spans.length - 1)
    if (!anchor && (offset <= change.start || start >= change.end)) return
    const prefix = span.text.slice(0, Math.max(0, change.start - start))
    const suffix = span.text.slice(Math.max(0, change.end - start))
    const insertion = anchor ? change.inserted : ""
    inserted ||= anchor
    const nextText = prefix + insertion + suffix
    if (nextText === span.text) return
    if (span.element.localName === "t" && !/[\n\t]/.test(nextText)) {
      setWordText(span.element, nextText)
    } else if (span.element.localName !== "t" && (prefix || suffix)) {
      const content = wordRunContent(span.element.parentElement!, insertion)
      if (prefix) span.element.after(content)
      else span.element.before(content)
    } else {
      span.element.replaceWith(wordRunContent(span.element.parentElement!, nextText))
    }
  })
  return { ...paragraph, element, text }
}

export function writeDocx(
  document: EditableDocx,
  changes: ReadonlyMap<number, EditableDocxParagraph>,
  appended: readonly string[],
) {
  if (!changes.size && !appended.length) return document.original
  if ([...Array.from(changes.values(), (change) => change.text), ...appended].some((text) => unsupportedXmlCharacters.test(text))) {
    throw new Error("The edited text contains a character Word cannot store. Remove it and try again.")
  }

  const xml = document.xml.cloneNode(true) as XMLDocument
  const body = Array.from(xml.documentElement.children).find((element) => isWord(element, document.namespace, "body"))!
  const paragraphs = bodyParagraphs(body, document.namespace)
  changes.forEach(({ element }, index) => {
    paragraphs[index].replaceWith(xml.importNode(element, true))
  })
  const section = Array.from(body.children).find((element) => isWord(element, document.namespace, "sectPr")) ?? null
  for (const text of appended) {
    const paragraph = createWordElement(body, "p")
    if (text) appendRunText(paragraph, text.replace(/\r\n?/g, "\n"))
    body.insertBefore(paragraph, section)
  }
  const mainPart = strToU8(new XMLSerializer().serializeToString(xml))
  if (mainPart.byteLength > maxXmlBytes) throw new Error("The edited Word document is too large to save here.")
  return zipSync({ ...document.parts, [documentPart]: mainPart }, { level: 3 })
}
