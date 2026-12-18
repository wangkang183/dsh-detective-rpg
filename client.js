/* Detective role-play — client half.
 *
 * A scene, not a form: the hall of the manor fills the panel, the four people
 * stand along the top, the case file sits at the top left corner, and you are
 * in the bottom right. Tapping anything opens a paper sheet over the scene.
 *
 * The Host owns the game (per session); this file only draws it and posts
 * actions to /detective-rpg/api.
 */
window.__ModuleLoader__.load({
  id: 'dsh-detective-rpg',
  factory(require) {
    'use strict';

    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;

    /** The left-nav / main-panel id. The sidebar row and the page share it. */
    const PANEL_ID = 'detective-rpg';
    const ROUTE = '/detective-rpg/api';
    const POLL_MS = 900;
    /** Idle refresh so a question asked through the chat tools shows up here too. */
    const IDLE_POLL_MS = 2500;

    /** Lines already typewritten once, by their timestamp. */
    const typed = new Set();

    /* ------------------------------------------------------------------ api */

    async function request(op, body, sid) {
      const response = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-detective-rpg': '1' },
        body: JSON.stringify({ op, sessionId: sid || '', ...(body || {}) }),
      });
      const payload = await safeJson(response);
      if (!response.ok || !payload || payload.ok !== true) {
        const error = new Error((payload && payload.message) || `请求失败（HTTP ${response.status}）`);
        error.code = (payload && payload.code) || 'http';
        throw error;
      }
      return payload;
    }

    async function readState(sid) {
      const response = await fetch(`${ROUTE}?op=state&sessionId=${encodeURIComponent(sid || '')}`, {
        headers: { accept: 'application/json' },
      });
      const payload = await safeJson(response);
      if (!response.ok || !payload || payload.ok !== true) {
        throw new Error((payload && payload.message) || `读取失败（HTTP ${response.status}）`);
      }
      return payload.state;
    }

    async function safeJson(response) {
      try {
        return await response.json();
      } catch (error) {
        return null;
      }
    }

    function reducedMotion() {
      try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      } catch (error) {
        return false;
      }
    }

    function clock(iso) {
      if (!iso) return '';
      try {
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) return '';
        const pad = (value) => String(value).padStart(2, '0');
        return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
      } catch (error) {
        return '';
      }
    }

    /* ------------------------------------------------------------------ copy */

    const COPY = {
      title: '探案',
      intro_kicker: '私家侦探手记',
      start: '走进山庄',
      loading: '正在推开门…',
      casebook: '卷宗',
      tab_time: '时间线',
      timeline_empty: '时间还是一片空白。问话、勘察、搜证——每知道一件事，它就会落到这条轴上。',
      tl_claim: '口供',
      tl_fact: '物证',
      tl_event: '事件',
      tl_scene: '现场',
      notebook: '笔记',
      empty_notes: '还没有记下什么。看对话或线索时，点「记」就会抄到这一页。',
      note_add: '记',
      note_clue: '记下这条',
      note_erase: '擦掉',
      note_saved: '已记下',
      tab_clues: '线索',
      tab_places: '现场',
      tab_records: '记录',
      empty_clues: '还没有线索。去现场看看，或者问问在场的人。',
      locked: '未发现',
      empty_places: '四处都可以看：书房、厨房、二楼走廊、后院。',
      empty_records: '还没有问过话。',
      inspect: '勘察',
      inspected: '已勘察',
      talk: '问话',
      ask_placeholder: '你要问什么…',
      send: '问',
      back: '返回',
      you: '你',
      your_brief: '你的来意',
      objective: '目标',
      progress: (found, total, asked) => `线索 ${found}/${total} · 问过 ${asked} 轮`,
      ask_count: (n) => `问过 ${n} 轮`,
      clue_count: (n) => `${n} 条线索`,
      not_asked: '还没问过',
      gate_answer: '可以回答',
      gate_deflect: '需要回避',
      gate_refuse: '出戏提问',
      approved: '通过',
      rejected: '驳回',
      fallback_note: '没有一版通过审核，他给了一句回避。',
      degraded_note: '这一句的审核没有跑完，谨慎采信。',
      new_clue: '新线索',
      evidence: '证物',
      ending_kicker: '结案',
      solution: '复盘',
      timeline: '当晚时间线',
      again: '重新调查',
      accuse: '指认凶手',
      confront_title: '当面对质',
      confront_pick: '指认谁',
      confront_evidence: '按槽位摆出证据',
      confront_evidence_empty: '你还没有能拿出来的东西。',
      confront_reasoning: '当面对他说的话（可留空）',
      confront_reasoning_ph: '告诉他，你是怎么把这件事想通的。',
      confront_go: '当面对质',
      confront_need_evidence: '把每一格证据摆齐',
      confront_need_suspect: '先选一个人',
      confront_slot_pick: '点这里选证据',
      confront_clock: '离天亮',
      confront_slip: '他顶了回去——你拿出来的东西还不足以把他钉死。',
      confront_collapse: '他没能再反驳。',
      confront_turned: '他的反应',
      search: '搜集证据',
      search_hint: '写下你的推理：谁、在哪、为什么。越具体越容易翻出东西，空泛的猜测不会有收获。',
      search_placeholder: '',
      search_go: '去搜',
      search_too_short: '至少写一句完整的推理。',
      search_found: '找到一样东西',
      search_stuck: '换个角度再想：谁做了什么，留下了什么。',
      search_running: ['你正在翻找', '你掀开了一块布', '你把手伸进灰里', '你蹲下来看地板缝'],
      hunt: '现场找物',
      hunt_prompt: '点画面里你觉得可疑的地方，凑近看。',
      hunt_nopic: '（现场图还没生成）',
      hunt_none: '你凑近看了半天，这里没什么特别的。',
      hunt_count: (found, total) => `${found} / ${total}`,
      dice: '骰局',
      dice_call_hint: '猜大（8–12）还是猜小（2–7）？',
      dice_big: '猜大 · 8–12',
      dice_small: '猜小 · 2–7',
      dice_left: (n) => `还剩 ${n} 局`,
      dice_win: '你赢了',
      dice_lose: '你输了',
      accuse_hint: '从已掌握的线索里挑出三样，分别摆进三个槽位。摆错了他不会告诉你——一次指认耗掉大半晚，整晚只够试三次。',
      suspect: '凶手是',
      reasoning: '你的推理（可留空）',
      confirm_accuse: '确认指认',
      cancel: '取消',
      reset: '重开这一局',
      reset_confirm: '确定重开？进度会丢',
      saves: '存档',
      new_save: '新开一档',
      cases_title: '案件',
      case_switch: '换一桩案子',
      no_saves: '还没有存档。新开一档，就会写在这里。',
      save_hint: '新开一档会从零开始；旧的档原样留着。',
      current: '当前',
      delete: '删除',
      delete_confirm: '确认删除',
      menu: '更多',
      collapse: '收起',
      sealed: '真相',
      unsolved: '悬案',
      no_session: '先在左侧打开任意一个会话（或新建一个会话），探案就会接上它。',
      error_prefix: '出错了：',
      phase: {
        gate: '没有立刻回答',
        answer: '正在斟酌措辞',
        audit: '停了一会儿',
        revise: '换了个说法',
      },
      waiting: ['他正在斟酌措辞', '雨声盖住了他的话', '他抬眼看了你一下', '他把手在衣角上擦了擦'],
    };

    /* ----------------------------------------------------------------- styles */

    const CSS = `
      .drp-root{
        --drp-seal:color-mix(in srgb,#b03a2e 84%,var(--dsw-alias-label-primary));
        --drp-hair:color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent);
        --drp-soft:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);
        --drp-ink:#f3eee5;
        position:relative;display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;
        color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);
        font-family:ui-sans-serif,system-ui,'PingFang SC','Microsoft YaHei',sans-serif;
      }
      /* ---- the full page opened from the left nav ------------------------- */
      .drp-page{box-sizing:border-box;height:100%;min-height:0;min-width:0;width:100%;display:flex;justify-content:center;
        padding-top:calc(28px + var(--dsh-frame-top-clearance,0px));
        background:radial-gradient(120% 80% at 50% 15%,#14171d 0%,#0a0c0f 58%,#060708 100%);overflow:hidden;}
      .drp-pageframe{position:relative;width:min(100%,580px);height:100%;min-height:0;display:flex;
        box-shadow:0 0 0 1px rgba(255,255,255,.05),0 24px 80px rgba(0,0,0,.55);}
      .drp-pageframe > .drp-root{flex:1 1 auto;min-width:0;min-height:0;height:100%;}
      .drp-pagenosession{flex:1 1 auto;display:flex;align-items:center;justify-content:center;padding:28px;
        text-align:center;font-size:12.5px;line-height:1.9;color:var(--dsw-alias-label-secondary);}
      .drp-serif{font-family:ui-serif,'Songti SC','Noto Serif SC','Source Han Serif SC',Georgia,serif;}
      .drp-kicker{font-size:10px;letter-spacing:.22em;color:var(--dsw-alias-label-secondary);text-transform:uppercase;}

      /* ---- the scene ------------------------------------------------------ */
      .drp-scene{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;background:#0c0e11;}
      .drp-scenebg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;
        object-position:50% 42%;display:block;}
      .drp-scenegrad{position:absolute;inset:0;pointer-events:none;
        background:
          linear-gradient(180deg,rgba(6,8,10,.72) 0%,rgba(6,8,10,.4) 26%,rgba(6,8,10,.1) 58%,rgba(6,8,10,.82) 100%),
          radial-gradient(120% 78% at 50% 42%,transparent 38%,rgba(6,8,10,.6) 100%);}
      .drp-rain{position:absolute;inset:0;overflow:hidden;pointer-events:none;opacity:.5;
        -webkit-mask-image:linear-gradient(180deg,#000 0%,#000 60%,transparent 100%);
        mask-image:linear-gradient(180deg,#000 0%,#000 60%,transparent 100%);}
      .drp-rain i{position:absolute;top:-70px;width:1px;
        background:linear-gradient(180deg,transparent,rgba(226,235,242,.55));
        animation:drp-fall linear infinite;}
      @keyframes drp-fall{from{transform:translateY(-40px)}to{transform:translateY(760px)}}

      /* ---- corners -------------------------------------------------------- */
      .drp-corner{position:absolute;display:flex;align-items:center;gap:7px;z-index:2;}
      .drp-corner.tl{left:12px;top:12px;}
      .drp-corner.tr{right:12px;top:12px;}
      .drp-filebtn{position:relative;display:flex;flex-direction:column;align-items:center;gap:2px;
        border:0;background:transparent;padding:0;cursor:pointer;
        filter:drop-shadow(0 6px 16px rgba(0,0,0,.6));transition:transform .18s ease;}
      .drp-filebtn:hover{transform:translateY(-2px) rotate(-1.5deg);}
      .drp-filepic{width:62px;height:auto;display:block;}
      .drp-filebtn.nb .drp-filepic{width:56px;}
      .drp-filecap{font-size:11px;letter-spacing:.18em;color:rgba(243,238,229,.8);
        text-shadow:0 1px 5px rgba(0,0,0,.9);}
      .drp-filebtn .drp-badge{position:absolute;right:-3px;top:-5px;}
      .drp-glass{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;
        border:1px solid rgba(243,238,229,.24);border-radius:3px;background:rgba(10,12,15,.52);
        color:var(--drp-ink);font:inherit;font-size:12px;letter-spacing:.1em;cursor:pointer;
        -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
        transition:background .15s ease,border-color .15s ease;}
      .drp-glass:hover{background:rgba(20,24,28,.72);border-color:rgba(243,238,229,.45);}
      .drp-glass.icon{width:30px;padding:0;justify-content:center;font-size:14px;}
      .drp-badge{min-width:15px;height:15px;padding:0 3px;border-radius:999px;background:var(--drp-seal);
        color:#fdf8f3;font-size:11px;line-height:15px;text-align:center;letter-spacing:0;}
      /* Every compact control keeps its visual size but carries a 44px hit area
         (evan-design: 触摸目标 ≥ 44px). */
      .drp-iconbtn,.drp-glass,.drp-chip,.drp-tab,.drp-btn,.drp-filetab,.drp-fileclose,.drp-stampbtn{position:relative;}
      .drp-iconbtn:after{content:'';position:absolute;inset:-10px;}
      .drp-glass:after{content:'';position:absolute;inset:-7px -4px;}
      .drp-chip:after{content:'';position:absolute;inset:-9px -3px;}
      .drp-tab:after{content:'';position:absolute;inset:0 -8px -8px;}
      .drp-btn:after{content:'';position:absolute;inset:-5px 0;}
      .drp-filetab:after{content:'';position:absolute;inset:-11px -4px 0;}
      .drp-fileclose:after{content:'';position:absolute;inset:-11px;}
      .drp-stampbtn:after{content:'';position:absolute;inset:-7px -4px;}
      .drp-root :focus-visible{outline:2px solid var(--drp-seal);outline-offset:2px;}
      .drp-sheet.glass :focus-visible{outline-color:#f3eee5;}

      /* ---- the cast ------------------------------------------------------- */
      .drp-cast{position:absolute;left:0;right:0;top:104px;display:flex;justify-content:center;
        gap:7px;padding:0 12px;z-index:1;}
      .drp-castitem{flex:0 1 82px;min-width:0;display:flex;flex-direction:column;align-items:center;gap:5px;
        border:0;background:transparent;padding:0;cursor:pointer;color:var(--drp-ink);}
      .drp-castpic{position:relative;width:100%;aspect-ratio:3/4;border-radius:3px;overflow:hidden;
        border:1px solid rgba(243,238,229,.26);background:rgba(12,14,17,.5);
        box-shadow:0 8px 20px rgba(0,0,0,.45);
        transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease;}
      .drp-castpic:after{content:'';position:absolute;inset:0;
        background:linear-gradient(180deg,transparent 52%,rgba(6,8,10,.72));}
      .drp-castpic img{width:100%;height:100%;object-fit:cover;object-position:50% 16%;display:block;}
      .drp-castitem:hover .drp-castpic{transform:translateY(-3px);border-color:rgba(243,238,229,.6);
        box-shadow:0 12px 26px rgba(0,0,0,.55);}
      .drp-castitem[data-asked="1"] .drp-castpic{border-color:color-mix(in srgb,#b03a2e 70%,transparent);}
      .drp-castname{font-size:11px;letter-spacing:.06em;font-family:ui-serif,'Songti SC',serif;
        text-shadow:0 1px 6px rgba(0,0,0,.8);white-space:nowrap;}
      .drp-glyph{display:flex;align-items:center;justify-content:center;width:100%;height:100%;
        font-size:24px;color:rgba(243,238,229,.7);}
      .drp-castrole{font-size:11px;letter-spacing:.08em;color:rgba(243,238,229,.62);
        white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;
        text-shadow:0 1px 4px rgba(0,0,0,.9);}
      /* Asked-state must not rely on the red border alone. */
      .drp-castmark{position:absolute;left:4px;top:4px;z-index:1;font-size:11px;letter-spacing:.04em;
        padding:1px 4px;border-radius:2px;background:rgba(6,8,10,.74);color:#f3eee5;
        border:1px solid rgba(243,238,229,.28);}
      .drp-castfresh{position:absolute;right:4px;bottom:4px;z-index:1;font-size:10px;line-height:1.4;
        padding:1px 4px;border-radius:2px;background:var(--drp-seal);color:#fdf8f3;letter-spacing:.04em;}
      .drp-castcall{position:absolute;right:4px;bottom:4px;z-index:1;font-size:10px;line-height:1.4;
        padding:1px 4px;border-radius:2px;background:#c8862f;color:#1a1410;letter-spacing:.06em;
        font-weight:700;}
      .drp-callout{position:absolute;left:12px;right:12px;bottom:152px;z-index:3;display:flex;
        align-items:center;gap:9px;padding:8px 10px;border-radius:3px;background:rgba(10,12,15,.76);
        border:1px solid rgba(200,134,47,.55);-webkit-backdrop-filter:blur(6px);
        backdrop-filter:blur(6px);animation:drp-call .45s ease both;}
      .drp-callout em{flex:0 0 auto;font-style:normal;font-size:9.5px;letter-spacing:.18em;
        color:#f0c07a;border:1px solid rgba(200,134,47,.6);border-radius:2px;padding:1px 4px;}
      .drp-callout span{flex:1 1 auto;min-width:0;font-size:11.5px;line-height:1.45;color:#f3eee5;}
      .drp-picks{display:flex;gap:6px;flex-wrap:wrap;}
      .drp-pick{appearance:none;border:1px solid var(--drp-hair);background:transparent;padding:0 0 4px;
        border-radius:2px;cursor:pointer;color:inherit;font:inherit;width:72px;text-align:center;}
      .drp-pick img{display:block;width:100%;aspect-ratio:3/4;object-fit:cover;object-position:50% 16%;}
      .drp-pick span{display:block;font-size:10px;letter-spacing:.06em;margin-top:3px;}
      .drp-pick[data-on="1"]{border-color:var(--drp-seal);box-shadow:0 0 0 1px var(--drp-seal) inset;}
      .drp-evlist{display:flex;flex-direction:column;gap:5px;max-height:220px;overflow-y:auto;}
      .drp-slots{display:flex;flex-direction:column;gap:6px;}
      .drp-slot{display:flex;align-items:center;gap:8px;width:100%;border:1px solid var(--drp-hair);
        background:transparent;color:inherit;font:inherit;text-align:left;padding:8px 9px;border-radius:2px;
        cursor:pointer;}
      .drp-slot:hover{background:var(--drp-soft);}
      .drp-slot[data-on="1"]{border-color:var(--drp-seal);box-shadow:0 0 0 1px var(--drp-seal) inset;}
      .drp-slotrole{flex:0 0 auto;min-width:46px;font-size:10px;letter-spacing:.14em;color:var(--drp-seal);}
      .drp-slotclue{flex:1 1 auto;min-width:0;font-size:12px;line-height:1.3;color:var(--dsw-alias-label-secondary);}
      .drp-slot[data-filled="1"] .drp-slotclue{color:var(--dsw-alias-label-primary);}
      .drp-evtag{flex:0 0 auto;font-size:9.5px;letter-spacing:.06em;color:var(--drp-seal);
        border:1px solid color-mix(in srgb,var(--drp-seal) 45%,transparent);border-radius:2px;padding:1px 4px;}
      .drp-evitem{display:flex;align-items:center;gap:8px;width:100%;border:1px solid var(--drp-hair);
        background:transparent;color:inherit;font:inherit;text-align:left;padding:5px 7px;
        border-radius:2px;cursor:pointer;}
      .drp-evitem img,.drp-evnoimg{width:44px;height:29px;object-fit:cover;flex:0 0 auto;border-radius:2px;
        display:block;background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);}
      .drp-evtext{flex:1 1 auto;min-width:0;font-size:11px;line-height:1.4;}
      .drp-evmark{flex:0 0 auto;width:14px;height:14px;border:1px solid var(--drp-hair);border-radius:2px;
        display:grid;place-items:center;font-size:10px;color:var(--drp-seal);}
      .drp-evitem[data-on="1"]{border-color:var(--drp-seal);}
      .drp-evitem[data-on="1"] .drp-evmark{border-color:var(--drp-seal);}
      .drp-evrow{display:flex;gap:8px;overflow-x:auto;}
      .drp-evc{flex:0 0 auto;width:96px;}
      .drp-evc img{display:block;width:100%;aspect-ratio:3/2;object-fit:cover;border-radius:2px;}
      .drp-evc span{display:block;font-size:10px;color:var(--dsw-alias-label-secondary);margin-top:3px;}
      .drp-callgo{flex:0 0 auto;appearance:none;border:1px solid rgba(243,238,229,.45);
        background:transparent;color:#f3eee5;font:inherit;font-size:11px;letter-spacing:.1em;
        padding:4px 9px;border-radius:2px;cursor:pointer;}
      .drp-callgo:hover{background:rgba(243,238,229,.14);}
      @keyframes drp-call{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
      .drp-castdot{position:absolute;right:5px;top:5px;width:5px;height:5px;border-radius:50%;
        background:var(--drp-seal);box-shadow:0 0 0 2px rgba(6,8,10,.6);}

      /* ---- you + status --------------------------------------------------- */
      .drp-me{position:absolute;right:10px;bottom:0;z-index:2;display:flex;flex-direction:column;
        align-items:center;gap:3px;border:0;background:transparent;padding:0;cursor:pointer;color:var(--drp-ink);}
      .drp-mecut{display:block;height:128px;width:auto;max-width:124px;
        filter:drop-shadow(0 4px 10px rgba(0,0,0,.55)) drop-shadow(0 18px 34px rgba(0,0,0,.5));
        transition:transform .18s ease;}
      .drp-me:hover .drp-mecut{transform:translateY(-3px);}
      .drp-mepic{width:62px;height:78px;border-radius:3px;overflow:hidden;background:rgba(12,14,17,.55);
        border:1px solid rgba(243,238,229,.34);box-shadow:0 10px 24px rgba(0,0,0,.6);
        transition:transform .18s ease,border-color .18s ease;}
      .drp-me:hover .drp-mepic{transform:translateY(-2px);border-color:rgba(243,238,229,.7);}
      .drp-mepic img{width:100%;height:100%;object-fit:cover;object-position:50% 14%;display:block;}
      .drp-mename{font-size:10px;letter-spacing:.16em;text-shadow:0 1px 6px rgba(0,0,0,.85);}
      .drp-briefhero{position:relative;height:236px;display:flex;align-items:flex-end;justify-content:center;
        overflow:hidden;background:radial-gradient(120% 90% at 50% 30%,#1d242a 0%,#0b0e11 100%);}
      .drp-briefhero img{height:100%;width:auto;object-fit:contain;display:block;}
      .drp-briefhero:after{content:'';position:absolute;inset:0;pointer-events:none;
        background:linear-gradient(180deg,transparent 46%,rgba(6,8,10,.88) 100%);}
      .drp-briefname{position:absolute;left:18px;right:18px;bottom:12px;color:#f3eee5;z-index:1;}
      .drp-briefname h2{margin:0;font-size:24px;letter-spacing:.06em;
        font-family:ui-serif,'Songti SC',serif;text-shadow:0 2px 12px rgba(0,0,0,.85);}
      .drp-briefname span{font-size:11px;letter-spacing:.14em;color:rgba(243,238,229,.7);}
      .drp-status{position:absolute;left:13px;bottom:20px;z-index:2;font-size:11px;letter-spacing:.1em;
        color:rgba(243,238,229,.74);text-shadow:0 1px 6px rgba(0,0,0,.85);}
      /* The two actions sit on the scene like brass and wax tags, not app buttons. */
      .drp-actions2{position:absolute;left:12px;right:12px;bottom:46px;z-index:3;display:flex;gap:7px;flex-wrap:wrap;}
      .drp-clock{display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 9px;border-radius:3px;
        background:rgba(10,12,15,.52);border:1px solid rgba(243,238,229,.22);color:rgba(243,238,229,.84);
        font-size:11px;letter-spacing:.12em;font-variant-numeric:tabular-nums;
        -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);}
      .drp-clock[data-low="1"]{color:#f0c07a;border-color:rgba(200,134,47,.6);}
      /* The corner menu is a paper slip dropped on the desk, not a web dropdown. */
      .drp-note{position:absolute;right:12px;top:48px;z-index:7;width:176px;padding:10px 8px 8px;
        background:linear-gradient(176deg,#f4ecdc 0%,#e9dfca 100%);color:#2b251e;border-radius:2px;
        box-shadow:0 16px 34px rgba(0,0,0,.5),0 0 0 1px rgba(60,50,38,.25);
        transform:rotate(1.2deg);animation:drp-up .18s ease both;}
      .drp-note:before{content:'';position:absolute;left:50%;top:-6px;width:40px;height:12px;
        transform:translateX(-50%) rotate(-2deg);background:rgba(214,196,150,.9);
        box-shadow:0 1px 2px rgba(0,0,0,.18);}
      .drp-notehead{display:flex;align-items:center;justify-content:space-between;
        padding:1px 6px 8px;margin-bottom:3px;border-bottom:1px solid rgba(60,50,38,.2);}
      .drp-notehead span{font-family:ui-serif,'Songti SC',serif;font-size:10.5px;letter-spacing:.26em;color:#a8342a;}
      .drp-notex{appearance:none;border:0;background:transparent;color:#8a7d68;font:inherit;font-size:12px;
        width:20px;height:20px;line-height:1;border-radius:2px;cursor:pointer;}
      .drp-notex:hover{background:rgba(60,50,38,.08);color:#2b251e;}
      .drp-noteitem{display:block;width:100%;border:0;background:transparent;color:#2b251e;font:inherit;
        font-size:12px;letter-spacing:.06em;padding:8px 7px;cursor:pointer;border-radius:2px;text-align:left;}
      .drp-noteitem:hover{background:rgba(60,50,38,.08);}
      .drp-act{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:2px;
        background:rgba(10,12,15,.66);border:1px solid rgba(243,238,229,.28);color:#f3eee5;
        font:inherit;font-size:11.5px;letter-spacing:.14em;cursor:pointer;
        -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
        transition:background .16s ease,border-color .16s ease,transform .16s ease;}
      .drp-act:hover{transform:translateY(-1px);}
      .drp-act:disabled{opacity:.45;cursor:default;transform:none;}
      .drp-act.search{border-color:rgba(200,134,47,.62);color:#f0c07a;}
      .drp-act.search:hover{background:rgba(200,134,47,.17);}
      .drp-act.accuse{border-color:color-mix(in srgb,#e0766a 60%,transparent);color:#efa79d;}
      .drp-act.accuse:hover{background:rgba(224,118,106,.16);}
      .drp-act.hunt{border-color:rgba(126,172,160,.62);color:#b8dfd4;}
      .drp-act.hunt:hover{background:rgba(126,172,160,.16);}
      .drp-act.dice{border-color:rgba(206,178,120,.6);color:#ead6a4;}
      .drp-act.dice:hover{background:rgba(206,178,120,.16);}

      /* ---- hunt: click the scene image ------------------------------------- */
      .drp-huntbody{padding:12px 14px 18px;}
      .drp-hunthint{margin:0 0 8px;text-align:center;font-size:11px;letter-spacing:.04em;
        color:var(--dsw-alias-label-secondary);}
      .drp-huntbox{position:relative;width:min(100%,380px);aspect-ratio:3/4;margin:0 auto;border-radius:2px;
        overflow:hidden;cursor:crosshair;background:#0c0e11;user-select:none;
        box-shadow:0 0 0 1px var(--drp-hair),0 12px 34px rgba(0,0,0,.38);}
      .drp-huntbox img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;
        -webkit-user-drag:none;pointer-events:none;}
      .drp-huntnopic{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
        font-size:12px;color:var(--dsw-alias-label-secondary);}
      .drp-huntmark{position:absolute;border:1px dashed rgba(240,192,122,.85);border-radius:3px;
        background:rgba(240,192,122,.06);pointer-events:none;}
      .drp-huntmark[data-fresh="1"]{animation:drp-huntpulse 1.1s ease both;}
      @keyframes drp-huntpulse{0%{box-shadow:0 0 0 0 rgba(240,192,122,.55)}100%{box-shadow:0 0 0 12px rgba(240,192,122,0)}}
      .drp-hunttext{margin:12px auto 0;max-width:460px;min-height:3.4em;font-size:12.5px;line-height:1.85;
        white-space:pre-wrap;color:var(--dsw-alias-label-primary);}
      .drp-huntcount{margin-left:auto;font-size:10.5px;letter-spacing:.1em;color:var(--dsw-alias-label-secondary);}

      /* ---- dice ------------------------------------------------------------ */
      .drp-dicebody{padding:14px 16px 20px;display:flex;flex-direction:column;gap:12px;}
      .drp-diceintro{margin:0;font-size:12.5px;line-height:1.85;color:var(--dsw-alias-label-primary);}
      .drp-dicepick{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
      .drp-dicepick>span{font-size:11px;letter-spacing:.05em;color:var(--dsw-alias-label-secondary);}
      .drp-dicebtn{appearance:none;border:1px solid var(--drp-hair);border-radius:3px;background:transparent;
        color:inherit;font:inherit;font-size:12px;letter-spacing:.05em;padding:7px 13px;cursor:pointer;}
      .drp-dicebtn:hover{border-color:var(--drp-seal);color:var(--drp-seal);}
      .drp-dicebtn:disabled{opacity:.4;cursor:default;}
      .drp-diceover{font-size:12px;line-height:1.8;color:var(--dsw-alias-label-secondary);}
      .drp-dicelast{display:flex;align-items:center;gap:8px;min-height:42px;}
      .drp-dicelast b{font-size:12px;letter-spacing:.08em;font-weight:600;}
      .drp-dicelast[data-win="1"] b{color:#c8862f;}
      .drp-die{display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(3,1fr);gap:2px;
        width:42px;height:42px;padding:5px;box-sizing:border-box;border-radius:7px;background:#f4eee0;
        box-shadow:inset 0 -2px 3px rgba(74,58,36,.24),0 2px 5px rgba(0,0,0,.32);}
      .drp-die.sm{width:22px;height:22px;padding:3px;gap:1px;border-radius:4px;box-shadow:inset 0 -1px 1px rgba(74,58,36,.24),0 1px 3px rgba(0,0,0,.32);}
      .drp-die i{border-radius:50%;}
      .drp-die i[data-pip="1"]{background:#241f19;box-shadow:inset 0 1px 1px rgba(0,0,0,.4);}
      .drp-dicetext{font-size:12.5px;line-height:1.85;white-space:pre-wrap;min-height:2em;}
      .drp-dicelog{margin-top:2px;border-top:1px solid var(--drp-hair);padding-top:9px;display:flex;
        flex-direction:column;gap:6px;}
      .drp-dicehist{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--dsw-alias-label-secondary);}
      .drp-dicehist>span{display:inline-flex;align-items:center;gap:5px;}
      .drp-dicehist b{margin-left:auto;font-weight:600;}
      .drp-dicehist[data-win="1"] b{color:var(--drp-seal);}
      .drp-running{position:absolute;left:0;right:0;bottom:104px;z-index:2;display:flex;justify-content:center;}
      .drp-running span{display:inline-flex;align-items:center;gap:8px;padding:5px 12px;border-radius:999px;
        background:rgba(10,12,15,.66);border:1px solid rgba(243,238,229,.2);color:var(--drp-ink);
        font-size:11px;letter-spacing:.08em;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);}
      .drp-dots{display:inline-flex;gap:3px;}
      .drp-dots i{width:3px;height:3px;border-radius:50%;background:currentColor;opacity:.35;
        animation:drp-blink 1.2s ease-in-out infinite;}
      .drp-dots i:nth-child(2){animation-delay:.18s}
      .drp-dots i:nth-child(3){animation-delay:.36s}
      @keyframes drp-blink{0%,100%{opacity:.2}50%{opacity:.95}}

      /* ---- intro (before the case opens) ---------------------------------- */
      .drp-intro{position:absolute;left:0;right:0;bottom:0;z-index:2;padding:0 20px 28px;
        display:flex;flex-direction:column;gap:12px;}
      .drp-intro h1{margin:0;font-size:24px;line-height:1.3;letter-spacing:.03em;color:var(--drp-ink);
        text-shadow:0 2px 14px rgba(0,0,0,.8);}
      .drp-intro p{margin:0;font-size:12px;line-height:1.75;color:rgba(243,238,229,.78);max-width:34em;}
      .drp-intro .drp-kicker{color:rgba(243,238,229,.66);}
      .drp-casepick{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:2px;}
      .drp-casebtn{appearance:none;border:1px solid rgba(243,238,229,.22);background:rgba(10,12,15,.42);
        color:rgba(243,238,229,.82);font:inherit;font-size:10.5px;letter-spacing:.18em;padding:6px 12px;
        border-radius:2px;cursor:pointer;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);}
      .drp-casebtn:hover{border-color:rgba(243,238,229,.45);color:#f3eee5;}
      .drp-casebtn[data-on="1"]{border-color:rgba(200,134,47,.7);color:#f0c07a;background:rgba(200,134,47,.14);}
      .drp-casebtn[data-locked="1"]{opacity:.45;cursor:default;}
      .drp-start{align-self:flex-start;appearance:none;border:1px solid rgba(243,238,229,.5);
        background:rgba(10,12,15,.42);color:var(--drp-ink);border-radius:3px;padding:9px 20px;
        font:inherit;font-size:13px;letter-spacing:.16em;cursor:pointer;
        -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);transition:background .16s ease;}
      .drp-start:hover{background:var(--drp-seal);border-color:var(--drp-seal);}

      /* ---- sheets --------------------------------------------------------- */
      .drp-sheet{position:absolute;inset:0;z-index:6;display:flex;flex-direction:column;
        background:var(--dsw-alias-bg-base);animation:drp-up .24s ease both;}
      .drp-sheet.glass{background:rgba(10,12,15,.9);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);
        color:var(--drp-ink);}
      @keyframes drp-up{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
      .drp-sheethead{flex:0 0 auto;display:flex;align-items:center;gap:9px;padding:11px 14px;
        border-bottom:1px solid var(--drp-hair);}
      .drp-sheetbody{flex:1 1 auto;min-height:0;overflow-y:auto;scrollbar-width:thin;}
      .drp-sheetname{flex:1 1 auto;min-width:0;font-size:13px;font-weight:700;
        font-family:ui-serif,'Songti SC',serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .drp-iconbtn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);
        width:24px;height:24px;border-radius:3px;cursor:pointer;font:inherit;font-size:14px;line-height:1;
        display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;}
      .drp-iconbtn:hover{background:var(--drp-soft);color:var(--dsw-alias-label-primary);}
      .drp-sheet.glass .drp-iconbtn{color:rgba(243,238,229,.8);}
      .drp-sheet.glass .drp-iconbtn:hover{background:rgba(243,238,229,.12);color:#fff;}
      .drp-pad{padding:14px 16px 22px;}
      .drp-tabs{display:flex;gap:16px;padding:0 14px;border-bottom:1px solid var(--drp-hair);flex:0 0 auto;}
      .drp-tab{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);
        font:inherit;font-size:12px;font-weight:600;letter-spacing:.14em;padding:9px 0 8px;cursor:pointer;
        border-bottom:1.5px solid transparent;margin-bottom:-1px;}
      .drp-tab[data-on="1"]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--drp-seal);}

      .drp-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;
        border:1px solid color-mix(in srgb,var(--dsw-alias-label-primary) 22%,transparent);
        background:transparent;color:var(--dsw-alias-label-primary);border-radius:3px;padding:8px 15px;
        font:inherit;font-size:12px;font-weight:600;letter-spacing:.06em;cursor:pointer;
        transition:background .14s ease,border-color .14s ease;}
      .drp-btn:hover{background:var(--drp-soft);}
      .drp-btn.primary{background:var(--drp-seal);border-color:var(--drp-seal);color:#fdf8f3;}
      .drp-btn.primary:hover{filter:brightness(1.07);}
      .drp-btn.ghost{border-color:transparent;color:var(--dsw-alias-label-secondary);}
      .drp-btn.ghost:hover{background:var(--drp-soft);color:var(--dsw-alias-label-primary);}
      .drp-btn.seal{border-color:color-mix(in srgb,var(--drp-seal) 55%,transparent);color:var(--drp-seal);}
      .drp-btn:disabled{opacity:.4;cursor:default;}
      .drp-sheet.glass .drp-btn{border-color:rgba(243,238,229,.32);color:var(--drp-ink);}
      .drp-sheet.glass .drp-btn:hover{background:rgba(243,238,229,.1);}

      /* ---- profile -------------------------------------------------------- */
      .drp-profile{position:relative;}
      .drp-profilepic{position:relative;width:100%;aspect-ratio:4/5;max-height:min(46vh,560px);
        overflow:hidden;background:#0c0e11;}
      .drp-profilepic img{width:100%;height:100%;object-fit:cover;object-position:50% 14%;display:block;}
      .drp-profilepic:after{content:'';position:absolute;inset:0;
        background:linear-gradient(180deg,transparent 42%,rgba(6,8,10,.86) 100%);}
      .drp-profiletitle{position:absolute;left:16px;right:16px;bottom:12px;color:var(--drp-ink);}
      .drp-profiletitle h2{margin:0;font-size:24px;letter-spacing:.04em;
        font-family:ui-serif,'Songti SC',serif;text-shadow:0 2px 12px rgba(0,0,0,.8);}
      .drp-profiletitle span{font-size:11px;letter-spacing:.12em;color:rgba(243,238,229,.75);}
      .drp-quote{margin:0 0 12px;padding-left:11px;border-left:2px solid var(--drp-seal);
        font-size:13px;line-height:1.8;font-style:italic;color:var(--dsw-alias-label-secondary);}
      .drp-body{font-size:13px;line-height:1.85;}
      .drp-body p{margin:0 0 10px;}
      .drp-stats{display:flex;gap:16px;margin:0 0 14px;font-size:11px;letter-spacing:.08em;
        color:var(--dsw-alias-label-secondary);}
      .drp-stats b{display:block;font-size:15px;letter-spacing:0;color:var(--dsw-alias-label-primary);
        font-family:ui-serif,'Songti SC',serif;}

      /* ---- casebook ------------------------------------------------------- */
      .drp-grid{display:grid;grid-template-columns:1fr 1fr;gap:9px;padding:14px 14px 22px;}
      .drp-tile{border:1px solid var(--drp-hair);border-radius:2px;background:transparent;padding:0;
        text-align:left;color:inherit;font:inherit;cursor:pointer;overflow:hidden;
        animation:drp-rise .35s ease both;}
      .drp-tile:hover{border-color:color-mix(in srgb,var(--drp-seal) 55%,transparent);}
      .drp-tileimg{width:100%;aspect-ratio:3/2;object-fit:cover;display:block;
        background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);}
      .drp-tilegap{width:100%;aspect-ratio:3/2;display:flex;align-items:center;justify-content:center;
        color:var(--dsw-alias-label-secondary);font-size:18px;
        background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);}
      .drp-tiletext{padding:7px 8px 8px;}
      .drp-tiletext b{display:block;font-size:12px;font-weight:700;line-height:1.4;
        font-family:ui-serif,'Songti SC',serif;}
      .drp-tiletext span{display:block;font-size:10px;letter-spacing:.06em;margin-top:2px;
        color:var(--dsw-alias-label-secondary);}
      @keyframes drp-rise{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:none}}
      .drp-clue{border:1px solid var(--drp-hair);border-left:2px solid
        color-mix(in srgb,var(--drp-seal) 45%,transparent);padding:11px 13px;margin-bottom:10px;
        border-radius:2px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 2.5%,transparent);}
      .drp-cluephoto{width:100%;height:auto;display:block;border:1px solid var(--drp-hair);
        border-radius:2px;margin-bottom:10px;}
      .drp-cluetitle{font-size:13px;font-weight:700;font-family:ui-serif,'Songti SC',serif;}
      .drp-cluetext{font-size:12px;line-height:1.8;color:var(--dsw-alias-label-secondary);margin-top:6px;}
      .drp-cluesrc{font-size:10px;letter-spacing:.12em;color:var(--dsw-alias-label-secondary);
        margin-top:8px;padding-top:6px;border-top:1px dashed var(--drp-hair);}
      .drp-placemain{flex:1 1 auto;min-width:0;}
      .drp-placename{display:block;font-size:13px;font-weight:700;
        font-family:ui-serif,'Songti SC',serif;}
      .drp-placehint{display:block;font-size:11px;color:var(--dsw-alias-label-secondary);
        margin-top:2px;line-height:1.5;}
      .drp-placestat{font-size:10px;letter-spacing:.08em;color:var(--dsw-alias-label-secondary);}
      /* 记录 = the interrogation as the player heard it. No verdicts, no timings. */
      .drp-logblock{padding:13px 16px 14px;border-bottom:1px solid var(--drp-hair);}
      .drp-log{display:flex;flex-direction:column;gap:9px;margin-top:8px;}
      .drp-logitem{font-size:12px;line-height:1.75;white-space:pre-wrap;word-break:break-word;
        padding-left:9px;}
      .drp-logitem.you{color:var(--dsw-alias-label-secondary);border-left:1px solid var(--drp-hair);}
      .drp-logitem.them{border-left:2px solid color-mix(in srgb,var(--drp-seal) 42%,transparent);
        font-family:ui-serif,'Songti SC',serif;}

      /* ---- the dossier: a page of paper on top of the room ---------------- */
      .drp-dossier{background:rgba(6,8,10,.46);-webkit-backdrop-filter:blur(7px) saturate(.92);
        backdrop-filter:blur(7px) saturate(.92);padding:10px;display:flex;}
      .drp-folder{position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;
        color:#2b251e;border-radius:2px;overflow:hidden;
        background:linear-gradient(178deg,#f2ebdc 0%,#ece3d1 52%,#e6dcc8 100%);
        box-shadow:0 26px 54px rgba(0,0,0,.58),0 1px 0 rgba(255,255,255,.45) inset,
          0 0 0 1px rgba(60,50,38,.18);}
      .drp-folder:before{content:'';position:absolute;inset:0;pointer-events:none;z-index:0;
        background-image:radial-gradient(circle at 1px 1px,rgba(60,50,38,.07) 1px,transparent 0);
        background-size:4px 4px;opacity:.9;}
      .drp-folder>*{position:relative;z-index:1;}
      .drp-filehead{flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:12px 14px 11px;
        border-bottom:1px solid rgba(60,50,38,.2);}
      .drp-fileseal{flex:0 0 auto;width:38px;height:38px;border:1.5px solid #a8342a;border-radius:3px;
        display:grid;place-items:center;color:#a8342a;font-family:ui-serif,'Songti SC',serif;
        font-size:11px;letter-spacing:.06em;line-height:1.1;transform:rotate(-3deg);opacity:.92;}
      .drp-filetitle{flex:1 1 auto;min-width:0;}
      .drp-filetitle h2{margin:0;font-size:15px;letter-spacing:.06em;color:#241f19;
        white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .drp-filetitle span{display:block;margin-top:2px;font-size:10px;letter-spacing:.1em;color:#6a5f4e;}
      .drp-fileclose{flex:0 0 auto;align-self:flex-start;appearance:none;border:0;background:transparent;
        color:#6a5f4e;font:inherit;font-size:11px;letter-spacing:.16em;padding:4px 2px 4px 8px;cursor:pointer;}
      .drp-fileclose:hover{color:#2b251e;}
      .drp-filetabs{flex:0 0 auto;display:flex;gap:4px;padding:8px 14px 0;}
      .drp-filetab{appearance:none;border:1px solid rgba(60,50,38,.22);border-bottom:0;
        border-radius:3px 3px 0 0;background:rgba(255,255,255,.22);color:#6a5f4e;
        font:inherit;font-size:11px;font-weight:600;letter-spacing:.16em;padding:6px 13px 5px;
        cursor:pointer;}
      .drp-filetab[data-on="1"]{background:#f7f1e4;color:#241f19;border-color:rgba(60,50,38,.3);
        box-shadow:0 -1px 0 rgba(255,255,255,.6) inset;}
      .drp-filebody{flex:1 1 auto;min-height:0;overflow-y:auto;scrollbar-width:thin;}
      .drp-filefoot{flex:0 0 auto;display:flex;justify-content:flex-end;padding:9px 14px;
        border-top:1px solid rgba(60,50,38,.2);background:rgba(60,50,38,.04);}
      .drp-stampbtn{appearance:none;border:1px solid #a8342a;background:transparent;color:#a8342a;
        font:inherit;font-size:11.5px;font-weight:700;letter-spacing:.16em;padding:6px 14px;
        border-radius:2px;cursor:pointer;transform:rotate(-.8deg);}
      .drp-stampbtn:hover{background:rgba(168,52,42,.09);}
      .drp-stampbtn:disabled{opacity:.4;cursor:default;background:transparent;}

      .drp-filegrid{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:14px 14px 20px;}
      .drp-print{position:relative;appearance:none;border:0;padding:5px 5px 0;text-align:left;
        background:#fbf6ea;box-shadow:0 3px 9px rgba(50,42,30,.22),0 0 0 1px rgba(60,50,38,.12);
        transform:rotate(-1.1deg);cursor:pointer;font:inherit;color:inherit;
        animation:drp-rise .35s ease both;}
      .drp-print:nth-child(2n){transform:rotate(.9deg);}
      .drp-print:nth-child(3n){transform:rotate(-.4deg);}
      .drp-print:before{content:'';position:absolute;left:50%;top:-6px;width:32px;height:12px;
        transform:translateX(-50%) rotate(-2deg);background:rgba(228,216,186,.9);
        box-shadow:0 1px 2px rgba(0,0,0,.12);}
      .drp-print:hover{transform:rotate(0deg) translateY(-2px);}
      .drp-print img{display:block;width:100%;aspect-ratio:3/2;object-fit:cover;}
      .drp-printgap{display:block;width:100%;aspect-ratio:3/2;background:rgba(60,50,38,.09);}
      .drp-printcap{display:block;padding:5px 2px 6px;font-family:ui-serif,'Songti SC',serif;
        font-size:10.5px;line-height:1.35;color:#4e4538;white-space:nowrap;overflow:hidden;
        text-overflow:ellipsis;}
      .drp-print.is-locked{cursor:default;background:#efe7d6;
        box-shadow:0 2px 6px rgba(50,42,30,.12);border:1px dashed rgba(60,50,38,.3);}
      .drp-print.is-locked:before{display:none;}
      .drp-print.is-locked:hover{transform:rotate(-1.1deg);}
      .drp-printlock{display:flex;align-items:center;justify-content:center;width:100%;
        aspect-ratio:3/2;font-family:ui-serif,'Songti SC',serif;font-size:24px;
        color:rgba(60,50,38,.22);
        background:repeating-linear-gradient(45deg,rgba(60,50,38,.055) 0 5px,transparent 5px 10px);}
      .drp-printcap.locked{color:rgba(60,50,38,.42);letter-spacing:.18em;}
      .drp-filehint{padding:12px 15px 0;font-size:10.5px;line-height:1.7;color:#6a5f4e;
        font-family:ui-serif,'Songti SC',serif;}
      .drp-placerow{display:flex;align-items:center;gap:10px;width:100%;border:0;
        border-bottom:1px dashed rgba(60,50,38,.24);background:transparent;color:inherit;font:inherit;
        padding:12px 15px;text-align:left;cursor:pointer;}
      .drp-placerow:hover{background:rgba(60,50,38,.05);}
      .drp-placerowmain{flex:1 1 auto;min-width:0;}
      .drp-placename{display:block;font-size:12.5px;font-weight:700;letter-spacing:.04em;
        font-family:ui-serif,'Songti SC',serif;}
      .drp-placehint{display:block;font-size:10.5px;color:#6a5f4e;margin-top:2px;line-height:1.5;}
      .drp-placestamp{flex:0 0 auto;font-size:9.5px;letter-spacing:.12em;color:#a8342a;
        border:1px solid rgba(168,52,42,.5);border-radius:2px;padding:1px 5px;transform:rotate(-2deg);}
      .drp-placestamp[data-done="0"]{color:#6a5f4e;border-color:rgba(60,50,38,.3);}
      .drp-inlog{padding:13px 15px 14px;border-bottom:1px dashed rgba(60,50,38,.24);}
      .drp-inlogname{font-size:10px;letter-spacing:.16em;color:#6a5f4e;}
      .drp-inlogline{font-size:12px;line-height:1.75;white-space:pre-wrap;word-break:break-word;
        padding-left:9px;margin-top:8px;}
      .drp-inlogline.you{color:#6a5f4e;border-left:1px solid rgba(60,50,38,.24);}
      .drp-inlogline.them{border-left:2px solid rgba(168,52,42,.5);
        font-family:ui-serif,'Songti SC',serif;}
      .drp-fileempty{padding:34px 22px;text-align:center;font-size:11.5px;line-height:1.9;
        color:#6a5f4e;font-family:ui-serif,'Songti SC',serif;}
      /* ---- the save drawer: paper slips inside the same folder ----------- */
      .drp-savepaper{padding:13px 13px 16px;}
      .drp-casecard{display:flex;flex-direction:column;gap:3px;width:100%;text-align:left;margin-bottom:10px;
        border:1px solid rgba(60,50,38,.22);border-radius:2px;background:#fbf6ea;padding:11px 12px 10px;
        box-shadow:0 2px 7px rgba(50,42,30,.14);color:inherit;font:inherit;cursor:pointer;}
      .drp-casecard:hover{background:#f6efe0;}
      .drp-casecard[data-on="1"]{border-color:rgba(168,52,42,.5);
        box-shadow:0 2px 7px rgba(50,42,30,.14),0 0 0 1px rgba(168,52,42,.18) inset;}
      .drp-casecard:disabled{cursor:default;opacity:.62;}
      .drp-casecard:disabled:hover{background:#fbf6ea;}
      .drp-casecardep{font-size:9.5px;letter-spacing:.2em;color:#a8342a;}
      .drp-casecardtitle{font-size:13.5px;letter-spacing:.04em;color:#241f19;}
      .drp-casecardsub{font-size:10.5px;line-height:1.55;color:#6a5f4e;}
      .drp-casecardtag{font-size:9.5px;letter-spacing:.1em;color:#8a7d68;margin-top:2px;}
      .drp-savecard{position:relative;display:flex;align-items:stretch;margin-bottom:10px;
        border:1px solid rgba(60,50,38,.22);border-radius:2px;background:#fbf6ea;
        box-shadow:0 2px 7px rgba(50,42,30,.14);}
      .drp-savecard[data-current="1"]{border-color:rgba(168,52,42,.5);
        box-shadow:0 2px 7px rgba(50,42,30,.14),0 0 0 1px rgba(168,52,42,.18) inset;}
      .drp-saveopen{flex:1 1 auto;min-width:0;display:block;text-align:left;border:0;
        background:transparent;color:inherit;font:inherit;padding:11px 12px 12px;cursor:pointer;}
      .drp-saveopen:hover{background:rgba(60,50,38,.05);}
      .drp-saveopen:disabled{cursor:default;}
      .drp-saveopen:disabled:hover{background:transparent;}
      .drp-savetitle{display:flex;align-items:center;gap:8px;font-size:14px;letter-spacing:.06em;color:#241f19;}
      .drp-savetag{font-style:normal;font-size:9.5px;font-weight:400;letter-spacing:.12em;color:#a8342a;
        border:1px solid rgba(168,52,42,.5);border-radius:2px;padding:1px 5px;transform:rotate(-2deg);}
      .drp-savemeta{display:block;margin-top:4px;font-size:11px;letter-spacing:.03em;color:#5a5044;}
      .drp-savetime{display:block;margin-top:2px;font-size:10px;letter-spacing:.02em;color:#8a7d68;}
      .drp-saveacts{flex:0 0 auto;display:flex;align-items:center;padding-right:7px;}
      .drp-savedel{appearance:none;border:0;background:transparent;color:#8a7d68;font:inherit;font-size:10px;
        letter-spacing:.06em;padding:5px 6px;border-radius:2px;cursor:pointer;}
      .drp-savedel:hover{background:rgba(60,50,38,.07);color:#a8342a;}
      .drp-savedel:disabled{opacity:.4;cursor:default;}
      .drp-saveempty{padding:26px 16px;text-align:center;font-size:11.5px;line-height:1.9;
        color:#6a5f4e;font-family:ui-serif,'Songti SC',serif;}
      .drp-savefoot{justify-content:space-between;align-items:center;gap:10px;}
      .drp-savehint{flex:1 1 auto;min-width:0;font-size:10px;line-height:1.5;letter-spacing:.03em;color:#8a7d68;}
      /* ---- timeline board: one axis, claims above facts ------------------- */
      .drp-timeline{padding:14px 14px 22px;}
      .drp-tllegend{display:flex;gap:12px;align-items:center;padding:0 2px 12px;
        font-size:10px;letter-spacing:.14em;color:#6a5f4e;}
      .drp-tlkey{display:inline-flex;align-items:center;gap:5px;}
      .drp-tlkey:before{content:'';width:6px;height:6px;border-radius:50%;}
      .drp-tlkey[data-kind="claim"]:before{background:transparent;border:1px solid #6a5f4e;}
      .drp-tlkey[data-kind="fact"]:before{background:#a8342a;}
      .drp-tlkey[data-kind="event"]:before{background:#2b251e;}
      .drp-tlrow{display:grid;grid-template-columns:46px 12px 1fr;column-gap:6px;}
      .drp-tltime{font-family:ui-monospace,'SFMono-Regular',Consolas,monospace;font-size:10px;
        letter-spacing:.02em;color:#6a5f4e;text-align:right;padding-top:4px;white-space:nowrap;}
      .drp-tlaxis{position:relative;display:flex;justify-content:center;}
      .drp-tlaxis:before{content:'';position:absolute;top:0;bottom:0;width:1px;background:rgba(60,50,38,.25);}
      .drp-tlrows .drp-tlrow:first-child .drp-tlaxis:before{top:9px;}
      .drp-tlrows .drp-tlrow:last-child .drp-tlaxis:before{bottom:calc(100% - 11px);}
      .drp-tlaxis:after{content:'';position:relative;margin-top:5px;width:7px;height:7px;border-radius:50%;
        background:#2b251e;box-shadow:0 0 0 2px #f7f1e4;z-index:1;}
      .drp-tlrow[data-kind="claim"] .drp-tlaxis:after{background:#f7f1e4;border:1px solid #6a5f4e;}
      .drp-tlrow[data-kind="fact"] .drp-tlaxis:after{background:#a8342a;}
      .drp-tlbody{padding:0 0 14px;}
      .drp-tlwho{display:block;font-size:10px;letter-spacing:.14em;color:#6a5f4e;margin-bottom:2px;}
      .drp-tlwho[data-kind="fact"]{color:#a8342a;}
      .drp-tltext{display:block;font-family:ui-serif,'Songti SC',serif;font-size:12px;line-height:1.7;
        color:#2b251e;white-space:pre-wrap;word-break:break-word;}
      .drp-tlrow[data-kind="claim"] .drp-tltext{font-style:italic;color:#463c2e;}
      .drp-printsheet{position:absolute;inset:0;z-index:3;background:rgba(6,8,10,.5);
        -webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);padding:22px 18px;
        display:flex;align-items:center;justify-content:center;}
      .drp-printsheet .drp-print{max-width:100%;transform:rotate(-.7deg);animation:drp-rise .26s ease both;}
      .drp-printnote{font-family:ui-serif,'Songti SC',serif;font-size:11.5px;line-height:1.8;
        color:#3b3327;padding:7px 3px 9px;display:block;white-space:pre-wrap;}
      /* The paper is always light, so anything reused inside it must go back to
         ink instead of the theme's label colour (which flips in dark mode). */
      .drp-folder .drp-kicker{color:#6a5f4e;}
      .drp-folder .drp-body,.drp-folder .drp-ending-body,.drp-folder .drp-ending-title{color:#3b3327;}
      .drp-folder .drp-quote{color:#5a5044;border-left-color:#a8342a;}
      .drp-folder .drp-tl,.drp-folder .drp-tl li:before{color:#6a5f4e;border-color:#6a5f4e;}
      .drp-folder .drp-sealbig{color:#a8342a;border-color:#a8342a;}
      .drp-folder .drp-rule{border-top-color:rgba(60,50,38,.24);}
      .drp-empty{padding:30px 20px;text-align:center;font-size:12px;line-height:1.9;
        color:var(--dsw-alias-label-secondary);font-family:ui-serif,'Songti SC',serif;}

      /* ---- talk ----------------------------------------------------------- */
      .drp-talk{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;}
      .drp-evidence{flex:0 0 auto;display:flex;align-items:center;gap:8px;overflow-x:auto;
        padding:9px 14px 10px;border-bottom:1px solid var(--drp-hair);scrollbar-width:none;}
      .drp-evidence::-webkit-scrollbar{display:none;}
      .drp-evlabel{flex:0 0 auto;font-size:10px;letter-spacing:.18em;color:var(--drp-seal);
        border:1px solid color-mix(in srgb,var(--drp-seal) 45%,transparent);border-radius:2px;
        padding:1px 5px;}
      .drp-evthumb{flex:0 0 auto;width:86px;border:0;background:transparent;padding:0;cursor:pointer;
        text-align:left;color:inherit;font:inherit;}
      .drp-evthumb img,.drp-evthumbgap{display:block;width:86px;height:56px;object-fit:cover;
        border-radius:2px;border:1px solid var(--drp-hair);
        background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);}
      .drp-evthumbgap{align-items:center;justify-content:center;font-size:16px;
        color:var(--dsw-alias-label-secondary);}
      .drp-evcap{display:block;margin-top:3px;font-size:10px;line-height:1.3;
        color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .drp-evthumb:hover .drp-evcap{color:var(--dsw-alias-label-primary);}
      .drp-evevidence{position:absolute;inset:0;z-index:8;display:flex;align-items:center;
        justify-content:center;padding:20px 16px;background:rgba(6,8,10,.74);
        -webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);}
      .drp-evevcard{width:100%;max-height:100%;overflow-y:auto;background:#f7f1e4;color:#2b251e;
        padding:8px 8px 13px;box-shadow:0 20px 44px rgba(0,0,0,.62);}
      .drp-evevcard img{display:block;width:100%;height:auto;}
      .drp-evevtitle{font-family:ui-serif,'Songti SC',serif;font-size:13px;font-weight:700;
        margin:9px 4px 5px;}
      .drp-evevtext{font-family:ui-serif,'Songti SC',serif;font-size:11.5px;line-height:1.8;
        color:#3b3327;margin:0 4px;}
      /* ---- notebook: ruled paper, brush-ish handwriting ------------------- */
      .drp-notebook{background:#f5eedd;color:#2f2a22;
        background-image:repeating-linear-gradient(180deg,transparent 0 27px,rgba(84,70,50,.17) 27px 28px);
        background-position:0 12px;}
      .drp-notepage{position:relative;padding:14px 16px 30px 18px;}
      .drp-notepage:before{content:'';position:absolute;left:11px;top:0;bottom:0;width:1px;
        background:rgba(168,52,42,.32);}
      .drp-noteitem{position:relative;padding:6px 0 8px 16px;
        font-family:'KaiTi','STKaiti','Kaiti SC','楷体',ui-serif,serif;
        font-size:15px;line-height:28px;color:#2f2a22;white-space:pre-wrap;word-break:break-word;
        border-bottom:1px solid rgba(84,70,50,.1);}
      .drp-notemeta{display:flex;align-items:center;gap:8px;margin-top:2px;
        font-family:ui-sans-serif,system-ui,'PingFang SC',sans-serif;
        font-size:10px;line-height:1.4;letter-spacing:.06em;color:#7a6c56;}
      .drp-notedel{margin-left:auto;appearance:none;border:0;background:transparent;
        color:#8a7a60;font:inherit;font-size:10px;letter-spacing:.08em;padding:2px 4px;
        cursor:pointer;border-radius:2px;}
      .drp-notedel:hover{background:rgba(60,50,38,.08);color:#a8342a;}
      .drp-turnnote{appearance:none;border:1px solid var(--drp-hair);background:transparent;
        color:var(--dsw-alias-label-secondary);font:inherit;font-size:10px;letter-spacing:.1em;
        padding:1px 5px;border-radius:2px;cursor:pointer;margin-left:auto;}
      .drp-turnnote:hover{color:var(--drp-seal);
        border-color:color-mix(in srgb,var(--drp-seal) 50%,transparent);}
      .drp-turnaction{font-size:10.5px;line-height:1.6;font-style:italic;letter-spacing:.02em;
        color:var(--dsw-alias-label-secondary);margin-bottom:5px;}
      .drp-talkhead{display:flex;gap:12px;align-items:flex-start;flex:0 0 auto;padding:11px 14px 12px;
        border-bottom:1px solid var(--drp-hair);}
      .drp-talkinfo{flex:1 1 auto;min-width:0;}
      .drp-talkname{font-size:13px;font-weight:700;font-family:ui-serif,'Songti SC',serif;}
      .drp-talkrole{font-size:10px;letter-spacing:.1em;color:var(--dsw-alias-label-secondary);
        margin:2px 0 0 33px;}
      .drp-talkscene{font-size:11px;font-style:italic;line-height:1.65;
        color:var(--dsw-alias-label-secondary);margin:7px 0 0 33px;}
      .drp-talkpic{width:84px;height:112px;flex:0 0 auto;overflow:hidden;border:1px solid var(--drp-hair);
        border-radius:2px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);}
      .drp-talkpic img{width:100%;height:100%;object-fit:cover;object-position:50% 24%;display:block;}
      .drp-chat{flex:1 1 auto;min-height:0;overflow-y:auto;padding:16px;scrollbar-width:thin;}
      .drp-turn{margin-bottom:16px;animation:drp-rise .32s ease both;}
      .drp-turn.you{padding-left:26px;text-align:right;padding-right:11px;
        border-right:2px solid color-mix(in srgb,var(--dsw-alias-label-secondary) 45%,transparent);}
      .drp-turn.them{padding-right:14px;padding-left:11px;
        border-left:2px solid color-mix(in srgb,var(--drp-seal) 55%,transparent);}
      .drp-turnhead{display:flex;align-items:center;justify-content:space-between;gap:8px;
        font-size:11px;letter-spacing:.2em;color:var(--dsw-alias-label-secondary);
        margin-bottom:5px;text-transform:uppercase;}
      .drp-turn.them .drp-turntext{font-family:ui-serif,'Songti SC','Noto Serif SC',serif;
        font-size:13px;line-height:1.85;white-space:pre-wrap;word-break:break-word;}
      .drp-turn.you .drp-turntext{font-size:13px;line-height:1.75;white-space:pre-wrap;
        word-break:break-word;}
      .drp-stamp{display:inline-block;margin-top:8px;font-size:11px;letter-spacing:.14em;
        color:var(--drp-seal);border:1px solid color-mix(in srgb,var(--drp-seal) 42%,transparent);
        border-radius:2px;padding:1px 5px;transform:rotate(-1.4deg);}
      .drp-compose{border-top:1px solid var(--drp-hair);padding:10px 14px 12px;flex:0 0 auto;}
      .drp-chips{display:flex;gap:6px;overflow-x:auto;padding-bottom:8px;scrollbar-width:none;}
      .drp-chips::-webkit-scrollbar{display:none;}
      .drp-chip{flex:0 0 auto;border:1px solid var(--drp-hair);background:transparent;
        color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;border-radius:2px;
        padding:3px 8px;cursor:pointer;white-space:nowrap;}
      .drp-chip:hover{color:var(--dsw-alias-label-primary);
        border-color:color-mix(in srgb,var(--drp-seal) 45%,transparent);}
      .drp-inputrow{display:flex;gap:8px;align-items:flex-end;}
      .drp-input{flex:1 1 auto;min-height:42px;max-height:120px;resize:none;outline:none;
        border:1px solid color-mix(in srgb,var(--dsw-alias-label-primary) 20%,transparent);
        border-radius:3px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 3%,transparent);
        color:inherit;font-family:ui-serif,'Songti SC',serif;font-size:13px;line-height:1.65;padding:8px 10px;}
      .drp-input:focus{border-color:var(--drp-seal);}
      .drp-send{flex:0 0 auto;height:38px;min-width:44px;border-radius:3px;border:1px solid var(--drp-seal);
        background:transparent;color:var(--drp-seal);font:inherit;font-size:12px;font-weight:700;
        letter-spacing:.1em;cursor:pointer;}
      .drp-send:hover{background:color-mix(in srgb,var(--drp-seal) 10%,transparent);}
      .drp-send:disabled{opacity:.35;cursor:default;background:transparent;}
      .drp-hint{margin-top:6px;text-align:right;font-size:10px;letter-spacing:.04em;
        color:var(--dsw-alias-label-secondary);}

      /* ---- forms / ending -------------------------------------------------- */
      .drp-field{margin-bottom:13px;}
      .drp-label{display:block;font-size:10px;letter-spacing:.2em;color:var(--dsw-alias-label-secondary);
        margin-bottom:5px;text-transform:uppercase;}
      .drp-select,.drp-textarea{width:100%;border:1px solid color-mix(in srgb,var(--dsw-alias-label-primary) 20%,transparent);
        border-radius:3px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 3%,transparent);
        color:inherit;font-family:inherit;font-size:13px;padding:8px 10px;outline:none;}
      .drp-textarea{min-height:70px;resize:vertical;line-height:1.65;
        font-family:ui-serif,'Songti SC',serif;}
      .drp-foot{display:flex;gap:8px;justify-content:flex-end;padding:10px 14px;
        border-top:1px solid var(--drp-hair);flex:0 0 auto;}
      .drp-ending{position:relative;padding:24px 18px 26px;}
      .drp-sealbig{position:absolute;right:16px;top:18px;width:72px;height:72px;border:2px solid var(--drp-seal);
        border-radius:4px;display:grid;place-items:center;color:var(--drp-seal);font-size:18px;
        letter-spacing:.1em;font-family:ui-serif,'Songti SC',serif;transform:rotate(-8deg);opacity:.88;
        animation:drp-stamp .55s cubic-bezier(.2,.8,.2,1) both;}
      @keyframes drp-stamp{from{opacity:0;transform:rotate(-8deg) scale(1.7)}to{opacity:.88;transform:rotate(-8deg) scale(1)}}
      .drp-ending-title{font-size:24px;margin:10px 0 16px;letter-spacing:.04em;}
      .drp-ending-body{font-size:13px;line-height:1.95;white-space:pre-wrap;
        font-family:ui-serif,'Songti SC','Noto Serif SC',serif;}
      .drp-tl{list-style:none;margin:12px 0 0;padding:0;font-size:12px;line-height:1.95;
        color:var(--dsw-alias-label-secondary);}
      .drp-tl li{position:relative;padding-left:14px;}
      .drp-tl li:before{content:'';position:absolute;left:0;top:9px;width:4px;height:4px;
        border:1px solid var(--dsw-alias-label-secondary);transform:rotate(45deg);opacity:.7;}

      /* ---- the epilogue cutscene (last case only) -------------------------- */
      .drp-cutscene{position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;
        background:radial-gradient(120% 90% at 50% 10%,#161a20 0%,#090b0e 55%,#040506 100%);
        color:#f3eee5;animation:drp-fadein .5s ease both;font-family:ui-sans-serif,system-ui,'PingFang SC','Microsoft YaHei',sans-serif;}
      .drp-cutbar{display:flex;align-items:center;gap:9px;padding:12px 16px;
        border-bottom:1px solid rgba(243,238,229,.12);flex:0 0 auto;}
      .drp-cutno{font-size:10.5px;letter-spacing:.14em;color:rgba(243,238,229,.55);font-variant-numeric:tabular-nums;}
      .drp-cutname{font-size:13px;letter-spacing:.08em;margin-right:auto;color:rgba(243,238,229,.9);}
      .drp-cutbtn{appearance:none;border:1px solid rgba(243,238,229,.25);background:transparent;color:rgba(243,238,229,.8);
        font:inherit;font-size:11px;letter-spacing:.08em;padding:5px 10px;border-radius:2px;cursor:pointer;}
      .drp-cutbtn:hover{border-color:rgba(243,238,229,.5);color:#f3eee5;}
      .drp-cutstage{flex:1 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;justify-content:center;
        padding:26px 26px 18px;cursor:pointer;scrollbar-width:thin;}
      .drp-cutslide{animation:drp-cutin .7s cubic-bezier(.2,.7,.2,1) both;max-width:470px;}
      @keyframes drp-cutin{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
      @keyframes drp-fadein{from{opacity:0}to{opacity:1}}
      .drp-cutart{position:relative;margin:0 0 18px;border:1px solid rgba(243,238,229,.16);border-radius:2px;
        overflow:hidden;background:#05070a;box-shadow:0 18px 40px rgba(0,0,0,.45);}
      .drp-cutart img{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;object-position:center 34%;
        filter:saturate(.9) contrast(1.02);animation:drp-cutzoom 14s ease-out both;}
      .drp-cutart:after{content:'';position:absolute;inset:0;pointer-events:none;
        box-shadow:inset 0 0 70px rgba(0,0,0,.55),inset 0 -30px 40px rgba(0,0,0,.28);}
      @keyframes drp-cutzoom{from{transform:scale(1.06)}to{transform:scale(1)}}
      .drp-cutseries{font-size:10px;letter-spacing:.28em;color:rgba(243,238,229,.5);margin-bottom:14px;}
      .drp-cutk{font-size:11px;letter-spacing:.22em;color:#f0c07a;margin-bottom:10px;}
      .drp-cutt{margin:0 0 16px;font-size:25px;line-height:1.35;letter-spacing:.04em;}
      .drp-cuttx{font-size:13px;line-height:1.95;color:rgba(243,238,229,.86);}
      .drp-cuttx p{margin:0 0 12px;}
      .drp-cutfoot{display:flex;align-items:center;gap:10px;justify-content:space-between;
        padding:10px 16px 14px;border-top:1px solid rgba(243,238,229,.12);flex:0 0 auto;}
      .drp-cutdots{display:flex;align-items:center;gap:6px;}
      .drp-cutdot{width:7px;height:7px;padding:0;border-radius:50%;border:1px solid rgba(243,238,229,.4);
        background:transparent;cursor:pointer;}
      .drp-cutdot[data-done="1"]{background:rgba(243,238,229,.45);border-color:transparent;}
      .drp-cutdot[data-on="1"]{background:#f0c07a;border-color:#f0c07a;}
      .drp-cutfoot .drp-btn{border-color:rgba(243,238,229,.3);color:#f3eee5;}
      .drp-cutfoot .drp-btn:hover{background:rgba(243,238,229,.08);}
      .drp-cutfoot .drp-btn.primary{background:#b03a2e;border-color:#b03a2e;color:#fdf8f3;}

      @media (prefers-reduced-motion: reduce){
        .drp-rain i,.drp-turn,.drp-clue,.drp-tile,.drp-sheet,.drp-sealbig,.drp-dots i,
        .drp-cutscene,.drp-cutslide,.drp-cutart img{animation:none!important;}
      }
    `;

    const DROPS = Array.from({ length: 26 }, (_, index) => ({
      left: ((index * 37) % 97) + 1,
      delay: ((index * 13) % 19) / 10,
      duration: 1.05 + ((index * 7) % 9) / 10,
      height: 26 + ((index * 11) % 34),
    }));

    function Style() {
      return h('style', { dangerouslySetInnerHTML: { __html: CSS } });
    }

    function Rain() {
      return h(
        'div',
        { className: 'drp-rain', 'aria-hidden': true },
        DROPS.map((drop, index) =>
          h('i', {
            key: index,
            style: {
              left: `${drop.left}%`,
              height: `${drop.height}px`,
              animationDelay: `${drop.delay}s`,
              animationDuration: `${drop.duration}s`,
            },
          }),
        ),
      );
    }

    /** Fallback for a missing player portrait: a lit bust silhouette. */
    function MagIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, fill: 'none', 'aria-hidden': true },
        h('circle', { cx: 7, cy: 7, r: 4.6, stroke: 'currentColor', strokeWidth: 1.4 }),
        h('path', { d: 'M10.4 10.4L14 14', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }));
    }

    function SealIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, fill: 'none', 'aria-hidden': true },
        h('rect', { x: 2.4, y: 2.4, width: 11.2, height: 11.2, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', { d: 'M5.2 8.3l2 2 3.6-4.1', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }));
    }

    function DiceIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, fill: 'none', 'aria-hidden': true },
        h('rect', { x: 1.6, y: 1.6, width: 6.8, height: 6.8, rx: 1.4, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('rect', { x: 7.6, y: 7.6, width: 6.8, height: 6.8, rx: 1.4, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('circle', { cx: 5, cy: 5, r: 0.9, fill: 'currentColor' }),
        h('circle', { cx: 11, cy: 9.6, r: 0.9, fill: 'currentColor' }),
        h('circle', { cx: 9.6, cy: 12.4, r: 0.9, fill: 'currentColor' }));
    }

    function MeGlyph() {
      return h(
        'svg',
        { viewBox: '0 0 40 50', preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': true,
          style: { width: '100%', height: '100%', display: 'block' } },
        h('rect', { width: 40, height: 50, fill: '#161a1e' }),
        h('circle', { cx: 20, cy: 17, r: 7.4, fill: '#8d8478' }),
        h('path', { d: 'M5.5 50c0-8.4 6.6-13.4 14.5-13.4S34.5 41.6 34.5 50z', fill: '#7d7569' }),
      );
    }

    /* --------------------------------------------------------------- the game */

    function useGame(sid) {
      const [state, setState] = useState(null);
      const [error, setError] = useState(null);
      const [loading, setLoading] = useState(true);

      const refresh = useCallback(async () => {
        if (!sid) {
          setState(null);
          setLoading(false);
          return null;
        }
        try {
          const next = await readState(sid);
          setState(next);
          setError(null);
          return next;
        } catch (err) {
          setError((err && err.message) || String(err));
          return null;
        } finally {
          setLoading(false);
        }
      }, [sid]);

      // A different conversation is a different game: drop the old view first,
      // so switching sessions never shows the previous case for a moment.
      useEffect(() => {
        setState(null);
        setLoading(true);
        void refresh();
      }, [refresh]);

      const runActive = Boolean(state && state.run && state.run.active);
      useEffect(() => {
        const tick = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          void refresh();
        };
        const timer = setInterval(() => {
          tick();
        }, runActive ? POLL_MS : IDLE_POLL_MS);
        return () => clearInterval(timer);
      }, [runActive, refresh]);

      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onFocus = () => {
          void refresh();
        };
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
      }, [refresh]);

      return { state, error, setError, loading, refresh };
    }

    /* --------------------------------------------------------------- components */

    function phaseText(run, characters, waiting) {
      if (!run) return '';
      if (run.kind === 'search') return COPY.search_running[0];
      if (run.kind === 'confront') return '他听完你的话';
      const who = (characters || []).find((entry) => entry.id === run.characterId);
      const name = who ? who.name : '他';
      // Nothing here names the pipeline: the player is watching a person decide
      // what to say, not a reviewer agent at work.
      if (run.phase === 'answer') return waiting || `${name}正在斟酌措辞`;
      if (run.phase === 'audit') return `${name}${COPY.phase.audit}`;
      if (run.phase === 'revise') return `${name}${COPY.phase.revise}`;
      return `${name}${COPY.phase.gate}`;
    }

    function Scene({ state, onStart, onOpenCasebook, onOpenNotebook, onOpenMenu, onOpenCharacter, onOpenMe, onSearch, onAccuse, onHunt, onDice, onCasePick, busy, menuOpen, waiting, recent, pending, onGoTo }) {
      const data = state.case;
      // The panel passes the callout explicitly; falling back to the state keeps
      // the component usable on its own (and in the render harness).
      const callout = pending || state.pending || null;
      const backdrop = data.sceneImage || data.cover || null;
      const talks = state.talks || {};
      const progress = state.progress || { cluesFound: 0, cluesTotal: 0, asked: 0 };
      const run = state.run;

      return h(
        'div',
        { className: 'drp-scene' },
        backdrop ? h('img', { className: 'drp-scenebg', src: backdrop, alt: '' }) : null,
        h(Rain),
        h('div', { className: 'drp-scenegrad' }),

        state.started
          ? h(
              'div',
              { className: 'drp-corner tl' },
              data.caseFileImage
                ? h(
                    'button',
                    { type: 'button', className: 'drp-filebtn', onClick: onOpenCasebook, title: COPY.casebook },
                    h('img', { className: 'drp-filepic', src: data.caseFileImage, alt: '', decoding: 'async' }),
                    h('span', { className: 'drp-filecap' }, COPY.casebook),
                    progress.cluesFound ? h('span', { className: 'drp-badge' }, String(progress.cluesFound)) : null,
                  )
                : h(
                    'button',
                    { type: 'button', className: 'drp-glass', onClick: onOpenCasebook, title: COPY.casebook },
                    h('span', null, COPY.casebook),
                    progress.cluesFound ? h('span', { className: 'drp-badge' }, String(progress.cluesFound)) : null,
                  ),
              data.notebookImage
                ? h(
                    'button',
                    { type: 'button', className: 'drp-filebtn nb', onClick: onOpenNotebook, title: COPY.notebook },
                    h('img', { className: 'drp-filepic', src: data.notebookImage, alt: '', decoding: 'async' }),
                    h('span', { className: 'drp-filecap' }, COPY.notebook),
                    (state.notes || []).length
                      ? h('span', { className: 'drp-badge' }, String((state.notes || []).length))
                      : null,
                  )
                : h(
                    'button',
                    { type: 'button', className: 'drp-glass', onClick: onOpenNotebook, title: COPY.notebook },
                    h('span', null, COPY.notebook),
                    (state.notes || []).length
                      ? h('span', { className: 'drp-badge' }, String((state.notes || []).length))
                      : null,
                  ),
            )
          : null,
        state.started
          ? h(
              'div',
              { className: 'drp-corner tr' },
              h('span', {
                className: 'drp-clock',
                'data-low': state.clock >= ((state.dawn || 420) - 105) ? '1' : '0',
                title: `天亮 ${state.clock >= (state.dawn || 420) ? '已到' : '前'}`,
              }, state.clockLabel || '22:30'),
              h('button', { type: 'button', className: 'drp-glass', onClick: onOpenMenu, title: COPY.menu },
                menuOpen ? '×' : '⋯'),
            )
          : null,

        state.started
          ? h(
              'div',
              { className: 'drp-cast' },
              (state.characters || []).map((character) => {
                const turns = talks[character.id] || [];
                const asked = turns.filter((turn) => turn.role === 'player').length;
                const revealed = new Set();
                for (const turn of turns) for (const id of turn.clueIds || []) revealed.add(id);
                return h(
                  'button',
                  {
                    type: 'button',
                    className: 'drp-castitem',
                    key: character.id,
                    'data-asked': asked ? '1' : '0',
                    onClick: () => onOpenCharacter(character.id),
                  },
                  h(
                    'span',
                    { className: 'drp-castpic' },
                    character.portrait
                      ? h('img', { src: character.portrait, alt: '', loading: 'lazy', decoding: 'async' })
                      : h('span', { className: 'drp-glyph' }, character.glyph || '·'),
                    asked ? h('span', { className: 'drp-castmark' }, '已问') : null,
                    revealed.size ? h('span', { className: 'drp-castdot' }) : null,
                    callout && callout.characterId === character.id
                      ? h('span', { className: 'drp-castcall' }, '找你')
                      : recent && recent.characterId === character.id
                        ? h('span', { className: 'drp-castfresh' }, '新')
                        : null,
                  ),
                  h('span', { className: 'drp-castname' }, character.name),
                  h('span', { className: 'drp-castrole' }, character.role),
                );
              }),
            )
          : null,

        run
          ? h('div', { className: 'drp-running', role: 'status', 'aria-live': 'polite' },
              h('span', null,
                phaseText(run, state.characters, waiting),
                h('span', { className: 'drp-dots' }, h('i'), h('i'), h('i')),
              ),
            )
          : null,

        callout
          ? h('div', { className: 'drp-callout', role: 'status', 'aria-live': 'polite' },
              h('em', null, '有人找你'),
              h('span', null, callout.hint),
              h('button', { type: 'button', className: 'drp-callgo', onClick: () => onGoTo(callout.characterId) },
                '过去'),
            )
          : null,

        state.started && !state.finished
          ? h('div', { className: 'drp-actions2' },
              state.hunt
                ? h('button', {
                    type: 'button',
                    className: 'drp-act hunt',
                    onClick: onHunt,
                    disabled: Boolean(run) || busy,
                    title: COPY.hunt,
                  }, h(MagIcon), COPY.hunt)
                : null,
              state.dice
                ? h('button', {
                    type: 'button',
                    className: 'drp-act dice',
                    onClick: onDice,
                    disabled: Boolean(run) || busy,
                    title: COPY.dice,
                  }, h(DiceIcon), COPY.dice)
                : null,
              h('button', {
                type: 'button',
                className: 'drp-act search',
                onClick: onSearch,
                disabled: Boolean(run) || busy,
                title: COPY.search,
              }, h(MagIcon), COPY.search),
              h('button', {
                type: 'button',
                className: 'drp-act accuse',
                onClick: onAccuse,
                disabled: Boolean(run) || busy,
                title: COPY.accuse,
              }, h(SealIcon), COPY.accuse),
            )
          : null,

        state.started
          ? h('div', { className: 'drp-status' }, COPY.progress(progress.cluesFound, progress.cluesTotal, progress.asked))
          : null,

        state.started
          ? h(
              'button',
              { type: 'button', className: 'drp-me', onClick: onOpenMe, title: COPY.your_brief },
              data.playerPortrait
                ? h('img', { className: 'drp-mecut', src: data.playerPortrait, alt: '', loading: 'lazy', decoding: 'async' })
                : h('span', { className: 'drp-mepic' }, h(MeGlyph)),
              h('span', { className: 'drp-mename' }, COPY.you),
            )
          : null,

        !state.started
          ? h(
              'div',
              { className: 'drp-intro' },
              h('div', { className: 'drp-kicker' }, COPY.intro_kicker),
              (state.cases || []).length > 1
                ? h('div', { className: 'drp-casepick' },
                    state.cases.map((entry) => {
                      const on = state.case.id === entry.id;
                      return h('button', {
                        type: 'button',
                        key: entry.id,
                        className: 'drp-casebtn',
                        'data-on': on ? '1' : '0',
                        'data-locked': entry.unlocked ? '0' : '1',
                        disabled: busy || (!entry.unlocked && !on),
                        title: entry.unlocked ? entry.title : '解开前一段后开启',
                        onClick: () => { if (!on) onCasePick(entry.id); },
                      }, entry.episode || entry.title);
                    }),
                  )
                : null,
              h('h1', { className: 'drp-serif' }, data.title),
              h('p', null, data.subtitle),
              h('button', { type: 'button', className: 'drp-start', disabled: busy, onClick: onStart },
                busy ? COPY.loading : COPY.start),
            )
          : null,
      );
    }

    function ProfileSheet({ state, character, onClose, onTalk, busy }) {
      const turns = (state.talks || {})[character.id] || [];
      const asked = turns.filter((turn) => turn.role === 'player').length;
      const revealed = new Set();
      for (const turn of turns) for (const id of turn.clueIds || []) revealed.add(id);

      return h(
        'div',
        { className: 'drp-sheet' },
        h('div', { className: 'drp-sheetbody' },
          h('div', { className: 'drp-profile' },
            h('div', { className: 'drp-profilepic' },
              character.portrait
                ? h('img', { src: character.portrait, alt: '', loading: 'eager' })
                : h('div', { style: { padding: '40px 20px', fontSize: 44, textAlign: 'center' } }, character.glyph || '·'),
              h('div', { className: 'drp-profiletitle' },
                h('h2', null, character.name),
                h('span', null, character.role),
              ),
            ),
            h('div', { className: 'drp-pad' },
              character.scene ? h('div', { className: 'drp-quote' }, character.scene) : null,
              h('div', { className: 'drp-body' }, h('p', null, character.public)),
              h('div', { className: 'drp-stats' },
                h('div', null, h('b', null, String(asked)), COPY.ask_count(asked).replace(/^问过 /, '')),
                h('div', null, h('b', null, String(revealed.size)), COPY.clue_count(revealed.size).replace(/ 条线索$/, '')),
              ),
            ),
          ),
        ),
        // The way into the conversation stays pinned: a tall portrait must
        // never push "问话" below the fold.
        h('div', { className: 'drp-foot', style: { justifyContent: 'space-between' } },
          h('button', { type: 'button', className: 'drp-btn ghost', onClick: onClose }, COPY.back),
          h('button', { type: 'button', className: 'drp-btn primary', disabled: busy, onClick: () => onTalk(character.id) },
            COPY.talk),
        ),
      );
    }

    function BriefSheet({ state, onClose }) {
      const data = state.case;
      return h(
        'div',
        { className: 'drp-sheet' },
        h('div', { className: 'drp-sheetbody' },
          h('div', { className: 'drp-briefhero' },
            data.playerPortrait
              ? h('img', { src: data.playerPortrait, alt: '', loading: 'eager' })
              : h('div', { style: { width: 120, height: 150 } }, h(MeGlyph)),
            h('div', { className: 'drp-briefname' },
              h('h2', null, COPY.you),
              h('span', null, data.playerRole),
            ),
          ),
          h('div', { className: 'drp-pad' },
            h('div', { className: 'drp-kicker', style: { marginBottom: 10 } }, COPY.your_brief),
            h('div', { className: 'drp-body' }, (data.briefing || []).map((line, index) => h('p', { key: index }, line))),
            h('div', { className: 'drp-quote', style: { borderLeftColor: 'var(--drp-seal)' } }, data.objective),
          ),
        ),
        h('div', { className: 'drp-foot' },
          h('button', { type: 'button', className: 'drp-btn ghost', onClick: onClose }, COPY.collapse),
        ),
      );
    }

    function CluesTab({ state, onOpenClue }) {
      const slots = Array.isArray(state.clueSlots)
        ? state.clueSlots
        : (state.clues || []).map((clue) => ({ found: true, ...clue }));
      if (!slots.length) return h('div', { className: 'drp-fileempty' }, COPY.empty_clues);
      const found = slots.filter((slot) => slot.found).length;
      return h(
        'div',
        null,
        found ? null : h('div', { className: 'drp-filehint' }, COPY.empty_clues),
        h(
          'div',
          { className: 'drp-filegrid' },
          slots.map((slot, index) =>
            slot.found
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'drp-print',
                    key: `found-${index}`,
                    style: { animationDelay: `${Math.min(index, 9) * 40}ms` },
                    onClick: () => onOpenClue(slot),
                  },
                  slot.photo
                    ? h('img', { src: slot.photo, alt: '', loading: 'lazy', decoding: 'async' })
                    : h('span', { className: 'drp-printgap' }),
                  h('span', { className: 'drp-printcap' }, slot.title),
                )
              : h(
                  'div',
                  { className: 'drp-print is-locked', key: `locked-${index}` },
                  h('span', { className: 'drp-printlock' }, '?'),
                  h('span', { className: 'drp-printcap locked' }, COPY.locked),
                ),
          ),
        ),
      );
    }

    function PlacesTab({ state, onInspect, busy }) {
      const places = state.places || [];
      if (!places.length) return h('div', { className: 'drp-fileempty' }, COPY.empty_places);
      return h(
        'div',
        null,
        places.map((place) =>
          h(
            'button',
            { type: 'button', className: 'drp-placerow', key: place.id, disabled: busy, onClick: () => onInspect(place.id) },
            h('span', { className: 'drp-placerowmain' },
              h('span', { className: 'drp-placename' }, place.name),
              h('span', { className: 'drp-placehint' }, place.hint),
            ),
            h('span', { className: 'drp-placestamp', 'data-done': place.inspected ? '1' : '0' },
              place.inspected ? COPY.inspected : COPY.inspect),
          ),
        ),
      );
    }

    function RecordsTab({ state }) {
      const talks = state.talks || {};
      const blocks = Object.entries(talks)
        .map(([id, turns]) => {
          const character = (state.characters || []).find((entry) => entry.id === id);
          return {
            id,
            name: character ? character.name : id,
            role: character ? character.role : '',
            turns: turns.slice(-12),
          };
        })
        .filter((block) => block.turns.length);
      if (!blocks.length) return h('div', { className: 'drp-fileempty' }, COPY.empty_records);
      return h(
        'div',
        null,
        blocks.map((block) =>
          h(
            'div',
            { className: 'drp-inlog', key: block.id },
            h('div', { className: 'drp-inlogname' }, `${block.name} · ${block.role}`),
            block.turns.map((turn, index) =>
              h(
                'div',
                { key: index, className: `drp-inlogline ${turn.role === 'player' ? 'you' : 'them'}` },
                turn.text,
              ),
            ),
          ),
        ),
      );
    }

    function TimelineTab({ state }) {
      const rows = state.timeline || [];
      if (!rows.length) return h('div', { className: 'drp-fileempty' }, COPY.timeline_empty);
      return h('div', { className: 'drp-timeline' },
        h('div', { className: 'drp-tllegend' },
          h('span', { className: 'drp-tlkey', 'data-kind': 'claim' }, COPY.tl_claim),
          h('span', { className: 'drp-tlkey', 'data-kind': 'fact' }, COPY.tl_fact),
          h('span', { className: 'drp-tlkey', 'data-kind': 'event' }, COPY.tl_event),
        ),
        h('div', { className: 'drp-tlrows' },
          rows.map((row) =>
            h('div', { className: 'drp-tlrow', key: row.id, 'data-kind': row.kind },
              h('div', { className: 'drp-tltime' }, row.at),
              h('div', { className: 'drp-tlaxis' }),
              h('div', { className: 'drp-tlbody' },
                h('span', { className: 'drp-tlwho', 'data-kind': row.kind },
                  row.name || (row.kind === 'claim' ? COPY.tl_claim : COPY.tl_scene)),
                h('span', { className: 'drp-tltext' }, row.text),
              ),
            ),
          ),
        ),
      );
    }

    function CasebookSheet({ state, onClose, onInspect, onAccuse, onNoteClue, busy }) {
      const [tab, setTab] = useState('clues');
      const [detail, setDetail] = useState(null);
      const tabs = [
        { id: 'clues', label: COPY.tab_clues },
        { id: 'places', label: COPY.tab_places },
        { id: 'records', label: COPY.tab_records },
        { id: 'time', label: COPY.tab_time },
      ];
      const progress = state.progress || { cluesFound: 0, cluesTotal: 0, asked: 0 };
      return h(
        'div',
        { className: 'drp-sheet drp-dossier' },
        h('div', { className: 'drp-folder' },
          h('div', { className: 'drp-filehead' },
            h('div', { className: 'drp-fileseal' }, '卷', h('br'), '宗'),
            h('div', { className: 'drp-filetitle' },
              h('h2', { className: 'drp-serif' }, state.case.title),
              h('span', null, `${progress.cluesFound}/${progress.cluesTotal} 条线索 · 问过 ${progress.asked} 轮`),
            ),
            h('button', { type: 'button', className: 'drp-fileclose', onClick: onClose, title: COPY.collapse },
              COPY.collapse),
          ),
          h('div', { className: 'drp-filetabs' },
            tabs.map((entry) =>
              h('button', {
                type: 'button',
                key: entry.id,
                className: 'drp-filetab',
                'data-on': tab === entry.id ? '1' : '0',
                onClick: () => setTab(entry.id),
              }, entry.label),
            ),
          ),
          h('div', { className: 'drp-filebody' },
            tab === 'clues'
              ? h(CluesTab, { state, onOpenClue: setDetail })
              : tab === 'places'
                ? h(PlacesTab, { state, onInspect, busy })
                : tab === 'records'
                  ? h(RecordsTab, { state })
                  : h(TimelineTab, { state }),
          ),
          h('div', { className: 'drp-filefoot' },
            h('button', {
              type: 'button',
              className: 'drp-stampbtn',
              disabled: busy || Boolean(state.finished),
              onClick: onAccuse,
            }, COPY.accuse),
          ),
        ),
        detail
          ? h('div', { className: 'drp-printsheet', onClick: () => setDetail(null) },
              h('button', {
                type: 'button',
                className: 'drp-fileclose',
                style: { position: 'absolute', right: 16, top: 14, color: '#f3eee5', zIndex: 4, fontSize: 16 },
                onClick: () => setDetail(null),
                title: COPY.collapse,
              }, '×'),
              h('div', { className: 'drp-print', onClick: (event) => event.stopPropagation() },
                detail.photo ? h('img', { src: detail.photo, alt: '', loading: 'eager' }) : null,
                h('div', { className: 'drp-printnote' }, detail.text),
                h('span', { className: 'drp-printcap' }, detail.source ? `来源 · ${detail.source}` : detail.title),
                onNoteClue
                  ? h('button', {
                      type: 'button',
                      className: 'drp-btn',
                      style: { margin: '8px 4px 2px', width: 'calc(100% - 8px)' },
                      onClick: () => onNoteClue(detail),
                    }, COPY.note_clue)
                  : null,
              ),
            )
          : null,
      );
    }

    /** A reply may open with one bracketed stage direction: （他把布叠好） */
    function splitAction(text) {
      const trimmed = String(text || '').trim();
      if (!trimmed.startsWith('（')) return { action: null, body: trimmed };
      const end = trimmed.indexOf('）');
      if (end < 0 || end > 140) return { action: null, body: trimmed };
      const body = trimmed.slice(end + 1).replace(/^\s+/, '');
      if (!body) return { action: null, body: trimmed };
      return { action: trimmed.slice(0, end + 1), body };
    }

    function Turn({ turn, name, animate, onNote }) {
      const [play] = useState(() => animate);
      const { action, body } = turn.role === 'character'
        ? splitAction(turn.text)
        : { action: null, body: turn.text };
      const [shown, setShown] = useState(() => (play ? '' : body));
      useEffect(() => {
        if (!play) return undefined;
        let cursor = 0;
        setShown('');
        const timer = setInterval(() => {
          cursor += 2;
          setShown(body.slice(0, cursor));
          if (cursor >= body.length) clearInterval(timer);
        }, 26);
        return () => clearInterval(timer);
      }, [body, play]);

      if (turn.role === 'player') {
        return h('div', { className: 'drp-turn you' },
          h('span', { className: 'drp-turnhead' }, COPY.you),
          h('div', { className: 'drp-turntext' }, turn.text));
      }
      return h('div', { className: 'drp-turn them' },
        h('span', { className: 'drp-turnhead' },
          h('span', null, name),
          onNote
            ? h('button', {
                type: 'button',
                className: 'drp-turnnote',
                title: COPY.note_add,
                onClick: () => onNote(turn),
              }, COPY.note_add)
            : null,
        ),
        action ? h('div', { className: 'drp-turnaction' }, action) : null,
        h('div', { className: 'drp-turntext' }, shown || '　'),
        (turn.clueIds || []).length ? h('span', { className: 'drp-stamp' }, `+${turn.clueIds.length} ${COPY.new_clue}`) : null);
    }

    function TalkView({ state, character, onBack, onAsk, onNote, busy }) {
      const turns = (state.talks || {})[character.id] || [];
      const run = state.run;
      const scrollRef = useRef(null);
      const [draft, setDraft] = useState('');
      const inputRef = useRef(null);
      const [viewing, setViewing] = useState(null);
      const [waiting] = useState(() => COPY.waiting[Math.floor(Math.random() * COPY.waiting.length)]);
      // Evidence this witness has let slip, pinned above the transcript.
      const evidence = (state.clues || []).filter((clue) => clue.source === character.name);

      useEffect(() => {
        const node = scrollRef.current;
        if (node) node.scrollTop = node.scrollHeight;
      }, [turns.length, run && run.phase]);

      useEffect(() => {
        if (inputRef.current) inputRef.current.focus();
      }, [character.id]);

      const canSend = !busy && !run && draft.trim().length > 0;
      const send = () => {
        if (!canSend) return;
        const question = draft.trim();
        setDraft('');
        onAsk(character.id, question);
      };
      const suggestions = [
        '昨晚十点你在哪里？',
        '沈先生最近有什么反常的地方？',
        '这栋房子里的钥匙，谁手上都有？',
      ];

      return h('div', { className: 'drp-talk' },
        h('div', { className: 'drp-talkhead' },
          h('div', { className: 'drp-talkinfo' },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
              h('button', { type: 'button', className: 'drp-iconbtn', onClick: onBack, title: COPY.back }, '←'),
              h('span', { className: 'drp-talkname' }, character.name),
            ),
            h('div', { className: 'drp-talkrole' }, character.role),
            character.scene ? h('div', { className: 'drp-talkscene' }, character.scene) : null,
          ),
        character.portrait
            ? h('div', { className: 'drp-talkpic' },
                h('img', { src: character.portrait, alt: '', loading: 'eager' }))
            : null,
        ),
        evidence.length
          ? h('div', { className: 'drp-evidence' },
              h('span', { className: 'drp-evlabel' }, COPY.evidence),
              evidence.map((clue, index) =>
                h('button', {
                  type: 'button',
                  className: 'drp-evthumb',
                  key: `${clue.id}-${index}`,
                  onClick: () => setViewing(clue),
                  title: clue.title,
                },
                clue.photo
                  ? h('img', { src: clue.photo, alt: '', loading: 'lazy', decoding: 'async' })
                  : h('span', { className: 'drp-evthumbgap' }, '◻'),
                h('span', { className: 'drp-evcap' }, clue.title),
                ),
              ),
            )
          : null,
        h('div', { className: 'drp-chat', ref: scrollRef },
          turns.length
            ? turns.map((turn, index) => {
                const animate = turn.role === 'character' && !reducedMotion()
                  && typeof turn.at === 'string' && !typed.has(turn.at);
                if (animate) typed.add(turn.at);
                return h(Turn, {
                  key: `${turn.at || index}-${index}`,
                  turn,
                  name: character.name,
                  animate,
                  onNote,
                });
              })
            : h('div', { className: 'drp-empty' }, `${character.name}在等你先开口。`),
          run
            ? h('div', { className: 'drp-running', role: 'status', 'aria-live': 'polite',
                style: { position: 'static', marginTop: 10 } },
                h('span', null,
                  phaseText(run, state.characters, waiting),
                  h('span', { className: 'drp-dots' }, h('i'), h('i'), h('i')),
                ),
              )
            : null,
        ),
        h('div', { className: 'drp-compose' },
          !run && !turns.length
            ? h('div', { className: 'drp-chips' },
                suggestions.map((text) =>
                  h('button', { type: 'button', className: 'drp-chip', key: text, onClick: () => setDraft(text) }, text),
                ),
              )
            : null,
          h('div', { className: 'drp-inputrow' },
            h('textarea', {
              ref: inputRef,
              className: 'drp-input',
              placeholder: COPY.ask_placeholder,
              value: draft,
              rows: 1,
              onChange: (event) => setDraft(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
              },
              disabled: Boolean(run) || busy,
            }),
            h('button', { type: 'button', className: 'drp-send', onClick: send, disabled: !canSend, title: COPY.send }, COPY.send),
          ),
          h('div', { className: 'drp-hint' }, 'Enter 发送 · Shift+Enter 换行'),
        ),
        viewing
          ? h('div', { className: 'drp-evevidence', onClick: () => setViewing(null) },
              h('div', { className: 'drp-evevcard', onClick: (event) => event.stopPropagation() },
                viewing.photo ? h('img', { src: viewing.photo, alt: '', loading: 'eager' }) : null,
                h('div', { className: 'drp-evevtitle' }, viewing.title),
                h('div', { className: 'drp-evevtext' }, viewing.text),
              ),
            )
          : null,
      );
    }

    function NotebookSheet({ state, busy, onClose, onDelete }) {
      const notes = (state.notes || []).slice().reverse();
      return h('div', { className: 'drp-sheet' },
        h('div', { className: 'drp-sheethead' },
          h('span', { className: 'drp-sheetname drp-serif' }, COPY.notebook),
          h('button', { type: 'button', className: 'drp-iconbtn', onClick: onClose, title: COPY.collapse }, '×'),
        ),
        h('div', { className: 'drp-sheetbody drp-notebook' },
          notes.length
            ? h('div', { className: 'drp-notepage' },
                notes.map((note) =>
                  h('div', { className: 'drp-noteitem', key: note.id },
                    note.text,
                    h('span', { className: 'drp-notemeta' },
                      `${note.source || COPY.notebook} · ${clock(note.at)}`,
                      h('button', {
                        type: 'button',
                        className: 'drp-notedel',
                        disabled: busy,
                        onClick: () => onDelete(note.id),
                      }, COPY.note_erase),
                    ),
                  ),
                ),
              )
            : h('div', { className: 'drp-fileempty' }, COPY.empty_notes),
        ),
      );
    }

    function SearchSheet({ state, busy, onClose, onSubmit }) {
      const [analysis, setAnalysis] = useState('');
      const ready = !busy && analysis.trim().length >= 12;
      return h('div', { className: 'drp-sheet' },
        h('div', { className: 'drp-sheethead' },
          h('span', { className: 'drp-sheetname drp-serif' }, COPY.search),
          h('button', { type: 'button', className: 'drp-iconbtn', onClick: onClose, title: COPY.cancel }, '×'),
        ),
        h('div', { className: 'drp-sheetbody' },
          h('div', { className: 'drp-pad' },
            h('div', { className: 'drp-quote' }, COPY.search_hint),
            h('textarea', {
              className: 'drp-textarea',
              style: { minHeight: 140 },
              value: analysis,
              placeholder: COPY.search_placeholder,
              onChange: (event) => setAnalysis(event.target.value),
            }),
            h('div', { className: 'drp-stats', style: { marginTop: 12 } },
              h('div', null,
                h('b', null, String((state.progress && state.progress.cluesFound) || 0)),
                `/${(state.case && state.case.clueTotal) || 0} 已发现`,
              ),
            ),
          ),
        ),
        h('div', { className: 'drp-foot' },
          h('button', { type: 'button', className: 'drp-btn ghost', onClick: onClose }, COPY.cancel),
          h('button', {
            type: 'button',
            className: 'drp-btn primary',
            disabled: !ready,
            onClick: () => onSubmit(analysis.trim()),
          }, analysis.trim().length && !ready ? COPY.search_too_short : COPY.search_go),
        ),
      );
    }

    function SearchResultSheet({ result, onClose }) {
      if (!result) return null;
      return h('div', { className: 'drp-sheet' },
        h('div', { className: 'drp-sheethead' },
          h('span', { className: 'drp-sheetname drp-serif' }, result.found ? COPY.search_found : COPY.search),
          h('button', { type: 'button', className: 'drp-iconbtn', onClick: onClose, title: COPY.collapse }, '×'),
        ),
        h('div', { className: 'drp-sheetbody' },
          h('div', { className: 'drp-pad' },
            h('div', { className: 'drp-body' }, h('p', null, result.line)),
            result.found
              ? h('div', { className: 'drp-clue', style: { marginTop: 12 } },
                  result.found.photo
                    ? h('img', { className: 'drp-cluephoto', src: result.found.photo, alt: '', loading: 'eager' })
                    : null,
                  h('div', { className: 'drp-cluetitle' }, result.found.title),
                  h('div', { className: 'drp-cluetext' }, result.found.text),
                )
              : h('div', { className: 'drp-quote', style: { marginTop: 12 } }, COPY.search_stuck),
          ),
        ),
        h('div', { className: 'drp-foot' },
          h('button', { type: 'button', className: 'drp-btn', onClick: onClose }, COPY.collapse),
        ),
      );
    }

    /* --------------------------------------------------- 三周目: hunt & dice */

    /** Turn a click on the scene image into percentages, or null outside it. */
    function huntPoint(event) {
      const box = event.currentTarget;
      const rect = box.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height) return null;
      const x = ((event.clientX - rect.left) / rect.width) * 100;
      const y = ((event.clientY - rect.top) / rect.height) * 100;
      if (!(x >= 0 && x <= 100 && y >= 0 && y <= 100)) return null;
      return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    }

    /**
     * 现场找物: the scene image is the board. Unfound spots are not marked —
     * the Host decides whether a click lands on one; found ones are outlined.
     */
    function HuntSheet({ state, busy, onClose, onProbe }) {
      const hunt = state.hunt || { title: COPY.hunt, prompt: COPY.hunt_prompt, total: 0, found: [] };
      const prompt = hunt.prompt || COPY.hunt_prompt;
      const [text, setText] = useState(prompt);
      const [probing, setProbing] = useState(false);
      const [fresh, setFresh] = useState(null);
      if (!state.hunt) return null;
      const sceneImage = state.case && state.case.sceneImage;
      const click = (event) => {
        if (probing || busy) return;
        const point = huntPoint(event);
        if (!point) return;
        setProbing(true);
        Promise.resolve(onProbe(point.x, point.y)).then((result) => {
          if (result && result.text) setText(result.text);
          if (result && result.found) setFresh(result.found);
        }).catch(() => {}).finally(() => setProbing(false));
      };
      return h('div', { className: 'drp-sheet' },
        h('div', { className: 'drp-sheethead' },
          h('span', { className: 'drp-sheetname drp-serif' }, hunt.title || COPY.hunt),
          h('span', { className: 'drp-huntcount' }, COPY.hunt_count((hunt.found || []).length, hunt.total || 0)),
          h('button', { type: 'button', className: 'drp-iconbtn', onClick: onClose, title: COPY.collapse }, '×'),
        ),
        h('div', { className: 'drp-sheetbody drp-huntbody' },
          h('div', { className: 'drp-hunthint' }, prompt),
          h('div', { className: 'drp-huntbox', onClick: click, role: 'img', 'aria-label': hunt.title || COPY.hunt },
            sceneImage
              ? h('img', { src: sceneImage, alt: '', draggable: false, loading: 'eager' })
              : h('div', { className: 'drp-huntnopic' }, COPY.hunt_nopic),
            (hunt.found || []).map((spot) => h('span', {
              key: spot.id,
              className: 'drp-huntmark',
              'data-fresh': fresh === spot.id ? '1' : '0',
              style: {
                left: `${spot.x - spot.w / 2}%`,
                top: `${spot.y - spot.h / 2}%`,
                width: `${spot.w}%`,
                height: `${spot.h}%`,
              },
            })),
          ),
          h('div', { className: 'drp-hunttext', 'aria-live': 'polite' }, text),
        ),
        h('div', { className: 'drp-foot' },
          h('button', { type: 'button', className: 'drp-btn', onClick: onClose }, COPY.collapse),
        ),
      );
    }

    const DICE_PIPS = {
      1: [4],
      2: [0, 8],
      3: [0, 4, 8],
      4: [0, 2, 6, 8],
      5: [0, 2, 4, 6, 8],
      6: [0, 2, 3, 5, 6, 8],
    };

    function Die({ value, small }) {
      const face = Math.max(1, Math.min(6, Number(value) || 1));
      const pips = DICE_PIPS[face] || [];
      return h('span', {
        className: small ? 'drp-die sm' : 'drp-die',
        'data-value': face,
        role: 'img',
        'aria-label': `${face} 点`,
      },
        Array.from({ length: 9 }, (_, index) =>
          h('i', { key: index, 'data-pip': pips.includes(index) ? '1' : '0' }),
        ),
      );
    }

    /** 骰局: call 大 or 小, roll 2d6, the Host decides whether the stake pays. */
    function DiceSheet({ state, busy, onClose, onRoll }) {
      const dice = state.dice || {};
      const [last, setLast] = useState(null);
      const [text, setText] = useState('');
      const [rolling, setRolling] = useState(false);
      if (!state.dice) return null;
      const left = Number(dice.left) || 0;
      const call = (which) => {
        if (rolling || busy || left <= 0) return;
        setRolling(true);
        Promise.resolve(onRoll(which)).then((result) => {
          if (!result) return;
          setLast({ roll: result.dice, win: Boolean(result.win) });
          setText(result.text || '');
        }).catch(() => {}).finally(() => setRolling(false));
      };
      const played = (dice.played || []).slice().reverse();
      return h('div', { className: 'drp-sheet' },
        h('div', { className: 'drp-sheethead' },
          h('span', { className: 'drp-sheetname drp-serif' }, dice.title || COPY.dice),
          h('span', { className: 'drp-huntcount' }, COPY.dice_left(left)),
          h('button', { type: 'button', className: 'drp-iconbtn', onClick: onClose, title: COPY.collapse }, '×'),
        ),
        h('div', { className: 'drp-sheetbody drp-dicebody' },
          h('p', { className: 'drp-diceintro' }, dice.intro || ''),
          left > 0
            ? h('div', { className: 'drp-dicepick' },
                h('span', null, COPY.dice_call_hint),
                h('button', { type: 'button', className: 'drp-dicebtn', disabled: rolling || busy, onClick: () => call('big') }, COPY.dice_big),
                h('button', { type: 'button', className: 'drp-dicebtn', disabled: rolling || busy, onClick: () => call('small') }, COPY.dice_small),
              )
            : h('div', { className: 'drp-diceover' }, dice.exhausted || ''),
          last && last.roll
            ? h('div', { className: 'drp-dicelast', 'data-win': last.win ? '1' : '0' },
                h(Die, { value: last.roll.dice[0] }),
                h(Die, { value: last.roll.dice[1] }),
                h('span', { style: { fontSize: 12 } },
                  `${last.roll.dice[0]} + ${last.roll.dice[1]} = ${last.roll.total}`),
                h('b', null, last.win ? COPY.dice_win : COPY.dice_lose),
              )
            : null,
          text ? h('div', { className: 'drp-dicetext', 'aria-live': 'polite' }, text) : null,
          played.length
            ? h('div', { className: 'drp-dicelog' },
                played.map((row, index) => h('div', {
                  key: `${row.at}-${index}`,
                  className: 'drp-dicehist',
                  'data-win': row.win ? '1' : '0',
                },
                  h('span', null,
                    h(Die, { value: row.dice[0], small: true }),
                    h(Die, { value: row.dice[1], small: true }),
                    h('span', null, `${row.call === 'big' ? '猜大' : '猜小'} · ${row.dice[0] + row.dice[1]} 点`),
                  ),
                  h('b', null, row.win ? COPY.dice_win : COPY.dice_lose),
                )),
              )
            : null,
        ),
        h('div', { className: 'drp-foot' },
          h('button', { type: 'button', className: 'drp-btn', onClick: onClose }, COPY.collapse),
        ),
      );
    }

    function SceneSheet({ scene, onClose }) {
      return h('div', { className: 'drp-sheet drp-dossier' },
        h('div', { className: 'drp-folder' },
          h('div', { className: 'drp-filehead' },
            h('div', { className: 'drp-fileseal' }, '现', h('br'), '场'),
            h('div', { className: 'drp-filetitle' },
              h('h2', { className: 'drp-serif' }, scene.name),
              h('span', null, scene.hint || ''),
            ),
            h('button', { type: 'button', className: 'drp-fileclose', onClick: onClose, title: COPY.collapse },
              COPY.collapse),
          ),
          h('div', { className: 'drp-filebody' },
            h('div', { className: 'drp-pad' },
              h('div', { className: 'drp-body' },
                String(scene.text || '').split('\n').filter((line) => line.trim()).map((line, index) =>
                  h('p', {
                    key: index,
                    style: /^(【|新线索)/.test(line)
                      ? { color: '#a8342a', fontSize: '11px', letterSpacing: '.1em', marginTop: '14px' }
                      : undefined,
                  }, line),
                ),
              ),
            ),
          ),
        ),
      );
    }

    function ConfrontSheet({ state, onClose, onSubmit, busy }) {
      // Witnesses (a child, for one) are people you can question, not people
      // you can accuse.
      const open = (state.characters || []).filter((entry) => !entry.witness);
      const roles = (state.case && state.case.evidenceRoles) || [];
      const [suspect, setSuspect] = useState('');
      const [slots, setSlots] = useState(() => roles.map(() => ''));
      const [active, setActive] = useState(0);
      const [reasoning, setReasoning] = useState('');
      const clues = state.clues || [];
      const byId = new Map(clues.map((clue) => [clue.id, clue]));
      const ready = Boolean(suspect) && roles.length > 0 && slots.every(Boolean) && !busy;

      const assign = (clueId) => {
        const next = slots.slice();
        for (let index = 0; index < next.length; index += 1) {
          if (next[index] === clueId) next[index] = '';
        }
        next[active] = clueId;
        setSlots(next);
        const empty = next.findIndex((id) => !id);
        if (empty !== -1) setActive(empty);
      };

      return h('div', { className: 'drp-sheet' },
        h('div', { className: 'drp-sheethead' },
          h('span', { className: 'drp-sheetname drp-serif' }, COPY.confront_title),
          h('button', { type: 'button', className: 'drp-iconbtn', onClick: onClose, title: COPY.cancel }, '×'),
        ),
        h('div', { className: 'drp-sheetbody' },
          h('div', { className: 'drp-pad' },
            h('div', { className: 'drp-quote' }, COPY.accuse_hint),
            h('div', { className: 'drp-field' },
              h('label', { className: 'drp-label' }, COPY.confront_pick),
              h('div', { className: 'drp-picks' },
                open.map((character) =>
                  h('button', {
                    type: 'button',
                    key: character.id,
                    className: 'drp-pick',
                    'data-on': suspect === character.id ? '1' : '0',
                    onClick: () => setSuspect(character.id),
                  },
                  h('img', { src: character.portrait || '', alt: '', loading: 'lazy' }),
                  h('span', null, character.name),
                  ),
                ),
              ),
            ),
            h('div', { className: 'drp-field' },
              h('label', { className: 'drp-label' }, COPY.confront_evidence),
              h('div', { className: 'drp-slots' },
                roles.map((role, index) => {
                  const clue = byId.get(slots[index]);
                  return h('button', {
                    type: 'button',
                    key: `${role}-${index}`,
                    className: 'drp-slot',
                    'data-on': active === index ? '1' : '0',
                    'data-filled': clue ? '1' : '0',
                    onClick: () => setActive(index),
                  },
                    h('span', { className: 'drp-slotrole' }, role),
                    h('span', { className: 'drp-slotclue' }, clue ? clue.title : COPY.confront_slot_pick),
                  );
                }),
              ),
            ),
            h('div', { className: 'drp-field' },
              h('label', { className: 'drp-label' }, `为「${roles[active] || ''}」挑一件`),
              clues.length
                ? h('div', { className: 'drp-evlist' },
                    clues.map((clue) => {
                      const usedAt = slots.indexOf(clue.id);
                      return h('button', {
                        type: 'button',
                        key: clue.id,
                        className: 'drp-evitem',
                        'data-on': slots[active] === clue.id ? '1' : '0',
                        onClick: () => assign(clue.id),
                      },
                        clue.photo ? h('img', { src: clue.photo, alt: '', loading: 'lazy' }) : h('span', { className: 'drp-evnoimg' }, '◻'),
                        h('span', { className: 'drp-evtext' }, clue.title),
                        usedAt >= 0
                          ? h('span', { className: 'drp-evtag' }, roles[usedAt] || '已用')
                          : h('span', { className: 'drp-evmark' }, ''),
                      );
                    }),
                  )
                : h('div', { className: 'drp-quote' }, COPY.confront_evidence_empty),
            ),
            h('div', { className: 'drp-field' },
              h('label', { className: 'drp-label' }, COPY.confront_reasoning),
              h('textarea', {
                className: 'drp-textarea',
                value: reasoning,
                onChange: (event) => setReasoning(event.target.value),
                placeholder: COPY.confront_reasoning_ph,
              }),
            ),
          ),
        ),
        h('div', { className: 'drp-foot' },
          h('button', { type: 'button', className: 'drp-btn ghost', onClick: onClose }, COPY.cancel),
          h('button', {
            type: 'button',
            className: 'drp-btn primary',
            disabled: !ready,
            onClick: () => onSubmit({ suspect, evidence: slots, reasoning: reasoning.trim() }),
          }, ready ? COPY.confront_go : (!suspect ? COPY.confront_need_suspect : COPY.confront_need_evidence)),
        ),
      );
    }

    function ConfrontResultSheet({ result, roles, onClose }) {
      if (!result) return null;
      const verdictLine = result.verdict === 'collapse'
        ? COPY.confront_collapse
        : COPY.confront_slip;
      return h('div', { className: 'drp-sheet' },
        h('div', { className: 'drp-sheethead' },
          h('span', { className: 'drp-sheetname drp-serif' }, `${COPY.confront_title} · ${result.suspectName || ''}`),
          h('button', { type: 'button', className: 'drp-iconbtn', onClick: onClose, title: COPY.collapse }, '×'),
        ),
        h('div', { className: 'drp-sheetbody' },
          h('div', { className: 'drp-pad' },
            (result.evidence || []).length
              ? h('div', { className: 'drp-evrow' },
                  result.evidence.map((clue, index) =>
                    h('div', { className: 'drp-evc', key: `${clue.id}-${index}` },
                      clue.photo ? h('img', { src: clue.photo, alt: '' }) : null,
                      h('span', null, roles && roles[index] ? `${roles[index]} · ${clue.title}` : clue.title),
                    ),
                  ),
                )
              : null,
            h('div', { className: 'drp-quote', style: { marginTop: 12 } }, COPY.confront_turned),
            h('div', { className: 'drp-body' },
              String(result.line || '').split('\n').filter((line) => line.trim()).map((line, index) => {
                const action = /^（.*）$/.test(line.trim());
                return h('p', { key: index, style: action ? { fontStyle: 'italic', color: 'var(--dsw-alias-label-secondary)' } : undefined }, line);
              }),
            ),
            h('div', { className: 'drp-quote', style: { marginTop: 12, borderLeftColor: 'var(--dsw-alias-border-l2)' } }, verdictLine),
          ),
        ),
        h('div', { className: 'drp-foot' },
          h('button', { type: 'button', className: 'drp-btn', onClick: onClose }, COPY.collapse),
        ),
      );
    }

    /**
     * The last case's 前因后果: a short narrated sequence that lays out the
     * whole chain of causes. Slides advance on their own (readable pace) and
     * can be stepped, paused, jumped through the dots, or skipped.
     */
    function Cutscene({ epilogue, onClose }) {
      const slides = epilogue && Array.isArray(epilogue.slides) ? epilogue.slides : [];
      const [index, setIndex] = useState(0);
      const [paused, setPaused] = useState(false);
      const safe = Math.max(0, Math.min(index, slides.length - 1));
      const slide = slides[safe] || {};
      const last = safe >= slides.length - 1;
      useEffect(() => {
        if (paused || last || !slides.length) return undefined;
        const wait = Math.max(5000, 2600 + String(slide.text || '').length * 55);
        const timer = setTimeout(() => setIndex((value) => Math.min(value + 1, slides.length - 1)), wait);
        return () => clearTimeout(timer);
      }, [safe, paused, last, slide.text, slides.length]);
      if (!slides.length) return null;
      return h('div', { className: 'drp-cutscene', role: 'dialog', 'aria-label': epilogue.title || '前因后果' },
        h('div', { className: 'drp-cutbar' },
          h('span', { className: 'drp-cutno' }, `${String(safe + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`),
          h('span', { className: 'drp-cutname drp-serif' }, epilogue.title || '前因后果'),
          h('button', { type: 'button', className: 'drp-cutbtn', onClick: () => setPaused((value) => !value) },
            paused ? '继续' : '暂停'),
          h('button', { type: 'button', className: 'drp-cutbtn', onClick: onClose }, '跳过'),
        ),
        h('div', { className: 'drp-cutstage',
          onClick: () => { if (!last) setIndex(safe + 1); } },
          h('div', { className: 'drp-cutslide', key: safe },
            slide.image
              ? h('div', { className: 'drp-cutart' },
                  h('img', { src: slide.image, alt: slide.title || '', loading: 'lazy', decoding: 'async', draggable: false }),
                )
              : null,
            epilogue.kicker && safe === 0 ? h('div', { className: 'drp-cutseries' }, epilogue.kicker) : null,
            slide.kicker ? h('div', { className: 'drp-cutk' }, slide.kicker) : null,
            h('h2', { className: 'drp-cutt drp-serif' }, slide.title || ''),
            h('div', { className: 'drp-cuttx' },
              String(slide.text || '').split('\n').filter((line) => line.trim())
                .map((line, i) => h('p', { key: i }, line)),
            ),
          ),
        ),
        h('div', { className: 'drp-cutfoot' },
          h('div', { className: 'drp-cutdots' }, slides.map((entry, i) => h('button', {
            key: entry.id || i,
            type: 'button',
            className: 'drp-cutdot',
            'data-on': i === safe ? '1' : '0',
            'data-done': i < safe ? '1' : '0',
            title: entry.title || '',
            onClick: () => setIndex(i),
          }))),
          last
            ? h('button', { type: 'button', className: 'drp-btn primary', onClick: onClose }, '合上卷宗')
            : h('button', { type: 'button', className: 'drp-btn', onClick: () => setIndex(safe + 1) }, '下一幕'),
        ),
      );
    }

    function EndingView({ state, onRestart, onOpenSaves, nextCase, onNextCase, busy }) {
      const finished = state.finished;
      const solution = finished.solution || {};
      const sealed = finished.ending === 'perfect';
      const epilogue = finished.epilogue && Array.isArray(finished.epilogue.slides) && finished.epilogue.slides.length
        ? finished.epilogue
        : null;
      // After the final truth is sealed, the whole chain plays without a click.
      const [watching, setWatching] = useState(() => Boolean(epilogue && sealed));
      return h('div', { className: 'drp-sheet' },
        h('div', { className: 'drp-sheetbody' },
          h('div', { className: 'drp-ending' },
            h('div', { className: 'drp-sealbig drp-serif' }, sealed ? COPY.sealed : COPY.unsolved),
            h('div', { className: 'drp-kicker' }, COPY.ending_kicker),
            h('h1', { className: 'drp-ending-title drp-serif' }, finished.title),
            h('div', { className: 'drp-ending-body' }, finished.body),
            h('hr', { style: { border: 0, borderTop: '1px solid var(--drp-hair)', margin: '16px 0' } }),
            h('div', { className: 'drp-kicker' }, COPY.solution),
            h('div', { className: 'drp-body', style: { marginTop: 9, fontSize: 12.5 } },
              h('p', null, `凶手：${solution.culprit || '—'}`),
              solution.method ? h('p', null, solution.method) : null,
              solution.escape ? h('p', null, solution.escape) : null,
              solution.alibi ? h('p', null, solution.alibi) : null,
              solution.motive ? h('p', null, solution.motive) : null,
            ),
            (solution.timeline || []).length
              ? h('div', null,
                  h('div', { className: 'drp-kicker', style: { marginTop: 16 } }, COPY.timeline),
                  h('ul', { className: 'drp-tl' }, solution.timeline.map((line, index) => h('li', { key: index }, line))),
                )
              : null,
          ),
        ),
        h('div', { className: 'drp-foot' },
          epilogue && !watching
            ? h('button', { type: 'button', className: 'drp-btn', onClick: () => setWatching(true) }, '看前因后果')
            : null,
          onOpenSaves
            ? h('button', { type: 'button', className: 'drp-btn', onClick: onOpenSaves }, COPY.saves)
            : null,
          nextCase && onNextCase
            ? h('button', {
                type: 'button',
                className: 'drp-btn primary',
                disabled: busy,
                onClick: () => onNextCase(nextCase.id),
              }, `进入${nextCase.episode || '下一周目'}`)
            : null,
          h('button', { type: 'button', className: 'drp-btn', disabled: busy, onClick: onRestart }, COPY.again),
        ),
        watching && epilogue ? h(Cutscene, { epilogue, onClose: () => setWatching(false) }) : null,
      );
    }

    function endingShort(ending) {
      return {
        perfect: '已结案 · 真相',
        unsolved: '已结案 · 悬案',
        insufficient: '已结案 · 证据不足',
        wrong: '已结案 · 指错了人',
      }[ending] || '已结案';
    }

    /** "开始 今天 21:08 · 最后翻动 22:18" — the saved timestamps as a reader would say them. */
    function saveWhen(save) {
      const say = (iso) => {
        if (!iso) return '';
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) return '';
        const pad = (value) => String(value).padStart(2, '0');
        const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
        const now = new Date();
        const sameYear = date.getFullYear() === now.getFullYear();
        const sameDay = sameYear && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
        if (sameDay) return `今天 ${hm}`;
        return sameYear
          ? `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${hm}`
          : `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 ${hm}`;
      };
      const start = say(save.startedAt);
      const stop = say(save.updatedAt);
      if (!start) return '';
      return stop && stop !== start ? `开始 ${start} · 最后翻动 ${stop}` : `开始 ${start}`;
    }

    function SaveSheet({ state, busy, onClose, onOpen, onNew, onDelete }) {
      const [confirm, setConfirm] = useState(null);
      const saves = state.saves || [];
      const total = (state.case && state.case.clueTotal) || 0;
      return h('div', { className: 'drp-sheet drp-dossier' },
        h('div', { className: 'drp-folder' },
          h('div', { className: 'drp-filehead' },
            h('div', { className: 'drp-fileseal' }, '存', h('br'), '档'),
            h('div', { className: 'drp-filetitle' },
              h('h2', { className: 'drp-serif' }, COPY.saves),
              h('span', null, '同一桩案子，可以有几份查法。'),
            ),
            h('button', {
              type: 'button',
              className: 'drp-fileclose',
              onClick: onClose,
              title: COPY.collapse,
            }, COPY.collapse),
          ),
          h('div', { className: 'drp-filebody' },
            h('div', { className: 'drp-savepaper' },
              saves.length
                ? saves.map((save) => {
                    const when = saveWhen(save);
                    return h('div', {
                      className: 'drp-savecard',
                      key: save.id,
                      'data-current': save.current ? '1' : '0',
                    },
                      h('button', {
                        type: 'button',
                        className: 'drp-saveopen',
                        disabled: busy || save.current,
                        onClick: () => onOpen(save.id),
                      },
                        h('span', { className: 'drp-savetitle drp-serif' },
                          save.label,
                          save.current
                            ? h('em', { className: 'drp-savetag' }, COPY.current)
                            : save.finished
                              ? h('em', { className: 'drp-savetag' }, endingShort(save.ending))
                              : null,
                        ),
                        h('span', { className: 'drp-savemeta' },
                          `${save.clues}/${total} 条线索 · 问过 ${save.asked} 轮`),
                        when ? h('span', { className: 'drp-savetime' }, when) : null,
                      ),
                      h('div', { className: 'drp-saveacts' },
                        h('button', {
                          type: 'button',
                          className: 'drp-savedel',
                          disabled: busy,
                          onClick: () => {
                            if (confirm === save.id) {
                              setConfirm(null);
                              onDelete(save.id);
                              return;
                            }
                            setConfirm(save.id);
                          },
                        }, confirm === save.id ? COPY.delete_confirm : COPY.delete),
                      ),
                    );
                  })
                : h('div', { className: 'drp-saveempty' }, COPY.no_saves),
            ),
          ),
          h('div', { className: 'drp-filefoot drp-savefoot' },
            h('span', { className: 'drp-savehint' }, COPY.save_hint),
            h('button', {
              type: 'button',
              className: 'drp-stampbtn',
              disabled: busy,
              onClick: onNew,
            }, COPY.new_save),
          ),
        ),
      );
    }

    function CaseSheet({ state, busy, onClose, onPick }) {
      const cases = state.cases || [];
      const current = state.case && state.case.id;
      return h('div', { className: 'drp-sheet drp-dossier' },
        h('div', { className: 'drp-folder' },
          h('div', { className: 'drp-filehead' },
            h('div', { className: 'drp-fileseal' }, '案', h('br'), '件'),
            h('div', { className: 'drp-filetitle' },
              h('h2', { className: 'drp-serif' }, COPY.cases_title),
              h('span', null, '周目按顺序解锁；后面的周目要先解开前一段。'),
            ),
            h('button', { type: 'button', className: 'drp-fileclose', onClick: onClose, title: COPY.collapse }, COPY.collapse),
          ),
          h('div', { className: 'drp-filebody' },
            h('div', { className: 'drp-savepaper' },
              cases.map((entry) => {
                const on = entry.id === current;
                const tag = !entry.unlocked ? '未开启 · 先解开前一段'
                  : on ? COPY.current
                    : entry.finished ? '已结案'
                      : entry.started ? '调查中' : '尚未开始';
                return h('button', {
                  type: 'button',
                  key: entry.id,
                  className: 'drp-casecard',
                  'data-on': on ? '1' : '0',
                  disabled: busy || (!entry.unlocked && !on),
                  onClick: () => { if (!on) onPick(entry.id); },
                },
                  h('span', { className: 'drp-casecardep' }, entry.episode || '案件'),
                  h('span', { className: 'drp-casecardtitle drp-serif' }, entry.title),
                  entry.subtitle ? h('span', { className: 'drp-casecardsub' }, entry.subtitle) : null,
                  h('span', { className: 'drp-casecardtag' }, tag),
                );
              }),
            ),
          ),
        ),
      );
    }

    function Panel(props) {
      const sid = props && typeof props.sessionId === 'string' ? props.sessionId : '';
      const { state, error, setError, loading, refresh } = useGame(sid);
      const post = useCallback((op, body) => request(op, body, sid), [sid]);
      const [busy, setBusy] = useState(false);
      const [menuOpen, setMenuOpen] = useState(false);
      const [sheet, setSheet] = useState(null);
      const [profileId, setProfileId] = useState(null);
      const [talking, setTalking] = useState(null);
      const [sceneSheet, setSceneSheet] = useState(null);
      const [searchResult, setSearchResult] = useState(null);
      const [awaitingSearch, setAwaitingSearch] = useState(false);
      const [searchBaseline, setSearchBaseline] = useState(null);
      const [confrontResult, setConfrontResult] = useState(null);
      const [awaitingConfront, setAwaitingConfront] = useState(false);
      const [confrontBaseline, setConfrontBaseline] = useState(null);
      const [seenAt, setSeenAt] = useState({});
      const [waiting] = useState(() => COPY.waiting[Math.floor(Math.random() * COPY.waiting.length)]);

      // Escape backs out of whatever layer is on top — one layer per press.
      useEffect(() => {
        const onKey = (event) => {
          if (event.key !== 'Escape') return;
          if (sceneSheet) { setSceneSheet(null); return; }
          if (sheet) { setSheet(null); return; }
          if (profileId) { setProfileId(null); return; }
          if (talking) { setTalking(null); return; }
          if (menuOpen) setMenuOpen(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [sceneSheet, sheet, profileId, talking, menuOpen]);

      const run = useCallback(async (fn) => {
        setBusy(true);
        try {
          return await fn();
        } catch (err) {
          setError((err && err.message) || String(err));
          return undefined;
        } finally {
          setBusy(false);
        }
      }, [setError]);

      // Show the outcome only for a run this panel started. Comparing against
      // the baseline written at submit time (instead of watching run.active
      // flip) also catches a run that starts and finishes between two polls.
      useEffect(() => {
        if (awaitingSearch && state && state.lastSearch && state.lastSearch.at !== searchBaseline) {
          setAwaitingSearch(false);
          setSearchResult(state.lastSearch);
        }
        if (awaitingConfront && state && state.lastConfrontation
          && state.lastConfrontation.at !== confrontBaseline) {
          setAwaitingConfront(false);
          setConfrontResult(state.lastConfrontation);
        }
      }, [state, awaitingSearch, awaitingConfront, searchBaseline, confrontBaseline]);

      // A new conversation is a different game: drop every layer that belonged
      // to the previous one instead of carrying an open sheet across.
      useEffect(() => {
        setSheet(null);
        setProfileId(null);
        setTalking(null);
        setSceneSheet(null);
        setMenuOpen(false);
        setSearchResult(null);
        setConfrontResult(null);
        setAwaitingSearch(false);
        setAwaitingConfront(false);
        setSeenAt({});
      }, [sid]);

      if (loading) {
        return h('div', { className: 'drp-root' }, h(Style), h('div', { className: 'drp-empty' }, COPY.loading));
      }
      if (!state) {
        return h('div', { className: 'drp-root' }, h(Style),
          h('div', { className: 'drp-empty' }, error ? `${COPY.error_prefix}${error}` : COPY.no_session));
      }

      const clearLayers = () => {
        setSheet(null);
        setProfileId(null);
        setTalking(null);
        setMenuOpen(false);
      };

      const start = () => run(async () => {
        await post('start', {});
        clearLayers();
        await refresh();
      });

      const pickCase = (caseId) => run(async () => {
        await post('case.select', { caseId });
        clearLayers();
        await refresh();
      });

      const probeHunt = (x, y) => run(async () => {
        const result = await post('hunt', { x, y });
        await refresh();
        return result;
      });

      const rollDiceAt = (call) => run(async () => {
        const result = await post('dice', { call });
        await refresh();
        return result;
      });

      const newSave = () => run(async () => {
        await post('save.new', {});
        clearLayers();
        await refresh();
      });

      const openSaveById = (saveId) => run(async () => {
        await post('save.open', { saveId });
        clearLayers();
        await refresh();
      });

      const deleteSaveById = (saveId) => run(async () => {
        await post('save.delete', { saveId });
        await refresh();
      });

      const submitSearch = (analysis) => {
        setSheet(null);
        setSearchBaseline(state && state.lastSearch ? state.lastSearch.at : null);
        setAwaitingSearch(true);
        void run(async () => {
          try {
            await post('search', { analysis });
            await refresh();
          } catch (err) {
            setAwaitingSearch(false);
            throw err;
          }
        });
      };

      const addNote = (body, source) => run(async () => {
        await post('note.add', { text: body, source });
        await refresh();
      });

      const deleteNote = (noteId) => run(async () => {
        await post('note.delete', { noteId });
        await refresh();
      });

      const submitConfront = (payload) => {
        setSheet(null);
        setConfrontBaseline(state && state.lastConfrontation ? state.lastConfrontation.at : null);
        setAwaitingConfront(true);
        void run(async () => {
          try {
            await post('confront', payload);
            await refresh();
          } catch (err) {
            setAwaitingConfront(false);
            throw err;
          }
        });
      };

      const ask = (characterId, question) => {
        void run(async () => {
          await post('ask', { character: characterId, question });
          await refresh();
        });
      };

      const inspect = (placeId) => run(async () => {
        const result = await post('inspect', { place: placeId });
        const place = state.places.find((entry) => entry.id === placeId);
        setSceneSheet({
          name: (place && place.name) || '现场',
          hint: (place && place.hint) || '',
          text: (result && result.text) || '',
        });
        await refresh();
      });

      const profile = profileId
        ? (state.characters || []).find((entry) => entry.id === profileId)
        : null;
      const talkingCharacter = talking
        ? (state.characters || []).find((entry) => entry.id === talking)
        : null;

      // A finished exchange that the player has not opened yet: the card says 新
      // instead of silently updating behind the scene.
      const lastAudit = state.lastExchange || null;
      const recent = lastAudit
        && Date.now() - new Date(lastAudit.at).getTime() < 180000
        && seenAt[lastAudit.characterId] !== lastAudit.at
        ? lastAudit
        : null;
      // Walking over to whoever was waiting spends the callout.
      const clearCallout = (id) => {
        if (!state.pending || state.pending.characterId !== id) return;
        void post('seen', { characterId: id })
          .then(() => refresh())
          .catch(() => {});
      };
      const openCharacter = (id) => {
        if (lastAudit && lastAudit.characterId === id) {
          setSeenAt((prev) => ({ ...prev, [id]: lastAudit.at }));
        }
        clearCallout(id);
        setProfileId(id);
      };

      if (state.finished) {
        return h('div', { className: 'drp-root' }, h(Style),
          h(EndingView, {
            state,
            onRestart: newSave,
            onOpenSaves: () => setSheet('saves'),
            nextCase: state.nextCase || null,
            onNextCase: (id) => pickCase(id),
            busy,
          }),
          sheet === 'saves'
            ? h(SaveSheet, {
                state,
                busy,
                onClose: () => setSheet(null),
                onOpen: openSaveById,
                onNew: newSave,
                onDelete: deleteSaveById,
              })
            : null,
        );
      }

      return h('div', { className: 'drp-root' }, h(Style),
        h(Scene, {
          state,
          busy,
          menuOpen,
          waiting,
          onStart: start,
          onOpenCasebook: () => setSheet('casebook'),
          onOpenNotebook: () => setSheet('notes'),
          onOpenMenu: () => setMenuOpen((value) => !value),
          onOpenCharacter: openCharacter,
          onOpenMe: () => setSheet('brief'),
          onSearch: () => setSheet('search'),
          onAccuse: () => setSheet('accuse'),
          onHunt: () => setSheet('hunt'),
          onDice: () => setSheet('dice'),
          onCasePick: pickCase,
          recent,
          pending: state.pending || null,
          onGoTo: (id) => {
            clearCallout(id);
            setTalking(id);
          },
        }),

        menuOpen
          ? h('div', { className: 'drp-note' },
              h('div', { className: 'drp-notehead' },
                h('span', null, COPY.saves),
                h('button', {
                  type: 'button',
                  className: 'drp-notex',
                  onClick: () => setMenuOpen(false),
                  title: COPY.cancel,
                }, '×'),
              ),
              h('button', {
                type: 'button',
                className: 'drp-noteitem',
                onClick: () => {
                  setMenuOpen(false);
                  setSheet('saves');
                },
              }, '切换 · 新开一档'),
              h('button', {
                type: 'button',
                className: 'drp-noteitem',
                onClick: () => {
                  setMenuOpen(false);
                  setSheet('cases');
                },
              }, COPY.case_switch),
            )
          : null,

        error ? h('div', { className: 'drp-sheet', style: { inset: 'auto 12px 12px 12px', height: 'auto', padding: 10,
            border: '1px solid color-mix(in srgb,var(--drp-seal) 45%,transparent)', borderRadius: 3, zIndex: 8 } },
            h('span', { style: { fontSize: 11.5, color: 'var(--drp-seal)' } }, `${COPY.error_prefix}${error}`),
            h('button', { type: 'button', className: 'drp-iconbtn', style: { marginLeft: 'auto' },
              onClick: () => setError(null) }, '×'))
          : null,

        sheet === 'casebook'
          ? h(CasebookSheet, {
              state,
              busy,
              onClose: () => setSheet(null),
              onInspect: inspect,
              onAccuse: () => setSheet('accuse'),
              onNoteClue: (clue) => addNote(`${clue.title}：${clue.text}`, clue.source || COPY.tab_clues),
            })
          : null,

        sheet === 'brief' ? h(BriefSheet, { state, onClose: () => setSheet(null) }) : null,

        sheet === 'notes'
          ? h(NotebookSheet, { state, busy, onClose: () => setSheet(null), onDelete: deleteNote })
          : null,

        sheet === 'search'
          ? h(SearchSheet, { state, busy, onClose: () => setSheet(null), onSubmit: submitSearch })
          : null,

        sheet === 'hunt'
          ? h(HuntSheet, { state, busy, onClose: () => setSheet(null), onProbe: probeHunt })
          : null,

        sheet === 'dice'
          ? h(DiceSheet, { state, busy, onClose: () => setSheet(null), onRoll: rollDiceAt })
          : null,

        searchResult
          ? h(SearchResultSheet, { result: searchResult, onClose: () => setSearchResult(null) })
          : null,

        sheet === 'saves'
          ? h(SaveSheet, {
              state,
              busy,
              onClose: () => setSheet(null),
              onOpen: openSaveById,
              onNew: newSave,
              onDelete: deleteSaveById,
            })
          : null,

        sheet === 'cases'
          ? h(CaseSheet, { state, busy, onClose: () => setSheet(null), onPick: pickCase })
          : null,

        sheet === 'accuse'
          ? h(ConfrontSheet, { state, onClose: () => setSheet(null), onSubmit: submitConfront, busy })
          : null,

        confrontResult
          ? h(ConfrontResultSheet, {
              result: confrontResult,
              roles: (state.case && state.case.evidenceRoles) || [],
              onClose: () => setConfrontResult(null),
            })
          : null,

        profile
          ? h(ProfileSheet, {
              state,
              character: profile,
              busy,
              onClose: () => setProfileId(null),
              onTalk: (id) => {
                if (lastAudit && lastAudit.characterId === id) {
                  setSeenAt((prev) => ({ ...prev, [id]: lastAudit.at }));
                }
                clearCallout(id);
                setProfileId(null);
                setTalking(id);
              },
            })
          : null,

        talkingCharacter
          ? h(TalkView, {
              state,
              character: talkingCharacter,
              busy,
              onBack: () => setTalking(null),
              onAsk: ask,
              onNote: (turn) => addNote(turn.text, talkingCharacter.name),
            })
          : null,

        sceneSheet ? h(SceneSheet, { scene: sceneSheet, onClose: () => setSceneSheet(null) }) : null,
      );
    }

    /* ------------------------------------------------------------- page entry */

    /** The icon the app sidebar draws for our global panel row. */
    function PanelIcon(props) {
      const size = props && Number.isFinite(props.size) ? props.size : 16;
      return h('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, fill: 'none' },
        h('circle', { cx: 10.5, cy: 10.5, r: 6, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M15 15l4.5 4.5', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }));
    }

    /**
     * A main panel is not bound to a Session, so find the one the app is
     * showing: the Session held in the main view, or the newest listed one.
     * Calling this hook a Session the chat tools also use keeps the page and
     * the conversation on the same game.
     */
    function useCurrentSessionId(useSessions) {
      return useSessions((state) => {
        const rows = Object.values((state && state.byId) || {});
        const viewed = rows.find((row) => row && ((row.retainedBy && row.retainedBy.mainView) || 0) > 0);
        if (viewed) return viewed.id;
        let pick = '';
        let stamp = -Infinity;
        for (const row of rows) {
          if (!row || !row.id || row.origin === 'subagent' || row.origin === 'side') continue;
          const at = Number(row.updatedAt) || 0;
          if (at > stamp) { stamp = at; pick = row.id; }
        }
        return pick;
      }) || '';
    }

    /** The full-page panel: one centered game column beside the app sidebar. */
    function DetectivePage(props) {
      const useSessions = props && typeof props.useSessions === 'function'
        ? props.useSessions
        : (selector) => selector({ ids: [], byId: {} });
      const sessionId = useCurrentSessionId(useSessions);
      return h('div', { className: 'drp-page' },
        h('div', { className: 'drp-pageframe' },
          sessionId
            ? h(Panel, { sessionId })
            : h('div', { className: 'drp-root' }, h(Style),
                h('div', { className: 'drp-pagenosession' }, COPY.no_session)),
        ),
      );
    }

    /* ---------------------------------------------------------- registration */

    if (typeof window !== 'undefined' && typeof window.__DETECTIVE_RPG_HOOK__ === 'function') {
      try {
        window.__DETECTIVE_RPG_HOOK__({
          Panel, Scene, ProfileSheet, BriefSheet, CasebookSheet, CluesTab, PlacesTab, RecordsTab, TimelineTab,
          TalkView, Turn, SceneSheet, ConfrontSheet, ConfrontResultSheet, EndingView, SaveSheet, SearchSheet, SearchResultSheet,
          NotebookSheet, CaseSheet, DetectivePage, PanelIcon, HuntSheet, DiceSheet, Die, Cutscene,
        });
      } catch (error) {
        /* the seam must never break the plugin */
      }
    }

    function attempt(label, fn) {
      try {
        return fn();
      } catch (error) {
        try {
          console.warn(`[detective-rpg] ${label} failed`, error);
        } catch (ignored) {
          /* no console */
        }
        return undefined;
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        attempt('main-panel', () =>
          ctx.slots.inject('main', () =>
            ctx.slots.register({ name: 'main', key: PANEL_ID }, DetectivePage),
          ),
        );

        attempt('sidebar-entry', () =>
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register({
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 12,
              label: () => COPY.title,
            }, PanelIcon),
          ),
        );
      },
    };
  },
});
