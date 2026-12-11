import { persistedState as createPersistedState } from 'svelte-persisted-state'

// svelte-persisted-state@1.4.x reads storage once outside its try/catch, so a denied
// localStorage (e.g. Safari ITP) throws while the store is created and the component
// never mounts. Fall back to session-memory state instead.
export const persistedState: typeof createPersistedState = (key, initialValue, options) => {
  try {
    return createPersistedState(key, initialValue, options)
  } catch {
    let state = $state(initialValue)
    return {
      get value() { return state },
      set value(newValue) { state = newValue },
      get current() { return state },
      set current(newValue) { state = newValue },
      reset() { state = initialValue },
    }
  }
}
