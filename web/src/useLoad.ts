import { useEffect, useState } from 'react'
import { errorMessage } from './api'

interface LoadState<T> {
  data: T | undefined
  error: string | null
  loading: boolean
}

// Runs `load` whenever `deps` change and exposes data / error / loading.
// `reload()` re-runs it after a create, update or delete.
// `cancelled` drops a stale response if the month changes mid-request.
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<LoadState<T>>({ data: undefined, error: null, loading: true })
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    setState((s) => ({ ...s, loading: true }))
    load().then(
      (data) => !cancelled && setState({ data, error: null, loading: false }),
      (err) => !cancelled && setState((s) => ({ ...s, error: errorMessage(err), loading: false })),
    )
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version])

  return { ...state, reload: () => setVersion((v) => v + 1) }
}
