import { useEffect, useRef } from 'react'
import { pushBackHandler } from './backStack'

// While `active`, the Android hardware Back button calls `onBack` instead of
// leaving the screen (backStack.js says why). Pass exactly what the on-screen
// Back / Close control does, so the two can never disagree. Costs nothing on
// the web and on iOS: no button, no caller.
//
// The callback is read through a ref so that registering depends on `active`
// alone. Re-registering on every render would move a parent's handler in front
// of a sheet opened on top of it, and Back would close the wrong one.
export function useBackHandler(active, onBack) {
  const ref = useRef(onBack)
  useEffect(() => { ref.current = onBack })
  useEffect(() => {
    if (!active) return undefined
    return pushBackHandler(() => ref.current())
  }, [active])
}
