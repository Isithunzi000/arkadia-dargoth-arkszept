// One identity of the active character for storage and asynchronous operations.
// The token is immutable: a later change of currentCharacter never recalculates
// the prefix of an already started operation. A missing/invalid read closes the context instead
// of rolling data back to the shared, unprefixed space.
export function createCharacterContext(storage, key) {
    let current = null;
    let generation = 0;

    function readName() {
        try {
            const raw = storage.getItem(key);
            if (typeof raw !== "string") return null;
            const name = raw.trim();
            return name === "" ? null : name;
        } catch {
            return null;
        }
    }

    function refresh() {
        const name = readName();
        if ((current === null && name === null) ||
            (current !== null && current.name === name)) {
            return { changed: false, previous: current, current: current };
        }
        const previous = current;
        generation += 1;
        current = name === null ? null : Object.freeze({
            name: name,
            prefix: name + ":",
            generation: generation,
        });
        return { changed: true, previous: previous, current: current };
    }

    refresh();

    return {
        capture() {
            return current;
        },
        refresh,
        isCurrent(token) {
            return token !== null && token !== undefined && token === current && readName() === token.name;
        },
        storageKey(token, base) {
            if (token === null || token === undefined) return null;
            return token.prefix + base;
        },
    };
}
