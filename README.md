# rollover

A Claude Code plugin that moves a large chat into a fresh session without losing track of the work.

When a chat passes 300K tokens, Claude writes a handoff note after its reply. Your next message clears the session, puts the note in the new one and is then sent there. `/rollover` does the same at once, at any size.

## What happens to your messages

- Messages you type during a handoff are kept and sent in the new chat, in order.
- Commands and attachments cannot be kept. They are refused during a handoff, and their text goes back in the input box.
- If a handoff is interrupted or fails, your message is sent in the old chat or put back in the input box.
- A line under the input box counts the seconds, and the chat shows when the handoff is done or why it failed.
- If the plugin is updated during a handoff, the handoff starts again by itself. A finished note survives a restart of the app.
- A chat that was just reopened answers one message first, and hands off on the next.
- A handoff does not start while a reply, an agent or background work is running.

## What is saved

All paths are under `~/.claude`.

| What | Where | Kept for |
|---|---|---|
| Old chat | `rollover-archive/<session id>/` | 3 days |
| Every message you typed, across repeated rollovers | `rollover-messages/<first session id>.md` | 30 days after its last use |
| Everything researched, with links and verdicts | `rollover-research/<project folder>.md` | Until you delete it |

## Settings

| Option | Default | Meaning |
|---|---|---|
| `limitTokens` | 300000 | Hand off above this context size |
| `minAgeDays` | 0 | Do not hand off before the chat is this old |

## Development

```sh
claude plugin test .
claude plugin validate .
```

## License

MIT
