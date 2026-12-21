
'use strict';

/*
 * Ilumine Hunter Companion
 * Creature data source: TibiaData API v5.
 * Elemental percentages are displayed only when supplied by the API.
 */

const API = 'https://api.tibiadata.com/v5';
const ELEMENTS = ['Physical', 'Fire', 'Earth', 'Energy', 'Ice', 'Holy', 'Death'];
const PAGE_SIZE = 30;
const CONCURRENCY = 3;

let creatures = [];
let currentCreature = null;
let visibleCount = PAGE_SIZE;
let loadingBatch = false;
let observer = null;
let scrollFallback = null;

const detailCache = new Map();
const inFlight = new Map();

const $ = id => document.getElementById(id);
const fmt = value => value == null || value === '' ? '—' : Number(value).toLocaleString();

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

function firstArray(...values) {
  return values.find(Array.isArray) || [];
}

function unwrapCreature(data) {
  return data?.creature || data?.data?.creature ||
    data?.creature_details || data?.data?.creature_details ||
    data?.data || data;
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

function normalize(data) {
  const x = unwrapCreature(data) || {};
  const name = x.name || x.race || x.creature_name || 'Unknown';

  return {
    name,
    race: x.race || x.name || x.creature_name || name,
    kind: x.type || x.category || x.creature_type || 'Creature',
    hp: x.hitpoints ?? x.hit_points ?? x.hp ?? null,
    xp: x.experience_points ?? x.experience ?? x.xp ?? null,
    description: x.description || '',
    behaviour: x.behaviour || x.behavior || '',
    weak: asNames(x.weakness || x.weak || x.weaknesses),
    strong: asNames(x.strong || x.resistance || x.resistances),
    immune: asNames(x.immune || x.immunities),
    modifiers: {
      Physical: x.modifier_physical ?? null,
      Fire: x.modifier_fire ?? null,
      Earth: x.modifier_earth ?? null,
      Energy: x.modifier_energy ?? null,
      Ice: x.modifier_ice ?? null,
      Holy: x.modifier_holy ?? null,
      Death: x.modifier_death ?? null
    },
    loot: firstArray(x.loot_list, x.loot, x.lootList),
    image: x.image_url || x.image || x.imageUrl || '',
    armor: x.armor ?? x.armour ?? null,
    mitigation: x.mitigation ?? null,
    speed: x.speed ?? null,
    location: x.location || x.locations || '',
    loaded: false,
    loading: false,
    loadError: null
  };
}

function normalizedElement(value) {
  return String(value || '').trim().toLowerCase();
}

function elementStatus(creature, element) {
  const key = normalizedElement(element);
  if (creature.weak.some(value => normalizedElement(value) === key)) return 'Weak';
  if (creature.strong.some(value => normalizedElement(value) === key)) return 'Resistant';
  if (creature.immune.some(value => normalizedElement(value) === key)) return 'Immune';
  return 'Not listed';
}

function bestElement(creature) {
  const entries = Object.entries(creature.modifiers || {})
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .sort((a, b) => Number(b[1]) - Number(a[1]));

  if (entries.length) return entries[0][0];

  return creature.weak[0]
    ? creature.weak[0].charAt(0).toUpperCase() + creature.weak[0].slice(1)
    : 'Unknown';
}

function elementalModifierRows(creature) {
  return ELEMENTS.map(element => {
    const value = creature.modifiers?.[element];

    if (value === null || value === undefined || value === '') {
      return `
        <div class="element-row">
          <span class="element-name">${element}</span>
          <span class="element-track">
            <span class="element-fill unknown"></span>
          </span>
          <b class="element-value">Not listed</b>
        </div>
      `;
    }

    const percentage = Number(value);

    if (!Number.isFinite(percentage)) {
      return `
        <div class="element-row">
          <span class="element-name">${element}</span>
          <span class="element-track">
            <span class="element-fill unknown"></span>
          </span>
          <b class="element-value">Not listed</b>
        </div>
      `;
    }

    const width = Math.min(Math.max(percentage, 0), 150) / 150 * 100;
    const status = percentage > 100 ? 'weak' :
      percentage < 100 ? 'resist' : 'neutral';

    const description = percentage > 100
      ? `${percentage - 100}% extra damage`
      : percentage < 100
        ? `${100 - percentage}% less damage`
        : 'Normal damage';

    return `
      <div class="element-row">
        <span class="element-name">${element}</span>
        <span class="element-track">
          <span class="element-fill ${status}"
            style="width:${width}%"></span>
        </span>
        <b class="element-value ${status}">${percentage}%</b>
        <small class="element-description">${description}</small>
      </div>
    `;
  }).join('');
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const data = await response.json();

  if (data?.information?.status?.http_code &&
      Number(data.information.status.http_code) >= 400) {
    throw new Error(data.information.status.message || 'TibiaData request failed');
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

function cardTags(creature) {
  if (creature.weak.length) {
    return creature.weak.slice(0, 3)
      .map(value => `<span class="tag">${esc(value)} weakness</span>`)
      .join('');
  }

  if (creature.loaded) {
    return '<span class="tag none">No weakness listed</span>';
  }

  if (creature.loadError) {
    return '<span class="tag none">Details unavailable</span>';
  }

  return '<span class="tag none">Loading details…</span>';
}

/* MAIN MENU CREATURE CARD WITH ARTWORK */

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

      <div class="tags">${cardTags(creature)}</div>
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
      /boss/i.test(creature.kind) || /boss/i.test(creature.name)
    );
  } else if (kind === 'creature') {
    results = results.filter(creature =>
      !/boss/i.test(creature.kind) && !/boss/i.test(creature.name)
    );
  }

  if (element !== 'all') {
    results = results.filter(creature =>
      creature.loaded && creature.weak.some(value =>
        normalizedElement(value) === normalizedElement(element)
      )
    );
  }

  results.sort((a, b) => {
    if (sort === 'hp') return (Number(b.hp) || 0) - (Number(a.hp) || 0);
    if (sort === 'xp') return (Number(b.xp) || 0) - (Number(a.xp) || 0);
    return a.name.localeCompare(b.name);
  });

  return results;
}

function updateProgress() {
  const loaded = creatures.filter(creature => creature.loaded).length;

  if ($('count')) {
    $('count').textContent = creatures.length.toLocaleString();
  }

  const progress = $('load-progress');

  if (progress) {
    progress.textContent =
      `${loaded.toLocaleString()} of ${creatures.length.toLocaleString()} creature details loaded`;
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
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 700) {
        loadMore(total);
      }
    };

    window.addEventListener('scroll', scrollFallback, { passive: true });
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

  visibleCount = Math.min(visibleCount + PAGE_SIZE, total);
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
    esc(typeof value === 'string' ? value : value?.name || JSON.stringify(value))
  ).join(', ');
}

function showDetails(creature) {
  const rows = ELEMENTS.map(element => {
    const status = elementStatus(creature, element);

    const cls = status === 'Weak' ? 'weak' :
      status === 'Resistant' ? 'resist' :
      status === 'Immune' ? 'immune' : '';

    return `<tr><td>${element}</td><td class="${cls}">${status}</td></tr>`;
  }).join('');

  const image = creature.image
    ? `<img src="${esc(creature.image)}" alt="${esc(creature.name)}" style="max-width:110px;max-height:110px;object-fit:contain">`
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
      Creature information from TibiaData API v5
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
        <b>${esc(bestElement(creature))}</b>
      </div>
    </div>

    <h3 class="detail-heading">Elemental damage taken</h3>

    <p class="detail-sub">
      Percentages show how much damage this creature receives.
      Higher percentages mean more damage taken.
    </p>

    <div class="elemental-panel">
      ${elementalModifierRows(creature)}
    </div>

    <h3 class="detail-heading">Damage relationships</h3>
    <table class="mods">${rows}</table>

    <h3 class="detail-heading">Weak against</h3>
    <p class="detail-sub">${displayList(creature.weak)}</p>

    <h3 class="detail-heading">Resistant to</h3>
    <p class="detail-sub">${displayList(creature.strong)}</p>

    <h3 class="detail-heading">Immune to</h3>
    <p class="detail-sub">${displayList(creature.immune)}</p>

    ${extraRows.length ? `
      <h3 class="detail-heading">Additional information</h3>
      <p class="detail-sub">
        ${extraRows.map(([label, value]) =>
          `<b>${esc(label)}:</b> ${esc(Array.isArray(value) ? value.join(', ') : value)}`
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

    <p class="detail-sub">
      100% = normal damage. Above 100% = extra damage taken.
      Below 100% = reduced damage taken. 0% = immune.
      Not listed = no percentage supplied by the source.
    </p>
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
      <button class="close" type="button" onclick="retryCreature()">Retry</button>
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

async function load() {
  $('grid').innerHTML =
    '<p class="loading">Loading creature archive…</p>';

  try {
    const data = await fetchJson(`${API}/creatures`);
    const list = listFrom(data);

    if (!list.length) {
      throw new Error('The API returned no creature list.');
    }

    creatures = list
      .map(normalize)
      .filter(creature => creature.name !== 'Unknown');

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

$('close').addEventListener('click', () => $('detail').close());

$('detail').addEventListener('click', event => {
  if (event.target === $('detail')) {
    $('detail').close();
  }
});

load();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
