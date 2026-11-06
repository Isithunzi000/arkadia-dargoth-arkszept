/**
 * Wspolny adapter storage. Sync jest wymagany przez atomowy persist sesji:
 * wynik asynchroniczny nie potwierdza zapisu i zawsze blokuje operacje.
 * Async sluzy ustawieniom i kontaktom, ktore moga poczekac na wynik.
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
            // Obsluz reject, ale nigdy nie uznaj go za zakonczony zapis.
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
