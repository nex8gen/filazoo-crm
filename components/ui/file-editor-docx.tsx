"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { editDocxParagraph, readDocx, writeDocx, type EditableDocx, type EditableDocxParagraph } from "@/lib/file-editor-docx"

type FileEditorDocxProps = {
  bytes: Uint8Array
  name: string
  onChange: (getBytes: () => Uint8Array | Promise<Uint8Array>) => void
}

type Draft = {
  document: EditableDocx
  changes: ReadonlyMap<number, EditableDocxParagraph>
  appended: readonly { id: number; text: string }[]
}

const paragraphInput = "min-h-10 resize-y border-transparent bg-transparent px-3 py-2 leading-6 hover:border-input focus-visible:border-ring"

export function FileEditorDocx({ bytes, name, onChange }: FileEditorDocxProps) {
  const loaded = useMemo(() => {
    if (typeof DOMParser === "undefined") return null
    try {
      return { document: readDocx(bytes), error: null }
    } catch (error) {
      return { document: null, error: error instanceof Error ? error.message : "This Word document could not be opened." }
    }
  }, [bytes])

  if (!loaded) return <p className="p-4 text-sm text-muted-foreground" role="status">Opening Word document…</p>
  if (!loaded.document) return <p className="p-4 text-sm text-muted-foreground" role="alert">{loaded.error}</p>
  return <DocxTextFields document={loaded.document} name={name} onChange={onChange} />
}

function DocxTextFields({ document, name, onChange }: Omit<FileEditorDocxProps, "bytes"> & { document: EditableDocx }) {
  const [draft, setDraft] = useState<Draft>(() => ({ document, changes: new Map(), appended: [] }))
  const nextParagraphId = useRef(0)
  const appendedInput = useRef<HTMLTextAreaElement>(null)
  const focusNewParagraph = useRef(false)
  const { changes, appended } = draft.document === document ? draft : { changes: new Map(), appended: [] }

  useEffect(() => {
    if (focusNewParagraph.current) appendedInput.current?.focus()
    focusNewParagraph.current = false
  }, [appended.length])

  function updateDraft(nextChanges: Draft["changes"], nextAppended: Draft["appended"]) {
    setDraft({ document, changes: nextChanges, appended: nextAppended })
    onChange(() => writeDocx(document, nextChanges, nextAppended.map((paragraph) => paragraph.text)))
  }

  function updateParagraph(index: number, text: string) {
    const original = document.paragraphs[index]
    const nextChanges = new Map<number, EditableDocxParagraph>(changes)
    if (text === original.text) nextChanges.delete(index)
    else nextChanges.set(index, editDocxParagraph(changes.get(index) ?? original, text))
    updateDraft(nextChanges, appended)
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-6" role="group" aria-label={`Edit ${name}`}>
      <p className="mb-3 text-xs text-muted-foreground">Edit the text by paragraph. Open the saved file in Word to see its page layout.</p>
      <div className="rounded-lg border border-border bg-background p-2 sm:p-4">
        {document.paragraphs.map((paragraph, index) => {
          const label = paragraph.inTable ? `Table cell paragraph ${index + 1}` : `Paragraph ${index + 1}`
          return (
            <div key={index} className={paragraph.inTable ? "ml-3 border-l border-border pl-2" : undefined}>
              {paragraph.inTable && <div className="px-3 text-xs text-muted-foreground">Table cell</div>}
              {paragraph.editable ? (
                <Textarea
                  rows={1}
                  aria-label={label}
                  className={paragraphInput}
                  value={changes.get(index)?.text ?? paragraph.text}
                  onChange={(event) => updateParagraph(index, event.target.value)}
                />
              ) : (
                <div className="px-3 py-2">
                  <div className="text-xs text-muted-foreground">Read only</div>
                  <p className="whitespace-pre-wrap break-words text-sm leading-6">{paragraph.text || "Embedded content"}</p>
                </div>
              )}
            </div>
          )
        })}
        {appended.map((paragraph, index) => (
          <div className="flex min-w-0 items-start gap-1" key={paragraph.id}>
            <Textarea
              ref={index === appended.length - 1 ? appendedInput : undefined}
              rows={1}
              aria-label={`New paragraph ${index + 1}`}
              className={paragraphInput}
              value={paragraph.text}
              onChange={(event) => {
                const text = event.target.value
                updateDraft(changes, appended.map((item) => item.id === paragraph.id ? { ...item, text } : item))
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="mt-1 text-muted-foreground"
              aria-label={`Remove new paragraph ${index + 1}`}
              onClick={() => updateDraft(changes, appended.filter((item) => item.id !== paragraph.id))}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-2"
          onClick={() => {
            focusNewParagraph.current = true
            updateDraft(changes, [...appended, { id: nextParagraphId.current++, text: "" }])
          }}
        >
          <Plus aria-hidden="true" />
          Add paragraph
        </Button>
      </div>
    </div>
  )
}
