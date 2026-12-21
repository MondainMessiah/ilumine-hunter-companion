
const API = 'https://api.tibiadata.com/v5';

const ELEMENTS = [
  'Physical', 'Fire', 'Earth', 'Energy',
  'Ice', 'Holy', 'Death'
];

const PAGE_SIZE = 30;
const CONCURRENCY = 3;

let creatures = [];
let currentCreature = null;
let visibleCount = PAGE_SIZE;
let loadingBatch = false;
let observer = null;

const detailCache = new Map();
const inFlight = new Map();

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

    weak: Array.isArray(x.weakness) ? x.weakness : [],
    strong: Array.isArray(x.strong) ? x.strong : [],
    immune: Array.isArray(x.immune) ? x.immune : [],

    loot: Array.isArray(x.loot_list) ? x.loot_list : [],
    image: x.image_url || '',

    loaded: false,
    loadError: null
  };
}

function elementStatus(creature, element) {
  const key = element.toLowerCase();

  if (creature.weak.some(v => String(v).toLowerCase() === key))
    return 'Weak';

  if (creature.strong.some(v => String(v).toLowerCase() === key))
    return 'Resistant';

  if (creature.immune.some(v => String(v).toLowerCase() === key))
    return 'Immune';

  return 'Not listed';
}

function bestElement(creature) {
  return creature.weak[0]
    ? creature.weak[0].charAt(0).toUpperCase() +
      creature.weak[0].slice(1)
    : 'Unknown';
}

// FETCH AND CACHE INDIVIDUAL CREATURE DETAILS

async function fetchCreature(creature) {
  const race = creature.race || creature.name;
  const key = race.toLowerCase();

  if (detailCache.has(key)) {
    return detailCache.get(key);
  }

  if (inFlight.has(key)) {
    return inFlight.get(key);
  }

  const request = (async () => {
    const response = await fetch(
      API + '/creature/' + encodeURIComponent(race)
    );

    if (!response.ok) {
      throw new Error('HTTP ' + response.status);
    }

    const data = await response.json();

    if (data?.information?.status?.http_code !== 200) {
      throw new Error('Creature details unavailable');
    }

    const details = normalize(data);

    if (details.name === 'Unknown') {
      throw new Error('Invalid creature response');
    }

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

// LOAD DETAILS WITH LIMITED CONCURRENCY

async function loadDetailsBatch(items) {
  if (loadingBatch || !items.length) return;

  loadingBatch = true;

  let position = 0;

  async function worker() {
    while (position < items.length) {
      const creature = items[position++];

      if (creature.loaded) continue;

      creature.loading = true;

      try {
        const details = await fetchCreature(creature);

        Object.assign(creature, details);
        creature.loaded = true;
        creature.loading = false;
        creature.loadError = null;

      } catch (error) {
        creature.loading = false;
        creature.loadError = error.message;
      }

      // Update the visible card without interrupting scrolling.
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

// UPDATE INDIVIDUAL CARDS

function updateCard(creature) {
  const card = [...document.querySelectorAll('.creature')]
    .find(el => el.dataset.race === creature.race);

  if (!card) return;

  const weak = creature.weak || [];

  const tags = weak.length
    ? weak.slice(0, 3).map(value =>
        `<span class="tag">${esc(value)} weakness</span>`
      ).join('')
    : creature.loaded
      ? '<span class="tag none">No weakness listed</span>'
      : creature.loadError
        ? '<span class="tag none">Retry details</span>'
        : '<span class="tag none">Loading details…</span>';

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
}

// SEARCH AND FILTERS

function filteredCreatures() {
  const query = $('search').value.toLowerCase().trim();
  const kind = $('kind').value;
  const element = $('element').value;
  const sort = $('sort').value;

  let results = creatures.filter(c =>
    c.name.toLowerCase().includes(query)
  );

  if (kind === 'boss') {
    results = results.filter(c =>
      /boss/i.test(c.kind) || /boss/i.test(c.name)
    );
  }

  if (kind === 'creature') {
    results = results.filter(c =>
      !/boss/i.test(c.kind) && !/boss/i.test(c.name)
    );
  }

  if (element !== 'all') {
    results = results.filter(c =>
      c.loaded &&
      c.weak.some(v =>
        String(v).toLowerCase() === element.toLowerCase()
      )
    );
  }

  results.sort((a, b) => {
    if (sort === 'hp') return (b.hp || 0) - (a.hp || 0);
    if (sort === 'xp') return (b.xp || 0) - (a.xp || 0);
    return a.name.localeCompare(b.name);
  });

  return results;
}

function render() {
  if (observer) observer.disconnect();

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

  // Automatically fetch details for the currently displayed page.
  const pending = visible.filter(c =>
    !c.loaded && !c.loading
  );

  loadDetailsBatch(pending);

  updateProgress();
}

// LOAD NEXT PAGE WHEN USER SCROLLS

function observeMore(sentinel, total) {
  if (!('IntersectionObserver' in window)) {
    window.addEventListener('scroll', () => {
      if (
        window.innerHeight + window.scrollY >=
        document.body.scrollHeight - 700
      ) {
        loadMore(total);
      }
    }, { passive: true });

    return;
  }

  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      loadMore(total);
    }
  }, {
    rootMargin: '600px'
  });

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

// PROGRESS COUNTER

function updateProgress() {
  const loaded = creatures.filter(c => c.loaded).length;

  const count = $('count');

  if (count) {
    count.textContent =
      creatures.length.toLocaleString();
  }

  const progress = document.getElementById('load-progress');

  if (progress) {
    progress.textContent =
      `${loaded} of ${creatures.length} creature details loaded`;
  }
}

// CREATURE DETAILS WINDOW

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

    Object.assign(creature, details);
    creature.loaded = true;

    updateCard(creature);
    updateProgress();

    if (currentCreature === creature && $('detail').open) {
      showDetails(creature);
    }
  } catch (error) {
    $('detail-content').innerHTML = `
      <h2 class="detail-title">${esc(creature.name)}</h2>
      <p class="detail-sub">
        Could not load creature information:
        ${esc(error.message)}
      </p>
      <button class="close" onclick="retryCreature()">
        Retry
      </button>
    `;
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

function showDetails(c) {
  const rows = ELEMENTS.map(element => {
    const status = elementStatus(c, element);

    const cls = status === 'Weak'
      ? 'weak'
      : status === 'Resistant'
        ? 'resist'
        : status === 'Immune'
          ? 'immune'
          : '';

    return `
      <tr>
        <td>${element}</td>
        <td class="${cls}">${status}</td>
      </tr>
    `;
  }).join('');

  const list = values =>
    values.length ? values.map(esc).join(', ') : 'Not listed';

  const image = c.image
    ? `<img src="${esc(c.image)}"
        alt="${esc(c.name)}"
        style="max-width:110px;max-height:110px;object-fit:contain">`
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

    ${c.behaviour
      ? `<h3 class="detail-heading">Behaviour</h3>
         <p class="detail-sub">${esc(c.behaviour)}</p>`
      : ''}

    ${c.description
      ? `<h3 class="detail-heading">Description</h3>
         <p class="detail-sub">${esc(c.description)}</p>`
      : ''}

    ${c.loot.length
      ? `<h3 class="detail-heading">Loot</h3>
         <p class="detail-sub">${list(c.loot)}</p>`
      : ''}

    <p class="detail-sub">
      Elemental categories are supplied by TibiaData.
      Numerical damage percentages are not assumed.
    </p>
  `;
}

// INITIAL DATABASE LOAD

async function load() {
  $('grid').innerHTML =
    '<p class="loading">Loading creature archive…</p>';

  try {
    const response = await fetch(API + '/creatures');

    if (!response.ok) {
      throw new Error('Creature list HTTP ' + response.status);
    }

    const data = await response.json();
    const list = listFrom(data);

    if (!Array.isArray(list) || !list.length) {
      throw new Error('No creature list found.');
    }

    creatures = list
      .map(normalize)
      .filter(c => c.name !== 'Unknown');

    visibleCount = PAGE_SIZE;

    render();
    updateProgress();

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
    () => {
      visibleCount = PAGE_SIZE;
      render();
    }
  );
});

$('refresh')?.addEventListener('click', () => {
  detailCache.clear();
  inFlight.clear();
  creatures = [];
  visibleCount = PAGE_SIZE;
  load();
});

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
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
