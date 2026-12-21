
const API = 'https://api.tibiadata.com/v4';
const els = ['Physical', 'Fire', 'Earth', 'Energy', 'Ice', 'Holy', 'Death'];
let creatures = [];

const $ = id => document.getElementById(id);
const fmt = n => n == null ? '—' : Number(n).toLocaleString();

function listFrom(d) {
  return [
    d?.creatures?.creature_list,
    d?.creatures?.creatures,
    d?.creature_list,
    d?.creatures,
    d?.data?.creatures
  ].find(Array.isArray) || [];
}

function normalize(x) {
  const name = x.name || x.race || 'Unknown';
  const raw = x.elements || x.elemental_modifiers || x.resistances || {};
  let mods = {};

  if (Array.isArray(raw)) {
    raw.forEach(a => {
      let k = a.type || a.element;
      if (k) mods[k.toLowerCase()] = Number(
        a.value ?? a.percent ?? a.modifier
      );
    });
  } else {
    Object.entries(raw).forEach(([k, v]) => {
      mods[k.toLowerCase()] = Number(
        typeof v === 'object'
          ? (v.value ?? v.percent ?? v.modifier)
          : v
      );
    });
  }

  const val = (...ks) => {
    for (const k of ks) {
      if (x[k] != null) return Number(x[k]);
    }
    return null;
  };

  return {
    name,
    kind: x.type || x.category || 'Creature',
    hp: val('hitpoints', 'hit_points', 'health'),
    xp: val('experience', 'exp'),
    mods,
    raw: x
  };
}

function mod(c, e) {
  const aliases = {
    Earth: ['earth', 'poison'],
    Energy: ['energy', 'electric'],
    Death: ['death', 'lifedrain']
  };

  for (const k of aliases[e] || [e.toLowerCase()]) {
    if (Number.isFinite(c.mods[k])) return c.mods[k];
  }

  return null;
}

function weaknesses(c) {
  return els
    .map(e => ({ e, v: mod(c, e) }))
    .filter(x => x.v != null && x.v > 100)
    .sort((a, b) => b.v - a.v);
}

function tagText(c) {
  const w = weaknesses(c);

  return w.length
    ? w.slice(0, 3).map(x => `${x.e} ${x.v}%`)
    : ['No weakness listed'];
}

function render() {
  const q = $('search').value.toLowerCase().trim();
  const kind = $('kind').value;
  const element = $('element').value;
  const sort = $('sort').value;

  let a = creatures.filter(c =>
    c.name.toLowerCase().includes(q)
  );

  if (kind === 'boss') {
    a = a.filter(c =>
      /boss/i.test(c.kind) || /boss/i.test(c.name)
    );
  }

  if (kind === 'creature') {
    a = a.filter(c =>
      !/boss/i.test(c.kind) && !/boss/i.test(c.name)
    );
  }

  if (element !== 'all') {
    a = a.filter(c => {
      const v = mod(c, element);
      return v != null && v > 100;
    });
  }

  a.sort((x, y) =>
    sort === 'hp'
      ? (y.hp || 0) - (x.hp || 0)
      : sort === 'xp'
        ? (y.xp || 0) - (x.xp || 0)
        : x.name.localeCompare(y.name)
  );

  $('shown').textContent = a.length.toLocaleString();
  $('grid').innerHTML = '';
  $('empty').hidden = !!a.length;

  if (!a.length) {
    $('grid').innerHTML =
      '<p class="loading">No matching creatures found.</p>';
    return;
  }

  for (const c of a) {
    const card = document.createElement('article');
    card.className = 'creature';

    const tags = tagText(c)
      .map(t =>
        `<span class="tag ${t === 'No weakness listed' ? 'none' : ''}">${t}</span>`
      )
      .join('');

    card.innerHTML = `
      <div class="kind">${c.kind}</div>
      <h3>${esc(c.name)}</h3>
      <div class="numbers">
        <div>HIT POINTS<b>${fmt(c.hp)}</b></div>
        <div>EXPERIENCE<b>${fmt(c.xp)}</b></div>
      </div>
      <div class="tags">${tags}</div>
    `;

    card.addEventListener('click', () => detail(c));
    $('grid').appendChild(card);
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function detail(c) {
  const rows = els.map(e => {
    const v = mod(c, e);

    const cl = v == null
      ? ''
      : v > 100
        ? 'weak'
        : v < 100
          ? 'resist'
          : 'neutral';

    return `
      <tr>
        <td>${e}</td>
        <td class="${cl}">
          ${v == null ? 'Not listed' : v + '%'}
        </td>
      </tr>
    `;
  }).join('');

  $('detail-content').innerHTML = `
    <div class="kind">${esc(c.kind)}</div>
    <h2 class="detail-title">${esc(c.name)}</h2>
    <p class="detail-sub">
      Elemental damage modifiers · percentages of normal damage
    </p>

    <div class="detail-stats">
      <div>
        <small>HIT POINTS</small>
        <b>${fmt(c.hp)}</b>
      </div>
      <div>
        <small>EXPERIENCE</small>
        <b>${fmt(c.xp)}</b>
      </div>
      <div>
        <small>BEST ELEMENT</small>
        <b>${weaknesses(c)[0]?.e || 'Unknown'}</b>
      </div>
    </div>

    <h3 class="detail-heading">Damage modifiers</h3>
    <table class="mods">${rows}</table>

    <p class="detail-sub">
      Values marked “Not listed” were not supplied by the creature
      data endpoint. Check in-game or a trusted current reference
      before relying on them.
    </p>
  `;

  $('detail').showModal();
}

async function load() {
  $('grid').innerHTML =
    '<p class="loading">Loading creature archive…</p>';

  try {
    const r = await fetch(API + '/creatures');

    if (!r.ok) {
      throw Error(
        'Creature endpoint returned ' + r.status
      );
    }

    const d = await r.json();
    const arr = listFrom(d);

    if (!arr.length) {
      throw Error(
        'The API response did not include a creature list.'
      );
    }

    creatures = arr
      .map(normalize)
      .filter(c => c.name !== 'Unknown');

    $('count').textContent =
      creatures.length.toLocaleString();

    render();

  } catch (e) {
    $('grid').innerHTML = `
      <p class="loading">
        Could not load live creature data.
        <br><br>
        ${esc(e.message)}
        <br><br>
        Check your connection and try Refresh.
        The API may be temporarily unavailable.
      </p>
    `;

    $('count').textContent = '—';
    $('shown').textContent = '—';
  }
}

// Search and filter controls
['search', 'kind', 'element', 'sort'].forEach(id => {
  $(id).addEventListener(
    id === 'search' ? 'input' : 'change',
    render
  );
});

// Refresh is optional because the current page
// does not include a button with id="refresh".
$('refresh')?.addEventListener('click', load);

// Creature detail dialog
$('close').addEventListener('click', () =>
  $('detail').close()
);

$('detail').addEventListener('click', e => {
  if (e.target === $('detail')) {
    $('detail').close();
  }
});

// Start loading the creature database
load();

// Register offline service worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .catch(() => {});
  });
}
