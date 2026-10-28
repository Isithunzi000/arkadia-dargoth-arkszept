import {defineConfig} from '@playwright/test';

// Konfig pod testy arkszept. Zaklada, ze:
//   - ten plik lezy w ROOT klona arkadia-web-client-extension,
//   - klient jest zbudowany (yarn build) i serwowany na porcie 4174
//     (yarn preview --port 4174; robi to run.sh),
//   - chromium: env ARKSZEPT_CHROMIUM albo systemowy /usr/bin/chromium,
//   - firefox i webkit: binarki playwrighta (npx playwright install).
//
// Macierz przegladarek (fala E0, 2026-09-22): gracze siedza na roznych
// engine'ach, wiec caly zestaw musi przechodzic na chromium, firefoksie
// i webkicie. Sonda empiryczna na lokalnych binarkach playwright 1.56:
//   - chromium: pelne mozliwosci (fake mic flagami, webm/opus, AVIF, webp),
//   - firefox: fake mic via firefoxUserPrefs (streams.fake +
//     permission.disabled), webm/opus OK, AVIF/webp/AudioContext 8k OK,
//   - webkit: BRAK fake mic i MediaRecorder w buildzie playwrighta ->
//     testy mikrofonowe skipuja sie (test.skip w media.spec.ts);
//     AVIF/webp/AudioContext 8k dzialaja. Uwaga: PW-webkit dekoduje
//     webm przez GStreamera, czego realny Safari nie robi - tor Safari
//     (libopus-WASM, decyzja 23) pokrywa vitest prod-adapter i test
//     glosu z pliku.
//
// Dwa zestawy (oba w jednym teconku, workers: 1):
//   - arkszept.spec.ts  - macierz glowna (17 testow, twarde asercje),
//   - audit-*.spec.ts   - audyt eksploracyjny (tylko gdy brak SKIP_AUDIT).
// Audyt mozna pominac: ARKSZEPT_SKIP_AUDIT=1 (run.sh robi to automatycznie
// przy --skip-audit).
const audit = process.env.ARKSZEPT_SKIP_AUDIT === '1' ? [] : ['audit-*.spec.ts'];

export default defineConfig({
    testDir: './e2e',
    // media.spec.ts: glos (fake mic) + obraz na zywym kliencie; sam
    // uruchamia osobna przegladarke z fake-media (silnik wg projektu)
    testMatch: ['arkszept.spec.ts', 'media.spec.ts', 'media3.spec.ts', 'reakcje.spec.ts', 'telepatia.spec.ts', 'multicast.spec.ts', 'kompozer.spec.ts', 'lista.spec.ts', 'mute.spec.ts', 'media2.spec.ts', 'interlock.spec.ts', 'entropia.spec.ts', 'wizualny.spec.ts', 'vos6.spec.ts', 'parowanie-blad.spec.ts', 'parowanie-reboot.spec.ts', 'permutacje.spec.ts', ...audit],
    // 900 s: webkit importuje ZIP 2x w beforeAll (bundling esbuild-wasm
    // ~200-360 s na sztuke na wolniejszych runnerach) + parowanie - 420 s
    // za malo (E2: beforeAll hook timeout na webkit, 2026-09-22). Timeout
    // to sufit, szybkie silniki nic nie traca.
    timeout: 900 * 1000,
    expect: {timeout: 15 * 1000},
    workers: 1,
    reporter: [['list']],
    use: {
        baseURL: 'http://127.0.0.1:4174',
        // jawne limity: akcja bez timeoutu = nieskonczony auto-wait
        // (domyslny actionTimeout to 0 = bez limitu) i zawieszenie testu
        actionTimeout: 15000,
        // 120 s: na obciazonym runnerze pierwsze goto klienta (setki
        // assetow rolldowna, zimna cache) przekracza 30 s (E7 2026-09-23)
        navigationTimeout: 120000,
        screenshot: 'only-on-failure',
    },
    projects: [
        {
            name: 'chromium',
            use: {
                browserName: 'chromium',
                launchOptions: {executablePath: process.env.ARKSZEPT_CHROMIUM ?? '/usr/bin/chromium'},
            },
        },
        {name: 'firefox', use: {browserName: 'firefox'}},
        // shard webkita na dwa joby (CI 2026-09-23): bundling esbuild-wasm
        // przy imporcie ZIP-a potrafi przekroczyc 600 s na runnerze i caly
        // zestaw w jednym jobie nie miescil sie w limitach; kazdy shard ma
        // polowe importow. hook timeout rosnie z configu, nie z describe.
        {
            name: 'webkit-a',
            use: {browserName: 'webkit'},
            testMatch: ['arkszept.spec.ts', 'media.spec.ts', 'reakcje.spec.ts', 'telepatia.spec.ts', 'wizualny.spec.ts'],
            timeout: 2_700_000,
        },
        {
            name: 'webkit-b',
            use: {browserName: 'webkit'},
            testMatch: ['multicast.spec.ts', 'kompozer.spec.ts', 'lista.spec.ts', 'mute.spec.ts', 'media2.spec.ts', 'media3.spec.ts', 'interlock.spec.ts', 'entropia.spec.ts', 'vos6.spec.ts', 'parowanie-blad.spec.ts', 'parowanie-reboot.spec.ts', 'permutacje.spec.ts'],
            timeout: 2_700_000,
        },
    ],
});
