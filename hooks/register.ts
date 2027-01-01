import type { Register } from 'claude-code'

const PROMPT = `Write a handoff note so that a fresh session with none of this conversation can continue the work. Reply with the note only, under 1500 words, with these parts:
1. Goal, and what "done" means.
2. The user's recent requests, verbatim where wording matters, and which are still open.
3. State: what is finished and verified, what is in progress, what is unverified.
4. Decisions with their reasons and dates, and dead ends not to retry. Include product decisions that still hold however old they are, above all what the user postponed, ruled out of scope or named as the source of truth. Also include topics put off for later, spending limits, and exceptions that narrow a rule. For a verdict, say how sure it was and what was not checked. Include lessons from mistakes you made.
5. The user's constraints and preferences. Quote what they approved or forbade, with its scope.
6. Exact file paths, commands, ids, and anything still running in the background.
7. Next steps.
8. Standing rules: copy every user constraint, preference and "do not" instruction word for word, including all of those carried in an earlier handoff note. Never summarise, merge or drop one; if the user withdrew one, say so. Leave out only what CLAUDE.md already says, since it loads by itself. This part does not count towards the word limit.
9. Research index: one line for every named project, tool, product, video or link that was researched, compared or discussed, including rejected and finished ones: name, full URL, verdict and reason, date, and the file or transcript path holding the full findings. The user may refer to any of them later, possibly misspelled by dictation. This part is moved to a research file that keeps every earlier line, so write only items that are new or changed since the last handoff. If an earlier handoff note lists items in full instead of pointing to that file, copy those lines too, including their transcript paths. Start the part with the heading "## 9. Research index" and put nothing after it. This part does not count towards the word limit.
Just before part 9, add one line that starts with "Researched so far:" and gives only the names of all items, earlier ones included.
The old transcript is archived for 3 days and then deleted, so put everything needed in the note.
Never include secret values.`

// Both scripts below read line by line: Node cannot hold a transcript over 512 MB in one string.
// Prints the session's name: the one the user gave it, else the generated one.
const TITLE_JS = "let c,a;const r=require('readline').createInterface({input:require('fs').createReadStream(process.argv[1]),crlfDelay:Infinity});r.on('line',l=>{if(!l.includes('-title'))return;try{const o=JSON.parse(l);if(o.type==='custom-title')c=o.customTitle;if(o.type==='ai-title')a=o.aiTitle}catch{}});r.on('close',()=>process.stdout.write(c||a||''))"
// Prints when the transcript's first entry was written. A cleared session gets a new transcript, so this is the age since start or last rollover.
const BORN_JS = "const r=require('readline').createInterface({input:require('fs').createReadStream(process.argv[1]),crlfDelay:Infinity});let done;r.on('line',l=>{if(done)return;try{const t=Date.parse(JSON.parse(l).timestamp);if(t){done=1;process.stdout.write(String(t),()=>process.exit(0))}}catch{}})"
// argv: archive root[, transcript, session id]. Drops archives older than 3 days, then moves the transcript and its folder in.
const ARCHIVE_JS = "const fs=require('fs'),path=require('path'),[root,p,id]=process.argv.slice(1);for(const n of fs.existsSync(root)?fs.readdirSync(root):[]){const d=path.join(root,n);if(Date.now()-fs.statSync(d).mtimeMs>3*864e5)fs.rmSync(d,{recursive:true,force:true})}if(p){const to=path.join(root,id);fs.mkdirSync(to,{recursive:true});for(const f of [p,p.slice(0,-6)])if(fs.existsSync(f))fs.renameSync(f,path.join(to,path.basename(f)));const now=new Date();fs.utimesSync(to,now,now)}"

// argv: archived transcript, output file, session id. Adds every message the user typed, oldest first: compaction drops old wishes that no note can then recover.
// One file serves a whole line of rollovers and outlives the archive. Files unused for 30 days are dropped. Pasted keys in common formats are blanked.
const MESSAGES_JS = "const fs=require('fs'),[p,out,id]=process.argv.slice(1),w=[];const r=require('readline').createInterface({input:fs.createReadStream(p),crlfDelay:Infinity});r.on('line',l=>{if(!l.includes('\"type\":\"user\"'))return;let j;try{j=JSON.parse(l)}catch{return}if(j.type!=='user'||j.isMeta||j.isSidechain||j.isCompactSummary)return;const c=j.message&&j.message.content;if(Array.isArray(c)&&c.some(b=>b.type==='tool_result'))return;const t=(typeof c==='string'?c:(c||[]).filter(b=>b.type==='text').map(b=>b.text).join(' ')).replace(/<system-reminder>[^]*?<.system-reminder>/g,'').replace(/\\b(apikey_|sk-|gh[pousr]_|github_pat_|xox[abp]-|AKIA)[A-Za-z0-9_-]{12,}/g,'[REDACTED]').trim();if(!t||/^(<(command-|local-command|task-notification)|.SYSTEM NOTIFICATION)/.test(t))return;w.push('['+String(j.timestamp).slice(0,16)+'] '+(t.length>4000?t.slice(0,4000)+' [cut]':t))});r.on('close',()=>{const path=require('path'),dir=path.dirname(out),nl=String.fromCharCode(10,10);fs.mkdirSync(dir,{recursive:true});for(const n of fs.readdirSync(dir)){const f=path.join(dir,n);if(path.resolve(f)!==path.resolve(out)&&Date.now()-fs.statSync(f).mtimeMs>30*864e5)fs.rmSync(f,{force:true})}fs.appendFileSync(out,'# Chat '+id+nl+w.join(nl)+nl)})"

// Outside projects/, so /resume does not list what is archived. Undefined for an unexpected layout.
const archiveRoot = (transcript: string) => {
  const m = /^(.*)[\\/]projects[\\/][^\\/]+[\\/][^\\/]+\.jsonl$/.exec(transcript)
  return m ? `${m[1]}/rollover-archive` : undefined
}

// The research index outgrows the rest of the note, so it lives in one file per project folder, outside the archive that expires.
const researchFile = (transcript: string) => {
  const m = /^(.*)[\\/]projects[\\/]([^\\/]+)[\\/][^\\/]+\.jsonl$/.exec(transcript)
  return m ? `${m[1]}/rollover-research/${m[2]}.md` : undefined
}
const messagesFile = (root: string, line: string) => `${root.slice(0, -'rollover-archive'.length)}rollover-messages/${line}.md`
// Which line of rollovers a chat belongs to: the id of the first chat in it.
const lineKey = (id: string) => `line:${id}`
const LAST_REPLY = "## Your last reply before the handoff (the user's next message may answer it)"

// Moves part 9 into the research file. Any failure keeps the full note.
async function shelveResearch($: any, note: string, transcript: string) {
  const file = researchFile(transcript)
  const end = note.indexOf(`\n${LAST_REPLY}`)
  const start = note.slice(0, end).search(/^#+ *9\. *Research index[ \t:]*$/m)
  if (!file || end < 0 || start < 0) return note
  const lines = note.slice(start, end).split('\n').slice(1).join('\n').trim()
  // Another part after the index would be moved with it.
  if (/^## /m.test(lines)) return note
  try {
    const old = (await $.fs.exists(file)) ? await $.fs.read(file) : '# Research index\n\nNewest entries are last. When a name appears twice, the later line is current.\n'
    if (lines) await $.fs.write(file, `${old.trimEnd()}\n\n## ${new Date(await $.clock.now()).toISOString().slice(0, 10)}\n${lines}\n`)
    else if (!(await $.fs.exists(file))) return note
  } catch {
    return note
  }
  return `${note.slice(0, start)}## 9. Research index
Everything researched, compared or rejected, with links and verdicts: ${file}. Grep it by name when the user mentions one of the names above, or before researching something again.
${note.slice(end)}`
}

// A running handoff is marked on disk, so a plugin update in the middle of it can start it again. Older marks are left alone.
const goingKey = (id: string) => `going:${id}`
const RESUME_WITHIN = 10 * 60e3

// The seconds tick, so a long wait does not look like a hang. Returns what stops it.
let ticking: { cancel: () => void } | undefined
async function progress($: any, step: string) {
  ticking?.cancel()
  const started = await $.clock.now()
  const last = Number(await $.store.get('noteMs').catch(() => 0)) || 0
  const usual = last ? `, last one took ${Math.round(last / 1000)} s` : ', usually about a minute'
  const show = (s: number) => $.ui.status(`rollover: ${step} (${s} s${usual}). Messages you send now follow in the new chat.`)
  show(0)
  let s = 0
  ticking = $.clock.every(1000, () => show(++s))
  return started
}
function stopProgress($: any) {
  ticking?.cancel()
  ticking = undefined
  $.ui.status(undefined)
}

const BUSY = 'rollover is moving to a fresh context. Try again in a moment.'

let pending: string | undefined
// A note being written. A message or /rollover that comes meanwhile waits for it instead of starting a second one.
let writing: Promise<boolean> | undefined
// A chat that was just reopened cannot write a note before its first reply: the fork needs that reply's snapshot.
let cold = false
// The finished note is also on disk, because reopening a chat or restarting the app empties memory.
// The number of user turns tells whether it still describes the whole chat.
const noteKey = (id: string) => `note:${id}`
async function keepNote($: any, text: string) {
  try {
    await $.store.set(noteKey(await $.session.id()), { text, turns: await $.session.turns() })
  } catch {}
}
async function dropNote($: any) {
  pending = undefined
  try {
    await $.store.delete(noteKey(await $.session.id()))
  } catch {}
}
async function storedNote($: any): Promise<string | undefined> {
  try {
    const kept: any = await $.store.get(noteKey(await $.session.id()))
    return kept && kept.turns === (await $.session.turns()) ? kept.text : undefined
  } catch {}
}
let turn = 0
let lastAnswer = ''
// The chat lastAnswer belongs to: /resume can switch chats in one process.
let answeredIn = ''
// The main turn that is running, or 'starting' between a prompt being let through and its turn.start. Clearing now would lose that prompt.
let running: string | undefined
// A prompt this plugin sent has not started its turn yet.
let sent = false
// /clear could orphan background work or a scheduled wake-up.
let busy = false
// A handoff is running with a message held, or one failed and is not retried before this time.
let handing = false
// Messages sent during a handoff. Letting one through would start a turn that the note misses or /clear cuts off.
let held: string[] = []
let retryAt = 0

// The fork reads the session from the prompt cache, so the note costs little more than its own output.
async function working($: any) {
  return busy || running !== undefined || sent || (await $.agent.list()).some((a: any) => a.status === 'running' || a.status === 'waiting')
}

// A prompt of this plugin, so the next typed message does not hand off before it is answered.
async function send($: any, text: string) {
  sent = true
  try {
    if ((await $.prompt.submit({ text, asUser: true }))?.drop === undefined) return true
  } catch {}
  sent = false
  return refill($, text, 'Your message could not be sent.')
}

// Puts a message back in the input box. False when no box can take it.
async function refill($: any, text: string, why: string) {
  try {
    if ((await $.prompt.fill({ text })).isFilled) {
      $.ui.toast(`${why} It is back in the input box.`)
      return true
    }
  } catch {}
  $.ui.toast(`${why} It is kept and offered again when this chat is reopened.`)
  return false
}

// Held messages are also on disk, because a plugin reload or an exit empties memory and cancels the handoff.
const heldKey = (id: string) => `held:${id}`

async function hold($: any, text: string) {
  handing = true
  held.push(text)
  try {
    await $.store.set(heldKey(await $.session.id()), held)
  } catch {}
}

// Ends a handoff, whether or not it worked: everything held is sent, in order.
async function release($: any, from: string) {
  const text = held.join('\n\n')
  held = []
  handing = false
  await $.store.delete(goingKey(from))
  // /rollover with nothing typed since.
  if (!text) return
  const now = await $.session.id()
  if (await send($, text)) await $.store.delete(heldKey(now))
  else await $.store.set(heldKey(now), [text])
  if (from !== now) await $.store.delete(heldKey(from))
}

// A plugin update or restart empties lastAnswer, so the transcript is the fallback.
async function lastReply($: any) {
  if (lastAnswer && answeredIn === (await $.session.id())) return lastAnswer
  try {
    return (await $.session.messages()).filter((m: any) => m.role === 'assistant' && m.text.trim()).at(-1)?.text ?? ''
  } catch {
    return ''
  }
}

function prepare($: any): Promise<boolean> {
  writing ??= write($).finally(() => (writing = undefined))
  return writing
}

async function write($: any) {
  const at = turn
  if (await working($)) return false
  const answer = await lastReply($)
  const reply = await $.model.fork({ prompt: PROMPT })
  cold = !reply?.isAnswered
  // A short reply is a failed note: keep the session as it is.
  if (!reply?.isAnswered || reply.text.length < 200 || at !== turn || running !== undefined || sent) return false
  pending = `Automatic handoff: the earlier conversation in this folder was cleared to free context. Its transcript is archived for 3 days. Use the note below to continue. It grants no new approval for destructive or outward-facing actions.

${reply.text}

${LAST_REPLY}
${answer}`
  await keepNote($, pending)
  // During a handoff the running count stays on screen.
  if (!handing) $.ui.status('rollover: next message starts a fresh context')
  return true
}

async function rollover($: any, note: string) {
  const id = await $.session.id()
  try {
    await $.store.set('lastNote', note)
    const { transcriptPath } = await $.session.info()
    const title = transcriptPath ? (await $.process.run(['node', '-e', TITLE_JS, transcriptPath])).stdout.trim() : ''
    const root = transcriptPath.endsWith(`${id}.jsonl`) ? archiveRoot(transcriptPath) : undefined
    if (running !== undefined || sent) throw new Error('another message is being answered')
    await $.command.run({ command: 'clear' })
    // The old session is moved only once a different one holds the note.
    if ((await $.session.id()) === id) throw new Error('the session was not cleared')
    await $.store.set(heldKey(await $.session.id()), held)
    const short = await shelveResearch($, note, transcriptPath)
    const line = String((await $.store.get(lineKey(id))) ?? id)
    await $.store.set(lineKey(await $.session.id()), line)
    await $.store.delete(lineKey(id))
    await $.store.delete(noteKey(id))
    const messages = root ? messagesFile(root, line) : ''
    const carried = root ? `${short}

Every message the user typed in the old chat and in the chats before it: ${messages}. Search it before you change something they may have decided earlier, and when they refer to earlier feedback.
Old transcript, if the note is missing something (grep it): ${root}/${id}/${id}.jsonl` : short
    const added = await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: carried }] } })
    if (added.deny !== undefined) throw new Error(added.deny)
    if (title) await $.command.run({ command: 'rename', args: title })
    if (root) {
      const moved = await $.process.run(['node', '-e', ARCHIVE_JS, root, transcriptPath, id])
      if (moved.exitCode !== 0) throw new Error(moved.stderr)
      const listed = await $.process.run(['node', '-e', MESSAGES_JS, `${root}/${id}/${id}.jsonl`, messages, id])
      if (listed.exitCode !== 0) throw new Error(listed.stderr)
    }
    $.ui.log(`rollover: done. This is the new chat, and the handoff note is loaded.${held.length ? ' Sending your message now.' : ' Send your next message.'}`)
  } catch (error) {
    $.ui.log(`rollover: the handoff did not finish, and the old chat is kept. Reason: ${error instanceof Error ? error.message : error}`)
  }
  stopProgress($)
  // The held message is sent whether or not the clear worked, so it is never lost.
  await release($, id)
}

async function olderThan($: any, ms: number) {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath) return false
  const born = Number((await $.process.run(['node', '-e', BORN_JS, transcriptPath])).stdout)
  return born > 0 && (await $.clock.now()) - born > ms
}

// Both are required: a context over the limit in a chat that is old enough. 0 days drops the age condition.
async function due($: any, limit: number, minAge: number) {
  return ((await $.session.usage()).context.tokens ?? 0) > limit && (!minAge || (await olderThan($, minAge)))
}

// Lets a prompt through and marks its turn as starting, unless another hook drops it.
async function pass(e: any, next: any) {
  const starts = !e.command && !e.turnId && running === undefined
  if (starts) running = 'starting'
  try {
    const result = await next(e)
    if (starts && result?.drop !== undefined && running === 'starting') running = undefined
    return result
  } catch (error) {
    if (starts && running === 'starting') running = undefined
    throw error
  }
}

// Typed messages are held from here on, so every path ends by sending them.
async function holdAndRollover($: any, asked = false) {
  const had = pending !== undefined
  let ready = had
  try {
    const started = await progress($, ready ? 'moving to the new chat' : 'writing the handoff note')
    await $.store.set(goingKey(await $.session.id()), { at: started, asked })
    const joined = writing !== undefined
    // A joined note may have been started before the last reply and come back stale.
    if (!ready) ready = (await prepare($)) || (joined && (await prepare($)))
    if (ready && !joined && !had) await $.store.set('noteMs', (await $.clock.now()) - started)
  } catch {}
  const note = pending
  pending = undefined
  if (ready && note) return rollover($, note)
  // Another message got in first: try again after its answer. Otherwise the note failed.
  // A reopened chat gets its note after this answer, so only a bad note waits an hour.
  if (!asked && !cold && running === undefined && !sent) retryAt = (await $.clock.now()) + 3600e3
  const why = cold ? 'this chat was just reopened. The note is written after the next reply' : (await working($)) ? 'a reply, an agent or background work is still running' : 'Claude returned no usable note'
  stopProgress($)
  $.ui.log(`rollover: no handoff, because ${why}. This chat continues.${asked ? ' Type /rollover to try again.' : ''}`)
  await release($, await $.session.id())
}

export const register: Register = (on, options) => {
  const limit = Number(options?.limitTokens ?? 300000)
  const minAge = Number(options?.minAgeDays ?? 0) * 864e5

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'rollover', description: 'Hand off to a fresh context now. Messages sent meanwhile follow in the new chat' })
    const root = archiveRoot((await $.session.info()).transcriptPath)
    if (root) await $.process.run(['node', '-e', ARCHIVE_JS, root])
    // Left over from a handoff that a reload or an exit cut off. Offered, not sent: it may be old by now.
    const key = heldKey(await $.session.id())
    const left = handing ? undefined : await $.store.get(key)
    const going: any = handing ? undefined : await $.store.get(goingKey(await $.session.id()))
    if (going && (await $.clock.now()) - going.at < RESUME_WITHIN) {
      handing = true
      held = Array.isArray(left) ? left : []
      $.ui.log('rollover: the plugin was reloaded during a handoff. Starting it again.')
      $.clock.after(0, () => void holdAndRollover($, going.asked))
    } else if (going) await $.store.delete(goingKey(await $.session.id()))
    if (!handing && Array.isArray(left) && left.length) {
      if (await refill($, left.join('\n\n'), 'A handoff was interrupted before your message was sent.')) await $.store.delete(key)
    }
    return next(e)
  })

  on('command.run', async ($, e, next) => {
    // This plugin's own /clear and /rename have another origin.
    if (handing && (e.origin?.kind === 'composer' || e.origin?.kind === 'bridge')) return { text: BUSY }
    if (e.command !== 'rollover') return next(e)
    if (handing) return { text: BUSY }
    handing = true
    // $.clock.after runs once this dispatch resolves, so the fork does not hold the command.
    $.clock.after(0, () => void holdAndRollover($, true))
    return { text: 'Writing the handoff note, usually about a minute. The line under the input box counts the seconds. Messages you send now are kept and sent in the new chat.' }
  })

  on('classic.Stop', ($, e, next) => {
    busy = Boolean(e.background_tasks?.length || e.session_crons?.length)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    // A new turn makes the note stale.
    turn++
    running = e.turnId
    sent = false
    await dropNote($)
    $.ui.status(undefined)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (!e.agentId || e.turnId === running) running = undefined
    const result = await next(e)
    if (!e.agentId && e.reason === 'answer') {
      lastAnswer = e.answer
      answeredIn = await $.session.id()
      if (await due($, limit, minAge)) $.clock.after(0, () => void prepare($).catch(() => false))
    }
    return result
  })

  on('prompt.submit', async ($, e, next) => {
    const typed = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    // A resubmit cannot carry these, so they have to wait for the new chat.
    if (handing && typed && (e.command || e.attachments)) {
      $.clock.after(0, () => void refill($, e.text, 'Commands and attachments cannot be kept during a handoff. Add the attachment again when it is done.'))
      return { drop: `Not an error: ${BUSY}` }
    }
    // Commands, attachments and mid-turn prompts pass through: a resubmit could not carry them.
    if (!typed || e.command || e.attachments || e.turnId) return pass(e, next)
    if (handing) {
      await hold($, e.text)
      return { drop: 'Not an error: added to your waiting message. Both are sent when the handoff is done.' }
    }
    // Queued messages arrive in one burst: an earlier one is about to be answered, so this one joins it.
    if (running !== undefined || sent) return pass(e, next)
    pending ??= await storedNote($)
    if (!pending) {
      // A chat can come of age while it sits idle, after its last turn already ended.
      // A note already being written is waited for, whatever happened before.
      if ((writing === undefined && (await $.clock.now()) < retryAt) || !(await due($, limit, minAge)) || (await working($))) return pass(e, next)
      await hold($, e.text)
      $.clock.after(0, () => void holdAndRollover($))
      return { drop: 'Not an error: rollover is writing a handoff note for this large chat. Your message is saved and is sent by itself in about a minute.' }
    }
    const note = pending
    pending = undefined
    await hold($, e.text)
    $.clock.after(0, () => void rollover($, note))
    return { drop: 'Not an error: rollover is moving to a fresh context. Your message is sent by itself in a moment.' }
  })
}
