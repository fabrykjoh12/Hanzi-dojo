// What the Android hardware Back button closes BEFORE it means "leave".
//
// The router only knows about screens that have a URL. A great deal of this app
// lives inside one: the whole welcome wizard, sign-in, the first-run questions
// and Home's guided tour all sit at `/`, and every sheet, lookup and settings
// panel sits on top of whatever screen opened it. `backAction` (nativeShell.js)
// sees only the path, so Back in the middle of any of those closed the app from
// `/` — answers and all — or skipped past the open sheet and left the screen.
//
// So whoever puts something on screen that Back should undo says so here, and
// NativeShellBridge asks this stack first. Newest first: the thing opened last
// is the thing in front of the learner. Pure module, no React — the hook is
// useBackHandler.js.

const handlers = []

// Register a handler and get back the function that removes it. A handler may
// return `false` to decline ("nothing of mine is open"); anything else counts as
// having dealt with the press.
export function pushBackHandler(fn) {
  const entry = { fn }
  handlers.push(entry)
  return () => {
    const at = handlers.indexOf(entry)
    if (at !== -1) handlers.splice(at, 1)
  }
}

// Offer a Back press to whatever is open. True when something took it; false
// means the press is still the router's (or, on an idle Home, the exit).
export function consumeBack() {
  // Over a copy: closing a sheet unregisters its handler while we are here.
  const open = handlers.slice()
  for (let i = open.length - 1; i >= 0; i--) {
    try {
      if (open[i].fn() !== false) return true
    } catch (err) {
      // A handler that throws must not turn Back into a dead button. Say so,
      // and let the next one — in the end the router — have the press.
      console.error('back handler failed', err)
    }
  }
  return false
}

// Tests only — the stack is process-wide by design, like the button itself.
export function resetBackHandlers() {
  handlers.length = 0
}
