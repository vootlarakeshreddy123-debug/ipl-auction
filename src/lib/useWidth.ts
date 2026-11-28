import { useLayoutEffect, useRef, useState } from 'react'

/**
 * Width of an element's own box, kept live with ResizeObserver.
 * Layout decisions that must follow the space the panel actually has (not the browser window) use this,
 * because the admin sidebar and page padding make the window width a poor guide.
 */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setW(Math.round(el.getBoundingClientRect().width))
    read()
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', read); return () => window.removeEventListener('resize', read) }
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}
