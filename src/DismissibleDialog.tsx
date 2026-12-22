import { useRef, type ComponentProps, type MouseEvent, type PointerEvent } from 'react'

function isBackdrop(event: MouseEvent<HTMLDialogElement> | PointerEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
  return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom
}

export function DismissibleDialog({ onPointerDown, onClick, onClose, ...props }: ComponentProps<'dialog'>) {
  const pressOnBackdrop = useRef(false)
  return <dialog {...props} closedby="any" onClose={event => { if (event.target === event.currentTarget) onClose?.(event) }} onPointerDown={event => {
    pressOnBackdrop.current = isBackdrop(event)
    onPointerDown?.(event)
  }} onClick={event => {
    onClick?.(event)
    const dialog = event.currentTarget
    if (!event.defaultPrevented && pressOnBackdrop.current && isBackdrop(event) &&
      dialog.open && !('closedBy' in HTMLDialogElement.prototype)) {
      if (typeof dialog.requestClose === 'function') dialog.requestClose()
      else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close()
    }
    pressOnBackdrop.current = false
  }}/>
}
