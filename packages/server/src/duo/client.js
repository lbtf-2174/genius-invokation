// SPDX-License-Identifier: AGPL-3.0-or-later
const $ = (id) => document.getElementById(id);
const root = $("root");
const api = location.pathname.replace(/\/$/, "");
const saved = "duo-room:" + api;
let session = JSON.parse(sessionStorage.getItem(saved) || "null");
let catalog,
  state,
  busy = false,
  polling = false,
  timeout;
let selection = [],
  move = null,
  category = "characters",
  search = "",
  cardFilter = null;
const elements = [
  "任意",
  "冰",
  "水",
  "火",
  "雷",
  "风",
  "岩",
  "草",
  "万能",
  "能量",
  "秘传",
  "特殊能量",
];
const colors = [
  "",
  "#9cdef1",
  "#80baff",
  "#ff9984",
  "#d7a6ff",
  "#72e1d2",
  "#f2c57a",
  "#b8e682",
  "#f8e3b2",
];
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const name = (id) => esc(catalog.names[id] ?? "#" + id);
const nick = (i) => esc(state.names[i] ?? "空位");
const label = (i) => ["甲1", "乙1", "甲2", "乙2"][i];
const btn = (text, cmd, id = "", cls = "", disabled = false) =>
  '<button data-cmd="' +
  cmd +
  '" data-id="' +
  esc(id) +
  '" class="' +
  cls +
  '" ' +
  (disabled ? "disabled" : "") +
  ">" +
  text +
  "</button>";
const info = (id) => btn("详情", "info", id, "quiet");
function toast(message) {
  $("toast").textContent = message;
  clearTimeout(timeout);
  timeout = setTimeout(() => {
    $("toast").textContent = "";
  }, 3600);
}
function welcome() {
  $("meta").textContent = "双人对战";
  root.innerHTML =
    '<div class="landing"><section class="hero"><div class="overline">队伍对战　 /　 2 v 2</div><h1>四人同桌<br><span class="amber">两人一队</span></h1><p>和队友共建一套牌组。每人独立行动，共用四名角色、支援区与召唤区。</p><div class="cluster"><span class="chip">4 名角色</span><span class="chip">40 张行动牌</span><span class="chip">每人 6 骰 ＋ 共享 2 骰</span></div></section><section class="panel stack"><h2>进入对战</h2><label>你的昵称<input id="nickname" maxlength="16" placeholder="输入昵称" autocomplete="off"></label>' +
    btn("创建房间 · 甲队 1 号", "create", "", "primary") +
    '<label class="line">已有房间码<input id="code" maxlength="8" placeholder="8 位房间码" value="' +
    esc(location.hash.slice(1, 9)) +
    '"></label><div class="row"><select id="slot" aria-label="座位"><option value="2">甲队 2 号</option><option value="1">乙队 1 号</option><option value="3">乙队 2 号</option><option value="0">甲队 1 号</option></select>' +
    btn("加入房间", "join", "", "fit") +
    "</div><p>把房间码分享给另外三位玩家。请各自使用独立的浏览器标签页。</p></section></div>";
}
async function send(op, fields = {}) {
  const read = op === "read";
  if (busy || (read && polling)) {
    return;
  }
  if (read) {
    polling = true;
  } else {
    busy = true;
  }
  const prior = session;
  try {
    const res = await fetch(api + "/room", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...session,
        op,
        version: state?.version,
        revision: state?.revision,
        ...fields,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 204) {
      return;
    }
    const data = await res.json();
    if (read && session !== prior) {
      return;
    }
    if (!res.ok) {
      if (read && [404, 409].includes(res.status)) {
        reset();
      }
      throw Error(data.error ?? "无法连接房间");
    }
    if (data.left) {
      reset();
      return;
    }
    if (data.token) {
      session = { code: data.code, token: data.token };
      sessionStorage.setItem(saved, JSON.stringify(session));
    }
    const next = data.state;
    if (state && next.version < state.version) {
      return;
    }
    if (
      next.phase !== state?.phase ||
      next.prompt?.seq !== state?.prompt?.seq
    ) {
      selection = [];
      move = null;
      cardFilter = null;
    }
    state = next;
    render();
  } catch (e) {
    toast(e.message);
  } finally {
    if (read) {
      polling = false;
    } else {
      busy = false;
    }
  }
}
function reset() {
  state = null;
  session = null;
  sessionStorage.removeItem(saved);
  welcome();
}
function members() {
  return (
    '<div class="four seats">' +
    [0, 2, 1, 3]
      .map(
        (i) =>
          '<div class="tile ' +
          (state.i === i ? "active" : "") +
          '"><b class="' +
          (i % 2 ? "amber" : "blue") +
          '">' +
          label(i) +
          "</b> · " +
          nick(i) +
          (i === state.i ? "（你）" : "") +
          '<br><small class="' +
          (state.ready[i] ? "good" : "") +
          '">' +
          (state.ready[i] ? "已准备" : state.names[i] ? "组牌中" : "等待加入") +
          "</small></div>",
      )
      .join("") +
    "</div>"
  );
}
function library() {
  const d = state.deck,
    chs = d.characters;
  const list = catalog[category].filter(
    (c) =>
      !search ||
      catalog.names[c.id]?.includes(search) ||
      String(c.id).includes(search),
  );
  return (
    list
      .map((c) => {
        const count = d[category].filter((id) => id === c.id).length;
        const full =
          category === "characters"
            ? chs.length >= 4 || count
            : d.cards.length >= 40 || count >= c.limit;
        const text =
          (c.legend ? "✦ " : "") + name(c.id) + (count ? " ×" + count : "");
        return (
          '<div class="pair">' +
          btn("+ " + text, "add", c.id, "", full) +
          info(c.id) +
          "</div>"
        );
      })
      .join("") || "<p>没有匹配的卡牌</p>"
  );
}
function lobby() {
  const d = state.deck;
  const complete = d.cards.length === 40 && d.characters.length === 4;
  const current = (zone) =>
    d[zone]
      .map((id, i) => btn(name(id) + " ×", "remove", zone + "." + i, "quiet"))
      .join("");
  return (
    '<div class="stack">' +
    members() +
    '<div class="grid"><section class="stack panel"><div class="bar"><h2>共同组牌</h2><small>双方修改均会取消本队准备</small></div><div class="row">' +
    btn(
      "角色",
      "cat",
      "characters",
      category === "characters" ? "selected" : "",
    ) +
    btn("行动牌", "cat", "cards", category === "cards" ? "selected" : "") +
    '<input id="search" aria-label="搜索" placeholder="名称或编号" value="' +
    esc(search) +
    '"></div><div class="catalog scroll" id="list">' +
    library() +
    '</div></section><section class="panel stack"><div class="bar"><h2>本队牌组</h2><div class="cluster">' +
    (state.i < 2 ? btn("导入", "import", "", "quiet") : "") +
    btn("导出", "export", "", "quiet") +
    "</div></div><h3>角色　" +
    d.characters.length +
    ' / 4</h3><div class="cluster">' +
    current("characters") +
    "</div><h3>行动牌　" +
    d.cards.length +
    ' / 40</h3><div class="cluster scroll" id="picked">' +
    current("cards") +
    "</div><small>点击已选卡牌可移除。角色按加入顺序环形排列。最多两张不同秘传。</small>" +
    btn(
      state.ready[state.i] ? "取消准备" : "确认准备",
      "ready",
      "",
      "primary",
      !complete,
    ) +
    "</section></div></div>"
  );
}
function effect(e) {
  const stats = Object.entries(e.vars)
    .filter(
      ([key, v]) =>
        v > 0 &&
        [
          "usage",
          "duration",
          "shield",
          "damageValue",
          "layer",
          "shieldValue",
          "availableTime",
        ].includes(key),
    )
    .map(
      ([k, v]) =>
        ({
          usage: "次数",
          duration: "回合",
          shield: "护盾",
          damageValue: "伤害",
          layer: "层",
          shieldValue: "护盾",
          availableTime: "可用",
        })[k] + v,
    );
  return btn(name(e.def) + " " + stats.join(" "), "info", e.def, "quiet");
}
function board(j) {
  const p = state.teams[j],
    own = j === state.i % 2;
  const choose = own && state.phase === "choose";
  const s = state.i >> 1;
  const ready = choose && !p.active[s] && (!s || p.active[0]);
  const chars = p.characters
    .map((c) => {
      const seats = p.active.flatMap((v, k) => (v === c.id ? [k] : []));
      const { alive, health, maxHealth, energy, maxEnergy, aura } = c.vars;
      const mark = seats.length
        ? seats.map((k) => label(j + 2 * k)).join("、")
        : "";
      return (
        '<div class="tile ' +
        (!alive ? "dead" : seats.length ? "a" + seats[0] : "") +
        '"><small>' +
        (alive
          ? mark ||
            (["battle", "finished"].includes(state.phase) ? "后台" : "候选")
          : "已倒下") +
        "</small><div><strong>" +
        name(c.def) +
        '</strong></div><div class="hp"><div style="width:' +
        (100 * health) / maxHealth +
        '%"></div></div><small>♥ ' +
        health +
        "/" +
        maxHealth +
        "　✦ " +
        energy +
        "/" +
        maxEnergy +
        " " +
        (elements[aura] && aura ? elements[aura] : aura === 113 ? "冰草" : "") +
        '</small><div class="cluster">' +
        info(c.def) +
        c.effects.map(effect).join("") +
        (ready && !seats.length ? btn("出战", "choose", c.id, "primary") : "") +
        "</div></div>"
      );
    })
    .join("");
  const rows = p.hands
    .map((cards, k) => {
      const tag =
        k === 2
          ? "公共"
          : label(j + 2 * k) +
            (p.ended[k] ? " 已结束" : "") +
            (p.legends[k] ? " · 秘传已用" : "");
      return (
        '<span class="chip">' +
        tag +
        "　牌 " +
        (own ? cards.length : cards) +
        " · 骰 " +
        (own ? p.dice[k].length : p.dice[k]) +
        "</span>"
      );
    })
    .join("");
  return (
    '<section class="panel stack"><div class="bar"><h3 class="' +
    (own ? "good" : "amber") +
    '">' +
    (own ? "我方" : "对方") +
    " · " +
    (j ? "乙" : "甲") +
    "队</h3><small>牌库 " +
    p.pile +
    '</small></div><div class="cluster">' +
    rows +
    '</div><div class="four">' +
    chars +
    '</div><div class="cluster"><small>出战状态</small>' +
    p.status.map(effect).join("") +
    "<small>召唤 " +
    p.summons.length +
    "/4</small>" +
    p.summons.map(effect).join("") +
    "<small>支援 " +
    p.supports.length +
    "/4</small>" +
    p.supports.map(effect).join("") +
    "</div></section>"
  );
}
function diceRow(dice, offset, action) {
  return dice
    .map((d, i) =>
      btn(
        elements[d],
        action ? "die" : "",
        offset + i,
        "die " + (action && selection.includes(offset + i) ? "selected" : ""),
        !action,
      ).replace("<button ", '<button style="--tone:' + colors[d] + '" '),
    )
    .join("");
}
function zones() {
  const team = state.teams[state.i % 2],
    s = state.i >> 1,
    q = state.prompt;
  const voting = state.phase === "mulligan";
  return [s, 2, 1 - s]
    .map((z) => {
      const title = z === 2 ? "公共区" : z === s ? "我的个人区" : "队友个人区";
      const votes = state.votes;
      const cards = team.hands[z]
        .map((c) => {
          const mine = voting && votes[s].includes(c.id);
          const sel = mine || cardFilter === c.id || selection.includes(c.id);
          const canVote = voting && !state.confirmed[s] && z !== 1 - s;
          const act = q?.type === "action" && z !== 1 - s;
          const change = q?.type === "switchHands" && z === s;
          const flags = voting
            ? votes
                .map((v, i) =>
                  v.includes(c.id)
                    ? '<span class="' +
                      (i ? "amber" : "blue") +
                      '">' +
                      (i + 1) +
                      "✓</span>"
                    : "",
                )
                .join("")
            : "";
          return (
            '<div class="pair">' +
            btn(
              name(c.def) + flags,
              canVote ? "vote" : act ? "card" : change ? "toggle" : "info",
              canVote || act || change ? c.id : c.def,
              sel ? "selected" : "",
            ) +
            info(c.def) +
            "</div>"
          );
        })
        .join("");
      const pool = team.dice[z];
      return (
        '<div class="zone"><div class="bar"><h3>' +
        title +
        "</h3><small>" +
        team.hands[z].length +
        "/10　" +
        pool.length +
        '/16</small></div><div class="cluster">' +
        cards +
        '</div><div class="cluster">' +
        diceRow(
          pool,
          z === 2 ? team.dice[s].length : 0,
          z !== 1 - s &&
            ((q?.type === "action" && move) || q?.type === "rerollDice"),
        ) +
        "</div></div>"
      );
    })
    .join("");
}
function describe(a) {
  const all = state.teams.flatMap((t) => [
    ...t.characters,
    ...t.hands.flatMap((h) => (Array.isArray(h) ? h : [])),
    ...t.summons,
    ...t.supports,
    ...t.status,
    ...t.characters.flatMap((c) => c.effects),
  ]);
  const lookup = (id) => {
    const team = state.teams.findIndex((t) =>
      t.characters.some((c) => c.id === id),
    );
    const seat = team < 0 ? -1 : state.teams[team].active.indexOf(id);
    const prefix =
      team < 0
        ? ""
        : seat < 0
          ? team === state.i % 2
            ? "我方 · "
            : "对方 · "
          : label(team + 2 * seat) + " · ";
    return prefix + name(all.find((c) => c.id === id)?.def ?? id);
  };
  const primary = {
    useSkill: name(a.skillDefinitionId),
    playCard: name(a.cardDefinitionId),
    switchActive: "切换至 " + name(a.characterDefinitionId),
    elementalTuning:
      "调和 " + lookup(a.removedCardId) + " → " + elements[a.targetDice],
    declareEnd: "宣布结束",
  }[a.kind];
  const targets = [
    ...new Set([a.mainDamageTargetId, ...(a.targetIds ?? [])].filter(Boolean)),
  ];
  return (
    primary + (targets.length ? " → " + targets.map(lookup).join("、") : "")
  );
}
function controls() {
  const q = state.prompt,
    s = state.i >> 1,
    t = state.i % 2,
    p = state.teams[t];
  if (state.phase === "mulligan") {
    return (
      '<h2>更换起始手牌</h2><p>点选要更换的手牌。公共牌需要两人都选中，投票标记对队友可见。</p><div class="cluster">' +
      state.confirmed
        .map(
          (v, i) =>
            '<span class="chip">' +
            (i + 1) +
            " 号 · " +
            (v ? "已确认" : "选择中") +
            "</span>",
        )
        .join("") +
      "</div>" +
      btn("确认换牌", "confirm", "", "primary", state.confirmed[s])
    );
  }
  if (state.phase === "choose") {
    return (
      "<h2>选择出战角色</h2><p>" +
      (p.active[s]
        ? "已选定，等待四人同时揭晓"
        : s && !p.active[0]
          ? "等待队内 1 号先选择"
          : "在我方阵容中选择出战角色") +
      "</p>"
    );
  }
  if (state.phase === "finished" || state.phase === "failed") {
    return (
      "<h2>" +
      (state.phase === "failed"
        ? "对局中断"
        : state.winner === null
          ? "平局"
          : state.winner === t
            ? "我方获胜"
            : "对方获胜") +
      "</h2>" +
      btn("返回大厅", "reset")
    );
  }
  if (!q) {
    return "<h2>等待" + state.waiting.map(label).join("、") + "行动</h2>";
  }
  if (q.type === "roll") {
    return (
      "<h2>投掷阶段</h2><p>选择要重投的个人骰子，剩余 " +
      q.remaining +
      ' 次。</p><div class="cluster">' +
      diceRow(q.dice, 0, true) +
      "</div>" +
      btn(
        selection.length ? "重投选中骰子" : "保留全部",
        "answer",
        "",
        "primary",
      )
    );
  }
  if (q.type === "switchHands" || q.type === "rerollDice") {
    return (
      "<h2>" +
      (q.type === "switchHands" ? "选择要更换的手牌" : "选择重投的骰子") +
      "</h2>" +
      btn("确认", "answer", "", "primary")
    );
  }
  if (q.type !== "action") {
    const entries =
      q.candidateIds?.map((id) =>
        name(p.characters.find((c) => c.id === id)?.def),
      ) ??
      q.candidateDefinitionIds?.map(name) ??
      q.options.map((o) => esc(o.title ?? o.text));
    return (
      "<h2>" +
      esc(
        q.prompt ?? (q.type === "chooseActive" ? "选择替补角色" : "选择一项"),
      ) +
      '</h2><div class="cluster">' +
      entries.map((v, i) => btn(v, "option", i)).join("") +
      "</div>"
    );
  }
  const actions = q.action.filter((a) =>
    cardFilter
      ? (a.cardId ?? a.removedCardId) === cardFilter
      : !["playCard", "elementalTuning"].includes(a.kind),
  );
  const reasons = [
    "",
    "条件未满足",
    "无目标",
    "元素骰不足",
    "能量不足",
    "不可用",
    "秘传已使用",
  ];
  return (
    '<div class="bar"><h2>' +
    (cardFilter ? "手牌操作" : "轮到你了") +
    "</h2>" +
    (cardFilter ? btn("返回行动", "clear") : "") +
    '</div><p>点击手牌选择打出或调和。技能右侧是指定目标。</p><div class="scroll" id="actions">' +
    actions
      .map((a) => {
        const cost = a.cost
          .filter((c) => c.count > 0)
          .map((c) => c.count + (c.type === 8 ? "同色" : elements[c.type]))
          .join(" ");
        return (
          '<div class="pair">' +
          btn(
            describe(a) +
              " <span>" +
              (reasons[a.validity] || cost || "无费用") +
              (a.fast ? " · 快速" : "") +
              "</span>",
            "move",
            a.index,
            "action " + (move?.index === a.index ? "selected" : ""),
            a.validity !== 0,
          ) +
          (a.skillDefinitionId ? info(a.skillDefinitionId) : "") +
          "</div>"
        );
      })
      .join("") +
    "</div>"
  );
}
function render() {
  const scrolls = ["list", "picked", "actions"].map(
    (id) => $(id)?.scrollTop ?? 0,
  );
  const input =
    document.activeElement?.id === "search" ? $("search").selectionStart : null;
  const t = state.i % 2;
  $("meta").innerHTML =
    label(state.i) +
    " · " +
    nick(state.i) +
    "　" +
    btn(session.code + " · 复制房间码", "copy", "", "quiet") +
    " " +
    (state.phase === "lobby" ? btn("离开", "leave", "", "quiet") : "");
  if (state.phase === "lobby") {
    root.innerHTML = lobby();
  } else {
    const prefix =
      '<div class="bar"><h2>' +
      (state.round ? "第 " + state.round + " 回合" : "开局准备") +
      '</h2><div class="cluster">' +
      [state.first, 1 - state.first, state.first + 2, 3 - state.first]
        .map(
          (i) =>
            '<span class="chip ' +
            (state.activeSeat === i ? "active" : "") +
            '">' +
            label(i) +
            " · " +
            nick(i) +
            "</span>",
        )
        .join("") +
      "</div></div>";
    const logs =
      '<details class="panel" open><summary>对局记录</summary>' +
      state.events
        .slice(-9)
        .reverse()
        .map((e) => '<div class="event">' + esc(e) + "</div>")
        .join("") +
      "</details>";
    const confirm = move
      ? '<div class="dock bar"><div>' +
        describe(move) +
        "<p>已选择 " +
        selection.length +
        " 个骰子，可点击骰子调整</p></div>" +
        btn("确认行动", "answer", "", "primary") +
        "</div>"
      : "";
    root.innerHTML =
      '<div class="stack">' +
      prefix +
      '<div class="grid"><div class="stack">' +
      board(1 - t) +
      board(t) +
      logs +
      '</div><section class="stack panel">' +
      controls() +
      zones() +
      confirm +
      "</section></div></div>";
  }
  ["list", "picked", "actions"].forEach((id, i) => {
    if ($(id)) {
      $(id).scrollTop = scrolls[i];
    }
  });
  if (input !== null && $("search")) {
    $("search").focus({ preventScroll: true });
    $("search").setSelectionRange(input, input);
  }
}
function toggle(list, n) {
  return list.includes(n) ? list.filter((x) => x !== n) : [...list, n];
}
function details(id) {
  const skills = catalog.characters.find((c) => c.id === id)?.skills ?? [];
  $("detail").querySelector("article").innerHTML = [id, ...skills]
    .map(
      (k) =>
        '<h2 class="amber">' + name(k) + "</h2>" + esc(catalog.descriptions[k]),
    )
    .join("<br><br>");
  $("detail").showModal();
}
document.addEventListener("input", (e) => {
  if (e.target.id === "search") {
    search = e.target.value;
    $("list").innerHTML = library();
  }
});
document.addEventListener("click", async (e) => {
  const button = e.target.closest("[data-cmd]");
  if (!button || button.disabled) {
    return;
  }
  const { cmd, id } = button.dataset,
    n = Number(id);
  switch (cmd) {
    case "join":
    case "create":
      return send(cmd, {
        name: $("nickname").value,
        code: $("code").value.trim().toUpperCase(),
        i: Number($("slot").value),
      });
    case "copy":
      try {
        await navigator.clipboard.writeText(session.code);
        toast("房间码已复制");
      } catch {
        prompt("房间码", session.code);
      }
      return;
    case "leave":
    case "ready":
      return send(cmd);
    case "cat":
      category = id;
      search = "";
      render();
      return;
    case "info":
      details(n);
      return;
    case "import": {
      const source = prompt("粘贴队伍牌组 JSON（可通过导出获得）");
      if (!source) {
        return;
      }
      try {
        return send("import", { deck: JSON.parse(source) });
      } catch {
        toast("牌组 JSON 格式错误");
      }
      return;
    }
    case "export":
      prompt("复制并保存这套牌组", JSON.stringify(state.deck));
      return;
    case "remove":
      return send("remove", {
        zone: id.split(".")[0],
        index: Number(id.split(".")[1]),
      });
    case "add":
      return send("add", { zone: category, id: n });
    case "choose":
      return send("choose", { id: n });
    case "vote":
    case "confirm": {
      const ids = state.votes[state.i >> 1];
      return send("vote", {
        ids: cmd === "vote" ? toggle(ids, n) : ids,
        confirm: cmd === "confirm",
      });
    }
    case "die":
    case "toggle":
      selection = toggle(selection, n);
      break;
    case "move":
      move = state.prompt.action[n];
      selection = [...move.auto];
      break;
    case "clear":
    case "card":
      move = null;
      selection = [];
      cardFilter = cmd === "card" ? n : null;
      break;
    case "answer":
    case "option":
      return send("answer", {
        seq: state.prompt.seq,
        index: cmd === "option" ? n : move?.index,
        ids: selection,
      });
    case "reset":
      reset();
      return;
    default:
      return;
  }
  render();
});
try {
  catalog = await fetch(api + "/catalog").then((r) => r.json());
  if (session) {
    await send("read");
  } else {
    welcome();
  }
  setInterval(() => {
    if (session) {
      void send("read");
    }
  }, 550);
} catch {
  root.textContent = "牌库载入失败，请刷新重试。";
}
