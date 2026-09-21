// ---------------------------------------------------------------------------
// ArkSzept U7c: kuratorski zestaw emoji pickera (sekcje + polskie nazwy
// do wyszukiwarki). Zero zaleznosci, czysta data. Straznik: ios.test.mjs
// nie - tests/test_ui.py (TestU7EmojiStatic) + suite rt.
// ---------------------------------------------------------------------------

export const EMOJI_SECTIONS = [
    {
        name: "Uśmiechy",
        items: [
            { ch: "😀", name: "szeroki uśmiech" },
            { ch: "😄", name: "uśmiech z oczami" },
            { ch: "😁", name: "uśmiech zęby" },
            { ch: "😂", name: "śmiech łzy" },
            { ch: "🙂", name: "lekki uśmiech" },
            { ch: "😉", name: "puszczenie oka" },
            { ch: "😏", name: "uśmieszek" },
            { ch: "😎", name: "okulary cwaniak" },
            { ch: "🤔", name: "zastanawianie" },
            { ch: "🙃", name: "odwrócony uśmiech" },
            { ch: "😴", name: "sen" },
            { ch: "🤫", name: "cisza szept" },
            { ch: "🙁", name: "smutna mina" },
            { ch: "😢", name: "płacz" },
            { ch: "😠", name: "złość" },
            { ch: "😱", name: "strach" },
        ],
    },
    {
        name: "Reakcje",
        items: [
            { ch: "👍", name: "łapka w górę tak" },
            { ch: "👎", name: "łapka w dół nie" },
            { ch: "👏", name: "brawa" },
            { ch: "🙏", name: "dziękuję prośba" },
            { ch: "💪", name: "siła muskuły" },
            { ch: "🤝", name: "zgoda uścisk" },
            { ch: "✌️", name: "victoria pokój" },
            { ch: "🤞", name: "trzymaj kciuki" },
            { ch: "👋", name: "cześć machanie" },
            { ch: "🫡", name: "salutowanie" },
        ],
    },
    {
        name: "Serca",
        items: [
            { ch: "❤️", name: "serce czerwone" },
            { ch: "🧡", name: "serce pomarańczowe" },
            { ch: "💛", name: "serce żółte" },
            { ch: "💚", name: "serce zielone" },
            { ch: "💙", name: "serce niebieskie" },
            { ch: "💜", name: "serce fioletowe" },
            { ch: "🖤", name: "serce czarne" },
            { ch: "🤍", name: "serce białe" },
            { ch: "💔", name: "złamane serce" },
            { ch: "💖", name: "serce błysk" },
        ],
    },
    {
        name: "Gra",
        items: [
            { ch: "⚔️", name: "miecze walka atak" },
            { ch: "🗡️", name: "sztylet miecz" },
            { ch: "🛡️", name: "tarcza obrona" },
            { ch: "🏹", name: "łuk strzała" },
            { ch: "🪄", name: "różdżka magia czar" },
            { ch: "📜", name: "zwoj pergamin quest" },
            { ch: "🗺️", name: "mapa" },
            { ch: "⚗️", name: "alembik alchemia" },
            { ch: "🧪", name: "mikstura probówka" },
            { ch: "💎", name: "klejnot gem" },
            { ch: "💰", name: "worek złota" },
            { ch: "🪙", name: "moneta złoto" },
            { ch: "👑", name: "korona" },
            { ch: "🏰", name: "zamek" },
            { ch: "🐉", name: "smok" },
            { ch: "💀", name: "czaszka śmierć" },
            { ch: "☠️", name: "czaszka kości niebezpieczeństwo" },
            { ch: "🩸", name: "krew rana" },
            { ch: "🔥", name: "ogień" },
            { ch: "⚡", name: "błyskawica" },
            { ch: "❄️", name: "śnieg mróz" },
            { ch: "🌙", name: "księżyc noc" },
            { ch: "⭐", name: "gwiazda" },
            { ch: "🏆", name: "puchar zwycięstwo" },
        ],
    },
    {
        name: "Gesty i ludzie",
        items: [
            { ch: "🫢", name: "zakryte usta" },
            { ch: "🤷", name: "wzruszenie ramion" },
            { ch: "🙄", name: "przewrócenie oczami" },
            { ch: "😤", name: "furia para nosem" },
            { ch: "🥳", name: "impreza" },
            { ch: "🤗", name: "przytulenie" },
            { ch: "🫠", name: "rozpływanie" },
        ],
    },
    {
        name: "Przyroda i czas",
        items: [
            { ch: "🌲", name: "drzewo las" },
            { ch: "🌊", name: "fala woda" },
            { ch: "⛰️", name: "góra" },
            { ch: "🌧️", name: "deszcz" },
            { ch: "☀️", name: "słońce dzień" },
            { ch: "🌅", name: "wschód świt" },
            { ch: "🕐", name: "zegar czas" },
            { ch: "⏳", name: "klepsydra czekanie" },
            { ch: "🍺", name: "piwo kufel" },
            { ch: "🍖", name: "mięso jedzenie" },
        ],
    },
];

// splaszczona lista (pomocniczo do filtrowania)
export const EMOJI_ALL = EMOJI_SECTIONS.flatMap((s) => s.items);
