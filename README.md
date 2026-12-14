# @local/detective-rpg

探案角色扮演插件：右侧栏的案件面板 + 聊天工具，共用同一局游戏。

每个角色由两个 DSH 子代理成对驱动——一个审核玩家的问题，一个扮演角色作答，再由审核代理逐句检查泄密、出戏、编造，通过后才交给玩家。真相只存在于审核代理手里，扮演代理读不到，所以它泄不了不该泄的东西。

- 面板：右侧栏「探案」，人物 / 场景 / 线索本 / 审核轨迹。
- 工具：`detective_start`、`detective_talk`、`detective_inspect`、`detective_accuse`、`detective_status`。
- 案件：《雨夜·停云山庄》，4 名嫌疑人、4 处现场、15 条线索、3 种结局。
- 数据：`$DSH_HOME/storages/detective-rpg/games.json`，按会话分开。

玩法、双代理分工和配置项见 [docs/DETAIL.md](docs/DETAIL.md)。
