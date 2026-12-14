/**
 * Chat-facing tools for the detective game.
 *
 * The sidebar panel and these tools drive the same game state: a question asked
 * in chat continues the interrogation the panel shows. Every tool needs a live
 * Agent, because the character and reviewer subagents are started under it.
 */
function parameters(properties, required) {
  return {
    type: 'object',
    properties,
    ...(required && required.length ? { required } : {}),
    additionalProperties: false,
  };
}

function textOutput() {
  return {
    schema: { type: 'string' },
    render(_args, value) {
      return [{ type: 'text', text: String(value) }];
    },
  };
}

function sessionOf(exec) {
  const agent = exec && exec.agent;
  if (!agent || !agent.id) throw new Error('这个工具需要在有会话的 agent 中调用。');
  return { sessionId: agent.id, agent };
}

export function createTools(service) {
  const roles = (service && service.evidenceRoles) || [];
  const catalog = (service && Array.isArray(service.cases)) ? service.cases : [];
  const caseList = catalog.length
    ? catalog.map((entry) => `${entry.episode ? `${entry.episode} ` : ''}《${entry.title}》`).join('、')
    : '';
  return [
    {
      name: 'detective_start',
      description:
        `开始探案游戏${caseList ? `（${caseList}）` : ''}。玩家说想玩探案、查案、角色扮演推理时调用。返回案件背景、在场人物和可以勘察的地点。可传 case 指定周目或案件（id、周目名或标题都行），二周目要先解开前一段；不传就是当前案件。右侧栏的「探案」面板显示同一局游戏。`,
      parameters: parameters({
        restart: { type: 'boolean', description: 'true 表示另开一档从零开始；当前这一档会保留，之后用 detective_saves 可以看到。' },
        case: { type: 'string', description: '周目或案件，例如 tingyun / tingyun2 / 一周目 / 二周目 / 雨夜·停云山庄 Ⅱ。' },
      }),
      output: textOutput(),
      execute: async (args, exec) => {
        const { sessionId } = sessionOf(exec);
        const view = service.start(sessionId, {
          restart: args && args.restart === true,
          case: args && args.case,
        });
        return view.text;
      },
    },
    {
      name: 'detective_saves',
      description: '列出当前案件在这个会话里的所有存档：每档的线索数、问过几轮、是否已结案，以及当前正在玩哪一档。玩家问「有几档」「上次玩到哪」时调用。',
      parameters: parameters({}),
      output: textOutput(),
      execute: async (args, exec) => {
        const { sessionId } = sessionOf(exec);
        return service.saves(sessionId);
      },
    },
    {
      name: 'detective_search',
      description:
        '按玩家写下的推理去搜一处地方，看能不能挖出还没发现的物证（10-30 秒）。分析要具体：谁、在哪、为什么。空泛的猜测会被判为无效，写得对也不保证一次就找到。返回一段第二人称的画面叙述，找到东西时会附上新线索。',
      parameters: parameters(
        { analysis: { type: 'string', description: '玩家的推理，一到三句，写成"因为……所以我要去……找……"这种可检验的说法。' } },
        ['analysis'],
      ),
      output: textOutput(),
      execute: async (args, exec) => {
        const { sessionId, agent } = sessionOf(exec);
        const result = await service.search(sessionId, {
          analysis: args && args.analysis,
          parent: agent,
          signal: exec && exec.signal,
        });
        return result.text;
      },
    },
    {
      name: 'detective_status',
      description: '查看当前探案进度：已掌握的线索、各角色问过几轮、已经勘察过的地点、是否结案。',
      parameters: parameters({}),
      output: textOutput(),
      execute: async (args, exec) => {
        const { sessionId } = sessionOf(exec);
        return service.status(sessionId);
      },
    },
    {
      name: 'detective_talk',
      description:
        '向一个角色提问，返回他在戏内的回答，通常需要 10-30 秒。拿到台词后直接当成他自己说的话讲给玩家：不要补旁白，不要提系统、审核或任何幕后过程，等的时候也只用一句话带过。character 用角色名或 id。',
      parameters: parameters(
        {
          character: { type: 'string', description: '角色名或 id（以当前案件为准）。' },
          question: { type: 'string', description: '玩家要问的话，用玩家的口吻，一到两句。' },
        },
        ['character', 'question'],
      ),
      output: textOutput(),
      execute: async (args, exec) => {
        const { sessionId, agent } = sessionOf(exec);
        const result = await service.ask(sessionId, {
          character: args && args.character,
          question: args && args.question,
          parent: agent,
          signal: exec && exec.signal,
        });
        return result.text;
      },
    },
    {
      name: 'detective_inspect',
      description: '勘察一个地点，看看现场留下了什么。返回现场描写，并把新发现的线索记进线索本。地点名以当前案件为准。',
      parameters: parameters({ place: { type: 'string', description: '地点名或 id（以当前案件为准）。' } }, ['place']),
      output: textOutput(),
      execute: async (args, exec) => {
        const { sessionId } = sessionOf(exec);
        return service.inspect(sessionId, args && args.place);
      },
    },
    {
      name: 'detective_accuse',
      description:
        `当面对质：指认一个嫌疑人，并按「${roles.join(' / ')}」每个槽位各摆一件证据。每个槽位只能放一条线索；摆错或指错人都不结束、也不会告诉你错在哪——但一次对质会耗掉大半夜，一共只有三次机会（22:30→05:30，每次 140 分钟）。只有指认正确且每一格都对上才算结案，否则天亮就是悬案。`,
      parameters: parameters(
        {
          suspect: { type: 'string', description: '被指认的凶手（角色名或 id）。' },
          evidence: {
            type: 'object',
            additionalProperties: { type: 'string' },
            description: `把玩家摆出的线索按槽位填进对象：键是槽位名（${roles.join(' / ')}），值用线索标题或 id。`,
          },
          reasoning: { type: 'string', description: '玩家当面的推理，一两句话，会写进对质记录。' },
        },
        ['suspect', 'evidence'],
      ),
      output: textOutput(),
      execute: async (args, exec) => {
        const { sessionId, agent } = sessionOf(exec);
        const evidence = service.slotsFrom
          ? service.slotsFrom(args && args.evidence)
          : (Array.isArray(args && args.evidence) ? args.evidence : []);
        const result = await service.confront(sessionId, {
          suspect: args && args.suspect,
          evidence,
          reasoning: args && args.reasoning,
          parent: agent,
          signal: exec && exec.signal,
        });
        return result.text;
      },
    },
  ];
}
