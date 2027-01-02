// The look of every HTML email Moshly sends: Neo Brut, light. Email apps ignore stylesheets and
// CSS variables, so the colours are written here by hand, from the light theme in /tokens/neo-brut.css.
// - One table and inline styles: the text styles are on the cells and everything inside inherits them.
// - No SVG: Gmail and Outlook do not show it. The logo is a PNG made from assets/moshly-mark.svg.
// - The hard shadow is a thicker right and bottom border, because many email apps drop box-shadow.
// - Keep the HTML above 2,800 characters: spam filters mark down short emails that have an image.
const INK = '#111111';
const LINK = '#5B3DF5';
const SHADOW = `border:3px solid ${INK};border-right-width:7px;border-bottom-width:7px;border-radius:8px;`;
const FONT = "font-family:'Inter Tight',Inter,Helvetica,Arial,sans-serif;";

const FOOTER = {
  en: {
    about: 'Moshly is a handful of simple tools for musicians, small labels and bookers who handle it all on their own.',
    help: 'Questions? Write to',
  },
  pt: {
    about: 'O Moshly é um conjunto de ferramentas simples para músicos, pequenas editoras e bookers que tratam de tudo sozinhos.',
    help: 'Dúvidas? Escreve para',
  },
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const SMALL = 'font-size:14px;color:#4B4B4B;';
const paragraphs = (texts, style = '') => texts.map((text) => `<p style="margin:0 0 16px;${style}">${escapeHtml(text)}</p>`).join('\n');

/** The page around an email. `body` is HTML: escape whatever goes in it. */
export function emailPage({ lang = 'en', origin, title, body }) {
  const footer = FOOTER[lang];
  return `<!DOCTYPE html>
<html lang="${lang === 'pt' ? 'pt-PT' : 'en-GB'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(title)}</title>
</head>
<body bgcolor="#FFF3DD" style="margin:0;padding:32px 16px;background-color:#FFF3DD;">
<table role="presentation" align="center" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;margin:0 auto;">
<tr><td style="padding:0 0 20px;${FONT}font-size:26px;font-weight:900;color:${INK};">
<img src="${origin}/assets/email/moshly-logo.png" width="44" height="44" alt="" style="width:44px;height:44px;vertical-align:middle;margin-right:10px;">Moshly
</td></tr>
<tr><td bgcolor="#FFFFFF" style="background-color:#FFFFFF;${SHADOW}padding:32px 28px 16px;${FONT}font-size:16px;line-height:1.6;color:${INK};">
<h1 style="margin:0 0 20px;font-size:30px;font-weight:900;line-height:1.1;">${escapeHtml(title)}</h1>
${body}
</td></tr>
<tr><td style="padding:24px 4px;${FONT}font-size:13px;line-height:1.6;color:#4B4B4B;">
${footer.about}<br>
${footer.help} <a href="mailto:hello@moshly.io" style="color:${LINK};">hello@moshly.io</a><br>
© ${new Date().getUTCFullYear()} Moshly · <a href="${origin}" style="color:${LINK};">moshly.io</a>
</td></tr>
</table>
</body>
</html>`;
}

/**
 * An email with one button, as { html, text }. Takes plain text and escapes it.
 * `intro` goes above the button and `after` below it, `linkHint` introduces the same address written out,
 * and `notes` go at the end.
 */
export function actionEmail({ lang = 'en', origin, title, intro, button, after = [], url, linkHint, notes }) {
  const href = escapeHtml(url);
  const body = `${paragraphs(intro)}
<p style="margin:28px 0;"><a href="${href}" style="display:inline-block;padding:14px 26px;background-color:#D8FF54;${SHADOW}font-size:17px;font-weight:800;color:${INK};text-decoration:none;">${escapeHtml(button)}</a></p>
${paragraphs(after)}
<p style="margin:0 0 16px;word-break:break-word;${SMALL}">${escapeHtml(linkHint)}<br><a href="${href}" style="color:${LINK};">${href}</a></p>
${paragraphs(notes, SMALL)}`;
  const footer = FOOTER[lang];
  const text = [title, ...intro, `${button}:\n${url}`, ...after, ...notes, `--\n${footer.about}\n${footer.help} hello@moshly.io`].join('\n\n');
  return { html: emailPage({ lang, origin, title, body }), text };
}

/** Names and values, for emails to the team. `rows` is [[name, value], …] in plain text. */
export function rowsHtml(rows) {
  return rows.map(([name, value]) =>
    `<p style="margin:0 0 16px;white-space:pre-wrap;"><strong>${escapeHtml(name)}</strong><br>${escapeHtml(value)}</p>`).join('\n');
}
