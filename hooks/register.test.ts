import { expect, mock, test } from 'claude-code/testing'

const NOTE = 'N'.repeat(300)

const typed = (text: string) => ({ text, wait: false, origin: { kind: 'composer' as const } })

const DAY = 864e5

function engine(on: any, tokens: number, clears = true, path = '/c/projects/x/old.jsonl', ageDays = 4, note = NOTE, opts: { writeFails?: boolean; duringNote?: () => Promise<unknown>; duringClear?: () => Promise<unknown>; drops?: boolean; turns?: number; coldFirst?: boolean; stored?: Record<string, unknown> } = {}) {
  let id = 'old'
  on('session.id', () => ({ value: id }))
  on('session.info', () => ({ value: { transcriptPath: path } }))
  on('process.run', (_: any, e: any) => {
    // The clock starts at 10 days, so a chat born `ageDays` earlier has that age.
    if (e.argv[2].includes('Date.parse')) return { value: { exitCode: 0, stdout: String((10 - ageDays) * DAY), stderr: '' } }
    if (e.argv[2].includes('isCompactSummary')) return (log.push(`messages ${e.argv[4]}`), { value: { exitCode: 0, stdout: '', stderr: '' } })
    const isArchive = e.argv[2].includes('renameSync')
    log.push(`${isArchive ? 'archive' : 'title'} ${e.argv.slice(3).join(' ')}`)
    return { value: { exitCode: 0, stdout: isArchive ? '' : 'My session', stderr: '' } }
  })
  const log: string[] = []
  on('session.turns', () => ({ value: opts.turns ?? 3 }))
  const appended: string[] = []
  const lines: string[] = []
  const statuses: (string | undefined)[] = []
  const files: Record<string, string> = {}
  // The host may hand over an absolute Windows path.
  const key = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  on('fs.exists', (_: any, e: any) => ({ value: key(e.path) in files }))
  on('fs.read', (_: any, e: any) => ({ value: files[key(e.path)] }))
  on('fs.write', (_: any, e: any) => {
    if (opts.writeFails) throw new Error('disk full')
    files[key(e.path)] = e.text ?? e.content
    return { value: undefined }
  })
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'reply from the transcript', toolUses: [] }, { role: 'assistant', text: '', toolUses: [] }, { role: 'user', text: 'x', toolUses: [] }] }))
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  const clock = mock.clock(on, { now: 10 * DAY })
  mock.store(on, opts.stored)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens, window: 1000000 } } }))
  on('agent.list', () => ({ value: [] }))
  on('model.fork', async () => {
    await opts.duringNote?.()
    if (opts.coldFirst) return (opts.coldFirst = false), { value: null }
    return { value: { isAnswered: true, text: note } }
  })
  on('ui.status', (_: any, e: any) => (statuses.push(e.text), { value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', (_: any, e: any) => (lines.push(e.text), { value: undefined }))
  on('prompt.fill', (_: any, e: any) => (log.push(`fill ${e.text}`), { isFilled: true }))
  on('command.run', (_: any, e: any) => {
    log.push(`run ${e.command}${e.args ? ` ${e.args}` : ''}`)
    if (e.command === 'clear' && clears) id = 'new'
    if (e.command === 'clear') void opts.duringClear?.()
    return { text: '' }
  })
  on('session.append', (_: any, e: any, next: any) => (log.push(`append ${e.message.content[0].text.includes(NOTE)}`), appended.push(e.message.content[0].text), next(e)))
  on('classic.Stop', () => ({}))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  on('prompt.submit', (_: any, e: any) => (log.push(`submit ${e.text}`), opts.drops && e.origin?.kind !== 'composer' ? { drop: 'no' } : { text: e.text }))
  return { log, appended, clock, files, lines, statuses }
}

const end = { answer: 'pick 1 or 2', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' as const }

test('over the limit: the next message is held, the session cleared, then the message sent', async ($, on) => {
  const { log, clock } = engine(on, 450000)
  await $.turn.complete(end)
  await clock.settle()
  const held = await $.prompt.submit(typed('2'))
  expect(held.drop).toBeDefined()
  await clock.settle()
  expect(log).toEqual(['title /c/projects/x/old.jsonl', 'run clear', 'append true', 'run rename My session', 'archive /c/rollover-archive /c/projects/x/old.jsonl old', 'messages /c/rollover-messages/old.md', 'submit 2'])
})

test('under the limit: messages pass straight through', async ($, on) => {
  const { log, clock } = engine(on, 100000)
  await $.turn.complete(end)
  await clock.settle()
  await $.prompt.submit(typed('hello'))
  expect(log).toEqual(['submit hello'])
})

test('/rollover carries the last reply into the note', async ($, on) => {
  const { appended, clock } = engine(on, 100000)
  await $.turn.complete(end)
  await $.command.run({ command: 'rollover' } as any)
  await clock.settle()
  await $.prompt.submit(typed('2'))
  await clock.settle()
  expect(appended[0]?.includes('pick 1 or 2')).toBe(true)
  expect(appended[0]?.endsWith('/c/rollover-archive/old/old.jsonl')).toBe(true)
})

test('background work running: no handoff', async ($, on) => {
  const { log, clock } = engine(on, 450000)
  await $.classic.Stop({ background_tasks: [{ id: 'b', type: 'shell', status: 'running', description: 'dev server' }] } as any)
  await $.turn.complete(end)
  await clock.settle()
  await $.prompt.submit(typed('hello'))
  expect(log).toEqual(['submit hello'])
})

test('clear did not happen: nothing is deleted, the message is still sent', async ($, on) => {
  const { log, clock } = engine(on, 450000, false)
  await $.turn.complete(end)
  await clock.settle()
  await $.prompt.submit(typed('2'))
  await clock.settle()
  expect(log).toEqual(['title /c/projects/x/old.jsonl', 'run clear', 'submit 2'])
})

test('a Windows transcript path is archived too', async ($, on) => {
  const { log, clock } = engine(on, 450000, true, 'C:\\u\\projects\\x\\old.jsonl')
  await $.turn.complete(end)
  await clock.settle()
  await $.prompt.submit(typed('2'))
  await clock.settle()
  expect(log.some(l => l.startsWith('archive ') && l.includes('rollover-archive') && l.endsWith(' old'))).toBe(true)
})

test('old and over the limit, with no note ready: the message is held, then sent in a fresh session', async ($, on) => {
  const { log, clock } = engine(on, 450000)
  const held = await $.prompt.submit(typed('continue'))
  expect(held.drop).toBeDefined()
  await clock.settle()
  expect(log).toEqual(['title /c/projects/x/old.jsonl', 'run clear', 'append true', 'run rename My session', 'archive /c/rollover-archive /c/projects/x/old.jsonl old', 'messages /c/rollover-messages/old.md', 'submit continue'])
})

test('just under the limit: passes straight through', async ($, on) => {
  const { log, clock } = engine(on, 290000)
  await $.turn.complete(end)
  await clock.settle()
  await $.prompt.submit(typed('hello'))
  expect(log).toEqual(['submit hello'])
})

test('a chat from today over the limit: handed off, and the note points to the user\'s messages', async ($, on) => {
  const { log, appended, clock } = engine(on, 310000, true, '/c/projects/x/old.jsonl', 0)
  await $.prompt.submit(typed('hello'))
  await clock.settle()
  expect(log.includes('run clear')).toBe(true)
  expect(appended[0]?.includes('/c/rollover-messages/old.md')).toBe(true)
})

test('no note came back: the held message is sent and not held again', async ($, on) => {
  const { log, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, 'too short')
  await $.prompt.submit(typed('first'))
  await clock.settle()
  await $.prompt.submit(typed('second'))
  expect(log).toEqual(['submit first', 'submit second'])
})

test('a second message while the note is being written waits too, and both are sent in order', async ($, on) => {
  const { log, clock } = engine(on, 450000)
  const first = await $.prompt.submit(typed('first'))
  const second = await $.prompt.submit(typed('second'))
  expect(first.drop).toBeDefined()
  expect(second.drop).toBeDefined()
  await clock.settle()
  expect(log.filter(l => l === 'run clear').length).toBe(1)
  expect(log.at(-1)).toBe('submit first\n\nsecond')
})

test('no note came back after two messages: both are still sent', async ($, on) => {
  const { log, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, 'too short')
  await $.prompt.submit(typed('first'))
  await $.prompt.submit(typed('second'))
  await clock.settle()
  expect(log).toEqual(['submit first\n\nsecond'])
})

test('the plugin was reloaded since the last reply: the reply is read from the transcript', async ($, on) => {
  const { appended, clock } = engine(on, 450000)
  await $.prompt.submit(typed('continue'))
  await clock.settle()
  expect(appended[0]?.includes('(the user\'s next message may answer it)\nreply from the transcript')).toBe(true)
})

const RESEARCH = `${NOTE}\nResearched so far: Paseo, Orca\n\n## 9. Research index\n- Paseo, https://paseo.sh: not adopted`

test('the research index moves to its own file and the note keeps the names', async ($, on) => {
  const { appended, files, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, RESEARCH)
  files['/c/rollover-research/x.md'] = '# Research index\n\n- Orca: earlier line\n'
  await $.turn.complete(end)
  await clock.settle()
  await $.prompt.submit(typed('2'))
  await clock.settle()
  expect(files['/c/rollover-research/x.md']).toBe('# Research index\n\n- Orca: earlier line\n\n## 1970-01-11\n- Paseo, https://paseo.sh: not adopted\n')
  expect(appended[0]?.includes('https://paseo.sh')).toBe(false)
  expect(appended[0]?.includes('Researched so far: Paseo, Orca')).toBe(true)
  expect(appended[0]?.includes('/c/rollover-research/x.md')).toBe(true)
  expect(appended[0]?.includes('pick 1 or 2')).toBe(true)
})

test('the research file cannot be written: the full index stays in the note', async ($, on) => {
  const { appended, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, RESEARCH, { writeFails: true })
  await $.turn.complete(end)
  await clock.settle()
  await $.prompt.submit(typed('2'))
  await clock.settle()
  expect(appended[0]?.includes('https://paseo.sh')).toBe(true)
})

test('messages sent in one burst: the second does not hand off before the first is answered', async ($, on) => {
  const { log, clock } = engine(on, 450000)
  await $.prompt.submit({ text: 'queued', wait: false, origin: { kind: 'plugin', name: 'rollover' } } as any)
  await $.prompt.submit(typed('next'))
  await clock.settle()
  expect(log).toEqual(['submit queued', 'submit next'])
  await $.turn.start({ text: 'queued', turnId: 't' })
  await $.turn.complete(end)
  await clock.settle()
  await $.prompt.submit(typed('later'))
  await clock.settle()
  expect(log.includes('run clear')).toBe(true)
  expect(log.at(-1)).toBe('submit later')
})

test('a turn that starts while the note is written cancels the handoff', async ($, on) => {
  const { log, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, NOTE, { duringNote: () => $.turn.start({ text: 'queued', turnId: 'q' }) })
  await $.prompt.submit(typed('first'))
  await clock.settle()
  expect(log).toEqual(['submit first'])
})

test('a message sent while the session is being cleared waits for the note', async ($, on) => {
  const { log, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, NOTE, { duringClear: () => $.prompt.submit(typed('second')) })
  await $.turn.complete(end)
  await clock.settle()
  await $.prompt.submit(typed('first'))
  await clock.settle()
  expect(log.filter(l => l.startsWith('submit'))).toEqual(['submit first\n\nsecond'])
  expect(log.indexOf('append true') < log.indexOf('submit first\n\nsecond')).toBe(true)
})

test('the held message cannot be sent: it goes back to the input box', async ($, on) => {
  const { log, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, NOTE, { drops: true })
  await $.prompt.submit(typed('first'))
  await clock.settle()
  expect(log.at(-1)).toBe('fill first')
})

test('an index with another part after it stays in the note', async ($, on) => {
  const { appended, files, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, `${RESEARCH}\n\n## 10. Rules\n- never push`)
  await $.prompt.submit(typed('first'))
  await clock.settle()
  expect(appended[0]?.includes('never push')).toBe(true)
  expect(Object.keys(files)).toEqual([])
})

test('a handoff cut off by a reload: the held message is offered again at the next start', async ($, on) => {
  const { log, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, NOTE, { stored: { 'held:old': ['first', 'second'] } })
  on('command.register', () => ({ value: undefined }))
  on('session.start', () => ({ cwd: '/c' }))
  await $.session.start({ cwd: '/c' } as any)
  await clock.settle()
  expect(log.includes('fill first\n\nsecond')).toBe(true)
  await $.session.start({ cwd: '/c' } as any)
  expect(log.filter(l => l.startsWith('fill')).length).toBe(1)
})

test('/rollover clears at once; messages and commands sent meanwhile do not reach the old chat', async ($, on) => {
  const { log, clock } = engine(on, 100000)
  await $.turn.complete(end)
  await $.command.run({ command: 'rollover' } as any)
  const first = await $.prompt.submit(typed('first'))
  const image = await $.prompt.submit({ ...typed('look'), attachments: [{ type: 'image' }] } as any)
  await $.prompt.submit(typed('second'))
  expect(first.drop).toBeDefined()
  expect(image.drop).toBeDefined()
  await clock.settle()
  expect(log.filter(l => l.startsWith('submit'))).toEqual(['submit first\n\nsecond'])
  expect(log.includes('fill look')).toBe(true)
  expect(log.indexOf('append true') < log.indexOf('submit first\n\nsecond')).toBe(true)
})

test('/rollover with nothing typed after it: the chat is handed off and nothing is sent', async ($, on) => {
  const { log, clock } = engine(on, 100000)
  await $.command.run({ command: 'rollover' } as any)
  await clock.settle()
  expect(log.includes('run clear')).toBe(true)
  expect(log.some(l => l.startsWith('submit') || l.startsWith('fill'))).toBe(false)
})

test('a message sent while the background note is written waits for that note', async ($, on) => {
  let notes = 0
  const { log, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, NOTE, { duringNote: async () => { if (++notes === 1) await $.prompt.submit(typed('quick')) } })
  await $.turn.complete(end)
  await clock.settle()
  expect(notes).toBe(1)
  expect(log.at(-1)).toBe('submit quick')
  expect(log.includes('run clear')).toBe(true)
})

test('a second rollover adds to the same file of typed messages', async ($, on) => {
  const { log, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, NOTE, { stored: { 'line:old': 'first-chat' } })
  await $.prompt.submit(typed('go'))
  await clock.settle()
  expect(log.includes('messages /c/rollover-messages/first-chat.md')).toBe(true)
})

test('the wait shows a running count, and the end is written in the new chat', async ($, on) => {
  let done = () => {}
  const wait = new Promise<void>(r => (done = r))
  const { lines, statuses, clock } = engine(on, 100000, true, '/c/projects/x/old.jsonl', 4, NOTE, { duringNote: () => wait })
  await $.command.run({ command: 'rollover' } as any)
  await clock.advance(3000)
  expect(statuses.some(s => s?.includes('writing the handoff note (2 s'))).toBe(true)
  done()
  await clock.settle()
  expect(statuses.at(-1)).toBe(undefined)
  expect(lines.at(-1)?.startsWith('rollover: done.')).toBe(true)
})

test('a failed handoff says why', async ($, on) => {
  const { lines, clock } = engine(on, 100000, true, '/c/projects/x/old.jsonl', 4, 'too short')
  await $.command.run({ command: 'rollover' } as any)
  await clock.settle()
  expect(lines.at(-1)?.includes('no usable note')).toBe(true)
})

test('the plugin is updated during a handoff: the handoff starts again with the held message', async ($, on) => {
  const { log, clock } = engine(on, 100000, true, '/c/projects/x/old.jsonl', 4, NOTE, { stored: { 'going:old': { at: 10 * DAY - 60e3, asked: true }, 'held:old': ['first'] } })
  on('command.register', () => ({ value: undefined }))
  on('session.start', () => ({ cwd: '/c' }))
  await $.session.start({ cwd: '/c' } as any)
  await clock.settle()
  expect(log.includes('run clear')).toBe(true)
  expect(log.at(-1)).toBe('submit first')
})

test('the app was restarted after the note was written: the note is still used', async ($, on) => {
  const { log, appended, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, 'too short', { stored: { 'note:old': { text: `kept ${NOTE}`, turns: 3 } } })
  await $.prompt.submit(typed('hello'))
  await clock.settle()
  expect(appended[0]?.includes('kept N')).toBe(true)
  expect(log.at(-1)).toBe('submit hello')
})

test('a kept note from before the last turn is not used', async ($, on) => {
  const { appended, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, NOTE, { turns: 4, stored: { 'note:old': { text: `stale ${NOTE}`, turns: 3 } } })
  await $.prompt.submit(typed('hello'))
  await clock.settle()
  expect(appended[0]?.includes('stale')).toBe(false)
})

test('a reopened chat cannot write a note yet: the message is answered, and the next one hands off', async ($, on) => {
  const { log, lines, clock } = engine(on, 450000, true, '/c/projects/x/old.jsonl', 4, NOTE, { coldFirst: true })
  await $.prompt.submit(typed('first'))
  await clock.settle()
  expect(log).toEqual(['submit first'])
  expect(lines.at(-1)?.includes('just reopened')).toBe(true)
  await $.turn.start({ text: 'first', turnId: 't' })
  await $.turn.complete(end)
  await clock.settle()
  await $.prompt.submit(typed('second'))
  await clock.settle()
  expect(log.includes('run clear')).toBe(true)
  expect(log.at(-1)).toBe('submit second')
})
