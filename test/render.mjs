/**
 * Headless render check for the client half.
 *
 * The DSH Client supplies React from the browser module table, which does not
 * exist in Node, so this harness evaluates client.js with a minimal React shim
 * and calls every view with fixture state. It catches the failures a real
 * browser would show as a blank slot: undefined properties, wrong h() arguments,
 * a view that throws on its first render.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(join(HERE, '..', 'client.js'), 'utf8');

/* --------------------------------------------------------------- react shim */

const ELEMENT = Symbol('element');

function createElement(type, props, ...children) {
  return { [ELEMENT]: true, type, props: props || {}, children: children.flat(4) };
}

const REACT = {
  createElement,
  Fragment: Symbol('Fragment'),
  useState(initial) {
    const value = typeof initial === 'function' ? initial() : initial;
    return [value, () => {}];
  },
  useEffect() {},
  useRef(initial) {
    return { current: typeof initial === 'function' ? initial() : initial };
  },
  useCallback(fn) {
    return fn;
  },
  useMemo(fn) {
    return fn();
  },
};

/* ------------------------------------------------------------------ sandbox */

let captured;
let registered;

const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  fetch: () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) }),
  encodeURIComponent,
  Math,
  Date,
  JSON,
  String,
  Number,
  Array,
  Object,
  Set,
  Map,
  Promise,
  Error,
};
sandbox.window = {
  matchMedia: () => ({ matches: false }),
  __ModuleLoader__: {
    load(definition) {
      captured = definition;
    },
  },
  __DETECTIVE_RPG_HOOK__: (components) => {
    registered = components;
  },
};
sandbox.globalThis = sandbox;

vm.runInNewContext(SOURCE, sandbox, { filename: 'client.js' });

if (!captured || typeof captured.factory !== 'function') throw new Error('client.js did not register a factory');

const plugin = captured.factory((id) => {
  if (id === 'react') return REACT;
  throw new Error(`unexpected import: ${id}`);
});

if (!registered) throw new Error('the test seam did not expose the components');
if (typeof plugin.apply !== 'function') throw new Error('the plugin exposes no apply()');

/* ------------------------------------------------------------- registration */

const slots = [];
const app = {
  effect: (fn) => {
    fn();
    return () => {};
  },
  on: () => () => {},
  slots: {
    inject: (_key, callback) => {
      callback();
      return () => {};
    },
    register: (options, component) => {
      slots.push([options, component]);
      return () => {};
    },
  },
};

plugin.apply(app);

const mainPanel = slots.find(([options]) => options.name === 'main' && options.key === 'detective-rpg');
const navRow = slots.find(([options]) => options.name === 'sidebar.panellist' && options.id === 'detective-rpg');
if (!mainPanel) throw new Error('no main panel registered');
if (!navRow) throw new Error('no left-nav entry registered');
if (slots.some(([options]) => options.name === 'sidebar.right.pane.tab')) {
  throw new Error('the right-sidebar tab must be gone');
}
if (slots.some(([options]) => options.name === 'conversation.input.left')) {
  throw new Error('the composer launcher must be gone');
}
const navLabel = typeof navRow[0].label === 'function' ? navRow[0].label() : navRow[0].label;
if (navLabel !== '探案') throw new Error(`unexpected nav label: ${navLabel}`);

/* ---------------------------------------------------------------- fixtures */

const CHARACTERS = [
  { id: 'zhou', name: '周德海', role: '山庄管家', age: 60, glyph: '🕯', portrait: '/detective-rpg/art/char-zhou.png', scene: '他站在书房门口，一直没坐下。', public: '跟着沈先生三十年的人。' },
  { id: 'lin', name: '林素秋', role: '出版社编辑', age: 34, glyph: '📄', scene: '她坐在壁炉边。', public: '编辑。' },
  { id: 'shen', name: '沈砚', role: '养子，画家', age: 26, glyph: '🖌', scene: '他靠在墙上。', public: '养子。' },
  { id: 'he', name: '何婉', role: '内科医生', age: 41, glyph: '🔬', scene: '她刚洗完手。', public: '医生。' },
];

const CASE = {
  id: 'tingyun',
  title: '雨夜·停云山庄',
  episode: '一周目',
  cover: '/detective-rpg/art/cover.png',
  sceneImage: '/detective-rpg/art/scene-hall.webp',
  playerPortrait: '/detective-rpg/art/char-player.webp',
  caseFileImage: '/detective-rpg/art/case-file.webp',
  notebookImage: '/detective-rpg/art/book-notes.webp',
  subtitle: '暴雨封山的第二夜。',
  place: '浙西 · 停云山庄',
  time: '2026 年 11 月 14 日，暴雨夜',
  playerRole: '私家侦探',
  objective: '在警察进山之前，弄清沈柏舟是怎么死的。',
  briefing: ['你上山是为了取一份稿子。', '晚上十点十分，管家撞开了书房的门。'],
  scene: '停云山庄二层。',
  clueTotal: 15,
  characterTotal: 4,
  evidenceRoles: ['手法', '不在场', '动机'],
};

const CLUES = [
  { id: 'c_unlock', title: '从里面反锁的门', text: '门确实从里面拧死。', source: '书房', photo: '/detective-rpg/art/clue-c_unlock.png' },
  { id: 'c_oil', title: '结膜的汤', text: '汤中途离过火。', source: '周德海' },
];

const TALKS = {
  zhou: [
    { role: 'player', text: '昨晚十点你在哪里？', at: '2026-12-14T08:50:00.000Z' },
    { role: 'character', text: '我一直在厨房。', at: '2026-12-14T08:50:20.000Z', clueIds: ['c_oil'] },
  ],
};

const AUDIT = [
  {
    at: '2026-12-14T08:50:20.000Z',
    characterId: 'zhou',
    characterName: '周德海',
    question: '昨晚十点你在哪里？',
    gate: { verdict: 'deflect', reason: '触及他的谎' },
    rounds: 1,
    verdict: 'approve',
    issues: [],
    ms: 11000,
    fallback: false,
    degraded: false,
  },
];

function state(patch) {
  return {
    started: true,
    case: CASE,
    cases: [
      {
        id: 'tingyun', title: '雨夜·停云山庄', episode: '一周目', subtitle: '暴雨封山的第二夜。',
        unlocked: true, started: true, finished: false,
      },
      {
        id: 'tingyun2', title: '雨夜·停云山庄 Ⅱ', episode: '二周目', subtitle: '雨夜过去，天亮了。阁楼里藏着一个女孩，和一个新的死者。',
        unlocked: false, started: false, finished: false,
      },
    ],
    nextCase: null,
    characters: CHARACTERS,
    places: [
      { id: 'study', name: '书房', hint: '尸体已经移走。', inspected: true },
      { id: 'kitchen', name: '厨房', hint: '灶上还温着一锅汤。', inspected: false },
    ],
    progress: { cluesFound: 2, cluesTotal: 15, asked: 1, finished: false },
    clues: CLUES,
    clueSlots: [
      { found: true, ...CLUES[0] },
      { found: true, ...CLUES[1] },
      { found: false },
      { found: false },
    ],
    talks: TALKS,
    audit: AUDIT,
    run: null,
    pending: null,
    lastSearch: null,
    clock: 90,
    dawn: 420,
    clockLabel: '00:00',
    lastConfrontation: null,
    hunt: {
      title: '书房现场',
      prompt: '点画面里你觉得可疑的地方，凑近看。',
      total: 8,
      found: [{ id: 's_fireplace', x: 26, y: 62, w: 18, h: 22 }],
    },
    dice: {
      title: '骰局',
      intro: '江远从口袋里摸出两颗旧骰子。',
      characterId: 'jiang',
      characterName: '江远',
      rounds: 3,
      left: 2,
      exhausted: '骰局已经散了。',
      played: [
        { at: '2026-12-15T03:00:00.000Z', call: 'big', dice: [5, 4], win: true, line: '你赢了。' },
        { at: '2026-12-15T03:01:00.000Z', call: 'small', dice: [2, 3], win: true, line: '你赢了。' },
      ],
    },
    timeline: [
      { id: 't_debt', at: '20:00', sort: 1200, kind: 'claim', who: 'shen', name: '沈砚', text: '因为钱和养父吵了一架。他承认缺钱，但说「缺钱不等于杀人」。' },
      { id: 't_quarrel', at: '21:30', sort: 1290, kind: 'fact', who: 'lin', name: '林素秋', text: '在书房与沈柏舟争执，声音大到走廊都听得见。' },
      { id: 't_door', at: '22:10', sort: 1330, kind: 'event', who: null, name: '', text: '周德海撞开书房门：沈柏舟死了，门从里面反锁。' },
    ],
    notes: [
      { id: 'n1', text: '（他把布叠好，搁在桌角）\n我确实没离开过灶台。', source: '周德海', at: '2026-12-14T03:00:00.000Z' },
      { id: 'n2', text: '结膜的汤：汤中途离过火。', source: '厨房', at: '2026-12-14T02:00:00.000Z' },
    ],
    saveId: 's2',
    saves: [
      {
        id: 's2', label: '第 2 档', current: true, clues: 2, asked: 1, finished: false, ending: null,
        startedAt: '2026-12-14T13:08:00.000Z', updatedAt: '2026-12-14T14:18:00.000Z',
      },
      {
        id: 's1', label: '第 1 档', current: false, clues: 11, asked: 8, finished: true, ending: 'perfect',
        startedAt: '2026-12-13T01:54:00.000Z', updatedAt: '2026-12-13T02:07:00.000Z',
      },
    ],
    finished: null,
    error: null,
    ...patch,
  };
}

/* ------------------------------------------------------------------- render */

function walk(node, stats) {
  // A conditional child is written as `cond ? node : null`; React renders nothing
  // for it. `undefined` is the shape a real bug takes, so only that one fails.
  if (node === null) {
    stats.nulls += 1;
    return;
  }
  if (node === undefined) {
    stats.undefinedChildren += 1;
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((child) => walk(child, stats));
    return;
  }
  if (typeof node === 'object' && node[ELEMENT]) {
    stats.nodes += 1;
    if (typeof node.type === 'string') stats.tags.add(node.type);
    else stats.components += 1;
    for (const child of node.children) walk(child, stats);
    return;
  }
  if (typeof node === 'string' || typeof node === 'number') {
    stats.text += String(node).length;
    return;
  }
  stats.unknown += 1;
}

const results = [];
function render(name, component, props) {
  const stats = { nodes: 0, components: 0, text: 0, undefinedChildren: 0, nulls: 0, unknown: 0, tags: new Set() };
  try {
    const tree = component(props);
    walk(tree, stats);
    if (stats.nodes === 0) throw new Error('rendered nothing');
    if (stats.undefinedChildren > 0) throw new Error(`${stats.undefinedChildren} undefined child(ren)`);
    results.push(`${name.padEnd(12)} nodes=${String(stats.nodes).padStart(4)} text=${String(stats.text).padStart(4)} tags=${[...stats.tags].slice(0, 6).join(',')}`);
  } catch (error) {
    console.error(`FAIL ${name}: ${(error && error.stack) || error}`);
    process.exitCode = 1;
  }
}

const S = state();

const sceneProps = {
  busy: false,
  menuOpen: false,
  waiting: '他正在斟酌措辞',
  onStart: () => {},
  onOpenCasebook: () => {},
  onOpenMenu: () => {},
  onOpenCharacter: () => {},
  onOpenMe: () => {},
  onSearch: () => {},
  onAccuse: () => {},
  onOpenNotebook: () => {},
  onCasePick: () => {},
  onHunt: () => {},
  onDice: () => {},
};

render('Scene(intro)', registered.Scene, { ...sceneProps, state: state({ started: false }) });
render('Scene', registered.Scene, { ...sceneProps, state: S });
render('Scene(run)', registered.Scene, {
  ...sceneProps,
  state: state({ run: { active: true, phase: 'audit', attempt: 2, characterId: 'zhou', question: '?', startedAt: Date.now() } }),
});
render('Scene(called)', registered.Scene, {
  ...sceneProps,
  onGoTo: () => {},
  state: state({ pending: { characterId: 'lin', fireId: 'lin-stairs', hint: '林素秋堵在楼梯口', at: new Date().toISOString() } }),
});
render('Profile', registered.ProfileSheet, {
  state: S,
  character: CHARACTERS[0],
  busy: false,
  onClose: () => {},
  onTalk: () => {},
});
render('Profile(nopic)', registered.ProfileSheet, {
  state: S,
  character: CHARACTERS[1],
  busy: false,
  onClose: () => {},
  onTalk: () => {},
});
/* The route into a conversation must stay pinned under a tall portrait. */
{
  const collect = (node, out = []) => {
    if (Array.isArray(node)) {
      node.forEach((child) => collect(child, out));
    } else if (node && typeof node === 'object' && node[ELEMENT]) {
      out.push(node);
      (node.children || []).forEach((child) => collect(child, out));
    }
    return out;
  };
  const tree = registered.ProfileSheet({
    state: S,
    character: CHARACTERS[0],
    busy: false,
    onClose: () => {},
    onTalk: () => {},
  });
  const all = collect(tree);
  const isClass = (node, name) => typeof node.type === 'string' && String(node.props.className || '').split(/\s+/).includes(name);
  const hasPrimary = (node) => collect(node).some((el) => el.type === 'button'
    && String(el.props.className || '').split(/\s+/).includes('primary'));
  const foot = all.find((node) => isClass(node, 'drp-foot'));
  const body = all.find((node) => isClass(node, 'drp-sheetbody'));
  if (!foot || !hasPrimary(foot)) throw new Error('the profile talk button is not pinned in the footer');
  if (body && hasPrimary(body)) throw new Error('the profile talk button is still inside the scrolling body');
}
render('Brief', registered.BriefSheet, { state: S, onClose: () => {} });
render('Notes', registered.NotebookSheet, {
  state: S,
  busy: false,
  onClose: () => {},
  onDelete: () => {},
});
render('Notes(empty)', registered.NotebookSheet, {
  state: state({ notes: [] }),
  busy: false,
  onClose: () => {},
  onDelete: () => {},
});
render('Search', registered.SearchSheet, {
  state: S,
  busy: false,
  onClose: () => {},
  onSubmit: () => {},
});
render('SearchHit', registered.SearchResultSheet, {
  result: {
    at: '2026-12-14T03:00:00.000Z',
    line: '你回到厨房，把抹布掀起来——灶沿下面粘着一小片没烧完的纸角。',
    found: { id: 'c_oil', title: '结膜的汤', text: '汤中途离过火。', photo: '/detective-rpg/art/clue-c_oil.webp' },
  },
  onClose: () => {},
});
render('SearchMiss', registered.SearchResultSheet, {
  result: { at: '2026-12-14T03:00:00.000Z', line: '你按自己的思路翻了一遍，没有找到什么有用的东西。', found: null },
  onClose: () => {},
});
render('Hunt', registered.HuntSheet, {
  state: S,
  busy: false,
  onClose: () => {},
  onProbe: async () => ({ text: '壁炉边地毯上滚着一只黄铜骰盅。', found: 's_fireplace' }),
});
render('Hunt(nopic)', registered.HuntSheet, {
  state: state({ case: { ...CASE, sceneImage: null } }),
  busy: false,
  onClose: () => {},
  onProbe: async () => ({ text: '', found: null }),
});
render('Dice', registered.DiceSheet, {
  state: S,
  busy: false,
  onClose: () => {},
  onRoll: async () => ({ dice: { call: 'big', dice: [5, 4], total: 9, big: true, win: true }, win: true, text: '你赢了。' }),
});
render('Dice(over)', registered.DiceSheet, {
  state: state({ dice: { ...S.dice, left: 0 } }),
  busy: false,
  onClose: () => {},
  onRoll: async () => null,
});
render('Die', registered.Die, { value: 6 });
render('Saves', registered.SaveSheet, {
  state: S,
  busy: false,
  onClose: () => {},
  onOpen: () => {},
  onNew: () => {},
  onDelete: () => {},
});
render('Cases', registered.CaseSheet, {
  state: S,
  busy: false,
  onClose: () => {},
  onPick: () => {},
});
render('Casebook', registered.CasebookSheet, {
  state: S,
  busy: false,
  onClose: () => {},
  onInspect: () => {},
  onAccuse: () => {},
});
render('Clues', registered.CluesTab, { state: S, onOpenClue: () => {} });
render('Clues(locked)', registered.CluesTab, {
  state: state({ clues: [], clueSlots: [{ found: false }, { found: false }, { found: false }] }),
  onOpenClue: () => {},
});
render('Places', registered.PlacesTab, { state: S, onInspect: () => {}, busy: false });
render('Records', registered.RecordsTab, { state: S });
render('Records(empty)', registered.RecordsTab, { state: state({ audit: [], talks: {} }) });
render('Talk', registered.TalkView, {
  state: S,
  character: CHARACTERS[0],
  busy: false,
  onBack: () => {},
  onAsk: () => {},
});
render('Talk(empty)', registered.TalkView, {
  state: state({ talks: {} }),
  character: CHARACTERS[1],
  busy: false,
  onBack: () => {},
  onAsk: () => {},
});
render('Talk(waiting)', registered.TalkView, {
  state: state({ run: { active: true, phase: 'audit', attempt: 2, characterId: 'zhou', question: '?', startedAt: Date.now() } }),
  character: CHARACTERS[0],
  busy: false,
  onBack: () => {},
  onAsk: () => {},
});
render('SceneSheet', registered.SceneSheet, {
  scene: { name: '书房', hint: '尸体已经移走。', text: '【书房】\n书房不大。\n\n新线索：\n- 反锁的门：门确实从里面拧死。' },
  onClose: () => {},
});
render('Confront', registered.ConfrontSheet, { state: S, onClose: () => {}, onSubmit: () => {}, busy: false });
/* A witness is someone to question, never a suspect to accuse. */
{
  const collectAll = (node, out = []) => {
    if (Array.isArray(node)) {
      node.forEach((child) => collectAll(child, out));
    } else if (node && typeof node === 'object' && node[ELEMENT]) {
      out.push(node);
      (node.children || []).forEach((child) => collectAll(child, out));
    }
    return out;
  };
  const witness = {
    id: 'nian', name: '阿念', role: '藏在阁楼的女孩', age: 9, glyph: '念',
    portrait: '', scene: '她缩在旧棉被里。', public: '阁楼里的小女孩。', witness: true,
  };
  const tree = registered.ConfrontSheet({
    state: state({ characters: [...CHARACTERS, witness] }),
    busy: false,
    onClose: () => {},
    onSubmit: () => {},
  });
  const picks = collectAll(tree).filter((el) => el.type === 'button'
    && String(el.props.className || '').split(/\s+/).includes('drp-pick'));
  const names = picks.map((el) => (el.children || [])
    .filter((child) => child && child[ELEMENT] && child.type === 'span')
    .map((child) => (child.children || []).join('')).join(''));
  if (!names.includes('周德海')) throw new Error('ConfrontSheet lost its suspect picks');
  if (names.includes('阿念')) throw new Error('a witness must not be offered as a suspect');
}
render('Timeline', registered.TimelineTab, { state: S });
render('Timeline(empty)', registered.TimelineTab, { state: state({ timeline: [] }) });
render('ConfrontResult', registered.ConfrontResultSheet, {
  result: {
    at: '2026-12-14T05:00:00.000Z',
    suspectName: '周德海',
    verdict: 'failed',
    line: '（他把手在围裙上擦了擦）\n您拿出来的这些，我认。可您证明不了我进过那间屋子。',
    evidence: [{ id: 'c_oil', title: '结膜的汤', photo: '/detective-rpg/art/clue-c_oil.webp' }],
    reasoning: '汤离过火。',
  },
  roles: ['手法', '不在场', '动机'],
  onClose: () => {},
});
render('Ending', registered.EndingView, {
  state: state({
    progress: { cluesFound: 9, cluesTotal: 15, asked: 6, finished: true },
    finished: {
      suspect: 'zhou',
      correct: true,
      ending: 'perfect',
      title: '真相',
      body: '你把四件事摆在他面前。',
      solution: { culprit: '周德海（山庄管家）', method: '手法。', escape: '密室。', alibi: '不在场。', motive: '动机。', timeline: ['20:00 争吵', '22:10 撞门'] },
    },
  }),
  onRestart: () => {},
  busy: false,
});
render('Ending(bad)', registered.EndingView, {
  state: state({
    finished: { suspect: 'lin', correct: false, ending: 'wrong', title: '指错了人', body: '你指认的人否认了。', solution: { timeline: [] } },
  }),
  onRestart: () => {},
  busy: false,
});
/* The last case's 前因后果: three slides, a cutscene that plays, and a button on lesser endings. */
{
  const epilogue = {
    title: '前因后果',
    kicker: '停云山庄 · 三案始末',
    slides: [
      { id: 'e1', kicker: '1998 · 冬', title: '青山路七号', text: '二十八年前那场火。\n\n三个人没能出来。', image: '/detective-rpg/art/cover.webp' },
      { id: 'e2', kicker: '现在', title: '一条因果', text: '三桩案子，其实是一条线。' },
      { id: 'e3', kicker: '尾声', title: '阿念', text: '每年清明，何婉会带着阿念去青山路七号。' },
    ],
  };
  render('Cutscene', registered.Cutscene, { epilogue, onClose: () => {} });
  const collect = (node, out = []) => {
    if (Array.isArray(node)) {
      node.forEach((child) => collect(child, out));
    } else if (node && typeof node === 'object' && node[ELEMENT]) {
      out.push(node);
      (node.children || []).forEach((child) => collect(child, out));
    }
    return out;
  };
  const textOf = (node) => {
    if (node === null || node === undefined || node === false) return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (node && node[ELEMENT]) return (node.children || []).map(textOf).join('');
    return '';
  };
  const sealed = registered.EndingView({
    state: state({
      finished: {
        suspect: 'jiang', correct: true, ending: 'perfect', title: '真相', body: '三样东西摆在江远面前。',
        solution: { culprit: '江远', timeline: [] }, epilogue,
      },
    }),
    onRestart: () => {}, busy: false,
  });
  if (!collect(sealed).some((node) => node.type === registered.Cutscene)) {
    throw new Error('a perfect ending on the final case must play the epilogue cutscene');
  }
  const artInCutscene = collect(registered.Cutscene({ epilogue, onClose: () => {} }))
    .filter((node) => node.type === 'img');
  if (artInCutscene.length !== 1 || artInCutscene[0].props.src !== '/detective-rpg/art/cover.webp') {
    throw new Error('a slide with an image must render it as an <img>');
  }
  const later = registered.EndingView({
    state: state({
      finished: {
        suspect: 'jiang', correct: false, ending: 'insufficient', title: '证据不足', body: '还钉不住他。',
        solution: { culprit: '江远', timeline: [] }, epilogue,
      },
    }),
    onRestart: () => {}, busy: false,
  });
  const buttons = collect(later).filter((node) => node.type === 'button');
  if (!buttons.some((button) => textOf(button).includes('前因后果'))) {
    throw new Error('a lesser ending on the final case still needs the epilogue button');
  }
  if (collect(later).some((node) => node.type === registered.Cutscene)) {
    throw new Error('the epilogue should wait for a click on lesser endings');
  }
}
render('Turn(them)', registered.Turn, {
  turn: { role: 'character', text: '我一直在厨房。', at: 'x', clueIds: ['c_oil'] },
  name: '周德海',
  animate: false,
});
render('Turn(action)', registered.Turn, {
  turn: { role: 'character', text: '（他把布叠好，搁在桌角）\n我确实没离开过灶台。', at: 'y' },
  name: '周德海',
  animate: false,
});
render('PageIcon', navRow[1], { size: 16, active: true });
render('Page(empty)', registered.DetectivePage, {
  useSessions: (selector) => selector({ ids: [], byId: {} }),
});
render('Page', registered.DetectivePage, {
  useSessions: (selector) => selector({
    ids: ['session-test'],
    byId: { 'session-test': { id: 'session-test', retainedBy: { mainView: 1 }, updatedAt: 1 } },
  }),
});

console.log(results.join('\n'));
if (process.exitCode) {
  console.error('\nsome views failed to render');
} else {
  console.log('\nall views render');
}
