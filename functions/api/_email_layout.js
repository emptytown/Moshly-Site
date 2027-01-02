// The look of every HTML email Moshly sends: Neo Brut, light (cream paper, white card, black
// borders, lime button). Email apps ignore stylesheets and CSS variables, so the colours are
// written here by hand: they mirror the light theme in /tokens/neo-brut.css.
// - Tables and inline styles only, or Outlook breaks the layout.
// - No SVG: Gmail and Outlook do not show it. The logo is a PNG made from assets/moshly-mark.svg.
// - Box shadows are dropped by many email apps: the hard shadow is a thicker right and bottom border.
// - Everything essential is text, so the email still works with images blocked.
const PAPER = '#FFF3DD';
const CARD = '#FFFFFF';
const INK = '#111111';
const MUTED = '#4B4B4B';
const LIME = '#D8FF54';
const PURPLE = '#C575F8';
const PURPLE_INK = '#5B3DF5';
const FONT = "'Inter Tight',Inter,'Helvetica Neue',Helvetica,Arial,sans-serif";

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

const paragraph = (text, style = '') =>
  `<p style="margin:0 0 16px;font-family:${FONT};font-size:16px;font-weight:500;line-height:1.6;color:${INK};${style}">${escapeHtml(text)}</p>`;

/** The page around an email. `body` is HTML: escape whatever goes in it. */
export function emailPage({ lang = 'en', origin, label, title, body }) {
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
<body style="margin:0;padding:0;background-color:${PAPER};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAPER}" style="background-color:${PAPER};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:0 0 20px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:12px;"><img src="${origin}/assets/email/moshly-logo.png" width="44" height="44" alt="" style="display:block;border:0;width:44px;height:44px;"></td>
<td style="font-family:${FONT};font-size:26px;font-weight:900;letter-spacing:-1px;color:${INK};">Moshly</td>
</tr></table>
</td></tr>
<tr><td bgcolor="${CARD}" style="background-color:${CARD};border:3px solid ${INK};border-right-width:8px;border-bottom-width:8px;border-radius:8px;padding:32px 28px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;"><tr>
<td bgcolor="${PURPLE}" style="background-color:${PURPLE};border:2px solid ${INK};border-radius:6px;padding:5px 10px;font-family:${FONT};font-size:12px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${INK};">${escapeHtml(label)}</td>
</tr></table>
<h1 style="margin:0 0 20px;font-family:${FONT};font-size:32px;font-weight:900;letter-spacing:-1px;line-height:1.1;color:${INK};">${escapeHtml(title)}</h1>
${body}
</td></tr>
<tr><td style="padding:24px 4px 0;font-family:${FONT};font-size:13px;font-weight:500;line-height:1.6;color:${MUTED};">
${footer.about}<br>
${footer.help} <a href="mailto:hello@moshly.io" style="color:${PURPLE_INK};font-weight:700;">hello@moshly.io</a><br><br>
© ${new Date().getUTCFullYear()} Moshly · <a href="${origin}" style="color:${PURPLE_INK};font-weight:700;">moshly.io</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/**
 * An email with one button, as { html, text }. Takes plain text and escapes it.
 * `intro` goes above the button, `linkHint` introduces the same address written out,
 * and `notes` go under a line at the end.
 */
export function actionEmail({ lang = 'en', origin, label, title, intro, button, url, linkHint, notes }) {
  const href = escapeHtml(url);
  const body = `${intro.map((text) => paragraph(text)).join('\n')}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0;"><tr>
<td bgcolor="${LIME}" style="background-color:${LIME};border:3px solid ${INK};border-right-width:6px;border-bottom-width:6px;border-radius:6px;">
<a href="${href}" style="display:inline-block;padding:14px 26px;font-family:${FONT};font-size:17px;font-weight:800;line-height:1.2;color:${INK};text-decoration:none;">${escapeHtml(button)}</a>
</td></tr></table>
${paragraph(linkHint, `margin-bottom:6px;font-size:14px;color:${MUTED};`)}
<p style="margin:0 0 24px;font-family:${FONT};font-size:14px;line-height:1.5;word-break:break-all;"><a href="${href}" style="color:${PURPLE_INK};font-weight:700;">${href}</a></p>
<div style="border-top:3px solid ${INK};padding-top:18px;">
${notes.map((text) => paragraph(text, `margin-bottom:10px;font-size:14px;color:${MUTED};`)).join('\n')}
</div>`;
  const footer = FOOTER[lang];
  const text = [
    title, ...intro, `${button}:\n${url}`, ...notes,
    `--\n${footer.about}\n${footer.help} hello@moshly.io\n© ${new Date().getUTCFullYear()} Moshly · moshly.io`,
  ].join('\n\n');
  return { html: emailPage({ lang, origin, label, title, body }), text };
}

/** A table of name and value, for emails to the team. `rows` is [[name, value], …] in plain text. */
export function rowsHtml(rows) {
  const cell = `padding:10px 0;border-bottom:2px solid ${INK};font-family:${FONT};font-size:15px;line-height:1.5;color:${INK};vertical-align:top;`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${rows.map(([name, value]) => `<tr><td width="90" style="${cell}font-weight:800;">${escapeHtml(name)}</td><td style="${cell}white-space:pre-wrap;word-break:break-word;">${escapeHtml(value)}</td></tr>`).join('\n')}
</table>`;
}
