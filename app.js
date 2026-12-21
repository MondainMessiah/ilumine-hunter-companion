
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
  n == null ? '—' : Number(n).toLocaleString();

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function unwrapCreature(data) {
  return data?.creature || data?.data?.creature || data;
}

function listFrom(data) {
  return (
    data?.creatures?.creature_list ||
    data?.creatures?.creatures ||
    data?.creature_list ||
    data?.data?.creatures ||
    []
  );
}

function normalize(data) {
  const x = unwrapCreature(data);

  return {
    name: x.name || x.race || 'Unknown',
    race: x.race || x.name || '',

    kind: x.type || x.category || 'Creature',

    hp: x.hitpoints ?? null,
    xp: x.experience_points ?? null,

    description: x.description || '',
    behaviour: x.behaviour || '',

    weak: Array.isArray(x.weakness)
      ? x.weakness
      : [],

    strong: Array.isArray(x.strong)
      ? x.strong
      : [],

    immune: Array.isArray(x.immune)
      ? x.immune
      : [],

    loot: Array.isArray(x.loot_list)
      ? x.loot_list
      : [],

    image: x.image_url || '',

    healed: x.healed ?? null,
    paralysable: x.be_paralysed ?? null,
    summonable: x.be_summoned ?? null,
    convincible: x.be_convinced ?? null,
    seesInvisible: x.see_invisible ?? null,

    loaded: false
  };
}

function elementName(value) {
  const aliases = {
    physical: 'Physical',
    fire: 'Fire',
    earth: 'Earth',
    poison: 'Earth',
    energy: 'Energy',
    ice: 'Ice',
    holy: 'Holy',
    death: 'Death',
    lifedrain: 'Death'
  };

  return aliases[String(value).toLowerCase()] || null;
}

function elementStatus(creature, element) {
  const key = element.toLowerCase();

  if (creature.weak.some(v =>
    String(v).toLowerCase() === key
  )) return 'Weak';

  if (creature.strong.some(v =>
    String(v).toLowerCase() === key
  )) return 'Resistant';

  if (creature.immune.some(v =>
    String(v).toLowerCase() === key
  )) return 'Immune';

  return 'Not listed';
}

function bestElement(creature) {
  return creature.weak
    .map(elementName)
    .filter(Boolean)[0] || 'Unknown';
}

// SEARCH AND FILTERS

function render() {
  const query = $('search').value
    .toLowerCase()
    .trim();

  const kind = $('kind').value;
  const element = $('element').value;
  const sort = $('sort').value;

  let results = creatures.filter(c =>
    c.name.toLowerCase().includes(query)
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
      const key = element.toLowerCase();

      return c.weak.some(v =>
        String(v).toLowerCase() === key
      );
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

  $('shown').textContent =
    results.length.toLocaleString();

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

    const tags = creature.weak.length
      ? creature.weak.slice(0, 3).map(value =>
          `<span class="tag">${esc(value)} weakness</span>`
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

// FETCH INDIVIDUAL CREATURE

async function fetchCreature(creature) {
  const race = creature.race || creature.name;
  const key = race.toLowerCase();

  if (detailCache.has(key)) {
    return detailCache.get(key);
  }

  const response = await fetch(
    API + '/creature/' + encodeURIComponent(race)
  );

  if (!response.ok) {
    throw new Error(
      'Creature API returned HTTP ' + response.status
    );
  }

  const data = await response.json();

  if (data?.information?.status?.http_code !== 200) {
    throw new Error('Creature details were not available.');
  }

  const details = normalize(data);

  if (details.name === 'Unknown') {
    throw new Error('Could not identify creature details.');
  }

  detailCache.set(key, details);

  return details;
}

// OPEN CREATURE DETAILS

async function openCreature(creature) {
  currentCreature = creature;

  $('detail-content').innerHTML = `
    <div class="kind">CREATURE DETAILS</div>
    <h2 class="detail-title">${esc(creature.name)}</h2>
    <p class="detail-sub">Loading creature information…</p>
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
        <h2 class="detail-title">${esc(creature.name)}</h2>
        <p class="detail-sub">
          Could not load creature information.
        </p>
        <p class="detail-sub">${esc(error.message)}</p>
        <button class="close" onclick="retryCreature()">
          Retry
        </button>
      `;
    }
  }
}

async function retryCreature() {
  if (!currentCreature) return;

  const key = (
    currentCreature.race || currentCreature.name
  ).toLowerCase();

  detailCache.delete(key);

  await openCreature(currentCreature);
}

// DISPLAY DETAILS

function showDetails(c) {
  const rows = ELEMENTS.map(element => {
    const status = elementStatus(c, element);

    let cls = '';

    if (status === 'Weak') cls = 'weak';
    if (status === 'Resistant') cls = 'resist';
    if (status === 'Immune') cls = 'immune';

    return `
      <tr>
        <td>${element}</td>
        <td class="${cls}">${status}</td>
      </tr>
    `;
  }).join('');

  const list = values =>
    values.length
      ? values.map(v => esc(v)).join(', ')
      : 'Not listed';

  const behaviour = c.behaviour
    ? `<h3 class="detail-heading">Behaviour</h3>
       <p class="detail-sub">${esc(c.behaviour)}</p>`
    : '';

  const description = c.description
    ? `<h3 class="detail-heading">Description</h3>
       <p class="detail-sub">${esc(c.description)}</p>`
    : '';

  const loot = c.loot.length
    ? `<h3 class="detail-heading">Loot</h3>
       <p class="detail-sub">${list(c.loot)}</p>`
    : '';

  const image = c.image
    ? `<img src="${esc(c.image)}"
         alt="${esc(c.name)}"
         style="max-width:100px;max-height:100px;object-fit:contain">`
    : '';

  $('detail-content').innerHTML = `
    <div class="kind">CREATURE</div>

    ${image}

    <h2 class="detail-title">${esc(c.name)}</h2>

    <p class="detail-sub">
      Creature information from TibiaData v5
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
        <b>${esc(bestElement(c))}</b>
      </div>
    </div>

    <h3 class="detail-heading">Damage relationships</h3>

    <table class="mods">${rows}</table>

    <h3 class="detail-heading">Weak against</h3>
    <p class="detail-sub">${list(c.weak)}</p>

    <h3 class="detail-heading">Strong against</h3>
    <p class="detail-sub">${list(c.strong)}</p>

    <h3 class="detail-heading">Immune to</h3>
    <p class="detail-sub">${list(c.immune)}</p>

    ${behaviour}
    ${description}
    ${loot}

    <p class="detail-sub">
      The API supplies weakness, resistance and immunity
      categories. These are not numerical damage percentages.
      Not listed means no relationship was supplied.
    </p>
  `;
}

// LOAD CREATURE LIST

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

    if (!Array.isArray(list) || !list.length) {
      throw new Error('No creature list found.');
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
        Could not load creature data.
        <br><br>
        ${esc(error.message)}
      </p>
    `;

    $('count').textContent = '—';
    $('shown').textContent = '—';
  }
}

// EVENTS

['search', 'kind', 'element', 'sort'].forEach(id => {
  $(id).addEventListener(
    id === 'search' ? 'input' : 'change',
    render
  );
});

$('refresh')?.addEventListener('click', load);

$('close').addEventListener('click', () => {
  $('detail').close();
});

$('detail').addEventListener('click', event => {
  if (event.target === $('detail')) {
    $('detail').close();
  }
});

// START

load();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .catch(() => {});
  });
}
