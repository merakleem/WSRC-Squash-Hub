import { esc, toast, modal, avatarHTML } from './utils.js';
import { ROUND_SINGULAR } from './knockout.js';

// ===== MATCH CARD =====
// One modal, opened from anywhere a match is drawn - the dashboard, a profile,
// a league page, the schedule, the court grid, the activity feed. Everything it
// shows comes from a single call, so no two surfaces can describe the same
// match differently.
//
// Any signed-in member can open any match. Being one of the two players changes
// only two things: your avatar gets the "you" ring, and if the match has not
// been played you are offered the score form.

const WD = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const MO = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function _long(dateStr) {
  if (!dateStr) return '';
  const d = new Date(String(dateStr).slice(0, 10) + 'T12:00:00');
  return `${WD[d.getDay()]}, ${MO[d.getMonth()]} ${d.getDate()}`;
}

function _short(dateStr) {
  if (!dateStr) return '';
  const d = new Date(String(dateStr).slice(0, 10) + 'T12:00:00');
  return `${MO[d.getMonth()].slice(0, 3)} ${d.getDate()}, ${d.getFullYear()}`;
}

function _time(hhmm) {
  if (!hhmm) return '';
  const [h, m] = String(hhmm).split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const _first = (name) => String(name || '').split(/\s+/)[0];

// What competition this is, in the band across the top.
function _kicker(c) {
  if (c.format === 'doubles' && c.type === 'ladder') return 'Doubles ladder match';
  if (c.type === 'tournament') {
    const round = ROUND_SINGULAR[c.round] || c.round;
    return [c.tournament_name, round].filter(Boolean).join(' · ');
  }
  if (c.type === 'ladder') return 'Ladder match';
  return [c.league_name, c.division_name, c.week_number ? `Week ${c.week_number}` : null]
    .filter(Boolean).join(' · ');
}

// The middle block: where this match is in its life.
function _strip(c) {
  if (c.status === 'played') {
    return { kind: 'played', title: `Played ${_long(c.played_at)}`, sub: '' };
  }
  if (c.skipped) {
    return { kind: 'unscheduled', title: 'Not played', sub: 'This match was skipped.' };
  }
  if (c.status === 'scheduled' && c.scheduled_date) {
    return {
      kind: 'scheduled',
      title: [_long(c.scheduled_date), _time(c.scheduled_time)].filter(Boolean).join(' · '),
      sub: c.court_name || '',
    };
  }
  return { kind: 'unscheduled', title: 'Not yet scheduled', sub: 'No court or time set for this match.' };
}

function _playerHTML(p, _c) {
  const meta = [
    p.position ? `#${p.position} on ladder` : 'Not on ladder yet',
    p.rating != null ? Math.round(p.rating) : null,
  ].filter((x) => x != null && x !== '').join(' · ');

  const delta = p.rating_change;
  const deltaHTML = delta === undefined || delta === null || delta === 0
    ? ''
    : `<span class="mc-delta ${delta > 0 ? 'mc-delta--up' : 'mc-delta--down'}">${delta > 0 ? '+' : '−'}${Math.abs(delta)}</span>`;

  return `
    <div class="mc-player">
      ${avatarHTML(p, `mc-avatar${p.is_viewer ? ' mc-avatar--you' : ''}`)}
      <button class="mc-name nav-player-link" data-player-id="${p.id}">${esc(p.name || 'TBD')}</button>
      <span class="mc-meta">${esc(meta)}</span>
      ${deltaHTML}
      ${p.won ? '<span class="mc-winner">Winner</span>' : ''}
    </div>`;
}

// ── Doubles ──────────────────────────────────────────────────────────────────
// Two sides of two. Each player carries their own doubles rank, rating and
// rating change; the head to head is between these exact pairs. On a phone
// the face-off becomes a scoreboard, one row per pair.
const _pairFirst = (side) => side.players.map((p) => _first(p.name)).join(' & ');

function _dblDelta(p) {
  const d = p.rating_change;
  if (d === undefined || d === null || d === 0) return '';
  return `<span class="mc-delta ${d > 0 ? 'mc-delta--up' : 'mc-delta--down'}">${d > 0 ? '+' : '−'}${Math.abs(d)}</span>`;
}

function _dblPlayerRow(p) {
  const meta = p.position ? `#${p.position} doubles · ${Math.round(p.rating)}` : 'Not on doubles ladder';
  return `
    <div class="mc-dplayer">
      ${avatarHTML(p, `mc-avatar mc-avatar--sm${p.is_viewer ? ' mc-avatar--you' : ''}`)}
      <span class="mc-dplayer-text">
        <button class="mc-name mc-name--left nav-player-link" data-player-id="${p.id}">${esc(p.name || 'TBD')}</button>
        <span class="mc-meta mc-meta--left">${esc(meta)}</span>
      </span>
      ${_dblDelta(p)}
    </div>`;
}

function _dblSideHTML(side) {
  return `
    <div class="mc-dside">
      ${side.players.map(_dblPlayerRow).join('')}
      ${side.won ? `<span class="mc-winner mc-winners"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>Winners</span>` : ''}
    </div>`;
}

function _dblPairRow(side, played) {
  const games = played ? `<span class="mc-pairrow-games${side.won ? ' mc-pairrow-games--won' : ''}">${side.games ?? ''}</span>` : '';
  return `
    <div class="mc-pairrow${side.won ? ' mc-pairrow--won' : ''}">
      <span class="mc-pairrow-avs">${side.players.map((p) => avatarHTML(p, `mc-avatar mc-avatar--xs${p.is_viewer ? ' mc-avatar--you' : ''}`)).join('')}</span>
      <span class="mc-pairrow-lines">
        ${side.players.map((p) => `
          <span class="mc-pairrow-line">
            <button class="mc-name mc-name--left nav-player-link" data-player-id="${p.id}">${esc(p.name || 'TBD')}</button>
            <span class="mc-meta">${p.position ? `#${p.position} · ${Math.round(p.rating)}` : 'unranked'}</span>
            ${_dblDelta(p)}
          </span>`).join('')}
      </span>
      ${games}
    </div>`;
}

function _doublesCardHTML(c) {
  const played = c.status === 'played';
  const strip = _strip(c);
  const h = c.head_to_head || { aWins: 0, bWins: 0, total: 0, meetings: [] };
  const [A, B] = c.sides;
  const nameA = _pairFirst(A), nameB = _pairFirst(B);

  let lead = '';
  if (h.total) {
    lead = h.aWins === h.bWins
      ? `${nameA} level ${h.aWins}–${h.bWins}`
      : `${h.aWins > h.bWins ? nameA : nameB} lead ${Math.max(h.aWins, h.bWins)}–${Math.min(h.aWins, h.bWins)}`;
  }
  const barPct = h.total ? (h.aWins / h.total) * 100 : 0;
  const meetings = (h.meetings || []).map((m) => `
      <div class="mc-meeting">
        <span class="mc-meeting-date">${esc(_short(m.played_at))}</span>
        <span class="mc-meeting-who">${esc(m.winner_side === 1 ? nameA : nameB)}</span>
        <span class="mc-meeting-score">${esc(m.score || '')}</span>
      </div>`).join('');

  return `
    <div class="mc-card mc-card--doubles">
      <div class="mc-handle"><span></span></div>
      <div class="mc-band">
        <span class="mc-kicker">${esc(_kicker(c))}</span>
        <span class="mc-dbl-chip">Doubles</span>
        <button class="mc-close" id="mcClose" aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>

      <div class="mc-players mc-players--doubles">
        ${_dblSideHTML(A)}
        <div class="mc-centre mc-centre--doubles">
          <span class="${played ? 'mc-score' : 'mc-vs'}">${played ? esc(c.score || '') : 'VS'}</span>
          ${played ? '<span class="mc-final">Final</span>' : ''}
        </div>
        ${_dblSideHTML(B)}
      </div>
      <div class="mc-scoreboard">
        ${_dblPairRow(A, played)}
        ${_dblPairRow(B, played)}
        ${played ? '<span class="mc-final mc-final--board">Final · Best of five</span>' : ''}
      </div>

      <div class="mc-strip mc-strip--${strip.kind}">
        <span class="mc-strip-title">${esc(strip.title)}</span>
        ${strip.sub ? `<span class="mc-strip-sub">${esc(strip.sub)}</span>` : ''}
      </div>

      <div class="mc-h2h">
        <button class="mc-h2h-toggle" id="mcH2hToggle" aria-expanded="false" aria-controls="mcH2hBody">
          <span>View head-to-head</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
        </button>
        <div class="mc-h2h-body" id="mcH2hBody">
          <div class="mc-h2h-head">
            <span class="mc-h2h-label"><span class="mc-long">Head to head · these pairs</span><span class="mc-short">These pairs</span></span>
            ${lead ? `<span class="mc-h2h-lead">${esc(lead)}</span>` : ''}
          </div>
          ${h.total ? `
            <div class="mc-bar"><span class="mc-bar-fill" style="width:${barPct}%"></span></div>
            <div class="mc-meetings">${meetings}</div>
          ` : '<div class="mc-h2h-empty">First meeting. These pairs have never played.</div>'}
        </div>
      </div>

      ${c.can_submit_score ? `
        <div class="mc-foot">
          <button class="btn btn-primary btn-lg btn-block" id="mcSubmit">Submit score</button>
        </div>` : ''}
      <div class="mc-sheet-pad"></div>
    </div>`;
}

function _cardHTML(c) {
  if (c.format === 'doubles' && Array.isArray(c.sides) && c.sides.length === 2) return _doublesCardHTML(c);
  const played = c.status === 'played';
  const strip = _strip(c);
  const h = c.head_to_head || { aWins: 0, bWins: 0, total: 0, meetings: [] };
  const [a, b] = c.players;

  // Whoever is ahead is named; level is stated as level rather than implied.
  let lead = '';
  if (h.total) {
    lead = h.aWins === h.bWins
      ? `Level ${h.aWins}–${h.bWins}`
      : `${_first(h.aWins > h.bWins ? a.name : b.name)} leads ${Math.max(h.aWins, h.bWins)}–${Math.min(h.aWins, h.bWins)}`;
  }
  const barPct = h.total ? (h.aWins / h.total) * 100 : 0;

  const meetings = (h.meetings || []).map((m) => {
    const winner = m.winner_id === a.id ? a.name : b.name;
    return `
      <div class="mc-meeting">
        <span class="mc-meeting-date">${esc(_short(m.played_at))}</span>
        <span class="mc-meeting-who">${esc(winner)}</span>
        <span class="mc-meeting-score">${esc(m.score || '')}</span>
      </div>`;
  }).join('');

  return `
    <div class="mc-card">
      <div class="mc-handle"><span></span></div>
      <div class="mc-band">
        <span class="mc-kicker">${esc(_kicker(c))}</span>
        <button class="mc-close" id="mcClose" aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>

      <div class="mc-players">
        ${_playerHTML(a, c)}
        <div class="mc-centre">
          <span class="${played ? 'mc-score' : 'mc-vs'}">${played ? esc(c.score || '') : 'VS'}</span>
          ${played ? '<span class="mc-final">Final</span>' : ''}
        </div>
        ${_playerHTML(b, c)}
      </div>

      <div class="mc-strip mc-strip--${strip.kind}">
        <span class="mc-strip-title">${esc(strip.title)}</span>
        ${strip.sub ? `<span class="mc-strip-sub">${esc(strip.sub)}</span>` : ''}
      </div>

      <div class="mc-h2h">
        <button class="mc-h2h-toggle" id="mcH2hToggle" aria-expanded="false" aria-controls="mcH2hBody">
          <span>View head-to-head</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
        </button>
        <div class="mc-h2h-body" id="mcH2hBody">
          <div class="mc-h2h-head">
            <span class="mc-h2h-label">Head to head</span>
            ${lead ? `<span class="mc-h2h-lead">${esc(lead)}</span>` : ''}
          </div>
          ${h.total ? `
            <div class="mc-bar"><span class="mc-bar-fill" style="width:${barPct}%"></span></div>
            <div class="mc-meetings">${meetings}</div>
          ` : '<div class="mc-h2h-empty">First meeting. These two have never played.</div>'}
        </div>
      </div>

      ${c.can_submit_score ? `
        <div class="mc-foot">
          <button class="btn btn-primary btn-lg btn-block" id="mcSubmit">Submit score</button>
        </div>` : ''}
      <div class="mc-sheet-pad"></div>
    </div>`;
}

/**
 * Open the card for one match. Safe to call from anywhere; it fetches its own
 * data and reports its own failure.
 */
export async function openMatchCard(matchId) {
  if (matchId == null) return;
  // League matches are addressed as "m_123" on the schedule grid, tournaments
  // as "t_12"; both are the same row now, so the prefix is just dropped.
  const id = String(matchId).replace(/^[a-z]_/, '');

  modal.open('Match', '<div class="modal-loading">Loading match…</div>', { medium: true });
  let card;
  try {
    card = await window.api.getMatchCard(id);
  } catch (e) {
    modal.close();
    toast(e.message || 'Could not load that match.', 'error');
    return;
  }
  if (!card) { modal.close(); return; }

  document.getElementById('modalBody').innerHTML = _cardHTML(card);

  document.getElementById('mcClose')?.addEventListener('click', () => modal.close());

  // Head-to-head starts collapsed on every open; the toggle only flips a
  // class, so the rest of the card never re-renders.
  const h2hToggle = document.getElementById('mcH2hToggle');
  h2hToggle?.addEventListener('click', () => {
    const open = h2hToggle.closest('.mc-h2h').classList.toggle('mc-h2h--open');
    h2hToggle.setAttribute('aria-expanded', String(open));
    h2hToggle.querySelector('span').textContent = open ? 'Hide head-to-head' : 'View head-to-head';
  });

  document.querySelectorAll('#modalBody .mc-name').forEach((el) => {
    el.addEventListener('click', () => {
      const pid = Number(el.dataset.playerId);
      if (!pid) return;
      modal.close();
      window.openPlayerProfile(pid);
    });
  });

  document.getElementById('mcSubmit')?.addEventListener('click', () => {
    // A tournament result is a best-of-five pick in the bracket's own score
    // modal, which replaces this one.
    if (card.type === 'tournament' && window.openTournamentScore) {
      window.openTournamentScore(card.id);
      return;
    }
    modal.close();
    // The score form lives on the Report Score page, so the card hands over
    // rather than carrying a second copy of it.
    window.navigate('reportScore', { matchId: card.id });
  });
}

/**
 * Open the match card for a match described by the caller rather than loaded
 * by id - Find a Match's bookings, which are not results yet. `kicker`
 * replaces the card's label and `footHTML` takes the place of the score
 * button; `onOpen` wires anything in it.
 */
export function openMatchCardFrom(card, { kicker = null, footHTML = '', onOpen = null } = {}) {
  modal.open('Match', _cardHTML({ ...card, can_submit_score: false }), { medium: true });
  if (kicker) {
    const k = document.querySelector('#modalBody .mc-kicker');
    if (k) k.textContent = kicker;
  }
  if (footHTML) {
    const foot = document.createElement('div');
    foot.className = 'mc-foot';
    foot.innerHTML = footHTML;
    document.querySelector('#modalBody .mc-card')?.appendChild(foot);
  }
  document.getElementById('mcClose')?.addEventListener('click', () => modal.close());
  const h2hToggle = document.getElementById('mcH2hToggle');
  h2hToggle?.addEventListener('click', () => {
    const open = h2hToggle.closest('.mc-h2h').classList.toggle('mc-h2h--open');
    h2hToggle.setAttribute('aria-expanded', String(open));
    h2hToggle.querySelector('span').textContent = open ? 'Hide head-to-head' : 'View head-to-head';
  });
  document.querySelectorAll('#modalBody .mc-name').forEach((el) => {
    el.addEventListener('click', () => {
      const pid = Number(el.dataset.playerId);
      if (!pid) return;
      modal.close();
      window.openPlayerProfile(pid);
    });
  });
  if (onOpen) onOpen(document.getElementById('modalBody'));
}
