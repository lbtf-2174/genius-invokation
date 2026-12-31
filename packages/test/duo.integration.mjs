// SPDX-License-Identifier: AGPL-3.0-or-later
// Run after building core, data and assets-manager: node --test packages/test/duo.integration.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Room, RuleError } from "../server/src/duo/room.mjs";
import {
  Game,
  dealDuo,
  focus,
  hand,
  personalDice,
  StateSymbol,
  EntryStatus,
  DiceType,
} from "@gi-tcg/core";
import getData from "@gi-tcg/data";

const data = getData();
const four = [0, 1, 2, 3];
function lobby() {
  const room = new Room();
  for (const i of four) {
    room.join(i, "p" + i);
  }
  return room;
}
function ready(r) {
  for (const i of four) {
    r.handle(i, { op: "ready", revision: r.revisions[i % 2] });
  }
}
function vote(r, i, ids = []) {
  r.handle(i, { op: "vote", confirm: true, ids });
}
function choose(r, i) {
  r.handle(i, {
    op: "choose",
    id: r.view(i).teams[i % 2].characters[i >> 1].id,
  });
}
async function wait(r, check) {
  for (let i = 0; i < 200; i++) {
    if (check()) {
      return;
    }
    if (r.phase === "failed") {
      throw Error("failed");
    }
    await delay(10);
  }
  throw Error("timeout " + r.phase);
}
function answer(r, i, op = {}) {
  r.handle(i, { op: "answer", ids: [], seq: r.view(i).prompt.seq, ...op });
}
test("team edits clear readiness; hidden votes and simultaneous reveal", async () => {
  const r = lobby();
  r.handle(0, { op: "ready", revision: 0 });
  r.handle(2, { op: "remove", revision: 0, zone: "cards", index: 39 });
  assert.equal(r.ready[0], false);
  assert.throws(
    () => r.handle(0, { op: "add", revision: 0, zone: "cards", id: 333003 }),
    RuleError,
  );
  assert.throws(
    () => r.handle(2, { op: "import", revision: 1, deck: r.decks[1] }),
    RuleError,
  );
  r.handle(2, { op: "add", revision: 1, zone: "cards", id: 333003 });
  ready(r);
  const v = r.view(0);
  assert.deepEqual(v.teams[1].hands, [4, 4, 2]);
  const [mine, other, shared] = v.teams[0].hands;
  assert.ok(shared.every((c) => [330001, 330002].includes(c.def)));
  assert.throws(() => vote(r, 0, [other[0].id]), RuleError);
  const voted = [mine[0].id, ...shared.map((c) => c.id)];
  r.handle(0, { op: "vote", ids: voted });
  assert.deepEqual(r.view(2).votes[0], voted);
  assert.deepEqual(r.view(1).votes, [[], []]);
  vote(r, 0, voted);
  vote(r, 2, [shared[1].id]);
  vote(r, 1);
  vote(r, 3);
  const [a, b, c] = r.view(0).teams[0].hands;
  assert.deepEqual(b, other);
  assert(
    !a.some((x) => x.id === mine[0].id || [330001, 330002].includes(x.def)),
  );
  assert.equal(c[0].id, shared[0].id);
  assert.notEqual(c[1].id, shared[1].id);
  assert.throws(() => choose(r, 2), RuleError);
  choose(r, 0);
  choose(r, 2);
  assert.deepEqual(r.view(1).teams[0].active, [0, 0]);
  choose(r, 1);
  choose(r, 3);
  await wait(r, () => r.pending.size === 4);
  for (const i of four) {
    answer(r, i);
  }
  await wait(r, () => r.pending.size === 1);
  const first = r.first;
  assert.deepEqual(r.view(0).teams[1].dice, [6, 6, 2]);
  for (const i of [first, 1 - first, first + 2, 3 - first]) {
    await wait(r, () => r.pending.has(i));
    const menu = r.view(i).prompt.action;
    assert.equal(r.view(i ^ 2).prompt, undefined);
    assert.equal(
      new Set(
        menu
          .filter((a) => a.kind === "useSkill")
          .map((a) => a.mainDamageTargetId),
      ).size,
      2,
    );
    const end = menu.find((a) => a.kind === "declareEnd");
    answer(r, i, { index: end.index });
  }
  await wait(r, () => r.pending.size === 4);
  assert.deepEqual(r.view(0).teams[1].hands, [5, 5, 3]);
  assert.equal(r.first, first);
});

function entity(id, uid) {
  const definition = data.entities.get(id);
  return {
    [StateSymbol]: "entity",
    id: uid,
    definition,
    entryStatus: EntryStatus.Settled,
    attachments: [],
    variables: Object.fromEntries(
      Object.entries(definition.varConfigs).map(([k, v]) => [
        k,
        v.initialValue,
      ]),
    ),
  };
}
async function run(setup, select, opts = {}) {
  const deck = {
    characters: opts.chs ?? [1103, 1201, 1301, 1401],
    cards: [
      332001, 332004, 332002, 332003, 332005, 332006, 332007, 332008, 332009,
      332010, 332011, 332012,
    ],
    noShuffle: true,
  };
  const state = Game.createInitialState({
    data,
    decks: [deck, deck],
    initialHandsCount: 10,
    randomSeed: 42,
  });
  const players = state.players.map((p) => {
    const x = dealDuo(p);
    return {
      ...x,
      activeCharacterId: x.characters[0].id,
      dice: [8, 8, 8, 8, 8, 8, 8, 8],
      duo: {
        ...x.duo,
        common: [8, 8],
        other: {
          ...x.duo.other,
          activeCharacterId: x.characters[1].id,
          dice: [1, 1, 2, 2, 3, 3],
        },
      },
    };
  });
  setup(...players);
  const game = new Game(
    { ...state, players, phase: "action", prevPhase: "action", roundNumber: 1 },
    { duo: { reroll: async () => [] } },
  );
  let count = 0;
  const result = Promise.withResolvers();
  for (const who of [0, 1]) {
    game.players[who].io.rpc = async ({ request: q }) => {
      if (q.$case === "chooseActive") {
        return {
          response: {
            $case: "chooseActive",
            value: { activeCharacterId: q.value.candidateIds[0] },
          },
        };
      }
      if (q.$case === "rerollDice") {
        const shared = opts.reroll.shift() ?? [];
        game.setDuoPayment(shared);
        return {
          response: { $case: "rerollDice", value: { diceToReroll: shared } },
        };
      }
      assert.equal(q.$case, "action");
      if (count++ === 1) {
        result.resolve(game.state);
        return new Promise(() => {});
      }
      const menu = q.value.action;
      const index = menu.findIndex(
        (a) =>
          !a.validity && select(a.action.$case, a.action.value, game.state),
      );
      assert.notEqual(index, -1, "No such legal action");
      game.setDuoPayment(opts.shared ?? []);
      return {
        response: {
          $case: "action",
          value: {
            chosenActionIndex: index,
            usedDice: opts.dice ?? menu[index].autoSelectedDice,
          },
        },
      };
    };
  }
  game.onIoError = (e) => result.reject(e);
  game.start().then(
    () => result.reject(Error("unexpected game end")),
    (e) => result.reject(e),
  );
  return result.promise;
}

test("exchange triggers icicle once and deals one piercing damage to both from 霆击", async () => {
  const st = await run(
    (a, b) => {
      a.combatStatuses = [entity(111031, -12)];
      b.supports = [entity(303122, -13)];
    },
    (kind, x) => kind === "switchActive" && x.characterDefinitionId === 1201,
  );
  const [a, b] = st.players;
  assert.equal(focus(a, 0).activeCharacterId, a.characters[1].id);
  assert.equal(focus(a, 1).activeCharacterId, a.characters[0].id);
  assert.equal(a.combatStatuses[0].variables.usage, 2);
  assert.equal(b.supports[0].variables.damageValue, 1);
  assert.deepEqual(
    a.characters.map((c) => c.variables.maxHealth - c.variables.health),
    [1, 1, 0, 0],
  );
  assert.equal(
    b.characters[0].variables.health,
    b.characters[0].variables.maxHealth - 2,
  );
});
test("generated dice move to public; even identical dice can be paid from either pool", async () => {
  const st = await run(
    () => {},
    (k, v) => k === "playCard" && v.cardDefinitionId === 332001,
    { shared: [8] },
  );
  const p = st.players[0];
  assert.equal(personalDice(p).length, 5);
  assert.equal(p.duo.common.length, 3);
  assert.equal(st.currentTurn, 0);
  assert.equal(hand(p).length, 1);
});
test("active draw from a public card adds two private cards", async () => {
  const st = await run(
    () => {},
    (k, v) => k === "playCard" && v.cardDefinitionId === 332004,
  );
  assert.deepEqual(
    [0, 1, undefined].map((s) => hand(st.players[0], s).length),
    [6, 4, 1],
  );
});
test("霜华矢 directed at second active hits both neighbors but not the opposite seat", async () => {
  const st = await run(
    () => {},
    (k, v, s) =>
      k === "useSkill" &&
      v.skillDefinitionId === 11013 &&
      v.mainDamageTargetId === s.players[1].characters[1].id,
    { chs: [1101, 1201, 1301, 1401] },
  );
  assert.deepEqual(
    st.players[1].characters.map(
      (c) => c.variables.maxHealth - c.variables.health,
    ),
    [2, 2, 2, 0],
  );
});
test("辛焱 only discards the caster's private hand", async () => {
  const st = await run(
    (a) => {
      a.characters[0].variables.energy = 2;
    },
    (k, v) => k === "useSkill" && v.skillDefinitionId === 13123,
    { chs: [1312, 1201, 1301, 1401] },
  );
  assert.deepEqual(
    [0, 1, undefined].map((s) => hand(st.players[0], s).length),
    [0, 4, 2],
  );
});
test("two personal pools and independent shared-pool conversion", async () => {
  const st = await run(
    (a) => {
      a.hands[0] = entity(331803, a.hands[0].id);
      a.dice = [1, 2, 3, 4, 5, 6, 7, 8];
      a.duo.common = [7, 8];
    },
    (k, v) => k === "playCard" && v.cardDefinitionId === 331803,
  );
  const p = st.players[0];
  assert.deepEqual(p.duo.common, [8, 8]);
  assert(personalDice(p).every((n) => n === DiceType.Omni));
  assert.deepEqual(personalDice(focus(p, 1)), [1, 1, 2, 2, 3, 3]);
});
test("revival restores a distinct active to the acting seat", async () => {
  const st = await run(
    (a) => {
      a.hands[0] = entity(333009, a.hands[0].id);
      a.duo.other.activeCharacterId = a.activeCharacterId;
      for (const c of a.characters.slice(1)) {
        c.variables.health = 0;
        c.variables.alive = 0;
      }
    },
    (k, v, s) =>
      k === "playCard" &&
      v.cardDefinitionId === 333009 &&
      v.targetIds[0] === s.players[0].characters[1].id,
  );
  const p = st.players[0];
  assert.equal(focus(p, 0).activeCharacterId, p.characters[1].id);
  assert.equal(focus(p, 1).activeCharacterId, p.characters[0].id);
});
test("personal card tunes the selected public die in place", async () => {
  const st = await run(
    (a) => {
      a.dice = [8, 8, 8, 8, 8, 8, 3, 8];
      a.duo.common = [3, 8];
    },
    (k, v, s) =>
      k === "elementalTuning" &&
      v.removedCardId === hand(s.players[0], 0)[0].id,
    { shared: [3], dice: [3] },
  );
  const p = st.players[0];
  assert.deepEqual([...p.duo.common].sort(), [1, 8]);
  assert.deepEqual(
    [0, 1, undefined].map((s) => hand(p, s).length),
    [3, 4, 2],
  );
});
test("superconduct excludes the opposite living character", async () => {
  const st = await run(
    (a, b) => {
      b.characters[0].variables.aura = 4;
    },
    (k, v) => k === "useSkill" && v.skillDefinitionId === 11032,
  );
  assert.deepEqual(
    st.players[1].characters.map(
      (c) => c.variables.maxHealth - c.variables.health,
    ),
    [4, 1, 0, 1],
  );
});
test("first complete team to end wins priority even after a skipped seat", async () => {
  const r = lobby();
  ready(r);
  for (const i of four) {
    vote(r, i);
  }
  for (const i of four) {
    choose(r, i);
  }
  await wait(r, () => r.pending.size === 4);
  for (const i of four) {
    answer(r, i);
  }
  const first = r.first;
  for (const [i, kind] of [
    [first, "switchActive"],
    [1 - first, "declareEnd"],
    [first + 2, "declareEnd"],
    [3 - first, "declareEnd"],
    [first, "declareEnd"],
  ]) {
    await wait(r, () => r.pending.has(i));
    const move = r
      .view(i)
      .prompt.action.find((a) => a.kind === kind && !a.validity);
    answer(r, i, { index: move.index, ids: move.auto });
  }
  await wait(r, () => r.pending.size === 4);
  assert.equal(r.first, 1 - first);
  for (const i of four) {
    answer(r, i);
  }
  await wait(r, () => r.pending.has(1 - first));
  assert.equal(r.view(0).round, 2);
});
test("一掷乾坤 rerolls a public die without touching matching personal dice", async () => {
  const st = await run(
    () => {},
    (k, v) => k === "playCard" && v.cardDefinitionId === 332003,
    { reroll: [[8], []] },
  );
  const p = st.players[0];
  assert.deepEqual(personalDice(p), [8, 8, 8, 8, 8, 8]);
  assert.equal(p.duo.common.length, 2);
  assert(p.duo.common.some((d) => d !== 8));
});
test("overloaded can force the two active allies to exchange", async () => {
  const st = await run(
    (a, b) => {
      b.characters[0].variables.aura = 4;
    },
    (k, v) => k === "useSkill" && v.skillDefinitionId === 13012,
    { chs: [1301, 1201, 1103, 1401] },
  );
  const p = st.players[1];
  assert.equal(focus(p, 0).activeCharacterId, p.characters[1].id);
  assert.equal(focus(p, 1).activeCharacterId, p.characters[0].id);
});
test("a fallen neighbor brings the formerly opposite character into range", async () => {
  const st = await run(
    (a, b) => {
      b.characters[1].variables.alive = 0;
      b.characters[1].variables.health = 0;
      b.duo.other.activeCharacterId = b.characters[2].id;
    },
    (k, v) => k === "useSkill" && v.skillDefinitionId === 11013,
    { chs: [1101, 1201, 1301, 1401] },
  );
  assert.deepEqual(
    st.players[1].characters
      .filter((c) => c.variables.alive)
      .map((c) => c.variables.maxHealth - c.variables.health),
    [2, 2, 2],
  );
});
test("import replaces only the captain's team deck and cancels both ready flags", () => {
  const r = lobby();
  for (const i of [0, 2]) {
    r.handle(i, { op: "ready", revision: 0 });
  }
  const deck = structuredClone(r.view(0).deck);
  deck.characters.reverse();
  r.handle(0, { op: "import", revision: 0, deck });
  assert.deepEqual(r.view(2).deck, deck);
  assert.notDeepEqual(r.view(1).deck, deck);
  assert.deepEqual(r.ready, [false, false, false, false]);
});
