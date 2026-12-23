'use client'

import { useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import {
  setTaskStatus,
  updateTaskNotes,
  createTaskDocUploadTargets,
  finalizeTaskDocs,
  addTaskDocLink,
  renameTaskDoc,
  deleteTaskDoc,
} from '@/app/admin/courses/task-actions'
import { type MyOpenTask } from '@/lib/course-tasks'
import { NotesIcon, PaperclipIcon, taskIconClass } from '@/components/TaskIcons'
import { TaskNotesField } from '@/components/TaskNotes'
import TaskDocChip from '@/components/TaskDocChip'
import UploadNameDialog from '@/components/UploadNameDialog'
import AddLinkDialog from '@/components/AddLinkDialog'
import { useTicks } from '@/components/useTicks'

// "Your open tasks" on the portal home — same task rows as the course pages,
// with the same notes and attachments (shared data, so edits show both places).
//
// Ticked ones go behind a fold at the foot of the list rather than off the
// page. A checked-off task used to be unreachable from here: to see what you
// had attached to it, or to undo the tick, you had to remember which course it
// came from and go digging. They are the same rows — notes, attachments, and a
// checkbox that unticks — under a line that costs nothing while it's shut.
export default function MyTasksList({ tasks, done = [] }: { tasks: MyOpenTask[]; done?: MyOpenTask[] }) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [openId, setOpenId] = useState<string | null>(null)
  const [notesDraft, setNotesDraft] = useState('')
  const [notesStatus, setNotesStatus] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle')
  const notesTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  function scheduleNotes(instId: string | null, taskId: string, value: string) {
    setNotesDraft(value)
    setNotesStatus('pending')
    if (notesTimer.current) clearTimeout(notesTimer.current)
    notesTimer.current = setTimeout(() => void flushNotes(instId, taskId, value), 800)
  }

  async function flushNotes(instId: string | null, taskId: string, value: string) {
    setNotesStatus('saving')
    try {
      await updateTaskNotes(instId, taskId, value)
      setNotesStatus('saved')
      router.refresh()
    } catch {
      setNotesStatus('error')
    }
  }
  const [uploadingFor, setUploadingFor] = useState<string | null>(null)
  const [pending, setPending] = useState<{ task: MyOpenTask; files: File[] } | null>(null)
  const [linkTask, setLinkTask] = useState<MyOpenTask | null>(null)
  const [linkBusy, setLinkBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const uploadTaskRef = useRef<MyOpenTask | null>(null)
  const notesFieldRef = useRef<HTMLTextAreaElement>(null)

  function run(fn: () => Promise<void>) {
    setError(null)
    startTransition(async () => {
      try {
        await fn()
        router.refresh()
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Something went wrong')
      }
    })
  }

  function toggle(t: MyOpenTask) {
    if (openId === t.id) {
      setOpenId(null)
    } else {
      setOpenId(t.id)
      setNotesDraft(t.notes ?? '')
    }
  }

  function openDetails(t: MyOpenTask) {
    if (openId !== t.id) {
      setOpenId(t.id)
      setNotesDraft(t.notes ?? '')
    }
  }

  function openNotes(t: MyOpenTask) {
    openDetails(t)
    requestAnimationFrame(() => notesFieldRef.current?.focus())
  }

  function openAttachments(t: MyOpenTask) {
    openDetails(t)
    if (t.documents.length === 0) {
      uploadTaskRef.current = t
      fileRef.current?.click()
    }
  }

  function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const task = uploadTaskRef.current
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!task || files.length === 0) return
    setError(null)
    setPending({ task, files })
  }

  async function uploadNamed(names: string[]) {
    if (!pending) return
    const { task, files } = pending
    setUploadingFor(task.id)
    setError(null)
    try {
      const targets = await createTaskDocUploadTargets(
        task.instance_id,
        task.id,
        files.map((f) => ({ name: f.name, size: f.size }))
      )
      const supabase = createClient()
      const uploads: { path: string; filename: string }[] = []
      for (let i = 0; i < files.length; i++) {
        const { error: upErr } = await supabase.storage
          .from('task-documents')
          .uploadToSignedUrl(targets[i].path, targets[i].token, files[i], { contentType: files[i].type })
        if (upErr) throw new Error(`Upload failed for "${files[i].name}": ${upErr.message}`)
        uploads.push({ path: targets[i].path, filename: names[i]?.trim() || files[i].name })
      }
      await finalizeTaskDocs(task.instance_id, task.id, uploads)
      setPending(null)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploadingFor(null)
    }
  }

  async function addLink(name: string, url: string) {
    const task = linkTask
    if (!task) return
    setLinkBusy(true)
    setError(null)
    try {
      await addTaskDocLink(task.instance_id, task.id, url, name)
      setLinkTask(null)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add link')
    } finally {
      setLinkBusy(false)
    }
  }

  const { isDone, tick } = useTicks(
    new Map([...tasks.map((t) => [t.id, false] as const), ...done.map((t) => [t.id, true] as const)]),
    setError
  )
  const shownDone = [...tasks.filter((t) => isDone(t.id)), ...done.filter((t) => isDone(t.id))]
  const shownOpen = tasks.filter((t) => !isDone(t.id))
  // One coming back goes in with its own course, not under a second heading.
  for (const t of done.filter((d) => !isDone(d.id))) {
    const at = shownOpen.findLastIndex((o) => o.instance_id === t.instance_id)
    shownOpen.splice(at < 0 ? shownOpen.length : at + 1, 0, t)
  }

  // Tasks arrive sorted by course start date, so consecutive rows for the
  // same course collapse into one header group.
  const groups: { instanceId: string | null; first: MyOpenTask; items: MyOpenTask[] }[] = []
  for (const t of shownOpen) {
    const last = groups[groups.length - 1]
    if (last && last.instanceId === t.instance_id) last.items.push(t)
    else groups.push({ instanceId: t.instance_id, first: t, items: [t] })
  }

  const fmtRange = (t: MyOpenTask) => {
    const f = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    if (!t.startsAt) return 'dates TBD'
    return t.endsAt && t.endsAt !== t.startsAt ? `${f(t.startsAt)} – ${f(t.endsAt)}` : f(t.startsAt)
  }

  // `ticked` renders the same row from the other side: the box is checked, the
  // title is spent, and the course it belonged to is named on the row itself —
  // the history is in completion order, so there are no course headers above
  // it to say which one this was.
  const renderTask = (t: MyOpenTask, ticked = false) => (
        <div key={t.id} className={`px-4 py-2.5 ${ticked ? 'bg-zinc-900/40' : ''}`}>
          <div className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={ticked}
              onChange={() => tick(t.id, !ticked, () => setTaskStatus(t.instance_id, t.id, !ticked))}
              className="accent-teal-600 size-4 shrink-0 disabled:opacity-40"
            />
            <button onClick={() => toggle(t)} className="min-w-0 flex-1 text-left group">
              <p className={`text-sm group-hover:text-pr-red-light transition-colors truncate ${ticked ? 'text-zinc-500 line-through decoration-zinc-700' : ''}`}>
                {t.title}
              </p>
              {ticked && (
                <p className="text-[11px] text-zinc-600 truncate">
                  {t.instance_id
                    ? [t.courseName, t.clientName, fmtRange(t)].filter(Boolean).join(' · ')
                    : 'General'}
                </p>
              )}
            </button>
            <button
              onClick={() => openNotes(t)}
              title={t.notes ? 'View notes' : 'Add notes'}
              className={taskIconClass(!!t.notes)}
            >
              <NotesIcon />
            </button>
            <button
              onClick={() => openAttachments(t)}
              title={t.documents.length > 0 ? `${t.documents.length} attached` : 'Attach documents'}
              className={`inline-flex items-center gap-0.5 ${taskIconClass(t.documents.length > 0)}`}
            >
              <PaperclipIcon />
              {t.documents.length > 0 && <span className="text-[10px]">{t.documents.length}</span>}
            </button>
          </div>

          {openId === t.id && (
            <div className="mt-2 ml-7 mr-1">
              {(t.assignedByName || t.sharedWith.length > 0 || t.completedByName) && (
                <p className="text-xs text-zinc-500 mb-2">
                  {[
                    t.assignedByName && `Assigned by ${t.assignedByName}`,
                    // Shared: any of them ticking it closes it for you too.
                    t.sharedWith.length > 0 && `with ${t.sharedWith.join(', ')}`,
                    ticked && t.completedByName && `ticked by ${t.completedByName}`,
                  ].filter(Boolean).join(' · ').replace(/^./, (c) => c.toUpperCase())}
                </p>
              )}
              <div className="flex items-center flex-wrap gap-2 mb-2">
                {t.documents.map((d) => (
                  <TaskDocChip
                    key={d.id}
                    doc={d}
                    canEdit
                    onRename={(name) => run(() => renameTaskDoc(t.instance_id, t.id, d.id, name))}
                    onDelete={() => run(() => deleteTaskDoc(t.instance_id, t.id, d.id))}
                  />
                ))}
                <button
                  onClick={() => {
                    uploadTaskRef.current = t
                    fileRef.current?.click()
                  }}
                  disabled={uploadingFor === t.id}
                  className="inline-flex items-center gap-1 px-2 py-1 border border-dashed border-zinc-700 hover:border-zinc-500 text-zinc-400 hover:text-zinc-200 rounded text-xs transition-colors disabled:opacity-50"
                >
                  {uploadingFor === t.id ? 'Uploading…' : '+ Attach document'}
                </button>
                <button
                  onClick={() => setLinkTask(t)}
                  disabled={linkBusy}
                  className="inline-flex items-center gap-1 px-2 py-1 border border-dashed border-zinc-700 hover:border-zinc-500 text-zinc-400 hover:text-zinc-200 rounded text-xs transition-colors disabled:opacity-50"
                >
                  + Add link
                </button>
                {t.instance_id && (
                  <Link href={`/portal/${t.instance_id}`} prefetch={false} className="ml-auto text-xs text-zinc-500 underline hover:text-zinc-300">
                    Open course →
                  </Link>
                )}
              </div>
              <TaskNotesField
                ref={notesFieldRef}
                value={notesDraft}
                onChange={(next) => scheduleNotes(t.instance_id, t.id, next)}
                rows={3}
                placeholder="Notes — status, phone numbers, confirmation codes…"
              />
              <div className="flex items-center gap-3 mt-1.5">
                <span className={`text-xs ${notesStatus === 'error' ? 'text-pr-red-light' : notesStatus === 'saved' ? 'text-teal-400' : 'text-zinc-500'}`}>
                  {notesStatus === 'saving' ? 'Saving…' : notesStatus === 'saved' ? 'Saved ✓' : notesStatus === 'error' ? 'Save failed' : notesStatus === 'pending' ? '…' : ''}
                </span>
                <button onClick={() => setOpenId(null)} className="ml-auto text-xs text-zinc-600 hover:text-zinc-400 transition-colors">
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
  )

  return (
    <div className="bg-zinc-900 rounded-lg border border-zinc-800 divide-y divide-zinc-800">
      <input ref={fileRef} type="file" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx" multiple className="hidden" onChange={handleFiles} />
      <UploadNameDialog
        files={pending?.files ?? []}
        uploading={uploadingFor !== null}
        onSubmit={uploadNamed}
        onCancel={() => uploadingFor === null && setPending(null)}
      />
      <AddLinkDialog
        open={linkTask !== null}
        busy={linkBusy}
        onSubmit={addLink}
        onCancel={() => !linkBusy && setLinkTask(null)}
      />
      {groups.map((g) => (
        <div key={g.instanceId ?? 'general'} className="divide-y divide-zinc-800">
          {g.instanceId === null ? (
            <div className="px-4 py-2 bg-zinc-950/50">
              <span className="text-xs font-semibold uppercase tracking-wide text-zinc-300">General</span>
            </div>
          ) : (
          <div className="px-4 py-2 bg-zinc-950/50 flex items-baseline gap-x-2 flex-wrap">
            <Link
              href={`/portal/${g.instanceId}`}
              // One heading per course in the task list, each pointing at a
              // page that takes seconds to render. Prefetching them all is
              // work nobody asked for.
              prefetch={false}
              className="text-xs font-semibold uppercase tracking-wide text-zinc-300 hover:text-white transition-colors"
            >
              {g.first.courseName ?? 'Course'}
            </Link>
            <span className="text-xs text-zinc-500 truncate">
              {[g.first.clientName, g.first.location, fmtRange(g.first)].filter(Boolean).join(' · ')}
            </span>
          </div>
          )}
          {g.items.map((t) => renderTask(t))}
        </div>
      ))}
      {shownDone.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer list-none px-4 py-2 flex items-center gap-2 text-xs text-zinc-600 hover:text-zinc-400 transition-colors select-none">
            <span aria-hidden className="transition-transform group-open:rotate-90">▶</span>
            {shownDone.length} done
            <span className="text-zinc-700">
              {shownDone.some((t) => !t.instance_id) ? 'recently or on courses still to come' : 'on courses still to come'}
            </span>
          </summary>
          <div className="divide-y divide-zinc-800 border-t border-zinc-800">
            {shownDone.map((t) => renderTask(t, true))}
          </div>
        </details>
      )}
      {error && <p className="px-4 py-2 text-xs text-pr-red-light">{error}</p>}
    </div>
  )
}
