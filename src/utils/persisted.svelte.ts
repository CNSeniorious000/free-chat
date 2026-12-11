import { persistedState as createPersistedState } from 'svelte-persisted-state'

// svelte-persisted-state@1.4.x reads storage once outside its try/catch, so a denied
// localStorage (e.g. Safari ITP) throws while the store is created and the component
// never mounts. Fall back to session-memory state instead.
export const persistedState: typeof createPersistedState = (key, initialValue, options) => {
  try {
    return createPersistedState(key, initialValue, options)
  } catch {
    const beforeWrite = options?.beforeWrite ?? ((value: typeof initialValue) => value)
    let state = $state(initialValue)

    // mirror updateStorage: run beforeWrite so its side effects (e.g. the
    // localStorageSet event) keep driving the app, and route hook errors to onWriteError
    const write = (newValue: typeof initialValue) => {
      try {
        state = beforeWrite(newValue)
      } catch(error) {
        const onWriteError = options?.onWriteError ?? console.error
        onWriteError(error)
        state = newValue
      }
    }

    return {
      get value() { return state },
      set value(newValue) { write(newValue) },
      get current() { return state },
      set current(newValue) { write(newValue) },
      reset() { write(initialValue) },
    }
  }
}
