const pending = new Map<string, Promise<void>>()

export function saveLibraryCorrections(id: string, patch: Record<string, string | number | null>) {
  const previous = pending.get(id) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(async () => {
    const response = await fetch('/api/library/songs/' + id + '/corrections', {
      method: 'PATCH', headers: { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
    })
    if (!response.ok) throw new Error('Could not save analysis correction')
  })
  pending.set(id, next)
  void next.finally(() => { if (pending.get(id) === next) pending.delete(id) }).catch(() => {})
  return next
}
