// SPDX-License-Identifier: AGPL-3.0-or-later
import { randomInt, randomUUID } from "node:crypto";
import {
  Game,
  dealDuo,
  focus,
  hand,
  mulligan,
  personalDice,
  ActionValidity,
} from "@gi-tcg/core";
import getData from "@gi-tcg/data";
import { checkDice } from "@gi-tcg/utils";
import characters from "@gi-tcg/assets-manager/data/CHS/characters" with { type: "json" };
import entities from "@gi-tcg/assets-manager/data/CHS/entities" with { type: "json" };
import names from "@gi-tcg/assets-manager/data/CHS/names" with { type: "json" };

const data = getData();
const heroes = new Map(
  characters
    .filter((c) => c.shareId && data.characters.has(c.id))
    .map((c) => [c.id, c]),
);
const cards = new Map(
  entities
    .filter((c) => c.shareId && data.entities.has(c.id))
    .map((c) => [c.id, c]),
);
const legend = (id) => data.entities.get(id)?.tags.includes("legend");
const once = (id) =>
  legend(id) || cards.get(id)?.tags.includes("GCG_TAG_CARD_BLESSING");
const descriptions = {
  321003:
    "投掷时每人固定投出 1 个本人出战角色元素骰。行动阶段开始时，若 1 号个人手牌不超过 3 张，弃置此牌并生成 1 个公共万能骰。",
  303122:
    "每人固定投出 1 雷骰和 1 火骰。敌方切换后，对切入角色造成 1 点穿透伤害。若为交换，对两名角色各造成 1 点穿透伤害，不递增。",
  332001: "支付 2 个任意骰，在公共区生成 2 个万能骰。",
  332004: "操作者从队伍牌库抓 2 张牌到个人区。",
  331803: "将本人及公共区的所有元素骰转换为万能元素，归属不变。",
};
function description(x) {
  return (
    descriptions[x.id] ??
    (x.description ?? "")
      .replaceAll(
        /对(?:所有敌方|敌方所有|敌方|所有)?后台角色造成/g,
        "对主目标相邻的其他存活角色造成",
      )
      .replaceAll("我方所有手牌", "操作者所有个人手牌")
      .replaceAll(
        "整局游戏只能打出一张「秘传」卡牌",
        "每人整局只能打出一张「秘传」卡牌",
      )
      .replaceAll(
        "总是投出2个雷元素骰和2个火元素骰",
        "每人总是投出1个雷元素骰和1个火元素骰",
      )
  );
}
export const catalog = {
  names,
  descriptions: Object.fromEntries(
    [...entities, ...characters.flatMap((c) => c.skills)].map((x) => [
      x.id,
      description(x),
    ]),
  ),
  characters: [...heroes.values()].map((c) => ({
    id: c.id,
    tags: c.tags,
    skills: c.skills.filter((s) => !s.hidden).map((s) => s.id),
  })),
  cards: [...cards.values()].map((c) => ({
    id: c.id,
    category: c.type,
    limit: once(c.id) ? 1 : 2,
    legend: legend(c.id),
    hero: c.relatedCharacterId,
    tags: c.relatedCharacterTags,
  })),
};
const preset = {
  characters: [1103, 1201, 1301, 1401],
  cards: [
    330001,
    330002,
    ...[
      332001, 332002, 332003, 332004, 332005, 332006, 332007, 332008, 332009,
      332012, 332013, 332018, 332019, 321003, 321004, 321005, 333001, 333002,
      333003,
    ].flatMap((n) => [n, n]),
  ],
};
export class RuleError extends Error {}
function ensure(ok, message) {
  if (!ok) {
    throw new RuleError(message);
  }
}
function validDeck(d, complete) {
  ensure(
    d && Array.isArray(d.characters) && Array.isArray(d.cards),
    "请导入包含 characters 和 cards 的牌组",
  );
  const { characters: chs, cards: ids } = d;
  ensure(
    chs.length <= 4 &&
      ids.length <= 40 &&
      (!complete || (chs.length === 4 && ids.length === 40)),
    "需要 4 名角色、40 张行动牌",
  );
  ensure(
    new Set(chs).size === chs.length && chs.every((id) => heroes.has(id)),
    "角色重复或不可用",
  );
  ensure(ids.filter(legend).length <= 2, "最多两张不同的秘传");
  for (const id of new Set(ids)) {
    const card = cards.get(id);
    ensure(card, "存在不可用的行动牌");
    ensure(
      ids.filter((n) => n === id).length <= (once(id) ? 1 : 2),
      names[id] + " 超出携带上限",
    );
    if (!complete) {
      continue;
    }
    const tags = chs.flatMap((ch) => heroes.get(ch).tags);
    ensure(
      !card.relatedCharacterId || chs.includes(card.relatedCharacterId),
      names[id] + " 需要对应角色",
    );
    for (const tag of card.relatedCharacterTags) {
      const index = tags.indexOf(tag);
      ensure(index >= 0, names[id] + " 不满足阵营或元素条件");
      tags.splice(index, 1);
    }
  }
  return { characters: [...chs], cards: [...ids] };
}
const slots = [0, 1, 2, 3]; // A1, B1, A2, B2
const label = (i) => "甲乙"[i % 2] + (1 + (i >> 1));
function entity(e) {
  return { id: e.id, def: e.definition.id, vars: e.variables };
}
function teamView(p, own, reveal) {
  const shown = (items) => (own ? items : items.length);
  const d = p.duo;
  return {
    pile: p.pile.length,
    characters: p.characters.map((c) => ({
      ...entity(c),
      effects: c.entities.map(entity),
    })),
    active: [0, 1].map((s) =>
      own || reveal ? focus(p, s).activeCharacterId : 0,
    ),
    hands: [0, 1, undefined].map((s) => shown(hand(p, s).map(entity))),
    dice: [
      ...[0, 1].map((s) => shown(personalDice(focus(p, s)))),
      shown(d.common),
    ],
    ended: d.ended,
    last: d.last,
    legends: [0, 1].map((s) => focus(p, s).legendUsed),
    status: p.combatStatuses.map(entity),
    summons: p.summons.map(entity),
    supports: p.supports.map(entity),
  };
}
function indices(items, valid) {
  return (
    Array.isArray(items) &&
    new Set(items).size === items.length &&
    items.every((n) => Number.isInteger(n) && valid(n))
  );
}
function seatDice(p) {
  return [...personalDice(p), ...p.duo.common];
}
function costIndices(p, values) {
  const pool = seatDice(p);
  return values.map((die) => {
    const i = pool.indexOf(die);
    pool[i] = null;
    return i;
  });
}

export class Room {
  slots = slots.map(() => null);
  decks = [structuredClone(preset), structuredClone(preset)];
  revisions = [0, 0];
  ready = slots.map(() => false);
  votes = slots.map(() => []);
  confirmed = slots.map(() => false);
  pending = new Map();
  events = [];
  phase = "lobby";
  version = 0;
  touched = Date.now();
  first = null;
  winner = null;
  requestId = 0;
  join(i, name) {
    ensure(
      this.phase === "lobby" && slots.includes(i) && !this.slots[i],
      "座位已占用或对局已开始",
    );
    ensure(
      typeof name === "string" &&
        name.trim().length > 0 &&
        name.trim().length <= 16,
      "请填写 1 到 16 个字符的昵称",
    );
    const token = randomUUID();
    this.slots[i] = { name: name.trim(), token };
    this.version++;
    return token;
  }
  identify(token) {
    const i = this.slots.findIndex((s) => s && s.token === token);
    ensure(i >= 0, "座位凭证无效");
    this.touched = Date.now();
    return i;
  }
  log(message) {
    this.events.push(message);
    if (this.events.length > 45) {
      this.events.shift();
    }
    this.version++;
  }
  view(i) {
    const t = i % 2;
    const state = this.game?.state ?? this.initial;
    return {
      i,
      version: this.version,
      phase: this.phase,
      first: this.first,
      winner: this.winner,
      names: this.slots.map((p) => p?.name ?? null),
      ready: this.ready,
      events: this.events,
      deck: this.phase === "lobby" ? this.decks[t] : undefined,
      revision: this.revisions[t],
      votes: [this.votes[t], this.votes[t + 2]],
      confirmed: [this.confirmed[t], this.confirmed[t + 2]],
      activeSeat:
        state && this.game && state.phase === "action"
          ? state.currentTurn + 2 * state.players[state.currentTurn].duo.seat
          : null,
      round: state?.roundNumber,
      stage: state?.phase,
      teams: state?.players.map((p, j) => teamView(p, t === j, !!this.game)),
      prompt: this.pending.get(i)?.prompt,
      waiting: [...this.pending.keys()],
    };
  }
  handle(i, m) {
    const t = i % 2,
      s = i >> 1;
    ensure(this.slots[i] && m && typeof m === "object", "请求无效");
    if (this.phase === "lobby") {
      if (m.op === "leave") {
        this.slots[i] = null;
        this.ready[i] = false;
        this.version++;
        return;
      }
      ensure(m.revision === this.revisions[t], "队友已更新牌组，请查看后重试");
      if (m.op === "ready") {
        if (!this.ready[i]) {
          validDeck(this.decks[t], true);
        }
        this.ready[i] = !this.ready[i];
        if (this.ready.every(Boolean)) {
          this.deal();
        }
      } else {
        let next = structuredClone(this.decks[t]);
        if (m.op === "import") {
          ensure(s === 0, "只有 1 号可以导入牌组");
          next = m.deck;
        } else {
          ensure(m.zone === "characters" || m.zone === "cards", "牌组区域错误");
          const entries = next[m.zone];
          if (m.op === "add") {
            entries.push(m.id);
          } else if (
            m.op === "remove" &&
            Number.isInteger(m.index) &&
            m.index >= 0 &&
            m.index < entries.length
          ) {
            entries.splice(m.index, 1);
          } else {
            throw new RuleError("牌组操作无效");
          }
        }
        this.decks[t] = validDeck(next, false);
        this.revisions[t]++;
        this.ready[t] = this.ready[t + 2] = false;
      }
    } else if (this.phase === "mulligan") {
      const p = this.initial.players[t];
      const ids = new Set([...hand(p, s), ...hand(p)].map((c) => c.id));
      ensure(
        m.op === "vote" &&
          !this.confirmed[i] &&
          indices(m.ids, (n) => ids.has(n)),
        "请只选择自己的牌或公共牌",
      );
      this.votes[i] = m.ids;
      this.confirmed[i] = m.confirm === true;
      if (this.confirmed.every(Boolean)) {
        this.initial.players = this.initial.players.map((p, j) =>
          mulligan(p, [this.votes[j], this.votes[j + 2]]),
        );
        this.votes = slots.map(() => []);
        this.phase = "choose";
      }
    } else if (this.phase === "choose") {
      const p = this.initial.players[t];
      ensure(
        m.op === "choose" && p.characters.some((c) => c.id === m.id),
        "无效角色",
      );
      if (s === 0) {
        ensure(!p.activeCharacterId, "已选定");
        this.initial.players[t] = { ...p, activeCharacterId: m.id };
      } else {
        ensure(
          p.activeCharacterId &&
            p.activeCharacterId !== m.id &&
            !p.duo.other.activeCharacterId,
          "请等待 1 号选定，并选择不同的角色",
        );
        this.initial.players[t] = {
          ...p,
          duo: { ...p.duo, other: { ...p.duo.other, activeCharacterId: m.id } },
        };
      }
      if (this.initial.players.every((p) => p.duo.other.activeCharacterId)) {
        this.play();
      }
    } else {
      ensure(this.phase === "battle" && m.op === "answer", "当前无法执行");
      const req = this.pending.get(i);
      ensure(req && req.prompt.seq === m.seq, "请等待自己的操作机会");
      const response = req.validate(m);
      this.pending.delete(i);
      req.resolve(response);
    }
    this.version++;
  }
  deal() {
    this.first = randomInt(2);
    const state = Game.createInitialState({
      data,
      decks: this.decks,
      initialHandsCount: 10,
      initialDiceCount: 12,
      maxRoundsCount: Number.MAX_SAFE_INTEGER,
    });
    this.initial = {
      ...state,
      currentTurn: this.first,
      players: state.players.map(dealDuo),
    };
    this.phase = "mulligan";
    this.log("首回合先手 · " + label(this.first)[0] + "队");
  }
  ask(i, prompt, validate) {
    if (this.pending.has(i)) {
      throw new Error("Duplicate request");
    }
    const { promise, resolve, reject } = Promise.withResolvers();
    this.pending.set(i, {
      resolve,
      reject,
      validate,
      prompt: { ...prompt, seq: ++this.requestId },
    });
    this.version++;
    return promise;
  }
  play() {
    this.phase = "battle";
    const game = new Game(
      {
        ...this.initial,
        roundNumber: 1,
        phase: "roll",
        prevPhase: "initActives",
      },
      {
        errorLevel: "toleratePreview",
        duo: {
          reroll: (who, seat, dice, remaining) =>
            this.ask(who + 2 * seat, { type: "roll", dice, remaining }, (m) => {
              ensure(
                indices(m.ids, (n) => n >= 0 && n < dice.length),
                "请重新选择骰子",
              );
              return m.ids;
            }),
        },
      },
    );
    this.game = game;
    for (const who of [0, 1]) {
      game.players[who].io.rpc = async ({ request }) => {
        const p = game.state.players[who],
          i = who + p.duo.seat * 2;
        const { $case: type, value } = request;
        const prompt = { type, ...value };
        if (type === "action") {
          prompt.action = value.action.map((a, index) => ({
            index,
            ...a.action.value,
            kind: a.action.$case,
            fast: a.isFast,
            cost: a.requiredCost,
            auto: costIndices(p, a.autoSelectedDice),
            validity: a.validity,
          }));
        }
        const reply = await this.ask(i, prompt, (m) => {
          if (type === "action") {
            const a = prompt.action[m.index];
            ensure(
              Number.isInteger(m.index) &&
                a &&
                a.validity === ActionValidity.VALID,
              "不能执行此行动",
            );
            const pool = seatDice(p);
            ensure(
              indices(m.ids, (n) => n >= 0 && n < pool.length),
              "骰子选择无效",
            );
            const usedDice = m.ids.map((n) => pool[n]);
            ensure(
              checkDice(
                new Map(a.cost.map((x) => [x.type, x.count])),
                usedDice,
              ),
              "支付的骰子不符合费用",
            );
            if (a.kind === "elementalTuning") {
              ensure(
                ![8, a.targetDice].includes(usedDice[0]),
                "请选择可以调和的骰子",
              );
            }
            game.setDuoPayment(
              m.ids
                .filter((n) => n >= personalDice(p).length)
                .map((n) => pool[n]),
            );
            const title = {
              useSkill: names[a.skillDefinitionId],
              playCard: names[a.cardDefinitionId],
              switchActive: "切换至" + names[a.characterDefinitionId],
              elementalTuning: "元素调和",
              declareEnd: "宣布结束",
            }[a.kind];
            this.log(label(i) + " · " + title + (a.fast ? " · 快速" : ""));
            return { chosenActionIndex: m.index, usedDice };
          }
          if (type === "rerollDice") {
            ensure(
              indices(m.ids, (n) => n >= 0 && n < seatDice(p).length),
              "骰子选择无效",
            );
            game.setDuoPayment(
              m.ids
                .filter((n) => n >= personalDice(p).length)
                .map((n) => seatDice(p)[n]),
            );
            return { diceToReroll: m.ids.map((n) => seatDice(p)[n]) };
          }
          if (type === "switchHands") {
            ensure(
              indices(m.ids, (n) =>
                hand(p, p.duo.seat).some((c) => c.id === n),
              ),
              "手牌选择无效",
            );
            return { removedHandIds: m.ids };
          }
          const options =
            value.candidateIds ?? value.candidateDefinitionIds ?? value.options;
          ensure(
            Number.isInteger(m.index) &&
              m.index >= 0 &&
              m.index < options.length,
            "请选择有效目标",
          );
          if (type === "chooseActive") {
            return { activeCharacterId: options[m.index] };
          }
          if (type === "selectOption") {
            return { selectedIndex: m.index };
          }
          return { selectedDefinitionId: options[m.index] };
        });
        return { response: { $case: type, value: reply } };
      };
    }
    game.onPause = async (state, changes) => {
      if (state.phase === "roll") {
        this.first = state.currentTurn;
      }
      for (const m of changes) {
        if (
          m.type === "modifyEntityVar" &&
          m.varName === "health" &&
          m.oldValue !== m.value
        ) {
          this.log(
            names[m.state.definition.id] +
              " · 生命 " +
              m.oldValue +
              " → " +
              m.value,
          );
        }
      }
      this.version++;
    };
    game.onIoError = (e) => console.error(e);
    game
      .start()
      .then((winner) => {
        this.winner = winner;
        this.phase = "finished";
        this.version++;
      })
      .catch((error) => {
        console.error(error);
        this.phase = "failed";
        this.log("对局中断，请查看服务器日志");
      });
  }
  dispose() {
    for (const req of this.pending.values()) {
      req.reject(new Error("房间已过期"));
    }
    this.pending.clear();
  }
}
