
const API = 'https://api.tibiadata.com/v5';

const ELEMENTS = [
  'Physical',
  'Fire',
  'Earth',
  'Energy',
  'Ice',
  'Holy',
  'Death'
];

let creatures = [];
let currentCreature = null;

const detailCache = new Map();

const $ = id => document.getElementById(id);

const fmt = n =>
  n == null || !Number.isFinite(Number(n))
    ? '—'
    : Number(n).toLocaleString();

function listFrom(data) {
  return [
    data?.creatures?.creature_list,
    data?.creatures?.creatures,
    data?.creature_list,
    data?.creatures,
    data?.data?.creatures
  ].find(Array.isArray) || [];
}

function unwrapCreature(data) {
  return (
    data?.creature ||
    data?.data?.creature ||
    data?.data ||
    data
  );
}

function getNumber(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];

    if (
      value !== undefined &&
      value !== null &&
      value !== '' &&
      Number.isFinite(Number(value))
    ) {
      return Number(value);
    }
  }

  return null;
}

function getList(obj, keys) {
  for (const key of keys) {
    const value = obj?.[key];

    if (Array.isArray(value)) {
      return value.map(item =>
        typeof item === 'string'
          ? item
          : item?.type || item?.element || item?.name || ''
      ).filter(Boolean);
    }
  }

  return [];
}

function normaliseElement(value) {
  const v = String(value).toLowerCase();

  const aliases = {
    physical: 'Physical',
    fire: 'Fire',
    earth: 'Earth',
    poison: 'Earth',
    energy: 'Energy',
    electric: 'Energy',
    ice: 'Ice',
    holy: 'Holy',
    death: 'Death',
    lifedrain: 'Death'
  };

  return aliases[v] || null;
}

function normalizeModifiers(raw) {
  const result = {};

  if (Array.isArray(raw)) {
    raw.forEach(item => {
      const element = normaliseElement(
        item.type || item.element || item.name
      );

      const value = getNumber(item, [
        'value',
        'percent',
        'modifier',
        'percentage'
      ]);

      if (element && value !== null) {
        result[element] = value;
      }
    });
  } else if (raw && typeof raw === 'object') {
    Object.entries(raw).forEach(([key, value]) => {
      const element = normaliseElement(key);

      const number = typeof value === 'object'
        ? getNumber(value, [
            'value',
            'percent',
            'modifier',
            'percentage'
          ])
        : Number(value);

      if (
        element &&
        number !== null &&
        Number.isFinite(number)
      ) {
        result[element] = number;
      }
    });
  }

  return result;
}

function normalize(data) {
  const x = unwrapCreature(data);

  const name = x.name || x.race || 'Unknown';

  return {
    name,
    race: x.race || name,
    kind: x.type || x.category || 'Creature',

    hp: getNumber(x, [
      'hitpoints',
      'hit_points',
      'health',
      'hp'
    ]),

    xp: getNumber(x, [
      'experience',
      'exp',
      'experience_points'
    ]),

    mods: normalizeModifiers(
      x.elements ||
      x.elemental_modifiers ||
      x.resistances ||
      {}
    ),

    weak: getList(x, [
      'weak',
      'weaknesses',
      'weak_to'
    ]),

    strong: getList(x, [
      'strong',
      'resistant',
      'resistances'
    ]),

    immune: getList(x, [
      'immune',
      'immunities'
    ]),

    loaded: false,
    raw: x
  };
}

function getModifier(creature, element) {
  return creature.mods?.[element] ?? null;
}

function weaknessList(creature) {
  return creature.weak
    .map(normaliseElement)
    .filter(Boolean);
}

function bestElement(creature) {
  const weak = weaknessList(creature);

  if (weak.length) return weak[0];

  const numeric = Object.entries(creature.mods || {})
    .filter(([, value]) => value > 100)
    .sort((a, b) => b[1] - a[1]);

  return numeric[0]?.[0] || null;
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

// SEARCH AND FILTERS

function render() {
  const q = $('search').value.toLowerCase().trim();
  const kind = $('kind').value;
  const element = $('element').value;
  const sort = $('sort').value;

  let results = creatures.filter(c =>
    c.name.toLowerCase().includes(q)
  );

  if (kind === 'boss') {
    results = results.filter(c =>
      /boss/i.test(c.kind) ||
      /boss/i.test(c.name)
    );
  }

  if (kind === 'creature') {
    results = results.filter(c =>
      !/boss/i.test(c.kind) &&
      !/boss/i.test(c.name)
    );
  }

  if (element !== 'all') {
    results = results.filter(c => {
      const value = getModifier(c, element);

      return (
        (value !== null && value > 100) ||
        c.weak.some(w =>
          normaliseElement(w) === element
        );
      });
    });
  }

  results.sort((a, b) => {
    if (sort === 'hp') {
      return (b.hp || 0) - (a.hp || 0);
    }

    if (sort === 'xp') {
      return (b.xp || 0) - (a.xp || 0);
    }

    return a.name.localeCompare(b.name);
  });

  $('shown').textContent = results.length.toLocaleString();

  $('grid').innerHTML = '';
  $('empty').hidden = !!results.length;

  if (!results.length) {
    $('grid').innerHTML =
      '<p class="loading">No matching creatures found.</p>';
    return;
  }

  results.forEach(creature => {
    const card = document.createElement('article');
    card.className = 'creature';

    const weak = weaknessList(creature);

    const tags = weak.length
      ? weak.slice(0, 3).map(e =>
          `<span class="tag">${esc(e)} weakness</span>`
        ).join('')
      : '<span class="tag none">Tap to load details</span>';

    card.innerHTML = `
      <div class="kind">${esc(creature.kind)}</div>

      <h3>${esc(creature.name)}</h3>

      <div class="numbers">
        <div>
          HIT POINTS
          <b>${fmt(creature.hp)}</b>
        </div>

        <div>
          EXPERIENCE
          <b>${fmt(creature.xp)}</b>
        </div>
      </div>

      <div class="tags">${tags}</div>
    `;

    card.addEventListener('click', () =>
      openCreature(creature)
    );

    $('grid').appendChild(card);
  });
}

// LOAD INDIVIDUAL CREATURE DETAILS

async function fetchCreature(creature) {
  const race = creature.race || creature.name;

  const cacheKey = race.toLowerCase();

  if (detailCache.has(cacheKey)) {
    return detailCache.get(cacheKey);
  }

  const url =
    API + '/creature/' + encodeURIComponent(race);

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(
      'Creature request failed: HTTP ' + response.status
    );
  }

  const data = await response.json();

  const details = normalize(data);

  if (details.name === 'Unknown') {
    throw new Error(
      'The creature details could not be identified.'
    );
  }

  detailCache.set(cacheKey, details);

  return details;
}

// DETAIL WINDOW

async function openCreature(creature) {
  currentCreature = creature;

  $('detail-content').innerHTML = `
    <div class="kind">CREATURE DETAILS</div>

    <h2 class="detail-title">
      ${esc(creature.name)}
    </h2>

    <p class="detail-sub">
      Loading creature information…
    </p>
  `;

  $('detail').showModal();

  try {
    const details = await fetchCreature(creature);

    Object.assign(creature, details);
    creature.loaded = true;

    if (
      currentCreature === creature &&
      $('detail').open
    ) {
      showDetails(creature);
    }

    render();

  } catch (error) {
    if (
      currentCreature === creature &&
      $('detail').open
    ) {
      $('detail-content').innerHTML = `
        <h2 class="detail-title">
          ${esc(creature.name)}
        </h2>

        <p class="detail-sub">
          Could not load detailed creature information.
        </p>

        <p class="detail-sub">
          ${esc(error.message)}
        </p>

        <button class="close" onclick="retryCreature()">
          Retry
        </button>
      `;
    }
  }
}

async function retryCreature() {
  if (!currentCreature) return;

  detailCache.delete(
    (currentCreature.race || currentCreature.name).toLowerCase()
  );

  await openCreature(currentCreature);
}

function showDetails(creature) {
  const rows = ELEMENTS.map(element => {
    const value = getModifier(creature, element);

    let status = 'Not listed';
    let cls = '';

    if (value !== null) {
      status = value + '%';

      if (value > 100) cls = 'weak';
      else if (value < 100) cls = 'resist';
      else cls = 'neutral';
    }

    return `
      <tr>
        <td>${element}</td>
        <td class="${cls}">${status}</td>
      </tr>
    `;
  }).join('');

  const weak = creature.weak.length
    ? creature.weak.map(esc).join(', ')
    : 'Not listed';

  const strong = creature.strong.length
    ? creature.strong.map(esc).join(', ')
    : 'Not listed';

  const immune = creature.immune.length
    ? creature.immune.map(esc).join(', ')
    : 'Not listed';

  $('detail-content').innerHTML = `
    <div class="kind">${esc(creature.kind)}</div>

    <h2 class="detail-title">
      ${esc(creature.name)}
    </h2>

    <p class="detail-sub">
      Creature information from TibiaData
    </p>

    <div class="detail-stats">
      <div>
        <small>HIT POINTS</small>
        <b>${fmt(creature.hp)}</b>
      </div>

      <div>
        <small>EXPERIENCE</small>
        <b>${fmt(creature.xp)}</b>
      </div>

      <div>
        <small>BEST ELEMENT</small>
        <b>${esc(bestElement(creature) || 'Unknown')}</b>
      </div>
    </div>

    <h3 class="detail-heading">
      Elemental modifiers
    </h3>

    <table class="mods">
      ${rows}
    </table>

    <h3 class="detail-heading">
      Weaknesses
    </h3>

    <p class="detail-sub">${weak}</p>

    <h3 class="detail-heading">
      Resistances
    </h3>

    <p class="detail-sub">${strong}</p>

    <h3 class="detail-heading">
      Immunities
    </h3>

    <p class="detail-sub">${immune}</p>

    <p class="detail-sub">
      Not listed means the API did not provide that
      information. No damage percentages have been
      assumed or invented.
    </p>
  `;
}

// INITIAL LOAD

async function load() {
  $('grid').innerHTML =
    '<p class="loading">Loading creature archive…</p>';

  try {
    const response = await fetch(API + '/creatures');

    if (!response.ok) {
      throw new Error(
        'Creature list returned HTTP ' + response.status
      );
    }

    const data = await response.json();

    const list = listFrom(data);

    if (!list.length) {
      throw new Error(
        'No creature list was found in the API response.'
      );
    }

    creatures = list
      .map(normalize)
      .filter(c => c.name !== 'Unknown');

    $('count').textContent =
      creatures.length.toLocaleString();

    render();

  } catch (error) {
    $('grid').innerHTML = `
      <p class="loading">
        Could not load live creature data.
        <br><br>
        ${esc(error.message)}
        <br><br>
        Check your connection and try again.
      </p>
    `;

    $('count').textContent = '—';
    $('shown').textContent = '—';
  }
}

// CONTROL EVENTS

['search', 'kind', 'element', 'sort'].forEach(id => {
  $(id).addEventListener(
    id === 'search' ? 'input' : 'change',
    render
  );
});

// Optional refresh button
$('refresh')?.addEventListener('click', load);

// Dialog controls
$('close').addEventListener('click', () => {
  $('detail').close();
});

$('detail').addEventListener('click', event => {
  if (event.target === $('detail')) {
    $('detail').close();
  }
});

// START APP

load();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .catch(() => {});
  });
}
