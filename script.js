'use strict';
/* =====================================================================
   SkillSwap – Peer Skill Exchange & Time-Credit Platform
   Sections: 1 Constants/helpers · 2 Seed data · 3 Storage · 4 Business logic
             5 Rendering · 6 Events · 7 Init
   ===================================================================== */

/* ---------- 1. Constants & helpers ---------- */
const KEY = 'skillswap_v2'; // bumped so the new black theme is the default
const START_CREDITS = 10;          // every member starts with 10 credits
const MAX_ACTIVE = 3;              // max active (Booked) sessions per learner
const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const CATEGORIES = ['Programming', 'Design', 'Languages', 'Music', 'Academics', 'Career'];
const LEVELS = ['Beginner', 'Intermediate', 'Advanced'];

let state;                         // the whole persisted app state
let view = 'home';
let filters = { q: '', cat: '', lvl: '', sort: 'default' };
let pendingSlots = [];             // slots a mentor is adding to a new offer
let modalOfferId = null;           // offer currently shown in booking modal
let confirmCfg = null;             // in-page confirmation dialog (replaces blocked window.confirm)

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const getMember = (id) => state.members.find(m => m.id === id);
const getOffer = (id) => state.offers.find(o => o.id === id);
const getBooking = (id) => state.bookings.find(b => b.id === id);
const avgRating = (o) => o.ratingCount ? o.ratingSum / o.ratingCount : 0;
const stars = (o) => o.ratingCount ? `★ ${avgRating(o).toFixed(1)} (${o.ratingCount})` : '★ New';
const freeSlots = (o) => o.slots.filter(s => !s.bookedBy && s.start > Date.now());
const activeBookings = (uid) => state.bookings.filter(b => b.learnerId === uid && b.status === 'Booked');
const ok = (msg, data) => ({ ok: true, msg, data });
const fail = (msg) => ({ ok: false, msg });

/** Wallet balance is DERIVED from the ledger, so it can never drift from it. */
function balance(uid) {
    return START_CREDITS + state.ledger.filter(t => t.memberId === uid).reduce((s, t) => s + t.amount, 0);
}
/** Append a ledger entry (Booking = negative, Refund/Earning = positive). */
function addTx(memberId, type, amount, sessionId) {
    state.ledger.push({ id: 'TX-' + (state.nextTx++), memberId, type, amount, date: Date.now(), sessionId });
}

function toast(msg, type = 'success') {
    const d = document.createElement('div');
    d.className = 'toast ' + type; d.textContent = msg; d.setAttribute('role', type === 'error' ? 'alert' : 'status');
    $('#toasts').append(d); setTimeout(() => d.remove(), 5000);
}
/** Show a business-logic result as a toast; returns r.ok */
function report(r) { toast(r.msg, r.ok ? 'success' : 'error'); return r.ok; }

/* ---------- 2. Seed data ---------- */
function seed() {
    const now = Date.now();
    const members = [['Aisha Khan', '🦊', ['Programming', 'Design']], ['Rohan Mehta', '🐼', ['Music', 'Career']],
    ['Priya Nair', '🦉', ['Languages', 'Academics']], ['Vikram Singh', '🐯', ['Programming', 'Career']],
    ['Sneha Rao', '🦋', ['Design', 'Music']]].map((m, i) => ({ id: 'm' + (i + 1), name: m[0], avatar: m[1], interests: m[2] }));
    // title, category, level, duration, cost, starting average rating
    const defs = [['Python for Beginners', 'Programming', 'Beginner', 60, 2, 4.6], ['Guitar Basics: First Chords', 'Music', 'Beginner', 30, 1, 4.8],
    ['Data Structures Crash Course', 'Programming', 'Intermediate', 60, 4, 4.7], ['UI Design with Figma', 'Design', 'Intermediate', 60, 3, 4.5],
    ['Conversational Spanish', 'Languages', 'Beginner', 30, 2, 4.4], ['Calculus Problem Solving', 'Academics', 'Advanced', 60, 5, 4.9],
    ['Resume & Interview Prep', 'Career', 'Beginner', 30, 1, 4.3], ['React Fundamentals', 'Programming', 'Intermediate', 60, 4, 4.6],
    ['Logo & Branding Basics', 'Design', 'Beginner', 30, 2, 4.2], ['Piano: Reading Sheet Music', 'Music', 'Intermediate', 60, 3, 4.5],
    ['Academic Writing Skills', 'Academics', 'Intermediate', 30, 2, 4.1], ['Advanced System Design', 'Career', 'Advanced', 60, 5, 4.8]];
    const base = new Date(); base.setMinutes(0, 0, 0);
    const offers = defs.map((d, i) => {
        const slots = [];
        for (let k = 0; k < 4; k++) { // 4 future slots spread over days 1-6 from now
            const t = new Date(base); t.setDate(t.getDate() + 1 + ((i + k * 2) % 6)); t.setHours(9 + ((i * 2 + k * 3) % 10));
            slots.push({ id: `o${i + 1}-s${k}`, start: t.getTime(), bookedBy: null, bookingId: null });
        }
        const count = 8 + i;
        return {
            id: 'o' + (i + 1), title: d[0], mentorId: 'm' + ((i % 5) + 1), category: d[1], level: d[2], duration: d[3], cost: d[4],
            ratingCount: count, ratingSum: Math.round(d[5] * count), slots
        };
    });
    // a slot starting in ~90 minutes lets you test the 50% late-cancellation refund
    offers[0].slots.push({ id: 'o1-soon', start: Math.ceil((now + 90 * MIN) / MIN) * MIN, bookedBy: null, bookingId: null });

    const st = { v: 1, members, offers, bookings: [], ledger: [], currentUser: 'm1', theme: 'dark', nextBooking: 1001, nextTx: 1 };
    state = st; // helpers above use `state`
    /** Create a pre-existing booking (seed only: bypasses validation, keeps ledger consistent) */
    const addB = (o, start, learner, status, tag) => {
        const id = 'BK-' + (st.nextBooking++);
        o.slots.push({ id: `${o.id}-${tag}`, start, bookedBy: learner, bookingId: id });
        st.bookings.push({
            id, offerId: o.id, slotId: `${o.id}-${tag}`, learnerId: learner, mentorId: o.mentorId, credits: o.cost,
            duration: o.duration, start, status, rating: null, refund: 0
        });
        st.ledger.push({ id: 'TX-' + (st.nextTx++), memberId: learner, type: 'Booking', amount: -o.cost, date: start - DAY, sessionId: id });
        if (status === 'Completed') st.ledger.push({ id: 'TX-' + (st.nextTx++), memberId: o.mentorId, type: 'Earning', amount: o.cost, date: start + o.duration * MIN, sessionId: id });
    };
    addB(offers[1], now - 2 * DAY, 'm1', 'Completed', 'p1');          // Aisha can rate this one
    addB(offers[2], now - 3 * HOUR, 'm4', 'Booked', 'p2');            // Priya (mentor) can complete this one
    offers[11].slots = [];                                            // make this offer "Fully Booked"
    addB(offers[11], Math.ceil((now + 2 * DAY) / HOUR) * HOUR, 'm3', 'Booked', 's0');
    return st;
}

/* ---------- 3. Storage ---------- */
function load() {
    try {
        const s = JSON.parse(localStorage.getItem(KEY));
        if (s && s.v === 1 && ['members', 'offers', 'bookings', 'ledger'].every(k => Array.isArray(s[k]))) return s;
    } catch (e) { /* corrupted data -> fall back to seed */ }
    return seed();
}
function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { toast('Could not save data (browser storage blocked or full).', 'error'); }
}

/* ---------- 4. Business logic (all validation lives here) ---------- */
/** Book one slot. Every rule is checked BEFORE any state is changed. */
function bookSlot(offerId, slotId, learnerId) {
    const o = getOffer(offerId), s = o && o.slots.find(x => x.id === slotId), now = Date.now();
    if (!o || !s) return fail('That offer or slot no longer exists.');
    if (o.mentorId === learnerId) return fail('You cannot book your own offer.');
    if (s.bookedBy) return fail('Slot already booked by another learner.');
    if (s.start <= now) return fail('This slot is in the past and cannot be booked.');
    const active = activeBookings(learnerId);
    if (active.length >= MAX_ACTIVE) return fail(`You already have ${MAX_ACTIVE} active bookings. Complete or cancel one first.`);
    const end = s.start + o.duration * MIN;
    const clash = active.find(b => s.start < b.start + b.duration * MIN && b.start < end); // interval overlap test
    if (clash) return fail(`This slot overlaps with your session ${clash.id} (${fmt(clash.start)}).`);
    if (balance(learnerId) < o.cost) return fail(`Insufficient credits: you have ${balance(learnerId)}, this needs ${o.cost}.`);

    const id = 'BK-' + (state.nextBooking++);               // unique sequential booking ID
    s.bookedBy = learnerId; s.bookingId = id;
    state.bookings.push({
        id, offerId, slotId, learnerId, mentorId: o.mentorId, credits: o.cost, duration: o.duration,
        start: s.start, status: 'Booked', rating: null, refund: 0
    });
    addTx(learnerId, 'Booking', -o.cost, id);               // deduct immediately via ledger
    save();
    return ok(`Booked "${o.title}"! Booking ID: ${id}. ${o.cost} credit(s) deducted.`, id);
}

/** Cancel: >=2h before start = 100% refund, otherwise 50% rounded down. Releases the slot. */
function cancelBooking(id, learnerId) {
    const b = getBooking(id);
    if (!b || b.learnerId !== learnerId) return fail('Booking not found.');
    if (b.status !== 'Booked') return fail(`Only Booked sessions can be cancelled (this one is ${b.status}).`);
    const refund = (b.start - Date.now() >= 2 * HOUR) ? b.credits : Math.floor(b.credits * 0.5);
    b.status = 'Cancelled'; b.refund = refund;
    const o = getOffer(b.offerId), s = o && o.slots.find(x => x.id === b.slotId);
    if (s) { s.bookedBy = null; s.bookingId = null; }        // release slot for other learners
    addTx(learnerId, 'Refund', refund, id);                  // every refund is ledgered
    save();
    return ok(`Session ${id} cancelled. Refunded ${refund} of ${b.credits} credit(s).`);
}

/** Mentor completes a session: only after start time; credits mentor exactly once. */
function completeBooking(id, mentorId) {
    const b = getBooking(id);
    if (!b || b.mentorId !== mentorId) return fail('Booking not found on your offers.');
    if (b.status !== 'Booked') return fail(`Only Booked sessions can be completed (this one is ${b.status}).`);
    if (Date.now() < b.start) return fail(`Too early: this session starts ${fmt(b.start)}.`);
    b.status = 'Completed';
    addTx(mentorId, 'Earning', b.credits, id);
    save();
    return ok(`Session ${id} completed. ${b.credits} credit(s) added to your wallet.`);
}

/** Rate a completed session once; update the offer average immediately. */
function rateBooking(id, learnerId, n) {
    const b = getBooking(id);
    if (!b || b.learnerId !== learnerId) return fail('Booking not found.');
    if (b.status !== 'Completed') return fail('Only completed sessions can be rated.');
    if (b.rating !== null) return fail('You have already rated this session.');
    if (!Number.isInteger(n) || n < 1 || n > 5) return fail('Rating must be 1 to 5 stars.');
    b.rating = n;
    const o = getOffer(b.offerId); o.ratingSum += n; o.ratingCount += 1;
    save();
    return ok(`Thanks! You rated this session ${n} ★. New average: ${avgRating(o).toFixed(1)}.`);
}

/** Add a slot to the mentor form's pending list (validated). */
function addPendingSlot(value) {
    const t = new Date(value).getTime(), now = Date.now();
    if (!value || isNaN(t)) return fail('Choose a valid date and time for the slot.');
    if (t <= now) return fail('Slot must be in the future.');
    if (t > now + 7 * DAY) return fail('Slots must be within the next 7 days.');
    if (pendingSlots.includes(t)) return fail('That slot has already been added.');
    pendingSlots.push(t); pendingSlots.sort((a, b) => a - b);
    return ok('Slot added.');
}

/** Validate and create a new offer for the current mentor. */
function createOffer(f, mentorId) {
    const errs = [], title = f.title.trim(), cost = Number(f.cost);
    if (title.length < 3 || title.length > 60) errs.push('Title must be 3–60 characters.');
    if (!CATEGORIES.includes(f.category)) errs.push('Choose a category.');
    if (!LEVELS.includes(f.level)) errs.push('Choose a level.');
    if (![30, 60].includes(Number(f.duration))) errs.push('Duration must be 30 or 60 minutes.');
    if (f.cost === '' || !Number.isInteger(cost) || cost < 1 || cost > 5) errs.push('Credit cost must be a whole number from 1 to 5.');
    if (pendingSlots.length < 2) errs.push('Add at least 2 time slots.');
    if (pendingSlots.some(t => t <= Date.now())) errs.push('Remove slots that are now in the past.');
    if (errs.length) return fail(errs.join(' '));
    const id = 'o' + (Math.max(0, ...state.offers.map(o => parseInt(o.id.slice(1)))) + 1);
    state.offers.push({
        id, title, mentorId, category: f.category, level: f.level, duration: Number(f.duration), cost,
        ratingSum: 0, ratingCount: 0, slots: pendingSlots.map((t, i) => ({ id: `${id}-s${i}`, start: t, bookedBy: null, bookingId: null }))
    });
    pendingSlots = []; save();
    return ok(`Offer "${title}" created and live in the Marketplace.`);
}

/* ---------- 5. Rendering ---------- */
function offerCard(o) {
    const m = getMember(o.mentorId), free = freeSlots(o).length, mine = o.mentorId === state.currentUser;
    return `<article class="card"><div class="tk-main">
    <div class="card-top"><span class="badge">${esc(o.category)}</span><span class="badge">${o.level}</span></div>
    <h3>${esc(o.title)}</h3><div class="muted">by ${m.avatar} ${esc(m.name)}${mine ? ' (you)' : ''}</div>
    <div class="meta"><span>⏱ ${o.duration} min</span><span>${stars(o)}</span></div>
    <div>${free ? `<span class="badge"><i class="live"></i>${free} slot${free > 1 ? 's' : ''} available</span>` : '<span class="badge warn">Fully Booked</span>'}</div>
    <button class="btn primary" data-act="book" data-id="${o.id}" ${free ? '' : 'disabled'}>${free ? 'View slots & book' : 'Fully Booked'}</button>
  </div><div class="tk-stub" aria-label="${o.cost} credits"><b>${o.cost}</b><span>credit${o.cost > 1 ? 's' : ''}</span></div></article>`;
}

function renderHeader() {
    document.documentElement.dataset.theme = state.theme;
    const chip = $('#topBalance'), txt = `🎟 ${balance(state.currentUser)} credits`;
    if (chip.textContent && chip.textContent !== txt) { chip.classList.remove('bump'); void chip.offsetWidth; chip.classList.add('bump'); }
    chip.textContent = txt;
}

function renderHome() {
    const me = state.currentUser, mine = state.bookings.filter(b => b.learnerId === me);
    const earned = state.ledger.filter(t => t.memberId === me && t.type === 'Earning').reduce((s, t) => s + t.amount, 0);
    $('#homeStats').innerHTML = [[balance(me), 'Credit balance'], [activeBookings(me).length + '/' + MAX_ACTIVE, 'Active bookings'],
    [mine.filter(b => b.status === 'Completed').length, 'Sessions learned'], [earned, 'Credits earned']]
        .map(s => `<div class="stat"><b>${s[0]}</b>${s[1]}</div>`).join('');

    const up = activeBookings(me).sort((a, b) => a.start - b.start).slice(0, 4);
    $('#upcoming').innerHTML = up.length ? up.map(b => `<div class="item"><span><strong>${esc(getOffer(b.offerId).title)}</strong><br><span class="muted">${fmt(b.start)} · ${b.id}</span></span><span class="status s-Booked">Booked</span></div>`).join('')
        : '<p class="muted">No upcoming sessions. Book one from the Marketplace.</p>';

    // Recommendations: offers in my interest categories, not mine, not already booked by me, best rated first
    const booked = new Set(activeBookings(me).map(b => b.offerId)), interests = getMember(me).interests;
    const rec = state.offers.filter(o => interests.includes(o.category) && o.mentorId !== me && !booked.has(o.id) && freeSlots(o).length)
        .sort((a, b) => avgRating(b) - avgRating(a)).slice(0, 3);
    $('#recommended').innerHTML = rec.length ? rec.map(offerCard).join('') : '<p class="muted">No recommendations right now.</p>';

    // Leaderboard: mentors ranked by weighted average rating, then completed sessions
    const board = state.members.map(m => {
        const os = state.offers.filter(o => o.mentorId === m.id), cnt = os.reduce((s, o) => s + o.ratingCount, 0);
        return {
            m, rating: cnt ? os.reduce((s, o) => s + o.ratingSum, 0) / cnt : 0,
            done: state.bookings.filter(b => b.mentorId === m.id && b.status === 'Completed').length
        };
    }).filter(x => x.rating > 0).sort((a, b) => b.rating - a.rating || b.done - a.done).slice(0, 3);
    countUp($('#homeStats'));
    $('#leaders').innerHTML = board.map((x, i) => `<div class="item"><span>${['🥇', '🥈', '🥉'][i]} <strong>${x.m.avatar} ${esc(x.m.name)}</strong></span><span class="muted">★ ${x.rating.toFixed(2)} · ${x.done} completed</span></div>`).join('');
}

function renderMarket() {
    const q = filters.q.toLowerCase();
    let list = state.offers.filter(o => (!q || o.title.toLowerCase().includes(q) || getMember(o.mentorId).name.toLowerCase().includes(q))
        && (!filters.cat || o.category === filters.cat) && (!filters.lvl || o.level === filters.lvl));
    const sorts = {
        costAsc: (a, b) => a.cost - b.cost, costDesc: (a, b) => b.cost - a.cost,
        ratingDesc: (a, b) => avgRating(b) - avgRating(a), ratingAsc: (a, b) => avgRating(a) - avgRating(b)
    };
    if (sorts[filters.sort]) list = list.slice().sort(sorts[filters.sort]);
    $('#marketGrid').innerHTML = list.length ? list.map(offerCard).join('') : '<p class="muted">No skills match your filters. Try clearing them.</p>';
}

function renderSessions() {
    const rows = state.bookings.filter(b => b.learnerId === state.currentUser).sort((a, b) => b.start - a.start);
    $('#sessionList').innerHTML = rows.length ? rows.map(b => {
        const o = getOffer(b.offerId);
        let act = '';
        if (b.status === 'Booked') act = `<button class="btn danger" data-act="cancel" data-id="${b.id}">Cancel</button>`;
        else if (b.status === 'Completed') act = b.rating ? `<span class="badge">Rated ${'★'.repeat(b.rating)}</span>`
            : `<span class="stars" aria-label="Rate this session">${[1, 2, 3, 4, 5].map(n => `<button data-act="rate" data-id="${b.id}" data-n="${n}" title="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}</span>`;
        else act = `<span class="muted">Refunded ${b.refund}</span>`;
        return `<div class="item"><span><strong>${esc(o.title)}</strong> <span class="status s-${b.status}">${b.status}</span><br>
      <span class="muted">${b.id} · Mentor: ${esc(getMember(b.mentorId).name)} · ${fmt(b.start)} · ${b.credits} credit(s) paid</span></span>${act}</div>`;
    }).join('') : '<p class="muted">You have no sessions yet. Visit the Marketplace to book your first one.</p>';
}

function renderWallet() {
    const me = state.currentUser;
    const mine = state.ledger.filter(t => t.memberId === me).sort((a, b) => a.date - b.date || parseInt(a.id.slice(3)) - parseInt(b.id.slice(3)));
    let run = START_CREDITS;
    const rows = mine.map(t => ({ ...t, after: (run += t.amount) }));   // running balance in chronological order
    $('#walletSummary').innerHTML = `<div class="stat"><b>${balance(me)}</b>Current balance</div><div class="stat"><b>${START_CREDITS}</b>Starting credits</div><div class="stat"><b>${rows.length}</b>Transactions</div>`;
    $('#ledgerBody').innerHTML = rows.length ? rows.reverse().map(t => `<tr><td>${new Date(t.date).toLocaleString()}</td><td>${t.type}</td>
    <td class="${t.amount >= 0 ? 'pos' : 'neg'}">${t.amount > 0 ? '+' : ''}${t.amount}</td><td>${t.sessionId}</td><td>${t.after}</td></tr>`).join('')
        : '<tr><td colspan="5" class="muted">No transactions yet.</td></tr>';
    countUp($('#walletSummary'));
}

function renderMentor() {
    const me = state.currentUser;
    $('#pendingSlots').innerHTML = pendingSlots.length ? pendingSlots.map((t, i) => `<span class="chip">${fmt(t)} <button type="button" data-act="rmslot" data-i="${i}" aria-label="Remove slot">✕</button></span>`).join('')
        : '<span class="muted">No slots added yet.</span>';
    const mine = state.offers.filter(o => o.mentorId === me);
    $('#myOffers').innerHTML = mine.length ? mine.map(o => `<div class="item"><span><strong>${esc(o.title)}</strong><br><span class="muted">${o.category} · ${o.level} · ${o.duration} min · ${o.cost} credit(s) · ${freeSlots(o).length} free slot(s) · ${stars(o)}</span></span></div>`).join('')
        : '<p class="muted">You have no offers yet. Create one above.</p>';
    const bk = state.bookings.filter(b => b.mentorId === me).sort((a, b) => a.start - b.start);   // sorted by start time
    $('#mentorBookings').innerHTML = bk.length ? bk.map(b => {
        const act = b.status === 'Booked' ? `<button class="btn primary" data-act="complete" data-id="${b.id}">Mark completed</button>` : '';
        return `<div class="item"><span><strong>${esc(getOffer(b.offerId).title)}</strong> <span class="status s-${b.status}">${b.status}</span><br>
      <span class="muted">${b.id} · Learner: ${esc(getMember(b.learnerId).name)} · ${fmt(b.start)} · ${b.credits} credit(s)${b.status === 'Booked' && Date.now() < b.start ? ' · can be completed after start' : ''}</span></span>${act}</div>`;
    }).join('') : '<p class="muted">No one has booked your offers yet.</p>';
}

function renderModal() {
    const m = $('#modal');
    if (confirmCfg) {   // confirmation dialog (cancel session / reset demo)
        m.hidden = false;
        m.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true"><h2>${esc(confirmCfg.title)}</h2><p>${esc(confirmCfg.text)}</p>
      <div class="row-between"><button class="btn" data-act="close">Go back</button><button class="btn primary" data-act="confirmyes">${esc(confirmCfg.yes)}</button></div></div>`;
        return;
    }
    const o = getOffer(modalOfferId);
    if (!o) { m.hidden = true; return; }
    const slots = o.slots.filter(s => s.start > Date.now()).sort((a, b) => a.start - b.start);
    m.hidden = false;
    m.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true"><button class="close" data-act="close" aria-label="Close">✕</button>
    <h2>${esc(o.title)}</h2><p class="muted">${esc(getMember(o.mentorId).name)} · ${o.level} · ${o.duration} min · ${o.cost} credit(s)<br>Your balance: ${balance(state.currentUser)} credits</p>
    <ul class="slotlist">${slots.map(s => `<li><span>${fmt(s.start)}</span>${s.bookedBy ? '<span class="badge warn">Booked</span>'
        : `<button class="btn primary" data-act="slotbook" data-offer="${o.id}" data-slot="${s.id}">Book slot</button>`}</li>`).join('') || '<li>No upcoming slots.</li>'}</ul></div>`;
}

function renderAll() {
    renderHeader(); renderHome(); renderMarket(); renderSessions(); renderWallet(); renderMentor();
    if (!$('#modal').hidden) renderModal();
    document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== 'view-' + view);
    document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
}

/* ---------- 6. Events ---------- */
/** Splits the name into letters that fly in from random spots and settle into place, then float gently. */
function nameIntro() {
    const el = $('.id-name'); if (!el) return;
    const t = el.dataset.n || (el.dataset.n = el.textContent.trim()), rnd = (n) => Math.round((Math.random() * 2 - 1) * n);
    el.setAttribute('aria-label', t);
    el.innerHTML = [...t].map((c, i) => c === ' ' ? '<span class="sp">&nbsp;</span>'
        : `<span class="ch" aria-hidden="true" style="--k:${i};--dx:${rnd(320)}px;--dy:${rnd(170)}px;--r:${rnd(540)}deg">${c}</span>`).join('');
}
/** Replays the staggered entrance animation for the visible page. */
function playEnter() {
    if (view === 'home') nameIntro();   // replay the name animation whenever Home opens
    const v = $('#view-' + view); v.classList.remove('enter');
    v.querySelectorAll('.grid,.list,.stats').forEach(c => [...c.children].forEach((el, i) => el.style.setProperty('--i', Math.min(i, 10))));
    void v.offsetWidth; v.classList.add('enter');
}
/** Confetti burst (pure CSS animation) shown after a successful booking. */
function confetti() {
    const c = document.createElement('div'); c.className = 'confetti';
    for (let i = 0; i < 40; i++) {
        const p = document.createElement('i');
        p.style.cssText = `--x:${(Math.random() - .5) * 700}px;--r:${Math.random() * 720}deg;left:50%;background:${['#2f5bff', '#7c3aed', '#ffffff', '#a78bfa'][i % 4]};animation-delay:${Math.random() * .2}s`;
        c.append(p);
    }
    document.body.append(c); setTimeout(() => c.remove(), 2000);
}
function downloadCsv() {
    const me = state.currentUser; let run = START_CREDITS;
    const rows = state.ledger.filter(t => t.memberId === me).sort((a, b) => a.date - b.date)
        .map(t => [new Date(t.date).toISOString(), t.type, t.amount, t.sessionId, (run += t.amount)]);
    const csv = [['Date', 'Type', 'Amount', 'Session ID', 'Balance after'], ...rows].map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `skillswap-wallet-${getMember(me).name.replace(/\s+/g, '_')}.csv`;
    a.click(); URL.revokeObjectURL(a.href); toast('Wallet history exported as CSV.');
}

document.addEventListener('click', (e) => {
    if (e.target.id === 'modal') { modalOfferId = null; confirmCfg = null; renderModal(); return; }       // click on backdrop closes modal
    const el = e.target.closest('[data-act]'); if (!el) return;
    const me = state.currentUser, d = el.dataset;
    switch (d.act) {
        case 'nav': view = d.view; renderAll(); playEnter(); window.scrollTo(0, 0); break;
        case 'theme': state.theme = state.theme === 'dark' ? 'light' : 'dark'; save(); renderHeader(); break;
        case 'reset':
            confirmCfg = {
                title: 'Reset demo?', text: 'This restores the original members, wallets, offers, bookings and ratings.', yes: 'Reset now',
                onYes: () => { state = seed(); pendingSlots = []; modalOfferId = null; save(); initSelect(); renderAll(); toast('Demo data restored.'); }
            };
            renderModal(); break;
        case 'book': modalOfferId = d.id; renderModal(); break;
        case 'close': modalOfferId = null; confirmCfg = null; renderModal(); break;
        case 'confirmyes': { const fn = confirmCfg && confirmCfg.onYes; confirmCfg = null; $('#modal').hidden = true; if (fn) fn(); break; }
        case 'slotbook': { const r = bookSlot(d.offer, d.slot, me); report(r); if (r.ok) { modalOfferId = null; $('#modal').hidden = true; confetti(); } renderAll(); break; }
        case 'cancel': {
            const b = getBooking(d.id); if (!b) break;
            const full = b.start - Date.now() >= 2 * HOUR, refund = full ? b.credits : Math.floor(b.credits / 2);
            confirmCfg = {
                title: `Cancel ${b.id}?`, text: `You will get ${refund} of ${b.credits} credit(s) back (${full ? '100%' : '50%'} refund).`, yes: 'Cancel session',
                onYes: () => { report(cancelBooking(d.id, me)); renderAll(); }
            };
            renderModal(); break;
        }
        case 'rate': report(rateBooking(d.id, me, Number(d.n))); renderAll(); break;
        case 'complete': report(completeBooking(d.id, me)); renderAll(); break;
        case 'addslot': { const inp = $('#oSlot'); if (report(addPendingSlot(inp.value))) inp.value = ''; renderMentor(); break; }
        case 'rmslot': pendingSlots.splice(Number(d.i), 1); renderMentor(); break;
        case 'csv': downloadCsv(); break;
    }
});

document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) { modalOfferId = null; confirmCfg = null; renderModal(); } });

// Marketplace filters
[['#fQ', 'q'], ['#fCat', 'cat'], ['#fLvl', 'lvl'], ['#fSort', 'sort']].forEach(([sel, key]) =>
    $(sel).addEventListener('input', (e) => { filters[key] = e.target.value; renderMarket(); }));

// Switching demo member refreshes every module
$('#memberSelect').addEventListener('change', (e) => { state.currentUser = e.target.value; pendingSlots = []; modalOfferId = null; $('#modal').hidden = true; save(); renderAll(); toast(`Switched to ${getMember(state.currentUser).name}.`); });

$('#offerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const r = createOffer({ title: $('#oTitle').value, category: $('#oCat').value, level: $('#oLvl').value, duration: $('#oDur').value, cost: $('#oCost').value }, state.currentUser);
    if (report(r)) { $('#oTitle').value = ''; $('#oCost').value = 2; }
    renderAll();
});

/* ---------- 6b. Extra motion effects ---------- */
const statPrev = {};
/** Count-up animation for numeric stat tiles (only when the value actually changed). */
function countUp(box) {
    box.querySelectorAll('.stat').forEach(st => {
        const b = st.querySelector('b'); if (!b || !/^\d+$/.test(b.textContent)) return;
        const key = box.id + state.currentUser + st.textContent.replace(b.textContent, ''), to = +b.textContent, from = statPrev[key] ?? 0;
        statPrev[key] = to; if (from === to) return;
        const t0 = performance.now();
        (function f(t) { const k = Math.min(1, (t - t0) / 800); b.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(f); })(t0);
    });
}
function initFx() {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const reveal = document.querySelectorAll('.why-card,.why-line,.idea-label,.big-idea,.closing');
    const words = ['guitar', 'Python', 'Figma', 'Spanish', 'calculus', 'piano', 'interview prep'], rot = $('#rot');
    addEventListener('scroll', () => { const h = document.documentElement; $('#progress').style.width = (h.scrollTop / ((h.scrollHeight - h.clientHeight) || 1) * 100) + '%'; }, { passive: true });
    reveal.forEach((el, i) => { el.classList.add('reveal'); el.style.setProperty('--d', (i % 4) * 90 + 'ms'); });
    if (reduce) { reveal.forEach(el => el.classList.add('in')); return; }
    // scroll reveal: elements animate in the first time they enter the screen
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .12 });
    reveal.forEach(el => io.observe(el));
    // typewriter headline: types and deletes the skill names
    let w = 0, i = 0, del = false;
    (function tick() {
        const word = words[w]; i += del ? -1 : 1; rot.textContent = word.slice(0, i); let d = del ? 45 : 95;
        if (!del && i === word.length) { del = true; d = 1400; } else if (del && i === 0) { del = false; w = (w + 1) % words.length; d = 300; }
        setTimeout(tick, d);
    })();
    // mouse: spotlight glow + 3D tilt on cards, parallax on background glows
    const orbs = $('.bg-orbs');
    document.addEventListener('pointermove', (e) => {
        const c = e.target.closest && e.target.closest('.card,.why-card,.stat');
        if (c) {
            const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
            c.style.setProperty('--mx', x + 'px'); c.style.setProperty('--my', y + 'px');
            if (!c.classList.contains('stat')) c.style.setProperty('--tilt', `perspective(700px) rotateX(${((y / r.height) - .5) * -9}deg) rotateY(${((x / r.width) - .5) * 9}deg) translateY(-4px)`);
        }
        orbs.style.transform = `translate(${(e.clientX / innerWidth - .5) * -40}px,${(e.clientY / innerHeight - .5) * -40}px)`;
    });
    document.addEventListener('pointerout', (e) => { const c = e.target.closest && e.target.closest('.card,.why-card'); if (c) c.style.removeProperty('--tilt'); });
    // ripple on every button press
    document.addEventListener('pointerdown', (e) => {
        const b = e.target.closest && e.target.closest('.btn'); if (!b || b.disabled) return;
        const r = b.getBoundingClientRect(), sp = document.createElement('span');
        sp.className = 'ripple'; sp.style.cssText = `left:${e.clientX - r.left}px;top:${e.clientY - r.top}px`;
        b.append(sp); setTimeout(() => sp.remove(), 650);
    });
}

/* ---------- 7. Init ---------- */
function opts(arr, first) { return (first ? `<option value="">${first}</option>` : '') + arr.map(x => `<option>${x}</option>`).join(''); }
function initSelect() {
    $('#memberSelect').innerHTML = state.members.map(m => `<option value="${m.id}">${m.avatar} ${esc(m.name)}</option>`).join('');
    $('#memberSelect').value = state.currentUser;
}
function init() {
    state = load();
    $('#fCat').innerHTML = opts(CATEGORIES, 'All categories'); $('#fLvl').innerHTML = opts(LEVELS, 'All levels');
    $('#oCat').innerHTML = opts(CATEGORIES); $('#oLvl').innerHTML = opts(LEVELS);
    initSelect(); save(); renderAll(); playEnter();
    try { initFx(); } catch (e) { console.warn('Effects disabled:', e); }
    // Refresh time-dependent UI (e.g. "can be completed") every 30s unless a modal is open
    setInterval(() => { if ($('#modal').hidden) renderAll(); }, 30000);
}
init();