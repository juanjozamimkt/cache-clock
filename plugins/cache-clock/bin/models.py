"""Prints each chat's model changes, from its transcript: one line per change, "<chat> <ms> <model>".

The chats come as arguments, named as Cache Clock's log names them: the first 8 characters of
the session id. Since 0.9.3 the log notes the model with each ping; the older lines get it here.
The whole transcript is read, so a chat that changed model mid-way is priced by the right one."""
import glob, json, os, sys
from datetime import datetime

for chat in sys.argv[1:]:
    if not chat.isalnum():
        continue
    paths = glob.glob(os.path.expanduser(f'~/.claude/projects/*/{chat}*.jsonl'))
    if not paths:
        continue
    last = ''
    with open(paths[0], 'rb') as f:
        for raw in f:
            # Most lines are not replies: skipped before parsing, a transcript can be 100 MB.
            if b'"assistant"' not in raw or b'"model"' not in raw:
                continue
            try:
                j = json.loads(raw)
            except Exception:
                continue
            if j.get('type') != 'assistant' or j.get('isSidechain'):
                continue
            model = str((j.get('message') or {}).get('model') or '')
            at = str(j.get('timestamp') or '')
            # '<synthetic>' marks a message Claude Code wrote itself (an error notice), not a reply.
            if not model.startswith('claude') or not at or model == last:
                continue
            try:
                ms = int(datetime.fromisoformat(at.replace('Z', '+00:00')).timestamp() * 1000)
            except ValueError:
                continue
            print(chat, ms, model)
            last = model
