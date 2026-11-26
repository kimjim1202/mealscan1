const $ = selector => document.querySelector(selector);
const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const fmt = value => Math.round(number(value)).toLocaleString('ko-KR');
const fmtg = value => Number(number(value).toFixed(1)).toLocaleString('ko-KR');
const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));

let meal = [];
let database = [];
let databaseReady = false;
let searchResults = [];
let editingId = null;
let searchTimer = null;
let searchRequest = 0;

function normalizeText(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase('ko-KR').replace(/[\s\p{P}\p{S}]+/gu, '');
}

function hasMatchingMeasure(row) {
  if (row[2] === '건강기능식품') return false;
  const serving = String(row[5] || '').trim().toLowerCase().replace(/\s+/g, '');
  const match = serving.match(/^[\d,.]+(g|ml)$/);
  if (!match) return false;

  const category = String(row[3] || '');
  const liquid = /음료|차류|주류|국 및 탕류|찌개 및 전골류|죽 및 스프류/.test(category);
  return match[1] === (liquid ? 'ml' : 'g');
}

const databasePromise = (async () => {
  try {
    if (!window.MEALSCAN_FOODS_GZIP || !('DecompressionStream' in window)) {
      throw new Error('이 브라우저에서는 식품 DB를 열 수 없어요. 최신 Chrome 또는 Edge를 사용해 주세요.');
    }
    $('#mainSearchHint').textContent = '식약처 음식 DB를 불러오고 있어요. 잠시만 기다려 주세요.';
    const binary = atob(window.MEALSCAN_FOODS_GZIP);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    database = JSON.parse(await new Response(stream).text());
    for (const row of database) {
      row._name = normalizeText(row[1]);
      row._extra = normalizeText([row[3], row[4], row[10]].join(' '));
    }
    databaseReady = true;
    $('#mainSearchHint').textContent = `${database.length.toLocaleString('ko-KR')}건의 식약처 음식·제품 DB를 사용할 수 있어요.`;
    return true;
  } catch (error) {
    $('#mainSearchHint').textContent = error.message || '식품 DB를 불러오지 못했어요.';
    return false;
  }
})();

function totals() {
  return meal.reduce((sum, entry) => {
    const factor = entry.servings;
    sum.kcal += number(entry.food.kcal) * factor;
    sum.carb += number(entry.food.carb) * factor;
    sum.protein += number(entry.food.protein) * factor;
    sum.fat += number(entry.food.fat) * factor;
    return sum;
  }, { kcal: 0, carb: 0, protein: 0, fat: 0 });
}

function render() {
  const total = totals();
  $('#totalKcal').textContent = fmt(total.kcal);
  $('#summaryCount').textContent = `식단 ${meal.length}종`;
  $('#foodCount').textContent = `${meal.length}가지 음식`;
  const macros = [['탄수화물', total.carb, 'g', '#3b82f6'], ['단백질', total.protein, 'g', '#8b5cf6'], ['지방', total.fat, 'g', '#eab308']];
  const maxes = [300, 100, 100];
  $('#macroGrid').innerHTML = macros.map((macro, i) => `<div class="macro"><div class="macro-label"><i class="macro-dot" style="background:${macro[3]}"></i>${macro[0]}</div><div class="macro-value">${fmtg(macro[1])}<small> ${macro[2]}</small></div><div class="track"><div class="fill" style="width:${Math.min(100, macro[1] / maxes[i] * 100)}%;background:${macro[3]}"></div></div></div>`).join('');
  $('#summaryNote').textContent = meal.length ? '식약처 DB의 1회 기준량으로 합산했어요. 실제 먹은 양에 맞춰 인분을 조절해 보세요.' : '음식 이름을 검색해 추가하면 한 끼 영양을 계산해요.';
  $('#foodList').innerHTML = meal.length ? meal.map(({ food, servings }) => `<article class="food-card" data-edit="${safe(food.id)}"><div class="food-emoji">${safe(food.emoji || '🍽️')}</div><div class="food-info"><div class="food-title">${safe(food.name)}${food.type === '건강기능식품' ? '<span class="warning">건강기능식품</span>' : ''}</div><div class="food-meta">1회 기준 ${safe(food.serving || '기준량 미상')} · ${fmt(number(food.kcal) * servings)} kcal</div><div class="food-macros"><em style="color:#3b82f6">탄 ${fmtg(number(food.carb) * servings)}g</em> · <em style="color:#8b5cf6">단 ${fmtg(number(food.protein) * servings)}g</em> · <em style="color:#a17b00">지 ${fmtg(number(food.fat) * servings)}g</em></div></div><div class="food-right"><div class="kcal">${fmt(number(food.kcal) * servings)} kcal</div><div class="portion"><button data-step="-" data-id="${safe(food.id)}" ${servings <= .5 ? 'disabled' : ''} aria-label="${safe(food.name)} 양 줄이기">−</button><span>${servings.toFixed(1)}회</span><button data-step="+" data-id="${safe(food.id)}" ${servings >= 5 ? 'disabled' : ''} aria-label="${safe(food.name)} 양 늘리기">＋</button></div></div><button class="remove" data-remove="${safe(food.id)}" aria-label="${safe(food.name)} 삭제">×</button></article>`).join('') : '<div class="lookup-empty">아직 추가한 음식이 없어요.<br>왼쪽에서 음식 이름을 검색해 보세요.</div>';
  $('#foodList').querySelectorAll('[data-step]').forEach(button => button.onclick = () => {
    const entry = meal.find(item => item.food.id === button.dataset.id);
    if (!entry) return;
    entry.servings = Math.min(5, Math.max(.5, entry.servings + (button.dataset.step === '+' ? .5 : -.5)));
    render();
  });
  $('#foodList').querySelectorAll('[data-remove]').forEach(button => button.onclick = () => {
    meal = meal.filter(item => item.food.id !== button.dataset.remove);
    render();
  });
  $('#foodList').querySelectorAll('[data-edit]').forEach(card => card.onclick = event => {
    if (event.target.closest('button')) return;
    const entry = meal.find(item => item.food.id === card.dataset.edit);
    if (!entry) return;
    editingId = entry.food.id;
    $('#mainFoodSearch').value = entry.food.name;
    $('#mainSearchHint').textContent = '교체할 음식 후보를 고른 뒤 결과를 눌러 주세요.';
    searchFoods(entry.food.name);
    $('#searchPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#mainFoodSearch').focus();
  });
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  setTimeout(() => element.classList.remove('show'), 2400);
}

function renderResults(query, foods) {
  $('#clearMainSearch').hidden = !query;
  $('#lookupTitle').textContent = editingId ? '교체할 음식 후보' : (query ? `'${query}' 검색 결과` : '음식 검색');
  const editMessage = editingId ? '현재 음식을 선택한 항목으로 바꿉니다.' : '';
  const list = foods.map((food, index) => `<button class="lookup-item" data-result="${index}"><span class="lookup-emoji">${safe(food.emoji)}</span><span class="lookup-copy"><strong>${safe(food.name)}</strong><small>${safe(food.type)} · ${safe(food.serving || '기준량 미상')}${food.manufacturer ? ` · ${safe(food.manufacturer)}` : ''}</small></span><span class="lookup-kcal">${fmt(food.kcal)} kcal<br><small>탄 ${fmtg(food.carb)} · 단 ${fmtg(food.protein)} · 지 ${fmtg(food.fat)}</small></span></button>`).join('');
  const emptyMessage = query ? `'${safe(query)}'에 맞는 식품이 없어요.<br>다른 이름이나 제품명으로 검색해 보세요.` : '음식 이름이나 제품명을 입력해 주세요.';
  $('#lookupList').innerHTML = `${editMessage ? `<div class="current-rec">${safe(editMessage)}</div>` : ''}${list || `<div class="lookup-empty">${emptyMessage}</div>`}`;
  $('#lookupList').querySelectorAll('[data-result]').forEach(button => button.onclick = () => selectFood(foods[Number(button.dataset.result)]));
}

async function searchFoods(query) {
  const cleaned = query.trim().slice(0, 40);
  const requestId = ++searchRequest;
  if (!databaseReady) {
    const loaded = await databasePromise;
    if (!loaded || requestId !== searchRequest) return;
  }
  if (cleaned.length < 2) {
    searchResults = [];
    renderResults(cleaned, []);
    $('#mainSearchHint').textContent = '음식명이나 제품명을 두 글자 이상 입력해 주세요.';
    return;
  }
  $('#lookupTitle').textContent = '식약처 DB 검색 중';
  $('#lookupList').innerHTML = '<div class="lookup-empty">수십만 건의 식품 DB에서 찾고 있어요…</div>';
  const q = normalizeText(cleaned);
  const unique = new Map();
  for (const row of database) {
    if (!hasMatchingMeasure(row)) continue;
    if (/[_&＆]/.test(String(row[1]))) continue;
    const nameMatch = row._name.includes(q);
    const extraMatch = !nameMatch && row._extra.includes(q);
    if (!nameMatch && !extraMatch) continue;
    const kindRank = row[2] === '음식' ? 0 : row[2] === '가공식품' ? 1 : 2;
    const nameRank = row._name === q ? 0 : row._name.startsWith(q) ? 1 : 2;
    const category = String(row[3] || '');
    const categoryRank = /면류|면 및 만두류/.test(category) ? 0 : /즉석식품류/.test(category) ? 1 : 2;
    const matchPosition = row._name.indexOf(q);
    const score = nameRank * 1000 + categoryRank * 100 + matchPosition * 10 + row._name.length + kindRank;
    const nutritionCount = [6, 7, 8, 9].filter(index => row[index] !== null && row[index] !== undefined && row[index] !== '').length;
    const standardServing = /^100(?:g|ml)$/i.test(String(row[5] || '').replace(/\s+/g, '')) ? 1 : 0;
    const completeness = nutritionCount * 100 + (row[2] === '음식' ? 10 : 0) + standardServing;
    const key = row._name;
    const current = unique.get(key);
    if (!current || completeness > current.completeness) unique.set(key, { row, score, completeness });
  }
  const hits = [...unique.values()];
  hits.sort((a, b) => a.score - b.score || String(a.row[1]).localeCompare(String(b.row[1]), 'ko'));
  if (requestId !== searchRequest) return;
  searchResults = hits.slice(0, 30).map(({ row }) => ({
    id: row[0], name: row[1], type: row[2], category: row[3], representative: row[4], serving: row[5],
    kcal: row[6], carb: row[7], protein: row[8], fat: row[9], manufacturer: row[10], emoji: '🍽️',
    source: '식품의약품안전처 DB'
  }));
  renderResults(cleaned, searchResults);
  $('#mainSearchHint').textContent = `${searchResults.length}개 결과 · 식품명, 대표식품명, 분류명, 제조사명을 검색해요.`;
}

function selectFood(food) {
  if (!food) return;
  if (editingId) {
    const old = meal.find(entry => entry.food.id === editingId);
    if (old) old.food = food;
    editingId = null;
  } else {
    if (meal.length >= 10) return toast('한 끼에는 음식을 10개까지 담을 수 있어요.');
    if (meal.some(entry => entry.food.id === food.id)) return toast('이미 식단에 있어요. 인분을 조절해 주세요.');
    meal.push({ food, servings: 1 });
  }
  render();
  toast(`${food.name}을(를) 식단에 추가했어요.`);
}

$('#mainFoodSearch').addEventListener('input', event => {
  clearTimeout(searchTimer);
  editingId = null;
  searchTimer = setTimeout(() => searchFoods(event.target.value), 220);
});
$('#mainFoodSearch').addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (searchResults.length) selectFood(searchResults[0]);
    else searchFoods(event.target.value);
  }
});
$('#clearMainSearch').onclick = () => {
  $('#mainFoodSearch').value = '';
  editingId = null;
  searchFoods('');
  $('#mainFoodSearch').focus();
};
$('#addBtn').onclick = () => $('#mainFoodSearch').focus();
$('#mobileAdd').onclick = () => $('#mainFoodSearch').focus();
$('#retakeBtn').textContent = '↻ 입력 초기화';
$('#retakeBtn').onclick = () => {
  meal = [];
  editingId = null;
  render();
  $('#mainFoodSearch').value = '';
  searchFoods('');
};
$('#quickFoods').querySelectorAll('[data-quick]').forEach(button => button.onclick = () => {
  $('#mainFoodSearch').value = button.dataset.quick;
  searchFoods($('#mainFoodSearch').value);
});

render();
searchFoods('');
