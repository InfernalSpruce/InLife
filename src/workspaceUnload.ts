export function workspaceUnloadGuard(target: EventTarget) {
  let latest: Promise<boolean> | undefined
  const warn = (event: Event) => event.preventDefault()
  const clear = () => {
    latest = undefined
    target.removeEventListener('beforeunload', warn)
  }
  return {
    watch(write: Promise<boolean>) {
      latest = write
      target.addEventListener('beforeunload', warn)
      void write.then(saved => { if (saved && latest === write) clear() })
    },
    clear,
  }
}
