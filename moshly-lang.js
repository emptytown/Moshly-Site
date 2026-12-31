/**
 * Moshly Lang — the language of moshly.io's own pages: English, or Portuguese for whoever chose it.
 *
 * The choice is the cookie moshly_lang that every tool reads too (moshly-prefs.js saves it in the account).
 * Texts are written in English in the pages; the Portuguese for each one is in moshly-lang-pt.js, under the English.
 *
 *   <head>  <script src="/moshly-lang.js"></script>             loads the Portuguese only when it is needed
 *   <body>  …<script>MoshlyLang.page()</script> <script src=…>  translates what is written in the HTML
 *   scripts t('Delete {name}?', { name })                       translates what they write themselves
 *
 * `?lang=pt` (or en) in a page's address chooses it: the links in emails use it.
 * The same English with two meanings gets a hint after "::", never shown: t('Free::plan').
 * tests/lang.test.mjs fails when a text has no Portuguese.
 */
(function (global) {
    'use strict';

    const doc = global.document;
    const LANGS = ['en', 'pt'];
    const ATTRIBUTES = ['placeholder', 'title', 'aria-label', 'alt'];

    function chosen() {
        const m = doc.cookie.match(/(?:^|;\s*)moshly_lang=(en|pt)\b/);
        return m ? m[1] : 'en';
    }

    function choose(lang) {
        const host = global.location.hostname;
        const family = host === 'moshly.io' || host.endsWith('.moshly.io') ? '; Domain=.moshly.io' : '';
        const secure = global.location.protocol === 'https:' ? '; Secure' : '';
        doc.cookie = `moshly_lang=${lang}.${Date.now()}; Path=/; Max-Age=31536000; SameSite=Lax${family}${secure}`;
    }

    const asked = new URLSearchParams(global.location.search).get('lang');
    if (LANGS.includes(asked) && asked !== chosen()) choose(asked);

    const lang = LANGS.includes(asked) ? asked : chosen();
    const texts = () => (lang === 'pt' && global.MoshlyLangPt) || {};
    const fill = (text, values) => text.replace(/\{(\w+)\}/g, (whole, key) => (key in values ? values[key] : whole));

    function t(english, values = {}) {
        return fill(texts()[english] ?? english.split('::')[0], values);
    }

    /** A message from the server. It comes in English with its numbers already in, so "{n}" matches any of them. */
    function server(message) {
        if (typeof message !== 'string' || lang === 'en') return message;
        if (texts()[message]) return texts()[message];
        for (const english of Object.keys(texts())) {
            if (!english.includes('{n}')) continue;
            const pattern = english.split('{n}').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(\\d+)');
            const found = message.match(new RegExp(`^${pattern}$`));
            if (found) return fill(texts()[english], { n: found[1] });
        }
        return message;
    }

    /** Translates the HTML the page came with. Call it before any script writes in the page. */
    function page() {
        if (lang === 'en') return;
        const swap = (text) => text.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, before, words, after) => before + t(words.replace(/\s+/g, ' ')) + after);
        doc.title = swap(doc.title);
        const walker = doc.createTreeWalker(doc.body, 4 /* text */);
        while (walker.nextNode()) {
            const node = walker.currentNode;
            if (node.nodeValue.trim() && !node.parentElement.closest('script, style')) node.nodeValue = swap(node.nodeValue);
        }
        for (const name of ATTRIBUTES) {
            for (const el of doc.body.querySelectorAll(`[${name}]`)) el.setAttribute(name, swap(el.getAttribute(name)));
        }
    }

    /** The language buttons. The page opens again in the new one; syncFromServer then saves the choice in the account. */
    function pick(next) {
        if (!LANGS.includes(next) || next === lang) return;
        choose(next);
        const url = new URL(global.location.href);
        url.searchParams.delete('lang');
        global.history.replaceState(global.history.state, '', url);
        global.location.reload();
    }

    /** Another language was chosen (in a tool, or on another device) since this page opened. */
    const stale = () => chosen() !== lang;

    doc.documentElement.lang = lang === 'pt' ? 'pt-PT' : 'en-GB';
    if (lang === 'pt') doc.write('<script src="/moshly-lang-pt.js"><\/script>');
    // Back to a page the browser had kept as it was
    global.addEventListener('pageshow', (event) => { if (event.persisted && stale()) global.location.reload(); });

    global.t = t;
    global.MoshlyLang = Object.freeze({ lang, locale: lang === 'pt' ? 'pt-PT' : 'en-GB', t, server, page, pick, stale });
})(window);
