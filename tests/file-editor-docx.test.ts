import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate"
import { JSDOM } from "jsdom"
import { editDocxParagraph, readDocx, writeDocx } from "../lib/file-editor-docx.ts"

const wordNamespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
const contentTypes = strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`)

function docx(body: string, parts: Zippable = {}) {
  return zipSync({
    "[Content_Types].xml": contentTypes,
    "word/document.xml": strToU8(`<w:document xmlns:w="${wordNamespace}"><w:body>${body}<w:sectPr/></w:body></w:document>`),
    ...parts,
  })
}

const dom = new JSDOM()
before(() => {
  Object.defineProperty(globalThis, "DOMParser", { configurable: true, value: dom.window.DOMParser })
  Object.defineProperty(globalThis, "XMLSerializer", { configurable: true, value: dom.window.XMLSerializer })
})
after(() => dom.window.close())

test("edits Word runs and table cells while keeping native formatting and untouched package parts", () => {
  const original = docx(`
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">Plan </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>Falcon</w:t></w:r>
      <w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve"> now</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Before</w:t><w:tab/><w:t>After</w:t><w:br/><w:t>Line</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    <w:p/>`, {
    "word/header1.xml": strToU8("unmodified header"),
    "word/styles.xml": strToU8("unmodified styles"),
    "word/media/image1.png": new Uint8Array([2, 13, 44, 255]),
  })
  const document = readDocx(original)
  assert.deepEqual(document.paragraphs.map(({ text, inTable }) => [text, inTable]), [
    ["Plan Falcon now", false], ["Before\tAfter\nLine", true], ["", false],
  ])
  assert.equal(writeDocx(document, new Map(), []), original)

  const heading = editDocxParagraph(document.paragraphs[0], "Plan Swallow now")
  const changed = writeDocx(document, new Map([
    [0, editDocxParagraph(heading, "Review Swallow now")],
    [1, editDocxParagraph(document.paragraphs[1], "Before\tUpdated & checked\nLine\nSecond line")],
    [2, editDocxParagraph(document.paragraphs[2], "Initially blank")],
  ]), ["Appendix 📝"])
  const revised = readDocx(changed)
  assert.deepEqual(revised.paragraphs.map(({ text }) => text), [
    "Review Swallow now", "Before\tUpdated & checked\nLine\nSecond line", "Initially blank", "Appendix 📝",
  ])
  assert.equal(document.paragraphs[0].element.textContent?.replace(/\s+/g, " ").trim(), "Plan Falcon now")
  assert.equal(revised.xml.getElementsByTagNameNS(wordNamespace, "pStyle")[0]?.getAttributeNS(wordNamespace, "val"), "Heading1")
  assert.equal(revised.xml.getElementsByTagNameNS(wordNamespace, "b")[0]?.parentElement?.parentElement?.textContent, "Swallow")
  assert.equal(revised.xml.getElementsByTagNameNS(wordNamespace, "i")[0]?.parentElement?.parentElement?.textContent, " now")
  assert.equal(revised.xml.getElementsByTagNameNS(wordNamespace, "tab").length, 1)
  assert.equal(revised.xml.getElementsByTagNameNS(wordNamespace, "br").length, 2)
  assert.equal(revised.xml.getElementsByTagNameNS(wordNamespace, "body")[0]?.lastElementChild?.localName, "sectPr")
  const beforeParts = unzipSync(original)
  const afterParts = unzipSync(changed)
  assert.deepEqual(Object.keys(afterParts), Object.keys(beforeParts))
  for (const name of Object.keys(beforeParts).filter((name) => name !== "word/document.xml")) {
    assert.deepEqual(afterParts[name], beforeParts[name], name)
  }
})

test("keeps a multi-paragraph Word field and embedded content read-only", () => {
  const original = docx(`
    <w:p><w:r><w:fldChar w:fldCharType="begin"/><w:instrText>TOC</w:instrText><w:fldChar w:fldCharType="separate"/></w:r></w:p>
    <w:p><w:r><w:t>Contents</w:t></w:r></w:p>
    <w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>
    <w:p><w:r><w:drawing/></w:r></w:p>
    <w:p><w:r><w:t>Editable</w:t></w:r></w:p>`)
  const document = readDocx(original)
  assert.deepEqual(document.paragraphs.map((paragraph) => paragraph.editable), [false, false, false, false, true])
  assert.equal(editDocxParagraph(document.paragraphs[1], "New contents"), document.paragraphs[1])
  const revised = writeDocx(document, new Map([[4, editDocxParagraph(document.paragraphs[4], "Changed")]]), [])
  const mainPart = strFromU8(unzipSync(revised)["word/document.xml"])
  assert.match(mainPart, /<w:t>Contents<\/w:t>/)
  assert.match(mainPart, /<w:drawing\/>/)
  assert.match(mainPart, /<w:t>Changed<\/w:t>/)
})

test("reports protected, signed, or invalid Word files", () => {
  assert.throws(() => readDocx(new Uint8Array([1, 2, 3])), /could not be opened/)
  assert.throws(() => readDocx(docx("", { "_xmlsignatures/sig1.xml": strToU8("signature") })), /digital signature/)
  const settings = strToU8(`<w:settings xmlns:w="${wordNamespace}"><w:documentProtection w:enforcement="1"/></w:settings>`)
  assert.throws(() => readDocx(docx("", { "word/settings.xml": settings })), /editing restrictions/)
  const document = readDocx(docx("<w:p><w:r><w:t>Text</w:t></w:r></w:p>"))
  const edit = editDocxParagraph(document.paragraphs[0], "Text\u0000")
  assert.throws(() => writeDocx(document, new Map([[0, edit]]), []), /cannot store/)
})
