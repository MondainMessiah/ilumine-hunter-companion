
'use strict';

const API = 'https://api.tibiadata.com/v5';
const ELEMENTAL_DATA_URL = './data/creatures.json?v=17';

const ELEMENT_KEYS = [
  'physical', 'fire', 'earth', 'energy', 'ice', 'holy', 'death'
];

const SHORT_ELEMENT = {
  physical: 'PHY',
  fire: 'FIRE',
  earth: 'EARTH',
  energy: 'ENERGY',
  ice: 'ICE',
  holy: 'HOLY',
  death: 'DEATH'
};

const CHARM_BY_ELEMENT = {
  physical: 'Wound',
  fire: 'Enflame',
  earth: 'Poison',
  energy: 'Zap',
  ice: 'Freeze',
  holy: 'Divine Wrath',
  death: 'Curse'
};

const ELEMENTAL_ALIASES = {
  'ancient scarabs': 'ancient scarab',
  'angry sugar fairies': 'angry sugar fairy',
  'animated feathers': 'animated feather',
  'acolytes of the cult': 'acolyte of the cult',
  'adepts of the cult': 'adept of the cult'
};

const PAGE_SIZE = 30;
const CONCURRENCY = 3;

let creatures = [];
let currentCreature = null;
let visibleCount = PAGE_SIZE;
let loadingBatch = false;
let observer = null;
let scrollFallback = null;
let elementalData = new Map();

const detailCache = new Map();
const inFlight = new Map();

const $ = id => document.getElementById(id);

const fmt = value =>
  value == null || value === ''
    ? '—'
    : Number(value).toLocaleString();

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[char]));
}

function firstArray(...values) {
  return values.find(Array.isArray) || [];
}

function unwrapCreature(data) {
  return data?.creature ||
    data?.data?.creature ||
    data?.creature_details ||
    data?.data?.creature_details ||
    data?.data ||
    data;
}

function listFrom(data) {
  return firstArray(
    data?.creatures?.creature_list,
    data?.creatures?.creatures,
    data?.creature_list,
    data?.data?.creatures?.creature_list,
    data?.data?.creatures,
    data?.creatures
  );
}

function asNames(value) {
  if (!Array.isArray(value)) return [];

  return value.map(item => {
    if (typeof item === 'string') return item;
    return item?.name || item?.element || item?.type || '';
  }).filter(Boolean);
}

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function singularizeWord(word) {
  if (!word || word.length <= 2) return word;

  if (word.endsWith('ies') && word.length > 3) {
    return word.slice(0, -3) + 'y';
  }

  if (
    word.endsWith('ches') ||
    word.endsWith('shes') ||
    word.endsWith('sses') ||
    word.endsWith('xes') ||
    word.endsWith('zes')
  ) {
    return word.slice(0, -2);
  }

  if (word.endsWith('s') && !word.endsWith('ss')) {
    return word.slice(0, -1);
  }

  return word;
}

function singularizeCreatureName(value) {
  const normalized = normalizeName(value);

  if (!normalized) return String(value || '');

  return normalized
    .split(' ')
    .map(singularizeWord)
    .join(' ')
    .replace(/\b\w/g, letter => letter.toUpperCase());
}

function singularNameCandidates(value) {
  const name = normalizeName(value);
  if (!name) return [];

  const words = name.split(' ');
  const candidates = [];

  candidates.push(words.map(singularizeWord).join(' '));

  words.forEach((word, index) => {
    const singular = singularizeWord(word);

    if (singular !== word) {
      const changed = [...words];
      changed[index] = singular;
      candidates.push(changed.join(' '));
    }
  });

  return [...new Set(candidates)].filter(Boolean);
}

function findElementalRecord(creature) {
  const names = [
    creature.name,
    creature.race
  ].filter(Boolean);

  for (const name of names) {
    const match = elementalData.get(normalizeName(name));
    if (match) return match;
  }

  for (const name of names) {
    const alias = ELEMENTAL_ALIASES[normalizeName(name)];

    if (alias) {
      const match = elementalData.get(alias);
      if (match) return match;
    }
  }

  for (const name of names) {
    for (const candidate of singularNameCandidates(name)) {
      const match = elementalData.get(candidate);
      if (match) return match;
    }
  }

  return null;
}

function normalize(data) {
  const x = unwrapCreature(data) || {};
  const originalName =
    x.name || x.race || x.creature_name || 'Unknown';

  return {
    name: singularizeCreatureName(originalName),
    race: x.race || x.name || x.creature_name || originalName,
    kind: x.type || x.category || x.creature_type || 'Creature',
    hp: x.hitpoints ?? x.hit_points ?? x.hp ?? null,
    xp: x.experience_points ?? x.experience ?? x.xp ?? null,
    description: x.description || '',
    behaviour: x.behaviour || x.behavior || '',
    weak: asNames(x.weakness || x.weak || x.weaknesses),
    strong: asNames(x.strong || x.resistance || x.resistances),
    loot: firstArray(x.loot_list, x.loot, x.lootList),
    image: x.image_url || x.image || x.imageUrl || '',
    armor: x.armor ?? x.armour ?? null,
    mitigation: x.mitigation ?? null,
    speed: x.speed ?? null,
    location: x.location || x.locations || '',
    modifiers: null,
    immunities: [],
    elementalDataMissing: true,
    loaded: false,
    loading: false,
    loadError: null
  };
}

function applyElementalData(creature) {
  const match = findElementalRecord(creature);

  if (!match || !match.modifiers) {
    creature.modifiers = null;
    creature.immunities = [];
    creature.elementalDataMissing = true;
    return;
  }

  creature.modifiers = match.modifiers;

  creature.immunities = Array.isArray(match.immunities)
    ? match.immunities
    : ELEMENT_KEYS.filter(
        key => Number(match.modifiers[key]) === 0
      );

  creature.elementalDataMissing = false;
}

async function loadElementalData() {
  const payload = await fetchJson(ELEMENTAL_DATA_URL);

  if (!Array.isArray(payload?.creatures) || !payload.creatures.length) {
    throw new Error('The elemental data file is empty or invalid.');
  }

  elementalData = new Map();

  payload.creatures.forEach(record => {
    const key = normalizeName(record.name);

    if (key && record.modifiers) {
      elementalData.set(key, record);
    }
  });
}

function modifierValue(creature, element) {
  if (!creature.modifiers) return null;

  const value = Number(creature.modifiers[element]);

  return Number.isFinite(value) ? value : null;
}

function modifierClass(value) {
  if (value === null) return 'unknown';
  if (value === 0) return 'immune';
  if (value > 100) return 'weak';
  if (value === 100) return 'neutral';
  if (value > 0 && value < 100) return 'resist';
  return 'unknown';
}

function bestElementInfo(creature) {
  if (!creature.modifiers) return null;

  const values = ELEMENT_KEYS
    .map(key => ({
      key,
      value: modifierValue(creature, key)
    }))
    .filter(item => item.value !== null && item.value > 0);

  if (!values.length) return null;

  const maximum = Math.max(
    ...values.map(item => item.value)
  );

  return {
    value: maximum,
    elements: values
      .filter(item => item.value === maximum)
      .map(item => item.key)
  };
}

/* BEST ELEMENTS: EACH BOX INCLUDES ITS OWN PERCENTAGE */

function bestElementText(creature) {
  const best = bestElementInfo(creature);

  if (!best) {
    return creature.elementalDataMissing
      ? '<span class="damage-chip unknown">Data unavailable</span>'
      : '<span class="damage-chip unknown">No effective damage</span>';
  }

  return `
    <span class="element-boxes">
      ${best.elements.map(key => `
        <span class="best-element-chip element-${key}">
          <span class="element-symbol">✦</span>
          ${key.charAt(0).toUpperCase() + key.slice(1)}
          ${best.value}%
        </span>
      `).join('')}
    </span>
  `;
}

/* IMMUNITIES: ONLY DISPLAYED IN THE IMMUNITIES SECTION */

function cardImmunities(creature) {
  if (!creature.modifiers) {
    return '<span class="damage-chip unknown">Data unavailable</span>';
  }

  const immune = ELEMENT_KEYS.filter(
    key => modifierValue(creature, key) === 0
  );

  if (!immune.length) {
    return '<span class="element-none">None</span>';
  }

  return `
    <span class="element-boxes">
      ${immune.map(key => `
        <span class="damage-chip element-${key} immune">
          ${key.charAt(0).toUpperCase() + key.slice(1)}
        </span>
      `).join('')}
    </span>
  `;
}

/* BEST CHARMS */

function bestCharms(creature) {
  const best = bestElementInfo(creature);
  if (!best) return [];

  return best.elements
    .map(key => ({
      name: CHARM_BY_ELEMENT[key],
      element: key
    }))
    .filter(charm => charm.name);
}

function charmBadges(creature) {
  if (!creature.modifiers) {
    return '<span class="charm-unavailable">Data unavailable</span>';
  }

  const charms = bestCharms(creature);

  if (!charms.length) {
    return '<span class="charm-unavailable">No effective charm</span>';
  }

  return `
    <span class="charm-list">
      ${charms.map(charm => `
        <span class="charm-badge">
          <span class="charm-symbol">✧</span>
          ${esc(charm.name)}
        </span>
      `).join('')}
    </span>
  `;
}

/* DAMAGE TAKEN: ZERO PERCENTAGES ARE OMITTED */

function damageChips(creature) {
  if (!creature.modifiers) {
    return '<span class="damage-chip unknown">Damage data unavailable</span>';
  }

  return ELEMENT_KEYS
    .map(key => ({
      key,
      value: modifierValue(creature, key)
    }))
    .filter(item => item.value !== null && item.value !== 0)
    .map(item => {
      const cls = modifierClass(item.value);

      return `
        <span
          class="damage-chip element-${item.key} ${cls}"
          title="${item.key}: ${item.value}%"
        >
          ${SHORT_ELEMENT[item.key]} ${item.value}%
        </span>
      `;
    })
    .join('');
}

/* API REQUESTS */

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = await response.json();

  if (
    data?.information?.status?.http_code &&
    Number(data.information.status.http_code) >= 400
  ) {
    throw new Error(
      data.information.status.message || 'TibiaData request failed'
    );
  }

  return data;
}

async function fetchCreature(creature) {
  const race = creature.race || creature.name;
  const key = race.toLowerCase();

  if (detailCache.has(key)) return detailCache.get(key);
  if (inFlight.has(key)) return inFlight.get(key);

  const request = (async () => {
    const data = await fetchJson(
      `${API}/creature/${encodeURIComponent(race)}`
    );

    const details = normalize(data);

    if (details.name === 'Unknown') {
      throw new Error('Creature details were not recognised.');
    }

    applyElementalData(details);
    detailCache.set(key, details);

    return details;
  })();

  inFlight.set(key, request);

  try {
    return await request;
  } finally {
    inFlight.delete(key);
  }
}

/* CREATURE CARDS */

function updateCard(creature) {
  const card = [...document.querySelectorAll('.creature')]
    .find(element => element.dataset.race === creature.race);

  if (!card) return;

  const artwork = creature.image
    ? `<img
         class="creature-art"
         src="${esc(creature.image)}"
         alt="${esc(creature.name)}"
         loading="lazy"
         onerror="this.style.display='none';this.nextElementSibling.style.display='grid';"
       >`
    : '';

  card.innerHTML = `
    <div class="creature-visual">
      ${artwork}
      <div class="creature-placeholder"${creature.image ? ' style="display:none"' : ''}>
        ✦
      </div>
    </div>

    <div class="creature-info">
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

      <div class="best-element">
        <span class="card-label">BEST ELEMENT:</span>
        ${bestElementText(creature)}
      </div>

      <div class="card-data-line">
        <span class="card-label">DAMAGE TAKEN:</span>
      </div>

      <div class="damage-percentages">
        ${damageChips(creature)}
      </div>

      <div class="card-data-line">
        <span class="card-label">IMMUNITIES:</span>
        ${cardImmunities(creature)}
      </div>

      <div class="card-data-line charm-line">
        <span class="card-label">BEST CHARMS:</span>
        ${charmBadges(creature)}
      </div>
    </div>
  `;
}

function filteredCreatures() {
  const query = $('search').value.toLowerCase().trim();
  const kind = $('kind').value;
  const element = $('element').value;
  const sort = $('sort').value;

  let results = creatures.filter(creature =>
    creature.name.toLowerCase().includes(query)
  );

  if (kind === 'boss') {
    results = results.filter(creature =>
      /boss/i.test(creature.kind) ||
      /boss/i.test(creature.name)
    );
  } else if (kind === 'creature') {
    results = results.filter(creature =>
      !/boss/i.test(creature.kind) &&
      !/boss/i.test(creature.name)
    );
  }

  if (element !== 'all') {
    results = results.filter(creature => {
      const value = modifierValue(creature, element);
      return value !== null && value > 100;
    });
  }

  results.sort((a, b) => {
    if (sort === 'hp') {
      return (Number(b.hp) || 0) - (Number(a.hp) || 0);
    }

    if (sort === 'xp') {
      return (Number(b.xp) || 0) - (Number(a.xp) || 0);
    }

    return a.name.localeCompare(b.name);
  });

  return results;
}

function updateProgress() {
  const loaded = creatures.filter(
    creature => creature.loaded
  ).length;

  const matched = creatures.filter(
    creature => !creature.elementalDataMissing
  ).length;

  if ($('count')) {
    $('count').textContent = creatures.length.toLocaleString();
  }

  const progress = $('load-progress');

  if (progress) {
    progress.textContent =
      `${matched.toLocaleString()} of ${creatures.length.toLocaleString()} ` +
      `matched to elemental data · ${loaded.toLocaleString()} creature details loaded`;
  }
}

async function loadDetailsBatch(items) {
  if (loadingBatch || !items.length) return;

  loadingBatch = true;
  let position = 0;

  async function worker() {
    while (position < items.length) {
      const creature = items[position++];

      if (creature.loaded || creature.loading) continue;

      creature.loading = true;

      try {
        const details = await fetchCreature(creature);

        Object.assign(creature, details, {
          loaded: true,
          loading: false,
          loadError: null
        });

        applyElementalData(creature);
      } catch (error) {
        creature.loading = false;
        creature.loadError = error.message;
      }

      updateCard(creature);
      updateProgress();
    }
  }

  try {
    await Promise.all(
      Array.from(
        { length: Math.min(CONCURRENCY, items.length) },
        () => worker()
      )
    );
  } finally {
    loadingBatch = false;
    updateProgress();
  }
}

/* PAGINATION */

function stopObserving() {
  if (observer) observer.disconnect();
  observer = null;

  if (scrollFallback) {
    window.removeEventListener('scroll', scrollFallback);
    scrollFallback = null;
  }
}

function observeMore(sentinel, total) {
  if (!('IntersectionObserver' in window)) {
    scrollFallback = () => {
      if (
        window.innerHeight + window.scrollY >=
        document.body.scrollHeight - 700
      ) {
        loadMore(total);
      }
    };

    window.addEventListener('scroll', scrollFallback, {
      passive: true
    });

    return;
  }

  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      loadMore(total);
    }
  }, { rootMargin: '600px' });

  observer.observe(sentinel);
}

function loadMore(total) {
  if (visibleCount >= total) return;

  visibleCount = Math.min(
    visibleCount + PAGE_SIZE,
    total
  );

  render();
}

function render() {
  stopObserving();

  const results = filteredCreatures();

  $('shown').textContent = results.length.toLocaleString();
  $('grid').innerHTML = '';
  $('empty').hidden = !!results.length;

  if (!results.length) {
    $('grid').innerHTML =
      '<p class="loading">No matching creatures found.</p>';
    return;
  }

  const visible = results.slice(0, visibleCount);

  visible.forEach(creature => {
    const card = document.createElement('article');

    card.className = 'creature';
    card.dataset.race = creature.race;

    card.addEventListener('click', () => openCreature(creature));

    $('grid').appendChild(card);
    updateCard(creature);
  });

  if (visible.length < results.length) {
    const sentinel = document.createElement('div');

    sentinel.id = 'load-more-sentinel';
    sentinel.className = 'loading';
    sentinel.textContent = 'Scroll down to load more creatures…';

    $('grid').appendChild(sentinel);
    observeMore(sentinel, results.length);
  } else {
    const finished = document.createElement('p');

    finished.className = 'loading';
    finished.textContent = 'All matching creatures displayed.';

    $('grid').appendChild(finished);
  }

  loadDetailsBatch(
    visible.filter(creature => !creature.loaded && !creature.loading)
  );

  updateProgress();
}

function displayList(values) {
  if (!values.length) return 'Not listed';

  return values.map(value =>
    esc(
      typeof value === 'string'
        ? value
        : value?.name || JSON.stringify(value)
    )
  ).join(', ');
}

/* DETAIL WINDOW */

function showDetails(creature) {
  const rows = ELEMENT_KEYS.map(key => {
    const value = modifierValue(creature, key);
    const cls = modifierClass(value);
    const label = key.charAt(0).toUpperCase() + key.slice(1);
    const display = value === null ? 'Data unavailable' : `${value}%`;

    return `
      <tr>
        <td class="element-${key}">${label}</td>
        <td class="${cls}">${display}</td>
      </tr>
    `;
  }).join('');

  const image = creature.image
    ? `<img
         src="${esc(creature.image)}"
         alt="${esc(creature.name)}"
         class="detail-art"
       >`
    : '';

  const extraRows = [
    ['Armour', creature.armor],
    ['Mitigation', creature.mitigation],
    ['Speed', creature.speed],
    ['Location', creature.location]
  ].filter(([, value]) => value != null && value !== '');

  $('detail-content').innerHTML = `
    <div class="kind">${esc(creature.kind || 'CREATURE')}</div>
    ${image}

    <h2 class="detail-title">${esc(creature.name)}</h2>

    <p class="detail-sub">
      Creature information from TibiaData and elemental percentages from the local creature database.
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
        <div class="detail-element-boxes">
          ${bestElementText(creature)}
        </div>
      </div>
    </div>

    <h3 class="detail-heading">Damage taken by element</h3>

    <p class="detail-sub">
      Above 100% = weak · 100% = normal · below 100% = resistant · 0% = immune
    </p>

    <table class="mods">
      <thead>
        <tr>
          <th>Damage type</th>
          <th>Percentage</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>

    <h3 class="detail-heading">Immunities</h3>
    <div class="detail-immunities">
      ${cardImmunities(creature)}
    </div>

    <h3 class="detail-heading">Best charms</h3>
    <div class="detail-charm-panel">
      ${charmBadges(creature)}
    </div>

    ${creature.weak.length ? `
      <h3 class="detail-heading">TibiaData weakness notes</h3>
      <p class="detail-sub">${displayList(creature.weak)}</p>
    ` : ''}

    ${creature.strong.length ? `
      <h3 class="detail-heading">TibiaData resistance notes</h3>
      <p class="detail-sub">${displayList(creature.strong)}</p>
    ` : ''}

    ${extraRows.length ? `
      <h3 class="detail-heading">Additional information</h3>
      <p class="detail-sub">
        ${extraRows.map(([label, value]) =>
          `<b>${esc(label)}:</b> ${
            esc(Array.isArray(value) ? value.join(', ') : value)
          }`
        ).join('<br>')}
      </p>
    ` : ''}

    ${creature.behaviour ? `
      <h3 class="detail-heading">Behaviour</h3>
      <p class="detail-sub">${esc(creature.behaviour)}</p>
    ` : ''}

    ${creature.description ? `
      <h3 class="detail-heading">Description</h3>
      <p class="detail-sub">${esc(creature.description)}</p>
    ` : ''}

    ${creature.loot.length ? `
      <h3 class="detail-heading">Loot</h3>
      <p class="detail-sub">${displayList(creature.loot)}</p>
    ` : ''}
  `;
}

async function openCreature(creature) {
  currentCreature = creature;

  $('detail-content').innerHTML = `
    <div class="kind">CREATURE</div>
    <h2 class="detail-title">${esc(creature.name)}</h2>
    <p class="detail-sub">Loading creature information…</p>
  `;

  $('detail').showModal();

  try {
    const details = await fetchCreature(creature);

    Object.assign(creature, details, {
      loaded: true,
      loading: false,
      loadError: null
    });

    applyElementalData(creature);
    updateCard(creature);
    updateProgress();

    if (currentCreature === creature && $('detail').open) {
      showDetails(creature);
    }
  } catch (error) {
    $('detail-content').innerHTML = `
      <h2 class="detail-title">${esc(creature.name)}</h2>
      <p class="detail-sub">
        Could not load creature information: ${esc(error.message)}
      </p>
      <button class="close" type="button" onclick="retryCreature()">
        Retry
      </button>
    `;
  }
}

async function retryCreature() {
  if (!currentCreature) return;

  detailCache.delete(
    (currentCreature.race || currentCreature.name).toLowerCase()
  );

  await openCreature(currentCreature);
}

/* INITIAL LOAD */

async function load() {
  $('grid').innerHTML =
    '<p class="loading">Loading creature archive…</p>';

  if ($('load-progress')) {
    $('load-progress').textContent =
      'Loading creature and elemental databases…';
  }

  try {
    const [data] = await Promise.all([
      fetchJson(`${API}/creatures`),
      loadElementalData()
    ]);

    const list = listFrom(data);

    if (!list.length) {
      throw new Error('The API returned no creature list.');
    }

    creatures = list
      .map(normalize)
      .filter(creature => creature.name !== 'Unknown');

    creatures.forEach(applyElementalData);

    visibleCount = PAGE_SIZE;
    render();
    updateProgress();

  } catch (error) {
    $('grid').innerHTML = `
      <p class="loading">
        Could not load creature data.<br><br>
        ${esc(error.message)}<br><br>
        Check your connection and try Refresh.
      </p>
    `;

    $('count').textContent = '—';
    $('shown').textContent = '—';
  }
}

/* FILTERS AND BUTTONS */

['search', 'kind', 'element', 'sort'].forEach(id => {
  $(id).addEventListener(
    id === 'search' ? 'input' : 'change',
    () => {
      visibleCount = PAGE_SIZE;
      render();
    }
  );
});

$('refresh')?.addEventListener('click', () => {
  detailCache.clear();
  inFlight.clear();
  elementalData.clear();
  creatures = [];
  visibleCount = PAGE_SIZE;
  load();
});

$('close').addEventListener('click', () => $('detail').close());

$('detail').addEventListener('click', event => {
  if (event.target === $('detail')) {
    $('detail').close();
  }
});

load();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .catch(() => {});
  });
}
