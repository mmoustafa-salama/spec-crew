---
name: ui
description: Open the crew's review page in the browser, a read-only board of every feature with its documents, findings, checks and pull request text. Use when the owner asks to see the board, the review page or the crew's work in a browser.
argument-hint: "[--port 4795]"
---
Start the review page for the owner. It only reads the crew's files; approvals stay typed in Claude Code.

1. Run `crew ui $ARGUMENTS` in the background (it keeps running until it is stopped). It opens the browser by itself.
2. Read its first lines and give the owner the `Review page:` link, in case the browser did not open. The link carries an access token for this computer only, so do not put it anywhere else.
3. If it says the port is in use, the page is probably running already from an earlier start: tell the owner to use the tab they have, or `http://127.0.0.1:4795/` in the same browser. Start a second one with `--port` only when they ask.

Do not stop the page yourself unless the owner asks. Change nothing else.
