import { useState, type FormEvent } from 'react';
import {
  Bell,
  CheckCircle2,
  Circle,
  Clock,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { isReminderDue, sortTasks } from '../lib/karenLogic';
import type { NoteItem, Priority, ReminderItem, TaskItem } from '../types';

type OrganiserTab = 'agenda' | 'tasks' | 'reminders' | 'notes';

interface OrganiserViewProps {
  tasks: TaskItem[];
  reminders: ReminderItem[];
  notes: NoteItem[];
  onCreateTask: (input: { title: string; notes?: string; priority: Priority; dueDate?: string | null }) => Promise<void>;
  onToggleTask: (task: TaskItem) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onCreateReminder: (input: { title: string; remindAt: string; priority: Priority }) => Promise<void>;
  onDismissReminder: (reminder: ReminderItem) => Promise<void>;
  onSnoozeReminder: (reminder: ReminderItem, minutes: number) => Promise<void>;
  onDeleteReminder: (id: string) => Promise<void>;
  onCreateNote: (input: { title: string; content: string; category?: string }) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
}

function defaultReminderValue(): string {
  const dt = new Date(Date.now() + 60 * 60 * 1000);
  const offset = dt.getTimezoneOffset() * 60000;
  return new Date(dt.getTime() - offset).toISOString().slice(0, 16);
}

export function OrganiserView({
  tasks,
  reminders,
  notes,
  onCreateTask,
  onToggleTask,
  onDeleteTask,
  onCreateReminder,
  onDismissReminder,
  onSnoozeReminder,
  onDeleteReminder,
  onCreateNote,
  onDeleteNote,
}: OrganiserViewProps) {
  const [tab, setTab] = useState<OrganiserTab>('agenda');
  const [taskFilter, setTaskFilter] = useState<'all' | 'open' | 'done'>('open');
  const [noteQuery, setNoteQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Task form
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<Priority>('medium');
  const [taskDue, setTaskDue] = useState('');

  // Reminder form
  const [remTitle, setRemTitle] = useState('');
  const [remAt, setRemAt] = useState(defaultReminderValue);
  const [remPriority, setRemPriority] = useState<Priority>('medium');

  // Note form
  const [noteTitle, setNoteTitle] = useState('');
  const [noteCategory, setNoteCategory] = useState('General');
  const [noteContent, setNoteContent] = useState('');

  const sortedTasks = sortTasks(tasks);
  const filteredTasks = sortedTasks.filter((t) => {
    if (taskFilter === 'open') return !t.completed;
    if (taskFilter === 'done') return t.completed;
    return true;
  });

  const filteredNotes = notes.filter((n) => {
    const q = noteQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      n.title.toLowerCase().includes(q) ||
      n.content.toLowerCase().includes(q) ||
      n.category.toLowerCase().includes(q)
    );
  });

  const priorityColor = (p: Priority) => {
    if (p === 'high') return 'text-amber-300';
    if (p === 'medium') return 'text-[#D6BA88]';
    return 'text-[#9299A5]';
  };

  const handleAddTask = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!taskTitle.trim()) {
      setError('Enter a task title.');
      return;
    }
    try {
      await onCreateTask({
        title: taskTitle.trim(),
        priority: taskPriority,
        dueDate: taskDue || null,
      });
      setTaskTitle('');
      setTaskDue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save task.');
    }
  };

  const handleAddReminder = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!remTitle.trim() || !remAt) {
      setError('Enter reminder text and scheduled time.');
      return;
    }
    const iso = new Date(remAt).toISOString();
    try {
      await onCreateReminder({ title: remTitle.trim(), remindAt: iso, priority: remPriority });
      setRemTitle('');
      setRemAt(defaultReminderValue());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save reminder.');
    }
  };

  const handleAddNote = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!noteTitle.trim()) {
      setError('Enter a note title.');
      return;
    }
    try {
      await onCreateNote({
        title: noteTitle.trim(),
        content: noteContent.trim(),
        category: noteCategory.trim() || 'General',
      });
      setNoteTitle('');
      setNoteContent('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save note.');
    }
  };

  const tabs: Array<{ id: OrganiserTab; label: string }> = [
    { id: 'agenda', label: 'Daily agenda' },
    { id: 'tasks', label: 'Tasks' },
    { id: 'reminders', label: 'Reminders' },
    { id: 'notes', label: 'Notes' },
  ];

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#E6E8ED]">Personal organiser</h1>
          <p className="mt-1 text-sm text-[#9299A5]">
            Local SQLite tasks, timed reminders, and notes — works offline without cloud calendar lock-in.
          </p>
        </div>

        <div
          className="inline-flex rounded-lg border border-[#E6E8ED]/10 bg-[#171B23] p-1"
          role="tablist"
          aria-label="Organiser sections"
        >
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => {
                setTab(item.id);
                setError(null);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'bg-[#C5A46D]/18 text-[#D6BA88]'
                  : 'text-[#9299A5] hover:text-[#E6E8ED]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-200">
          {error}
        </p>
      )}

      {tab === 'agenda' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6">
            <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Priority tasks</h2>
            <p className="mt-0.5 text-xs text-[#9299A5]">
              {sortedTasks.filter((t) => !t.completed).length} open ·{' '}
              {sortedTasks.filter((t) => t.completed).length} completed
            </p>
            <ul className="mt-4 divide-y divide-[#E6E8ED]/8">
              {sortedTasks.filter((t) => !t.completed).slice(0, 8).map((task) => (
                <li key={task.id} className="flex items-start gap-3 py-3">
                  <button
                    type="button"
                    onClick={() => onToggleTask(task)}
                    aria-label={`Complete task '${task.title}'`}
                    className="mt-0.5 text-[#9299A5] hover:text-[#C5A46D]"
                  >
                    <Circle className="h-4 w-4" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[#E6E8ED]">{task.title}</p>
                    <p className="mt-0.5 text-xs text-[#9299A5]">
                      <span className={priorityColor(task.priority)}>
                        {task.priority[0].toUpperCase() + task.priority.slice(1)}
                      </span>
                      {task.dueDate ? ` · Due ${task.dueDate}` : ' · No due date'}
                    </p>
                  </div>
                </li>
              ))}
              {sortedTasks.filter((t) => !t.completed).length === 0 && (
                <li className="py-4 text-sm text-[#9299A5]">No open tasks.</li>
              )}
            </ul>
          </section>

          <section className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6">
            <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Scheduled reminders</h2>
            <p className="mt-0.5 text-xs text-[#9299A5]">
              {reminders.filter((r) => !r.dismissed).length} active reminders
            </p>
            <ul className="mt-4 divide-y divide-[#E6E8ED]/8">
              {reminders.filter((r) => !r.dismissed).map((rem) => {
                const due = isReminderDue(rem);
                return (
                  <li key={rem.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Bell className={`mt-0.5 h-4 w-4 shrink-0 ${due ? 'text-amber-300' : 'text-[#9299A5]'}`} />
                      <div>
                        <p className="text-sm font-medium text-[#E6E8ED]">{rem.title}</p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-[#9299A5]">
                          {due ? 'Due now · ' : ''}
                          {new Date(rem.remindAt).toLocaleString()}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDismissReminder(rem)}
                      className="text-xs text-[#9299A5] hover:text-[#E6E8ED]"
                    >
                      Dismiss
                    </button>
                  </li>
                );
              })}
              {reminders.filter((r) => !r.dismissed).length === 0 && (
                <li className="py-4 text-sm text-[#9299A5]">No active reminders.</li>
              )}
            </ul>
          </section>
        </div>
      )}

      {tab === 'tasks' && (
        <section className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6">
          <form onSubmit={handleAddTask} className="grid gap-3 pb-6 border-b border-[#E6E8ED]/10 md:grid-cols-12">
            <div className="md:col-span-6">
              <label htmlFor="new-task-title" className="mb-1 block text-xs text-[#9299A5]">
                Task title
              </label>
              <input
                id="new-task-title"
                type="text"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="e.g. Verify Snapdragon ARM64 wheels"
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3.5 py-2 text-sm text-[#E6E8ED] placeholder:text-[#9299A5] focus:border-[#C5A46D]/70 focus:outline-none"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="new-task-priority" className="mb-1 block text-xs text-[#9299A5]">
                Priority
              </label>
              <select
                id="new-task-priority"
                value={taskPriority}
                onChange={(e) => setTaskPriority(e.target.value as Priority)}
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              >
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label htmlFor="new-task-due" className="mb-1 block text-xs text-[#9299A5]">
                Due date
              </label>
              <input
                id="new-task-due"
                type="date"
                value={taskDue}
                onChange={(e) => setTaskDue(e.target.value)}
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              />
            </div>
            <div className="flex items-end md:col-span-2">
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#C5A46D] px-4 py-2 text-sm font-semibold text-[#090B10] transition-colors hover:bg-[#D6BA88]"
              >
                <Plus className="h-4 w-4" />
                <span>Add task</span>
              </button>
            </div>
          </form>

          <div className="mt-4 flex items-center gap-4 text-xs">
            {(['open', 'done', 'all'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setTaskFilter(f)}
                className={`border-b-2 pb-1 font-medium transition-colors ${
                  taskFilter === f
                    ? 'border-[#C5A46D] text-[#D6BA88]'
                    : 'border-transparent text-[#9299A5] hover:text-[#E6E8ED]'
                }`}
              >
                {f === 'open' ? 'Open' : f === 'done' ? 'Completed' : 'All'}
              </button>
            ))}
          </div>

          <ul className="mt-3 divide-y divide-[#E6E8ED]/8">
            {filteredTasks.map((task) => (
              <li key={task.id} className="flex items-start justify-between gap-3 py-3">
                <div className="flex min-w-0 items-start gap-3">
                  <button
                    type="button"
                    onClick={() => onToggleTask(task)}
                    aria-label={task.completed ? `Reopen task '${task.title}'` : `Complete task '${task.title}'`}
                    className="mt-0.5 text-[#9299A5] hover:text-[#C5A46D]"
                  >
                    {task.completed ? (
                      <CheckCircle2 className="h-4 w-4 text-[#C5A46D]" />
                    ) : (
                      <Circle className="h-4 w-4" />
                    )}
                  </button>
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-medium ${
                        task.completed ? 'text-[#9299A5] line-through' : 'text-[#E6E8ED]'
                      }`}
                    >
                      {task.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[#9299A5]">
                      <span className={priorityColor(task.priority)}>
                        {task.priority[0].toUpperCase() + task.priority.slice(1)} priority
                      </span>
                      {task.dueDate ? ` · Due ${task.dueDate}` : ''}
                      {task.notes ? ` · ${task.notes}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteTask(task.id)}
                  aria-label={`Delete task '${task.title}'`}
                  className="rounded-md p-1.5 text-[#9299A5] hover:bg-[#1E232E] hover:text-rose-300"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
            {filteredTasks.length === 0 && (
              <li className="py-6 text-center text-sm text-[#9299A5]">No tasks in this view.</li>
            )}
          </ul>
        </section>
      )}

      {tab === 'reminders' && (
        <section className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6">
          <form onSubmit={handleAddReminder} className="grid gap-3 border-b border-[#E6E8ED]/10 pb-6 md:grid-cols-12">
            <div className="md:col-span-5">
              <label htmlFor="new-rem-title" className="mb-1 block text-xs text-[#9299A5]">
                Reminder text
              </label>
              <input
                id="new-rem-title"
                type="text"
                value={remTitle}
                onChange={(e) => setRemTitle(e.target.value)}
                placeholder="e.g. Check Phase 1 voice checklist"
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3.5 py-2 text-sm text-[#E6E8ED] placeholder:text-[#9299A5] focus:border-[#C5A46D]/70 focus:outline-none"
              />
            </div>
            <div className="md:col-span-3">
              <label htmlFor="new-rem-at" className="mb-1 block text-xs text-[#9299A5]">
                Date & time
              </label>
              <input
                id="new-rem-at"
                type="datetime-local"
                value={remAt}
                onChange={(e) => setRemAt(e.target.value)}
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="new-rem-priority" className="mb-1 block text-xs text-[#9299A5]">
                Priority
              </label>
              <select
                id="new-rem-priority"
                value={remPriority}
                onChange={(e) => setRemPriority(e.target.value as Priority)}
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              >
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
            <div className="flex items-end md:col-span-2">
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#C5A46D] px-4 py-2 text-sm font-semibold text-[#090B10] hover:bg-[#D6BA88]"
              >
                <Plus className="h-4 w-4" />
                <span>Add</span>
              </button>
            </div>
          </form>

          <ul className="mt-4 divide-y divide-[#E6E8ED]/8">
            {reminders.map((rem) => {
              const due = isReminderDue(rem);
              return (
                <li key={rem.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <Clock
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        rem.dismissed ? 'text-[#7A8290]' : due ? 'text-amber-300' : 'text-[#C5A46D]'
                      }`}
                    />
                    <div>
                      <p className={`text-sm font-medium ${rem.dismissed ? 'text-[#9299A5] line-through' : 'text-[#E6E8ED]'}`}>
                        {rem.title}
                      </p>
                      <p className="mt-0.5 font-mono text-xs tabular-nums text-[#9299A5]">
                        {new Date(rem.remindAt).toLocaleString()} ·{' '}
                        <span className={priorityColor(rem.priority)}>{rem.priority}</span>
                        {due ? ' · Due now' : rem.dismissed ? ' · Dismissed' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!rem.dismissed && (
                      <>
                        <button
                          type="button"
                          onClick={() => onSnoozeReminder(rem, 30)}
                          className="rounded-md border border-[#E6E8ED]/14 px-2.5 py-1 text-xs text-[#C9CED8] hover:bg-[#1E232E]"
                        >
                          Snooze 30m
                        </button>
                        <button
                          type="button"
                          onClick={() => onDismissReminder(rem)}
                          className="rounded-md border border-[#E6E8ED]/14 px-2.5 py-1 text-xs text-[#C9CED8] hover:bg-[#1E232E]"
                        >
                          Dismiss
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteReminder(rem.id)}
                      aria-label={`Delete reminder '${rem.title}'`}
                      className="rounded-md p-1.5 text-[#9299A5] hover:bg-[#1E232E] hover:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {tab === 'notes' && (
        <section className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6">
          <form onSubmit={handleAddNote} className="space-y-3 border-b border-[#E6E8ED]/10 pb-6">
            <div className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-8">
                <label htmlFor="new-note-title" className="mb-1 block text-xs text-[#9299A5]">
                  Note title
                </label>
                <input
                  id="new-note-title"
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="e.g. Phase 2 Android camera notes"
                  className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3.5 py-2 text-sm text-[#E6E8ED] placeholder:text-[#9299A5] focus:border-[#C5A46D]/70 focus:outline-none"
                />
              </div>
              <div className="md:col-span-4">
                <label htmlFor="new-note-cat" className="mb-1 block text-xs text-[#9299A5]">
                  Category
                </label>
                <input
                  id="new-note-cat"
                  type="text"
                  value={noteCategory}
                  onChange={(e) => setNoteCategory(e.target.value)}
                  placeholder="General"
                  className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3.5 py-2 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
                />
              </div>
            </div>
            <div>
              <label htmlFor="new-note-content" className="mb-1 block text-xs text-[#9299A5]">
                Note body
              </label>
              <textarea
                id="new-note-content"
                rows={3}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Write notes, architecture decisions, or research links..."
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3.5 py-2 text-sm text-[#E6E8ED] placeholder:text-[#9299A5] focus:border-[#C5A46D]/70 focus:outline-none"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#C5A46D] px-4 py-2 text-sm font-semibold text-[#090B10] hover:bg-[#D6BA88]"
              >
                <Plus className="h-4 w-4" />
                <span>Save note</span>
              </button>
            </div>
          </form>

          <div className="mt-5 flex items-center gap-2 rounded-lg border border-[#E6E8ED]/10 bg-[#090B10] px-3 py-2">
            <Search className="h-4 w-4 text-[#9299A5]" />
            <label htmlFor="note-search" className="sr-only">
              Search notes
            </label>
            <input
              id="note-search"
              type="text"
              value={noteQuery}
              onChange={(e) => setNoteQuery(e.target.value)}
              placeholder="Search notes..."
              className="w-full bg-transparent text-sm text-[#E6E8ED] placeholder:text-[#9299A5] focus:outline-none"
            />
          </div>

          <div className="mt-4 divide-y divide-[#E6E8ED]/8">
            {filteredNotes.map((note) => (
              <article key={note.id} className="flex items-start justify-between gap-4 py-4">
                <div className="min-w-0">
                  <p className="text-xs text-[#C5A46D]">
                    {note.category} · Updated {new Date(note.updatedAt).toLocaleDateString()}
                  </p>
                  <h3 className="mt-0.5 font-display text-base font-semibold text-[#E6E8ED]">
                    {note.title}
                  </h3>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-[#C9CED8]">
                    {note.content}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteNote(note.id)}
                  aria-label={`Delete note '${note.title}'`}
                  className="shrink-0 rounded-md p-1.5 text-[#9299A5] hover:bg-[#1E232E] hover:text-rose-300"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </article>
            ))}
            {filteredNotes.length === 0 && (
              <p className="py-6 text-center text-sm text-[#9299A5]">No matching notes found.</p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
