// "How to play" overview shown on the phone. Built from the engine's own numbers,
// so the text always matches the rules the TV enforces.
import {
  RESOURCES, RESOURCE_INFO, COSTS, ITEM_NAMES, LIMITS, WIN_POINTS, LONGEST_MIN, DISCARD_OVER,
  MIN_PLAYERS, MAX_PLAYERS, BIG_GAME, SUPPLY_OFFSET, SUPPLY_MIN_CARDS, LAYOUT_SIZES,
} from './engine.js';
import { iconSvg } from './icons.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ri = (r) => `<span class="ri" style="--rc:${RESOURCE_INFO[r].color};--ri:${RESOURCE_INFO[r].ink}">${iconSvg(r)}</span>`;
const cost = (item) => Object.entries(COSTS[item]).map(([r, n]) => `${n > 1 ? `${n}×` : ''}${ri(r)}`).join(' ');
const costWords = (item) => Object.entries(COSTS[item]).map(([r, n]) => `${n} ${RESOURCE_INFO[r].name.toLowerCase()}`).join(', ');
const dot = (color) => `<span class="dot" style="--pc:${color}"></span>`;

// Plain-text cue on who gives you a supply run in this game, if it has one.
function supplyLine(ctx) {
  const n = ctx.players.length;
  if (n < BIG_GAME || ctx.you === null || ctx.you === undefined) return '';
  const from = (ctx.you - SUPPLY_OFFSET + n) % n;
  const to = (ctx.you + SUPPLY_OFFSET) % n;
  const p = ctx.players;
  return `<p class="you-note">In this game you get a supply run after ${dot(p[from].color)}<b>${esc(p[from].name)}</b>'s turns,
    and ${dot(p[to].color)}<b>${esc(p[to].name)}</b> gets one after yours.</p>`;
}

const SECTIONS = [
  ['goal', 'Goal'],
  ['setup', 'Setting up'],
  ['turn', 'Your turn'],
  ['build', 'Building'],
  ['trade', 'Trading'],
  ['raiders', 'Raiders (a roll of 7)'],
  ['cards', 'Cards'],
  ['big', `${BIG_GAME} or ${MAX_PLAYERS} players`],
  ['phone', 'Using your phone'],
];

export function rulesHtml(ctx = { players: [], you: null }) {
  const n = ctx.players?.length || 0;
  const big = n >= BIG_GAME;
  const back = ctx.back || 'Close';
  const toc = SECTIONS.map(([id, title]) => `<a href="#rules-${id}"${id === 'big' && big ? ' class="hot"' : ''}>${title}</a>`).join('');
  return `
  <div class="rules-sheet">
    <header class="rules-top">
      <h1>How to play</h1>
      <button class="btn primary" data-do="closeRules">${esc(back)}</button>
    </header>
    <nav class="rules-toc" aria-label="Sections">${toc}</nav>

    <section id="rules-goal">
      <h2>Goal</h2>
      <p>Race to <b>${WIN_POINTS} points</b> by claiming the asteroid belt. The first player to reach ${WIN_POINTS} on their own turn wins at once.</p>
      <ul>
        <li><b>${ITEM_NAMES.outpost}</b>: 1 point</li>
        <li><b>${ITEM_NAMES.colony}</b>: 2 points (an upgraded outpost)</li>
        <li><b>Longest network</b>: 2 points for the longest unbroken chain of conduits, if it is at least ${LONGEST_MIN} long.
          You keep it on a tie. Someone else's outpost or colony on a corner of your chain cuts it there.</li>
      </ul>
      <p>The belt has five resources: ${RESOURCES.map((r) => `${ri(r)} ${RESOURCE_INFO[r].name}`).join(', ')}.
        Dust clouds produce nothing. ${MIN_PLAYERS} to ${MAX_PLAYERS} players, in the seat order shown on the TV.</p>
    </section>

    <section id="rules-setup">
      <h2>Setting up</h2>
      <p>Everyone places a free outpost and a free conduit touching it, in seat order. Then everyone places a second pair, in reverse order,
        so the last player places twice in a row.</p>
      <p>Your second outpost pays you 1 card from each tile it touches, so pick its spot with your first build in mind.</p>
    </section>

    <section id="rules-turn">
      <h2>Your turn</h2>
      <ol>
        <li><b>Roll.</b> Every outpost on a corner of a tile showing that number earns 1 card of its resource, and every colony earns 2.
          Everyone collects, not only you. Red numbers (6 and 8) come up most often; 2 and 12 the least.</li>
        <li><b>Build and trade</b> as much as you like, in any order.</li>
        <li><b>End turn.</b> Play passes to the next seat.</li>
      </ol>
    </section>

    <section id="rules-build">
      <h2>Building</h2>
      <div class="rule-costs">
        <div><b>${ITEM_NAMES.conduit}</b><span>${cost('conduit')}</span><small>${costWords('conduit')} · ${LIMITS.conduit} each</small></div>
        <div><b>${ITEM_NAMES.outpost}</b><span>${cost('outpost')}</span><small>${costWords('outpost')} · ${LIMITS.outpost} each</small></div>
        <div><b>${ITEM_NAMES.colony}</b><span>${cost('colony')}</span><small>${costWords('colony')} · ${LIMITS.colony} each</small></div>
      </div>
      <ul>
        <li>A <b>conduit</b> runs along a tile edge and must join your network: one of your buildings or conduits. It can't join through a corner where someone else has built.</li>
        <li>An <b>outpost</b> goes on a corner your conduit reaches, and never right next to any other building (it needs a free corner between them).</li>
        <li>A <b>colony</b> replaces one of your outposts, which you can then build again.</li>
      </ul>
    </section>

    <section id="rules-trade">
      <h2>Trading</h2>
      <ul>
        <li><b>Bank:</b> on your turn, after rolling, swap 4 of one resource for 1 of any other.</li>
        <li><b>Beacons</b> sit on the rim. With an outpost or colony on one of a beacon's two corners you trade at its rate:
          3:1 for any resource, or 2:1 for the resource it shows.</li>
        <li><b>Players:</b> on your turn, offer some of your cards for some of theirs. Everyone sees the offer on their phone, and the first to accept makes the deal.
          Only the player whose turn it is can make an offer.</li>
      </ul>
    </section>

    <section id="rules-raiders">
      <h2>Raiders (a roll of 7)</h2>
      <ul>
        <li>A 7 pays nobody.</li>
        <li>Anyone holding more than ${DISCARD_OVER} cards dumps half of them (rounded down), chosen on their own phone.</li>
        <li>The roller moves the raiders to a different tile. That tile pays nothing while they sit on it.</li>
        <li>The roller then takes 1 random card from a player who has a building on that tile and any cards (and picks who, if there is more than one).</li>
      </ul>
    </section>

    <section id="rules-cards">
      <h2>Cards</h2>
      <p>Every card in Hexfront is a resource. There are no action, bonus or point cards to buy or play, so points only come from buildings
        and the longest network. Your hand is private: other players and the TV only see how many cards you hold.</p>
    </section>

    <section id="rules-big" class="${big ? 'hot' : ''}">
      <h2>${BIG_GAME} or ${MAX_PLAYERS} players</h2>
      <ul>
        <li><b>A bigger belt:</b> ${LAYOUT_SIZES.large.tiles} tiles and ${LAYOUT_SIZES.large.beacons} beacons instead of ${LAYOUT_SIZES.standard.tiles} and ${LAYOUT_SIZES.standard.beacons}.</li>
        <li><b>Supply runs:</b> when a player ends their turn, the player ${SUPPLY_OFFSET} seats after them gets a supply run before the next turn starts.
          On a supply run you may build and trade with the bank (beacons count). You can't roll, and nobody trades with other players. Tap <b>Done</b> when finished.</li>
        <li>A supply run is skipped if you hold fewer than ${SUPPLY_MIN_CARDS} cards, or if your phone is offline for 15 seconds.</li>
        <li>You can win on a supply run.</li>
      </ul>
      ${supplyLine(ctx)}
      ${n > 0 && !big ? `<p class="muted">This game has ${n} players, so these don't apply.</p>` : ''}
    </section>

    <section id="rules-phone">
      <h2>Using your phone</h2>
      <ul>
        <li>The TV shows the whole game. Your phone shows your cards and the buttons you can use right now.</li>
        <li>To place something, tap a glowing spot on the little map, check the ghost piece on the TV, then tap the confirm button.</li>
        <li>Your phone buzzes when it's your turn, when someone offers a trade, and when the raiders make you dump cards.</li>
        <li>If your phone drops out, open the link again and join with the same name to take your seat back.</li>
        <li>Tap <b>?</b> at the top any time to come back here.</li>
      </ul>
    </section>

    <button class="btn primary big rules-close" data-do="closeRules">${esc(back)}</button>
  </div>`;
}
