/**
 * Shared storage adapter. Sync is required by the atomic session persist:
 * an asynchronous result does not confirm the write and always blocks operations.
 * Async serves settings and contacts, which can wait for the result.
 */
export function createStorageAdapter(backend) {
  function isThenable(value) {
    return value !== null && (typeof value === "object" || typeof value === "function") &&
      typeof value.then === "function";
  }

  function syncResult(operation) {
    let result;
    try {
      result = operation();
    } catch {
      return false;
    }
    if (isThenable(result)) {
      // Handle reject, but never treat it as a completed write.
      Promise.resolve(result).catch(() => undefined);
      return false;
    }
    return result !== false;
  }

  async function asyncResult(operation) {
    try {
      const result = await operation();
      return result !== false;
    } catch {
      return false;
    }
  }

  return {
    setSync(key, value) {
      return syncResult(() => backend.setItem(key, value));
    },
    removeSync(key) {
      return syncResult(() => backend.removeItem(key));
    },
    set(key, value) {
      return asyncResult(() => backend.setItem(key, value));
    },
    remove(key) {
      return asyncResult(() => backend.removeItem(key));
    },
  };
}

export function createLocalStorageAdapter(storage) {
  return createStorageAdapter(storage);
}
