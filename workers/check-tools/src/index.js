// Cron Worker: opens Moshly and every tool, and emails the owner when what is down changes.
// The email leaves through moshly.io, so nobody is told while moshly.io itself is down. With a
// RESEND_API_KEY of its own the Worker sends directly and covers that too.

// Tools with a database answer only when the database does too.
export const CHECKS = [
  ['Moshly', 'https://moshly.io/api/health', '"ok":true'],
  ['Quote', 'https://quote.moshly.io/api/health', '"ok":true'],
  ['MerchPad', 'https://merchpad.moshly.io/api/health', '"ok":true'],
  ['Run', 'https://run.moshly.io/health', '"database":"up"'],
  ['Rank', 'https://rank.moshly.io/api/trpc/system.health', '"ok":true'],
  ['Days', 'https://days.moshly.io/', '<html'],
  ['Time', 'https://time.moshly.io/', '<html'],
  ['Tonic', 'https://tonic.moshly.io/', '<html'],
  ['Hz', 'https://hz.moshly.io/', '<html'],
  ['Brain', 'https://brain.moshly.io/', '<html'],
  ['FifthSense', 'https://fifthsense.moshly.io/', '<html'],
];

const STATE_KEY = 'down';

// One try: null when the tool answers, or { problem, answer }: what is wrong and the start of what
// it said. Also used by /api/admin/tools.
export async function probe(url, expected) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(40_000) });
    const body = await res.text();
    if (res.status === 200 && body.toLowerCase().includes(expected.toLowerCase())) return null;
    return { problem: res.status === 200 ? 'unexpected answer' : `code ${res.status}`, answer: body.slice(0, 300) };
  } catch {
    return { problem: 'no answer', answer: '' };
  }
}

// Returns null when the tool answers, or a line that says what is wrong.
// The servers sleep when nobody uses them: give them time, and three chances.
async function check([name, url, expected], retryWait) {
  let failed;
  for (let attempt = 1; attempt <= 3; attempt++) {
    failed = await probe(url, expected);
    if (!failed) return null;
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, retryWait));
  }
  return { name, line: `${name} (${url}): ${failed.problem}` };
}

async function sendEmail(env, subject, text) {
  const [url, key, message] = env.RESEND_API_KEY
    ? ['https://api.resend.com/emails', env.RESEND_API_KEY,
      { from: 'Moshly <hello@moshly.io>', to: [env.ALERT_TO], subject, text }]
    : ['https://moshly.io/api/internal/alert', env.ALERT_SECRET, { subject, text }];
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  });
  if (!res.ok) throw new Error(`The email did not leave: ${url} answered ${res.status}`);
}

export async function runChecks(env, retryWait = 20_000) {
  const down = (await Promise.all(CHECKS.map((c) => check(c, retryWait)))).filter(Boolean);
  const now = down.map((d) => d.name).join(', ');
  const before = (await env.STATE.get(STATE_KEY)) ?? '';
  if (now === before) return { down: now, emailed: false };

  if (now) {
    await sendEmail(env, `Not answering: ${now}`, down.map((d) => d.line).join('\n'));
  } else {
    await sendEmail(env, 'Moshly: everything answers again', `Back: ${before}`);
  }
  // Only after the email left: if sending fails, the next check tries again.
  await env.STATE.put(STATE_KEY, now);
  return { down: now, emailed: true };
}

export default {
  async scheduled(_event, env) {
    console.log(JSON.stringify(await runChecks(env)));
  },
};
