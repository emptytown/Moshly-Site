/**
 * Patch demo — /patch?demo=1
 * Fake people that live only in this browser tab: no sign-in, no API calls, nothing saved.
 * Same answers as /api/patch/*, so the page runs unchanged. Reload to start again.
 */
(function (global) {
  'use strict';
  const GROUPS = { musicians: ['vocalist', 'guitarist', 'bassist', 'drummer', 'keys', 'band'] };
  const PASS_DAYS = { week: 7, month: 30, year: 365, forever: null };

  let me = null; // created by the profile form, like a new user
  const people = [
    { id: 'd1', name: 'Rita Fonseca', city: 'lisbon-pt', does: ['drummer'], seeks: ['band', 'producer'], bio: 'Session drummer, 12 years on the road. Rock, funk, a bit of jazz. Free for studio and weekend gigs.', contacts: { email: 'rita@example.com', phone: '+351 912 000 001', instagram: 'rita.drums', link: '' }, wantsMe: true, showContacts: 'match' },
    { id: 'd2', name: 'Tiago Mendes', city: 'lisbon-pt', does: ['foh-engineer', 'monitor-engineer'], seeks: ['band', 'venue'], bio: 'FOH and monitors. Own small rig for clubs up to 300 people.', contacts: { email: 'tiago@example.com', phone: '', instagram: 'tiago.foh', link: '' }, wantsMe: false, showContacts: 'shortlist' },
    { id: 'd3', name: 'Ana Lobo', city: 'lisbon-pt', does: ['manager', 'booker'], seeks: ['musicians'], bio: 'Managing two indie bands, looking for one more act for 2027 festivals.', contacts: { email: 'ana@example.com', phone: '+351 912 000 003', instagram: '', link: 'https://example.com/ana' }, wantsMe: true, showContacts: 'match' },
    { id: 'd4', name: 'Os Faróis', city: 'porto-pt', does: ['band'], seeks: ['drummer', 'manager'], bio: 'Garage punk trio from Porto, gigging every month. Our drummer moved to Berlin.', contacts: { email: 'farois@example.com', phone: '', instagram: 'osfarois', link: '' }, wantsMe: false, showContacts: 'match' },
    { id: 'd5', name: 'Marta Sá', city: 'lisbon-pt', does: ['vocalist', 'keys'], seeks: ['producer', 'studio'], bio: 'Singer-songwriter with 8 demos ready. Need a producer to finish an EP.', contacts: { email: 'marta@example.com', phone: '', instagram: 'martasa.music', link: '' }, wantsMe: true, showContacts: 'shortlist' },
    { id: 'd6', name: 'Sala Ruído', city: 'lisbon-pt', does: ['venue', 'promoter'], seeks: ['band', 'dj'], bio: 'Club for 250 in Intendente. Booking Thursdays to Saturdays.', contacts: { email: 'booking@example.com', phone: '+351 210 000 006', instagram: 'salaruido', link: '' }, wantsMe: false, showContacts: 'match' },
    { id: 'd7', name: 'Jonas de Vries', city: 'amsterdam-nl', does: ['producer', 'dj'], seeks: ['vocalist'], bio: 'Techno and house producer. Looking for vocals for a release in spring.', contacts: { email: 'jonas@example.com', phone: '', instagram: 'jonasdv', link: '' }, wantsMe: true, showContacts: 'match' },
    { id: 'd8', name: 'Bruno Cardoso', city: 'lisbon-pt', does: ['guitarist', 'bassist'], seeks: ['band'], bio: 'Guitar or bass, whatever the band needs. Has a van.', contacts: { email: 'bruno@example.com', phone: '', instagram: '', link: '' }, wantsMe: false, showContacts: 'match' },
  ];
  const decisions = {}; // id → { decision, hideUntil }

  const expand = (seeks) => [...new Set(seeks.flatMap((r) => GROUPS[r] || [r]))];
  const withGroups = (does) => [...does, ...Object.keys(GROUPS).filter((g) => does.some((r) => GROUPS[g].includes(r)))];
  const card = (p) => ({ id: p.id, name: p.name, city: p.city, does: p.does, seeks: p.seeks, bio: p.bio, pic: '' });
  const ok = (data) => ({ ok: true, status: 200, data });
  const err = (status, message) => ({ ok: false, status, data: { message } });

  function feed() {
    const seeks = expand(me.seeks), does = withGroups(me.does);
    return people
      .filter((p) => p.does.some((r) => seeks.includes(r)) && p.seeks.some((r) => does.includes(r)))
      .filter((p) => { const d = decisions[p.id]; return !d || (d.decision === 'pass' && d.hideUntil && d.hideUntil < Date.now()); })
      .map((p) => ({ p, same: p.city === me.city, mutual: p.seeks.some((r) => does.includes(r)) }))
      .sort((a, b) => b.same - a.same)
      .map(({ p, mutual }) => ({ ...card(p), mutual }));
  }

  async function api(path, options = {}) {
    await new Promise((r) => setTimeout(r, 120));
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : {};
    if (path === '/profile') {
      if (method === 'GET') return ok({ profile: me });
      if (method === 'DELETE') { me = null; for (const k in decisions) delete decisions[k]; return ok({ success: true }); }
      me = { id: 'me', name: body.name, city: body.city, does: body.does, seeks: body.seeks, bio: body.bio, pic: '', contacts: body.contacts, passFor: body.passFor, showContacts: body.showContacts, hidden: false };
      return ok({ profile: me });
    }
    if (!me) return err(409, 'Create your profile first.');
    if (path === '/feed') return ok({ cards: feed() });
    if (path === '/shortlist') {
      return ok({ people: people.filter((p) => decisions[p.id]?.decision === 'maybe')
        .map((p) => ({ ...card(p), ...(p.showContacts === 'shortlist' ? { contacts: p.contacts } : {}) })) });
    }
    if (path === '/matches') {
      return ok({ matches: people.filter((p) => decisions[p.id]?.decision === 'want' && p.wantsMe).map((p) => ({ ...card(p), contacts: p.contacts })) });
    }
    if (path === '/swipe') {
      const p = people.find((x) => x.id === body.targetId);
      if (!p) return err(404, 'This profile is no longer available.');
      if (body.decision === 'want' && !['maybe', 'want'].includes(decisions[p.id]?.decision)) return err(409, 'Swipe right first.');
      const days = body.decision === 'pass' ? PASS_DAYS[me.passFor || 'month'] : null;
      decisions[p.id] = { decision: body.decision, hideUntil: days === null ? null : Date.now() + days * 86400000 };
      if (body.decision === 'want' && p.wantsMe) return ok({ match: true, person: { ...card(p), contacts: p.contacts } });
      return ok({ match: false });
    }
    if (path === '/block' || path === '/report') {
      const i = people.findIndex((x) => x.id === body.targetId);
      if (i >= 0) people.splice(i, 1);
      return ok({ success: true });
    }
    return err(404, 'Not found');
  }

  global.PatchDemo = { api };
})(window);
