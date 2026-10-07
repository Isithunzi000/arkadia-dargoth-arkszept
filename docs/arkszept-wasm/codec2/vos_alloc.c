/*
 * vos_alloc.c — deterministic allocator shim for the ArkSzept codec2 build.
 *
 * Upstream codec2 (drowe67/codec2 @310777b) reads uninitialized heap memory
 * during codec2_create()/decode on some modes.  On native platforms the first
 * allocation after process start lands on zero-filled pages, so the reference
 * behaviour (c2dec/c2enc in a fresh process) is effectively "allocation
 * returns zeroed memory".  In a long-lived wasm module, malloc instead reuses
 * freed memory and decode output drifts between sessions.
 *
 * Interposing malloc() to zero every allocation reproduces the fresh-process
 * reference semantics exactly and makes every codec2 state creation
 * deterministic, regardless of heap history.  calloc/realloc/free delegate to
 * the emscripten builtins unchanged.
 */
#include <stddef.h>
#include <string.h>
#include <emscripten/heap.h>

void *malloc(size_t size) {
    void *p = emscripten_builtin_malloc(size);
    if (p != NULL) memset(p, 0, size);
    return p;
}

void free(void *ptr) { emscripten_builtin_free(ptr); }

void *calloc(size_t nmemb, size_t size) {
    return emscripten_builtin_calloc(nmemb, size);
}

void *realloc(void *ptr, size_t size) {
    return emscripten_builtin_realloc(ptr, size);
}
